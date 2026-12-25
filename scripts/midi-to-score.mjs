#!/usr/bin/env node
/**
 * Turns a Standard MIDI File of one instrument (a piano piece) into a score
 * (`.design/music-score.md` §14): every voice becomes a `notes` part played once (`cue: "start"`),
 * simultaneous notes of equal length become chords, loudness becomes `@velocity` marks, and the
 * sustain pedal (CC 64) becomes the score's `pedal` row. It is a converter for a person or an agent
 * to start from, not an editor: the score is plain text afterwards.
 *
 *   node scripts/midi-to-score.mjs <in.mid> [--out scores/x.score.json] [--inst piano] [--grid 16]
 *        [--title "…"] [--key "C major"] [--meter 4] [--reverb 0.2] [--pedal 1bar]
 *
 * Times are put on a grid of 1/`grid` notes (16 by default; 32 for ornaments, 12 does not exist: a
 * triplet is not in the format yet). A note whose length is not a plain or dotted note value is
 * shortened to the next shorter one (the pedal and the sound's own decay cover the gap), and what
 * could not be written exactly is counted on stderr. A file with no pedal of its own (a typeset MIDI
 * often has none) can be given one with `--pedal 1bar`, which presses afresh every bar. A track is a hand (`rh`/`lh`) when there are two,
 * a part is a voice: a line that plays one thing at a time.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const input = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true);
if (!input) throw new Error('usage: midi-to-score.mjs <in.mid> [--out file] [--inst piano] [--grid 16] [--title t]');
const GRID = Number(flag('grid', 16));
const INST = flag('inst', 'piano');

// ---- a small Standard MIDI File reader
const buf = readFileSync(input);
let pos = 0;
const u32 = () => ((pos += 4), buf.readUInt32BE(pos - 4));
const u16 = () => ((pos += 2), buf.readUInt16BE(pos - 2));
if (buf.toString('latin1', 0, 4) !== 'MThd') throw new Error('not a MIDI file');
pos = 4;
u32();
u16();
const ntrk = u16();
const ppq = u16();
if (ppq & 0x8000) throw new Error('SMPTE time is not supported');
const tracks = [];
const tempos = [];
let meter = [4, 4];
for (let t = 0; t < ntrk; t++) {
  if (buf.toString('latin1', pos, pos + 4) !== 'MTrk') throw new Error('bad track');
  pos += 4;
  const size = u32();
  const last = pos + size;
  const body = { notes: [], pedal: [], name: '' };
  let tick = 0;
  let status = 0;
  const open = new Map();
  while (pos < last) {
    let d = 0;
    let b;
    do {
      b = buf[pos++];
      d = (d << 7) | (b & 0x7f);
    } while (b & 0x80);
    tick += d;
    if (buf[pos] & 0x80) status = buf[pos++];
    if (status === 0xff) {
      const type = buf[pos++];
      let len = 0;
      do {
        b = buf[pos++];
        len = (len << 7) | (b & 0x7f);
      } while (b & 0x80);
      const data = buf.subarray(pos, pos + len);
      pos += len;
      if (type === 0x51) tempos.push({ tick, mpq: (data[0] << 16) | (data[1] << 8) | data[2] });
      else if (type === 0x58) meter = [data[0], 2 ** data[1]];
      else if (type === 0x03 && !body.name) body.name = data.toString('latin1');
    } else if (status === 0xf0 || status === 0xf7) {
      let len = 0;
      do {
        b = buf[pos++];
        len = (len << 7) | (b & 0x7f);
      } while (b & 0x80);
      pos += len;
    } else {
      const kind = status & 0xf0;
      const a = buf[pos++];
      const v = kind === 0xc0 || kind === 0xd0 ? 0 : buf[pos++];
      const ch = status & 15;
      if (kind === 0x90 && v > 0) open.set(`${ch}:${a}`, { start: tick, vel: v, note: a });
      else if (kind === 0x80 || kind === 0x90) {
        const o = open.get(`${ch}:${a}`);
        if (o) {
          body.notes.push({ ...o, end: tick });
          open.delete(`${ch}:${a}`);
        }
      } else if (kind === 0xb0 && a === 64) body.pedal.push({ tick, down: v >= 64 });
    }
  }
  pos = last;
  tracks.push(body);
}
const withNotes = tracks.filter((t) => t.notes.length);
if (!withNotes.length) throw new Error('no notes');
const bpm = Math.round(6e7 / (tempos[0]?.mpq ?? 5e5));
if (new Set(tempos.map((t) => t.mpq)).size > 1) console.error(`warning: the tempo changes ${tempos.length} times; the score keeps the first (${bpm} bpm)`);
if (meter[1] !== 4 && !(meter[1] === 8 && meter[0] % 3 === 0)) console.error(`warning: meter ${meter.join('/')} is written as ${meter[0]}/4`);
const beatsPerBar = Number(flag('meter', meter[1] === 8 ? meter[0] / 2 : meter[0]));

// ---- quantise to the grid and split into voices
const unit = (ppq * 4) / GRID; // ticks per grid step
const q = (ticks) => Math.round(ticks / unit);
const stepsPerBeat = GRID / 4;
const VALUES = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48].filter((n) => (n * 4) / GRID <= 6); // in grid steps: plain and dotted values up to a dotted whole
let lost = 0;
const lenName = (n) => {
  // n grid steps → `/len` text; GRID steps per whole note
  const whole = GRID;
  for (const dot of ['', '.']) {
    const base = dot ? (n * 2) / 3 : n;
    if (Number.isInteger(base) && whole % base === 0 && [1, 2, 4, 8, 16, 32].includes(whole / base)) return `${whole / base}${dot}`;
  }
  return null;
};
const writable = [...new Set(Array.from({ length: GRID * 2 }, (_, i) => i + 1).filter((n) => lenName(n)))].sort((a, b) => b - a);

function voices(notes) {
  const evs = new Map();
  for (const n of notes) {
    const s = q(n.start);
    const e = Math.max(s + 1, q(n.end));
    const k = `${s}:${e}`;
    if (!evs.has(k)) evs.set(k, { s, e, notes: [], vel: 0 });
    const ev = evs.get(k);
    ev.notes.push(n.note);
    ev.vel = Math.max(ev.vel, n.vel);
  }
  const list = [...evs.values()].sort((a, b) => a.s - b.s || b.notes[0] - a.notes[0]);
  const lines = [];
  for (const ev of list) {
    // the line that ended latest but not after this start, and that is nearest in pitch
    let best = null;
    for (const l of lines) if (l.end <= ev.s && (!best || l.end > best.end || (l.end === best.end && Math.abs(l.last - ev.notes[0]) < Math.abs(best.last - ev.notes[0])))) best = l;
    if (!best) lines.push((best = { end: 0, last: ev.notes[0], evs: [] }));
    best.evs.push(ev);
    best.end = ev.e;
    best.last = ev.notes[0];
  }
  return lines;
}

const name = (n) => ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][n % 12] + (Math.floor(n / 12) - 1);
function text(line) {
  const out = [];
  let cursor = 0;
  let len = null;
  let vel = null;
  const bar = beatsPerBar * stepsPerBeat;
  const rest = (n) => {
    while (n > 0) {
      const w = writable.find((x) => x <= n);
      const l = lenName(w);
      out.push(l === len ? 'r' : `r/${l}`);
      len = l;
      cursor += w;
      n -= w;
    }
  };
  for (const ev of line.evs) {
    if (ev.s > cursor) rest(ev.s - cursor);
    const d = ev.e - ev.s;
    const w = writable.find((x) => x <= d);
    if (w !== d) lost++;
    const l = lenName(w);
    const v = Math.max(1, Math.min(127, ev.vel));
    if (vel == null || Math.abs(v - vel) > 3) {
      out.push(`@${v}`);
      vel = v;
    }
    const pitches = ev.notes.sort((a, b) => a - b).map(name);
    const tok = pitches.length === 1 ? pitches[0] : `[${pitches.join(' ')}]`;
    out.push(l === len ? tok : `${tok}/${l}`);
    len = l;
    cursor = ev.s + w;
  }
  return out.join(' ');
}

const parts = [];
const hands = withNotes.length === 2 ? ['rh', 'lh'] : withNotes.map((_, i) => `p${i + 1}`);
const order = withNotes.map((t, i) => ({ t, avg: t.notes.reduce((s, n) => s + n.note, 0) / t.notes.length })).sort((a, b) => b.avg - a.avg);
order.forEach(({ t }, hi) => {
  voices(t.notes).forEach((line, vi) => {
    parts.push({ id: `${hands[hi]}${vi + 1}`, inst: INST, pan: 0, vol: 1, notes: text(line), cue: 'start', pedal: true });
  });
});

// ---- the pedal row, in beats
const pedal = [];
const events = tracks.flatMap((t) => t.pedal).sort((a, b) => a.tick - b.tick);
let down = null;
for (const e of events) {
  if (e.down && down == null) down = e.tick;
  else if (!e.down && down != null) {
    const a = +(down / ppq).toFixed(3);
    const b = +(e.tick / ppq).toFixed(3);
    if (b > a) pedal.push(`${a}:${b}`);
    down = null;
  }
}
const lastEnd = Math.max(...withNotes.flatMap((t) => t.notes.map((n) => n.end)));
if (down != null) pedal.push(`${+(down / ppq).toFixed(3)}:${+(lastEnd / ppq).toFixed(3)}`);

const perPedal = flag('pedal');
const bars = Math.ceil(q(lastEnd) / (beatsPerBar * stepsPerBeat));
const score = {
  v: 1,
  synth: 1,
  title: flag('title', input.replace(/^.*\//, '').replace(/\.\w+$/, '')),
  bpm,
  meter: [beatsPerBar, 4],
  key: flag('key', 'C major'),
  ...(pedal.length ? { pedal: pedal.join(' ') } : {}),
  sections: [{ name: 'piece', bars, energy: 1 }],
  parts: pedal.length ? parts : parts.map(({ pedal: _p, ...p }) => (perPedal ? { ...p, pedal: perPedal } : p)),
  master: { volume: 0.85, fadeOut: 2, reverb: Number(flag('reverb', 0.2)) },
};
const json = JSON.stringify(score, null, 2);
const out = flag('out');
if (out) writeFileSync(out, json + '\n');
else console.log(json);
console.error(`${parts.length} voices, ${bars} bars at ${bpm} bpm, ${pedal.length} pedal presses${lost ? `, ${lost} notes shortened to a writable length` : ''}`);
