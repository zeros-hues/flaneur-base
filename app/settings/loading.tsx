import { ArchivalRouteLoading } from "@/components/loading/ArchivalLoadLedger";

const SETTINGS_STAGES = [
  {
    id: "settings-read",
    label: "Reading saved queries and archive ledger",
    detail: "Checking session scope and sync status",
    atMs: 0,
  },
  {
    id: "settings-counts",
    label: "Gathering stamped trail and substratum totals",
    detail: "Preparing archive controls",
    atMs: 380,
  },
] as const;

export default function SettingsLoading() {
  return (
    <ArchivalRouteLoading
      eyebrow="SETTINGS // ARCHIVE DESK"
      title="Opening archive ledger."
      stages={SETTINGS_STAGES}
    />
  );
}
