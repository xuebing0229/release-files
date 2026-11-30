(() => {
  "use strict";
  const previous = window.adventurersGuildBootFailure;
  if (typeof previous !== "function") return;

  // This is the sole browser-side WASM MIME compatibility layer.
  // The Cloudflare build checks binary integrity and declares MIME headers;
  // this loader handles clients whose responses are still mislabeled.
  // Flutter's built-in streaming compilation requires application/wasm.
  // On an incorrectly labeled response, compile only after checking the
  // actual WASM signature. Never interpret an HTML error page as WASM.
  const readWasm = async response => {
    if (!response || typeof response.arrayBuffer !== "function") {
      throw new TypeError("WebAssembly 响应无效");
    }
    if (!response.ok) {
      throw new Error("WASM 资源请求失败：HTTP " + response.status);
    }
    const bytes = await response.arrayBuffer();
    const data = new Uint8Array(bytes);
    if (data.length < 4 || data[0] !== 0 || data[1] !== 97 ||
        data[2] !== 115 || data[3] !== 109) {
      const type = response.headers?.get("content-type") || "未知";
      throw new Error("WASM 返回内容不是二进制模块：" + type + " " + response.url);
    }
    return bytes;
  };
  const mimeIsWasm = response => /^application\/wasm\s*(?:;|$)/i.test(
    response?.headers?.get("content-type") || "",
  );
  if (typeof WebAssembly === "object" &&
      typeof WebAssembly.compileStreaming === "function") {
    const original = WebAssembly.compileStreaming.bind(WebAssembly);
    WebAssembly.compileStreaming = async source => {
      const response = await source;
      if (mimeIsWasm(response)) return original(response);
      return WebAssembly.compile(await readWasm(response));
    };
  }
  if (typeof WebAssembly === "object" &&
      typeof WebAssembly.instantiateStreaming === "function") {
    const original = WebAssembly.instantiateStreaming.bind(WebAssembly);
    WebAssembly.instantiateStreaming = async (source, imports) => {
      const response = await source;
      if (mimeIsWasm(response)) return original(response, imports);
      return WebAssembly.instantiate(await readWasm(response), imports);
    };
  }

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