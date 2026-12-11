# 对话框

状态：已实施。

## 问题

编辑器里有七个模态框：新建项目、打开文件夹、导入、AI 模型设置、提交到 git、导出视频、从项目导入。它们原来各自手写遮罩、标题栏和 Esc，结果键盘体验各不相同：有的打开后焦点还留在页面上，Tab 会跑到被遮住的画布里，读屏软件也不知道背后的页面暂时不能用。新加一个对话框时，又得再抄一遍。

## 决定

所有模态框都用 `apps/editor/src/components/Dialog.tsx` 里的同一个 `Dialog`。它的外壳是 MUI
`Dialog`（遮罩、层级、Surface 的圆角/边框/阴影/明暗都来自主题），职责是：

- **外形**：`.lmodal` 留在 MUI modal 的根上，`.ldialog`（加各自的 class）留在带
  `role="dialog"`、`aria-modal="true"`、`aria-label` 的 Paper 上；标题是 `DialogTitle`，
  右上角是 `IconButton` + `Tooltip`。框内的内容和底部按钮还是各对话框自己写；
  `actions` 参数则把按钮放进 MUI `DialogActions`（确认框用它，按钮仍是 `.btn`）。
  宽度由 Paper 的 `sx` 读 `--ldialog-width`（各 dialog class 只设这个变量），窗口小时收在
  `calc(100% - 64px)`。
- **表单**：传了 `onSubmit` 时 Paper 就是 `<form>`，在输入框里按回车就提交；没传时是 `<div>`。
- **焦点进入**：MUI 在自己的 Portal 里挂载 Paper，晚于本组件的 effect，所以用 Paper 的 ref
  回调落焦点。框里已经有 `autoFocus` 的字段就留在那里；没有的话，就落到标题栏后面的第一个
  控件上，好让人直接开始输入或选择。MUI 自己的自动聚焦关掉。
- **Tab 留在框内**：Tab 和 Shift+Tab 在框内的可聚焦元素之间循环。MUI 的焦点陷阱关掉，
  由这个 keydown（window 捕获阶段）负责，这样关闭时把焦点交还打开者不会被仍在挂载的陷阱抢回。
- **Esc 和点遮罩关闭**：MUI `Modal` 只让最上层的 modal 收到 Esc；`closable={false}` 时
  （比如导入正在进行）这两种方式和 × 都不起作用，免得把进行中的工作打断。
- **焦点回去**：关闭后在 layout 阶段把焦点交还打开它的控件。对话框常常是从菜单项打开的，
  而菜单项关闭时已经不在了，所以组件会记住"最后一个在菜单和对话框之外获得焦点的控件"
  （通常就是打开菜单的按钮），这时把焦点交还给它。
- **无障碍**：`role="dialog"`、`aria-modal="true"`，`aria-label` 就是标题。

## Esc 的先后

MUI `Modal` 的 Esc 监听挂在 document 上，并且只对最上层的 modal 生效。对话框上面又打开了
菜单时，菜单本身是一个更上层的 modal，`Menu` 在 window 捕获阶段处理 Esc 并阻止传播，
所以先关菜单，再按一次才关对话框。背后的画布、幻灯片不会收到 Esc。

## 考虑过的方案

- **原生 `<dialog>` 加 `showModal()`**：浏览器自带焦点限制和 Esc。但它的 top layer 会盖住编辑器里浮在上面的提示（toast）；而且每个框的进入焦点、`closable` 时禁用 Esc 都要另外处理，节省不了多少。暂时不用。
- **每个对话框自己补全键盘逻辑**：就是原来的做法，已经证明会走样。

## 还开着的

- 宽度靠 class 设 `--ldialog-width`；目前六个特例够用，不必再引入第二种尺寸机制。
- `e2e/dialogs.py` 覆盖了这七个对话框；以后新加的对话框也要加进去。
