"""A motion piece's soundtrack score (.design/music-score.md): the Sound lane draws a
score clip only while the feature is on (`?score=1`, or the server's experimental.score),
the clip is as long as the score, the sound plays, and the exported video carries it.
With `?score=0` the same piece looks as it did before: the clip is an invalid sound.
Run with the server started with DC_EXPERIMENTAL=score (the suite runner passes it on):
DC_EXPERIMENTAL=score python3 e2e/motion_score.py (DC_CHROME=/path to use another browser).
A server without the sound bank (the runner's DC_SCORE_BANK=<empty folder>, so health says
addons.scoreBank missing; .design/optional-features.md) runs the same piece the other way: the clip
and the score panel say what to install, and the exported video goes out without the score, saying so."""
import asyncio, json, os, re, shutil, subprocess
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJ = os.path.join(REPO, 'projects/zz-motion-score')

check, results = checker()

SCORE = {
    'v': 1, 'synth': 1, 'title': 'e2e', 'bpm': 120, 'key': 'A minor',
    'sections': [{'name': 'intro', 'bars': 2, 'energy': 0.4}, {'name': 'drop', 'bars': 2, 'energy': 1}],
    'parts': [
        {'id': 'pad', 'inst': 'pad.warm', 'chords': 'i VI III VII', 'voicing': 'open'},
        {'id': 'bass', 'inst': 'bass.sub', 'follow': 'pad', 'in': ['drop']},
        {'id': 'drums', 'inst': 'drums.808', 'in': ['drop'], 'pattern': {'kick': 'x...x...x...x...', 'hat': 'x.x.x.x.x.x.x.x.'}},
    ],
}


def make_project():
    shutil.rmtree(PROJ, ignore_errors=True)
    os.makedirs(PROJ + '/scenes')
    os.makedirs(PROJ + '/scores')
    json.dump(
        {'v': 1, 'title': 'zz-motion-score', 'formats': {'wide': {'size': [1280, 720]}}, 'fps': 30, 'order': ['title'],
         'audio': [{'src': 'scores/theme.score.json', 'start': 0}], 'faces': {}},
        open(PROJ + '/motion.json', 'w'),
    )
    json.dump(SCORE, open(PROJ + '/scores/theme.score.json', 'w'))
    open(PROJ + '/scenes/title.html', 'w').write(
        '<section id="title" data-duration="8s" style="background:#14161c;color:#f4f1ea;font-family:Arial,sans-serif;padding:96px;display:flex;flex-direction:column;justify-content:center"><h1 data-in="rise 500ms" style="font-size:96px;font-weight:800">Score</h1></section>'
    )


