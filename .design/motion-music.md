# Motion 的配乐：导入、节拍、生成与来源

状态：**研究 / 方案**（2026-12-18）。不含实现。导入的最小音轨已实施，契约在 [motion-audio.md](./motion-audio.md)；本说明不重复它，只回答它刻意没做的三件事：**一首曲子从哪来（导入 / 曲库 / 生成）、它的许可怎么记、画面怎么和音乐的节拍对上**，以及 slides / canvas 要不要声音。相邻说明：[motion-video-model.md](./motion-video-model.md)（视频化路线，§5.2 第一阶段是声音与字幕）、[motion-postproduction.md](./motion-postproduction.md)（旁白与字幕的后期契约）、[motion-stack.md](./motion-stack.md) §11（`data-beats`、连续镜头）、[image-generation.md](./image-generation.md)（生成能力接入 Claude Code 的现成形状）、[ai-settings.md](./ai-settings.md)。

## 0. 结论先看

- **导入**：已实施（[motion-audio.md](./motion-audio.md) 的单轨模型：`audio/` 存储、`{src,start,duration,offset,volume,fadeIn,fadeOut,muted}`、预览 + 两路导出同一份混音计划）。在它之上只加两样小东西：**来源与许可记录**（`audio/.sources.json`，§4）和**一首曲子的节拍表**（§5）。
- **生成**：**暂缓**（用户 2026-12-18 决定：先只支持导入，生成不急）。将来做时：不自建模型、不绑死一家。照 ImageGen 的形状做 **MusicGen 卡片**（AI 设置对话框里的第三张卡，一条 HTTP 适配层，配好才给 Claude Code 一个 `scripts/music-gen.mjs` 工具），默认一次出 **2–3 个候选**，落在 `audio/`，人在 Sound 轨上试听挑一个。先接一家商用 API（候选见 §6），本地开源模型作为「自定义地址」接入，不打包进产品。
- **节拍对齐**：不让人手工卡点。导入或生成后由服务端算一次节拍（BPM、拍点、小节、段落强弱），写成 Claude Code 读得懂的「节拍表」；agent 用现有 `motion_edit` 的 `setSceneDuration` / `setBeats` / `retime` 把转场和关键动作挪到拍点上，人看结果、撤销或微调。这正是「AI 干活、人掌控」。
- **旁白 / TTS 与音效**：共用同一个 `audio` 片段模型（片段多一个可选的 `role: music|voice|sfx`），但生成入口分开、分期做：旁白仍走 [motion-postproduction.md](./motion-postproduction.md) 的 cue 契约；音效是短片段，最后做。
- **Slides / Canvas**：暂不做。理由见 §8。

## 1. 调研时的现状（导入 MVP 合入前）

下表是写这份调研时 main 的样子；其中格式、文件进项目、编辑器、两路导出的混音几行已由导入 MVP 补上，现行契约以 [motion-audio.md](./motion-audio.md) 为准。

