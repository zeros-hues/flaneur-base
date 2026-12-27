import { authorizeApiSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { issueGuestPairingToken } from "@/lib/session/guest-sandbox";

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
    const issued = await issueGuestPairingToken(sql, auth.session);
    return Response.json(
      {
        token: issued.token,
        displayName: auth.session.displayName ?? "Guest",
        captureCount: issued.captureCount,
        maxCaptures: issued.maxCaptures,
        expiresAt: issued.expiresAt,
      },
      { status: 200, headers },
    );
  } catch {
    return Response.json({ error: "pairing_unavailable" }, { status: 503, headers });
  }
}
