import { describe, expect, it } from 'vitest';
import { boardFileStem, canvasBoardStems, canvasExportStem, exportStem, pageStems, parseCanvas, safeFileStem } from '../src';

/** A canvas with the given boards: `filename → title`. */
const canvas = (title: string, boards: Record<string, string | undefined>) => {
  const entries = Object.entries(boards);
  return parseCanvas(
    JSON.stringify({
      v: 3,
      title,
      boards: Object.fromEntries(entries.map(([f, t]) => [f, { x: 0, y: 0, w: 400, h: 300, ...(t === undefined ? {} : { title: t }) }])),
      order: entries.map(([f]) => f),
    }),
  );
};

describe('safeFileStem', () => {
  it('keeps letters, digits, spaces and Chinese', () => {
    expect(safeFileStem('AgentBoot 架构 v2', 'fallback')).toBe('AgentBoot 架构 v2');
    expect(safeFileStem('发布说明-更新记录', 'fallback')).toBe('发布说明-更新记录');
  });

  it('turns every separator and character a platform refuses into a dash', () => {
    expect(safeFileStem('a/b\\c:d*e?f"g<h>i|j', 'fallback')).toBe('a-b-c-d-e-f-g-h-i-j');
  });

  it('drops control characters, leading dots and trailing dots or spaces', () => {
    expect(safeFileStem('..hidden\u0000name... ', 'fallback')).toBe('hidden-name');
  });

  it('keeps a Windows device name as an ordinary file', () => {
    expect(safeFileStem('CON', 'fallback')).toBe('_CON');
    expect(safeFileStem('LPT1.png', 'fallback')).toBe('_LPT1.png');
  });

  it('falls back when the name is empty or only unsafe characters', () => {
    expect(safeFileStem('', 'deck')).toBe('deck');
    expect(safeFileStem('///', 'deck')).toBe('deck');
    expect(safeFileStem(undefined, 'deck')).toBe('deck');
  });

  it('cuts a long name without splitting a character', () => {
    const long = '长'.repeat(100);
    const cut = safeFileStem(long, 'fallback', 10);
    expect(Array.from(cut)).toHaveLength(10);
    expect(cut).toBe('长'.repeat(10));
    expect(safeFileStem('😀'.repeat(50), 'fallback', 3)).toBe('😀😀😀');
  });
});

describe('exportStem', () => {
  it('joins the work, the page and the variant in that order, leaving empty pieces out', () => {
    expect(exportStem(['AgentBoot 架构', 'Main', '2x'])).toBe('AgentBoot 架构-Main-2x');
    expect(exportStem(['deck', undefined, ''])).toBe('deck');
  });

  it('cleans each piece and falls back when there is nothing', () => {
    expect(exportStem(['a/b', 'c:d'], 'deck')).toBe('a-b-c-d');
    expect(exportStem([undefined, ''], 'deck')).toBe('deck');
  });
});

describe('pageStems', () => {
  it('names each page after its title', () => {
    const stems = pageStems([
      { id: 'a', name: 'Cover' },
      { id: 'b', name: 'Agenda' },
    ]);
    expect([...stems.values()]).toEqual(['Cover', 'Agenda']);
  });

  it('falls back to the id when a page has no title', () => {
    expect(pageStems([{ id: 'intro', name: '' }]).get('intro')).toBe('intro');
  });

  it('tells two pages with the same title apart by their fallback', () => {
    const stems = pageStems([
      { id: 'a', name: 'Main', fallback: 'a/Main' },
      { id: 'b', name: 'Main', fallback: 'b/Main' },
    ]);
    expect(stems.get('a')).toBe('a-Main');
    expect(stems.get('b')).toBe('b-Main');
  });

  it('adds the id when two pages share a title and have no fallback', () => {
    const stems = pageStems([
      { id: 'tab1', name: 'Home' },
      { id: 'tab2', name: 'Home' },
    ]);
    expect(stems.get('tab1')).toBe('Home-tab1');
    expect(stems.get('tab2')).toBe('Home-tab2');
  });

  it('numbers pages that still collide after that, and keeps Chinese titles', () => {
    const stems = pageStems([
      { id: 'a', name: '首页', fallback: 'Main' },
      { id: 'b', name: '首页', fallback: 'Main' },
    ]);
    expect(stems.get('a')).toBe('Main');
    expect(stems.get('b')).toBe('Main-2');
  });
});

describe('canvasBoardStems', () => {
  it('puts the canvas title before the board title, or before the board file name when it has none', () => {
    const stems = canvasBoardStems(canvas('AgentBoot 架构', { 'Main.dc.html': '封面', 'Spec.dc.html': undefined }), 'agentboot-architecture');
    expect(stems.get('Main.dc.html')).toBe('AgentBoot 架构-封面');
    expect(stems.get('Spec.dc.html')).toBe('AgentBoot 架构-Spec');
  });

  it('keeps every board of one canvas distinct, whichever order they export in', () => {
    const stems = canvasBoardStems(canvas('提案', { 'a.dc.html': '首页', 'b.dc.html': '报价', 'c.dc.html': '联系' }), 'proposal');
    expect(new Set(stems.values()).size).toBe(3);
    expect(stems.get('a.dc.html')).toBe('提案-首页');
    expect(stems.get('b.dc.html')).toBe('提案-报价');
    expect(stems.get('c.dc.html')).toBe('提案-联系');
  });

  it('tells boards with the same title apart by their file names', () => {
    const stems = canvasBoardStems(canvas('提案', { 'one/Home.dc.html': '首页', 'two/Home.dc.html': '首页' }), 'proposal');
    expect(stems.get('one/Home.dc.html')).toBe('提案-one-Home');
    expect(stems.get('two/Home.dc.html')).toBe('提案-two-Home');
  });

  it('falls back to the project name when the canvas has none, and sanitizes the title', () => {
    expect(canvasBoardStems(canvas('', { 'Main.dc.html': 'Main' }), 'my-proposal').get('Main.dc.html')).toBe('my-proposal-Main');
    expect(canvasBoardStems(canvas('A/B: 提案', { 'Main.dc.html': 'Main' }), 'p').get('Main.dc.html')).toBe('A-B- 提案-Main');
  });

  it('reads a canvas with no title, and the placeholder parseCanvas fills, as the project name', () => {
    const c = parseCanvas(JSON.stringify({ boards: { 'Main.dc.html': {} }, order: ['Main.dc.html'] }));
    expect(canvasExportStem(c, 'my-proposal')).toBe('my-proposal');
    expect(canvasBoardStems(c, 'my-proposal').get('Main.dc.html')).toBe('my-proposal-Main');
    expect(canvasExportStem(parseCanvas('{}'), 'my-proposal')).toBe('my-proposal');
  });

  it('reads a board file stem without the artboard suffix', () => {
    expect(boardFileStem('Main.dc.html')).toBe('Main');
    expect(boardFileStem('pages/Home.DC.HTML')).toBe('pages/Home');
  });
});
