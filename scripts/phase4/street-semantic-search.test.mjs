import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const ROOT = process.cwd();
const outfile = resolve(ROOT, "node_modules/.cache/flaneur/street-semantic-search.mjs");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  stdin: {
    contents: `
      export { computeResurfaceScore } from "./lib/retrieval/scoring";
      export { SCORING_CONFIG } from "./lib/retrieval/scoring-config";
      export { buildFallbackResurfacePlan } from "./lib/retrieval/planner";
      export { buildStreetDossier } from "./lib/street/dossier";
    `,
    resolveDir: ROOT,
  },
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  tsconfig: resolve(ROOT, "tsconfig.json"),
  logLevel: "silent",
});

const lib = await import(pathToFileURL(outfile).href);

function makeCandidate(id, text, semanticScore) {
  return {
    id,
    kind: "artifact",
    evidence: [
      {
        id: `ev-${id}`,
        objectId: id,
        objectKind: "artifact",
        layer: "source",
        text,
      },
    ],
    semanticScore,
  };
}

// 1. Inflection parity: "regrets" <-> "regret", "redesigns" <-> "redesign", "interviews" <-> "interview"
test("computeResurfaceScore matches inflections cleanly via recallWords", () => {
  const regretPost = makeCandidate(
    "art-regret",
    "In 2012, I got AIR 4898. My biggest regret was waiting too long to build leverage.",
    0.63,
  );
  const singular = lib.computeResurfaceScore({
    candidate: regretPost,
    terms: ["regret"],
    topSemanticScore: 0.65,
  });
  const plural = lib.computeResurfaceScore({
    candidate: regretPost,
    terms: ["regrets"],
    topSemanticScore: 0.65,
  });

  assert.equal(singular.qualifies, true);
  assert.equal(plural.qualifies, true);
  assert.equal(singular.reason.lexicalScore, 1);
  assert.equal(plural.reason.lexicalScore, 1);

  const redesignPost = makeCandidate(
    "art-redesign",
    "Why the Calendly visual redesign shifted brand identity toward calm typography.",
    0.66,
  );
  const redesignScore = lib.computeResurfaceScore({
    candidate: redesignPost,
    terms: ["brand", "identity", "visual", "redesigns"],
    topSemanticScore: 0.66,
  });
  assert.equal(redesignScore.qualifies, true);
  assert.equal(redesignScore.reason.lexicalScore, 1);
});

// 2. Pure meaning / zero exact word overlap qualifies when semantic score clears calibrated floor
test("computeResurfaceScore qualifies zero-lexical conceptual matches above calibrated semantic floor and rejects off-topic noise", () => {
  const conceptualPost = makeCandidate(
    "art-conceptual",
    "Build leverage early so your biggest bets come from choice, never cornered timing.",
    0.64,
  );
  const qualified = lib.computeResurfaceScore({
    candidate: conceptualPost,
    terms: ["career", "mistakes", "earlier"],
    topSemanticScore: 0.67,
  });
  assert.equal(qualified.qualifies, true, "strong zero-lexical semantic match should qualify");
  assert.equal(qualified.reason.lexicalScore, undefined);
  assert.ok(qualified.compositeScore >= lib.SCORING_CONFIG.floors.minQualificationScore);

  const offTopic = makeCandidate(
    "art-offtopic",
    "How we tuned Postgres autovacuum for 10M daily writes.",
    0.56,
  );
  const rejected = lib.computeResurfaceScore({
    candidate: offTopic,
    terms: ["medieval", "sourdough", "baking", "recipes"],
    topSemanticScore: 0.56,
  });
  assert.equal(rejected.qualifies, false, "off-topic post below weakSemanticFloor must be rejected");
});

// 3. Anti-noise filler guardrail: filler words like "worth" / "knowing" / "before" cannot bypass semantic relevance
test("computeResurfaceScore rejects noisy conversational filler hits while keeping semantically relevant matches", () => {
  const noisyWorthPost = makeCandidate(
    "art-noisy-worth",
    "Testing recall in 2026 is testing a skill the machine has already made worthless. Worth noting.",
    0.56,
  );
  const noisyScore = lib.computeResurfaceScore({
    candidate: noisyWorthPost,
    terms: ["regrets", "worth", "knowing", "before"],
    topSemanticScore: 0.65,
  });
  assert.equal(noisyScore.qualifies, false, "filler word 'worth' must never qualify a low-semantic post");

  const relevantPost = makeCandidate(
    "art-relevant-hindsight",
    "Five lessons I wish I had internalized at 22 before picking my first startup role.",
    0.63,
  );
  const relevantScore = lib.computeResurfaceScore({
    candidate: relevantPost,
    terms: ["regrets", "worth", "knowing", "before"],
    topSemanticScore: 0.65,
  });
  assert.equal(relevantScore.qualifies, true, "semantically aligned post should qualify even without literal 'regrets'");
});

