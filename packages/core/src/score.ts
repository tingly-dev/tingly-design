/**
 * A soundtrack the agent writes as text: `scores/<id>.score.json`. This file is the whole format and
 * its pure logic (`.design/music-score.md`): parse, check, and expand a score into timed note events
 * plus its beat table. Turning events into samples is `@dc/export`'s synthesizer; nothing here
 * touches audio, the file system or a clock, so Node, the browser and Go (through Goja) read a
 * score the same way.
 *
 * The score is the source and the sound is derived from it: one score and one synth version always
 * give the same events, so the preview, the browser export and the server's ffmpeg export agree.
 */

/** The synthesizer versions the renderer keeps. A score names the one it was written against. */
export const SYNTH_VERSION = 1;

export const SCORE_MIN_BPM = 30;
export const SCORE_MAX_BPM = 300;
/** A score is background music: past ten minutes something is wrong (and the render would be slow). */
export const SCORE_MAX_SECONDS = 600;
/** The renderer has fifteen channels for pitched parts; drums share the tenth. */
export const SCORE_MAX_PITCHED_PARTS = 15;

/**
 * The instruments of synth version 1, by the name a score uses, and what plays them: a General MIDI
 * program of the sound bank the renderer ships (`packages/export/assets/score-bank.sf3`, a cut of
 * MuseScore General, MIT; `.design/music-score.md`), or, for `drums.*`, a drum kit of the same bank.
 */
export const SCORE_INSTRUMENTS = {
  'pad.warm': { program: 89 },
  'pad.halo': { program: 94 },
  'pad.crystal': { program: 98 },
  'keys.ep': { program: 4 },
  // the acoustic piano is its own pack (`score-piano.sf3`), loaded only for a score that plays it
  piano: { program: 0 },
  pluck: { program: 24 },
  'strings.pizz': { program: 45 },
  bell: { program: 14 },
  'bass.sub': { program: 38 },
  'bass.synth': { program: 39 },
  'lead.square': { program: 80 },
  'lead.saw': { program: 81 },
  'drums.808': { program: 25, drums: true },
  'drums.electronic': { program: 24, drums: true },
  'drums.standard': { program: 0, drums: true },
  // added within synth 1: a score that does not name them sounds exactly as before
  'strings.ens': { program: 49 },
  'strings.fast': { program: 48 },
  'strings.trem': { program: 44 },
  'strings.cello': { program: 42 },
  harp: { program: 46 },
  'brass.trumpet': { program: 56 },
  'brass.trombone': { program: 57 },
  'brass.horn': { program: 60 },
  'brass.synth': { program: 62 },
  'choir.aahs': { program: 52 },
  'choir.oohs': { program: 53 },
  'voice.synth': { program: 54 },
  timpani: { program: 47 },
  taiko: { program: 116 },
  'hit.orch': { program: 55 },
  glock: { program: 9 },
  vibes: { program: 11 },
  marimba: { program: 12 },
  celesta: { program: 8 },
  musicbox: { program: 10 },
  kalimba: { program: 108 },
  woodblock: { program: 115 },
  'synth.drum': { program: 118 },
  'pad.soundtrack': { program: 97 },
  'fx.reverse': { program: 119 },
  'fx.sea': { program: 122 },
  'fx.breath': { program: 121 },
  'drums.orchestra': { program: 48, drums: true },
} as const satisfies Record<string, { program: number; drums?: true }>;
export type ScoreInstrument = keyof typeof SCORE_INSTRUMENTS;
const instOf = (name: unknown): { program: number; drums?: true } | undefined => (typeof name === 'string' && Object.prototype.hasOwnProperty.call(SCORE_INSTRUMENTS, name) ? SCORE_INSTRUMENTS[name as ScoreInstrument] : undefined);

/** The voices of a drum kit, as a `pattern` writes them. */
export const DRUM_VOICES = ['kick', 'snare', 'clap', 'hat', 'ohat', 'tom', 'rim', 'shaker', 'tamb', 'cowbell', 'crash', 'ride', 'tri', 'wood', 'woodlo', 'claves', 'conga', 'bongo', 'cabasa', 'maracas'] as const;
/** The General MIDI percussion key each voice sits on. */
const DRUM_KEY: Record<(typeof DRUM_VOICES)[number], number> = { kick: 36, snare: 38, clap: 39, hat: 42, ohat: 46, tom: 45, rim: 37, shaker: 82, tamb: 54, cowbell: 56, crash: 49, ride: 51, tri: 81, wood: 76, woodlo: 77, claves: 75, conga: 63, bongo: 60, cabasa: 69, maracas: 70 };

export interface ScoreSection {
  /** The section's name, as the beat table and `in` lists call it. */
  name: string;
  bars: number;
  /** 0–1: how loud and busy the music is here. Default 0.7. */
  energy?: number;
  /**
   * A swell across the section: `"up"` (a crescendo, from 0.2 to full), `"down"`, or `[from, to]`
   * (0–1, a multiplier of the loudness). Every part that plays here follows it; absent means level.
   */
  ramp?: ScoreRamp;
}

