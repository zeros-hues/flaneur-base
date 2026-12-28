import { ArchivalRouteLoading } from "@/components/loading/ArchivalLoadLedger";

const WALK_STAGES = [
  {
    id: "walk-open",
    label: "Checking today's fixed Walk folio",
    detail: "Reading active stops and pacing state",
    atMs: 0,
  },
  {
    id: "walk-evidence",
    label: "Unsealing grounded source notes and context",
    detail: "Matching trail connections and original snapshots",
    atMs: 350,
  },
] as const;

export default function WalkLoading() {
  return (
    <ArchivalRouteLoading
      eyebrow="THE WALK // FL-02"
      title="Opening today's walk."
      stages={WALK_STAGES}
      showPacingRail
    />
  );
}
