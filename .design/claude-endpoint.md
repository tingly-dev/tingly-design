# Claude Code 的 endpoint：在 Tingly Box 里默认走它的 claude_code 路由

状态：**已实施**。与 [ai-settings.md](./ai-settings.md) 配套（那张卡怎么排、令牌怎么取用见它）；测试是 `packages/core/test/aiConfig.test.ts`、`e2e/ai_settings.py`（对话框：默认、修改、恢复默认、非法地址、一次轻量测试）和 `e2e/conversation.py`（替身 `claude` 记录它实际拿到的地址和有没有令牌）。画板是 `projects/tingly-design-ui-canvas` 的 Menus 一页。

## 1. 问题

宿主（Tingly Box）按嵌入约定把它的网关设进 `ANTHROPIC_BASE_URL`，还带一个令牌。这个地址原本是 `…/tingly/anthropic`，旧的编辑器用它直接调用模型；现在模型路径只有 Claude Code，它有自己的一套路由 `…/tingly/claude_code`（Box 为它单独记规则、用量和额度，配置档也挂在这里）。原来的实现把宿主给的那个字面地址原样交给 `claude`，于是整件事能被做，但绕开了 Box 为 Claude Code 准备的那套：额度记到了别处，配置档用不上。

同时，人在设置里看不到"claude 到底会被指到哪"，也没法在不删掉全部设置的情况下回到默认，更没法在保存前知道这个地址通不通。

## 2. 决定：endpoint 有自己的一条优先级

Claude Code 的 endpoint 和另外两张卡分开解析（`packages/core/src/aiConfig.ts` 的 `resolveAi`）。从高到低，第一个存在的生效：

| 顺序 | 来源 | 在哪设 | 怎么识别 |
|---|---|---|---|
| 1 | 显式保存的选择 | **AI 模型设置** → Claude Code 的标签（本地登录 / Tingly Box / 自定义地址） | 存过的 `claudeMode` |
| 2 | Claude Code 自己的环境变量 | `DC_CLAUDE_BASE_URL`，密钥 `DC_CLAUDE_API_KEY` / `DC_CLAUDE_AUTH_TOKEN` | 有 `DC_CLAUDE_BASE_URL` |
| 3 | Tingly Box 的默认 | 无（宿主设网关即可） | `ANTHROPIC_BASE_URL` 是 Box 的地址（`/tingly/` 下，或 `http://localhost:12580`）且有令牌 |
| 4 | 其他宿主网关 | `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` | 有 `ANTHROPIC_BASE_URL` 但不是 Box |
| 5 | 直连 Anthropic | 环境里只有密钥 | 有密钥、没有地址 |
| 6 | 本地登录 | 无（默认） | 以上都没有 |

**为什么保存的选择压过环境变量。** ImageGen 仍然是环境变量优先：宿主给的连接不该被随手改掉。Claude Code 是"把整件事交出去"，人明确选了一个 endpoint 就是明确要它；宿主的网关只该是**没有选择时**的默认。这是与 [ai-settings.md](./ai-settings.md) §3 的差异，那一节对另外两张卡仍然成立。

**Tingly Box 的默认怎么认。** `boxGatewayRoot`（core）把宿主给的地址归一化：路径在 `/tingly/` 下，或整个 origin 就是 `http://localhost:12580`（`127.0.0.1` 视为同一个），就返回它的 origin。于是 `<origin>/tingly/claude_code` 就是 `claude` 的 base，模型默认是 Box 的 `cc`，令牌用宿主那一个。非默认端口的 Box（`http://box.lan:9/tingly/anthropic`）同样成立，因为 origin 来自宿主给的实际地址，而不是写死 12580。

没有令牌的 Box 网关不猜：这时不把 `claude` 指过去（它无法认证），退回本地登录。仍然要直连 Anthropic 的独立用户、已经 `claude login` 的用户，什么都没配，行为不变。

## 3. 启动 `claude` 时落到哪些变量

`apps/server/src/aiconfig.ts` 的 `claudeLaunch` 把解析结果变成子进程环境，每个新请求现算，保存后下一个请求就生效，不需要重启（改环境变量才需要重启服务器）：

| 解析出的值 | 给 `claude` 的 |
|---|---|
| 本地登录 | 去掉 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_API_KEY` |
| Box 的 claude_code 地址 | `ANTHROPIC_BASE_URL=<box>/tingly/claude_code[:profile]`，有令牌就 `ANTHROPIC_AUTH_TOKEN`，模型 `--model` |
| 自定义地址 / `DC_CLAUDE_BASE_URL` | `ANTHROPIC_BASE_URL=<地址>`，令牌同上；空地址就是 Anthropic 官方，此时密钥走 `ANTHROPIC_API_KEY` |
| 每个标签 | 没设的那几个 `ANTHROPIC_*` 从子进程环境里去掉，宿主的令牌不会被带到另一个地址 |

`DC_CLAUDE_API_KEY` 不是 `claude` 认的名字，所以服务端把它改写成 `ANTHROPIC_AUTH_TOKEN` 再交给子进程；宿主原来就在环境里的 `ANTHROPIC_*` 则原样继承。

## 4. 对话框

Claude Code 卡里有一行 **Endpoint**，写出 `claude` 实际会拿到的完整地址，并标出来源（默认 / 来自环境变量 / 保存在此处）；本地登录时写"本地登录，没有地址"。这一行随标签和输入实时变化，保存前就看得到。

- 三个标签和自定义地址不再因为环境变量而锁死：人可以随时改，保存即成为第 1 档的显式选择。
- **Test**：本地登录跑一次 `claude --version`（不花额度）；有地址就发一次 GET，任何 HTTP 应答都算"通"，并报出状态码（404、501 说明地址不对但机器在线），连不上和超时分别说清楚并建议检查地址或启动 Tingly Box。不发令牌、不消耗完成量，也不写日志。
- **Restore default**：只在卡片有保存的连接时出现。它忘掉这张卡的连接（`claudeMode`、自定义地址和密钥、Box 令牌 / 模型 / 配置档、自定义模型），命令栏（`claudeCommand`，属于这台机器）保留；`DELETE /api/ai-config/claude`，`apps/server/src/aiconfig.ts` 的 `resetClaude`。之后按 §2 重新解析。

## 5. 安全

- 地址只接受 `http` / `https`，且不允许把用户名密码写进 URL（`validBaseUrl`）；对话框在保存前拦，服务端 `PUT /api/ai-config` 和测试接口再校验一次。
- 密钥只在服务端，接口只回"设了没有"和来源；日志不打印令牌，测试接口也不回传它。
- 一个地址的密钥不会跟着去另一个地址：环境里的共用令牌只在同源（或本来就是 Box）时借给 Claude 的 endpoint；保存时地址变了，原来的密钥不带过去（沿用 [ai-settings.md](./ai-settings.md) §6）。

## 6. 没做的

- 不改 `claude` 的模型选择：Box 默认 `cc`，自定义 Box 的 `claude_code` 地址也给 `cc`，其余留给 Claude Code 自己。
- Test 只证明"这个地址答话"，不证明令牌对：鉴权需要一次真请求，会花额度。令牌对不对由第一次真实运行报错。
- 没有"按项目"的 endpoint：模型和连接是人的设置，不是作品的一部分。
