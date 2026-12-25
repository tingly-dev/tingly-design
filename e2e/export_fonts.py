"""A picture or PDF made from the command line waits for the work's web fonts, after `pnpm build`: a deck whose
`deck.css` declares a face by a relative file (`fonts/x.woff2`) exports to PNG and PDF in that face, not the
fallback (the PDF names the embedded font; the PNG differs from the same deck with the face missing), and a face
that cannot be loaded is reported as a `warning:` line instead of passing silently. Runs the command line on its
own projects folder; needs Chrome (DC_CHROME is written into the config)."""
import os, re, shutil, subprocess, tempfile
from common import checker, write_config

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
check, results = checker()

DECK_CSS = "@font-face{font-family:'Zed';font-weight:800;src:url(fonts/%s) format('woff2')}\n"
SLIDE = ('<section id="cover" style="background:#fff;color:#111;font-family:\'Zed\',serif;padding:128px">'
         '<h2 style="font-size:112px;font-weight:800;line-height:1.1">Wild Hamburg</h2></section>\n')

tmp = tempfile.mkdtemp(prefix='dc-fonts-')
try:
    config = write_config(os.path.join(tmp, 'config.json'), ai={}, tools={'chrome': os.environ['DC_CHROME']} if os.environ.get('DC_CHROME') else None)
    projects = os.path.join(tmp, 'projects')
    os.makedirs(projects)
    env = {**os.environ, 'DC_PROJECTS': projects, 'DC_CONFIG': config}

    def make(name, face_file):
        d = os.path.join(projects, name)
        shutil.copytree(os.path.join(REPO, 'projects', 'tingly-design-intro-slides'), d, ignore=shutil.ignore_patterns('.journal.jsonl', '.runs.json', 'renders', 'slides', 'uploads'))
        os.makedirs(os.path.join(d, 'slides'), exist_ok=True)
        os.makedirs(os.path.join(d, 'fonts'), exist_ok=True)
        shutil.copy(os.path.join(HERE, 'fixtures', 'inter-latin-800.woff2'), os.path.join(d, 'fonts', 'zed.woff2'))
        with open(os.path.join(d, 'slides', 'cover.html'), 'w', encoding='utf-8') as f:
            f.write(SLIDE)
        import json
        deck = json.load(open(os.path.join(d, 'deck.json'), encoding='utf-8'))
        deck['slides'] = ['cover']
        deck['format'] = {'v': 1, 'shared': ['deck.css']}
        for k in ('hidden', 'sections', 'layouts', 'defaultLayout'):
            deck.pop(k, None)
        json.dump(deck, open(os.path.join(d, 'deck.json'), 'w', encoding='utf-8'))
        with open(os.path.join(d, 'deck.css'), 'w', encoding='utf-8') as f:
            f.write(DECK_CSS % face_file)

    def export(name, fmt):
        out = os.path.join(tmp, f'{name}-{fmt}')
        r = subprocess.run(['pnpm', '-s', 'tingly-design', 'export', name, '-n', '--as', fmt, '--out', out], cwd=REPO, env=env, capture_output=True, text=True, timeout=300)
        files = sorted(os.path.join(out, f) for f in os.listdir(out)) if os.path.isdir(out) else []
        return r, files

    make('zz-fonts-good', 'zed.woff2')
    make('zz-fonts-bad', 'missing.woff2')

    r, (png_good,) = export('zz-fonts-good', 'png')
    check('PNG exports with no font warning', r.returncode == 0 and 'warning' not in r.stderr, r.stderr[-500:])
    r, (png_bad,) = export('zz-fonts-bad', 'png')
    check('A face that cannot load is reported as a warning', 'warning:' in r.stderr and 'Zed' in r.stderr, r.stderr[-500:])
    check('The PNG with the real face differs from the fallback one', open(png_good, 'rb').read() != open(png_bad, 'rb').read())

    r, (pdf_good,) = export('zz-fonts-good', 'pdf')
    r2, (pdf_bad,) = export('zz-fonts-bad', 'pdf')
    names = lambda p: set(re.findall(rb'/BaseFont\s*/[A-Z]{6}\+([A-Za-z0-9_-]+)', open(p, 'rb').read()))
    check('PDF embeds the declared face', any(n.startswith(b'Inter') for n in names(pdf_good)), str(names(pdf_good)))
    check('PDF with the face missing falls back', not any(n.startswith(b'Inter') for n in names(pdf_bad)), str(names(pdf_bad)))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

failed = [n for n, ok in results if not ok]
print(f'{len(results) - len(failed)}/{len(results)} checks passed')
raise SystemExit(1 if failed else 0)
