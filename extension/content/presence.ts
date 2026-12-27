// Lightweight presence & 1-click pairing bridge for the Flaneur web app.
// Works seamlessly with unpacked ZIP installations (where Chrome assigns a random Extension ID).
declare const chrome: {
  runtime?: {
    getManifest?: () => { version?: string };
    sendMessage?: (msg: unknown) => Promise<Record<string, unknown> | undefined>;
  };
};

(() => {
  const version = chrome?.runtime?.getManifest?.()?.version || "installed";
  document.documentElement.dataset.flaneurExtension = version;

  const announce = (paired: boolean, pairedName: string | null) => {
    document.documentElement.dataset.flaneurPaired = paired ? "true" : "false";
    if (pairedName) {
      document.documentElement.dataset.flaneurPairedName = pairedName;
    } else {
      delete document.documentElement.dataset.flaneurPairedName;
    }
    window.dispatchEvent(
      new CustomEvent("flaneur:extension-ready", {
        detail: { version, paired, pairedName },
      }),
    );
  };

  // Query initial pairing status from the background service worker
  const queryStatus = () => {
    chrome?.runtime
      ?.sendMessage?.({ kind: "pair-status" })
      .then((res) => {
        if (res && res.ok === true) {
          announce(Boolean(res.paired), typeof res.displayName === "string" ? res.displayName : null);
        } else {
          announce(false, null);
        }
      })
      .catch(() => announce(false, null));
  };

  queryStatus();

  // Accept same-origin 1-click pairing handoff from the Flaneur web app
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== "object") return;

    if (data.type === "FLANEUR_PAIR_EXTENSION" && typeof data.token === "string") {
      const token = data.token.trim();
      const displayName = typeof data.displayName === "string" ? data.displayName.trim() : "";
      if (!token) return;
      chrome?.runtime
        ?.sendMessage?.({ kind: "pair-token", token, displayName })
        .then((res) => {
          const ok = Boolean(res && res.ok === true);
          if (ok) {
            announce(true, displayName || null);
          }
          window.postMessage(
            { type: "FLANEUR_PAIR_CONFIRMED", ok, displayName: displayName || null },
            window.location.origin,
          );
        })
        .catch(() => {
          window.postMessage({ type: "FLANEUR_PAIR_CONFIRMED", ok: false }, window.location.origin);
        });
    } else if (data.type === "FLANEUR_CHECK_EXTENSION") {
      queryStatus();
    }
  });
})();
