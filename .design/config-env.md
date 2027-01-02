# 环境变量与配置文件：`DC_CONFIG` 放设置，环境只留启动契约

状态：**已实施**（2026-12-10）。实现见 `apps/server/src/paths.ts`、`config.ts`、`apps/server/test/config.test.ts`；e2e 的配置生成在 `e2e/common.py`。

## 1. 结论

所有“设置”都放进 `DC_CONFIG` 指向的一个 JSON 文件；环境里只留**启动契约**和**部署注入的密钥**。旧的设置类 `DC_*` 变量不再读取（不兼容，按用户决定直接切换）。用户/宿主需要知道的变量从 30 多个降到 7 个 + 密钥。

**`DC_CONFIG` 单独不能配一切**，也不需要：下面这些必须在环境里，因为它们在读文件之前就要用，或者每个实例不同：

| 变量 | 为什么留在环境 |
|---|---|
| `DC_CONFIG` | 它自己就是“配置文件在哪”。 |
| `DC_ROOT` | 定位 bundle，配置文件的位置也依赖它。 |
| `PORT` | 监听端口，`0` 表示由系统分配；宿主从就绪行读实际端口。 |
| `DC_HOST` | 监听地址，每个实例可以不同。 |
| `DC_BASE_PATH` | 挂载前缀，就绪行和所有路由都用它。 |
| `DC_EXIT_WITH_STDIN` | 宿主进程生命周期契约。 |
| `DC_PROJECTS` | 数据根；默认配置路径由它推出，不能反过来由文件决定。 |
| `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` | 宿主的模型网关和密钥；部署注入。 |
| `DC_CLAUDE_API_KEY`、`DC_IMAGE_API_KEY` | 部署注入的 Claude Code 和 ImageGen 密钥。 |
| `DC_PNG_PROJECT`、`DC_PNG_WORKER_KEY`、`DC_PNG_CALLER_KEY` | 单信任域内的项目绑定与两把独立部署密钥；命令只向显式给定的回环 `DC_SERVER_URL` 发起兜底请求。[画板导出](./export-image.md)。 |
| `DC_API_TOKEN` | 可选：部署注入的 API 访问令牌，设了才校验 `/api` 与 `/mcp`；见 [api-token.md](./api-token.md)。 |

其余（主题、语言、链接、frame-ancestors、日志、AI 非密钥项、Chrome/ffmpeg、版本保留）都在文件里；文件里也可以写启动默认值（`server.port` / `host` / `basePath` / `exitWithStdin`），环境变量仍然优先。

## 2. 配置文件

默认路径：`DC_PROJECTS` 旁的 `.tingly-design/config.json`；bundle 且没设 `DC_PROJECTS` 时是 `~/.tingly-design/config.json`。`DC_CONFIG` 可改。

```jsonc
{
  "version": 1,
  "editor": { "theme": "dark", "lang": "zh" },
  "server": {
    "links": true,
    "frameAncestors": "'self' https://box.example",
    "port": 8787,
    "host": "127.0.0.1",
    "basePath": "/design",
    "exitWithStdin": true
  },
  "log": { "level": "info", "format": "text" },
  "tools": { "chrome": "/usr/bin/chromium", "chromeSandbox": true, "ffmpeg": "ffmpeg", "scoreBank": "/opt/td/score-bank" },
  "versions": { "everyMs": 300000, "debounceMs": 1500, "keep": 30, "days": 30 },
  "experimental": { "score": false },
  "ai": {
    "claudeMode": "box",
    "claudeBoxKey": "…",
    "claudeBoxModel": "cc",
    "claudeProfile": "",
    "claudeCommand": "/usr/local/bin/claude",
    "imageBaseUrl": "http://localhost:12580/tingly/imagegen/v1",
    "imageKey": "…",
    "imageModel": "tingly",
    "imageEnabled": true,
    "delegateModel": "cc"
  }
}
```

