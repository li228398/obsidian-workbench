// M2 搬迁件的不变形测试（M3-1 起加 01）
//
// 这里钉两条纪律，都是在"没人盯着"的时候最容易破的：
//   1. 搬迁件必须与 legacy 源**逐字节一致**（只换壳子 = 一行都不改）。谁在搬迁件里就地改逻辑，这条就红。
//   2. 搬迁件不许**运行期**碰旧设置系统（./settings、settings-migrations、main）。
//      设置只有一条通路：`modules.<模块>.<key>`，走内核的 SettingsStore；搬进来就等于开了第二条。
//      M3-1 修正：01 的视图全都 `import type VaultChangelog from "../main"`，那是编译期就擦掉的类型标注，
//      不是"碰设置系统"。所以这条测试按**类型 / 真值**分开判：真值 import 一律禁，纯类型 import 放行
//      （前提是该旧仓的 ports 根里有一份只声明类型的 shim 供 tsc 解析）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, sep } from "node:path";

const PORTS = "src/modules";
const LEGACY_SRC: Record<string, string> = {
  "01": "legacy/01-更好的仓库/src",
  "02": "legacy/02-高亮块/src",
  "03": "legacy/03-超级大纲/src",
};

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** 搬迁件根目录：src/modules/<模块>/ports/<旧仓编号>/ */
function portRoots(): Array<{ legacy: string; dir: string }> {
  const roots: Array<{ legacy: string; dir: string }> = [];
  for (const mod of readdirSync(PORTS, { withFileTypes: true })) {
    if (!mod.isDirectory()) continue;
    const ports = join(PORTS, mod.name, "ports");
    if (!existsSync(ports)) continue;
    for (const legacy of readdirSync(ports, { withFileTypes: true })) {
      if (legacy.isDirectory()) roots.push({ legacy: legacy.name, dir: join(ports, legacy.name) });
    }
  }
  return roots;
}

const sha = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

// 手写 shim 白名单：这些文件在 ports 里**不是** legacy 的拷贝，而是我们替旧插件造的"只留类型"替身。
// 规矩：shim 只能是纯类型（不许真值 import、不许运行期代码），否则等于把旧设置系统搬进来了。
//   01/main.ts    —— 旧插件主类只会被 `import type` 引用，声明成接口即可（132KB 真主类不搬）
//   01/settings.ts —— **已不是 shim**：M3-8 换成手写真模块（类型 + 一小撮默认值），见下方 HANDWRITTEN
//   01/models.ts   —— 旧 models.ts 不是纯类型（还引 backends/core 的类型），整份搬会炸 TS2307，只留 FileChange
//   01/store.ts    —— **已不是 shim**：M3-7 换成真文件（有运行期 ChangelogStore 类），书架要靠它 subscribe
//   01/core/keyword-drift.ts —— **已不是 shim**：M3-18 仪表盘真用了 buildKeywordDrift，换成真文件
const SHIMS = new Set([
  "03/settings.ts",
  "01/main.ts",
  "01/models.ts",
]);

// 手写真模块白名单：既不是 legacy 的拷贝，也不满足"只许声明类型"。
// 目前只有 01/settings.ts —— 搬迁件把某个设置字段当**值**用（`?? DEFAULT_SETTINGS.incompleteNotes`），
// 纯类型 shim 编译不过，整个搬 255KB 又等于把旧设置系统带进来，只能抄那一个字段的默认值。
// 约束：不许 import 任何运行期模块（只许 import type）+ 体积上限 40KB（防它慢慢长成第二套设置系统）。
const HANDWRITTEN = new Set([
  "01/settings.ts",
  // 批二 A0-2b（docs/132）旗舰壳新写件：独立令牌层 --hb-wb-* + 运行时注入（照 02 injectEcoStyles 模式）。
  // 不是搬迁件，无 legacy 对应源；< 40KB 上限内。
  "01/views/card-skin.ts",
]);
const HANDWRITTEN_MAX_BYTES = 40 * 1024;

/**
 * 新写件白名单（2026-12-19 批量七项）：**全新业务模块**，无 legacy 对应源，
 * 不是搬迁件、也不是 shim —— 与 HANDWRITTEN 的区别：允许真值 import（复用 core/ports 内核口径，
 * 如 auto-number 的 parseName/applySeq，不自起第二套实现）。
 * 约束：不许把旧设置系统拖回来（main / settings / settings-migrations），体积 ≤ 40KB。
 */
