import type postgres from "postgres";
import { embed, toVectorLiteral } from "../enrich/gemini";
import {
  completenessRankMultiplier,
  derivePersonCompleteness,
  type PersonCompletenessState,
} from "../memory/completeness";
import type { SemanticCandidate, SemanticConceptMatch } from "./semantic-types";
import { SCORING_CONFIG } from "./scoring-config";

function extractDomain(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

const QUERY_EMBED_CACHE_MAX = 200;
const QUERY_EMBED_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const queryEmbedCache = new Map<
  string,
  { queryVector: number[]; conceptQueryVector: number[]; storedAt: number }
>();
const inFlightEmbeds = new Map<
  string,
  Promise<{ queryVector: number[]; conceptQueryVector: number[] } | null>
>();

function readCachedQueryVectors(normalizedKey: string): { queryVector: number[]; conceptQueryVector: number[] } | null {
  const hit = queryEmbedCache.get(normalizedKey);
  if (!hit) return null;
  if (Date.now() - hit.storedAt > QUERY_EMBED_CACHE_TTL_MS) {
    queryEmbedCache.delete(normalizedKey);
    return null;
  }
  // Refresh LRU order
  queryEmbedCache.delete(normalizedKey);
  queryEmbedCache.set(normalizedKey, hit);
  return { queryVector: hit.queryVector, conceptQueryVector: hit.conceptQueryVector };
}

function writeCachedQueryVectors(
  normalizedKey: string,
  queryVector: number[],
  conceptQueryVector: number[],
): void {
  if (queryEmbedCache.has(normalizedKey)) queryEmbedCache.delete(normalizedKey);
  queryEmbedCache.set(normalizedKey, { queryVector, conceptQueryVector, storedAt: Date.now() });
  if (queryEmbedCache.size > QUERY_EMBED_CACHE_MAX) {
    const oldestKey = queryEmbedCache.keys().next().value;
    if (oldestKey !== undefined) queryEmbedCache.delete(oldestKey);
  }
}

/**
 * Resolves (and LRU-caches / deduplicates in-flight) both query embeddings for a search string.
 * Call early in parallel with LLM query planning so embedding RTT overlaps with Groq/Gemini planning.
 */
export async function resolveQueryVectors(
  queryText: string,
): Promise<{ queryVector: number[]; conceptQueryVector: number[] } | null> {
  const normalizedQuery = queryText.trim().replace(/\s+/g, " ");
  if (!normalizedQuery) return null;
  const cacheKey = normalizedQuery.toLowerCase();

  const cached = readCachedQueryVectors(cacheKey);
  if (cached) return cached;

  const existing = inFlightEmbeds.get(cacheKey);
  if (existing) return existing;

  const work = (async () => {
    try {
      const [[qVec], [cVec]] = await Promise.all([
        embed([normalizedQuery], "RETRIEVAL_QUERY"),
        embed([normalizedQuery], "SEMANTIC_SIMILARITY"),
      ]);
      if (qVec && cVec) {
        writeCachedQueryVectors(cacheKey, qVec, cVec);
        return { queryVector: qVec, conceptQueryVector: cVec };
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightEmbeds.delete(cacheKey);
    }
  })();

  inFlightEmbeds.set(cacheKey, work);
  return work;
}

/**
 * Top-K semantic candidate generation in PostgreSQL using pgvector.
 * 
 * Rules:
 * - Query text is embedded using Gemini (RETRIEVAL_QUERY for artifacts/people, SEMANTIC_SIMILARITY for concepts).
 * - Query embeddings are LRU-cached (24h TTL, max 200 queries) and in-flight deduplicated.
 * - Queries are bounded to top-50 artifacts / top-25 people & concepts and executed in parallel.
 * - Results are ephemeral candidates for Resurface ranking, NEVER graph facts or observations.
 * - If Gemini or pgvector is unavailable, fails gracefully returning [] so retrieval degrades safely.
 */
export async function generateSemanticCandidates(
  sql: postgres.TransactionSql,
  queryText: string,
  allowedPrincipals?: string[] | null,
): Promise<SemanticCandidate[]> {
  const normalizedQuery = queryText.trim().replace(/\s+/g, " ");
  if (!normalizedQuery) return [];
  const principals = allowedPrincipals?.length ? allowedPrincipals : null;

  const vectors = await resolveQueryVectors(normalizedQuery);
  if (!vectors) return [];
  const { queryVector, conceptQueryVector } = vectors;

  const qLiteral = sql`${toVectorLiteral(queryVector)}::vector`;
  const cLiteral = sql`${toVectorLiteral(conceptQueryVector)}::vector`;

  // Execute all 3 independent pgvector ANN scans concurrently inside the read-only transaction.
  const [artifactRows, personRows, conceptRows] = await Promise.all([
    sql<{
      id: string;
      personId: string | null;
      sourceUrl: string | null;
      similarity: number;
    }[]>`
      select a.id, a.person_id as "personId", a.source_url as "sourceUrl",
             1 - (a.item_embedding <=> ${qLiteral}) as similarity
      from public.artifact a
      join public.object_ref r on r.id = a.id and r.kind = 'artifact' and r.archived_at is null and r.attention_tier = 'stamped'
      where a.item_embedding is not null
        and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
        and not exists (select 1 from public.object_alias alias where alias.former_object_id = a.id)
      order by a.item_embedding <=> ${qLiteral} asc
      limit 50
    `,
    sql<{
      id: string;
      similarity: number;
    }[]>`
      select p.id,
             1 - (p.profile_embedding <=> ${qLiteral}) as similarity
      from public.person p
      join public.object_ref r on r.id = p.id and r.kind = 'person' and r.archived_at is null and r.attention_tier = 'stamped'
      where p.profile_embedding is not null
        and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
        and not exists (select 1 from public.object_alias alias where alias.former_object_id = p.id)
      order by p.profile_embedding <=> ${qLiteral} asc
      limit 25
    `,
    sql<{
      id: string;
      label: string;
      similarity: number;
    }[]>`
      select c.id, c.label,
             1 - (c.embedding <=> ${cLiteral}) as similarity
      from public.concept c
      join public.object_ref r on r.id = c.id and r.kind = 'concept' and r.archived_at is null
      where c.embedding is not null
        and not exists (select 1 from public.object_alias alias where alias.former_object_id = c.id)
      order by c.embedding <=> ${cLiteral} asc
      limit 25
    `,
  ]);

  const candidatesById = new Map<string, SemanticCandidate>();

  // Add Artifacts
  for (const row of artifactRows) {
    const sim = Number(row.similarity);
    candidatesById.set(row.id, {
      id: row.id,
      score: sim,
      kind: "artifact",
      source: "artifact_embedding",
      authorId: row.personId ?? undefined,
      sourceDomain: extractDomain(row.sourceUrl),
    });
  }

  // Add People
  for (const row of personRows) {
    const sim = Number(row.similarity);
    const existing = candidatesById.get(row.id);
    if (!existing || sim > existing.score) {
      candidatesById.set(row.id, {
        id: row.id,
        score: sim,
        kind: "person",
        source: "profile_embedding",
      });
    }
  }

  // Filter strong concepts (>= conceptMatchFloor)
  const strongConcepts = conceptRows.filter((c) => Number(c.similarity) >= SCORING_CONFIG.floors.conceptMatchFloor);
  if (strongConcepts.length > 0) {
    const conceptIds = strongConcepts.map((c) => c.id);
    const conceptMap = new Map(strongConcepts.map((c) => [c.id, { label: c.label, score: Number(c.similarity) }]));

    // Fetch concept-bridged artifacts & people in parallel.
    const [linkedArtifacts, associatedPeople] = await Promise.all([
      sql<{
        artifactId: string;
        conceptId: string;
        personId: string | null;
        sourceUrl: string | null;
        similarity: number;
      }[]>`
        select l.artifact_id as "artifactId", l.concept_id as "conceptId",
               artifact.person_id as "personId", artifact.source_url as "sourceUrl",
               case when artifact.item_embedding is not null then 1 - (artifact.item_embedding <=> ${qLiteral}) else 0 end as similarity
        from public.concept_link l
        join public.artifact artifact on artifact.id=l.artifact_id
        join public.object_ref r on r.id = l.artifact_id and r.kind = 'artifact' and r.archived_at is null and r.attention_tier = 'stamped'
        where l.concept_id = any(${conceptIds})
          and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
          and (artifact.migration_key not like 'capture-source-v1:%' or artifact.migration_key is null or exists(
            select 1 from public.observation o join public.processing_head h
              on h.scope_key='enrich:object:'||artifact.id::text and h.input_fingerprint=o.structured_value->>'inputFingerprint'
            join public.processing_job job on job.scope_key=h.scope_key and job.input_fingerprint=h.input_fingerprint and job.state='succeeded'
            join public.processing_head parsed on parsed.scope_key='parse:snapshot:'||(o.structured_value->>'snapshotId')
              and parsed.input_fingerprint=o.structured_value->>'parseFingerprint'
            join public.object_ref proof on proof.id=o.id and proof.archived_at is null
            where o.subject_id=artifact.id and o.field_key='capture_concept' and o.truth_layer='inferred'
              and o.structured_value->>'conceptId'=l.concept_id::text
              and not exists(select 1 from public.observation_review review where review.observation_id=o.id)
              and not exists(select 1 from public.observation newer where newer.supersedes_id=o.id)))
        limit 100
      `,
      sql<{
        personId: string;
        conceptId: string;
        similarity: number;
      }[]>`
        select r.from_object_id as "personId", r.to_object_id as "conceptId",
               case when person.profile_embedding is not null then 1 - (person.profile_embedding <=> ${qLiteral}) else 0 end as similarity
        from public.relationship r
        join public.person person on person.id = r.from_object_id
        join public.object_ref p on p.id = r.from_object_id and p.kind = 'person' and p.archived_at is null and p.attention_tier = 'stamped'
        where r.predicate = 'associated_with_concept' and r.state = 'active'
          and (${principals}::uuid[] is null or p.owner_principal_id = any(${principals}::uuid[]))
          and r.to_object_id = any(${conceptIds})
        limit 100
      `,
    ]);

    for (const link of linkedArtifacts) {
      const c = conceptMap.get(link.conceptId);
      if (!c) continue;
      const conceptMatch: SemanticConceptMatch = { conceptId: link.conceptId, label: c.label, score: c.score };
      const existing = candidatesById.get(link.artifactId);
      if (existing) {
        existing.conceptMatches = [...(existing.conceptMatches ?? []), conceptMatch];
      } else {
        candidatesById.set(link.artifactId, {
          id: link.artifactId,
          score: Number(link.similarity),
          kind: "artifact",
          source: "concept_bridge",
          authorId: link.personId ?? undefined,
          sourceDomain: extractDomain(link.sourceUrl),
          conceptMatches: [conceptMatch],
        });
      }
    }

    for (const assoc of associatedPeople) {
      const c = conceptMap.get(assoc.conceptId);
      if (!c) continue;
      const conceptMatch: SemanticConceptMatch = { conceptId: assoc.conceptId, label: c.label, score: c.score };
      const existing = candidatesById.get(assoc.personId);
      if (existing) {
        existing.conceptMatches = [...(existing.conceptMatches ?? []), conceptMatch];
      } else {
        candidatesById.set(assoc.personId, {
          id: assoc.personId,
          score: Number(assoc.similarity),
          kind: "person",
          source: "concept_bridge",
          conceptMatches: [conceptMatch],
        });
      }
    }
  }

  return [...candidatesById.values()];
}

export interface DormantSearchResult {
  id: string;
  kind: "person" | "artifact";
  label: string;
  subtitle: string | null;
  sourceUrl: string | null;
  score: number;
  matchBasis: "semantic" | "lexical";
  completenessState?: PersonCompletenessState;
}

export interface DormantSearchOptions {
  limit?: number;
  kinds?: Array<"person" | "artifact">;
  minSemanticFloor?: number;
  embedQuery?: (text: string) => Promise<number[] | null>;
  allowedPrincipals?: string[] | null;
}

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const DORMANT_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "for", "with", "at", "by", "from", "about",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
  "i", "me", "my", "we", "you", "your", "they", "them", "who", "what", "which", "where", "when", "why", "how",
  "that", "this", "these", "those", "it", "its", "into", "could", "would", "should", "can", "might", "may",
  "saved", "save", "encountered", "remember", "find", "place", "people", "person", "posts", "post", "articles", "article",
  "moved", "worked", "studied",
]);

