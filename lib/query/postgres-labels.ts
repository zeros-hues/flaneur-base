import type postgres from "postgres";
import type { MemoryItem } from "./memory";

export interface MemoryLabelRow {
  id: string;
  kind: MemoryItem["kind"];
  label: string;
  author?: string | null;
  publishedAt?: string | null;
  ownerPrincipalId?: string;
}

export async function memoryLabelsInTransaction(
  tx: postgres.TransactionSql,
  ids: string[],
  allowedPrincipals?: string[] | null,
): Promise<MemoryLabelRow[]> {
  if (!ids.length) return [];
  const principals = allowedPrincipals?.length ? allowedPrincipals : null;
  const rows = await tx<{
    id: string;
    kind: MemoryItem["kind"];
    label: string;
    author: string | null;
    publishedAt: string | null;
    ownerPrincipalId: string;
  }[]>`
    select
      r.id,
      r.kind,
      r.owner_principal_id as "ownerPrincipalId",
      case
        when r.kind = 'person' then p.name
        when r.kind = 'artifact' then coalesce(a.body_text, a.source_url)
        else 'Recorded encounter'
      end as label,
      case
        when r.kind = 'artifact' then coalesce(ap.name, a.author_headline_snapshot)
        else null
      end as author,
      case
        when r.kind = 'artifact' then to_char(coalesce(a.published_at, a.captured_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        when r.kind = 'person' then to_char(p.first_captured_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        else null
      end as "publishedAt"
    from public.object_ref r
    left join public.person p on p.id = r.id
    left join public.artifact a on a.id = r.id
    left join public.person ap on ap.id = a.person_id
    where r.id = any(${ids}::uuid[])
      and r.archived_at is null
      and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
      and not exists (select 1 from public.object_alias former where former.former_object_id = r.id)
  `;
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    label: Array.from(row.label ?? row.kind).slice(0, 180).join(""),
    ownerPrincipalId: row.ownerPrincipalId,
    ...(row.author ? { author: row.author } : {}),
    ...(row.publishedAt ? { publishedAt: row.publishedAt } : {}),
  }));
}
