// Lightweight presence beacon for the Flaneur web app.
// Stamps a data attribute on <html> and dispatches a custom event so the shared
// navbar can quietly switch "Get Extension" -> "Extension Active" without polling.
declare const chrome: {
  runtime?: {
    getManifest?: () => { version?: string };
  };
};

(() => {
  const version = chrome?.runtime?.getManifest?.()?.version || "installed";
  document.documentElement.dataset.flaneurExtension = version;
  window.dispatchEvent(
    new CustomEvent("flaneur:extension-ready", { detail: { version } }),
  );
})();