const NEW_WRITTEN = new Set([
		// 2026-12-31 豆包工作 · 计划引用管理弹窗（手写 Obsidian Modal，无 legacy 源）
		"02/components/CitationManagerModal.ts",
		// 2026-12-31 豆包工作 · 普通段落 #计划引用 扫描（纯函数，零 Obsidian 依赖）
		"02/services/paragraphMarks.ts",
		// 2026-12-30 豆包工作 · 大河田野引用闭环：计划引用唯一判定 + 引用目标解析 + 分流档位（纯函数，不源自 legacy 搬迁）
		"02/services/citationService.ts",
		// 2026-12-27 豆包工作 · 高亮块 App v2.3 镜像库概况纯函数（全库/喜欢/大纲收藏快照汇总，可单测，零 Obsidian 依赖）
		"02/cache/librarySummary.ts",
		// 2026-12-26 豆包工作 · 文档整理卡模态（手写件：内容总结/关键词/评分/整理记录/文档名优化）
		"01/ui/note-flow-modal.ts",
		// 2026-12-27 豆包工作 · 溪流批量翻阅 + 地层时间轴共用的沉浸阅读卡（手写件，不源自 legacy 搬迁）
		"02/components/ImmersionCard.tsx",
		// 2026-12-26 豆包工作 · 频道总览数据面板 + 关注地层（手写纯函数：KPI 与 6 个月分层词云，复用知识地图标签口径）
		"01/views/channel-overview.ts",
		// 2026-12-26 豆包工作 · P2-2 星图节点渲染拆分（仅搬代码，不改行为）
		"02/views/StarMapView/StarMapNodeGlyph.tsx",
		// 2026-12-26 豆包工作 · P2-2 大纲看板属性区拆分（仅搬代码，不改行为）
		"03/outline-board-attrs.ts",
		// 2026-12-26 豆包工作 · P0-3 段落级 diff 停靠点：总览条 / 正文对比 / 历史摘要共用的纯函数
		"01/core/diff-stops.ts",
		// 2026-12-25 豆包工作 · 批量选择防误伤：插件自动生成/维护文件（收藏备份、一键成书）识别，纯函数可单测
		"01/core/bulk-protect.ts",
		// 2026-12-25 豆包工作 · 编年史去重：拦截 Obsidian 重载重放的 file.new，纯函数可单测
		"01/core/chronicle-dedupe.ts",
		// 2026-12-23 豆包工作 · P0 亮点「年度之书」新视图（手写件，不源自 legacy 搬迁）
		"01/views/annual-book-view.ts",
		"01/views/annual-book-view.css",
  // 批量七项纯逻辑层：编号重排计划 / 双链加拆幂等 / 导出清单（可单测，零 Obsidian 依赖）
  "01/ui/batch-actions.ts",
  // 批量七项执行器层：vault IO（阅读状态/优先级/日期/双链/重排/归档/导出），破坏性操作走可撤销通道
  "01/ui/batch-ops.ts",
  // 2026-12-21 · C-02 孤儿隔离区治理纯逻辑：TTL/数量/体积清理 + 摘要，零 obsidian 依赖，便于单测
  "01/backends/orphan-cleanup.ts",
  // 2026-12-24 豆包工作 · V6.B 整理台独立视图（手写件，不源自 legacy 搬迁；复用 02 OrganizeMode）
  "02/views/OrganizeDeskView/index.tsx",
  "02/views/OrganizeDeskView/OrganizeDeskShell.tsx",
  // 2027-01-01 豆包工作 · 1.1.5 整理台当前文档条（手写件，不源自 legacy 搬迁）
  "02/views/OrganizeDeskView/CurrentNoteBar.tsx",
  "02/views/OrganizeDeskView/InboxPanel.tsx",
  "02/views/OrganizeDeskView/RecentBlocksPanel.tsx",
  // 2026-12-24 豆包工作 · V6.C 写作稿件分支（手写件，不源自 legacy 搬迁）
  "02/components/writing-desk/branch/types.ts",
  "02/components/writing-desk/branch/branchModel.ts",
  "02/components/writing-desk/branch/branchStore.ts",
  "02/components/writing-desk/branch/useBranches.ts",
  "02/components/writing-desk/branch/BranchPanel.tsx",
  // 2026-12-24 豆包工作 · V5.0 写作台五层骨架（手写件：阶段纯逻辑 + 素材/问题/交付视图）
  "02/components/writing-desk/longform/stages-model.ts",
  "02/components/writing-desk/longform/StageViews.tsx",
  // 2026-12-24 豆包工作 · V5.1 Galley 连续编辑区（手写件：纯逻辑范围 / 统计 + 连续写视图）
  "02/components/writing-desk/longform/galley-model.ts",
  "02/components/writing-desk/longform/GalleyView.tsx",
  "02/components/writing-desk/longform/GalleyParts.tsx",
  "02/components/writing-desk/longform/GalleyEditor.tsx",
  "02/components/writing-desk/longform/galley-focus.ts",
  // 2026-12-24 豆包工作 · V5.1 引用管理反查（手写件：纯匹配 + 写作章节反查面板）
  "02/components/writing-desk/longform/ref-backlinks-model.ts",
  "02/components/writing-desk/longform/WritingBacklinks.tsx",
  // 2026-12-24 豆包工作 · V5.2 修订时间线 / 导出成稿 / 交付体检增强
  "02/components/writing-desk/longform/timeline-model.ts",
  "02/components/writing-desk/longform/export-model.ts",
  "02/components/writing-desk/longform/deliver-plus.ts",
  "02/components/writing-desk/longform/TimelinePanel.tsx",
  "02/components/writing-desk/longform/ExportPanel.tsx",
  // 2026-12-24 豆包工作 · 历史方案 v3 P0：编辑器左侧悬浮历史版本面板（手写件）
  "01/ui/history-panel-model.ts",
  "01/ui/history-panel.ts",
  "01/ui/history-panel.css",
  "01/ui/history-replay.ts",
  "01/ui/file-recovery-source.ts",
  "01/ui/history-vault-tab.ts",
  // 2026-12-24 豆包工作 · 大纲属性 P0：统一不相关/评分模型与写回器（手写件）
  "03/outline-attr-model.ts",
  "03/outline-attr-writer.ts",
  // 2026-12-24 豆包工作 · 大纲属性 P1：sidecar 类型/主题/状态属性（手写件）
  "03/outline-attrs.ts",
  "03/outline-attrs-store.ts",
  // 2026-12-24 豆包工作 · 复盘模态（手写件：纯逻辑 + Modal，不新增视图）
  "01/core/retro-model.ts",
  "01/ui/retro-modal.ts",
  "01/ui/retro-modal.css",
]);

