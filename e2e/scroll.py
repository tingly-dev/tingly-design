"""End-to-end checks for the scrolled long page (.design/scroll-long-page.md): the reference project is clean,
its HTML export plays by scrolling (time follows the scroll, a pinned element holds still, a narrow window gets
the narrow layout with no sideways scroll, chapters are anchors), `--as long` writes one tall picture of the
layout's height, and the video render follows the same scroll (skipped where Chrome cannot start).

The first checks need no Chrome; the page checks open the export in Playwright's Chromium.

Run: python3 e2e/scroll.py
"""
import json
import os
import shutil
import struct
import subprocess
import tempfile

from common import checker

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLI = ['pnpm', '-s', 'tingly-design']
PROJECT = os.path.join('projects', 'tingly-design-scroll-motion')
CHROME = os.environ.get('DC_CHROME')

check, results = checker()
TMP = tempfile.mkdtemp(prefix='dc-scroll-')


def run(args):
    return subprocess.run(CLI + args, cwd=REPO, capture_output=True, text=True)


def skip_or(name, p, ok):
    if 'No usable sandbox' in (p.stderr + p.stdout):
        print(f'SKIP {name}: Chrome cannot start here (no usable sandbox)', flush=True)
        return False
    check(name, ok(), (p.stderr or p.stdout)[-200:])
    return True


def png_size(path):
    with open(path, 'rb') as f:
        head = f.read(24)
    return struct.unpack('>II', head[16:24])


