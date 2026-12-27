// Stage 1 Unit Tests: Data Completeness Model, Synthesis & Embedding Guardrails,
// Additive CSV Backfill, Saved Post Author URL Linking, Search Weighting, and Luminous Edition Bans.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = process.cwd();
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");

const outfile = resolve(ROOT, "node_modules/.cache/flaneur/stage1-completeness-guardrails.mjs");
mkdirSync(dirname(outfile), { recursive: true });
await build({
  stdin: {
    contents: `
      export * from './lib/memory/completeness';
      export * from './lib/processing/synthesis-prompts';
      export * from './lib/processing/batch-embed';
      export * from './lib/import/connections-csv';
      export * from './lib/import/saved-posts';
      export * from './lib/retrieval/postgres-semantic';
      export * from './lib/ask/prompt';
      export * from './lib/person/view-model';
    `,
    resolveDir: ROOT,
  },
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  tsconfig: resolve(ROOT, "tsconfig.json"),
  logLevel: "error",
});

const lib = await import(pathToFileURL(outfile).href);

function makeSqlMock(handler) {
  const fn = (strings, ...values) => {
    const text = strings.join(" ? ").replace(/\s+/g, " ").trim().toLowerCase();
    return Promise.resolve(handler(text, values));
  };
  fn.begin = async (work) => work(fn);
  return fn;
}

test("derivePersonCompleteness classifies all four honest states deterministically", () => {
  assert.equal(lib.derivePersonCompleteness({}), "stub_identity_only");
  assert.equal(lib.derivePersonCompleteness({ headline: "Staff Designer at Acme" }), "stub_oneliner");
  assert.equal(lib.derivePersonCompleteness({ roleCount: 1 }), "stub_oneliner");
  assert.equal(lib.derivePersonCompleteness({ linkedArtifactCount: 2 }), "partial_posts_only");
  assert.equal(
    lib.derivePersonCompleteness({ lastProfileSyncAt: "2026-12-20T00:00:00Z" }),
    "full_profile",
  );
  assert.equal(
    lib.derivePersonCompleteness({ about: "Builds tactile spatial software.", roleCount: 2 }),
    "full_profile",
  );
});

test("evaluatePersonSynthesisEligibility blocks name-only and headline-only stubs from LLM fabrication", () => {
  const identityOnly = lib.evaluatePersonSynthesisEligibility({});
  assert.equal(identityOnly.eligible, false);
  assert.equal(identityOnly.mode, "blocked");
  assert.equal(identityOnly.state, "stub_identity_only");

  const oneliner = lib.evaluatePersonSynthesisEligibility({
    headline: "Product Designer at Linear",
    roleCount: 1,
  });
  assert.equal(oneliner.eligible, false);
  assert.equal(oneliner.mode, "blocked");
  assert.equal(oneliner.state, "stub_oneliner");

  const thinPostOnly = lib.evaluatePersonSynthesisEligibility({
    linkedArtifactCount: 1,
    linkedArtifactChars: 180,
  });
  assert.equal(thinPostOnly.eligible, false);
  assert.equal(thinPostOnly.state, "partial_posts_only");

  const richPostsOnly = lib.evaluatePersonSynthesisEligibility({
    linkedArtifactCount: 2,
    linkedArtifactChars: 900,
  });
  assert.equal(richPostsOnly.eligible, true);
  assert.equal(richPostsOnly.mode, "sparse_posts_only");

  const full = lib.evaluatePersonSynthesisEligibility({
    lastProfileSyncAt: "2026-12-20T00:00:00Z",
    headline: "Principal Systems Architect",
    roleCount: 3,
  });
  assert.equal(full.eligible, true);
  assert.equal(full.mode, "full");
});

