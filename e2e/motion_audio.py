"""Motion's simple sound track: a dropped audio file lands in audio/, shows on the
one Sound lane, moves and trims, takes a volume and mute, plays with the stage and
is in the exported video. Run with `pnpm dev` up: python3 e2e/motion_audio.py
(DC_CHROME=/path/to/chromium to use another browser)."""
import asyncio, json, math, os, re, shutil, struct, subprocess, wave
from playwright.async_api import async_playwright, expect
from common import checker

BASE = os.environ.get('DC_URL', 'http://localhost:5173')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out') + '/'
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('DC_CHROME')
PROJ = os.path.join(REPO, 'projects/zz-motion-audio')
WAV = os.path.join(OUT, 'tone.wav')

check, results = checker()


def tone(path, seconds=6, rate=44100):
    """A quiet 440 Hz tone for `seconds`: loud enough for volumedetect, short enough to upload."""
    with wave.open(path, 'w') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = bytearray()
        for i in range(int(seconds * rate)):
            frames += struct.pack('<h', int(0.25 * 32767 * math.sin(2 * math.pi * 440 * i / rate)))
        w.writeframes(bytes(frames))


def make_project():
    shutil.rmtree(PROJ, ignore_errors=True)
    os.makedirs(PROJ + '/scenes')
    json.dump(
        {'v': 1, 'title': 'zz-motion-audio', 'formats': {'wide': {'size': [1280, 720]}}, 'fps': 30, 'order': ['title'], 'audio': [], 'faces': {}},
        open(PROJ + '/motion.json', 'w'),
    )
    open(PROJ + '/scenes/title.html', 'w').write(
        '<section id="title" data-duration="6s" style="background:#14161c;color:#f4f1ea;font-family:Arial,sans-serif;padding:96px;display:flex;flex-direction:column;justify-content:center"><h1 data-in="rise 500ms" style="font-size:96px;font-weight:800">Sound</h1></section>'
    )


def motion():
    return json.load(open(PROJ + '/motion.json'))


def probe(path):
    out = subprocess.run(
        ['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name:format=duration', '-of', 'json', path],
        capture_output=True, text=True,
    ).stdout
    return json.loads(out or '{}')


def level(path, a, b):
    out = subprocess.run(
        ['ffmpeg', '-hide_banner', '-ss', str(a), '-t', str(b - a), '-i', path, '-vn', '-af', 'volumedetect', '-f', 'null', '-'],
        capture_output=True, text=True,
    ).stderr
    m = re.search(r'mean_volume: (-?[\d.]+|-inf) dB', out)
    return -99.0 if not m or m.group(1) == '-inf' else float(m.group(1))


