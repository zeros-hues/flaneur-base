"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { playHankoThud } from "@/lib/audio/hanko";
import { useReducedMotion } from "@/lib/prefs";
import type { QueryResponse } from "@/lib/query/blocks";
import type { QueryStreamEvent } from "@/lib/query/progress";
import {
  ArchivalProcessLedger,
  type LedgerStep,
} from "@/components/loading/ArchivalLoadLedger";
import {
  ArchiveStamp,
  CarteFolioStamp,
  ExemplaireStamp,
  ParisPostmarkStamp,
  StreetFolioStamp,
} from "./ArchivalStamps";
import { BlockRenderer, EmptyText } from "./BlockRenderer";
import { StreetArchivalMap } from "./StreetArchivalMap";
import "./query.css";

export interface StreetDeskStats {
  stampedArtifacts: number;
  stampedPeople: number;
  dormantTotal: number;
  linkedVoices: number;
}

const SUGGESTED_QUERIES = [
  "how AI is changing interviews and hiring",
  "brand identity and visual redesigns",
  "career mistakes I wish I knew earlier",
] as const;

const INITIAL_LIVE_STEP: LedgerStep = {
  id: "dispatch",
  label: "Connecting to your memory index",
  detail: "Dispatching query to intent planner and Gemini 768d embeddings",
};

type State =
  | { phase: "idle" }
  | { phase: "thinking"; text: string }
  | { phase: "done"; text: string; response: QueryResponse }
  | { phase: "failed"; text: string };

