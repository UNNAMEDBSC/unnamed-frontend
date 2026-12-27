#!/usr/bin/env python3
"""Rebuild deploy-unnamed/ + unnamed-pages.zip from the vite build.

Usage (from frontend-live/):
    npm run build
    python3 scripts/build-pages-package.py

Package contents (Cloudflare Pages):
    index.html, assets/*, _headers,
    circuits/*.gz + circuits/*.wasm + circuits/*.zkey (raw) +
    circuits/circuits-manifest.json
Raw .zkey files ARE shipped: browsers without DecompressionStream
(older Safari) cannot gunzip in-page and fall back to the raw file;
without it proving is impossible there. Every single file must stay
under 25MB (Pages limit); raw zkeys are 15-17MB.
"""
import pathlib
import shutil
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
OUT = ROOT / "deploy-unnamed"
ZIP = ROOT / "unnamed-pages.zip"
LIMIT = 25 * 1024 * 1024

HEADERS = """/circuits/*
  Content-Type: application/octet-stream
  Cache-Control: public, max-age=3600, must-revalidate
/assets/*
  Cache-Control: public, max-age=31536000, immutable
"""


def main() -> int:
    if not (DIST / "index.html").exists():
        print("dist/index.html missing — run npm run build first", file=sys.stderr)
        return 1
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "assets").mkdir(parents=True)
    (OUT / "circuits").mkdir(parents=True)
    shutil.copy2(DIST / "index.html", OUT / "index.html")
    ai_doc = ROOT / "public" / "ai.md"
    if ai_doc.exists():
        shutil.copy2(ai_doc, OUT / "ai.md")
    for f in sorted((DIST / "assets").iterdir()):
        if f.is_file():
            shutil.copy2(f, OUT / "assets" / f.name)
    circuits = ROOT / "public" / "circuits"
    shipped = []
    for f in sorted(circuits.iterdir()):
        if f.name.endswith((".gz", ".wasm", ".zkey")) or f.name == "circuits-manifest.json":
            shutil.copy2(f, OUT / "circuits" / f.name)
            shipped.append(f.name)
    (OUT / "_headers").write_text(HEADERS)
    # Advanced-mode worker: same-origin HTTPS proxy to the HTTP relayer.
    # Zip direct-upload does NOT compile functions/, so ship _worker.js
    # (+ _routes.json limiting it to /relay-api/*) at the package root.
    for name in ("_worker.js", "_routes.json"):
        src = ROOT / name
        if not src.exists():
            print(f"{name} missing at repo root", file=sys.stderr)
            return 1
        shutil.copy2(src, OUT / name)

    raw_zkeys = [n for n in shipped if n.endswith(".zkey")]
    if len(raw_zkeys) < 6:
        print(f"raw zkey fallback missing: only {raw_zkeys}", file=sys.stderr)
        return 1
    files = [p for p in OUT.rglob("*") if p.is_file()]
    oversize = [p for p in files if p.stat().st_size >= LIMIT]
    if oversize:
        for p in oversize:
            print(f"OVERSIZE {p.relative_to(OUT)} {p.stat().st_size} bytes", file=sys.stderr)
        return 1
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(files):
            z.write(p, p.relative_to(OUT))
    total = sum(p.stat().st_size for p in files)
    print(f"deploy-unnamed: {len(files)} files, {total} bytes uncompressed")
    print(f"circuits shipped: {', '.join(shipped)}")
    print(f"wrote {ZIP} ({ZIP.stat().st_size} bytes); max file {max(p.stat().st_size for p in files)} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
