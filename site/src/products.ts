/**
 * The products and languages the homepage's nav switches between.
 * Ported from Tingly Box's homepage (homepage/src/products.ts, ef996d0ba).
 *
 * This site is Tingly Design's own: its pages are `/` (English) and `/zh/`
 * (Chinese). The product switcher lists the Tingly family; the other products
 * live on Tingly Box's site, so their options are absolute links there.
 *
 * No imports: vite.config.ts, the inline redirect and the node tests all read
 * this file.
 */
export interface Product {
  /** Stable id. */
  id: string;
  /** Name in the switcher, the same in every language. */
  name: string;
  /** One line per language: the switcher option's tooltip. */
  tagline: Record<string, string>;
  /** The site root another product's page is under; absent for this site's own. */
  site?: string;
  /** That page's folder under the site's language folder (Tingly Box's site has `/zh/projects/`). */
  path?: string;
}

export interface Lang {
  /** Primary language subtag: the remembered choice, and the folder (`<id>/`) unless it is the default. */
  id: string;
  /** Short label in the switcher. */
  label: string;
  /** Full name, in the language itself: the option's accessible name. */
  name: string;
  /** `<html lang>` of its pages. */
  htmlLang: string;
}

const TINGLY_BOX_SITE = 'https://tingly-dev.github.io/tingly-box/';

export const PRODUCTS: readonly Product[] = [
  { id: 'box', name: 'Tingly Box', site: TINGLY_BOX_SITE, tagline: { en: 'AI gateway for agents and teams', zh: '面向智能体和团队的 AI 网关' } },
  { id: 'projects', name: 'Tingly Projects', site: TINGLY_BOX_SITE, path: 'projects/', tagline: { en: 'A coordinator that runs Claude Code threads for you', zh: '由协调者替你调度 Claude Code 线程' } },
  { id: 'design', name: 'Tingly Design', tagline: { en: 'Canvases, slides and docs you edit by hand or with an agent', zh: '画板、幻灯片与文档，手动编辑或交给智能体' } },
];

/** The product this site is about. */
export const OWN_PRODUCT = PRODUCTS.find((p) => !p.site)!;

export const LANGS: readonly Lang[] = [
  { id: 'en', label: 'EN', name: 'English', htmlLang: 'en' },
  { id: 'zh', label: '中文', name: '简体中文', htmlLang: 'zh-CN' },
];

/** The language at the site root; the others live under `<id>/`. */
export const DEFAULT_LANG = LANGS[0];

/** localStorage key of the last language picked. */
export const LANG_KEY = 'tingly-design.homepage.lang';

/** A language's folder: '' for the default, `<id>/` for the others. */
export function langPath(l: Lang): string {
  return l.id === DEFAULT_LANG.id ? '' : `${l.id}/`;
}

/** Where `p`'s page in `l` is: under this site's root, or on the product's own site. */
export function productHref(p: Product, l: Lang, root: string): string {
  return (p.site ?? root) + langPath(l) + (p.path ?? '');
}

/** The language of a page, from its `<html lang>`. */
export function langOf(htmlLang: string, langs: readonly Lang[] = LANGS): Lang {
  const primary = htmlLang.toLowerCase().split('-')[0];
  return langs.find((l) => l.id === primary) ?? DEFAULT_LANG;
}

/**
 * The site root, from the URL of a page: GitHub Pages serves the site under
 * /tingly-design/, a custom domain or a local preview under /.
 */
export function siteRoot(pathname: string, l: Lang): string {
  const dir = pathname.replace(/index\.html$/, '').replace(/\/?$/, '/');
  const own = langPath(l);
  return own && dir.endsWith(`/${own}`) ? dir.slice(0, dir.length - own.length) : dir;
}

/** Where the site root sends a visitor: the language picked last, else stay (null). */
export function redirectFor(stored: string | null, langs: readonly Lang[] = LANGS): string | null {
  const l = langs.find((x) => x.id === stored) ?? DEFAULT_LANG;
  return langPath(l) || null;
}

/**
 * The site root's first script (inlined by vite.config.ts): redirectFor in
 * plain ES5, run before anything paints. A link to a section (`#…`) stays on
 * the root, and so does anything the script cannot read. The node tests check
 * it gives the same answer as redirectFor.
 */
export function redirectScript(langs: readonly Lang[] = LANGS): string {
  const data = Object.fromEntries(langs.map((l) => [l.id, langPath(l)]));
  return '(function(){try{if(location.hash)return;'
    + `var d=${JSON.stringify(data)};`
    + `var l=d[window.localStorage.getItem(${JSON.stringify(LANG_KEY)})]||"";`
    + 'if(l)location.replace(l+location.search)}catch(e){}})();';
}

/** The item `step` places away from `id` in `list`, wrapping around (arrow keys in a switcher). */
export function neighbour<T extends { id: string }>(list: readonly T[], id: string, step: number): T {
  const at = Math.max(0, list.findIndex((x) => x.id === id));
  return list[(at + step + list.length * 2) % list.length];
}
