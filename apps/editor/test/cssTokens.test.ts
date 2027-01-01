import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CSS_SCALE } from '@dc/ui/css-tokens';
import { iconSize as tbIconSize } from '@tingly/ui/theme/iconSize';
import { iconSize } from '@dc/editor-kit/components/icons';

// base.css declares Tingly Box's size scales as literals (CSS cannot import them); they must stay
// the values @tingly/ui copied from Tingly Box. After a sync that moves a step, update base.css.
const css = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
const declared = new Map([...root.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));

test("base.css declares every Tingly Box scale step with Tingly Box's value", () => {
  for (const [name, value] of Object.entries(CSS_SCALE)) assert.equal(declared.get(name), value, `${name} in base.css`);
});

test('the scale names follow <group>-<key>', () => {
  assert.equal(CSS_SCALE['--font-size-sm'], '12px');
  assert.equal(CSS_SCALE['--radius-row'], '8px');
  assert.equal(CSS_SCALE['--motion-fast'], '120ms');
  assert.equal(CSS_SCALE['--space-inline-tight'], '4px');
  assert.equal(CSS_SCALE['--line-height-caption'], '1.5');
  assert.equal(CSS_SCALE['--z-popover'], '1300');
});

test("the editor's corner tokens are Tingly Box's row and card steps", () => {
  assert.equal(declared.get('--r'), CSS_SCALE['--radius-row']);
  assert.equal(declared.get('--r-float'), CSS_SCALE['--radius-card']);
});

test("the editor's icon sizes are Tingly Box's iconSize steps", () => {
  for (const [k, v] of Object.entries(iconSize)) assert.equal(v, tbIconSize[k as keyof typeof tbIconSize], `iconSize.${k}`);
});
