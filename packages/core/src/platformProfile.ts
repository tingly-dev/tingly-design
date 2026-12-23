/**
 * A platform profile narrows a design system for one place its work is published (`.design/platform-profile.md`).
 * It is data, not a second system: a system declares `"platform": "wechat"` in its tokens.json (so the copy a doc
 * wears carries it) and the same table then drives the Issues page, the doc preview's list of what the platform
 * changes, the agent's brief and the project settings. Core returns findings as data; the editor words them.
 */
export interface PlatformProfile {
  id: string;
  /** the platform's own reading column, px */
  column: number;
  /** running text, px */
  body: [number, number];
  /** smallest line height, a multiple of the size */
  minLine: number;
  /** smallest contrast of text on the page */
  minContrast: number;
  /** the platform draws its own typeface: a system's families and faces are not carried */
  ownFonts: boolean;
  /** values in a declaration the platform drops or draws badly (dark mode turns a gradient under text unreadable) */
  refuse: RegExp;
}

export const PLATFORMS: Record<string, PlatformProfile> = {
  wechat: {
    id: 'wechat',
    column: 677,
    body: [14, 18],
    minLine: 1.4,
    minContrast: 4.5,
    ownFonts: true,
    refuse: /gradient\(/i,
  },
};

export function platformOf(id: unknown): PlatformProfile | undefined {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(PLATFORMS, id) ? PLATFORMS[id] : undefined;
}