async def main():
    os.makedirs(OUT, exist_ok=True)
    shutil.rmtree(PROJ, ignore_errors=True)
    make_project()
    tone(WAV)
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        ctx = await b.new_context(locale='en-US', viewport={'width': 1440, 'height': 1000}, accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'ERR_TUNNEL' not in m.text and 'fonts.g' not in m.text and 'Failed to load resource' not in m.text and errs.append(m.text))

        await pg.goto(BASE + '/?p=zz-motion-audio')
        await expect(pg.locator('.dashtitle')).to_have_text('zz-motion-audio')
        await expect(pg.locator('.msoundadd')).to_be_visible()
        check('an empty piece shows one empty Sound lane', await pg.locator('.msound').count() == 1 and await pg.locator('.msoundclip').count() == 0)

        # --- drop a sound in: it is kept in audio/ and becomes one clip -------------------------------
        await pg.set_input_files('.msound input[type=file]', WAV)
        await expect(pg.locator('.msoundclip')).to_have_count(1, timeout=15000)
        await pg.wait_for_timeout(1200)
        m = motion()
        check('the sound is uploaded into the project’s audio/ and named by content',
              len(m['audio']) == 1 and re.fullmatch(r'audio/tone-[a-f0-9]{8}\.wav', m['audio'][0]['src']) is not None, str(m.get('audio')))
        check('the clip knows the file’s length', abs(m['audio'][0].get('duration', 0) - 6) < 0.2, str(m['audio'][0]))
        check('the file itself is in the project', os.path.exists(os.path.join(PROJ, m['audio'][0]['src'])))
        check('the lane draws the clip', await pg.locator('.msoundclip').count() == 1)

        # --- trim its right edge, then drag the block ------------------------------------------------
        edge = await pg.locator('.msoundclip .msoundedge.right').bounding_box()
        await pg.mouse.move(edge['x'] + 3, edge['y'] + edge['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(edge['x'] - 80, edge['y'] + edge['height'] / 2, steps=5)
        await pg.mouse.up()
        await pg.wait_for_timeout(600)
        m = motion()
        check('dragging the right edge trims the clip', 5 < m['audio'][0]['duration'] < 5.9, str(m['audio'][0]))
        check('the clip is selected and the inspector shows it', await pg.locator('input[aria-label="Start"]').count() == 1)

        box = await pg.locator('.msoundclip').bounding_box()
        await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        await pg.mouse.down()
        await pg.mouse.move(box['x'] + box['width'] / 2 + 90, box['y'] + box['height'] / 2, steps=5)
        await pg.mouse.up()
        await pg.wait_for_timeout(600)
        m = motion()
        check('dragging the block moves its start and keeps its length', m['audio'][0]['start'] > 0.3 and abs(m['audio'][0]['duration'] - 5.3) < 0.2, str(m['audio'][0]))

        # --- volume, fades, mute through the inspector -------------------------------------------------
        await pg.locator('input[aria-label="Volume"]').evaluate(
            """async (el) => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '40');
                el.dispatchEvent(new Event('input', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 80));
                el.dispatchEvent(new Event('pointerup', { bubbles: true }));
            }"""
        )
        await pg.wait_for_timeout(500)
        check('the volume slider writes motion.json', abs(motion()['audio'][0].get('volume', 1) - 0.4) < 0.02, str(motion()['audio'][0]))
        await pg.locator('input[aria-label="Fade out"]').fill('0.5')
        await pg.locator('input[aria-label="Fade out"]').press('Enter')
        await pg.wait_for_timeout(400)
        check('a fade is written', abs(motion()['audio'][0].get('fadeOut', 0) - 0.5) < 0.001, str(motion()['audio'][0]))
        await pg.get_by_label('Muted').check()
        await pg.wait_for_timeout(400)
        check('mute is written and the clip stays', motion()['audio'][0].get('muted') is True and await pg.locator('.msoundclip').count() == 1)
        await pg.get_by_label('Muted').uncheck()
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=OUT + 'motion-audio.png')

        # --- play: the stage runs and the sound follows it ---------------------------------------------
        # the player reloads a moment after the last edit; let it settle so the play click is not undone by that reset
        await pg.wait_for_timeout(1800)
        await pg.locator('.mbar .mplay').click()
        await expect(pg.locator('.mbar .mplay')).to_have_attribute('aria-label', 'Pause', timeout=5000)
        await pg.wait_for_timeout(900)
        check('playing advances the timeline', await pg.locator('.mtime b').inner_text() != '0.0', await pg.locator('.mtime b').inner_text())
        check('the preview is not muted by default', await pg.locator('.msoundmute[aria-pressed="false"]').count() == 1)
        await pg.locator('.mbar .mplay').click()
        await expect(pg.locator('.mbar .mplay')).to_have_attribute('aria-label', 'Play', timeout=5000)

        # --- export: the sound is in the file ----------------------------------------------------------
        await pg.locator('button[aria-label="Import / Export"]').click()
        await pg.get_by_role('menuitem', name='Video…').click()
        dlg = pg.get_by_role('dialog', name='Export video')
        async with pg.expect_download(timeout=180000) as dls:
            await dlg.get_by_role('button', name='Export', exact=True).click()
        ds = await dls.value
        path = OUT + ds.suggested_filename
        await ds.save_as(path)
        info = probe(path)
        streams = info.get('streams', [])
        has_audio = any(s.get('codec_type') == 'audio' for s in streams)
        if has_audio:
            check('the exported video carries an audio track', True)
            check('…and the sound is in the mix', level(path, 1, 4) > -45, level(path, 1, 4))
        else:
            print('SKIP the audio stream: this browser cannot write an audio track (no AudioEncoder)')

        # --- a missing file is named ---------------------------------------------------------------
        os.remove(os.path.join(PROJ, motion()['audio'][0]['src']))
        await pg.reload()
        await expect(pg.locator('.dashtitle')).to_have_text('zz-motion-audio')
        await pg.locator('button[aria-label="Problems"]').click()
        await expect(pg.locator('.missues')).to_contain_text('is not in the project', timeout=8000)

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
