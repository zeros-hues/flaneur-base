import { ArchivalRouteLoading } from "@/components/loading/ArchivalLoadLedger";

const ATLAS_STAGES = [
  {
    id: "atlas-read",
    label: "Reading stamped people and posts from your trail",
    detail: "Loading canonical archive objects and concept links",
    atMs: 0,
  },
  {
    id: "atlas-cluster",
    label: "Clustering shared domains into thematic Quartiers",
    detail: "Grouping recurring themes and cross-domain bridges",
    atMs: 320,
  },
  {
    id: "atlas-plot",
    label: "Plotting Paris survey coordinates",
    detail: "Preparing spatial map and Quartier Dossier",
    atMs: 780,
  },
] as const;

export default function AtlasLoading() {
  return (
    <ArchivalRouteLoading
      eyebrow="ATLAS // SURVEY"
      title="Surveying your memory map."
      stages={ATLAS_STAGES}
    />
  );
}
