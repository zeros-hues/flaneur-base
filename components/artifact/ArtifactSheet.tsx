"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildArtifactViewModel, type ArtifactDetail } from "@/lib/artifact/view-model";
import { playSlipLockClick } from "@/lib/audio/hanko";
import { useReducedMotion } from "@/lib/prefs";
import { ArtifactBilletTicket } from "./ArtifactBilletTicket";
import { ArtifactLedger } from "./ArtifactLedger";
import { ArtifactMediaPlate } from "./ArtifactMediaPlate";
import "./artifact.css";

type SectionKey = "text" | "relationships" | "captures" | "encounters" | "observations";

const SECTION_DOM_ID: Record<SectionKey, string> = {
  text: "artifact-text",
  relationships: "artifact-relationships",
  captures: "artifact-captures",
  encounters: "artifact-encounters",
  observations: "artifact-observations",
};

/**
 * View Artifact — Balanced 3-Column Archival Specimen Sheet & Provenance Ledger (Luminous Edition).
 * - Left Margin (~20%): `← BACK TO STREET` + sticky 5-section jump rail with 2px #FFD43B active bar.
 * - Center Column (~54%): Reading Broadsheet (1-bit Loupe specimen plate + ~68ch prose with cobalt
 *   dashed links & #FFD43B matched passage highlight) + double-rule 6-cell ARCHIVAL LEDGER & PROVENANCE.
 * - Right Margin (~26%): Sticky borderless torn `Le Billet` pocket ticket (1:1 Chrome extension loop).
 */
