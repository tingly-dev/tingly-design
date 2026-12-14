import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProjectPreview, projectPreviewFromFiles } from '../src/sdk/preview';

const cases = [
  ['design', { 'canvas.json': '{"boards":{"a":{},"b":{"x":0,"y":0,"w":400,"h":200}},"launch":{"file":"b"}}', b: '<div>B</div>' }, 'board', 'B'],
  ['slides', { 'deck.json': '{"order":["a","b"],"cover":"b"}', 'slides/b.html': '<section>Deck</section>' }, 'cover', 'Deck'],
  ['motion', { 'motion.json': '{"order":["a"],"cover":"poster"}', 'scenes/poster.html': '<section>Poster</section>' }, 'still', 'Poster'],
  ['design-system', { 'tokens.json': '{"color":{"themes":[{"id":"day","name":"Day"}],"tokens":[{"name":"brand","value":{"day":"#2563eb"}}]}}' }, 'colors', '#2563eb'],
  ['dashboard', { 'datasets/a.json': '{"title":"Traffic"}' }, 'datasets', 'Traffic'],
  ['docs', { 'doc.json': '{"tabs":[{"id":"a","title":"Outline"}]}', 'tabs/a.md': '# Heading\n\nHello **world**' }, 'excerpt', 'Hello world'],
] as const;
for (const [kind, files, field, expected] of cases) {
  test(kind, async () => {
    const preview = await projectPreviewFromFiles(kind, Object.fromEntries(Object.entries(files).map(([k, content]) => [k, { content }])));
    assert.equal(preview?.kind, kind);
    assert.match(JSON.stringify(Reflect.get(preview!, field)), new RegExp(expected));
    if (['colors', 'datasets', 'excerpt'].includes(field)) {
      assert.ok(renderToStaticMarkup(<ProjectPreview kind={kind} preview={preview} />).includes(expected));
    }
  });
}

test('incomplete, mismatched and hostile list entries are not render failures', async () => {
  for (const [kind] of cases) {
    for (const preview of [null, { kind, tabs: [null], datasets: [{}], board: {}, formats: [null], colors: ['url(https://invalid)'] }, { kind: 'other' }]) {
      assert.match(renderToStaticMarkup(<ProjectPreview kind={kind} preview={preview} fallback="empty" />), /empty/);
    }
  }
  assert.equal(await projectPreviewFromFiles('slides', { 'deck.json': '{' }), undefined);
});
