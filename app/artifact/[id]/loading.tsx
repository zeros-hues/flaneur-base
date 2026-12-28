import { ArchivalRouteLoading } from "@/components/loading/ArchivalLoadLedger";

const ARTIFACT_STAGES = [
  {
    id: "artifact-unseal",
    label: "Unsealing saved post dossier",
    detail: "Loading original source text and capture metadata",
    atMs: 0,
  },
  {
    id: "artifact-layers",
    label: "Separating user notes, extracted facts, and synthesis",
    detail: "Verifying truth-layer evidence links",
    atMs: 360,
  },
] as const;

export default function ArtifactLoading() {
  return (
    <ArchivalRouteLoading
      eyebrow="MEMORY DOSSIER // ARTIFACT"
      title="Unsealing saved memory."
      stages={ARTIFACT_STAGES}
    />
  );
}
