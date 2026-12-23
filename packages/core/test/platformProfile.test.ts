import { describe, expect, it } from 'vitest';
import { wechatDark, wechatDarkContrast } from '../src/platformDark';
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

describe('wechat dark mode model', () => {
  it('turns a light page dark and dark text light, and leaves the other way alone', () => {
    expect(wechatDark('#ffffff', 'ground')).toBe('#1a1a1a');
    expect(wechatDark('#000000', 'text')).toBe('#cccccc');
    expect(wechatDark('#111111', 'ground')).toBe('#111111');
    expect(wechatDark('#eeeeee', 'text')).toBe('#eeeeee');
    expect(wechatDark('nope', 'text')).toBe('nope');
  });
  it('flags text that stops reading once inverted', () => {
    expect(wechatDarkContrast('#ffffff', '#1d1d1b')!).toBeGreaterThan(7);
    expect(wechatDarkContrast('#ffffff', '#9a9a9a')!).toBeGreaterThan(4.5); // mid grey is lifted, fine
    expect(wechatDarkContrast('#ffffff', '#bbbbbb')!).toBeLessThan(wechatDarkContrast('#ffffff', '#111111')!);
  });
  it('every WeChat look is clear in the model, and a pale-on-pale look is told', () => {
    const wx = LOOKS.filter((l) => l.id.startsWith('wechat'));
    expect(wx.length).toBeGreaterThanOrEqual(8);
    for (const l of wx) {
      const t = resolveTokens(JSON.parse(lookTokens(l, l.id)));
      expect(check(t).filter((f) => f.code === 'darkContrast'), l.id).toEqual([]);
    }
    const t = tokensOf((j) => (j.color.tokens.find((x: any) => x.name === 'ink').value = '#808080'));
    // mid-grey text on white passes the light check at 3.9 => warn already; the dark finding is separate
    expect(check(t).some((f) => f.code === 'contrast')).toBe(true);
  });
});

describe('WeChat sizes', () => {
  it('knows the platform sizes and the smallest text', async () => {
    const { isWechatSize, smallPlatformText } = await import('../src/platformCheck');
    expect(isWechatSize(900, 383)).toBe(true);
    expect(isWechatSize(1920, 1080)).toBe(false);
    expect(smallPlatformText('<p style="font-size: 16px"></p><b style="font-size:40px">', 900)).toEqual({ size: 16, min: 27 });
    expect(smallPlatformText('<p style="font-size:30px"></p>', 900)).toBeNull();
  });
  it('a canvas board of the cover size, or any board of a declared WeChat canvas, is told of small text', async () => {
    const { checkCanvas } = await import('../src/canvasCheck');
    const board = '<x-dc><div style="width:900px;height:383px;font-size:14px">hi</div></x-dc>';
    const mk = (extra: object, w: number, h: number) => checkCanvas({ canvas: JSON.stringify({ boards: { 'a.dc.html': { x: 0, y: 0, w, h } }, ...extra }), boards: { 'a.dc.html': board } }).filter((i) => i.rule === 'platform-text');
    expect(mk({}, 900, 383)).toHaveLength(1);
    expect(mk({}, 1920, 1080)).toHaveLength(0);
    expect(mk({ platform: 'wechat' }, 1920, 1080)).toHaveLength(1);
  });
});

describe('containers in every output', () => {
  it('become classed boxes for a page, and text for Word, and leave plain text and fences alone', async () => {
    const { containersToHtml, containersAsText, docContainerCss } = await import('../src/docContainers');
    const md = 'before\n\n::: tip\nhello **you**\n:::\n\n```\n::: tip\n```\n';
    const html = containersToHtml(md, { tip: 'Tip' });
    expect(html).toContain('<div class="dc-box dc-box-tip" data-label="Tip">\n\nhello **you**\n\n</div>');
    expect(html.match(/dc-box-tip/g)).toHaveLength(1);
    expect(containersToHtml('no boxes', {})).toBe('no boxes');
    expect(containersAsText(md, { tip: 'Tip' })).toContain('**Tip**\n\nhello **you**');
    const css = docContainerCss();
    for (const id of ['card', 'center', 'tip', 'info', 'warning']) expect(css).toContain(`.dc-box-${id}`);
  });
});
