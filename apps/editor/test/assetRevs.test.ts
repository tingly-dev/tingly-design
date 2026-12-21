import assert from 'node:assert/strict';
import test from 'node:test';
import { assetsInitial, bumpAssetRev, bumpedState, cancelAssetRev, frameRev } from '../src/store/assets';

test('a burst gives one new revision to every path it touched', async () => {
  let state = assetsInitial();
  const ctx = { bump: (paths: string[]) => void (state = { ...state, ...bumpedState(state, paths) }) };
  bumpAssetRev(ctx, 'uploads/a.png');
  bumpAssetRev(ctx, './uploads/b.png');
  bumpAssetRev(ctx);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(state, { assetRev: 1, assetRevs: { 'uploads/a.png': 1, 'uploads/b.png': 1 } });
  // a change only the folder's lists show moves the count, no path's revision
  bumpAssetRev(ctx);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(state, { assetRev: 2, assetRevs: { 'uploads/a.png': 1, 'uploads/b.png': 1 } });
  bumpAssetRev(ctx, 'uploads/a.png');
  cancelAssetRev();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(state.assetRev, 2);
});

test('a frame draws at the newest revision among the assets its texts name', () => {
  const revs = { 'uploads/a.png': 3, 'uploads/b.png': 5, 'ds/brand/fonts/Inter.woff2': 7 };
  assert.equal(frameRev(revs, ['<img src="uploads/a.png">']), 3);
  assert.equal(frameRev(revs, ['<img src="uploads/a.png">', '<p style="background:url(uploads/b.png)">']), 5);
  // a frame naming none of them keeps the plain address
  assert.equal(frameRev(revs, ['<img src="uploads/c.png">', undefined]), 0);
  assert.equal(frameRev({}, ['<img src="uploads/a.png">']), 0);
  // a path a script puts together still names the file
  assert.equal(frameRev(revs, ["const src = 'uploads/' + 'b.png';"]), 5);
  assert.equal(frameRev(revs, ['@font-face{src:url(ds/brand/fonts/Inter.woff2)}']), 7);
});
