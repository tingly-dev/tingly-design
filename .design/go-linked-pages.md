# Go 后端的关联页面：宿主提供页面渲染器

状态：已实施（`go/linked.go`、`examples/go-host/render.go`、`apps/editor/test/backend_linked.py`）。

## 问题

关联页面（"A page from another project…"，见 [cross-kind-embedding.md](./cross-kind-embedding.md)）由七个接口组成：`P/link-sources`、`P/link-page`、`P/link-check`、`P/link-refresh`、`P/link-poster`、`P/link-undo`、`P/link-unlink`。其中只有一步离不开浏览器：把一页画成 PNG。用到它的有两处：图片方式（`mode: image`），以及 live 副本旁边保留的海报（`poster`）。Node 的画法是用本机 Chrome 打开编辑器，让该 kind 的导出菜单项来画（`pageExport.ts` + 编辑器的 `headless.ts`）。Go 模块不带浏览器，所以在 Tingly Box 里这一项一直缺着（#899 的最后一项）。

## 决定

沿用 `Options.Agent` 的做法（[go-agent.md](./go-agent.md)），由宿主提供执行后端，协议仍由 Go 自己负责：

```go
type Options struct{ …; Pages PageRenderer } // nil：关联页面关闭，与之前一致

type PageRenderer interface {
	RenderPage(ctx context.Context, job PageRender) ([]byte, error) // PNG
}
type PageRender struct {
	Project, Dir, Kind, Page string
	Pick string // 先显示的页（tinglyDesign.pick）；单页 kind 为空
	Item string // 要运行的导出菜单项：png / cover / frame（Node 的 PAGE_JOB）
	Lang string // en / zh
}
```

- **Go 负责全部协议**。七个接口的报文、`imports` 记录、`uploads/linked/<id>/` 布局都与 Node 一致。规则直接用 core 的函数（经 `go/core.js` 调用）：`pagesOf`、`linkModes`、`pageDeps` 指纹、`putLinked` / `dropLinked`、`newLinkId` / `linkedStem` / `importedBoardDir`、`boardDeps`，以及冻结看板的两半（`freezeNeeds` 先列出要读的数据，`freezeBundle` 再组装）。看板查询走 Go 自带的 sqlite 连接器。`go/script/core.mjs` 会把 Node 的答复记进 `testdata/linked.json`，`TestLinkedPagesMatchNode` 逐条重放比对，指纹 `at` 也要求一致。
- **渲染器只负责画**。它打开宿主自己的编辑器 `?p=<Project>&lang=<Lang>`，等 `window.tinglyDesign` 出现，按需 `pick`，再 `run(Item)`，把得到的 PNG 交回。Go 收到后先校验签名、尺寸和上限（64 MB）才写盘。每次只画一张；同一副本的海报只画一次，第二个请求等着同一次结果。渲染时不持有任何锁，因为渲染器打开的编辑器还要回调本 API。
- **能力开关**。`backendCapabilities.linkedPages` 只在提供了渲染器时为真；没有渲染器时路由不注册（404），编辑器的导入导出菜单和文档 `/` 菜单都不出现这一项，已有的副本照常显示。编辑器侧按 `canCallApi('linkPage')` 判断：`linkSources` / `linkCheck` 只要求 `linkedPages`，其余操作还要求 `write`。
- **安全**。沙箱一点没放松：页面仍在编辑器的沙箱 frame 里绘制，与菜单导出完全相同。参考渲染器默认开着 Chrome 自己的沙箱，只有运维显式传 `-chrome-no-sandbox` 才关（与 Node 的 `tools.chromeSandbox: false` 对应）。宿主身份按编辑器地址以 cookie 形式写入，不用额外请求头，否则会话会被带到作品加载的外站地址上。

## 参考渲染器与 Tingly Box

`examples/go-host/render.go` 的 `ChromeRenderer` 只用标准库：通过 `--remote-debugging-pipe`（fd 3/4，以 NUL 分隔的 JSON）驱动无头 Chrome，不开端口，仅支持 Unix。每张图用一个新的 profile，放在一个较短的临时根目录下（默认 `/tmp`）：Chrome 的单实例 socket 路径不能超过约 108 字节，太深的 TMPDIR 会让它启动即崩溃，与 Node `chromeTemp.ts` 遇到的是同一个问题。`go run ./examples/go-host -editor <编辑器地址> -chrome <浏览器> [-sandbox dist] [-chrome-tmp 短目录]` 即可打开。

Tingly Box 要做的是实现同一个接口，三件事：用它自己托管的编辑器地址（嵌入 React SDK 的宿主给一个挂载 `DesignEditor` 并打开 `features.headless` 的渲染路由即可，不必另外托管包里的独立版编辑器；`apps/editor/test/render-host.tsx`，`LINKED_EDITOR=sdk` 跑 `backend_linked.py`）；用它自己的 Chrome（或已有的浏览器服务）；把当前会话以 cookie 写给这个浏览器。不需要了解 TD 的任何文件格式。

## 考虑过的其他做法

- **在已授权的编辑器里由前端绘制**（#810 的 worker 路径）。这样一来，打开着的编辑器得在自己内部挂载另一个项目、另一个 kind 的加载器。#810 只覆盖画布单个画板的 PNG，并依赖租约。海报是在请求返回之后才画的，那时可能已经没有打开的标签页。服务端的写入也会依赖某个标签页一直开着。所以没有采用。以后可以把它做成第二个 `PageRenderer` 实现，契约不用变。
- **没有渲染器时只开放 live 方式**。这样"显示为图片"、缩略图和导出都拿不到海报，面板上会出现点了必然失败的按钮。所以没有采用，只保留一个能力键。

## 与 Node 的差异（有意）

- Go 没有链接文件夹，也没有文件夹分组：`link-sources` 不给 `inside` / `sameFolder` / `group`，记录也没有 `rel`。
- `link-poster` 遇到记录里已经有名字、但图还没画出来的海报，会等正在进行的那次绘制，或者当场画一张。Node 在这种情况下直接返回路径、`size: null`。
- 冻结看板里各数据集的顺序跟随 Go 的 map（JSON 按键排序），内容与 Node 相同。

## 验证

- `go test -race ./...`：`TestLinkedPagesMatchNode` 对照 Node 的答复；`TestLinkedPagesRender` 用假渲染器覆盖图片方式、更新与撤销、拒收非 PNG、live 海报、来源变更与进回收站；`TestLinkedPagesOff` 检查没有渲染器时能力关闭、路由不存在。
- `RENDER_CHROME=… python3 -I apps/editor/test/backend_linked.py`：真实 Chromium 加 Vite 编辑器加 `examples/go-host` 的参考渲染器。依次把幻灯片作为图片放进文档、把文档标签页作为图片放到画布上、把画板以 live 方式放进幻灯片并画出海报，最后由 `link-check` 确认 `current`。