// 唯一一处「值 import ../main 但实际只当类型用」的搬迁件（M3-89）。
// `ui/file-explorer-enhance.ts`（31,516B，字节一致）写的是 `import VaultChangelogPlugin from "../main";`，
// 全文只用它标注构造器参数 `constructor(private plugin: VaultChangelogPlugin)` —— TypeScript 会把
// "只出现在类型位置"的默认导入整条擦掉，esbuild 同理，运行期不会 require 那个 shim。
// 为什么不在搬迁件里改成 `import type`：改一个字节就撞「逐字节一致」那条红，而且这属于旧仓原文。
// 白名单只放这一行，后续若在同一文件里出现**真值**用法（`new VaultChangelogPlugin(...)`），这里必须回来收紧。
const MAIN_VALUE_IMPORT_TYPE_ONLY = new Set(["01/ui/file-explorer-enhance.ts"]);

// 通道 shim（M3-22 起，02 专用）：不是 legacy 的拷贝，也不是「只留类型」的纯 shim，// 而是替旧插件的 `views/index.tsx` 造的**切断 re-export 传染**的替身 —— 它必须保留 17 个
// `*_VIEW_TYPE` 常量（真值）+ `isMobile`/`registerViewType` 两个真函数，视图壳类才编译得过去。
// 因此它既不满足 SHIMS（纯类型、禁赋值），也不满足 HANDWRITTEN（禁真值 import），单独立一条规：
// 真值 import 只许来自 `obsidian`，类型 re-export 只许来自同仓 `../types`，其余一律拖业务模块 = 传染回来了。
// M3-31 加 registerCommands.ts：宿主层「命令注册」原文件 import './main'（FORBIDDEN）+ multiSelect +
// formatAudit 等写面服务，但视图侧只吃纯数据 COMMAND_CATALOG 等，故手写 shim 只留纯数据导出（零 import）。
// M3-33 曾加 WritingDeskView.tsx 桩（GrowthTrajectoryView 动态 import appendDraft）；M3-36 正式搬
// WritingDeskView 时原字节覆盖该桩，条目已移除。
const PORT_SHIMS = new Set(["02/views/index.tsx", "02/registerCommands.ts"]);

// 已收敛到 core 的搬迁件（M3-41 日志三合一 / 日期范围收编）：这些文件从「逐字节拷贝」变成
// 「薄壳指路」——原实现搬进 `src/core/log/*` 与 `src/core/util/date-range.ts`，ports 里只剩
// 兼容导出，于是三模块的调用点一行都不用改，实现也只有一份。
// 收紧条件（见下方专项测试）：必须 import `core/`，且不许再自带写盘定时器（等于没收干净）。
//   01/core/date-range.ts      —— 原件注释就写着"三插件同款，改动请同步三处"，现收编为单一来源
//   02/services/date-range.ts  —— 同上
//   01/core/log.ts             —— 保留 ErrorLogManager 类名，内部转调统一 store
//   01/ui/error-log-panel.ts   —— ErrorLogPanel 保留，实际打开 core 的唯一面板
//   02/services/diagnosticService.ts —— 采集面留在这里，存储交棒 core（diagnosticStore 已删）
//   03/error-log.ts            —— 存储最稳的一套已作为 core 底层，本文件只留兼容壳
const CONVERGED = new Set([
  "01/core/date-range.ts",
  "01/core/log.ts",
  "01/ui/error-log-panel.ts",
  "02/services/date-range.ts",
  "02/services/diagnosticService.ts",
  "03/error-log.ts",
]);

// 缓存目录搬家（M3-42 缓存收敛）：只改「这份文件写到哪」，不改任何一行业务逻辑。
// 合一前三家各自把缓存平铺在插件目录根（02 的 blocks-cache / block-store / dynamic-data /
// analytics-data / .bak，03 的收藏库 / 书库 / 任务 / 忽略名单 / 体检快照 / 修复备份），
// 与 manifest.json / main.js / styles.css / data.json 混在一起，看不出哪些可删、也没法一键清。
// 现在按模块分家到 `cache/knowledge/` 与 `cache/outline/`（日志见 CONVERGED 里的 cache/logs）。
// 收紧条件（见下方专项测试）：必须出现对应 cache 路径，且与 legacy 的行数差 ≤ 3（禁止夹带逻辑）。
const RELOCATED = new Set([
  "02/cache/bakJanitor.ts",
  "03/book-entry-ignores.ts",
  "03/bookmark-store.ts",
  "03/folder-books.ts",
  "03/health-service.ts",
  "03/meaningless-link-ignores.ts",
  "03/meaningless-links-scan.ts",
  "03/task-manager.ts",
]);

