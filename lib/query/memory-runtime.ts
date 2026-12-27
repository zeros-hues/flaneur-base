import "server-only";
import { sql } from "@/lib/db";
import { generateJsonObjectWithGemini } from "@/lib/enrich/gemini";
import { generateJsonObject } from "@/lib/enrich/groq";
import { buildFallbackResurfacePlan, parsePlan } from "../retrieval/planner";
import { postgresRetrievalReader } from "../retrieval/postgres-reader";
import { searchDormantArchive } from "../retrieval/postgres-semantic";
import type { DormantMatchItem } from "./blocks";
import { memoryQuery } from "./memory";
import { memoryLabelsInTransaction } from "./postgres-labels";
import { visiblePrincipals, type SessionContext } from "../session/tenancy";

function sanitizeDormantCopy(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/^\(\d+\)\s+/, "")
    .replace(/\s*\|\s*LinkedIn\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Planner receives query/reference only. Stored evidence is displayed locally, not sent for synthesis. */
export async function runMemoryQuery(question: string, session?: SessionContext) {
  const principals = session ? visiblePrincipals(session) : undefined;
  const block = await memoryQuery(question, new Date().toISOString(), {
    planner: {
      async plan(instructions, input) {
        // 1. Primary: Groq (openai/gpt-oss-120b)
        try {
          const reply = await generateJsonObject(instructions, input);
          const check = parsePlan(reply, question);
          if (check.state !== "invalid") return reply;
        } catch {
          // Fall through cleanly to Gemini planner when Groq is rate-limited or unavailable.
        }
        // 2. Automatic resilient LLM fallback: Gemini (gemini-3.5-flash-lite)
        try {
          const reply = await generateJsonObjectWithGemini(instructions, input);
          const check = parsePlan(reply, question);
          if (check.state !== "invalid") return reply;
        } catch {
          // Fall through cleanly to deterministic local resurface plan when both LLM providers are unavailable.
        }
        return JSON.stringify(buildFallbackResurfacePlan(question));
      },
    },
    reader: postgresRetrievalReader(sql, principals),
    async labels(ids) {
      if (!ids.length) return [];
      const result = await sql.begin("isolation level read committed read only", async (tx) => {
        await tx`set local statement_timeout = '10s'`;
        return { rows: await memoryLabelsInTransaction(tx, ids, principals) };
      });
      return result.rows;
    },
  });

  let dormant_matches: DormantMatchItem[] = [];
  if (question.trim().length >= 2) {
    try {
      const hits = await sql.begin("isolation level read committed read only", async (tx) => {
        await tx`set local statement_timeout = '5s'`;
        return searchDormantArchive(tx, question, { limit: 6, allowedPrincipals: principals });
      });
      dormant_matches = hits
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
      dormant_matches = [];
    }
  }

  return { blocks: [block], routed_json: null, dormant_matches };
}
