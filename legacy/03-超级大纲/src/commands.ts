/**
 * 全部命令的注册（v2.0.61 从 main.ts 拆出）。
 *
 * 为什么拆：main.ts 的 onload() 里光命令注册就占了 250 行，整个文件逼近 3400 行，
 * 新增一个命令要在"一大片 addCommand 里找位置"，可读性很差。命令注册本身是
 * 纯声明（id / 名称 / 回调转发），没有任何状态，完全可以独立成一个模块。
 *
 * 约定：
 * - 这里只做**声明与转发**，业务逻辑一律留在 main.ts 的方法里（命令改名/删命令时
 *   只动本文件 + 下面三条同步项）。
 * - ⚠️ **改动本文件后必跑 `npm run verify:nav`**：`scripts/verify-nav.cjs` 从
 *   **main.ts + commands.ts 两处**提取命令 id（不是只扫 main.ts），否则会把
 *   导航里的条目全部误判成死链。
 * - ⚠️ 增删命令还要同步三处：`guide-modal.ts`、`launcher-menu.ts`、`README.md` 命令表。
 */
import { Notice } from "obsidian";
import type { Editor, MarkdownView } from "obsidian";
import type HeadingDuplicatePlugin from "./main";
import { GlobalMergePreviewModal } from "./global-merge-preview";
import { GuideModal } from "./guide-modal";
import { openLauncherMenu } from "./launcher-menu";
import { importFromNativeBookmarks } from "./bookmark-import";
import { DocReplaceModal } from "./doc-replace-modal";
import { MultiFileReplaceModal } from "./multi-replace-modal";
import { AuthorNormalizeModal } from "./author-normalize-modal";
import { ErrorLogModal } from "./error-log-modal";
import { UsageLogModal } from "./usage-log-modal";
import { recordUsage } from "./usage-log";


/** 命令声明：只描述 + 转发，不含业务逻辑（与本文件既有约定一致）。 */
interface UsageCommandDef {
    id: string;
    name: string;
    callback?: () => unknown;
    editorCallback?: (editor: Editor, view: MarkdownView) => unknown;
    /** 两条命令带默认热键，包装时必须原样转发，否则用户的热键会静默失效。 */
    hotkeys?: unknown;
}

/**
 * 注册命令 + 记一次使用频次（3.0 批 0）。
 *
 * 为什么在这里包一层而不是改 45 个命令体：埋点是横切关注点，散在 45 处必然漏；
 * 且 commands.ts 的既有约定就是"只声明与转发"，包装层正好落在这个位置上。
 * recordUsage 内部吞错，命令行为不受影响（统计失败不影响用户点击）。
 */
function reg(plugin: HeadingDuplicatePlugin, def: UsageCommandDef): void {
    const wrapped: Record<string, unknown> = { id: def.id, name: def.name };
    if (def.hotkeys) wrapped.hotkeys = def.hotkeys;
    if (def.callback) {
        const raw = def.callback;
        wrapped.callback = () => {
            void recordUsage(plugin, "cmd", def.id);
            return raw();
        };
    }
    if (def.editorCallback) {
        const raw = def.editorCallback;
        wrapped.editorCallback = (editor: Editor, view: MarkdownView) => {
            void recordUsage(plugin, "cmd", def.id);
            return raw(editor, view);
        };
    }
    plugin.addCommand(wrapped as unknown as Parameters<HeadingDuplicatePlugin["addCommand"]>[0]);
}

