# Effect examples: seekable boards that draw from time

Twelve complete `$time` artboards to copy and adapt when no attribute or recipe says what a scene needs. Each is a whole `*.dc.html` file for a canvas project; import it into a piece (import menu → A page from another project) and set its tweaks through `data-props` on the embed (see "Artboards imported from a canvas" in the skill).

## The contract these all keep

- A frame is a pure function of `this.props.time` (ms). No `requestAnimationFrame`, `setInterval` / `setTimeout`, `Date.now()`, `new Date()`, `performance.now()`, `Math.random()`, CSS `animation` / `transition` / `@keyframes`: `check` reports each as an error, and export would show a different frame than the stage.

- Randomness is a seeded hash of an index (`hash(i)` below), never `Math.random`.

- Make the loop seamless: use whole turns / laps of `time % loop`, and say `"$time": {"loop": "6s", "still": "2s"}` (`still` is the moment shown when nothing plays it).

- Put every number a person might want to change in `data-props` (`editor`: `color` / `number` / `boolean`, with a `default`); they become the Tweaks panel and the embed's `data-props`. Three to five knobs, named for what they do.

- 3D here is plain CSS: `perspective` on the parent, `transform-style: preserve-3d` on what holds turned children, `rotateX` / `rotateY` / `translateZ` per element. A parent with `overflow`, `filter` or `opacity` below 1 flattens its children; keep those off the 3D parent. These render in MP4, GIF and the player; they do not go into Lottie or SVG.

- The root is a fixed `width` × `height` box (1920 × 1080 here), and `$preview` says the same.

A unit test (`packages/core/test/motionEffects.test.ts`) runs every example: it passes `check`, draws the same values at the same time however it is reached, and never produces a `NaN`.

## 1. drifting-blobs

Soft colour fields drifting: a calm backdrop under text. Props: two colours and a base.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Drifting blobs</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:{{base}}">
  <sc-for list="{{blobs}}" as="b" hint-placeholder-count="3">
    <div style="position:absolute;left:{{b.x}}px;top:{{b.y}}px;width:{{b.r}}px;height:{{b.r}}px;border-radius:50%;background:radial-gradient(closest-side,{{b.c}},transparent);opacity:{{b.o}}"></div>
  </sc-for>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"a":{"editor":"color","default":"#2f6fed"},"b":{"editor":"color","default":"#22d3ee"},"base":{"editor":"color","default":"#0b1020"},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const turn = (((this.props.time ?? 2000) % 6000) / 6000) * Math.PI * 2; // a whole turn per loop, so the loop is seamless
    const blobs = [[this.props.a, 0, 1100, 0.85], [this.props.b, 2.1, 900, 0.55], [this.props.a, 4.2, 800, 0.45]].map(([c, p, r, o]) => ({
      c, r, o, x: Math.round(700 + Math.cos(turn + p) * 420 - r / 2), y: Math.round(380 + Math.sin(turn + p) * 240 - r / 2),
    }));
    return { base: this.props.base, blobs };
  }
}
</script>
</body>
</html>
```

## 2. card-flip

A card turns over to show its other face: perspective, rotateY 0 to 180 with a lift, three parallax layers behind.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Card flip</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:linear-gradient(180deg,#eef1f7,#dfe5f1);perspective:1600px">
  <sc-for list="{{layers}}" as="l" hint-placeholder-count="3"><div style="position:absolute;left:{{l.x}}px;top:{{l.y}}px;width:{{l.r}}px;height:{{l.r}}px;border-radius:50%;background:{{l.c}};opacity:.8;filter:blur({{l.b}}px)"></div></sc-for>
  <div style="position:absolute;left:660px;top:250px;width:600px;height:580px;transform:rotateY({{ang}}deg) rotateX({{tilt}}deg);transform-style:preserve-3d">
    <div style="position:absolute;left:0;top:0;width:600px;height:580px;box-sizing:border-box;border-radius:48px;background:{{face}};box-shadow:0 {{lift}}px {{blur}}px rgba(22,24,29,.25);display:flex;align-items:center;justify-content:center;color:#fff;font:700 88px Inter,sans-serif;transform:{{fix}}">{{label}}</div>
  </div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"front":{"editor":"color","default":"#2f6fed"},"back":{"editor":"color","default":"#16a34a"},"sway":{"editor":"number","default":240},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const t = ((this.props.time ?? 2000) % 6000) / 6000;
    const f = Math.min(1, Math.max(0, (t - 0.15) / 0.5));
    const e = f < 0.5 ? 4 * f ** 3 : 1 - (-2 * f + 2) ** 3 / 2; // ease-in-out
    const lift = Math.sin(f * Math.PI), back = e > 0.5;
    const layers = [[0.2, '#c7d7fb', 300, 120, 480], [0.5, '#a6c0f7', 1000, 480, 320], [0.8, '#7fa4f2', 260, 640, 200]].map(([d, c, x, y, r]) => ({ x: Math.round(x + (t - 0.5) * -this.props.sway * d * 2), y, r, c, b: Math.round((1 - d) * 8) }));
    return { layers, ang: (e * 180).toFixed(1), tilt: (-6 * lift).toFixed(1), face: back ? this.props.back : this.props.front, lift: Math.round(40 + 80 * lift), blur: Math.round(60 + 80 * lift), fix: back ? 'rotateY(180deg)' : 'none', label: back ? 'After' : 'Before' };
  }
}
</script>
</body>
</html>
```

