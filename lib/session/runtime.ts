import "server-only";
import { sql } from "@/lib/db";
import { postgresOwnerSessionRuntime } from "./postgres-owner-runtime";

let runtime: ReturnType<typeof postgresOwnerSessionRuntime> | undefined;

export function resolveAllowedSessionOrigins(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const candidates = [
    env.OWNER_SESSION_ORIGIN,
    env.APP_URL,
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL.trim()}` : undefined,
    env.VERCEL_URL ? `https://${env.VERCEL_URL.trim()}` : undefined,
    env.VERCEL_BRANCH_URL ? `https://${env.VERCEL_BRANCH_URL.trim()}` : undefined,
  ];
  const valid: string[] = [];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw.trim());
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
      // skip invalid origin
    }
  }
  return valid;
}

/** Next loads private settings. One shared app pool; no DIRECT_URL runtime access. */
export function getOwnerSessionRuntime() {
  const origins = resolveAllowedSessionOrigins();
  return runtime ??= postgresOwnerSessionRuntime(sql, {
    origin: origins[0] ?? process.env.OWNER_SESSION_ORIGIN ?? "",
    allowedOrigins: origins.slice(1),
    ownerPrincipalId: process.env.OWNER_PRINCIPAL_ID ?? "",
    passwordHash: process.env.OWNER_PASSWORD_HASH ?? "",
  });
}
