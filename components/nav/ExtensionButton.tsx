"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { playSlipLockClick } from "@/lib/audio/hanko";

function readExtensionVersion(): string | null {
  if (typeof document === "undefined") return null;
  const val = document.documentElement.dataset.flaneurExtension?.trim();
  return val ? val : null;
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

export function ExtensionButton() {
  const [extensionVersion, setExtensionVersion] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const sync = () => setExtensionVersion(readExtensionVersion());
    sync();

    const onReady = () => sync();
    window.addEventListener("flaneur:extension-ready", onReady);

    const observer = new MutationObserver(() => sync());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-flaneur-extension"],
    });

    return () => {
      window.removeEventListener("flaneur:extension-ready", onReady);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  if (extensionVersion) {
    return (
      <Link
        href="/settings?section=tools#settings-tools"
        className="topbar-ext topbar-ext--active"
        title={`Le Billet v${extensionVersion} connected · open extension settings`}
        onClick={() => playSlipLockClick()}
      >
        <span className="topbar-ext__dot" aria-hidden="true" />
        <span className="topbar-ext__label">Extension Active</span>
      </Link>
    );
  }

  return (
    <>
      <button
        type="button"
        className="topbar-ext topbar-ext--primary"
        title="Install Chrome extension to capture posts"
        aria-haspopup="dialog"
        aria-expanded={modalOpen}
        onClick={() => {
          playSlipLockClick();
          setModalOpen(true);
        }}
      >
        <span className="topbar-ext__wash" aria-hidden="true" />
        <span className="topbar-ext__sheen" aria-hidden="true" />
        <span className="topbar-ext__content">
          <PuzzleIcon />
          <span className="topbar-ext__label">Get Extension</span>
        </span>
        <span className="topbar-ext__rule" aria-hidden="true" />
      </button>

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
                <span>Click Load Unpacked, select the folder, then pair your capture key in Settings.</span>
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
