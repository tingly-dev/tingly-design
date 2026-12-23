import type { ProjectKind } from './kinds';

/**
 * The one size model for every page that has a fixed size: a canvas artboard, a deck's page and a motion
 * format (`.design/page-size.md`). A size is a width and a height in CSS pixels, whole numbers, each within
 * `SIZE_RANGE`; the editor's fields, the New dialog, the command line, the Node server and the Go server
 * (through `go/sizes.json`, generated from here) all check this one range.
 */
export const SIZE_RANGE = { min: 1, max: 7680 } as const;

/** The largest width or height a board, slide or motion format may have. */
export const MAX_FORMAT_PX = SIZE_RANGE.max;

/** A size usable for a board, slide or motion format, rounded, or null. */
export function validSize(size: unknown): [number, number] | null {
  if (!Array.isArray(size) || size.length !== 2) return null;
  const [w, h] = size.map((v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Math.round(Number(v)) : NaN));
  return inRange(w) && inRange(h) ? [w, h] : null;
}

const inRange = (n: number) => Number.isInteger(n) && n >= SIZE_RANGE.min && n <= SIZE_RANGE.max;

/** One side brought into the range and rounded; `floor` raises the low end (a drag handle keeps 40 px so a frame cannot collapse). */
export function clampSide(n: number, floor: number = SIZE_RANGE.min): number {
  return Math.round(Math.min(SIZE_RANGE.max, Math.max(SIZE_RANGE.min, floor, n)));
}

/**
 * The size a new project of each kind starts with, or null for a kind whose page is fluid (a doc has its
 * own column width setting, a dashboard and a design system fill the window). A kind with null takes no size
 * when it is created: the servers refuse one (`sizeNotForKind`) rather than ignore it.
 */
export const KIND_SIZE: Record<ProjectKind, readonly [number, number] | null> = {
  design: [1200, 760],
  slides: [1920, 1080],
  motion: [1920, 1080],
  docs: null,
  dashboard: null,
  'design-system': null,
};

/** True when a project of this kind is made at a size. */
export const takesSize = (kind: ProjectKind): boolean => KIND_SIZE[kind] !== null;

/** The key a custom size gets in motion.json when its owner gives no name: `s1280x720`. */
export function sizeName(size: readonly number[]): string {
  return `s${size[0]}x${size[1]}`;
}


/**
 * The artboard sizes a canvas offers by name: the New dialog's picker, the board panel's preset list and
 * the command line's `--size`, in groups by what the board is for. One list; to add or retire a size, change it here and give its two strings
 * in @dc/i18n (`canvas.boardSize.<id>` the name, `canvas.boardFor.<id>` where it is used), nothing else.
 * A size motion.json already named (`wide`, `tall`, …) keeps that key in `format`; every other size is `s<w>x<h>` there. Platform sizes are the ones the platforms publish for posts and covers; they drift, so a size is one line to change.
 * Sizes are CSS pixels, the unit a canvas draws in.
 */
export const BOARD_GROUPS = ['screen', 'device', 'slides', 'social', 'wechat', 'cn', 'global', 'ads', 'app', 'print', 'ratio'] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];

