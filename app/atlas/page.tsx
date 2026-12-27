import type { Metadata } from "next";
import { AtlasView } from "@/components/atlas/AtlasView";
import { requireSession } from "@/lib/auth";
import { loadAtlas } from "@/lib/atlas/load";
import "@/components/atlas/atlas.css";

export const metadata: Metadata = { title: "Atlas · Flaneur" };
export const dynamic = "force-dynamic";

export default async function AtlasPage() {
  await requireSession();
  const model = await loadAtlas();
  return <AtlasView model={model} />;
}
