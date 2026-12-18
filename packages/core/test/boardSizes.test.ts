import { describe, expect, it } from 'vitest';
import { resources } from '../../i18n/src';
import { BOARD_GROUPS, BOARD_SIZES, DEFAULT_BOARD_SIZE, KIND_SIZE, MAX_FORMAT_PX, MOTION_FORMAT_NAMES, PROJECT_KINDS, SIZE_RANGE, SLIDE_H, SLIDE_W, boardSizeOf, checkProject, clampSide, formatNameOf, parseBoardSize, parseMotion, takesSize, validSize } from '../src';

type Bundle = { canvas: { boardSize: Record<string, string>; boardFor: Record<string, string>; boardGroup: Record<string, string> } };
const en = resources.en.translation as unknown as Bundle;
const zh = resources.zh.translation as unknown as Bundle;

describe('BOARD_SIZES', () => {
  it('has unique ids and unique sizes, each a size a board can be', () => {
    expect(new Set(BOARD_SIZES.map((p) => p.id)).size).toBe(BOARD_SIZES.length);
    expect(new Set(BOARD_SIZES.map((p) => p.size.join('x'))).size).toBe(BOARD_SIZES.length);
    for (const p of BOARD_SIZES) expect(validSize(p.size)).toEqual([...p.size]);
  });

  it('names every size and says where it is used, in English and Chinese', () => {
    for (const p of BOARD_SIZES) {
      for (const lang of [en, zh]) {
        expect(lang.canvas.boardSize[p.id]?.trim(), `${p.id} name`).toBeTruthy();
        expect(lang.canvas.boardFor[p.id]?.trim(), `${p.id} note`).toBeTruthy();
      }
    }
    for (const g of BOARD_GROUPS) for (const lang of [en, zh]) expect(lang.canvas.boardGroup[g]?.trim(), `${g} group`).toBeTruthy();
    // every size is in a group that is listed, and every group has a size
    for (const p of BOARD_SIZES) expect(BOARD_GROUPS).toContain(p.group);
    for (const g of BOARD_GROUPS) expect(BOARD_SIZES.some((p) => p.group === g), g).toBe(true);
    // and no string is left for a size that is gone
    expect(Object.keys(en.canvas.boardSize).sort()).toEqual(BOARD_SIZES.map((p) => p.id).sort());
    expect(Object.keys(zh.canvas.boardFor).sort()).toEqual(BOARD_SIZES.map((p) => p.id).sort());
  });

  it('offers the default size, the WeChat cover and the common social sizes', () => {
    expect(boardSizeOf(DEFAULT_BOARD_SIZE)?.id).toBe('artboard');
    expect(BOARD_SIZES.find((p) => p.id === 'wechat')?.size).toEqual([900, 383]);
    expect(BOARD_SIZES.find((p) => p.id === 'tall')?.size).toEqual([1080, 1440]);
    expect(BOARD_SIZES.find((p) => p.id === 'story')?.size).toEqual([1080, 1920]);
    expect(BOARD_SIZES.find((p) => p.id === 'mpu')?.size).toEqual([300, 250]);
    expect(BOARD_SIZES.find((p) => p.id === 'og')?.size).toEqual([1200, 630]);
    expect(boardSizeOf([1, 2])).toBeUndefined();
  });

  it('has the WeChat and Chinese platform sizes, landscape and portrait', () => {
    const size = (id: string) => BOARD_SIZES.find((p) => p.id === id);
    expect([size('wxchannelh')?.size, size('wxchannelv')?.size]).toEqual([[1080, 608], [1080, 1260]]);
    expect(size('wxsub')?.size).toEqual([200, 200]);
    expect(size('wechat')?.group).toBe('wechat');
    expect(size('dycover')?.size).toEqual([1242, 1660]);
    expect(size('bilibili')?.group).toBe('cn');
    expect(size('wbcover')?.group).toBe('cn');
    expect(size('xheader')?.group).toBe('global');
  });
});

describe('parseBoardSize', () => {
  it('reads a name, case and space aside', () => {
    expect(parseBoardSize('wechat')).toEqual([900, 383]);
    expect(parseBoardSize(' A4 ')).toEqual([794, 1123]);
  });
  it('reads a width and height', () => {
    expect(parseBoardSize('1080x1440')).toEqual([1080, 1440]);
    expect(parseBoardSize('1080×1440')).toEqual([1080, 1440]);
    expect(parseBoardSize('1080,1440')).toEqual([1080, 1440]);
  });
  it('refuses the rest', () => {
    expect(parseBoardSize('nonsense')).toBeNull();
    expect(parseBoardSize('0x100')).toBeNull();
    expect(parseBoardSize('9000x100')).toBeNull();
    expect(parseBoardSize('')).toBeNull();
    expect(parseBoardSize('100x')).toBeNull();
  });
});