/** Splits a user query into up to 6 meaningful lowercase tokens for multi-word dormant lexical recall. */
export function extractDormantTokens(queryText: string): string[] {
  const trimmed = queryText.trim();
  if (!trimmed) return [];
  const raw = trimmed.normalize("NFKC").toLocaleLowerCase("en").match(/[\p{L}\p{N}]+/gu) ?? [];
  const meaningful = [...new Set(raw.filter((t) => t.length >= 2 && !DORMANT_STOPWORDS.has(t)))].slice(0, 6);
  if (meaningful.length > 0) return meaningful;
  const fallback = [...new Set(raw.filter((t) => t.length >= 2))].slice(0, 6);
  return fallback.length > 0 ? fallback : [trimmed.toLocaleLowerCase("en")];
}

function lexicalTokenScore(haystack: string, tokens: string[]): number {
  if (!tokens.length) return 0.52;
  const lower = haystack.normalize("NFKC").toLocaleLowerCase("en");
  let matched = 0;
  for (const token of tokens) {
    if (lower.includes(token)) matched += 1;
  }
  const ratio = matched / tokens.length;
  // Keeps multi-token lexical matches ranked above single-token hits (0.50..0.62) without eclipsing strong semantic hits.
  return Math.round((0.50 + 0.12 * ratio) * 1000) / 1000;
}

