"""Run with the same Vite URL and sandbox build as host.py; no server data needed."""
import json
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I leaves the script's folder out
from stable import shield

root = Path(__file__).resolve().parents[3]
with sync_playwright() as pw:
    page = pw.chromium.launch().new_page()
    shield(page, sys.argv[1])
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/static/sandbox/runtime.js', lambda r: r.fulfill(path=root / 'packages/sandbox/dist/runtime.js'))

    def service(route):
        path = route.request.url.split('/service/api/')[1]
        if path == 'health':
            return route.fulfill(json={'ok': True, 'backendCapabilities': {'write': True}})
        assert path.endswith('/files'), path
        name = path.split('/')[1]
        canvas = dict(v=3, pages=[], order=['A.dc.html'], boards={'A.dc.html': dict(x=0, y=0, w=480, h=320)})
        files = {'canvas.json': json.dumps(canvas), 'A.dc.html': f'<x-dc><p>{name}</p></x-dc>'}
        route.fulfill(json={'files': {k: {'version': '1', 'content': v} for k, v in files.items()}})

    page.route('**/service/api/**', service)
    page.goto(sys.argv[1] + '/test/host.html')
    page.wait_for_function('!!window.mount')
    page.evaluate('''async () => {
        const editor = await import('/src/components/ConfirmDialog.tsx');
        // Use the same module URL (including Vite's HMR timestamp) as the editor: read it from the editor's own import.
        // (Not from performance entries: the editor loads more modules than that buffer keeps.)
        const source = await (await fetch('/src/components/ConfirmDialog.tsx')).text();
        const [, kit] = source.match(/["']([^"']*editor-kit\/src\/components\/ConfirmDialog\.tsx[^"']*)["']/);
        const portal = await import(kit);
        window.answers = [];
        window.ask = (label, shared = false) => {
            (shared ? portal : editor).askConfirm(label).then(ok => answers.push([label, ok]));
        };
    }''')
    dialog = page.locator('.confirmdlg')
    text = page.frame_locator('[data-board] iframe').locator('p')

    def mount(name):
        page.evaluate('name => mount(name)', name)
        if name:
            expect(text).to_have_text(name, timeout=15000)
        else:
            expect(page.locator('[data-board]')).to_have_count(0)

    mount('one')
    page.evaluate("ask('A pending')")
    expect(dialog).to_be_visible()
    mount(None)
    after_close = page.evaluate('answers')
    mount('two')
    assert after_close == [['A pending', False]], (after_close, dialog.all_inner_texts())
    expect(dialog).to_have_count(0)
    page.evaluate("ask('B pending')")
    expect(dialog).to_be_visible()
    mount('one')
    expect(dialog).to_have_count(0)
    page.evaluate("ask('Keep')")
    expect(dialog).to_be_visible()
    mount('one')  # StrictMode host supplies a fresh navigation callback.
    dialog.locator('.danger').click()
    page.evaluate("ask('Cancel')")
    dialog.locator('.outline').click()
    page.evaluate("ask('Replaced'); ask('Portal', true)")
    expect(dialog).to_contain_text('Portal')
    mount('two')
    expect(dialog).to_contain_text('Portal')
    page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    assert page.evaluate('answers') == [['A pending', False], ['B pending', False], ['Keep', True],
                                        ['Cancel', False], ['Replaced', False], ['Portal', False]]
    assert not errors, errors
