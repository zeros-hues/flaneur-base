// Deterministic, zero-migration Data Completeness model for Flaneur's Four Truth Layers.
// Separates name-only stubs, headline/role one-liners, post-only authors, and full profiles
// so LLM synthesis, semantic ranking, and Luminous Edition UI never over-claim sparse records.

export const PERSON_COMPLETENESS_STATES = [
  "stub_identity_only",
  "stub_oneliner",
  "partial_posts_only",
  "full_profile",
] as const;

export type PersonCompletenessState = (typeof PERSON_COMPLETENESS_STATES)[number];

export const ARTIFACT_COMPLETENESS_STATES = [
  "url_only_unhydrated",
  "text_hydrated",
  "media_and_synthesized",
] as const;

export type ArtifactCompletenessState = (typeof ARTIFACT_COMPLETENESS_STATES)[number];

export interface PersonCompletenessSignals {
  headline?: string | null;
  about?: string | null;
  lastProfileSyncAt?: Date | string | null;
  roleCount?: number;
  educationCount?: number;
  skillCount?: number;
  hasProfileSnapshot?: boolean;
  linkedArtifactCount?: number;
  linkedArtifactChars?: number;
}

export interface ArtifactCompletenessSignals {
  bodyText?: string | null;
  hasSynthesis?: boolean;
  hasSpecimen?: boolean;
  hasMediaMarkers?: boolean;
}

export interface PersonSynthesisEligibility {
  eligible: boolean;
  state: PersonCompletenessState;
  mode: "full" | "sparse_posts_only" | "blocked";
  reason: string | null;
}

const hasText = (value: string | null | undefined): boolean =>
  typeof value === "string" && value.trim().length > 0;

/**
 * Derives an honest, deterministic hydration state for a Person strictly from stored facts.
 */
export function derivePersonCompleteness(signals: PersonCompletenessSignals): PersonCompletenessState {
  const hasHeadline = hasText(signals.headline);
  const hasAbout = hasText(signals.about);
  const hasSync = Boolean(signals.lastProfileSyncAt);
  const roleCount = Math.max(0, signals.roleCount ?? 0);
  const educationCount = Math.max(0, signals.educationCount ?? 0);
  const skillCount = Math.max(0, signals.skillCount ?? 0);
  const linkedArtifacts = Math.max(0, signals.linkedArtifactCount ?? 0);

  const populatedSections = [
    hasHeadline,
    hasAbout,
    roleCount > 0,
    educationCount > 0,
    skillCount > 0,
  ].filter(Boolean).length;

  if (
    hasSync ||
    (Boolean(signals.hasProfileSnapshot) && populatedSections >= 2) ||
    (hasAbout && roleCount > 0)
  ) {
    return "full_profile";
  }

  if (linkedArtifacts > 0) {
    return "partial_posts_only";
  }

  if (hasHeadline || roleCount > 0 || hasAbout || educationCount > 0 || skillCount > 0) {
    return "stub_oneliner";
  }

  return "stub_identity_only";
}

/**
 * Derives an honest hydration state for an Artifact strictly from stored source & synthesis records.
 */
export function deriveArtifactCompleteness(signals: ArtifactCompletenessSignals): ArtifactCompletenessState {
  if (!hasText(signals.bodyText)) {
    return "url_only_unhydrated";
  }
  if (signals.hasSynthesis || signals.hasSpecimen || signals.hasMediaMarkers) {
    return "media_and_synthesized";
  }
  return "text_hydrated";
}

/**
 * Hard synthesis guardrail: prevents `synthesis:person_profile_v1` from fabricating bios, skills,
 * or career pivots when only a name or single CSV headline exists.
 */
export function evaluatePersonSynthesisEligibility(
  signals: PersonCompletenessSignals,
): PersonSynthesisEligibility {
  const state = derivePersonCompleteness(signals);

  if (state === "full_profile") {
    return { eligible: true, state, mode: "full", reason: null };
  }

  if (state === "partial_posts_only") {
    const postCount = Math.max(0, signals.linkedArtifactCount ?? 0);
    const totalChars = Math.max(0, signals.linkedArtifactChars ?? 0);
    if (postCount >= 2 || totalChars >= 600) {
      return { eligible: true, state, mode: "sparse_posts_only", reason: null };
    }
    return {
      eligible: false,
      state,
      mode: "blocked",
      reason: "insufficient_post_signal_for_person_synthesis",
    };
  }

  return {
    eligible: false,
    state,
    mode: "blocked",
    reason:
      state === "stub_identity_only"
        ? "stub_identity_only_blocked_from_synthesis"
        : "stub_oneliner_blocked_from_synthesis",
  };
}

/**
 * Embedding guardrail: dormant people with ONLY name + URL (`stub_identity_only`) carry zero
 * topical signal and pollute semantic vector space. Keep them searchable via lexical name lookup
 * until headline, role, organisation, or profile details exist.
 */
export function isDormantPersonTopicEmbeddable(signals: {
  headline?: string | null;
  about?: string | null;
  location?: string | null;
  roleTitle?: string | null;
  organisationName?: string | null;
}): boolean {
  return (
    hasText(signals.headline) ||
    hasText(signals.about) ||
    hasText(signals.roleTitle) ||
    hasText(signals.organisationName)
  );
}

/**
 * Transparent signal-depth weight for hybrid retrieval ranking on The Street.
 * Ensures rich profiles rank ahead of one-liners on conceptual queries while preserving exact name recall.
 */
export function completenessRankMultiplier(state: PersonCompletenessState): number {
  switch (state) {
    case "full_profile":
      return 1.0;
    case "partial_posts_only":
      return 0.95;
    case "stub_oneliner":
      return 0.85;
    case "stub_identity_only":
      return 0.72;
  }
}

/**
 * Quiet Luminous Edition tabular monospace tag for list/slip metadata (zero SaaS badges, zero em dashes).
 * Returns null for full profiles so completeness remains the quiet unmarked default.
 */
export function personCompletenessSlipLabel(state: PersonCompletenessState): string | null {
  switch (state) {
    case "stub_identity_only":
      return "NAME & LINK ONLY";
    case "stub_oneliner":
      return "HEADLINE ONLY";
    case "partial_posts_only":
      return "POSTS ONLY · PROFILE UNCAPTURED";
    case "full_profile":
      return null;
  }
}

/** Quiet broadsheet coverage note when a Person record is not yet fully captured (zero em dashes). */
export function personCompletenessBroadsheetNote(state: PersonCompletenessState): string | null {
  switch (state) {
    case "stub_identity_only":
      return "Only name and profile link are on file. Visit on LinkedIn with Le Billet to capture background and roles.";
    case "stub_oneliner":
      return "Only a headline or current role is on file from your imported connections. Visit on LinkedIn with Le Billet to capture full career history.";
    case "partial_posts_only":
      return "Known from saved posts only. Visit on LinkedIn with Le Billet to capture full profile background.";
    case "full_profile":
      return null;
  }
}

/** Explicit prompt qualification passed to answer/synthesis LLMs so sparse matches are disclosed honestly. */
export function personCompletenessPromptLabel(state: PersonCompletenessState): string {
  switch (state) {
    case "stub_identity_only":
      return "identity stub only (name and profile URL; no headline or profile captured)";
    case "stub_oneliner":
      return "headline only (imported connection one-liner; full profile not yet captured)";
    case "partial_posts_only":
      return "captured posts only (LinkedIn profile not yet captured)";
    case "full_profile":
      return "full captured profile";
  }
}
