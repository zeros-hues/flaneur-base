// Standalone cleanup script for expired guest sandboxes (> 7 days past session expiry).
// Strictly excludes DEMO_SNAPSHOT_PRINCIPAL_ID and OWNER_PRINCIPAL_ID.
import postgres from "postgres";
import { databaseUrl } from "./phase0/environment.mjs";

const DEMO_SNAPSHOT_PRINCIPAL_ID = "00000000-0000-4000-8000-000000000000";

const client = postgres(databaseUrl("DATABASE_URL"), { max: 1, connect_timeout: 15, idle_timeout: 5 });
const ownerPrincipal = (process.env.OWNER_PRINCIPAL_ID ?? "").trim().toLowerCase();

try {
  const expired = await client`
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
    limit 100
  `;

  let purged = 0;
  for (const row of expired) {
    const pid = String(row.principalId).toLowerCase();
    if (pid === DEMO_SNAPSHOT_PRINCIPAL_ID || (ownerPrincipal && pid === ownerPrincipal)) continue;
    await client.begin("isolation level read committed", async (tx) => {
      await tx`set local statement_timeout = '20s'`;
      const objs = await tx`select id from public.object_ref where owner_principal_id = ${pid}::uuid`;
      const ids = objs.map((r) => r.id);
      await tx`delete from public.attention_event where stop_id in (select t.id from public.walk_stop t join public.walk_session s on s.id = t.session_id where s.owner_id = ${pid}::uuid)`;
      await tx`delete from public.walk_stop where session_id in (select id from public.walk_session where owner_id = ${pid}::uuid)`;
      await tx`delete from public.walk_session where owner_id = ${pid}::uuid`;
      await tx`delete from public.capture_request where owner_principal_id = ${pid}::uuid`;
      await tx`delete from public.processing_job where snapshot_id in (select id from public.snapshot where owner_principal_id = ${pid}::uuid)`;
      await tx`delete from public.note where owner_principal_id = ${pid}::uuid`;
      await tx`delete from public.saved_query where owner_principal_id = ${pid}::uuid`;
      if (ids.length > 0) {
        await tx`delete from public.observation_evidence where observation_id = any(${ids}::uuid[]) or supporting_observation_id = any(${ids}::uuid[])`;
        await tx`delete from public.observation where id = any(${ids}::uuid[])`;
        await tx`delete from public.encounter_object where encounter_id = any(${ids}::uuid[]) or object_id = any(${ids}::uuid[])`;
        await tx`delete from public.encounter where id = any(${ids}::uuid[])`;
        await tx`delete from public.concept_link where artifact_id = any(${ids}::uuid[])`;
        await tx`delete from public.relationship where from_object_id = any(${ids}::uuid[]) or to_object_id = any(${ids}::uuid[])`;
        await tx`delete from public.source_identity where owner_principal_id = ${pid}::uuid or object_id = any(${ids}::uuid[])`;
        await tx`delete from public.snapshot_representation where snapshot_id in (select id from public.snapshot where owner_principal_id = ${pid}::uuid)`;
        await tx`delete from public.snapshot where owner_principal_id = ${pid}::uuid`;
        await tx`delete from public.artifact where id = any(${ids}::uuid[])`;
        await tx`delete from public.person where id = any(${ids}::uuid[])`;
      }
      await tx`delete from auth.guest_capture_token where principal_id = ${pid}::uuid`;
      await tx`delete from auth.session where principal_id = ${pid}::uuid and role = 'guest'`;
    });
    purged += 1;
  }
  console.log(JSON.stringify({ status: "ok", purged_guests: purged }));
} finally {
  await client.end({ timeout: 2 });
}
