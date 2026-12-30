#!/usr/bin/env bash
# Rebuild the README's pictures.
#   scripts/readme-assets.sh        needs Chromium, ffmpeg and Python Playwright (DC_CHROME / DC_FFMPEG /
#                                   DC_CHROME_SANDBOX are turned into the config for the export)
# hero-en.gif / hero-zh.gif are the homepage's hero animation (site/src/hero/design.ts), recorded by
# scripts/readme-hero.py from the built site; cover.png is the tingly-design-motion piece's cover.
set -euo pipefail
cd "$(dirname "$0")/.."
out=docs/images/readme
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ -n "${DC_CHROME:-}" || -n "${DC_FFMPEG:-}" || "${DC_CHROME_SANDBOX:-}" == "0" ]]; then
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({version:1,ai:{},tools:{...(process.env.DC_CHROME?{chrome:process.env.DC_CHROME}:{}),...(process.env.DC_FFMPEG?{ffmpeg:process.env.DC_FFMPEG}:{}),...(process.env.DC_CHROME_SANDBOX==="0"?{chromeSandbox:false}:{})}}, null, 2))' "$tmp/config.json"
  export DC_CONFIG="$tmp/config.json"
fi

pnpm --filter @dc/site build
python3 scripts/readme-hero.py site/dist "$out"

pnpm --filter @dc/sandbox build
pnpm -s tingly-design export projects/tingly-design-motion --as png --format wide --out "$tmp"
cp "$tmp/tingly-design-motion-wide-cover.png" "$out/cover.png"
