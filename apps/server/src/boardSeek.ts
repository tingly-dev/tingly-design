/**
 * The seek gate for artboards that move with time (`.design/motion-enhancement-2026-12.md` §3.2, item 2):
 * a `$time` board is shown in a throwaway motion piece (one scene that embeds it with `data-seek`, as
 * a deck or piece would), and the exact renderer's seek check asks whether jumping to a moment and
 * playing to it give the same picture. The lint (`lintTimeSource`) says why in advance; this is what
 * proves it, so a board that reads the clock in a way the lint cannot see still gets caught before an
 * export shows a different frame than the stage. Chrome is the machine's (render.ts); nothing is kept.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { boardDeps, boardSize, declaresTime, isBoardFile, parseDc, timeSpec } from '@dc/core';
import { makeTempDir } from './chromeTemp';

export interface BoardSeek {
  file: string;
  total: number;
  same: number;
  at: number;
  ok: boolean;
}

/** The boards of a project's files that declare `$time` (a canvas's artboards, an effects folder's). */
export function timeBoards(files: Record<string, string>): string[] {
  return Object.keys(files).filter((f) => isBoardFile(f) && declaresTime(files[f]));
}

export async function checkBoardSeeks(o: { dir: string; runtime: string; files: Record<string, string>; frames?: number }): Promise<BoardSeek[]> {
  const { checkSeek } = await import('./render');
  const out: BoardSeek[] = [];
  for (const file of timeBoards(o.files)) {
    const src = o.files[file];
    const doc = parseDc(src);
    const props = doc.props;
    const size = boardSize(props) ?? [1280, 720];
    const spec = timeSpec(props);
    const duration = Math.min(8000, Math.max(1000, spec?.loop ?? 4000));
    const tmp = makeTempDir('boardseek');
    try {
      const here = `uploads/b/${file.split('/').pop()}`;
      const put = (rel: string, from: string) => {
        const src2 = resolve(o.dir, from);
        if (!src2.startsWith(resolve(o.dir) + '/') || !existsSync(src2)) return;
        mkdirSync(dirname(join(tmp, rel)), { recursive: true });
        cpSync(src2, join(tmp, rel));
      };
      mkdirSync(join(tmp, 'scenes'), { recursive: true });
      mkdirSync(join(tmp, 'uploads/b'), { recursive: true });
      writeFileSync(join(tmp, here), src);
      // what the board shows (pictures, other boards it imports) comes along at the same paths
      const deps = boardDeps(src, file);
      for (const f of deps.files) put(f, f);
      for (const b of deps.boards) put(b, b);
      writeFileSync(join(tmp, 'motion.json'), JSON.stringify({ v: 1, title: 'seek', formats: { wide: { size } }, fps: 30, order: ['s'], audio: [] }));
      writeFileSync(
        join(tmp, 'scenes/s.html'),
        `<section id="s" data-duration="${duration}ms" style="background:#ffffff"><x-embed src="${here}" data-seek style="position:absolute;left:0px;top:0px;width:${size[0]}px;height:${size[1]}px"></x-embed></section>\n`,
      );
      const r = await checkSeek({ dir: tmp, runtime: o.runtime, format: 'wide', frames: o.frames ?? 8 });
      out.push({ file, total: r.total, same: r.same, at: Math.round(r.worst?.at ?? 0), ok: r.ok });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return out;
}
