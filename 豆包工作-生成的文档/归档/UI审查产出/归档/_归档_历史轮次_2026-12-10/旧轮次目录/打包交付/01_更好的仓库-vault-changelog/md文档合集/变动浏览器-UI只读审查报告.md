# 变动浏览器 · UI 只读审查报告

> 审查对象：**更好的仓库**（`vault-changelog`）· `src/views/changelog-explorer-view.ts`
> 视图 type：`vault-changelog-explorer`（侧栏，分组「追踪」），图标 `folder-tree`
> 审查时间：2026-12-03 ｜ 权限边界：**只读**，未改 `src/`、`styles.css`、设置与数据。

---

## 一、视图定位与信息架构

左侧栏「变动浏览器」：以**文件夹树**浏览本月（或下钻到单日）的文件变动，节点按状态着色、附字数统计；按月全仓库模式合并全量骨架，未变动节点置灰区分。

**头部三行（用户批注 BH-21 已收敛）**
1. **导航行**：`chevron-left/right` 翻月/翻日 + 标题（`2026年10月` 或 `12-03 周三`）+ 「按月/按日」模式钮；按日模式额外有「本月」返回。
2. **工具行**：状态筛选（一颗「筛选：全部/新增/变动/删除」可展开 `buildStatusFilterBar`）+ 展开/折叠全部 + 更多菜单（每日变动日志 `notebook-pen`、仓库 Diff `git-compare`）。
3. **搜索行**：独立一行输入框，按路径/文件名过滤；已处理光标还原（BUG-04）。

**树卡**（`buildCard`，图标 `folder`，标题「变动文件」）
- **文件夹行**：`folder/folder-open` 线性图标 + 名称 + `X/Y` 徽标（本区间变动数 / 全库文件数）；下方总字数 · 净增；第三行增/减字。卡片化深底 + 左侧 accent 强调条。
- **文件行**：状态圆点 + 版本号 `V#` + 文件名 + `+A/-B 字` + `history` 图标钮；第二行胶囊（新增/变动/删除/改名/润色/大改）+ 改名标记 + 事件徽章 + 未提交 + 总字数 · 基线。
- **空态**：`buildEmptyState`（`folder-search/search/calendar-off`）+ 下一步动作（清空搜索 / 记录一次本地快照）。
- **按日模式内嵌简易月历**：可折叠；有变动日琥珀底可点，空日置灰禁点；选中日 accent 描边环。
- **性能**：按月全仓库走虚拟滚动（估算 + 实测行高、可视区挂载）；按日/搜索走嵌套递归 + 从属导引线。

## 二、已复用的通用骨架（保留项）

| 需求 | 已用通用件 | 评价 |
|---|---|---|
| 卡片壳 | `buildCard`（`ui/components.ts`） | ✅ 复用 |
| 状态筛选条 | `buildStatusFilterBar` | ✅ 复用，且收敛为一颗可展开钮 |
| 计数/状态 | `fmtCount` / `statusColor` / `statusSymbol` | ✅ 复用 |
| 空态 | `buildEmptyState`（`ui/empty-state.ts`） | ✅ 复用，带下一步动作 |
| 更多菜单 | `openMoreMenu` / `MoreMenuItem`（`ui/more-menu.ts`） | ✅ 复用，低频日志/Diff 收进菜单 |
| 月份数据 | `loadMonth` / `monthLabel` / `shiftMonth`（`ui/loader.ts`） | ✅ 复用，带月份级缓存 |
| 线性图标 | `setIcon`：`chevron-left/right`、`folder/folder-open`、`history`、`notebook-pen`、`git-compare`、`folder-search/search/calendar-off` | ✅ 主体已线性化 |
| 数字等宽 | X/Y 徽标、多处字数已挂 `tabular-nums` | ✅ 部分覆盖，见三.4 |

## 三、残留打磨项（按优先级，仅建议，未改码）

