import "server-only";
import { sql } from "@/lib/db";
import { postgresOwnerSessionRuntime } from "./postgres-owner-runtime";

let runtime: ReturnType<typeof postgresOwnerSessionRuntime> | undefined;

function resolveConfiguredOrigin(): string {
  const candidates = [
    process.env.OWNER_SESSION_ORIGIN,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" && parsed.pathname === "/") return parsed.origin;
    } catch {
      // skip invalid origin
    }
  }
  return process.env.OWNER_SESSION_ORIGIN ?? "";
}

/** Next loads private settings. One shared app pool; no DIRECT_URL runtime access. */
export function getOwnerSessionRuntime() {
  return runtime ??= postgresOwnerSessionRuntime(sql, {
    origin: resolveConfiguredOrigin(),
    ownerPrincipalId: process.env.OWNER_PRINCIPAL_ID ?? "",
    passwordHash: process.env.OWNER_PASSWORD_HASH ?? "",
  });
}
