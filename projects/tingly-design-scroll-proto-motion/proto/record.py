"""Prototype exports of the scroll page: stills at chapters, one long PNG, and an MP4 scrolled at a fixed speed.
python3 -I record.py <out-dir>   (needs playwright + ffmpeg)"""
import sys, os, subprocess, pathlib
from playwright.sync_api import sync_playwright
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
src = pathlib.Path(__file__).resolve().parent.parent / 'out' / 'long-page.html'
W, H, SPEED, FPS = 1440, 900, 420, 30  # viewport, px/s of scroll, frames/s
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': W, 'height': H}); pg.goto(src.as_uri()); pg.wait_for_timeout(3800)
    total = pg.evaluate('document.body.scrollHeight - innerHeight')
    for name, y in [('hero', 0), ('features', 1500), ('features2', 2100), ('numbers', 3900), ('depth', 5000), ('cta', 6300)]:
        pg.evaluate(f'scrollTo(0,{y})'); pg.wait_for_timeout(120); pg.screenshot(path=str(out / f'scroll-{name}.png'))
    # long picture: the page at every scroll step stitched? not possible with pinned/animated layers → sample a contact sheet instead
    frames = out / 'frames'; frames.mkdir(exist_ok=True)
    n = int(total / SPEED * FPS)
    for i in range(n + 1):
        pg.evaluate(f'scrollTo(0,{i / n * total})'); pg.screenshot(path=str(frames / f'{i:05d}.png'))
    b.close()
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', str(frames / '%05d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(out / 'scroll-page.mp4')], check=True)
import shutil; shutil.rmtree(frames)
print('done', n)
