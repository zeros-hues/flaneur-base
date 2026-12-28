import type { Metadata } from "next";
import { Walk } from "@/components/walk/Walk";
import { requireSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { postgresWalkView } from "@/lib/walk/postgres-view";
import type { WalkRead } from "@/lib/walk/view";

export const metadata: Metadata = { title: "The Walk · Flaneur" };
export const dynamic = "force-dynamic";

const readWalkView = postgresWalkView(sql);

export default async function WalkPage() {
  const session = await requireSession({ nextPath: "/walk" });
  let initialView: WalkRead | null = null;
  try {
    initialView = await readWalkView(session.principalId);
  } catch {
    initialView = null;
  }
  return (
    <main className="walk-page">
      <Walk initialView={initialView} />
    </main>
  );
}