// 01 缓存根搬家（M3-44）：`.repo-dashboard/` → 插件目录 `cache/changelog/`。
// 与 M3-42 同一套收紧条件（必须指向新根 + 与 legacy 行数差 ≤3），单列一份是因为
// 这次跨了 01 与 03 两侧：01 写、03 桥读同一个 events.json / domains.json，路径口径必须同源。
// 不改任何一行业务逻辑；路径一律经 `core/paths/changelog-cache.ts` 惰性取（顶层常量早于 onload）。
const RELOCATED_M3_44 = new Set([
  "01/events.ts",
  "01/duplicate-detect.ts",
  "01/core/audit-log.ts",
  "01/core/reading-session.ts",
  "01/core/export-history-store.ts",
  "01/core/search-cache-store.ts",
  "01/ui/fragment-index.ts",
  "01/ui/block-ref-inline.ts",
  "01/ui/export-staging.ts",
  // M3-54：智能自动补全的全库词表落盘口（旧 `.repo-dashboard/vault-words.json`）。
  // 只改两行常量 + 一行 import，业务（分词/增量/序列化）一字未动。
  "01/ui/completion-suggest.ts",
  "01/views/capture-inbox-view.ts",
  "01/views/changelog-dashboard-view.ts",
  "03/domain-registry.ts",
  "03/book-entry-view.ts",
]);

// 合一适配（不是搬家，是**修合一后才暴露的失效**）：读取方仍然按旧插件 id 找目录，
// 而旧插件在合一后不再安装 —— 表现为「星标高亮块 / 收藏大纲」永远空，且不报错。
// 只在读路径上做「本插件 cache 优先 + 旧目录回退」，不改数据结构。
const ADAPTED = new Set([
  "02/cache/fileUtils.ts", // 新增 getCacheDirPath：缓存根唯一出口
  "01/core/plugin-links.ts", // 星标 / 收藏改为读本插件 cache，旧目录回退
  "01/ui/hub-overview.ts", // 待复习 analytics-data.json 同上
]);

// M3-59：只加了 `type` 关键字的两处声明修饰，零运行时语义 —— 单独一类，
// 不许混进 ADAPTED（那是"缓存路径适配"的语义，混进来会让那条断言变成假绿）。
// 下面另有一条测试专门咬死"除了 type 关键字之外必须逐字节一致"。
const TYPE_ONLY = new Set(["03/link-health-scan.ts"]);

// M3-67：因合一本就没有「插件实例」而**必须改写**的件 —— 不是搬路径、也不是读缓存适配，
// 而是把 `plugin.xxx` 换成本模块的宿主窄接口。单独一类、单独守门（见下方「改写件」测试）：
//   - 不许 import `./main`（合一里没有那个模块，真 import 会直接炸 bundle）
//   - 必须声明自己的宿主接口（证明是「显式换口子」而不是偷偷塞 any）
const REWRITTEN = new Set([
  // HighlightBlocksPlugin → MultiSelectHost；plugin.registerEvent → 导出 resetMultiSelectMark
  // 由模块壳（index.ts）注册 workspace 事件并塞进 disposers；AddBlockModal 改动态 import
  "02/multiSelect.ts",
]);

/**
 * 2026-12-13 事故补丁（允许与 legacy 有差异，但只许是运行期缺省 / 命令 id 解析）：
 *   - `01/backends/snapshot-backend.ts`：host.settings 只注入已登记字段，excludedTags/ignoreFolders/
 *     trackExtensions 运行期为 undefined 会把 shouldTrack 整条链打断（300 条 undefined.map + 基线全空）。
 *   - `01/ui/block-actions.ts`：合一后命令 id 是 `obsidian-workbench:highlight-blocks-add`，
 *     legacy 的 `findCommand('obsidian-highlight-blocks:...')` 永远查不到 → 右键「创建高亮块」恒灰。
 * 这两处都属于「装配差异」，不是业务判定改写。
 */