describe('the size model', () => {
  it('has one range every size check uses', () => {
    expect(SIZE_RANGE).toEqual({ min: 1, max: 7680 });
    expect(MAX_FORMAT_PX).toBe(SIZE_RANGE.max);
    expect(validSize([SIZE_RANGE.min, SIZE_RANGE.max])).toEqual([1, 7680]);
    expect(validSize([SIZE_RANGE.max + 1, 100])).toBeNull();
    expect(validSize([0, 100])).toBeNull();
    // a side that rounds to 0 is not a size (it used to pass the check and round to 0)
    expect(validSize([0.4, 100])).toBeNull();
    expect(validSize([1280.5, '720'])).toEqual([1281, 720]);
    expect(validSize(['', 720])).toBeNull();
    expect(validSize([true, 720])).toBeNull();
    expect(validSize([NaN, 720])).toBeNull();
  });

  it('clamps a side into the range, with a floor for gestures', () => {
    expect(clampSide(9000)).toBe(7680);
    expect(clampSide(-5)).toBe(1);
    expect(clampSide(10, 40)).toBe(40);
    expect(clampSide(1200.6, 40)).toBe(1201);
  });

  it('gives the kinds with a fixed page their starting size and the fluid kinds none', () => {
    expect(KIND_SIZE.design).toEqual(DEFAULT_BOARD_SIZE);
    expect(KIND_SIZE.slides).toEqual([SLIDE_W, SLIDE_H]);
    expect(KIND_SIZE.motion).toEqual(parseMotion(undefined).formats.wide.size);
    expect(PROJECT_KINDS.filter(takesSize)).toEqual(['design', 'slides', 'motion']);
    for (const k of PROJECT_KINDS) if (KIND_SIZE[k]) expect(validSize(KIND_SIZE[k])).toEqual([...KIND_SIZE[k]!]);
  });

  it('names the six legacy motion formats by size', () => {
    expect(MOTION_FORMAT_NAMES).toEqual({ '1920x1080': 'wide', '1080x1080': 'square', '1080x1350': 'portrait', '1080x1440': 'upright', '1080x1920': 'tall', '1440x1080': 'classic' });
    for (const [size, name] of Object.entries(MOTION_FORMAT_NAMES)) expect(formatNameOf(size.split('x').map(Number))).toBe(name);
  });
});

describe('check reports a size out of range', () => {
  const sizes = (kind: Parameters<typeof checkProject>[0], files: Record<string, string>) => checkProject(kind, files).filter((p) => p.code === 'badSize');

  it('in a deck, which would otherwise be drawn at 1920×1080 without a word', () => {
    const deck = (size: unknown) => ({ 'deck.json': JSON.stringify({ v: 4, title: 'd', size, order: [] }) });
    expect(sizes('slides', deck([8000, 4500]))).toEqual([expect.objectContaining({ file: 'deck.json', ref: 'size', params: expect.objectContaining({ size: '8000x4500', max: 7680 }) })]);
    expect(sizes('slides', deck([1440, 1080]))).toEqual([]);
    expect(sizes('slides', deck('4:3'))).toEqual([]);
    expect(sizes('slides', { 'deck.json': JSON.stringify({ v: 4, title: 'd', order: [] }) })).toEqual([]);
  });

  it('in a motion format, which would otherwise be dropped', () => {
    const files = { 'motion.json': JSON.stringify({ v: 1, title: 'm', formats: { wide: { size: [1920, 1080] }, huge: { size: [9000, 9000] } }, order: [] }) };
    expect(parseMotion(files['motion.json']).formats.huge).toBeUndefined();
    expect(sizes('motion', files)).toEqual([expect.objectContaining({ file: 'motion.json', ref: 'formats.huge' })]);
  });

  it('on a canvas artboard, which the canvas draws but nothing else takes', () => {
    const files = { 'canvas.json': JSON.stringify({ v: 3, title: 'c', boards: { 'A.dc.html': { x: 0, y: 0, w: 8000, h: 600 }, 'B.dc.html': { x: 0, y: 0, w: 800, h: 600 } }, order: ['A.dc.html', 'B.dc.html'] }), 'A.dc.html': '<x-dc></x-dc>', 'B.dc.html': '<x-dc></x-dc>' };
    expect(sizes('design', files)).toEqual([expect.objectContaining({ file: 'canvas.json', ref: 'A.dc.html' })]);
  });
});
