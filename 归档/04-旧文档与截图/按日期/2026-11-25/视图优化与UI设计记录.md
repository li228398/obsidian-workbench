# 视图优化与 UI 设计记录（2026-11-25）

> 覆盖更好的仓库 + 超级大纲（三插件 R1/R2/R3 真机反馈轮）。
> 目的：以后要改这些界面时，不用重新翻代码猜当初为什么这么设计。每条 = **长什么样** + **为什么** + **改哪里**。

## 一、公共导航卡（最常改）

**长什么样**：侧栏视图最上方一张独立卡，左 `☰` 切视图 / 中间留空 / 右 `⋯` 直达模态页面；高 40px、圆角 10px。

**为什么**：原来把 `☰` 塞进各视图自己的头卡里，视觉上几乎没变化；独立切换卡才是一眼能认出的导航。中间留空是因为视图名在下面内容头卡已经出现一次，再显示就重复。

**改哪里**：

| 插件 | 注入逻辑 | 样式 | 测试 |
|---|---|---|---|
| 更好的仓库 | `腾讯开发新仓库变动插件/新仓库变动插件/src/ui/side-switcher.ts` → `injectInto()` 的 `useNavCard` 分支 | 同目录 `src/styles.css` 搜 `.vc-switch-strip.vc-nav-card` | `src/__tests__/side-switcher.test.ts` |
| 超级大纲 | `obsidian 大纲/大纲重复检测/src/side-switcher.ts` 同构分支 | 同目录 `src/styles.css` 搜 `.hd-switch-strip.hd-nav-card` | 大纲测试套件 |

**关键约束（都踩过坑）**：

- 必须插在 `.view-content` **之前**；插里面会被视图 `contentEl.empty()` 一起清掉。
- 保留 `.vc-switch-strip` / `.hd-switch-strip` 旧 class，兼容诊断与旧测试契约。
- 主区有可见原生 `.view-header` 时走旧路径（进 `.view-actions`），不建导航卡。
- 下滑隐藏 / 上滑回来：捕获阶段监听 `scroll` 加 `is-head-away` 类，做**高度折叠**；不能用 `translateY`，在滚动流里会留白。
- 标签树 / 文档划线已取消自渲染特例，所有视图统一走这张卡；不要再给单个视图加 `data-vc-switcher-slot`。

## 二、文档条区分度（标签树）

**长什么样**：每条文档弱卡底、条间 6px、文件名 600 字重；开启「文档条分隔线」后改为对称 padding + 1px hairline。

**为什么**：原来只有 3px 间距且底与条同色，一眼分不出是几篇。弱卡底让每张条自带一块主题底，"这是几条"不用数。

**改哪里**：`新仓库变动插件/src/styles.css` 搜 `.vc-tag-files > .vc-tag-file`；开关 `settings.tagTreeRowSeparator` 在 `src/views/tag-tree-view.ts` 的 `renderFiles()` 挂 `.vc-tag-files-sep`。

**颜色铁律**：只用 `var(--background-primary-alt)` / `var(--interactive-hover)` / `var(--background-modifier-border)`，不写硬编码 hex（亮暗主题都跟随）。

## 三、高度链与留白

| 症状 | 真因 | 修法 / 位置 |
|---|---|---|
| 未完成笔记底部约 190px 留白 | 列表已有 `flex:1`，但父容器 `.vc-inc-root` 没有 `height:100%`，flex 没有剩余空间可分 | `styles.css` 的 `.vc-inc-root` 补 `height:100%` + flex column，末子元素 `flex:1` |
| 暂存区空卡有框没内容 / 头部工具掉第二行 | 空态 padding 18px、头部内边距 8px | `styles.css` 的 `.vc-stg-filter-empty` 收到 8px、`.vc-stg-headbody` 上下收到 4px |

**教训**：看到"下面留白"别只看列表那一行 CSS，要沿父容器逐级确认每一层都有高度。

## 四、按钮与标题

- 导航卡 `☰` 锁 24×24。移动端触摸目标会把它撑成竖条，尺寸只在 CSS 定，JS 别内联 `font-size` / `padding`。
- 导航卡中间标题留空：视图名在内容头卡已有，显示两次是重复。
- `⋯` 统一直达「模态页面」入口（更好的仓库 `FunctionMenuModal(plugin, "模态页面")`；大纲 `openLauncherMenu(..., "模态页面")`）。分区名若不存在会回落首页，真机需确认落点。

## 五、矿脉候选卡（高亮块）

**长什么样**：右上角两颗图标按钮（↗ 跳转原文 / ⧉ 复制正文），右下角一行「展开（N 字）· 跳过 · ✂️ 摘成高亮块」；跳过是中性灰文字按钮，不用任何强调色。

**为什么**：原来复制 / 跳转 / 展开 / 摘成 / 跳过散在 4 行，卡片被按钮撑高、列表可见条数少；用户明确反馈"按钮散乱、不喜欢红色按钮"。

**改哪里**：
- DOM：`腾讯开发高亮块插件/高亮块插件仓库/src/views/MineView/MineView.tsx` 候选卡 JSX（搜 `hb-mine-rowTop` / `hb-mine-foot`）；图标组件 `MineIcon` 在文件顶部，走 Obsidian `setIcon`。
- 样式：同仓库 `src/styles.css` 搜 `.hb-mine-iconbtn` / `.hb-mine-foot` / `.hb-mine-act.is-primary`。
- 空间：组头 `.hb-mine-groupHead` 46px、列表 `.hb-mine-list` gap 10px。

**约束**：Obsidian 给所有 `button` 写死 `height: var(--input-height)`，图标按钮必须用 class 特异性显式给 26px（移动端 36px）；主按钮不要 `flex:1`，否则又会撑满整行。

**2026-11-26 四项增强（`6b1459c6`）**：
- 跳过撤销：入口在状态行「最近跳过 N · 撤销」，面板内逐条 `restoreOne`，不要新造撤销链路。
- 相似块：`maxBlockSimilarity >= 0.85` 才显示 chip，颜色走 accent；**不要用 `--text-error`**（会被读成报错）。
- 本组逐条摘：串行打开 `AddBlockModal`，用户连续确认；`batchRef` 存队列，`advanceBatch` 延迟 60ms 开下一条。
- 半段摘取：必须先读选区再打开文件（打开后 `window.getSelection()` 失效），定位失败回退整段；不能传 `initialRange`，否则变成整段替换。

## 六、通用设计原则（后续新界面照此做）

1. 底与卡分离：容器是底、内容是卡，靠背景差 + 圆角分层，不靠彩色边框。
2. 层次靠字阶和字重，弱化信息用 `--text-muted`，不靠降透明度。
3. 留白优先：先调间距，再考虑加线；线用 `--background-modifier-border`。
4. 颜色只走 Obsidian 主题变量或插件既有令牌，不写外部 hex。
5. 滚动隐藏用高度折叠，不用 `translateY`（会留白）。
6. 移动端要有独立交互路径：触摸端不能只禁用桌面 hover，还得能预览 / 点选 / 展开。

## 附录：本次提交与验收

- 更好的仓库：`0eb50fb`（高度链）、`0d0cefe`（导航卡）、`b8aff20`（暂存区）、`da18872`（按钮尺寸）、`cd367f3`（强行统一 + 文档条）。
- 超级大纲：`2510971`（导航卡）、`77bb9a6`（按钮尺寸 / 视图名去重）。
- 验收卡：`生成的文档/2026-11-25/任务分发-2026-11-25.md` 第五节。
- 模块地图：`.codebuddy/memory/三插件模块索引.md`（文末变更记录有逐笔提交）。
