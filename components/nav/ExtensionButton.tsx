"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { playSlipLockClick } from "@/lib/audio/hanko";

function readExtensionState(): { version: string | null; paired: boolean; pairedName: string | null } {
  if (typeof document === "undefined") return { version: null, paired: false, pairedName: null };
  const version = document.documentElement.dataset.flaneurExtension?.trim() || null;
  const paired = document.documentElement.dataset.flaneurPaired === "true";
  const pairedName = document.documentElement.dataset.flaneurPairedName?.trim() || null;
  return { version, paired, pairedName };
}

/** Minimal 14px outline puzzle-piece icon (1.5px stroke) matching Luminous archival linework. */
function PuzzleIcon() {
  return (
    <svg
      className="topbar-ext__icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6.25 2.5a1.5 1.5 0 1 1 3 0v.75h2.5a1 1 0 0 1 1 1v2.5h.75a1.5 1.5 0 1 1 0 3h-.75v2.5a1 1 0 0 1-1 1h-2.5v-.75a1.5 1.5 0 1 0-3 0v.75h-2.5a1 1 0 0 1-1-1v-2.5h.75a1.5 1.5 0 1 0 0-3h-.75v-2.5a1 1 0 0 1 1-1h2.5V2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ExtensionButton({ isGuest = false }: { isGuest?: boolean }) {
  const [ext, setExt] = useState<{ version: string | null; paired: boolean; pairedName: string | null }>({
    version: null,
    paired: false,
    pairedName: null,
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingMsg, setPairingMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const sync = () => setExt(readExtensionState());
    sync();

    const onReady = () => sync();
    const onOpenModal = () => {
      setPairingMsg(null);
      setModalOpen(true);
    };
    const onPairConfirmed = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (data?.type === "FLANEUR_PAIR_CONFIRMED") {
        setPairingBusy(false);
        if (data.ok === true) {
          setPairingMsg("Extension paired to your private sandbox. Ready to capture.");
          sync();
        } else {
          setPairingMsg("Could not hand off automatically. Copy the pairing code into Extension Options.");
        }
      }
    };

    window.addEventListener("flaneur:extension-ready", onReady);
    window.addEventListener("flaneur:open-extension-modal", onOpenModal);
    window.addEventListener("message", onPairConfirmed);

    const observer = new MutationObserver(() => sync());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-flaneur-extension", "data-flaneur-paired", "data-flaneur-paired-name"],
    });

    return () => {
      window.removeEventListener("flaneur:extension-ready", onReady);
      window.removeEventListener("flaneur:open-extension-modal", onOpenModal);
      window.removeEventListener("message", onPairConfirmed);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  async function mintGuestToken(): Promise<{ token: string; displayName: string } | null> {
    const res = await fetch("/api/guest/pairing-token", {
      method: "POST",
      credentials: "same-origin",
    });
    if (!res.ok) return null;
    return (await res.json()) as { token: string; displayName: string };
  }

  async function handleOneClickPair() {
    if (pairingBusy) return;
    setPairingBusy(true);
    setPairingMsg(null);
    playSlipLockClick();
    try {
      const issued = await mintGuestToken();
      if (!issued) {
        setPairingMsg("Open your guest sandbox first to pair Le Billet.");
        setPairingBusy(false);
        return;
      }
      window.postMessage(
        { type: "FLANEUR_PAIR_EXTENSION", token: issued.token, displayName: issued.displayName },
        window.location.origin,
      );
      window.setTimeout(() => {
        setPairingBusy((stillBusy) => {
          if (stillBusy) {
            setPairingMsg("Extension did not respond yet. Reload this tab after loading the extension, or copy the code.");
          }
          return false;
        });
      }, 2500);
    } catch {
      setPairingMsg("Could not mint a pairing token. Please try again.");
      setPairingBusy(false);
    }
  }

  async function handleCopyPairingCode() {
    playSlipLockClick();
    setPairingMsg(null);
    try {
      const issued = await mintGuestToken();
      if (!issued) {
        setPairingMsg("Open your guest sandbox first to copy a pairing code.");
        return;
      }
      await navigator.clipboard.writeText(issued.token);
      setCopiedCode(true);
      setPairingMsg("Pairing code copied. Paste it into Le Billet Options to connect.");
      window.setTimeout(() => setCopiedCode(false), 3000);
    } catch {
      setPairingMsg("Clipboard access unavailable. Please allow clipboard permissions and retry.");
    }
  }

  const showActiveBadge = Boolean(ext.version && (ext.paired || !isGuest));

  return (
    <>
      {showActiveBadge ? (
        <Link
          href="/settings?section=tools#settings-tools"
          className="topbar-ext topbar-ext--active"
          title={`Le Billet v${ext.version}${ext.pairedName ? ` · ${ext.pairedName}` : ""} · open extension settings`}
          onClick={() => playSlipLockClick()}
        >
          <span className="topbar-ext__dot" aria-hidden="true" />
          <span className="topbar-ext__label">Extension Active</span>
        </Link>
      ) : (
        <button
          type="button"
          className="topbar-ext topbar-ext--primary"
          title={
            ext.version
              ? "Pair installed Chrome extension to your sandbox"
              : "Install Chrome extension to capture posts"
          }
          aria-haspopup="dialog"
          aria-expanded={modalOpen}
          onClick={() => {
            playSlipLockClick();
            setPairingMsg(null);
            setModalOpen(true);
          }}
        >
          <span className="topbar-ext__wash" aria-hidden="true" />
          <span className="topbar-ext__sheen" aria-hidden="true" />
          <span className="topbar-ext__content">
            <PuzzleIcon />
            <span className="topbar-ext__label">
              {ext.version ? "Pair Extension" : "Get Extension"}
            </span>
          </span>
          <span className="topbar-ext__rule" aria-hidden="true" />
        </button>
      )}

      {modalOpen && (
        <div
          className="ext-modal-scrim"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div
            className="ext-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ext-modal-title"
          >
            <div className="ext-modal__head">
              <div>
                <p className="ext-modal__eyebrow">LE BILLET · CHROME EXTENSION</p>
                <h2 id="ext-modal-title" className="ext-modal__title">
                  Capture posts mid-stride.
                </h2>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                className="ext-modal__close"
                aria-label="Close extension install guide"
                onClick={() => setModalOpen(false)}
              >
                ESC
              </button>
            </div>

            <p className="ext-modal__lede">
              Save LinkedIn posts, profiles, and web articles directly into your stamped Flaneur trail with private field notes.
            </p>

            {isGuest && (
              <div className="ext-modal__pair-box">
                <p className="ext-modal__pair-status">
                  {ext.version
                    ? ext.paired
                      ? `CONNECTED · Le Billet v${ext.version} is paired to your sandbox.`
                      : `DETECTED · Le Billet v${ext.version} is installed. Pair in one click:`
                    : "SANDBOX PAIRING · Load the extension below, refresh, then pair in one click (up to 25 test saves)."}
                </p>
                <div className="ext-modal__pair-row">
                  {ext.version && (
                    <button
                      type="button"
                      className="ext-modal__pair-btn"
                      disabled={pairingBusy}
                      onClick={() => void handleOneClickPair()}
                    >
                      {pairingBusy ? "Pairing..." : ext.paired ? "Re-Pair Extension →" : "Pair Extension in 1 Click →"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ext-modal__copy-btn"
                    onClick={() => void handleCopyPairingCode()}
                  >
                    {copiedCode ? "Pairing Code Copied ✓" : "Copy Pairing Code"}
                  </button>
                </div>
                {pairingMsg && <p className="ext-modal__pair-status">{pairingMsg}</p>}
              </div>
            )}

            <ol className="ext-modal__steps">
              <li>
                <span className="ext-modal__num">01</span>
                <span>Download and unzip <code>flaneur-extension.zip</code> to a local folder.</span>
              </li>
              <li>
                <span className="ext-modal__num">02</span>
                <span>Open <code>chrome://extensions</code> and switch on Developer Mode.</span>
              </li>
              <li>
                <span className="ext-modal__num">03</span>
                <span>
                  Click Load Unpacked, select the folder, then{" "}
                  {isGuest
                    ? "return here and click Pair Extension (or paste your copied code in Options)."
                    : "enter your capture key in Settings."}
                </span>
              </li>
            </ol>

            <div className="ext-modal__actions">
              <a
                href="/flaneur-extension.zip"
                download
                className="ext-modal__primary"
                onClick={() => playSlipLockClick()}
              >
                Download Extension (.zip) ↓
              </a>
              <Link
                href="/settings?section=tools#settings-tools"
                className="ext-modal__secondary"
                onClick={() => {
                  playSlipLockClick();
                  setModalOpen(false);
                }}
              >
                Extension Settings →
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
