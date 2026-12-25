/** The `tingly-design` command's own words: help, what each command prints, and why it stopped. */
export default {
  help: `Tingly Design {{version}}: canvases, slides, design systems, dashboards, docs and motion pieces as plain files.

Usage: tingly-design [command] [options]

  (no command)                     open the editor at the launcher
  open [project]                   open a project in the editor
  open <file.md>                   edit one Markdown file where it is: saved in place, no project made
  serve                            run the server only (for a host or a service)
  new <kind> <name or folder>      create a project: canvas, slides, design-system, dashboard, doc, motion
  new -i                           ask for the kind, title, folder and size (also: new with nothing, in a terminal)
  list [project]                   the projects, or what is in one (boards, slides, scenes, tabs, datasets)
  check [project]                  a project's problems, or what this machine can do
  export <project> --as <format>   export, as the Export menu does: any project as zip (the whole project);
                                   claude-design: the original Claude type's files (canvas, slides, design system, dashboard);
                                   canvas pdf, png, md; slides pdf, pptx, png, html, md, notes; doc pdf, docx, html, md, wechat, png;
                                   design system png; dashboard pdf, png; motion mp4, gif, png (its cover), html (a player),
                                   webm (transparent), lottie, dotlottie, svg (animated)
  import <file.zip or folder>      a project from a .zip made by export --as zip (or a zipped project folder), a Claude
                                   Design package (the .zip, or the folder Claude Code saved) or a Claude Docs .md export
  prompt <project> <request>       hand a request to Claude Code, as the request bar does: it edits the
                                   files, the open editor shows it live; prints what it changed
  sizes [group]                    the named page sizes (id, pixels, what for), grouped; --json for data
  history <project>                the change history: who changed which file, newest last
  motion outline [project]         a motion piece's scenes and elements with their timing, the indexes edits take
  motion sample [project] --at <t> what is on screen at those times (opacity, move, scale…), no browser needed
  motion edit [project] --ops <f>  typed timing edits (setEntrance, setExit, setKeys, retime, stagger, setStagger,
                                   setSplit, setStates, setPath, setEasing, setTransition, setSceneDuration,
                                   setBeats, setCamera, setOrigin, setScreen, setDepth, setPersp,
                                   applyRecipe, setStyle)
                                   from a JSON list; --dry-run shows them only
  content list [project]          the work's values: every template value and embed value, with
                                   where each is used and its problems (--problems for those only)
  content set [project] --id <id>  set one value (--value, JSON or text; null resets an embed's),
                                   or --remove an unused one or a name an embed should not set
  content check [project]          only the problems: missing values, unused values, unknown embed names
  content adopt [project]          move the copy and values into content.json, by key: only for a work
                                   that is to get more languages (--source <lang>); a single-language
                                   work does not need it
  content rename [project]         rename a key everywhere: --from <key> --to <key>
  skills [add [folder]]            the format references an agent reads before editing a project;
                                   add copies them into the folder's .claude/skills/ (default: here)
  mcp                              these commands as an MCP server on stdio, for an agent to start
                                   (the running editor also serves them at <address>/mcp)
  assemble <post folder>           mix narration and captions into a finished video:
                                   --check validates, --print-plan prints the resolved times

A project is its folder: give a path (none: the folder you are in, for export, prompt and history), or add -n for a name. With the editor already open on the
projects folder, open and new go through it: no second server, and the launcher shows the change at once.
Exports other than zip and motion are drawn by the editor in Chrome: the one already open, or one
started for the export and stopped after it. Chrome is found on this machine (CHROME_PATH,
PUPPETEER_EXECUTABLE_PATH, Playwright's cache, the usual install folders, the PATH) unless --chrome,
TD_CHROME or tools.chrome in the configuration file names one. A sandbox failure stops the launch; use a browser with a working sandbox.

Options:
  --projects <folder>   the projects folder (default: {{projects}})
  --json                print data for a script or an agent
  --port <n>            serve, open: the port (0 picks a free one)
  --host <address>      serve, open: the address to listen on (default 127.0.0.1)
  --title <text>        new: the title shown in the launcher
  -n, --name            open, check, export, prompt, history, list: read the project argument as a name, not a path
  -i, --interactive     new: ask for whatever is not given, then offer to open the project
  --global              new: keep a bare name in the projects folder instead of a folder of that name here
  --size <W>x<H>        new canvas, slides or motion: the first artboard's, the deck's or format's size, or a
                        name from the New dialog's list (wechat, tall, story, og, a4, wide, mpu, …)
  --look <name>         new design-system: start from a look (nord, swiss-grid, dracula, …) instead of blank
  --format <a,b>        export: the motion formats to render (default: all)
  --board, --slide, --tab, --view <name>   export: one board (file or title), slide (id or number),
                        tab (id or title) or design-system view, instead of all of them
  --scale 2             export a canvas: PNG @2x; motion: draw each frame at 2× and scale it down (sharper type)
  --snapshots           check: also draw every board, slide, tab, view or cover, report what fails,
                        and keep the pictures (in renders/check/, or --out) to look at
  --out <folder>        export: where files go (default: the project's renders/; a zip goes to the current folder)
  --post <folder>       export motion: write a post folder (video, timing.json, starter post.json)
  --check               assemble: validate the cues and files, do not render
  --print-plan          assemble: print the resolved cue times and gains, do not render
  --files-only          export --as zip: leave out the change log and the design systems it installed
  --chrome <path>       export, check: the Chrome or Edge to draw with (default: find one on this machine)
  --chrome-arg=<flag>   export, check: one more Chrome flag, repeatable (e.g. --chrome-arg=--lang=en-US)
  --keep-temp           export, check: keep Chrome's temporary folder, to look at it
  --at <t,t>            motion sample: the times to look at (1200 is milliseconds; 1.2s, 500ms)
  --only <a,b>          motion sample: only these elements (ids or outline indexes)
  --ops <file|-|json>   motion edit: the edits, as a JSON list of ops
  --dry-run             motion edit: show what would change, write nothing
  --id <id>             content set: the row to set, as content list gives it (prop:Board.dc.html#accent)
  --value <json|text>   content set: the new value
  --remove              content set: take the value out instead
  --problems            content list: only the rows with a problem
  --from, --to <key>    content rename: the key and its new name
  --source <lang>       content adopt: the language the work is written in (default: guessed)
  --speed, --fps, --quality low|medium|high, --width, --height   export: video settings
  --since <id or time>  history: after an entry id (from --json), a time, or how long ago (30m, 2h, 1d)
  --limit <n>           history: the last n entries (default 20, all with --since)
  --file <file>         prompt: the board, slide, tab or scene the request is about
  --continue <session>  prompt: continue a particular conversation an earlier prompt printed
  --new                 prompt: start a new conversation (the project's last one is continued by default)
  --force               skills add: replace a copy that differs from this version's
  -v, --version         the version
  -h, --help            this help`,
  unknownCommand: 'Unknown command {{name}}. Run tingly-design --help for the list.',
  needProject: 'Give the project’s folder: tingly-design {{command}} <folder>, or run it inside the project',
  needKind: 'Name a kind: canvas, slides, design-system, dashboard, doc or motion',
  badKind: '{{kind}} is not a kind. Kinds: canvas, slides, design-system, dashboard, doc, motion',
  badPage: '{{page}} is not a reference page of this kind. Pages: {{pages}}',
  badLook: '--look {{look}} is not one of the looks: {{looks}}.',
  lookOnlyDs: '--look only applies to a design system.',
  badSizeGroup: 'No size group {{group}}. Groups: {{groups}}.',
  badBoardSize: '--size {{size}} is neither a width and height each from {{min}} to {{max}} px (1080x1440) nor one of the named sizes: {{sizes}}.',
  needName: 'Name the project or give a folder: tingly-design new {{kind}} <name or folder>',
  globalPath: '--global keeps a project in the projects folder, so it takes a name, not a path: {{target}}',
  nameTaken: 'There is already a project called {{name}}. Pick another name, or give a path.',
  noProjectAt: 'There is no project at {{path}}',
  useName: 'A project named {{name}} is at {{paths}}. Give its path, or add --name to use the name.',
  nameAmbiguous: 'More than one project is called {{name}}. Give the path of the one you mean:\n{{paths}}',
  created: 'Created {{kind}} {{name}} in {{path}}',
  listEmpty: 'No projects yet in {{dir}}. Create one with tingly-design new <kind> <name>.',
  badArgs: '{{message}}. Run tingly-design --help for the options.',
  seconds: '{{n}}s',
  attached: 'Opening {{url}} in the editor already running (process {{pid}}).',
  badSince: '--since {{since}} is not an entry id, a time or how long ago (30m, 2h, 1d).',
  noEntry: '{{name}}’s change history has no entry {{id}} (it keeps the last 500).',
  historyEmpty: 'No changes recorded in {{name}} yet.',
  historyNone: 'No changes in {{name}} since then.',
  historyMore: '{{count}} earlier changes not shown (--limit, or --json for all).',
  words: '{{n}} words',
  needTerminal: 'Interactive creation needs a terminal. Give the kind and name instead: tingly-design new <kind> <name or folder>',
  cancelled: 'Cancelled, nothing was created.',
  createdNext: 'Open it with: tingly-design open {{path}}',
  wizard: {
    kind: 'What are you making?',
    group: 'Size category',
    size: 'Size',
    title: 'Title',
    name: 'Folder name, or a path to keep it somewhere else',
    custom: 'Width x height',
    default: '(default)',
    choose: 'Choose a number or a name{{default}}:',
    openNow: 'Open it in the editor now?',
    complaint: {
      empty: 'Give it a title.',
      badName: 'A folder name can only use letters, digits, - and _, and must start with a letter or digit.',
      taken: '{{where}}/{{name}} already exists.',
      badSize: 'Width and height are each from {{min}} to {{max}} px, like 1080x1440.',
      badChoice: 'Not one of the choices.',
    },
  },
  kind: {
    design: 'canvas',
    slides: 'slides',
    'design-system': 'design system',
    dashboard: 'dashboard',
    docs: 'doc',
    motion: 'motion',
  },
  problems: {
    badIndex: '{{file}} is not readable JSON',
    missingFile: 'lists {{ref}}, which is missing',
    unlisted: 'is not listed in {{ref}}, so the editor does not show it',
    badSize: '{{ref}} has the size {{size}}, outside the size range (whole pixels from {{min}} to {{max}}), so it may be drawn at a default size or refused when exported',
    badCover: 'the cover scene {{ref}} is missing',
    cuts: '{{count}} scene changes carry nothing over, so the piece may read as a slideshow: tell it as one scene with beats (data-beats), a camera (data-camera) and elements that change (data-to), or carry elements across with a magic transition',
    badFile: '{{message}}',
    issue: '{{message}}',
    badDataset: '{{message}}',
    badTokens: '{{message}}',
    snapshot: 'could not be drawn: {{message}}',
    pageError: 'threw while the editor showed it: {{message}}',
    notLoaded: 'asked for something that did not load: {{message}}',
    seek: '{{count}} of {{total}} frames come out different when shown again (most at {{at}} ms): something in a scene or an artboard reads the clock, draws at random or animates on its own, so the video will not match the preview',
  },
  scoreOff: 'Soundtrack scores are not switched on; set experimental.score in the config file, or DC_EXPERIMENTAL=score.',
  scoreUsage: 'Usage: score <render|beats> <project> <scores/name.score.json> [--out file.wav], or score fit <project> [--at 6s,12.5s] [--bpm 80-140]',
  scoreBadBpm: 'A tempo range looks like 80-140, not {{value}}',
  scoreFitCuts: 'Turning points: {{cuts}}',
  scoreFitHead: 'bpm {{bpm}} · {{meter}} · clip start {{start}} s · clip duration {{duration}} s · worst miss {{worst}} ms',
  scoreFitSection: '  {{name}}: {{bars}} bars from {{lands}}{{error}}',
  scoreFitShared: '  skipped, in the same bar as the turn before (a bar holds one section start): {{cuts}}',
  scoreFitNone: 'No turning points to fit: the piece has no scene after the first and no named beats; pass --at.',
  scoreBadPath: '{{file}} is not a path like scores/theme.score.json',
  scoreMissing: '{{file}} is not in the project',
  scoreNotJson: '{{file}} is not a JSON object',
  scoreDone: 'Wrote {{file}} ({{seconds}})',
  audioRules: {
    'audio-bad-item': 'audio[{{index}}]: each entry needs a src, such as audio/music.mp3',
    'audio-bad-src': 'audio[{{index}}]: {{src}} is not a path like audio/music.mp3',
    'audio-missing': 'audio[{{index}}]: {{src}} is not in the project',
    'audio-bad-start': 'audio[{{index}}].start must be a number of seconds ≥ 0',
    'audio-bad-offset': 'audio[{{index}}].offset must be a number of seconds ≥ 0',
    'audio-bad-duration': 'audio[{{index}}].duration must be a positive number of seconds',
    'audio-bad-volume': 'audio[{{index}}].volume must be between 0 and 1',
    'audio-bad-fade': 'audio[{{index}}].fadeIn and fadeOut must be numbers of seconds ≥ 0',
    'audio-fade-no-duration': 'audio[{{index}}]: fadeOut needs a duration',
    'audio-fade-overlap': 'audio[{{index}}]: fades ({{fades}} s) are longer than the clip ({{clip}} s)',
    'audio-past-end': 'audio[{{index}}]: starts at {{start}} s, after the piece ends at {{end}} s',
    'audio-gain-hot': 'audio[{{index}}].gain is {{gain}} dB; above 0 dB may clip',
    'audio-speed': 'speed is {{speed}}×; sound does not follow speed, so scenes move against it',
    'score-bad-json': '{{path}} the score is not a JSON object',
    'score-bad-bpm': 'score bpm must be a number from {{min}} to {{max}}',
    'score-bad-synth': 'score synth {{synth}} is not known; this version has synth {{have}}',
    'score-bad-meter': 'score meter must look like [4, 4]: beats from 1 to 12 over a quarter note',
    'score-bad-key': 'score key “{{key}}” is not like “A minor” or “Bb major”',
    'score-bad-swing': 'score swing must be between 0 and 1',
    'score-bad-ramp': '{{path}} must be "up", "down" or [from, to] with both between 0 and 1',
    'score-bad-sweep': '{{path}} must be "open", "close" or [from, to] with both between 0 and 1',
    'score-bad-pedal': '{{path}} must be a period like "1bar", spans like "0:3.9 4:7.9" (beats), or true (with a pedal row on the score)',
    'score-bad-duck': '{{path}} must be between 0 and 1',
    'score-bad-cue': '{{path}} must be "start" or "end", and only a part with notes can have one',
    'score-drums-control': 'part “{{id}}” is drums; sweep, duck and pedal do nothing there (ramp still sets the hits’ strength)',
    'score-no-sections': 'score has no sections',
    'score-bad-section': '{{path}} needs a name of letters, digits, - or _',
    'score-dup-section': '{{path}}: the section name “{{name}}” is used twice',
    'score-bad-section-bars': '{{path}} must be a whole number of bars from 1 to 512',
    'score-bad-energy': '{{path}} must be between 0 and 1',
    'score-too-long': 'the score lasts {{seconds}} s; the limit is {{max}} s',
    'score-no-parts': 'score has no parts',
    'score-bad-part': '{{path}} needs an id of letters, digits, - or _',
    'score-dup-part': '{{path}}: the part id “{{id}}” is used twice',
    'score-bad-inst': '{{path}}: “{{inst}}” is not an instrument; use one of {{list}}',
    'score-bad-in': '{{path}} names a section that does not exist (“{{name}}”), or is not "*" or a list',
    'score-bad-vol': '{{path}} must be between 0 and 1',
    'score-bad-pan': '{{path}} must be between -1 and 1',
    'score-bad-oct': '{{path}} must be a whole number from -2 to 2',
    'score-no-content': '{{path}}: part “{{id}}” has no pattern, chords, notes or follow, so it is silent',
    'score-part-mixed': '{{path}}: part “{{id}}” has more than one of pattern, chords, notes and follow ({{fields}})',
    'score-drums-pitched': '{{path}}: drum part “{{id}}” takes a pattern, not chords, notes or follow',
    'score-pitched-pattern': '{{path}}: only a drums.* part takes a pattern (part “{{id}}”)',
    'score-bad-pattern': '{{path}} must be a row of x, X and . (one 16th note each)',
    'score-bad-voice': '{{path}}: “{{voice}}” is not a drum voice; use one of {{list}}',
    'score-bad-chord': '{{path}}: “{{chord}}” is not a roman-numeral chord like i, VI, V7 or bVII',
    'score-bad-per': '{{path}}: “{{per}}” is not a length like 1bar, 2bar, 1/2bar or 2beat',
    'score-bad-style': '{{path}} must be sustain, arp or rhythm',
    'score-bad-voicing': '{{path}} must be close or open',
    'score-bad-rhythm': '{{path}} must be a row of x, X and . (bass may also use f and o); style rhythm needs one',
    'score-follow-missing': '{{path}}: “{{follow}}” is not a part with chords',
    'score-bad-note': '{{path}} must be notes like “A4/8 C5 r/4”',
    'score-bad-master': '{{path}} is out of range',
    'score-drum-kits': 'the drum parts use more than one kit ({{kits}}); one kit plays at a time',
    'score-too-many-parts': 'a score has at most {{max}} pitched parts',
  },
  notScrolled: 'This piece is not a scrolled page: the long picture needs data-scroll on its scene.',
  player: { play: 'Play', time: 'Time', format: 'Format', speed: 'Speed', chapters: 'Chapters', progress: 'Scroll progress', noscript: 'This page needs JavaScript to play its scrolling story.' },
  layoutRules: {
    clipped: 'text is cut off by its box: “{{text}}”',
    outside: 'text runs past the edge: “{{text}}”',
    contrast: 'text is hard to read on its background (contrast {{ratio}}:1): “{{text}}”',
    contrastMany: '{{count}} texts are hard to read on their background (the faintest at contrast {{ratio}}:1, “{{text}}”)',
    blank: 'nothing is drawn',
    gap: 'a band {{size}} px tall ({{percent}}% of the height) is empty from {{at}} px down; shrink the board or spread the content',
    boxOutside: 'a box runs past the edge and is cut off: “{{text}}”',
    boxOverflow: 'a box is wider than the row or grid that holds it, so it pushes its neighbours aside: “{{text}}”',
    squeezed: 'text is squeezed into a column a few characters wide ({{lines}} lines): “{{text}}”',
    small: 'text is {{size}} px, under this deck’s floor of {{floor}} px: “{{text}}”',
    broken: 'a word is broken across two lines: “{{text}}”; widen the box or shorten the line',
    unitSplit: 'a figure and its unit or currency sit on different lines: “{{text}}”; widen the box or join them with a no-break space',
    short: 'the content under “{{text}}” ends at {{percent}}% of the slide’s height; set it larger or spread it down the slide',
    nan: '{{where}} shows a number that did not work out: “{{text}}”; a value reached the chart or figure as text, a missing field or an empty list',
    nanMore: '{{where}} shows a number that did not work out: “{{text}}” (and {{more}} more like it); a value reached the chart or figure as text, a missing field or an empty list',
    empty: '{{where}} drew nothing: no marks, no rows; the data may be empty or the script returned before drawing',
    emptyMore: '{{where}} drew nothing: no marks, no rows (and {{more}} more like it); the data may be empty or the script returned before drawing',
    labelOverlap: 'labels in {{where}} lie on top of each other: “{{text}}” and “{{other}}”; thin the ticks, shorten or rotate the labels',
    labelOverlapMore: 'labels in {{where}} lie on top of each other: “{{text}}” and “{{other}}” (and {{more}} more pairs); thin the ticks, shorten or rotate the labels',
    labelClipped: 'a label in {{where}} is cut off by the edge of its chart: “{{text}}”; widen the margin',
    labelClippedMore: 'a label in {{where}} is cut off by the edge of its chart: “{{text}}” (and {{more}} more); widen the margin',
  },
  slidesRules: {
    platformText: 'text of {{size}}px on a {{width}}px WeChat page; a phone shows it too small, keep it at {{min}}px or more',
    placeholder: 'a placeholder is still on the slide: “{{text}}”',
    headingMoved: 'the heading “{{text}}” sits {{dy}} px down and {{dx}} px right of where {{others}} other slides of its kind put it',
  },
  canvasRules: {
    'order-unknown': 'order lists {{file}}, which is not a board',
    'order-missing': 'order leaves out {{file}}',
    'order-duplicate': 'order lists {{file}} twice',
    'no-x-dc': 'line {{line}}: the file has no x-dc block',
    'no-support-script': 'line {{line}}: the support.js script line is missing',
    'root-missing': 'line {{line}}: x-dc holds no root element',
    'root-size-missing': 'line {{line}}: the root element needs a fixed width and height in its style',
    'root-size': 'line {{line}}: the root is {{width}}×{{height}} but canvas.json says {{boardWidth}}×{{boardHeight}}',
    'preview-size': 'line {{line}}: $preview says {{previewWidth}}×{{previewHeight}} but the root is {{width}}×{{height}}; an embed of this board would be drawn at the wrong size',
    'whole-svg': 'line {{line}}: the board is one svg, which the canvas picks as a single block; draw boxes and small svg arrows',
    'unquoted-attr': 'line {{line}}: {{attr}} on <{{tag}}> has no quotes around its value',
    'unclosed-tag': 'line {{line}}: <{{tag}}> is never closed',
    'stray-close': 'line {{line}}: </{{tag}}> closes nothing',
    'board-overlap': '{{file}} covers {{other}}; move one to a free spot',
    'platform-text': 'text of {{size}}px on a {{width}}px WeChat page; a phone shows it too small, keep it at {{min}}px or more',
    'section-text': 'the section {{id}} has text, which turns it into a sticky note; give it a name instead',
    'section-size': 'the section {{id}} needs a width and height between {{min}} and {{max}}',
    'link-text': 'the link card {{id}} has text, which turns it into a sticky note and loses the link',
    'link-href': 'the link card {{id}} opens nothing: “{{href}}” is neither ?p=<project> nor an http(s) address',
    'slot-in-loop': 'line {{line}}: a picture slot inside <sc-for> is drawn once per row, so a dropped picture cannot fill it',
    'time-raf': 'line {{line}}: requestAnimationFrame runs on its own clock; a $time board is drawn from props.time alone',
    'time-timer': 'line {{line}}: setInterval / setTimeout run on their own clock; a $time board is drawn from props.time alone',
    'time-clock': 'line {{line}}: Date.now / new Date() / performance.now read the clock; use props.time (ms)',
    'time-random': 'line {{line}}: Math.random is different on every draw; seed it from the index (a small hash) so every frame is the same',
    'time-css-animation': 'line {{line}}: a CSS animation, transition or @keyframes plays on its own clock; compute the value from props.time instead',
  },
  noProblems: 'No problems in {{name}}.',
  problemCount_one: '{{count}} problem',
  problemCount_other: '{{count}} problems',
  machine: {
    title: 'Tingly Design {{version}} on this machine',
    projects: 'Projects folder: {{dir}}',
    chrome: 'Chrome or Edge: {{path}}{{source}}{{version}}',
    chromeSource: ' (from {{source}})',
    chromeVersion: ' · {{version}}',
    noChrome: 'No Chrome or Edge. Looked in: {{searched}}',
    chromeMissingAt: 'No Chrome or Edge at {{from}}={{value}}. Looked in: {{searched}}',
    ffmpeg: 'ffmpeg: found',
    noFfmpeg: 'No ffmpeg: install it, or set tools.ffmpeg in the configuration file (DC_CONFIG). Exporting video needs it.',
    claude: 'Claude Code (claude): found',
    noClaude: 'No Claude Code (claude) on PATH: handing work to Claude Code needs it.',
    running: 'The editor is running at {{url}} (process {{pid}}); open and new go through it.',
    notRunning: 'The editor is not running on this projects folder; open starts it.',
  },
  pdfBoard: 'A canvas PDF holds every board on the open page, so --board does not apply. Use --as png for one board.',
  exportAs: '--as {{as}} is not something a {{kind}} exports. Use {{formats}}.',
  needAs: 'Say what to export: tingly-design export {{project}} --as <format> (zip for any project; tingly-design --help lists each kind’s)',
  opening: 'Opening the editor in Chrome…',
  chromeSandboxBlocked: 'Chrome startup failed ({{path}}): No usable sandbox. The editor did not open. Retry with --chrome /path/to/chrome or set tools.chrome to an approved Chrome or Edge with a working sandbox. Otherwise run the command on another machine or export PNG from the editor in a supported browser.',
  pngScale: 'Canvas PNG scale must be 1 or 2.',
  pngCancelled: 'Canvas PNG cancelled.',
  pngTimeout: 'Canvas PNG timed out.',
  pngStages: 'Canvas PNG failed: local Chrome ({{stage}}); authorized editor ({{reason}}). No file saved.',
  noChrome: `Pictures, PDFs and video are drawn by Chrome or Edge, and there is none on this machine.
  Looked in:
  {{searched}}
  Fix it either way:
    tingly-design export <project> --as <format> --chrome /path/to/chrome
    or put {"tools":{"chrome":"/path/to/chrome"}} in {{config}} (the file DC_CONFIG names).`,
  noEditorBuild: 'This export is drawn by the editor’s page, which is not built here. Run pnpm build, or open the editor (pnpm dev) and export again.',
  noEditorPage: 'The editor did not open in Chrome ({{detail}}).',
  noPick: 'there is nothing called {{what}} in this project',
  notOffered: 'the Export menu has no {{item}} here',
  nothingSaved: 'nothing was saved',
  exportFailed: '{{what}}: {{error}}',
  snapshotsWrote_one: '{{count}} picture in {{dir}}',
  snapshotsWrote_other: '{{count}} pictures in {{dir}}',
  needPrompt: 'Say what to do: tingly-design prompt {{project}} "<request>"',
  noFile: 'There is no {{file}} in this project.',
  needFile: 'Name the board, slide or scene with --file (there is none to default to).',
  promptStopped: 'Stopped.',
  promptChanged_one: '{{count}} change in the history:',
  promptChanged_other: '{{count}} changes in the history:',
  promptNoChanges: 'No files changed.',
  promptContinue: 'The next prompt on {{project}} continues this conversation (session {{session}}); add --new to start over.',
  notListed: '{{path}} is not in this editor’s launcher. Open it there first (Open a folder), or export it with the command line.',
  skillsUsage: 'Use tingly-design skills to list them, or tingly-design skills add [folder] to copy them into a folder.',
  skill: {
    added: 'Added {{file}}',
    updated: 'Updated {{file}}',
    same: 'Up to date: {{file}}',
    kept: 'Kept {{file}}, which differs from this version’s',
  },
  skillsKept: 'Add --force to replace the copies that differ.',
  needZip: 'Name the file to import: tingly-design import <file.zip, file.pptx, file.md or folder>',
  pptxKept: 'Original PowerPoint: {{source}} · Conversion report: {{report}}',
  noClaudeDesign: 'A {{kind}} has no Claude Design format. Docs go through Markdown (--as md); motion has no original type.',
  importedClaudeDesign: 'Imported {{name}} ({{kind}} from Claude Design) into {{path}}',
  noFileAt: 'There is no file at {{path}}',
  imported: 'Imported {{name}} into {{path}}',
  importedSystems: 'With the design system {{systems}}.',
  noFormat: '{{format}} is not a format of this piece. Formats: {{formats}}',
  rendering: 'Rendering {{format}} ({{done}}/{{total}} frames)',
  wrote: 'Wrote {{file}}',
  serving: 'Tingly Design {{version}} on {{url}} (projects: {{dir}}). Press Ctrl+C to stop.',
  servingFile: 'Tingly Design {{version}} on {{url}}, editing {{file}}. Press Ctrl+C to stop.',
  mdOldServer: 'The editor running here is too old to open a single file. Restart it, then open the file again.',
  portBusy: 'Port {{port}} is in use; using {{free}} instead.',
  postFolder: 'Post folder: {{dir}}',
  postStarter: 'A starter post.json was written; add narration audio and fill each cue’s duration.',
  postMp4: 'A post folder holds an MP4: use --as mp4 with --post.',
  postOut: 'Give one of --post (a portable post folder) or --out (where the video goes), not both.',
  postOneFormat: 'A post folder holds one format; give one name with --format.',
  postError: 'error',
  postWarning: 'warning',
  postSummary: '{{errors}} errors, {{warnings}} warnings',
  motionOnly: '{{name}} is a {{kind}}; motion commands work on motion pieces.',
  needRename: 'Name the key and its new name: --from <key> --to <key>',
  contentUsage: 'Usage: tingly-design content <list|set|check|adopt|rename> [project] (set takes --id and --value or --remove; rename takes --from and --to)',
  needContentId: 'Name the value: --id <id>, as content list shows it',
  needContentValue: 'Give the value: --value <json or text>, or --remove',
  contentNone: 'No values in {{name}}.',
  contentFine: 'No problems in {{name}}.',
  contentSet: '{{id}}: {{summary}}',
  contentProblems: '{{count}} problem(s)',
  effectsUsage: 'Usage: tingly-design effects <list|save|use> [project] (list takes --query and --scope project|mine|all; save and use take --effect)',
  effectsNeedName: 'Name the effect: --effect <name>',
  effectsNone: 'No effects found.',
  effectsMissingHere: 'This project has no effect “{{name}}” in effects/.',
  effectsMissingMine: 'Your effects have no “{{name}}”.',
  effectsProblems: 'The effect “{{name}}” is not saved: {{detail}}',
  effectsSaved: 'Saved “{{name}}” to your effects (version {{version}}).',
  effectsUsed: 'Copied “{{name}}” (version {{version}}) into this project’s effects/.',
  effectsUpdate: '“{{name}}” has a newer version in your effects ({{have}} → {{latest}}); use it again to update.',
  badLookBy: 'look --by is beats, scenes or even, not “{{by}}”.',
  lookNothing: 'Nothing to look at: the piece has no scenes.',
  motionLook: 'Contact sheet of {{count}} frames: {{file}}',
  motionUsage: 'Usage: tingly-design motion <outline|sample|edit|look> [project] (sample takes --at, edit takes --ops, look takes --at, --every or --by beats|scenes|even, --max)',
  needAt: 'Say when to look: --at 0,1.2s,2.5s (numbers are milliseconds)',
  badAt: '“{{value}}” is not a time: write 1200 (milliseconds), 1.2s or 500ms',
  tooManyAt: 'At most {{max}} times at once.',
  needOps: 'Give the edits: --ops <file.json>, --ops - for standard input, or the JSON itself',
  badOpsJson: 'The edits are not JSON: {{detail}}',
  motionOutline: '{{name}} · {{format}} {{width}}×{{height}} · {{fps}} fps · {{duration}}',
  motionScene: 'scene {{id}} · {{start}} +{{duration}}{{transition}}',
  motionSampleAt: 'at {{t}}',
  motionHidden: 'hidden',
  motionMagic: '  magic move carries {{pairs}} into the next scene',
  motionBeats: '  beats: {{beats}}',
  motionEdited: '{{count}} change(s) in {{files}} file(s).',
  motionDry: '{{count}} change(s) would be made (dry run, nothing written).',
  motionNoChange: 'Nothing to change: the files already say that.',
  motionEdit: {
    op: 'Edit {{n}}: {{message}}',
    badOps: 'The edits are a non-empty JSON list of ops.',
    unknownOp: '“{{name}}” is not an op. Ops: {{ops}}',
    needScene: 'Each op names its scene (“scene”: the scene id).',
    noScene: 'There is no scene “{{scene}}”. Scenes: {{scenes}}',
    noTarget: 'Scene {{scene}} has no element “{{target}}” (give its id, or its index from motion outline).',
    ambiguousTarget: '{{count}} elements in scene {{scene}} have the id “{{target}}”; give the index from motion outline instead.',
    duplicateTarget: '{{element}} is listed twice.',
    needTargets: '{{op}} needs “targets”, a list of elements.',
    badTime: '{{field}} “{{value}}” is not a time: give milliseconds as a number, or a string like 1.2s or 500ms.',
    negativeTime: '{{field}} would be {{value}}, before the scene starts.',
    badDuration: 'A duration has to be longer than 0 (got {{value}}).',
    badPreset: '“{{preset}}” is not a preset. Presets: {{presets}}',
    badCaret: 'A caret goes with type (an entrance) or erase (an exit), not with {{preset}}.',
    needPreset: '{{element}} has no entrance yet: give a “preset”.',
    needPresetOut: '{{element}} has no exit yet: give a “preset”.',
    badEasing: '“{{easing}}” is not an easing: use linear, ease-out, smooth, snappy, bouncy, gentle, spring(0.3), cubic-bezier(…) or steps(n).',
    badProp: '“{{prop}}” cannot have keyframes. Properties: {{props}}',
    badKeys: 'The keyframes do not work: {{detail}}',
    badValue: 'The element’s {{attr}} cannot be read ({{detail}}); write it whole with a preset.',
    badFormat: '“{{format}}” is not a format of this piece. Formats: {{formats}}',
    badScale: 'scale is a number above 0 (got {{value}}).',
    nothingToRetime: 'retime needs a shift or a scale.',
    badFrom: '“{{from}}” is not a stagger order: start, end, center or edges.',
    badOn: '“{{on}}” is not a part: in, out, keys, to, path or all.',
    nothingToEase: '{{element}} has no {{on}} timing to ease.',
    badTransition: '“{{kind}}” is not a transition. Transitions: {{kinds}}',
    badSceneDuration: 'A scene lasts between {{min}} and {{max}} (got {{value}}).',
    needEach: 'The element has no data-stagger yet: give “each”, the gap between two children.',
    notLeaf: '{{element}} holds other elements; {{attr}} works on an element that holds only text.',
    badSplit: '“{{by}}” is not a way to split text: {{kinds}}.',
    badStates: 'The changes of state do not work: {{detail}}',
    badPath: 'The path does not work: {{detail}}',
    badBeats: 'The beats do not work: {{detail}}',
    badCamera: 'The camera does not work: {{detail}}',
    badOrigin: 'Origin “{{origin}}” is not one of {{origins}}.',
    badScreen: 'The screen layer does not work: {{detail}}',
    badLoop: 'The loop does not work: {{detail}}',
    badScramble: 'The scramble does not work: {{detail}}',
    bad3d: 'The flat 3D does not work: {{detail}}',
    badScroll: 'The scroll does not work: {{detail}}',
    noGrid: 'This piece has no beat grid: set one first (setGrid, from an audio/<name>.beats.json or a score).',
    nothingToSnap: 'Nothing to snap: no start is within the tolerance of a grid line.',
    badGridSrc: 'No beat table at “{{src}}” (a file audio/<name>.beats.json, or a score scores/<id>.score.json).',
    badGrid: 'The beat table “{{src}}” does not work: {{detail}}',
    badRecipe: 'The recipe does not work: {{detail}}',
    badStyle: 'There is no style “{{style}}”; styles: {{styles}}',
  },
  post: {
    noPost: 'there is no post.json in this folder',
    badFolder: 'the post folder could not be read',
    badPost: 'post.json could not be read: {{detail}}',
    badVideo: 'must be a relative path inside the post folder',
    badTiming: 'timing.json could not be read',
    badCues: 'must be a list',
    badCue: 'is not an object with a text and a start',
    badId: 'needs a non-empty id',
    duplicateId: 'repeats the id "{{id}}"',
    badStart: 'must be a number of seconds ≥ 0',
    badAudio: 'must be a relative path inside the post folder',
    missingAudio: 'was not found: {{path}}',
    badOffset: 'must be a number of seconds ≥ 0',
    badDuration: 'must be a positive number of seconds',
    noDuration: 'needs a duration (give duration, or audio whose length can be read)',
    noText: 'needs text',
    overlap: 'starts at {{start}}s, before cues[{{prev}}] ends at {{end}}s ({{overlap}}s overlap)',
    pastEnd: 'ends at {{end}}s; the video is {{duration}}s',
    long: 'is {{lines}} lines / {{chars}} characters (max {{maxLines}} lines, {{maxChars}} per line)',
    fast: 'reads at {{cps}} characters/s (max {{max}})',
    short: 'lasts {{duration}}s (min {{min}}s)',
    longDuration: 'lasts {{duration}}s (max {{max}}s); split it',
    badOutput: 'must be a relative path inside the post folder',
    badSidecar: 'takes srt and vtt',
    badGain: 'must be a number of decibels',
    badLoudness: 'must be a number of LUFS',
    badCaption: 'is not a valid caption setting',
    sceneDrift: 'is labelled scene "{{scene}}", but that scene starts at {{start}}s (cue at {{cue}}s)',
    durationDrift: 'the video is {{video}}s; timing.json says {{timing}}s',
    videoMissing: 'was not found: {{path}}',
    noVideoStream: 'has no video stream: {{path}}',
    noFfprobe: 'ffprobe was not found; set tools.ffmpeg or DC_FFPROBE',
    noFfmpeg: 'ffmpeg was not found; set tools.ffmpeg or DC_FFMPEG',
    ffmpeg: 'ffmpeg failed: {{detail}}',
  },
};
