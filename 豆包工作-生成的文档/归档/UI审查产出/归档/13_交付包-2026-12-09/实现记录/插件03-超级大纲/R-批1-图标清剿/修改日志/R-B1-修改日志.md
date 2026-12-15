# R-B1 · 三视图图标清剿 · 修改日志

- 日期：2026-12-05
- 分支：`ui/r-batch1`（从 `ui/g1-tokens` 分出）
- 范围：`src/duplicate-browser-view.ts`、`src/bookmark-view.ts`、`src/folder-outline-view.ts`、`src/styles.css`
- 三次独立提交，每批 tsc + 503 测试 + 构建全过

## 一、R3 重复大纲浏览器（`0d9d5fe`）

| 原 | 改为 |
|---|---|
| 空态 🔍 / ✨（`setEmojiIcon`） | `setIcon(..., "search-x")` / `"sparkles"` |
| 搜索行按钮「✕ 清除」 | `x` 图标 + 「清除」 |
| 空态按钮「✕ 清空搜索」 | `x` 图标 + 「清空搜索」 |
| 分区 `▸/▾` 3 组（完全重复/相似/已忽略） | `chevron-right` / `chevron-down`，新增 `setCaret()` 统一更新 |
| 组头 `▸/▾` 2 处（完全重复组/相似组） | 同上，`setCaret()` |
| 多选按钮「✓ 多选」 | 纯文本「多选」，开态靠 `is-on` |

另外：完全重复组容器改为 `.hdd-exact-grid`，`≥640px` 双列、窄栏单列（台账 T3 的“分组双列（仅完全重复组）”）。删掉了不再使用的 `setEmojiIcon` 导入。

## 二、R4 大纲收藏（`80d5494`）

| 原 | 改为 |
|---|---|
| 排序方向 `↑/↓` | `arrow-up` / `arrow-down` |
| 自绘复选 `✓` | `check` |
| 失效 `⚠️` | `alert-triangle` |
| 移动 `🌐` | `globe` |
| 歧义 `❓` | `help-circle` |
| 重复 `⚠N` | `alert-triangle` + 数字 |
| 阅读状态 `○ ◐ ●` | `circle` 不显示 / `circle-dot` / `check`，百分比照旧 |
| 备注 `💬` | `message-square` |
| 别名 `🗂` | `tag` |
| 过长 `⚠长` | `alert-triangle` + 「长」 |

`READ_STATE_ICON`（`○ ◐ ●`）这张共享表**没动** —— 它还用于菜单标题与编辑器标记，改了会牵连 3 个文件；只在收藏视图这一处改用图标，其余保持。

## 三、R1 书籍大纲（`fa39c41`）

| 原 | 改为 |
|---|---|
| 书名 caret `▾` | `chevron-down` |
| 收藏 `★/☆` | `star`（实心感靠 `is-on` 着色 + `svg{fill:currentColor}`） |
| 「连续总纲 ✓」「含子文件夹 ✓」 | 去掉字符，状态由 `aria-pressed` 胶囊样式表达（原本就有色底） |
| 「✎ 编辑中 / ✎ 编辑」 | `pencil` 图标 + 文本 |
| 文件夹 caret `▸/▾` 5 处（年/月/合集/单层） | `chevron-right` / `chevron-down` |
| 篇箭头 `▾/▸` | 同上 |

书库菜单里的 `✓ ` 前缀**保留**：那是菜单项标题文字，不是 UI 控件图标，改造需要重排 `MenuItem`（`setIcon` + `setTitle` 组合），留到后续统一处理。

## 四、验证

| 项 | R3 | R4 | R1 |
|---|---|---|---|
| tsc | 0 | 0 | 0 |
| 503 项测试 | 全过 | 全过 | 全过 |
| 构建 | 成功 | 成功 | 成功 |
| 提交 | `0d9d5fe` | `80d5494` | `fa39c41` |
| 部署 | 已进测试库，备份 `*.bak-20261205-rb1` | 同左 | 同左 |

最终产物：`main.js` 1,043,407 B、`styles.css` 418,120 B。

## 五、已知差异

- 本机没有 lucide 图标包，静态预览页无法渲染真实 SVG，画字符替代等于造假，所以本轮**没有做静态还原图**；以测试库真机为准（打开三个视图即可看到）。
- `▸`/`▾` 还剩在注释与菜单标题里，不在 UI 上。

## 六、回退

```powershell
git checkout ui/g1-tokens   # 或 ui/m2-replace-ref
```
测试库：把 `*.bak-20261205-rb1` 去掉后缀覆盖回去。

## 七、下一批

T2 剩余 8 个视图：R5 链接健康度、R6 无意义链接、R7 作者汇总、R8 短书籍、R9 链接体检、R10 任务、R11 看板、R12 体检中心。