const PATCHED = new Set([
  "01/backends/snapshot-backend.ts",
  "01/ui/block-actions.ts",
  // 迁移 P2-1 编辑工具栏（2026-12-16）：挂载 / 渲染 / 命令执行 / 折叠等业务逻辑与 legacy 一致，
  // 仅改合一后才成立的装配点——
  //   ① overflow 撤销命令前缀 heading-duplicate-detector: → obsidian-workbench:；
  //   ② 摘除指向「尚未迁移的快速搜索命令」和「旧插件设置 tab」的两个入口（目标在合一后不存在，
  //      保留就是点了没反应的死按钮）；快速搜索 1.1.6 已迁回并补入 mustHave，设置入口随 P2-1b 排序面板迁回；
  //   ③ ToolbarCommandPicker 与 ShowProgress 字段：Picker 在 P2-1b 随自定义面板内聚到
  //      editor-toolbar-settings-ui.ts；ShowProgress 依赖尚未迁回的悬浮大纲，暂不放假开关。
  "03/editor-toolbar.ts",
  // P2-1b：旧「设置页内嵌分区」(renderEditorToolbarSettings) 改为自包含 Modal
  // (ToolbarCustomizeModal)，因合一统一设置是声明式表单、不支持拖拽命令列表；
  // 去 ShowProgress、emoji/盲文图标换 Obsidian 线性图标，命令读写口径不变（state 桶）。
  "03/editor-toolbar-settings-ui.ts",
  // 深度融合（2026-12-17）：频道内容区新增「主题总览」模式，把知识地图的领域/关键词结构降级为频道分析层。
  "01/views/channel-view.ts",
  // 深度融合（2026-12-17）：DerivedChannel 增加领域下关键词分布，供频道「主题总览」使用。
  "01/core/channel-model.ts",
  "01/views/bookshelf-view.ts",
  "01/views/task-center-view.ts",
  // 2026-12-23：重复片段视图从「缓存搬家锁」解耦（保留缓存根口径不变），开始按治理台演进：
  // 库内重复台账四指标 + 一键复制 Markdown 治理清单。
  "01/views/doc-dup-view.ts",
  // 全局中枢新增 duplicate 任务种类，首页 today-data 做类型收窄（运行期扫描不会产出 duplicate）。
  "01/ui/today-data.ts",
  // 重复大纲浏览器：文档级聚合（同文档多次只出一张文档卡 ×N，展开后看文档内位置）。
  "03/duplicate-browser-view.ts",
  // 重复标题行内标记：补当前文档级快速横幅提醒（本文档重复 / 跨文档重复 + 查看入口）。
  "03/duplicate-heading-mark.ts",
  // 深度融合（2026-12-17）：变动日历新增「使用概况」模式（原时光档案精简并入，读全插件停留与互动数据）。
  "01/views/calendar-view.ts",
  // 深度融合（2026-12-17）：停留统计白名单改为从导航表派生（覆盖三模块全部视图），off 改用 offref 兼容合一门面。
  "02/core/dwell.ts",
  // 2026-12-25：编年史重载回放自愈——file.new 按存活路径去重、载入时折叠重复并回写，
  // 防止 Obsidian 重载把历史文件反复记成新建（曾灌到 9.8 万条 / 10.8MB 拖垮回廊）。
  "01/core/chronicle.ts",
  // 2026-12-17：原独立「大纲字数统计」视图并入大纲看板——新增「全库字数概览」卡（懒取 plugin.wordIndex）。
  "03/outline-board-view.ts",
  // 2026-12-27：库内重复落盘签名升级——加入路径清单与逐文件指纹，改名/改动抵消不再命中过期缓存。
  "01/core/doc-dup-cache.ts",
  // 2026-12-27：知识块缓存模式/缓冲一致性修复——单体模式写盘不落分片、删除/改名同步单体、
  // 清待刷缓冲防复活、分片缺失单体时仍从分片恢复、legacy 分片升级清理。
  "02/cache/blockStore.ts",
  "02/cache/cacheManager.ts",
  // 2027-01-02：快速大纲搜索自 legacy 03 迁回（导入补 .ts 扩展名、去掉旧 design/kit 依赖，
  // 改走统一模态外壳 applyModalLanguage 与 --wb-* 语义令牌，业务匹配/排序口径不变）。
  "03/quick-outline-search-core.ts",
  "03/quick-outline-search.ts",
  // 2027-01-02：悬浮大纲 4 个可选回调（分组收藏/时间弹窗/规范化/字数概览）在装配根接齐，
  // 浮层菜单改为「宿主注入了才显示入口」，不再留点了提示不可用的死按钮；业务逻辑不变。
  "03/floating-toc-view.ts",
]);

/**
 * 字数口径统一（2026-12-15）：允许与 legacy 有差异，但差异**只许落在字数相关行**，
 * 且由下方专项测试用「mask 后逐字节一致」咬住（mask 掉声明的差异行/块，其余必须原样）：
 *   - `01/core/explorer-wordcount.ts` —— 扫描口径 v2：剥 frontmatter 再数 + 缓存路径换代
 *     （`.repo-dashboard/explorer-wordcount.v2.json`，旧缓存作废、全量重扫一次）；
 *   - `01/reading-status.ts` —— getNoteWordCount 优先真字数（core/util/word-count 的 registry），
 *     未扫描命中不到才走原来的估算兜底；
 *   - `01/core/explorer-stats.ts` —— formatWords 的 short 档对齐 fmtWordCount（去尾零 k/w）；
 *   - 三份 word-count-core（01 utils / 02 utils / 03 根）—— 薄壳化 re-export 到
 *     `core/util/word-count.ts`（唯一实现），由薄壳形态测试咬住（只许 re-export，不许留实现体）。
 * `01/views/changelog-dashboard-view.ts` 的局部 formatWords 同批收敛到 fmtCount，
 * 但它是 RELOCATED_M3_44 件（行数差 ≤3 的既有断言兜底），不进本集合。
 */
const WORDCOUNT_SURGERY = new Set([
  "01/core/explorer-wordcount.ts",
  "01/reading-status.ts",
  "01/core/explorer-stats.ts",
  "01/utils/word-count-core.ts",
  "02/utils/wordCountCore.ts",
  "03/word-count-core.ts",
]);

/** 手术件的允许差异区（正则文本从两边删掉后，剩余必须逐字节一致）。key 是相对 ports/<模块> 根的路径。 */
const WORDCOUNT_MASKS: Record<string, RegExp[]> = {
  // import 行换源 + 缓存路径换代 + 两处计数调用换预处理口径
  "core/explorer-wordcount.ts": [
    /^import \{ countWords \} from "\.\.\/backends\/diff";\r?\n/m,
    /^import \{ countTextWords, stripFrontmatter \} from "[^"]+";\r?\n/m,
    /\.repo-dashboard\/explorer-wordcount(\.v2)?\.json/g,
    /countWords\(content\)|countTextWords\(stripFrontmatter\(content\)\)/g,
  ],
  // import 换源 + getNoteWordCount（含说明注释）整块换真字数优先
  "reading-status.ts": [
    /^import \{ getTrueWords \} from "[^"]+";\r?\n/m,
    /\/\*\*\r?\n \* [^\n]*笔记字数[\s\S]*?^export function getNoteWordCount[\s\S]*?^\}/m,
  ],
  // import 换源 + formatWords（含说明注释）整块换 short 档委托
  "core/explorer-stats.ts": [
    /^import \{ countWords \} from "\.\.\/backends\/diff";\r?\n/m,
    /^import \{ fmtWordCount \} from "[^"]+";\r?\n/m,
    /\/\*\* 字数显示[\s\S]*?^export function formatWords[\s\S]*?^\}/m,
  ],
};

