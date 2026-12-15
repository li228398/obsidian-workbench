# 卡片工作台 · UI 只读审查报告

> 审查对象：**更好的仓库**（`vault-changelog`）· `src/views/card-workspace-view.ts`（约 4911 行）
> 视图 type：`vault-changelog-card-workspace`（主/左，分组「整理」），图标 `layout-panel-left`
> **双形态**：`side:"main"` / `switcherSide:"left"` —— 主区双栏与左侧栏窄栏两种形态可切换；窄栏下单面板（导航/卡片流互切）。参考稿需同时覆盖两种形态。
> 审查时间：2026-12-03 ｜ 权限边界：**只读**，未改 `src/`、`styles.css`、设置与数据。

---

## 一、视图定位与信息架构

左**导航树** + 右**卡片流**的双栏工作台：导航按范围/文件夹/标签/属性/来源分区筛选，主区以卡片网格陈列笔记，支持搜索、排序、分组、批量选择与大纲重构。

**导航列（`.vc-cw-nav`）**
- **标题行**：标题「卡片工作台」+ 头部钮：新建 `file-plus`、展开全部 `chevrons-up-down`、折叠全部 `chevrons-down-up`、定位已选 `target`、收起/返回 `panel-left-close`。
- **导航筛选框**：按名称过滤文件夹/标签树（与主区正文搜索分工）。
- **全库统计栏**：总字数 · 文件数 · 本月净增（绿升/红降）。
- **分区树**：已选、已选文件、全库 `vault`、在读、文件、文件夹 `folder`、标签 `tag`、属性、三插件联动、工作轨迹、未完成任务 `list-todo`、最近编辑 `file-edit`、收藏、卡片盒、双链 `links`。

**主区工具栏（`.vc-cw-toolbar`）**
- 返回导航钮（单面板/移动端）；正文搜索框（带历史 `datalist`，placeholder 标注当前范围）；范围名；计数（搜索态「命中 N / 范围内 M」）；排序下拉 + 升降序钮；分组下拉；批量选择钮 `check-square`。

**卡片流（`.vc-cw-flow` → `.vc-cw-card`）**
- 分组头：`来自 <来源> · N`。
- 卡片：批量勾选框（`check-square/square`）+ `file-text` 图标 + 标题 + 更多钮 `more-horizontal` + 命中数徽标（≥3 处强调色）；摘要（惰性读正文前 3 行，搜索时替换为命中片段）；meta：时间 · 字数 · 未完成 % · 已读 · 今日读过 · 来源徽标。
- **重构模式**：主区内嵌大纲重构面板（勾选/折叠状态在切分区时保留）。

**性能与健壮性（已做得较好，保留）**
- 索引缓存：纯 UI 操作（折叠/排序/切分区）不重建全库索引；用量版本 + 120s TTL 兜底。
- 分片渲染：大库先画前几屏，滚到底续载；摘要惰性加载并缓存。
- 导航局部重绘：折叠/分区筛选只替换导航节点，卡片流与滚动位置不动。
- `ResizeObserver` 跨单面板阈值重算；滚动位置重渲染后还原。
- 可访问性：批量态 `role=checkbox` + `aria-checked`；卡片 `tabIndex`，Enter/Space 激活。

## 二、已复用的通用骨架（保留项）

| 需求 | 现状 | 评价 |
|---|---|---|
| 计数格式化 | `fmtCount`（`ui/components.ts`） | ✅ 复用 |
| 高危确认 | `confirmAction`（`ui/confirm.ts`） | ✅ 复用 |
| 线性图标 | 全量 `setIcon` Lucide：`file-plus/chevrons-up-down/chevrons-down-up/target/panel-left-close/chevron-right/chevron-down/chevron-left/more-horizontal/file-text/check-square/square/vault/folder/tag/list-todo/file-edit` 等 | ✅ 无 emoji 残留 |
| 折叠箭头 | 分区/文件夹折叠统一 `chevron-right/down` 线性图标 | ✅ 未用文本三角 |
| 响应式网格 | 卡片 `repeat(auto-fill, minmax(min(220px,100%),1fr))`，窄屏自动单列 | ✅ 符合移动端单列约束 |
| 导航适配 | 移动端导航覆盖层 + 二级页；窄栏单面板切换；无半屏留白 | ✅ 已处理 |
| 懒加载占位 | 摘要 `min-height:4.2em` 占位，不预填假数据 | ✅ 符合约束 |

## 三、残留打磨项（按优先级，仅建议，未改码）