## 3. isometric-tiles

An isometric floor of tiles that rise in a wave: rotateX 60 and rotateZ 45 on a preserve-3d grid, translateZ per tile.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Isometric tiles</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#eef1f7;perspective:3200px">
  <div style="position:absolute;left:560px;top:260px;width:660px;height:660px;transform-style:preserve-3d;transform:rotateX(60deg) rotateZ(45deg)">
    <sc-for list="{{tiles}}" as="b" hint-placeholder-count="12">
      <div style="position:absolute;left:{{b.x}}px;top:{{b.y}}px;width:100px;height:100px;border-radius:10px;background:hsl({{hue}} 80% {{b.l}}%);transform:translateZ({{b.z}}px)"></div>
    </sc-for>
  </div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"hue":{"editor":"number","default":222},"wave":{"editor":"number","default":0.7},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const turn = (((this.props.time ?? 2000) % 6000) / 6000) * Math.PI * 2;
    const tiles = [];
    for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) {
      const lift = Math.max(0, Math.sin(turn - (i + j) * this.props.wave)); // the front of the wave travels along the diagonal
      tiles.push({ x: i * 112, y: j * 112, z: Math.round(lift * 90), l: Math.round(70 - lift * 20) });
    }
    return { tiles, hue: this.props.hue };
  }
}
</script>
</body>
</html>
```

## 4. ring-carousel

Cards standing round a ring that turns: rotateY(i x step) translateZ(r) on a preserve-3d ring.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Ring carousel</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#f2efe9;perspective:2200px">
  <div style="position:absolute;left:780px;top:300px;width:360px;height:480px;transform-style:preserve-3d;transform:translateZ(-760px) rotateY({{spin}}deg)">
    <sc-for list="{{cards}}" as="c" hint-placeholder-count="8">
      <div style="position:absolute;left:0;top:0;width:360px;height:480px;box-sizing:border-box;border-radius:28px;background:{{c.bg}};transform:rotateY({{c.a}}deg) translateZ(760px);display:flex;align-items:center;justify-content:center;color:#fff;font:800 120px Inter,sans-serif">{{c.n}}</div>
    </sc-for>
  </div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"count":{"editor":"number","default":8},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const n = Math.max(3, Math.round(this.props.count));
    const cards = Array.from({ length: n }, (_, i) => ({ a: (360 / n) * i, n: i + 1, bg: `hsl(${(i * 360) / n} 65% 52%)` }));
    return { cards, spin: ((((this.props.time ?? 2000) % 6000) / 6000) * -360).toFixed(2) };
  }
}
</script>
</body>
</html>
```

## 5. page-fold

