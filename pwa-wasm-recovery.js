(() => {
  "use strict";
  const previous = window.adventurersGuildBootFailure;
  if (typeof previous !== "function") return;

  // Read the same browser setting as AppThemeStoreWeb. Built-in primary
  // values are extracted from the Flutter 0.2.1 AppThemePalettes previewColors
  // (first swatch; source commit 00d83f510011526d89212798b844f452383c06c6).
  // Custom palettes use their persisted semantic primary, not a second preset.
  const builtInPrimary = Object.freeze({
    guildOriginal: "#6C7A6B",
    tavernBell: "#6C1A21",
    clearSkyDew: "#0097D0",
    lateAutumnPost: "#96B9B9",
    rainbowCrystal: "#9F99D1",
    deepBlueVow: "#091831",
    meadCampfire: "#372111",
    amberTreasure: "#442604",
    cherryPotion: "#FF2446",
    emeraldValley: "#03695E",
    roseCamp: "#9B5E61",
    tidalSecret: "#006863",
    flowerMarket: "#F9CF01",
    lemonMorning: "#F9D77C",
    peachWhisper: "#F2B6B6",
    mintFountain: "#A9D8B7",
    creamScroll: "#FBE2A2",
  });
  const toCssColor = value =>
    Number.isInteger(value) && value >= 0 && value <= 0xFFFFFFFF
      ? "#" + (value & 0xFFFFFF).toString(16).padStart(6, "0")
      : null;
  const savedThemeColor = () => {
    const defaultColor = builtInPrimary.guildOriginal;
    try {
      const stored = window.localStorage.getItem("adventurers-guild.pwa.theme.v2");
      if (!stored) return defaultColor;
      const prefs = JSON.parse(stored);
      if (!prefs || typeof prefs !== "object") return defaultColor;

      // Image appearance uses precisely the font color configured in Flutter.
      // The image name is saved alongside the asset when a background is set.
      if (prefs.appearanceMode === "image" &&
          typeof prefs.imageBackgroundName === "string" &&
          prefs.imageBackgroundName.trim()) {
        return toCssColor(prefs.imageFontColorValue) || "#FFFFFF";
      }

      const id = prefs.paletteId;
      if (typeof id !== "string") return defaultColor;
      if (!id.startsWith("custom:")) {
        return builtInPrimary[id] || defaultColor;
      }

      const custom = Array.isArray(prefs.customPalettes)
        ? prefs.customPalettes.find(p => p && p.id === id)
        : null;
      if (!custom) return defaultColor;
      const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
      const isDark = prefs.mode === "dark" ||
        (prefs.mode !== "light" && systemDark);
      // GuildAppTheme.scheme uses the custom semantic "primary" value.
      const semantic = isDark ? custom.dark : custom.light;
      return toCssColor(semantic?.primary) || defaultColor;
    } catch (_) {
      return defaultColor;
    }
  };
  const progressColor = savedThemeColor();
  const progressIsLight = (() => {
    const red = parseInt(progressColor.slice(1, 3), 16);
    const green = parseInt(progressColor.slice(3, 5), 16);
    const blue = parseInt(progressColor.slice(5, 7), 16);
    return (0.2126 * red + 0.7152 * green + 0.0722 * blue) > 183;
  })();

  // Present one calm startup message; reuse the existing Flutter boot stages
  // for progress checkpoints. These are phases, not download-byte estimates.
  const startupRoot = document.getElementById("pwa-startup-status");
  const startupStage = document.getElementById("pwa-startup-stage");
  const startupDetail = document.getElementById("pwa-startup-detail");
  const startupTitle = startupRoot?.firstElementChild?.firstElementChild;
  const startupVersion = startupDetail?.nextElementSibling;
  let startupProgress = null;

  if (startupRoot && startupStage && startupTitle) {
    startupTitle.textContent = "正在进入冒险者公会……";
    startupStage.style.display = "none";
    if (startupVersion) startupVersion.style.display = "none";

    const track = document.createElement("div");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "正在进入冒险者公会");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", "8");
    track.style.cssText = "width:min(340px,100%);height:8px;margin:22px auto 0;border-radius:999px;overflow:hidden;";
    track.style.backgroundColor = progressIsLight ? "#565656" : "#e6e1da";
    const fill = document.createElement("div");
    fill.style.cssText = "height:100%;width:8%;border-radius:inherit;transition:width .35s ease;";
    fill.style.backgroundColor = progressColor;
    track.appendChild(fill);
    startupTitle.insertAdjacentElement("afterend", track);
    startupProgress = track;

    let completed = 8;
    const checkpoints = [
      ["检查网页版本与缓存", 10],
      ["清理旧版网页运行缓存", 14],
      ["加载网页平台桥接", 24],
      ["加载网页识别桥接", 40],
      ["加载 Flutter 启动器", 55],
      ["加载 Flutter 入口脚本", 64],
      ["初始化 Flutter 引擎", 78],
      ["启动 Dart 应用", 88],
      ["应用已启动", 94],
    ];
    const showProgress = (value) => {
      if (value <= completed) return;
      completed = value;
      fill.style.width = value + "%";
      track.setAttribute("aria-valuenow", String(value));
    };
    const reportStage = window.adventurersGuildBootStage;
    if (typeof reportStage === "function") {
      window.adventurersGuildBootStage = (stage) => {
        // Keep the original boot state machine but not its verbose status text.
        reportStage(stage, "");
        for (const [label, progress] of checkpoints) {
          if (String(stage || "").startsWith(label)) {
            showProgress(progress);
            break;
          }
        }
      };
    }
    window.addEventListener("flutter-first-frame", () => {
      showProgress(100);
    }, {once: true});
  }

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
    if (startupProgress) startupProgress.style.display = "none";
    if (startupStage) startupStage.style.display = "";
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