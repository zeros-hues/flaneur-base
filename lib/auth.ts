import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getOwnerSessionRuntime } from "@/lib/session/runtime";
import { SESSION_COOKIE_V2 } from "@/lib/session/service";
import { dashboardRequestGuard } from "@/lib/session/dashboard-guard";
import type { SessionContext } from "@/lib/session/tenancy";

export type { SessionContext } from "@/lib/session/tenancy";

export function allowedSessionOrigins(): string[] {
  const candidates = [
    process.env.OWNER_SESSION_ORIGIN,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  const valid: string[] = [];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (
        parsed.protocol === "https:" &&
        !parsed.username &&
        !parsed.password &&
        parsed.pathname === "/" &&
        !parsed.search &&
        !parsed.hash
      ) {
        if (!valid.includes(parsed.origin)) valid.push(parsed.origin);
      }
    } catch {
      // ignore invalid candidate
    }
  }
  return valid;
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

/** Resolve the authenticated Owner or Guest session from Next.js cookies without redirecting. */
export async function getSessionContext(): Promise<SessionContext | null> {
  const value = (await cookies()).get(SESSION_COOKIE_V2)?.value;
  if (!value) return null;
  try {
    return await getOwnerSessionRuntime().resolveSession(
      new Request("https://session.internal", {
        headers: { cookie: SESSION_COOKIE_V2 + "=" + value },
      }),
      "read",
    );
  } catch {
    return null;
  }
}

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
    const session = await getOwnerSessionRuntime().resolveSession(request, required);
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

/** Dashboard routes accept revocable owner or guest sessions. Capture has its own guard. */
export async function unauthorisedResponse(request: Request): Promise<Response | null> {
  try {
    const allowed = allowedSessionOrigins();
    const supplied = request.headers.get("origin");
    const matchedOrigin =
      supplied && allowed.includes(supplied)
        ? supplied
        : (process.env.OWNER_SESSION_ORIGIN ?? allowed[0] ?? "");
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

/** Pages revalidate identity, permission, expiry and revocation on every request. */
export async function requireSession(options: { nextPath?: string; ownerOnly?: boolean } = {}): Promise<SessionContext> {
  const value = (await cookies()).get(SESSION_COOKIE_V2)?.value;
  const fallback = options.ownerOnly
    ? "/login"
    : options.nextPath
      ? `/?next=${encodeURIComponent(options.nextPath)}`
      : "/";
  if (!value) redirect(fallback);
  let session: SessionContext | null = null;
  try {
    session = await getOwnerSessionRuntime().resolveSession(
      new Request("https://session.internal", {
        headers: { cookie: SESSION_COOKIE_V2 + "=" + value },
      }),
      "read",
    );
  } catch {
    throw new Error("SESSION_UNAVAILABLE");
  }
  if (!session) redirect(fallback);
  if (options.ownerOnly && session.role !== "owner") redirect("/login");
  return session;
}