A sheet folding shut like a book page: two halves, the right one rotateY about its left edge.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Page fold</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#e9edf5;perspective:2600px">
  <div style="position:absolute;left:480px;top:180px;width:480px;height:720px;background:#fff;box-shadow:0 30px 60px rgba(22,24,29,.15);display:flex;align-items:center;justify-content:center;font:800 64px Inter,sans-serif;color:#16181d">Left</div>
  <div style="position:absolute;left:960px;top:180px;width:480px;height:720px;transform-origin:left center;transform:rotateY({{ang}}deg);background:#f7f7f4;box-shadow:0 30px 60px rgba(22,24,29,{{shade}});display:flex;align-items:center;justify-content:center;font:800 64px Inter,sans-serif;color:#2f6fed">Right</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"fold":{"editor":"number","default":165},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const t = ((this.props.time ?? 2000) % 6000) / 6000;
    const k = t < 0.5 ? t * 2 : 2 - t * 2; // shut and back, so the loop is seamless
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    return { ang: (-e * this.props.fold).toFixed(2), shade: (0.1 + 0.2 * e).toFixed(2) };
  }
}
</script>
</body>
</html>
```

## 6. extrude-text

Fake 3D lettering: a stack of text-shadows gives thickness, and its direction swings with time.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Extruded text</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#f7f7f4;display:flex;align-items:center;justify-content:center">
  <div style="font:900 300px Inter,system-ui,sans-serif;letter-spacing:-8px;color:{{face}};text-shadow:{{shadow}}">DEPTH</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"face":{"editor":"color","default":"#2f6fed"},"depth":{"editor":"number","default":28},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const turn = (((this.props.time ?? 2000) % 6000) / 6000) * Math.PI * 2;
    const dx = Math.cos(turn) * 2.2, dy = 1.6 + Math.sin(turn) * 0.8;
    const layers = [];
    for (let k = 1; k <= this.props.depth; k++) layers.push(`${(dx * k).toFixed(1)}px ${(dy * k).toFixed(1)}px 0 hsl(222 70% ${Math.round(46 - (k / this.props.depth) * 22)}%)`);
    layers.push(`${(dx * this.props.depth).toFixed(1)}px ${(dy * this.props.depth + 30).toFixed(1)}px 50px rgba(22,24,29,.3)`);
    return { face: this.props.face, shadow: layers.join(',') };
  }
}
</script>
</body>
</html>
```

## 7. seeded-particles

Particles drifting up and twinkling. Randomness comes from a seeded hash of the index, so every frame is the same every time.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Seeded particles</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#0b1020">
  <sc-for list="{{dots}}" as="d" hint-placeholder-count="20">
    <div style="position:absolute;left:{{d.x}}px;top:{{d.y}}px;width:{{d.s}}px;height:{{d.s}}px;border-radius:50%;background:{{color}};opacity:{{d.o}}"></div>
  </sc-for>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"color":{"editor":"color","default":"#9bb8ff"},"count":{"editor":"number","default":90},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); } // a seeded stand-in for Math.random
  renderVals() {
    const t = (this.props.time ?? 2000) / 6000, dots = [];
    for (let i = 0; i < this.props.count; i++) {
      const rise = 1 + Math.floor(this.hash(i + 3) * 3); // whole laps per loop, so it repeats
      const y = (((this.hash(i * 2 + 1) - t * rise) % 1) + 1) % 1;
      dots.push({ x: Math.round(this.hash(i * 2) * 1920), y: Math.round(y * 1160 - 40), s: 3 + Math.round(this.hash(i + 9) * 6), o: (0.25 + 0.6 * Math.abs(Math.sin(t * Math.PI * 2 * rise + i))).toFixed(2) });
    }
    return { dots, color: this.props.color };
  }
}
</script>
</body>
</html>
```

## 8. starfield-parallax

Three layers of stars sliding at different speeds: the cheapest way to give a flat frame depth.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Starfield parallax</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:linear-gradient(180deg,#0b1020,#1b2a52)">
  <sc-for list="{{stars}}" as="s" hint-placeholder-count="30">
    <div style="position:absolute;left:{{s.x}}px;top:{{s.y}}px;width:{{s.r}}px;height:{{s.r}}px;border-radius:50%;background:#fff;opacity:{{s.o}}"></div>
  </sc-for>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); } // a seeded stand-in for Math.random
  renderVals() {
    const t = (this.props.time ?? 2000) / 6000, stars = [];
    [[1, 2, 0.35], [2, 4, 0.6], [3, 7, 0.95]].forEach(([laps, r, o], layer) => { // far layers lap once, near ones three times
      for (let i = 0; i < 40; i++) {
        const x = (((this.hash(layer * 100 + i) - t * laps) % 1) + 1) % 1;
        stars.push({ x: Math.round(x * 1920), y: Math.round(this.hash(layer * 100 + i + 50) * 1080), r, o });
      }
    });
    return { stars };
  }
}
</script>
</body>
</html>
```

## 9. ripple-rings

