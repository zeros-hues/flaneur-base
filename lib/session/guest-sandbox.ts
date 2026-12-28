import "server-only";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type postgres from "postgres";
import { issueSession, revokeSession, SESSION_COOKIE_V2 } from "./service";
import { postgresSessionStore } from "./postgres";
import {
  DEMO_SNAPSHOT_PRINCIPAL_ID,
  GUEST_MAX_CAPTURES,
  GUEST_SESSION_TTL_SECONDS,
  type SessionContext,
} from "./tenancy";

export const GUEST_TOKEN_PREFIX = "fln_guest_";

export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function buildSessionCookieHeader(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE_V2}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE_V2}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export async function createGuestSandboxSession(
  connection: ReturnType<typeof postgres>,
  displayName: string,
) {
  const principalId = randomUUID().toLowerCase();
  const store = postgresSessionStore(connection);
  const issued = await issueSession(
    {
      principalId,
      permission: "write",
      role: "guest",
      displayName,
      ttlSeconds: GUEST_SESSION_TTL_SECONDS,
    },
    store,
  );
  return {
    principalId,
    displayName,
    token: issued.token,
    expiresAt: issued.expiresAt,
    cookieHeader: buildSessionCookieHeader(issued.token, issued.cookie.maxAge),
  };
}

export async function revokeCurrentSessionToken(
  connection: ReturnType<typeof postgres>,
  token: string | null,
) {
  if (!token) return;
  await revokeSession(token, postgresSessionStore(connection));
}

export interface GuestSandboxSummary {
  guestArtifacts: number;
  guestPeople: number;
  guestSavesTotal: number;
  snapshotArtifacts: number;
  snapshotVoices: number;
  captureCount: number;
  maxCaptures: number;
  hasPairingToken: boolean;
}

const SNAPSHOT_STATS_TTL_MS = 5 * 60 * 1000;
let cachedSnapshotCounts:
  | {
      snapshotArtifacts: number;
      snapshotPeople: number;
      snapshotDormant: number;
      snapshotVoices: number;
      storedAt: number;
    }
  | null = null;

/** Cached aggregate counts for the immutable pre-seeded demo snapshot (5-minute TTL). */
export async function getFrozenSnapshotStats(connection: ReturnType<typeof postgres>) {
  if (cachedSnapshotCounts && Date.now() - cachedSnapshotCounts.storedAt < SNAPSHOT_STATS_TTL_MS) {
    return cachedSnapshotCounts;
  }
  const [row] = await connection<{
    snapshotArtifacts: number;
    snapshotPeople: number;
    snapshotDormant: number;
    snapshotVoices: number;
  }[]>`
    select
      (select count(*)::int from public.object_ref r
       where r.owner_principal_id = ${DEMO_SNAPSHOT_PRINCIPAL_ID}::uuid and r.kind = 'artifact'
         and r.archived_at is null and r.attention_tier = 'stamped'
         and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "snapshotArtifacts",
      (select count(*)::int from public.object_ref r
       where r.owner_principal_id = ${DEMO_SNAPSHOT_PRINCIPAL_ID}::uuid and r.kind = 'person'
         and r.archived_at is null and r.attention_tier = 'stamped'
         and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "snapshotPeople",
      (select count(*)::int from public.object_ref r
       where r.owner_principal_id = ${DEMO_SNAPSHOT_PRINCIPAL_ID}::uuid and r.kind in ('person', 'artifact')
         and r.archived_at is null and r.attention_tier = 'dormant'
         and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "snapshotDormant",
      (select count(distinct lower(trim(coalesce(p.name, a.author_headline_snapshot))))::int
       from public.artifact a
       join public.object_ref r on r.id = a.id and r.kind = 'artifact' and r.archived_at is null
         and r.attention_tier = 'stamped' and r.owner_principal_id = ${DEMO_SNAPSHOT_PRINCIPAL_ID}::uuid
       left join public.person p on p.id = a.person_id
       where coalesce(trim(p.name), trim(a.author_headline_snapshot), '') <> '') as "snapshotVoices"
  `;
  cachedSnapshotCounts = {
    snapshotArtifacts: row?.snapshotArtifacts ?? 0,
    snapshotPeople: row?.snapshotPeople ?? 0,
    snapshotDormant: row?.snapshotDormant ?? 0,
    snapshotVoices: row?.snapshotVoices ?? 0,
    storedAt: Date.now(),
  };
  return cachedSnapshotCounts;
}

