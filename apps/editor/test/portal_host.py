"""SDK_PORTAL_SERVER=<base url of a running server, ending /design> python3 -I apps/editor/test/portal_host.py <dir with portal-host.js>
Drives the installed tarball's react/portal blocks in a plain React host (no editor, no styles.css) against a real backend."""
import base64
import io
import zipfile
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

url, dist = sys.argv[1].rstrip('/'), Path(sys.argv[2])
pptx = Path(sys.argv[3]) if len(sys.argv) > 3 else None
GO = False  # set below from /api/health: only the Go server honours the host's project name on import
origin = re.match(r'https?://[^/]+', url).group(0)
HTML = '''<!doctype html><html lang="en"><style>
button{font-size:25px;border:3px solid rgb(1,2,3)} body{font-family:Georgia;background:rgb(250,250,240)} h1{color:rgb(9,9,9)}
</style><body><div id="slot"></div><script type="module" src="/portal-host.js"></script>'''


def serve(page):
    page.route(origin + '/host', lambda r: r.fulfill(content_type='text/html', body=HTML))
    page.route(re.compile(re.escape(origin) + r'/[\w.-]+\.js$'), lambda r: r.fulfill(path=str(dist / r.request.url.rsplit('/', 1)[1]), content_type='text/javascript'))


def boot(page, **config):
    page.goto(origin + '/host')
    page.wait_for_function('typeof window.boot === "function"')
    page.evaluate('c => boot(c)', dict(locale='en', view='list', previews='hover', grants='server') | config)
    page.wait_for_selector('#list')


