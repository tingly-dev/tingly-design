#!/usr/bin/env bash
# Rebuild the README's moving pictures from the tingly-design-motion sample, with the app's own renderer.
#   scripts/readme-assets.sh        needs Chromium and ffmpeg (DC_CHROME / DC_FFMPEG are turned into the config)
# hero.gif is the idea → edit → more scenes, kinds.gif the six kinds; cover.png is the piece's cover.
set -euo pipefail
cd "$(dirname "$0")/.."
out=docs/images/readme
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ -n "${DC_CHROME:-}" || -n "${DC_FFMPEG:-}" ]]; then
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({version:1,ai:{},tools:{...(process.env.DC_CHROME?{chrome:process.env.DC_CHROME}:{}),...(process.env.DC_FFMPEG?{ffmpeg:process.env.DC_FFMPEG}:{})}}, null, 2))' "$tmp/config.json"
  export DC_CONFIG="$tmp/config.json"
fi
pnpm --filter @dc/sandbox build
pnpm -s tingly-design export projects/tingly-design-motion --as mp4 --format wide --out "$tmp"
cp "$tmp/tingly-design-motion-wide-cover.png" "$out/cover.png"
gif() { # start seconds, length, output
  ffmpeg -loglevel error -y -ss "$1" -t "$2" -i "$tmp/tingly-design-motion-wide.mp4" \
    -vf "fps=15,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" "$3"
}
gif 3 14 "$out/hero.gif"
gif 18 14.5 "$out/kinds.gif"
