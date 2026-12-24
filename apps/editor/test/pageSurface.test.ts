import assert from 'node:assert/strict';
import { test } from 'node:test';

// theme.ts reads the page address and storage as it loads; give it empty ones
Object.assign(globalThis, { location: { search: '', hash: '', href: 'http://localhost/' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
const { PRESETS, fromPalette } = await import('@dc/editor-kit/theme');

// Pages sit on the card surface like Tingly Box, not on a tinted canvas.
for (const id of ['light', 'dark', 'claude'] as const) {
  test(`${id}: the page is the card surface`, () => {
    assert.equal(PRESETS[id].tokens.canvas, PRESETS[id].tokens.panel);
  });
}
test('light page is plain white', () => assert.equal(PRESETS.light.tokens.canvas, '#ffffff'));
test('ds keeps its misty page', () => assert.notEqual(PRESETS.ds.tokens.canvas, PRESETS.ds.tokens.panel));
test("a host palette's tinted background.default is not the page", () => {
  assert.equal(fromPalette({ background: { default: '#f8fafc', paper: '#ffffff' } }).canvas, '#ffffff');
});
