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
- **Drums** (`drums.808`, `drums.electronic`, `drums.standard`, `drums.orchestra`; one kit per score): `pattern` maps a voice (`kick`, `snare`, `clap`, `hat`, `ohat`, `tom`, `rim`, and the small percussion `shaker`, `tamb`, `cowbell`, `crash`, `ride`, `tri`, `wood`, `woodlo`, `claves`, `conga`, `bongo`, `cabasa`, `maracas`) to a row of 16th notes: `x` hit, `X` accent, `.` rest. A row loops; 16 characters is one bar in 4/4.
- **Chords**: roman numerals in the score's key, space separated: `i`, `VI`, `III`, `bVII`, `V7`, `ii°`, `Imaj7`, `Isus4`. Upper case is major, lower case minor. `per` is how long each chord lasts (`1bar` default, `2bar`, `1/2bar`, `2beat`). Chord changes follow the score's bars, so a part that enters later joins in the middle of the progression. `style`: `sustain` (default), `arp` (8th notes up the chord), `rhythm` (hits on the `rhythm` row). `voicing`: `close` (default) or `open`.
- **Bass**: `follow` is the id of a part with `chords`; it plays their roots. `rhythm` is a 16th-note row: `x` root, `f` fifth, `o` octave up, `.` rest (default four quarter notes a bar).
- **Notes**: a line of `pitch/length`, e.g. `A4/8 C5 r/4`: pitch is a note name with octave (`C4` is middle C, `Bb3`, `F#5`); `r` is a rest; `/8` is an eighth note (`1 2 4 8 16 32`, a trailing `.` dots it); a length stays until changed (4 to start). The line restarts at the start of each stretch of sections the part plays in and loops to fill it (with `cue: "start"` it plays once, which is how a whole piece is written). More in a line: `[C4 E4 G4]/2` is a chord (one length for all its notes), `@72` sets how hard the notes after it are struck (1–127, until the next `@`; with none a note is struck at about 100), and `|` is a bar line for the reader and does nothing. A line plays one thing at a time, so a second voice (a held bass under a running line) is a second part.
- **Instruments** (`synth` 1; a score that uses none of the newer ones sounds exactly as it did before they existed):
  - synth and keys: `pad.warm`, `pad.halo`, `pad.crystal`, `pad.soundtrack`, `keys.ep`, `piano` (an acoustic grand: its own 1.4 MB pack that is loaded only when a score plays it; see Piano), `pluck`, `bass.sub`, `bass.synth`, `lead.square`, `lead.saw`, `voice.synth`;
  - plucked and struck: `strings.pizz`, `harp`, `bell` (tubular bells), `glock`, `vibes`, `marimba`, `celesta`, `musicbox`, `kalimba`, `woodblock`, `synth.drum`;
  - orchestra: `strings.ens` (sustained, the cinematic bed), `strings.fast`, `strings.trem`, `strings.cello`, `brass.horn`, `brass.trumpet`, `brass.trombone`, `brass.synth`, `choir.aahs`, `choir.oohs`, `timpani`, `taiko`, `hit.orch` (the orchestra stab);
  - FX: `fx.reverse` (a reversed cymbal: a note that swells into its end), `fx.sea` (a swelling noise wash; with `sweep` and `ramp` it is the riser), `fx.breath` (a soft breathy noise);
  - kits: see Drums.
  At most 15 pitched parts.
- **master**: `volume` 0–1 (0.8), `fadeOut` seconds, `reverb` 0–1 (0.15).

## Rises, hits and moving sound (all optional)

