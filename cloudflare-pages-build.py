#!/usr/bin/env python3
"""Build the latest published Adventurers Guild PWA for Cloudflare Pages.

The release manifest is the single source of truth. Each successful unified
Beta publish updates version.json; Cloudflare Pages then rebuilds this site,
downloads the matching PWA ZIP, verifies it, and exposes it from dist/.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MANIFEST = ROOT / "version.json"
OUTPUT = ROOT / "dist"
ARCHIVE = ROOT / ".cloudflare-pwa.zip"


def safe_extract(zf: zipfile.ZipFile, destination: Path) -> None:
    root = destination.resolve()
    for member in zf.infolist():
        target = (destination / member.filename).resolve()
        if target != root and root not in target.parents:
            raise SystemExit(f"Unsafe ZIP member: {member.filename}")
    zf.extractall(destination)


def main() -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if not manifest.get("published"):
        raise SystemExit("version.json is not marked published")

    url = manifest.get("pwa_download_url")
    expected_sha = str(manifest.get("pwa_sha256") or "").lower()
    expected_size = int(manifest.get("pwa_size_bytes") or 0)
    if not url or not expected_sha or not expected_size:
        raise SystemExit("PWA release metadata is incomplete in version.json")

    request = urllib.request.Request(
        url,
        headers={"User-Agent": "adventurers-guild-cloudflare-pages/1"},
    )
    with urllib.request.urlopen(request, timeout=180) as response:
        data = response.read()

    if len(data) != expected_size:
        raise SystemExit(
            f"PWA size mismatch: got {len(data)}, expected {expected_size}"
        )

    actual_sha = hashlib.sha256(data).hexdigest()
    if actual_sha != expected_sha:
        raise SystemExit(
            f"PWA SHA-256 mismatch: got {actual_sha}, expected {expected_sha}"
        )

    if OUTPUT.exists():
        shutil.rmtree(OUTPUT)
    OUTPUT.mkdir(parents=True)
    ARCHIVE.write_bytes(data)

    with zipfile.ZipFile(ARCHIVE) as zf:
        safe_extract(zf, OUTPUT)
    ARCHIVE.unlink(missing_ok=True)

    required = (
        "index.html",
        "manifest.json",
        "flutter_bootstrap.js",
        "main.dart.js",
        "pwa_service_worker.js",
    )
    missing = [name for name in required if not (OUTPUT / name).is_file()]
    if missing:
        raise SystemExit("PWA package is missing: " + ", ".join(missing))

    # CanvasKit's streamed WebAssembly must be real wasm bytes and served as
    # application/wasm. Keep this check at the Cloudflare deployment boundary
    # so a broken upload cannot silently produce a white screen on phones.
    canvas_kit = OUTPUT / "canvaskit"
    wasm_files = sorted(canvas_kit.rglob("*.wasm")) if canvas_kit.is_dir() else []
    if not wasm_files or not (canvas_kit / "canvaskit.wasm").is_file():
        raise SystemExit("PWA deployment is missing local CanvasKit wasm assets")
    for wasm in wasm_files:
        with wasm.open("rb") as stream:
            magic = stream.read(4)
        if magic != b"\0asm":
            raise SystemExit(f"Invalid wasm binary: {wasm.relative_to(OUTPUT)}")

    # Only repairs PWA cache entries, never application data or user storage.
    # Existing Flutter boot logic remains the single source of startup state.
    startup = OUTPUT / "index.html"
    startup_html = startup.read_text(encoding="utf-8")
    if (
        startup_html.count("</body>") != 1
        or "adventurersGuildBootFailure" not in startup_html
    ):
        raise SystemExit("Unsupported Flutter startup HTML for wasm recovery")
    recovery = (ROOT / "pwa-wasm-recovery.js").read_text(encoding="utf-8")
    if "</script" in recovery.lower():
        raise SystemExit("Unexpected script close tag in wasm recovery")
    startup.write_text(
        startup_html.replace("</body>", "<script>\n" + recovery + "\n</script>\n</body>"),
        encoding="utf-8",
    )

    # The cached WASM bytes can be correct even when upstream MIME is wrong.
    # Normalize the response at the PWA service-worker boundary too, so
    # subsequent runs retain streaming compilation instead of falling back.
    service_worker = OUTPUT / "pwa_service_worker.js"
    service_source = service_worker.read_text(encoding="utf-8")
    fetch_anchor = (
        "    const cache = await caches.open(CACHE_VERSION);\n\n"
        "    if (request.mode === 'navigate' ||"
    )
    if service_source.count(fetch_anchor) != 1:
        raise SystemExit("Unsupported PWA service worker for WASM MIME repair")
    wasm_handler = (
        "    const cache = await caches.open(CACHE_VERSION);\n\n"
        "    if (url.pathname.endsWith('.wasm')) {\n"
        "      let result = await cache.match(request);\n"
        "      if (!result) {\n"
        "        result = await fetch(request, {cache: 'no-cache'});\n"
        "        if (result.ok) await cache.put(request, result.clone());\n"
        "      }\n"
        "      if (!result.ok) return result;\n"
        "      const headers = new Headers(result.headers);\n"
        "      headers.set('Content-Type', 'application/wasm');\n"
        "      return new Response(result.body, {\n"
        "        status: result.status, statusText: result.statusText, headers,\n"
        "      });\n"
        "    }\n\n"
        "    if (request.mode === 'navigate' ||"
    )
    service_worker.write_text(
        service_source.replace(fetch_anchor, wasm_handler),
        encoding="utf-8",
    )

    # Workers Static Assets uses _headers for static files, including wasm.
    (OUTPUT / "_headers").write_text(
        "/pwa_service_worker.js\n"
        "  Cache-Control: no-cache, no-store, must-revalidate\n"
        "/index.html\n"
        "  Cache-Control: no-cache, must-revalidate\n"
        "/flutter_bootstrap.js\n"
        "  Cache-Control: no-cache, must-revalidate\n"
        "/canvaskit/*.wasm\n"
        "  Content-Type: application/wasm\n"
        "  Cache-Control: no-cache, must-revalidate\n"
        "/canvaskit/chromium/*.wasm\n"
        "  Content-Type: application/wasm\n"
        "  Cache-Control: no-cache, must-revalidate\n",
        encoding="utf-8",
    )
    # Workers Static Assets rejects the Pages-style catch-all _redirects rule as
    # an infinite loop. Flutter's default hash routing does not need it.
    (OUTPUT / "_redirects").unlink(missing_ok=True)
    (OUTPUT / "build-meta.json").write_text(
        json.dumps(
            {
                "version": manifest.get("version"),
                "build": manifest.get("build"),
                "channel": manifest.get("channel"),
                "pwa_sha256": actual_sha,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    # A standalone download page; never boot Flutter or fetch a wasm module.
    # The page is generated from the same verified Internal manifest as the PWA.
    if manifest.get("channel") == "internal":
        template = (ROOT / "download-page.html").read_text(encoding="utf-8")
        placeholder = "__ADVENTURERS_GUILD_RELEASE_DATA__"
        if template.count(placeholder) != 1:
            raise SystemExit("Download page template has an invalid manifest placeholder")
        release_data = json.dumps(
            manifest, ensure_ascii=False, separators=(",", ":")
        ).replace("<", "\\u003c")
        download_html = template.replace(placeholder, release_data)
        (OUTPUT / "download.html").write_text(download_html, encoding="utf-8")
        download_dir = OUTPUT / "download"
        download_dir.mkdir(exist_ok=True)
        (download_dir / "index.html").write_text(download_html, encoding="utf-8")

    print(
        "Cloudflare Pages output ready: "
        f"{manifest.get('version')}+{manifest.get('build')} -> {OUTPUT}"
    )


if __name__ == "__main__":
    main()
