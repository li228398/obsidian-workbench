<!-- 豆包工作：全插件模块清单（由 scripts/plugin-inventory.mjs 自动生成） -->
# 全插件模块清单（注册点扫描版）

> 生成时间：2026-12-18T02:57:37.537Z · 扫描范围：`src/`（不含 `src/tests/`）
> 用途：审查不再只盯主区视图；下面每一类都应有走查项与结果记录。

## 1. 总览

| 层 | 源文件数 | 行数 |
| --- | --- | --- |
| 02 高亮块 / 知识 | 399 | 114763 |
| 01 仓库变动 / 变更 | 329 | 132901 |
| 03 超级大纲 | 97 | 41915 |
| core 底座 | 51 | 9530 |
| design 设计层 | 1 | 1702 |
| 装配根 | 1 | 1207 |
| 设置页 | 1 | 47 |

| 注册点 | 数量 |
| --- | --- |
| 导航表视图（nav.ts，用户可见入口） | 38 |
| 视图注册（views.register，含融合页签保留的旧视图） | 59 |
| 命令（addCommand / registerCommand 字面量） | 54 |
| 动态命令族 | 4 |
| 编辑器扩展注册点 | 14 |
| MarkdownPostProcessor 注册点 | 7 |
| EditorSuggest 注册点 | 3 |
| 设置注入点 | 2 |
| 事件/定时器注册点 | 197 |
| 菜单增强点 | 70 |
| 模态实例化 | 169 |
| 去重后的模态类 | 103 |

## 2. 视图注册点

导航表共 38 项（主区 23 / 左侧 6 / 右侧 9）；注册表共 59 个条目，融合页签的旧视图入口也在注册表中保留。

| 模块 | 视图 ID | 标签 | 文件:行 |
| --- | --- | --- | --- |
| 装配根 | workbench-outline-governance | 体检中心 | main.ts:374 |
| 装配根 | workbench-outline-structure | 大纲结构工作台 | main.ts:388 |
| 装配根 | workbench-changelog-advanced-search | 高级搜索 | main.ts:395 |
| 装配根 | workbench-knowledge-reverse-creation | 反向创作 | main.ts:409 |
| 01 仓库变动 / 变更 | workbench-changelog-continuous-scroll | 变动长卷 | modules/changelog/index.ts:598 |
| 01 仓库变动 / 变更 | workbench-changelog-chronicle | 编年史 | modules/changelog/index.ts:611 |
| 01 仓库变动 / 变更 | workbench-changelog-search-console | 检索台 | modules/changelog/index.ts:619 |
| 01 仓库变动 / 变更 | vault-changelog-underlines | 文档标记 | modules/changelog/index.ts:629 |
| 01 仓库变动 / 变更 | vault-changelog-sync-refs | 同步块管理 | modules/changelog/index.ts:637 |
| 01 仓库变动 / 变更 | vault-changelog-channel | 频道 | modules/changelog/index.ts:645 |
| 01 仓库变动 / 变更 | vault-changelog-task-center | 任务中枢 | modules/changelog/index.ts:654 |
| 01 仓库变动 / 变更 | vault-changelog-reading-calendar | 阅读日历 | modules/changelog/index.ts:663 |
| 01 仓库变动 / 变更 | vault-changelog-reading-profile | 阅读画像 | modules/changelog/index.ts:671 |
| 01 仓库变动 / 变更 | vault-changelog-home | 首页 | modules/changelog/index.ts:679 |
| 01 仓库变动 / 变更 | vault-changelog-bookshelf | 仓库书架 | modules/changelog/index.ts:689 |
| 01 仓库变动 / 变更 | vault-changelog-tag-tree | 标签树 | modules/changelog/index.ts:701 |
| 01 仓库变动 / 变更 | vault-changelog-property-tree | 属性树 | modules/changelog/index.ts:707 |
| 01 仓库变动 / 变更 | vault-changelog-incomplete-notes | 未完成笔记 | modules/changelog/index.ts:713 |
| 01 仓库变动 / 变更 | vault-changelog-panel | 变动面板 | modules/changelog/index.ts:722 |
| 01 仓库变动 / 变更 | vault-changelog-knowledge-map | 知识地图 | modules/changelog/index.ts:730 |
| 01 仓库变动 / 变更 | vault-changelog-explorer | 变动浏览器 | modules/changelog/index.ts:742 |
| 01 仓库变动 / 变更 | vault-changelog-calendar | 时光回廊 | modules/changelog/index.ts:754 |
| 01 仓库变动 / 变更 | vault-changelog-outline-by-date | 大纲按日期 | modules/changelog/index.ts:768 |
| 01 仓库变动 / 变更 | vault-changelog-ai-search | 高级搜索 | modules/changelog/index.ts:781 |
| 01 仓库变动 / 变更 | vault-changelog-doc-dup | 重复片段 | modules/changelog/index.ts:794 |
| 01 仓库变动 / 变更 | vault-changelog-card-workspace | 卡片工作台 | modules/changelog/index.ts:806 |
| 01 仓库变动 / 变更 | vault-changelog-staging | 增量导出 | modules/changelog/index.ts:817 |
| 01 仓库变动 / 变更 | vault-changelog-capture-inbox | 收集箱 | modules/changelog/index.ts:822 |
| 01 仓库变动 / 变更 | vault-changelog-dashboard | 仓库仪表盘 | modules/changelog/index.ts:832 |
| 02 高亮块 / 知识 | lighthouse-sidebar-view | 灯塔检索 | modules/knowledge/index.ts:355 |
| 02 高亮块 / 知识 | friend-view | 笔记管家 | modules/knowledge/index.ts:366 |
| 02 高亮块 / 知识 | stats-view | 统计视图 | modules/knowledge/index.ts:375 |
| 02 高亮块 / 知识 | star-map-view | 星图 | modules/knowledge/index.ts:384 |
| 02 高亮块 / 知识 | recycle-bin-view | 回收站 | modules/knowledge/index.ts:394 |
| 02 高亮块 / 知识 | flomo-view | 闪念 | modules/knowledge/index.ts:406 |
| 02 高亮块 / 知识 | highlight-blocks-view | 今日工作台 | modules/knowledge/index.ts:415 |
| 02 高亮块 / 知识 | highlight-blocks-sidebar-view | 高亮侧栏 | modules/knowledge/index.ts:428 |
| 02 高亮块 / 知识 | reference-manager-view | 引用视图 | modules/knowledge/index.ts:438 |
| 02 高亮块 / 知识 | memory-eco-view | 记忆森林 | modules/knowledge/index.ts:449 |
| 02 高亮块 / 知识 | growth-trajectory-view | 时光档案 | modules/knowledge/index.ts:459 |
| 02 高亮块 / 知识 | field-manor-view | 大河田野 | modules/knowledge/index.ts:468 |
| 02 高亮块 / 知识 | memoria-view | 闪念灵感 | modules/knowledge/index.ts:476 |
| 02 高亮块 / 知识 | mine-view | 矿脉 | modules/knowledge/index.ts:486 |
| 02 高亮块 / 知识 | writing-desk-view | 写作台 | modules/knowledge/index.ts:495 |
| 02 高亮块 / 知识 | browse-view | 浏览 | modules/knowledge/index.ts:505 |
| 02 高亮块 / 知识 | health-center-view | 小镇居民 | modules/knowledge/index.ts:515 |
| 03 超级大纲 | heading-word-count | 大纲字数 | modules/outline/index.ts:94 |
| 03 超级大纲 | link-health-view | 标题链接健康度 | modules/outline/index.ts:103 |
| 03 超级大纲 | author-summary-view | 作者汇总 | modules/outline/index.ts:294 |
| 03 超级大纲 | meaningless-link-view | 无意义链接体检 | modules/outline/index.ts:307 |
| 03 超级大纲 | book-entry-view | 短书籍 | modules/outline/index.ts:317 |
| 03 超级大纲 | heading-bookmarks-view | 大纲收藏 | modules/outline/index.ts:337 |
| 03 超级大纲 | link-checkup-view | 链接体检 | modules/outline/index.ts:363 |
| 03 超级大纲 | folder-outline-view | 书籍大纲 | modules/outline/index.ts:372 |
| 03 超级大纲 | workbench-outline-books-center |  | modules/outline/index.ts:389 |
| 03 超级大纲 | outline-board-view | 大纲看板 | modules/outline/index.ts:427 |
| 03 超级大纲 | outline-health-center-view | 体检中心 | modules/outline/index.ts:437 |
| 03 超级大纲 | heading-dup-browser | 重复大纲 | modules/outline/index.ts:461 |
| 03 超级大纲 | duplicate-task-board | 重复任务 | modules/outline/index.ts:467 |

## 3. 命令注册点