export const BOARD_SIZES = [
  { id: 'artboard', group: 'screen', size: [1200, 760] },
  { id: 'desktop', group: 'screen', size: [1440, 900] },
  { id: 'mobile', group: 'screen', size: [390, 844] },
  { id: 'iphonese', group: 'device', size: [375, 667] },
  { id: 'iphone15', group: 'device', size: [393, 852] },
  { id: 'iphonemax', group: 'device', size: [430, 932] },
  { id: 'pixel', group: 'device', size: [412, 915] },
  { id: 'galaxys8', group: 'device', size: [360, 740] },
  { id: 'galaxyfold', group: 'device', size: [280, 653] },
  { id: 'ipadmini', group: 'device', size: [768, 1024] },
  { id: 'ipadair', group: 'device', size: [820, 1180] },
  { id: 'ipadpro11', group: 'device', size: [834, 1194] },
  { id: 'ipadpro', group: 'device', size: [1024, 1366] },
  { id: 'nesthub', group: 'device', size: [1024, 600] },
  { id: 'laptop', group: 'device', size: [1366, 768] },
  { id: 'macbook14', group: 'device', size: [1512, 982] },
  { id: 'macbook16', group: 'device', size: [1728, 1117] },
  { id: 'wechat', group: 'wechat', size: [900, 383] },
  { id: 'wxsub', group: 'wechat', size: [200, 200] },
  { id: 'wxguide', group: 'wechat', size: [900, 500] },
  { id: 'wide', group: 'slides', size: [1920, 1080], format: 'wide' },
  { id: 'standard', group: 'slides', size: [1600, 1200] },
  { id: 'square', group: 'social', size: [1080, 1080], format: 'square' },
  { id: 'portrait', group: 'social', size: [1080, 1350], format: 'portrait' },
  { id: 'tall', group: 'social', size: [1080, 1440], format: 'upright' },
  { id: 'story', group: 'social', size: [1080, 1920], format: 'tall' },
  { id: 'wxchannelh', group: 'wechat', size: [1080, 608] },
  { id: 'og', group: 'social', size: [1200, 630] },
  { id: 'thumbnail', group: 'social', size: [1280, 720] },
  { id: 'wxchannelv', group: 'wechat', size: [1080, 1260] },
  { id: 'bilibili', group: 'cn', size: [1146, 717] },
  { id: 'dycover', group: 'cn', size: [1242, 1660] },
  { id: 'dybg', group: 'cn', size: [1125, 633] },
  { id: 'wbcover', group: 'cn', size: [980, 300] },
  { id: 'wbheadline', group: 'cn', size: [980, 560] },
  { id: 'wblong', group: 'cn', size: [800, 2000] },
  { id: 'fscover', group: 'cn', size: [2000, 400] },
  { id: 'dingnotice', group: 'cn', size: [640, 320] },
  { id: 'ecmain', group: 'cn', size: [800, 800] },
  { id: 'xpost', group: 'global', size: [1600, 900] },
  { id: 'xheader', group: 'global', size: [1500, 500] },
  { id: 'igland', group: 'global', size: [1080, 566] },
  { id: 'lishare', group: 'global', size: [1200, 627] },
  { id: 'linkedin', group: 'global', size: [1584, 396] },
  { id: 'licompany', group: 'global', size: [1512, 256] },
  { id: 'fbcover', group: 'global', size: [851, 315] },
  { id: 'fbevent', group: 'global', size: [1920, 1005] },
  { id: 'pin', group: 'global', size: [1000, 1500] },
  { id: 'shortsthumb', group: 'global', size: [2160, 3840] },
  { id: 'channelart', group: 'global', size: [2560, 1440] },
  { id: 'mpu', group: 'ads', size: [300, 250] },
  { id: 'leaderboard', group: 'ads', size: [728, 90] },
  { id: 'billboard', group: 'ads', size: [970, 250] },
  { id: 'halfpage', group: 'ads', size: [300, 600] },
  { id: 'skyscraper', group: 'ads', size: [160, 600] },
  { id: 'uhd', group: 'screen', size: [3840, 2160] },
  // Play Console and App Store Connect publish these in px; the others are print sizes at 96 CSS px per inch (ISO 216, 25.4 mm = 1 in)
  { id: 'playicon', group: 'app', size: [512, 512] },
  { id: 'playfeature', group: 'app', size: [1024, 500] },
  { id: 'iosshot', group: 'app', size: [1320, 2868] },
  { id: 'ipadshot', group: 'app', size: [2064, 2752] },
  { id: 'a3', group: 'print', size: [1123, 1587] },
  { id: 'a4', group: 'print', size: [794, 1123] },
  { id: 'a5', group: 'print', size: [559, 794] },
  { id: 'businesscard', group: 'print', size: [336, 192] },
  { id: 'poster', group: 'print', size: [2304, 3456] },
  { id: 'letter', group: 'print', size: [816, 1056] },
  { id: 'classic', group: 'ratio', size: [1440, 1080], format: 'classic' },
  { id: 'landscape32', group: 'ratio', size: [1620, 1080] },
  { id: 'portrait23', group: 'ratio', size: [1080, 1620] },
  { id: 'landscape21', group: 'ratio', size: [2160, 1080] },
  { id: 'portrait12', group: 'ratio', size: [1080, 2160] },
  { id: 'ultrawide', group: 'ratio', size: [2520, 1080] },
  { id: 'cinema', group: 'ratio', size: [2580, 1080] },
  { id: 'wide1610', group: 'ratio', size: [1920, 1200] },
] as const satisfies readonly { id: string; group: BoardGroup; size: [number, number]; format?: string }[];

export type BoardSizeId = (typeof BOARD_SIZES)[number]['id'];

/** What a new canvas's first artboard is when no size is asked for. */
export const DEFAULT_BOARD_SIZE: [number, number] = [1200, 760];

/** The six legacy motion format names motion.json has always used, by size (`1080x1920` → `tall`). */
export const MOTION_FORMAT_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  BOARD_SIZES.flatMap((p) => ('format' in p && p.format ? [[`${p.size[0]}x${p.size[1]}`, p.format] as const] : [])),
);

/** The preset whose size this is, if any. */
export function boardSizeOf(size: readonly number[] | null | undefined): (typeof BOARD_SIZES)[number] | undefined {
  return size ? BOARD_SIZES.find((p) => p.size[0] === size[0] && p.size[1] === size[1]) : undefined;
}

/** A size typed as `1080x1440` (`×` and `,` work too) or named by a preset id (`wechat`); null when it is neither or out of range. */
export function parseBoardSize(text: string): [number, number] | null {
  const word = text.trim().toLowerCase();
  const named = BOARD_SIZES.find((p) => p.id === word);
  if (named) return [named.size[0], named.size[1]];
  return /^\d+\s*[x×,]\s*\d+$/.test(word) ? validSize(word.split(/[x×,]/).map(Number)) : null;
}

/** The key a size gets as a motion format: the legacy name of the six sizes motion.json has always used (`tall`), else `s1280x720`. */
export function formatNameOf(size: readonly number[]): string {
  const p = boardSizeOf(size);
  return (p && 'format' in p && p.format) || sizeName(size);
}