/** A change of level across a section: see {@link ScoreSection.ramp}. */
export type ScoreRamp = 'up' | 'down' | [number, number];
/** A sweep of a low-pass filter across a section: `"open"` (dark to bright), `"close"`, or `[from, to]` (0 closed to 1 open). */
export type ScoreSweep = 'open' | 'close' | [number, number];

export interface ScorePart {
  id: string;
  inst: string;
  /** `"*"` (default) or the names of the sections it plays in. */
  in?: '*' | string[];
  /** 0–1, default 1. */
  vol?: number;
  /** −1 (left) to 1 (right), default 0. */
  pan?: number;
  mute?: boolean;
  /** Drums: voice → a row of 16th notes (`x` hit, `X` accent, `.` rest) that loops. */
  pattern?: Record<string, string>;
  /** Roman-numeral chords in the key, space separated: `"i VI III VII"`. */
  chords?: string;
  /** How long each chord lasts: `"1bar"` (default), `"2bar"`, `"1/2bar"`, `"2beat"`. */
  per?: string;
  /** Chords: `"sustain"` (default), `"arp"` (8th notes up the chord) or `"rhythm"` (the `rhythm` row). */
  style?: 'sustain' | 'arp' | 'rhythm';
  /** Chords: `"close"` (default) or `"open"`. */
  voicing?: 'close' | 'open';
  /** A row of 16th notes. Bass: `x` root, `f` fifth, `o` octave; chords with style `rhythm`: `x` hit. */
  rhythm?: string;
  /** Bass: the id of the chord part whose chords it plays the roots of. */
  follow?: string;
  /** A line: `"A4/8 C5/8 E5/4 r/4"`; it loops over the part's sections. */
  notes?: string;
  /** Octaves up or down, −2 to 2. */
  oct?: number;
  /** Like a section's `ramp`, for this part only, in every section it plays in (it multiplies the section's). Not for drums, which take it as hit strength. */
  ramp?: ScoreRamp;
  /** The part's low-pass filter moves across each section it plays in (a riser's open filter). Pitched parts only. */
  sweep?: ScoreSweep;
  /** 0–1: how far the part dips on every kick of the score's drums and comes back over half a beat (side-chain pumping). Pitched parts only. */
  duck?: number;
  /**
   * The sustain pedal of a pitched part: `"1bar"` / `"2beat"` / `"1/2bar"` lifts and presses it at
   * the start of every such stretch, `"0:3.9 4:7.9"` presses it from beat 0 to 3.9 and from 4 to 7.9
   * (beats from the score's start), `true` uses the score's own `pedal` row. Held notes ring on
   * after their key is let go; a new press lets the old sound go.
   */
  pedal?: true | string;
  /** Notes: play the line once per stretch of sections, at its `"start"`, or ending exactly at its `"end"` (a riser into the drop, an impact on the downbeat), instead of looping it. */
  cue?: 'start' | 'end';
}

export interface Score {
  v: 1;
  /** The synthesizer version this was written for; absent means 1. */
  synth?: number;
  title?: string;
  bpm: number;
  /** `[beats, 4]`; default `[4, 4]`. */
  meter?: [number, number];
  /** `"A minor"`, `"C major"`, `"F# minor"`, `"Bb major"`; default `"C major"`. */
  key?: string;
  /** 0–1: how late the odd 16th notes fall. Default 0. */
  swing?: number;
  /** Pedal presses in beats from the start, `"0:3.9 4:7.9"`, for the parts that say `pedal: true`. */
  pedal?: string;
  sections: ScoreSection[];
  parts: ScorePart[];
  master?: { volume?: number; fadeOut?: number; reverb?: number };
}

export interface ScoreIssue {
  level: 'error' | 'warning';
  /** `score-bad-bpm`, `score-bad-chord`, … (worded in the `cli` i18n area). */
  code: string;
  /** Where in the file: `parts[2].chords`. */
  path: string;
  params?: Record<string, string | number>;
}

/** `scores/<id>.score.json`: the one place a project keeps a score. */
export function isScorePath(rel: string): boolean {
  return /^scores\/[A-Za-z0-9_-][A-Za-z0-9_-]{0,63}\.score\.json$/.test(rel);
}

// ------------------------------------------------------------------ music theory

const PITCH_CLASS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DEGREE: Record<string, number> = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };

