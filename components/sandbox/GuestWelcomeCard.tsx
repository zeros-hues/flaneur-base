"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { StreetArchivalMap } from "@/components/query/StreetArchivalMap";
import "@/components/query/query.css";
import "./sandbox.css";

export function GuestWelcomeCard({
  snapshotPosts,
  snapshotVoices,
  nextPath = "/",
}: {
  snapshotPosts: number;
  snapshotVoices: number;
  nextPath?: string;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/guest/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(
          body?.error === "invalid_name"
            ? "Please enter a name between 1 and 40 characters."
            : response.status === 403 || body?.error === "origin_not_allowed"
              ? "This domain is not authorized for sandbox entry. Check APP_URL or HTTPS origin."
              : "Sandbox entry is temporarily unavailable. Please try again.",
        );
        setBusy(false);
        return;
      }
      // Full navigation ensures cookies and server layout sync immediately
      window.location.assign(nextPath.startsWith("/") ? nextPath : "/");
    } catch {
      setError("Network error while opening your sandbox. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="welcome-stage">
      <StreetArchivalMap focused={false} typing={name.length > 0} leaving={false} />

      <section className="welcome-card" aria-labelledby="welcome-card-title">
        <div className="welcome-card__top">
          <div>
            <p className="welcome-card__eyebrow">PUBLIC SANDBOX · FIELD DOSSIER</p>
            <h1 id="welcome-card-title" className="welcome-card__title">
              Welcome to Flaneur.
            </h1>
          </div>
          <span className="welcome-card__stamp" aria-hidden="true">
            FL / 00
          </span>
        </div>

        <p className="welcome-card__copy">
          A curated archive is pre-loaded so you can test semantic search, daily trails, and spatial Atlas right away.
          Enter your name to open a private sandbox where you can save real posts via Le Billet and clear your own saves anytime.
        </p>

        <p className="welcome-card__stats">
          {snapshotPosts.toLocaleString("en-US")} PRE-SEEDED POSTS · {snapshotVoices.toLocaleString("en-US")} VOICES · ISOLATED WRITES
        </p>

        <form className="welcome-card__form" onSubmit={(e) => void submit(e)}>
          <label htmlFor="guest-name-input" className="welcome-card__label">
            YOUR NAME
          </label>
          <div className="welcome-card__input-wrap">
            <input
              id="guest-name-input"
              className="welcome-card__input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="First name or handle..."
              maxLength={40}
              required
              autoFocus
              disabled={busy}
              autoComplete="given-name"
            />
            <span className="welcome-card__rule" aria-hidden="true" />
          </div>

          {error && (
            <p className="welcome-card__error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="welcome-card__submit" disabled={busy || !name.trim()}>
            {busy ? "Opening sandbox..." : "Open My Sandbox →"}
          </button>
        </form>

        <div className="welcome-card__footer">
          <span>No password required for testers</span>
          <Link href="/login" className="welcome-card__owner-link">
            Owner sign in →
          </Link>
        </div>
      </section>
    </main>
  );
}
