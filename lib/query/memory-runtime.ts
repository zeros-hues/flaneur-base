import "server-only";
import { sql } from "@/lib/db";
import { generateJsonObjectWithGemini } from "@/lib/enrich/gemini";
import { generateJsonObject } from "@/lib/enrich/groq";
import { buildFallbackResurfacePlan, parsePlan } from "../retrieval/planner";
import { postgresRetrievalReader } from "../retrieval/postgres-reader";
import { resolveQueryVectors, searchDormantArchive } from "../retrieval/postgres-semantic";
import type { DormantMatchItem } from "./blocks";
import { memoryQuery } from "./memory";
import { memoryLabelsInTransaction } from "./postgres-labels";
import type { QueryProgressEvent } from "./progress";
import { visiblePrincipals, type SessionContext } from "../session/tenancy";

function sanitizeDormantCopy(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/^\(\d+\)\s+/, "")
    .replace(/\s*\|\s*LinkedIn\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface RunMemoryQueryOptions {
  onProgress?: (event: QueryProgressEvent) => void;
}

/** Planner receives query/reference only. Stored evidence is displayed locally, not sent for synthesis. */
export async function runMemoryQuery(
  question: string,
  session?: SessionContext,
  options?: RunMemoryQueryOptions,
) {
  const startedAt = performance.now();
  const emit = (id: string, label: string, progress: number, detail?: string) => {
    options?.onProgress?.({
      type: "stage",
      id,
      label,
      ...(detail ? { detail } : {}),
      progress,
      elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
    });
  };

  const principals = session ? visiblePrincipals(session) : undefined;
  const trimmed = question.trim();

  emit(
    "planning",
    "Understanding your question and generating 768d meaning vector",
    0.16,
    "Running intent planner and Gemini embedding in parallel",
  );

  // Start Gemini vector embedding immediately in parallel with Groq/Gemini planning.
  const prewarmVectorsPromise = trimmed.length >= 2 ? resolveQueryVectors(trimmed) : Promise.resolve(null);

  // Start dormant substratum recall right after vector resolves, running concurrently with stamped retrieval.
  const dormantPromise: Promise<DormantMatchItem[]> =
    trimmed.length >= 2
      ? (async () => {
          try {
            const vectors = await prewarmVectorsPromise;
            const hits = await sql.begin("isolation level read committed read only", async (tx) => {
              await tx`set local statement_timeout = '5s'`;
              return searchDormantArchive(tx, trimmed, {
                limit: 6,
                allowedPrincipals: principals,
                ...(vectors ? { embedQuery: async () => vectors.queryVector } : {}),
              });
            });
            return hits
              .map((hit) => {
                const label = sanitizeDormantCopy(hit.label);
                const subtitle = sanitizeDormantCopy(hit.subtitle) || null;
                return {
                  id: hit.id,
                  kind: hit.kind,
                  label: label || (hit.kind === "person" ? "Saved connection" : "Saved post"),
                  subtitle,
                  sourceUrl: hit.sourceUrl,
                  href: hit.kind === "person" ? `/person/${hit.id}` : `/artifact/${hit.id}`,
                  ...(hit.completenessState ? { completenessState: hit.completenessState } : {}),
                };
              })
              .filter((item) => item.label.length > 0);
          } catch {
            return [];
          }
        })()
      : Promise.resolve([]);

  const block = await memoryQuery(question, new Date().toISOString(), {
    planner: {
      async plan(instructions, input) {
        let providerLabel = "Groq planner";
        let resultJson: string | null = null;
        // 1. Primary: Groq (openai/gpt-oss-120b)
        try {
          const reply = await generateJsonObject(instructions, input);
          const check = parsePlan(reply, question);
          if (check.state !== "invalid") resultJson = reply;
        } catch {
          // Fall through cleanly to Gemini planner when Groq is rate-limited or unavailable.
        }
        // 2. Automatic resilient LLM fallback: Gemini
        if (!resultJson) {
          providerLabel = "Gemini planner";
          try {
            const reply = await generateJsonObjectWithGemini(instructions, input);
            const check = parsePlan(reply, question);
            if (check.state !== "invalid") resultJson = reply;
          } catch {
            // Fall through cleanly to deterministic local resurface plan when both LLM providers are unavailable.
          }
        }
        if (!resultJson) {
          providerLabel = "Local resurface index";
          resultJson = JSON.stringify(buildFallbackResurfacePlan(question));
        }
        emit(
          "retrieving",
          "Scanning stamped posts and voices across semantic + lexical indexes",
          0.46,
          `${providerLabel} ready · querying pgvector`,
        );
        return resultJson;
      },
    },
    reader: postgresRetrievalReader(sql, principals, (stage) => {
      emit(stage.id, stage.label, 0.72, stage.detail);
    }),
    async labels(ids) {
      if (!ids.length) return [];
      emit(
        "assembling",
        `Verifying provenance and assembling ${ids.length} grounded ${ids.length === 1 ? "memory" : "memories"}`,
        0.88,
        "Cross-checking dormant substratum and author snapshots",
      );
      const result = await sql.begin("isolation level read committed read only", async (tx) => {
        await tx`set local statement_timeout = '10s'`;
        return { rows: await memoryLabelsInTransaction(tx, ids, principals) };
      });
      return result.rows;
    },
  });

  const dormant_matches = await dormantPromise;

  return { blocks: [block], routed_json: null, dormant_matches };
}
