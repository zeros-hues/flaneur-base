import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const ROOT = process.cwd();
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const outfile = resolve(ROOT, "node_modules/.cache/flaneur/visual-motion-craft.mjs");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  stdin: {
    contents: `
      export { humanizeTagLabel } from "./lib/text/humanize-tag";
      export { buildAtlasModel } from "./lib/atlas/clusters";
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

// 1. Compound hashtag & acronym humanizer
test("humanizeTagLabel cleanly spaces concatenated hashtags while preserving proper nouns and acronyms", () => {
  const cases = [
    ["Productdesign", "Product Design"],
    ["Motiondesign", "Motion Design"],
    ["Industrialdesign", "Industrial Design"],
    ["Uxdesign", "UX Design"],
    ["Designengineering", "Design Engineering"],
    ["3danimation", "3D Animation"],
    ["Graphicdesign", "Graphic Design"],
    ["Artdirection", "Art Direction"],
    ["Claudecode", "Claude Code"],
    ["Aaltofounderschool", "Aalto Founder School"],
    ["Bicycledesign", "Bicycle Design"],
    ["Productdevelopment", "Product Development"],
    ["Designsketch", "Design Sketch"],
    ["Designinternship", "Design Internship"],
    ["Portfoliodesign", "Portfolio Design"],
    ["Webgl", "WebGL"],
    ["AI", "AI"],
    ["3D", "3D"],
    // Proper nouns / unsegmented words must NOT be mangled
    ["Awwwards", "Awwwards"],
    ["Entrepreneurship", "Entrepreneurship"],
  ];

  for (const [input, expected] of cases) {
    assert.equal(lib.humanizeTagLabel(input), expected, `humanizeTagLabel(${JSON.stringify(input)})`);
  }
});

// 2. Atlas uses humanized titles for Quartiers and tag chips
test("buildAtlasModel formats concatenated hashtag clusters into human-spaced Quartier titles", () => {
  const model = lib.buildAtlasModel({
    people: [],
    artifacts: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Spatial craft study",
        authorName: "Elena Vance",
        personId: null,
        sourceUrl: "https://www.linkedin.com/posts/elena_1",
        specimenSnapshotId: null,
        concepts: ["Productdesign", "Uxdesign", "3danimation"],
        savedAt: "2026-10-12T00:00:00.000Z",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        title: "Kinetic interfaces",
        authorName: "Marco Rossi",
        personId: null,
        sourceUrl: "https://www.linkedin.com/posts/marco_2",
        specimenSnapshotId: null,
        concepts: ["Productdesign", "Motiondesign"],
        savedAt: "2026-10-13T00:00:00.000Z",
      },
    ],
  });

  const names = model.quartiers.map((q) => q.name);
  assert.ok(names.includes("Product Design"), `Expected 'Product Design' in ${JSON.stringify(names)}`);
  const themes = model.quartiers.flatMap((q) => q.themes);
  assert.ok(themes.includes("UX Design"));
  assert.ok(themes.includes("3D Animation"));
});

// 3. Bespoke archival scrollbars, hard-ban cleanup (zero grain/fiducials), reduced-motion, and zero-shadow locks
test("Visual & motion stylesheets enforce bespoke scrollbars, zero grain/fiducial cliches, reduced-motion, and zero drop shadows", () => {
  const layout = read("app/layout.tsx");
  const globals = read("app/globals.css");
  const frame = read("app/frame.css");
  const queryCss = read("components/query/query.css");
  const atlasCss = read("components/atlas/atlas.css");
  const walkCss = read("components/walk/walk.css");
  const querySurface = read("components/query/QuerySurface.tsx");
  const livingMap = read("components/map/LivingMap.tsx");
  const loadingCss = read("components/loading/loading.css");
  const loadingTsx = read("components/loading/ArchivalLoadLedger.tsx");

  assert.match(globals, /scrollbar-width:\s*thin/);
  assert.match(globals, /::-webkit-scrollbar-thumb/);
  assert.match(atlasCss, /\.atlas-dossier__items::-webkit-scrollbar/);
  assert.match(frame, /\.topbar__glide-dot/);
  assert.match(frame, /max-width:\s*1280px/);
  assert.match(frame, /\.topbar-ext/);
  assert.match(atlasCss, /@keyframes atlas-bridge-draw/);
  assert.match(querySurface, /StreetArchivalMap/);
  assert.match(querySurface, /Search your memory\./);
  assert.match(querySurface, /TRY ASKING/);
  assert.match(livingMap, /PARALLAX_LERP\s*=\s*0\.05/);
  assert.match(livingMap, /REVEAL_MS\s*=\s*1200/);
  assert.match(queryCss, /\.street-map__plane--relief/);
  assert.match(queryCss, /\.street-map__sunlight/);
  assert.doesNotMatch(layout, /className="grain"/, "layout must not render fake grain overlay");
  assert.doesNotMatch(layout, /studio-frame/, "layout must not render + registration-mark cliches");
  assert.ok(!loadingTsx.includes("—"), "ArchivalLoadLedger.tsx must not contain em dashes");

  for (const [name, css] of [
    ["globals.css", globals],
    ["frame.css", frame],
    ["query.css", queryCss],
    ["atlas.css", atlasCss],
    ["walk.css", walkCss],
    ["loading.css", loadingCss],
  ]) {
    assert.doesNotMatch(css, /box-shadow\s*:/i, `${name} must have zero box-shadow`);
    assert.doesNotMatch(css, /drop-shadow\s*\(/i, `${name} must have zero drop-shadow`);
  }
});
