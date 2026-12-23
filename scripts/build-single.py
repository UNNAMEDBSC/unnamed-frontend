#!/usr/bin/env python3
"""Rebuild unnamed-frontend-live.html from the vite.single.config.ts build.

Usage (from frontend-live/):
    npx tsc --noEmit
    npx vite build --config vite.single.config.ts   # -> dist-single/
    python3 scripts/build-single.py                 # -> unnamed-frontend-live.html

The single file inlines the JS bundle as a module script and injects the
CSS via a small script (style element + textContent), matching the previous
single-file build. Circuit artifacts stay external under circuits/ and are
lazy-loaded + Cache-Storage cached by the prover (they are ~33MB and must
not be inlined); serve the html next to dist-single/circuits or public/circuits.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist-single"
OUT = ROOT / "unnamed-frontend-live.html"


def main() -> int:
    index = (DIST / "index.html").read_text()
    js_match = re.search(r'<script[^>]*src="\./(assets/[^"]+\.js)"[^>]*></script>', index)
    css_match = re.search(r'<link[^>]*href="\./(assets/[^"]+\.css)"[^>]*>', index)
    if not js_match or not css_match:
        print("dist-single/index.html does not reference one JS + one CSS asset", file=sys.stderr)
        return 1
    js = (DIST / js_match.group(1)).read_text()
    css = (DIST / css_match.group(1)).read_text()
    if "</script" in js.lower():
        # Bundled code may contain the literal in strings; escape the slash
        # inside string literals is unsafe in general, so refuse loudly.
        # (Vite/Rollup output for this app has not contained it.)
        print("JS bundle contains </script — cannot inline safely", file=sys.stderr)
        return 1
    css_script = (
        "<script>var s=document.createElement('style');"
        f"s.textContent={json.dumps(css)};"
        "document.head.appendChild(s);</script>"
    )
    html = index.replace(css_match.group(0), css_script)
    html = html.replace(
        js_match.group(0), f'<script type="module">{js}</script>'
    )
    # The module script belongs after #root (vite puts it in <head>); move it
    # to the end of <body> so the mount node exists when it runs.
    module_script = f'<script type="module">{js}</script>'
    html = html.replace(module_script, "", 1)
    html = html.replace("</body>", module_script + "</body>", 1)
    OUT.write_text(html)
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes); circuits stay external under circuits/")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