def seed(page):
    return page.evaluate('''async () => {
      const made = [];
      for (const [kind, title] of [['slides', 'Quarterly deck'], ['docs', ''], ['design', 'Board']]) {
        const name = crypto.randomUUID();
        await client.createProject(name, title, kind);
        made.push(name);
      }
      return made;
    }''')


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport=dict(width=390, height=844), has_touch=True)
    errors = []
    page.on('pageerror', lambda e: (errors.append(str(e)), print('pageerror', e)))
    page.set_default_timeout(8000)
    serve(page)
    boot(page)
    GO = page.evaluate('client.health().then(h => h.version === "go-dev")')
    names = seed(page)
    page.evaluate('reload()')
    rows = page.locator('#list [data-project]')
    expect(rows.first).to_be_visible()
    # UUID names never reach the screen; an empty title reads as Untitled
    text = page.locator('#list').inner_text()
    assert not any(n in text for n in names), text
    assert 'Untitled' in text and 'Quarterly deck' in text
    expect(page.locator('[data-project="%s"]' % names[1])).to_contain_text('Untitled')
    # the host's own styles survive, and the portal's tokens apply inside it only
    expect(page.locator('#host')).to_have_css('font-size', '25px')
    expect(page.locator('#host')).to_have_css('border-top-width', '3px')
    assert page.evaluate('getComputedStyle(document.body).fontFamily').startswith('Georgia')
    expect(page.locator('h1')).to_have_css('color', 'rgb(9, 9, 9)')
    assert page.evaluate('document.querySelectorAll("style[data-td-portal]").length') == 1
    assert page.evaluate('[...document.styleSheets].every(s => !s.ownerNode.dataset.tdPortal || [...s.cssRules].every(r => r.selectorText === undefined || r.selectorText.includes("tdp")))')
    # phone: the ⋯ button is always there and at least 44px, the menu stays inside the screen
    more = page.locator('[data-more="%s"]' % names[0])
    box = more.bounding_box()
    assert box['width'] >= 44 and box['height'] >= 44, box
    more.click()
    menu = page.locator('.tdp-pop')
    expect(menu).to_be_visible()
    m = menu.bounding_box()
    assert m['x'] >= 0 and m['y'] >= 0 and m['x'] + m['width'] <= 390 and m['y'] + m['height'] <= 844, m
    assert page.evaluate('getComputedStyle(document.querySelector(".tdp-pop")).zIndex') == '2500'
    # rename: title only, the name stays; reported exactly once
    menu.get_by_role('menuitem', name='Rename').click()
    field = page.locator('.tdp-pop input')
    field.fill('Renamed deck')
    field.press('Enter')
    expect(page.locator('[data-project="%s"]' % names[0])).to_contain_text('Renamed deck')
    log = page.evaluate('log')
    assert [e for e in log if e.get('type') == 'renamed'] == [dict(type='renamed', name=names[0], title='Renamed deck')], log
    # duplicate with the host's own UUID, then trash and restore; each reported once with the real name
    page.locator('[data-more="%s"]' % names[0]).click()
    page.get_by_role('menuitem', name='Duplicate').click()
    page.wait_for_function('log.some(e => e.type === "duplicated")')
    dup = [e for e in page.evaluate('log') if e.get('type') == 'duplicated']
    assert len(dup) == 1 and dup[0]['source'] == names[0] and re.fullmatch(r'[0-9a-f-]{36}', dup[0]['name']), dup
    page.locator('[data-more="%s"]' % names[1]).click()
    page.get_by_role('menuitem', name='Move to trash').click()
    page.wait_for_function('log.some(e => e.type === "trashed")')
    expect(page.locator('[data-trashed="%s"]' % names[1])).to_be_visible()
    page.get_by_role('button', name=re.compile('^Restore')).click()
    page.wait_for_function('log.some(e => e.type === "restored")')
    assert len([e for e in page.evaluate('log') if e.get('type') == 'restored']) == 1
    # the host's own entry in the ⋯ menu, after the built-in ones
    page.locator('[data-more="%s"]' % names[2]).click()
    items = page.locator('.tdp-pop [role=menuitem]').all_inner_texts()
    # host entries come before the destructive one, which stays last
    assert items[-2:] == ['Download ZIP', 'Move to trash'] and len(items) >= 3, items
    page.get_by_role('menuitem', name='Download ZIP').click()
    assert {'extra': 'zip', 'name': names[2]} in page.evaluate('log')
    # a tap that opens and closes the menu leaves no lit button behind (touch has no hover)
    page.locator('[data-more="%s"]' % names[2]).tap()
    expect(page.locator('.tdp-pop')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('.tdp-pop')).to_have_count(0)
    assert page.locator('[data-more="%s"]' % names[2]).evaluate('e => getComputedStyle(e).backgroundColor') == 'rgba(0, 0, 0, 0)'
    # six ways to start
    assert page.locator('#new [data-new]').count() == 6
    page.locator('#new [data-new=motion]').click()
    assert {'create': 'motion'} in page.evaluate('log')
    # compact chips: icon and name only, two rows at most on a phone
    boot(page, newVariant='chips')
    chips = page.locator('#new [data-new]')
    assert chips.count() == 6 and page.locator('#new .tdp-sub').count() == 0
    assert page.locator('#new').bounding_box()['height'] < 230, page.locator('#new').bounding_box()
    boot(page)
    # no grants, no menu and no creating
    boot(page, grants='none')
    expect(page.locator('#list [data-project]').first).to_be_visible()
    assert page.locator('#new [data-new]').count() == 0
    # only the host's own entry is left in the ⋯ menu: rename, copy and trash need grants
    page.locator('.tdp-more').first.click()
    assert page.locator('.tdp-pop [role=menuitem]').all_inner_texts() == ['Download ZIP']
    page.keyboard.press('Escape')
    assert json.loads(page.locator('#can').inner_text()) == dict(exportZip=False, exportFull=False, exportClaudeDesign=False, importClaudeDesign=False, **{'import': False})
    # Russian
    boot(page, locale='ru')
    expect(page.locator('#new')).to_have_count(1)
    print('gates:', page.evaluate('JSON.stringify(archive.can)'))
    boot(page, locale='ru', view='grid')
    assert 'Новый' in page.locator('#new').inner_text() or page.locator('#new [data-new]').count() == 0
    # a Claude Design package: turned away before upload where the server cannot take it, left to the server otherwise
    claude = io.BytesIO()
    with zipfile.ZipFile(claude, 'w') as z:
        z.writestr('project/deck.json', '{"order":["cover"],"cover":"cover"}')
        z.writestr('project/slides/cover.html', '<section><h1>From a package</h1></section>')
    posts = []
    page.on('request', lambda r: r.method == 'POST' and '/api/archive' in r.url and posts.append(r.url))
    r = page.evaluate('''async (b64) => {
      const file = new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'package.zip');
      try { await archive.importFile(file); return { ok: true }; } catch (e) { return { name: e.name, key: e.key, status: e.status }; }
    }''', base64.b64encode(claude.getvalue()).decode())
    can_claude = page.evaluate('archive.can.importClaudeDesign')
    if GO:
        assert not can_claude and r.get('name') == 'ArchiveError' and r.get('key') == 'claudeDesignUnsupported' and not r.get('status') and not posts, (r, posts)
    else:
        assert can_claude and posts, (can_claude, posts)
    # the saved file is named by the title when the host gives one, or by its own choice
    names_out = page.evaluate('''async (name) => [
      (await archive.exportZip(name, { title: 'Quarterly: plan/2026' })).filename,
      (await archive.exportZip(name, { filename: 'mine' })).filename,
      (await archive.exportZip(name)).filename,
    ]''', names[0])
    assert names_out == ['Quarterly- plan-2026-files.zip', 'mine.zip', names[0] + '-files.zip'], names_out
    # the archive helper: a ZIP out and back in under the host's own UUID, gates that are off refuse
    boot(page)
    r = page.evaluate('''async (name) => {
      const { blob, filename } = await archive.exportZip(name);
      const imported = await archive.importFile(new File([blob], filename));
      let full = 'allowed';
      try { await archive.exportZip(name, { full: true }); } catch (e) { full = e.name; }
      return { filename, name: imported.name, source: imported.source, notes: imported.notes, full, canFull: archive.can.exportFull };
    }''', names[0])
    assert r['filename'] == names[0] + '-files.zip' and r['name'] != names[0] and (not GO or re.fullmatch(r'[0-9a-f-]{36}', r['name'])) and r['source'] == 'zip' and isinstance(r['notes'], list), r
    assert (r['full'] == 'allowed') == r['canFull'], r
    print('archive:', r)
    # a Claude Design package out: the Go server advertises `claudeDesign` without render `export`; this host's map for
    # the Node server (which advertises nothing) names neither, so it stays off there as before
    can_cd = page.evaluate('archive.can.exportClaudeDesign')
    assert can_cd == GO, can_cd
    if GO:
        cd = page.evaluate('''async (name) => {
          const { blob, filename, notes } = await archive.exportClaudeDesign(name, { title: 'Quarterly deck' });
          return { filename, size: blob.size, head: Array.from(new Uint8Array(await blob.slice(0, 2).arrayBuffer())), notes: Array.isArray(notes) };
        }''', names[0])
        assert cd['filename'] == 'Quarterly deck-claude-design.zip' and cd['size'] > 100 and cd['head'] == [0x50, 0x4b] and cd['notes'], cd
        print('claude design:', cd)
    # PowerPoint: converted in the browser, then imported as a project, whatever the server's own PowerPoint support
    if pptx:
        r = page.evaluate('''async ([b64, name]) => {
          const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
          const imported = await archive.importFile(new File([bytes], name));
          const files = Object.keys((await client.files(imported.name)).files);
          return { name: imported.name, source: imported.source, slides: imported.pptx?.slides.length, kinds: files.filter(f => f.startsWith('slides/')).length, deck: files.includes('deck.json') };
        }''', [base64.b64encode(pptx.read_bytes()).decode(), pptx.name])
        assert r['source'] == 'pptx' and r['deck'] and r['slides'] and r['kinds'] == r['slides'], r
        assert re.fullmatch(r'[0-9a-f-]{36}', r['name']) or not GO, r
        print('pptx:', r)
        refused = page.evaluate('''async () => { try { await archive.importFile(new File([new Uint8Array([80, 75, 3, 4, 0, 0])], 'broken.pptx')); return 'imported'; } catch (e) { return [e.name, e.key]; } }''')
        assert refused == ['ArchiveError', 'pptxRefused'], refused
    # previews: a partial card is drawn from the project's files
    boot(page, previews='visible')
    expect(page.locator('[data-preview]').first).to_be_visible()
    page.wait_for_function('[...document.querySelectorAll("[data-preview]")].every(e => e.innerText.trim() !== "no preview")')
    print('previews:', page.evaluate('[...document.querySelectorAll("[data-preview]")].map(e => [e.dataset.preview.slice(0, 4), e.dataset.complete, e.innerText.trim() || "drawn"])'))
    assert not errors, errors
    print('Portal blocks in a plain React host passed against', url)
    browser.close()