| 方面 | 现在 | 证据 |
|---|---|---|
| 格式 | `motion.json.audio: {src, start?, gain?}[]`，只有起点和 dB 增益；画面是场景序列，场景内相对时间，`speed` 全局缩放画面 | `packages/core/src/motion.ts`（`MotionAudio`） |
| 文件进项目 | **进不来**：上传白名单没有音频，`audio/` 不被 `assetRel` 接受，`/raw/` 返回 400；上传上限 20 MB（为图片定的） | `apps/server/src/routes/assets.ts`（`MAX_ASSET`）、#702 正文 |
| 编辑器 | 时间轴没有音轨、没有试听；人只能手改 JSON 或让 Claude Code 改 | `apps/editor/src/components/motion/` 里 `audio` 只出现在导出取文件 |
| 浏览器导出 | `mixAudio`：`OfflineAudioContext` 按 `start` / `gain` 混一轨，交给 WebCodecs 编码 | `packages/export/src/audio.ts` |
| 服务端导出（CLI / 编辑器的「精确渲染」） | Chrome 逐帧截图 → ffmpeg；音频 `adelay` / `atrim` / `volume` / `amix`；MP4 AAC 192k，WebM Opus，无声作品补 `anullsrc` 静音轨；GIF 无声 | `apps/server/src/render.ts`（`encodeArgs`） |
| `speed` 与声音 | 渲染时音频起点按「阅读时间」直接用，未按 `speed` 换算；导入 MVP 定为「声音不随 speed 变速」并给检查警告 | `render.ts`、motion-audio.md §4.1 |
| 后期 | `export --post` 出 `timing.json` + `post.json`，`assemble` 混旁白、烧字幕；音乐只作为 cue 清单里的一行 | [motion-postproduction.md](./motion-postproduction.md) |
| 单文件 HTML 播放器 / Lottie / SVG | 无声（矢量导出明确提示「sound is dropped」） | `motionVector.ts` 的 `audio` 警告、motion skill |
| 节拍 | 画面侧已有命名节拍 `data-beats`、相对时间 `@turn+200ms`；**没有任何音频分析** | [motion-stack.md](./motion-stack.md) §11 |
| Agent | Claude Code 直接写 `motion.json`；`motion_outline/sample/edit` 不知道声音 | `commands.ts`、`motionEdit.ts` |
| Node 后端 | 有 Chrome + ffmpeg 时才有服务端渲染；没有时浏览器路线导出 | `chrome.ts`、`render.ts` |
| Go 后端 | `export: false`（不渲染）；资源 MIME 表没有音频；agent 由宿主提供 | `go/routes.go`、`go/asset_paths.go` |
| Tingly Box 网关 | 有 `imagegen` 路由；**没有**音乐 / TTS / 音效路由（只在 MiniMax 额度统计里出现 music 字样） | tingly-box `internal/client/codex_images.go`、`ai/quota/fetcher/minimax_shared.go` |

导入 MVP 补上了表中的这些缺口（以及检查、e2e），本说明的后续阶段都建立在它上面。

## 2. 要回答的问题

1. 人手里有一首歌（mp3 / m4a / wav / ogg），怎么放进片子、对上画面、导出有声？——motion-audio.md 的范围，加上本说明 §4、§5。
2. 人手里没有歌，怎么得到一首能商用的？——曲库或生成，§6。
3. 歌的来源和许可证怎么跟着项目走，导出时怎么提醒？——§4。
4. 画面怎么跟着音乐走（卡点），谁来做？——§5，agent 做。
5. 旁白和音效是否同一套？——§7。

## 3. 三个方案

| | A. 只导入，配乐交给外部 | B. 导入 + 节拍 + 可插拔生成（推荐） | C. 内建完整音频工作台 |
|---|---|---|---|
| 做法 | 导入 MVP；不做生成；skill 里告诉 agent 去哪找免版税曲子、怎么放进 `audio/` | 导入 MVP + 来源记录 + 服务端节拍分析给 agent；生成走一张 AI 设置卡片和一个 HTTP 适配层（商用 API 或自定义本地地址），一次多候选 | 多轨（音乐 / 旁白 / 音效）、波形精修、闪避、音量包络、循环拼接、内置本地模型、曲库浏览器 |
| 价值 | 有声片子能出；成本最低 | 「说一句话就有合适时长和情绪的配乐，并且画面卡在拍子上」，这是同类工具里少见、又最贴合「AI 干活」的体验 | 功能最全 |
| 成本（估算，熟悉仓库的一人） | 已完成 | 导入 MVP 之上约 3–5 周（分期，§9） | 数月，并持续维护模型 / 曲库 |
| 风险 | 版权全靠人自觉；卡点要人手工 | 第三方 API 的价格与条款会变；节拍检测在非 4/4、无鼓的曲子上不准 | 滑向 NLE（[motion-video-model.md](./motion-video-model.md) 已明确不走）；GPU、模型许可、体积都压到产品上 |
| 与产品定位 | 人做事，AI 只写 JSON | AI 选曲 / 生成 / 卡点，人挑候选、听、撤销 | 人做事的工具更多，AI 价值没变大 |

