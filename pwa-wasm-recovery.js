(() => {
  "use strict";
  const previous = window.adventurersGuildBootFailure;
  if (typeof previous !== "function") return;

  const retryKey = "adventurers-guild.pwa.wasm-repair-v1";
  const ownedCache = (name) =>
    name.startsWith("adventurers-guild-pwa-") ||
    name === "flutter-app-cache" ||
    name === "flutter-temp-cache" ||
    name === "flutter-app-manifest";
  let repairing = false;

  window.adventurersGuildBootFailure = function (stage, error) {
    previous(stage, error);
    const detail = String(error && (error.stack || error.message) || error || "");
    if (!/wasm|canvaskit|webassembly/i.test(detail) || repairing) return;
    if (navigator.onLine === false) return;

    let hasRetried = false;
    try { hasRetried = sessionStorage.getItem(retryKey) === "1"; } catch (_) {}
    if (hasRetried) return;
    repairing = true;
    try { sessionStorage.setItem(retryKey, "1"); } catch (_) {}

    const node = document.getElementById("pwa-startup-stage");
    if (node) node.textContent = "正在修复网页资源缓存…";
    (async () => {
      try {
        if ("serviceWorker" in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          const ownScope = new URL("/", location.href).href;
          await Promise.all(regs.filter(r => r.scope === ownScope).map(r => r.unregister()));
        }
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.filter(ownedCache).map(key => caches.delete(key)));
        }
      } catch (cause) {
        console.warn("PWA wasm recovery cleanup failed:", cause);
      }
      const url = new URL(location.href);
      url.searchParams.set("_pwa_wasm_repair", "1");
      location.replace(url.toString());
    })();
  };
})();