- **`editor.theme`**：预设名、内联 JSON 或 `.json` 文件路径；**`editor.lang`**：`en`、`zh` 或 `zh-CN` 这类标签。
- **`server.links`**：`false` 让所有项目都只在 `DC_PROJECTS` 里；**`server.frameAncestors`**：CSP 列表；其余四项是启动默认值。
- **`log.level`**：`error|warn|info|debug|silent`；**`log.format: "json"`**：stderr 每行一个对象。
- **`tools`**：Chrome/Edge、是否用它的沙箱、ffmpeg；没设时按常见目录和 PATH 找。`scoreBank` 是放配乐音色库（`score-bank.sf3`，可带 `score-piano.sf3`）的文件夹：设了就只在那里找，找不到即视为没有音色库；没设时找打包自带的 `assets/`（只有 `pnpm bundle --with-score-bank` 打的包才有），从源码运行时找 `packages/score-bank/`（[optional-features.md](./optional-features.md)）。
- **`versions`**：版本历史的保留（默认 5 分钟、1.5 秒、30 个版本、30 天）。
- **`experimental`**：内测中的功能，默认全关。`score`（动效的配乐乐谱，[music-score.md](./music-score.md) §12）为 true 时才打开；环境变量 `DC_EXPERIMENTAL=score`（可逗号分隔多个）同效，两者任一即开。它决定服务端渲染是否混入乐谱、`/api/score-bank`、`score` 命令、`check` 对乐谱的检查和给 Claude Code 的提示，并经 `health.experimental` 告诉编辑器。
- **`ai`**：AI 模型设置（对话框写的就是这一区），加 `delegateModel`——所有 Claude Code 标签都没有自己的模型时用它。

## 3. 读与写

- `config.ts` 在模块加载时同步读一次；`paths.ts` 只放路径常量，避免 `layout.ts` ↔ `config.ts` 的循环。
- **首启**：`startServer` 调 `ensureConfigFile()`；文件不存在时写一份带全部默认分区的配置（`ai` 为空）。只读目录写不了就记一条 warn，继续用默认值。
- **旧版迁移**：读到没有 `version`、也不是分区形状的文件（旧的扁平 `ai.json`，或更早的共用连接）→ 走 `migrateSaved` 读成 `ai`，并在下一次启动时重写成新形状；之后不再读旧形状。默认路径从 `ai.json` 改成 `config.json` 时，同目录的旧 `ai.json` 只读这一次。
- **写**：`writeConfig` 用临时文件 + rename，权限 0600（文件可能含密钥）。设置对话框通过 `saveAiSection` 只替换 `ai`，其它分区按文件原样写回——启动契约的环境值只在本次进程运行时生效，不会被持久化（`DC_HOST=0.0.0.0` 保存一次 AI 设置后，下次不带它启动仍按文件里的地址监听）。
- **优先级**：启动契约和密钥环境优先；Claude Code 的显式保存模式/地址仍然压过环境（`resolveAi`，见 [claude-endpoint.md](./claude-endpoint.md)）。文件不热加载，改了要重启；对话框保存的 AI 值下一个请求就生效。

## 4. 移走和删除的变量

| 原变量 | 现在 |
|---|---|
| `DC_THEME` | `editor.theme` |
| `DC_LANG` | `editor.lang` |
| `DC_LINKS` | `server.links` |
| `DC_FRAME_ANCESTORS` | `server.frameAncestors` |
| `DC_LOG_LEVEL`、`DC_LOG_FORMAT` | `log.level`、`log.format` |
| `DC_CHROME` | `tools.chrome`（配置文件；命令行和脚本仍可用 `--chrome` / `TD_CHROME` / `DC_CHROME` 临时指定，见 [chrome-launch.md](./chrome-launch.md)） |
| `DC_CHROME_SANDBOX=0` | `tools.chromeSandbox: false`（`DC_CHROME_SANDBOX=0` 仍作为兼容回退） |
| `DC_FFMPEG` | `tools.ffmpeg` |
| `DC_VERSIONS_EVERY_MS` / `DEBOUNCE_MS` / `KEEP` / `DAYS` | `versions.everyMs` / `debounceMs` / `keep` / `days` |
| `DC_CLAUDE_BASE_URL` | `ai.claudeMode: "custom"` + `ai.claudeBaseUrl` |
| `DC_CLAUDE_COMMAND` / `DC_CLAUDE_BIN` | `ai.claudeCommand`（别名删除） |
| `DC_DELEGATE_MODEL` | `ai.delegateModel`（各标签的 `ai.claudeBoxModel` / `ai.claudeModel` 优先） |
| `DC_IMAGE_BASE_URL` / `DC_IMAGE_MODEL` / `DC_IMAGE_ENABLED` | `ai.imageBaseUrl` / `imageModel` / `imageEnabled` |
| `DC_CLAUDE_AUTH_TOKEN` | 删除；用 `DC_CLAUDE_API_KEY` |
| `DC_FAST_MODEL` | 随快速 AI 删除（#666）；文档残留由 Fast AI 清理线程处理 |
| `DC_EXAMPLES` / `DC_SAMPLES` | 已删除；`scripts/bundle.mjs` 的注释残留由 Fast AI 清理线程处理 |

