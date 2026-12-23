import { contrastRatio, normColour } from './theme';

/**
 * A model of the WeChat Official Account's automatic dark mode (`.design/platform-profile.md` §10). The platform does not publish its
 * algorithm; what its public guide says is that a light ground is turned dark, dark text is turned light and the hue is kept, and that
 * an author who disagrees marks the element himself. This is that, as a lightness map in HSL, so a check can say "in dark mode this
 * text would read at N:1". It is a model, not the platform's filter: the numbers are ours, tuned to the platform's own dark page
 * (#191919) and text (about #cccccc), and a colour already as dark (ground) or as light (text) as the platform would make it is left as written.
 */
export const WECHAT_DARK_PAGE = '#191919';

type Rgb = [number, number, number];

function rgb(c: string): Rgb | null {
  const n = normColour(c);
  if (!n || !n.startsWith('#') || n.length < 7) return null;
  return [1, 3, 5].map((i) => parseInt(n.slice(i, i + 2), 16)) as Rgb;
}

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}

/** The colour the platform's dark mode draws for `colour`, as a ground (a page, a box) or as text; the input back when it is not an opaque colour. */
export function wechatDark(colour: string, as: 'ground' | 'text'): string {
  const c = rgb(colour);
  if (!c) return colour;
  const [h, s, l] = toHsl(c);
  // never the other way: a ground that is dark already stays, text that is light already stays
  if (as === 'ground') return l <= 0.1 + 0.2 * (1 - l) ? normColour(colour)! : fromHsl(h, s * 0.8, 0.1 + 0.2 * (1 - l));
  return l >= 0.55 + 0.25 * (1 - l) ? normColour(colour)! : fromHsl(h, s * 0.85, 0.55 + 0.25 * (1 - l));
}

/** The contrast of text on its ground once the platform has turned both dark; null when either is not an opaque colour. */
export function wechatDarkContrast(ground: string, text: string): number | null {
  return contrastRatio(wechatDark(ground, 'ground'), wechatDark(text, 'text'));
}
