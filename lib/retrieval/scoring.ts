import { SCORING_CONFIG, type ScoringConfig } from "./scoring-config";
import { recallWords, recallWordMatches } from "./recall-words";
import type { Candidate } from "./evidence";
import type { CompositeScoreBreakdown, RetrievalReason, SemanticCandidate } from "./semantic-types";

/**
 * Conversational / grammatical filler words that should never bypass semantic relevance
 * on their own in Resurface mode (e.g., "worth", "knowing", "before", "things", "good").
 */
const CONVERSATIONAL_FILLER = new Set([
  "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "for", "with", "at", "by", "from", "about",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
  "i", "me", "my", "we", "you", "your", "they", "them", "who", "what", "which", "where", "when", "why", "how",
  "that", "this", "these", "those", "it", "its", "into", "could", "would", "should", "can", "might", "may",
  "before", "after", "around", "during", "through", "over", "under", "between", "against",
  "worth", "knowing", "know", "knew", "things", "thing", "good", "best", "better", "great", "bad",
  "people", "person", "someone", "anyone", "everyone", "something", "anything", "everything",
  "make", "makes", "making", "made", "get", "getting", "got", "give", "giving", "take", "taking",
  "want", "need", "wish", "really", "actually", "just", "very", "much", "more", "most", "some", "many",
  "ever", "never", "always", "still", "even", "also", "like", "way", "ways", "time", "earlier", "later",
  "saved", "save", "posts", "post", "articles", "article", "notes", "note", "find", "looking", "help",
  "working", "trying", "thinking", "using", "based", "related", "relevant", "changing", "change",
]);

/** Max cosine drop below peak semantic hit allowed for zero/weak-lexical candidates. */
const RELATIVE_SEMANTIC_BAND = 0.065;

export interface ScoreCandidateParams {
  candidate: Candidate;
  terms: string[];
  semanticCandidate?: SemanticCandidate;
  /** Highest semantic score observed across the candidate pool for relative-band pruning. */
  topSemanticScore?: number;
  config?: ScoringConfig;
}

/**
 * Computes an inspectable, normalized composite score for a candidate in Resurface mode.
 * 
 * Rules:
 * - Structured relationship filters (educated_at, employed_by, etc.) are NOT evaluated here;
 *   they are hard constraints applied before or during candidate qualification.
 * - Semantic relevance can bridge vocabulary, but weak matches below the floor are rejected.
 * - Single incidental lexical token overlap (e.g. just "interaction") cannot qualify alone.
 * - User-authored observations and notes provide an explicit salience multiplier.
 */
export function computeResurfaceScore({
  candidate,
  terms,
  semanticCandidate,
  topSemanticScore,
  config = SCORING_CONFIG,
}: ScoreCandidateParams): CompositeScoreBreakdown {
  const { weights, floors } = config;

  // 1. Inflection-Aware Lexical Component (recallWords handles singular/plural & -ed tense cleanly)
  const activeEvidence = candidate.evidence.filter((e) => e.objectId === candidate.id && !e.filterOnly);
  const candidateForms = new Set<string>();
  for (const ev of activeEvidence) {
    for (const forms of recallWords(ev.text).values()) {
      for (const form of forms) candidateForms.add(form);
    }
  }

  const allQueryTerms = [...recallWords(terms.join(" ")).entries()];
  const substantiveTerms = allQueryTerms.filter(([word]) => word.length >= 2 && !CONVERSATIONAL_FILLER.has(word));
  // Only fall back to all tokens if the query contains nothing but filler words.
  const effectiveQueryTerms = substantiveTerms.length > 0 ? substantiveTerms : allQueryTerms;
  const allTermsWereFiller = substantiveTerms.length === 0 && allQueryTerms.length > 0;

  let coveredCount = 0;
  for (const [, forms] of effectiveQueryTerms) {
    if (recallWordMatches(forms, candidateForms)) {
      coveredCount += 1;
    }
  }
  const lexicalCoverage = effectiveQueryTerms.length > 0 ? coveredCount / effectiveQueryTerms.length : 0;

  // 2. Semantic Component (Meaning-First)
  let rawSemantic = semanticCandidate?.score ?? candidate.semanticScore ?? 0;
  if (rawSemantic < floors.minSemanticFloor) {
    rawSemantic = 0;
  }

  // 3. User Salience Component
  const hasUserObservation = activeEvidence.some((e) => e.layer === "user" || e.id.startsWith("legacy-note:"));
  const userSalienceScore = hasUserObservation ? 1.0 : 0.0;

  // 4. Concept Boost Component
  const conceptMatches = semanticCandidate?.conceptMatches ?? candidate.semanticConceptMatches ?? [];
  const strongConcepts = conceptMatches.filter((c) => c.score >= floors.conceptMatchFloor);
  const bestConcept = strongConcepts.length > 0
    ? strongConcepts.reduce((prev, curr) => (curr.score > prev.score ? curr : prev))
    : null;
  const conceptScore = bestConcept ? bestConcept.score : 0;

  // Composite Calculation
  const semanticComponent = rawSemantic * weights.semantic;
  const lexicalComponent = allTermsWereFiller ? 0 : lexicalCoverage * weights.lexical;
  const userSalienceComponent = userSalienceScore * weights.userSalience;
  const conceptComponent = conceptScore * weights.conceptBoost;

  // When semantic/concept embeddings are unavailable (rawSemantic === 0 && conceptScore === 0),
  // pure-lexical fallback maps strong substantive coverage ([0.6..1.0] -> [0.44..0.54]) so exact
  // lexical hits still qualify above minQualificationScore without outranking candidates that have
  // BOTH strong semantic and lexical evidence.
  const isPureLexicalFallback = rawSemantic === 0 && conceptScore === 0 && effectiveQueryTerms.length > 0;
  const compositeScore = isPureLexicalFallback
    ? allTermsWereFiller || lexicalCoverage < 0.6
      ? 0
      : Math.min(0.58, 0.44 + (lexicalCoverage - 0.6) * 0.25 + userSalienceComponent)
    : semanticComponent + lexicalComponent + userSalienceComponent + conceptComponent;

  // Relative semantic floor: keeps zero/weak-lexical conceptual results tight around the query's
  // real semantic peak while allowing meaning-first matches >= weakSemanticFloor (0.60) to qualify.
  const effectiveSemanticFloor =
    topSemanticScore !== undefined && topSemanticScore > floors.weakSemanticFloor
      ? Math.max(floors.weakSemanticFloor, Math.round((topSemanticScore - RELATIVE_SEMANTIC_BAND) * 1000) / 1000)
      : floors.weakSemanticFloor;

  // Qualification Gates:
  // - Must meet minQualificationScore
  // - Anti-noise guardrail: when lexicalCoverage < 0.5 (zero or weak partial/filler overlap),
  //   enforce the calibrated semantic relevance floor (or conceptMatchFloor) so incidental
  //   single-word hits never bypass semantic relevance.
  // - Pure lexical fallback (no embeddings) requires strong substantive coverage (>= 0.6).
  let qualifies = compositeScore >= floors.minQualificationScore;
  const weakOrAbsentLexical = effectiveQueryTerms.length > 0 && (allTermsWereFiller || lexicalCoverage < 0.5);
  if (weakOrAbsentLexical) {
    if (rawSemantic < effectiveSemanticFloor && conceptScore < floors.conceptMatchFloor) {
      qualifies = false;
    }
  }
  if (rawSemantic === 0 && conceptScore === 0 && effectiveQueryTerms.length > 0 && (allTermsWereFiller || lexicalCoverage < 0.6)) {
    qualifies = false;
  }

  // Build inspectable retrieval reason
  const reason: RetrievalReason = {
    headline: "Relevant to your current context",
    score: Math.round(compositeScore * 100) / 100,
    semanticScore: rawSemantic > 0 ? Math.round(rawSemantic * 100) / 100 : undefined,
    lexicalScore: lexicalCoverage > 0 ? Math.round(lexicalCoverage * 100) / 100 : undefined,
    userSalienceBoost: hasUserObservation,
    conceptBridge: bestConcept?.label,
  };

  return {
    compositeScore,
    semanticComponent,
    lexicalComponent,
    userSalienceComponent,
    conceptComponent,
    qualifies,
    reason,
  };
}

