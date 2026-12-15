"""Page links (.design/page-links.md): `?p=<project>&at=<file>` opens a project at one page in every
kind that has pages, a doc heading by `#anchor`, the address keeps the kind's own key afterwards, a
page that is not there says so, and "Copy link" gives such an address.

Run with `pnpm dev` up: python3 e2e/page_links.py. Reads the tracked samples and changes nothing."""
import os, asyncio
from urllib.parse import urlparse, parse_qs
from playwright.async_api import async_playwright
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
check, results = checker()

def query(url):
    return parse_qs(urlparse(url).query)

async def settle(pg, pred, timeout=8.0):
    for _ in range(int(timeout * 10)):
        if await pg.evaluate(pred):
            return True
        await pg.wait_for_timeout(100)
    return False

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 900})
        await ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))

        # slides: the third slide, then the address keeps `s` and drops `at`
        await pg.goto(f'{BASE}/?p=tingly-design-intro-slides&at=slides/team.html')
        ok = await settle(pg, "document.querySelector('.thumb.on')?.dataset.slide === 'team'")
        check('slides: the link opens at that slide', ok)
        ok = await settle(pg, "!new URL(location.href).searchParams.has('at')")
        check('…and the address keeps the deck\'s own key instead of `at`', ok and query(pg.url).get('s') == ['team'], pg.url)

        # slides: Copy link on another slide's menu
        await pg.locator('.thumb[data-slide="box"]').click(button='right')
        await pg.get_by_role('menuitem', name='Copy link').click()
        clip = await pg.evaluate('navigator.clipboard.readText()')
        check('slides: Copy link gives the page address', clip.endswith('?p=tingly-design-intro-slides&at=slides%2Fbox.html'), clip)

        # docs: a tab and a heading in it
        await pg.goto(f'{BASE}/?p=tingly-design-guide-doc&at=tabs/workflow.md#model-settings')
        ok = await settle(pg, "new URL(location.href).searchParams.get('t') === 'workflow' && !new URL(location.href).searchParams.has('at') && !location.hash")
        check('docs: the link opens the tab', ok, pg.url)
        ok = await settle(pg, """(() => { const h = [...document.querySelectorAll('.ProseMirror h2')].find(x => x.textContent.trim() === 'Model settings');
            if (!h) return false; const r = h.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()""")
        check('…and scrolls to the heading the anchor names', ok)

        # canvas: an artboard in view
        await pg.goto(f'{BASE}/?p=tingly-box-console-canvas&at=Flow.dc.html')
        ok = await settle(pg, """(() => { const el = document.querySelector('[data-board="Flow.dc.html"]'); if (!el) return false;
            const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            return !new URL(location.href).searchParams.has('at') && cx > 200 && cx < innerWidth - 200 && cy > 100 && cy < innerHeight - 100; })()""")
        check('canvas: the link brings that artboard into the middle of the view', ok)

        # motion: the playhead moves to the scene
        await pg.goto(f'{BASE}/?p=tingly-design-motion&at=scenes/edit.html')
        ok = await settle(pg, "document.querySelector('.mscene.on')?.dataset.sceneId === 'edit'", timeout=12)
        check('motion: the link moves to that scene', ok)

        # dashboard: a data source opens in Sources
        await pg.goto(f'{BASE}/?p=tingly-box-usage-dashboard&at=datasets/team.json')
        ok = await settle(pg, "!new URL(location.href).searchParams.has('at') && !!document.querySelector('.dash-sources, [data-pane=\"sources\"]')", timeout=10)
        check('dashboard: the link opens the data source', ok)

        # a page that is gone says so and opens at the start
        await pg.goto(f'{BASE}/?p=tingly-design-intro-slides&at=slides/nope.html')
        ok = await settle(pg, "[...document.querySelectorAll('.toast, [role=status], [role=alert]')].some(t => t.textContent.includes('slides/nope.html'))", timeout=6)
        check('a page that is not there says so', ok)

        check('no page errors', not errors, errors[:3])
        await b.close()

    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} checks passed')
    if bad:
        raise SystemExit(1)

asyncio.run(main())