/**
 * 批二双中枢（docs/131，2026-12-14）：中枢视图按蓝图升级为旗舰档——
 *   - `01/views/home/home-view.ts`：首页挂三模块晨报（三数 + 三列叙事）。
 *   - `01/views/card-workspace-view.ts`：卡片工作台接实体卡流（四行 + 三叙事排序）。
 * 按「视图重造红线」只动壳子/装配/样式：业务函数、缓存键、数据层、命令入口不动。
 * 单独一类是为了一眼看出「这两个文件在按批次演进」，不许往 ADAPTED/PATCHED 里混。
 */
const HUB_V2 = new Set(["01/views/home/home-view.ts", "01/views/card-workspace-view.ts"]);

test("搬迁件与 legacy 源逐字节一致（只换壳子，不改业务逻辑）", () => {
  const roots = portRoots();
  assert.ok(roots.length > 0, "没有找到任何搬迁件目录");
  let checked = 0;
  for (const root of roots) {
    const base = LEGACY_SRC[root.legacy];
    assert.ok(base, `不知道 ${root.legacy} 的 legacy 源在哪，先补映射再搬`);
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      if (SHIMS.has(`${root.legacy}/${relPath}`)) continue;
      if (HANDWRITTEN.has(`${root.legacy}/${relPath}`)) continue;
      if (NEW_WRITTEN.has(`${root.legacy}/${relPath}`)) continue;
      if (PORT_SHIMS.has(`${root.legacy}/${relPath}`)) continue;
      if (CONVERGED.has(`${root.legacy}/${relPath}`)) continue;
      if (RELOCATED.has(`${root.legacy}/${relPath}`)) continue;
      if (ADAPTED.has(`${root.legacy}/${relPath}`)) continue;
      if (TYPE_ONLY.has(`${root.legacy}/${relPath}`)) continue;
      if (RELOCATED_M3_44.has(`${root.legacy}/${relPath}`)) continue;
      if (REWRITTEN.has(`${root.legacy}/${relPath}`)) continue;
      if (PATCHED.has(`${root.legacy}/${relPath}`)) continue;
      if (HUB_V2.has(`${root.legacy}/${relPath}`)) continue;
      if (WORDCOUNT_SURGERY.has(`${root.legacy}/${relPath}`)) continue;
      const source = join(base, relPath);
      assert.ok(existsSync(source), `搬迁件 ${relPath} 在 legacy 里找不到对应源（是手写的就该放进 views/，不该混进 ports/）`);
      assert.equal(sha(readFileSync(file)), sha(readFileSync(source)), `搬迁件被改动过：${relPath}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 25, `搬迁件只查到 ${checked} 个，比已搬的少，说明有文件丢了`);
});

test("只加 type 修饰的搬迁件：删掉 type 关键字后必须与 legacy 逐字节一致", () => {
  // 这条是给 TYPE_ONLY 上的锁：允许差异只有"多/少一个 type 词"。
  // 谁想在搬迁件里顺手改逻辑，删掉所有 `type ` 之后两边的哈希就对不上了。
  const strip = (s: string) => s.replace(/\btype\s+/g, "");
  let checked = 0;
  for (const root of portRoots()) {
    const base = LEGACY_SRC[root.legacy];
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const key = `${root.legacy}/${relPath}`;
      if (!TYPE_ONLY.has(key)) continue;
      const source = join(base, relPath);
      assert.ok(existsSync(source), `${key} 在 legacy 里找不到对应源`);
      assert.equal(
        sha(Buffer.from(strip(readFileSync(file, "utf8")))),
        sha(Buffer.from(strip(readFileSync(source, "utf8")))),
        `${key} 不只改了 type 修饰——有人借这个口子动了别的东西`,
      );
      checked += 1;
    }
  }
  assert.equal(checked, TYPE_ONLY.size, `TYPE_ONLY 有 ${TYPE_ONLY.size} 条，实际只查到 ${checked} 个文件`);
});

test("缓存搬家的搬迁件只许改路径（不许夹带逻辑）", () => {
  let checked = 0;
  for (const root of portRoots()) {
    const base = LEGACY_SRC[root.legacy];
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const key = `${root.legacy}/${relPath}`;
      if (!RELOCATED.has(key) && !RELOCATED_M3_44.has(key)) continue;
      assert.ok(base, `不知道 ${root.legacy} 的 legacy 源在哪`);
      const source = join(base, relPath);
      assert.ok(existsSync(source), `${key} 在 legacy 里找不到对应源`);
      const src = readFileSync(file, "utf8");
      // 有的文件直接写字面路径，有的走统一出口 getCacheDirPath() / workbenchCacheDir() / changelogCachePath() —— 都算
      assert.match(
        src,
        /cache\/(knowledge|outline|changelog)|getCacheDirPath\(|workbenchCacheDir\(|changelogCache(Path|Dir)\(/,
        `${key} 没有指向新的缓存根`,
      );
      const lines = (s: string) => s.split(/\r?\n/).length;
      const delta = Math.abs(lines(src) - lines(readFileSync(source, "utf8")));
      assert.ok(delta <= 3, `${key} 与 legacy 行数差 ${delta}（>3），搬家批次不许改逻辑`);
      checked += 1;
    }
  }
  assert.equal(
    checked,
    RELOCATED.size + RELOCATED_M3_44.size,
    `搬家白名单有 ${RELOCATED.size + RELOCATED_M3_44.size} 条，实际只查到 ${checked} 个文件`,
  );
});

test("合一适配件必须真的切到本插件缓存", () => {  let checked = 0;
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const key = `${root.legacy}/${relPath}`;
      if (!ADAPTED.has(key)) continue;
      const src = readFileSync(file, "utf8");
      assert.match(src, /cache\/(knowledge|outline)/, `${key} 没有切到本插件 cache`);
      checked += 1;
    }
  }
  assert.equal(checked, ADAPTED.size, `适配白名单有 ${ADAPTED.size} 条，实际只查到 ${checked} 个文件`);
});

test("改写件只换了宿主口子：不许 import 旧主类，也不许把类型糊成 any", () => {
  let checked = 0;
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const key = `${root.legacy}/${relPath}`;
      if (!REWRITTEN.has(key)) continue;
      const src = readFileSync(file, "utf8");
      // 合一里没有 `./main`：真 import 会把整份旧插件拖进来，bundle 顶层就崩
      assert.doesNotMatch(src, /from\s+["'][^"']*\/main["']/, `${key} 还在 import 旧插件主类`);
      // 必须显式声明自己的宿主接口（证明是换口子，不是补个 any 糊过去）
      assert.match(src, /export interface \w*Host\b/, `${key} 没有声明宿主窄接口`);
      checked += 1;
    }
  }
  assert.equal(checked, REWRITTEN.size, `改写白名单有 ${REWRITTEN.size} 条，实际只查到 ${checked} 个文件`);
});

test("已收敛的搬迁件必须真的指向 core（不许一边登记一边偷偷留一套）", () => {
  let checked = 0;
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const key = `${root.legacy}/${relPath}`;
      if (!CONVERGED.has(key)) continue;
      const src = readFileSync(file, "utf8");
      assert.match(src, /core\/(log|util)\//, `${key} 没有 import core/，收敛没做干净`);
      // 自带写盘定时器 = 又造了一套持久化，和 core 抢同一个文件
      assert.equal(
        /setTimeout\s*\(/.test(src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")),
        false,
        `${key} 里还有 setTimeout：持久化必须交给 core/log/runtime-log`,
      );
      checked += 1;
    }
  }
  assert.equal(checked, CONVERGED.size, `收敛白名单有 ${CONVERGED.size} 条，实际只查到 ${checked} 个文件`);
});

test("手写 shim 只许是纯类型（不 import 真值、不执行）", () => {
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      if (!SHIMS.has(`${root.legacy}/${relPath}`)) continue;
      const src = readFileSync(file, "utf8");
      // 只许 `import type`：编译期擦掉，不进包；`import { X }` 会把真值拖进来
      assert.equal(
        /^\s*import\s+(?!type\s)/m.test(src),
        false,
        `shim ${relPath} 里有真值 import，等于把别的模块拖进来`,
      );
      // `=` 判定要放过箭头 `=>`、比较 `==`/`<=`/`>=`，只抓真赋值；
      // 另外先剔掉注释（`//` 与 `/* */`，注释里写 "undefined = 无上一版本" 这类说明很常见）
      // 和 `type X = …` 这类**类型别名**——它的 `=` 是类型定义，不是运行期赋值。
      const body = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .replace(/^\s*(?:export\s+)?type\s+[\w$]+\s*=[^;]*;?\s*$/gm, "");
      assert.equal(/(^|[^=!<>])=(?![=>])/.test(body), false, `shim ${relPath} 里有赋值，shim 只能声明类型`);
    }
  }
  assert.ok(SHIMS.size >= 1, "shim 白名单空了");
});

