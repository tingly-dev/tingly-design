import { faceMarkup, type DeckFace } from '@dc/core';

type Deck = { faces: Record<string, DeckFace> };

const asData = (res: Response): Promise<string> =>
  res.blob().then(
    (blob) =>
      new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      }),
  );

const ok = (res: Response): Response => {
  if (!res.ok) throw new Error(res.statusText);
  return res;
};

/** A Google Fonts stylesheet with every font file it names written in as a data: URL. */
async function inlineGoogle(href: string): Promise<string> {
  let css = await fetch(href).then(ok).then((r) => r.text());
  const urls = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)\s'"]+)\)/g)].map((m) => m[1]))];
  const data = await Promise.all(urls.map((u) => fetch(u).then(ok).then(asData)));
  urls.forEach((u, i) => (css = css.split(u).join(data[i])));
  return css;
}

/**
 * The deck's typefaces for a file that stands alone: each local font file and each Google Fonts
 * file written into the page as a data: URL, so it opens offline. A face that cannot be read keeps
 * its ordinary link (the page then needs the network for it); `online` names those families.
 */
export async function inlineFaceMarkup(
  deck: Deck,
  base: string,
): Promise<{ markup: string; online: string[] }> {
  const out: string[] = [];
  const online: string[] = [];
  for (const [key, face] of Object.entries(deck.faces)) {
    try {
      if (face.href && /^https:\/\/fonts\.googleapis\.com\/css2\?/.test(face.href)) {
        out.push(`<style>${(await inlineGoogle(face.href)).replace(/<\/style/gi, '<\\/style')}</style>`);
      } else if (face.src && /^[A-Za-z0-9_./-]+$/.test(face.src) && !face.src.includes('..')) {
        const res = await fetch(base + face.src.replace(/^\.?\//, ''));
        const url = await asData(ok(res));
        out.push(`<style>@font-face{font-family:"${face.family.replace(/["\\]/g, '')}";src:url("${url}")}</style>`);
      }
    } catch {
      out.push(faceMarkup({ faces: { [key]: face } } as never, base));
      online.push(face.family);
    }
  }
  return { markup: out.filter(Boolean).join('\n'), online };
}
