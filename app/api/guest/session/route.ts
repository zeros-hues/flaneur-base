import { z } from "zod";
import { getSessionContext, isAllowedBrowserOrigin } from "@/lib/auth";
import { sql } from "@/lib/db";
import {
  clearSessionCookieHeader,
  createGuestSandboxSession,
  getGuestSandboxSummary,
  revokeCurrentSessionToken,
} from "@/lib/session/guest-sandbox";
import { sessionCookie } from "@/lib/session/service";
import { normalizeGuestDisplayName } from "@/lib/session/tenancy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = {
  "cache-control": "no-store",
  vary: "Cookie, Authorization",
  "x-content-type-options": "nosniff",
};

const createSchema = z.object({ name: z.string().min(1).max(80) }).strict();

export async function GET(): Promise<Response> {
  const session = await getSessionContext();
  if (!session) {
    return Response.json({ authenticated: false }, { status: 200, headers });
  }
  if (session.role === "owner") {
    return Response.json(
      {
        authenticated: true,
        role: "owner",
        displayName: session.displayName ?? "Owner",
        principalId: session.principalId,
      },
      { status: 200, headers },
    );
  }
  try {
    const summary = await getGuestSandboxSummary(sql, session.principalId);
    return Response.json(
      {
        authenticated: true,
        role: "guest",
        displayName: session.displayName ?? "Guest",
        principalId: session.principalId,
        summary,
      },
      { status: 200, headers },
    );
  } catch {
    return Response.json({ error: "sandbox_unavailable" }, { status: 503, headers });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedBrowserOrigin(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  }
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "json_required" }, { status: 415, headers });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400, headers });
  }
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ error: "invalid_name" }, { status: 400, headers });
  }
  const displayName = normalizeGuestDisplayName(parsed.data.name);
  if (!displayName) {
    return Response.json({ error: "invalid_name" }, { status: 400, headers });
  }

  try {
    const created = await createGuestSandboxSession(sql, displayName);
    return Response.json(
      {
        authenticated: true,
        role: "guest",
        displayName: created.displayName,
        principalId: created.principalId,
        expiresAt: created.expiresAt,
      },
      {
        status: 200,
        headers: { ...headers, "set-cookie": created.cookieHeader },
      },
    );
  } catch {
    return Response.json({ error: "session_unavailable" }, { status: 503, headers });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isAllowedBrowserOrigin(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  }
  try {
    await revokeCurrentSessionToken(sql, sessionCookie(request));
  } catch {
    // Still clear client cookie
  }
  return new Response(null, {
    status: 204,
    headers: { ...headers, "set-cookie": clearSessionCookieHeader() },
  });
}
