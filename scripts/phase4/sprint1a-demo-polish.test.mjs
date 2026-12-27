import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const ROOT = process.cwd();
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const outfile = resolve(ROOT, "node_modules/.cache/flaneur/sprint1a-demo-polish.mjs");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  stdin: {
    contents: `
      export { buildArtifactViewModel } from "./lib/artifact/view-model";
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

// 1. Artifact view-model: author parity, headline deduplication, lnkd.in links, and structured multimodal cards
test("buildArtifactViewModel resolves stored author, deduplicates lead headline, preserves lnkd.in links, and partitions multimodal blocks", () => {
  const detail = {
    id: "0c457327-5ff7-4398-ae0f-a603aae6c735",
    kind: "artifact",
    archived: false,
    artifact: {
      type: "post",
      sourceUrl: "https://www.linkedin.com/feed/update/urn:li:activity:7380000000000000000",
      capturedAt: "2026-12-27T06:00:00.000Z",
      publishedAt: "2026-10-15T09:00:00.000Z",
      authorSnapshot: "Prathosh A P · Associate Professor at IISc | LinkedIn",
      nextOffset: null,
      legacyPersonId: "11111111-1111-4111-8111-111111111111",
      captureNote: null,
      text: [
        "Introducing BiMoL-Diff for multi-scale diffusion. Read the paper at https://lnkd.in/gmF_VxRZ for full results.",
        "[Reshared post]\nOriginal thread exploring diffusion priors.",
        "[Carousel Document: BiMoL-Diff (2 slides)]",
        "[Carousel Slides (2 pages)]\nSlide 1: 001 002 003 004 Overview of the architecture.\nSlide 2: 005 006 007 008 Quantitative benchmark gains.",
        "[Image 1 (Visual)]\nA side-by-side comparison diagram of diffusion latency.\nText in media: 001 002 003 Latency drops 3.2x\nKey points: Faster sampling · Higher fidelity",
      ].join("\n\n"),
    },
    encounter: null,
    sources: [],
    nextSnapshot: null,
    encounters: [],
    nextEncounter: null,
    links: [],
    observations: [],
    nextObservation: null,
  };

  const vm = lib.buildArtifactViewModel(detail);

  // Author parity & published date
  assert.equal(vm.fallbackAuthor, "Prathosh A P");
  assert.equal(vm.savedDateUpper, "OCT 15, 2026");

  // Deduplicated headline vs paragraph 1
  assert.equal(vm.headline, "Introducing BiMoL-Diff for multi-scale diffusion.");
  assert.equal(vm.paragraphs.length, 1);
  const paraText = vm.paragraphs[0].tokens.map((t) => t.text).join("");
  assert.doesNotMatch(paraText, /Introducing BiMoL-Diff/, "opening sentence should not repeat verbatim in paragraph 1");

  // Shortlink preservation (lnkd.in/gmF_VxRZ, never "gmF VxRZ")
  const linkToken = vm.paragraphs[0].tokens.find((t) => t.kind === "link");
  assert.ok(linkToken);
  assert.equal(linkToken.text, "lnkd.in/gmF_VxRZ");
  assert.equal(linkToken.href, "https://lnkd.in/gmF_VxRZ");

  // Structured multimodal cards strictly separated from source caption
  assert.equal(vm.extractedMedia.length, 3);
  assert.equal(vm.extractedMedia[0].kind, "reshared");
  assert.equal(vm.extractedMedia[0].truthLayer, "source");

  assert.equal(vm.extractedMedia[1].kind, "carousel_slides");
  assert.equal(vm.extractedMedia[1].truthLayer, "extracted");
  assert.equal(vm.extractedMedia[1].title, "BiMoL-Diff (2 slides)");
  assert.equal(vm.extractedMedia[1].slides.length, 2);
  assert.equal(vm.extractedMedia[1].slides[0].label, "SLIDE 01");
  assert.doesNotMatch(vm.extractedMedia[1].slides[0].text, /001 002 003/, "PDF line numbers must be stripped");

  assert.equal(vm.extractedMedia[2].kind, "visual_analysis");
  assert.equal(vm.extractedMedia[2].truthLayer, "extracted");
  assert.deepEqual(vm.extractedMedia[2].keyPoints, ["Faster sampling", "Higher fidelity"]);
  assert.equal(vm.extractedMedia[2].extractedText, "Latency drops 3.2x");
});

// 2. Direction A locks: zero em dashes in metadata titles & core UI copy, zero box-shadows in CSS
test("Sprint 1A enforces zero em dashes in titles/UI copy and zero drop shadows in CSS", () => {
  const checkedFiles = [
    "app/artifact/[id]/page.tsx",
    "app/atlas/page.tsx",
    "app/city/page.tsx",
    "app/encounter/[id]/page.tsx",
    "app/snapshot/[id]/page.tsx",
    "app/walk/page.tsx",
    "components/query/QuerySurface.tsx",
    "components/atlas/AtlasView.tsx",
    "components/inspection/MemoryTrail.tsx",
  ];
  for (const rel of checkedFiles) {
    const src = read(rel);
    // Strip comments so only rendered strings/titles are audited
    const uncommented = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(uncommented, /—/, `${rel} must not contain em dashes in UI copy or metadata`);
  }

  for (const cssFile of ["components/query/query.css", "components/artifact/artifact.css"]) {
    const css = read(cssFile);
    assert.doesNotMatch(css, /box-shadow\s*:/i, `${cssFile} must have zero box-shadow`);
    assert.doesNotMatch(css, /drop-shadow\s*\(/i, `${cssFile} must have zero drop-shadow`);
  }
});
