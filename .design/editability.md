# 可编辑性（Editability）

状态：已实施（类型、解析、编辑器入口、全部调用点）。来源：架构评审 R3。

## 问题

"这里能不能改"曾有五种写法：`?readonly=1`、`supports('write')`、`previewReadOnly()`、Markdown 文件的 `viewing || !writable`、设计系统的 `canEditDs()`，另有各组件自带的 `readOnly` 属性。新组件只能自选一种拼写，语义也各不相同。原则不变：Viewer 与 Editor 是同一实现，用参数决定是否可编辑，不另建 Viewer。

## 决定

core 的纯模块 `editability.ts`：

- `EditMode`：`edit`（改了并保存）、`preview`（改了，只在本窗口显示，不落盘）、`read`（不能改）。
- `EditReason`：`kind-preview`、`no-write`、`viewer`、`not-writable`、`locked-code`、`locked-off`。
- `resolveEditability({canWrite, kindPreview, viewer, fileWritable, lock})`：最严者胜，`read` > `preview` > `edit`。
- `canChange(e)`（改动会发生，保存与否另说）、`keepsChanges(e)`（改动会落盘）。

编辑器的 `editability.ts` 补上本窗口已知的输入（`supports('write')`、是否 kind 预览），调用方只补自己知道的（viewer 开关、文件可写、设计系统锁）。

## 为什么保留 `preview` 为一等语义

预览（kind preview，或宿主没有 `write`）的行为是"可改、可撤销、不落盘"（`previewEdits`），这和"禁止编辑"是两件事：把它并进只读会丢掉现有行为（用户在预览里调整并查看效果），并进可编辑会写盘。三态里 `preview` 与 `read` 在 `canChange` 上不同，在 `keepsChanges` 上相同，正好覆盖现有全部判断。预览将来若可以保存（`suite-architecture.md` 里还开着），`preview` 再加"保存到哪"的维度，调用方不变。

## 映射（行为保持）

| 原写法 | 现在 |
|---|---|
| `previewReadOnly()` | `editability().mode === 'preview'` |
| `supports('write') && !previewReadOnly()` | `keepsChanges(editability())` |
| `canEditDs()` | `canChange(editability({lock}))`（锁才拒绝，预览里仍可改） |
| `viewing \|\| !writable`（Markdown 文件） | `!canChange(editability({viewer, fileWritable}))` |
| SDK 上下文的 `readOnly` | `!keepsChanges(resolveEditability({canWrite}))` |
| `?readonly=1` | 作为 `viewer` 输入 |

## 已接入的组件属性与刻意不动

- 设计系统页的输入框（`TokenViews`、`ComponentViews`）的 `readOnly` 取自 `useDsEditability()`；请求栏的 `readOnly` 取自 `keepsChanges(editability())`。
- `supports('write')` 作为某个具体操作的能力条件（`api.ts` 的 `canCallApi`、调色板的 `new.*`、`ProjectMenu` 的新建、`contentValues`）是"后端能不能做这件事"，不是"这里能不能改"，不动。
- `MarkdownDocument` / SDK 文档组件的 `readOnly` 是公开属性，调用方（`MarkdownFileApp`）已传 `!canChange(...)`，属性本身保留为组件的"参数"，不改 API。
- `ContentForm` 的 `readonly` 来自字段绑定（脚本数据、列表行等，单个字段为什么不能改），是内容属性，不是这个窗口的可编辑性。
- 动效的 `EaseCurve` 以"有无 `onChange`"决定可调，是组件接口，不涉及窗口状态。
