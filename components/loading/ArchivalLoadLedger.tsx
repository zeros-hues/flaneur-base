"use client";

import { useEffect, useState } from "react";
import "./loading.css";

export interface LedgerStep {
  id: string;
  label: string;
  detail?: string;
  elapsedMs?: number;
}

interface LiveLedgerProps {
  eyebrow: string;
  title?: string;
  steps: LedgerStep[];
  progress: number;
  inline?: boolean;
  showPacingRail?: boolean;
}

/**
 * Luminous Edition archival process ledger for live streamed backend progress
 * (zero drop shadows, zero generic grey skeletons, zero em dashes).
 */
export function ArchivalProcessLedger({
  eyebrow,
  title,
  steps,
  progress,
  inline = false,
  showPacingRail = false,
}: LiveLedgerProps) {
  const clamped = Math.max(0.08, Math.min(1, progress));
  const latestElapsed = steps.length > 0 ? steps[steps.length - 1]?.elapsedMs : undefined;

  return (
    <section
      className={`load-ledger${inline ? " load-ledger--inline" : ""}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="load-ledger__rail" aria-hidden="true">
        <div
          className="load-ledger__fill"
          style={{ transform: `scaleX(${clamped.toFixed(3)})` }}
        />
      </div>

      <div className="load-ledger__head">
        <p className="load-ledger__eyebrow">{eyebrow}</p>
        {latestElapsed !== undefined && (
          <span className="load-ledger__clock">
            {latestElapsed >= 1000
              ? `${(latestElapsed / 1000).toFixed(1)}s`
              : `${latestElapsed}ms`}
          </span>
        )}
      </div>

      {showPacingRail && (
        <div className="load-ledger__pacing" aria-hidden="true">
          <span>01</span>
          <span className="load-ledger__pacing-rule" />
          <span>02</span>
          <span className="load-ledger__pacing-rule" />
          <span>03</span>
          <span className="load-ledger__pacing-rule" />
          <span>◆</span>
        </div>
      )}

      {title && <h1 className="load-ledger__title">{title}</h1>}

      <ol className="load-ledger__steps">
        {steps.map((step, index) => {
          const isActive = index === steps.length - 1;
          return (
            <li
              key={step.id}
              className={`load-ledger__step ${isActive ? "load-ledger__step--active" : "load-ledger__step--done"}`}
            >
              <span className="load-ledger__marker" aria-hidden="true" />
              <div className="load-ledger__body">
                <span className="load-ledger__label">{step.label}</span>
                {step.detail && isActive && (
                  <span className="load-ledger__detail">{step.detail}</span>
                )}
              </div>
              {step.elapsedMs !== undefined && !isActive && (
                <span className="load-ledger__ms">{step.elapsedMs}ms</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

interface RouteLedgerProps {
  eyebrow: string;
  title: string;
  stages: ReadonlyArray<{ id: string; label: string; detail: string; atMs: number }>;
  showPacingRail?: boolean;
}

/**
 * Route-level Next.js loading.tsx surface that reveals real archival backend work
 * step by step while SSR fetches complete.
 */
export function ArchivalRouteLoading({
  eyebrow,
  title,
  stages,
  showPacingRail = false,
}: RouteLedgerProps) {
  const [visibleCount, setVisibleCount] = useState(1);

  useEffect(() => {
    const timers: number[] = [];
    for (let i = 1; i < stages.length; i++) {
      const target = stages[i]!;
      timers.push(
        window.setTimeout(() => {
          setVisibleCount((prev) => Math.max(prev, i + 1));
        }, target.atMs),
      );
    }
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [stages]);

  const activeStages = stages.slice(0, visibleCount).map((s) => ({
    id: s.id,
    label: s.label,
    detail: s.detail,
  }));
  const progress = Math.min(0.92, 0.24 + (visibleCount / Math.max(1, stages.length)) * 0.65);

  return (
    <main className="load-stage">
      <ArchivalProcessLedger
        eyebrow={eyebrow}
        title={title}
        steps={activeStages}
        progress={progress}
        showPacingRail={showPacingRail}
      />
    </main>
  );
}