export function registerCommands(plugin: HeadingDuplicatePlugin): void {
    reg(plugin, {
        id: "compare-heading-content",
        name: "对比大纲内容（Diff）",
        editorCallback: (editor: Editor, view: MarkdownView) => {
            plugin.compareHeadingContent(editor, view);
        },
    });

    reg(plugin, {
        id: "book-skeleton-check",
        name: "成书体检（当前笔记所在文件夹）",
        callback: () => plugin.runBookSkeleton(),
    });

    reg(plugin, {
        id: "outline-evolution",
        name: "演化史 · 当前笔记",
        callback: () => plugin.runOutlineEvolution(),
    });

    reg(plugin, {
        id: "merge-duplicate-headings",
        name: "合并重复大纲内容",
        editorCallback: (editor: Editor, view: MarkdownView) => {
            plugin.mergeHeadingContent(editor, view);
        },
    });

    reg(plugin, {
        id: "undo-last-merge",
        name: "撤销上一次合并（恢复到合并前）",
        callback: () => {
            void plugin.mergeExporter.undoLastMerge();
        },
    });

    // 全局撤销栈统一入口（3.0 序 7）：撤销最近一次被记录的操作（忽略 / 合并 / 替换 / 收藏）
    reg(plugin, {
        id: "undo-last-action",
        name: "撤销上一步操作（忽略/合并/替换/收藏）",
        callback: () => {
            void plugin.undoStack.undoLast().then((r) => {
                if (r.ok) {
                    new Notice(`已撤销：${r.entry!.label}`);
                } else if (r.reason === "empty") {
                    new Notice("没有可撤销的操作（本次启动后还没做过可撤销的改动）。");
                } else {
                    new Notice(`撤销失败：${r.entry!.label}，请重试或手动处理。`);
                }
            });
        },
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "Z" }],
    });

    reg(plugin, {
        id: "global-merge-preview",
        name: "全局合并去重预览",
        callback: () => {
            new GlobalMergePreviewModal(plugin.app, plugin.headingIndex).open();
        },
    });

    reg(plugin, {
        id: "rebuild-heading-index",
        name: "重建大纲索引",
        callback: () => {
            void plugin.rebuildIndex();
        },
    });

    reg(plugin, {
        id: "show-all-duplicates",
        name: "生成重复大纲报告",
        callback: () => {
            plugin.showAllDuplicates();
        },
    });

    reg(plugin, {
        id: "export-html-report",
        name: "导出 HTML 重复报告",
        callback: () => {
            void plugin.exportHtmlReport();
        },
    });

    reg(plugin, {
        id: "open-duplicate-browser",
        name: "打开重复大纲浏览器",
        callback: () => {
            void plugin.activateBrowserView();
        },
    });

    reg(plugin, {
        id: "open-author-summary",
        name: "打开作者汇总",
        callback: () => {
            void plugin.activateAuthorSummaryView();
        },
    });

    reg(plugin, {
        id: "open-book-entries",
        name: "打开短书籍",
        callback: () => {
            void plugin.activateBookEntryView();
        },
    });

    reg(plugin, {
        id: "normalize-author-separators",
        name: "规范化作者分隔符（：/空格 → |）",
        callback: () => {
            new AuthorNormalizeModal(plugin.app, plugin).open();
        },
    });

    reg(plugin, {
        id: "search-heading-duplicate",
        name: "搜索大纲是否重复（手动查询）",
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "F" }],
        callback: () => {
            plugin.openSearchModal();
        },
    });

    // 快速大纲搜索：打开即聚焦输入框，查的是"哪一节叫什么"，与上面的查重语义不同
    reg(plugin, {
        id: "quick-outline-search",
        name: "快速搜索大纲（全库即时）",
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "G" }],
        callback: () => {
            plugin.openQuickOutlineSearch();
        },
    });

    // 编辑工具栏：只切收起态；总开关与命令排序在设置页管理
    reg(plugin, {
        id: "toggle-editor-toolbar",
        name: "编辑工具栏：收起 / 展开",
        callback: () => {
            plugin.toggleEditorToolbar();
        },
    });

    reg(plugin, {
        id: "check-current-file-duplicates",
        name: "检查当前文件重复标题",
        callback: () => {
            void plugin.checkCurrentFileDuplicates();
        },
    });

    reg(plugin, {
        id: "ignore-heading-at-cursor",
        name: "忽略当前标题（不再标记为重复）",
        editorCallback: (editor: Editor, view: MarkdownView) => {
            plugin.ignoreAtCursor(editor, view);
        },
    });

    reg(plugin, {
        id: "open-duplicate-tasks",
        name: "打开重复标题待办清单",
        // 3.0 批 1-③：高频命令补默认热键（原来 44 条命令里只有 2 条带热键）。
        // 只在用户自己没改过时生效，撞了 Obsidian 会标红提示，不会静默失效。
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "T" }],
        callback: () => {
            plugin.openTaskModal();
        },
    });

    reg(plugin, {
        id: "open-task-board",
        name: "打开最近 7 天任务视图",
        callback: () => {
            void plugin.activateTaskBoardView();
        },
    });

    // v2.0.61：书籍大纲视图（本质是开视图，故不进模态命令区，由"视图"分组承载）
    // v2.0.62：升级为「书籍大纲」——可把文件夹收藏成一本书，从书库一键切换
    reg(plugin, {
        id: "open-folder-outline",
        name: "打开书籍大纲视图",
        // 3.0 批 1-③：默认置顶入口，配 Mod+Shift+O（O = outline）
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "O" }],
        callback: () => {
            void plugin.activateFolderOutlineView();
        },
    });

    reg(plugin, {
        id: "toggle-folder-book",
        name: "收藏/取消收藏当前文件夹为一本书",
        callback: () => {
            void plugin.toggleCurrentFolderBook();
        },
    });

    reg(plugin, {
        id: "manage-folder-books",
        name: "管理书库（重命名 / 移除）",
        callback: () => {
            plugin.openFolderBookManager();
        },
    });

    reg(plugin, {
        id: "show-doc-banner",
        name: "显示当前文档内重复提醒横幅",
        callback: () => {
            // 恢复被 × 隐藏的横幅并重新渲染（未隐藏时相当于刷新）
            plugin.docBanner?.resetDismiss();
        },
    });

    reg(plugin, {
        id: "scan-all-duplicates",
        name: "全库体检：扫描全部重复标题",
        callback: () => {
            void plugin.showDuplicateScan();
        },
    });

    reg(plugin, {
        id: "export-duplicate-report",
        name: "导出重复标题 Markdown 清单",
        callback: () => {
            void plugin.generateMarkdownReport();
        },
    });

    reg(plugin, {
        id: "toggle-heading-bookmark",
        name: "收藏/取消收藏当前大纲",
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "b" }],
        editorCallback: (editor: Editor, view: MarkdownView) => {
            void plugin.toggleHeadingBookmark(editor, view);
        },
    });

    reg(plugin, {
        id: "open-heading-bookmarks",
        name: "打开大纲收藏面板",
        callback: () => {
            void plugin.activateBookmarkView();
        },
    });

    // 阅读路标：在光标下方插入一行「时间戳 + 自己的话」（收藏面板 →「阅读路标」页可浏览）
    reg(plugin, {
        id: "insert-reading-waypoint",
        name: "插入阅读路标（时间戳 + 一句话）",
        editorCallback: (editor: Editor, view: MarkdownView) => {
            void plugin.insertReadingWaypoint(editor, view);
        },
    });

    reg(plugin, {
        id: "bookmark-checkup",
        name: "大纲收藏体检（重新定位失效/改名的收藏）",
        callback: () => {
            void plugin.bookmarkResolver?.checkup();
        },
    });

    reg(plugin, {
        id: "duplicate-self-check",
        name: "重复检测自检（诊断为什么没弹警告）",
        callback: () => {
            plugin.runDuplicateSelfCheck();
        },
    });

    reg(plugin, {
        id: "bookmark-import-native",
        name: "从 Obsidian 书签导入大纲收藏",
        callback: () => {
            void importFromNativeBookmarks(plugin);
        },
    });

    // v2.0.69：收藏 md 备份恢复（核心数据丢失时的安全网）
    reg(plugin, {
        id: "bookmark-restore-backup",
        name: "从备份恢复收藏（大纲收藏备份.md）",
        callback: () => {
            void plugin.restoreBookmarksFromBackup();
        },
    });

    // v2.0.61：大纲目录（TOC）——已有目录则整块更新（改名后点它即可刷新），没有则插入
    reg(plugin, {
        id: "insert-outline-toc",
        name: "插入/更新大纲目录（TOC）",
        editorCallback: (_editor: Editor, view: MarkdownView) => {
            void plugin.runInsertOrUpdateToc(view);
        },
    });

    reg(plugin, {
        id: "remove-outline-toc",
        name: "删除大纲目录（TOC）",
        editorCallback: (_editor: Editor, view: MarkdownView) => {
            void plugin.runRemoveToc(view);
        },
    });

    // v2.0.61：章节健康度体检（空章节 / 层级跳级 / 嵌套过深 / 分节占比失衡）
    reg(plugin, {
        id: "check-outline-health",
        name: "章节健康度体检（空章节/跳级/过深/占比失衡）",
        editorCallback: (_editor: Editor, view: MarkdownView) => {
            void plugin.runOutlineHealth(view);
        },
    });

    // 2026-12-10：两个体检已合并成一个视图（两个页签）。命令名按「同一个视图的两种检查」
    // 命名，不再像两个独立功能；id 保留原值，用户已有的快捷键/宏不受影响。
    reg(plugin, {
        id: "check-link-health",
        name: "链接体检：标题链接（[[笔记#标题]] 锚点）",
        callback: () => {
            void plugin.runLinkHealth();
        },
    });

    // 2026-11-06：无意义链接（[文字](目标) 目标无效：javascript: 死链 / 页码引用 / 空文字）
    reg(plugin, {
        id: "check-meaningless-links",
        name: "链接体检：无意义链接（死链 / 页码 / 空文字）",
        callback: () => {
            void plugin.runMeaninglessLinks();
        },
    });

    // ===== 悬浮大纲（Floating TOC，2026-10-03）=====
    reg(plugin, {
        id: "toggle-floating-toc",
        name: "显示/隐藏悬浮大纲",
        callback: () => {
            void plugin.toggleFloatingToc();
        },
    });

    reg(plugin, {
        id: "tag-heading-time",
        name: "给当前大纲打时间标记（悬浮大纲里显示）",
        editorCallback: (editor: Editor, view: MarkdownView) => {
            void plugin.tagHeadingTime(editor, view);
        },
    });

    reg(plugin, {
        id: "clean-time-tags",
        name: "清理当前文档残留的时间标记",
        callback: () => {
            void plugin.cleanTimeTags();
        },
    });

    // v2.0.61：标题规范化（清理去重后缀 / 多余空白，并可联动修复入链）
    reg(plugin, {
        id: "normalize-headings",
        name: "标题规范化（清理副本后缀/多余空白）",
        editorCallback: (_editor: Editor, view: MarkdownView) => {
            void plugin.runNormalizeHeadings(view);
        },
    });

    // v2.0.61：局部大纲导出（把光标所在章节整节抽成一篇新笔记 / 复制到剪贴板）
    reg(plugin, {
        id: "export-heading-section",
        name: "导出当前大纲章节为 Markdown",
        editorCallback: (editor: Editor, view: MarkdownView) => {
            void plugin.runExportSection(editor, view);
        },
    });

    // v2.0.61：文档内批量替换（一键 / 逐个，可排除保护 callout 等）
    reg(plugin, {
        id: "replace-in-doc",
        name: "文档内批量替换",
        callback: () => {
            const file = plugin.app.workspace.getActiveFile();
            if (!file) {
                new Notice("请先打开一个文件");
                return;
            }
            new DocReplaceModal(plugin.app, file.path, plugin.settings.replaceExclusions).open();
        },
    });

    // v2.0.62：跨文件批量替换（先干跑统计 → 逐文件勾选 → 执行，可整批撤销）
    reg(plugin, {
        id: "replace-in-files",
        name: "跨文件批量替换",
        callback: () => {
            new MultiFileReplaceModal(plugin.app, plugin.settings.replaceExclusions).open();
        },
    });

    // 2026-10-16：错误与运行日志面板（数据落盘在插件目录 error-log.json）。
    // 与另外两个插件对齐：高亮块有「查看诊断 / 错误日志」、更好的仓库有「错误与运行日志」。
    reg(plugin, {
        id: "open-error-log",
        name: "打开错误与运行日志",
        callback: () => {
            new ErrorLogModal(plugin.app).open();
        },
    });

    // 2026-11-16（3.0 批 0）：入口使用频次。自用阶段用它决定"哪个功能真有人在用"。
    // 不做设置分区（跨插件一致性约定 §一），一个只读 Modal 足够。
    reg(plugin, {
        id: "view-usage-log",
        name: "查看使用频次（近 4 周我点过哪些入口）",
        callback: () => {
            new UsageLogModal(plugin.app, plugin).open();
        },
    });

    // v2.0.59：功能导航（大纲工具箱）命令入口，建议自定义快捷键 Mod+Shift+G
    reg(plugin, {
        id: "open-toolbox",
        name: "打开超级大纲：功能导航（大纲工具箱）",
        callback: () => {
            new GuideModal(plugin.app, plugin).open();
        },
    });

    // v2.0.59：下拉「快速启动」菜单命令——明确区分侧边栏视图与模态/命令
    reg(plugin, {
        id: "open-launcher-menu",
        name: "打开快速启动菜单（视图·模态）",
        // 3.0 批 1-③：整个插件最高频的入口，配 Mod+Shift+L（L = launcher）
        hotkeys: [{ modifiers: ["Mod", "Shift"], key: "L" }],
        callback: () => {
            openLauncherMenu(plugin.app, plugin);
        },
    });
}
