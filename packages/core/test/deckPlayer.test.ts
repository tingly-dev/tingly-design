import { describe, expect, it } from 'vitest';
import { deckPlayerCss, deckPlayerScript, fragmentGroups, playKeyAction, swipeAction } from '../src';

const labels = { view: 'v', overview: 'o', auto: 'a', notes: 'n', fullscreen: 'f', page: 'p', long: 'l' };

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
