import { QuerySurface, type StreetDeskStats } from "@/components/query/QuerySurface";
import { requireSession } from "@/lib/auth";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

async function loadStreetDeskStats(): Promise<StreetDeskStats | null> {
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
           and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "stampedArtifacts",
        (select count(*)::int from public.object_ref r
         where r.kind = 'person' and r.archived_at is null and r.attention_tier = 'stamped'
           and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "stampedPeople",
        (select count(*)::int from public.object_ref r
         where r.kind in ('person', 'artifact') and r.archived_at is null and r.attention_tier = 'dormant'
           and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)) as "dormantTotal",
        (select count(distinct lower(trim(coalesce(p.name, a.author_headline_snapshot))))::int
         from public.artifact a
         join public.object_ref r on r.id = a.id and r.kind = 'artifact' and r.archived_at is null and r.attention_tier = 'stamped'
         left join public.person p on p.id = a.person_id
         where coalesce(trim(p.name), trim(a.author_headline_snapshot), '') <> '') as "linkedVoices"
    `;
    if (!row) return null;
    return row;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  await requireSession();
  const stats = await loadStreetDeskStats();
  return <QuerySurface deskStats={stats} />;
}
