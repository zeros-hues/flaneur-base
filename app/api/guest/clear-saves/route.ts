import { authorizeApiSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { clearGuestSaves, getGuestSandboxSummary } from "@/lib/session/guest-sandbox";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = {
  "cache-control": "no-store",
  vary: "Cookie, Authorization",
  "x-content-type-options": "nosniff",
};

export async function POST(request: Request): Promise<Response> {
  const auth = await authorizeApiSession(request, { required: "write" });
  if (!auth.ok) return auth.response;

  if (auth.session.role !== "guest") {
    return Response.json({ error: "guest_sandbox_only" }, { status: 403, headers });
  }

  try {
    const result = await clearGuestSaves(sql, auth.session.principalId);
    const summary = await getGuestSandboxSummary(sql, auth.session.principalId);
    return Response.json(
      { cleared: true, deletedObjects: result.deletedObjects, summary },
      { status: 200, headers },
    );
  } catch {
    return Response.json({ error: "clear_failed" }, { status: 503, headers });
  }
}
