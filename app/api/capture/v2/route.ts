import { createHash } from "node:crypto";
import { after } from "next/server";
import { sql } from "@/lib/db";
import { captureActivation } from "@/lib/capture/activation";
import { receiptCaptureWindow } from "@/lib/capture/index-receipt-policy";
import {
  inlineEmbedCapturedArtifact,
  inlineHydrateCapturedArtifact,
} from "@/lib/capture/inline-hydrate";
import { CaptureConflict, captureV2 } from "@/lib/capture/v2-contract";
import { CAPTURE_V2_REQUEST_BYTES } from "@/lib/capture/v2-limits";
import { postgresCaptureStore } from "@/lib/capture/v2-postgres";
import { saveCaptureV2 } from "@/lib/capture/v2-save";
import { authenticateCaptureHeader } from "@/lib/session/guest-sandbox";
import { postgresLoginThrottleStore } from "@/lib/session/postgres-throttle";
import {
  GUEST_CAPTURE_WINDOW_SECONDS,
  GUEST_MAX_CAPTURES_PER_WINDOW,
} from "@/lib/session/tenancy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const throttleStore = postgresLoginThrottleStore(sql);

const reply = (body: unknown, status: number) =>
  Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      vary: "x-capture-secret",
      "x-content-type-options": "nosniff",
    },
  });

async function boundedJson(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > CAPTURE_V2_REQUEST_BYTES) {
    throw new Error("REQUEST_TOO_LARGE");
  }
  if (!request.body) throw new Error("INVALID_JSON");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > CAPTURE_V2_REQUEST_BYTES) {
        await reader.cancel();
        throw new Error("REQUEST_TOO_LARGE");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateCaptureHeader(sql, request.headers.get("x-capture-secret"));
  if (!auth.ok) {
    if (auth.reason === "guest_capture_limit_reached") {
      return reply({ error: "guest_capture_limit_reached" }, 429);
    }
    if (auth.reason === "capture_unavailable") {
      return reply({ error: "capture_unavailable" }, 503);
    }
    return reply({ error: "unauthorised" }, 401);
  }

  // Owner captures honor optional CAPTURE_V2 activation policy when configured;
  // Guest sandbox captures are always enabled for valid HTTPS URLs under strict quota caps.
  if (auth.role === "owner") {
    const activation = captureActivation(process.env);
    if (process.env.CAPTURE_V2_ENABLED === "false") {
      return reply({ error: "capture_v2_disabled" }, 503);
    }
    if (process.env.CAPTURE_V2_ACTIVATED_AT && !activation.enabled) {
      return reply({ error: "capture_v2_disabled" }, 503);
    }
  } else {
    try {
      const bucketKey = createHash("sha256")
        .update(`guest-capture:${auth.principalId}`)
        .digest("hex");
      const allowed = await throttleStore.consume({
        bucketKey,
        maxAttempts: GUEST_MAX_CAPTURES_PER_WINDOW,
        windowSeconds: GUEST_CAPTURE_WINDOW_SECONDS,
      });
      if (!allowed) {
        return reply({ error: "guest_capture_rate_limited" }, 429);
      }
    } catch {
      // Fail open on transient throttle issue
    }
  }

  const contentType = request.headers.get("content-type");
  if (contentType && contentType.split(";", 1)[0]!.trim().toLowerCase() !== "application/json") {
    return reply({ error: "invalid_capture" }, 415);
  }

  let input: unknown;
  try {
    input = await boundedJson(request);
  } catch (error) {
    return reply(
      { error: "invalid_capture" },
      error instanceof Error && error.message === "REQUEST_TOO_LARGE" ? 413 : 400,
    );
  }

  const parsed = captureV2.safeParse(input);
  if (!parsed.success) {
    return reply({ error: "invalid_capture" }, 400);
  }

  const store = postgresCaptureStore(
    sql,
    () => receiptCaptureWindow(process.env),
    () => null,
    auth.principalId,
  );

  try {
    const ack = await saveCaptureV2(store, parsed.data);

    if (!ack.replayed) {
      if (auth.role === "guest") {
        await sql`
          update auth.guest_capture_token
          set capture_count = capture_count + 1
          where id = ${auth.tokenId}::uuid
        `;
      }

      // Fast synchronous text extraction so the post is immediately searchable in The Street / Atlas / Walk.
      let embedTarget: { artifactId: string | null; embedText: string | null } = {
        artifactId: null,
        embedText: null,
      };
      try {
        embedTarget = await inlineHydrateCapturedArtifact(sql, {
          snapshotId: ack.snapshotId,
          html: parsed.data.html,
          sourceUrl: parsed.data.sourceUrl,
          kind: parsed.data.kind,
          reasonForNoticing: parsed.data.reasonForNoticing,
        });
      } catch {
        // Capture is already durably saved; background worker or retry can still parse.
      }

      // Non-blocking Gemini embedding via Vercel waitUntil / Next.js after()
      if (embedTarget.artifactId && embedTarget.embedText) {
        const artifactId = embedTarget.artifactId;
        const embedText = embedTarget.embedText;
        after(async () => {
          await inlineEmbedCapturedArtifact(sql, artifactId, embedText);
        });
      }

      return reply({ ...ack, processing: embedTarget.artifactId ? "succeeded" : ack.processing }, 200);
    }

    return reply(ack, 200);
  } catch (error) {
    return reply(
      { error: error instanceof CaptureConflict ? "request_payload_conflict" : "capture_unavailable" },
      error instanceof CaptureConflict ? 409 : 503,
    );
  }
}
