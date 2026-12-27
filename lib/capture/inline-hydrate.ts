import "server-only";
import { parseHTML } from "linkedom";
import type postgres from "postgres";
import { embed, toVectorLiteral } from "@/lib/enrich/gemini";

function stripNul(value: string): string {
  return value.replace(/\u0000/g, "");
}

function cleanText(raw: string): string {
  return stripNul(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ExtractedInlineCapture {
  bodyText: string;
  authorHeadline: string | null;
  hashtags: string[];
}

/**
 * Fast, deterministic in-process extraction of captured HTML (LinkedIn post/profile or web article)
 * so captures are immediately searchable in The Street, Atlas, and The Walk on serverless Vercel
 * without waiting for an external CLI worker.
 */
export function extractInlineCaptureText(
  html: string,
  sourceUrl: string,
  kind: "profile_page" | "social_post" | "article",
): ExtractedInlineCapture {
  let title = "";
  let author = "";
  let body = "";

  try {
    const { document } = parseHTML(html);

    const meta = (selector: string) =>
      document.querySelector(selector)?.getAttribute("content")?.trim() ?? "";

    title =
      meta('meta[property="og:title"]') ||
      meta('meta[name="twitter:title"]') ||
      document.querySelector("title")?.textContent?.trim() ||
      "";

    author =
      meta('meta[name="author"]') ||
      document.querySelector(".update-components-actor__name, .feed-shared-actor__name, h1")?.textContent?.trim() ||
      "";

    // Remove non-content noise before reading body text
    for (const el of document.querySelectorAll("script, style, noscript, svg, nav, footer, header")) {
      el.remove();
    }

    const postCandidate =
      kind === "social_post"
        ? document.querySelector(
            ".feed-shared-update-v2__description, .update-components-text, article, main",
          )?.textContent ?? ""
        : document.querySelector("article, main, body")?.textContent ?? "";

    const descMeta = meta('meta[property="og:description"]') || meta('meta[name="description"]');
    body = cleanText(postCandidate || descMeta || document.documentElement?.textContent || "");
  } catch {
    body = cleanText(html.replace(/<[^>]+>/g, " "));
  }

  const cleanedTitle = cleanText(title)
    .replace(/^\(\d+\)\s+/, "")
    .replace(/\s*\|\s*LinkedIn\s*$/i, "");
  const cleanedAuthor = cleanText(author).slice(0, 140) || null;

  let combined = body;
  if (cleanedTitle && !combined.toLowerCase().startsWith(cleanedTitle.toLowerCase().slice(0, 40))) {
    combined = combined ? `${cleanedTitle}\n\n${combined}` : cleanedTitle;
  }
  if (!combined) combined = sourceUrl;

  const trimmedBody = combined.slice(0, 12_000);
  const hashtagMatches = trimmedBody.match(/#[A-Za-z][A-Za-z0-9_]{1,40}/g) ?? [];
  const hashtags = Array.from(new Set(hashtagMatches.map((h) => h.slice(1)))).slice(0, 10);

  let hostFallback: string | null = null;
  try {
    hostFallback = new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {
    hostFallback = null;
  }

  return {
    bodyText: trimmedBody,
    authorHeadline: cleanedAuthor || hostFallback,
    hashtags,
  };
}

/**
 * Hydrates the captured artifact row synchronously so lexical search, Atlas, and Walk see it immediately.
 */
export async function inlineHydrateCapturedArtifact(
  connection: ReturnType<typeof postgres>,
  params: {
    snapshotId: string;
    html: string;
    sourceUrl: string;
    kind: "profile_page" | "social_post" | "article";
    reasonForNoticing: string | null;
  },
): Promise<{ artifactId: string | null; embedText: string | null }> {
  const extracted = extractInlineCaptureText(params.html, params.sourceUrl, params.kind);

  const [snap] = await connection<{ artifactId: string | null }[]>`
    select artifact_id as "artifactId" from public.snapshot where id = ${params.snapshotId}::uuid limit 1
  `;
  const artifactId = snap?.artifactId ?? null;
  if (!artifactId) return { artifactId: null, embedText: null };

  await connection`
    update public.artifact
    set body_text = ${extracted.bodyText},
        author_headline_snapshot = coalesce(author_headline_snapshot, ${extracted.authorHeadline}),
        hashtags = case when cardinality(hashtags) = 0 then ${extracted.hashtags}::text[] else hashtags end
    where id = ${artifactId}::uuid
  `;

  await connection`
    update public.processing_job
    set state = 'succeeded', attempts = greatest(attempts, 1)
    where snapshot_id = ${params.snapshotId}::uuid and kind = 'parse' and state = 'queued'
  `;

  const embedParts = [
    extracted.authorHeadline ? `Author: ${extracted.authorHeadline}` : null,
    params.reasonForNoticing ? `Note: ${params.reasonForNoticing}` : null,
    extracted.bodyText.slice(0, 4000),
  ].filter(Boolean);

  return { artifactId, embedText: embedParts.join("\n\n") || null };
}

/**
 * Generates and stores the 768-dim Gemini embedding inside Next.js `after()` (Vercel waitUntil)
 * so semantic search lights up within ~1 second without blocking the extension save acknowledgement.
 */
export async function inlineEmbedCapturedArtifact(
  connection: ReturnType<typeof postgres>,
  artifactId: string,
  embedText: string,
): Promise<void> {
  if (!embedText.trim()) return;
  try {
    const [vec] = await embed([embedText], "RETRIEVAL_DOCUMENT");
    if (!vec?.length) return;
    const literal = toVectorLiteral(vec);
    await connection`
      update public.artifact
      set item_embedding = ${literal}::vector,
          embedding_model = 'gemini-embedding-001'
      where id = ${artifactId}::uuid
    `;
  } catch {
    // Graceful degradation: lexical search already works immediately even if Gemini quota is exhausted.
  }
}
