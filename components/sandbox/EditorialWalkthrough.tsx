"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { playSlipLockClick } from "@/lib/audio/hanko";
import "./sandbox.css";

const TOUR_STORAGE_KEY = "flaneur:tour-done:v1";

interface TourStep {
  code: string;
  title: string;
  body: string;
  targetSelector: string;
  actionLabel?: string;
  actionHref?: string;
  actionEvent?: string;
}

const STEPS: ReadonlyArray<TourStep> = [
  {
    code: "01 / 04 · THE STREET",
    title: "Search by meaning, not exact words.",
    body: "Ask natural questions across 2,010 pre-seeded posts and any live captures you add. Click any TRY ASKING prompt below to see hybrid retrieval and the Memory Dossier.",
    targetSelector: '.topbar__link[href="/"]',
  },
  {
    code: "02 / 04 · THE WALK",
    title: "A quiet 3-stop daily resurfacing trail.",
    body: "The Walk selects three forgotten posts or people worth revisiting today, each grounded with explicit reasons and original evidence.",
    targetSelector: '.topbar__link[href="/walk"]',
    actionLabel: "Open The Walk →",
    actionHref: "/walk",
  },
  {
    code: "03 / 04 · ATLAS",
    title: "Explore ideas and people spatially.",
    body: "Atlas clusters your stamped archive into thematic Quartiers and bridges across Paris coordinates so you can inspect who works on what.",
    targetSelector: '.topbar__link[href="/atlas"]',
    actionLabel: "Open Atlas →",
    actionHref: "/atlas",
  },
  {
    code: "04 / 04 · LE BILLET EXTENSION",
    title: "Capture real posts into your sandbox.",
    body: "Download Le Billet, load it in Chrome, and pair in one click. Every post you save lands privately in your sandbox and can be cleared anytime.",
    targetSelector: ".topbar-ext",
    actionLabel: "Open Extension Guide →",
    actionEvent: "flaneur:open-extension-modal",
  },
];

export function EditorialWalkthrough() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const isLoginRoute = pathname === "/login";

  useEffect(() => {
    if (isLoginRoute) return;
    try {
      const done = window.localStorage.getItem(TOUR_STORAGE_KEY);
      if (!done) {
        const timer = window.setTimeout(() => setOpen(true), 650);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // Ignore storage access restrictions
    }
  }, [isLoginRoute]);

  useEffect(() => {
    const onStart = () => {
      setStepIndex(0);
      setOpen(true);
    };
    window.addEventListener("flaneur:start-walkthrough", onStart);
    return () => window.removeEventListener("flaneur:start-walkthrough", onStart);
  }, []);

  useEffect(() => {
    if (!open || isLoginRoute) return;
    const step = STEPS[stepIndex];
    const target = step ? document.querySelector<HTMLElement>(step.targetSelector) : null;
    if (target) {
      target.dataset.tourActive = "true";
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.querySelector(".ext-modal")) return;
        dismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      if (target) delete target.dataset.tourActive;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, stepIndex, isLoginRoute]);

  function dismiss() {
    setOpen(false);
    try {
      window.localStorage.setItem(TOUR_STORAGE_KEY, "1");
    } catch {
      // Ignore storage restrictions
    }
  }

  if (!open || isLoginRoute) return null;

  const step = STEPS[stepIndex]!;
  const isLast = stepIndex === STEPS.length - 1;

  return (
    <aside className="tour-slip" role="dialog" aria-label="Flaneur archival field guide">
      <div className="tour-slip__head">
        <span className="tour-slip__counter">{step.code}</span>
        <button type="button" className="tour-slip__skip" onClick={dismiss}>
          SKIP
        </button>
      </div>

      <h2 className="tour-slip__title">{step.title}</h2>
      <p className="tour-slip__body">{step.body}</p>

      <div className="tour-slip__actions">
        <div>
          {step.actionHref && (
            <Link href={step.actionHref} className="tour-slip__secondary" onClick={() => playSlipLockClick()}>
              {step.actionLabel}
            </Link>
          )}
          {step.actionEvent && (
            <button
              type="button"
              className="tour-slip__secondary"
              onClick={() => {
                playSlipLockClick();
                window.dispatchEvent(new CustomEvent(step.actionEvent!));
              }}
            >
              {step.actionLabel}
            </button>
          )}
        </div>

        <div className="tour-slip__nav">
          {stepIndex > 0 && (
            <button
              type="button"
              className="tour-slip__prev"
              onClick={() => {
                playSlipLockClick();
                setStepIndex((i) => Math.max(0, i - 1));
              }}
            >
              Back
            </button>
          )}
          <button
            type="button"
            className="tour-slip__next"
            onClick={() => {
              playSlipLockClick();
              if (isLast) {
                dismiss();
              } else {
                setStepIndex((i) => Math.min(STEPS.length - 1, i + 1));
              }
            }}
          >
            {isLast ? "Done" : "Next →"}
          </button>
        </div>
      </div>
    </aside>
  );
}
