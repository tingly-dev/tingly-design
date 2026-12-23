import { describe, expect, it } from 'vitest';
import { BOARD_SIZES } from '@dc/core';
import { sizesList } from '../src/commands';

describe('sizes', () => {
  it('lists every core preset once, with names, in English and Chinese', () => {
    for (const lang of ['en', 'zh'] as const) {
      const all = sizesList({ lang } as never).flatMap((g) => g.sizes);
      expect(all.map((s) => s.id).sort()).toEqual(BOARD_SIZES.map((p) => p.id).sort());
      for (const s of all) expect(s.name && s.for).toBeTruthy();
    }
  });
  it('narrows to one group and refuses an unknown one', () => {
    expect(sizesList({ lang: 'en' } as never, 'app').map((g) => g.group)).toEqual(['app']);
    expect(() => sizesList({ lang: 'en' } as never, 'nope')).toThrow();
  });
});
