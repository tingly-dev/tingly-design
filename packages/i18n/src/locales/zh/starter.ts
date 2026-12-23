import type en from '../en/starter';
import type { Locale } from '../../types';

export default {
  canvasHint: '双击改字，或在下方让 AI 修改。',
  sceneTitle: '场景标题',
  sceneHint: '双击编辑文字，或让下面的 AI 修改这个场景。',
  slideTitle: '标题',
  slideHint: '双击改字，或在下方让 AI 修改这一页。',
  dashEmpty: '还没有数据。把 CSV / JSON 放进 data/，或者让 Claude Code 连上数据、写这个看板。',
  docTab: '正文',
  dsReadme: '# {{title}}\n\n{{title}} 的设计系统。从品牌的真实来源（代码库、设计稿、品牌手册）补全它，或者让 Claude Code 来做。\n\n## 使用\n\n颜色是语义 token（`surface`、`ink`、`accent`），每个 token 的说明写明它用在什么底色上。\n',
  // 内置风格有自己的说明时（不是 html-ppt 的署名），按风格 id 放在这里：写进新设计系统的 README，也放在文档存的副本旁边
  lookDescription: {
    wechat:
      "# {{title}}\n\n微信公众号文章的样子。它是内置的，任何文档、任何写文档的 agent 都可以穿上它：文档在顶栏“主题”里选它，粘贴进平台编辑器的文章也保持这个样子。根据平台自己的惯例手写，不是 html-ppt 的主题。\n\n## 颜色\n\n语义 token，白底页面，和平台阅读器里一样。\n\n- `surface` #ffffff 是页面；`ink` #333333 正文；`ink-muted` #666666 引用和次要文字；`ink-faint` #888888 图注和文末编号链接。\n- `accent` #07c160 是平台的绿：链接和引用的竖线。标题仍用 `ink`。`accent-2` #576b95 是平台界面里的链接蓝；`accent-3` 和 `bad` #fa5151 是警示红。\n- `line` #dddddd 画分隔线和表格边框；`surface-raised` #f6f8fa 是代码块、行内代码和表头的底色。\n\n## 字体与形状\n\n无衬线：苹方、冬青黑体、微软雅黑。等宽：SFMono-Regular、Consolas。圆角 4、6、8 px。没有阴影和渐变。`doc-*` 这些 token 定了文章的排版：`doc-h1`…`doc-h4` 为 24、20、18、16 px 粗体、行距 1.4，`doc-body` 16 px、行距 1.8，`doc-code` 13 px，引用（绿色竖线、浅灰底）、代码、表头和线的颜色，以及间距 `doc-column`（677 px）、`doc-gap`、`doc-indent`。穿着这套系统的文档会用它们；代码字色和高亮留给通用颜色去推。它还通过 tokens.json 的 `doc` 一族给两种元素加了装饰（每个一级标题旁一道绿色竖条，每张图片外一圈相纸式白框）：这是一个系统怎么给元素加装饰的样例，可以照着改。其余文字样式只是通用起点。\n\n## 为平台写\n\n- 编辑器只保留每个标签上的 `style`。没有 `<style>`、class、`var()`、position、float、flex、grid、transform、阴影：用标题、段落、列表、引用、表格和 `section` 在普通流里排版。\n- 手机上正文栏约 677 px。图片放在栏内；宽表格和代码横向滚动。\n- 文章里点不开其他网站的链接：写成文字，导出时会编号并列在文末。只有 `mp.weixin.qq.com` 的文章保持为链接。\n- 图片是以数据粘贴的，每张控制在 1 MB 内。图示和公式会变成白底图片。\n- 贴出去的文章不写字体（官方规范不建议设 font-family）：阅读端用平台自己调好的字体栈。上面的字体族是文档在编辑器里的样子。\n\n## 以它为底做另一个风格\n\n复制这套系统，改 token（品牌色改 `accent`，字体改 families）。保留上面的规则：另一个账号的变体只是值不同，结构不变。\n",
    'wechat-elegant':
      "# {{title}}\n\n微信公众号的一种样子：暖纸色页面、编辑感，二级标题用青铜色。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n强调色 #8b7355 作文字只有 4.4:1，链接和标题改用 #7a6347（5.6:1），原色留作引用竖线。\n",
    'wechat-modern':
      "# {{title}}\n\n微信公众号的一种样子：高对比、粗标题，二级标题蓝字浅底。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n原来的深色代码块（#1e293b）改成浅色，因为文档的代码文字只有一个颜色；标题底原是半透明（rgba），现在是它看起来的实色。\n",
    'wechat-minimal':
      "# {{title}}\n\n微信公众号的一种样子：灰阶、内容优先、几乎没有装饰。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n灰色强调色 #6b7280（4.8:1）只用作竖线，链接用 #4b5563。\n",
    'wechat-tech':
      "# {{title}}\n\n微信公众号的一种样子：面向开发者的深色页面，紫色强调。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n平台会自己反色，所以页面写成不带渐变的纯深色；强调色 #8b5cf6（对页面 4.1:1）作文字时提亮为 #a78bfa（6.5:1）。\n",
    'wechat-claude':
      "# {{title}}\n\n微信公众号的一种样子：陶土橙配暖米白页面，克制。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n陶土橙 #d97757 作文字只有 2.9:1，链接和标题改用 #a84e2e（5.2:1），原色留作引用竖线；半透明的标题底改为实色。\n",
    'wechat-pikachu':
      "# {{title}}\n\n微信公众号的一种样子：明黄加脸颊红，活泼。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n红色 #ee1c25 作文字 4.2:1、橙色三级标题 #f7941d 只有 2.2:1，文字改用 #cf0f18（5.5:1）和 #a85800（5:1）；半透明的黄色标题底改为实色。\n",
    'wechat-blue':
      "# {{title}}\n\n微信公众号的一种样子：专业的商务蓝，一级标题带浅蓝底。它是默认微信风格换了自己的配色，所以声明 `\"platform\": \"wechat\"`，并按平台的档案检查（栏宽、字号、对比度、不用渐变）。\n\n## 相对原风格（vscode-wechat-md）的调整\n\n无需调整：所有文字颜色都达标（#0066cc 5.6:1）。\n",
  },
  dsLookReadme: '# {{title}}\n\n{{title}} 的设计系统，从「{{look}}」风格开始：它的颜色、字体族、圆角和阴影。文字样式和间距是通用的起点；都可以改，也可以让 Claude Code 来改。\n\n## 使用\n\n颜色是语义 token（`surface`、`ink`、`accent`），每个 token 的说明写明它用在什么底色上。\n\n## 来源\n\n这个风格来自 html-ppt 模板的 `{{id}}` 主题，MIT 许可，Copyright (c) 2026 lewis <sudolewis@gmail.com>，取自 OpenDesign 的设计模板（https://github.com/nexu-io/open-design）。\n',
  lookKit: {
    groupText: '文字',
    groupSurfaces: '容器',
    groupLabels: '标签',
    readmeTitle: "幻灯片或页面的标题，用展示字体，可以带一段这个风格的渐变字。level 1 是大标题，level 2 是小节标题。\n\n```js\n{{lib}}.Title({ text: '季度回顾', accent: '2026' })\n```",
    readmeKicker: "标题上方的一行小字；`quiet` 让它变成更淡的眉题。标题下放一段导语（`lk-lede`），用一句话说明这一页。\n\n```js\n{{lib}}.Kicker({ text: '第二章' })\n```",
    readmeCard: "放在凸起底色上的一块内容，带这个风格的描边、圆角和阴影。`soft`、`outline`、`accent` 分别是更安静和更醒目的版本。\n\n```js\n{{lib}}.Card({ title: '营收', body: '比上季度增长 18%', variant: 'accent' })\n```",
    readmePill: "一个简短的标签。`accent` 用强调色着色，留给最重要的那个。\n\n```js\n{{lib}}.Pill({ label: '新', accent: true })\n```",
    readmeDivider: "小节之间的分隔线；`accent` 用这个风格的渐变画出来。\n\n```js\n{{lib}}.Divider({ accent: true })\n```",
    titleSample: '季度回顾',
    titleSampleAccent: '2026',
    kickerSample: '第二章',
    eyebrowSample: '季度回顾',
    ledeSample: '标题下面一句话，说明这一页讲什么。',
    cardDefault: '默认',
    cardSoft: '柔和',
    cardOutline: '描边',
    cardAccent: '强调',
    cardBody: '一小段次要颜色的正文。',
    pillSample: '标签',
    pillAccentSample: '精选',
    coverKicker: '设计系统',
    coverLede: '背景、字体、强调色、圆角和阴影都来自这个系统的 token；改一个，每一页都跟着变。',
    coverPalette: '色板',
    coverKpi: '关键指标',
    coverKpiValue: '+128%',
    coverKpiCaption: '周活跃',
    coverNote: '强调卡片',
    coverNoteBody: '留给这一页上最重要的那件事。',
    coverPillTokens: 'tokens.css',
    coverPillPrimary: '强调色',
    coverPillRadius: '圆角',
    coverPillShadow: '阴影',
  },
} satisfies Locale<typeof en>;