test("dormantPersonEmbeddingText refuses to embed name-only stub_identity_only rows", () => {
  assert.equal(
    lib.dormantPersonEmbeddingText({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Ada Lovelace",
      headline: null,
      location: null,
      roleTitle: null,
      organisationName: null,
    }),
    "",
  );

  const onelinerText = lib.dormantPersonEmbeddingText({
    id: "00000000-0000-4000-8000-000000000002",
    name: "Ada Lovelace",
    headline: "Mathematician at Analytical Engine",
    location: "London",
    roleTitle: "Mathematician",
    organisationName: "Analytical Engine",
  });
  assert.ok(onelinerText.includes("Ada Lovelace"));
  assert.ok(onelinerText.includes("Mathematician"));
  assert.ok(!onelinerText.includes("—"), "embedding text uses quiet middle dot, not em dash");
});

test("buildPersonSynthesisPrompt injects sparse trajectory_arcs guardrail when < 2 milestones exist", () => {
  const prompt = lib.buildPersonSynthesisPrompt({
    person: {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Guido Rosso",
      headline: null,
      about: null,
      location: null,
    },
    roles: [],
    education: [],
    skills: [],
    headlineHistory: [],
    artifacts: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        type: "social_post",
        sourceUrl: "https://www.linkedin.com/feed/update/urn:li:activity:7100000000000000001/",
        snapshotId: null,
        text: "Notes on interactive vector state machines and 60fps canvas design tools.",
      },
    ],
    userNotes: [],
    extractedFacts: [],
    validSnapshotIds: [],
    validObservationIds: [],
    completenessState: "partial_posts_only",
  });

  assert.match(prompt, /Source coverage: captured posts only/);
  assert.match(prompt, /You MUST return "trajectory_arcs": \[\]/);
});

test("importConnectionsCsv additively backfills headline, organisation, and role on existing headline-null stubs", async () => {
  const existingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const people = new Map([
    [
      existingId,
      {
        id: existingId,
        profileUrl: "https://www.linkedin.com/in/stub-contact/",
        name: "Stub Contact",
        headline: null,
      },
    ],
  ]);
  const roles = [];
  const orgs = new Map();

  const mockConn = makeSqlMock((query, values) => {
    if (query.startsWith("select i.object_id")) return [];
    if (query.startsWith("select id from public.person where lower(profile_url)")) {
      const [u1, u2] = values;
      for (const p of people.values()) {
        if (p.profileUrl.toLowerCase() === u1 || p.profileUrl.toLowerCase() === u2) return [{ id: p.id }];
      }
      return [];
    }
    if (query.startsWith("update public.person set headline = coalesce")) {
      const [headline, id] = values;
      const p = people.get(id);
      if (p && p.headline === null) {
        p.headline = headline;
        return [{ id }];
      }
      return [];
    }
    if (query.startsWith("select id from public.role where person_id")) {
      return roles.filter((r) => r.personId === values[0]);
    }
    if (query.startsWith("select id from public.organisation where slug")) {
      const slug = values[0];
      return orgs.has(slug) ? [{ id: orgs.get(slug) }] : [];
    }
    if (query.startsWith("insert into public.organisation")) {
      orgs.set(values[1], values[0]);
      return [];
    }
    if (query.startsWith("insert into public.role")) {
      roles.push({ id: values[0], personId: values[1], orgId: values[2], title: values[3] });
      return [];
    }
    return [];
  });

  const csv = [
    "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
    "Stub,Contact,https://www.linkedin.com/in/stub-contact/,,Field Studio,Design Engineer,14 Aug 2024",
  ].join("\n");

  const summary = await lib.importConnectionsCsv(mockConn, csv, { chunkSize: 10 });
  assert.equal(summary.status, "completed");
  assert.equal(summary.skippedCount, 1);
  assert.equal(people.get(existingId).headline, "Design Engineer at Field Studio");
  assert.equal(roles.length, 1);
  assert.equal(roles[0].title, "Design Engineer");
});

