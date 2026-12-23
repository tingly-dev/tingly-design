import { contrastRatio } from './theme';
import { DOC_ELEMENTS, type DocElement } from './docDecor';
import type { DocLook } from './docLook';
import type { DsTokens } from './designSystem';
import type { PlatformProfile } from './platformProfile';

export type PlatformFinding =
  | { code: 'fonts'; severity: 'note' }
  | { code: 'dark'; severity: 'note' }
  | { code: 'column'; severity: 'warn'; value: number; expect: number }
  | { code: 'body'; severity: 'warn'; value: number; min: number; max: number }
  | { code: 'line'; severity: 'warn'; value: number; min: number }
  | { code: 'contrast'; severity: 'warn'; role: 'text' | 'link' | 'muted'; ratio: number; min: number }
  | { code: 'refused'; severity: 'warn'; element: DocElement; value: string }
  | { code: 'wide'; severity: 'warn'; element: DocElement; px: number; column: number };

/** What a profile says about a system as a document wears it: only what the platform changes or draws badly. */
export function checkPlatform(profile: PlatformProfile, look: DocLook, tokens: Pick<DsTokens, 'fonts' | 'hosted'>): PlatformFinding[] {
  const out: PlatformFinding[] = [];
  if (profile.ownFonts && (tokens.fonts.length || tokens.hosted.length)) out.push({ code: 'fonts', severity: 'note' });
  if (look.dark) out.push({ code: 'dark', severity: 'note' });
  if (look.column !== null && look.column !== profile.column) out.push({ code: 'column', severity: 'warn', value: look.column, expect: profile.column });
  if (look.body < profile.body[0] || look.body > profile.body[1]) out.push({ code: 'body', severity: 'warn', value: look.body, min: profile.body[0], max: profile.body[1] });
  if (look.line < profile.minLine) out.push({ code: 'line', severity: 'warn', value: look.line, min: profile.minLine });
  if (look.page) {
    for (const [role, colour] of [['text', look.ink], ['link', look.link], ['muted', look.muted]] as const) {
      const r = contrastRatio(look.page, colour);
      if (r !== null && r < profile.minContrast) out.push({ code: 'contrast', severity: 'warn', role, ratio: Math.floor(r * 10) / 10, min: profile.minContrast });
    }
  }
  for (const el of DOC_ELEMENTS) {
    const css = look.decor[el];
    if (!css) continue;
    const bad = css.split(';').find((d) => profile.refuse.test(d));
    if (bad) out.push({ code: 'refused', severity: 'warn', element: el, value: bad.trim().slice(0, 60) });
    for (const d of css.split(';')) {
      const m = /^\s*(?:max-)?width\s*:\s*(\d+(?:\.\d+)?)px\s*$/.exec(d);
      if (m && Number(m[1]) > profile.column) out.push({ code: 'wide', severity: 'warn', element: el, px: Number(m[1]), column: profile.column });
    }
  }
  return out;
}