| 模块 | 命令 ID | 名称 | 来源 |
| --- | --- | --- | --- |
| 装配根 | open-function-menu | 功能菜单（全部视图与模态入口） | main.ts:461 |
| 装配根 | open-launcher-menu | 打开快速启动菜单（同功能菜单） | main.ts:468 |
| 装配根 | open-toolbox | 打开功能导航（大纲工具箱 · 同功能菜单） | main.ts:475 |
| 装配根 | diagnose-view-switcher | 诊断视图切换条（已开视图是否都挂上） | main.ts:481 |
| 装配根 | workbench-full-diagnostic | 全量体检（逐个打开视图，约 1 分钟） | main.ts:487 |
| 装配根 | workbench-self-check | 状态自检（模块 / 视图 / 设置区 / 事件订阅） | main.ts:493 |
| 装配根 | workbench-open-word-count | 打开：大纲看板（全库字数概览已并入） | main.ts:499 |
| 装配根 | workbench-open-continuous-scroll | 打开：变动长卷（仓库变动 · M2） | main.ts:505 |
| 装配根 | workbench-open-chronicle | 打开：编年史（知识生长史） | main.ts:511 |
| 装配根 | workbench-open-search-console | 打开：检索台（统一检索） | main.ts:517 |
| 装配根 | workbench-open-governance | 打开：体检中心（体检总览 / 重复大纲 / 回收站） | main.ts:523 |
| 装配根 | workbench-open-duplicate-outline | 打开：重复大纲（体检中心 › 重复治理） | main.ts:530 |
| 装配根 | workbench-open-advanced-search | 打开：高级搜索（仓库搜索 / 灯塔检索） | main.ts:536 |
| 装配根 | workbench-open-reverse-creation | 打开：反向创作（素材块收纳 / Diff 去重 / 产出模板） | main.ts:551 |
| 装配根 | workbench-view-nav | 视图导航（三模块 / 分组 / 全部视图） | main.ts:557 |
| 装配根 | workbench-open-log | 打开：错误与运行日志 | main.ts:564 |
| 装配根 | workbench-probe-layout | 布局自检（线框标注当前视图并记录实测值） | main.ts:572 |
| 装配根 | workbench-clear-cache | 清缓存（只清可重建索引，保留用户数据） | main.ts:587 |
| 装配根 | workbench-welcome-guide | 新手引导（快速上手与入口说明） | main.ts:594 |
| 01 仓库变动 / 变更 | mark-cross-doc-baseline | 跨文档基准：标记选中文字并扫描全库 | modules/changelog/index.ts:241 |
| 01 仓库变动 / 变更 | rescan-cross-doc-baselines | 跨文档基准：重新扫描全库 | modules/changelog/index.ts:246 |
| 01 仓库变动 / 变更 | cancel-cross-doc-scan | 跨文档基准：取消扫描 | modules/changelog/index.ts:251 |
| 01 仓库变动 / 变更 | open-linter | 更好的仓库：排版整理（空行 / 修改时间属性） | modules/changelog/index.ts:333 |
| 01 仓库变动 / 变更 | lint-current-note | 更好的仓库：排版整理当前笔记 | modules/changelog/index.ts:343 |
| 01 仓库变动 / 变更 | undo-lint | 更好的仓库：撤销上一次排版整理 | modules/changelog/index.ts:363 |
| 01 仓库变动 / 变更 | insert-outline-domain | 更好的仓库：插入大纲领域（先搜已有，再决定新建） | modules/changelog/organize-commands.ts:199 |
| 01 仓库变动 / 变更 | split-merge-note | 更好的仓库：笔记重构（按当前位置） | modules/changelog/ports/01/commands/note-refactor.ts:834 |
| 02 高亮块 / 知识 | highlight-blocks-open-view-switcher | 切换 · 主视图 | modules/knowledge/commands.ts:183 |
| 02 高亮块 / 知识 | highlight-blocks-focus-search | 采集 · 聚焦搜索 | modules/knowledge/commands.ts:218 |
| 02 高亮块 / 知识 | highlight-blocks-export-snapshot | 导出 · 离线阅读包 | modules/knowledge/commands.ts:309 |
| 02 高亮块 / 知识 | highlight-blocks-export-doc-full | 导出 · 当前全文 | modules/knowledge/commands.ts:316 |
| 02 高亮块 / 知识 | highlight-blocks-open-frontline | 复习 · 今日战线 | modules/knowledge/commands.ts:323 |
| 02 高亮块 / 知识 | highlight-blocks-open-topography | 打开 · 我的用户画像 | modules/knowledge/commands.ts:330 |
| 02 高亮块 / 知识 | highlight-blocks-open-inbox | 采集 · 收件箱 | modules/knowledge/commands.ts:338 |
| 02 高亮块 / 知识 | highlight-blocks-collect-inbox | 整理 · 未分配归入收件箱 | modules/knowledge/commands.ts:347 |
| 02 高亮块 / 知识 | highlight-blocks-open-stream-strata | 复习 · 溪流与地层 | modules/knowledge/commands.ts:354 |
| 02 高亮块 / 知识 | highlight-blocks-check-and-fix-current | 整理 · 检查并修复当前文档 | modules/knowledge/commands.ts:362 |
| 02 高亮块 / 知识 | highlight-blocks-pos-diag | 维护 · 定位诊断统计 | modules/knowledge/commands.ts:369 |
| 02 高亮块 / 知识 | highlight-blocks-migrate-tags | 整理 · 迁移旧标签到文档 | modules/knowledge/commands.ts:376 |
| 02 高亮块 / 知识 | highlight-blocks-data-maintenance | 整理 · 数据维护 | modules/knowledge/commands.ts:383 |
| 02 高亮块 / 知识 | highlight-blocks-tag-management | 整理 · 标签治理 | modules/knowledge/commands.ts:390 |
| 02 高亮块 / 知识 | highlight-blocks-clean-metadata | 维护 · 清理旧动态元数据 | modules/knowledge/commands.ts:397 |
| 02 高亮块 / 知识 | highlight-blocks-show-usage | 维护 · 使用频次 | modules/knowledge/commands.ts:404 |
| 02 高亮块 / 知识 | highlight-blocks-merge-app-usage | 整理 · 合并 App 使用记录 | modules/knowledge/commands.ts:412 |
| 02 高亮块 / 知识 | workbench-create-highlight | 创建高亮块 | modules/knowledge/index.ts:540 |
| 03 超级大纲 | ignore-heading-at-cursor | 忽略当前标题（不再标记为重复） | modules/outline/index.ts:523 |
| 03 超级大纲 | insert-reading-waypoint | 在光标下一行插入阅读路标 | modules/outline/index.ts:613 |
| 03 超级大纲 | check-current-file-duplicates | 检查当前文件的重复标题 | modules/outline/index.ts:645 |
| 03 超级大纲 | toggle-folder-book | 收藏 / 取消收藏当前文件所在文件夹（书库） | modules/outline/index.ts:671 |
| 03 超级大纲 | manage-folder-books | 管理书库（重命名 / 包含子文件夹 / 移除） | modules/outline/index.ts:699 |
| 03 超级大纲 | undo-last-action | 撤销上一次操作（忽略 / 收藏 / 重命名） | modules/outline/index.ts:708 |
| 03 超级大纲 | toggle-editor-toolbar | 编辑工具栏：收起 / 展开 | modules/outline/index.ts:767 |
| 03 超级大纲 | customize-editor-toolbar | 编辑工具栏：自定义按钮与排序 | modules/outline/index.ts:772 |
| 03 超级大纲 | toggle-floating-toc | 悬浮大纲：显示 / 隐藏 | modules/outline/index.ts:805 |

动态命令族（在循环/数组里批量注册，实际条数由运行期决定）：

| 文件:行 | 标记 |
| --- | --- |
| core/views/nav-commands.ts:14 | buildNavCommandSpecs |
| main.ts:30 | buildNavCommandSpecs |
| modules/changelog/index.ts:386 | registerCommand(command) |
| modules/outline/index.ts:264 | viewCommands |

## 4. 编辑器层（装饰 / 扩展 / 阅读模式 / 自动补全）

