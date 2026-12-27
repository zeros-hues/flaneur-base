/**
 * Principled compound-hashtag and label humanizer for Flaneur's archival typography.
 * Converts concatenated social hashtags (e.g. "Productdesign", "3danimation", "Uxdesign",
 * "Designengineering", "Aaltofounderschool", "Webgl") into crisp editorial title-case
 * using whole-word dynamic-programming segmentation — never mangling unknown single words
 * or proper nouns like "Awwwards" or "Entrepreneurship".
 */

const ACRONYMS: Readonly<Record<string, string>> = {
  ai: "AI",
  ui: "UI",
  ux: "UX",
  "3d": "3D",
  "2d": "2D",
  vr: "VR",
  ar: "AR",
  xr: "XR",
  ml: "ML",
  llm: "LLM",
  llms: "LLMs",
  webgl: "WebGL",
  webgpu: "WebGPU",
  css: "CSS",
  html: "HTML",
  svg: "SVG",
  api: "API",
  cms: "CMS",
  saas: "SaaS",
  b2b: "B2B",
  b2c: "B2C",
  d2c: "D2C",
  ceo: "CEO",
  cto: "CTO",
  vp: "VP",
  pm: "PM",
  iit: "IIT",
  iim: "IIM",
  nptel: "NPTEL",
  iot: "IoT",
  cad: "CAD",
  hci: "HCI",
  gpu: "GPU",
  mcp: "MCP",
  cg: "CG",
  os: "OS",
  pdf: "PDF",
  ocr: "OCR",
  genai: "GenAI",
  openai: "OpenAI",
  figma: "Figma",
  framer: "Framer",
  webgl2: "WebGL2",
  iphone: "iPhone",
  macos: "macOS",
  ios: "iOS",
};

const LOWERCASE_CONNECTORS = new Set(["of", "in", "for", "and", "to", "the", "on", "at", "by", "with"]);

/**
 * Curated root vocabulary for exact whole-word DP segmentation of concatenated hashtags.
 * A single lowercase token is ONLY segmented when 100% of its characters partition cleanly
 * into words from this vocabulary (preventing accidental mid-word splits of proper nouns).
 */
const COMPOUND_VOCAB = new Set([
  // 2-letter domain prefixes/connectors (only valid when paired with another token)
  "ai", "ui", "ux", "3d", "2d", "vr", "ar", "xr", "ml", "of", "in", "to", "by", "on",
  // Core design, engineering, product, art & founder roots
  "aalto", "agent", "agents", "agentic", "agile", "aina", "animation", "app", "apps", "architecture", "archive",
  "art", "automation", "brand", "branding", "build", "builder", "builders", "building", "business", "bicycle",
  "career", "careers", "case", "claude", "cloud", "code", "coding", "color", "commerce", "communication",
  "community", "company", "computational", "concept", "content", "craft", "creative", "creativity", "culture",
  "data", "deep", "design", "designer", "designers", "dev", "developer", "development", "digital", "direction",
  "editorial", "education", "engineer", "engineering", "enterprise", "experience", "fashion", "figma", "film",
  "finance", "founder", "founders", "framework", "framer", "front", "frontend", "full", "future", "game",
  "games", "gaming", "gen", "generative", "graphic", "graphics", "growth", "hardware", "health", "hiring",
  "human", "icon", "icons", "identity", "illustration", "india", "industrial", "info", "information", "ink",
  "innovation", "inspiration", "interaction", "interactive", "interface", "interfaces", "intern", "internship",
  "interview", "interviews", "investing", "job", "jobs", "journey", "kinetic", "lab", "labs", "launch",
  "layout", "leadership", "learning", "life", "lighting", "logo", "machine", "maker", "making", "management",
  "marketing", "master", "media", "memory", "mental", "micro", "minimal", "mobile", "model", "modeling",
  "modern", "motion", "music", "native", "network", "next", "no", "notes", "open", "ops", "packaging",
  "paper", "personal", "photo", "photography", "physical", "pixel", "platform", "play", "portfolio", "print",
  "process", "product", "production", "project", "prompt", "prototype", "prototyping", "psychology", "public",
  "real", "redesign", "render", "rendering", "research", "resume", "robotics", "saas", "scale", "school",
  "science", "search", "service", "shader", "shaders", "ship", "shipping", "sketch", "sketching", "skill",
  "skills", "smart", "social", "software", "sound", "space", "spatial", "stack", "startup", "startups",
  "story", "storytelling", "strategy", "studio", "style", "surface", "sustainability", "system", "systems",
  "tactile", "talent", "taste", "team", "tech", "technology", "thinking", "time", "token", "tokens", "tool",
  "tooling", "tools", "type", "typography", "user", "venture", "video", "vision", "visual", "voice", "web",
  "webgl", "workflow", "work", "world", "writing", "year", "young",
]);

