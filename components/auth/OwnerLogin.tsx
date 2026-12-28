"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import "./auth.css";

export function OwnerLogin() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const credential = new FormData(form).get("password");
    if (typeof credential !== "string") return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "login", credential }),
      });
      form.reset();
      if (response.ok) {
        window.location.assign("/");
        return;
      }
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setMessage(
        response.status === 401
          ? "That password didn’t match."
          : response.status === 429
            ? "Too many attempts. Please try again later."
            : response.status === 403 || body?.error === "origin_not_allowed"
              ? "This domain is not authorized for sign-in. Check OWNER_SESSION_ORIGIN or APP_URL."
              : "Sign-in is unavailable. Verify owner auth environment variables.",
      );
    } catch {
      form.reset();
      setMessage("Network error while signing in. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void login(event)} className="login-sheet">
      <p className="login-sheet__mark">flaneur</p>
      <div className="login-sheet__field">
        <input
          className="login-sheet__input"
          type="password"
          name="password"
          placeholder="password"
          aria-label="Owner password"
          autoComplete="current-password"
          required
          maxLength={1024}
          autoFocus
          disabled={busy}
        />
      </div>
      {message && (
        <p className="login-sheet__error" role="alert">
          {message}
        </p>
      )}
      <div className="login-sheet__actions">
        <button type="submit" className="textlink login-sheet__submit" disabled={busy}>
          {busy ? "signing in…" : "enter"}
          {!busy && (
            <span className="login-sheet__arrow" aria-hidden="true">
              →
            </span>
          )}
        </button>
        <Link href="/" className="login-sheet__back">
          ← guest sandbox
        </Link>
      </div>
    </form>
  );
}