test("importSavedPosts links artifact.person_id when authorProfileUrl matches an existing person exactly", async () => {
  const existingPersonId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const insertedArtifacts = [];

  const mockConn = makeSqlMock((query, values) => {
    if (query.startsWith("select object_id")) return [];
    if (query.startsWith("select id from public.artifact")) return [];
    if (query.includes("from public.person p") && query.includes("lower(p.profile_url)")) {
      return [{ id: existingPersonId }];
    }
    if (query.startsWith("insert into public.artifact")) {
      insertedArtifacts.push({ id: values[0], personId: values[1] });
      return [];
    }
    return [];
  });

  const urn = "urn:li:activity:7234567890123456799";
  const res = await lib.importSavedPosts(mockConn, [
    {
      urn,
      sourceUrl: `https://www.linkedin.com/feed/update/${urn}/`,
      authorName: "Elena Vance",
      authorProfileUrl: "https://linkedin.com/in/Elena-Vance/?trk=feed",
      authorHeadline: "Spatial Architect",
      bodyText: "Archival spatial UI notes.",
    },
  ]);

  assert.equal(res.insertedCount, 1);
  assert.equal(insertedArtifacts[0].personId, existingPersonId);
});

test("searchDormantArchive excludes topicless stub_identity_only rows from semantic recall and weights completeness", async () => {
  const unitVec = Array.from({ length: 768 }, (_, i) => (i % 5 === 0 ? 0.2 : 0.01));
  const mockSql = makeSqlMock((query) => {
    if (query.includes("from public.person p") && query.includes("profile_embedding <=>")) {
      return [
        {
          id: "00000000-0000-4000-8000-000000000010",
          name: "Stub Name Only",
          headline: null,
          about: null,
          lastProfileSyncAt: null,
          hasRole: false,
          profileUrl: "https://www.linkedin.com/in/stub-name/",
          similarity: 0.92,
        },
        {
          id: "00000000-0000-4000-8000-000000000011",
          name: "Headline Contact",
          headline: "Spatial Computing Engineer",
          about: null,
          lastProfileSyncAt: null,
          hasRole: true,
          profileUrl: "https://www.linkedin.com/in/headline-contact/",
          similarity: 0.85,
        },
        {
          id: "00000000-0000-4000-8000-000000000012",
          name: "Full Profile Contact",
          headline: "Spatial Computing Lead",
          about: "Shipping spatial UI systems.",
          lastProfileSyncAt: "2026-12-20T00:00:00Z",
          hasRole: true,
          profileUrl: "https://www.linkedin.com/in/full-profile/",
          similarity: 0.82,
        },
      ];
    }
    return [];
  });

  const hits = await lib.searchDormantArchive(mockSql, "spatial computing", {
    kinds: ["person"],
    limit: 5,
    embedQuery: async () => unitVec,
  });

  assert.equal(hits.length, 2, "stub_identity_only row must be excluded from semantic recall");
  assert.equal(hits[0].label, "Full Profile Contact", "full_profile (0.82 * 1.0) ranks above stub_oneliner (0.85 * 0.85 = 0.723)");
  assert.equal(hits[0].completenessState, "full_profile");
  assert.equal(hits[1].completenessState, "stub_oneliner");
});

test("ask prompt labels sparse coverage explicitly and Luminous Edition UI has zero shadows or em dashes", () => {
  const msg = lib.userMessage("Who works on spatial tools?", [
    {
      kind: "synthesis",
      artifactId: null,
      personId: "11111111-1111-4111-8111-111111111111",
      personName: "Elena Vance",
      text: "Spatial systems designer.",
      capturedAt: new Date("2026-11-01T00:00:00Z"),
      similarity: 0.8,
      completenessState: "stub_oneliner",
    },
  ]);
  assert.match(msg, /headline only/);
  assert.match(lib.SYSTEM_PROMPT, /full profile is not yet captured/);

  // Verify Luminous Edition hard locks on touched UI files
  const broadsheetCss = read("components/person/person-broadsheet.css");
  const settingsCss = read("components/settings/settings.css");
  const whisperTsx = read("components/query/DormantWhisperBand.tsx");
  const completenessTs = read("lib/memory/completeness.ts");

  assert.doesNotMatch(broadsheetCss, /box-shadow|drop-shadow/i);
  assert.doesNotMatch(settingsCss, /box-shadow|drop-shadow/i);
  assert.doesNotMatch(whisperTsx, /—/);
  assert.doesNotMatch(completenessTs, /—/);
});
