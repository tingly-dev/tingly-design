// Pure subset of packages/core/src/canvas.ts parseCanvas and launcher.ts CARD.design.
// Ignore stale names, preserve ordered duplicates, append unlisted boards in JS key order.
// Use a Set rather than repeated includes; only project scalar fields into the preview.
(() => {
  const raw = JSON.parse(indexText);
  const boards = raw.boards ?? {};
  const order = (raw.order ?? []).filter(f => typeof f === 'string' && Object.hasOwn(boards, f) && boards[f]);
  const seen = new Set(order);
  for (const f of Object.keys(boards)) if (!seen.has(f)) order.push(f);
  const number = v => Number.isFinite(v) ? v : 0;
  return JSON.stringify({
    title: typeof raw.title === 'string' ? raw.title : 'Untitled canvas',
    count: order.length,
    preview: {kind: 'design', boards: order.slice(0, 24).map(f => {
      const b = boards[f];
      return {x:number(b.x), y:number(b.y), w:number(b.w), h:number(b.h), title:typeof b.title === 'string' ? b.title : f};
    })}
  });
})();
