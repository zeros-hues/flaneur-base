import { createHash } from "node:crypto";
import { z } from "zod";
import { authorizeApiSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { runMemoryQuery } from "@/lib/query/memory-runtime";
import { postgresLoginThrottleStore } from "@/lib/session/postgres-throttle";
import {
  GUEST_MAX_QUERIES_PER_WINDOW,
  GUEST_QUERY_WINDOW_SECONDS,
} from "@/lib/session/tenancy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const inputSchema = z.object({ query: z.string().trim().min(1).max(500) }).strict();
const headers = {
  "cache-control": "no-store",
  vary: "Cookie, Authorization",
  "x-content-type-options": "nosniff",
};

const throttleStore = postgresLoginThrottleStore(sql);

export async function POST(request: Request): Promise<Response> {
  const reply = (error: string, status: number) => Response.json({ error }, { status, headers });
  const auth = await authorizeApiSession(request, { required: "read" });
  if (!auth.ok) return auth.response;

  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return reply("json_required", 415);
  }
  const reader = request.body?.getReader();
  if (!reader) return reply("invalid_query", 400);

  let question: string;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8192) {
        await reader.cancel().catch(() => {});
        return reply("query_too_large", 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    question = inputSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))).query;
  } catch {
    return reply("invalid_query", 400);
  } finally {
    reader.releaseLock();
  }

  // Enforce per-guest query rate limit so public testers cannot exhaust Gemini/Groq quotas.
  if (auth.session.role === "guest") {
    try {
      const bucketKey = createHash("sha256")
        .update(`guest-query:${auth.session.principalId}`)
        .digest("hex");
      const allowed = await throttleStore.consume({
        bucketKey,
        maxAttempts: GUEST_MAX_QUERIES_PER_WINDOW,
        windowSeconds: GUEST_QUERY_WINDOW_SECONDS,
      });
      if (!allowed) {
        return reply("guest_query_rate_limited", 429);
      }
    } catch {
      // Fail open on transient throttle error rather than breaking search
    }
  }

  const wantsStream = request.headers.get("accept")?.includes("application/x-ndjson") ?? false;

  if (!wantsStream) {
    try {
      return Response.json(await runMemoryQuery(question, auth.session), { headers });
    } catch {
      return reply("query_unavailable", 503);
    }
  }

  const encoder = new TextEncoder();
  const startedAt = performance.now();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const push = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          // Stream closed by client
        }
      };
      try {
        const data = await runMemoryQuery(question, auth.session, {
          onProgress: (event) => push(event),
        });
        push({
          type: "done",
          elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
          data,
        });
      } catch {
        push({ type: "error", error: "query_unavailable" });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...headers,
      "content-type": "application/x-ndjson; charset=utf-8",
      "x-accel-buffering": "no",
    },
  });
}
