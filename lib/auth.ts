import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "@/lib/db";
import { getOwnerSessionRuntime, resolveAllowedSessionOrigins } from "@/lib/session/runtime";
import { postgresSessionStore } from "@/lib/session/postgres";
import { authenticateSession, sessionCookie, SESSION_COOKIE_V2 } from "@/lib/session/service";
import { dashboardRequestGuard } from "@/lib/session/dashboard-guard";
import type { SessionContext } from "@/lib/session/tenancy";

export type { SessionContext } from "@/lib/session/tenancy";

const sessionStore = postgresSessionStore(sql);

export function allowedSessionOrigins(): string[] {
  return resolveAllowedSessionOrigins();
}

export function isAllowedBrowserOrigin(request: Request): boolean {
  const allowed = allowedSessionOrigins();
  if (!allowed.length) return false;
  const safe = ["GET", "HEAD"].includes(request.method);
  const supplied = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return false;
  if (!safe) return supplied !== null && allowed.includes(supplied);
  if (supplied !== null && !allowed.includes(supplied)) return false;
  return true;
}

/**
 * Resolves a session token directly against Postgres without requiring OWNER_PASSWORD_HASH
 * or OWNER_SESSION_ORIGIN to be valid — preventing misconfigured owner env vars from
 * breaking guest sandbox sessions into an infinite login loop.
 */
async function resolveSessionToken(
  token: string | null,
  required: "read" | "write" = "read",
): Promise<SessionContext | null> {
  if (!token) return null;
  const grant = await authenticateSession(token, sessionStore, required);
  if (!grant) return null;
  if (grant.role === "guest") {
    return {
      principalId: grant.principalId.toLowerCase(),
      role: "guest",
      displayName: grant.displayName ?? null,
    };
  }
  const ownerPrincipalId = (process.env.OWNER_PRINCIPAL_ID ?? "").trim().toLowerCase();
  if (!ownerPrincipalId || grant.principalId.toLowerCase() !== ownerPrincipalId) {
    return null;
  }
  return {
    principalId: ownerPrincipalId,
    role: "owner",
    displayName: grant.displayName ?? "Owner",
  };
}

/** Resolve the authenticated Owner or Guest session from Next.js cookies without redirecting (memoized per request). */
export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const value = (await cookies()).get(SESSION_COOKIE_V2)?.value ?? null;
  if (!value) return null;
  try {
    return await resolveSessionToken(value, "read");
  } catch {
    return null;
  }
});

/** Resolve an API request's authenticated Owner or Guest session with CSRF origin checks. */
export async function authorizeApiSession(
  request: Request,
  options: { ownerOnly?: boolean; required?: "read" | "write" } = {},
): Promise<{ ok: true; session: SessionContext } | { ok: false; response: Response }> {
  const headers = {
    "cache-control": "no-store",
    vary: "Cookie, Authorization",
    "x-content-type-options": "nosniff",
  };
  if (!isAllowedBrowserOrigin(request)) {
    return { ok: false, response: Response.json({ error: "origin_not_allowed" }, { status: 403, headers }) };
  }
  const required = options.required ?? (["GET", "HEAD"].includes(request.method) ? "read" : "write");
  try {
    const session = await resolveSessionToken(sessionCookie(request), required);
    if (!session) {
      return { ok: false, response: Response.json({ error: "unauthorised" }, { status: 401, headers }) };
    }
    if (options.ownerOnly && session.role !== "owner") {
      return { ok: false, response: Response.json({ error: "owner_only" }, { status: 403, headers }) };
    }
    return { ok: true, session };
  } catch {
    return { ok: false, response: Response.json({ error: "session_unavailable" }, { status: 503, headers }) };
  }
}

/** Dashboard routes accept revocable owner sessions. Capture has its own guard. */
export async function unauthorisedResponse(request: Request): Promise<Response | null> {
  try {
    const allowed = allowedSessionOrigins();
    const supplied = request.headers.get("origin");
    const matchedOrigin = supplied && allowed.includes(supplied) ? supplied : (allowed[0] ?? "");
    return await dashboardRequestGuard(request, getOwnerSessionRuntime(), matchedOrigin);
  } catch {
    return Response.json({ error: "session_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

/** Owner-only guard for admin / bulk import / owner account endpoints. */
export async function ownerOnlyResponse(request: Request): Promise<Response | null> {
  const auth = await authorizeApiSession(request, { ownerOnly: true });
  return auth.ok ? null : auth.response;
}

/** Pages revalidate identity, permission, expiry and revocation on every request (sharing per-request cookie lookup). */
export async function requireSession(options: { nextPath?: string; ownerOnly?: boolean } = {}): Promise<SessionContext> {
  const value = (await cookies()).get(SESSION_COOKIE_V2)?.value ?? null;
  const fallback = options.ownerOnly
    ? "/login"
    : options.nextPath
      ? `/?next=${encodeURIComponent(options.nextPath)}`
      : "/";
  if (!value) redirect(fallback);
  let session: SessionContext | null = null;
  try {
    session = await getSessionContext();
  } catch {
    throw new Error("SESSION_UNAVAILABLE");
  }
  if (!session) redirect(fallback);
  if (options.ownerOnly && session.role !== "owner") redirect("/login");
  return session;
}
