# 公众号复制导出检查

最后更新：2026-12-19。

这份文档记录「复制到公众号」这条链路现在怎么验证、验证到了哪一步、还差什么。

## 导出链路

1. `app/src/core/parser.ts`：Markdown → 组件块。列表、引用递归解析（嵌套列表、引用里的代码和列表都保留）；不是组件的原生 HTML 经 `core/safeHtml.ts` 过滤后输出。
2. `app/src/components/typesetter/*`：每个块按版式渲染成内联样式的 HTML，列表用 `<p>` 模拟，不用 `ul/ol`。
3. `app/src/core/wechatExport.ts`：复制前的 DOM 预处理（滑动卡、长图卡改写，相对地址转绝对地址），外包一层带底色和字体的 `section`。
4. `app/src/core/wechatCompat.ts`：兼容规整（`div→section`、去掉 class/id、展开 CSS 变量、文字包 `span leaf`、带底色的 `strong` 把盒样式挪到外层）和合规校验。
5. 剪贴板：优先选区复制，失败退回 `ClipboardItem` 富文本，再退回纯文本。每一种结果都有对应提示。

网站和 Skill 共用 2–4 步（Skill 的 `scripts/renderer.bundle.mjs`、`scripts/copy-client.js` 由 `npm run build:skill` 从网站源码生成）。

## 自动验证

在 `app/` 目录下：

| 命令 | 内容 |
|---|---|
| `npm test` | 全部单元测试，包括下面两组 |
| `tests/export-snapshot.test.ts` | **导出快照**：8 个版式各把 `tests/fixtures/export-sample.md`（覆盖全部元素和组件）渲染成复制用的 HTML，和 `tests/__snapshots__/export-<版式>.html` 逐字比对；同时要求没有兼容 ERROR、关键文字一个都不少 |
| `tests/nested-blocks.test.ts`、`tests/p1-export.test.ts` | 嵌套列表与引用、原生 HTML、属性里带 `>`、校验规则、代码空格、表格对齐、图注、富文本粘贴等回归用例 |
| `npx tsc -b` | 类型检查 |
| `npm run build:skill` 后 `node ../skills/luobo-gzh-design/scripts/typeset.mjs --input ../skills/luobo-gzh-design/examples/demo.md --out /tmp/demo.html` | Skill 端渲染与兼容校验，退出码 2 表示有 ERROR |

**改了样式之后**：快照测试会失败并指出是哪个版式。确认是有意的改动后，运行 `UPDATE_SNAPSHOTS=1 npm test` 重新生成，在 diff 里逐处核对再提交。

## 校验规则

`validateWechatHtml` 的 ERROR 表示粘贴后大概率出问题：`<style>`/`<script>`/`<link>`、`div`、class/id、CSS 变量、`position` 定位、`@` 规则、`display:grid`、没包 `span leaf` 的文字、`svg`/`iframe`/音视频/表单类标签。

WARNING 只提醒：渐变底色、`float`、`white-space:pre`、中文后的半角标点、`li` 上的 flex、flex `gap`、阴影、`transform`。其中渐变、阴影、`transform`、`float` 是内置样式按设计会用到的（`BY_DESIGN_WARNINGS`），复制时不提示用户；其余 warning 多半来自用户自己的内容，复制成功的提示里会带上。

## 还没有验证的

自动验证只保证「我们生成的 HTML 符合已知规则、和上一版一致」，**不能代替真机粘贴**。下面这些还需要人工过一遍，做完把日期和结论补在这里：

- [ ] 公众号 PC 编辑器粘贴：8 个版式各粘一次 `export-sample.md`，看标题、列表缩进、引用、代码块（是否能左右滑动、长行是否超出边框）、表格（列多时能否左右滑动）、图注、卡片
- [ ] 手机预览（iOS、Android 各一）：同上，重点看 flex 图组、滑动卡、阴影
- [ ] 微信深色模式：古典引用角标、加粗强调的渐变底是否看得清
- [ ] 外链：开了「外链转脚注」和没开两种情况
- [ ] 桌面版（Windows WebView2、macOS WKWebView）：复制提示、从网页粘贴富文本转 Markdown、预览出错时的兜底提示
