"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { playSlipLockClick } from "@/lib/audio/hanko";
import "./sandbox.css";

export interface GuestBarProps {
  displayName: string;
  initialSavesCount: number;
  snapshotPosts: number;
  maxCaptures: number;
}

export function GuestSandboxBar({
  displayName,
  initialSavesCount,
  snapshotPosts,
  maxCaptures,
}: GuestBarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [savesCount, setSavesCount] = useState(initialSavesCount);
  const [paired, setPaired] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const isLoginRoute = pathname === "/login";

  useEffect(() => {
    if (isLoginRoute) {
      delete document.documentElement.dataset.guestBar;
      return;
    }
    document.documentElement.dataset.guestBar = "true";
    const syncPaired = () => {
      setPaired(document.documentElement.dataset.flaneurPaired === "true");
    };
    syncPaired();
    const onReady = () => syncPaired();
    window.addEventListener("flaneur:extension-ready", onReady);
    const obs = new MutationObserver(syncPaired);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-flaneur-paired"],
    });
    return () => {
      delete document.documentElement.dataset.guestBar;
      window.removeEventListener("flaneur:extension-ready", onReady);
      obs.disconnect();
    };
  }, [isLoginRoute]);

  if (isLoginRoute) return null;

  async function handleClearSaves() {
    if (clearing) return;
    setClearing(true);
    setStatusNotice(null);
    try {
      const response = await fetch("/api/guest/clear-saves", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("CLEAR_FAILED");
      const data = (await response.json()) as {
        deletedObjects: number;
        summary?: { guestSavesTotal?: number };
      };
      setSavesCount(data.summary?.guestSavesTotal ?? 0);
      setConfirmClear(false);
      setStatusNotice("Your saves cleared");
      window.setTimeout(() => setStatusNotice(null), 3000);
      router.refresh();
    } catch {
      setStatusNotice("Could not clear saves");
      window.setTimeout(() => setStatusNotice(null), 3000);
    } finally {
      setClearing(false);
    }
  }

  async function handleSwitchGuest() {
    playSlipLockClick();
    await fetch("/api/guest/session", { method: "DELETE", credentials: "same-origin" }).catch(() => {});
    window.location.assign("/");
  }

  return (
    <div className="guest-bar" role="region" aria-label="Public tester sandbox status">
      <div className="guest-bar__inner">
        <div className="guest-bar__left">
          <span className="guest-bar__dot" aria-hidden="true" />
          <span className="guest-bar__name">
            <span className="guest-bar__prefix">SANDBOX · </span>
            {displayName}
          </span>
          <span className="guest-bar__sep" aria-hidden="true">·</span>
          <span>
            {savesCount}/{maxCaptures}
            <span className="guest-bar__unit"> YOUR SAVES</span>
          </span>
          <span className="guest-bar__sub">
            ({snapshotPosts.toLocaleString("en-US")} PRE-SEEDED)
          </span>
          {statusNotice && (
            <>
              <span className="guest-bar__sep" aria-hidden="true">·</span>
              <span>{statusNotice}</span>
            </>
          )}
        </div>

        <div className="guest-bar__actions">
          <button
            type="button"
            className={`guest-bar__btn guest-bar__btn--ext${paired ? " guest-bar__btn--paired" : ""}`}
            onClick={() => {
              playSlipLockClick();
              window.dispatchEvent(new CustomEvent("flaneur:open-extension-modal"));
            }}
          >
            {paired ? "Extension Paired" : "Connect Extension"}
          </button>

          {confirmClear ? (
            <span className="guest-bar__confirm">
              <span>Clear?</span>
              <button
                type="button"
                className="guest-bar__confirm-yes"
                disabled={clearing}
                onClick={() => void handleClearSaves()}
              >
                {clearing ? "Clearing..." : "Confirm"}
              </button>
              <button
                type="button"
                className="guest-bar__confirm-no"
                disabled={clearing}
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="guest-bar__btn guest-bar__btn--danger"
              onClick={() => {
                playSlipLockClick();
                setConfirmClear(true);
              }}
            >
              Clear<span className="guest-bar__clear-rest"> My Saves</span>
            </button>
          )}

          <button
            type="button"
            className="guest-bar__btn"
            onClick={() => {
              playSlipLockClick();
              window.dispatchEvent(new CustomEvent("flaneur:start-walkthrough"));
            }}
          >
            Guide
          </button>

          <button
            type="button"
            className="guest-bar__btn"
            title="Exit this guest sandbox or switch name"
            onClick={() => void handleSwitchGuest()}
          >
            Exit
          </button>
        </div>
      </div>
    </div>
  );
}
