# Soundtrack scores

A motion piece can have music you write yourself: a **score**, a small JSON file that a built-in synthesizer plays. You write tempo, sections and parts (drum rows, chords, a bass line, a melody), not audio. The same score always sounds the same, in the editor's preview and in every export. Only for pieces whose sound is music in the background (a product film, a launch piece, a data story); not for voices or realistic acoustic performances: the sound is General MIDI instruments.

## Where it lives

`scores/<id>.score.json` in the piece's folder (`id`: letters, digits, `-` or `_`). Put it on the Sound track as an ordinary clip whose `src` is the score:

```json
"audio": [{ "src": "scores/theme.score.json", "start": 0, "volume": 0.8, "fadeOut": 1.5 }]
```

`start`, `volume`, `fadeIn`, `fadeOut`, `duration`, `offset` and `muted` mean what they mean for any clip. The score's length is the total of its sections; a clip with no `duration` plays all of it. Do not hand-write anything under `scores/.cache/`.

## The file

```json
{
  "v": 1,
  "synth": 1,
  "title": "Launch theme",
  "bpm": 112,
  "meter": [4, 4],
  "key": "A minor",
  "swing": 0,
  "sections": [
    { "name": "intro", "bars": 4, "energy": 0.3 },
    { "name": "build", "bars": 4, "energy": 0.7 },
    { "name": "drop",  "bars": 8, "energy": 1 }
  ],
  "parts": [
    { "id": "pad",   "inst": "pad.warm", "chords": "i VI III VII", "per": "1bar", "voicing": "open" },
    { "id": "bass",  "inst": "bass.sub", "follow": "pad", "rhythm": "x..o..x.", "in": ["build", "drop"] },
    { "id": "drums", "inst": "drums.808", "in": ["build", "drop"],
      "pattern": { "kick": "x...x...x...x...", "snare": "....x.......x...", "hat": "x.x.x.x.x.x.x.x." } },
    { "id": "lead",  "inst": "lead.square", "in": ["drop"], "notes": "A4/8 C5/8 E5/4 D5/8 C5/8 A4/4" }
  ],
  "master": { "volume": 0.8, "fadeOut": 2, "reverb": 0.15 }
}
```

- **Time**: `bpm` 30–300; `meter` is `[beats, 4]`; the score lasts `bars × beats × 60 / bpm` seconds, summed over sections. `swing` 0–1 delays every second 16th note.
- **Sections** run one after another. `name` is how parts refer to them (and how the beat table names them). `energy` 0–1 is how loud and busy the music is there (default 0.7). It changes loudness only; make a section busier by choosing which parts play in it.
- **Parts**: `id`, `inst`, and one of `pattern` (drums), `chords`, `follow` (bass) or `notes`. Common fields: `in` (`"*"` for all sections, the default, or a list of section names), `vol` 0–1, `pan` −1..1, `mute`, `oct` (−2..2 octaves).
- **Drums** (`drums.808`, `drums.electronic`, `drums.standard`; one kit per score): `pattern` maps a voice (`kick`, `snare`, `clap`, `hat`, `ohat`, `tom`, `rim`) to a row of 16th notes: `x` hit, `X` accent, `.` rest. A row loops; 16 characters is one bar in 4/4.
- **Chords**: roman numerals in the score's key, space separated: `i`, `VI`, `III`, `bVII`, `V7`, `ii°`, `Imaj7`, `Isus4`. Upper case is major, lower case minor. `per` is how long each chord lasts (`1bar` default, `2bar`, `1/2bar`, `2beat`). Chord changes follow the score's bars, so a part that enters later joins in the middle of the progression. `style`: `sustain` (default), `arp` (8th notes up the chord), `rhythm` (hits on the `rhythm` row). `voicing`: `close` (default) or `open`.
- **Bass**: `follow` is the id of a part with `chords`; it plays their roots. `rhythm` is a 16th-note row: `x` root, `f` fifth, `o` octave up, `.` rest (default four quarter notes a bar).
- **Notes**: a line of `pitch/length`, e.g. `A4/8 C5 r/4`: pitch is a note name with octave (`C4` is middle C, `Bb3`, `F#5`); `r` is a rest; `/8` is an eighth note (`1 2 4 8 16 32`, a trailing `.` dots it); a length stays until changed (4 to start). The line restarts at the start of each stretch of sections the part plays in and loops to fill it.
- **Instruments** (`synth` 1): `pad.warm`, `pad.halo`, `pad.crystal`, `keys.ep`, `pluck`, `strings.pizz`, `bell`, `bass.sub`, `bass.synth`, `lead.square`, `lead.saw`, `drums.808`, `drums.electronic`, `drums.standard`. At most 15 pitched parts.
- **master**: `volume` 0–1 (0.8), `fadeOut` seconds, `reverb` 0–1 (0.15).

## Writing one that fits the piece

1. Read the piece's timing first: `tingly-design motion outline <name> --name` (scene starts and durations) or the scenes' `data-duration`.
2. Pick `bpm` and `meter` so bars land where the story turns. At 120 bpm in 4/4 a bar is 2 s; 112 bpm gives about 2.14 s. Choose section lengths so that a section boundary falls on a scene boundary (the build starts when the second scene starts, the drop when the reveal comes). Total bars × bar length should be at least the piece's length; end with `fadeOut`.
3. Make the music with structure, not density: the intro has one or two parts, the build adds drums and bass, the drop adds the lead. A pad plus a quiet drum row is better than everything at once.
4. Keep the lead simple: a short motif of 4–8 notes that fits the chords (for `A minor`: A, C, D, E, G are safe over `i VI III VII`). Repeat it rather than inventing a long line.
5. Aim for the mood, not an imitation: do not write a known song's melody.
6. Check with `tingly-design check <name> --name`: it lists every error with the field (`parts[2].chords`). `tingly-design score beats <name> --name scores/theme.score.json` prints the beat table (`bpm`, `beats` and `downbeats` in ms, `sections`), and `tingly-design score render <name> --name scores/theme.score.json --out theme.wav` writes the sound; use the beat table to check that scene changes fall on downbeats.
7. If the piece's scenes change length later, change the score's section bars (or `bpm`), not the scenes, unless the person asked for it.

Edit the score as text, one small change at a time: a different instrument is one word, a quieter section one number. Do not rewrite the whole file to change one part.

## A worked example

`reference/score-example.json` (next to this file) is a score an agent wrote for a 21 second product film whose beats were `type 0.4s, press 2.1s, grow 2.45s, spread 6s, reply 9s, confirm 11.8s, night 12.5s, title 15s`: a bell and a pad while the sentence is typed (the `type` section), bass, drums and a plucked arpeggio from the poster's fan-out (`spread`), hats and a saw lead for the night turn (`night`), a calm pad and electric piano to close (`title`), a two second fade out. It is a starting shape, not a template: choose sections from the piece's own beats.
