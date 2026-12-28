import { ArchivalRouteLoading } from "@/components/loading/ArchivalLoadLedger";

const PERSON_STAGES = [
  {
    id: "person-unseal",
    label: "Unsealing person dossier",
    detail: "Loading profile roles, saved posts, and encounters",
    atMs: 0,
  },
  {
    id: "person-layers",
    label: "Checking verified career facts and shared threads",
    detail: "Keeping source facts distinct from AI synthesis",
    atMs: 360,
  },
] as const;

export default function PersonLoading() {
  return (
    <ArchivalRouteLoading
      eyebrow="MEMORY DOSSIER // PERSON"
      title="Unsealing voice profile."
      stages={PERSON_STAGES}
    />
  );
}