export function ArtifactSheet({
  detail,
  query,
  mediaEnabled = false,
}: {
  detail: ArtifactDetail;
  query: Record<string, string>;
  mediaEnabled?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const model = useMemo(() => buildArtifactViewModel(detail), [detail]);

  const [resolvedAuthor, setResolvedAuthor] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<SectionKey>("text");
  const [highlightBoost, setHighlightBoost] = useState(false);
  const manualLockUntilRef = useRef<number>(0);

  const displayAuthor = resolvedAuthor ?? model.fallbackAuthor;
  const hasMatchedPassage = useMemo(
    () => model.paragraphs.some((p) => p.hasHighlight),
    [model.paragraphs],
  );
  const snapshotIds = useMemo(() => model.captures.map((c) => c.id), [model.captures]);

  const navItems: Array<{ key: SectionKey; code: string; label: string }> = useMemo(
    () => [
      { key: "text", code: "01", label: "ARTIFACT TEXT" },
      { key: "relationships", code: "02", label: "RELATIONSHIPS" },
      {
        key: "captures",
        code: "03",
        label: `CAPTURES (${model.captures.length})`,
      },
      { key: "encounters", code: "04", label: "ENCOUNTERS" },
      { key: "observations", code: "05", label: "OBSERVATIONS" },
    ],
    [model.captures.length],
  );

  const scrollToSection = useCallback(
    (key: SectionKey) => {
      const target = document.getElementById(SECTION_DOM_ID[key]);
      if (!target) return;
      playSlipLockClick();
      manualLockUntilRef.current = Date.now() + 500;
      setActiveSection(key);
      target.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    },
    [reducedMotion],
  );

  // Sync sticky left index active bar accurately with scroll position
  useEffect(() => {
    const orderedKeys: SectionKey[] = [
      "text",
      "relationships",
      "captures",
      "encounters",
      "observations",
    ];
    let rafId: number | null = null;

    const updateActive = () => {
      rafId = null;
      if (Date.now() < manualLockUntilRef.current) return;

      const threshold = Math.round(window.innerHeight * 0.36);
      const nearBottom =
        window.scrollY > 40 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;

      let chosen: SectionKey = "text";
      for (const key of orderedKeys) {
        const el = document.getElementById(SECTION_DOM_ID[key]);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= threshold || (nearBottom && rect.top < window.innerHeight - 60)) {
          chosen = key;
        }
      }
      setActiveSection((prev) => (prev === chosen ? prev : chosen));
    };

    const onScroll = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(updateActive);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    updateActive();

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Keyboard 1–5 section navigation when not typing in an input
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      const keys: SectionKey[] = ["text", "relationships", "captures", "encounters", "observations"];
      const idx = Number(event.key) - 1;
      if (idx >= 0 && idx < keys.length) {
        event.preventDefault();
        scrollToSection(keys[idx]!);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [scrollToSection]);

  const offsetHref =
    model.nextOffset !== null
      ? `/artifact/${model.id}?${new URLSearchParams({ ...query, offset: String(model.nextOffset) })}`
      : null;

  const metaLeft = [displayAuthor?.toUpperCase(), model.savedDateUpper].filter(Boolean).join(" · ");

  return (
    <main
      className="art-sheet"
      data-highlight-boost={highlightBoost ? "true" : undefined}
      data-reduced-motion={reducedMotion ? "" : undefined}
    >
      {/* 1. Left Margin (~20%): Back link + Sticky Section Index */}
      <aside className="art-index" aria-label="Artifact sections">
        <div className="art-index__sticky">
          <div className="art-index__back-row">
            <Link href="/" className="art-index__back">
              ← BACK TO STREET
            </Link>
          </div>

          <nav className="art-index__nav" aria-label="Jump to section">
            {navItems.map((item) => {
              const active = activeSection === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`art-index__item${active ? " art-index__item--active" : ""}`}
                  aria-current={active ? "location" : undefined}
                  onClick={() => scrollToSection(item.key)}
                >
                  <span className="art-index__code">{item.code}</span>
                  <span className="art-index__sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="art-index__label">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* 2. Dead-Center Main Column (~54%): Reading Broadsheet + Archival Provenance Ledger */}
      <article className="art-center">
        <section id="artifact-text" className="art-broadsheet" aria-label="Artifact text">
          <header className="art-broadsheet__head">
            <p className="art-broadsheet__eyebrow">{model.eyebrow}</p>
            <h1 className="art-broadsheet__headline">{model.headline}</h1>

            <div className="art-broadsheet__meta-rail">
              <p className="art-broadsheet__meta">
                {displayAuthor &&
                  (model.legacyPersonId ? (
                    <Link href={`/person/${model.legacyPersonId}`} className="art-broadsheet__author-link">
                      {displayAuthor.toUpperCase()}
                    </Link>
                  ) : (
                    <span>{displayAuthor.toUpperCase()}</span>
                  ))}
                {displayAuthor && model.savedDateUpper && <span aria-hidden="true"> · </span>}
                {model.savedDateUpper && <span>{model.savedDateUpper}</span>}
              </p>
              {model.sourceUrl && (
                <a
                  href={model.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="art-broadsheet__source"
                >
                  ORIGINAL SOURCE ↗
                </a>
              )}
            </div>
          </header>

          {model.archived && (
            <p className="art-broadsheet__archived" role="note">
              Archived history · Excluded from active street retrieval.
            </p>
          )}

          {/* Full-bleed 1-bit dithered visual plate with Loupe color inspect (omitted cleanly if media disabled or text-only) */}
          <ArtifactMediaPlate snapshotIds={snapshotIds} alt={model.headline} enabled={mediaEnabled} />

          {/* Clean ~68ch reading prose with dashed cobalt links & #FFD43B matched passage wash */}
          <div className="art-prose">
            {model.hasStoredText && model.paragraphs.length > 0 ? (
              model.paragraphs.map((para) => (
                <p key={para.id} className="art-prose__p">
                  {para.tokens.map((tok, i) => {
                    if (tok.kind === "link" && tok.href) {
                      return (
                        <a
                          key={i}
                          href={tok.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="art-prose__link"
                        >
                          {tok.text}
                          <span className="art-prose__link-arrow" aria-hidden="true">
                            {" "}
                            ↗
                          </span>
                        </a>
                      );
                    }
                    if (tok.kind === "highlight") {
                      return (
                        <mark key={i} className="art-prose__hl">
                          {tok.text}
                        </mark>
                      );
                    }
                    return <span key={i}>{tok.text}</span>;
                  })}
                </p>
              ))
            ) : (
              <p className="art-prose__empty">
                No stored artifact text is available. Inspect its original captures in the ledger
                below.
              </p>
            )}

            {model.extractedMedia.length > 0 && (
              <div className="art-extracted" aria-label="Extracted slides and visual context">
                {model.extractedMedia.map((section) => (
                  <section
                    key={section.id}
                    className={`art-extracted-card art-extracted-card--${section.truthLayer}`}
                  >
                    <div className="art-extracted-card__head">
                      <p className="art-extracted-card__eyebrow">{section.eyebrow}</p>
                      <h2 className="art-extracted-card__title">{section.title}</h2>
                    </div>

                    {section.summary && <p className="art-extracted-card__summary">{section.summary}</p>}

                    {section.keyPoints.length > 0 && (
                      <ul className="art-extracted-card__points">
                        {section.keyPoints.map((pt, idx) => (
                          <li key={idx}>{pt}</li>
                        ))}
                      </ul>
                    )}

                    {section.slides.length > 0 && (
                      <details className="art-extracted-slides" open={section.slides.length <= 3}>
                        <summary className="art-extracted-slides__summary">
                          {section.slides.length === 1
                            ? "Inspect extracted slide text"
                            : `Inspect ${section.slides.length} extracted slides`}
                        </summary>
                        <ol className="art-extracted-slides__list">
                          {section.slides.map((slide, idx) => (
                            <li key={idx} className="art-extracted-slides__item">
                              <span className="art-extracted-slides__label">{slide.label}</span>
                              <p className="art-extracted-slides__text">{slide.text}</p>
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}

                    {section.extractedText && (
                      <details className="art-extracted-slides">
                        <summary className="art-extracted-slides__summary">
                          Inspect extracted text in media
                        </summary>
                        <p className="art-extracted-slides__text">{section.extractedText}</p>
                      </details>
                    )}
                  </section>
                ))}
              </div>
            )}

            {offsetHref && (
              <p className="art-prose__more">
                <Link href={offsetHref} className="art-prose__link">
                  Continue reading next section →
                </Link>
              </p>
            )}
          </div>
        </section>

        {/* Lower Half: Double Horizontal Letterpress Rule + 6-Cell ARCHIVAL LEDGER & PROVENANCE */}
        <ArtifactLedger
          model={model}
          query={query}
          onAuthorResolved={setResolvedAuthor}
        />
      </article>

      {/* 3. Right Margin (~26%): Sticky Torn `Le Billet` Pocket Ticket */}
      <div className="art-margin-right">
        <div className="art-margin-right__sticky">
          <ArtifactBilletTicket
            slipNumber={model.slipNumber}
            platform={model.platform}
            author={displayAuthor}
            dateShort={model.savedDateShort}
            captureNote={model.captureNote}
            noteSegments={model.captureNoteSegments}
            hasMatchedPassage={hasMatchedPassage}
            onHighlightBoost={setHighlightBoost}
          />
        </div>
      </div>
    </main>
  );
}
