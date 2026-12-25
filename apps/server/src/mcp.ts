/**
 * Tingly Design as an MCP server: the command line's commands as tools, one per step of the work
 * (projects, open, check, look, export, history, prompt); each kind's format reference (and its
 * pages) as resources and, with a brief, as prompts, so an agent that speaks MCP (Claude Code,
 * Claude Desktop, an IDE) learns the files before it edits them with its own tools. The editor serves it at `/mcp` (Streamable HTTP, JSON replies); `tingly-design mcp` serves
 * the same handler over stdio. Both call `commands.ts`, as the command line does (.design/cli.md §4).
 *
 * The protocol is small enough to answer by hand: initialize, ping, tools/list, tools/call,
 * resources/list, resources/read, prompts/list, prompts/get. What tools say to the model is English, like every prompt;
 * errors follow the caller's language.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hasClaudeDesign, KEY_PROPS, KIND_WORD, MOTION_EDIT_OPS, MOTION_PRESETS, TRANSITION_KINDS, WIZARD_KINDS } from '@dc/core';
import { translator, type Language } from '@dc/i18n';
import { sizesList, check, CommandError, contentAdopt, contentList, contentRename, contentSet, create, looksLikePath, exportProject, FORMATS, history, KINDS, motionEdit, motionLook, motionOutline, effectsCommand, motionSample, outline, pickFor, projects, prompt, resolveProject, skillPages, skills, type Ctx, type Kind, type Project } from './commands';
import { VERSION } from './layout';
import { log } from './log';
import { HttpError } from './store';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** At most this many pictures go back inline from `look`, each at most PICTURE_SIDE on its longer side; the rest are named by path. */
const INLINE_PICTURES = 6;
const INLINE_BYTES = 4 * 1024 * 1024;
const PICTURE_SIDE = 1000;