/**
 * Explicit secondary recall over the Dormant Substratum (bulk-imported Connections & Saved Posts).
 * Bounded by HNSW cosine similarity + lexical fallback so it never scans the full population.
 */
export async function searchDormantArchive(
  sql: postgres.Sql | postgres.TransactionSql,
  queryText: string,
  options: DormantSearchOptions = {},
): Promise<DormantSearchResult[]> {
  const q = sql as postgres.TransactionSql;
  const trimmed = queryText.trim();
  if (!trimmed) return [];

  const limit = Math.max(1, Math.min(options.limit ?? 10, 50));
  const kinds = options.kinds?.length ? options.kinds : (["person", "artifact"] as Array<"person" | "artifact">);
  const minSemanticFloor = options.minSemanticFloor ?? SCORING_CONFIG.floors.minSemanticFloor;
  const includePeople = kinds.includes("person");
  const includeArtifacts = kinds.includes("artifact");
  const principals = options.allowedPrincipals?.length ? options.allowedPrincipals : null;

  let queryVector: number[] | null = null;
  try {
    if (options.embedQuery) {
      queryVector = await options.embedQuery(trimmed);
    } else {
      const vectors = await resolveQueryVectors(trimmed);
      queryVector = vectors?.queryVector ?? null;
    }
  } catch {
    queryVector = null;
  }

  const byId = new Map<string, DormantSearchResult>();

  if (queryVector) {
    const qLiteral = q`${toVectorLiteral(queryVector)}::vector`;
    const [peopleRows, artifactRows] = await Promise.all([
      includePeople
        ? q<{
            id: string;
            name: string;
            headline: string | null;
            about?: string | null;
            lastProfileSyncAt?: Date | string | null;
            hasRole?: boolean;
            profileUrl: string | null;
            similarity: number;
          }[]>`
            select p.id, p.name, p.headline, p.about, p.last_profile_sync_at as "lastProfileSyncAt",
                   exists(select 1 from public.role ro where ro.person_id = p.id) as "hasRole",
                   p.profile_url as "profileUrl",
                   1 - (p.profile_embedding <=> ${qLiteral}) as similarity
            from public.person p
            join public.object_ref r on r.id = p.id and r.kind = 'person' and r.archived_at is null and r.attention_tier = 'dormant'
            where p.profile_embedding is not null
              and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
              and (
                (p.headline is not null and length(trim(p.headline)) > 0)
                or (p.about is not null and length(trim(p.about)) > 0)
                or exists(select 1 from public.role ro where ro.person_id = p.id)
              )
              and not exists (select 1 from public.object_alias alias where alias.former_object_id = p.id)
            order by p.profile_embedding <=> ${qLiteral} asc
            limit ${limit}
          `
        : Promise.resolve([]),
      includeArtifacts
        ? q<{
            id: string;
            bodyText: string | null;
            authorHeadline: string | null;
            sourceUrl: string;
            similarity: number;
          }[]>`
            select a.id, left(a.body_text, 240) as "bodyText", a.author_headline_snapshot as "authorHeadline",
                   a.source_url as "sourceUrl",
                   1 - (a.item_embedding <=> ${qLiteral}) as similarity
            from public.artifact a
            join public.object_ref r on r.id = a.id and r.kind = 'artifact' and r.archived_at is null and r.attention_tier = 'dormant'
            where a.item_embedding is not null
              and (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[]))
              and not exists (select 1 from public.object_alias alias where alias.former_object_id = a.id)
            order by a.item_embedding <=> ${qLiteral} asc
            limit ${limit}
          `
        : Promise.resolve([]),
    ]);

    for (const row of peopleRows) {
      const rawScore = Number(row.similarity);
      const completenessState = derivePersonCompleteness({
        headline: row.headline,
        about: row.about,
        lastProfileSyncAt: row.lastProfileSyncAt,
        roleCount: row.hasRole ? 1 : 0,
      });
      // Never allow topicless name-only stubs to surface via semantic vector recall.
      if (completenessState === "stub_identity_only") continue;
      const score = Math.round(rawScore * completenessRankMultiplier(completenessState) * 1000) / 1000;
      if (rawScore >= minSemanticFloor) {
        byId.set(row.id, {
          id: row.id,
          kind: "person",
          label: row.name,
          subtitle: row.headline,
          sourceUrl: row.profileUrl,
          score,
          matchBasis: "semantic",
          completenessState,
        });
      }
    }
    for (const row of artifactRows) {
      const score = Number(row.similarity);
      if (score >= minSemanticFloor) {
        const preview = (row.bodyText ?? row.sourceUrl).replace(/\s+/g, " ").trim().slice(0, 140);
        byId.set(row.id, {
          id: row.id,
          kind: "artifact",
          label: preview || row.sourceUrl,
          subtitle: row.authorHeadline,
          sourceUrl: row.sourceUrl,
          score,
          matchBasis: "semantic",
        });
      }
    }
  }

  // Bounded tokenized lexical fallback (Postgres default ILIKE escape is '\'; ILIKE ANY(...) cannot take ESCAPE clause)
  if (byId.size < limit) {
    const tokens = extractDormantTokens(trimmed);
    const patterns = tokens.map((token) => `%${escapeIlike(token)}%`);
    const candidateFetchLimit = Math.min(limit * 3, 60);
    const [lexicalPeople, lexicalArtifacts] = await Promise.all([
      includePeople
        ? q<{
            id: string;
            name: string;
            headline: string | null;
            about: string | null;
            location: string | null;
            lastProfileSyncAt?: Date | string | null;
            profileUrl: string | null;
            roleText: string | null;
            eduText: string | null;
          }[]>`
            select p.id, p.name, p.headline, p.about, p.location, p.last_profile_sync_at as "lastProfileSyncAt",
                   p.profile_url as "profileUrl",
                   (
                     select string_agg(concat_ws(' ', rl.title, org.display_name), ' · ')
                     from public.role rl
                     left join public.organisation org on org.id = rl.organisation_id
                     where rl.person_id = p.id
                   ) as "roleText",
                   (
                     select string_agg(concat_ws(' ', ed.school, ed.field_of_study, ed.degree), ' · ')
                     from public.education ed
                     where ed.person_id = p.id
                   ) as "eduText"
            from public.person p
            join public.object_ref r on r.id = p.id and r.kind = 'person' and r.archived_at is null and r.attention_tier = 'dormant'
            where (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[])) and (
                p.name ilike any(${patterns})
                or coalesce(p.headline, '') ilike any(${patterns})
                or coalesce(p.about, '') ilike any(${patterns})
                or coalesce(p.location, '') ilike any(${patterns})
                or exists (
                  select 1 from public.role rl
                  left join public.organisation org on org.id = rl.organisation_id
                  where rl.person_id = p.id
                    and (rl.title ilike any(${patterns})
                      or coalesce(org.display_name, '') ilike any(${patterns})
                      or coalesce(rl.description, '') ilike any(${patterns}))
                )
                or exists (
                  select 1 from public.education ed
                  where ed.person_id = p.id
                    and (coalesce(ed.school, '') ilike any(${patterns})
                      or coalesce(ed.field_of_study, '') ilike any(${patterns})
                      or coalesce(ed.degree, '') ilike any(${patterns}))
                )
              )
              and not exists (select 1 from public.object_alias alias where alias.former_object_id = p.id)
            order by p.first_captured_at desc, p.id asc
            limit ${candidateFetchLimit}
          `
        : Promise.resolve([]),
      includeArtifacts
        ? q<{
            id: string;
            bodyText: string | null;
            authorHeadline: string | null;
            sourceUrl: string;
          }[]>`
            select a.id, left(a.body_text, 240) as "bodyText", a.author_headline_snapshot as "authorHeadline",
                   a.source_url as "sourceUrl"
            from public.artifact a
            join public.object_ref r on r.id = a.id and r.kind = 'artifact' and r.archived_at is null and r.attention_tier = 'dormant'
            where (${principals}::uuid[] is null or r.owner_principal_id = any(${principals}::uuid[])) and (
                coalesce(a.body_text, '') ilike any(${patterns})
                or coalesce(a.author_headline_snapshot, '') ilike any(${patterns})
              )
              and not exists (select 1 from public.object_alias alias where alias.former_object_id = a.id)
            order by a.captured_at desc, a.id asc
            limit ${candidateFetchLimit}
          `
        : Promise.resolve([]),
    ]);

    for (const row of lexicalPeople) {
      if (!byId.has(row.id)) {
        const haystack = [row.name, row.headline, row.about, row.location, row.roleText, row.eduText]
          .filter(Boolean)
          .join(" ");
        const completenessState = derivePersonCompleteness({
          headline: row.headline,
          about: row.about,
          lastProfileSyncAt: row.lastProfileSyncAt,
          roleCount: row.roleText ? 1 : 0,
          educationCount: row.eduText ? 1 : 0,
        });
        const rawScore = lexicalTokenScore(haystack, tokens);
        const weightedScore =
          Math.round(rawScore * completenessRankMultiplier(completenessState) * 1000) / 1000;
        byId.set(row.id, {
          id: row.id,
          kind: "person",
          label: row.name,
          subtitle: row.headline,
          sourceUrl: row.profileUrl,
          score: weightedScore,
          matchBasis: "lexical",
          completenessState,
        });
      }
    }
    for (const row of lexicalArtifacts) {
      if (!byId.has(row.id)) {
        const preview = (row.bodyText ?? row.sourceUrl).replace(/\s+/g, " ").trim().slice(0, 140);
        const haystack = [row.bodyText, row.authorHeadline].filter(Boolean).join(" ");
        byId.set(row.id, {
          id: row.id,
          kind: "artifact",
          label: preview || row.sourceUrl,
          subtitle: row.authorHeadline,
          sourceUrl: row.sourceUrl,
          score: lexicalTokenScore(haystack, tokens),
          matchBasis: "lexical",
        });
      }
    }
  }

  return [...byId.values()]
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id.localeCompare(b.id)))
    .slice(0, limit);
}
