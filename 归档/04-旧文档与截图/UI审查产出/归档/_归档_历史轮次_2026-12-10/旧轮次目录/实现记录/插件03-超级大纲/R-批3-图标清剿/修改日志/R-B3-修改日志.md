# R-B3 · 作者汇总 / 短书籍 / 链接体检 / 大纲看板 / 体检中心 · 修改日志

- 日期：2026-12-05
- 分支：`ui/r-batch1`
- 提交：`aedda9a`
- 文件：`author-summary-view.ts`、`book-entry-view.ts`、`outline-board-view.ts`、`health-center-view.ts`、`styles.css`
- 链接体检 `link-checkup-view.ts` 为壳视图（tab 容器 + 内嵌两个子视图），本身没有任何字符图标，本轮不改

## 一、R7 作者汇总

| 原 | 改为 |
|---|---|
| 分组三角 `▸ / ▾` | `chevron-right` / `chevron-down` |
| 收藏 `★ / ☆` 两套字形 | `star` 一个图标，收藏态靠 `is-fav` 着色 + `svg fill` 显出实心 |

## 二、R8 短书籍

| 原 | 改为 |
|---|---|
| 分组三角 `▸ / ▾` | `chevron-right` / `chevron-down` |

该文件原本没有 `setIcon` 导入，已补。

## 三、R11 大纲看板

| 原 | 改为 |
|---|---|
| 下一步卡 `🩺 / 🔗 / ⭐` 拼进标题字符串 | 改成 `stethoscope` / `link-2` / `star` 三个 Lucide 名，用 `setIcon` 单独渲染图标 |
| 卡片换位 `⇅` | `arrow-up-down` |
| 卡片折叠 `▸ / ▾`（`toggle.setText`） | `chevron-right` / `chevron-down` |
| 四处跳转 `↗`（高分列表 / 文档列表 / 链接卡 / 未评卡） | `arrow-up-right` |

**`★5–6`、`★N` 全部保留**：它们是评分语义（"这一章是几星"），不是装饰图标，换成图形反而看不懂。

## 四、R12 体检中心

| 原 | 改为 |
|---|---|
| 环比涨跌 `↑ / ↓` 文本 | `arrow-up` / `arrow-down` 图标 + 数字 |
| 警告行 `⚠ ${w}` | `alert-triangle` 图标 + 文案 |
| 文件行 `▤` | `file-text` |
| 任务条跳转 `↗` | `arrow-up-right` |
| 指标卡下钻 `去… ›` | `arrow-up-right` + 文案 |

## 五、样式

`styles.css` 追加 R-B3 段，只加容器与尺寸，不改原有配色：

- `.hd-author-caret svg` / `.hd-bke-caret svg` 12px，描边 1.9
- `.hd-author-star svg` 15px；`.is-fav svg { fill: currentColor }`
- `.hdd-board-next-ico svg` 15px 强调色
- `.hdd-board-card-toggle/.hdd-board-card-move svg` 12px，≤640px 提到 14px
- `.hdd-board-open svg` 12px
- `.hdd-hc-delta-ico svg` 10px、`.hdd-hc-warn-ico svg` 12px、`.hdd-hc-file-icon svg` 12px、`.hdd-hc-task-go svg` 14px、`.hdd-hc-drill svg` 11px

写这段时手滑把断点写成 `@media (hover: none), (min-width: 0px)`，等于对所有设备生效，已改成 `max-width: 640px` 并重新构建。

## 六、验证

| 项 | 结果 |
|---|---|
| tsc | 0 错误（改完四个文件各跑一次） |
| 503 项测试 | 全过 |
| 构建 | 成功 |
| 部署 | 已进测试库，旧件备份 `*.bak-20261205-rb3` |
| 产物 | `main.js` 1,044,412 B、`styles.css` 422,137 B |

## 七、实际截图（本机 Edge 无头 + 真实 styles.css + 真实 Lucide SVG）

本机 `node_modules` 没有 lucide 包，改为从 unpkg 拉 `lucide-static@0.469.0` 的 26 个图标，内联进预览页；页面直接 `<link>` 生产版 `styles.css`，并注入夏系主题变量（含 `--color-red/--color-green`，否则红绿轨整条失效）。

| 图 | 尺寸 | 看什么 |
|---|---|---|
| `P03-RB3-大纲看板-桌面.png` | 760×1250 @2x | 下一步卡图标、统计格色条、卡片 `⇅`→`arrow-up-down`、折叠 `chevron`、行尾 `arrow-up-right` |
| `P03-RB3-体检中心-桌面.png` | 760×1000 @2x | 四指标卡、涨跌箭头、警告三角、文件图标、任务彩轨 + 跳转箭头 |
| `P03-RB3-作者汇总与短书籍-桌面.png` | 760×900 @2x | 作者 caret、文件夹、实心/空心星、短书籍 caret 折叠态 |

**已知环境差异**：静态页宽 760 时，看板四张统计格渲染成单列竖排；真实 Obsidian 侧边栏里是 `flex` 双列（元素 basis 96px 受限宽度换行）。本图重点验证图标与配色，统计格的列数不代表插件实机布局。

## 八、踩坑记录（本批新增，已进工作流文档）

1. **Edge 无头截图要点**：同一个 `--user-data-dir` 复用、用 `& $edge ...` 前台调用（会打印 `bytes written`），换新 profile 或 `Start-Process -Wait` 会报 `Multiple targets are not supported` 且不产图。
2. **含空格路径**：`--user-data-dir=`、`--screenshot=` 必须作为独立参数传入（参数数组），不能拼成一整条命令行。
3. **行号 splice 前先打印块边界**：按钮常见 4 行结构（`createEl(` / `cls` / `text` / `});`），按 2 行算会把后两行留成悬空代码。
4. **预览页必须注入 `--color-red` / `--color-green`**：缺了会让体检中心的任务彩轨、diff 红绿全部变灰。

## 九、R 批收尾状态

11 个 R 视图（R1–R12，R2 早前完成）字符图标已全部清零；`G3` 的全局 CSS 伪元素经检索 `content:` 规则为 0，无需再改。剩余字符只存在于注释与菜单标题里（不算 UI）。

## 十、回退

```powershell
git checkout ui/g1-tokens
```
测试库：`*.bak-20261205-rb3` 去后缀覆盖。
