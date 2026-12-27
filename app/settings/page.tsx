import type { Metadata } from "next";
import { desc, inArray } from "drizzle-orm";
import { Settings } from "@/components/settings/Settings";
import { savedQuery } from "@/db/schema";
import { requireSession } from "@/lib/auth";
import { db, sql as directSql } from "@/lib/db";
import { listImportDashboardState } from "@/lib/import/job-runner";
import { visiblePrincipals } from "@/lib/session/tenancy";

export const metadata: Metadata = { title: "settings · flaneur" };
export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requireSession({ nextPath: "/settings" });
  const isOwner = session.role === "owner";

  const [resolvedParams, saved, dashboard] = await Promise.all([
    searchParams,
    db
      .select({ id: savedQuery.id, text: savedQuery.text, lastRunAt: savedQuery.lastRunAt })
      .from(savedQuery)
      .where(inArray(savedQuery.ownerPrincipalId, visiblePrincipals(session)))
      .orderBy(desc(savedQuery.lastRunAt)),
    isOwner ? listImportDashboardState(directSql) : Promise.resolve(null),
  ]);

  const requestedTab = resolvedParams?.tab;
  const hasActiveOrAttentionJob = (dashboard?.activeJobs.length ?? 0) > 0;
  const initialTab =
    isOwner && (requestedTab === "archive" || (requestedTab !== "general" && hasActiveOrAttentionJob))
      ? "archive"
      : "general";

  return (
    <Settings
      role={session.role}
      displayName={session.displayName}
      saved={saved.map((q) => ({ ...q, lastRunAt: q.lastRunAt?.toISOString() ?? null }))}
      initialTab={initialTab}
      initialActiveJobs={dashboard?.activeJobs ?? []}
      initialImportHistory={dashboard?.history ?? []}
      initialArchiveCounts={
        dashboard?.counts ?? {
          stampedCount: 0,
          dormantCount: 0,
          indexedDormantCount: 0,
          unembeddedPeople: 0,
          unembeddedArtifacts: 0,
        }
      }
      initialHydrationQueue={dashboard?.hydrationQueue ?? []}
    />
  );
}
