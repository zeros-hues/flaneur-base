// Step 1: retrieves the posts and person syntheses most similar to a question.
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  completenessRankMultiplier,
  derivePersonCompleteness,
  type PersonCompletenessState,
} from "@/lib/memory/completeness";
import { activePerson,activeArtifact } from "@/lib/memory/eligibility";
import { embed, toVectorLiteral } from "@/lib/enrich/gemini";

export const ASK_LIMIT = 12;
/** Documents below this cosine similarity to the question are not retrieved. Calibrated on live data. */
export const ASK_MIN_SIMILARITY = 0.6;

export interface Retrieved {
  kind: "post" | "synthesis";
  artifactId: string | null;
  personId: string;
  personName: string;
  text: string;
  capturedAt: Date;
  similarity: number;
  completenessState?: PersonCompletenessState;
}

interface Row {
  kind: "post" | "synthesis";
  artifact_id: string | null;
  person_id: string;
  person_name: string;
  text: string;
  captured_at: string | Date;
  similarity: number;
  person_headline: string | null;
  person_about: string | null;
  person_synced_at: string | Date | null;
  has_roles: boolean;
  has_artifacts: boolean;
  [key: string]: unknown;
}

/**
 * Both sources were embedded as RETRIEVAL_DOCUMENT, so their similarities share a scale and
 * can be ranked together. Only person-authored posts are searched. Ordering by the similarity
 * expression keeps the planner off the ivfflat indexes (poor recall on small tables).
 */
export async function retrieve(question: string, minSimilarity = ASK_MIN_SIMILARITY): Promise<Retrieved[]> {
  const [vector] = await embed([question], "RETRIEVAL_QUERY");
  if (!vector) throw new Error("question embedding failed");
  const q = sql`${toVectorLiteral(vector)}::vector`;

  const rows = await db.execute<Row>(sql`
    select * from (
      select 'post' as kind, a.id as artifact_id, p.id as person_id, p.name as person_name,
        a.body_text as text, a.captured_at, 1 - (a.item_embedding <=> ${q}) as similarity,
        p.headline as person_headline, p.about as person_about, p.last_profile_sync_at as person_synced_at,
        exists(select 1 from public.role ro where ro.person_id = p.id) as has_roles,
        true as has_artifacts
      from artifact a join person p on p.id = a.person_id
      where ${activeArtifact(sql`a.id`,sql`a.person_id`)} and a.type = 'post' and a.item_embedding is not null and a.body_text is not null
      union all
      select 'synthesis', null, p.id, p.name, p.synthesis,
        coalesce(p.last_profile_sync_at, p.first_captured_at), 1 - (p.profile_embedding <=> ${q}),
        p.headline, p.about, p.last_profile_sync_at,
        exists(select 1 from public.role ro where ro.person_id = p.id),
        exists(select 1 from public.artifact a2 where a2.person_id = p.id)
      from person p
      where ${activePerson(sql`p.id`)} and p.profile_embedding is not null and p.synthesis is not null
    ) docs
    where similarity >= ${minSimilarity}
    order by similarity desc
    limit ${ASK_LIMIT}`);

  return rows
    .map((r) => {
      const completenessState = derivePersonCompleteness({
        headline: r.person_headline,
        about: r.person_about,
        lastProfileSyncAt: r.person_synced_at,
        roleCount: r.has_roles ? 1 : 0,
        linkedArtifactCount: r.has_artifacts ? 1 : 0,
      });
      const baseSimilarity = Number(r.similarity);
      const weightedSimilarity =
        r.kind === "synthesis"
          ? Math.round(baseSimilarity * completenessRankMultiplier(completenessState) * 1000) / 1000
          : baseSimilarity;
      return {
        kind: r.kind,
        artifactId: r.artifact_id,
        personId: r.person_id,
        personName: r.person_name,
        text: r.text,
        capturedAt: new Date(r.captured_at),
        similarity: weightedSimilarity,
        completenessState,
      };
    })
    .sort((a, b) => b.similarity - a.similarity);
}

/** Total posts and people: the size of the city a question is asked of. */
export async function corpusSize(): Promise<number> {
  const [row] = await db.execute<{ n: string }>(
    sql`select (select count(*) from artifact a where ${activeArtifact(sql`a.id`,sql`a.person_id`)}) +
      (select count(*) from person p where ${activePerson(sql`p.id`)}) as n`,
  );
  return Number(row?.n ?? 0);
}