### P1 · 通用骨架再收敛（本视图最大缺口：自写了一整套，可回挂通用件）
1. **卡片壳未走 `buildCard`**：卡片头（图标/标题/动作区）、摘要、meta、空态均为视图内自写 `.vc-cw-card`。建议回挂 `components.buildCard`，与看板/浏览器等视图共用一套卡片骨架与样式，避免后续卡片样式要逐视图改。
2. **图标钮未走通用 `iconBtn`**：导航头钮 `.vc-cw-nav-headbtn`、工具栏钮 `.vc-cw-icon-btn`、卡片更多钮 `.vc-cw-card-more` 各自实现。建议统一接 `iconBtn`（自动 `aria-label`/`title`/尺寸/禁用态），与大纲、浏览器对齐。
3. **菜单未统一 `openMoreMenu`**：卡片菜单、范围菜单直接 `new Menu()` / `buildScopeMenu`。建议回挂 `openMoreMenu` + `MoreMenuItem` 规格（分组/勾选/图标），减少两套菜单漂移。
4. **空态/统计栏可复用**：空态 `.vc-cw-empty` 可接 `buildEmptyState`；导航统计栏 `.vc-cw-nav-sum` 可评估接 `buildStats`，统一字号/等宽/配色。
5. **下拉/分段别名**：排序、分组下拉与工具栏按钮可对齐通用按钮/分段类（`.vc-seg` 归并清单），避免又长出一套控件样式。

### P2 · 实用与一致性
6. **卡片更多钮移动端可达性**：桌面靠 hover 显隐（`opacity:0`），移动端无 hover。建议窄屏/批量态下更多钮常显，或把高频动作（打开/设在读）抬到卡片主操作，避免触摸端找不到入口。
7. **meta 信息拥挤**：时间、字数、未完成 %、已读、今日读过、来源徽标在窄卡上易堆叠换行。建议按优先级保留主徽标，次要项收进 `title` 悬浮；未完成 % 与「已读/今日读过」可考虑图标+短码。
8. **数字等宽补齐**：字数、文件数、命中数、未完成 %、分组计数统一 `tabular-nums`，避免回填时行宽抖动。
9. **禁用态视觉**：搜索中排序/升降序被相关性接管，已有 `Notice` 提示；建议禁用钮同时置灰（`is-disabled` 态），让不可点状态一眼可辨。
10. **摘要占位与空态**：确认摘要读盘失败/无正文时不塌陷；空态「改为全库搜索」次按钮在窄屏不被底部安全区遮挡。

### P3 · 细节
11. **长导航层级**：15+ 分区在窄栏纵向很长，复核分区头折叠记忆与滚动定位；`revealSelection` 滚到已选区域的高亮在暗色主题下可见。
12. **徽标配色区分**：三插件联动来源徽标与本库「已读/今日读过/未完成」徽标在暗色主题下对比度与色相需区分清楚，避免同色混读。
13. **搜索历史 `datalist`**：移动端原生下拉样式与范围 placeholder 复核；回车记入历史的反馈可加轻提示。

## 四、复用对照与缺口（对应骨架清单）

- 已接入：`fmtCount`、`confirmAction`。
- 待回挂：`buildCard`、`iconBtn`、`openMoreMenu`/`MoreMenuItem`、`buildEmptyState`、`buildStats`、通用分段/按钮类。
- 待补登清单：`dropdown()`（排序/分组下拉）、`buildScopeMenu`（范围右键菜单）、`renderBatchStrip`（批量工具条）、重构面板 `RefactorOutlinePanel`。

## 五、产出对应

| 文件 | 说明 |
|---|---|
| `参考稿/01-卡片工作台-双栏浅色参考稿.png` | 主区双栏：左导航分区树 + 右卡片网格，线性图标、浅色主题 |
| `参考稿/02-卡片工作台-侧边栏窄栏形态.png` | 左侧栏窄栏单列：导航分区 + 卡片单列堆叠，窄屏互切 |
| `静态预览/卡片工作台-静态预览.html` | 离线样稿：内联线性 SVG、桌面双栏 / ≤640px 单列；占位数据，不连后端 |
| `审查记录/卡片工作台-UI只读审查报告.md` | 本文件 |

## 六、边界声明

- 本次未修改插件任何源码、样式、`manifest.json` 与数据文件。
- 参考稿/静态页为设计样稿，未接后端 items、反链、三插件联动与重构面板；落地改码需另行确认并在隔离分支回归。
