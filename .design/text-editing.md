# 画布文本的就地编辑

状态：**已实施**（画布、幻灯片、动效的场景共用 runtime 的文本编辑；换行写成真实 `<br>`，e2e `e2e` 覆盖保存重开）。

## 1. 要解决的问题

双击舞台上的文字，runtime 把元素变成 `contenteditable="plaintext-only"`，提交时把 `innerText` 交给 core 的 `text` op。原来回车是**提交**手势，人没法在画布上打第二行；`Shift+Enter` 虽然能让浏览器插一个换行，但提交路径把 `innerText` 的 `\n` 当成普通文本写回（`textContent = text`），HTML 又把换行折叠成空格，于是视觉换行和文件内容对不上，重开就没了。反过来，文件里已经有 `<br>` 的元素又因为 `isTextEditable` 拒绝任何子元素而不能再改字。

目标：回车就是换行；换行在文件里是真实结构；重开、导出、写回都一致；编辑器不靠 `white-space` 假装换行（那是纯视觉的，内容和导出都拿不到）。

## 2. 模型

- 浏览器在 `plaintext-only` 里编辑时，回车写的是文本节点里的 `\n`（Chromium 不会替我们生成 `<br>`），编辑期间 UA 的 `white-space: pre-wrap` 让它看起来是换行。提交时 runtime 仍然读 `el.innerText`，所以 `\n` 是可靠的分行依据。
- core 的 `text` op（`packages/core/src/ops.ts`）把文本按 `\n` 切开，一行一个文本节点，行间插入真实的 `<br>` 元素，再 `replaceChildren`。所以写回的是 `<p>第一行<br>第二行</p>`，普通 HTML，不需要新语法；`DesignCopy` 的 patch 只重写这个父元素的内部。
- `isTextEditable`（`packages/core/src/parse.ts`）允许 `<br>` 作为唯一一种子元素：一个已经有换行的元素仍然可以双击继续改。任何别的子元素（`<b>`、`<a>`、组件）仍按原来的规则拒绝，因为那样无法作为纯文本重建。
- `templateText` 把 `<br>` 读成一个换行，再按原来的空白归一化，所以图层名、标签不会变成“第一行第二行”。
- 换行是内容，不是样式：元素自己的高度随行数增长；固定高度的元素仍按 CSS 溢出。导出的 HTML 和 PNG 画的是同一份文件，因此也是同一个换行。

## 3. 手势

| 输入 | 行为 |
|---|---|
| `Enter` | 插入换行（浏览器写 `\n`，提交时变成 `<br>`） |
| `Shift+Enter` | 同上 |
| `⌘/Ctrl+Enter` | 提交并结束编辑（键盘上的确定手势） |
| `Esc` | 取消，画回编辑前的文本（和原来一样） |
| 点击别处 / 失焦 | 提交 |
| IME 组合中的 `Enter` / `Esc` | 不拦截，交给输入法（`isComposing` / `keyCode 229`） |

回车不再提交，所以 e2e 和快捷键帮助里的“按回车完成”都改成上表，不放松任何断言。

画布上的便签与文字（`components/canvas/Item.tsx` 的 textarea）用同一张表：Enter 换行（存成 `\n` 的文本）、⌘/Ctrl+Enter 结束、Esc 取消（只为打字而新建的便签取消后不留下空便签）、失焦提交、IME 组合中的 Enter/Esc 交给输入法。两边的手势与守卫生来就该一致，改一边要同时改另一边。

## 4. 边界

- **带洞的文字**（`{{heading}}`、`Hello {{name}}!`、列表行）不能加换行：`planRetype` 用空白归一化来对齐模板和画面，洞的值住在 `data-props` 或模板字面量里，没有地方放一个结构化的 `<br>` 而不拆开洞。运行时把（仍在编辑态下读到的）文本照常发出，编辑器在 `boardView` / `SlideFrame` 收到 `text` 时检查：有换行且 `retypeKind` 不是 `literal` 就提示原因、不写文件。要支持它得先把模板的洞改成分段模型，另行设计。
- 文字里的其他内联元素（`<b>`、链接、组件）本来就不能就地改纯文本，规则不变。
- `text` op 仍是“替换这个元素的全部文本”：多行编辑和原来一样一次撤销。

## 5. 代码在哪

- core：`packages/core/src/ops.ts`（`textNodes`、`text` case），`packages/core/src/parse.ts`（`isTextEditable`、`templateText`）。
- sandbox：`packages/sandbox/src/runtime/text.ts`（提交：先读 `innerText` 再退出编辑态），`packages/sandbox/src/runtime.tsx`（编辑中的键盘，IME 守卫）。
- 编辑器：`components/canvas/boardView.tsx`、`components/slides/SlideFrame.tsx`（带洞文字收到换行时提示并不写）；画布便签与文字的 textarea 在 `components/canvas/Item.tsx`（同样的手势与 IME 守卫）。
- 文案：`packages/i18n/src/locales/{en,zh}/canvas.ts` 的 `canvas.text.noedit.lines`。
- 测试：`packages/core/test/core.test.ts`（换行写 `<br>`、`<br>` 文字仍可编辑），e2e `e2e`（回车 / Shift+Enter 后保存、重开仍是两行），e2e `tweak_text`（便签的 Enter / ⌘Enter / Esc 与组合中的 Enter）。