/** `"A minor"` → tonic pitch class and mode; null when it cannot be read. */
export function parseKey(key: string | undefined): { tonic: number; minor: boolean } | null {
  const m = /^\s*([A-Ga-g])([#b]?)\s*(major|maj|minor|min|m)?\s*$/.exec(key ?? 'C major');
  if (!m) return null;
  const mode = (m[3] ?? 'major').toLowerCase();
  const shift = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return { tonic: (PITCH_CLASS[m[1].toLowerCase()] + shift + 12) % 12, minor: mode === 'minor' || mode === 'min' || mode === 'm' };
}

export interface Chord {
  /** Root pitch class 0–11. */
  root: number;
  /** Semitones above the root, root first. */
  tones: number[];
}

/** One roman numeral in a key: `VI`, `bVII`, `V7`, `ii°`, `Imaj7`, `Isus4`. */
export function parseChord(token: string, key: { tonic: number; minor: boolean }): Chord | null {
  const m = /^([b#]?)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(maj7|7|°|o|dim|sus4|sus2)?$/.exec(token);
  if (!m) return null;
  const upper = m[2] === m[2].toUpperCase();
  const scale = key.minor ? MINOR : MAJOR;
  const shift = m[1] === '#' ? 1 : m[1] === 'b' ? -1 : 0;
  const root = (key.tonic + scale[DEGREE[m[2].toLowerCase()]] + shift + 12) % 12;
  const q = m[3] ?? '';
  let tones = upper ? [0, 4, 7] : [0, 3, 7];
  if (q === '°' || q === 'o' || q === 'dim') tones = [0, 3, 6];
  else if (q === 'sus4') tones = [0, 5, 7];
  else if (q === 'sus2') tones = [0, 2, 7];
  else if (q === '7') tones = [...tones, 10];
  else if (q === 'maj7') tones = [...tones, 11];
  return { root, tones };
}

/** `"C#5"`, `"Bb3"` → MIDI note number (C4 = 60); null when it cannot be read. */
export function parsePitch(name: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name);
  if (!m) return null;
  const shift = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const midi = (Number(m[3]) + 1) * 12 + PITCH_CLASS[m[1].toLowerCase()] + shift;
  return midi >= 0 && midi <= 127 ? midi : null;
}

interface Tok {
  /** MIDI note, or null for a rest. For a chord, its lowest-written first note. */
  note: number | null;
  /** The other notes of a chord (`[C4 E4 G4]/2`). */
  more?: number[];
  /** Length in beats (a quarter note is 1). */
  beats: number;
  /** 1–127 when a `@72` before the note set one. */
  vel?: number;
}

/**
 * `"A4/8 C5/8 E5/4. r/4"`: a note is `pitch/length`; a length stays until changed (4 to start); `.` dots it.
 * `[C4 E4 G4]/2` is a chord, `@72` sets how hard the notes after it are struck (1–127, until the next
 * `@`), and `|` is only a bar line for the reader.
 */
export function parseNotes(text: string): Tok[] | null {
  const out: Tok[] = [];
  let len = 4;
  let dot = false;
  let vel: number | undefined;
  for (const raw of text.match(/\[[^\]]*\](?:\/[0-9.]+)?|\S+/g) ?? []) {
    if (raw === '|') continue;
    if (raw[0] === '@') {
      const v = Number(raw.slice(1));
      if (!/^@\d{1,3}$/.test(raw) || v < 1 || v > 127) return null;
      vel = v;
      continue;
    }
    const chord = raw[0] === '[';
    const slash = raw.lastIndexOf('/');
    const name = chord ? raw.slice(1, raw.indexOf(']')) : slash < 0 ? raw : raw.slice(0, slash);
    const l = chord ? (raw.indexOf(']') + 1 < raw.length ? raw.slice(raw.indexOf(']') + 2) : undefined) : slash < 0 ? undefined : raw.slice(slash + 1);
    if (l !== undefined) {
      const m = /^(1|2|4|8|16|32)(\.?)$/.exec(l);
      if (!m) return null;
      len = Number(m[1]);
      dot = m[2] === '.';
    }
    const beats = (4 / len) * (dot ? 1.5 : 1);
    if (chord) {
      const pitches = name.split(/[\s,]+/).filter(Boolean).map(parsePitch);
      if (!pitches.length || pitches.some((x) => x == null)) return null;
      const [first, ...rest] = pitches as number[];
      out.push({ note: first, ...(rest.length ? { more: rest } : {}), beats, ...(vel != null ? { vel } : {}) });
      continue;
    }
    const note = name === 'r' || name === 'R' ? null : parsePitch(name);
    if (name !== 'r' && name !== 'R' && note == null) return null;
    out.push({ note, beats, ...(vel != null && note != null ? { vel } : {}) });
  }
  return out.length ? out : null;
}

/**
 * A pedal as the beats it is down: `{ per }` (pressed afresh every `per` beats) or `{ spans }`
 * (`[down, up]` pairs of beats from the score's start); null when it cannot be read.
 */
export function parsePedal(text: unknown, beatsPerBar: number): { per: number } | { spans: [number, number][] } | null {
  if (typeof text !== 'string') return null;
  const per = parsePer(text, beatsPerBar);
  if (per != null) return { per };
  const spans: [number, number][] = [];
  for (const tok of text.trim().split(/\s+/)) {
    const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(tok);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (!(b > a) || (spans.length && a < spans[spans.length - 1][1])) return null;
    spans.push([a, b]);
  }
  return spans.length ? { spans } : null;
}

/** `"1bar"`, `"2bar"`, `"1/2bar"`, `"2beat"` → beats, given beats per bar; null when it cannot be read. */
export function parsePer(per: string | undefined, beatsPerBar: number): number | null {
  const m = /^(\d+(?:\/\d+)?)(bar|beat)s?$/.exec((per ?? '1bar').trim());
  if (!m) return null;
  const [a, b] = m[1].split('/').map(Number);
  const n = b ? a / b : a;
  const beats = m[2] === 'bar' ? n * beatsPerBar : n;
  return beats > 0 && Number.isFinite(beats) ? beats : null;
}

/** A ramp as `[from, to]` multipliers, or null when it cannot be read. */
export function rampOf(r: unknown): [number, number] | null {
  if (r === 'up') return [0.2, 1];
  if (r === 'down') return [1, 0.2];
  return Array.isArray(r) && r.length === 2 && r.every((v) => fin(v) && v >= 0 && v <= 1) ? [r[0], r[1]] : null;
}
/** A filter sweep as `[from, to]` openness, or null when it cannot be read. */
export function sweepOf(r: unknown): [number, number] | null {
  if (r === 'open') return [0.12, 1];
  if (r === 'close') return [1, 0.12];
  return Array.isArray(r) && r.length === 2 && r.every((v) => fin(v) && v >= 0 && v <= 1) ? [r[0], r[1]] : null;
}

const ROW_RE = /^[xX.]+$/;
const BASS_ROW_RE = /^[xXfo.]+$/;

// ------------------------------------------------------------------ parse and check

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A score from a file's text; `null` when it is not a JSON object. Missing parts are left for {@link scoreIssues}. */
export function parseScore(text: string | undefined): Score | null {
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
  if (!isObj(raw)) return null;
  const s = raw as unknown as Score;
  return { ...s, v: 1, bpm: s.bpm, sections: Array.isArray(s.sections) ? s.sections : [], parts: Array.isArray(s.parts) ? s.parts : [] };
}

/** Everything wrong with a score, each with the field it is in. An empty list means {@link expandScore} can read it. */
export function scoreIssues(s: Score): ScoreIssue[] {
  const out: ScoreIssue[] = [];
  const err = (code: string, path: string, params?: ScoreIssue['params']) => out.push({ level: 'error', code, path, params });
  const warn = (code: string, path: string, params?: ScoreIssue['params']) => out.push({ level: 'warning', code, path, params });
  if (!fin(s.bpm) || s.bpm < SCORE_MIN_BPM || s.bpm > SCORE_MAX_BPM) err('score-bad-bpm', 'bpm', { min: SCORE_MIN_BPM, max: SCORE_MAX_BPM });
  if (s.synth != null && s.synth !== SYNTH_VERSION) err('score-bad-synth', 'synth', { synth: String(s.synth), have: SYNTH_VERSION });
  if (s.meter != null && !(Array.isArray(s.meter) && Number.isInteger(s.meter[0]) && s.meter[0] >= 1 && s.meter[0] <= 12 && s.meter[1] === 4)) err('score-bad-meter', 'meter');
  const key = parseKey(s.key);
  if (!key) err('score-bad-key', 'key', { key: String(s.key) });
  if (s.swing != null && !(fin(s.swing) && s.swing >= 0 && s.swing <= 1)) err('score-bad-swing', 'swing');
  const beatsPerBar = Array.isArray(s.meter) && Number.isInteger(s.meter[0]) ? s.meter[0] : 4;
  if (s.pedal != null && !parsePedal(s.pedal, beatsPerBar)) err('score-bad-pedal', 'pedal');

  const names = new Set<string>();
  if (!s.sections.length) err('score-no-sections', 'sections');
  s.sections.forEach((sec, i) => {
    const at = `sections[${i}]`;
    if (!isObj(sec) || typeof sec.name !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(sec.name)) return void err('score-bad-section', at);
    if (names.has(sec.name)) err('score-dup-section', `${at}.name`, { name: sec.name });
    names.add(sec.name);
    if (!Number.isInteger(sec.bars) || sec.bars < 1 || sec.bars > 512) err('score-bad-section-bars', `${at}.bars`);
    if (sec.energy != null && !(fin(sec.energy) && sec.energy >= 0 && sec.energy <= 1)) err('score-bad-energy', `${at}.energy`);
    if (sec.ramp != null && !rampOf(sec.ramp)) err('score-bad-ramp', `${at}.ramp`);
  });
  if (fin(s.bpm) && s.bpm > 0) {
    const seconds = (s.sections.reduce((n, x) => n + (Number.isInteger(x?.bars) ? x.bars : 0), 0) * beatsPerBar * 60) / s.bpm;
    if (seconds > SCORE_MAX_SECONDS) err('score-too-long', 'sections', { seconds: Math.round(seconds), max: SCORE_MAX_SECONDS });
  }

  if (!s.parts.length) err('score-no-parts', 'parts');
  const ids = new Map<string, number>();
  s.parts.forEach((p, i) => {
    if (isObj(p) && typeof p.id === 'string' && !ids.has(p.id)) ids.set(p.id, i);
  });
  s.parts.forEach((p, i) => {
    const at = `parts[${i}]`;
    if (!isObj(p) || typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(p.id)) return void err('score-bad-part', at);
    if (ids.get(p.id) !== i) err('score-dup-part', `${at}.id`, { id: p.id });
    const drums = instOf(p.inst)?.drums === true;
    if (!instOf(p.inst)) err('score-bad-inst', `${at}.inst`, { inst: String(p.inst), list: Object.keys(SCORE_INSTRUMENTS).join(', ') });
    if (p.in != null && p.in !== '*') {
      if (!Array.isArray(p.in)) err('score-bad-in', `${at}.in`);
      else for (const n of p.in) if (!names.has(n)) err('score-bad-in', `${at}.in`, { name: String(n) });
    }
    if (p.vol != null && !(fin(p.vol) && p.vol >= 0 && p.vol <= 1)) err('score-bad-vol', `${at}.vol`);
    if (p.pan != null && !(fin(p.pan) && p.pan >= -1 && p.pan <= 1)) err('score-bad-pan', `${at}.pan`);
    if (p.oct != null && !(Number.isInteger(p.oct) && p.oct >= -2 && p.oct <= 2)) err('score-bad-oct', `${at}.oct`);
    if (p.ramp != null && !rampOf(p.ramp)) err('score-bad-ramp', `${at}.ramp`);
    if (p.sweep != null && !sweepOf(p.sweep)) err('score-bad-sweep', `${at}.sweep`);
    if (p.duck != null && !(fin(p.duck) && p.duck >= 0 && p.duck <= 1)) err('score-bad-duck', `${at}.duck`);
    if (p.pedal != null && !drums && p.pedal !== true && !parsePedal(p.pedal, beatsPerBar)) err('score-bad-pedal', `${at}.pedal`);
    if (p.pedal === true && s.pedal == null) err('score-bad-pedal', `${at}.pedal`);
    if (p.pedal != null && drums) warn('score-drums-control', at, { id: p.id });
    if (p.cue != null && (p.cue !== 'start' && p.cue !== 'end' || p.notes == null)) err('score-bad-cue', `${at}.cue`);
    if (drums && (p.sweep != null || p.duck != null)) warn('score-drums-control', at, { id: p.id });
    const kinds = (['pattern', 'chords', 'notes', 'follow'] as const).filter((k) => p[k] != null);
    if (kinds.length === 0) warn('score-no-content', at, { id: p.id });
    if (kinds.length > 1) err('score-part-mixed', at, { id: p.id, fields: kinds.join(', ') });
    if (drums && (p.chords != null || p.notes != null || p.follow != null)) err('score-drums-pitched', at, { id: p.id });
    if (!drums && p.pattern != null) err('score-pitched-pattern', `${at}.pattern`, { id: p.id });
    if (p.pattern != null) {
      if (!isObj(p.pattern)) err('score-bad-pattern', `${at}.pattern`);
      else
        for (const [voice, row] of Object.entries(p.pattern)) {
          if (!(DRUM_VOICES as readonly string[]).includes(voice)) err('score-bad-voice', `${at}.pattern.${voice}`, { voice, list: DRUM_VOICES.join(', ') });
          else if (typeof row !== 'string' || !ROW_RE.test(row)) err('score-bad-pattern', `${at}.pattern.${voice}`);
        }
    }
    if (p.chords != null) {
      const tokens = typeof p.chords === 'string' ? p.chords.split(/[\s|]+/).filter(Boolean) : [];
      if (!tokens.length) err('score-bad-chord', `${at}.chords`, { chord: '' });
      else if (key) for (const t of tokens) if (!parseChord(t, key)) err('score-bad-chord', `${at}.chords`, { chord: t });
      if (parsePer(p.per, beatsPerBar) == null) err('score-bad-per', `${at}.per`, { per: String(p.per) });
    }
    if (p.style != null && !['sustain', 'arp', 'rhythm'].includes(p.style)) err('score-bad-style', `${at}.style`);
    if (p.voicing != null && !['close', 'open'].includes(p.voicing)) err('score-bad-voicing', `${at}.voicing`);
    if (p.rhythm != null && (typeof p.rhythm !== 'string' || !(p.follow != null ? BASS_ROW_RE : ROW_RE).test(p.rhythm))) err('score-bad-rhythm', `${at}.rhythm`);
    if (p.style === 'rhythm' && p.rhythm == null) err('score-bad-rhythm', `${at}.rhythm`);
    if (p.follow != null) {
      const target = typeof p.follow === 'string' ? s.parts[ids.get(p.follow) ?? -1] : undefined;
      if (!target || target.chords == null) err('score-follow-missing', `${at}.follow`, { follow: String(p.follow) });
    }
    if (p.notes != null && (typeof p.notes !== 'string' || !parseNotes(p.notes))) err('score-bad-note', `${at}.notes`);
  });
  const kits = new Set(s.parts.filter((p) => isObj(p) && instOf(p.inst)?.drums).map((p) => p.inst));
  if (kits.size > 1) err('score-drum-kits', 'parts', { kits: [...kits].join(', ') });
  const pitched = s.parts.filter((p) => isObj(p) && instOf(p.inst) && !instOf(p.inst)?.drums).length;
  if (pitched > SCORE_MAX_PITCHED_PARTS) err('score-too-many-parts', 'parts', { max: SCORE_MAX_PITCHED_PARTS });
  if (s.master != null) {
    const m = s.master;
    if (m.volume != null && !(fin(m.volume) && m.volume >= 0 && m.volume <= 1)) err('score-bad-master', 'master.volume');
    if (m.fadeOut != null && !(fin(m.fadeOut) && m.fadeOut >= 0)) err('score-bad-master', 'master.fadeOut');
    if (m.reverb != null && !(fin(m.reverb) && m.reverb >= 0 && m.reverb <= 1)) err('score-bad-master', 'master.reverb');
  }
  return out;
}

// ------------------------------------------------------------------ expand

/** One thing to sound: a pitch or a drum voice, when, for how long, how hard. Times are seconds. */
export interface ScoreEvent {
  at: number;
  dur: number;
  /** Index into {@link ScoreExpanded.parts}. */
  part: number;
  /** MIDI note number (General MIDI percussion key for a drum voice). */
  note: number;
  /** 0–1. */
  vel: number;
}

/** A MIDI controller change on a pitched part's channel: 11 is expression (level), 64 the sustain pedal (127 down, 0 up), 74 the filter's brightness (64 = open). Times are seconds. */
export interface ScoreControl {
  at: number;
  part: number;
  cc: 11 | 64 | 74;
  value: number;
}

export interface ScoreExpanded {
  synth: number;
  bpm: number;
  /** Seconds the sections add up to. */
  duration: number;
  parts: { id: string; inst: string; /** General MIDI program (the kit's, for drums) */ program: number; drums: boolean; vol: number; pan: number }[];
  /** Sorted by `at`, then part. */
  events: ScoreEvent[];
  /** Level and filter moves of the pitched parts, sorted by `at`; absent when the score has none. */
  controls?: ScoreControl[];
  master: { volume: number; fadeOut: number; reverb: number };
}

/** Seconds a score lasts. */
export function scoreDuration(s: Score): number {
  const beats = Array.isArray(s.meter) ? s.meter[0] : 4;
  return (s.sections.reduce((n, x) => n + x.bars, 0) * beats * 60) / s.bpm;
}

const energyOf = (sec: ScoreSection) => (fin(sec.energy) ? sec.energy : 0.7);
/** What energy does to loudness: a quiet section is still heard. */
const energyGain = (e: number) => 0.55 + 0.45 * e;

/**
 * Notes for a score that {@link scoreIssues} found no errors in. Everything is computed in beats
 * and turned into seconds once, so the same score gives the same numbers on every engine.
 */
export function expandScore(s: Score): ScoreExpanded {
  const beatsPerBar = Array.isArray(s.meter) ? s.meter[0] : 4;
  const spb = 60 / s.bpm;
  const key = parseKey(s.key) ?? { tonic: 0, minor: false };
  const swing = s.swing ?? 0;
  const sixteenth = 0.25;
  // sections on the timeline, in beats
  let cursor = 0;
  const secs = s.sections.map((x) => {
    const at = cursor;
    cursor += x.bars * beatsPerBar;
    return { name: x.name, at, end: cursor, energy: energyOf(x), ramp: rampOf(x.ramp) };
  });
  const totalBeats = cursor;
  const parts = s.parts.map((p) => ({ id: p.id, inst: p.inst, program: instOf(p.inst)?.program ?? 0, drums: instOf(p.inst)?.drums === true, vol: p.vol ?? 1, pan: p.pan ?? 0 }));
  const events: ScoreEvent[] = [];
  const kicks: number[] = [];
  /** the multiplier a section's and a part's ramps give at `beat` */
  const lerp = (r: [number, number] | null, from: number, to: number, beat: number) => (r ? r[0] + (r[1] - r[0]) * Math.min(1, Math.max(0, (beat - from) / Math.max(1e-9, to - from))) : 1);
  const rampAt = (p: ScorePart, beat: number) => {
    const sec = secs.find((x) => beat >= x.at - 1e-9 && beat < x.end - 1e-9);
    return sec ? lerp(sec.ramp, sec.at, sec.end, beat) * lerp(rampOf(p.ramp), sec.at, sec.end, beat) : 1;
  };
  const emit = (part: number, atBeat: number, durBeats: number, vel: number, note: number) => {
    if (atBeat >= totalBeats - 1e-9) return;
    const end = Math.min(totalBeats, atBeat + durBeats);
    events.push({ at: atBeat * spb, dur: (end - atBeat) * spb, part, note, vel: Math.min(1, Math.max(0, vel)) });
  };
  /** the 16th at `beat` falls late when it is an odd one and the score swings */
  const swung = (beat: number) => (Math.round(beat / sixteenth) % 2 === 1 ? swing * 0.5 * sixteenth : 0);

  const chordsOf = (p: ScorePart) => {
    const per = parsePer(p.per, beatsPerBar) ?? beatsPerBar;
    const list = (p.chords ?? '').split(/[\s|]+/).filter(Boolean).map((t) => parseChord(t, key)).filter((c): c is Chord => !!c);
    return { per, list, at: (beat: number) => list[Math.floor(beat / per + 1e-9) % list.length] };
  };

  s.parts.forEach((p, pi) => {
    if (p.mute) return;
    const names = p.in == null || p.in === '*' ? null : new Set(p.in);
    const active = secs.filter((x) => !names || names.has(x.name));
    if (!active.length) return;
    const octShift = (p.oct ?? 0) * 12;
    if (p.pattern) {
      for (const sec of active) {
        for (const [voice, row] of Object.entries(p.pattern)) {
          if (!row) continue;
          for (let t = sec.at; t < sec.end - 1e-9; t += sixteenth) {
            const ch = row[Math.round(t / sixteenth) % row.length];
            if (ch === '.') continue;
            const at = t + swung(t);
            if (voice === 'kick') kicks.push(at);
            emit(pi, at, sixteenth * 2, (ch === 'X' ? 1 : 0.8) * energyGain(sec.energy) * rampAt(p, t), DRUM_KEY[voice as (typeof DRUM_VOICES)[number]] ?? 36);
          }
        }
      }
    } else if (p.chords) {
      const c = chordsOf(p);
      if (!c.list.length) return;
      for (const sec of active) {
        const rhythm = p.rhythm && p.rhythm.length ? p.rhythm : 'x...............';
        const vel = 0.7 * energyGain(sec.energy);
        // chord changes are aligned to the score, so a part that comes in later joins mid-progression
        for (let t = sec.at; t < sec.end - 1e-9; ) {
          const next = Math.min(sec.end, (Math.floor(t / c.per + 1e-9) + 1) * c.per);
          const chord = c.at(t);
          const base = (p.voicing === 'open' ? 36 : 48) + chord.root + octShift;
          const notes =
            p.voicing === 'open'
              ? [base, base + 12 + chord.tones[Math.min(2, chord.tones.length - 1)], ...chord.tones.slice(1, 2).map((x) => base + 12 + x + 12), ...chord.tones.slice(3).map((x) => base + 12 + x)]
              : chord.tones.map((x) => base + x);
          if (p.style === 'arp') {
            const order = [...notes].sort((a, b) => a - b);
            let i = 0;
            for (let u = t; u < next - 1e-9; u += 0.5) emit(pi, u + swung(u), 0.5, vel * 0.9, order[i++ % order.length]);
          } else if (p.style === 'rhythm') {
            for (let u = t; u < next - 1e-9; u += sixteenth) {
              const ch = rhythm[Math.round(u / sixteenth) % rhythm.length];
              if (ch === '.') continue;
              for (const n of notes) emit(pi, u + swung(u), Math.min(next - u, sixteenth * 2), vel * (ch === 'X' ? 1.2 : 1), n);
            }
          } else {
            for (const n of notes) emit(pi, t, next - t, vel, n);
          }
          t = next;
        }
      }
    } else if (p.follow) {
      const target = s.parts.find((x) => x.id === p.follow);
      if (!target) return;
      const c = chordsOf(target);
      if (!c.list.length) return;
      const rhythm = p.rhythm && p.rhythm.length ? p.rhythm : 'x...x...x...x...';
      for (const sec of active) {
        const hits: { t: number; ch: string }[] = [];
        for (let t = sec.at; t < sec.end - 1e-9; t += sixteenth) {
          const ch = rhythm[Math.round(t / sixteenth) % rhythm.length];
          if (ch !== '.') hits.push({ t, ch });
        }
        hits.forEach((h, i) => {
          const chord = c.at(h.t);
          const root = 36 + chord.root + octShift;
          const note = h.ch === 'o' ? root + 12 : h.ch === 'f' ? root + 7 : root;
          const until = i + 1 < hits.length ? hits[i + 1].t : sec.end;
          emit(pi, h.t + swung(h.t), Math.max(sixteenth, until - h.t - 0.02), (h.ch === 'X' ? 1 : 0.85) * energyGain(sec.energy), note);
        });
      }
    } else if (p.notes) {
      const line = parseNotes(p.notes);
      if (!line) return;
      // the line starts again at the start of each stretch of sections the part plays in
      const runs: { at: number; end: number; energy: number }[] = [];
      for (const sec of active) {
        const last = runs[runs.length - 1];
        if (last && Math.abs(last.end - sec.at) < 1e-9) last.end = sec.end;
        else runs.push({ at: sec.at, end: sec.end, energy: sec.energy });
      }
      const lineBeats = line.reduce((n, x) => n + x.beats, 0);
      for (const run of runs) {
        const once = p.cue != null;
        for (let t = p.cue === 'end' ? Math.max(run.at, run.end - lineBeats) : run.at, first = true; t < run.end - 1e-9 && (first || !once); first = false) {
          for (const tok of line) {
            if (t >= run.end - 1e-9) break;
            if (tok.note != null) {
              const sec = secs.find((x) => t >= x.at - 1e-9 && t < x.end - 1e-9) ?? { energy: run.energy };
              const vel = (tok.vel != null ? tok.vel / 127 : 0.8) * energyGain(sec.energy);
              for (const n of [tok.note, ...(tok.more ?? [])]) emit(pi, t + swung(t), Math.min(tok.beats, run.end - t) * 0.95, vel, Math.min(127, Math.max(0, n + octShift)));
            }
            t += tok.beats;
          }
        }
      }
    }
  });
  events.sort((a, b) => a.at - b.at || 0);

  // level and filter moves of the pitched parts, one step every 16th and only when the value changes
  kicks.sort((x, y) => x - y);
  const controls: ScoreControl[] = [];
  s.parts.forEach((p, pi) => {
    if (p.mute || parts[pi].drums) return;
    const names = p.in == null || p.in === '*' ? null : new Set(p.in);
    const mine = secs.filter((x) => !names || names.has(x.name));
    const partRamp = rampOf(p.ramp);
    const sweep = sweepOf(p.sweep);
    const duck = fin(p.duck) ? p.duck : 0;
    if (!sweep && !duck && !partRamp && !mine.some((x) => x.ramp)) return;
    let level = 127;
    let bright = 64;
    let k = 0;
    for (let t = 0; t < totalBeats - 1e-9; t += sixteenth) {
      const sec = mine.find((x) => t >= x.at - 1e-9 && t < x.end - 1e-9);
      let g = sec ? lerp(sec.ramp, sec.at, sec.end, t) * lerp(partRamp, sec.at, sec.end, t) : 1;
      if (duck) {
        while (k + 1 < kicks.length && kicks[k + 1] <= t + 1e-9) k++;
        const since = kicks.length && kicks[k] <= t + 1e-9 ? t - kicks[k] : Infinity;
        g *= 1 - duck * Math.max(0, 1 - since / 0.5);
      }
      const b = sec && sweep ? lerp(sweep, sec.at, sec.end, t) : 1;
      const lv = Math.round(127 * Math.min(1, Math.max(0, g)));
      const br = Math.round(64 * Math.min(1, Math.max(0, b)));
      if (lv !== level) controls.push({ at: t * spb, part: pi, cc: 11, value: (level = lv) });
      if (br !== bright) controls.push({ at: t * spb, part: pi, cc: 74, value: (bright = br) });
    }
  });
  // the sustain pedal: a press and a lift, the lift a hair before the next press so the old sound lets go
  s.parts.forEach((p, pi) => {
    if (p.mute || parts[pi].drums || p.pedal == null) return;
    const pedal = parsePedal(p.pedal === true ? s.pedal : p.pedal, beatsPerBar);
    if (!pedal) return;
    const spans: [number, number][] = [];
    if ('per' in pedal) for (let b = 0; b < totalBeats - 1e-9; b += pedal.per) spans.push([b, Math.min(totalBeats, b + pedal.per) - (b + pedal.per < totalBeats ? 0.06 : 0)]);
    else for (const [a, b] of pedal.spans) if (a < totalBeats) spans.push([a, Math.min(b, totalBeats)]);
    for (const [a, b] of spans) controls.push({ at: a * spb, part: pi, cc: 64, value: 127 }, { at: b * spb, part: pi, cc: 64, value: 0 });
  });
  controls.sort((x, y) => x.at - y.at);
  return {
    synth: s.synth ?? SYNTH_VERSION,
    bpm: s.bpm,
    duration: totalBeats * spb,
    parts,
    events,
    ...(controls.length ? { controls } : {}),
    master: { volume: s.master?.volume ?? 0.8, fadeOut: s.master?.fadeOut ?? 0, reverb: s.master?.reverb ?? 0.15 },
  };
}

// ------------------------------------------------------------------ beat table

/**
 * What a score says about time, in the shape of the beat table the motion work reads
 * (`{bpm, beats, downbeats, sections}`, milliseconds from the score's own start); a section also says
 * where it ends and its energy.
 */
export interface ScoreBeatTable {
  bpm: number;
  beats: number[];
  downbeats: number[];
  sections: { name: string; at: number; end: number; energy: number }[];
}

export function scoreBeatTable(s: Score): ScoreBeatTable {
  const beatsPerBar = Array.isArray(s.meter) ? s.meter[0] : 4;
  const ms = (beat: number) => Math.round((beat * 60000) / s.bpm);
  const total = s.sections.reduce((n, x) => n + x.bars, 0) * beatsPerBar;
  const beats: number[] = [];
  const downbeats: number[] = [];
  for (let b = 0; b < total; b++) {
    beats.push(ms(b));
    if (b % beatsPerBar === 0) downbeats.push(ms(b));
  }
  let at = 0;
  const sections = s.sections.map((x) => {
    const start = at;
    at += x.bars * beatsPerBar;
    return { name: x.name, at: ms(start), end: ms(at), energy: energyOf(x) };
  });
  return { bpm: s.bpm, beats, downbeats, sections };
}