export function QuerySurface({ deskStats = null }: { deskStats?: StreetDeskStats | null }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<State>({ phase: "idle" });
  const [run, setRun] = useState(0);
  const [focused, setFocused] = useState(false);
  const [flStampPressed, setFlStampPressed] = useState(false);
  const [archiveStampPressed, setArchiveStampPressed] = useState(false);
  const [leavingIdle, setLeavingIdle] = useState(false);
  const [liveSteps, setLiveSteps] = useState<LedgerStep[]>([INITIAL_LIVE_STEP]);
  const [liveProgress, setLiveProgress] = useState(0.12);

  const latest = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const flipFromTop = useRef<number | null>(null);
  const stampTimer = useRef<number | null>(null);
  const archiveTimer = useRef<number | null>(null);
  const submitTimer = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (stampTimer.current !== null) window.clearTimeout(stampTimer.current);
      if (archiveTimer.current !== null) window.clearTimeout(archiveTimer.current);
      if (submitTimer.current !== null) window.clearTimeout(submitTimer.current);
    };
  }, []);

  const isIdle = state.phase === "idle";
  const isTyping = isIdle && query.length > 0;

  // Shared-element FLIP glide (380ms, cubic-bezier(0.22, 1, 0.36, 1)) from centered idle into docked header.
  useLayoutEffect(() => {
    const el = formRef.current;
    const prevTop = flipFromTop.current;
    if (!el || prevTop === null || isIdle) return;
    flipFromTop.current = null;

    if (reducedMotion) return;

    const nextTop = el.getBoundingClientRect().top;
    const deltaY = prevTop - nextTop;
    if (Math.abs(deltaY) < 4) return;

    el.style.transition = "none";
    el.style.transform = `translate3d(0, ${deltaY}px, 0)`;
    void el.offsetHeight;
    el.style.transition = "transform 380ms cubic-bezier(0.22, 1, 0.36, 1)";
    el.style.transform = "translate3d(0, 0, 0)";

    const clearTimer = window.setTimeout(() => {
      if (formRef.current) {
        formRef.current.style.transition = "";
        formRef.current.style.transform = "";
      }
    }, 420);

    return () => window.clearTimeout(clearTimer);
  }, [isIdle, run, reducedMotion]);

  async function executeQuery(text: string, id: number) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/query", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/x-ndjson, application/json",
        },
        body: JSON.stringify({ query: text }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(String(response.status));

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("application/x-ndjson") && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finalPayload: QueryResponse | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (id !== latest.current) {
            await reader.cancel().catch(() => {});
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          let nl = buffer.indexOf("\n");
          while (nl !== -1) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            nl = buffer.indexOf("\n");
            if (!line) continue;
            let parsed: QueryStreamEvent | null = null;
            try {
              parsed = JSON.parse(line) as QueryStreamEvent;
            } catch {
              continue;
            }
            if (parsed.type === "stage") {
              setLiveProgress((prev) => Math.max(prev, parsed.progress));
              setLiveSteps((prev) => {
                const nextStep: LedgerStep = {
                  id: parsed.id,
                  label: parsed.label,
                  detail: parsed.detail,
                  elapsedMs: parsed.elapsedMs,
                };
                const filtered = prev.filter((s) => s.id !== "dispatch" && s.id !== parsed.id);
                return [...filtered, nextStep];
              });
            } else if (parsed.type === "done") {
              finalPayload = parsed.data;
              setLiveProgress(1);
            } else if (parsed.type === "error") {
              throw new Error(parsed.error);
            }
          }
        }
        if (id === latest.current) {
          if (!finalPayload) throw new Error("EMPTY_STREAM");
          if (submitTimer.current !== null) {
            window.clearTimeout(submitTimer.current);
            submitTimer.current = null;
          }
          setLeavingIdle(false);
          setState({ phase: "done", text, response: finalPayload });
          fieldRef.current?.blur();
        }
        return;
      }

      const body = (await response.json()) as QueryResponse;
      if (id === latest.current) {
        if (submitTimer.current !== null) {
          window.clearTimeout(submitTimer.current);
          submitTimer.current = null;
        }
        setLeavingIdle(false);
        setState({ phase: "done", text, response: body });
        fieldRef.current?.blur();
      }
    } catch {
      if (id === latest.current && !controller.signal.aborted) {
        setLeavingIdle(false);
        setState({ phase: "failed", text });
      }
    }
  }

  function triggerFlStamp() {
    playHankoThud();
    setFlStampPressed(true);
    if (stampTimer.current !== null) window.clearTimeout(stampTimer.current);
    stampTimer.current = window.setTimeout(() => setFlStampPressed(false), 120);
    fieldRef.current?.focus();
  }

  function triggerArchiveStamp() {
    playHankoThud();
    setArchiveStampPressed(true);
    if (archiveTimer.current !== null) window.clearTimeout(archiveTimer.current);
    archiveTimer.current = window.setTimeout(() => {
      setArchiveStampPressed(false);
      router.push("/atlas");
    }, 110);
  }

  function submitText(raw: string) {
    const text = raw.trim();
    if (!text) return;
    if (query !== text) setQuery(text);

    const id = ++latest.current;
    setRun(id);
    setLiveSteps([INITIAL_LIVE_STEP]);
    setLiveProgress(0.12);

    playHankoThud();
    setFlStampPressed(true);
    if (stampTimer.current !== null) window.clearTimeout(stampTimer.current);
    stampTimer.current = window.setTimeout(() => setFlStampPressed(false), 120);

    // Fire the network request immediately at t=0ms so it overlaps with the 160ms idle exit transition.
    void executeQuery(text, id);

    if (isIdle && !reducedMotion) {
      setLeavingIdle(true);
      if (submitTimer.current !== null) window.clearTimeout(submitTimer.current);
      submitTimer.current = window.setTimeout(() => {
        submitTimer.current = null;
        if (id !== latest.current) return;
        if (formRef.current) {
          flipFromTop.current = formRef.current.getBoundingClientRect().top;
        }
        setLeavingIdle(false);
        setState((prev) => (prev.phase === "done" || prev.phase === "failed" ? prev : { phase: "thinking", text }));
      }, 160);
    } else {
      setLeavingIdle(false);
      setState({ phase: "thinking", text });
    }
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    submitText(query);
  }

  function clearToIdle() {
    latest.current++;
    abortRef.current?.abort();
    if (submitTimer.current !== null) window.clearTimeout(submitTimer.current);
    setLeavingIdle(false);
    setQuery("");
    setState({ phase: "idle" });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitText(query);
    }
    if (event.key === "Escape") {
      clearToIdle();
    }
  }

  const routed = state.phase === "done" ? state.response.routed_json : null;

  return (
    <main
      className="street"
      data-phase={state.phase}
      data-idle={isIdle ? "" : undefined}
      data-focused={focused ? "" : undefined}
      data-typing={isTyping ? "" : undefined}
    >
      {/* Full-Viewport Dual-Layer Parisian Architectural Map (Idle only) */}
      {isIdle && (
        <StreetArchivalMap focused={focused} typing={isTyping} leaving={leavingIdle} />
      )}

      {/* Subtle Peripheral Archival Stamps tucked into map-margin dead-zones (desktop only) */}
      {isIdle && (
        <div
          className={`street-peri-stamps${leavingIdle ? " street-peri-stamps--leaving" : ""}`}
          aria-hidden="true"
        >
          <ParisPostmarkStamp />
          <CarteFolioStamp />
          <ExemplaireStamp />
        </div>
      )}

      <div ref={stageRef} className={isIdle ? "street-idle-wrap" : "street-active-stage"}>
        <section className="street-inquiry" aria-label="Inquiry">
          {isIdle && (
            <h1 className={`street-headline${leavingIdle ? " street-headline--leaving" : ""}`}>
              Search your memory.
            </h1>
          )}

          <form
            ref={formRef}
            className={`street-search${isIdle ? " street-search--idle" : " street-search--active"}`}
            role="search"
            onSubmit={submit}
          >
            <div className="street-search__box">
              {isIdle && query === "" && !focused && (
                <span className="street-search__idle-caret" aria-hidden="true" />
              )}

              <textarea
                ref={fieldRef}
                className="street-search__field"
                rows={1}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onKeyDown={onKeyDown}
                placeholder={
                  isIdle
                    ? "A name, a post, or a half-remembered idea..."
                    : "Search your memory..."
                }
                aria-label="Search your memory"
                aria-busy={state.phase === "thinking"}
                spellCheck={false}
                autoComplete="off"
              />

              {!isIdle && (
                <div className="street-search__controls">
                  <button
                    type="button"
                    className="street-search__clear"
                    onClick={clearToIdle}
                    aria-label="Clear query"
                  >
                    esc
                  </button>
                  <button
                    type="submit"
                    className={`street-search__submit${query.trim().length > 0 ? " street-search__submit--ready" : ""}`}
                    disabled={!query.trim()}
                    aria-label="Submit inquiry"
                  >
                    <span>↵</span>
                  </button>
                </div>
              )}

              {/* Sunlit Yellow (#FFD43B) bottom-left accent bar: resting short tick -> full draw on focus */}
              <div
                className={`street-search__rule${!isIdle || focused || query.length > 0 ? " street-search__rule--full" : ""}`}
                aria-hidden="true"
              />
            </div>

            {state.phase === "thinking" && (
              <ArchivalProcessLedger
                eyebrow="MEMORY RETRIEVAL // LIVE"
                steps={liveSteps}
                progress={liveProgress}
                inline
              />
            )}
          </form>

          {isIdle && (
            <div className={`street-idle-meta${leavingIdle ? " street-idle-meta--leaving" : ""}`}>
              {deskStats && (deskStats.stampedArtifacts > 0 || deskStats.stampedPeople > 0) && (
                <p className="street-idle-pulse">
                  <span>{deskStats.stampedArtifacts.toLocaleString("en-US")} SAVED POSTS</span>
                  {deskStats.linkedVoices > 0 && (
                    <>
                      <span className="street-idle-pulse__dot" aria-hidden="true">·</span>
                      <span>{deskStats.linkedVoices.toLocaleString("en-US")} VOICES</span>
                    </>
                  )}
                  {deskStats.dormantTotal > 0 && (
                    <>
                      <span className="street-idle-pulse__dot" aria-hidden="true">·</span>
                      <span>{deskStats.dormantTotal.toLocaleString("en-US")} SUBSTRATUM</span>
                    </>
                  )}
                </p>
              )}

              <div className="street-stamps-inline">
                <StreetFolioStamp pressed={flStampPressed} onClick={triggerFlStamp} />
                <ArchiveStamp pressed={archiveStampPressed} onClick={triggerArchiveStamp} />
              </div>

              <div className="street-try-asking" aria-label="Suggested queries">
                <p className="street-try-asking__label">TRY ASKING</p>
                <p className="street-try-asking__list">
                  {SUGGESTED_QUERIES.map((prompt, index) => (
                    <span key={prompt} className="street-try-asking__item">
                      {index > 0 && (
                        <span className="street-try-asking__dot" aria-hidden="true">
                          ·
                        </span>
                      )}
                      <button
                        type="button"
                        className="street-try-asking__btn"
                        onClick={() => submitText(prompt)}
                      >
                        {prompt}
                      </button>
                    </span>
                  ))}
                </p>
              </div>
            </div>
          )}
        </section>

        {!isIdle && (
          <div aria-live="polite" className="street-live">
            {state.phase === "failed" && (
              <div className="street-left">
                <div className="street-empty-wrap">
                  <EmptyText reason="error" />
                </div>
              </div>
            )}
            {state.phase === "done" && (
              <BlockRenderer
                key={run}
                query={state.text}
                blocks={state.response.blocks}
                dormantMatches={state.response.dormant_matches ?? []}
                save={routed ? { text: state.text, routed } : null}
                stageRef={stageRef}
                onClearToIdle={clearToIdle}
              />
            )}
          </div>
        )}
      </div>
    </main>
  );
}
