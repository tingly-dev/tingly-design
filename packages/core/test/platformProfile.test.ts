import { describe, expect, it } from 'vitest';
import { LOOKS, checkPlatform, docLookFromSystem, lookOf, lookTokens, platformOf, resolveTokens, settingsProject, PLATFORMS } from '../src';

const tokensOf = (patch: (j: any) => void = () => {}) => {
  const j = JSON.parse(lookTokens(lookOf('wechat')!, 'WeChat'));
  patch(j);
  return resolveTokens(j);
};
const check = (t: ReturnType<typeof tokensOf>, theme = 'light') => checkPlatform(PLATFORMS.wechat, docLookFromSystem(t, theme), t);

describe('platform profile', () => {
  it('the built-in WeChat look declares its platform and passes its own profile', () => {
    const t = tokensOf();
    expect(t.platform).toBe('wechat');
    expect(check(t)).toEqual([]);
  });
  it('an unknown platform is an issue, not a profile', () => {
    const t = tokensOf((j) => (j.platform = 'nope'));
    expect(t.platform).toBeUndefined();
    expect(t.issues.some((i) => i.at === 'platform')).toBe(true);
    expect(platformOf('nope')).toBeUndefined();
  });
  it('reports what the platform changes or draws badly', () => {
    const t = tokensOf((j) => {
      j.doc.tokens.push({ name: 'h2', value: 'background: linear-gradient(#fff, #eee); width: 900px' });
      j.spacing.tokens.find((x: any) => x.name === 'doc-column').value = '800px';
      j.color.tokens.find((x: any) => x.name === 'ink').value = '#cccccc';
      j.type.fonts = [{ family: 'Brand', files: [] }];
    });
    const codes = check(t).map((f) => f.code);
    for (const c of ['column', 'refused', 'wide', 'contrast']) expect(codes).toContain(c);
  });
  it('a dark page is a note, and the agent is told through the settings', () => {
    const t = tokensOf((j) => {
      j.color.themes = [{ id: 'dark', name: 'Dark' }];
      for (const c of j.color.tokens) if (c.name === 'surface') c.value = '#111111';
    });
    expect(check(t, 'dark').find((f) => f.code === 'dark')?.severity).toBe('note');
    const files = { 'design-system.json': JSON.stringify({ v: 1, title: 'x', namespace: 'X' }), 'tokens.json': lookTokens(lookOf('wechat')!, 'W') };
    expect(settingsProject('design-system', files).platform).toBe('wechat');
  });
});

describe('the WeChat looks', () => {
  const ids = LOOKS.filter((l) => l.platform === 'wechat').map((l) => l.id);
  it('has the default and the seven styles of the maintainer’s plugin', () => {
    expect(ids.sort()).toEqual(['wechat', 'wechat-blue', 'wechat-claude', 'wechat-elegant', 'wechat-minimal', 'wechat-modern', 'wechat-pikachu', 'wechat-tech']);
  });
  for (const id of ids) {
    it(`${id} passes the WeChat profile (a dark one only carries the dark note)`, () => {
      const l = lookOf(id)!;
      const t = resolveTokens(lookTokens(l, id));
      expect(t.issues).toEqual([]);
      const theme = l.dark ? 'dark' : 'light';
      expect(checkPlatform(PLATFORMS.wechat, docLookFromSystem(t, theme), t).filter((f) => f.severity === 'warn')).toEqual([]);
    });
  }
});