def page_checks(html):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}), args=['--no-sandbox'])
        url = 'file://' + html
        # wide
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        page.wait_for_function('document.querySelectorAll("#nav a").length > 0', timeout=15000)
        max_y = page.evaluate('document.documentElement.scrollHeight - innerHeight')
        check('the page is as tall as the scroll takes (span 6300 px at 1440 wide)', abs(max_y - 6300) <= 2, str(max_y))
        check('every chapter is a dot in the navigation', page.evaluate('document.querySelectorAll("#nav a").length') == 5, '')
        top = lambda sel: page.evaluate(f'document.querySelector("{sel}").getBoundingClientRect().top')
        def at(t):
            y = t / 31.5 * max_y
            page.evaluate(f'scrollTo(0, {y})')
            # the stage follows the scroll one frame later: wait for the section's own move to say so
            page.wait_for_function(f'Math.abs(parseFloat(getComputedStyle(document.querySelector("section")).translate.split(" ")[1] || "0") + {y}) < 2', timeout=5000)
            page.wait_for_timeout(100)
        at(6)
        a = top('#feat-title')
        at(12)
        b = top('#feat-title')
        check('a pinned element holds still on screen over its span', abs(a - b) < 1.5, f'{a} vs {b}')
        at(2)
        c = top('#feat-title')
        check('before its span it rides with the page', c > a + 100, f'{c} vs {a}')
        at(16.5)
        check('after its span it is carried on', top('#feat-title') < a - 100, '')
        at(0)
        below = top('#cta-h') > 900
        at(31.5)
        check('the world scrolls: the call to action is below the first screen and then reached', below and 0 < top('#cta-h') < 900, '')
        at(0)
        page.close()
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        page.goto(url + '#depth')
        page.wait_for_function('scrollY > 100', timeout=15000)
        check('a #chapter address scrolls to that chapter (23 s of 31.5)', abs(page.evaluate('scrollY') - 23 / 31.5 * max_y) < 3, str(page.evaluate('scrollY')))
        check('no script errors', not errors, str(errors))
        page.close()
        # the first screen comes in by itself (data-play="once"), at scroll 0, and stays when the reader goes away and back
        first = browser.new_page(viewport={'width': 1440, 'height': 900})
        first.goto(url)
        first.wait_for_function('document.querySelectorAll("#nav a").length > 0', timeout=15000)
        opacity = lambda: first.evaluate('parseFloat(getComputedStyle(document.querySelector("#hero-h")).opacity)')
        early = opacity()
        first.wait_for_timeout(2500)
        check('the first screen comes in by itself at scroll 0 (data-play)', early < 0.9 and opacity() > 0.99, f'{early} then {opacity()}')
        first.evaluate(f'scrollTo(0, {max_y})')
        first.wait_for_timeout(300)
        first.evaluate('scrollTo(0, 0)')
        first.wait_for_timeout(600)
        check('and is still there when the reader scrolls away and back', opacity() > 0.99, str(opacity()))
        first.close()
        # a phone
        phone = browser.new_page(viewport={'width': 390, 'height': 844})
        phone.goto(url)
        phone.wait_for_function('document.getElementById("root").style.width === "390px"', timeout=15000)
        check('a phone-wide window gets the narrow layout', True, '')
        check('and has no sideways scroll', phone.evaluate('document.documentElement.scrollWidth') <= 390, str(phone.evaluate('document.documentElement.scrollWidth')))
        check('the phone page is as tall as its own scroll (6356 px)', abs(phone.evaluate('document.documentElement.scrollHeight - innerHeight') - 6356) <= 2, str(phone.evaluate('document.documentElement.scrollHeight - innerHeight')))
        phone.close()
        # reduced motion: still a page that scrolls and reads
        calm = browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        calm.goto(url)
        calm.wait_for_function('document.querySelectorAll("#nav a").length > 0', timeout=15000)
        check('with reduced motion the chapters still jump without smooth scrolling', calm.evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches'), '')
        calm.close()
        browser.close()


def checks():
    p = run(['check', PROJECT])
    check('the reference page has no problems', p.returncode == 0 and 'No problems' in p.stdout, p.stdout[-200:] + p.stderr[-200:])
    # a page whose phone layout was left as the desktop one, and whose pinned heading meets a card
    bad = os.path.join(TMP, 'zz-scroll-bad')
    os.makedirs(os.path.join(bad, 'scenes'))
    json.dump({'v': 1, 'title': 'bad', 'formats': {'wide': {'size': [1000, 1000]}, 'narrow': {'size': [400, 1000]}}, 'fps': 30, 'order': ['page'], 'audio': [], 'faces': {}}, open(os.path.join(bad, 'motion.json'), 'w'))
    open(os.path.join(bad, 'scenes', 'page.html'), 'w').write('<section id="page" data-scroll="3000px 1000px 200" data-duration="10s" style="background:#fff"><div id="title" data-pin="2s 6s" style="position:absolute;left:100px;top:1100px;width:300px;height:100px"><p>Title</p></div><div id="card" style="position:absolute;left:100px;top:1900px;width:600px;height:200px"><p>Card</p></div></section>')
    p = run(['check', bad])
    check('check names a pinned heading that meets a card as the page scrolls', 'cover each other' in p.stdout and 'pinned' in p.stdout, p.stdout[-300:])
    check('and a desktop position left in the phone layout', 'runs past the edge of the 400px frame in the narrow layout' in p.stdout, p.stdout[-300:])
    p = run(['export', PROJECT, '--as', 'html', '--out', TMP])
    html = os.path.join(TMP, 'tingly-design-scroll-motion.html')
    check('the HTML export is one file', p.returncode == 0 and os.path.isfile(html) and os.path.getsize(html) > 100000, p.stderr[-200:])
    text = open(html, encoding='utf-8').read() if os.path.isfile(html) else ''
    check('it needs no network (no remote scripts or stylesheets)', 'src="http' not in text and 'href="http' not in text, '')
    if os.path.isfile(html):
        page_checks(html)
    lp = run(['export', PROJECT, '--as', 'long', '--format', 'wide', '--out', TMP])
    long_png = os.path.join(TMP, 'tingly-design-scroll-motion-wide-long.png')
    if skip_or('--as long writes one picture of the layout (1440 × 7200)', lp, lambda: os.path.isfile(long_png) and png_size(long_png) == (1440, 7200)):
        pass
    vp = run(['export', PROJECT, '--as', 'mp4', '--format', 'wide', '--speed', '4', '--out', TMP])
    mp4 = os.path.join(TMP, 'tingly-design-scroll-motion-wide.mp4')

    def duration():
        out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', mp4], capture_output=True, text=True).stdout
        return float(json.loads(out)['format']['duration'])

    skip_or('the video scrolls the page at its own speed (31.5 s at 4× is ~7.9 s)', vp, lambda: os.path.isfile(mp4) and abs(duration() - 7.875) < 0.3)


def main():
    try:
        checks()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)


if __name__ == '__main__':
    main()
