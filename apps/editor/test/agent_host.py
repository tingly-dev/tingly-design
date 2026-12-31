"""A host takes over the agent's conversation (.design/agent-host-integration.md §6.5): `DesignProvider`'s
`agent.session` answers every call the editor's request bar, run card, conversation column and request cards
make, its `subscribe` brings the run's events, and `agent.slots` draws parts of that UI. The Design server is
never asked to run an agent or for a transcript.

Run with the same Vite URL and sandbox build as host.py: python3 -I apps/editor/test/agent_host.py <vite url>
"""
import json
import sys
import time
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[3]
AGENT_PATHS = ('/delegate', '/transcript', '/conversation', '/agent/')
with sync_playwright() as pw:
    page = pw.chromium.launch().new_page(viewport={'width': 1440, 'height': 900})
    errors, asked = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type in ('error', 'warning') and print('console:', m.text[:600]))
    page.route('**/static/sandbox/runtime.js', lambda r: r.fulfill(path=root / 'packages/sandbox/dist/runtime.js'))

    def service(route):
        path = route.request.url.split('/service/api/')[1]
        asked.append(path)
        if path == 'health':
            # no agent on the server: the host's session is the only one
            return route.fulfill(json={'ok': True, 'backendCapabilities': {'write': True}})
        if path.endswith('/files'):
            name = path.split('/')[1]
            canvas = dict(v=3, pages=[], order=['A.dc.html'], boards={'A.dc.html': dict(x=0, y=0, w=480, h=320)})
            files = {'canvas.json': json.dumps(canvas), 'A.dc.html': f'<x-dc><p>{name}</p></x-dc>'}
            return route.fulfill(json={'files': {k: {'version': '1', 'content': v} for k, v in files.items()}})
        route.abort()

    page.route('**/service/api/**', service)
    page.goto(sys.argv[1] + '/test/host.html')
    page.wait_for_function('!!window.mountAgent')
    text = page.frame_locator('[data-board] iframe').locator('p')
    calls = lambda: page.evaluate('agentCalls')
    emit = lambda e: page.evaluate('e => agentEmit(e)', e)
    now = lambda: int(time.time() * 1000)
    iso = lambda: time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime())
    def start(prompt):
        emit({'type': 'delegate', 'id': 'h1', 'state': 'start', 'text': prompt, 'source': 'editor', 'at': now()})
        emit({'type': 'delegate', 'id': 'h1', 'state': 'progress', 'entry': {'role': 'user', 'content': prompt, 'id': 'turn:h1', 'timestamp': iso()}})
    def chat():
        if not page.locator('.chat-body').count(): page.locator('[data-pane=chat]').click()
        expect(page.locator('.chat-body')).to_be_visible(timeout=5000)

    # 1. the editor's own UI over the host's session
    page.evaluate("mountAgent('one')")
    expect(text).to_have_text('one', timeout=15000)
    page.wait_for_function("agentCalls.some(c => c[0] === 'subscribe')")
    assert {'conversation', 'transcript', 'subscribe'} <= {c[0] for c in calls()}, calls()
    box = page.locator('.prompt textarea:not([aria-hidden])')
    box.fill('Make it blue')
    box.press('Enter')
    page.wait_for_function("agentCalls.some(c => c[0] === 'delegate')")
    assert ['delegate', 'one', 'Make it blue'] in calls(), calls()
    # the host reports the run in the server's `delegate` shape: its record grows by `entry` (core's TranscriptEntry)
    start('Make it blue')
    feed = page.locator('.runfeed')
    expect(feed).to_be_visible(timeout=5000)
    emit({'type': 'delegate', 'id': 'h1', 'state': 'progress', 'entry': {'kind': 'approval_request', 'content': 'Bash', 'request_id': 'r1', 'payload': {'command': 'ls'}, 'request': {'id': 'r1', 'kind': 'approval', 'tool': 'Bash', 'input': {'command': 'ls'}}, 'timestamp': iso()}})
    card = feed.locator('.agent-request')
    expect(card).to_be_visible()
    card.get_by_role('button', name='Allow for this request').click()
    page.wait_for_function("agentCalls.some(c => c[0] === 'respond')")
    assert ['respond', 'h1', 'r1', {'allow': True, 'scope': 'run'}] in calls(), calls()
    emit({'type': 'delegate', 'id': 'h1', 'state': 'progress', 'entry': {'kind': 'approval_response', 'content': 'approved', 'request_id': 'r1', 'decision': {'id': 'r1', 'allow': True, 'scope': 'run', 'by': 'person'}, 'timestamp': iso()}})
    expect(card).to_have_count(0)
    emit({'type': 'delegate', 'id': 'h1', 'state': 'done', 'text': 'Blue now', 'at': now()})
    expect(feed).to_have_attribute('data-state', 'done', timeout=5000)
    # the conversation column reads the host's record
    chat()
    expect(page.locator('.turn').filter(has_text='Earlier request')).to_be_visible(timeout=5000)

    # 2. the host draws the record and the request card, and no run card
    # 2. the host draws the record, and no run card
    page.evaluate("window.firstCalls = agentCalls; mountAgent('two', ['Transcript', 'RunCard'])")
    expect(text).to_have_text('two', timeout=15000)
    assert page.evaluate("firstCalls.some(c => c[0] === 'unsubscribe')"), 'closing the project ends the subscription'
    page.wait_for_function("agentCalls.some(c => c[0] === 'subscribe')")
    chat()
    hosted = page.locator('.host-transcript')
    expect(hosted).to_contain_text('Earlier request', timeout=5000)
    hosted.get_by_role('button', name='host send').click()
    page.wait_for_function("agentCalls.some(c => c[0] === 'delegate')")
    assert ['delegate', 'two', 'From the host chat'] in calls(), calls()
    start('From the host chat')
    emit({'type': 'delegate', 'id': 'h1', 'state': 'progress', 'entry': {'kind': 'approval_request', 'content': 'WebFetch', 'request_id': 'r2', 'request': {'id': 'r2', 'kind': 'approval', 'tool': 'WebFetch'}, 'timestamp': iso()}})
    expect(hosted).to_contain_text('From the host chat')
    expect(page.locator('.host-pending')).to_have_text('1')
    expect(page.locator('.runfeed')).to_have_count(0)

    # 3. the host draws the request card; it answers through the same session
    page.evaluate("mountAgent('three', ['RequestCard'])")
    expect(text).to_have_text('three', timeout=15000)
    page.wait_for_function("agentCalls.some(c => c[0] === 'subscribe')")
    box.fill('Fetch it')
    box.press('Enter')
    page.wait_for_function("agentCalls.some(c => c[0] === 'delegate')")
    start('Fetch it')
    emit({'type': 'delegate', 'id': 'h1', 'state': 'progress', 'entry': {'kind': 'approval_request', 'content': 'WebFetch', 'request_id': 'r3', 'request': {'id': 'r3', 'kind': 'approval', 'tool': 'WebFetch'}, 'timestamp': iso()}})
    own = page.locator('.host-request').first  # the run card, or the conversation when its column is open
    expect(own).to_contain_text('WebFetch', timeout=5000)
    expect(page.locator('.agent-request')).to_have_count(0)
    own.get_by_role('button', name='host allow').click()
    page.wait_for_function("agentCalls.some(c => c[0] === 'respond')")
    assert ['respond', 'h1', 'r3', {'allow': True}] in calls(), calls()

    # 4. the request bar draws only registered controls: the host adds a chip and a key, and leaves out the dock and references
    page.evaluate("mountAgent('four', [], true)")
    expect(text).to_have_text('four', timeout=15000)
    page.wait_for_function("agentCalls.some(c => c[0] === 'subscribe')")
    bar = page.locator('.prompt, .chat-composer').first
    expect(bar.locator('.host-model')).to_have_text('model · design')
    expect(bar.locator('.dock')).to_have_count(0)
    box.fill('')
    box.press('ArrowUp')
    expect(box).to_have_value('Recalled request')
    box.press('Enter')
    page.wait_for_function("agentCalls.some(c => c[0] === 'delegate')")
    assert ['delegate', 'four', 'Recalled request'] in calls(), calls()

    bad = [p for p in asked if any(a in p for a in AGENT_PATHS)]
    assert not bad, f'the server was asked about the agent: {bad}'
    assert not errors, errors
    print('agent_host: ok')