- **`ramp`** on a section or a part: `"up"` (a crescendo from a fifth of the level to full), `"down"`, or `[from, to]` (0–1 multipliers). It runs across the section; a section's ramp moves every part that plays there, a part's ramp only that part (and multiplies the section's). On drums it sets the hits' strength. `energy` stays the section's overall loudness; `ramp` is the swell inside it.
- **`sweep`** on a pitched part: the low-pass filter moves across each section the part plays in: `"open"` (dark to bright, about four octaves), `"close"`, or `[from, to]` (0 closed … 1 open). A riser is `fx.sea` (or a pad) with `sweep: "open"` and `ramp: "up"` in the build section.
- **`duck`** on a pitched part (0–1): the part dips on every `kick` of the score's drums and returns over half a beat; side-chain pumping. 0.3–0.5 under strings, 0.6–0.8 for the pumping dance feel. Ignored on drums (a warning says so).
- **`cue`** on a `notes` part: `"start"` plays the line once at the start of the stretch of sections, `"end"` plays it once so that it ends exactly at the stretch's end (a reversed cymbal into the drop); without it the line loops. An impact is `timpani` (`D2/2`) plus `hit.orch` with `cue: "start"` in the drop section, with a `crash` hit on the drum row's first step.
- Use them sparingly: one riser and one hit per piece read as a design; a ramp on every section is mud. A part that is muted or not in the section adds nothing.

## Piano

`inst: "piano"` is a mono grand piano with its own touch: a harder `@` mark (or a higher `energy` or `ramp`) is louder and brighter. It has no loop, so a note dies away in about five seconds in the bass and two at the top; the **sustain pedal** is what lets it ring:

- **`pedal`** on a pitched part: `"1bar"` (also `"2beat"`, `"1/2bar"`) lifts and presses it afresh at the start of every such stretch; `"0:3.9 4:7.9"` presses it from beat 0 to 3.9 and from 4 to 7.9 (beats from the score's start); `true` takes the score's own top-level `"pedal": "0:3.9 4:7.9"` so several hands share one row. A lifted pedal ends the ringing; a note held by the pedal sounds on after its key is let go. Without a pedal the piano is dry and short, which suits quick lines; with `"1bar"` under chords it is the usual ballad sound.
- Write a ballad as `chords` with `style: "arp"` and `voicing: "open"` on the piano, a `follow` bass part, and a `notes` melody with `@` marks (see the recipe). Write a real piece as one `notes` part per voice with `cue: "start"`, `@` marks for the touch and sections whose `energy` / `ramp` shape the phrases (a swell is a section's `ramp`).
- A **MIDI file** of a piano piece becomes such a score with `node scripts/midi-to-score.mjs piece.mid --title "…" --pedal 1bar --out scores/piece.score.json` (voices become parts, equal-length notes at one moment become chords, the touch becomes `@` marks, the file's own pedal becomes the score's `pedal`). Only use pieces that are in the public domain or openly licensed, and keep the source and licence next to the score. The result is a start: shape it with sections, `energy` and `ramp`.
- Not in the format (yet): tempo changes and a rit. (one `bpm` per score), triplets, ornaments, a pedal that is half pressed.

## Recipes

`reference/score-recipes/` (next to this file) has five complete scores to start from; copy one to `scores/<id>.score.json`, then change the `sections` bars, `bpm` and names to the piece's own turns (`score fit`, below), and the key and chords to the mood. Keep the structure, change the content.

| Recipe | Use for | Shape |
|---|---|---|
| `cinematic-rise.score.json` | a launch, a reveal, a trailer | a hush of pad and bell, a four-bar rise (strings, timpani roll, noise sweep, reversed cymbal), one big hit (timpani, orchestra stab, horns, choir, crash), a quiet tail |
| `lofi.score.json` | calm explainers, a data story, ambient | swung electric piano loop, sub bass, soft kit with shaker, vibes and kalimba, a pad that opens |
| `corporate-uplift.score.json` | company films, product tours | a plucked arpeggio and glock, a build with a reverse swell, a confident lift with marimba and ducked strings |
| `piano-ballad.score.json` | emotional or reflective pieces, a quiet reveal, a closing | a pedalled piano arpeggio, a low root, a tune in the verse that lifts with a string bed, a celesta to end |
| `playful-pizz.score.json` | short, friendly pieces, UI motion | pizzicato arpeggio, wood and shaker, marimba tune, glock wink |

## Handing the grid to the motion timeline

`tingly-design score beats` prints `{bpm, beats, downbeats, sections}`: milliseconds from the score's own start, a section as `{name, at, end, energy}`. That is the same shape as a beat table (`audio/<name>.beats.json`) the motion timing reads, so a scene start can say a beat or a section of the score instead of a number: add the clip's `start` to every time. Do not hand-write a beat table for a score; read it from the score.

## Writing one that fits the piece

1. Read the piece's timing first: `tingly-design motion outline <name> --name` (scene starts and durations) or the scenes' `data-duration`.
2. Pick the story's real turns (a scene change, the reveal; two to five, not every beat) and let the tool choose the grid: `tingly-design score fit <name> --name --at 6s,12.5s,15s` (no `--at`: every scene start and named beat; `--bpm 80-110` limits the tempo). A section is a whole number of bars, so a turn can only land on a bar line; at a bpm you pick by feel most turns miss by a quarter of a bar or more (at 120 bpm bars are 2 s, so a turn at 15 s lands at 14 or 16 s). `score fit` searches tempo, meter and the clip's `start` and prints each candidate's bpm, meter, `start` (seconds, put it on the audio clip: the score's first bar line lands there) and sections with bars and how many ms each one still misses. Candidates are listed best first. Give it only the two to four turns that matter most: every turn you add makes the best fit worse, and a turn less than a bar after the previous one is skipped (it is reported). Section names in the output are the scene or beat names you can reuse; `intro` and `turnN` are placeholders. In the piece's outline a scene's `+2.5s` is its duration, not a time; a scene starts where the previous one started plus its duration minus any overlap, so give `--at` the absolute starts. Take a candidate whose misses are under about 60 ms for the turns that matter, and copy its bpm, meter and section bars. Turns that are not section starts (a small beat inside a section) land on beats; check them in step 6. The sections may run past the end of the piece (whole bars); put the candidate's `clip duration` on the clip as `duration`, because `fadeOut` only works on a clip with a `duration` and must end where the piece does (`check` warns otherwise).
3. Make the music with structure, not density: the intro has one or two parts, the build adds drums and bass, the drop adds the lead. A pad plus a quiet drum row is better than everything at once.
4. Keep the lead simple: a short motif of 4–8 notes that fits the chords (for `A minor`: A, C, D, E, G are safe over `i VI III VII`). Repeat it rather than inventing a long line.
5. Aim for the mood, not an imitation: do not write a known song's melody.
6. Check with `tingly-design check <name> --name`: it lists every error with the field (`parts[2].chords`). `tingly-design score beats <name> --name scores/theme.score.json` prints the beat table (`bpm`, `beats` and `downbeats` in ms, `sections`), and `tingly-design score render <name> --name scores/theme.score.json --out theme.wav` writes the sound; use the beat table (add the clip's `start`) to check that scene changes fall on downbeats.
7. If the piece's scenes change length later, change the score's section bars (or `bpm`), not the scenes, unless the person asked for it.

Edit the score as text, one small change at a time: a different instrument is one word, a quieter section one number. Do not rewrite the whole file to change one part.

## A worked example

`reference/score-example.json` (next to this file) is a score an agent wrote for a 21 second product film whose beats were `type 0.4s, press 2.1s, grow 2.45s, spread 6s, reply 9s, confirm 11.8s, night 12.5s, title 15s`: a bell and a pad while the sentence is typed (the `type` section), bass, drums and a plucked arpeggio from the poster's fan-out (`spread`), hats and a saw lead for the night turn (`night`), a calm pad and electric piano to close (`title`), a two second fade out. It is a starting shape, not a template: choose sections from the piece's own beats.
