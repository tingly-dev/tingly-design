/**
 * Starter templates: the ready-made projects the New dialog offers beside Blank, for the three kinds
 * whose blank start is hardest (canvas, slides, docs). A template is a `templateFiles` call away from
 * the files `createProject` writes: same paths, same formats, so a project made from one is a real
 * project, not a mode. Copy lives in @dc/i18n (`templates.*`); this module only lays it out.
 * See .design/templates.md.
 */
import { CANVAS_FILE, stringifyCanvas, type CanvasJson } from './canvas';
import { DECK_FILE, slideFile, stringifyDeck, type DeckJson } from './deck';
import { DOC_INDEX, stringifyDoc, tabFile, type DocJson } from './docs';
import type { ProjectKind } from './kinds';

/** The kinds that ship templates in the first batch. */
export type TemplateKind = 'design' | 'slides' | 'docs';

export interface TemplateDef {
  id: string;
  kind: TemplateKind;
  /** the i18n root its copy is under (`templates.<root>.*`) */
  root: TemplateRoot;
}

export type TemplateRoot = 'quarterly' | 'launch' | 'retro' | 'productSpec' | 'meetingNotes' | 'decisionRecord' | 'flowchart' | 'wireframe' | 'moodboard';

/** Everything the dialog lists, in the order it lists it. */
export const TEMPLATES: readonly TemplateDef[] = [
  { id: 'quarterly-review', kind: 'slides', root: 'quarterly' },
  { id: 'product-launch', kind: 'slides', root: 'launch' },
  { id: 'project-retro', kind: 'slides', root: 'retro' },
  { id: 'product-spec', kind: 'docs', root: 'productSpec' },
  { id: 'meeting-notes', kind: 'docs', root: 'meetingNotes' },
  { id: 'decision-record', kind: 'docs', root: 'decisionRecord' },
  { id: 'flowchart', kind: 'design', root: 'flowchart' },
  { id: 'wireframe', kind: 'design', root: 'wireframe' },
  { id: 'moodboard', kind: 'design', root: 'moodboard' },
];

export function templatesOf(kind: ProjectKind): TemplateDef[] {
  return TEMPLATES.filter((t) => t.kind === kind);
}

export function templateOf(id: string): TemplateDef | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

/**
 * A translator, as @dc/i18n's `t` or the server's: core does not depend on the bundle. `key` is
 * loosely typed because the bundle's own `t` only accepts its key union; every key used here exists
 * in both `templates` locales (the i18n type test would catch one that did not).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TemplateText = (key: any, params?: any) => string;

export interface TemplateFilesOptions {
  title: string;
  lang: 'en' | 'zh';
  t: TemplateText;
}

const htmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The files a template writes, or null for an unknown id. */
export function templateFiles(id: string, opts: TemplateFilesOptions): Record<string, string> | null {
  const def = templateOf(id);
  if (!def) return null;
  const read = (key: string, params?: Record<string, unknown>) => opts.t(`templates.${def.root}.${key}`, params);
  const e = (key: string) => htmlEsc(read(key));
  switch (def.kind) {
    case 'slides':
      return slideTemplate(id, opts, e);
    case 'docs':
      return docTemplate(id, opts, read);
    case 'design':
      return canvasTemplate(id, opts, e, read);
  }
}

// ------------------------------------------------------------------ slides

const SLIDE_BASE = (bg: string, fg: string, family: string, pad = '120px 160px') =>
  `background:${bg};color:${fg};font-family:${family};padding:${pad};display:flex;flex-direction:column`;

function deck(title: string, order: string[]): DeckJson {
  return {
    v: 4,
    createdOnFiles: { v: 1, at: new Date().toISOString() },
    lists: 'css',
    title,
    cover: 'cover',
    order,
    sections: {},
    faces: {},
    designSystems: [],
  } as DeckJson;
}

