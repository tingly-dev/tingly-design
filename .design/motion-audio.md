# Motion 的音轨

状态：**已实施**（MVP：一条音轨、一个或少量片段；多轨、波形、字幕见 §11 «以后再说»）。需求：[#574](https://github.com/tingly-dev/tingly-design/issues/574)（音频 + 字幕）；实现：[#702](https://github.com/tingly-dev/tingly-design/issues/702)（只做音频）。相邻说明：格式见 [motion.md](./motion.md)，视频化的调研与路线见 [motion-video-model.md](./motion-video-model.md)。

实现位置：文件规则 `packages/core/src/motionAudio.ts`；混音计划与浏览器混音 `packages/export/src/audio.ts`；存储与 `/raw/` `apps/server/src/store/paths.ts`、`apps/server/src/routes/assets.ts`；服务端 ffmpeg `apps/server/src/render.ts`、`apps/server/src/renderAudio.ts`；预览与轨道 `apps/editor/src/components/motion/{audioPreview.ts,SoundLane.tsx,Timeline.tsx,MotionPanel.tsx}`；检查 `packages/core/src/project.ts`、`apps/server/src/cli.ts`；e2e `e2e/motion_audio.py`。

## 0. 范围（先读这一页）

产品判断沿用调研的结论：**Motion 是「PPT 动态化 + 一条简单音轨」，不是剪辑软件。** 音频一旦做成多轨、波形、效果链，就会滑向 CapCut / Descript，实现成本、学习成本和 agent 的使用难度都会上去，而真正被需要的是「给这条片子配一段音乐 / 一句旁白，位置对、能淡入淡出、导出的片子有声音」。所以这一版**刻意做小**。

### MVP（只做这些）

- **一条音轨**，一个或少量片段；片段可以重叠（直接相加）。
- 一个片段 = 文件引用 + 起点 + 可选的裁剪与音量：`{ src, start, duration?, offset?, volume?, fadeIn?, fadeOut?, muted? }`。
- **agent 是第一用户**：一个短小、稳定、可校验的 `audio` 数组，一次编辑就能加 / 改 / 删；错误信息指名到 `audio[i].字段`。
- **人只做微调**：在时间轴上拖动片段、拖两端裁剪、音量滑杆、静音、试听、删除；不做波形精修、不做切分、不做多轨。
- **导出**：ffmpeg 把音轨与视频封装（偏移、裁剪、淡入淡出、音量）；浏览器路线读同一份计划；混不了声音时明确说这个文件是静音的，不静默丢声音。
- 文件放项目自己的 `audio/`，跟着复制、zip、git、版本历史走。

### 明确不做（写进「以后再说」，不是遗漏）

多轨 / 音乐 + 旁白分层、轨道级音量与独奏、闪避、波形显示与精修、片段切分与吸附到节拍、效果器（EQ / 压缩 / 混响 / 降噪）、音量关键帧、变速变调、自动转写 / 强制对齐 / 节拍检测、字幕与配音生成、录音、把声音放进单文件 HTML 播放器、只导出音频。这些都不在 MVP，理由见 §11。

## 1. 为什么做（实施前的缺口，已补）

- **数据**：一开始 `motion.json` 的 `audio` 只有 `src / start / gain`，编辑器没有 UI，预览是静的。
- **文件进不来**：上传白名单没有音频，`audio/` 不被 `assetRel` 接受，`/raw/` 因此 400，浏览器导出取不到文件；只有手工放文件 + 服务端 ffmpeg 能响。
- **检查**：motion 的 `checkProject` 不查音频；`ProjectFiles` 只装文本文件，所以文件存在性要由调用方给清单。

现在：`audio/` 由 `isAudioPath` 接受并带正确 MIME；上传走 `POST /assets?dir=audio`（按内容哈希命名，50 MB）；`/raw/` 直接服务；`checkProject` 用 `audioIssues` 报出每个问题；编辑器在 Sound 轨与 Issues 面板显示同一套判断。原来的 sound 端到端用例把 `tone.wav` 放在项目根目录、`/raw/` 不接受；现在它放在 `audio/`，两条路线都取得到声音。

## 2. Agent 写入（第一位）

### 2.1 schema

`motion.json` 顶层、与 `order` 并列的一个数组。**没有音轨对象、没有嵌套、没有时间线结构**——一个片段就是一行：

```ts
export interface MotionAudio {
  /** 项目内相对路径：audio/<name>.<ext>。必填。 */
  src: string;
  /** 秒：片段在成片时间线上的起点。默认 0。 */
  start?: number;
  /** 秒：播放源文件的长度。默认到文件结尾。 */
  duration?: number;
  /** 秒：从源文件的第几秒开始取。默认 0。 */
  offset?: number;
  /** 0（静音）到 1（原音量）的线性值。默认 1。旧文件的 gain（dB）会换算成它。 */
  volume?: number;
  /** 秒：可选淡入 / 淡出。 */
  fadeIn?: number;
  fadeOut?: number;
  /** 静音但仍保留片段。默认 false。 */
  muted?: boolean;
}
```

### 2.2 最小示例（agent 加一段音乐）

把文件放进 `audio/`，再在 `motion.json` 里加一行：

```jsonc
{
  "v": 1,
  "title": "Launch",
  "formats": { "wide": { "size": [1920, 1080] } },
  "fps": 30,
  "order": ["title", "demo", "cta"],
  "audio": [
    { "src": "audio/music.mp3", "start": 0, "volume": 0.8 }
  ]
}
```

就这些：文件从 0 s 开始，播到结尾，音量 80%。不需要写时长、采样率或轨道。

### 2.3 一次编辑做一件事

| 意图 | 改这一处 |
|---|---|
| 加一段音乐 | `audio` 数组追加 `{ "src": "audio/music.mp3", "start": 0, "volume": 0.8 }` |
| 旁白推后 1.5 s | `audio[0].start = 1.5` |
| 只留前 12 s，从文件第 3 s 开始 | `audio[0].offset = 3`，`audio[0].duration = 12` |
| 结尾淡出 1 s | `audio[0].fadeOut = 1`（`duration` 或文件长度给了淡出的落点） |
| 换成另一首 | `audio[0].src = "audio/other.mp3"`（位置、音量、淡入淡出保留） |
| 删掉 | 从 `audio` 数组移除该项 |
| 整段静音但保留片段 | `audio[0].muted = true` |

所有字段都是标量，一次 `editMotion`（现有的 JSON 写回）就是一次 undo，不需要新的协议或工具。

### 2.4 校验与报错

- 结构：`audio` 必须是数组；没有字符串 `src` 的项被检查器点名（解析时可以忽略，但报错来自原始 JSON，不静默吞掉）。
- 路径：只接受 `audio/<文件名>.<扩展名>`，拒绝绝对路径、`..`、子目录、协议。
- 数值：`start >= 0`；`duration > 0`；`offset >= 0`；`0 <= volume <= 1`；淡入淡出 `>= 0` 且两者之和不超过片段长度；`speed ≠ 1` 时提示声音不会跟着变速。
- 文件：不在项目里就报 `audio-missing`，并给出路径。
- 报错格式固定到下标与字段，agent 下一轮能直接修：

```
audio[1].duration must be a positive number of seconds
audio[0].src is not in the project: audio/music.mp3
audio[0].fadeIn + fadeOut (2.4 s) is longer than the clip (2 s)
audio[2].volume must be between 0 and 1
```

同一套规则出现在 `tingly-design check`、MCP `check`、编辑器的 Issues 面板和播放失败提示里；wording 在 i18n（core 只给 code 与参数）。

### 2.5 文件怎么进来

- Claude Code 在项目文件夹里工作，直接把音频文件写 / 复制到 `audio/` 即可（和写 `scenes/` 一样），再改 `motion.json`；不需要走上传接口。
- 人拖入或点 `+` 时，编辑器先上传到 `audio/`（`POST /assets?dir=audio`），再写 `motion.json`。两条路落在同一个位置，agent 和人看到的是同一份文件。

## 3. 人可做的微调

不做专业时间线，只做「把 agent 放好的东西摆正」。

- **Sound 轨**：场景条下面一条固定高度的轨，片段画成带文件名的块；空时显示 `+ Add sound`，也可以把文件拖到轨上。
- **拖动**：拖块改 `start`，吸附到 0、播放头、场景边界；按住 Alt 关闭吸附；松手才写文件。
- **裁剪**：拖左边缘同时改 `start` 与 `offset`（内容不动），拖右边缘改 `duration`；不允许小于 0.1 s。
- **音量 / 静音 / 淡入淡出**：选中片段后，右侧检查器里一个音量滑杆（0–100%）、一个静音开关、两个淡入淡出数值框（秒）。不在时间轴上做淡入淡出手柄。
- **试听**：时间轴的播放按钮就是试听，播放头与片段同步；轨栏有一个只影响本浏览器的扬声器开关（不写文件）。
- **删除**：选中片段按 Delete，或右键 Remove；toast 带 Undo。
- **不做**：波形、切分、吸附到节拍、关键帧、多轨、拖拽音量包络。

## 4. 数据模型细节

### 4.1 时间语义

- `start`、`duration`、`offset`、`fadeIn`、`fadeOut` 都是**秒**；`start` 与淡入淡出在**成片时间线**上，`offset` / `duration` 在源文件里。
- 片段在成片上占 `[start, start + duration)`（`duration` 缺省时到文件结尾，由解码 / ffmpeg 决定）。
- **`speed` 不缩放声音**：`speed` 只缩放画面（`motion.ts:55-58`、沙箱 `play` 的 `t * speed`），声音按自然速率播放。理由：音乐不该变调；浏览器离线混音没有保音高的变速，而服务端有；两边不一致会违背「预览 = 成片」。代价是改 `speed` 后画面相对声音移动，检查器给出提示，作者应在定稿节奏后再放声音。
- `volume` 是线性 0–1（agent 不用算 dB）；旧的 `gain`（dB）在解析时换算为 `volume = 10^(gain/20)`，写回时写 `volume`，保留原 `gain` 字段直到下一次编辑（兼容旧文件）。

### 4.2 边界

- 片段可以越过片尾：导出截断，不报错；完全落在片尾之后给警告「听不到」。
- 重叠片段：直接相加；不做自动避让。
- 缺 `duration`：播到文件结尾；此时若有 `fadeOut`，检查警告（没有长度算不出淡出起点），编辑器导入时总会写 `duration`。
- 多个片段共用同一 `src`：允许，各自独立。
- 数组顺序不影响混音结果；同一条轨上的重叠就是相加。

### 4.3 与其它功能

- 撤销 / 版本历史：一次片段操作是一次 `motion.json` 编辑，走现有 undo；版本快照只存文本，音频字节在内容寻址库里按哈希存一次；恢复旧版本不删除后来加的音频文件（可能留下孤儿文件，文件面板可见）。
- 复制 / zip / git：`audio/` 是普通文件夹，整份跟着走；zip 已把 mp3 / m4a 当已压缩文件处理（`apps/server/src/archive.ts:73`）。
- 跨类型：音频是作品级的，页面转换（`convertPage`）只带一页 / 一个场景，不复制声音；`deckToMotion` 写空数组。
- 单文件 HTML 播放器：MVP 保持静音（不内联音频，避免几 MB 到十几 MB 的膨胀），在导出提示和用户指南里说清楚。以后可加上限内联。

## 5. 存储

- **位置**：`audio/<name>-<hash8>.<ext>`。哈希后缀让同一文件只存一份、不同文件不覆盖；人看到的片段名仍可以是原文件名（显示时去掉哈希）。
- **格式**：mp3、m4a、wav、ogg / opus、flac（浏览器能解码、ffmpeg 也能读的交集）。服务端加 MIME 表；`/raw/` 带正确 `content-type` 与 `nosniff`，CORS 仍是 `*`。
- **大小**：音频单文件上限 50 MB（现有 20 MB 是给图片的）；超过 5 分钟或 20 MB 时提示「较长」但不阻止。
- **服务端改动**：`paths.ts` 接受 `audio/` 的 `assetRel` 与 MIME；`routes/assets.ts` 的 `dir=audio` 走同一上传，按扩展名放宽上限。不需要 Range（Web Audio 取整文件解码）；若以后改用 `<audio>` 流式播放再加。
- **后端能力**：上传进 `audio/` 是一项单独的后端能力 `audio`（`BackendCapabilities.audio`）。Node 不列能力表，照旧全开；Go 后端实现同样的命名、50 MB 上限与 MIME，并在 `health` 里声明 `audio: true`；SDK 宿主自带能力表时不列 `audio` 就算没有。没有这项能力时，Sound 轨不给「添加」，空轨整条不画，导入菜单与拖放也不收音频（`canImportMaterial`），已写在 `motion.json` 里的片段只要 raw 能读到就照常试听和导出。这样嵌在 Tingly Box 里的旧版或更窄的后端不会出现一个点了就报错的按钮。
- **导入 / 替换**：先落盘再写 `motion.json`；替换保留 `start / offset / volume / fades`，只换 `src`，新文件更短时把 `duration` 夹到可用长度。
- **检查文件是否存在**：`checkProject` 需要一份完整文件清单（CLI 用 `walk` 的全部路径，编辑器用 `entries` / assets 列表）；`ProjectFiles` 只装文本，不能直接回答。

## 6. 播放（试听）

- core 里一个纯函数把 `audio` + 渲染区间变成计划：`{ src, when, offset, duration, volume, fadeIn, fadeOut }`；浏览器导出与预览都读它，保证听到的与导出的是一份数。
- 预览：编辑器持有一个 `AudioContext`，解码后按计划用 `AudioBufferSourceNode` + `GainNode` 调度；淡入淡出用线性增益自动化（与 ffmpeg `afade` 的默认线性曲线一致）。
- 同步：`play(from)` 时按播放头重排；暂停停掉所有 source；播放中 seek 先停再排；每约 250 ms 用沙箱回报的时间校正一次，差超过 50 ms 就重排。目标 ±1 帧（30 fps 下 33 ms）。
- 自动播放：`AudioContext` 在播放按钮的点击里创建 / `resume()`；标签页隐藏时暂停，避免画面停住而声音继续。
- 封面与 0 s 之前不出声；`loop` 时声音不自动循环（片段放完就停；片段级循环是以后的事）。
- 内存：解码后的 `AudioBuffer` 约 23 MB / 分钟（48 kHz 立体声 float32），只保留当前项目用到的文件，替换或切项目时释放。

## 7. 导出

- **同一份计划**：渲染区间（整段 / 场景）一起传给混音；区间前已在播的片段从中间接上，区间后的截掉。
- **ffmpeg（参考路线）**：每个片段一条链

  ```
  [i:a] aresample=48000, aformat=sample_fmts=fltp:channel_layouts=stereo,
        atrim=start=OFFSET:duration=DURATION, asetpts=PTS-STARTPTS,
        afade=t=in:st=0:d=FADE_IN,
        afade=t=out:st=(DURATION-FADE_OUT):d=FADE_OUT,
        volume=VOLUME,
        adelay=START_MS|START_MS
        [aN]
  ```

  多片段 `amix=inputs=N:normalize=0`，再用 `aresample=async=1:first_pts=0` 把第一个片段之前的静音补回（ffmpeg 8 的 `amix` 会丢掉 `adelay` 垫的开头），`apad` + `atrim` 到片长，音轨与画面一样长；起点用采样级 `adelay`（`all=1`），统一 48 kHz。编码沿用 AAC 192k / MP4；GIF 不配音（现有）。
- **服务端 WebM**（透明底的 VP9）走同一条滤镜图，只是编码换成 Opus 160k；没有片段时不加音轨。
- **Chrome 沙箱退回**：服务端渲染遇到 `No usable sandbox` 时只重启 Chrome（不带沙箱）重拍画面；声音由 ffmpeg 按计划从项目文件直接混，不经过 Chrome，所以退回路径上的成片与正常路径的声音相同。
- **浏览器路线**：`OfflineAudioContext` 读同一计划，`encodeVideo` 接一条 `AudioBuffer`；不需要 Chrome / ffmpeg。没有音频编码器时退 WebM + Opus（现有提示）。
- **混不了声音时**：浏览器没有音频编码器时，导出完成后的提示明确说这个文件是静音的（Chrome、Edge、Safari 可以写声音）；服务端路线只在 Chrome 与 ffmpeg 都在时才被提供，缺一个就不会被选。CLI 的 `export --as mp4` 缺 ffmpeg 时照旧报错并说明。
- 没有音频的作品仍然写一条静音轨（平台兼容，现有行为）；文件缺失只跳过该片段并报错，不让整次导出失败。
- 同步目标：端到端 ≤ 1 帧，理想 ≤ 10 ms；两条路线用同一个点击音测试各跑一遍。

## 8. 检查

core 新增纯函数 `audioIssues(motion, present?)`，接进 `checkProject` 的 motion 分支、CLI / MCP `check`、编辑器 Issues 面板。

| code | 级别 | 消息（参数化） |
|---|---|---|
| `audio-bad-item` | error | `audio[1] is not an object with a src` |
| `audio-bad-src` | error | `audio[0].src must be a path like audio/music.mp3` |
| `audio-missing` | error | `audio[0].src is not in the project: audio/music.mp3` |
| `audio-bad-start` | error | `audio[0].start must be a number of seconds ≥ 0` |
| `audio-bad-duration` | error | `audio[0].duration must be a positive number of seconds` |
| `audio-bad-offset` | error | `audio[0].offset must be a number of seconds ≥ 0` |
| `audio-bad-volume` | error | `audio[0].volume must be between 0 and 1` |
| `audio-bad-fade` | warning | `audio[0].fadeIn + fadeOut (2.4 s) is longer than the clip (2 s)` |
| `audio-fade-no-duration` | warning | `audio[0].fadeOut needs a duration` |
| `audio-past-end` | warning | `audio[0] starts after the piece ends` |
| `audio-speed` | warning | `speed is 1.5×; sound does not follow speed` |

文件存在性只在有清单时检查；没有清单（例如纯文本的单元测试）跳过 `audio-missing`。

## 9. 验证

- **单元**：`packages/core/test/motionAudio.test.ts`（字段 / 路径 / 加改删 / 裁剪算术 / 每条规则 / `checkProject` 接线）；`packages/export/test/audio.test.ts`（计划的起点、区间裁剪、缺省、淡入淡出、旧 `gain`）；`apps/server/test/renderAudio.test.ts`（ffmpeg 输入、trim / afade / volume / 采样级 adelay / amix）。
- **端到端**：`e2e/motion_audio.py`（16 项）覆盖——空 Sound 轨；拖入文件落到 `audio/` 并按内容命名、片段知道文件长度；拖块与拖右沿写进 `motion.json`；检查器改音量 / 淡出 / 静音；播放推进时间线、预览未静音；导出文件带音轨且混音可闻；删掉文件后 Check 报缺失；无页面错误。原来的 `e2e/export.py` sound 用例文件已放入 `audio/`，浏览器路线也能取到。
- **未做系统测量**：3 分钟 mp3 的导入 / 解码时间与内存、60 秒两片段的导出耗时；服务端路线的真实声音导出仍由 `e2e/export.py` 覆盖（它需要那台机器的 Chrome 与 ffmpeg；本环境里 Chrome 的 sandbox 让该用例在 embed 段先失败，属环境问题）。

## 10. 分期与成本

以下顺序已按此实现（一至四已提交，五随本说明）；保留估算作为以后加多轨 / 字幕时的参照。

| 阶段 | 内容 | 估算（熟悉本仓库的一人） |
|---|---|---|
| 0. spike | 手工 `audio/` 文件：导入 → 试听 → 两条路线导出点击音，量同步 | 1–2 天 |
| 1. 文件进得来（当前真正的缺口） | `audio/` 的 `assetRel` / MIME / 上传 / `/raw/`、文件清单，拖入与 `+` 落盘 | 2–3 天 |
| 2. 模型与校验 | `audio` 字段、解析（旧 `gain` 换算）、`audioIssues`、agent 示例与报错 | 2–3 天 |
| 3. 试听与轨道 UI | 共用计划、`AudioContext` 调度、片段块、拖动 / 裁剪、检查器、删除与 Undo | 4–6 天 |
| 4. 导出 | 计划接两条路线、ffmpeg 滤镜、范围、混不了声音时的明确降级 | 3–4 天 |
| 5. 检查与测试、文档 | 编辑器提示、单测、`e2e/motion_audio.py`、修 `e2e/export.py`、技能 / 指南 / `CLAUDE.md` | 3–4 天 |

合计约 **2.5–3 周**（含 spike）。顺序是有意的：先把「文件根本进不来」补上，再做数据与 UI，最后接导出；每一步独立提交、可单独回退，前一步完成就能被人或 agent 验证。比完整音轨少一个数量级，符合「简单优先」。

## 11. 以后再说（不是 MVP）

- 多轨（音乐 + 旁白）、轨道级音量 / 静音 / solo、闪避。
- 波形显示与精修、片段切分、吸附到节拍 / 字幕。
- 效果器（EQ、压缩、混响、降噪）、音量关键帧、变速变调。
- 自动转写、强制对齐、节拍检测；字幕与配音生成；录音。
- 单文件 HTML 播放器带声音（内联上限）、只导出音频（`.m4a` / `.wav`）。
- 视频素材层（属于 `.design/motion-video-model.md` 的另一条线）。

每一条都要等真实需求出现再做；它们都会增加文件格式和 agent 的负担。

## 12. 风险

| 风险 | 缓解 |
|---|---|
| 自动播放策略 / `AudioContext` 挂起 | 在播放点击里创建 / `resume()`；挂起时提示再点一次；e2e 用真实点击 |
| 试听与导出的时钟漂移 | 共用计划 + 每 250 ms 校正；端到端量到 ≤ 1 帧 |
| 解码内存（长音乐） | 只留当前项目、切项目释放；导入时提示长文件 |
| 大文件 / zip / 版本历史 | 50 MB 上限、哈希命名去重、波形与峰值不进项目 |
| ffmpeg 缺失或编码器受限 | 明确提示并让人选静音或换路线；浏览器路线 WebM + Opus 兜底 |
| `speed` 与声音的错位 | 明确「声音不变速」+ 检查警告；以后再做保音高变速 |
| agent 写错字段 | 小 schema、固定报错格式、`check` 与编辑器同一套规则 |
| 路径 / MIME 安全 | 只接受 `audio/<名>.<扩展名>`；`nosniff`；拒绝 `..` 与绝对路径 |

## 13. 已定的默认（用户拍板）

1. **格式与上限**：mp3 / m4a / wav / ogg / opus / flac，单文件 50 MB；`.aiff` 不加，等真实配音工作流再议。
2. **音量**：检查器显示 0–100% 滑杆，文件里只写线性的 `volume`（0–1）；旧的 `gain`（dB）在读取时换算，下一次编辑写成 `volume`。
3. **淡入淡出**：只给数值框，不做手柄。
4. **单文件 HTML 播放器**：MVP 静音并在导出提示 / 用户指南里说明；以后再做带上限的内联。
5. **多轨**：音乐 + 旁白留到有真实需求时再做，不紧随 MVP。
