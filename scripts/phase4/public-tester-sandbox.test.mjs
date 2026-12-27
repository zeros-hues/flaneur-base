import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const ROOT = process.cwd();
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const outfile = resolve(ROOT, "node_modules/.cache/flaneur/public-tester-sandbox.mjs");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  stdin: {
    contents: `
      export {
        DEMO_SNAPSHOT_PRINCIPAL_ID,
        visiblePrincipals,
        isSnapshotPrincipal,
        normalizeGuestDisplayName,
        sanitizeNextPath,
      } from "./lib/session/tenancy";
      export { extractInlineCaptureText } from "./lib/capture/inline-hydrate";
    `,
    resolveDir: ROOT,
  },
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  alias: { "server-only": resolve(ROOT, "scripts/phase4/noop-server-only.mjs") },
  tsconfig: resolve(ROOT, "tsconfig.json"),
  logLevel: "silent",
});

// Ensure server-only alias stub exists cleanly (create inline if absent before build)
const lib = await import(pathToFileURL(outfile).href);

test("visiblePrincipals pairs DEMO_SNAPSHOT_PRINCIPAL_ID with the caller principal only", () => {
  const guestA = "11111111-1111-4111-8111-111111111111";
  const guestB = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(lib.visiblePrincipals({ principalId: guestA }), [
    lib.DEMO_SNAPSHOT_PRINCIPAL_ID,
    guestA,
  ]);
  assert.ok(!lib.visiblePrincipals({ principalId: guestA }).includes(guestB));
  assert.deepEqual(lib.visiblePrincipals({ principalId: lib.DEMO_SNAPSHOT_PRINCIPAL_ID }), [
    lib.DEMO_SNAPSHOT_PRINCIPAL_ID,
  ]);
  assert.equal(lib.isSnapshotPrincipal(lib.DEMO_SNAPSHOT_PRINCIPAL_ID), true);
  assert.equal(lib.isSnapshotPrincipal(guestA), false);
});

test("normalizeGuestDisplayName trims control chars and rejects blank or oversized names", () => {
  assert.equal(lib.normalizeGuestDisplayName("  Ada   Lovelace \n"), "Ada Lovelace");
  assert.equal(lib.normalizeGuestDisplayName("   "), null);
  assert.equal(lib.normalizeGuestDisplayName("A".repeat(41)), null);
  assert.equal(lib.normalizeGuestDisplayName("A".repeat(40)), "A".repeat(40));
});

test("sanitizeNextPath blocks open redirects and login/api loops", () => {
  assert.equal(lib.sanitizeNextPath("/atlas"), "/atlas");
  assert.equal(lib.sanitizeNextPath("/walk"), "/walk");
  assert.equal(lib.sanitizeNextPath("https://evil.example"), "/");
  assert.equal(lib.sanitizeNextPath("//evil.example"), "/");
  assert.equal(lib.sanitizeNextPath("/login"), "/");
  assert.equal(lib.sanitizeNextPath("/api/guest/session"), "/");
});

test("extractInlineCaptureText strips scripts/NULs and extracts clean body, author, and hashtags", () => {
  const html = `
    <html>
      <head>
        <title>(3) Spatial Interfaces Study | LinkedIn</title>
        <meta name="author" content="Elena Vance" />
      </head>
      <body>
        <script>alert("noise")</script>
        <article>
          Building tactile map UIs for personal memory archives.\0 #SpatialUI #DesignSystems
        </article>
      </body>
    </html>
  `;
  const extracted = lib.extractInlineCaptureText(html, "https://www.linkedin.com/posts/elena_1", "social_post");
  assert.ok(extracted.bodyText.includes("Spatial Interfaces Study"));
  assert.ok(extracted.bodyText.includes("Building tactile map UIs"));
  assert.ok(!extracted.bodyText.includes("alert("));
  assert.ok(!extracted.bodyText.includes("\u0000"));
  assert.equal(extracted.authorHeadline, "Elena Vance");
  assert.deepEqual(extracted.hashtags, ["SpatialUI", "DesignSystems"]);
});

test("Sandbox Luminous Edition stylesheets and components enforce zero drop shadows and zero em dashes", () => {
  const sandboxCss = read("components/sandbox/sandbox.css");
  const welcomeTsx = read("components/sandbox/GuestWelcomeCard.tsx");
  const barTsx = read("components/sandbox/GuestSandboxBar.tsx");
  const tourTsx = read("components/sandbox/EditorialWalkthrough.tsx");

  assert.doesNotMatch(sandboxCss, /box-shadow\s*:/i, "sandbox.css must not use box-shadow");
  assert.doesNotMatch(sandboxCss, /drop-shadow\s*\(/i, "sandbox.css must not use drop-shadow");
  for (const [name, src] of [
    ["GuestWelcomeCard.tsx", welcomeTsx],
    ["GuestSandboxBar.tsx", barTsx],
    ["EditorialWalkthrough.tsx", tourTsx],
  ]) {
    assert.ok(!src.includes("—"), `${name} must not contain em dashes`);
  }
});