function slideTemplate(id: string, opts: TemplateFilesOptions, e: (key: string) => string): Record<string, string> {
  const files: Record<string, string> = {};
  if (id === 'quarterly-review') {
    const navy = '#0E1B2C';
    const cream = '#F5F1E8';
    const amber = '#E0A458';
    const muted = '#C9D2DD';
    const sans = "'Helvetica Neue', Arial, sans-serif";
    const serif = "Georgia, 'Times New Roman', serif";
    const eyebrow = (s: string) => `<p style="font-size:24px;font-weight:700;letter-spacing:5px;color:${amber};margin:0">${s}</p>`;
    const h2 = (s: string) => `<h2 style="font-family:${serif};font-size:88px;font-weight:400;line-height:1.05;letter-spacing:-1px;margin:0;max-width:1500px">${s}</h2>`;
    files[slideFile('cover')] = `<section id="cover" style="${SLIDE_BASE(`linear-gradient(135deg, ${navy} 0%, #16283F 62%, #1E3550 100%)`, cream, sans, '150px 160px')};justify-content:center;gap:40px">
${eyebrow(e('coverKicker'))}
<h1 style="font-family:${serif};font-size:152px;font-weight:400;line-height:1;letter-spacing:-3px;margin:0;max-width:1500px">${e('coverTitle')}</h1>
<p style="font-size:34px;line-height:1.5;color:${muted};margin:0;max-width:1250px">${e('coverSub')}</p>
<div style="height:1px;background:#3A4E66;width:1600px"></div>
<p style="font-size:24px;color:#8FA0B4;margin:0">${e('coverFooter')}</p>
</section>`;
    const kpi = (v: string, c: string) =>
      `<div style="border-top:3px solid ${amber};padding:30px 0 0;display:flex;flex-direction:column;gap:14px"><p style="font-family:${serif};font-size:124px;line-height:1;letter-spacing:-2px;margin:0">${v}</p><p style="font-size:28px;color:#5C6B7C;margin:0">${c}</p></div>`;
    files[slideFile('highlights')] = `<section id="highlights" style="${SLIDE_BASE(cream, navy, sans)};gap:36px">
${eyebrow(e('hEyebrow'))}
${h2(e('hTitle'))}
<div style="display:grid;grid-template-columns:repeat(3, 1fr);gap:48px">${kpi(e('k1v'), e('k1c'))}${kpi(e('k2v'), e('k2c'))}${kpi(e('k3v'), e('k3c'))}</div>
<div style="flex:1"></div>
<p style="font-size:22px;color:#7A8797;margin:0">${e('hNote')}</p>
</section>`;
    const side = (s: string) => `<p style="font-size:28px;margin:0;padding:14px 0;border-bottom:1px solid #3A4E66">${s}</p>`;
    files[slideFile('revenue')] = `<section id="revenue" style="${SLIDE_BASE(navy, cream, sans)};gap:32px">
${eyebrow(e('rEyebrow'))}
${h2(e('rTitle'))}
<div style="display:grid;grid-template-columns:1.15fr 0.85fr;gap:96px;align-items:end;flex:1">
<div style="display:flex;flex-direction:column;gap:20px">
<p style="font-size:30px;line-height:1.55;color:${muted};margin:0;max-width:900px">${e('rBody')}</p>
<p style="font-family:${serif};font-size:200px;line-height:0.95;letter-spacing:-4px;color:${amber};margin:0">${e('rBig')}</p>
<p style="font-size:26px;color:#8FA0B4;margin:0">${e('rBigCaption')}</p>
</div>
<div style="border:1px solid #3A4E66;border-radius:16px;padding:36px 40px;background:rgba(255,255,255,0.03)">
<p style="font-size:22px;letter-spacing:3px;font-weight:700;color:${amber};margin:0">${e('rSideTitle')}</p>
${side(e('rSide1'))}${side(e('rSide2'))}<p style="font-size:28px;margin:0;padding:14px 0">${e('rSide3')}</p>
</div>
</div>
</section>`;
    const bullet = (s: string, mark: string, colour: string) =>
      `<div style="display:flex;gap:18px;align-items:flex-start"><p style="font-size:30px;color:${colour};line-height:1.2;margin:0">${mark}</p><p style="font-size:30px;line-height:1.45;margin:0">${s}</p></div>`;
    files[slideFile('the-quarter')] = `<section id="the-quarter" style="${SLIDE_BASE(cream, navy, sans)};gap:30px">
${eyebrow(e('wEyebrow'))}
${h2(e('wTitle'))}
<div style="display:grid;grid-template-columns:1fr 1fr;gap:80px;flex:1">
<div style="display:flex;flex-direction:column;gap:24px">
<p style="font-size:26px;font-weight:700;color:#17A398;margin:0">${e('wGoodTitle')}</p>
${bullet(e('wGood1'), '✓', '#17A398')}${bullet(e('wGood2'), '✓', '#17A398')}${bullet(e('wGood3'), '✓', '#17A398')}
</div>
<div style="display:flex;flex-direction:column;gap:24px">
<p style="font-size:26px;font-weight:700;color:#C84B31;margin:0">${e('wBadTitle')}</p>
${bullet(e('wBad1'), '—', '#C84B31')}${bullet(e('wBad2'), '—', '#C84B31')}${bullet(e('wBad3'), '—', '#C84B31')}
</div>
</div>
</section>`;
    const priority = (n: number, s: string) =>
      `<div style="display:flex;gap:36px;align-items:baseline;padding:30px 0;border-bottom:1px solid #3A4E66"><p style="font-family:${serif};font-size:56px;color:${amber};min-width:70px;margin:0">0${n}</p><p style="font-size:36px;line-height:1.35;margin:0;max-width:1350px">${s}</p></div>`;
    files[slideFile('next-quarter')] = `<section id="next-quarter" style="${SLIDE_BASE(navy, cream, sans)};gap:30px">
${eyebrow(e('nEyebrow'))}
${h2(e('nTitle'))}
<div style="display:flex;flex-direction:column">${priority(1, e('n1'))}${priority(2, e('n2'))}${priority(3, e('n3'))}</div>
</section>`;
    files[slideFile('thank-you')] = `<section id="thank-you" style="${SLIDE_BASE(`linear-gradient(135deg, ${navy} 0%, #16283F 70%)`, cream, sans, '150px 160px')};justify-content:center;align-items:flex-start;gap:28px">
<h1 style="font-family:${serif};font-size:220px;font-weight:400;line-height:0.95;letter-spacing:-5px;margin:0">${e('endTitle')}</h1>
<p style="font-size:38px;color:${muted};margin:0">${e('endSub')}</p>
<p style="font-size:26px;color:${amber};margin:0">${e('endContact')}</p>
</section>`;
    files[DECK_FILE] = stringifyDeck(deck(opts.title, ['cover', 'highlights', 'revenue', 'the-quarter', 'next-quarter', 'thank-you']));
    return files;
  }
  if (id === 'product-launch') {
    const ink = '#101014';
    const paper = '#F4F4F2';
    const lime = '#C6FF3D';
    const violet = '#7A5AF8';
    const sans = "'Helvetica Neue', Helvetica, Arial, sans-serif";
    const kicker = (s: string, colour = lime) => `<p style="font-size:24px;font-weight:800;letter-spacing:6px;color:${colour};margin:0">${s}</p>`;
    const h1 = (s: string) => `<h1 style="font-size:150px;font-weight:800;line-height:0.95;letter-spacing:-5px;margin:0;max-width:1600px">${s}</h1>`;
    const h2 = (s: string) => `<h2 style="font-size:96px;font-weight:800;line-height:1;letter-spacing:-3px;margin:0;max-width:1500px">${s}</h2>`;
    files[slideFile('cover')] = `<section id="cover" style="${SLIDE_BASE(ink, paper, sans, '140px 160px')};justify-content:center;gap:40px">
<div style="display:flex;justify-content:space-between;align-items:center;width:1600px">
${kicker(e('coverKicker'))}
<p style="font-size:22px;font-weight:700;color:${ink};background:${lime};padding:12px 24px;border-radius:999px;margin:0">${e('coverTag')}</p>
</div>
${h1(e('coverTitle'))}
<p style="font-size:34px;line-height:1.45;color:#B9B9B3;margin:0;max-width:1150px">${e('coverSub')}</p>
</section>`;
    const chip = (s: string) =>
      `<div style="border:1.5px dashed #9A9A94;border-radius:12px;padding:26px 30px;display:flex;flex-direction:column;gap:6px"><p style="font-size:14px;letter-spacing:2px;color:#8A8A84;text-transform:uppercase;margin:0">✕</p><p style="font-size:26px;line-height:1.35;color:#3A3A38;margin:0">${s}</p></div>`;
    files[slideFile('problem')] = `<section id="problem" style="${SLIDE_BASE(paper, ink, sans)};gap:36px">
${kicker(e('pEyebrow'), violet)}
${h2(e('pTitle'))}
<p style="font-size:34px;line-height:1.5;color:#4A4A46;margin:0;max-width:1200px">${e('pBody')}</p>
<div style="flex:1"></div>
<div style="display:grid;grid-template-columns:repeat(3, 1fr);gap:28px;width:1500px">${chip(e('pL1'))}${chip(e('pL2'))}${chip(e('pL3'))}</div>
</section>`;
    const part = (s: string) =>
      `<div style="border:1.5px solid ${lime};border-radius:999px;padding:16px 30px"><p style="font-size:26px;font-weight:700;color:${lime};margin:0">${s}</p></div>`;
    files[slideFile('product')] = `<section id="product" style="${SLIDE_BASE(`radial-gradient(circle at 88% 18%, #26264A 0%, ${ink} 55%)`, paper, sans)};gap:36px;justify-content:center">
${kicker(e('sEyebrow'))}
${h2(e('sTitle'))}
<p style="font-size:36px;line-height:1.5;color:#B9B9B3;margin:0;max-width:1250px">${e('sBody')}</p>
<div style="display:flex;gap:18px">${part(e('sC1'))}${part(e('sC2'))}${part(e('sC3'))}${part(e('sC4'))}</div>
</section>`;
    const feature = (n: string, title: string, body: string) =>
      `<div style="border-top:6px solid ${violet};padding:28px 0 0;display:flex;flex-direction:column;gap:14px"><p style="font-size:20px;font-weight:800;letter-spacing:2px;color:${violet};margin:0">${n}</p><h3 style="font-size:44px;font-weight:800;line-height:1.1;letter-spacing:-1px;margin:0">${title}</h3><p style="font-size:26px;line-height:1.45;color:#4A4A46;margin:0">${body}</p></div>`;
    files[slideFile('features')] = `<section id="features" style="${SLIDE_BASE(paper, ink, sans)};gap:34px">
${kicker(e('fEyebrow'), violet)}
${h2(e('fTitle'))}
<div style="flex:1"></div>
<div style="display:grid;grid-template-columns:repeat(3, 1fr);gap:56px">${feature('01', e('f1t'), e('f1b'))}${feature('02', e('f2t'), e('f2b'))}${feature('03', e('f3t'), e('f3b'))}</div>
</section>`;
    files[slideFile('start')] = `<section id="start" style="${SLIDE_BASE(lime, ink, sans, '150px 160px')};justify-content:center;gap:40px">
${kicker(e('coverKicker'), ink)}
<h1 style="font-size:150px;font-weight:800;line-height:0.95;letter-spacing:-5px;margin:0;max-width:1550px">${e('ctaTitle')}</h1>
<p style="font-size:36px;line-height:1.45;color:#2E3A0E;margin:0;max-width:1150px">${e('ctaSub')}</p>
<p style="font-size:40px;font-weight:800;margin:0;border-bottom:4px solid ${ink};align-self:flex-start;padding:0 0 8px">${e('ctaUrl')}</p>
<p style="font-size:22px;color:#3F4E15;margin:0">${e('ctaFooter')}</p>
</section>`;
    files[DECK_FILE] = stringifyDeck(deck(opts.title, ['cover', 'problem', 'product', 'features', 'start']));
    return files;
  }
  // project-retro
  const paper = '#FBF7F2';
  const ink = '#2B2B2B';
  const coral = '#E4572E';
  const teal = '#17A398';
  const muted = '#7A736B';
  const sans = "'Avenir Next', 'Trebuchet MS', Arial, sans-serif";
  const kicker = (s: string, colour = coral) => `<p style="font-size:23px;font-weight:700;letter-spacing:5px;color:${colour};margin:0">${s}</p>`;
  const h2 = (s: string) => `<h2 style="font-size:92px;font-weight:700;line-height:1.02;letter-spacing:-2px;margin:0;max-width:1450px">${s}</h2>`;
  const card = (s: string, colour: string) =>
    `<div style="background:#FFFFFF;border:1.5px solid #E9E2D8;border-left:8px solid ${colour};border-radius:18px;padding:30px 34px"><p style="font-size:28px;line-height:1.45;margin:0">${s}</p></div>`;
  files[slideFile('cover')] = `<section id="cover" style="${SLIDE_BASE(paper, ink, sans, '150px 160px')};justify-content:center;gap:34px">
${kicker(e('coverKicker'))}
<h1 style="font-size:132px;font-weight:800;line-height:0.98;letter-spacing:-4px;margin:0;max-width:1500px">${e('coverTitle')}</h1>
<p style="font-size:36px;line-height:1.45;color:#5C554D;margin:0">${e('coverSub')}</p>
<p style="font-size:24px;color:${muted};margin:0">${e('coverDate')}</p>
</section>`;
  const pill = (s: string) =>
    `<p style="background:#FFFFFF;border:1.5px solid #E9E2D8;border-radius:999px;padding:12px 24px;font-size:24px;margin:0">${s}</p>`;
  files[slideFile('shipped')] = `<section id="shipped" style="${SLIDE_BASE(paper, ink, sans)};gap:30px">
${kicker(e('sEyebrow'), teal)}
${h2(e('sTitle'))}
<div style="display:grid;grid-template-columns:0.8fr 1.2fr;gap:80px;align-items:center;flex:1">
<div>
<p style="font-size:190px;font-weight:800;line-height:0.9;letter-spacing:-6px;color:${coral};margin:0">${e('sBig')}</p>
<p style="font-size:26px;color:${muted};margin:0">${e('sCaption')}</p>
</div>
<div style="display:flex;flex-wrap:wrap;gap:10px">${pill(e('sL1'))}${pill(e('sL2'))}${pill(e('sL3'))}${pill(e('sL4'))}</div>
</div>
</section>`;
  files[slideFile('went-well')] = `<section id="went-well" style="${SLIDE_BASE(paper, ink, sans)};gap:34px">
${kicker(e('gEyebrow'), teal)}
${h2(e('gTitle'))}
<div style="flex:1"></div>
<div style="display:flex;flex-direction:column;gap:22px">${card(e('g1'), teal)}${card(e('g2'), teal)}${card(e('g3'), teal)}</div>
</section>`;
  files[slideFile('improve')] = `<section id="improve" style="${SLIDE_BASE(paper, ink, sans)};gap:34px">
${kicker(e('iEyebrow'), coral)}
${h2(e('iTitle'))}
<div style="flex:1"></div>
<div style="display:flex;flex-direction:column;gap:22px">${card(e('i1'), coral)}${card(e('i2'), coral)}${card(e('i3'), coral)}</div>
</section>`;
  const action = (change: string, owner: string, when: string) =>
    `<tr><td style="padding:22px 18px;border-bottom:1px solid #E9E2D8;font-size:26px;line-height:1.35">${change}</td><td style="padding:22px 18px;border-bottom:1px solid #E9E2D8;font-size:26px;color:${muted};white-space:nowrap">${owner}</td><td style="padding:22px 18px;border-bottom:1px solid #E9E2D8;font-size:26px;color:${muted};white-space:nowrap">${when}</td></tr>`;
  files[slideFile('actions')] = `<section id="actions" style="${SLIDE_BASE(paper, ink, sans)};gap:28px">
${kicker(e('aEyebrow'), coral)}
${h2(e('aTitle'))}
<table style="width:1500px">
<thead><tr><th style="text-align:left;padding:12px 18px;font-size:18px;letter-spacing:2px;color:${muted};border-bottom:2px solid ${ink}">${e('aCol')}</th><th style="text-align:left;padding:12px 18px;font-size:18px;letter-spacing:2px;color:${muted};border-bottom:2px solid ${ink}">${e('aOwner')}</th><th style="text-align:left;padding:12px 18px;font-size:18px;letter-spacing:2px;color:${muted};border-bottom:2px solid ${ink}">${e('aWhen')}</th></tr></thead>
<tbody>${action(e('a1'), e('a1o'), e('a1w'))}${action(e('a2'), e('a2o'), e('a2w'))}${action(e('a3'), e('a3o'), e('a3w'))}</tbody>
</table>
<div style="flex:1"></div>
<p style="font-size:26px;color:${teal};font-weight:700;margin:0">${e('aClose')}</p>
</section>`;
  files[DECK_FILE] = stringifyDeck(deck(opts.title, ['cover', 'shipped', 'went-well', 'improve', 'actions']));
  return files;
}

// ------------------------------------------------------------------ docs

function docTemplate(id: string, opts: TemplateFilesOptions, read: (key: string, params?: Record<string, unknown>) => string): Record<string, string> {
  const lang = opts.lang === 'zh' ? 'zh-CN' : 'en';
  const tab = id === 'product-spec' ? 'spec' : id === 'meeting-notes' ? 'notes' : 'adr-001';
  const settings = id === 'decision-record'
    ? { headingFont: 'serif' as const, bodyFont: 'serif' as const, width: 'narrow' as const, lang }
    : { headingFont: 'sans' as const, bodyFont: 'sans' as const, width: 'standard' as const, lang };
  const doc: DocJson = { title: opts.title, tabs: [{ id: tab, title: read('tabTitle') }], settings };
  return {
    [DOC_INDEX]: stringifyDoc(doc),
    [tabFile(tab)]: read('body', { title: opts.title }),
  };
}

// ------------------------------------------------------------------ canvas

const boardDoc = (opts: { title: string; lang: string; w: number; h: number; style: string; body: string }) => `<!doctype html>
<html lang="${opts.lang}">
<head>
<meta charset="utf-8">
<title>${htmlEsc(opts.title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;-webkit-font-smoothing:antialiased}
${opts.style}
</style>
</helmet>
${opts.body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${opts.w},"height":${opts.h}}}'>
class Component extends DCLogic {
  renderVals() {
    return {};
  }
}
</script>
</body>
</html>
`;

function canvasTemplate(id: string, opts: TemplateFilesOptions, e: (key: string) => string, read: (key: string, params?: Record<string, unknown>) => string): Record<string, string> {
  const files: Record<string, string> = {};
  const lang = opts.lang === 'zh' ? 'zh-CN' : 'en';
  const boards: CanvasJson['boards'] = {};
  const order: string[] = [];
  const add = (file: string, w: number, h: number, title: string, x: number, y: number, style: string, body: string) => {
    boards[file] = { x, y, w, h, title };
    order.push(file);
    files[file] = boardDoc({ title, lang, w, h, style, body });
  };
  if (id === 'flowchart') {
    const ink = '#14213D';
    const amber = '#FCA311';
    const muted = '#5C6B7C';
    const sans = "'Helvetica Neue', Arial, sans-serif";
    const mono = "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace";
    const step = (n: number, title: string, body: string) =>
      `<div style="flex:1;min-width:0;background:#FFFFFF;border:1.5px solid ${ink};border-radius:12px;padding:22px 20px;display:flex;flex-direction:column;gap:10px;justify-content:center">
<span style="width:34px;height:34px;border-radius:50%;background:${amber};color:${ink};display:flex;align-items:center;justify-content:center;font-weight:700;font-size:16px">${n}</span>
<div style="font-size:22px;font-weight:700;line-height:1.2">${title}</div>
<div style="font-size:15px;line-height:1.4;color:${muted}">${body}</div>
</div>`;
    const arrow = () => `<div style="flex:none;width:20px;text-align:center;font-size:24px;color:${amber};font-weight:700">→</div>`;
    add('Flow.dc.html', 1200, 760, read('b1Title'), 0, 0, `body{font-family:${sans};color:${ink}}`,
      `<div style="width:1200px;height:760px;box-sizing:border-box;padding:60px 68px;display:flex;flex-direction:column;gap:36px;background:#F8F7F2;background-image:linear-gradient(#E7E5DC 1px,transparent 1px),linear-gradient(90deg,#E7E5DC 1px,transparent 1px);background-size:32px 32px">
<div style="display:flex;flex-direction:column;gap:8px">
<p style="font-family:${mono};font-size:13px;letter-spacing:4px;color:${amber};margin:0">${e('kicker1')}</p>
<h1 style="font-size:46px;line-height:1.05;letter-spacing:-1px;margin:0">${e('b1Title')}</h1>
<p style="font-size:18px;color:${muted};margin:0">${e('b1Sub')}</p>
</div>
<div style="display:flex;align-items:stretch;gap:8px;flex:1;padding-top:8px">
${step(1, e('s1t'), e('s1b'))}${arrow()}${step(2, e('s2t'), e('s2b'))}${arrow()}${step(3, e('s3t'), e('s3b'))}${arrow()}${step(4, e('s4t'), e('s4b'))}${arrow()}${step(5, e('s5t'), e('s5b'))}
</div>
<p style="font-size:14px;color:${muted};margin:0;border-top:1px dashed #C9C5B8;padding-top:16px">${e('b1Foot')}</p>
</div>`);
    const branch = (title: string, body: string) =>
      `<div style="display:flex;gap:20px;align-items:flex-start;background:#FFFFFF;border:1.5px solid ${ink};border-left:8px solid ${amber};border-radius:10px;padding:24px 28px">
<div>
<div style="font-size:24px;font-weight:700;line-height:1.2;margin-bottom:6px">${title}</div>
<div style="font-size:16px;line-height:1.45;color:${muted}">${body}</div>
</div>
</div>`;
    add('Branches.dc.html', 760, 760, read('b2Title'), 1280, 0, `body{font-family:${sans};color:${ink}}`,
      `<div style="width:760px;height:760px;box-sizing:border-box;padding:60px 56px;display:flex;flex-direction:column;gap:28px;background:#FFFFFF">
<div style="display:flex;flex-direction:column;gap:8px">
<p style="font-family:${mono};font-size:13px;letter-spacing:4px;color:${amber};margin:0">${e('kicker2')}</p>
<h1 style="font-size:44px;line-height:1.05;letter-spacing:-1px;margin:0">${e('b2Title')}</h1>
<p style="font-size:17px;color:${muted};margin:0">${e('b2Sub')}</p>
</div>
<div style="display:flex;flex-direction:column;gap:18px;flex:1;justify-content:center">
${branch(e('br1t'), e('br1b'))}${branch(e('br2t'), e('br2b'))}${branch(e('br3t'), e('br3b'))}
</div>
<p style="font-size:14px;color:${muted};margin:0;border-top:1px dashed #C9C5B8;padding-top:16px">${e('b2Foot')}</p>
</div>`);
  } else if (id === 'wireframe') {
    const line = '#C9C9C9';
    const faint = '#EFEFEF';
    const ink = '#333333';
    const muted = '#8A8A8A';
    const sans = "'Helvetica Neue', Arial, sans-serif";
    const box = (h: number) => `border:1.5px dashed ${line};border-radius:6px;height:${h}px`;
    add('Home-desktop.dc.html', 1200, 760, read('b1Title'), 0, 0, `body{font-family:${sans};color:${ink}}`,
      `<div style="width:1200px;height:760px;box-sizing:border-box;background:#FFFFFF;display:flex;flex-direction:column;padding:0">
<header style="height:64px;border-bottom:1.5px solid ${line};display:flex;align-items:center;gap:28px;padding:0 40px">
<div style="width:88px;height:26px;background:${faint};border-radius:4px"></div>
<div style="flex:1"></div>
${['b1Nav1', 'b1Nav2', 'b1Nav3'].map((k) => `<span style="font-size:14px;color:${muted}">${e(k)}</span>`).join('')}
<div style="width:86px;height:32px;border:1.5px solid ${ink};border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:13px">${e('b1Nav4')}</div>
</header>
<main style="flex:1;padding:44px 40px;display:flex;flex-direction:column;gap:30px">
<div style="display:flex;flex-direction:column;gap:16px;align-items:center;padding:46px 0;border:1.5px dashed ${line};border-radius:10px;background:#FCFCFC">
<div style="width:520px;height:44px;background:${faint};border-radius:6px"></div>
<div style="width:360px;height:16px;background:${faint};border-radius:4px"></div>
<div style="width:150px;height:40px;background:${line};border-radius:8px;margin-top:10px"></div>
</div>
<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:24px;flex:1">
${[1, 2, 3].map((n) => `<div style="display:flex;flex-direction:column;gap:14px"><div style="${box(120)};background:#FCFCFC"></div><div style="font-size:14px;color:${muted}">${e(`b1Card${n}`)}</div></div>`).join('')}
</div>
</main>
<footer style="height:52px;border-top:1.5px solid ${line};display:flex;align-items:center;padding:0 40px;font-size:12px;color:${muted}">${e('b1Foot')}</footer>
</div>`);
    add('Home-mobile.dc.html', 390, 760, read('b2Title'), 1280, 0, `body{font-family:${sans};color:${ink}}`,
      `<div style="width:390px;height:760px;box-sizing:border-box;background:#FFFFFF;display:flex;flex-direction:column">
<header style="height:56px;border-bottom:1.5px solid ${line};display:flex;align-items:center;justify-content:space-between;padding:0 20px">
<div style="width:70px;height:22px;background:${faint};border-radius:4px"></div>
<div style="width:46px;height:26px;border:1.5px solid ${ink};border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:11px">${e('b2Menu')}</div>
</header>
<main style="flex:1;padding:24px 20px;display:flex;flex-direction:column;gap:20px">
<div style="display:flex;flex-direction:column;gap:12px;align-items:center;padding:36px 0;border:1.5px dashed ${line};border-radius:10px;background:#FCFCFC">
<div style="width:80%;height:34px;background:${faint};border-radius:5px"></div>
<div style="width:60%;height:14px;background:${faint};border-radius:4px"></div>
<div style="width:110px;height:36px;background:${line};border-radius:8px;margin-top:8px"></div>
</div>
${[1, 2, 3].map((n) => `<div style="display:flex;flex-direction:column;gap:10px"><div style="${box(96)};background:#FCFCFC"></div><div style="font-size:13px;color:${muted}">${e(`b1Card${n}`)}</div></div>`).join('')}
</main>
<footer style="height:44px;border-top:1.5px solid ${line};display:flex;align-items:center;padding:0 20px;font-size:11px;color:${muted}">${e('b1Foot')}</footer>
</div>`);
  } else {
    // moodboard
    const ink = '#2E2A26';
    const paper = '#F3EADF';
    const muted = '#7A6E62';
    const sans = "'Avenir Next', 'Trebuchet MS', Arial, sans-serif";
    const serif = "Georgia, 'Times New Roman', serif";
    const swatch = (colour: string, name: string) =>
      `<div style="display:flex;flex-direction:column;gap:8px"><div style="height:96px;background:${colour};border-radius:10px"></div><div style="font-size:13px;letter-spacing:1px;color:${muted};text-transform:uppercase">${name}</div></div>`;
    add('Mood.dc.html', 1200, 800, read('b1Title'), 0, 0, `body{font-family:${sans};color:${ink}}`,
      `<div style="width:1200px;height:800px;box-sizing:border-box;padding:56px 60px;background:${paper};display:flex;flex-direction:column;gap:34px">
<div style="display:flex;flex-direction:column;gap:8px">
<h1 style="font-size:48px;line-height:1.05;letter-spacing:-1px;margin:0">${e('b1Title')}</h1>
<p style="font-size:17px;color:${muted};margin:0">${e('b1Sub')}</p>
</div>
<div style="display:grid;grid-template-columns:1.05fr 0.95fr;gap:48px;flex:1">
<div style="display:flex;flex-direction:column;gap:24px">
<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:14px">
${swatch('#C4593B', e('c1'))}${swatch('#E3C7A2', e('c2'))}${swatch('#8A9A7B', e('c3'))}${swatch('#2E2A26', e('c4'))}${swatch('#F9F4EC', e('c5'))}
</div>
<div style="flex:1;display:flex;align-items:flex-end">
<p style="font-family:${serif};font-size:64px;line-height:1.05;letter-spacing:-1px;margin:0;max-width:520px">${e('quote')}</p>
</div>
<p style="font-size:15px;letter-spacing:3px;color:${muted};margin:0">${e('keywords')}</p>
</div>
<div style="background:#F9F4EC;border-radius:16px;padding:34px 36px;display:flex;flex-direction:column;justify-content:center;gap:8px">
<p style="font-family:${serif};font-size:200px;line-height:0.85;margin:0;color:#C4593B">${e('typeSample')}</p>
<p style="font-size:14px;letter-spacing:2px;color:${muted};margin:0">${e('typeLabel')}</p>
</div>
</div>
</div>`);
    const direction = (title: string, body: string, accent: string) =>
      `<div style="background:#F9F4EC;border-radius:16px;padding:28px 30px;display:flex;flex-direction:column;gap:10px;border-top:6px solid ${accent}"><div style="font-size:24px;font-weight:700">${title}</div><div style="font-size:16px;line-height:1.45;color:${muted}">${body}</div></div>`;
    add('Direction.dc.html', 720, 520, read('b2Title'), 1280, 0, `body{font-family:${sans};color:${ink}}`,
      `<div style="width:720px;height:520px;box-sizing:border-box;padding:48px 50px;background:${paper};display:flex;flex-direction:column;gap:24px">
<div style="display:flex;flex-direction:column;gap:6px">
<h1 style="font-size:40px;line-height:1.05;letter-spacing:-1px;margin:0">${e('b2Title')}</h1>
<p style="font-size:16px;color:${muted};margin:0">${e('b2Sub')}</p>
</div>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;flex:1">
${direction(e('dir1t'), e('dir1b'), '#C4593B')}${direction(e('dir2t'), e('dir2b'), '#8A9A7B')}
</div>
<p style="font-size:14px;color:${muted};margin:0">${e('b2Note')}</p>
</div>`);
  }
  const canvas: CanvasJson = {
    v: 3,
    createdOnFiles: { v: 1, at: new Date().toISOString() },
    title: opts.title,
    launch: { view: 'canvas' },
    pages: [],
    boards,
    order,
    notes: {},
    designSystems: [],
  } as CanvasJson;
  files[CANVAS_FILE] = stringifyCanvas(canvas);
  return files;
}