**内部/派生变量保留**（不是用户配置）：`DC_SERVER_URL`（服务端写进环境给 `scripts/image-gen.mjs` / `new-project.mjs`）、`DC_EDITOR_URL`（`pnpm dev` 下 Vite 地址）、`DC_SERVER_PORT`（Vite 代理）、`DC_PROJECT_ARG`（委托的 Claude Code 按名字读项目）、`NODE_ENV`。

**测试/开发变量**（不进入产品配置）：`DC_E2E_OFFSET`、`DC_URL`、`DC_API`、`DC_MOCK_URL` / `DC_MOCK_IMAGES_URL` / `DC_MOCK_LOG`、`DC_SHOTS`、`DC_BASELINES`、`DC_RECORD`、`DC_ONLY`、`DC_PROJECT`、`DC_PERF_PROJECTS`、`DC_PPTX_CLI_ROOT`。`DC_SCORE_BANK`（runner 把它写成 `tools.scoreBank`；给一个空文件夹，就能在没有音色库的情况下跑配乐用例）。`DC_CHROME` / `DC_CHROME_SANDBOX` 也留在测试和开发脚本里：runner 把它们写进配置的 `tools`，服务端也仍接受它们作为显式提示（查找顺序见 [chrome-launch.md](./chrome-launch.md)）。

## 5. e2e 与脚本

- `e2e/common.py` 新增 `write_config` / `write_config_from_env`。
- `e2e/run.py` 的 `base_env` 为每组写一份临时 `config.json`（Chrome、沙箱、主题、语言、日志、链接、版本保留从 runner 的输入翻译过去），设置 `DC_CONFIG`；并把移走的 `DC_*` 从子进程环境里剔掉。
- `e2e/versions.py` 写 `versions` 分区；`e2e/embed.py` 写 `server.frameAncestors`；`e2e/perf.py` 和 `e2e/check_snapshots.py` 写 `tools.chrome`。
- `e2e/ai_settings.py` / `image_gen.py` 仍在 `ai` 为空、没有 `ANTHROPIC_*` 的服务上测对话框。
- `.github/scripts/smoke-bundle.sh` 的图片导出写一份 `tools.chromeSandbox: false` 的配置；`scripts/build-site.sh`、`scripts/readme-assets.sh` 把 `DC_CHROME` / `DC_FFMPEG` / `DC_CHROME_SANDBOX` 写进临时配置。

## 6. 验证

- `pnpm typecheck`、`pnpm test`（core 795、server 16，含新增的 `apps/server/test/config.test.ts`：首启写默认、扁平文件迁移、新形状、环境优先级、移走的变量不再读取、0600 权限）、`pnpm knip`、`pnpm depcheck` 全部通过。
- 打包与 smoke：`pnpm bundle` 成功；`node dist/tingly-design/server.mjs`（`DC_CONFIG` 指向临时文件）检查 ready 行、`/api/health` 的 `lang` / `links` / `basePath`、`server.frameAncestors` 的 CSP 头、首启生成配置，全部通过。
- e2e：`pnpm e2e --smoke` 10/11（`e2e`、`slides`、`present`、`slide_layouts`、`ds`、`dash`、`motion`、`search`、`palette`、`run_feed` 通过；`docs` 63/64）；`embed` 45/45。`docs` 的那一条（Claude Code 被告诉当前标签和段落）在改动前的 `9d800e5d` 上同样失败，和本改动无关。

## 7. 没做

- 配置热加载；改了文件要重启（AI 对话框除外）。
- 密钥拆到单独文件；现在整份文件 0600。只读配置时密钥走环境。
- 多实例共用一个配置文件时的分层/命名 profile；实例差异只走环境变量。
- `DC_FAST_MODEL` / `DC_EXAMPLES` 的文档残留（另一个线程）。