### P1 · 字符符号 → 线性图标（双端一致性）
1. **文件夹折叠三角仍是文本字符**：`(isCollapsed ? "▸ " : "▾ ") + child.name`（`buildTreeNodeRow` 文件夹分支）。建议改 `setIcon` `chevron-right/chevron-down`，与大纲视图折叠箭头统一；且 `folder/folder-open` 已表达展开态，三角与图标语义有重叠，可只留其一。
2. **改名标记「⇄」是文本符号**：文件行 `vc-rename-glyph` 文本 `⇄`。建议换 Lucide `arrow-left-right` 线性图标，避免移动端字形/配色不一致。
3. **状态符号 `statusSymbol`**：`+ / ~ / × / ⇄`（`components.ts:74`）。`+ ~ ×` 为通用 ASCII 可保留；`⇄` 同上建议换图标。长期可评估状态标识改为**纯色点**（色由 `statusColor` 给），符号弱化为 title 说明，扫读更稳。
4. **更多按钮「⋯」是文本**：`vc-explorer-more` 文本 `⋯`。建议走通用 `iconBtn` + 三点线性图标，与其它视图头部更多钮体系统一。

### P2 · 通用骨架再收敛
5. **头部未走 `buildViewHeader`**：导航行自写 `vc-panel-header vc-explorer-head` + 自写 `vc-nav` 按钮。本视图是三行工具型头部，可保留局部结构，但按钮建议对齐通用头部按钮类（`.vc-vh-btn`）与图标钮规格，避免又长出一套按钮样式。
6. **展开/折叠全部为纯文本钮**：`foldBtn` 文案「展开全部/折叠全部」。可评估接 `iconBtn` + `chevrons-up-down / chevrons-down-up`（与大纲视图一致），或至少补线性图标。
7. **模式钮「按月/按日」无图标**：`vc-mode-btn` 仅文本。建议补 `calendar-days / calendar`（或 `files/clock`）线性图标，窄屏可只留图标。
8. **按日日历大量内联 `!important`**：`buildDayCalendar` 对星期表头、日期格逐行 `style.setProperty(..., "important")`（字号/颜色/背景/边框/透明度/指针事件等）。迁移期可接受，稳定后应下沉为 CSS 类（`.vc-cal-cell.has/.off/.sel`），避免内联压死主题、也便于暗色主题统一适配。

### P3 · 实用与响应式
9. **数字等宽补齐**：版本号 `V#`、文件行 `±字`、总字数、基线日期建议统一 `tabular-nums`，避免字数回填/版本切换时行宽抖动。
10. **窄屏徽标簇拥挤**：文件行第二行胶囊 + 改名 + 事件 + 未提交 + 基线在 ≤360px 侧栏可能换行堆叠。建议真机核对：窄屏可把「基线日期」收进 title 悬浮、胶囊降为小一号；文件行主行 `history` 钮已常驻可见（移动端无 hover 也能开历史）✅ 保留。
11. **未变动节点层级**：全仓库骨架合并后，未变动文件/文件夹置灰（`vc-tree-muted`）。建议复核置灰行的对比度在暗色主题下仍可读，且与「当天无变动」的弱化态区分清楚。
12. **空态动作可达性**：空态「记录一次版本（本地快照）」为次要按钮；确认在窄屏下不被搜索行/底部安全区遮挡（参考 `--vc-bottom-safe` 避让）。

## 四、复用对照与缺口（对应骨架清单）

- 已接入：卡片、筛选条、空态、更多菜单、计数/状态取色。
- 待回补到 `00_规范与对照/通用骨架-可复用组件清单.md`：`changeCapsule`（状态胶囊）、`loadMonth/monthLabel/shiftMonth`（月份导航）、`FileHistoryModal/ScopeDiffModal/ChangelogLogModal`（下钻弹窗）。
- 复用缺口：头部按钮体系、图标钮、折叠箭头、改名/三点图标尚未完全并入通用骨架；日历内联样式待下沉。

## 五、产出对应

| 文件 | 说明 |
|---|---|
| `参考稿/01-变动浏览器-文件树-浅色参考稿.png` | 头部三行 + 文件夹卡片行 + 文件行 + 状态胶囊/字数徽标，线性图标、浅色主题 |
| `静态预览/变动浏览器-静态预览.html` | 离线样稿：内联线性 SVG、≤640px 单列；占位数据，不连后端 |
| `审查记录/变动浏览器-UI只读审查报告.md` | 本文件 |

## 六、边界声明

- 本次未修改插件任何源码、样式、`manifest.json` 与数据文件。
- 参考稿/静态页为设计样稿，未接后端 changes、下钻弹窗与虚拟滚动；落地改码需另行确认并在隔离分支回归。