/**
 * Exact dynamic-programming segmentation of a single lowercase alphanumeric token.
 * Returns segmented parts ONLY if 100% of characters match COMPOUND_VOCAB into >= 2 parts.
 */
function segmentConcatenatedWord(token: string): string[] | null {
  const lower = token.toLowerCase();
  if (lower.length < 5 || lower.length > 34) return null;
  if (ACRONYMS[lower] || COMPOUND_VOCAB.has(lower)) return null;

  const n = lower.length;
  // dp[i] = { parts, cost } for prefix lower[0..i]
  const dp: Array<{ parts: string[]; cost: number } | null> = new Array(n + 1).fill(null);
  dp[0] = { parts: [], cost: 0 };

  for (let i = 0; i < n; i++) {
    const cur = dp[i];
    if (!cur) continue;
    for (let j = i + 2; j <= n; j++) {
      const piece = lower.slice(i, j);
      if (!COMPOUND_VOCAB.has(piece)) continue;
      // Slightly penalize 2-char pieces unless they are high-signal tech prefixes (ai/ui/ux/3d/2d/vr/ar/xr/ml)
      const isStrongShort = piece.length === 2 && Boolean(ACRONYMS[piece]);
      const pieceCost = piece.length === 2 && !isStrongShort ? 2.2 : 1.0;
      const nextCost = cur.cost + pieceCost;
      const existing = dp[j];
      if (!existing || nextCost < existing.cost) {
        dp[j] = { parts: [...cur.parts, piece], cost: nextCost };
      }
    }
  }

  const best = dp[n];
  if (!best || best.parts.length < 2) return null;
  // Reject fragmentations where every piece is tiny (e.g. "in+to+on")
  if (!best.parts.some((p) => p.length >= 3)) return null;
  return best.parts;
}

function formatSingleWord(word: string, isFirst: boolean): string {
  const lower = word.toLowerCase();
  const acronym = ACRONYMS[lower];
  if (acronym) return acronym;
  if (!isFirst && LOWERCASE_CONNECTORS.has(lower)) return lower;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Humanizes raw tags, hashtags, or Quartier cluster labels into crisp editorial display titles.
 * Example: "Productdesign" -> "Product Design", "3danimation" -> "3D Animation", "Webgl" -> "WebGL".
 */
export function humanizeTagLabel(raw: string): string {
  const preCleaned = raw
    .replace(/^#+/, "")
    .replace(/[_-]+/g, " ")
    // Split camelCase boundaries ("DesignEngineering" -> "Design Engineering")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    // Split uppercase acronym + Word ("UIDesign" -> "UI Design")
    .replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();

  if (!preCleaned) return "";

  const expanded: string[] = [];
  for (const rawWord of preCleaned.split(" ")) {
    if (!rawWord) continue;
    // Check explicit acronym before any digit splitting (preserves "3D", "WebGL", "B2B")
    if (ACRONYMS[rawWord.toLowerCase()]) {
      expanded.push(rawWord);
      continue;
    }
    // Split leading "3d"/"2d" concatenated with words ("3danimation" -> "3d" + "animation")
    const dimPrefix = rawWord.match(/^([23]d)([a-z]{3,})$/i);
    if (dimPrefix) {
      expanded.push(dimPrefix[1]!);
      const restSegs = segmentConcatenatedWord(dimPrefix[2]!);
      if (restSegs) expanded.push(...restSegs);
      else expanded.push(dimPrefix[2]!);
      continue;
    }
    // Try exact whole-word DP compound segmentation for pure alphanumeric hashtags
    if (/^[a-z0-9]+$/i.test(rawWord)) {
      const segs = segmentConcatenatedWord(rawWord);
      if (segs) {
        expanded.push(...segs);
        continue;
      }
    }
    expanded.push(rawWord);
  }

  return expanded.map((w, idx) => formatSingleWord(w, idx === 0)).join(" ");
}
