import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkBoardSeeks, timeBoards } from '../src/boardSeek';
import { findChrome } from '../src/chrome';

const runtime = fileURLToPath(new URL('../../../packages/sandbox/dist/motion.js', import.meta.url));
const mk = (body: string) => `<!doctype html><html><head><title>t</title></head><body><x-dc><div style="width:800px;height:400px;background:{{bg}}"></div></x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$time":{"loop":"2s","still":"500ms"},"$preview":{"width":800,"height":400}}'>
class Component extends DCLogic { ${body} }
</script></body></html>`;
const files = {
  'good.dc.html': mk(`renderVals(){ const t=(this.props.time??0)%2000; return {bg:'hsl('+Math.round(t/2000*360)+',70%,50%)'}; }`),
  // passes the lint (no clock, no random) but remembers how many times it was drawn
  'bad.dc.html': mk(`renderVals(){ window.__n=(window.__n||0)+1; return {bg:'hsl('+(window.__n*37%360)+',70%,50%)'}; }`),
  'still.dc.html': '<x-dc><div></div></x-dc>',
};

describe('the seek gate for $time boards', () => {
  it('picks only the boards that declare $time', () => {
    expect(timeBoards(files)).toEqual(['good.dc.html', 'bad.dc.html']);
  });
  // needs the machine's Chrome and a built sandbox (pnpm build)
  it.skipIf(!findChrome() || !existsSync(runtime))('passes a pure board and catches one that remembers its draws', async () => {
    const r = await checkBoardSeeks({ dir: join(fileURLToPath(new URL('.', import.meta.url))), runtime, files });
    expect(r.find((x) => x.file === 'good.dc.html')!.ok).toBe(true);
    const bad = r.find((x) => x.file === 'bad.dc.html')!;
    expect(bad.ok).toBe(false);
    expect(bad.total - bad.same).toBeGreaterThan(0);
  }, 120_000);
});