export async function getGuestSandboxSummary(
  connection: ReturnType<typeof postgres>,
  principalId: string,
): Promise<GuestSandboxSummary> {
  const pid = principalId.toLowerCase();
  const [snapshot, guestRows] = await Promise.all([
    getFrozenSnapshotStats(connection),
    connection<{
      guestArtifacts: number;
      guestPeople: number;
      captureCount: number;
      maxCaptures: number;
      hasPairingToken: boolean;
    }[]>`
      select
        (select count(*)::int from public.object_ref r
         where r.owner_principal_id = ${pid}::uuid and r.kind = 'artifact' and r.archived_at is null) as "guestArtifacts",
        (select count(*)::int from public.object_ref r
         where r.owner_principal_id = ${pid}::uuid and r.kind = 'person' and r.archived_at is null) as "guestPeople",
        coalesce((select max(capture_count)::int from auth.guest_capture_token where principal_id = ${pid}::uuid), 0) as "captureCount",
        coalesce((select max(max_captures)::int from auth.guest_capture_token where principal_id = ${pid}::uuid), ${GUEST_MAX_CAPTURES}) as "maxCaptures",
        exists(
          select 1 from auth.guest_capture_token
          where principal_id = ${pid}::uuid and revoked_at is null and expires_at > clock_timestamp()
        ) as "hasPairingToken"
    `,
  ]);
  const counts = guestRows[0];
  const guestArtifacts = counts?.guestArtifacts ?? 0;
  const guestPeople = counts?.guestPeople ?? 0;
  return {
    guestArtifacts,
    guestPeople,
    guestSavesTotal: guestArtifacts + guestPeople,
    snapshotArtifacts: snapshot.snapshotArtifacts,
    snapshotVoices: snapshot.snapshotVoices,
    captureCount: counts?.captureCount ?? 0,
    maxCaptures: counts?.maxCaptures ?? GUEST_MAX_CAPTURES,
    hasPairingToken: counts?.hasPairingToken ?? false,
  };
}

/**
 * Issues a revocable, guest-scoped capture token (fln_guest_...) for Le Billet pairing.
 * Preserves prior cumulative capture_count so re-pairing cannot bypass the 25-capture cap.
 */
