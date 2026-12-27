/**
 * Multi-tenant sandbox & frozen snapshot tenancy contract.
 *
 * Every memory object in `public.object_ref` (and tenant-keyed tables) belongs to one principal:
 * - DEMO_SNAPSHOT_PRINCIPAL_ID: frozen, read-only curated archive visible to Owner and all Guests.
 * - OWNER_PRINCIPAL_ID: Owner's private future records (visible ONLY to Owner).
 * - guest_principal_id: Isolated guest UUID (visible ONLY to that Guest, clearable anytime).
 */
export const DEMO_SNAPSHOT_PRINCIPAL_ID = "00000000-0000-4000-8000-000000000000";

export type SessionRole = "owner" | "guest";

export interface SessionContext {
  principalId: string;
  role: SessionRole;
  displayName: string | null;
}

export const GUEST_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const GUEST_MAX_CAPTURES = 25;
export const GUEST_QUERY_WINDOW_SECONDS = 10 * 60; // 10 minutes
export const GUEST_MAX_QUERIES_PER_WINDOW = 25;
export const GUEST_CAPTURE_WINDOW_SECONDS = 5 * 60; // 5 minutes
export const GUEST_MAX_CAPTURES_PER_WINDOW = 10;

export function visiblePrincipals(session: Pick<SessionContext, "principalId">): string[] {
  const id = session.principalId.toLowerCase();
  if (id === DEMO_SNAPSHOT_PRINCIPAL_ID) return [DEMO_SNAPSHOT_PRINCIPAL_ID];
  return [DEMO_SNAPSHOT_PRINCIPAL_ID, id];
}

export function isSnapshotPrincipal(principalId: string | null | undefined): boolean {
  return (principalId ?? "").toLowerCase() === DEMO_SNAPSHOT_PRINCIPAL_ID;
}

export function normalizeGuestDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/\s+/g, " ").replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (cleaned.length < 1 || cleaned.length > 40) return null;
  return cleaned;
}

export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  if (trimmed.startsWith("/login") || trimmed.startsWith("/api/")) return "/";
  return trimmed;
}