test("通道 shim 只许 import obsidian 与类型，不许拖业务模块", () => {
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      if (!PORT_SHIMS.has(`${root.legacy}/${relPath}`)) continue;
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/^\s*import\s+([^;]*?)from\s+['"]([^'"]+)['"]/gm)) {
        const spec = m[2];
        if (spec === "obsidian") continue;
        assert.ok(
          m[1].includes("type"),
          `通道 shim ${relPath} 真值 import 了 ${spec} —— 它只该连 obsidian 与 ../types，别拖业务模块`,
        );
      }
      // 只许本地 `export const/function`（17 个 VIEW_TYPE 常量 + isMobile/registerViewType），
      // 不许真值 `export … from`（re-export 别的模块 = 重新聚合传染）；类型 re-export 放行。
      assert.equal(
        /^\s*export\s+(?!type\s)[^;]*?\bfrom\s/m.test(src),
        false,
        `通道 shim ${relPath} 有真值 re-export —— 它顶掉 views/index.tsx 就是为了砍 re-export 聚合`,
      );
    }
  }
  assert.ok(PORT_SHIMS.size >= 1, "通道 shim 白名单空了");
});

test("手写真模块只许抄默认值：不许 import 运行期模块，且不许长大", () => {
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      if (!HANDWRITTEN.has(`${root.legacy}/${relPath}`)) continue;
      const buf = readFileSync(file);
      const src = buf.toString("utf8");
      // 只许 `import type`：真值 import 会把别的模块拖进包，也说明它在干"设置系统"的活
      assert.equal(
        /^\s*(?:import|export)\s+(?!type\s)[^;]*?from\s/m.test(src),
        false,
        `手写件 ${relPath} 里有真值 import，它只该抄默认值`,
      );
      assert.ok(
        buf.length <= HANDWRITTEN_MAX_BYTES,
        `手写件 ${relPath} 已 ${Math.round(buf.length / 1024)}KB，超过 ${HANDWRITTEN_MAX_BYTES / 1024}KB —— 它正在长成第二套设置系统，回去搬内核的桶`,
      );
    }
  }
});

