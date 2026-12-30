// The homepage's language routing: the root redirect script agrees with redirectFor,
// and links work under GitHub Pages' /tingly-design/ as well as at a domain root.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { LANGS, LANG_KEY, PRODUCTS, OWN_PRODUCT, langOf, productHref, redirectFor, redirectScript, siteRoot } from '../src/products.ts';

function runRedirect(stored: string | null, hash = ''): string | null {
  let to: string | null = null;
  const store = new Map(stored ? [[LANG_KEY, stored]] : []);
  vm.runInNewContext(redirectScript(), {
    location: { hash, search: '', replace: (u: string) => { to = u; } },
    window: { localStorage: { getItem: (k: string) => store.get(k) ?? null } },
  });
  return to;
}

test('the root redirect follows the remembered language, like redirectFor', () => {
  for (const stored of [null, 'en', 'zh', 'fr']) assert.equal(runRedirect(stored), redirectFor(stored));
  assert.equal(runRedirect('zh'), 'zh/');
  assert.equal(runRedirect('zh', '#start'), null);
});

test('the site root is found from either page', () => {
  const zh = LANGS.find((l) => l.id === 'zh')!;
  assert.equal(siteRoot('/tingly-design/', LANGS[0]), '/tingly-design/');
  assert.equal(siteRoot('/tingly-design/zh/', zh), '/tingly-design/');
  assert.equal(siteRoot('/zh/index.html', zh), '/');
  assert.equal(langOf('zh-CN'), zh);
});

test('the product switcher links to this site and to Tingly Box', () => {
  const zh = LANGS.find((l) => l.id === 'zh')!;
  assert.equal(OWN_PRODUCT.id, 'design');
  assert.equal(productHref(OWN_PRODUCT, zh, '/tingly-design/'), '/tingly-design/zh/');
  const box = PRODUCTS.find((p) => p.id === 'box')!;
  assert.equal(productHref(box, zh, '/tingly-design/'), 'https://tingly-dev.github.io/tingly-box/zh/');
  const projects = PRODUCTS.find((p) => p.id === 'projects')!;
  assert.equal(productHref(projects, LANGS[0], '/'), 'https://tingly-dev.github.io/tingly-box/projects/');
  assert.equal(productHref(projects, zh, '/'), 'https://tingly-dev.github.io/tingly-box/zh/projects/');
});