**推荐 B。** A 只是 B 的第 0 阶段；C 违背「不做 NLE」和「AI 干活、人掌控」两条已定原则。

## 4. 来源与许可：每个音频文件都带一张「出生证」

音乐和图片不同：平台（YouTube Content ID、抖音、视频号）会主动识别并下架或分走收益。所以配乐的来源记录不是可选项。

### 4.1 记在哪

`audio/.sources.json`（不是 `motion.json`）：键是 `audio/` 下的文件名，值是来源。放在文件旁而不是片段上，因为同一文件可以被多个片段引用、也可能被别的项目复制走；放在点文件里，文件面板不把它当素材列出，但它跟着 zip、git、版本历史走（和 `.image.json` 不同，它**要**进包：许可是作品的一部分）。

```jsonc
{
  "music-3f9a1c2e.mp3": {
    "origin": "generated",              // imported | library | generated | recorded | tts
    "provider": "elevenlabs-music",     // 生成服务或曲库的名字；imported 时可空
    "model": "music_v1",
    "prompt": "upbeat minimal electronic, 112 bpm, 24 s, builds at 8 s",
    "title": "…", "artist": "…",        // 曲库 / 人填写
    "url": "https://…",                 // 曲库页面
    "license": "provider-terms",        // SPDX（CC-BY-4.0、CC0-1.0）或 provider-terms / unknown / own
    "attribution": "Music: … (CC BY 4.0)",  // 需要署名时的一行原文
    "terms": "https://…",               // 条款地址，生成时记下当时的
    "at": "2026-12-18T10:00:00Z",
    "candidates": ["music-77b0…mp3", "music-a1c4…mp3"]   // 同一次生成的其它候选
  }
}
```

### 4.2 谁写

- 生成工具（§6）和曲库工具自动写，人不用填。
- 人拖进来的文件：写 `origin: imported, license: unknown`；Sound 轨的片段上显示一个小的「来源未知」标记，点开可以填许可（一个下拉：自己的 / CC0 / CC BY / 已购授权 / 未知，再加署名一行），不强制。
- Claude Code 从外部拿来的文件：skill 要求它同时写这一条；`check` 对没有记录的 `audio/` 文件给警告 `audio-no-source`。

### 4.3 用在哪

- `check` / Issues 面板：`unknown` 给提示，`CC-BY*` 提醒需要署名，`*-NC*` 提醒不可商用。
- 导出：MP4 写入元数据（ffmpeg `-metadata comment=`），`--post` 文件夹和导出提示里给一份 `CREDITS.txt`（每个需要署名的文件一行）。不阻止导出：许可是人的判断，工具负责让人看见。
- 项目 zip 带上它；Claude Design 包没有对应字段，导出时丢失并在报告里说。

## 5. 节拍对齐：agent 卡点，人验收

### 5.1 分析放哪

一首曲子进入 `audio/`（任何来源）后，服务端算一次，结果缓存成 `audio/.beats/<文件名>.json`（可重算的派生物，不进 zip，像 `renders/`）：

```jsonc
{ "duration": 24.0, "bpm": 112, "confidence": 0.82, "meter": 4,
  "beats": [0.31, 0.85, 1.38, …],     // 秒，源文件时间
  "downbeats": [0.31, 2.45, …],        // 小节第一拍
  "sections": [{ "at": 0, "energy": 0.3 }, { "at": 8.9, "energy": 0.8, "label": "drop" }],
  "peaks": "…"                         // 给波形用的降采样峰值（可选，见 §5.4）
}
```

算法选择（库与许可见 §6.4 的表）：首选在 Node / 浏览器里能跑、许可宽松（MIT / Apache / BSD / ISC）的实现；拒绝 GPL / AGPL（产品是 Apache-2.0，且会随 npm 包分发）。没有可用实现时降级为「只有时长和能量包络」，agent 仍能按段落强弱对齐，只是不精确到拍。生成服务如果返回 BPM / 结构（有些会），直接用它，标 `source: provider`。