test("新写件只许复用内核口径：不许拖旧设置系统，且不许长大", () => {
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      if (!NEW_WRITTEN.has(`${root.legacy}/${relPath}`)) continue;
      const buf = readFileSync(file);
      const src = buf.toString("utf8");
      // 与 HANDWRITTEN 不同：允许真值 import（复用 parseName / setReadingStatus 等内核口径），
      // 但不许把旧设置系统拖回来。
      assert.equal(
        /from\s+["'][^"']*(settings-migrations|\/main)["']/.test(src),
        false,
        `新写件 ${relPath} 拖了旧设置系统/主类 —— 共享口径走 core/ports 内核，别接旧桶`,
      );
      assert.ok(
        buf.length <= HANDWRITTEN_MAX_BYTES,
        `新写件 ${relPath} 已 ${Math.round(buf.length / 1024)}KB，超过 ${HANDWRITTEN_MAX_BYTES / 1024}KB —— 该拆内核了`,
      );
    }
  }
});

test("搬迁件不许在运行期碰旧设置系统", () => {
  for (const root of portRoots()) {
    // settings 只有在同目录有 shim 时才放行；settings-migrations 永远禁。
    // main 更细：值 import 永远禁；`import type ... from "../main"` 只是类型标注，有 main.ts shim 就放行。
    const hasSettingsShim = existsSync(join(root.dir, "settings.ts"));
    const hasMainShim = existsSync(join(root.dir, "main.ts"));
    const banned = hasSettingsShim ? ["settings-migrations", "main"] : ["settings", "settings-migrations", "main"];
    for (const file of walk(root.dir)) {
      if (SHIMS.has(`${root.legacy}/${relative(root.dir, file).split(sep).join("/")}`)) continue;
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?[^;]*?from\s+['"](\.[^'"]*)['"]/g)) {
        const isTypeOnly = Boolean(m[1]);
        const spec = m[2];
        const tail = spec.split("/").pop() ?? "";
        // 纯类型的 main 引用：它是插件主类的类型锚点，编译后消失，只要 shim 在就放行
        if (isTypeOnly && tail === "main" && hasMainShim) continue;
        // M3-89：唯一一处「值 import 但只当类型用」的旧原文（见 MAIN_VALUE_IMPORT_TYPE_ONLY 注释）
        if (!isTypeOnly && tail === "main" && hasMainShim) {
          const rel = `${root.legacy}/${relative(root.dir, file).split(sep).join("/")}`;
          if (MAIN_VALUE_IMPORT_TYPE_ONLY.has(rel)) continue;
        }
        assert.equal(
          banned.includes(tail),
          false,
          `${relative(process.cwd(), file)} 引用了旧设置系统 ${spec}${isTypeOnly ? "（类型引用）" : "（真值引用）"}，设置只能走内核 SettingsStore`,
        );
      }
    }
  }
});

test("字数口径手术件：mask 掉声明差异后与 legacy 逐字节一致", () => {
  // WORDCOUNT_SURGERY 的锁：允许改的只有 WORDCOUNT_MASKS 里声明的行/块，
  // 其余每一个字节都必须与 legacy 原文一致——手术不许夹带别的改动。
  let checked = 0;
  for (const root of portRoots()) {
    const base = LEGACY_SRC[root.legacy];
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const key = `${root.legacy}/${relPath}`;
      if (!WORDCOUNT_SURGERY.has(key)) continue;
      const masks = WORDCOUNT_MASKS[relPath];
      if (masks) {
        // 带 mask 的手术件：删掉声明差异后必须与 legacy 逐字节一致
        const source = join(base, relPath);
        assert.ok(existsSync(source), `${key} 在 legacy 里找不到对应源`);
        const strip = (s: string) => {
          // 行尾先归一（手术行可能 LF、legacy 行是 CRLF），行尾不是语义差异
          s = s.replace(/\r\n/g, "\n");
          for (const re of masks) s = s.replace(re, "");
          return s;
        };
        assert.equal(
          sha(Buffer.from(strip(readFileSync(file, "utf8")))),
          sha(Buffer.from(strip(readFileSync(source, "utf8")))),
          `${key} 的差异超出了 WORDCOUNT_MASKS 声明的范围——手术不许夹带别的改动`,
        );
      } else {
        // 三份 word-count-core 薄壳：只许 re-export 唯一实现，不许留实现体
        const src = readFileSync(file, "utf8");
        assert.match(
          src,
          /export \{[^}]*\} from "[^"]*core\/util\/word-count\.ts";/,
          `${key} 没有指向 core/util/word-count.ts 的 re-export——薄壳不许分家`,
        );
        // 删掉注释与 re-export 块后，不允许剩下任何实现体（函数/常量/类）
        const residue = src
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/[^\n]*/g, "")
          .replace(/export \{[^}]*\} from "[^"]*";?/g, "")
          .trim();
        assert.equal(residue, "", `${key} 里残留了实现体：${JSON.stringify(residue.slice(0, 80))}`);
      }
      checked += 1;
    }
  }
  assert.equal(
    checked,
    WORDCOUNT_SURGERY.size,
    `WORDCOUNT_SURGERY 有 ${WORDCOUNT_SURGERY.size} 条，实际只查到 ${checked} 个文件`,
  );
});