| 类型 | 模块 | 位置 | 内容 |
| --- | --- | --- | --- |
| 编辑器扩展 | 装配根 | main.ts:167 | registerExtension: (extension) => this.registerEditorExtension(extension as never), |
| 编辑器扩展 | 装配根 | main.ts:209 | this.registerEditorExtension(extension as never); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/block-commands.ts:144 | editor.registerExtension(buildBlockHandleExtension(host)); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/index.ts:184 | editorPort.registerExtension(docDupExtension(host as never)); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/index.ts:203 | editorPort.registerExtension(fragmentBadgeExtension(host as never)); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/index.ts:239 | editorPort.registerExtension(crossDocExtension(host as never)); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/index.ts:272 | editorPort.registerExtension(blockRefInlineExtension(host as never)); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/index.ts:273 | registerBlockRefReading(host as never); |
| 编辑器扩展 | 01 仓库变动 / 变更 | modules/changelog/index.ts:559 | editorPort.registerExtension(changeRulerExtension(ruler)); |
| 编辑器扩展 | 03 超级大纲 | modules/outline/index.ts:246 | register(bookmarkMark.createExtension()); // 收藏标题的行标记（四种笔触） |
| 编辑器扩展 | 03 超级大纲 | modules/outline/index.ts:247 | register(flashExtension); // 跳转后 1.8s 整行高亮 |
| 编辑器扩展 | 03 超级大纲 | modules/outline/index.ts:249 | register(headingCount.createExtension()); // 标题行尾 X / Y 字数小签 |
| 编辑器扩展 | 03 超级大纲 | modules/outline/index.ts:251 | register(sectionScore.createExtension()); // 章节评分档位徽标（默认关） |
| 编辑器扩展 | 03 超级大纲 | modules/outline/index.ts:253 | register(dupMark.createExtension()); // 重复标题波形/底色 |
| MarkdownPostProcessor | 装配根 | main.ts:188 | this.registerMarkdownPostProcessor(callback as never); |
| MarkdownPostProcessor | 装配根 | main.ts:322 | this.registerMarkdownPostProcessor(callback as never); |
| MarkdownPostProcessor | 01 仓库变动 / 变更 | modules/changelog/host/index.ts:151 | editor.registerMarkdownPostProcessor(callback); |
| MarkdownPostProcessor | 01 仓库变动 / 变更 | modules/changelog/ports/01/main.ts:214 | registerMarkdownPostProcessor( |
| MarkdownPostProcessor | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/block-ref-inline.ts:808 | plugin.registerMarkdownPostProcessor((el, ctx) => { |
| MarkdownPostProcessor | 02 高亮块 / 知识 | modules/knowledge/host-render.ts:498 | port.registerMarkdownPostProcessor(cb); |
| MarkdownPostProcessor | 02 高亮块 / 知识 | modules/knowledge/ports/02/components/MarkdownProcessors.ts:61 | plugin.registerMarkdownPostProcessor((element: any, context: any) => { |
| EditorSuggest | 装配根 | main.ts:192 | this.registerEditorSuggest(suggest as never); |
| EditorSuggest | 01 仓库变动 / 变更 | modules/changelog/index.ts:313 | editorPort.registerEditorSuggest(completion); |
| EditorSuggest | 01 仓库变动 / 变更 | modules/changelog/public.ts:370 | registerEditorSuggest(suggest: unknown): void; |

## 5. 原生增强 / 菜单 / 模态

- 菜单增强点 70 个：
| 模块 | 类型 | 文件:行 |
| --- | --- | --- |
| core 底座 | new Menu() | core/ui/view-switcher-bar.ts:83 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/ui/cross-doc.ts:154 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/ui/file-history-modal.ts:250 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/ui/more-menu.ts:58 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/ui/time-travel-modal.ts:201 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/bookshelf-view.ts:3022 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:1316 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:1406 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:1682 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:1782 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:1883 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:2090 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:3635 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:3676 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:4514 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:4630 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/card-workspace-view.ts:4783 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/doc-dup-view.ts:516 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/doc-dup-view.ts:865 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/doc-dup-view.ts:887 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/doc-dup-view.ts:1157 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/doc-dup-view.ts:1326 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/incomplete-notes-view.ts:1209 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/outline-by-date-view.ts:1725 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/outline-by-date-view.ts:1833 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/property-tree-view.ts:1398 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/property-tree-view.ts:1570 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/reading-calendar-view.ts:1849 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/sync-refs-view.ts:487 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/sync-refs-view.ts:511 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/sync-refs-view.ts:881 |
| 01 仓库变动 / 变更 | new Menu() | modules/changelog/ports/01/views/tag-tree-view.ts:1892 |
| 02 高亮块 / 知识 | menu-event:editor-menu | modules/knowledge/index.ts:549 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/CardMoreMenu.tsx:40 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/HighlightBlockCard.tsx:148 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/LighthouseModal.tsx:253 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/MarkdownProcessors.ts:356 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/MemoryEcoView/EcoCardRow.tsx:70 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/ShellHeader.tsx:48 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/ShellHeader.tsx:148 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/ShellHeader.tsx:195 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/ShellHeader.tsx:202 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/ShellHeader.tsx:213 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/entryGroups.ts:136 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/field-manor/panels/market.tsx:196 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/field-manor/panels/market.tsx:211 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/components/field-manor/panels/market.tsx:227 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/views/MineView/MineView.tsx:617 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/views/SidebarView/ThemeSidebarView.tsx:1101 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/views/WritingDeskView/WritingDeskView.tsx:725 |
| 02 高亮块 / 知识 | new Menu() | modules/knowledge/ports/02/views/viewSwitcher.ts:67 |
| 03 超级大纲 | new Menu() | modules/outline/bookmark-line-menu.ts:96 |
| 03 超级大纲 | new Menu() | modules/outline/dup-line-menu.ts:87 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/book-entry-view.ts:730 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/bookmark-view.ts:1442 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/bookmark-view.ts:1466 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/bookmark-view.ts:1599 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/design/kit.ts:527 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/diff-modal.ts:508 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/duplicate-browser-view.ts:318 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/duplicate-browser-view.ts:651 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/duplicate-browser-view.ts:942 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/editor-toolbar.ts:539 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/editor-toolbar.ts:588 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/floating-toc-view.ts:766 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/floating-toc-view.ts:1793 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/folder-outline-view.ts:1396 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/header-card.ts:170 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/outline-board-view.ts:714 |
| 03 超级大纲 | new Menu() | modules/outline/ports/03/task-view.ts:426 |

- 模态类 103 个（按实例化次数排序）：
| 模态 | 实例化次数 |
| --- | --- |
| ConfirmModal | 15 |
| FileHistoryModal | 14 |
| FileSuggestModal | 5 |
| AddBlockModal | 4 |
| ChangelogLogModal | 4 |
| HotColdFileModal | 4 |
| BookListModal | 3 |
| DailyReportModal | 3 |
| DayChangesModal | 3 |
| DocDupDedupeModal | 3 |
| NoteRefactorOutlineModal | 3 |
| PlanModal | 3 |
| PromptModal | 3 |
| StaleNotesModal | 3 |
| DomainFormModal | 2 |
| DuplicateFilesModal | 2 |
| ExportRecordsModal | 2 |
| FolderBookManagerModal | 2 |
| FolderNameModal | 2 |
| GroupEditModal | 2 |
| NotePickModal | 2 |
| NoteRefactorModal | 2 |
| ScopeDiffModal | 2 |
| TagCleanModal | 2 |
| ApplyPreviewModal | 1 |
| AuditLogModal | 1 |
| AuthorRecognizeHelpModal | 1 |
| AutoOrganizeModal | 1 |
| BatchReadingStatusModal | 1 |
| BatchRenameModal | 1 |
| BlockEditModal | 1 |
| BookEntryIgnoreModal | 1 |
| BookmarkAddModal | 1 |
| BulkActionModal | 1 |
| BulkPropsModal | 1 |
| CaptureRulesModal | 1 |
| CaptureTitleModal | 1 |
| ChangeLegendModal | 1 |
| ChangeListModal | 1 |
| ChannelEditModal | 1 |
| ChannelPeekModal | 1 |
| CompletionManualModal | 1 |
| CompositionPickerModal | 1 |
| CrossFileDupDeleteModal | 1 |
| DiagnosticReportModal | 1 |
| DiffModal | 1 |
| DocDupCompareModal | 1 |
| DocTimeTravelModal | 1 |
| DomainInsertModal | 1 |
| DomainPickerModal | 1 |
| DomainSummaryModal | 1 |
| DomainVariantsModal | 1 |
| ExcludePickerModal | 1 |
| ExportPreviewModal | 1 |
| ExportStagingModal | 1 |
| ExportZipPreviewModal | 1 |
| FileListModal | 1 |
| FolderBookNameModal | 1 |
| FolderChangesModal | 1 |
| FormatNormalizeModal | 1 |
| FrontmatterRepairModal | 1 |
| FullDiagnosticModal | 1 |
| FunctionMenuModal | 1 |
| GlobalMergePreviewModal | 1 |
| GroupPickModal | 1 |
| HeadingRenameModal | 1 |
| ImportantDatesModal | 1 |
| KmFileListModal | 1 |
| LinterModal | 1 |
| LogPanelModal | 1 |
| MarkEventModal | 1 |
| MergeDuplicatesModal | 1 |
| MergePreviewModal | 1 |
| MlIgnoreManagerModal | 1 |
| MonthZoomModal | 1 |
| MoveSectionModal | 1 |
| MoveToFolderModal | 1 |
| NoteGroupManagerModal | 1 |
| NoteHealthModal | 1 |
| NumberedNoteModal | 1 |
| OutlineBackfillModal | 1 |
| OutlineCaptureModal | 1 |
| OutlineCleanupModal | 1 |
| OutlineRedateModal | 1 |
| PeriodReportModal | 1 |
| ProfilePickerModal | 1 |
| PropertyIgnoreModal | 1 |
| QuickCaptureModal | 1 |
| ReadingDetailModal | 1 |
| ReorgPreviewModal | 1 |
| RestoreImpactModal | 1 |
| RoutePlanModal | 1 |
| RuleEditorModal | 1 |
| StrikeDeleteModal | 1 |
| TaskQuickAddModal | 1 |
| TextPromptModal | 1 |
| TimeTravelModal | 1 |
| TodayModal | 1 |
| ToolbarCustomizeModal | 1 |
| UsageLogModal | 1 |
| ViewNavModal | 1 |
| WeeklyTrendModal | 1 |
| WelcomeGuideModal | 1 |

## 6. 事件、设置与生命周期

| 事件名 | 出现次数 |
| --- | --- |
| rename | 24 |
| delete | 22 |
| modify | 17 |
| create | 16 |
| active-leaf-change | 15 |
| changed | 13 |
| file-open | 6 |
| editor-change | 5 |
| layout-change | 5 |
| vc:note-props-changed | 2 |
| resolved | 2 |
| editor-paste | 1 |
| deleted | 1 |
| active-file-change | 1 |
| editor-menu | 1 |
| highlight-blocks:refcounts-updated | 1 |

| 类型 | 模块 | 位置 | 内容 |
| --- | --- | --- | --- |
| 设置注入 | 装配根 | main.ts:141 | this.registry.register(coreSettingsSection()); |
| 设置注入 | 装配根 | main.ts:456 | this.addSettingTab(new WorkbenchSettingTab(this.app, this, this.registry, this.store, this.host)); |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:140 | this.registerEvent( |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:141 | this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:147 | this.registerEvent( |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:148 | this.app.workspace.on("file-open", (file) => { |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:155 | this.registerEvent( |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:156 | this.app.metadataCache.on("changed", (file) => { |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:160 | this.registerEvent( |
| 事件/定时器 | core 底座 | core/views/outline-structure-view.ts:161 | this.app.workspace.on("editor-change", () => { |
| 事件/定时器 | 装配根 | main.ts:169 | this.registerEvent( |
| 事件/定时器 | 装配根 | main.ts:170 | this.app.workspace.on("editor-change", (editor, info) => { |
| 事件/定时器 | 装配根 | main.ts:178 | this.registerEvent(this.app.workspace.on("active-leaf-change", () => callback())); |
| 事件/定时器 | 装配根 | main.ts:234 | const leafRef = this.app.workspace.on("active-leaf-change", refresh); |
| 事件/定时器 | 装配根 | main.ts:269 | const leafRef = this.app.workspace.on("active-leaf-change", syncToActive); |
| 事件/定时器 | 装配根 | main.ts:271 | const fileOpenRef = this.app.workspace.on("file-open", syncToActive); |
| 事件/定时器 | 装配根 | main.ts:325 | this.registerEvent(ref as never); |
| 事件/定时器 | 装配根 | main.ts:454 | this.registerEvent(this.app.workspace.on("layout-change", () => this.mountAllSwitcherBars())); |
| 事件/定时器 | 装配根 | main.ts:1056 | this.registerEvent( |
| 事件/定时器 | 装配根 | main.ts:1057 | this.app.vault.on("create", (file) => bus.emit({ type: "file-changed", path: pathOf(file), kind: "create" })), |
| 事件/定时器 | 装配根 | main.ts:1059 | this.registerEvent( |
| 事件/定时器 | 装配根 | main.ts:1060 | this.app.vault.on("modify", (file) => bus.emit({ type: "file-changed", path: pathOf(file), kind: "modify" })), |
| 事件/定时器 | 装配根 | main.ts:1062 | this.registerEvent( |
| 事件/定时器 | 装配根 | main.ts:1063 | this.app.vault.on("delete", (file) => bus.emit({ type: "file-changed", path: pathOf(file), kind: "delete" })), |
| 事件/定时器 | 装配根 | main.ts:1065 | this.registerEvent( |
| 事件/定时器 | 装配根 | main.ts:1066 | this.app.vault.on("rename", (file, oldPath) => |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/chronicle-view.ts:104 | this.registerEvent(this.app.vault.on("modify", () => this.scheduleRefresh())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/chronicle-view.ts:105 | this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/chronicle-view.ts:106 | this.registerEvent(this.app.vault.on("delete", () => this.scheduleRefresh())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/chronicle-view.ts:107 | this.registerEvent(this.app.vault.on("rename", () => this.scheduleRefresh())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/continuous-scroll-view.ts:211 | this.registerDomEvent(this.contentEl, "scroll", () => this.scheduleActiveUpdate(), { passive: true }); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/continuous-scroll-view.ts:212 | this.registerDomEvent(document, "keydown", (evt) => this.onWindowKeydown(evt)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/continuous-scroll-view.ts:213 | this.registerDomEvent(window, "resize", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/explorer.ts:56 | const opened = app.workspace.on("file-open", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/explorer.ts:61 | const renamed = app.vault.on("rename", (file, oldPath) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/explorer.ts:71 | const deleted = app.vault.on("delete", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/explorer.ts:79 | const modified = app.vault.on("modify", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/outline-capture.ts:71 | const created = app.vault.on("create", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/outline-capture.ts:78 | const modified = app.vault.on("modify", (file) => runtime.onFileModify(file)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/outline-capture.ts:81 | const renamed = app.vault.on("rename", (file, oldPath) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/host/outline-capture.ts:87 | const pasted = app.workspace.on("editor-paste", (evt, editor, view) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/main.ts:217 | registerEvent(eventRef: any): void; |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/file-explorer-enhance.ts:388 | const layout = app.workspace.on("layout-change", () => this.scheduleDecorate()); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/file-explorer-enhance.ts:391 | const opened = app.workspace.on("file-open", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/file-explorer-enhance.ts:395 | const changed = app.metadataCache.on("changed", () => this.scheduleRecompute()); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/file-explorer-enhance.ts:397 | const created = app.vault.on("create", () => this.scheduleRecompute()); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/file-explorer-enhance.ts:399 | const deleted = app.vault.on("delete", (f: TAbstractFile) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/ui/file-explorer-enhance.ts:404 | const renamed = app.vault.on("rename", (f: TAbstractFile, old: string) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:740 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:741 | this.app.vault.on("rename", (file, oldPath) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:750 | this.registerEvent(this.app.vault.on("delete", () => this.refreshSavedIfOpen())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:761 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:762 | this.app.workspace.on("active-leaf-change", () => refreshSearchReturn(this.plugin)), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:764 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/ai-search-view.ts:765 | this.app.workspace.on("layout-change", () => refreshSearchReturn(this.plugin)), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/bookshelf-view.ts:213 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/bookshelf-view.ts:214 | this.app.workspace.on("vc:note-props-changed" as any, () => |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/capture-inbox-view.ts:196 | this.registerEvent(this.app.vault.on("create", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/capture-inbox-view.ts:197 | this.registerEvent(this.app.vault.on("delete", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/capture-inbox-view.ts:198 | this.registerEvent(this.app.vault.on("rename", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/capture-inbox-view.ts:199 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/capture-inbox-view.ts:200 | this.app.metadataCache.on("changed", () => this.refreshDebounced()), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/card-workspace-view.ts:393 | this.registerEvent(this.app.metadataCache.on("changed", onDataChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/card-workspace-view.ts:394 | this.registerEvent(this.app.vault.on("delete", onDataChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/card-workspace-view.ts:395 | this.registerEvent(this.app.vault.on("rename", onDataChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/card-workspace-view.ts:396 | this.registerEvent(this.app.vault.on("create", onDataChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/card-workspace-view.ts:399 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/card-workspace-view.ts:400 | this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/changelog-dashboard-view.ts:260 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/changelog-dashboard-view.ts:261 | this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:213 | this.registerEvent(this.app.vault.on("modify", onChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:214 | this.registerEvent(this.app.vault.on("create", onChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:215 | this.registerEvent(this.app.vault.on("delete", onChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:216 | this.registerEvent(this.app.vault.on("rename", onChange)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:218 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:219 | this.app.workspace.on("layout-change", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/channel-view.ts:226 | this.registerDomEvent(this.contentEl, "keydown", (e) => this.onKeyDown(e)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/doc-dup-view.ts:128 | this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/doc-dup-view.ts:129 | this.registerEvent(this.app.workspace.on("editor-change", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/doc-dup-view.ts:135 | this.registerEvent(this.app.vault.on("modify", dirty)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/doc-dup-view.ts:136 | this.registerEvent(this.app.vault.on("create", dirty)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/doc-dup-view.ts:137 | this.registerEvent(this.app.vault.on("delete", dirty)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/doc-dup-view.ts:138 | this.registerEvent(this.app.vault.on("rename", dirty)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/incomplete-notes-view.ts:231 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/incomplete-notes-view.ts:232 | this.app.metadataCache.on("changed", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/incomplete-notes-view.ts:238 | this.registerEvent(this.app.vault.on("delete", () => this.scheduleFull())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/incomplete-notes-view.ts:239 | this.registerEvent(this.app.vault.on("rename", () => this.scheduleFull())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/knowledge-map-view.ts:176 | this.registerEvent(this.app.vault.on("rename", () => this.plugin.store.refresh())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/knowledge-map-view.ts:179 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/knowledge-map-view.ts:180 | this.app.metadataCache.on("changed", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/property-tree-view.ts:167 | this.registerEvent(this.app.metadataCache.on("changed", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/property-tree-view.ts:168 | this.registerEvent(this.app.vault.on("delete", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/property-tree-view.ts:169 | this.registerEvent(this.app.vault.on("rename", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:237 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:238 | this.app.workspace.on("vc:note-props-changed" as any, () => void this.reload()), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:242 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:243 | this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:248 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:249 | this.app.workspace.on("file-open", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:260 | this.registerDomEvent(document, "keydown", bump); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:261 | this.registerDomEvent(document, "mousemove", bump); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:262 | this.registerDomEvent(document, "scroll", bump, true); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:263 | this.registerDomEvent(document, "touchstart", bump); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/reading-calendar-view.ts:264 | this.registerDomEvent(document, "visibilitychange", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/staging-view.ts:256 | this.registerEvent(this.app.metadataCache.on("changed", (_f) => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/staging-view.ts:257 | this.registerEvent(this.app.vault.on("delete", () => this.fullDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/staging-view.ts:258 | this.registerEvent(this.app.vault.on("rename", () => this.fullDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/sync-refs-view.ts:181 | this.registerEvent(this.app.vault.on("modify", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/sync-refs-view.ts:182 | this.registerEvent(this.app.vault.on("rename", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/sync-refs-view.ts:183 | this.registerEvent(this.app.vault.on("delete", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/sync-refs-view.ts:184 | this.registerEvent(this.app.vault.on("create", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/sync-refs-view.ts:185 | this.registerDomEvent(this.contentEl, "keydown", (e) => this.onKeyNav(e)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:294 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:295 | this.app.vault.on("rename", () => this.plugin.store.refresh()), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:301 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:302 | this.app.metadataCache.on("changed", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:313 | this.registerEvent(this.app.metadataCache.on("resolved", inv)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:314 | this.registerEvent(this.app.metadataCache.on("deleted", inv)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:317 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/tag-tree-view.ts:318 | this.app.workspace.on("active-file-change" as any, () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/task-center-view.ts:398 | this.registerEvent(this.app.vault.on("create", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/task-center-view.ts:399 | this.registerEvent(this.app.vault.on("delete", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/task-center-view.ts:400 | this.registerEvent(this.app.vault.on("rename", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/task-center-view.ts:401 | this.registerEvent(this.app.vault.on("modify", () => this.refreshDebounced())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/task-center-view.ts:402 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/task-center-view.ts:403 | this.app.metadataCache.on("changed", () => this.refreshDebounced()), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/underline-view.ts:113 | this.registerEvent(this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/underline-view.ts:117 | this.registerEvent(this.app.workspace.on("editor-change", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/ports/01/views/underline-view.ts:119 | this.registerEvent(this.app.vault.on("modify", () => this.schedule())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/public.ts:240 | on: (name, callback, ctx) => app.vault.on(name as Parameters<typeof app.vault.on>[0], callback as never, ctx), |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:260 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:261 | this.app.vault.on("modify", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:266 | this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh())); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:267 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:268 | this.app.vault.on("delete", (file) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:273 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:274 | this.app.vault.on("rename", (file, oldPath) => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:280 | this.registerEvent( |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:281 | this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:285 | this.registerDomEvent(document, "keydown", (evt) => this.onWindowKeydown(evt)); |
| 事件/定时器 | 01 仓库变动 / 变更 | modules/changelog/search-console-view.ts:286 | this.registerDomEvent(window, "resize", () => { |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/host-render.ts:64 | registerEvent(ref: unknown): void; |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/host-render.ts:502 | if (port && ref) port.registerEvent(ref); |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/index.ts:305 | const leafRef = services.appPort.workspace.on("active-leaf-change", () => resetMultiSelectMark?.()); |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/index.ts:330 | const idleRef = services.appPort.vault.on("modify", () => { |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/index.ts:549 | const menuRef = services.appPort.workspace.on("editor-menu", (...args: unknown[]) => { |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/components/MarkdownProcessors.ts:44 | plugin.registerEvent(plugin.app.workspace.on('highlight-blocks:refcounts-updated', () => { |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/FieldManorView/FieldManorView.tsx:2558 | const evRef = app.vault.on('modify', handler) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/LighthouseSidebarView/index.tsx:35 | this.registerEvent( |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/LighthouseSidebarView/index.tsx:36 | this.app.workspace.on('active-leaf-change', (leaf) => { |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/MemoriaView/MemoriaView.tsx:238 | const e1 = app.vault.on('modify', h) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/MemoriaView/MemoriaView.tsx:239 | const e2 = app.vault.on('delete', h) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/MemoriaView/MemoriaView.tsx:240 | const e3 = app.vault.on('rename', (f: any, old: string) => { if (isMemoria(old) \|\| isMemoria(f && f.path)) trigger() }) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/SidebarView/index.tsx:113 | this.leafChangeEvent = this.plugin.app.workspace.on('active-leaf-change', () => { |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/WritingDeskView/WritingDeskView.tsx:429 | const evM = app.vault.on('modify', onModify) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/WritingDeskView/WritingDeskView.tsx:430 | const evC = app.vault.on('create', onModify) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/ports/02/views/WritingDeskView/WritingDeskView.tsx:431 | const evD = app.vault.on('delete', onModify) |
| 事件/定时器 | 02 高亮块 / 知识 | modules/knowledge/public.ts:201 | registerEvent(ref: unknown): void; |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/author-summary-view.ts:154 | this.registerEvent(this.app.vault.on("modify", (f) => invalidateAndRefresh(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/author-summary-view.ts:155 | this.registerEvent(this.app.vault.on("create", (f) => invalidateAndRefresh(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/author-summary-view.ts:156 | this.registerEvent(this.app.vault.on("delete", (f) => invalidateAndRefresh(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/author-summary-view.ts:157 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/author-summary-view.ts:158 | this.app.vault.on("rename", (f, oldPath) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/author-summary-view.ts:163 | this.registerEvent(this.app.metadataCache.on("changed", (f) => invalidateAndRefresh(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/book-entry-view.ts:144 | this.registerEvent(this.app.vault.on("modify", (f) => invalidate(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/book-entry-view.ts:145 | this.registerEvent(this.app.vault.on("create", (f) => invalidate(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/book-entry-view.ts:146 | this.registerEvent(this.app.vault.on("delete", (f) => this.countCache.delete(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/book-entry-view.ts:147 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/book-entry-view.ts:148 | this.app.vault.on("rename", (f, oldPath) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/book-entry-view.ts:153 | this.registerEvent(this.app.metadataCache.on("changed", (f) => invalidate(f.path))); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:140 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:141 | this.app.vault.on("modify", (f) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:145 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:146 | this.app.vault.on("create", (f) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:150 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:151 | this.app.vault.on("delete", (f) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:156 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/bookmark-view.ts:157 | this.app.vault.on("rename", (f, oldPath) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:982 | this.registerDomEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:992 | this.registerDomEvent(document, "keydown", (e) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2377 | bag.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2378 | this.host.app.workspace.on("layout-change", () => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2385 | bag.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2386 | this.host.app.workspace.on("editor-change", () => this.scheduleUpdate()) |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2391 | bag.registerDomEvent(root, "wheel", () => this.markUserScrolled(), { passive: true }); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2392 | bag.registerDomEvent(root, "touchmove", () => this.markUserScrolled(), { passive: true }); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/floating-toc-view.ts:2393 | bag.registerDomEvent(root, "pointerdown", () => this.markUserScrolled()); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:188 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:189 | this.app.workspace.on("file-open", (file) => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:196 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:197 | this.app.workspace.on("active-leaf-change", () => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:206 | this.registerEvent(this.app.vault.on("create", () => schedule())); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:207 | this.registerEvent(this.app.vault.on("delete", () => schedule())); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:208 | this.registerEvent( |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:209 | this.app.vault.on("rename", () => { |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/folder-outline-view.ts:216 | this.registerEvent(this.app.metadataCache.on("resolved", () => schedule())); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/outline-board-view.ts:170 | this.registerEvent(this.app.metadataCache.on("changed", () => this.schedule())); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/outline-board-view.ts:171 | this.registerEvent(this.app.vault.on("delete", () => this.schedule())); |
| 事件/定时器 | 03 超级大纲 | modules/outline/ports/03/outline-board-view.ts:172 | this.registerEvent(this.app.vault.on("rename", () => this.schedule())); |

## 7. 关键功能模块候选（按源码路径关键词生成）

| 模块 | 分类 | 文件 | 行数 |
| --- | --- | --- | --- |
| core 底座 | 数据/索引/缓存/事件 | core/cache/clear.ts | 181 |
| core 底座 | 数据/索引/缓存/事件 | core/cache/store.ts | 190 |
| core 底座 | 数据/索引/缓存/事件 | core/data/word-index.ts | 83 |
| core 底座 | 数据/索引/缓存/事件 | core/events/bus.ts | 68 |
| core 底座 | 命令/菜单/模态 | core/log/capture.ts | 187 |
| core 底座 | 数据/索引/缓存/事件 | core/migrate/changelog-cache.ts | 190 |
| core 底座 | 数据/索引/缓存/事件 | core/migrate/classify.ts | 180 |
| core 底座 | 数据/索引/缓存/事件 | core/migrate/plan.ts | 188 |
| core 底座 | 数据/索引/缓存/事件 | core/paths/changelog-cache.ts | 75 |
| core 底座 | 数据/索引/缓存/事件 | core/settings/index.ts | 17 |
| core 底座 | 数据/索引/缓存/事件 | core/settings/registry.ts | 158 |
| core 底座 | 数据/索引/缓存/事件 | core/settings/store.ts | 194 |
| core 底座 | 命令/菜单/模态 | core/ui/modal-language.ts | 58 |
| core 底座 | 命令/菜单/模态 | core/ui/welcome-guide-modal.ts | 68 |
| core 底座 | 视图实现 | core/usage/usage-overview.ts | 335 |
| core 底座 | 视图实现、数据/索引/缓存/事件 | core/views/advanced-search-center-view.ts | 203 |
| core 底座 | 视图实现 | core/views/base.ts | 65 |
| core 底座 | 命令/菜单/模态、视图实现 | core/views/function-menu-catalog.ts | 80 |
| core 底座 | 命令/菜单/模态、视图实现 | core/views/function-menu-modal.ts | 395 |
| core 底座 | 视图实现 | core/views/fusion-redirect.ts | 52 |
| core 底座 | 视图实现 | core/views/governance-center-view.ts | 318 |
| core 底座 | 命令/菜单/模态、视图实现 | core/views/nav-commands.ts | 36 |
| core 底座 | 命令/菜单/模态、视图实现 | core/views/nav-modal.ts | 403 |
| core 底座 | 视图实现 | core/views/nav-state.ts | 80 |
| core 底座 | 视图实现 | core/views/nav.ts | 258 |
| core 底座 | 视图实现 | core/views/outline-structure-ops.ts | 212 |
| core 底座 | 视图实现 | core/views/outline-structure-view.ts | 732 |
| core 底座 | 视图实现 | core/views/registrar.ts | 64 |
| core 底座 | 视图实现 | core/views/reverse-creation-view.ts | 1097 |
| core 底座 | 视图实现 | core/views/view-ids.ts | 80 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/backend-commands.ts | 415 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展、命令/菜单/模态 | modules/changelog/block-commands.ts | 154 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展、命令/菜单/模态 | modules/changelog/change-ruler-commands.ts | 191 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/chronicle-view.ts | 625 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/commands.ts | 223 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/continuous-scroll-view.ts | 1294 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构、命令/菜单/模态 | modules/changelog/curation-commands.ts | 194 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/diagnostic-commands.ts | 152 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/editor-commands.ts | 150 |
| 01 仓库变动 / 变更 | 原生增强 | modules/changelog/host/explorer.ts | 173 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/host/index.ts | 351 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/host/outline-capture.ts | 114 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/index.ts | 863 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/misc-commands.ts | 155 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/modal-commands.ts | 200 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/organize-commands.ts | 255 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/backends/snapshot-index.ts | 363 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/backends/snapshot-store.ts | 849 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/capture-inbox.ts | 471 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/capture-triage.ts | 231 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/commands/archive-cold.ts | 31 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/commands/auto-organize.ts | 1218 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/commands/bulk-props.ts | 1080 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/commands/export-batch-write.ts | 161 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展、排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/commands/linter.ts | 550 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/commands/mark-progress.ts | 385 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/commands/note-refactor-core.ts | 255 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/commands/note-refactor-outline-modal.ts | 40 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/commands/note-refactor-route.ts | 1234 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/commands/note-refactor.ts | 849 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/core/capture-baseline.ts | 176 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/core/completion.ts | 572 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/doc-dup-cache.ts | 142 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/domain-store.ts | 379 |
| 01 仓库变动 / 变更 | 原生增强 | modules/changelog/ports/01/core/explorer-day-filter.ts | 19 |
| 01 仓库变动 / 变更 | 原生增强、数据/索引/缓存/事件 | modules/changelog/ports/01/core/explorer-stats.ts | 158 |
| 01 仓库变动 / 变更 | 原生增强 | modules/changelog/ports/01/core/explorer-wordcount.ts | 98 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/export-history-store.ts | 171 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/core/format-normalize.ts | 145 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/fragment-index.ts | 173 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/hub-progress-store.ts | 72 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/hub-stats.ts | 476 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展、排版整理/笔记重构 | modules/changelog/ports/01/core/linter.ts | 488 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/lru-cache.ts | 43 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/core/normalize-transaction.ts | 147 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/core/outline-capture-history.ts | 125 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/core/outline-capture.ts | 408 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/property-index.ts | 440 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/reading-note-stats.ts | 55 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/core/refactor-routing.ts | 899 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/core/refactor-transaction.ts | 129 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-cache-store.ts | 139 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-dup.ts | 116 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-expr.ts | 215 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-feedback.ts | 298 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-filter.ts | 392 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-rank.ts | 97 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-scan.ts | 328 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/core/search-score.ts | 34 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/core/text-normalize.ts | 323 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/outline-capture-runtime.ts | 624 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/store.ts | 121 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/audit-log-modal.ts | 310 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/auto-organize-modal.ts | 605 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/batch-reading-status-modal.ts | 137 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/batch-rename-modal.ts | 163 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/block-edit-modal.ts | 144 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/block-menu.ts | 255 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/block-ref-inline.ts | 1123 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/book-list-modal.ts | 70 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/bulk-props-modal.ts | 897 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/capture-rules-modal.ts | 279 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/change-legend-modal.ts | 96 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/change-ruler-marks.ts | 192 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/change-ruler.ts | 2122 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/changelog-log-modal.ts | 353 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/completion-suggest.ts | 1370 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/cross-file-dup-delete-modal.ts | 62 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/daily-report-modal.ts | 151 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/day-changes-modal.ts | 487 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/ui/diff-view.ts | 226 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/doc-dup-compare-modal.ts | 160 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/doc-dup-decor.ts | 446 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/doc-dup-dedupe-modal.ts | 71 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/domain-insert-modal.ts | 281 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/domain-summary-modal.ts | 124 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/domain-variants-modal.ts | 275 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/duplicate-files-modal.ts | 277 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/ui/export-preview.ts | 124 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/export-range-modal.ts | 349 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/export-records-modal.ts | 235 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/export-staging-modal.ts | 585 |
| 01 仓库变动 / 变更 | 原生增强 | modules/changelog/ports/01/ui/file-explorer-enhance.ts | 716 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/file-history-modal.ts | 681 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/folder-suggest.ts | 81 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/ui/format-normalize-modal.ts | 243 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/ui/fragment-index.ts | 523 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/frontmatter-repair-modal.ts | 208 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/ui/hub-overview.ts | 868 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/important-dates-modal.ts | 146 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展、排版整理/笔记重构、命令/菜单/模态 | modules/changelog/ports/01/ui/linter-modal.ts | 240 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/mark-event-modal.ts | 95 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/merge-duplicates-modal.ts | 286 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/modal-shell.ts | 310 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/more-menu.ts | 154 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/move-section-modal.ts | 133 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/new-numbered-modal.ts | 92 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/note-group-modal.ts | 328 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/note-health-modal.ts | 518 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/numbered-note-modal.ts | 132 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/outline-capture-modal.ts | 203 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/period-report-modal.ts | 265 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/prompt-modal.ts | 67 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/property-ignore-modal.ts | 114 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/reading-detail-modal.ts | 238 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/ui/refactor-lineage.ts | 266 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/ui/refactor-outline-panel.ts | 354 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/reorg-preview-modal.ts | 67 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/rule-editor-modal.ts | 397 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/scope-diff-modal.ts | 263 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/ports/01/ui/search-return.ts | 168 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/stale-notes-modal.ts | 83 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/strike-delete-modal.ts | 42 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/tag-clean-modal.ts | 227 |
| 01 仓库变动 / 变更 | 编辑器装饰/扩展 | modules/changelog/ports/01/ui/tag-suggest.ts | 51 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/time-travel-modal.ts | 547 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/today-modal.ts | 46 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/underline-menu.ts | 174 |
| 01 仓库变动 / 变更 | 命令/菜单/模态 | modules/changelog/ports/01/ui/usage-log-modal.ts | 72 |
| 01 仓库变动 / 变更 | 排版整理/笔记重构 | modules/changelog/ports/01/utils/format.ts | 20 |
| 01 仓库变动 / 变更 | 视图实现、数据/索引/缓存/事件 | modules/changelog/ports/01/views/ai-search-view.ts | 4365 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/bookshelf-view.ts | 3643 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/calendar-view.ts | 1084 |
| 01 仓库变动 / 变更 | 命令/菜单/模态、视图实现 | modules/changelog/ports/01/views/capture-inbox-view.ts | 1665 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/card-skin.ts | 433 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/card-workspace-view.ts | 5354 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/catalog.ts | 57 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/changelog-dashboard-view.ts | 3752 |
| 01 仓库变动 / 变更 | 原生增强、视图实现 | modules/changelog/ports/01/views/changelog-explorer-view.ts | 1255 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/changelog-panel-view.ts | 796 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/channel-view.ts | 1671 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/corridor-story.ts | 205 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/doc-dup-view.ts | 1783 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/home/home-view.ts | 1403 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/incomplete-notes-view.ts | 1398 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/knowledge-map-view.ts | 1331 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/outline-by-date-view.ts | 2174 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/property-tree-view.ts | 1788 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/reading-calendar-view.ts | 2293 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/reading-profile-view.ts | 1036 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/staging-view.ts | 1933 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/sync-refs-view.ts | 958 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/tag-tree-view.ts | 2124 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/task-center-view.ts | 1202 |
| 01 仓库变动 / 变更 | 视图实现 | modules/changelog/ports/01/views/underline-view.ts | 831 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/search-console-core.ts | 599 |
| 01 仓库变动 / 变更 | 数据/索引/缓存/事件 | modules/changelog/search-console-formula.ts | 322 |
| 01 仓库变动 / 变更 | 视图实现、数据/索引/缓存/事件 | modules/changelog/search-console-view.ts | 1865 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/commands.ts | 832 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/export-modal.tsx | 55 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/index.ts | 599 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/modals/diagnostic-modal.ts | 137 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/modals/frontline-modal.tsx | 89 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/modals/inbox-modal.tsx | 216 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/modals/selfcheck-modal.ts | 122 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/modals/stream-strata-modal.tsx | 138 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/modals/topography-modal.tsx | 88 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/bakJanitor.ts | 102 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/blockStore.ts | 226 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/cacheManager.ts | 1687 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/compiledRegex.ts | 274 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/fileUtils.ts | 364 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/index.ts | 11 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/memoryCache.ts | 68 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/snapshotContract.ts | 814 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/snapshotPublisher.ts | 620 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/streamParser.ts | 430 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/cache/types.ts | 79 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/AddBlockModal.tsx | 787 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/BlockPreview.tsx | 141 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/CardMoreMenu.tsx | 71 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/ComposeArticleModal.tsx | 188 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/ComposeBookModal.tsx | 255 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/DataHealthModal.tsx | 104 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/DataMaintenanceModal.tsx | 562 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/DiffView.tsx | 94 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/ExportModal.tsx | 218 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/FunctionHubModal.tsx | 546 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/LighthouseModal.tsx | 1606 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/AchievementsPanel.tsx | 102 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/BatchReviewModal.tsx | 1036 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/CollapsibleGroup.tsx | 67 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/EcoCard.tsx | 221 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/EcoCardRow.tsx | 153 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/EcoStatusStrip.tsx | 19 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/ExploreModal.tsx | 44 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/components/MemoryEcoView/FruitStorageZone.tsx | 324 |
| 02 高亮块 / 知识 | 编辑器装饰/扩展、命令/菜单/模态、视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/InlineReviewModal.tsx | 415 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/PermafrostZone.tsx | 485 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/RangerLog.tsx | 334 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/components/MemoryEcoView/StatsModal.tsx | 164 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/TodayQueuePanel.tsx | 158 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/TodaySection.tsx | 236 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/TreeDetailDrawer.tsx | 329 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/constants.ts | 141 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/hooks/useForestData.ts | 208 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/hooks/useGlacierActions.ts | 167 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/hooks/useLeafUpdateScheduler.ts | 264 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/hooks/useReviewActions.ts | 438 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/components/MemoryEcoView/index.tsx | 2474 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/injectEcoStyles.ts | 1158 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/panels/CustomStudyPanel.tsx | 139 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/panels/DailyLimitPanel.tsx | 107 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/panels/NutrientPanel.tsx | 103 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/panels/ResourceControlPanel.tsx | 54 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/types.ts | 568 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/easyDays.ts | 42 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/ecoAdvisor.ts | 267 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/explore.ts | 225 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/freezeCountdown.ts | 20 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/fuzz.ts | 61 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/litterGroups.ts | 82 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/retention.ts | 61 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/reviewProgress.ts | 46 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/reviewQueue.ts | 230 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/MemoryEcoView/utils/reviewUndo.ts | 131 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/ModalBackdrop.tsx | 93 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/QuickCaptureModal.tsx | 121 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/RandomRoamModal.tsx | 347 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/RelatedBlocksModal.tsx | 43 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/ReplyDraftModal.tsx | 367 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/components/SearchBar.tsx | 203 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/StreamStrataModal.tsx | 555 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/TagPreview.tsx | 48 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/ThemeTemplatePickerModal.tsx | 101 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/TopographyModal.tsx | 646 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/UsageLogModal.tsx | 135 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/components/field-manor/panels/overview.tsx | 426 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/frontline/FrontlineModal.tsx | 268 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/inbox/InboxModal.tsx | 286 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/components/inbox/InboxStatsBar.tsx | 73 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/components/showRelatedBlocksModal.tsx | 64 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/core/academyStats.ts | 177 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/core/gamificationStats.ts | 60 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/core/memory/analyticsStorage.ts | 818 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/core/schemaGuards.ts | 414 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/core/storage.ts | 1137 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/core/storageKeys.ts | 17 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/hooks/useSearch.ts | 385 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/hooks/useSearchFilter.ts | 67 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/registerCommands.ts | 98 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/cacheFootprint.ts | 264 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/changeBus.ts | 95 |
| 02 高亮块 / 知识 | 排版整理/笔记重构 | modules/knowledge/ports/02/services/formatAudit.ts | 171 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/friend/friendStore.ts | 119 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/memoriaStatsService.ts | 833 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/memoriaStore.ts | 691 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/mining/index.ts | 50 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/mining/mineCache.ts | 134 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/mining/mineStore.ts | 136 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/recycleBinStore.ts | 170 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/savedSearchService.ts | 82 |
| 02 高亮块 / 知识 | 数据/索引/缓存/事件 | modules/knowledge/ports/02/services/searchService.ts | 246 |
| 02 高亮块 / 知识 | 命令/菜单/模态 | modules/knowledge/ports/02/utils/promptModal.ts | 93 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/BrowseView/FileBrowseView.tsx | 1013 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/BrowseView/index.tsx | 140 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FieldManorView/FarmDashboard.tsx | 234 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FieldManorView/FieldManorBatchBrowse.tsx | 485 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FieldManorView/FieldManorView.tsx | 4142 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FieldManorView/FlowChain.tsx | 190 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FieldManorView/fieldManorStyles.ts | 964 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/FieldManorView/index.tsx | 93 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FlomoView/FlomoView.tsx | 955 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/FlomoView/index.tsx | 168 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/FriendView/FriendView.tsx | 739 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/FriendView/index.tsx | 67 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/GrowthTrajectoryView/DwellSection.tsx | 164 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/GrowthTrajectoryView/GrowthTrajectoryRoot.tsx | 901 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/GrowthTrajectoryView/index.tsx | 87 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/GrowthTrajectoryView/yearReview.ts | 147 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/AcademyPanel.tsx | 457 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/ActivityStream.tsx | 347 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/CareReceiptToast.tsx | 57 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/ChroniclePanel.tsx | 40 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/CommunityArchivePanel.tsx | 211 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/CommunityDetailModal.tsx | 695 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/CommunityOverviewPanel.tsx | 352 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/CommunityRelationsPanel.tsx | 40 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/ConfirmDialog.tsx | 111 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/FestivalCalendar.tsx | 59 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/HelpQueuePanel.tsx | 235 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/MayorSearchModal.tsx | 157 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/MutualAidSection.tsx | 198 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/NeighborNetwork.tsx | 109 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/PlazaMapPanel.tsx | 38 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/ResidentCard.tsx | 382 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/ResidentDetailContent.tsx | 1057 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/ResidentPortraits.tsx | 117 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/RococoCard.tsx | 1128 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownArchivePanel.tsx | 212 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownChronicle.tsx | 96 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownDataPanel.tsx | 196 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownHeader.tsx | 274 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownMapSection.tsx | 102 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownTopBar.tsx | 138 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TownWeatherSection.tsx | 109 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/components/TwinResidents.tsx | 168 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/constants.ts | 26 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/fileRefs.ts | 89 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/generators.ts | 661 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/hooks/useHealthReportData.ts | 725 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/hooks/useResidentActions.ts | 277 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/index.tsx | 1533 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/messageUtils.ts | 372 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/BaseModal.tsx | 139 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/CacheValidationModal.tsx | 350 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/EventDetailModal.tsx | 35 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/ExamReportModal.tsx | 209 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/GrowthDiaryModal.tsx | 66 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/HappinessDetailModal.tsx | 133 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/ImageReportModal.tsx | 43 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/RatingStatsModal.tsx | 161 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/RescueQueueModal.tsx | 589 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/ResidentBrowseModal.tsx | 259 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/ResidentRosterModal.tsx | 317 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/SettingsModal.tsx | 139 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/TownInboxModal.tsx | 157 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/modals/TownWeatherModal.tsx | 111 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/residentUtils.ts | 21 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/types.ts | 227 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/academyInsights.ts | 239 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/activityMessages.ts | 143 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/blockChronicle.ts | 147 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/calculations.ts | 46 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/careHistory.ts | 74 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/chronicle.ts | 80 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/communityArchive.ts | 136 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/doorplate.ts | 83 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/festivals.ts | 104 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/inbox.ts | 144 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/macaron.ts | 42 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/residentClassify.ts | 77 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/residentFilters.ts | 207 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/residentMessages.ts | 456 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/residentTitles.ts | 39 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/season.ts | 50 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/tags.ts | 265 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/town.ts | 278 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/townArchive.ts | 132 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/twins.ts | 152 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HealthCenterView/HealthReportView/utils/useNow.ts | 38 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/HealthCenterView/index.tsx | 76 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/HighlightBlocksView/HighlightsView.tsx | 61 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/HighlightBlocksView/index.tsx | 215 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/LighthouseSidebarView/index.tsx | 90 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/MemoriaView/MemoriaView.tsx | 914 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/MemoriaView/index.tsx | 79 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/MemoryEcoView/index.tsx | 91 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/MineView/MineView.tsx | 1231 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/MineView/index.tsx | 73 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/RecycleBinView/RecycleBinView.tsx | 1373 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/RecycleBinView/index.tsx | 67 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/RecycleBinView/utils/cleanupPolicy.ts | 59 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/ReferenceManagerView.tsx | 895 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/DuplicateGroupsView.tsx | 85 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/EgoRow.tsx | 57 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/RefBlockListPanel.tsx | 182 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/RefDetailPanel.tsx | 326 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/RefDocDetailPanel.tsx | 128 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/RefDocListPanel.tsx | 153 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/components/RefLeftPanel.tsx | 181 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/ReferenceManagerView/index.tsx | 202 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/ReferenceManagerView/utils/referenceHeat.ts | 16 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/SidebarView/ThemeSidebarView.tsx | 1274 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/SidebarView/index.tsx | 240 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/StarMapView/StarMapCanvas.tsx | 1778 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StarMapView/index.tsx | 73 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/StarMapView/pinchView.ts | 47 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/GrowthChart.tsx | 706 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/LifecycleAnalysis.tsx | 565 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/MemoriaStats.tsx | 2026 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/index.tsx | 76 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/stats/HeatmapCard.tsx | 554 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/stats/KnowledgeEarthquakeCard.tsx | 168 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/stats/KnowledgeStrataCard.tsx | 240 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/stats/KnowledgeTideCard.tsx | 151 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/stats/PersonaCard.tsx | 176 |
| 02 高亮块 / 知识 | 命令/菜单/模态、视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/StatsView/stats/PersonaModal.tsx | 130 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/WritingDeskView/WritingDeskView.tsx | 1383 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/WritingDeskView/index.tsx | 85 |
| 02 高亮块 / 知识 | 视图实现、数据/索引/缓存/事件 | modules/knowledge/ports/02/views/index.tsx | 35 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/types.ts | 3 |
| 02 高亮块 / 知识 | 视图实现 | modules/knowledge/ports/02/views/viewSwitcher.ts | 117 |
| 03 超级大纲 | 命令/菜单/模态 | modules/outline/bookmark-line-menu.ts | 286 |
| 03 超级大纲 | 视图实现 | modules/outline/books-center-view.ts | 215 |
| 03 超级大纲 | 命令/菜单/模态 | modules/outline/dup-line-menu.ts | 180 |
| 03 超级大纲 | 视图实现 | modules/outline/heading-word-count-view.ts | 119 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/index.ts | 845 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/author-summary-view.ts | 766 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/backup-store.ts | 211 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/book-entry-view.ts | 839 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/bookmark-store.ts | 1227 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/bookmark-view.ts | 2221 |
| 03 超级大纲 | 命令/菜单/模态 | modules/outline/ports/03/confirm-modal.ts | 106 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/diff-cache.ts | 90 |
| 03 超级大纲 | 命令/菜单/模态 | modules/outline/ports/03/diff-modal.ts | 1888 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/domain-registry.ts | 80 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/duplicate-browser-view.ts | 1540 |
| 03 超级大纲 | 编辑器装饰/扩展 | modules/outline/ports/03/editor-toolbar-core.ts | 141 |
| 03 超级大纲 | 编辑器装饰/扩展 | modules/outline/ports/03/editor-toolbar-settings-ui.ts | 289 |
| 03 超级大纲 | 编辑器装饰/扩展 | modules/outline/ports/03/editor-toolbar.ts | 631 |
| 03 超级大纲 | 编辑器装饰/扩展 | modules/outline/ports/03/floating-toc-scroll.ts | 53 |
| 03 超级大纲 | 编辑器装饰/扩展、视图实现 | modules/outline/ports/03/floating-toc-view.ts | 2754 |
| 03 超级大纲 | 编辑器装饰/扩展 | modules/outline/ports/03/floating-toc.ts | 769 |
| 03 超级大纲 | 命令/菜单/模态 | modules/outline/ports/03/folder-book-manager-modal.ts | 191 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/folder-outline-view.ts | 2068 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/global-merge-preview.ts | 271 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/heading-index-codec.ts | 69 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/heading-index.ts | 2184 |
| 03 超级大纲 | 排版整理/笔记重构 | modules/outline/ports/03/heading-normalize.ts | 130 |
| 03 超级大纲 | 命令/菜单/模态 | modules/outline/ports/03/heading-rename-modal.ts | 110 |
| 03 超级大纲 | 编辑器装饰/扩展 | modules/outline/ports/03/heading-time-tag.ts | 133 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/health-center-view.ts | 796 |
| 03 超级大纲 | 数据/索引/缓存/事件 | modules/outline/ports/03/index-limits.ts | 48 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/link-checkup-view.ts | 228 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/link-health-view.ts | 740 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/meaningless-link-view.ts | 791 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/outline-board-view.ts | 1612 |
| 03 超级大纲 | 视图实现 | modules/outline/ports/03/task-view.ts | 603 |

## 8. 审查勾选口径

- 视图类：按 `views` 清单逐个过前端五维 + 后端取数/缓存/事件/端口同步。
- 编辑器层：检查装饰生命周期（刷新丢失/重现）、重复与空标题标记、阅读模式与编辑模式双通道、自动补全焦点与快捷键冲突。
- 原生增强与模态：检查右键菜单来源、弹窗样式是否污染全局、移动端触控目标与暗色对比。
- 功能模块：排版整理、块操作、笔记重构、索引/缓存/事件解绑按 `functionalModules` 清单逐个打勾。
