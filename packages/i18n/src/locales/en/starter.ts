/** The copy a new project starts with. It is written into the person's files, in the language they created it in. */
export default {
  canvasHint: 'Double-click to edit text, or ask AI below to change it.',
  sceneTitle: 'Scene title',
  sceneHint: 'Double-click to edit text, or ask AI below to change this scene.',
  slideTitle: 'Title',
  slideHint: 'Double-click to edit text, or ask AI below to change this slide.',
  dashEmpty: 'No data yet. Put CSV or JSON files in data/, or ask Claude Code to connect the data and write this dashboard.',
  docTab: 'Main',
  dsReadme: '# {{title}}\n\nThe {{title}} design system. Fill it in from the brand\'s real sources (code, design files, brand guide), or ask Claude Code to.\n\n## Usage\n\nColours are semantic tokens (`surface`, `ink`, `accent`); each token\'s description says which background it is used on.\n',
  // the description a built-in look carries when it has words of its own (not html-ppt's credit line), by look id: written into a new design system's README and next to the copy a doc keeps
  lookDescription: {
    wechat:
      "# {{title}}\n\nThe look of an article on the WeChat Official Account (公众号). It is built in, so any doc, and any agent writing one, can wear it: a doc takes it from the top bar's Theme, and the article pasted into the platform's editor keeps it. Written by hand from the platform's own conventions, not a theme of the html-ppt set.\n\n## Colours\n\nSemantic tokens on a white page, as the platform's reader draws it.\n\n- `surface` #ffffff is the page; `ink` #333333 body text; `ink-muted` #666666 quotes and secondary text; `ink-faint` #888888 captions and the numbered links at the end.\n- `accent` #07c160 is the platform's green: links and the quote bar. Headings stay `ink`. `accent-2` #576b95 is the link blue of the platform's own interface; `accent-3` and `bad` #fa5151 the red for warnings.\n- `line` #dddddd draws rules and table borders; `surface-raised` #f6f8fa is the ground of code blocks, inline code and table heads.\n\n## Type and shape\n\nSans: PingFang SC, Hiragino Sans GB, Microsoft YaHei. Mono: SFMono-Regular, Consolas. Corner radii 4, 6 and 8 px. No shadows, no gradients. The `doc-*` tokens say how an article is set: `doc-h1`…`doc-h4` at 24, 20, 18 and 16 px bold with line height 1.4, `doc-body` 16 px at 1.8, `doc-code` 13 px, the colours of quotes (green bar on a light ground), code, table heads and rules, and the spacing `doc-column` (677 px), `doc-gap` and `doc-indent`. A doc wearing the system takes them; the code ink and the highlight are left to follow the generic colours. It also dresses two elements through the `doc` family of tokens.json (a green bar beside every first-level heading, a photograph's white frame round every picture): a sample of how a system dresses elements, to copy and change. The other text styles are generic starting points.\n\n## Writing for the platform\n\n- The editor keeps only the `style` on each tag. No `<style>`, class, `var()`, position, float, flex, grid, transform or shadow: lay out in plain flow with headings, paragraphs, lists, quotes, tables and `section`.\n- The column is about 677 px on a phone. Keep pictures inside it; wide tables and code scroll sideways.\n- A link to another site cannot be followed from an article: write it as text, the export numbers it and lists it at the end. Only `mp.weixin.qq.com` articles stay links.\n- Pictures are pasted as data, so keep each under 1 MB. Diagrams and formulas become pictures on white.\n- The pasted article sets no font-family (the platform's specification asks exporters not to): its reader draws its own tuned stack. The families above dress the doc in the editor.\n\n## Making another look from this one\n\nCopy this system and change the tokens (`accent` for a brand's colour, the families for its typeface). Keep the rules above: a variant for another account differs in values, not in structure.\n",
    'wechat-elegant':
      "# {{title}}\n\nA WeChat Official Account look: warm paper page, serif-friendly editorial feel, the second-level headings in a bronze accent. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nThe accent #8b7355 read 4.4:1 as text, so links and headings use #7a6347 (5.6:1); the original stays as the quote bar.\n",
    'wechat-modern':
      "# {{title}}\n\nA WeChat Official Account look: high contrast, bold headings, blue second-level headings on a pale ground. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nThe original dark code block (#1e293b) became a light one, because a doc's code text has one colour for both; the heading ground was translucent (rgba) and is now the solid colour it looks like.\n",
    'wechat-minimal':
      "# {{title}}\n\nA WeChat Official Account look: grayscale, content first, almost no decoration. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nThe grey accent #6b7280 (4.8:1) is used only as a bar; links use #4b5563.\n",
    'wechat-tech':
      "# {{title}}\n\nA WeChat Official Account look: a dark page for developers, violet accents. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nThe platform inverts colours on its own, so the page is written as a plain dark colour with no gradient; the accent #8b5cf6 (4.1:1 on the page) is lightened to #a78bfa (6.5:1) for text.\n",
    'wechat-claude':
      "# {{title}}\n\nA WeChat Official Account look: terracotta on a warm off-white page, restrained. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nThe terracotta #d97757 read 2.9:1 as text, so links and headings use #a84e2e (5.2:1); the original stays as the quote bar; the translucent heading ground became solid.\n",
    'wechat-pikachu':
      "# {{title}}\n\nA WeChat Official Account look: bright yellow and cheek red, playful. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nThe red #ee1c25 read 4.2:1 as text and the orange h3 #f7941d 2.2:1, so text uses #cf0f18 (5.5:1) and #a85800 (5:1); the translucent yellow heading ground became solid.\n",
    'wechat-blue':
      "# {{title}}\n\nA WeChat Official Account look: professional corporate blue, a tinted ground behind the first-level heading. It is the default WeChat look with its own palette, so it declares `\"platform\": \"wechat\"` and is checked against the platform's profile (column, text size, contrast, no gradients).\n\n## Changed from the original style (vscode-wechat-md)\n\nNone needed: every text colour passes (#0066cc 5.6:1).\n",
  },
  dsLookReadme: '# {{title}}\n\nThe {{title}} design system, started from the {{look}} look: its colours, type families, corner radii and shadows. Text styles and spacing are generic starting points; adjust anything, or ask Claude Code to.\n\n## Usage\n\nColours are semantic tokens (`surface`, `ink`, `accent`); each token\'s description says which background it is used on.\n\n## Credits\n\nThe look comes from the `{{id}}` theme of the html-ppt template, MIT License, Copyright (c) 2026 lewis <sudolewis@gmail.com>, from the design templates of OpenDesign (https://github.com/nexu-io/open-design).\n',
  lookKit: {
    groupText: 'Text',
    groupSurfaces: 'Surfaces',
    groupLabels: 'Labels',
    readmeTitle: "A slide or page title in the display face, with an optional run in the look's gradient. Level 1 for the headline, level 2 for a section.\n\n```js\n{{lib}}.Title({ text: 'Quarterly review', accent: '2026' })\n```",
    readmeKicker: "The small line above a title: `quiet` makes it an eyebrow in the faint ink. Put a lede (`lk-lede`) under the title for the one sentence that explains it.\n\n```js\n{{lib}}.Kicker({ text: 'Chapter 2' })\n```",
    readmeCard: "A block of content on the raised surface, with the look's border, radius and shadow. `soft`, `outline` and `accent` are the quieter and louder versions.\n\n```js\n{{lib}}.Card({ title: 'Revenue', body: 'Up 18% on last quarter', variant: 'accent' })\n```",
    readmePill: "A short label or tag. `accent` tints it with the accent colour for the one that matters.\n\n```js\n{{lib}}.Pill({ label: 'New', accent: true })\n```",
    readmeDivider: "A rule between sections; `accent` draws it in the look's gradient.\n\n```js\n{{lib}}.Divider({ accent: true })\n```",
    titleSample: 'Quarterly review',
    titleSampleAccent: '2026',
    kickerSample: 'Chapter 2',
    eyebrowSample: 'Quarterly review',
    ledeSample: 'One sentence under the title that says what this page is for.',
    cardDefault: 'Default',
    cardSoft: 'Soft',
    cardOutline: 'Outline',
    cardAccent: 'Accent',
    cardBody: 'A short paragraph in the muted ink.',
    pillSample: 'Tag',
    pillAccentSample: 'Featured',
    coverKicker: 'Design system',
    coverLede: "Background, type, accent, radius and shadow all come from this system's tokens; change one and every page follows.",
    coverPalette: 'Palette',
    coverKpi: 'Key metric',
    coverKpiValue: '+128%',
    coverKpiCaption: 'weekly active',
    coverNote: 'Accent card',
    coverNoteBody: 'For the one thing on the page that matters most.',
    coverPillTokens: 'tokens.css',
    coverPillPrimary: 'accent',
    coverPillRadius: 'radius',
    coverPillShadow: 'shadow',
  },
};