export interface JsonRpc {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

const INSTRUCTIONS = `Tingly Design keeps canvases, slides, design systems, dashboards, docs and motion pieces as plain files in project folders; the editor shows every change live.
Work in this order, one tool per step: \`projects\` (what exists) → \`open\` (enter a project, or make one with kind; returns its folder, outline and the uri of its format reference) → read that reference (a resource) → edit the files in the folder with your own file tools → \`check\` after each edit → \`look\` to see what was drawn → \`export\` for the finished file.
The values of a work (a canvas's template values, what artboard embeds set in slides and motion) are read with \`content_list\` / \`content_check\` and set with \`content_set\`, instead of hand-editing data-props JSON; a work that gets a second language first moves its copy and values into content.json with \`content_adopt\` (only then: a single-language work does not need it), and \`content_rename\` renames a key everywhere.
For a motion piece, \`motion_outline\` and \`motion_sample\` read its timing without a browser, \`motion_look\` draws a contact sheet of chosen frames for you to see, and \`motion_edit\` changes it with typed ops instead of hand-written attributes. Before writing a new seekable effect or recipe, search \`effects_list\`: an effect that fits is copied (\`effects_use\`) and adapted rather than generated again.
The prompts \`make\` and \`edit\` start this order with the format reference already included.`;

const project = { type: 'string', description: 'A project name from `projects`, or the path to a project folder.' };
const pick = { type: 'string', description: 'One board (file or title), slide (id or 1-based number; slides pptx also takes a range: 2, 2-4, 1,3-4), doc tab (id or title), design-system view (overview, colors, type, spacing, radius, shadow, components, assets, files; f:<key> for a further token family) or motion format; leave out for all.' };

const TOOLS = [
  {
    name: 'projects',
    description: 'Every project: name, kind, title, and the folder if it is outside the projects folder.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'open',
    description: `Enter a project: its folder, outline (boards, slides, scenes, tabs, datasets), its current settings (sizes, installed design systems, motion formats, fps and speed, doc look, dataset sources, design-system themes and tokens: look here instead of guessing from the files) and the resource uri of its format reference, which you read before editing its files. With \`kind\`, creates the project first: \`project\` is then a launcher name or a path to a folder to create it in. Kinds: ${WIZARD_KINDS.join(', ')}.`,
    inputSchema: {
      type: 'object',
      properties: {
        project,
        kind: { type: 'string', enum: Object.keys(KINDS), description: 'Create a project of this kind.' },
        title: { type: 'string', description: 'With kind: the title shown in the launcher (default: the name).' },
        size: { type: 'string', description: 'With kind canvas, slides or motion: the size of the first artboard, deck or format, as WxH (e.g. 1280x720) or a named size from the New dialog (wechat, tall, story, og, wide, a4, mpu, …; an unknown name lists them all).' },
        look: { type: 'string', description: 'With kind design-system: start from a look instead of a blank system (minimal-white, swiss-grid, editorial-serif, bauhaus, blueprint, nord, dracula, …; an unknown name lists them all).' },
      },
      required: ['project'],
    },
  },
  {
    name: 'check',
    description: 'The problems the editor would show in a project: files it cannot read, references to missing files, markup the editor cannot pick. Fast, text only, no Chrome. `look` reports all of this too, so once you want to see the work you can go straight to `look`.',
    inputSchema: { type: 'object', properties: { project }, required: ['project'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'look',
    description: 'Draw the work in the editor (needs Chrome) and return the pictures, scaled down (full size on disk), with everything `check` reports plus what the drawing found: scripts that threw, files that did not load, layout warnings (text cut off or past the edge, faint text, a board taller than its content), and for motion a `seek` warning when a format would not match its preview. Give `pick` to draw one thing; without it every board, slide, tab or view is drawn and only the first few come back as pictures.',
    inputSchema: { type: 'object', properties: { project, pick }, required: ['project'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'export',
    description: `Save what the editor's Export menu saves, into the project's renders/ folder, and return the file paths. Formats: any kind zip; ${(Object.keys(FORMATS) as Kind[]).filter((k) => hasClaudeDesign(k)).join(', ')} also claude-design (the original Claude Design layout); ${Object.entries(FORMATS)
      .map(([k, f]) => `${k} ${f.join(', ')}`)
      .join('; ')}. Needs Chrome for pictures, PDF and HTML, and Chrome and ffmpeg for mp4 and gif.`,
    inputSchema: {
      type: 'object',
      properties: {
        project,
        as: { type: 'string' },
        pick,
        format: { type: 'array', items: { type: 'string' }, description: 'motion: the formats to render (default: all).' },
        scale: { type: 'number', description: 'canvas png: 2 for @2x. motion: draw each frame at this many device pixels per pixel (1–4) and scale down.' },
      },
      required: ['project', 'as'],
    },
  },
  {
    name: 'prompt',
    description:
      "Hand a request to the editor's own Claude Code, as its request bar does: it edits the project's files (credited to Claude in the change history, live in any open editor) and this returns its last words, the history entries it made and a session id. Takes minutes. Prefer editing the files yourself when you can.",
    inputSchema: {
      type: 'object',
      properties: {
        project,
        prompt: { type: 'string', description: 'The request, in the words a person would type in the request bar.' },
        file: { type: 'string', description: 'The board, slide, tab or scene file the request is about.' },
        session: { type: 'string', description: "Continue a Claude Code conversation an earlier prompt returned (default: the project's last), or `new` to start a fresh one." },
      },
      required: ['project', 'prompt'],
    },
  },
  {
    name: 'motion_outline',
    description:
      'A motion piece resolved without a browser: format, size, fps, speed and length, then each scene (start, duration, transition) with its elements: index, tag, id, text, when it is on screen (ms from the scene start) and its timing as the attributes write it (in, out, keys, stagger, split, states (data-to), path, the parent index of a staggered child, the section\'s camera, an element\'s origin and screen: true for the screen layer), the scene\'s beats, for a scene leaving by magic move the pairs of element indexes it carries into the next scene, plus the problems and motion-taste warnings the editor would show, and "cuts" when the piece has more scene changes that carry nothing over than reads as one continuous piece. The index (0 is the section, whose keys are the camera) and the id are how `motion_edit` and `motion_sample` name an element.',
    inputSchema: { type: 'object', properties: { project, format: { type: 'string', description: 'A format of the piece (default: the primary one).' } }, required: ['project'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'motion_look',
    description:
      "Look at a motion piece: draws chosen frames with the machine's Chrome (the exact renderer's own picture, so what you see is what exports) as ONE contact sheet PNG, each frame numbered with its time and why it was chosen, and returns the file's path and the frame list; read the PNG to judge the picture (layout, overlap, what is on screen at a beat) after motion_outline / motion_sample told you the numbers. Pick moments with `at` (ms or \"1.2s\") or `every` (ms), or `by`: beats (named beats and the music's bars; the default when there are any), scenes (each one's middle) or even. At most `max` frames (default 12, 24 the most). Needs Chrome and the built sandbox; without them it says so.",
    inputSchema: {
      type: 'object',
      properties: {
        project,
        at: { type: 'array', items: { type: ['number', 'string'] }, description: 'Moments from the start of the finished video.' },
        every: { type: ['number', 'string'], description: 'One frame every this many ms.' },
        by: { type: 'string', enum: ['beats', 'scenes', 'even'] },
        max: { type: 'number' },
        format: { type: 'string', description: 'A format of the piece (default: the primary one).' },
      },
      required: ['project'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'effects_list',
    description:
      "Search the effects a motion project and the person's own folder keep BEFORE writing a new effect or recipe: seekable `$time` artboards (effects/<name>.dc.html) and project recipes (effects/<name>.recipe.json, used by applyRecipe). Each entry: scope (project | mine), name, kind (artboard | recipe), description, tags, props (the knobs: a board's data-props, a recipe's parameters with defaults), time (loop / still), and problems (a board that reads the clock or declares no $time). Also lists copies in the project that are behind the person's version. Nothing is saved for you: saving to \"my effects\" is the person's choice (tingly-design effects save).",
    inputSchema: {
      type: 'object',
      properties: {
        project,
        query: { type: 'string', description: 'Words to find (every word must match the name, a tag, the description or a prop name); empty lists everything.' },
        scope: { type: 'string', enum: ['project', 'mine', 'all'], description: 'Where to look (default: all).' },
      },
      required: ['project'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'effects_use',
    description: "Copy one of the person's own effects (by name) into the motion project's effects/ folder, with its source and version recorded; then import the artboard into a scene or apply the recipe. Never edits the person's copy.",
    inputSchema: { type: 'object', properties: { project, name: { type: 'string', description: 'The effect name from effects_list (scope mine).' } }, required: ['project', 'name'] },
  },
  {
    name: 'motion_sample',
    description:
      'What is on screen at given moments of a motion piece, from the same plans the player runs, without a browser: for each time, the scene(s) showing (two during a transition, with its progress) and each element\'s values that differ from rest (opacity, x, y in px, scale, rotate in deg, blur in px, clip 0–100, count progress, and when set: colours, radius, width, height, a state\'s text, how many split pieces are shown, the caret) and whether it is visible. Path moves, the camera and morphs need the layout, so they are left out here (check them in the editor or with look). Use it to answer "is the title fully in by 1.2 s?" before and after an edit. Times are authored time (before speed).',
    inputSchema: {
      type: 'object',
      properties: {
        project,
        at: { type: 'array', items: { type: ['number', 'string'] }, description: 'Times from the start of the piece: numbers are milliseconds, strings may say 1.2s or 500ms.' },
        only: { type: 'array', items: { type: ['number', 'string'] }, description: 'Only these elements: ids or outline indexes (default: every element with an id, text or timing).' },
        format: { type: 'string', description: 'A format of the piece (default: the primary one).' },
      },
      required: ['project', 'at'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'motion_edit',
    description: `Typed timing edits on a motion piece, applied in order, all or nothing, written as the same attributes a person drags (so they stay editable) and shown live in an open editor. Refused while the editor's own Claude Code is working on the project. Returns each attribute changed (before → after) and the problems and taste warnings of each changed scene. Every op has "op" and "scene" (the scene id); an element is "target": its id or its index from \`motion_outline\` (0 or "section" is the section). Numbers are milliseconds; strings take the attributes' units ("600ms", "1.2s"). Easings: linear, ease, ease-in, ease-out, ease-in-out, smooth, snap, gentle, snappy, bouncy, spring(bounce), spring(stiffness,damping[,mass]), cubic-bezier(a,b,c,d), steps(n). Ops:
- setEntrance / setExit {target, preset?, duration?, start? (null = automatic), easing?, caret?, caretUntil?, remove?, format?}: only the fields given change; preset is one of ${MOTION_PRESETS.join(', ')} (erase only as an exit) and is needed when there is none yet; caret: true types (type) or erases (erase) the text with a caret, false takes it away, and "type caret" as the preset says the same.
- setKeys {target, prop (${KEY_PROPS.join(', ')}), keys: [{t, v (a colour string on color / background), easing?}] | null} or {target, value: "x: 0@0 120@2s; scale: 1@0 1.1@4s" | null}, format?.
- retime {targets? (default: the whole scene, its duration too when scaling), shift?, scale?, anchor?}: new time = anchor + (time − anchor) × scale + shift; durations × scale; entrances, exits, keys, state changes, path moves and split gaps alike, and a staggered child moves with its group (the parent's data-stagger).
- stagger {targets (in order), each, start?, from? (start, end, center, edges), preset? (for targets with no entrance), explicit?}: when the targets are all the entering children of one parent, listed in source order, the parent gets data-stagger and the children lose their own @start (so they move as a group); otherwise, or with explicit: true, each gets an @start.
- setStagger {target (a parent), each?, from?, start? (null = with the parent's entrance), easing? (null = evenly), remove?, format?}: data-stagger, how the children's automatic entrances are spaced.
- setSplit {target (holds only text), by? (chars, words, lines), each? (null = 30/80/150 ms), from?, remove?, format?}: data-split, the entrance and exit play on each piece.
- setStates {target, steps: [{at, duration? (0 = a cut), easing?, text?, morph?, set?: {opacity, x, y, scale, rotate, blur, color, background, radius, width, height}}] | null} or {target, value: "@2s 300ms; text:Done | @3s; background:#16a34a" | null}, format?: data-to, changes of state at a time.
- setPath {target, anchor? (center, tip), stops: [{target (an id in the scene), duration?, start? (null = when the move before ends), easing?}] | null} or {target, value: "tip #btn @1.4s, #cta" | null}, format?: data-path, moves onto other elements.
- setEasing {target or targets, easing, on? (in, out, keys, to, path, all)}.
- setTransition {kind (${TRANSITION_KINDS.join(', ')}), duration?, easing? (null drops it), format?}: how this scene hands over to the next; a kind change keeps the duration and easing written; magic carries elements with the same data-match (or id) in both scenes.
- setSceneDuration {duration, format?}.
- setBeats {beats: [{name, at}] | null} or {value: "hook 0, turn 2.4s" | null}, format?: data-beats, the scene's named moments (its story structure; "end" is predefined).
- setGrid {src: "audio/<name>.beats.json" | "scores/<id>.score.json" | null, clip?}: no scene. Copies the music's beat table ({bpm, beats, downbeats, sections}, ms from the music's start, the shape \`score beats\` writes) into motion.json's "grid" with the start and offset of the clip it plays from (found by name, or "clip": index), so any start may say @beat:16, @bar:5 or @section:chorus (plus +200ms; counting from 1; always in the scene's own time, whatever scene and speed). null removes it.
- snapToBeats {scene, targets?, grid?: "beat" | "half" | "bar", tolerance?: 120}: moves entrance starts onto the nearest grid line within the tolerance and writes them as references (@beat:N, @beat:N+250ms for a half beat), so they stay on the beat if the music moves; starts further away, staggered children and starts that already name the grid stay. setSceneDuration also takes snap: "bar" | "beat" (with duration optional) to end a scene on a grid line.
- setCamera {shots: [{target (an id, or "all" for the whole frame), zoom? (a factor, or "fit" to fill 80% of the frame with the element), duration?, start?, easing?}] | null} or {value: "all, #chart fit 1.2s @turn gentle" | null}, format?: data-camera on the section, a camera over the layout (it may be larger than the frame).
- setOrigin {target, origin (top-left, top, top-right, left, center, right, bottom-left, bottom, bottom-right) | null}: data-origin, where width / height changes grow from and clip keys reveal from.
- setScreen {target (a child of the section), screen: true | false}: data-screen, the element stays where it stands on screen while the camera (data-camera, the section's keys) moves the world: grain, a vignette, a glow, a caption. Its own entrance, exit and keys still play.
- setScroll {world: px | null, view?: 900, pps?: 200}: makes the scene a scrolled long page (data-scroll): the layout is “world” px tall, the frame “view” px, and “pps” px of scroll are one second, so time is the scroll position and every other word (data-in, data-keys, data-depth, data-beats) plays by scrolling; the scene's length is set to match. null makes it an ordinary scene.
- setPin {target (a child of the section), from, to: times or "@beat" references | from: null}: data-pin, the element holds still on screen over that span of the scroll and rides with the page before and after.
- setPlay {target (a child of the section), play: "once" | null}: data-play, the element plays on a clock of its own from the moment the reader reaches it (the first screen's entrance, or a chapter's), instead of being scrubbed by the scroll; in a video or the long picture it plays on the timeline as written.
- setDepth {target (a child of the section), depth: 0..4 | null}: data-depth, a parallax layer: 0 stays on screen like data-screen, 1 moves with the world (and the camera), 0.3 is a far layer that drifts little, above 1 a near one that moves more. null removes it.
- setPersp {target, persp: 100..10000 (px) | null}: data-persp, the viewing distance for what the element's children turn in 3D (rotateX / rotateY / z key tracks). Put it on the section or a wrapper. Lottie and SVG exports draw 3D flat; MP4, GIF and the player draw it.
- setLoop {target, prop (a key track already on the element: one cycle), mode: loop | pingpong, until? (default the scene's end) | cycles?}: repeats that track as whole cycles, written as plain data-keys (loop runs it again from the start, pingpong back and forth), so it plays and exports like any keys. Needs a cycle of at least 40 ms and at most 600 keys in all.
- setScramble {target (an element holding only text), text?, start?, duration? (900), step? (60), seed? (1), chars?, remove?}: a decode: random glyphs settle into the text from left to right, written as data-to text steps from a seeded generator (the same input always scrambles the same way). remove: true takes it away again.
- applyRecipe {recipe, targets: {role: id | [ids]}, params?}: one word for a whole piece of choreography, written as the ordinary attributes (nothing new to play; data-recipe on one element notes it, applying again with other params rewrites it). Recipes (roles; params with defaults): card-flip (front, back; start 1000, duration 900, axis y|x, persp 1400); stagger-rise (items[]; each 80, start 300, preset rise, duration 500, easing snappy); pop-bounce (items[]; each 90, start 300, duration 550); for a scrolled page: hero (title, lines[]; leave 3000, lift 90); pinned-steps (stage, steps[]; start 0, each 2800, fade 800); stat-row (values[]; each 350, start 0, duration 1400); parallax-stack (layers[]; far 0.3, near 1.5, until 0); cta (headline, button; start 0, gap 400); title-split (title; by words|chars|lines, each 80, start 300, duration 600, preset rise); parallax-layers (layers[] (far → near); far 0.2, near 1.5, push 1.2, start 0, duration 4000); push-in (focus; zoom 1.5, start 600, duration 1600, hold 1200, back 1); loops and text: loop (items[]; prop scale|rotate|x|y|opacity|blur, from 1, to 1.08, period 1200, mode pingpong|loop, start 0, each 0, easing), breathe (items[]; amount 0.06, period 1600), wave (items[]; amplitude 14, period 1000, each 80), typewriter (title; start 300, duration 1400, caret on|off), scramble (title; start 300, duration 1000, step 50, seed 1), highlight-sweep (bar: a coloured bar behind or under the text; start 600, duration 600, from left|right|top|bottom). Times are ms. The project's own recipes (effects/<name>.recipe.json: summary, roles, params, ops templates with $name, $each, $first, $add/$sub/$mul/$div/$mid) are applied by their name the same way and cannot reuse a built-in name. An unknown role, parameter or id is an error that names the fix.
- setStyle {style: calm | punchy | playful | cinematic}: the mood of one scene: every entrance and exit (typing, counting and slam left alone) takes the style's duration and easing, data-stagger groups its gap, and the scene its way into the next. Apply it after the elements have their entrances; applying twice changes nothing.
Every start (start, at, t, caretUntil) also takes a reference instead of ms: "@turn+200ms" (a beat), "#title" (with its entrance), "#title.end-100ms" (when it lands), "#title.out" (when it starts to leave); references keep their anchor through retime. setStates steps take morph: "#id" (take on that element's place, size, corner and colours); setKeys takes the prop clip (percent hidden, from the origin); setEntrance takes caretUntil (when a typed caret goes out). Prefer one scene with beats, a camera and elements that change over many scenes with cuts.
With "format", the format's own override (data-in-<format> …) is written instead of the shared value.`,
    inputSchema: {
      type: 'object',
      properties: {
        project,
        ops: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: [...MOTION_EDIT_OPS] }, scene: { type: 'string' } }, required: ['op', 'scene'] } },
        dryRun: { type: 'boolean', description: 'Report what would change and write nothing.' },
      },
      required: ['project', 'ops'],
    },
  },
  {
    name: 'content_list',
    description:
      'The values of a work in one table: every template value a canvas artboard declares in its data-props (name, editor, value, the artboard), and every value an artboard embed sets in a slide or motion scene (over the artboard\'s default: overridden says it is set here). Each row has an id (prop:<artboard file>#<name>, embed:<file>#<n>/<name>) that content_set takes, its uses (the file and element index each hole, list, script line or embed reads it from) and its problems: missing (a hole draws a name nothing gives a value, so it shows blank), unused (declared, read by nothing), embed-unknown (an embed sets a name the artboard does not declare). Docs, dashboards and design systems have no values.',
    inputSchema: { type: 'object', properties: { project, problems: { type: 'boolean', description: 'Only the rows with a problem.' } }, required: ['project'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'content_check',
    description: 'Only the problems of content_list: missing values, unused values and embed names the artboard does not declare, each with its id for content_set.',
    inputSchema: { type: 'object', properties: { project }, required: ['project'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'content_set',
    description:
      'Set one value of content_list, where it lives, as the editor\'s Content tab does: a template value\'s default in its artboard\'s data-props (a missing one is declared with it), or what an embed sets (null puts the artboard\'s default back). With remove: true, take an unused value out of the artboard, or drop a name an embed should not set. The value must fit its editor (a colour string, a number, true/false, one of the options, text, a list for a list). Shown live in an open editor; refused while the editor\'s own Claude Code is working on the project, and on a locked artboard.',
    inputSchema: {
      type: 'object',
      properties: {
        project,
        id: { type: 'string', description: 'The row id from content_list.' },
        value: { description: 'The new value (any JSON).' },
        remove: { type: 'boolean', description: 'Take the value out instead of setting it.' },
        dryRun: { type: 'boolean', description: 'Check it and say what would change, write nothing.' },
      },
      required: ['project', 'id'],
    },
  },
  {
    name: 'content_adopt',
    description:
      'Move a work\'s copy and values into its content.json, keyed by stable keys, only when asked to or when it is to get a first language (a single-language work does not need it and keeps working as written): every literal text block gets data-t="<page>.<role>" and its words move to content.json, every alt / title / placeholder / aria-label a data-t-<attr>, every declared artboard value and every value an embed sets a "key". Holes, lists and scripts stay as written. Run again, it only takes what is still literal. Returns the files written. Refused while the editor\'s own Claude Code is working on the project.',
    inputSchema: { type: 'object', properties: { project, source: { type: 'string', description: 'The language the work is written in (BCP 47, e.g. en, zh); guessed from the words when left out.' }, dryRun: { type: 'boolean', description: 'Say what would change, write nothing.' } }, required: ['project'] },
  },
  {
    name: 'content_rename',
    description: 'Rename a key of content.json, in the file and in every page that names it (data-t, data-t-<attr>, "key" in data-props). Keys are lowercase words joined by dots (cover.title).',
    inputSchema: { type: 'object', properties: { project, from: { type: 'string' }, to: { type: 'string' }, dryRun: { type: 'boolean' } }, required: ['project', 'from', 'to'] },
  },
  {
    name: 'sizes',
    description: 'The named page sizes (px) a canvas artboard, slide or motion format can take, grouped by platform or use (screens, devices, WeChat, Chinese and global platforms, ads, app stores, print, ratios): id, name, width, height and what it is for. Use it to pick a size for a request like "a Xiaohongshu cover"; set it with the project\'s size controls or `new --size <id>`.',
    inputSchema: { type: 'object', properties: { group: { type: 'string', description: 'Only this group id (e.g. wechat, cn, global, print, app).' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'history',
    description: "A project's change log, newest last: who changed which file (person, jQuery, Claude Code, outside edit) and how.",
    inputSchema: {
      type: 'object',
      properties: { project, since: { type: 'string', description: 'After an entry id, a time, or how long ago (30m, 2h, 1d).' }, limit: { type: 'number' } },
      required: ['project'],
    },
    annotations: { readOnlyHint: true },
  },
];

type Args = Record<string, unknown>;
type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string } | { type: 'resource_link'; uri: string; name: string; mimeType: string };

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
const json = (v: unknown): Content[] => [{ type: 'text', text: JSON.stringify(v) }];

/** The uri of a kind's format reference, and of one of its pages. */
const skillUri = (word: string, page?: string) => `tingly-design://skills/${word}${page ? `/${page}` : ''}`;

async function callTool(ctx: Ctx, name: string, a: Args): Promise<Content[]> {
  switch (name) {
    case 'projects':
      return json(await projects());
    case 'open': {
      if (str(a.kind)) {
        const made = await create(ctx, { kind: str(a.kind), target: str(a.project), title: str(a.title), size: str(a.size), look: str(a.look), global: !looksLikePath(str(a.project) ?? '') });
        return opened(made);
      }
      return opened(await resolveProject(ctx, str(a.project), 'list', 'name'));
    }
    case 'check': {
      const r = await check(ctx, await resolveProject(ctx, str(a.project), 'check', 'name'));
      return json(r);
    }
    case 'look': {
      const p = await resolveProject(ctx, str(a.project), 'check', 'name');
      const one = str(a.pick);
      const r = await check(ctx, p, { snapshots: true, pick: pickFor(p.kind, one), format: p.kind === 'motion' && one ? [one] : undefined });
      const out: Content[] = json({ ...r, snapshots: r.snapshots?.files });
      // the pictures themselves, brought down to a size a model reads at a glance, as many as fit: it looks at them without another call
      const pictures = (r.snapshots?.files ?? []).filter((f) => f.endsWith('.png')).slice(0, INLINE_PICTURES);
      const { shrinkPictures } = await import('./render');
      const small = await shrinkPictures(await Promise.all(pictures.map((f) => readFile(f))), PICTURE_SIDE);
      let bytes = 0;
      for (const [i, data] of small.entries()) {
        if ((bytes += data.length) > INLINE_BYTES) break;
        out.push({ type: 'text', text: pictures[i] }, { type: 'image', data: data.toString('base64'), mimeType: 'image/png' });
      }
      return out;
    }
    case 'export': {
      const p = await resolveProject(ctx, str(a.project), 'export', 'name');
      if (p.kind === 'design' && str(a.as)?.toLowerCase() === 'png' && a.scale !== undefined && a.scale !== 1 && a.scale !== 2) throw new CommandError(translator(ctx.lang)('cli.pngScale'));
      const format = Array.isArray(a.format) ? a.format.map(String) : str(a.format)?.split(',').map((f) => f.trim());
      // files go next to the project, never wherever this process happens to run
      const r = await exportProject(ctx, p, { as: str(a.as), out: resolve(p.dir, 'renders'), ...pickFor(p.kind, str(a.pick)), format, scale: typeof a.scale === 'number' ? a.scale : undefined });
      return json(r);
    }
    case 'prompt': {
      const p = await resolveProject(ctx, str(a.project), 'prompt', 'name');
      const session = str(a.session);
      const r = await prompt(ctx, p, { text: str(a.prompt), file: str(a.file), resume: session === 'new' ? undefined : session, fresh: session === 'new', source: 'mcp' });
      // a run that failed or was stopped still says so in `outcome`, with what it changed before it ended
      return json(r);
    }
    case 'motion_outline':
      return json(await motionOutline(ctx, await resolveProject(ctx, str(a.project), 'motion', 'name'), { format: str(a.format) }));
    case 'motion_sample': {
      const p = await resolveProject(ctx, str(a.project), 'motion', 'name');
      const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? undefined : [v]);
      return json(await motionSample(ctx, p, { at: list(a.at), format: str(a.format), only: list(a.only)?.map(String) }));
    }
    case 'motion_look': {
      const p = await resolveProject(ctx, str(a.project), 'motion', 'name');
      const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? undefined : [v]);
      return json(await motionLook(ctx, p, { at: list(a.at), every: a.every, by: str(a.by), max: typeof a.max === 'number' ? a.max : undefined, format: str(a.format) }));
    }
    case 'effects_list':
      return json(await effectsCommand(ctx, await resolveProject(ctx, str(a.project), 'motion', 'name'), { sub: 'list', query: str(a.query), scope: str(a.scope) as 'project' | 'mine' | 'all' | undefined }));
    case 'effects_use':
      return json(await effectsCommand(ctx, await resolveProject(ctx, str(a.project), 'motion', 'name'), { sub: 'use', name: str(a.name) }));
    case 'motion_edit': {
      const p = await resolveProject(ctx, str(a.project), 'motion', 'name');
      return json(await motionEdit(ctx, p, { ops: a.ops, dry: a.dryRun === true }));
    }
    case 'content_list':
    case 'content_check': {
      const p = await resolveProject(ctx, str(a.project), 'content', 'name');
      return json(await contentList(ctx, p, { problems: name === 'content_check' || a.problems === true }));
    }
    case 'content_set': {
      const p = await resolveProject(ctx, str(a.project), 'content', 'name');
      const id = str(a.id);
      if (!id) throw new RpcError(-32602, 'content_set needs an id');
      if (!('value' in a) && a.remove !== true) throw new RpcError(-32602, 'content_set needs a value or remove: true');
      return json(await contentSet(ctx, p, { id, value: a.value, remove: a.remove === true, dry: a.dryRun === true }));
    }
    case 'content_adopt': {
      const p = await resolveProject(ctx, str(a.project), 'content', 'name');
      return json(await contentAdopt(ctx, p, { source: str(a.source), dry: a.dryRun === true }));
    }
    case 'content_rename': {
      const p = await resolveProject(ctx, str(a.project), 'content', 'name');
      const from = str(a.from);
      const to = str(a.to);
      if (!from || !to) throw new RpcError(-32602, 'content_rename needs from and to');
      return json(await contentRename(ctx, p, { from, to, dry: a.dryRun === true }));
    }
    case 'history': {
      const p = await resolveProject(ctx, str(a.project), 'history', 'name');
      return json(await history(ctx, p, { since: str(a.since), limit: typeof a.limit === 'number' ? a.limit : undefined }));
    }
    case 'sizes':
      return json(sizesList(ctx, str(a.group)));
    default:
      throw new RpcError(-32602, `Unknown tool ${name}`);
  }
}

/** A project entered: where it is, what is in it, and which format reference to read before editing it. */
async function opened(p: Project): Promise<Content[]> {
  const uri = skillUri(KIND_WORD[p.kind]);
  return [...json({ ...(await outline(p)), kind: p.kind, formatReference: uri }), { type: 'resource_link', uri, name: `${KIND_WORD[p.kind]} format reference`, mimeType: 'text/markdown' }];
}

class RpcError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

async function resources() {
  const out = [];
  for (const s of await skills()) {
    out.push({ uri: skillUri(s.word), name: s.name, title: `${s.word} format reference`, description: s.description, mimeType: 'text/markdown' });
    // the reference pages the format reference names (such as slides' layout)
    for (const page of await skillPages(s)) out.push({ uri: skillUri(s.word, page.name), name: `${s.name}/${page.name}`, title: `${s.word} reference: ${page.name}`, mimeType: 'text/markdown' });
  }
  return out;
}

/** A resource by uri: a kind's format reference, or one of its pages. */
async function readResource(uri: string): Promise<string | undefined> {
  const m = /^tingly-design:\/\/skills\/([\w-]+)(?:\/([\w-]+))?$/.exec(uri);
  const s = m ? (await skills()).find((x) => x.kind === KINDS[m[1]]) : undefined;
  if (!m || !s) return undefined;
  return m[2] ? (await skillPages(s)).find((p) => p.name === m[2])?.text : s.text;
}

const PROMPTS = [
  {
    name: 'make',
    description: 'Make a new project of a kind and fill it from a brief, with the kind\'s format reference included.',
    arguments: [
      { name: 'kind', description: WIZARD_KINDS.join(', '), required: true },
      { name: 'name', description: 'A launcher name, or a path to a folder to create it in.', required: true },
      { name: 'brief', description: 'What to make.', required: true },
    ],
  },
  {
    name: 'edit',
    description: 'Change an existing project as asked, with its kind\'s format reference included.',
    arguments: [
      { name: 'project', description: 'A project name from `projects`, or the path to a project folder.', required: true },
      { name: 'brief', description: 'What to change.', required: true },
    ],
  },
];

const STEPS = 'Edit the files in the project folder with your own file tools, following the format reference. After each edit run `check`; to see the result run `look` (with `pick` for one board, slide, tab or view). Run `export` only if a finished file is asked for.';

async function getPrompt(ctx: Ctx, name: string, a: Record<string, unknown>) {
  const t = translator(ctx.lang);
  const brief = str(a.brief);
  if (!brief) throw new RpcError(-32602, 'Missing argument: brief');
  let kind: Kind;
  let lead: string;
  if (name === 'make') {
    const k = KINDS[str(a.kind) ?? ''];
    if (!k) throw new CommandError(t('cli.badKind', { kind: str(a.kind) ?? '' }));
    if (!str(a.name)) throw new RpcError(-32602, 'Missing argument: name');
    kind = k;
    lead = `Make a new ${KIND_WORD[k]} project: call \`open\` with project "${str(a.name)}" and kind "${KIND_WORD[k]}", then fill it. ${STEPS}`;
  } else if (name === 'edit') {
    const p = await resolveProject(ctx, str(a.project), 'list', 'name');
    kind = p.kind;
    lead = `Change the project "${p.name}" (a ${KIND_WORD[p.kind]}, folder ${p.dir}). Call \`open\` first to see what is in it. ${STEPS}`;
  } else {
    throw new RpcError(-32602, `Unknown prompt ${name}`);
  }
  const uri = skillUri(KIND_WORD[kind]);
  const text = (await readResource(uri)) ?? '';
  return {
    description: PROMPTS.find((x) => x.name === name)?.description,
    messages: [
      { role: 'user', content: { type: 'text', text: `${lead}\n\nThe request: ${brief}` } },
      { role: 'user', content: { type: 'resource', resource: { uri, mimeType: 'text/markdown', text } } },
    ],
  };
}

async function answer(ctx: Ctx, m: JsonRpc): Promise<unknown> {
  const p = m.params ?? {};
  switch (m.method) {
    case 'initialize': {
      const asked = String(p.protocolVersion ?? '');
      return {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: 'tingly-design', title: 'Tingly Design', version: VERSION },
        instructions: INSTRUCTIONS,
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call': {
      const name = String(p.name ?? '');
      if (!TOOLS.some((x) => x.name === name)) throw new RpcError(-32602, `Unknown tool ${name}`);
      const started = Date.now();
      log('info', 'mcp.tool.start', { tool: name });
      try {
        const content = await callTool(ctx, name, (p.arguments as Args) ?? {});
        log('info', 'mcp.tool.done', { tool: name, ms: Date.now() - started });
        return { content };
      } catch (e) {
        if (e instanceof RpcError) throw e;
        // a tool that ran and failed tells the model why, in the result, so it can correct itself
        const text = e instanceof HttpError ? translator(ctx.lang)(`errors.${e.key}`, e.params) : (e as Error).message;
        log('warn', 'mcp.tool.failed', { tool: name, error: text });
        return { content: [{ type: 'text', text }], isError: true };
      }
    }
    case 'resources/list':
      return { resources: await resources() };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
    case 'resources/read': {
      const uri = String(p.uri ?? '');
      const text = await readResource(uri);
      if (text === undefined) throw new RpcError(-32002, `Resource not found: ${uri}`);
      return { contents: [{ uri, mimeType: 'text/markdown', text }] };
    }
    case 'prompts/list':
      return { prompts: PROMPTS };
    case 'prompts/get':
      try {
        return await getPrompt(ctx, String(p.name ?? ''), (p.arguments as Record<string, unknown>) ?? {});
      } catch (e) {
        // a missing project or a bad kind is the caller's mistake in the words of its language, not a broken server
        if (e instanceof CommandError) throw new RpcError(-32602, e.message);
        throw e;
      }
    default:
      throw new RpcError(-32601, `Method not found: ${m.method}`);
  }
}

/** One message in, its reply out; a notification or a client's reply gets none (null). */
export async function handleMcp(m: JsonRpc, lang: Language, inServer: boolean, signal?: AbortSignal, pngKey?: string): Promise<JsonRpc | null> {
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  if (typeof m.method !== 'string' || m.id === undefined || m.id === null) return null;
  try {
    return { jsonrpc: '2.0', id: m.id, result: await answer({ lang, inServer, signal, pngKey }, m) };
  } catch (e) {
    const code = e instanceof RpcError ? e.code : -32603;
    return { jsonrpc: '2.0', id: m.id, error: { code, message: (e as Error).message } };
  }
}
