// Pure subset of packages/core/src/canvas.ts parseCanvas and launcher.ts CARD.design.
// Ignore stale names, preserve ordered duplicates, append unlisted boards in JS key order.
// Use a Set rather than repeated includes; only project scalar fields into the preview.
(() => {
  const {Index, Tags} = JSON.parse(indexText);
  const raw = JSON.parse(Index);
  if (Tags) {
    // core motion.ts sceneTiming/motionTimeline and motionTime.ts parseTime.
    const formats = [];
    for (const [name, format] of Object.entries(raw.formats ?? {})) {
      if (!/^[a-z][a-z0-9]{0,15}$/.test(name) || !Array.isArray(format?.size)) continue;
      const [w, h] = format.size.map(Number);
      if (w > 0 && w <= 7680 && h > 0 && h <= 7680) formats.push({name, w:Math.round(w), h:Math.round(h)});
    }
    if (!formats.length) formats.push({name:'wide', w:1920, h:1080});
    const ms = (v, fallback) => {
      const m = /^(\d+(?:\.\d+)?|\.\d+)(ms|s)?$/.exec((v ?? '').trim());
      return m && Math.round(Number(m[1]) * (m[2] === 'ms' ? 1 : 1000)) || fallback;
    };
    const ids = (raw.order ?? []).filter(id => Object.hasOwn(Tags, id));
    let total = 0;
    ids.forEach((id, i) => {
      const tag = Tags[id];
      const duration = ms(/\sdata-duration\s*=\s*"([^"]*)"/i.exec(tag)?.[1], 4000);
      const transition = /\sdata-transition\s*=\s*"([^"]*)"/i.exec(tag)?.[1];
      const [kind, time] = (transition ?? '').trim().split(/\s+/);
      const overlap = i + 1 < ids.length && ['fade','push','magic'].includes(kind) ? ms(time, 500) : 0;
      total += duration - Math.min(overlap, duration / 2);
    });
    const speed = Number(raw.speed);
    const rate = Number.isFinite(speed) && speed > 0 ? Math.min(4, Math.max(.25, speed)) : 1;
    return JSON.stringify({title:typeof raw.title === 'string' ? raw.title : 'Untitled', count:ids.length,
      preview:{kind:'motion', formats, seconds:Math.round(total / rate / 100) / 10}});
  }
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
