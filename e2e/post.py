"""End-to-end checks for the narration/caption post step (.design/motion-postproduction.md):
`export --post` writes a portable folder with the timing map, `assemble --check` names cue problems,
`--print-plan` resolves times, and `assemble` mixes a sine narration over the video, burns captions,
writes SRT/VTT, and is reproducible on a second run.

The assemble checks use a plain MP4 with no motion project (a black 3 s clip), so they need ffmpeg
but not Chrome. The export check builds a one-scene project and needs the renderer.

Run with `pnpm dev` up: python3 e2e/post.py
"""
import json
import os
import shutil
import subprocess
import tempfile

from common import checker

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'e2e', 'out') + '/'
CLI = ['pnpm', '-s', 'tingly-design']
PROJECT = os.path.join(REPO, 'projects', 'zz-post')
CHROME = os.environ.get('DC_CHROME')

check, results = checker()
TMP = tempfile.mkdtemp(prefix='dc-post-')
POST = os.path.join(TMP, 'post')


def run(args, cwd=REPO):
    return subprocess.run(CLI + args, cwd=cwd, capture_output=True, text=True)


def ffprobe(path):
    out = subprocess.run(
        ['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name:format=duration', '-of', 'json', path],
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out)


def frame(path, at):
    """A small grey frame at `at`, as bytes: the black video differs only where a caption is drawn."""
    return subprocess.run(
        ['ffmpeg', '-loglevel', 'error', '-ss', str(at), '-i', path, '-frames:v', '1', '-vf', 'scale=160:90', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
        capture_output=True,
    ).stdout


def write(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(json.dumps(value, indent=2) + '\n')


def cue(**over):
    base = {'id': 'c1', 'start': 0.3, 'audio': 'audio/c1.wav', 'text': 'First line.'}
    base.update(over)
    return base


def post(name='post.mp4', **over):
    base = {
        'v': 1,
        'video': 'video.mp4',
        'output': {'file': f'out/{name}', 'burn': True, 'sidecar': ['srt', 'vtt']},
        'mix': {'existingGain': -8, 'narrateGain': 0},
        'captions': {'font': 'DejaVu Sans', 'maxChars': 42, 'maxLines': 2, 'lead': 0.05},
        'cues': [cue(), cue(id='c2', start=1.7, audio='audio/c2.wav', text='Second line.')],
    }
    base.update(over)
    return base


def checks():
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        check('ffmpeg and ffprobe are installed', False)
        return
    check('ffmpeg and ffprobe are installed', True)

    # --- a plain post folder: no project, no timing.json -------------------------------
    os.makedirs(POST + '/audio', exist_ok=True)
    subprocess.run(
        ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=3',
         '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
         '-c:a', 'aac', '-shortest', POST + '/video.mp4'],
        check=True,
    )
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2', POST + '/audio/c1.wav'], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1.0', POST + '/audio/c2.wav'], check=True)
    write(POST + '/post.json', post())

    r = run(['assemble', POST, '--check', '--json'])
    data = json.loads(r.stdout or '{}')
    codes = [i['code'] for i in data.get('issues', [])]
    check('assemble --check accepts a clean folder', r.returncode == 0 and 'error' not in codes, f'{r.returncode} {codes}')
    check('assemble --check resolves both cues', [c['id'] for c in data.get('plan', {}).get('cues', [])] == ['c1', 'c2'])

    r = run(['assemble', POST, '--print-plan', '--json'])
    plan = json.loads(r.stdout or '{}').get('plan', {})
    check('--print-plan resolves starts and lengths', r.returncode == 0 and [(c['start'], c['resolvedDuration']) for c in plan.get('cues', [])] == [(0.3, 1.2), (1.7, 1.0)], r.stdout[-300:])

    r = run(['assemble', POST])
    out = POST + '/out/post.mp4'
    check('assemble writes the video', r.returncode == 0 and os.path.exists(out), f'{r.returncode} {r.stderr[-300:]}')
    probe = ffprobe(out) if os.path.exists(out) else {'streams': [], 'format': {}}
    streams = [(s['codec_type'], s['codec_name']) for s in probe.get('streams', [])]
    check('the result has a video and an audio stream', ('video', 'h264') in streams and ('audio', 'aac') in streams, str(streams))
    check('the result keeps the video length', abs(float(probe.get('format', {}).get('duration', 0)) - 3) <= 1 / 30 + 0.001)

    srt = open(POST + '/out/post.srt', encoding='utf-8').read() if os.path.exists(POST + '/out/post.srt') else ''
    vtt = open(POST + '/out/post.vtt', encoding='utf-8').read() if os.path.exists(POST + '/out/post.vtt') else ''
    check('SRT carries both cues and the lead time', 'First line.' in srt and 'Second line.' in srt and '00:00:00,250 --> 00:00:01,500' in srt, srt[:200])
    check('VTT starts with its header', vtt.startswith('WEBVTT\n\n') and '00:00:01.650 --> 00:00:02.700' in vtt, vtt[:120])

    at_caption = frame(out, 0.5)
    at_gap = frame(out, 1.56)
    check('a caption is burned at a cue and not in the gap', bool(at_caption) and at_caption != at_gap)

    # --- the same folder twice: the picture and the plan are the same -------------------
    shutil.copyfile(out, POST + '/out/first.mp4')
    r = run(['assemble', POST])
    same = os.path.exists(out) and frame(out, 0.5) == frame(POST + '/out/first.mp4', 0.5) and frame(out, 1.56) == frame(POST + '/out/first.mp4', 1.56)
    check('a second assemble makes the same frames', r.returncode == 0 and same)

    # --- problems are named by cue -----------------------------------------------------
    bad = os.path.join(TMP, 'bad')
    os.makedirs(bad + '/audio', exist_ok=True)
    shutil.copyfile(POST + '/video.mp4', bad + '/video.mp4')
    write(bad + '/post.json', post(cues=[cue(audio='audio/nope.wav')]))
    r = run(['assemble', bad, '--check', '--json'])
    data = json.loads(r.stdout or '{}')
    check('a missing audio file is an error at its cue', r.returncode == 1 and any(i['code'] == 'missingAudio' and i.get('index') == 0 for i in data.get('issues', [])), r.stdout[-300:])

    write(bad + '/post.json', post(cues=[cue(id='a', start=0, duration=2), cue(id='b', start=1, duration=2)]))
    r = run(['assemble', bad, '--check', '--json'])
    data = json.loads(r.stdout or '{}')
    check('overlapping cues are an error', r.returncode == 1 and any(i['code'] == 'overlap' for i in data.get('issues', [])), r.stdout[-300:])

    write(bad + '/post.json', post(cues=[cue(id='a', start=2.5, duration=1.5, audio=None)]))
    r = run(['assemble', bad, '--check', '--json'])
    data = json.loads(r.stdout or '{}')
    check('a cue past the end is a warning', r.returncode == 0 and any(i['code'] == 'pastEnd' and i['level'] == 'warning' for i in data.get('issues', [])), r.stdout[-300:])

    # --- export --post: the project hands over a portable folder ------------------------
    if not CHROME:
        check('export --post (skipped: no Chrome)', True)
        return
    os.makedirs(PROJECT + '/scenes', exist_ok=True)
    write(PROJECT + '/motion.json', {'v': 1, 'title': 'zz-post', 'formats': {'wide': {'size': [320, 180]}}, 'fps': 30, 'order': ['title'], 'audio': [], 'faces': {}})
    with open(PROJECT + '/scenes/title.html', 'w', encoding='utf-8') as f:
        f.write('<section id="title" data-duration="1s" style="background:#101014;color:#fff;font:32px Arial;padding:24px"><h1>Post</h1></section>')
    export = os.path.join(TMP, 'export')
    r = run(['export', 'projects/zz-post', '--as', 'mp4', '--post', export, '--format', 'wide'])
    check('export --post writes the folder', r.returncode == 0, r.stderr[-400:])
    files = set(os.listdir(export)) if os.path.isdir(export) else set()
    check('the folder holds the video, timing map and starter post', {'video.mp4', 'timing.json', 'post.json'} <= files, str(files))
    timing = json.load(open(export + '/timing.json', encoding='utf-8')) if 'timing.json' in files else {}
    check('the timing map carries the scene in video seconds', timing.get('video', {}).get('duration') == 1 and timing.get('scenes') == [{'id': 'title', 'start': 0, 'end': 1}], str(timing.get('scenes')))
    starter = json.load(open(export + '/post.json', encoding='utf-8')) if 'post.json' in files else {}
    starter_cues = starter.get('cues') or [{}]
    check('the starter post has one draft cue per scene', [c.get('scene') for c in starter.get('cues', [])] == ['title'] and 'duration' not in starter_cues[0], str(starter.get('cues')))


def main():
    os.makedirs(OUT, exist_ok=True)
    try:
        checks()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
        shutil.rmtree(PROJECT, ignore_errors=True)


if __name__ == '__main__':
    main()
