#!/usr/bin/env python3
"""Record the homepage's hero animation (site/src/hero/design.ts) as the README's GIFs.

    python3 scripts/readme-hero.py <site dist> <out dir>     (scripts/readme-assets.sh runs it)

One GIF per language (hero-en.gif, hero-zh.gif): the second round of the hero, from the
moment the first request starts typing to the last sample, so the loop has no seam.
Time is driven, not waited for: Playwright's clock runs the script's frames, and every
CSS animation is paused and set to the time since it appeared, so a busy machine
records the same frames as an idle one. Needs Playwright's Chromium and ffmpeg.
"""
import functools
import http.server
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

FPS = 12
ROUND_MS = 6 * 5000          # six kinds × CHANGE_MS in design.ts
LEAD_MS = 900 + 500          # the hero starts with its first sample up (TYPE_MS + TRAVEL_MS)
WIDTH = 720                  # GIF width in pixels

# Pause every CSS animation; keep each one at (now - when it first showed up).
SYNC = """(now) => {
  for (const a of document.getAnimations()) {
    if (a.__born === undefined) { a.__born = now; a.pause(); }
    a.currentTime = now - a.__born;
  }
}"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args) -> None:
        pass


def serve(root: Path) -> tuple[http.server.ThreadingHTTPServer, int]:
    handler = functools.partial(Quiet, directory=str(root))
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def record(browser, url: str, frames: Path) -> None:
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, color_scheme='light', device_scale_factor=2)
    page = ctx.new_page()
    # Time stands still until the loop below moves it (install alone lets it flow).
    page.clock.install(time=0)
    page.clock.pause_at(1000)
    page.goto(url)
    page.wait_for_load_state('networkidle')
    page.evaluate('document.fonts.ready')
    page.add_style_tag(content='.reveal{opacity:1!important;transform:none!important}')
    hero = page.locator('.pg-wrap')
    hero.scroll_into_view_if_needed()
    step = 1000 / FPS
    now, n = 0.0, 0
    page.evaluate(SYNC, now)
    # The second round, from its first keystroke: it ends on the sample the loop starts beside.
    start, end = ROUND_MS - LEAD_MS, 2 * ROUND_MS - LEAD_MS
    while now < end:
        page.clock.run_for(int(round(step)))
        now += step
        page.evaluate(SYNC, now)
        if now > start:
            hero.screenshot(path=str(frames / f'{n:04d}.png'))
            n += 1
    ctx.close()


def to_gif(frames: Path, out: Path) -> None:
    subprocess.run([
        'ffmpeg', '-loglevel', 'error', '-y', '-framerate', str(FPS), '-i', str(frames / '%04d.png'),
        '-vf', f'scale={WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];'
               '[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
        '-loop', '0', str(out)], check=True)


def main() -> None:
    dist, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    httpd, port = serve(dist)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for lang, path in (('en', ''), ('zh', 'zh/')):
                frames = Path(tempfile.mkdtemp(prefix=f'hero-{lang}-'))
                try:
                    record(browser, f'http://127.0.0.1:{port}/{path}', frames)
                    to_gif(frames, out / f'hero-{lang}.gif')
                    print(f'wrote {out / f"hero-{lang}.gif"}')
                finally:
                    shutil.rmtree(frames, ignore_errors=True)
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == '__main__':
    main()