export interface DiversifiedCandidate<T> {
  item: T;
  candidateId: string;
  authorId?: string;
  sourceDomain?: string;
  hasUserObservation: boolean;
}

/** Multi-author social/publishing platforms where distinct authors share one root domain. */
export const MULTI_AUTHOR_DOMAINS = new Set([
  "linkedin.com",
  "x.com",
  "twitter.com",
  "medium.com",
  "substack.com",
  "youtube.com",
]);

function isMultiAuthorDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase().replace(/^www\./, "");
  if (MULTI_AUTHOR_DOMAINS.has(normalized)) return true;
  for (const root of MULTI_AUTHOR_DOMAINS) {
    if (normalized.endsWith(`.${root}`)) return true;
  }
  return false;
}

/**
 * Deterministic diversity pass:
 * - Deduplicates identical target objects
 * - Suppresses near-identical artifacts from the same author or single-publisher domain once threshold reached
 * - Does NOT apply the 2-per-domain cap across unrelated authors on multi-author platforms when authorId is absent
 * - Preserves deterministic tie-breaking by score and candidate ID
 */
export function applyDeterministicDiversity<T extends { candidate: Candidate; score: number }>(
  items: T[],
  config: ScoringConfig = SCORING_CONFIG,
): T[] {
  const result: T[] = [];
  const authorCounts = new Map<string, number>();
  const domainCounts = new Map<string, number>();
  const seenCandidateIds = new Set<string>();

  for (const item of items) {
    const candidate = item.candidate;
    if (seenCandidateIds.has(candidate.id)) continue;

    // Check author limit
    const authorId = candidate.authorId;
    if (authorId) {
      const currentAuthorCount = authorCounts.get(authorId) ?? 0;
      if (currentAuthorCount >= config.diversity.maxPerAuthorOrSource) {
        // Suppress unless it has a unique user observation
        const hasUserObservation = candidate.evidence.some((e) => e.layer === "user");
        if (!hasUserObservation) continue;
      }
    }

    // Check source domain limit (multi-author platforms are governed by authorId, never a global domain cap)
    const sourceDomain = candidate.sourceDomain;
    const applyDomainCap = Boolean(sourceDomain && !isMultiAuthorDomain(sourceDomain));
    if (sourceDomain && applyDomainCap) {
      const currentDomainCount = domainCounts.get(sourceDomain) ?? 0;
      if (currentDomainCount >= config.diversity.maxPerAuthorOrSource) {
        const hasUserObservation = candidate.evidence.some((e) => e.layer === "user");
        if (!hasUserObservation) continue;
      }
    }

    seenCandidateIds.add(candidate.id);
    if (authorId) authorCounts.set(authorId, (authorCounts.get(authorId) ?? 0) + 1);
    if (sourceDomain && applyDomainCap) domainCounts.set(sourceDomain, (domainCounts.get(sourceDomain) ?? 0) + 1);
    result.push(item);

    if (result.length >= config.diversity.maxSurfacedMatches) break;
  }

  return result;
}