// 4. Relative semantic band pruning tightens zero-lexical tail when peak semantic score is high
test("computeResurfaceScore prunes weak zero-lexical tail far below topSemanticScore", () => {
  const weakTail = makeCandidate(
    "art-weak-tail",
    "General musings on remote collaboration rituals.",
    0.60,
  );
  const pruned = lib.computeResurfaceScore({
    candidate: weakTail,
    terms: ["interviews", "hiring", "ai"],
    topSemanticScore: 0.69,
  });
  assert.equal(pruned.qualifies, false, "0.60 zero-lexical candidate should be pruned when peak is 0.69");

  const tightBand = makeCandidate(
    "art-tight-band",
    "Live coding screens are collapsing as teams evaluate real pull requests instead.",
    0.65,
  );
  const kept = lib.computeResurfaceScore({
    candidate: tightBand,
    terms: ["interviews", "hiring", "ai"],
    topSemanticScore: 0.69,
  });
  assert.equal(kept.qualifies, true, "0.65 zero-lexical candidate within 0.065 of 0.69 peak should qualify");
});

// 5. Fallback planner strips conversational fillers cleanly
test("buildFallbackResurfacePlan strips conversational filler words while preserving topical terms", () => {
  const plan = lib.buildFallbackResurfacePlan("regrets worth knowing before");
  assert.equal(plan.mode, "resurface");
  assert.deepEqual(plan.terms, ["regrets"]);
});

// 6. Author display everywhere: WHO, slip metaParts, TRAIL SYNTHESIS, and clean heading fallback
test("buildStreetDossier uses artifact author metadata instead of opening sentence and avoids mid-sentence dash headlines", () => {
  const blocks = [
    {
      type: "memory",
      mode: "resurface",
      plan: { mode: "resurface", target: "mixed", terms: ["regrets"], rawQuery: "regrets" },
      items: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          kind: "artifact",
          label: "In 2012, I got AIR 4898 in IIT-JEE and learned a harder lesson about career bets.",
          author: "Akash Sampurnanand Pandey",
          publishedAt: "2026-08-19T10:00:00.000Z",
          uncertain: false,
          evidence: [
            {
              id: "ev-1",
              objectId: "11111111-1111-4111-8111-111111111111",
              objectKind: "artifact",
              layer: "source",
              text: "— correctly applied in one career decision — is the difference between leverage and regret.",
              provenance: {
                sourceUrl: "https://www.linkedin.com/posts/akash-pandey-123",
              },
            },
          ],
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          kind: "artifact",
          label: "5.2 CGPA at IIM Lucknow taught me why compounding beats credentials.",
          author: null,
          publishedAt: null,
          uncertain: false,
          evidence: [
            {
              id: "ev-2",
              objectId: "22222222-2222-4222-8222-222222222222",
              objectKind: "artifact",
              layer: "source",
              text: "Build leverage early so your biggest career bets come from choice, never cornered timing.",
              provenance: {
                sourceUrl: "https://www.linkedin.com/posts/rohan-arora-456",
              },
            },
          ],
        },
      ],
    },
  ];

  const dossier = lib.buildStreetDossier("regrets", blocks);
  assert.equal(dossier.slips.length, 2);

  const first = dossier.slips[0];
  assert.equal(first.who, "Akash Sampurnanand Pandey");
  assert.equal(first.metaParts[0], "AKASH SAMPURNANAND PANDEY");
  assert.equal(first.metaParts[1], "ARTIFACT");
  assert.equal(first.metaParts[2], "AUG 19, 2026");
  assert.doesNotMatch(first.headline, /^[—–-]/, "headline must never begin with a mid-sentence dash");
  assert.match(first.headline, /^In 2012, I got AIR 4898/);

  // Second slip has no author -> must fall back to clean domain, NEVER the opening sentence ("5.2 CGPA...")
  const second = dossier.slips[1];
  assert.equal(second.who, "linkedin.com");
  assert.doesNotMatch(second.who, /5\.2 CGPA/i);
  assert.equal(second.metaParts[0], "LINKEDIN.COM");

  // TRAIL SYNTHESIS must cite the real author name, never body_text
  assert.ok(dossier.trailSynthesis);
  assert.match(dossier.trailSynthesis, /Akash Sampurnanand Pandey/);
  assert.doesNotMatch(dossier.trailSynthesis, /In 2012/);
  assert.doesNotMatch(dossier.trailSynthesis, /5\.2 CGPA/);
});

// 7. Hybrid semantic + lexical matches strictly outrank pure-lexical (no-embedding) matches
test("computeResurfaceScore ranks semantic+lexical matches above pure-lexical fallback matches", () => {
  const hybridMatch = makeCandidate(
    "art-hybrid",
    "The coding interview is dead. AI tools changed how teams run technical hiring.",
    0.66,
  );
  const pureLexicalMatch = makeCandidate(
    "art-lex-only",
    "AI hiring interviews checklist.",
    undefined,
  );

  const hybridScore = lib.computeResurfaceScore({
    candidate: hybridMatch,
    terms: ["ai", "interviews", "hiring"],
    topSemanticScore: 0.68,
  });
  const pureLexScore = lib.computeResurfaceScore({
    candidate: pureLexicalMatch,
    terms: ["ai", "interviews", "hiring"],
    topSemanticScore: 0.68,
  });

  assert.equal(hybridScore.qualifies, true);
  assert.equal(pureLexScore.qualifies, true);
  assert.ok(
    hybridScore.compositeScore > pureLexScore.compositeScore,
    `Expected hybrid (${hybridScore.compositeScore}) > pure-lexical (${pureLexScore.compositeScore})`,
  );
});
