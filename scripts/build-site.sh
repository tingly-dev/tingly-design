#!/usr/bin/env bash
# Assemble the GitHub Pages site into $1 (default _site): the homepage built from
# site/ (Vite; its screenshots are read from docs/images/readme on GitHub), and the
# tingly-design-motion promo rendered from the project into media/ (needs the sandbox
# build, Chromium and ffmpeg).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:-_site}"
mkdir -p "$out/media"
out="$(cd "$out" && pwd)"

(cd "$root" && pnpm --filter @dc/site build)
cp -r "$root/site/dist/." "$out/"

# Chromium and ffmpeg come from PLAYWRIGHT_BROWSERS_PATH / PATH (CI) or DC_CHROME / DC_FFMPEG (local).
# The CLI reads them from the config file; this script turns its own knobs into one for the export below.
if [[ -n "${DC_CHROME:-}" || -n "${DC_FFMPEG:-}" || "${DC_CHROME_SANDBOX:-}" == "0" ]]; then
  CONFIG="$(mktemp)"
  trap 'rm -f "$CONFIG"' EXIT
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({version:1,ai:{},tools:{...(process.env.DC_CHROME?{chrome:process.env.DC_CHROME}:{}),...(process.env.DC_FFMPEG?{ffmpeg:process.env.DC_FFMPEG}:{}),...(process.env.DC_CHROME_SANDBOX==="0"?{chromeSandbox:false}:{})}}, null, 2))' "$CONFIG"
  export DC_CONFIG="$CONFIG"
fi

(cd "$root" && pnpm -s tingly-design export projects/tingly-design-motion --as mp4 --format wide,tall --out "$out/media")

ls "$out/media"