### 5.2 给 agent 的形状

`motion_outline` 多一段「声音」：每个片段在成片上的区间、来源、以及**换算到成片时间**的拍点 / 小节 / 段落（已扣掉 `offset`、加上 `start`）。这样 agent 不用自己做时间换算。对齐本身不需要新的编辑原语：

- 场景时长贴小节：`setSceneDuration`（让转场落在 downbeat 上）；
- 场景内的强调动作贴拍：`retime` / `setBeats`（`data-beats` 本来就是「一个场景的命名节拍」，拍点给它具体的时刻）；
- 曲子比片子长：改片段 `duration` + `fadeOut`，或在段落边界切；比片子短：先选更长的候选或重新生成，循环拼接留到后面。

新增一个 `motion_edit` 操作 `snapToBeats { scope, tolerance }` 值得考虑（把一批起点吸到最近的拍上，一次 undo），但先让 agent 用现有操作做，看 eval 再定。

### 5.3 给人的形状

- 请求栏一句「卡点」/「对上音乐」即可；agent 改完，人在时间轴看见转场移到了拍点上，播放听，⌘Z 撤销。
- Sound 轨上画拍点刻度（小节线更粗），场景边缘拖动时吸附到拍点（Sound 轨已有吸附到 0 / 播放头 / 场景边，加一类吸附目标即可）。手工吸附是次要能力，不先做。

### 5.4 波形

导入 MVP 不画波形。节拍分析顺带产出降采样峰值（每秒几十个点，几 KB），轨上画一条小波形就几乎免费；不引入整个波形库。

### 5.5 已知限制

非 4/4、渐变速、无打击乐（钢琴、氛围）曲子的拍点不可靠：`confidence` 低时 outline 里注明，agent 退回按段落 / 能量对齐。`speed ≠ 1` 时画面相对声音移动（motion-audio.md 的约定），卡点应在定好 `speed` 之后做，检查器已有提示。

## 6. 生成与曲库

### 6.1 接入形状：照抄 ImageGen

[image-generation.md](./image-generation.md) 已经验证过一条路：**配好才给 Claude Code 一个脚本工具；不配就不存在**；全局 + 项目两层开关；结果落项目文件夹；引擎在服务端一个函数里。配乐照做：

- AI 设置对话框加第三张卡 **Music**（按 CLAUDE.md「新的用模型的功能进这个对话框」）：服务（下拉：几家已适配的商用 API / 自定义地址）、密钥、默认时长上限、每次候选数（默认 3）、总开关；Tingly Box 作为建议项**要等网关支持**（目前没有音乐路由，见 §1）。
- 请求栏的选项行加一个项目级 **Music** 开关（和 ImageGen 并列，`.music.json` 本地状态，只记 `false`）。
- 工具：`scripts/music-gen.mjs <项目> "<描述>" --seconds 24 [--bpm 112] [--instrumental] [--n 3]`，经 `POST /api/projects/:p/music` 调服务端的 `generateMusic`；服务端按服务适配请求、限时、限大小、识别格式、按内容命名写 `audio/`、写 `.sources.json`、触发节拍分析，打印候选路径和各自的 BPM / 时长。
- 系统提示（`delegate.ts`）和 motion skill 各加一段：什么时候生成（请求要配乐而项目里没有合适的）；**先写提示词再生成**：从 `settingsProject` 的总时长、各场景时长与 `data-beats`、画面的情绪（文字、色彩、品牌）推出风格、速度、结构（例如「8 s 处起势，对应第二场景的揭示」），把提示词写进回复让人看见；生成后把**一个**候选放上 Sound 轨，其余候选列在回复里，人说「换第二个」即可替换（只改 `src`，Sound 轨的替换保留位置与淡入淡出）。
- 只有 Claude Code 触发生成（和 ImageGen 一样）；编辑器里不加「生成音乐」按钮，避免一个绕开意图的入口。Sound 轨的「+」菜单可以有一项「让 Claude Code 配乐…」，它只是预填请求栏。

