import { QuerySurface, type StreetDeskStats } from "@/components/query/QuerySurface";
import { GuestWelcomeCard } from "@/components/sandbox/GuestWelcomeCard";
import { getSessionContext } from "@/lib/auth";
import { sql } from "@/lib/db";
import {
  DEMO_SNAPSHOT_PRINCIPAL_ID,
  sanitizeNextPath,
  visiblePrincipals,
} from "@/lib/session/tenancy";

export const dynamic = "force-dynamic";

async function loadStreetDeskStats(principals: string[]): Promise<StreetDeskStats | null> {
  try {
    const [row] = await sql<{
      stampedArtifacts: number;
      stampedPeople: number;
      dormantTotal: number;
      linkedVoices: number;
    }[]>`
      select
        (select count(*)::int from public.object_ref r
         where r.kind = 'artifact' and r.archived_at is null and r.attention_tier = 'stamped'
           and r.owner_principal_id = any(${principals}::uuid[])
           and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "stampedArtifacts",
        (select count(*)::int from public.object_ref r
         where r.kind = 'person' and r.archived_at is null and r.attention_tier = 'stamped'
           and r.owner_principal_id = any(${principals}::uuid[])
           and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "stampedPeople",
        (select count(*)::int from public.object_ref r
         where r.kind in ('person', 'artifact') and r.archived_at is null and r.attention_tier = 'dormant'
           and r.owner_principal_id = any(${principals}::uuid[])
           and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "dormantTotal",
        (select count(distinct lower(trim(coalesce(p.name, a.author_headline_snapshot))))::int
         from public.artifact a
         join public.object_ref r on r.id = a.id and r.kind = 'artifact' and r.archived_at is null
           and r.attention_tier = 'stamped' and r.owner_principal_id = any(${principals}::uuid[])
         left join public.person p on p.id = a.person_id
         where coalesce(trim(p.name), trim(a.author_headline_snapshot), '') <> '') as "linkedVoices"
    `;
    if (!row) return null;
    return row;
  } catch {
    return null;
  }
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const session = await getSessionContext();

  if (!session) {
    const resolved = await searchParams;
    const nextPath = sanitizeNextPath(resolved?.next);
    const snapshotStats = await loadStreetDeskStats([DEMO_SNAPSHOT_PRINCIPAL_ID]);
    return (
      <GuestWelcomeCard
        snapshotPosts={snapshotStats?.stampedArtifacts ?? 2010}
        snapshotVoices={snapshotStats?.linkedVoices ?? 1386}
        nextPath={nextPath}
      />
    );
  }

  const stats = await loadStreetDeskStats(visiblePrincipals(session));
  return <QuerySurface deskStats={stats} />;
}
