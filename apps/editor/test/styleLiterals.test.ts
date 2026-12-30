import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// The editor's chrome CSS stays on Tingly Box's scales (.design/design-ui.md §1, the counterpart of Tingly Box's
// check-style-literals.mjs): text sizes, weights, radii, transition times and floating layers are the scale
// variables of base.css; leading is a text role's; spacing sits on the 4px ladder. What a work draws keeps its
// own literals: the selectors in CONTENT (rendered prose, specimens, canvas items, previews of a work).
const dir = new URL('../src/styles/', import.meta.url);
const CONTENT = /\.docbody\b|\.conv-md\b|(?<![\w-])\.md\b(?!-)|\.specimen\b|\.sp-|\.tile \.spec\b|\.lp-(?:ds|doc|dash|mini|motion|empty|mmeta)\b|\.lpreview\b|\.tpl-docpage\b|\.tplprev\b|\.item\.|\.linkcard-face\b|\.pslide\b|\.lframe\b/;
/** Leading of a text role (`textRole`), plus 1 and 0 for boxes that are exactly their glyphs. */
const LEADING = new Set(['0', '1', '1.2', '1.4', '1.45', '1.5', '1.55', '1.6']);
/** Tingly Box's spacing ladder in px (`SPACE_STEPS` × 8), and 1px for hairline offsets. */
const LADDER = new Set([0, 1, 2, 4, 6, 8, 10, 12, 16, 20, 24]);

function problems(file: string, css: string): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const selector = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/\s+/g, ' ');
    if (CONTENT.test(selector) || selector.startsWith('@') || /^(from|to|\d+%)/.test(selector)) continue;
    const where = `${file}: ${selector.slice(-60)}`;
    for (const d of m[2].matchAll(/([a-z-]+)\s*:\s*([^;]+)/g)) {
      const [, prop, value] = d;
      const px = [...value.matchAll(/(?<![\w.#-])(-?\d*\.?\d+)px\b/g)].map((x) => Math.abs(Number(x[1])));
      if (prop === 'font-size' || prop === 'font') {
        const size = prop === 'font' ? value.match(/^(\d*\.?\d+)px/)?.[1] : value.match(/^(\d*\.?\d+)px$/)?.[1];
        // ≤10px labels a mark in a dense track (rulers, clips, thumbnail tags); 28px is Tingly Box's h1
        if (size && Number(size) > 10 && Number(size) !== 28) out.push(`${where} ${prop}: ${value} (use --font-size-*)`);
      }
      if (prop === 'font-weight' && /^\d+$/.test(value.trim())) out.push(`${where} font-weight: ${value} (use --font-weight-*)`);
      if (/radius$/.test(prop) && px.some((n) => n > 0)) out.push(`${where} ${prop}: ${value} (use --radius-*)`);
      if (prop === 'z-index' && /^\d+$/.test(value.trim()) && Number(value) > 10) out.push(`${where} z-index: ${value} (use --z-*)`);
      if (prop === 'line-height' && /^\d*\.?\d+$/.test(value.trim()) && !LEADING.has(value.trim())) out.push(`${where} line-height: ${value} (a text role's leading)`);
      if (/^(transition|animation)(-duration)?$/.test(prop) && !/infinite/.test(value)) {
        for (const part of value.split(',')) {
          const t = part.match(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/);
          const ms = t ? Number(t[1]) * (t[2] === 's' ? 1000 : 1) : 0;
          // a longer fade (a pointer leaving) is not a UI transition
          if (t && ms < 500) out.push(`${where} ${prop}: ${part.trim()} (use --motion-*)`);
        }
      }
      if (/^(padding|margin)(-|$)|^(row-|column-)?gap$/.test(prop) && px.some((n) => n <= 24 && !LADDER.has(n))) out.push(`${where} ${prop}: ${value} (off the 4px ladder)`);
    }
  }
  return out;
}

test("the editor's chrome CSS uses Tingly Box's scales, not literals", () => {
  const found = readdirSync(dir).filter((f) => f.endsWith('.css') && f !== 'base.css').flatMap((f) => problems(f, readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(found, []);
});

test('the guard catches each kind of literal', () => {
  const css = '.a { font-size: 12.5px; font-weight: 700; border-radius: 10px; z-index: 40; line-height: 1.3; transition: color 0.14s; padding: 0 7px; }';
  assert.equal(problems('x.css', css).length, 7);
  assert.deepEqual(problems('x.css', '.docbody h1 { font-size: 30px; padding: 7px } .b { font-size: 9px; padding: 1px 4px; animation: spin 0.9s linear infinite }'), []);
});