export async function issueGuestPairingToken(
  connection: ReturnType<typeof postgres>,
  session: SessionContext,
) {
  if (session.role !== "guest") {
    throw new Error("GUEST_SESSION_REQUIRED");
  }
  const pid = session.principalId.toLowerCase();
  const rawToken = `${GUEST_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const tokenHash = sha256Hex(rawToken);
  const id = randomUUID();

  const result = await connection.begin("isolation level read committed", async (tx) => {
    await tx`set local statement_timeout = '10s'`;
    await tx`set local lock_timeout = '3s'`;
    const [prior] = await tx<{ captureCount: number }[]>`
      select coalesce(max(capture_count), 0)::int as "captureCount"
      from auth.guest_capture_token
      where principal_id = ${pid}::uuid
    `;
    const carryCount = prior?.captureCount ?? 0;
    await tx`
      update auth.guest_capture_token
      set revoked_at = clock_timestamp()
      where principal_id = ${pid}::uuid and revoked_at is null
    `;
    const [row] = await tx<{ expiresAt: Date | string }[]>`
      with clock_now as (select clock_timestamp() as now)
      insert into auth.guest_capture_token
        (id, token_hash, principal_id, display_name, capture_count, max_captures, created_at, expires_at)
      select ${id}, ${tokenHash}, ${pid}::uuid, ${session.displayName}, ${carryCount},
        ${GUEST_MAX_CAPTURES}, now, now + (${GUEST_SESSION_TTL_SECONDS} * interval '1 second')
      from clock_now
      returning expires_at as "expiresAt"
    `;
    return {
      token: rawToken,
      captureCount: carryCount,
      maxCaptures: GUEST_MAX_CAPTURES,
      expiresAt: row?.expiresAt instanceof Date ? row.expiresAt.toISOString() : String(row?.expiresAt ?? ""),
    };
  });

  return result;
}

export type CapturePrincipalAuth =
  | { ok: true; role: "owner"; principalId: string }
  | {
      ok: true;
      role: "guest";
      principalId: string;
      tokenId: string;
      captureCount: number;
      maxCaptures: number;
    }
  | { ok: false; reason: "unauthorised" | "guest_capture_limit_reached" | "capture_unavailable" };

/**
 * Authenticates `x-capture-secret` for `/api/capture/v2`:
 * 1) Constant-time match against owner CAPTURE_SECRET -> routes to OWNER_PRINCIPAL_ID.
 * 2) Guest token (`fln_guest_*`) -> SHA-256 lookup in `auth.guest_capture_token` with cap enforcement.
 */
export async function authenticateCaptureHeader(
  connection: ReturnType<typeof postgres>,
  header: string | null,
): Promise<CapturePrincipalAuth> {
  if (!header) return { ok: false, reason: "unauthorised" };

  const ownerSecret = process.env.CAPTURE_SECRET;
  const ownerPrincipal = (process.env.OWNER_PRINCIPAL_ID ?? "").trim().toLowerCase();
  if (ownerSecret) {
    const a = createHash("sha256").update(header).digest();
    const b = createHash("sha256").update(ownerSecret).digest();
    if (timingSafeEqual(a, b)) {
      return {
        ok: true,
        role: "owner",
        principalId: ownerPrincipal || DEMO_SNAPSHOT_PRINCIPAL_ID,
      };
    }
  }

  if (!header.startsWith(GUEST_TOKEN_PREFIX) || header.length > 120) {
    return { ok: false, reason: "unauthorised" };
  }

  const hash = sha256Hex(header);
  try {
    const [row] = await connection<{
      id: string;
      principalId: string;
      captureCount: number;
      maxCaptures: number;
    }[]>`
      select id, principal_id as "principalId", capture_count as "captureCount", max_captures as "maxCaptures"
      from auth.guest_capture_token
      where token_hash = ${hash}
        and revoked_at is null
        and expires_at > clock_timestamp()
      limit 1
    `;
    if (!row) return { ok: false, reason: "unauthorised" };
    if (row.captureCount >= row.maxCaptures) {
      return { ok: false, reason: "guest_capture_limit_reached" };
    }
    return {
      ok: true,
      role: "guest",
      principalId: row.principalId.toLowerCase(),
      tokenId: row.id,
      captureCount: row.captureCount,
      maxCaptures: row.maxCaptures,
    };
  } catch {
    return { ok: false, reason: "capture_unavailable" };
  }
}

/**
 * Atomically deletes ONLY data owned by `guestPrincipalId`, leaving the frozen demo snapshot
 * and Owner's private archive 100% untouched.
 */
export async function clearGuestSaves(
  connection: ReturnType<typeof postgres>,
  guestPrincipalId: string,
): Promise<{ deletedObjects: number }> {
  const pid = guestPrincipalId.trim().toLowerCase();
  const ownerPrincipal = (process.env.OWNER_PRINCIPAL_ID ?? "").trim().toLowerCase();
  if (!pid || pid === DEMO_SNAPSHOT_PRINCIPAL_ID || (ownerPrincipal && pid === ownerPrincipal)) {
    throw new Error("PROTECTED_PRINCIPAL_CANNOT_BE_CLEARED");
  }

  return connection.begin("isolation level read committed", async (tx) => {
    await tx`set local statement_timeout = '20s'`;
    await tx`set local lock_timeout = '5s'`;
    await tx`select pg_advisory_xact_lock(1790703955, 1)`;

    const guestObjects = await tx<{ id: string; kind: string }[]>`
      select id, kind from public.object_ref where owner_principal_id = ${pid}::uuid
    `;
    const objIds = guestObjects.map((r) => r.id);

    // 1. Walk history owned by this guest (or stops pointing to guest objects)
    await tx`
      delete from public.attention_event
      where stop_id in (
        select t.id from public.walk_stop t
        join public.walk_session s on s.id = t.session_id
        where s.owner_id = ${pid}::uuid
           or (${objIds.length > 0} and t.object_id = any(${objIds}::uuid[]))
      )
    `;
    await tx`
      delete from public.walk_stop
      where session_id in (select id from public.walk_session where owner_id = ${pid}::uuid)
         or (${objIds.length > 0} and object_id = any(${objIds}::uuid[]))
    `;
    await tx`delete from public.walk_session where owner_id = ${pid}::uuid`;

    // 2. Capture requests, jobs, notes, saved queries owned by this guest
    await tx`delete from public.capture_request where owner_principal_id = ${pid}::uuid`;
    await tx`
      delete from public.processing_job
      where snapshot_id in (select id from public.snapshot where owner_principal_id = ${pid}::uuid)
    `;
    await tx`
      delete from public.processing_head
      where scope_key in (
        select 'parse:snapshot:' || id::text from public.snapshot where owner_principal_id = ${pid}::uuid
      )
    `;
    await tx`delete from public.note where owner_principal_id = ${pid}::uuid`;
    await tx`delete from public.saved_query where owner_principal_id = ${pid}::uuid`;

    if (objIds.length > 0) {
      // 3. Observation evidence / derivations / reviews / observations
      await tx`
        delete from public.observation_review
        where observation_id = any(${objIds}::uuid[]) or replacement_observation_id = any(${objIds}::uuid[])
      `;
      await tx`
        delete from public.observation_derivation
        where observation_id = any(${objIds}::uuid[]) or identity_observation_id = any(${objIds}::uuid[])
      `;
      await tx`
        delete from public.text_evidence
        where evidence_id in (
          select id from public.observation_evidence
          where observation_id = any(${objIds}::uuid[]) or supporting_observation_id = any(${objIds}::uuid[])
        )
      `;
      await tx`
        delete from public.observation_evidence
        where observation_id = any(${objIds}::uuid[]) or supporting_observation_id = any(${objIds}::uuid[])
      `;
      await tx`delete from public.observation where id = any(${objIds}::uuid[])`;

      // 4. Encounters & links
      await tx`
        delete from public.encounter_object
        where encounter_id = any(${objIds}::uuid[]) or object_id = any(${objIds}::uuid[])
      `;
      await tx`delete from public.encounter where id = any(${objIds}::uuid[])`;

      // 5. Concept links, relationships, source identities, specimens
      await tx`delete from public.concept_link where artifact_id = any(${objIds}::uuid[])`;
      await tx`
        delete from public.relationship
        where from_object_id = any(${objIds}::uuid[]) or to_object_id = any(${objIds}::uuid[])
      `;
      await tx`
        delete from public.source_identity
        where owner_principal_id = ${pid}::uuid or object_id = any(${objIds}::uuid[])
      `;
      await tx`
        delete from public.capture_specimen
        where artifact_id = any(${objIds}::uuid[]) or person_id = any(${objIds}::uuid[])
      `;
      await tx`delete from public.schedule where artifact_id = any(${objIds}::uuid[])`;

      // 6. Snapshots & representations belonging to guest
      await tx`
        delete from public.snapshot_representation
        where snapshot_id in (select id from public.snapshot where owner_principal_id = ${pid}::uuid)
      `;
      await tx`delete from public.snapshot where owner_principal_id = ${pid}::uuid`;

      // 7. Subtypes (triggers automatically unregister matching public.object_ref rows)
      await tx`delete from public.artifact where id = any(${objIds}::uuid[])`;
      await tx`delete from public.role where person_id = any(${objIds}::uuid[])`;
      await tx`delete from public.education where person_id = any(${objIds}::uuid[])`;
      await tx`delete from public.section_coverage where person_id = any(${objIds}::uuid[])`;
      await tx`delete from public.person where id = any(${objIds}::uuid[])`;
    } else {
      await tx`
        delete from public.snapshot_representation
        where snapshot_id in (select id from public.snapshot where owner_principal_id = ${pid}::uuid)
      `;
      await tx`delete from public.snapshot where owner_principal_id = ${pid}::uuid`;
      await tx`delete from public.source_identity where owner_principal_id = ${pid}::uuid`;
    }

    // Reset capture_count on active tokens so tester can keep testing cleanly after clearing
    await tx`
      update auth.guest_capture_token
      set capture_count = 0
      where principal_id = ${pid}::uuid and revoked_at is null
    `;

    return { deletedObjects: objIds.length };
  });
}

/**
 * Purges expired/abandoned guest sandboxes (older than 7 days past session expiry).
 * Strictly excludes DEMO_SNAPSHOT_PRINCIPAL_ID and OWNER_PRINCIPAL_ID.
 */
export async function cleanupExpiredGuests(
  connection: ReturnType<typeof postgres>,
): Promise<{ purgedPrincipals: number; deletedObjects: number }> {
  const ownerPrincipal = (process.env.OWNER_PRINCIPAL_ID ?? "").trim().toLowerCase();
  const expired = await connection<{ principalId: string }[]>`
    select distinct s.principal_id as "principalId"
    from auth.session s
    where s.role = 'guest'
      and s.expires_at < clock_timestamp() - interval '7 days'
      and not exists (
        select 1 from auth.session active
        where active.principal_id = s.principal_id
          and active.revoked_at is null
          and active.expires_at > clock_timestamp()
      )
    limit 50
  `;

  let purgedPrincipals = 0;
  let deletedObjects = 0;
  for (const row of expired) {
    const pid = row.principalId.toLowerCase();
    if (pid === DEMO_SNAPSHOT_PRINCIPAL_ID || (ownerPrincipal && pid === ownerPrincipal)) continue;
    const res = await clearGuestSaves(connection, pid);
    await connection`delete from auth.guest_capture_token where principal_id = ${pid}::uuid`;
    await connection`delete from auth.session where principal_id = ${pid}::uuid and role = 'guest'`;
    purgedPrincipals += 1;
    deletedObjects += res.deletedObjects;
  }
  return { purgedPrincipals, deletedObjects };
}
