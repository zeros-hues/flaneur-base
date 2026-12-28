import "server-only";
import { sql } from "@/lib/db";
import {
  DORMANT_POST_SYNTHESIS_FIELD_KEY,
  PERSON_SYNTHESIS_FIELD_KEY,
} from "@/lib/processing/synthesis-prompts";
import {
  buildAtlasModel,
  type AtlasArtifactInput,
  type AtlasModel,
  type AtlasPersonInput,
} from "./clusters";

/**
 * Loads active, canonical, strictly 'stamped' People & Artifacts for Page 03: Atlas (FL-03).
 * Dormant bulk-imported records are never placed on the map; only their aggregate count is
 * returned for the quiet substratum footnote.
 */
export async function loadAtlas(allowedPrincipals?: string[] | null): Promise<AtlasModel> {
  const principals = allowedPrincipals?.length ? allowedPrincipals : null;
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    await tx`set local statement_timeout = '10s'`;

    const [peopleRows, artifactRows, dormantCounts] = await Promise.all([
      tx<{
        id: string;
        name: string;
        headline: string | null;
        location: string | null;
        photoUrl: string | null;
        domain: string | null;
        organisation: string | null;
        specimenSnapshotId: string | null;
        concepts: string[] | null;
        synthesisThemes: string[] | null;
        savedAt: string | null;
      }[]>`
        with scoped_people as (
          select p.id, p.name, p.headline, p.location, p.photo_url, p.first_captured_at
          from public.person p
          join public.object_ref r on r.id = p.id
            and r.kind = 'person'
            and r.archived_at is null
            and r.attention_tier = 'stamped'
          where (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
            and not exists (select 1 from public.object_alias a where a.former_object_id = p.id)
          order by p.first_captured_at desc, p.id asc
          limit 500
        ),
        primary_role as (
          select distinct on (rl.person_id)
            rl.person_id,
            rl.domain,
            org.display_name as organisation
          from public.role rl
          left join public.organisation org on org.id = rl.organisation_id
          where rl.person_id in (select id from scoped_people)
          order by rl.person_id, rl.is_primary desc, rl.is_current desc, rl.sort_index asc
        ),
        latest_specimen as (
          select distinct on (cs.person_id)
            cs.person_id,
            cs.snapshot_id
          from public.capture_specimen cs
          where cs.kind = 'person' and cs.person_id in (select id from scoped_people)
          order by cs.person_id, cs.extracted_at desc
        ),
        person_concepts as (
          select rel.from_object_id as person_id, array_agg(distinct c.label) as concepts
          from public.relationship rel
          join public.concept c on c.id = rel.to_object_id
          where rel.predicate = 'associated_with_concept'
            and rel.state = 'active'
            and rel.from_object_id in (select id from scoped_people)
          group by rel.from_object_id
        ),
        person_synthesis as (
          select distinct on (o.subject_id)
            o.subject_id as person_id,
            array(select jsonb_array_elements_text(o.structured_value->'recurring_themes')) as themes
          from public.observation o
          join public.object_ref orf on orf.id = o.id and orf.archived_at is null
          where o.subject_id in (select id from scoped_people)
            and o.truth_layer = 'inferred'
            and o.field_key = ${PERSON_SYNTHESIS_FIELD_KEY}
            and jsonb_typeof(o.structured_value->'recurring_themes') = 'array'
            and not exists (select 1 from public.observation newer where newer.supersedes_id = o.id)
          order by o.subject_id, o.recorded_at desc
        )
        select
          p.id,
          p.name,
          p.headline,
          p.location,
          p.photo_url as "photoUrl",
          to_char(p.first_captured_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "savedAt",
          pr.domain,
          pr.organisation,
          ls.snapshot_id as "specimenSnapshotId",
          pc.concepts,
          ps.themes as "synthesisThemes"
        from scoped_people p
        left join primary_role pr on pr.person_id = p.id
        left join latest_specimen ls on ls.person_id = p.id
        left join person_concepts pc on pc.person_id = p.id
        left join person_synthesis ps on ps.person_id = p.id
        order by p.first_captured_at desc, p.id asc
      `,
      tx<{
        id: string;
        bodyText: string | null;
        authorHeadline: string | null;
        personId: string | null;
        personName: string | null;
        sourceUrl: string;
        hashtags: string[] | null;
        specimenSnapshotId: string | null;
        concepts: string[] | null;
        synthesisConcepts: string[] | null;
        savedAt: string | null;
      }[]>`
        with scoped_artifacts as (
          select
            a.id,
            left(a.body_text, 240) as body_preview,
            a.author_headline_snapshot,
            a.person_id,
            a.source_url,
            a.hashtags,
            a.captured_at
          from public.artifact a
          join public.object_ref r on r.id = a.id
            and r.kind = 'artifact'
            and r.archived_at is null
            and r.attention_tier = 'stamped'
          where (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
            and not exists (select 1 from public.object_alias al where al.former_object_id = a.id)
          order by a.captured_at desc, a.id asc
          limit 1000
        ),
        latest_specimen as (
          select distinct on (cs.artifact_id)
            cs.artifact_id,
            cs.snapshot_id
          from public.capture_specimen cs
          where cs.kind = 'artifact' and cs.artifact_id in (select id from scoped_artifacts)
          order by cs.artifact_id, cs.extracted_at desc
        ),
        artifact_concepts as (
          select cl.artifact_id, array_agg(distinct c.label) as concepts
          from public.concept_link cl
          join public.concept c on c.id = cl.concept_id
          where cl.artifact_id in (select id from scoped_artifacts)
          group by cl.artifact_id
        ),
        artifact_synthesis as (
          select distinct on (o.subject_id)
            o.subject_id as artifact_id,
            array(select jsonb_array_elements_text(o.structured_value->'concepts_and_domains')) as concepts
          from public.observation o
          join public.object_ref orf on orf.id = o.id and orf.archived_at is null
          where o.subject_id in (select id from scoped_artifacts)
            and o.truth_layer = 'inferred'
            and o.field_key = ${DORMANT_POST_SYNTHESIS_FIELD_KEY}
            and jsonb_typeof(o.structured_value->'concepts_and_domains') = 'array'
            and not exists (select 1 from public.observation newer where newer.supersedes_id = o.id)
          order by o.subject_id, o.recorded_at desc
        )
        select
          a.id,
          a.body_preview as "bodyText",
          a.author_headline_snapshot as "authorHeadline",
          a.person_id as "personId",
          p.name as "personName",
          a.source_url as "sourceUrl",
          a.hashtags,
          to_char(a.captured_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "savedAt",
          ls.snapshot_id as "specimenSnapshotId",
          ac.concepts,
          asyn.concepts as "synthesisConcepts"
        from scoped_artifacts a
        left join public.person p on p.id = a.person_id
        left join latest_specimen ls on ls.artifact_id = a.id
        left join artifact_concepts ac on ac.artifact_id = a.id
        left join artifact_synthesis asyn on asyn.artifact_id = a.id
        order by a.captured_at desc, a.id asc
      `,
      tx<{ kind: string; count: number }[]>`
        select r.kind, count(*)::int as count
        from public.object_ref r
        where r.archived_at is null
          and r.attention_tier = 'dormant'
          and r.kind in ('person', 'artifact')
          and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
          and not exists (select 1 from public.object_alias al where al.former_object_id = r.id)
        group by r.kind
      `,
    ]);

    const people: AtlasPersonInput[] = peopleRows.map((row) => ({
      id: row.id,
      name: row.name,
      headline: row.headline,
      location: row.location,
      domain: row.domain,
      organisation: row.organisation,
      specimenSnapshotId: row.specimenSnapshotId,
      photoUrl: row.photoUrl,
      concepts: row.concepts ?? [],
      synthesisThemes: row.synthesisThemes ?? [],
      savedAt: row.savedAt,
    }));

    const artifacts: AtlasArtifactInput[] = artifactRows.map((row) => {
      const firstLine = (row.bodyText ?? "").split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
      const mergedConcepts = Array.from(
        new Set([
          ...(row.concepts ?? []),
          ...(row.synthesisConcepts ?? []),
          ...(row.hashtags ?? []).slice(0, 4).map((h) => h.replace(/^#/, "").trim()),
        ].filter(Boolean)),
      );
      return {
        id: row.id,
        title: firstLine || row.authorHeadline || row.sourceUrl,
        authorName: row.personName ?? row.authorHeadline,
        personId: row.personId,
        sourceUrl: row.sourceUrl,
        specimenSnapshotId: row.specimenSnapshotId,
        concepts: mergedConcepts,
        savedAt: row.savedAt,
      };
    });

    const dormantPeopleCount = dormantCounts.find((r) => r.kind === "person")?.count ?? 0;
    const dormantArtifactCount = dormantCounts.find((r) => r.kind === "artifact")?.count ?? 0;

    return buildAtlasModel({
      people,
      artifacts,
      dormantPeopleCount,
      dormantArtifactCount,
    });
  });
}
