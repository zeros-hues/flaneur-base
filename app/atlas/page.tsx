import type { Metadata } from "next";
import { AtlasView } from "@/components/atlas/AtlasView";
import { requireSession } from "@/lib/auth";
import { loadAtlas } from "@/lib/atlas/load";
import { visiblePrincipals } from "@/lib/session/tenancy";
import "@/components/atlas/atlas.css";

export const metadata: Metadata = { title: "Atlas · Flaneur" };
export const dynamic = "force-dynamic";

export default async function AtlasPage() {
  const session = await requireSession({ nextPath: "/atlas" });
  const model = await loadAtlas(visiblePrincipals(session));
  return <AtlasView model={model} />;
}
