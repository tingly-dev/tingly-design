import { describe, expect, it } from 'vitest';
import { pruneVersions, sameFiles, versionDiff, type VersionMeta } from '../src';

const at = (day: number, trigger: VersionMeta['trigger'] = 'auto', id = `v${day}`): VersionMeta => ({
  id,
  at: new Date(Date.UTC(2026, 0, day)).toISOString(),
  trigger,
  files: 1,
  bytes: 10,
});

describe('versionDiff', () => {
  it('marks same, changed, added and removed files relative to the project now', () => {
    const target = { 'canvas.json': { h: 'a', s: 10 }, 'boards/x.dc.html': { h: 'b', s: 20 }, 'gone.png': { h: 'd', s: 40 } };
    const current = { 'canvas.json': { h: 'a', s: 10 }, 'boards/x.dc.html': { h: 'c', s: 21 }, 'new.png': { h: 'e', s: 50 } };
    expect(versionDiff(target, current)).toEqual([
      { path: 'boards/x.dc.html', status: 'changed', before: 21, after: 20 },
      { path: 'canvas.json', status: 'same', before: 10, after: 10 },
      { path: 'gone.png', status: 'added', after: 40 },
      { path: 'new.png', status: 'removed', before: 50 },
    ]);
  });

  it('sameFiles compares hashes and paths, not order', () => {
    expect(sameFiles({ a: { h: '1', s: 1 }, b: { h: '2', s: 2 } }, { b: { h: '2', s: 2 }, a: { h: '1', s: 1 } })).toBe(true);
    expect(sameFiles({ a: { h: '1', s: 1 } }, { a: { h: '2', s: 1 } })).toBe(false);
    expect(sameFiles({ a: { h: '1', s: 1 } }, { a: { h: '1', s: 1 }, b: { h: '2', s: 2 } })).toBe(false);
  });
});

describe('pruneVersions', () => {
  const now = Date.UTC(2026, 1, 1);
  const all = [
    at(5, 'manual', 'm1'),
    at(10, 'before', 'b1'),
    at(15, 'auto', 'a5'),
    at(16, 'auto', 'a4'),
    at(17, 'manual', 'm2'),
    at(18, 'auto', 'a3'),
    at(19, 'auto', 'a2'),
    at(20, 'auto', 'a1'),
  ];

  it('drops the oldest automatic versions beyond the count, never manual or pre-restore ones', () => {
    expect(pruneVersions(all, now, 3, 0).sort()).toEqual(['a4', 'a5']);
    expect(pruneVersions(all, now, 2, 0).sort()).toEqual(['a3', 'a4', 'a5']);
  });

  it('drops automatic versions older than the age limit but always keeps the newest one', () => {
    // 2026-01-20 is 12 days old, 01-18 is exactly 14, 01-16 is 16: a 14-day window drops the last two
    expect(pruneVersions(all, now, 99, 14).sort()).toEqual(['a4', 'a5']);
    // nothing is within a 1-day window: the newest automatic version still stays
    expect(pruneVersions(all, now, 99, 1).sort()).toEqual(['a2', 'a3', 'a4', 'a5']);
  });

  it('never lists versions when there is nothing automatic to drop', () => {
    expect(pruneVersions([at(1, 'manual', 'm1')], now, 1, 1)).toEqual([]);
  });
});
