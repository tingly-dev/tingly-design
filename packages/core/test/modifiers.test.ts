import { describe, expect, it } from 'vitest';
import { lockAxis, nudgeStep, readModifiers, selectionModifiers } from '../src';

const SHIFT = { shiftKey: true };
const ALT = { altKey: true };
const BOTH = { shiftKey: true, altKey: true };
const NONE = {};

describe('readModifiers', () => {
  it('has no effect without a key', () => {
    for (const gesture of ['move', 'resize', 'scale'] as const) {
      expect(readModifiers(NONE, gesture)).toEqual({ shift: false, alt: false, axisLock: false, duplicate: false, fromCenter: false, keepRatio: false });
    }
  });

  it('reads Shift as the axis lock for a move only', () => {
    expect(readModifiers(SHIFT, 'move')).toMatchObject({ axisLock: true, duplicate: false, fromCenter: false, keepRatio: false });
    expect(readModifiers(SHIFT, 'resize')).toMatchObject({ axisLock: false, keepRatio: true, fromCenter: false });
    expect(readModifiers(SHIFT, 'scale')).toMatchObject({ axisLock: false, keepRatio: true, fromCenter: false });
  });

  it('reads Alt as duplicate for a move and from-centre for a resize or scale', () => {
    expect(readModifiers(ALT, 'move')).toMatchObject({ duplicate: true, axisLock: false, fromCenter: false, keepRatio: false });
    expect(readModifiers(ALT, 'resize')).toMatchObject({ fromCenter: true, duplicate: false, keepRatio: false });
    expect(readModifiers(ALT, 'scale')).toMatchObject({ fromCenter: true, duplicate: false, keepRatio: false });
  });

  it('combines Shift and Alt for a resize', () => {
    expect(readModifiers(BOTH, 'resize')).toEqual({ shift: true, alt: true, axisLock: false, duplicate: false, fromCenter: true, keepRatio: true });
    expect(readModifiers(BOTH, 'scale')).toMatchObject({ fromCenter: true, keepRatio: true });
  });

  it('keeps copy and centre off for a move held with both keys', () => {
    expect(readModifiers(BOTH, 'move')).toMatchObject({ axisLock: true, duplicate: true, fromCenter: false, keepRatio: false });
  });

  it('treats a missing event as no modifier', () => {
    expect(readModifiers(null, 'move').axisLock).toBe(false);
    expect(readModifiers(undefined, 'resize').fromCenter).toBe(false);
  });

  it('does not treat Ctrl or ⌘ as a gesture modifier', () => {
    const mods = readModifiers({ ctrlKey: true, metaKey: true }, 'move');
    expect(mods.axisLock || mods.duplicate || mods.fromCenter || mods.keepRatio).toBe(false);
  });
});

describe('selectionModifiers', () => {
  it('accepts Shift, ⌘ and Ctrl as additive', () => {
    expect(selectionModifiers(SHIFT).additive).toBe(true);
    expect(selectionModifiers({ metaKey: true }).additive).toBe(true);
    expect(selectionModifiers({ ctrlKey: true }).additive).toBe(true);
    expect(selectionModifiers(NONE).additive).toBe(false);
    expect(selectionModifiers(null).additive).toBe(false);
  });

  it('tells Shift from ⌘ / Ctrl for the layer tree', () => {
    expect(selectionModifiers(SHIFT)).toEqual({ shift: true, toggle: false, additive: true });
    expect(selectionModifiers({ metaKey: true })).toEqual({ shift: false, toggle: true, additive: true });
    expect(selectionModifiers({ shiftKey: true, metaKey: true })).toEqual({ shift: true, toggle: true, additive: true });
  });
});

describe('lockAxis', () => {
  it('keeps the dominant axis', () => {
    expect(lockAxis(30, 4, true)).toEqual({ dx: 30, dy: 0 });
    expect(lockAxis(4, -30, true)).toEqual({ dx: 0, dy: -30 });
  });

  it('leaves an equal or unlocked drag alone', () => {
    expect(lockAxis(10, 10, true)).toEqual({ dx: 10, dy: 0 });
    expect(lockAxis(30, 4, false)).toEqual({ dx: 30, dy: 4 });
  });
});

describe('nudgeStep', () => {
  it('is one pixel, ten with Shift', () => {
    expect(nudgeStep(NONE)).toBe(1);
    expect(nudgeStep(SHIFT)).toBe(10);
    expect(nudgeStep(ALT)).toBe(1);
    expect(nudgeStep(null)).toBe(1);
  });
});
