"""The editor's built-in agent over the Go backend, in a real browser (.design/go-agent.md).

The Go handler runs with the scripted runner (td-server -fake-agent, go/agentfake): no model is called.
A request typed in the editor's bar streams back, the agent's write shows in the open doc, the turn is in
the conversation column, and after a reload the column still holds it and the next request continues the
same Claude Code session. Run from the repository root after building the sandbox:
  python3 -I apps/editor/test/backend_agent.py [screenshot-dir]
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from backend import ROOT, port, service  # noqa: E402

PROJECT = 'guide'


def get(base, path):
    with urlopen(f'{base}/api/projects/{PROJECT}/{path}') as r:
        return json.load(r)


def main(shots=None):
    with ExitStack() as stack, sync_playwright() as pw:
        work = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        projects = work / 'projects'
        shutil.copytree(ROOT / 'projects/tingly-design-guide-doc', projects / PROJECT, ignore=shutil.ignore_patterns('.*', 'renders'))
        shutil.copytree(ROOT / 'projects/tingly-design-intro-slides', projects / 'deck', ignore=shutil.ignore_patterns('.*', 'renders'))
        api, ui = port(), port()
        base = f'http://127.0.0.1:{ui}'
        subprocess.run(['go', 'build', '-C', 'go', '-o', work / 'server', './cmd/td-server'], cwd=ROOT, check=True)
        stack.enter_context(service([work / 'server', '-addr', f'127.0.0.1:{api}', '-fake-agent'], ROOT,
                                    f'http://127.0.0.1:{api}/api/health', DC_PROJECTS=str(projects)))
        stack.enter_context(service(['node_modules/.bin/vite', '--host', '127.0.0.1', '--strictPort'],
                                    ROOT / 'apps/editor', base, PORT=str(ui), DC_SERVER_PORT=str(api)))
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={'width': 1400, 'height': 900})
        page.set_default_timeout(20000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('response', lambda r: errors.append((r.status, r.url)) if '/api/' in r.url and r.status >= 400 else None)
        page.route('**/sandbox/*', lambda route: route.fulfill(path=ROOT / 'packages/sandbox/dist' / Path(route.request.url).name))

        health = page.request.get(base + '/api/health').json()
        assert health['backendCapabilities']['agent'] is True and health['claudeCli'] is True, health

        page.goto(f'{base}/?p={PROJECT}&lang=en&theme=light')
        doc = page.locator('.ProseMirror').first
        expect(doc).to_be_visible()
        # what the editor hears on the project's stream, beside its own handling of it
        page.evaluate("""async (p) => {
          window.observed = [];
          const {api} = await import('/src/api.ts');
          await new Promise(resolve => api.events(p, e => observed.push(e), s => s === 'open' && resolve()));
        }""", PROJECT)
        bar = page.locator('textarea[placeholder*="Claude Code"]').first
        bar.fill('EDIT tabs/overview.md')
        bar.press('Enter')
        page.wait_for_function("observed.some(e => e.type === 'delegate' && e.state === 'done')")
        events = page.evaluate("observed.filter(e => e.type === 'delegate').map(e => e.state + (e.step || e.entry?.step ? ':step' : '') + (e.stream ? ':stream' : '') + (e.session ? ':session' : ''))")
        print(events, flush=True)
        assert events[0] == 'start' and events[-1] == 'done', events
        assert 'progress:session' in events and 'progress:step' in events and 'progress:stream' in events, events
        # the agent's write reaches the open doc, credited to Claude
        expect(doc).to_contain_text('Written by the fake agent.')
        page.wait_for_function("observed.some(e => e.type === 'journal' && e.entry.actor === 'claude' && e.entry.file === 'tabs/overview.md')")
        expect(page.locator('.runfeed')).to_contain_text('Claude Code', timeout=15000)

        chat = page.locator('[data-pane=chat]')
        if not page.locator('.chat-pane').count():
            chat.click()
        turn = page.locator('.chat-pane .turn').last
        expect(turn).to_contain_text('EDIT tabs/overview.md')
        expect(turn).to_contain_text('Fake answer')
        if shots:
            page.screenshot(path=Path(shots) / 'go-agent-turn.png', animations='disabled')

        session = get(base, 'conversation')['session']
        page.reload()
        expect(page.locator('.ProseMirror').first).to_contain_text('Written by the fake agent.')
        if not page.locator('.chat-pane').count():
            page.locator('[data-pane=chat]').click()
        expect(page.locator('.chat-pane .turn')).to_have_count(1)
        expect(page.locator('.chat-pane .turn').last).to_contain_text('Fake answer')
        box = page.locator('.chat-composer textarea:not([aria-hidden])')
        box.fill('Thanks, shorter please')
        box.press('Enter')
        expect(page.locator('.chat-pane .turn')).to_have_count(2)
        expect(page.locator('.chat-pane .turn').last).to_contain_text('Fake answer')
        turns = get(base, 'transcript')
        assert [t['continued'] for t in turns] == [False, True], turns
        assert get(base, 'conversation')['session'] == session
        if shots:
            page.screenshot(path=Path(shots) / 'go-agent-continued.png', animations='disabled')

        # references (.design/folder-groups.md): the request bar's chip saves another project by name, and a run reads it
        assert health['backendCapabilities'].get('references') is True, health
        page.locator('.refchip').first.click()
        dialog = page.locator('.refsdlg')
        dialog.get_by_label('Add Tingly Design Intro Slides').click()
        expect(dialog.get_by_label('Stop consulting Tingly Design Intro Slides')).to_be_checked()
        refs = get(base, 'references')['references']
        assert [(r['name'], r['state'], r['kind']) for r in refs] == [('deck', 'project', 'slides')] and 'abs' not in refs[0], refs
        saved = json.loads((projects / PROJECT / '.references.json').read_text())
        assert saved['paths'] == [str((projects / 'deck').resolve())], saved
        dialog.get_by_role('button', name='Done').click()
        expect(page.locator('.refchip').first).to_contain_text('References 1')
        expect(page.locator('.toast.error')).to_have_count(0)
        assert not errors, errors
        browser.close()
        print('ok: stream, agent write, conversation column, reload and continue, references', flush=True)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else None)
