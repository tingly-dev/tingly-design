import { describe, expect, it } from 'vitest';
import { deckPlayerCss, deckPlayerScript, fragmentGroups, playKeyAction, swipeAction } from '../src';

const labels = { view: 'v', overview: 'o', auto: 'a', notes: 'n', fullscreen: 'f', page: 'p', long: 'l', landscape: 'ls', dismiss: 'x' };

describe('deck player', () => {
  it('maps keys and swipes', () => {
    expect(playKeyAction(' ')).toBe('next');
    expect(playKeyAction('PageUp')).toBe('prev');
    expect(playKeyAction('Home')).toBe('first');
    expect(playKeyAction('x')).toBeNull();
    expect(swipeAction(-80, 5, 200)).toBe(1);
    expect(swipeAction(80, 5, 200)).toBe(-1);
    expect(swipeAction(80, 90, 200)).toBe(0);
    expect(swipeAction(80, 5, 900)).toBe(0);
  });

  it('writes a script that parses and carries the shared rules', () => {
    const src = deckPlayerScript(1920, 1080, { notes: true, labels: { ...labels, view: 'a</script>b' } });
    expect(() => new Function(src)).not.toThrow();
    expect(src).not.toContain('</script>');
    expect(src).toContain('var playKeyAction=');
    expect(src).toContain('var fragmentGroups=');
    // the stringified rules behave as the originals
    const run = new Function(`${src.slice(src.indexOf('var playKeyAction'), src.indexOf('var W='))};return {playKeyAction,fragmentGroups}`)();
    expect(run.playKeyAction('ArrowDown')).toBe('next');
    const items = [{ el: 'a', index: null }, { el: 'b', index: 2 }, { el: 'c', index: 1 }];
    expect(run.fragmentGroups(items)).toEqual(fragmentGroups(items));
  });

  it('styles the long view as pages stacked and scaled to the width', () => {
    const css = deckPlayerCss(1080, 1920);
    expect(css).toContain('html[data-view=long] .dc-slide-host');
    expect(css).toContain('calc(1080px*var(--kw,1))');
    expect(css).toContain('animation-play-state:paused');
  });
});

describe('long styles', () => {
  it('reads the deck style and falls back to clean', async () => {
    const { longStyleOf } = await import('../src');
    expect(longStyleOf({ longStyle: 'story' })).toBe('story');
    expect(longStyleOf({ longStyle: 'cinematic' })).toBe('cinematic');
    expect(longStyleOf({ longStyle: 'loud' })).toBe('clean');
    expect(longStyleOf({})).toBe('clean');
  });

  it('names each page by the section it falls in', async () => {
    const { sectionLabels } = await import('../src');
    const deck = { order: ['a', 'b', 'c', 'd'], sections: { s1: { description: 'Open', start: 'a' }, s2: { description: 'Close', start: 'c' } } };
    expect(sectionLabels(deck, ['a', 'b', 'c', 'd'])).toEqual({ a: 'Open', b: 'Open', c: 'Close', d: 'Close' });
    expect(sectionLabels(deck, ['b', 'd'])).toEqual({ b: 'Open', d: 'Close' });
    expect(sectionLabels({ order: ['a'] }, ['a'])).toEqual({ a: '' });
  });

  it('writes the style into the script and keeps it parseable', () => {
    const src = deckPlayerScript(1080, 1920, { notes: false, labels, style: 'cinematic' });
    expect(() => new Function(src)).not.toThrow();
    expect(src).toContain('STYLE="cinematic"');
    expect(deckPlayerCss(1080, 1920)).toContain('animation-timeline:view()');
  });
});

describe('pageStep', () => {
  const builds = (i: number) => [0, 2, 0][i];
  it('steps forward through builds, then pages, then ends', async () => {
    const { pageStep } = await import('../src');
    expect(pageStep({ index: 1, step: 0 }, 1, 3, builds)).toEqual({ index: 1, step: 1 });
    expect(pageStep({ index: 1, step: 2 }, 1, 3, builds)).toEqual({ index: 2, step: 0 });
    expect(pageStep({ index: 2, step: 0 }, 1, 3, builds)).toBe('end');
  });
  it('goes back a step first, then to the previous page finished', async () => {
    const { pageStep } = await import('../src');
    expect(pageStep({ index: 1, step: 2 }, -1, 3, builds)).toEqual({ index: 1, step: 1 });
    expect(pageStep({ index: 2, step: 0 }, -1, 3, builds)).toEqual({ index: 1, step: 2 });
    expect(pageStep({ index: 1, step: 0 }, -1, 3, builds)).toEqual({ index: 0, step: 0 });
    expect(pageStep({ index: 0, step: 0 }, -1, 3, builds)).toBeNull();
  });
  it('is carried into the player script and behaves the same there', () => {
    const src = deckPlayerScript(1920, 1080, { notes: false, labels });
    expect(src).toContain('var pageStep=');
    const run = new Function(`${src.slice(src.indexOf('var pageStep'), src.indexOf('var W='))};return pageStep`)();
    expect(run({ index: 2, step: 0 }, -1, 3, builds)).toEqual({ index: 1, step: 2 });
  });
});

describe('landscape hint', () => {
  it('asks for it only for a landscape deck in a phone-width window', async () => {
    const { wantsLandscapeHint } = await import('../src');
    expect(wantsLandscapeHint(1920, 1080, 390)).toBe(true);
    expect(wantsLandscapeHint(1920, 1080, 800)).toBe(false);
    expect(wantsLandscapeHint(1080, 1920, 390)).toBe(false);
    expect(wantsLandscapeHint(1440, 1080, 390)).toBe(true);
    expect(wantsLandscapeHint(1000, 1000, 390)).toBe(false);
  });
});
