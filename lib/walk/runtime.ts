import "server-only";
import { sql } from "@/lib/db";
import { authorizeApiSession } from "@/lib/auth";
import { postgresWalkSessionStore } from "./postgres-sessions";
import { postgresWalkView } from "./postgres-view";
import { walkHandler } from "./handler";

const store = postgresWalkSessionStore(sql);
const read = postgresWalkView(sql);

export async function handleWalk(request: Request) {
  try {
    const auth = await authorizeApiSession(request);
    if (!auth.ok) return auth.response;
    const handler = walkHandler({
      ownerId: auth.session.principalId,
      store,
      read,
      authorize: async () => null,
    });
    return await handler(request);
  } catch {
    return Response.json({ error: "walk_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