def probe(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', path], capture_output=True, text=True).stdout
    return json.loads(out or '{}')


def level(path, a, b):
    out = subprocess.run(['ffmpeg', '-hide_banner', '-ss', str(a), '-t', str(b - a), '-i', path, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.search(r'mean_volume: (-?[\d.]+|-inf) dB', out)
    return -99.0 if not m or m.group(1) == '-inf' else float(m.group(1))


async def without_bank(pg, errs):
    """Scores on, no sound bank on this server: nothing breaks, and each place says what to install."""
    await pg.goto(BASE + '/?p=zz-motion-score&score=1')
    await expect(pg.locator('.dashtitle')).to_have_text('zz-motion-score')
    await expect(pg.locator('.msoundtag')).to_have_text('score', timeout=8000)
    check('no bank: the lane still tags the score', await pg.locator('.msoundtag').count() == 1)
    await expect(pg.locator('.msoundclip.missing')).to_have_count(1, timeout=30000)
    title = await pg.locator('.msoundclip').get_attribute('title') or ''
    check('no bank: the clip says there is no sound bank and where one comes from', 'no sound bank' in title and '--with-score-bank' in title and 'tools.scoreBank' in title, title)
    await pg.locator('.msoundclip').click()
    await expect(pg.locator('.scorepanel .scorebank')).to_be_visible()
    check('no bank: the score panel says so too', '--with-score-bank' in await pg.locator('.scorepanel .scorebank').inner_text())
    check('no bank: the score is still summed up (the notes are not the bank\'s)', '120 bpm' in await pg.locator('.scorepanel .hint').nth(1).inner_text())
    await pg.screenshot(path=OUT + 'motion-score-no-bank.png')
    await pg.locator('button[aria-label="Import / Export"]').click()
    await pg.get_by_role('menuitem', name='Video…').click()
    dlg = pg.get_by_role('dialog', name='Export video')
    async with pg.expect_download(timeout=180000) as dls:
        await dlg.get_by_role('button', name='Export', exact=True).click()
    ds = await dls.value
    path = OUT + 'no-bank-' + ds.suggested_filename
    await ds.save_as(path)
    check('no bank: the video is still made', os.path.getsize(path) > 1000)
    await expect(pg.get_by_text('The soundtrack score was left out')).to_be_visible(timeout=10000)
    check('no bank: the export says the score was left out', True)
    if any(s.get('codec_type') == 'audio' for s in probe(path).get('streams', [])):
        check('no bank: …and nothing of it is in the mix', level(path, 4, 7) < -60, level(path, 4, 7))
    # the bank route answers 404 with what to install; the editor asked for it, which is not a page error
    check('no page errors', not [e for e in errs if 'score-bank' not in e], '\n'.join(errs[:5]))


async def main():
    os.makedirs(OUT, exist_ok=True)
    make_project()
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text and 'Failed to load resource' not in m.text and errs.append(m.text))

        # --- off (this browser says so): the piece is as it was; a score is not a sound ------------------
        await pg.goto(BASE + '/?p=zz-motion-score&score=0')
        await expect(pg.locator('.dashtitle')).to_have_text('zz-motion-score')
        await expect(pg.locator('.msoundclip')).to_have_count(1)
        check('off: the clip carries no score tag', await pg.locator('.msoundtag').count() == 0)
        await pg.locator('.msoundclip').click()
        await expect(pg.locator('input[aria-label="Start"]')).to_be_visible()
        check('off: the inspector shows no score panel', await pg.locator('.scorepanel').count() == 0)
        await pg.locator('button[aria-label="Problems"]').click()
        await expect(pg.locator('.missues')).to_contain_text('is not a path like audio/music.mp3', timeout=8000)
        check('off: the score is named as a path that is not a sound', True)

        health = await (await pg.request.get(BASE + '/api/health')).json()
        no_bank = (health.get('addons') or {}).get('scoreBank') == 'missing'
        if no_bank:
            await without_bank(pg, errs)
            await b.close()
            return

        # --- on: the clip is a score, as long as the score ------------------------------------------------
        await pg.goto(BASE + '/?p=zz-motion-score&score=1')
        await expect(pg.locator('.dashtitle')).to_have_text('zz-motion-score')
        await expect(pg.locator('.msoundtag')).to_have_text('score', timeout=8000)
        check('on: the lane tags the score', await pg.locator('.msoundtag').count() == 1)
        await expect(pg.locator('.msoundlen')).to_have_text('8.0s', timeout=30000)
        check('on: the clip is as long as the score (4 bars at 120 bpm = 8 s)', True)
        check('on: the score is not reported missing or invalid', await pg.locator('.msoundclip.missing').count() == 0)

        # --- the inspector: the score in a few words, a part can be switched off --------------------------
        await pg.locator('.msoundclip').click()
        await expect(pg.locator('.scorepanel')).to_be_visible()
        check('on: the panel sums the score up', '120 bpm' in await pg.locator('.scorepanel .hint').first.inner_text() and '4 bars' in await pg.locator('.scorepanel .hint').first.inner_text(), await pg.locator('.scorepanel .hint').first.inner_text())
        check('on: a row per part', await pg.locator('.scorepanel .scorepart').count() == 3)
        await pg.get_by_label('Play drums').uncheck()
        await pg.wait_for_timeout(700)
        check('on: switching a part off writes mute into the score', json.load(open(PROJ + '/scores/theme.score.json'))['parts'][2].get('mute') is True)
        await pg.get_by_label('Play drums').check()
        await pg.wait_for_timeout(700)
        check('on: switching it back removes the mute', 'mute' not in json.load(open(PROJ + '/scores/theme.score.json'))['parts'][2])

        await pg.screenshot(path=OUT + 'motion-score.png')

        # --- an error in the score is named with its field -------------------------------------------------
        bad = dict(SCORE, parts=[dict(SCORE['parts'][0], chords='i ZZ')] + SCORE['parts'][1:])
        json.dump(bad, open(PROJ + '/scores/theme.score.json', 'w'))
        await pg.wait_for_timeout(1500)
        await pg.locator('button[aria-label="Problems"]').click()
        await expect(pg.locator('.missues')).to_contain_text('parts[0].chords', timeout=8000)
        check('on: a wrong chord is named with its field', True)
        json.dump(SCORE, open(PROJ + '/scores/theme.score.json', 'w'))
        await pg.wait_for_timeout(1500)

        # --- play, then export: the sound is in the file ---------------------------------------------------
        await pg.wait_for_timeout(1500)
        await pg.locator('.mbar .mplay').click()
        await expect(pg.locator('.mbar .mplay')).to_have_attribute('aria-label', 'Pause', timeout=5000)
        await pg.wait_for_timeout(900)
        check('on: playing advances the timeline', await pg.locator('.mtime b').inner_text() != '0.0')
        await pg.locator('.mbar .mplay').click()
        await pg.locator('button[aria-label="Import / Export"]').click()
        await pg.get_by_role('menuitem', name='Video…').click()
        dlg = pg.get_by_role('dialog', name='Export video')
        async with pg.expect_download(timeout=180000) as dls:
            await dlg.get_by_role('button', name='Export', exact=True).click()
        ds = await dls.value
        path = OUT + ds.suggested_filename
        await ds.save_as(path)
        if any(s.get('codec_type') == 'audio' for s in probe(path).get('streams', [])):
            check('on: the exported video carries an audio track', True)
            check('on: …and the score is in the mix', level(path, 4, 7) > -50, level(path, 4, 7))
        else:
            print('SKIP the audio stream: this browser cannot write an audio track (no AudioEncoder)')

        check('no page errors', not errs, '\n'.join(errs[:5]))
        await b.close()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    if failed:
        raise SystemExit(1)


try:
    asyncio.run(main())
finally:
    shutil.rmtree(PROJ, ignore_errors=True)