适配层要小：每家一个 `{ request(prompt, seconds, opts) → bytes | url, meta }`，多数是「提交 → 轮询 → 下载」的异步任务。**自定义地址**用一个我们定义的最小 HTTP 形状（`POST {base}/music/generations {prompt, seconds, n}` → 音频或 URL），这样本地开源模型（§6.3）只需包一层就能接，产品不打包模型。

### 6.2 商用 API

只读了文档与价格页（2026-12-18），没有注册、没有调用。「官方」= 厂商自己的页面；「转述」= 第三方汇总，可能过时或互相矛盾。

| 服务 | 能力 | API | 价格 | 输出许可 / 标记 | 来源可信度 |
|---|---|---|---|---|---|
| **ElevenLabs Music**（v2.5） | 人声或纯音乐，3 s–10 min；可给「作曲计划」（分段结构）、分段重做；MP3 / WAV | 自助，付费档（Starter 起） | 约 $0.15 / 分钟 | 输出归用户；Creator 档起可上流媒体、免署名；影视 / 广播 / 大型游戏仅最高企业档；Scale 档限 10 人以下组织；不得用来建曲库或转售。未承诺水印 | 官方（[能力](https://elevenlabs.io/docs/overview/capabilities/music)、[价格](https://elevenlabs.io/pricing/api)、[音乐条款](https://elevenlabs.io/music-terms)） |
| **Stable Audio 2.5 / 3.0**（Stability） | 文本生成音乐与音效；2.5 至 3 min、3.0 至 6 min，44.1 kHz 立体声；音频到音频、局部重做 | 自助，注册送 25 credits | 8 credits ≈ $0.08 / 次 | 托管 API 的输出条款**未核实** | 官方价格（[pricing](https://docs.stability.ai/pricing)）；许可未核实 |
| **Google Lyria 3 / 3.5**（Gemini API / Vertex） | 3 Clip 固定 30 s；3 Pro / 3.5 整首约 3 min；WAV；另有 RealTime 流式 | 公开、无免费档 | 约 $0.04 / 片段、$0.08 / 首 | 全部带 SynthID 水印；条款与地区未核实 | 转述 |
| **Mureka**（昆仑） | 人声 / 纯音乐 / BGM 模式、分轨、图或视频生成音乐 | 自助预充值（最低 $30） | $0.03–0.50 / 首（按模式） | 付费 API 输出可商用，但厂商保留不可撤销的使用许可；免费档输出归厂商 | 转述 |
| **火山引擎（豆包音乐）** | `GenBGM` 纯音乐、带人声歌曲；Seed-Audio 可能含音效 | 控制台开通 | 预付约 1.5 元 / 首 | 商用条款未找到 | 官方计费页；条款未核实 |
| **Mubert API** | 纯音乐、按曲或流式 | 自助（说法不一） | $49 / 月 100 首起 | 消费档禁 Content ID 登记；API 条款未核实 | 厂商博客 |
| **Soundraw API** | 参数化生成 | Starter 自助（≤3 人公司） | $29.99 / 月 100 首 | 未核实 | 官方页（搜索摘要） |
| **Loudly API** | 文本 / 参数生成、分轨、曲库 | 开发者门户，量产需询价 | 不公开 | 「永久全球授权」，再授权不清 | 转述 |
| Suno / Udio / AIVA | — | **无公开 API**（Suno 仅合作伙伴内测；Udio 停止下载；AIVA 仅企业） | — | 非官方封装违反 Suno 条款，不考虑 | 转述 |
| MiniMax Music | 2.6 / 3.0，至 5 min | 据称 2026-08 起不再接新用户 | 官方列价 $0.15 / 首 | 未核实 | 转述 |

音效：ElevenLabs Sound Effects 约 $0.12 / 分钟（MP3 / WAV 48 kHz，称免版税，专门条款未读）；Stable Audio 同价同接口。

**读法：** 能自助接入、能控制时长、条款写明「输出归用户可商用」的，目前只有 **ElevenLabs Music** 证据最全；**Stable Audio** 最便宜且音乐 + 音效一个接口，但输出条款要先核实；**Lyria** 带水印、价格低、要 Google Cloud 账号；国内用户可选 **Mureka** 或 **火山引擎**。用户自带密钥时，档位与组织规模限制（ElevenLabs Scale ≤10 人、Soundraw Starter ≤3 人）落在用户自己身上，卡片里应链接条款，不替用户判断。

### 6.3 开源与本地模型

| 模型 | 代码 / 权重许可 | 可商用 | 长度 | 人声 | 硬件 |
|---|---|---|---|---|---|
| [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) | 仓库 MIT；权重许可**未核实** | 代码可；权重待查 | 10 s–10 min | 有，50+ 语言 | <4 GB 显存可跑；整首 A100 <2 s、3090 <10 s；列了 CPU 但无速度 |
| [DiffRhythm](https://github.com/ASLP-lab/DiffRhythm) | 代码与权重 Apache-2.0 | 可 | 95 s / 285 s | 整首歌 | ≥8 GB 显存（`--chunked`） |
| [HeartMuLa](https://github.com/HeartMuLa/heartlib) | 仓库与权重 Apache-2.0 | 可 | 默认 4 min | 有，多语言 | CUDA，约实时 |
| [Magenta RT](https://github.com/magenta/magenta-realtime) | 代码 Apache-2.0；权重 CC-BY-4.0 + 卡片附加条款 | 大概可（附加条款未核实） | 流式 | 未说明 | 230M 小模型在 Apple Silicon 上实时 |
| [Stable Audio Open 1.0 / Small](https://huggingface.co/stabilityai/stable-audio-open-1.0) | Stability 社区许可（需登记） | 有门槛 | 47 s / 11 s | — | 1B，GPU；Small 有 Arm CPU 版 |
| [MusicGen / AudioGen](https://github.com/facebookresearch/audiocraft) | 代码 MIT；权重 **CC-BY-NC** | **不可** | — | 纯音乐 | GPU |
| [YuE](https://github.com/multimodal-art-projection/YuE) | 代码 Apache；权重 CC-BY-NC + 个人创作者例外 | 公司需另授权 | — | 有 | 24 GB 显存 |
| [TangoFlux](https://github.com/declare-lab/TangoFlux)（音效） | Stability 社区许可，研究用 | 不可（需另授权） | 30 s | — | A40 上 30 s 约 3.7 s |

**读法：** 许可干净且质量可用的是 DiffRhythm、HeartMuLa（以及权重许可待查的 ACE-Step），但都要 NVIDIA GPU；**没有一个许可干净、又能在 CPU 上做短纯音乐的模型**。所以本地模型不打包进产品，只通过「自定义地址」由用户或宿主自己部署（§6.1）。

### 6.4 节拍、波形、TTS 的开源库

| 用途 | 库 | 许可 | 结论 |
|---|---|---|---|
| 节拍 | [web-audio-beat-detector](https://github.com/chrisguttandin/web-audio-beat-detector) | MIT | 可用：浏览器 / Node（需 `OfflineAudioContext`），给 BPM 与首拍偏移，足够为匀速曲子铺拍点网格 |
| 节拍 | [realtime-bpm-analyzer](https://github.com/dlepaux/realtime-bpm-analyzer) | Apache-2.0 | 可用，只给 BPM |
| 节拍 | [beat-this](https://github.com/CPJKU/beat_this) | 代码与权重 MIT | 拍与小节最准，但 Python + PyTorch；适合作为可选的外部分析服务，不进包 |
| 节拍 | essentia.js / aubio / madmom 模型 | AGPL / GPL / CC-BY-NC-SA | **不用** |
| 波形 | [wavesurfer.js](https://github.com/katspaugh/wavesurfer.js) | BSD-3 | 可用，但一条小波形自己从峰值画更轻；BBC audiowaveform 是 GPL，不打包 |
| TTS | [Kokoro](https://github.com/hexgrad/kokoro) | Apache-2.0（代码与权重） | 82M，中英可用，CPU 可跑的候选 |
| TTS | [CosyVoice 3](https://github.com/FunAudioLLM/CosyVoice) | 仓库 Apache-2.0，权重未核实 | GPU |
| TTS | F5-TTS / IndexTTS / Fish Speech | 权重 NC 或自定义许可 | 不打包 |

节拍实现建议：服务端用 ffmpeg 解码成单声道 PCM，在 Node 里跑纯 JS 的起音（onset）包络 + 自相关求 BPM 和相位（可以直接用 web-audio-beat-detector，或自写约 200 行），小节首拍按能量最强的相位估计，`confidence` 由自相关峰的突出度给出；浏览器端不分析（避免每个窗口重复解码）。

### 6.5 曲库 API：生成之外的另一条路

| 曲库 | API | 许可 | 结论 |
|---|---|---|---|
| [Epidemic Sound Partner API](https://www.epidemicsound.com/business/developers/) | 自助；免费 key 50 次下载、无商用授权；量产按下载量另议 | 合作协议下全球永久，但不可再授权 | 唯一有自助生产路径的曲库；要我们（或宿主）签合作协议，不是用户自带密钥那么简单 |
| [Freesound](https://freesound.org/docs/api/overview.html) | 免费 key；原文件需 OAuth2；60 次 / 分 | 每条 CC0 / CC-BY / CC-BY-NC | 音效的免费兜底：只搜 CC0 / CC-BY，署名写进 `.sources.json`；API 本身的商用条款未核实 |
| [Jamendo](https://devportal.jamendo.com/api_terms_of_use) | 非商用免费，商用需询价 | 逐曲 CC，部分 NC；条款禁止用于 AI 训练 | 不接 |
| Artlist | 仅企业协议 | 标准授权不覆盖应用内使用 | 不接 |
| Pixabay | API 只有图片和视频，没有音乐 | — | 不接 |
| Free Music Archive | API 已停 | — | 不接 |

**读法：** 曲库的瓶颈是商务协议而不是技术。近期不做曲库工具；skill 里告诉 agent：人提供的曲子按导入处理并补来源；需要免费音效时可以用 Freesound 的 CC0 / CC-BY（要署名）。

## 7. 旁白（TTS）与音效（SFX）

- **同一个片段模型**：旁白、音效、音乐都是 `audio[]` 里的片段，渲染与预览共用一份计划；加一个可选 `role: "music" | "voice" | "sfx"`（缺省 `music`），以后闪避（音乐在旁白下压低）只需要按 role 做，不需要多轨结构。这符合 motion-audio.md「一条轨、扁平字段」的约束。
- **旁白生成**不在这里做：它和字幕、文稿、时序回填绑在一起，[motion-postproduction.md](./motion-postproduction.md) 已有 cue 契约和「写稿与发声分开」的结论；TTS 以后作为 AI 设置里的又一张卡（或同一张「Audio」卡的一种用途）接入那条后期路线。
- **音效**是 0.5–5 s 的短片段，最适合卡在动作上（入场的「嗖」、计数的「嘀」），agent 可以按 `motion_outline` 的入场时刻放。它和音乐共用生成卡片（多数服务两样都有）是自然的，但价值低于配乐，排在最后。

## 8. Slides 和 Canvas 要不要声音

- **Slides**：演示时放一首背景音乐、某页一段音效，在 PowerPoint 里存在，但我们的 slides 主要产出是演示和 PPTX / PDF；PPTX 导入里遇到音视频现在只留海报并警告。需求未见；**暂不做**。整份 deck → motion 转换（[deck-to-motion.md](./deck-to-motion.md)）之后配乐就在 motion 里做，这是推荐的路径。若以后做，复用同一 `audio/` 存储与片段模型，挂在 deck 上、演示模式播放。
- **Canvas 原型**：点击音、悬停音属于原型交互的细节，原型链接本身还很初步（[prototype-links.md](./prototype-links.md)），**不做**。
- 两者都写进 [project-kinds.md](./project-kinds.md) 矩阵时标「有意不做」，理由同上（实现阶段再改矩阵，本说明不改）。

## 9. 推荐路线

| 阶段 | 内容 | 估算 | 风险 |
|---|---|---|---|
| **0. 导入落地** | 已实施（单轨、`audio/`、试听、两路导出、检查、e2e）；仍待量一次真实音乐文件的音画同步（目标 ≤ 1 帧） | — | `speed` 约定要再确认 |
| **1. MVP 配乐** | `.sources.json` 来源记录 + 片段上的许可标记 + `check` 警告 + 导出 `CREDITS.txt` / 元数据；skill 教 agent 写提示词、放 `audio/`、写来源；Go 后端接受 `audio/` 路径与 MIME（不渲染） | 1 周 | 人不填许可——只提醒不阻止，靠导出时的清单 |
| **2. 节拍对齐** | 服务端节拍分析与缓存、`motion_outline` 的声音段、skill 的「卡点」写法、轨上拍点刻度与小波形、吸附目标；eval 一个「卡点」任务 | 1.5–2 周 | 检测在部分曲风不准（用 confidence 降级）；库许可 |
| **3. 生成接入（暂缓）** | Music 卡片、适配层（一家商用 + 自定义地址）、`music-gen.mjs`、多候选、项目开关、e2e 用模拟网关（同 `e2e/mock_images.py`） | 1.5–2 周 | 价格与条款变化；异步任务超时；商用许可依赖付费档 |
| 4. 以后 | 音效（同卡片）、`role` 与闪避、循环 / 拼接到目标时长、曲库搜索工具、TTS 接后期路线、Tingly Box 网关的音乐路由 | 各 1–2 周 | 等真实需求 |

**Node 后端**：上传与 `/raw/`（已有）、`.sources.json` 读写与检查、节拍分析（解码可直接用已有的 ffmpeg 输出 PCM，再跑纯 JS 分析）、生成路由与适配层、导出元数据。
**Go 后端**：接受 `audio/` 路径和音频 MIME、50 MB 上限（与 Node 一致），`.sources.json` 作为普通文件读写；不渲染（`export: false` 不变）；节拍与生成由 Node 侧或宿主提供——Go 的 `backendCapabilities` 不宣称 `music` 时，编辑器不显示卡片和开关，agent 不拿到工具。`go/script/agent.mjs` 生成的提示随之更新。
**Tingly Box 嵌入**：首选让 Tingly Box 网关以后提供 `/tingly/music/v1`（和 imagegen 一样由它管密钥与路由），TD 侧适配层把它当一个服务；在那之前，嵌入时 Music 卡片只能用自定义地址或关闭。

## 10. 需要用户决定

1. **生成服务先接哪一家**（§6.2：推荐 ElevenLabs Music 先接，Stable Audio 第二；国内可选 Mureka / 火山引擎），以及是否要求「可本地 / 离线」作为硬条件。
2. **预算**：生成按次计费；是否设每项目 / 每天的上限，候选数默认 3 是否接受。
3. **许可证政策**：导出时对 `unknown` / `NC` / 需署名只提醒（推荐），还是在「商用」导出时阻止；生成服务是否只选「输出可商用且归用户」的条款。
4. `speed ≠ 1` 时声音不变速（motion-audio.md 的约定）是否保留。
5. Slides / Canvas 暂不做是否同意。

## 11. 未验证

- 各家 API 的价格与条款抓取于 2026-12-18，会变；未注册、未调用。
- 节拍检测库的准确度没有在我们的样例上测过；阶段 2 的第一步是一个小 spike（几首不同曲风，人工标注对比）。
- 真实音乐文件的端到端音画同步尚未测量。