Rings spreading from a point, one after another: behind a mark or a button.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Ripple rings</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#f7f7f4">
  <sc-for list="{{rings}}" as="r" hint-placeholder-count="4">
    <div style="position:absolute;left:{{r.x}}px;top:{{r.y}}px;width:{{r.d}}px;height:{{r.d}}px;box-sizing:border-box;border-radius:50%;border:6px solid {{color}};opacity:{{r.o}}"></div>
  </sc-for>
  <div style="position:absolute;left:900px;top:480px;width:120px;height:120px;border-radius:60px;background:{{color}}"></div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"color":{"editor":"color","default":"#2f6fed"},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const t = ((this.props.time ?? 2000) % 6000) / 6000;
    const rings = [0, 1, 2, 3].map((k) => {
      const p = (t * 3 + k / 4) % 1; // three waves per loop, four rings apart
      const d = 120 + p * 900;
      return { d: Math.round(d), x: Math.round(960 - d / 2), y: Math.round(540 - d / 2), o: (1 - p).toFixed(2) };
    });
    return { rings, color: this.props.color };
  }
}
</script>
</body>
</html>
```

## 10. ring-progress

A progress ring filling to a value with a counting number: an SVG arc by stroke-dashoffset.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Ring progress</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#f7f7f4;display:flex;align-items:center;justify-content:center">
  <div style="position:relative;width:520px;height:520px">
    <svg width="520" height="520" viewBox="0 0 520 520" style="position:absolute;left:0;top:0;transform:rotate(-90deg)">
      <circle cx="260" cy="260" r="220" fill="none" stroke="#dfe5f1" stroke-width="44"/>
      <circle cx="260" cy="260" r="220" fill="none" stroke="{{color}}" stroke-width="44" stroke-linecap="round" stroke-dasharray="{{dash}}" stroke-dashoffset="{{off}}"/>
    </svg>
    <div style="position:absolute;left:0;top:0;width:520px;height:520px;display:flex;align-items:center;justify-content:center;font:800 150px Inter,sans-serif;color:#16181d">{{pct}}%</div>
  </div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"value":{"editor":"number","default":72},"color":{"editor":"color","default":"#2f6fed"},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const t = Math.min(1, ((this.props.time ?? 2000) % 6000) / 2400); // fills in 2.4 s, then holds
    const e = 1 - (1 - t) ** 3;
    const c = 2 * Math.PI * 220;
    return { dash: c.toFixed(1), off: (c * (1 - (this.props.value / 100) * e)).toFixed(1), pct: Math.round(this.props.value * e), color: this.props.color };
  }
}
</script>
</body>
</html>
```

## 11. perspective-floor

A grid floor rolling towards the viewer under a horizon: a rotateX plane whose background-position is time.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Perspective floor</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:linear-gradient(180deg,#0b1020 0%,#1b2a52 52%,#0b1020 52%);perspective:900px;perspective-origin:50% 52%">
  <div style="position:absolute;left:-1500px;top:560px;width:4920px;height:3600px;transform-origin:50% 0;transform:rotateX(78deg);background-color:transparent;background-image:linear-gradient({{line}} 3px,transparent 3px),linear-gradient(90deg,{{line}} 3px,transparent 3px);background-size:120px 120px;background-position:0 {{off}}px"></div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"line":{"editor":"color","default":"#5b8cff"},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const t = ((this.props.time ?? 2000) % 6000) / 6000;
    return { line: this.props.line, off: Math.round(t * 120 * 6) }; // six cells per loop: the pattern repeats every 120 px
  }
}
</script>
</body>
</html>
```

## 12. sine-waves

Layered waves as SVG paths built from sine sums: a chart-like backdrop or a sound feeling.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sine waves</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:Inter,system-ui,sans-serif}
</style>
</helmet>
<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:#f7f7f4">
  <svg width="1920" height="900" viewBox="0 90 1920 900" style="position:absolute;left:0;top:90px">
    <sc-for list="{{waves}}" as="w" hint-placeholder-count="3"><path d="{{w.d}}" fill="none" stroke="{{w.c}}" stroke-width="{{w.s}}" stroke-linecap="round" opacity="{{w.o}}"/></sc-for>
  </svg>
  <div style="position:absolute;left:96px;top:72px;font:800 56px Inter,sans-serif;color:#16181d">Signal</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"amp":{"editor":"number","default":120},"hue":{"editor":"number","default":222},"$time":{"loop":"6s","still":"2s"},"$preview":{"width":1920,"height":1080}}'>
class Component extends DCLogic {
  // drawn from this.props.time (ms) alone
  renderVals() {
    const turn = (((this.props.time ?? 2000) % 6000) / 6000) * Math.PI * 2;
    const waves = [0, 1, 2].map((k) => {
      let d = '';
      for (let i = 0; i <= 96; i++) {
        const x = (i / 96) * 1920, u = (i / 96) * Math.PI * 2;
        const y = 540 + (k - 1) * 90 + this.props.amp * (Math.sin(u * (1 + k) + turn * (k + 1)) * 0.7 + Math.sin(u * 2.5 - turn) * 0.3);
        d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `;
      }
      return { d, c: `hsl(${this.props.hue + k * 18} 80% ${55 - k * 8}%)`, s: 10 - k * 2, o: (1 - k * 0.2).toFixed(2) };
    });
    return { waves };
  }
}
</script>
</body>
</html>
```
