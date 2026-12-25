import type en from '../en/cli';
import type { Locale } from '../../types';

export default {
  help: `Tingly Design {{version}}：画布、幻灯片、设计系统、看板、文档和动效，都是普通文件。

用法：tingly-design [命令] [选项]

  （不带命令）                     打开编辑器的启动页
  open [项目]                      在编辑器里打开一个项目
  open <文件.md>                   原地编辑一个 Markdown 文件：就地保存，不建项目
  serve                            只运行服务（给宿主或常驻服务用）
  new <类型> <名字或文件夹>        新建项目：canvas、slides、design-system、dashboard、doc、motion
  new -i                           依次询问类型、标题、文件夹和尺寸（在终端里单打 new 也一样）
  list [项目]                      列出项目，或一个项目里的内容（画板、幻灯片、场景、标签页、数据集）
  check [项目]                     一个项目的问题，或这台机器能做什么
  export <项目> --as <格式>        导出，和"导出"菜单一样：任何项目都可导出 zip（整个项目）；
                                   claude-design：原版 Claude 类型的文件（画布、幻灯片、设计系统、看板）；
                                   画布 pdf、png、md；幻灯片 pdf、pptx、png、html、md、notes；文档 pdf、docx、html、md、wechat、png；
                                   设计系统 png；看板 pdf、png；动效 mp4、gif、png（封面）、html（播放器）、
                                   webm（透明）、lottie、dotlottie、svg（动画）
  import <文件.zip或文件夹>        从 export --as zip 导出的 .zip（或压缩的项目文件夹）、Claude Design 包（.zip，或
                                   Claude Code 存下来的文件夹）、Claude Docs 导出的 .md 导入项目
  prompt <项目> <请求>             把请求交给 Claude Code，和请求栏一样：它改文件，打开着的编辑器
                                   实时显示；最后列出改了什么
  sizes [分组]                     命名的页面尺寸（编号、像素、用途），按分组；--json 输出数据
  history <项目>                   改动记录：谁改了哪个文件，最新的在最后
  motion outline [项目]            动效的场景和元素及其时间，改动要用的序号
  motion sample [项目] --at <t>    这些时刻画面上是什么（透明度、位移、缩放…），不需要浏览器
  motion edit [项目] --ops <f>     按 JSON 列表做类型化的时间改动（setEntrance、setExit、setKeys、retime、
                                   stagger、setStagger、setSplit、setStates、setPath、setEasing、
                                   setTransition、setSceneDuration、setBeats、setCamera、setOrigin）；--dry-run 只显示
  content list [项目]              作品的值：每个模板值和嵌入值，用在哪里、有什么问题
                                   （--problems 只列有问题的）
  content set [项目] --id <id>     改一个值（--value，JSON 或文字；null 让嵌入回到画板的值），
                                   或 --remove 删掉未使用的值、嵌入不该设的名字
  content check [项目]             只列问题：缺失的值、未使用的值、嵌入设置了画板没有的名字
  content adopt [项目]              把文案和值按键收进 content.json：只给要做多语言的作品
                                   （--source <语言>）；单语言作品不需要
  content rename [项目]             在所有地方改一个键的名字：--from <键> --to <键>
  skills [add [文件夹]]            agent 改项目前要读的格式说明；
                                   add 把它们复制到文件夹的 .claude/skills/ 里（默认：当前文件夹）
  mcp                              以 stdio 上的 MCP 服务提供这些命令，给 agent 启动用
                                   （正在运行的编辑器也在 <地址>/mcp 提供）
  assemble <后期文件夹>            把解说和字幕混成成片：
                                   --check 只检查，--print-plan 打印解析后的时间

项目由它的文件夹决定：给路径（export、prompt、history 不给就是所在的文件夹），或加 -n 按名字找。编辑器已经在这个项目文件夹上打开时，
open 和 new 交给它来做：不会再起一个服务，启动页上马上能看到。
除了 zip 和动效，导出由编辑器在 Chrome 里画：用已经打开的编辑器，或者为这次导出起一个、导完就停。Chrome 会自动在这台机器上找
（CHROME_PATH、PUPPETEER_EXECUTABLE_PATH、Playwright 的缓存、常见安装目录、PATH）；也可以用 --chrome、TD_CHROME，或配置文件的
tools.chrome 指定。沙箱不可用时停止启动，请换用沙箱可用的浏览器。

选项：
  --projects <文件夹>   项目文件夹（默认：{{projects}}）
  --json                输出数据，给脚本或 agent 用
  --port <端口>         serve、open：端口（0 表示自动挑一个空闲端口）
  --host <地址>         serve、open：监听的地址（默认 127.0.0.1）
  --title <文字>        new：启动页上显示的标题
  -n, --name            open、check、export、prompt、history、list：参数按项目名字找，不当路径
  -i, --interactive     new：没给出的都问一遍，建好后问要不要打开
  --global              new：名字不建在当前目录，建在项目目录里
  --size <宽>x<高>      new canvas、slides 或 motion：第一个画板、幻灯片或画幅的尺寸，也可以写新建对话框里的
                        尺寸名（wechat、tall、story、og、a4、wide、mpu……）
  --look <名字>         new design-system：从一个风格开始（nord、swiss-grid、dracula……），而不是空白
  --format <a,b>        export：要渲染的动效画幅（默认：全部）
  --board、--slide、--tab、--view <名字>   export：只导出一个画板（文件名或标题）、一页幻灯片（编号或第几页）、
                        一个标签页（编号或标题）或设计系统的一个视图，而不是全部
  --scale 2             导出画布：PNG @2x；动效：每帧按 2 倍画再缩回（文字更清晰）
  --snapshots           check：另外把每个画板、幻灯片、标签页、视图或封面画一遍，报告画不出来的，
                        图留在 renders/check/（或 --out）里可以看
  --out <文件夹>        export：输出位置（默认：项目的 renders/；zip 放在当前文件夹）
  --post <文件夹>       export motion：写出后期文件夹（video、timing.json、起始 post.json）
  --check               assemble：检查 cue 和文件，不渲染
  --print-plan          assemble：打印解析后的时间与音量，不渲染
  --files-only          export --as zip：不带改动记录和装进来的设计系统
  --chrome <路径>       export、check：用来绘制的 Chrome 或 Edge（默认：在本机自动找）
  --chrome-arg=<参数>   export、check：再加一个 Chrome 参数，可重复（例如 --chrome-arg=--lang=en-US）
  --keep-temp           export、check：保留 Chrome 的临时目录，方便查看
  --at <t,t>            motion sample：要看的时刻（1200 是毫秒；也可写 1.2s、500ms）
  --only <a,b>          motion sample：只看这些元素（id 或 outline 序号）
  --ops <文件|-|json>   motion edit：改动，一个 JSON 列表
  --dry-run             motion edit：只显示会改什么，不写入
  --id <id>             content set：要改的那一行，取 content list 给出的 id（prop:Board.dc.html#accent）
  --value <json|文字>   content set：新的值
  --remove              content set：改为删掉这个值
  --problems            content list：只列有问题的行
  --from, --to <键>     content rename：原来的键和新名字
  --source <语言>       content adopt：作品是用哪种语言写的（默认按文字推断）
  --speed、--fps、--quality low|medium|high、--width、--height   export：视频设置
  --since <编号或时间>  history：某条记录（编号见 --json）、某个时间或多久以前（30m、2h、1d）之后的改动
  --limit <n>           history：最近 n 条（默认 20，带 --since 时全部）
  --file <文件>         prompt：请求针对的画板、幻灯片、标签页或场景
  --continue <会话>     prompt：接着之前某次 prompt 输出的某个会话说
  --new                 prompt：开一段新对话（默认接着这个项目上一次的对话）
  --force               skills add：和这个版本不一样的副本也替换掉
  -v, --version         版本号
  -h, --help            本帮助`,
  unknownCommand: '没有 {{name}} 这个命令。运行 tingly-design --help 查看全部命令。',
  needProject: '请给出项目所在的文件夹：tingly-design {{command}} <文件夹>，或在项目文件夹里运行',
  needKind: '请指定类型：canvas、slides、design-system、dashboard、doc 或 motion',
  badKind: '{{kind}} 不是项目类型。类型有：canvas、slides、design-system、dashboard、doc、motion',
  badPage: '{{page}} 不是这种类型的参考页。参考页有：{{pages}}',
  badLook: '--look {{look}} 不是已有的风格：{{looks}}。',
  lookOnlyDs: '--look 只用于设计系统。',
  badSizeGroup: '没有尺寸分组 {{group}}。分组：{{groups}}。',
  badBoardSize: '--size {{size}} 既不是宽x高（各在 {{min}} 到 {{max}} 像素之间，如 1080x1440），也不是已命名的尺寸：{{sizes}}。',
  needName: '请给项目起名或指定文件夹：tingly-design new {{kind}} <名字或文件夹>',
  globalPath: '--global 把项目放在项目目录里，所以只收名字，不收路径：{{target}}',
  nameTaken: '已经有叫 {{name}} 的项目了。换个名字，或者给一个路径。',
  noProjectAt: '{{path}} 里没有项目',
  useName: '名为 {{name}} 的项目在 {{paths}}。请给它的路径，或加 --name 按名字找。',
  nameAmbiguous: '有不止一个项目叫 {{name}}，请给出你要的那个的路径：\n{{paths}}',
  created: '已新建{{kind}} {{name}}，位置：{{path}}',
  listEmpty: '{{dir}} 里还没有项目。用 tingly-design new <类型> <名字> 新建一个。',
  badArgs: '{{message}}。运行 tingly-design --help 查看选项。',
  seconds: '{{n}} 秒',
  attached: '在已经运行的编辑器（进程 {{pid}}）里打开 {{url}}。',
  badSince: '--since {{since}} 不是记录编号、时间，也不是多久以前（30m、2h、1d）。',
  noEntry: '{{name}} 的改动记录里没有 {{id}}（只保留最近 500 条）。',
  historyEmpty: '{{name}} 还没有改动记录。',
  historyNone: '从那以后 {{name}} 没有改动。',
  historyMore: '更早的 {{count}} 条没有列出（用 --limit，或 --json 看全部）。',
  words: '{{n}} 字',
  needTerminal: '交互式创建需要在终端里运行。请直接给出类型和名字：tingly-design new <类型> <名字或文件夹>',
  cancelled: '已取消，没有创建任何东西。',
  createdNext: '用这个命令打开：tingly-design open {{path}}',
  wizard: {
    kind: '要做什么？',
    group: '尺寸分类',
    size: '尺寸',
    title: '标题',
    name: '文件夹名，或放到别处的路径',
    custom: '宽 x 高',
    default: '（默认）',
    choose: '输入编号或名字{{default}}：',
    openNow: '现在就在编辑器里打开？',
    complaint: {
      empty: '请给它一个标题。',
      badName: '文件夹名只能用字母、数字、- 和 _，并以字母或数字开头。',
      taken: '{{where}}/{{name}} 已经存在。',
      badSize: '宽和高都要在 {{min}} 到 {{max}} 像素之间，例如 1080x1440。',
      badChoice: '不在可选项里。',
    },
  },
  kind: {
    design: '画布',
    slides: '幻灯片',
    'design-system': '设计系统',
    dashboard: '看板',
    docs: '文档',
    motion: '动效',
  },
  problems: {
    badIndex: '{{file}} 不是可读的 JSON',
    missingFile: '列出了 {{ref}}，但这个文件不存在',
    unlisted: '没有列在 {{ref}} 里，编辑器不会显示它',
    badSize: '{{ref}} 的尺寸 {{size}} 超出尺寸范围（{{min}} 到 {{max}} 的整数像素），可能按默认尺寸绘制，或在导出时被拒绝',
    badCover: '封面场景 {{ref}} 不存在',
    cuts: '有 {{count}} 次换场没有任何元素延续，作品可能像幻灯片：改成一个场景，用节拍（data-beats）、镜头（data-camera）和随时间变化的元素（data-to）来讲，或用 magic 转场把元素带过去',
    badFile: '{{message}}',
    issue: '{{message}}',
    badDataset: '{{message}}',
    badTokens: '{{message}}',
    snapshot: '画不出来：{{message}}',
    pageError: '编辑器显示它时出错：{{message}}',
    notLoaded: '要用的东西没加载出来：{{message}}',
    seek: '{{total}} 帧里有 {{count}} 帧再次显示时画面不同（差得最多的在 {{at}} 毫秒）：某个场景或画板读了时钟、随机绘制或自己在动，导出的视频会和预览对不上',
  },
  scoreOff: '配乐乐谱没有打开；在配置文件里设 experimental.score，或设环境变量 DC_EXPERIMENTAL=score。',
  scoreUsage: '用法：score <render|beats> <项目> <scores/名字.score.json> [--out 文件.wav]，或 score fit <项目> [--at 6s,12.5s] [--bpm 80-140]',
  scoreBadBpm: '速度范围应写成 80-140，而不是 {{value}}',
  scoreFitCuts: '落点：{{cuts}}',
  scoreFitHead: 'bpm {{bpm}} · {{meter}} · 片段 start {{start}} 秒 · 片段 duration {{duration}} 秒 · 最大偏差 {{worst}} 毫秒',
  scoreFitSection: '  {{name}}：{{bars}} 小节，从 {{lands}} 起{{error}}',
  scoreFitShared: '  已跳过：与前一个落点在同一小节（一小节只能有一个段落起点）：{{cuts}}',
  scoreFitNone: '没有可对齐的落点：片子没有第二个场景也没有命名节拍；请用 --at 指定。',
  scoreBadPath: '{{file}} 不是 scores/theme.score.json 这样的路径',
  scoreMissing: '项目里没有 {{file}}',
  scoreNotJson: '{{file}} 不是 JSON 对象',
  scoreDone: '已写入 {{file}}（{{seconds}}）',
  audioRules: {
    'audio-bad-item': 'audio[{{index}}]：每一项都要有 src，例如 audio/music.mp3',
    'audio-bad-src': 'audio[{{index}}]：{{src}} 不是 audio/music.mp3 这样的路径',
    'audio-missing': 'audio[{{index}}]：项目里没有 {{src}}',
    'audio-bad-start': 'audio[{{index}}].start 必须是 ≥ 0 的秒数',
    'audio-bad-offset': 'audio[{{index}}].offset 必须是 ≥ 0 的秒数',
    'audio-bad-duration': 'audio[{{index}}].duration 必须是大于 0 的秒数',
    'audio-bad-volume': 'audio[{{index}}].volume 必须在 0 到 1 之间',
    'audio-bad-fade': 'audio[{{index}}] 的 fadeIn / fadeOut 必须是 ≥ 0 的秒数',
    'audio-fade-no-duration': 'audio[{{index}}]：写了 fadeOut 就要有 duration',
    'audio-fade-overlap': 'audio[{{index}}]：淡入淡出共 {{fades}} 秒，比片段（{{clip}} 秒）还长',
    'audio-past-end': 'audio[{{index}}]：从 {{start}} 秒开始，但作品在 {{end}} 秒就结束了',
    'audio-gain-hot': 'audio[{{index}}].gain 是 {{gain}} dB；超过 0 dB 可能削波',
    'audio-speed': '速度是 {{speed}}×；声音不跟着变速，场景会相对它移动',
    'score-bad-json': '{{path}}乐谱不是 JSON 对象',
    'score-bad-bpm': '乐谱的 bpm 必须是 {{min}} 到 {{max}} 之间的数',
    'score-bad-synth': '乐谱的 synth {{synth}} 不认识；当前版本是 synth {{have}}',
    'score-bad-meter': '乐谱的 meter 要写成 [4, 4]：每小节 1 到 12 拍，以四分音符为一拍',
    'score-bad-key': '乐谱的 key “{{key}}” 不是 “A minor” 或 “Bb major” 这样的写法',
    'score-bad-swing': '乐谱的 swing 必须在 0 到 1 之间',
    'score-bad-ramp': '{{path}} 必须是 "up"、"down" 或 [起, 止]，两个数都在 0 到 1 之间',
    'score-bad-sweep': '{{path}} 必须是 "open"、"close" 或 [起, 止]，两个数都在 0 到 1 之间',
    'score-bad-pedal': '{{path}} 必须是 "1bar" 这样的周期、"0:3.9 4:7.9" 这样的拍区间，或 true（并且乐谱本身有 pedal）',
    'score-bad-duck': '{{path}} 必须在 0 到 1 之间',
    'score-bad-cue': '{{path}} 必须是 "start" 或 "end"，且只有写了 notes 的声部才能有 cue',
    'score-drums-control': '声部“{{id}}”是鼓；sweep 与 duck 对它无效（ramp 仍会改变击打力度）',
    'score-no-sections': '乐谱没有段落',
    'score-bad-section': '{{path}} 需要由字母、数字、- 或 _ 组成的名字',
    'score-dup-section': '{{path}}：段落名“{{name}}”用了两次',
    'score-bad-section-bars': '{{path}} 必须是 1 到 512 的整数小节',
    'score-bad-energy': '{{path}} 必须在 0 到 1 之间',
    'score-too-long': '乐谱长 {{seconds}} 秒，上限是 {{max}} 秒',
    'score-no-parts': '乐谱没有声部',
    'score-bad-part': '{{path}} 需要由字母、数字、- 或 _ 组成的 id',
    'score-dup-part': '{{path}}：声部 id“{{id}}”用了两次',
    'score-bad-inst': '{{path}}：“{{inst}}”不是乐器；可用：{{list}}',
    'score-bad-in': '{{path}} 写了不存在的段落（“{{name}}”），或不是 "*" 或列表',
    'score-bad-vol': '{{path}} 必须在 0 到 1 之间',
    'score-bad-pan': '{{path}} 必须在 -1 到 1 之间',
    'score-bad-oct': '{{path}} 必须是 -2 到 2 的整数',
    'score-no-content': '{{path}}：声部“{{id}}”没有 pattern、chords、notes 或 follow，所以没有声音',
    'score-part-mixed': '{{path}}：声部“{{id}}”同时有多个 pattern、chords、notes、follow（{{fields}}）',
    'score-drums-pitched': '{{path}}：鼓声部“{{id}}”用 pattern，不用 chords、notes 或 follow',
    'score-pitched-pattern': '{{path}}：只有 drums.* 声部才用 pattern（声部“{{id}}”）',
    'score-bad-pattern': '{{path}} 必须是 x、X 和 . 组成的一行（每个字符一个十六分音符）',
    'score-bad-voice': '{{path}}：“{{voice}}”不是鼓的声部；可用：{{list}}',
    'score-bad-chord': '{{path}}：“{{chord}}”不是 i、VI、V7、bVII 这样的罗马数字和弦',
    'score-bad-per': '{{path}}：“{{per}}”不是 1bar、2bar、1/2bar、2beat 这样的长度',
    'score-bad-style': '{{path}} 必须是 sustain、arp 或 rhythm',
    'score-bad-voicing': '{{path}} 必须是 close 或 open',
    'score-bad-rhythm': '{{path}} 必须是 x、X 和 . 组成的一行（贝斯还可以用 f 和 o）；style 为 rhythm 时必须有',
    'score-follow-missing': '{{path}}：“{{follow}}”不是带 chords 的声部',
    'score-bad-note': '{{path}} 必须是 “A4/8 C5 r/4” 这样的音符',
    'score-bad-master': '{{path}} 超出范围',
    'score-drum-kits': '鼓的声部用了不止一套鼓（{{kits}}）；同一时间只能用一套',
    'score-too-many-parts': '乐谱最多 {{max}} 个有音高的声部',
  },
  notScrolled: '这个作品不是滚动长页：长图需要场景上有 data-scroll。',
  player: { play: '播放', time: '时间', format: '尺寸', speed: '速度', chapters: '章节', progress: '滚动进度', noscript: '这个滚动长页需要 JavaScript 才能播放。' },
  layoutRules: {
    clipped: '文字被框裁掉了：“{{text}}”',
    outside: '文字超出了边缘：“{{text}}”',
    contrast: '文字和背景对比度太低（{{ratio}}:1），不易看清：“{{text}}”',
    contrastMany: '有 {{count}} 处文字和背景对比度太低（最低 {{ratio}}:1，“{{text}}”）',
    blank: '什么也没画出来',
    gap: '从 {{at}} 像素起有一段 {{size}} 像素高（占 {{percent}}%）的空白；把画板改矮，或把内容铺开',
    boxOutside: '有个盒子越过边缘被裁掉了：“{{text}}”',
    boxOverflow: '有个盒子比装它的行或网格还宽，把旁边的挤开了：“{{text}}”',
    squeezed: '文字被挤进只有几个字宽的一列（断成 {{lines}} 行）：“{{text}}”',
    small: '文字只有 {{size}} px，低于这份 deck 的下限 {{floor}} px：“{{text}}”',
    broken: '一个单词被拆在两行：“{{text}}”；把框放宽或把句子缩短',
    unitSplit: '数字和它的单位或货币符号分在两行：“{{text}}”；把框放宽或用不换行空格连起来',
    short: '“{{text}}”下面的内容在页面高度的 {{percent}}% 处就结束了；把字放大或把内容铺开到页面下方',
    nan: '{{where}} 里有个数没算出来：“{{text}}”；多半是字段缺失、值成了文本或列表是空的',
    nanMore: '{{where}} 里有个数没算出来：“{{text}}”（还有 {{more}} 处同样的）；多半是字段缺失、值成了文本或列表是空的',
    empty: '{{where}} 什么也没画：没有图形，也没有行；数据可能是空的，或脚本在画之前就返回了',
    emptyMore: '{{where}} 什么也没画：没有图形，也没有行（还有 {{more}} 处同样的）；数据可能是空的，或脚本在画之前就返回了',
    labelOverlap: '{{where}} 里的标签叠在一起：“{{text}}”和“{{other}}”；少画几个刻度，或把标签缩短、旋转',
    labelOverlapMore: '{{where}} 里的标签叠在一起：“{{text}}”和“{{other}}”（还有 {{more}} 对）；少画几个刻度，或把标签缩短、旋转',
    labelClipped: '{{where}} 里有个标签被图的边缘裁掉了：“{{text}}”；把边距留宽一些',
    labelClippedMore: '{{where}} 里有个标签被图的边缘裁掉了：“{{text}}”（还有 {{more}} 个）；把边距留宽一些',
  },
  slidesRules: {
    platformText: '微信页面宽 {{width}}px，却有 {{size}}px 的文字；手机上会看不清，请至少 {{min}}px',
    placeholder: '页面上还留着占位文字：“{{text}}”',
    headingMoved: '标题“{{text}}”比同类的另外 {{others}} 页往下偏了 {{dy}} px、往右偏了 {{dx}} px',
  },
  canvasRules: {
    'order-unknown': 'order 里的 {{file}} 不是画板',
    'order-missing': 'order 漏了 {{file}}',
    'order-duplicate': 'order 里 {{file}} 出现了两次',
    'no-x-dc': '第 {{line}} 行：文件里没有 x-dc 块',
    'no-support-script': '第 {{line}} 行：缺少 support.js 的 script 行',
    'root-missing': '第 {{line}} 行：x-dc 里没有根元素',
    'root-size-missing': '第 {{line}} 行：根元素的 style 里要写固定的宽和高',
    'root-size': '第 {{line}} 行：根元素是 {{width}}×{{height}}，canvas.json 里是 {{boardWidth}}×{{boardHeight}}',
    'preview-size': '第 {{line}} 行：$preview 写的是 {{previewWidth}}×{{previewHeight}}，根元素是 {{width}}×{{height}}；别处嵌入这块画板时尺寸会不对',
    'whole-svg': '第 {{line}} 行：整块画板是一个 svg，画布会把它当成一个整体；请用盒子加小的 svg 箭头',
    'unquoted-attr': '第 {{line}} 行：<{{tag}}> 的 {{attr}} 值没有加引号',
    'unclosed-tag': '第 {{line}} 行：<{{tag}}> 没有闭合',
    'stray-close': '第 {{line}} 行：</{{tag}}> 没有对应的开始标签',
    'board-overlap': '{{file}} 压住了 {{other}}；把其中一个挪到空处',
    'platform-text': '微信页面宽 {{width}}px，却有 {{size}}px 的文字；手机上会看不清，请至少 {{min}}px',
    'section-text': '分区 {{id}} 带了 text，会变成便签；请改用 name 给它起名',
    'section-size': '分区 {{id}} 的宽高要在 {{min}} 到 {{max}} 之间',
    'link-text': '链接卡片 {{id}} 带了 text，会变成便签，链接也就没了',
    'link-href': '链接卡片 {{id}} 打不开任何东西：“{{href}}”既不是 ?p=<项目> 也不是 http(s) 地址',
    'slot-in-loop': '第 {{line}} 行：<sc-for> 里的图片位每一行画一次，拖进来的图片填不进去',
    'time-raf': '第 {{line}} 行：requestAnimationFrame 用自己的时钟；$time 画板只能由 props.time 画出',
    'time-timer': '第 {{line}} 行：setInterval / setTimeout 用自己的时钟；$time 画板只能由 props.time 画出',
    'time-clock': '第 {{line}} 行：Date.now / new Date() / performance.now 读了时钟；请用 props.time（毫秒）',
    'time-random': '第 {{line}} 行：Math.random 每次画都不同；用下标做种子（一个小哈希），让每一帧都一样',
    'time-css-animation': '第 {{line}} 行：CSS animation、transition 或 @keyframes 按自己的时钟播放；请由 props.time 计算数值',
  },
  noProblems: '{{name}} 没有问题。',
  problemCount_one: '{{count}} 个问题',
  problemCount_other: '{{count}} 个问题',
  machine: {
    title: '这台机器上的 Tingly Design {{version}}',
    projects: '项目文件夹：{{dir}}',
    chrome: 'Chrome 或 Edge：{{path}}{{source}}{{version}}',
    chromeSource: '（来自 {{source}}）',
    chromeVersion: ' · {{version}}',
    noChrome: '没有 Chrome 或 Edge。查找过：{{searched}}',
    chromeMissingAt: '{{from}}={{value}} 处没有可运行的 Chrome 或 Edge。查找过：{{searched}}',
    ffmpeg: 'ffmpeg：已找到',
    noFfmpeg: '没有 ffmpeg：请安装，或在配置文件（DC_CONFIG）里设置 tools.ffmpeg。导出视频需要它。',
    claude: 'Claude Code（claude）：已找到',
    noClaude: 'PATH 里没有 Claude Code（claude）：交给 Claude Code 需要它。',
    running: '编辑器正在 {{url}} 运行（进程 {{pid}}）；open 和 new 会交给它。',
    notRunning: '这个项目文件夹上没有运行中的编辑器；open 会启动一个。',
  },
  pdfBoard: '画布的 PDF 包含打开的这一页的每个画板，不能用 --board。要单个画板请用 --as png。',
  exportAs: '{{kind}}不能导出 --as {{as}}，请用 {{formats}}。',
  needAs: '请说明导出什么：tingly-design export {{project}} --as <格式>（任何项目都可以用 zip；各类型的格式见 tingly-design --help）',
  opening: '正在 Chrome 里打开编辑器…',
  chromeSandboxBlocked: 'Chrome 启动失败（{{path}}）：沙箱不可用（No usable sandbox），尚未打开编辑器。请用 --chrome /path/to/chrome 或 tools.chrome 指定允许使用且沙箱可用的 Chrome 或 Edge。也可以换到支持沙箱的机器运行命令，或在受支持的浏览器中打开编辑器导出 PNG。',
  pngScale: '画布 PNG 的倍率只能是 1 或 2。',
  pngCancelled: '画布 PNG 导出已取消。',
  pngTimeout: '画布 PNG 导出超时。',
  pngStages: '画布 PNG 导出失败：本机 Chrome（{{stage}}）；已授权编辑器（{{reason}}）。未保存文件。',
  noChrome: `图片、PDF 和视频由 Chrome 或 Edge 绘制，这台机器上没有。
  查找过：
  {{searched}}
  两种改法任选：
    tingly-design export <项目> --as <格式> --chrome /path/to/chrome
    或把 {"tools":{"chrome":"/path/to/chrome"}} 放进 {{config}}（DC_CONFIG 指向的文件）。`,
  noEditorBuild: '这种导出由编辑器的页面来画，这里还没有构建。请运行 pnpm build，或者打开编辑器（pnpm dev）后再导出。',
  noEditorPage: '编辑器没能在 Chrome 里打开（{{detail}}）。',
  noPick: '这个项目里没有 {{what}}',
  notOffered: '这里的"导出"菜单没有 {{item}}',
  nothingSaved: '什么都没有保存',
  exportFailed: '{{what}}：{{error}}',
  snapshotsWrote_one: '{{count}} 张图，在 {{dir}}',
  snapshotsWrote_other: '{{count}} 张图，在 {{dir}}',
  needPrompt: '请说要做什么：tingly-design prompt {{project}} "<请求>"',
  noFile: '这个项目里没有 {{file}}。',
  needFile: '请用 --file 指定画板、幻灯片或场景（没有可以默认的）。',
  promptStopped: '已停止。',
  promptChanged_one: '改动记录里多了 {{count}} 条：',
  promptChanged_other: '改动记录里多了 {{count}} 条：',
  promptNoChanges: '没有改动文件。',
  promptContinue: '{{project}} 的下一条 prompt 会接着这段对话（会话 {{session}}）；加 --new 从头开始。',
  notListed: '{{path}} 不在这个编辑器的启动页里。先在启动页用"打开文件夹"打开它，或者用命令行导出。',
  skillsUsage: '用 tingly-design skills 列出它们，或用 tingly-design skills add [文件夹] 复制到一个文件夹里。',
  skill: {
    added: '已添加 {{file}}',
    updated: '已更新 {{file}}',
    same: '已是最新：{{file}}',
    kept: '保留了 {{file}}，它和这个版本的不一样',
  },
  skillsKept: '加上 --force 替换不一样的副本。',
  needZip: '请给出要导入的文件：tingly-design import <文件.zip、文件.pptx、文件.md或文件夹>',
  pptxKept: '原始 PowerPoint：{{source}} · 转换报告：{{report}}',
  noClaudeDesign: '{{kind}}没有 Claude Design 格式。文档请用 --as md；动效在原版里没有对应类型。',
  importedClaudeDesign: '已导入 {{name}}（来自 Claude Design 的{{kind}}），位于 {{path}}',
  noFileAt: '{{path}} 没有这个文件',
  imported: '已导入 {{name}}，位于 {{path}}',
  importedSystems: '同时导入了设计系统 {{systems}}。',
  noFormat: '这个动效没有 {{format}} 画幅。画幅有：{{formats}}',
  rendering: '正在渲染 {{format}}（{{done}}/{{total}} 帧）',
  wrote: '已写入 {{file}}',
  serving: 'Tingly Design {{version}} 运行在 {{url}}（项目：{{dir}}）。按 Ctrl+C 停止。',
  servingFile: 'Tingly Design {{version}} 运行在 {{url}}，正在编辑 {{file}}。按 Ctrl+C 停止。',
  mdOldServer: '这里运行的编辑器版本太旧，不能单独打开文件。重启它后再打开这个文件。',
  portBusy: '端口 {{port}} 已被占用，改用 {{free}}。',
  postFolder: '后期文件夹：{{dir}}',
  postStarter: '已写出起始 post.json；把解说音频放进去，并给每条 cue 填上时长。',
  postMp4: '后期文件夹装的是 MP4：用 --as mp4 配 --post。',
  postOut: '--post（可搬走的后期文件夹）和 --out（视频写到哪里）给一个就好，不能同时给。',
  postOneFormat: '一个后期文件夹只放一种画幅；--format 只给一个名字。',
  postError: '错误',
  postWarning: '警告',
  postSummary: '{{errors}} 个错误，{{warnings}} 个警告',
  motionOnly: '{{name}} 是{{kind}}；motion 命令只用于动效。',
  needRename: '指明要改的键和新名字：--from <键> --to <键>',
  contentUsage: '用法：tingly-design content <list|set|check|adopt|rename> [项目]（set 要 --id，以及 --value 或 --remove；rename 要 --from 和 --to）',
  needContentId: '指明是哪个值：--id <id>，取 content list 显示的',
  needContentValue: '给出值：--value <json 或文字>，或 --remove',
  contentNone: '{{name}} 里没有值。',
  contentFine: '{{name}} 没有问题。',
  contentSet: '{{id}}：{{summary}}',
  contentProblems: '{{count}} 个问题',
  effectsUsage: '用法：tingly-design effects <list|save|use> [项目]（list 可带 --query 和 --scope project|mine|all；save、use 要 --effect）',
  effectsNeedName: '请给出效果名：--effect <名字>',
  effectsNone: '没有找到效果。',
  effectsMissingHere: '这个项目的 effects/ 里没有“{{name}}”。',
  effectsMissingMine: '“我的效果”里没有“{{name}}”。',
  effectsProblems: '效果“{{name}}”没有保存：{{detail}}',
  effectsSaved: '已把“{{name}}”保存到我的效果（版本 {{version}}）。',
  effectsUsed: '已把“{{name}}”（版本 {{version}}）复制到本项目的 effects/。',
  effectsUpdate: '“{{name}}”在我的效果里有新版本（{{have}} → {{latest}}）；再用一次即可更新。',
  badLookBy: 'look 的 --by 是 beats、scenes 或 even，不是“{{by}}”。',
  lookNothing: '没有可看的：作品里没有场景。',
  motionLook: '{{count}} 帧的拼图：{{file}}',
  motionUsage: '用法：tingly-design motion <outline|sample|edit|look> [项目]（sample 要 --at，edit 要 --ops，look 可带 --at、--every 或 --by beats|scenes|even、--max）',
  needAt: '说明看哪些时刻：--at 0,1.2s,2.5s（数字是毫秒）',
  badAt: '“{{value}}”不是时间：写 1200（毫秒）、1.2s 或 500ms',
  tooManyAt: '一次最多 {{max}} 个时刻。',
  needOps: '给出改动：--ops <file.json>，--ops - 从标准输入读，或直接写 JSON',
  badOpsJson: '改动不是 JSON：{{detail}}',
  motionOutline: '{{name}} · {{format}} {{width}}×{{height}} · {{fps}} fps · {{duration}}',
  motionScene: '场景 {{id}} · {{start}} +{{duration}}{{transition}}',
  motionSampleAt: '{{t}} 时',
  motionHidden: '不可见',
  motionMagic: '  magic move 把 {{pairs}} 带进下一个场景',
  motionBeats: '  节拍：{{beats}}',
  motionEdited: '{{files}} 个文件里有 {{count}} 处改动。',
  motionDry: '将会有 {{count}} 处改动（试运行，什么都没写）。',
  motionNoChange: '没有要改的：文件里已经是这样。',
  motionEdit: {
    op: '第 {{n}} 个改动：{{message}}',
    badOps: '改动是一个非空的 JSON 列表。',
    unknownOp: '“{{name}}”不是一种改动。可用：{{ops}}',
    needScene: '每个改动都要写明场景（“scene”：场景 id）。',
    noScene: '没有场景“{{scene}}”。场景有：{{scenes}}',
    noTarget: '场景 {{scene}} 里没有元素“{{target}}”（给它的 id，或 motion outline 列出的序号）。',
    ambiguousTarget: '场景 {{scene}} 里有 {{count}} 个元素的 id 都是“{{target}}”；改用 motion outline 列出的序号。',
    duplicateTarget: '{{element}} 列了两次。',
    needTargets: '{{op}} 需要 “targets”，一个元素列表。',
    badTime: '{{field}} 的“{{value}}”不是时间：数字表示毫秒，字符串写成 1.2s 或 500ms。',
    negativeTime: '{{field}} 会变成 {{value}}，早于场景开始。',
    badDuration: '时长必须大于 0（给的是 {{value}}）。',
    badPreset: '“{{preset}}”不是预设。预设有：{{presets}}',
    badCaret: '光标只能配 type（入场）或 erase（退场），不能配 {{preset}}。',
    needPreset: '{{element}} 还没有进场：给一个 “preset”。',
    needPresetOut: '{{element}} 还没有退场：给一个 “preset”。',
    badEasing: '“{{easing}}”不是缓动：可用 linear、ease-out、smooth、snappy、bouncy、gentle、spring(0.3)、cubic-bezier(…) 或 steps(n)。',
    badProp: '“{{prop}}”不能加关键帧。属性有：{{props}}',
    badKeys: '关键帧不成立：{{detail}}',
    badValue: '这个元素的 {{attr}} 读不懂（{{detail}}）；带上 preset 整个重写。',
    badFormat: '这个动效没有 {{format}} 画幅。画幅有：{{formats}}',
    badScale: 'scale 是大于 0 的数（给的是 {{value}}）。',
    nothingToRetime: 'retime 需要 shift 或 scale。',
    badFrom: '“{{from}}”不是错开顺序：start、end、center 或 edges。',
    badOn: '“{{on}}”不是可选部分：in、out、keys、to、path 或 all。',
    nothingToEase: '{{element}} 没有可以改缓动的 {{on}} 时间。',
    badTransition: '“{{kind}}”不是转场。转场有：{{kinds}}',
    badSceneDuration: '场景时长在 {{min}} 到 {{max}} 之间（给的是 {{value}}）。',
    needEach: '这个元素还没有 data-stagger：请给出 “each”，即两个子元素之间的间隔。',
    notLeaf: '{{element}} 里还有其他元素；{{attr}} 只用于只含文字的元素。',
    badSplit: '“{{by}}”不是拆分文字的方式：{{kinds}}。',
    badStates: '状态变化写得不对：{{detail}}',
    badPath: '路径写得不对：{{detail}}',
    badBeats: '节拍写得不对：{{detail}}',
    badCamera: '镜头写得不对：{{detail}}',
    badOrigin: '原点“{{origin}}”不在 {{origins}} 之中。',
    badScreen: '屏幕层写得不对：{{detail}}',
    badLoop: '循环写得不对：{{detail}}',
    badScramble: '乱码解码写得不对：{{detail}}',
    bad3d: '平面 3D 写得不对：{{detail}}',
    badScroll: '滚动写得不对：{{detail}}',
    noGrid: '这个作品还没有节拍网格：先用 setGrid 从 audio/<name>.beats.json 或配乐设一个。',
    nothingToSnap: '没有可吸附的：没有哪个起点离网格线在容差以内。',
    badGridSrc: '“{{src}}”不是节拍表（audio/<name>.beats.json，或配乐 scores/<id>.score.json）。',
    badGrid: '节拍表“{{src}}”不对：{{detail}}',
    badRecipe: '配方写得不对：{{detail}}',
    badStyle: '没有“{{style}}”这个风格；风格有：{{styles}}',
  },
  post: {
    noPost: '这个文件夹里没有 post.json',
    badFolder: '后期文件夹读不了',
    badPost: 'post.json 读不了：{{detail}}',
    badVideo: '必须是后期文件夹里的相对路径',
    badTiming: 'timing.json 读不了',
    badCues: '必须是列表',
    badCue: '不是带 text 和 start 的对象',
    badId: '要有非空的 id',
    duplicateId: '重复了 id "{{id}}"',
    badStart: '必须是 ≥ 0 的秒数',
    badAudio: '必须是后期文件夹里的相对路径',
    missingAudio: '找不到：{{path}}',
    badOffset: '必须是 ≥ 0 的秒数',
    badDuration: '必须是正的秒数',
    noDuration: '需要时长（给 duration，或给能读出长度的 audio）',
    noText: '需要文字',
    overlap: '从 {{start}}s 开始，但 cues[{{prev}}] 到 {{end}}s 才结束（重叠 {{overlap}}s）',
    pastEnd: '到 {{end}}s 才结束；视频只有 {{duration}}s',
    long: '是 {{lines}} 行 / {{chars}} 个字符（上限 {{maxLines}} 行、每行 {{maxChars}} 个）',
    fast: '每秒读 {{cps}} 个字符（上限 {{max}}）',
    short: '只有 {{duration}}s（下限 {{min}}s）',
    longDuration: '有 {{duration}}s（上限 {{max}}s）；拆开',
    badOutput: '必须是后期文件夹里的相对路径',
    badSidecar: '只接受 srt 和 vtt',
    badGain: '必须是分贝数',
    badLoudness: '必须是 LUFS 数',
    badCaption: '不是合法的字幕设置',
    sceneDrift: '标了场景 "{{scene}}"，但该场景现在从 {{start}}s 开始（这条 cue 在 {{cue}}s）',
    durationDrift: '视频是 {{video}}s，timing.json 说是 {{timing}}s',
    videoMissing: '找不到：{{path}}',
    noVideoStream: '没有视频流：{{path}}',
    noFfprobe: '找不到 ffprobe；设置 tools.ffmpeg 或 DC_FFPROBE',
    noFfmpeg: '找不到 ffmpeg；设置 tools.ffmpeg 或 DC_FFMPEG',
    ffmpeg: 'ffmpeg 失败：{{detail}}',
  },
} satisfies Locale<typeof en>;
