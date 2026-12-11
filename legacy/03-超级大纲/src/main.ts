import {
    App,
    Plugin,
    PluginManifest,
    TFile,
    TFolder,
    MarkdownView,
    Notice,
    WorkspaceLeaf,
    Editor,
    Menu,
} from "obsidian";

import {
    HeadingDuplicateSettings,
    DEFAULT_SETTINGS,
    HeadingDuplicateSettingTab,
    IHeadingDuplicatePlugin,
    normalizeWordCountLevelFontSizes,
    normalizeTocMaxLevel,
} from "./settings";
import { normalizeMaxEntriesPerTitle } from "./index-limits";
import { resolveRelinkMode } from "./relink-mode";
import { CURRENT_SETTINGS_SCHEMA, runSettingsMigrations } from "./settings-migrations";

import { HeadingIndex } from "./heading-index";
import { describeError, getErrorLog, initErrorLog, logError, logWarn } from "./error-log";
import { recordUsage } from "./usage-log";
import { OutlineSearchModal } from "./outline-search-modal";
import { QuickOutlineIndex } from "./quick-outline-search";
import { EditorToolbarManager, type EditorToolbarHost } from "./editor-toolbar";
import { TaskManager } from "./task-manager";
import { HeadingRelinkWatcher } from "./heading-relink";
import { OutlineBoardView, OUTLINE_BOARD_VIEW_TYPE } from "./outline-board-view";
import { HealthCenterView, HEALTH_CENTER_VIEW_TYPE } from "./health-center-view";
import { DuplicateTaskModal } from "./task-modal";
import { DocumentBanner } from "./doc-banner";
import { TaskBoardView, TASK_VIEW_TYPE } from "./task-view";
import { ScanReportModal } from "./scan-report-modal";

// GlobalMergePreviewModal / GuideModal / importFromNativeBookmarks 已随命令注册
// 一并迁入 commands.ts，这里不再引用。
import { openLauncherMenu } from "./launcher-menu";
import { diagnoseSwitcher, registerSidebarViewSwitcher } from "./side-switcher";
import { probeLayout, clearProbe, isProbeActive } from "./design/layout-probe";
import { setHeaderGlobalMore } from "./header-card";
// 批次 01（2026-12-07）：底部安全区变量（--hd-safe-bottom）运行时注入
import { installHdSafeArea } from "./hd-safe";
// v2.0.61：全部命令注册已拆到 commands.ts（onload 里原本有 250 行 addCommand）
import { registerCommands } from "./commands";
// v2.0.50：编辑器内高亮引擎已移入 src/_archive/duplicate-highlighter.archive.ts 作为技术储备，
// 不再引用。下方 NoopHighlighter 保留相同方法签名，使所有原调用点无需改动。
import { WordCountView, WORD_COUNT_VIEW_TYPE } from "./word-count-view";
import { DiffEngine, DiffResult } from "./diff-engine";
import { DiffModal, DiffTarget } from "./diff-modal";
import { MergeExporter } from "./merge-exporter";
import { DuplicateBrowserView, DUP_BROWSER_VIEW_TYPE } from "./duplicate-browser-view";
import { BookmarkView, BOOKMARK_VIEW_TYPE, promptText } from "./bookmark-view";
import { BookmarkMarker } from "./bookmark-marker";
import { BookmarkEditorMark } from "./bookmark-editor-mark";
import { BookmarkFolderPicker, BookmarkAddModal } from "./bookmark-folder-picker";
import { BookmarkResolver } from "./bookmark-resolver";
import { flashExtension } from "./flash-highlight";
import { HeadingCountMark } from "./heading-count-mark";
import { DuplicateHeadingMark } from "./duplicate-heading-mark";
import { flashHighlight } from "./flash-highlight";
import { FloatingTocManager, type FloatingTocHost } from "./floating-toc-view";
import { HeadingTimeTagService } from "./heading-time-tag";
import { buildWaypointLine, insertLineAfter } from "./reading-waypoint";

import { PasteConfirmModal, PasteHit } from "./paste-confirm-modal";
import { buildCrossDuplicateNoticePlan, type CrossDupNoticeItem } from "./cross-dup-notice";
import { UndoStack, type UndoKind } from "./undo-stack";
import { HeadingInfo, IgnoredHeading, SerializedIndex } from "./types";
import { normalize, cleanTitle, sortRelatedPreferred, normalizeReadState, normalizeProgress, nextReadState, READ_STATES, READ_STATE_ICON, READ_STATE_LABEL, NOTICE_MS, ProgressNotice } from "./utils";
import type { ReadState } from "./utils";
import { HeadingRenameModal } from "./heading-rename-modal";
import { CacheManager } from "./cache-manager";
import { insertOrUpdateToc, removeToc } from "./outline-toc";
import { openOutlineHealthReport } from "./outline-health-modal";
import { openBookSkeletonReport } from "./book-skeleton-modal";
import { openEvolutionReport } from "./evolution-modal";
import { FolderOutlineView, FOLDER_OUTLINE_VIEW_TYPE } from "./folder-outline-view";
import { FolderBookStore } from "./folder-books";
import { AuthorFavoriteStore } from "./author-favorites";
import { FolderBookManagerModal } from "./folder-book-manager-modal";
import { LinkHealthView, LINK_HEALTH_VIEW_TYPE } from "./link-health-view";
import { rewriteLinksToHeading } from "./link-health-scan";
// 2026-11-06：无意义链接（死链 / 页码引用 / 空文字链接）体检 + 批量修复 + 整批撤销
import { MeaninglessLinkView, MEANINGLESS_LINK_VIEW_TYPE } from "./meaningless-link-view";
// 2026-12-02（B9-1）：两个体检并入口并列表 —— 一个「链接体检」视图两个页签，扫描器不动
import { LinkCheckupView, LINK_CHECKUP_VIEW_TYPE } from "./link-checkup-view";
import { AuthorSummaryView, AUTHOR_VIEW_TYPE } from "./author-summary-view";
// 2026-11-08：书籍条目（条目级书籍视图，与「书籍大纲」的文件级书库是两回事）
import { BookEntryView, BOOK_ENTRY_VIEW_TYPE } from "./book-entry-view";
import { BookEntryIgnoreStore } from "./book-entry-ignores";
import { SectionIrrelevantStore, buildSectionKeyAtCursor } from "./section-irrelevant";
import { sectionKey } from "./section-score";
import { stripScoreMark, withScoreMark } from "./section-score-markup";
import { withFileWriteLock } from "./file-lock";
import { SectionScoreMark } from "./section-score-mark";
import { HeadingNormalizeModal, collectNormalizeItems } from "./heading-normalize-modal";
import type { NormalizeRuleId } from "./heading-normalize";
import {
    SectionExportModal,
    findEnclosingHeadingIndex,
} from "./section-export-modal";
import type { SectionHeading } from "./section-export";
import {
    BookmarkStore,
    HeadingBookmark,
    buildAncestorChain,
    buildContentFingerprint,
    computeOccurrence,
} from "./bookmark-store";
import { parseBackupMarkdown } from "./backup-md";
import { swallow } from './swallow'

/**
 * v2.0.50 起编辑器内高亮引擎被废弃（移入 src/_archive/ 作为技术储备）。
 * 这里保留一个「无操作」占位对象，提供与原 DuplicateHighlighter 相同的方法签名，
 * 让原 13 处调用点（invalidate / updateSettings / destroy / currentFilePath=）
 * 无需改动即可编译；实际不再向 CodeMirror 注册任何装饰，编辑器内不再高亮。
 *
 * 若未来恢复编辑器内高亮：把 _archive 里的文件移回 src/，将本类替换为真实实现即可。
 */
interface EditorHighlighterLike {
    currentFilePath: string;
    invalidate(): void;
    updateSettings(settings: any): void;
    createViewPlugin(): any;
    destroy(): void;
}
class NoopHighlighter implements EditorHighlighterLike {
    currentFilePath = "";
    invalidate(): void { /* no-op: 编辑器内高亮已废弃 */ }
    updateSettings(_settings: any): void { /* no-op */ }
    createViewPlugin(): any { return []; }
    destroy(): void { /* no-op */ }
}

/**
 * 全部侧栏 / 标签页视图类型（2026-11-15 OD-16）。
 *
 * ⚠️ 这是「视图清单」的唯一来源：`onunload` 按它逐个清理，`activateViewByType` 按它保证可打开。
 * 旧写法是 onunload 里手写 5 个 detachLeavesOfType —— 后来加到 10 个视图时漏了 5 个，
 * 禁用/更新插件后「作者汇总 / 书籍条目 / 大纲看板 / 链接健康 / 无意义链接」的标签页残留空白。
 * 新增视图只需在这里加一行（`scripts/verify-nav.cjs` 会核对它与 registerView 是否一致）。
 */
const ALL_VIEW_TYPES: string[] = [
    WORD_COUNT_VIEW_TYPE,
    DUP_BROWSER_VIEW_TYPE,
    TASK_VIEW_TYPE,
    BOOKMARK_VIEW_TYPE,
    FOLDER_OUTLINE_VIEW_TYPE,
    LINK_HEALTH_VIEW_TYPE,
    MEANINGLESS_LINK_VIEW_TYPE,
    LINK_CHECKUP_VIEW_TYPE,
    AUTHOR_VIEW_TYPE,
    BOOK_ENTRY_VIEW_TYPE,
    OUTLINE_BOARD_VIEW_TYPE,
    HEALTH_CENTER_VIEW_TYPE,
];

export default class HeadingDuplicatePlugin extends Plugin implements IHeadingDuplicatePlugin {
    /** 2026-11-19：视图工厂统一打自有标记，DOM 扫描兜底用（延迟实例化视图的 data-type 是 undefined）。 */
    private registerOwnedView(type: string, make: (leaf: WorkspaceLeaf) => any): void {
        this.registerView(type, (leaf) => {
            const view = make(leaf);
            (view as any)?.containerEl?.classList?.add("hd-owned-view");
            (view as any)?.containerEl?.setAttribute("data-hd-view-type", type);
            return view;
        });
    }
    settings: HeadingDuplicateSettings;
    /**
     * 本库 data.json 当前所处的**设置结构版本**（3.0 序4，2026-11-17）。
     * 由 `loadSettings()` 里的版本化迁移写入；只前进不回退，`>= CURRENT_SETTINGS_SCHEMA`
     * 说明数据已是最新结构。持久化在 data.json 的 `schemaVersion` 键里，**不属于设置项**。
     */
    settingsDataVersion = 0;
    headingIndex: HeadingIndex;
    /** 快速大纲搜索：独立于查重口径的内存索引（含 H4~H6 与短标题），首次打开时构建。 */
    private quickOutlineIndex: QuickOutlineIndex | null = null;
    /** 编辑工具栏：只挂 Markdown 笔记页，插件视图不显示。 */
    private editorToolbar: EditorToolbarManager | null = null;
    /** v2.0.50 起为 NoopHighlighter（编辑器内高亮已废弃，仅保留占位接口） */
    highlighter: EditorHighlighterLike;
    mergeExporter: MergeExporter;
    /**
     * 全局撤销栈（3.0 序 7）：包装四类写操作（合并/忽略/替换/收藏）各自的撤销动作，
     * 只做统一入口与顺序管理，不重造写逻辑。纯逻辑见 undo-stack.ts。
     */
    readonly undoStack = new UndoStack();
    private statusBarItem: HTMLElement | null = null;
    private taskStatusBarItem: HTMLElement | null = null;
    private rebuildDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private similarSettingsTimer: ReturnType<typeof setTimeout> | null = null;
    private cacheSaveTimer: ReturnType<typeof setTimeout> | null = null;
    /** 全量重建的并发合并（2026-10-23：移动端启动时 resolved 连发 → Notice 堆满屏） */
    private rebuildInFlight: Promise<void> | null = null;
    /** 上一次全量重建的起始时间：自动触发在此间隔内重复投递直接丢弃 */
    private lastRebuildAt = 0;
    /** 索引重建进度（单例：无论触发多少次，屏幕上永远只有一条） */
    private readonly indexProgress = new ProgressNotice(
        "正在重建大纲索引…",
        (msg, timeout) => new Notice(msg, timeout)
    );
    /** 自动重建的最小间隔（ms），见 rebuildIndex 注释 */
    private static readonly AUTO_REBUILD_MIN_GAP_MS = 5000;
    private cacheManager: CacheManager;
    /** 待处理任务管理器（公开：文档横幅组件需要访问） */
    taskManager: TaskManager;
    /** 标题改名 → 询问是否同步更新全库锚点链接（v2.0.76） */
    private headingRelink: HeadingRelinkWatcher | null = null;
    /** 文档内常驻提醒横幅（v2.0.53）：待处理任务 + 同文档重复标题 */
    /** v2.0.61：改为 public —— 命令注册已拆到 commands.ts，需要访问它。 */
    docBanner: DocumentBanner | null = null;
    /** 大纲收藏（v2.0.57+）：独立数据文件 heading-bookmarks.json，与 settings/缓存解耦 */
    bookmarkStore: BookmarkStore;
    /** 书库（v2.0.62）：把文件夹当一本书收藏，独立数据文件 folder-books.json */
    folderBookStore: FolderBookStore;
    /** 作者收藏（作者汇总视图用，独立于 data.json 落盘） */
    authorFavorites: AuthorFavoriteStore;
    /** 书籍条目的忽略清单（独立文件 book-entry-ignores.json，键 = 文件 + 行号） */
    bookEntryIgnores: BookEntryIgnoreStore;
    /** 文档内收藏标记（P2）：阅读视图标题上的星标按钮 */
    private bookmarkMarker: BookmarkMarker | null = null;
    /** 文档内收藏标记（P2 增强）：实时预览/源码视图的下滑虚线或星标（CodeMirror 行装饰） */
    private bookmarkEditorMark: BookmarkEditorMark | null = null;
    /** 编辑器内章节字数（v2026.10.06）：标题行末尾的行内小签，纯本插件实现（行装饰） */
    private headingCountMark: HeadingCountMark | null = null;
    /** 02 章节评分 §八 MVP：章节级「不相关」清单 + 档位徽标 */
    sectionIrrelevant: SectionIrrelevantStore | null = null;
    /**
     * 悬浮大纲面板用的评分入口。
     *
     * 评分**写进标题行尾**（`（★5）`），不存任何 JSON：跟着笔记走，
     * 插件不可用 / 换设备 / 数据目录被删都不会让评分丢失；
     * 读取侧统一用 `stripScoreMark` 剥离，所以不影响重复检测与导出。
     *
     * 「不相关」仍存独立 JSON（它只是「不计入文档分」的开关，丢了不影响内容）。
     */
    readonly sectionReview = {
        setScore: async (
            filePath: string,
            line: number,
            expectedTitle: string,
            score: number | "exclude" | null
        ): Promise<boolean> => {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) return false;
            const want = stripScoreMark(expectedTitle).replace(/^\s*#{1,6}\s*/, "").trim();
            // 缺陷审查 03-3：原来是「cachedRead 整篇 → 改一行 → vault.modify 整篇写回」，
            // 读与写之间用户继续输入的内容会被整篇覆盖。改用 vault.process：
            // 由 Obsidian 串行化"读最新 → 交给回调 → 写回"，回调里拿到的一定是当前磁盘内容。
            // 同时配合 withFileWriteLock，避免与本插件其它写文件路径互相踩。
            let wrote = false;
            try {
                await withFileWriteLock(file.path, () =>
                    this.app.vault.process(file, (data) => {
                        const lines = data.split("\n");
                        // 行号可能因上方增删而漂移：先认同行号，再全篇找唯一同名标题
                        const idx = this.locateScoredHeadingLine(lines, line, want);
                        if (idx < 0) return data;
                        const next = withScoreMark(lines[idx], score);
                        if (next === lines[idx]) return data;
                        lines[idx] = next;
                        wrote = true;
                        return lines.join("\n");
                    })
                );
            } catch (e) {
                console.error("[HDD] 写入章节评分失败:", e);
                return false;
            }
            if (!wrote) return false;
            // 写入即反馈：标题行尾的（★N）随文档变更立刻重画，不弹提示、不改文档结构
            this.headingCountMark?.refresh();
            return true;
        },
        isIrrelevant: (p: string, t: string, n: number) =>
            this.sectionIrrelevant?.has(sectionKey(p, t, n)) ?? false,
        toggleIrrelevant: (p: string, t: string, n: number) => {
            this.sectionIrrelevant?.toggle(sectionKey(p, t, n));
            this.headingCountMark?.refresh();
        },
    };
    private sectionScoreMark: SectionScoreMark | null = null;

    /**
     * 在"最新正文"里定位要改分的那一行标题（03-3 配套）。
     *
     * 只按行号取行会踩到行号漂移；这里先认同行号（绝大多数情况），
     * 失败再全篇找同名标题。找到**多处**同名标题时宁可不写 ——
     * 把分数写到另一处同名标题上，比"这次没改上"坏得多。
     */
    private locateScoredHeadingLine(lines: string[], preferLine: number, want: string): number {
        const isHeading = (s: string) => /^\s{0,3}#{1,6}\s/.test(s);
        const bare = (s: string) => stripScoreMark(s).replace(/^\s*#{1,6}\s*/, "").trim();
        const at = lines[preferLine];
        if (at !== undefined && isHeading(at) && bare(at) === want) return preferLine;
        let found = -1;
        for (let i = 0; i < lines.length; i++) {
            if (!isHeading(lines[i])) continue;
            if (bare(lines[i]) !== want) continue;
            if (found >= 0) return -1;
            found = i;
        }
        return found;
    }
    /** 文档内重复大纲标记（v2.0.75）：标题下琥珀双实线 + 「×N」角标（行装饰 + 阅读视图） */
    duplicateHeadingMark: DuplicateHeadingMark | null = null;
    /** 收藏时文件夹选择器记住"上次用过的文件夹"，下次预选它，回车即可快速收藏 */
    private bookmarkLastFolderId: string | null = null;
    /** 软锚点重定位（P3）：标题重命名/移动/删除后把收藏重新指向新位置 */
    bookmarkResolver: BookmarkResolver;
    /** 重定位防抖：文件变更后延迟解析，合并连续编辑 */
    private bookmarkResolveTimer: ReturnType<typeof setTimeout> | null = null;
    private bookmarkResolveQueue = new Set<string>();
    /** 失效收藏状态栏：有 lost/ambiguous 时显示，点击打开收藏面板 */
    private bookmarkStatusBarItem: HTMLElement | null = null;
    /**
     * 「找不到原位置」提示卡（全插件只允许存在一张）。
     *
     * 2026-12-02 B5/O-05：以前每次 afterBookmarkResolve 都 new Notice，启动时索引分批就绪、
     * n 一路涨，屏幕上会叠 2–3 张措辞相同的卡；点掉最上面那张，下面那张露出来 ——
     * 用户看到的就是「点一下又莫名刷出来一个」。现在只认自己这一张。
     */
    private bookmarkProblemNotice: Notice | null = null;
    /** 上一次解析出的"待处理收藏"数量；-1 = 尚未建立基线（启动那次解析静默建基线，不打扰） */
    private bookmarkProblemBaseline = -1;
    private bookmarkStartupTimer: ReturnType<typeof setTimeout> | null = null;
    // 记录文件变更前已有的跨库重复标题，用于在重建后识别"新增"的重复
    private pendingBeforeStates: Map<string, Set<string>> = new Map();
    /** H3 修复：增量索引脏队列——待重索引的 md 文件路径集合（合并去重） */
    private dirtyQueue = new Set<string>();
    private dirtyQueueTimer: ReturnType<typeof setTimeout> | null = null;
    /** 上一个处于活动状态的 md 文件：切换离开时立刻把它写进索引（见 onActiveFileSwitched） */
    private lastActiveFilePath: string | null = null;
    /** 悬浮大纲：管理每个 MarkdownView 上的浮层实例（2026-10-03） */
    floatingToc: FloatingTocManager | null = null;
    /** 时间标记读写（悬浮大纲的时间信息载体，标题下一行的 %%ht:%% 注释） */
    timeTags: HeadingTimeTagService | null = null;
    /** 悬浮大纲重建防抖（metadataCache changed 每次敲字都来，必须合并） */
    private floatingTocReloadTimer: ReturnType<typeof setTimeout> | null = null;
    /** 脏队列合并窗口：文件落盘后留给元数据解析的时间，同时合并连续变更 */
    private static readonly DIRTY_QUEUE_DELAY_MS = 300;
    /** 全局错误捕获的还原函数集合（卸载时逐个还原，避免劫持别的插件/内核的 console） */
    private globalCleanup: Array<() => void> = [];

    constructor(app: App, manifest: PluginManifest) {
        super(app, manifest);
    }

    async onload(): Promise<void> {
        // R2-c3：所有头部卡 ⋯ 共用的功能导航入口（含全部视图与模态页）。
        setHeaderGlobalMore([
            {
                label: "🪟 模态页面（全部）",
                icon: "layout-grid",
                onClick: () => openLauncherMenu(this.app, this, undefined, "模态页面"),
            },
            {
                label: "📐 布局自检（线框标注 · 再点关闭）",
                icon: "ruler",
                checked: isProbeActive(),
                onClick: () => void probeLayout(this.app),
            },
        ]);
        await this.loadSettings();
        // 批次 01：先装底部安全区变量，后面的视图一律消费 --hd-safe-bottom
        installHdSafeArea(this);

        // 错误与运行日志（独立文件 error-log.json）：必须尽早初始化，
        // 否则启动早期（设置/索引加载阶段）的报错会因为 store 还没就绪而丢掉。
        await initErrorLog(this.app, this.manifest);
        this.registerGlobalErrorCapture();

        // 初始化各模块
        this.headingIndex = new HeadingIndex(this.app);
        // P0-4 修复：过去这里手写了一份字段列表，与 saveSettings 里的那份不一致
        // （漏了 excludeRegexPatterns / detectSameFileDuplicates / frontmatterTitle）。
        // 而 settingsFingerprint() 恰好包含这三项 → 启动时按默认值算指纹、与上次写盘时的
        // 真实指纹不符 → 每次启动都判定"设置口径已变更"而全量重建，且这三项设置直到用户
        // 手动改一次设置才生效。统一走 applyIndexSettings，杜绝再次写漏。
        this.applyIndexSettings();

        // v2.0.50：编辑器内高亮引擎已废弃，改用 NoopHighlighter（方法签名保留，调用点不报错）。
        // 用户改走「新输入重复时主动警告提醒」路线（缺口 E 粘贴 Notice + 手动输入监听）。
        this.highlighter = new NoopHighlighter();

        this.mergeExporter = new MergeExporter(this);

        // 缓存管理器（2.0.41 从 main.ts 抽离）
        this.cacheManager = new CacheManager(this, this.headingIndex);

        // 待处理任务管理器（重复标题提醒日志）：粘贴/输入/跨文档命中时自动记录，
        // 以 coreTitle 去重不重复记录，可在任务列表中追踪完成情况。
        this.taskManager = new TaskManager(this.app, this.manifest);
        // 标题改名 → 询问是否同步更新全库锚点链接（v2.0.76，P1 询问式）
        this.headingRelink = new HeadingRelinkWatcher(this);
        await this.taskManager.load();
        this.taskManager.onDidChange(() => {
            this.updateTaskStatusBar();
            // 任务状态变化（标记完成/忽略/记入待办）时同步刷新当前文档横幅
            this.docBanner?.refresh();
        });

        // 大纲收藏（v2.0.57+）：数据存于插件目录的 heading-bookmarks.json，
        // 与 data.json(settings) / 索引缓存彻底解耦，避免互相覆盖导致收藏丢失。
        this.bookmarkStore = new BookmarkStore(this.app, this.manifest);
        await this.bookmarkStore.load();
        // v2.0.69：同步备份配置 + 检测"核心数据缺失但备份在"的恢复提示
        this.syncBookmarkBackupConfig();
        void this.maybePromptBackupRestore();

        // 书库（v2.0.62）：与 settings / 收藏同样解耦，独立文件 folder-books.json。
        this.folderBookStore = new FolderBookStore(this.app, this.manifest);
        await this.folderBookStore.load();
        this.authorFavorites = new AuthorFavoriteStore(this.app, this.manifest);
        await this.authorFavorites.load();

        // 书籍条目的忽略清单：同样是用户资产（他判断过哪些《…》不是书），
        // 独立文件 + 原子写，绝不塞进 data.json 被设置重置清掉。
        this.bookEntryIgnores = new BookEntryIgnoreStore(this.app, this.manifest);
        await this.bookEntryIgnores.load();

        // 章节级「不相关」清单（02 章节评分 §八 MVP）：用户资产，独立 JSON + 原子写
        this.sectionIrrelevant = new SectionIrrelevantStore(this.app, this.manifest);
        await this.sectionIrrelevant.load();

        // 文档内收藏标记（P2）：已收藏大纲用"下滑虚线"标出。
        // 阅读视图走 post processor；实时预览/源码视图走 CodeMirror 行装饰（见下）。
        this.bookmarkMarker = new BookmarkMarker(this);
        this.registerMarkdownPostProcessor((el, ctx) => {
            this.bookmarkMarker?.process(el, ctx);
        });

        // 实时预览 / 源码视图的收藏标记（下滑虚线 / 星标）：走 CodeMirror 行装饰。
        // 必做原因：post processor 依赖 ctx.getSectionInfo()，而它在 Live Preview 下常返回 null
        // （取不到行号就直接跳过）→ 默认模式下完全看不到标记。行装饰按行号着色，编辑中也实时跟随。
        this.bookmarkEditorMark = new BookmarkEditorMark(this);
        this.registerEditorExtension(this.bookmarkEditorMark.createExtension());

        // 跳转后临时高亮（字数视图搜索跳转/大纲跳转时短暂标出对应内容，自动消退）
        this.registerEditorExtension(flashExtension);

        // 编辑器内章节字数（v2026.10.06）：标题行末尾的行内小签。
        // 与「大纲字数」面板同源口径，但只算当前文档、只在编辑器里画 —— 不依赖任何第三方插件。
        // 默认关闭（设置里开启），关闭时 build() 直接返回空装饰，零开销。
        this.headingCountMark = new HeadingCountMark(this);
        this.registerEditorExtension(this.headingCountMark.createExtension());

        // 章节评分档位徽标（02 §八 MVP）：复用 refreshHeadingCounts，设置变更时随字数徽标一起重建
        this.sectionScoreMark = new SectionScoreMark(this);
        this.registerEditorExtension(this.sectionScoreMark.createExtension());

        // 文档内重复大纲标记（v2.0.75）：标题下琥珀双实线 + 「×N」角标。
        // 放在 headingCountMark 之后：此时 headingIndex / taskManager / bookmarkStore
        // 全部就绪（L172/191/201 构造），装饰首次 build 就能查到数据。
        // 阅读视图走 post processor（拿不到 section 信息的行由 CM 装饰兜底）。
        this.duplicateHeadingMark = new DuplicateHeadingMark(this);
        this.registerEditorExtension(this.duplicateHeadingMark.createExtension());
        this.registerMarkdownPostProcessor((el, ctx) => {
            this.duplicateHeadingMark?.processReading(el, ctx);
        });

        // 软锚点重定位（P3）
        this.bookmarkResolver = new BookmarkResolver(this.app, this);
        // 启动 8 秒后做一次全量解析：此时标题索引通常已就绪，且不与启动流程抢时间。
        // 之后主要靠 metadataCache 变更做增量解析。
        this.bookmarkStartupTimer = setTimeout(() => {
            this.bookmarkStartupTimer = null;
            void this.bookmarkResolver?.resolveAll()
                .then(() => this.afterBookmarkResolve())
                .catch((e) => console.error("[HDD] 启动后重定位收藏失败:", e));
        }, 8000);

        // 文档内常驻提醒横幅：即使 Notice 弹窗消失也能在当前文档顶部看到重复标题提醒
        this.docBanner = new DocumentBanner(this);

        // 编辑工具栏：只在笔记页顶部注入；☰ 视图切换仍由 side-switcher 管插件视图。
        this.editorToolbar = new EditorToolbarManager(this as unknown as EditorToolbarHost);
        this.editorToolbar.scheduleRefresh();

        // 悬浮大纲（2026-10-03）：贴在编辑器旁的浮层大纲。
        // 依赖 bookmarkStore（治理角标要读收藏）+ headingIndex（重复角标），故放在它们之后。
        this.timeTags = new HeadingTimeTagService({
            app: this.app,
            bookmarkStore: this.bookmarkStore,
        });
        this.floatingToc = new FloatingTocManager(this as unknown as FloatingTocHost);

        // 状态栏回调
        this.headingIndex.setStatusCallback((msg, progress) => {
            if (this.statusBarItem) {
                this.statusBarItem.setText(msg);
            }
        });

        // v2.0.47：ready 边沿通知。缓存/重建把 ready 由 false 转 true 时强制
        // 刷新视图（字数视图/重复浏览器/状态栏），避免"缓存加载完后 UI 还显示
        // 未就绪"的窗口期。如果当前已 ready，立即同步触发一次。
        this.headingIndex.onReadyChange(() => {
            // 字数视图
            const wcLeaves = this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
            for (const leaf of wcLeaves) {
                const v: any = leaf.view;
                v?.refresh?.();
            }
            // 重复浏览器
            this.refreshBrowserView();
            // 状态栏
            this.updateStatusBar();
            // 文档内横幅（索引就绪后能显示"本文档内重复标题"）
            this.docBanner?.refresh();
            // 文档内重复标记：索引从缓存反序列化就绪后，补一次重建
            // （装饰首次 build 可能早于索引就绪，会画不出双实线）
            this.duplicateHeadingMark?.refresh();
            // 收藏标记同理：首次 build 早于索引就绪时会画成空白（2026-11-02）
            this.bookmarkEditorMark?.refresh();
        });

        // v2.0.50：编辑器内高亮已废弃（参见 src/_archive/duplicate-highlighter.archive.ts），
        // 不再注册 CodeMirror 编辑器扩展，也不再监听 active-leaf-change 刷新高亮。
        // 用户改用「新输入（粘贴/手动输入）重复时主动警告」路线（缺口 E + onEditorInput 监听）。

        // 监听活动文件切换：刷新状态栏与文档内提醒横幅
        // P1 修复：原先 active-leaf-change 被注册了两次（这里一次、文件 indexing 那里一次），
        // 每次切换 leaves 都把所有回调跑两遍（含 initInputSnapshot 的全文件快照）。
        // 现在合并成这一个监听：顺便把"离开时把未落盘标题立即写进索引"一并处理。
        this.registerEvent(
            this.app.workspace.on("active-leaf-change", () => {
                this.onActiveFileSwitched();
                this.updateStatusBar();
                this.docBanner?.refresh();
                this.editorToolbar?.scheduleRefresh();
                // 悬浮大纲：切换文档后给新视图挂上浮层（老视图的由 sweep 清掉）
                this.floatingToc?.sweep();
                this.floatingToc?.attach(
                    this.app.workspace.getActiveViewOfType(MarkdownView)
                );
                // 预置输入检测快照，避免把文档里原有的标题误报成"你刚输入的"
                const active = this.app.workspace.getActiveFile();
                if (active) this.initInputSnapshot(active);
            })
        );

        // H4 修复：同面板内点链接 / 前进后退 / Quick Switcher 切文件时，
        // active-leaf-change 不会触发，导致侧边栏、字数视图角标、横幅停留在旧文档。
        this.registerEvent(
            this.app.workspace.on("file-open", (file) => {
                this.updateStatusBar();
                this.docBanner?.refresh();
                // 编辑工具栏同样要补：Quick Switcher / 站内链接切文件不触发 active-leaf-change
                this.editorToolbar?.scheduleRefresh();
                this.floatingToc?.attach(
                    this.app.workspace.getActiveViewOfType(MarkdownView)
                );
                if (file) {
                    this.initInputSnapshot(file);
                    // 视图可能尚未就绪，稍后补一次，确保快照拿到当前编辑器内容
                    setTimeout(() => this.initInputSnapshot(file), 120);
                }
            })
        );

        // 注：layout-change 只保留下面"每日汇总"处的那一个监听，
        // 文档横幅的刷新已合并进去（P1 修复：原先同一事件注册两次，
        // 每次布局变更都要跑两遍、横幅 DOM 重建两次）。

        // 缺口 E + S1：粘贴时主动提示"已收录"。
        // S1 升级：若开启 pastePreCheck，且粘贴内容包含"已收录"标题，则在落盘前弹出三选
        // （仍要粘贴 / 仅插入链接 / 取消），并 preventDefault 拦截默认粘贴行为，取代事后通知。
        this.registerEvent(
            this.app.workspace.on("editor-paste", (evt: any, view: any) => {
                if (!this.settings.notifyOnPaste) return;
                const file = view?.file;
                if (!file) return;
                const text = evt.clipboardData?.getData("text/plain") ?? "";
                if (!text) return;

                if (this.settings.pastePreCheck && this.headingIndex.isReady()) {
                    const collected = this.detectPastedCollected(file, text);
                    if (collected.length > 0) {
                        evt.preventDefault();
                        new PasteConfirmModal(this.app, collected, {
                            onPaste: () => {
                                try {
                                    view.editor.replaceSelection(text);
                                } catch (e) {
                                  /* 编辑态已切换则忽略 */
                                  swallow('main:silent', e)
                                }
                                this.recordPasteTasks(file, collected);
                            },
                            onLink: () => {
                                const target = collected[0].hits[0] ?? collected[0].same[0];
                                const link = target
                                    ? `[[${(target.filePath.split("/").pop() ?? target.filePath).replace(/\.md$/, "")}]]`
                                    : "";
                                try {
                                    if (link) view.editor.replaceSelection(link);
                                } catch (e) {
                                  /* 编辑态已切换则忽略 */
                                  swallow('main:silent', e)
                                }
                            },
                            onCancel: () => {
                                /* 什么都不做 */
                            },
                        }).open();
                        return;
                    }
                }
                // 未命中已收录，或关闭前置拦截：走原事后提示逻辑（命中为空时无副作用）
                this.handlePasteCheck(file, text);
            })
        );

        // 缺口 E2（v2.0.50）：手动输入时主动提示"已收录"。
        // 监听编辑器内容变化，diff 出"本帧新出现的 # 标题行"，若库里已收录则弹警告 Notice。
        // 仅在标题行"从无到有"出现的那一刻触发，避免键入过程中重复刷屏；同一标题 3 秒内不重复提示。
        this.registerEvent(
            this.app.workspace.on("editor-change", (editor: Editor, view: MarkdownView) => {
                if (!this.settings.notifyOnInput) return;
                const file = view?.file;
                if (!file) return;
                this.scheduleInputCheck(file, editor);
            })
        );

        // 右键已收藏的标题行 → 直接给「移动到文件夹 / 重命名标题 / 取消收藏」入口。
        // 用原生 editor-menu 集成而不是拦截左键：左键在编辑器里是"放置光标"，
        // 拦掉会让标题行没法正常点击编辑，代价远大于收益。
        // 注：收藏右键菜单的入口已合并到下方唯一的 editor-menu 监听
        // （P1 修复：原先同一事件注册两次，每次右键都跑两遍完整查询）。

        // 注：「切换/离开文件时把未落盘标题写进索引」的逻辑已并入上方唯一的
        // active-leaf-change 监听（onActiveFileSwitched），避免同一事件重复注册。

        // 注册侧边栏视图
        this.registerOwnedView(
            WORD_COUNT_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new WordCountView(leaf, this, this.headingIndex)
        );

        this.registerOwnedView(
            DUP_BROWSER_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new DuplicateBrowserView(leaf, this.headingIndex, this)
        );

        this.registerOwnedView(
            TASK_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new TaskBoardView(leaf, this)
        );

        this.registerOwnedView(
            BOOKMARK_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new BookmarkView(leaf, this)
        );

        // v2.0.61：书籍大纲（作用域 = 当前笔记所在文件夹，或书库里锁定的某一本书；规模有界，无需虚拟化）
        this.registerOwnedView(
            FOLDER_OUTLINE_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new FolderOutlineView(leaf, this)
        );

        // v2.0.61：标题链接健康度（由模态改为侧边栏视图，跳转核对后回来可接着处理）
        this.registerOwnedView(
            LINK_HEALTH_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new LinkHealthView(leaf, this)
        );

        // 2026-11-06：无意义链接体检（死链/页码引用批量修 + 整批撤销）
        this.registerOwnedView(
            MEANINGLESS_LINK_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new MeaninglessLinkView(leaf, this)
        );

        // 2026-12-02（B9-1）：链接体检（合并入口）—— 两个旧视图各保留一版，
        // 命令入口改走这里并按命令预选页签；扫描器、忽略清单全部复用旧实现。
        this.registerOwnedView(
            LINK_CHECKUP_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new LinkCheckupView(leaf, this)
        );

        // v2.0.75：作者汇总（vault-wide 聚合，按作者分组展示作品）
        this.registerOwnedView(
            AUTHOR_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new AuthorSummaryView(leaf, this)
        );

        // 2026-11-08：书籍条目（条目级：一个大纲标题算一条，可按文档/收录日期分组）
        this.registerOwnedView(
            BOOK_ENTRY_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new BookEntryView(leaf, this)
        );

        // 2026-11-11：全库大纲看板（评分分布 / 等级数量 / 领域分布 / 榜单）
        // 这是第一个「全库质量总览」视图，与前 9 个各盯一角度的视图互补。
        this.registerOwnedView(
            OUTLINE_BOARD_VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new OutlineBoardView(leaf, this)
        );
        this.addCommand({
            id: "open-outline-board",
            name: "打开大纲看板（全库评分与分布）",
            callback: () => void this.activateOutlineBoard(),
        });

        // 2026-11-17：体检中心（第 11 个视图）。四项指标 + 待处理队列，
        // 回答「现在最该修什么」；下钻仍回各自既有视图，不重写修复逻辑。
        //
        // 视图类型是**全 Obsidian 全局唯一**的命名空间：撞上别的插件的同名视图会让
        // registerView 抛错并**中断整个 onload**（2026-11-17 实战：`health-center-view`
        // 与高亮块的「健康小镇」撞名，导致插件整体打不开）。所以这里兜一层：
        // 撞名只丢这一个视图，其余功能照常起来，并在错误日志里写清撞了谁。
        try {
            this.registerOwnedView(
                HEALTH_CENTER_VIEW_TYPE,
                (leaf: WorkspaceLeaf) => new HealthCenterView(leaf, this)
            );
        } catch (e) {
            logWarn(
                `视图类型「${HEALTH_CENTER_VIEW_TYPE}」注册失败（很可能与其它插件重名）`,
                `体检中心将不可用，但插件其余功能不受影响。详情：${e instanceof Error ? e.message : String(e)}`
            );
        }
        this.addCommand({
            id: "open-health-center",
            name: "打开体检中心（四项指标与待处理队列）",
            callback: () => void this.activateHealthCenter(),
        });

        // 侧边栏图标（精简：仅保留高频一键入口，其余视图/命令均在「超级大纲：功能导航」下拉内）
        //   - 大纲收藏（bookmark）：常驻右栏面板开/关
        //   - 搜索大纲是否重复（text-search）：最常用的一键手动查重
        //   - 功能导航（layout-grid）：视图·模态快速启动枢纽
        // 视图（字数统计 / 重复大纲浏览器 / 最近 7 天任务视图）与待办清单均已移入
        // 功能导航的「侧边栏视图（常驻，可开/关）」/「任务与报告」区，避免入口重复。
        this.addRibbonIcon("bookmark", "大纲收藏", () => {
            void this.activateBookmarkView();
        });

        this.addRibbonIcon("text-search", "搜索大纲是否重复", () => {
            this.openSearchModal();
        });

        // 完整带介绍/搜索的导航仍由命令 open-toolbox 打开；下拉菜单放这里作为枢纽。
        // 传入 MouseEvent → 菜单贴着图标弹出（不给 evt 时会退化为固定坐标，
        // 布局未就绪时该坐标可能落在左上角，用户会觉得"点了没反应"）
        this.addRibbonIcon("layout-grid", "超级大纲：功能导航（视图·模态快速启动）", (evt) => {
            openLauncherMenu(this.app, this, evt);
        });

        // 视图切换器：位置无关地给本插件视图加「☰ 视图」入口。
        registerSidebarViewSwitcher(this);
        this.addCommand({
            id: "diagnose-view-switcher",
            name: "超级大纲：诊断视图切换入口（自动复制文本）",
            callback: async () => {
                const text = diagnoseSwitcher(this);
                try {
                    await navigator.clipboard.writeText(text);
                    await this.app.vault.adapter.write(".obsidian/switcher-diagnostic-outline.txt", text);
                    new Notice(`诊断已复制+写入文件：\n${text}`, 15000);
                } catch {
                    new Notice(text, 15000);
                }
            },
        });

        // 布局自检（开发工具）：把侧栏视图的每个卡片区用不同颜色线框标出来，
        // 并把「卡片区 + 往上 8 层容器」的实测值自动写成 .obsidian/vc-layout.md。
        // 用户原话「你的自建脚本可以优化，用不同颜色线框标记和收集各个卡片区域」。
        this.addCommand({
            id: "probe-layout",
            name: "超级大纲：布局自检（线框标注卡片区并记录实测值）",
            callback: async () => {
                const msg = await probeLayout(this.app);
                new Notice(msg, 12000);
            },
        });
        // ribbon 开关：主编辑视图也能直接触发自检（命令 / 头部 ⋯ 之外的第三入口）
        this.addRibbonIcon("ruler", "超级大纲：布局自检（线框标注 · 再点关闭）", () => {
            void probeLayout(this.app).then((msg) => new Notice(msg, 12000));
        });

        // 状态栏
        this.statusBarItem = this.addStatusBarItem();
        this.statusBarItem.setText("大纲检测 · 就绪");
        this.statusBarItem.addClass("mod-clickable");
        this.statusBarItem.setAttribute("aria-label", "点击查看缓存状态");
        this.statusBarItem.addEventListener("click", () => this.openCachePanel());

        // 待处理任务状态栏（点击打开任务列表）
        this.taskStatusBarItem = this.addStatusBarItem();
        this.taskStatusBarItem.addClass("mod-clickable", "hd-task-statusbar");
        this.taskStatusBarItem.setAttribute("aria-label", "点击查看重复标题待办清单");
        this.taskStatusBarItem.addEventListener("click", () => this.openTaskModal());
        this.updateTaskStatusBar();

        // 失效收藏状态栏：有失效/歧义收藏时显示，点击直达收藏面板「⚠️ 需要关注」区
        this.bookmarkStatusBarItem = this.addStatusBarItem();
        this.bookmarkStatusBarItem.addClass("mod-clickable", "hd-bookmark-statusbar");
        // 与另两条状态栏保持一致：补 aria-label，否则读屏软件只播报纯文本数字
        this.bookmarkStatusBarItem.setAttribute("aria-label", "查看需要关注的失效收藏");
        this.bookmarkStatusBarItem.addEventListener("click", () => {
            void this.activateBookmarkView();
        });
        this.updateBookmarkStatusBar();
        // 收藏增删改 / 重新链接后同步状态栏
        const unsubBmStatus = this.bookmarkStore?.onDidChange?.(() => this.updateBookmarkStatusBar());
        if (unsubBmStatus) this.register(unsubBmStatus);

        // 高价值2：每日启动汇总——待处理任务较多时主动提醒，避免"来不及处理就丢了"
        // layout-change 在布局就绪/变更时触发，用一次性标志确保只弹一次
        let digestShown = false;
        this.registerEvent(
            this.app.workspace.on("layout-change", () => {
                if (!digestShown && this.settings.dailyTaskDigest && this.headingIndex.isReady()) {
                    digestShown = true;
                    this.showDailyTaskDigest();
                }
                // 布局变化（source/preview 模式切换、侧栏开合）时确保横幅仍在正确位置
                this.docBanner?.refresh();
                this.editorToolbar?.scheduleRefresh();
                // 悬浮大纲：补挂新出现的 MarkdownView，并清掉已关闭视图上的浮层
                this.floatingToc?.sweep();
                this.floatingToc?.attach(
                    this.app.workspace.getActiveViewOfType(MarkdownView)
                );
                this.floatingToc?.refreshAll();
            })
        );

        registerCommands(this);

        // 书库「读到哪了」：打开某一篇时，若它属于某本已收藏的书，把这本书的进度更新到该篇。
        // 只记**篇级**（不带标题）——标题级由书籍大纲面板点某条标题跳转时精确记录，
        // 因为只有那里才知道用户真正点的是哪一条。
        this.registerEvent(
            this.app.workspace.on("file-open", (file) => {
                if (!file || !this.folderBookStore) return;
                const book = this.folderBookStore.bookOfFile(file.path);
                if (!book) return;
                // 同一篇反复触发（切分屏、重复 open）时不必重复写盘
                if (book.lastFilePath === file.path) return;
                this.folderBookStore.setLastRead(book.id, file.path);
            })
        );

        // ===== 右键菜单 =====
        this.registerEvent(
            this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor, view: MarkdownView) => {
            // 已收藏大纲的快捷菜单（移动/重命名/取消收藏）——与"是否重复"无关，先加
            this.addBookmarkContextMenu(menu, editor, view);

            const file = view.file;
            if (!file) return;

            // 大纲目录（TOC）：与光标是否在标题行无关，整个笔记随时可用
            menu.addItem((item) => {
                item
                    .setTitle("插入/更新大纲目录")
                    .setIcon("list")
                    .onClick(() => { void this.runInsertOrUpdateToc(view); });
            });
            menu.addItem((item) => {
                item
                    .setTitle("删除大纲目录")
                    .setIcon("list-x")
                    .onClick(() => { void this.runRemoveToc(view); });
            });

            const cursor = editor.getCursor();
                const headingInfo = this.headingIndex.getHeadingAtCursorForBookmark(
                    file.path,
                    cursor.line
                );
                if (!headingInfo) return;

                const status = this.headingIndex.getDuplicateStatus(headingInfo.coreTitle);
                const ignored = this.headingIndex.isIgnored(headingInfo.coreTitle);
                const showDup = status !== "none" && !ignored;

                // 收藏入口与"是否重复 / 是否被忽略"无关：被忽略的标题同样可以被记住
                const bookmarked = this.settings.bookmarksEnabled
                    ? this.bookmarkStore.findByLocation(file.path, headingInfo.coreTitle, cursor.line)
                    : null;

                if (this.settings.bookmarksEnabled || showDup) menu.addSeparator();

                if (this.settings.bookmarksEnabled) {
                    menu.addItem((item) => {
                        item
                            .setTitle(bookmarked ? "取消收藏此大纲" : "收藏此大纲")
                            .setIcon(bookmarked ? "bookmark-x" : "bookmark")
                            .onClick(() => { void this.toggleHeadingBookmark(editor, view); });
                    });
                }

                if (showDup) {
                    menu.addItem((item) => {
                        item
                            .setTitle("对比大纲内容")
                            .setIcon("columns")
                            .onClick(() => this.compareHeadingContent(editor, view));
                    });

                    menu.addItem((item) => {
                        item
                            .setTitle("合并重复大纲")
                            .setIcon("combine")
                            .onClick(() => this.mergeHeadingContent(editor, view));
                    });

                    menu.addItem((item) => {
                        item
                            .setTitle("忽略此标题")
                            .setIcon("circle-slash")
                            .onClick(() => this.ignoreHeading(headingInfo));
                    });

                    // 02 章节评分 §八 MVP：章节级「不相关」，与上面的标题级「忽略」不是一回事
                    menu.addItem((item) => {
                        const lines = editor.getValue().split("\n");
                        const key = buildSectionKeyAtCursor(file.path, lines, cursor.line);
                        const marked = this.sectionIrrelevant?.has(key) ?? false;
                        item
                            .setTitle(marked ? "取消「不相关」" : "标为不相关（不计入章节评分）")
                            .setIcon(marked ? "circle-check" : "circle-slash")
                            .onClick(() => {
                                const now = this.sectionIrrelevant?.toggle(key) ?? false;
                                this.headingCountMark?.refresh();
                                new Notice(now ? "已标为不相关，该章节不计入评分" : "已取消「不相关」");
                            });
                    });
                }
            })
        );

        // A2 清理：原"悬停提示"依赖已废弃高亮器产出的 .hdd-dup-line（见 _archive/duplicate-highlighter.archive.ts），
        // 2.0.50 后该类名不再生成，整段逻辑恒为 no-op 且每次 mousemove 都执行 DOM 查询，已删除。

        // ===== 点击重复标题：弹出重复位置菜单（可交互跳转/对比/忽略）=====
        this.registerDomEvent(document, "mousedown", (evt: MouseEvent) => {
            const target = evt.target as HTMLElement;
            if (!target) return;
            const btn = target.closest(".hdd-jump-btn") as HTMLElement | null;
            if (!btn) return;
            // 阻止光标移动/文本选择，避免干扰编辑
            evt.preventDefault();
            evt.stopPropagation();

            const coreTitle = btn.getAttribute("data-hdd-core") ?? "";
            const filePath = btn.getAttribute("data-hdd-file") ?? "";
            const lineStr = btn.getAttribute("data-hdd-line") ?? "0";
            const line = parseInt(lineStr, 10);
            if (coreTitle && filePath && line > 0) {
                this.openDuplicateLocationMenu(coreTitle, filePath, line, evt);
            }
        });

        // ===== 文件变更监听 =====
        // H3 修复：增量索引不再"落盘即跑"，改为由 metadataCache.changed 驱动 + 脏队列合并。
        // 原因：indexFile() 内部读 metadataCache.getFileCache(file)，而 vault.modify 在文件
        // 落盘瞬间触发，此时元数据尚未重新解析 → 索引拿到旧缓存（标题增删/行号偏移被吞掉，
        // 直到下次全量重建才恢复）。changed 在元数据解析完成后触发，是重索引的正确时机。
        this.registerEvent(
            this.app.vault.on("create", (file) => {
                if (file instanceof TFile && file.extension === "md") {
                    // 新文件：变更前无任何重复
                    this.pendingBeforeStates.set(file.path, new Set());
                    // 入队而非立即索引：延后到元数据就绪，并与其它变更合并
                    this.enqueueDirtyFile(file.path);
                }
            })
        );

        this.registerEvent(
            this.app.vault.on("modify", (file) => {
                if (file instanceof TFile && file.extension === "md") {
                    // 记录变更前该文件已有的跨库重复标题（必须早于重索引，否则"新增重复"判定失效）
                    this.captureBeforeState(file);
                    // 兜底入队：即使 metadataCache.changed 未触发（元数据无实质变化时
                    // 不保证触发），也保证索引会被刷新；延迟窗口同样确保元数据已解析完毕。
                    this.enqueueDirtyFile(file.path);
                }
            })
        );

        this.registerEvent(
            this.app.vault.on("delete", (file) => {
                if (file instanceof TFolder) {
                    // 整目录删除只发一次 TFolder 事件（子文件不补发 delete）——缺陷审查 03-1
                    this.onFolderRemoved(file.path);
                    return;
                }
                if (file instanceof TFile && file.extension === "md") {
                    // 删除不依赖 metadataCache，立即执行；同时出队，避免 flush 时读到已删文件
                    this.dirtyQueue.delete(file.path);
                    this.headingIndex.removeFile(file.path);
                    this.pendingBeforeStates.delete(file.path);
                    this.headingRelink?.forget(file.path);
                    this.scheduleSimilarRebuild();
                    // 大纲收藏：文件被删除后，立即让指向它的书签重新定位——标题若在别处存在则
                    // 标记「已移动」，否则标记「已失效」。否则这些书签会继续显示为正常（ok），
                    // 静默残留在收藏列表里，直到下次启动全量解析或手动「收藏体检」。
                    this.scheduleBookmarkResolve(file.path);
                }
            })
        );

        this.registerEvent(
            this.app.vault.on("rename", (file, oldPath) => {
                if (file instanceof TFolder) {
                    // 整目录改名/移动同样只发一次 TFolder 事件，必须按前缀整体迁移
                    this.onFolderRenamed(oldPath, file.path);
                    return;
                }
                if (file instanceof TFile && file.extension === "md") {
                    // 重命名：移除旧路径索引，重新索引新路径，避免旧路径残留
                    this.headingIndex.removeFile(oldPath);
                    this.dirtyQueue.delete(oldPath);
                    // 若跨库索引曾记录旧路径的"变更前状态"，同步迁移
                    const before = this.pendingBeforeStates.get(oldPath);
                    this.pendingBeforeStates.delete(oldPath);
                    if (before) this.pendingBeforeStates.set(file.path, before);
                    // 大纲收藏：文件重命名/移动时同步更新书签路径。
                    // 这是唯一能 100% 精确处理的场景（其它情况只能靠软锚点重新定位）。
                    this.bookmarkStore?.updateFilePath(oldPath, file.path);
                    this.headingRelink?.forget(oldPath);
                    this.enqueueDirtyFile(file.path);
                }
            })
        );

        // H3：元数据解析完成后的增量索引入口（替代原 vault.modify 上的立即 updateFile）
        this.registerEvent(
            this.app.metadataCache.on("changed", (file) => {
                if (file instanceof TFile && file.extension === "md") {
                    this.enqueueDirtyFile(file.path);
                    // 标题改动后重新定位该文件的收藏（防抖合并连续编辑）
                    this.scheduleBookmarkResolve(file.path);
                    // 悬浮大纲的标题树也要跟着重建。⚠️ 必须防抖：changed 每次敲字都来，
                    // 不防抖会变成"每敲一下就整篇重读 + 跑一次章节健康度"。
                    this.scheduleFloatingTocReload();
                    // 标题改名 → 询问是否同步更新 [[笔记#旧标题]]（内部自建快照 + 1.5s 稳定期）
                    this.headingRelink?.onChanged(file.path);
                }
            })
        );

        // 等待元数据缓存就绪后加载索引（H9 修复：用 registerEvent 包裹，避免插件卸载后监听器泄漏）
        this.registerEvent(
            this.app.metadataCache.on("resolved", () => {
                // 元数据就绪 → 给全库建一次标题快照，否则"开机后第一次改标题"没有 before 可比
                this.headingRelink?.primeAll();
                // P1 修复：这两条 Promise 过去都没有 catch —— 一旦 reject 就变成未捕获异常，
                // 而且索引会静默停在"未就绪"，UI 上看不出是崩了还是没数据。统一收口。
                this.loadCachedIndex().then((ok: boolean) => {
                    // H2 修复：缓存校验失败（版本/设置指纹不符或数据损坏）时 ok=false，
                    // 索引已被 reset，此处必须重建，不能只按 length===0 判断
                    // （历史上"非空但残缺"的索引会让这里静默跳过重建 → 长期漏报）。
                    if (!ok || this.headingIndex.getAllHeadings().length === 0) {
                        // "auto"：resolved 会连发，重复投递由 rebuildIndex 自己合并/节流；
                        // 失败提示由 doRebuild 单例进度条统一发，这里不要再补一条
                        this.rebuildIndex("auto").then(() => {
                            this.updateStatusBar();
                            this.forceRefreshViews();
                            // 索引就绪后补一次收藏标记重建：编辑器装饰首次 build 若早于
                            // 索引/元数据就绪，会画不出下划线（见 bookmark-editor-mark 注释）。
                            this.refreshBookmarkMarks();
                        }).catch((e) => {
                            console.error("[HDD] 启动后重建索引失败:", e);
                        });
                    } else {
                        this.statusBarItem?.setText("大纲检测 · 从缓存加载完成");
                        this.updateStatusBar();
                        // 缓存与全库对账：插件停用 / Obsidian 关闭期间被拷入库的文件没有 create 事件，
                        // 缓存会永久缺它们（2026-10-25 实测 171 文件 / 715 条标题静默漏检），
                        // 而饥饿比例 60.4% 高于阈值拦不住 → 启动时补录一次。
                        void this.reconcileIndexWithVault();
                        // 缓存加载完成后强制刷新视图：避免 markReady 的 ready 边沿因
                        // 视图叶子尚未创建（onLayoutReady 晚于 metadataCache.resolved）
                        // 而被静默跳过，导致"索引已就绪但字数视图/重复浏览器不显示标记"。
                        this.forceRefreshViews();
                        // 同上：缓存加载就绪后补一次收藏标记重建
                        this.refreshBookmarkMarks();
                    }
                }).catch((e) => {
                    console.error("[HDD] 加载索引缓存失败:", e);
                    // 不另发 Notice：紧接着的重建会用单例进度条显示"正在重建"，失败也由它收口
                    this.rebuildIndex("auto").catch((err) => {
                        console.error("[HDD] 索引重建失败:", err);
                    });
                });
            })
        );

        // 注册设置面板
        this.addSettingTab(new HeadingDuplicateSettingTab(this.app, this));

        // 布局就绪后打开视图 + 设置初始文件路径
        this.app.workspace.onLayoutReady(() => {
            // v2.0.62：启动时**不再默认打开任何视图**（重复浏览器 + 字数视图）。
            // 用户反馈每次启动都被强制打开；需要时从命令面板 / 功能导航 / 快速启动菜单进入。
            const file = this.app.workspace.getActiveFile();
            this.highlighter.currentFilePath = file?.path ?? "";
            // 布局就绪后强制刷新高亮（确保 ViewPlugin 获取到正确的 currentFilePath）
            this.highlighter.invalidate();
            // 悬浮大纲：布局就绪后给当前文档挂上浮层
            this.floatingToc?.attach(this.app.workspace.getActiveViewOfType(MarkdownView));
        });
    }

    // ===== 悬浮大纲（Floating TOC）=====

    /**
     * 显示/隐藏悬浮大纲（命令入口）。
     *
     * **2026-10-05 修**：本命令此前**只读不写** —— 从不翻转 `floatingTocEnabled`，
     * 关闭状态点它只会弹「已隐藏（可在设置里重新打开）」，于是用户（尤其移动端）
     * 以为"点了命令就开了"，实际什么都没发生。现在真正切换开关并在原地生效。
     *
     * 为什么开启时要先 `attach(当前 Markdown 视图)`：浮层实例是**每个视图一个**，
     * 从未开启过的会话里一个实例都没有，`refreshAll()` 遍历不到任何东西（无从下手）；
     * 先挂当前文档，再由 refreshAll 让已挂的实例重建。
     */
    async toggleFloatingToc(): Promise<void> {
        const next = !this.settings.floatingTocEnabled;
        this.settings.floatingTocEnabled = next;
        await this.saveSettings();
        if (next) {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            this.floatingToc?.attach(view);
            this.floatingToc?.refreshAll();
            new Notice(
                view
                    ? "悬浮大纲已开启（移动端为编辑区顶部横条，点按展开抽屉）"
                    : "悬浮大纲已开启（打开 Markdown 笔记后出现）",
                NOTICE_MS.normal
            );
        } else {
            // refresh() 内部判 enabled 为假 → 卸载两套 DOM，浮层立即消失
            this.floatingToc?.refreshAll();
            new Notice("悬浮大纲已关闭（可再用本命令开启）", NOTICE_MS.normal);
        }
    }

    /**
     * 给光标所在的标题打时间标记（命令入口）。
     * 标记写在标题**下一行**，不污染标题行 —— 理由见 heading-time-tag.ts 头注释。
     */
    async tagHeadingTime(editor: Editor, view: MarkdownView): Promise<void> {
        const line = editor.getCursor().line;
        // 必须在标题行上：标记是"标题的附属品"，挂在正文行上毫无意义
        const lineText = editor.getLine(line) ?? "";
        if (!/^#{1,6}\s/.test(lineText.trim())) {
            new Notice("请把光标放到一个标题行上（# 开头）再打时间标记", NOTICE_MS.important);
            return;
        }
        const title = lineText.trim().replace(/^#{1,6}\s+/, "");
        await this.promptHeadingTime({ line, text: title });
    }

    /**
     * 弹窗询问时间并写入标记。命令入口与浮层「更多」菜单共用这一套 UI，
     * 避免两个地方弹出长得不一样、行为也不一样的框。
     */
    async promptHeadingTime(target: { line: number; text: string }): Promise<void> {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file || !this.timeTags) return;
        const cur = await this.timeTags.read(file, target.line);
        const input = await promptText(
            this.app,
            `给「${target.text}」打时间标记`,
            "如 1368-1420 清初 顾炎武（也支持 2026-05、公元前221、清初）",
            cur ?? "",
            []
        );
        if (input === null) return;
        try {
            const changed = await this.timeTags.write(file, target.line, input.trim());
            new Notice(
                changed
                    ? input.trim()
                        ? "已保存时间标记"
                        : "已删除时间标记"
                    : "内容没变，未改动文件",
                NOTICE_MS.normal
            );
            this.refreshFloatingToc();
        } catch (e) {
            console.error("[HDD] 写入时间标记失败:", e);
            new Notice("写入时间标记失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /** 清理当前文档里"标题已被删除"的残留时间标记 */
    async cleanTimeTags(): Promise<void> {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view?.file || !this.timeTags) {
            new Notice("请先打开一篇 markdown 文档", NOTICE_MS.normal);
            return;
        }
        try {
            const n = await this.timeTags.cleanupOrphans(view.file);
            new Notice(
                n > 0 ? `已清理 ${n} 行残留标记` : "没有需要清理的残留标记",
                NOTICE_MS.normal
            );
            this.refreshFloatingToc();
        } catch (e) {
            console.error("[HDD] 清理时间标记失败:", e);
            new Notice("清理失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /**
     * 刷新全部悬浮大纲。
     * 供设置面板调用（IHeadingDuplicatePlugin 接口要求）——设置一变，
     * 浮层的侧边/宽度/角标开关都要立即生效，不能等下次切文件。
     */
    refreshFloatingToc(): void {
        this.floatingToc?.refreshAll();
    }

    /**
     * 防抖重建浮层。
     * metadataCache 的 changed **每次敲键都会触发**，直接重建等于每敲一下就把整篇
     * 重读一遍并跑一次章节健康度全文分析 —— 长文档必卡。合并成 600ms 一次。
     */
    private scheduleFloatingTocReload(): void {
        if (!this.settings.floatingTocEnabled) return;
        if (this.floatingTocReloadTimer) clearTimeout(this.floatingTocReloadTimer);
        this.floatingTocReloadTimer = setTimeout(() => {
            this.floatingTocReloadTimer = null;
            this.floatingToc?.refreshAll();
        }, 600);
    }

    /**
     * 全局错误捕获（对齐「更好的仓库」的同名能力）：
     * 把 console.error / console.warn 与未捕获异常 / Promise rejection 旁路写进错误日志，
     * 让"静默失败"变成用户能在「功能菜单 → 首页 → 错误与运行日志」里查到的东西。
     *
     * ⚠ 三点约束：
     * 1) **不改行为**：原 console 照常调用。更好的仓库是"调试开关关掉就静默"，
     *    这里刻意不静默——本插件没有那个开关，静默会让开发者控制台也看不到错误，更糟。
     * 2) 过滤 `[HDD][ErrorLog]` 前缀：日志自身写盘失败会走 console.error，
     *    不过滤就是「记日志 → 写盘失败 → 再记日志」的无限自我喂养。
     * 3) 句柄全部登记到 globalCleanup，卸载时还原，避免劫持别插件 / 内核的 console。
     */
    private registerGlobalErrorCapture(): void {
        const origErr = console.error.bind(console);
        const origWarn = console.warn.bind(console);

        const wrappedErr = (...args: unknown[]) => {
            try {
                const msg = args.map(describeError).join(" ");
                if (!msg.startsWith("[HDD][ErrorLog]")) logError("console.error", msg.slice(0, 4000));
            } catch (e) {
              /* 日志失败绝不影响业务 */
              swallow('main:silent', e)
            }
            origErr(...args);
        };

        const wrappedWarn = (...args: unknown[]) => {
            try {
                const msg = args.map(describeError).join(" ");
                if (!msg.startsWith("[HDD][ErrorLog]")) logWarn("console.warn", msg.slice(0, 2000));
            } catch (e) {
              /* 同上 */
              swallow('main:silent', e)
            }
            origWarn(...args);
        };

        console.error = wrappedErr;
        console.warn = wrappedWarn;

        // 缺陷审查 X-1：卸载时无条件把 console 还原成"我们记下的原函数"，
        // 若期间别的插件也包了一层（本插件的钩子先被它们包住），还原会直接把它们的钩子摘掉。
        // 只在"当前 console 仍是自己"时才还原，否则放弃（宁可留一层壳，也不破坏别人的钩子）。
        this.globalCleanup.push(() => {
            if (console.error === wrappedErr) console.error = origErr;
            if (console.warn === wrappedWarn) console.warn = origWarn;
        });

        // T3（2026-11-25）：三插件都挂了全局错误钩子，别的插件的错会串进本插件账本。
        // 只过滤明确属于其它插件的堆栈；本插件无前缀的错误不误杀。
        const isForeignError = (text: string): boolean =>
            /plugin:(vault-changelog|obsidian-highlight-blocks|测试高亮块)/.test(text);
        const onErr = (ev: ErrorEvent) => {
            try {
                const detail = `${describeError(ev.error)}\n@ ${ev.filename}:${ev.lineno}:${ev.colno}`;
                if (isForeignError(`${detail} ${ev.filename}`)) return;
                logError(`uncaught: ${ev.message}`, detail.slice(0, 4000));
            } catch (e) {
              /* ignore */
              swallow('main:silent', e)
            }
        };
        const onRej = (ev: PromiseRejectionEvent) => {
            try {
                const detail = describeError(ev.reason);
                if (isForeignError(detail)) return;
                logError("unhandledrejection", detail.slice(0, 4000));
            } catch (e) {
              /* ignore */
              swallow('main:silent', e)
            }
        };
        window.addEventListener("error", onErr);
        window.addEventListener("unhandledrejection", onRej);
        this.globalCleanup.push(() => {
            window.removeEventListener("error", onErr);
            window.removeEventListener("unhandledrejection", onRej);
        });
    }

    async onunload(): Promise<void> {
        // 卸载时清除探针线框，避免覆盖层残留在库里
        clearProbe();
        // H3：卸载时取消待处理的增量索引，避免插件卸载后仍触发异步重索引
        if (this.dirtyQueueTimer) {
            clearTimeout(this.dirtyQueueTimer);
            this.dirtyQueueTimer = null;
        }
        this.dirtyQueue.clear();
        // 卸载时若有延迟的缓存写入，立即 flush，避免丢失最新索引
        if (this.cacheSaveTimer) {
            clearTimeout(this.cacheSaveTimer);
            this.cacheSaveTimer = null;
        }
        // P1 修复：rebuildDebounceTimer 过去从未清理 —— 卸载后它仍会触发
        // rebuildIfDirty() + notifyNewCrossDuplicates()（弹通知、写任务文件），
        // 而此时随着 `resolved` 一起做的相似组重建属于插件已卸载状态下的越界操作。
        if (this.rebuildDebounceTimer) {
            clearTimeout(this.rebuildDebounceTimer);
            this.rebuildDebounceTimer = null;
        }
        // 卸载时取消所有输入检测防抖计时器，避免回调在插件卸载后仍执行
        for (const t of this.inputCheckTimers.values()) clearTimeout(t);
        this.inputCheckTimers.clear();
        // 缺陷审查 03-2：相似度设置变更的 300ms 防抖计时器过去漏清 —— 卸载后仍会触发
        // rebuildSimilarGroupsOnly()，在"插件已卸载"的状态下改索引并写缓存。
        if (this.similarSettingsTimer) {
            clearTimeout(this.similarSettingsTimer);
            this.similarSettingsTimer = null;
        }
        // 缺陷审查 X-3：卸载期的每一次 flush 都可能失败（磁盘/权限/同步盘锁文件），
        // 过去 6 个 await 串在一条链上，前一个抛错会让后面的保存、console 还原、
        // 视图摘除全部跳过。逐个收口，任何一步失败都只记一条日志并继续。
        const flushSafely = async (label: string, task: Promise<unknown> | undefined): Promise<void> => {
            if (!task) return;
            try {
                await task;
            } catch (e) {
                console.error(`[HDD] 卸载时保存${label}失败:`, e);
            }
        };
        await flushSafely("索引缓存", this.saveCachedIndex());
        // 卸载时 flush 待处理任务，避免丢失最近记录
        await flushSafely("待办任务", this.taskManager?.saveNow());
        // 卸载时 flush 大纲收藏，避免丢失刚收藏的条目
        await flushSafely("大纲收藏", this.bookmarkStore?.saveNow());
        // 卸载时 flush 书库，避免丢失刚收藏的书
        await flushSafely("书库", this.folderBookStore?.saveNow());
        await flushSafely("作者收藏", this.authorFavorites?.saveNow());
        await flushSafely("书籍忽略清单", this.bookEntryIgnores?.saveNow());
        // 还原被劫持的 console / window 监听（放在 flush 日志之前：避免 flush 期间
        // 产生的 console 输出又被记进即将清空的日志里）
        for (const fn of this.globalCleanup) {
            try {
                fn();
            } catch (e) {
              /* 还原失败不影响卸载流程 */
              swallow('main:silent', e)
            }
        }
        this.globalCleanup = [];
        // 卸载时 flush 日志，避免丢掉本次会话最后几条（同样不让失败阻断后续销毁）
        await flushSafely("错误日志", getErrorLog()?.saveNow());
        this.bookmarkMarker?.destroy();
        this.bookmarkEditorMark?.destroy();
        this.duplicateHeadingMark?.destroy();
        this.duplicateHeadingMark = null;
        if (this.bookmarkResolveTimer) {
            clearTimeout(this.bookmarkResolveTimer);
            this.bookmarkResolveTimer = null;
        }
        if (this.bookmarkStartupTimer) {
            clearTimeout(this.bookmarkStartupTimer);
            this.bookmarkStartupTimer = null;
        }
        this.bookmarkResolveQueue.clear();
        // 卸载时移除文档内提醒横幅
        this.docBanner?.destroy();
        this.editorToolbar?.destroyAll();
        this.editorToolbar = null;
        // 卸载时移除全部悬浮大纲（它注册了 scroll / layout-change 监听）
        if (this.floatingTocReloadTimer) {
            clearTimeout(this.floatingTocReloadTimer);
            this.floatingTocReloadTimer = null;
        }
        this.floatingToc?.destroyAll();
        this.floatingToc = null;
        this.highlighter.destroy();
        // 按单一清单逐个清理（2026-11-15 OD-16）：原来手写 5 个，另 5 个视图卸载后残留。
        for (const viewType of ALL_VIEW_TYPES) {
            this.app.workspace.detachLeavesOfType(viewType);
        }
    }

    // ===== 大纲收藏（Heading Bookmarks）=====

    /**
     * 文件变更后延迟重新定位该文件的收藏。
     * 延迟是给标题索引留出更新时间（元数据解析完成才会触发 changed，但仍需一点余量）；
     * 同一文件连续编辑只解析一次，避免每次敲键盘都跑。
     */
    private scheduleBookmarkResolve(filePath: string): void {
        this.bookmarkResolveQueue.add(filePath);
        if (this.bookmarkResolveTimer) clearTimeout(this.bookmarkResolveTimer);
        this.bookmarkResolveTimer = setTimeout(() => {
            this.bookmarkResolveTimer = null;
            const paths = Array.from(this.bookmarkResolveQueue);
            this.bookmarkResolveQueue.clear();
            void (async () => {
                for (const p of paths) {
                    await this.bookmarkResolver?.resolveAll(p);
                }
                this.afterBookmarkResolve();
            })();
        }, 1500);
    }

    /**
     * 整目录被删除：按前缀清索引、清队列，并让该目录下的收藏重新定位。
     *
     * 缺陷审查 03-1：Obsidian 对文件夹只发一次 TFolder 事件，子文件没有 delete 事件，
     * 所以旧实现下这一整批条目会永远留在索引里（幽灵标题参与重复判定），收藏也一直显示 ok。
     */
    private onFolderRemoved(folderPath: string): void {
        const prefix = `${folderPath.replace(/\/+$/, "")}/`;
        const removed = this.headingIndex.removeFolder(folderPath);
        for (const p of Array.from(this.dirtyQueue)) {
            if (p.startsWith(prefix)) this.dirtyQueue.delete(p);
        }
        for (const p of Array.from(this.pendingBeforeStates.keys())) {
            if (p.startsWith(prefix)) this.pendingBeforeStates.delete(p);
        }
        this.scheduleSimilarRebuild();
        // 目录级重定位：逐文件 resolveAll 在这里一条都匹配不到（见 resolveFolder 注释）
        void this.bookmarkResolver
            ?.resolveFolder(folderPath)
            .then(() => this.afterBookmarkResolve())
            .catch((e) => console.error("[HDD] 目录删除后重定位收藏失败:", e));
        if (removed > 0) {
            this.refreshBrowserView();
            this.refreshWordCountView();
        }
    }

    /**
     * 整目录改名 / 移动：索引、待处理队列、收藏、书库全部按前缀迁移，再重索引新路径。
     *
     * 为什么不能只靠子文件的 rename 事件：Obsidian 对整目录移动**不会**给每个子文件补发，
     * 不在这里处理就是"旧路径条目残留 + 收藏全部指向不存在的文件"（缺陷审查 03-1）。
     */
    private onFolderRenamed(oldFolder: string, newFolder: string): void {
        const oldPrefix = `${oldFolder.replace(/\/+$/, "")}/`;
        const newPrefix = `${newFolder.replace(/\/+$/, "")}/`;
        if (oldPrefix === newPrefix) return;

        this.headingIndex.removeFolder(oldFolder);

        for (const p of Array.from(this.dirtyQueue)) {
            if (p.startsWith(oldPrefix)) this.dirtyQueue.delete(p);
        }
        for (const [p, state] of Array.from(this.pendingBeforeStates)) {
            if (p.startsWith(oldPrefix)) {
                this.pendingBeforeStates.delete(p);
                this.pendingBeforeStates.set(newPrefix + p.slice(oldPrefix.length), state);
            }
        }

        // 收藏与书库：这两处存的是绝对路径，必须一起搬，否则面板里整本书/整批收藏消失
        const movedBookmarks = this.bookmarkStore?.updateFolderPath(oldFolder, newFolder) ?? 0;
        const movedBooks = this.folderBookStore?.migrateFolderPath(oldFolder, newFolder) ?? 0;

        // 新路径下的文件全部重新入队（元数据此时已按新路径重建，延迟窗口保证读到新缓存）
        let requeued = 0;
        for (const f of this.app.vault.getMarkdownFiles()) {
            if (!f.path.startsWith(newPrefix)) continue;
            this.enqueueDirtyFile(f.path);
            requeued++;
        }

        this.scheduleSimilarRebuild();
        this.refreshBrowserView();
        this.refreshWordCountView();
        this.refreshBookmarkMarks();
        console.debug(
            `[HDD] 目录移动：${oldFolder} → ${newFolder}；重索引 ${requeued} 个文件，`
            + `迁移收藏 ${movedBookmarks} 条、书库 ${movedBooks} 本`
        );
    }

    /**
     * 一次自动重解析结束后的收尾：刷新状态栏，并在"新增失效收藏"时提醒一次。
     *
     * 为什么不每次都弹：失效/歧义会持续存在（等用户处理），反复弹窗会变骚扰。
     * 所以只在"待处理数量变多"时提醒一次，常驻可见性交给状态栏（点一下直达面板）。
     */
    private afterBookmarkResolve(): void {
        this.updateBookmarkStatusBar();
        const n = this.bookmarkResolver?.getProblematic?.()?.length ?? 0;
        const prev = this.bookmarkProblemBaseline;
        this.bookmarkProblemBaseline = n;
        // 首次只建立基线：启动那次解析可能带出一批历史失效，不该在启动时打扰
        if (prev < 0) return;
        // 问题已处理完（或回落）：卡片没有继续挂着的理由
        if (n <= 0) {
            this.hideProblemNotice();
            return;
        }
        if (n <= prev) return;

        const text = `⚠️ ${n - prev} 条收藏找不到原位置了，点击打开收藏面板处理`;
        // 已有同类卡片就改文字，绝不再叠一张（叠了只会让人点掉一张又看见一张）
        if (this.bookmarkProblemNotice) {
            this.bookmarkProblemNotice.setMessage(text);
            return;
        }
        const notice = new Notice(text, 8000);
        this.bookmarkProblemNotice = notice;
        notice.noticeEl.addClass("mod-warning");
        notice.noticeEl.addEventListener("click", () => {
            // 先收起再打开面板：点完屏幕上不留残余卡片
            this.hideProblemNotice();
            // 「点了」= 用户已看到：基线对齐到当前数量，避免面板刚开就被同一批解析再弹一次
            this.bookmarkProblemBaseline = this.bookmarkResolver?.getProblematic?.()?.length ?? 0;
            void this.activateBookmarkView();
        });
    }

    /** 收起「找不到原位置」提示卡（只动插件自己那一张，别的 notice 不碰） */
    private hideProblemNotice(): void {
        if (!this.bookmarkProblemNotice) return;
        try {
            this.bookmarkProblemNotice.hide();
        } catch (e) {
            /* 卡片已被主题/用户关掉时 hide 可能抛错，忽略即可 */
            swallow("main:silent", e);
        }
        this.bookmarkProblemNotice = null;
    }

    /** 状态栏：仅在存在失效/歧义收藏时显示（0 条时留空不占位），点击直达收藏面板 */
    private updateBookmarkStatusBar(): void {
        const el = this.bookmarkStatusBarItem;
        if (!el) return;
        const n = this.bookmarkResolver?.getProblematic?.()?.length ?? 0;
        if (n <= 0) {
            el.setText("");
            el.removeAttribute("aria-label");
            return;
        }
        el.setText(`⚠️ 收藏 ${n} 条待处理`);
        el.setAttribute("aria-label", `${n} 条收藏失效或有歧义，点击打开收藏面板处理`);
    }

    /**
     * 收藏 / 取消收藏光标所在的大纲标题。
     *
     * 收藏时一次性组装「软锚点」：祖先标题链 + 正文指纹 + 同文件出现序号 + 行号。
     * 这些数据是后续标题被重命名、剪切到别处时能否重新找回的唯一依据（P3 实现 resolve）。
     */
    async toggleHeadingBookmark(editor: Editor, view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) return;
        await this.toggleBookmarkAt(file.path, editor.getCursor().line);
    }

    /**
     * 在**光标所在行的下一行**插入一条「阅读路标」：`时间戳 + 自己的话`。
     *
     * 标记行本身就是权威源（跟着笔记走，移动 / 重命名 / 同步都不丢），故不另建索引文件——
     * 插件忌讳新增持久化文件，收藏库那套原子写 + LWW 合并是为节点树设计的。
     *
     * ⚠️ 写盘后**必须** shiftLines 补偿收藏行号（沿用 `%%ht:%%` 的范式）：
     * 插入一行会让它下方所有收藏的 line 整体 +1，不补偿就会集体错位。
     */
    async insertReadingWaypoint(editor: Editor, view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先在笔记里点一下要打路标的位置");
            return;
        }
        const text = await promptText(this.app, "插入阅读路标", "（可留空）写一句当时的感受…", "");
        if (text === null) return; // 取消 / Esc

        const mode = this.settings.waypointLineMode === "hidden" ? "hidden" : "visible";
        const line = editor.getCursor().line;
        const content = await this.app.vault.cachedRead(file);
        const before = content.split("\n");
        const { lines, insertedAt } = insertLineAfter(
            before,
            line,
            buildWaypointLine(Date.now(), text, mode)
        );
        await this.app.vault.modify(file, lines.join("\n"));
        this.bookmarkStore?.shiftLines(file.path, line + 1, 1);
        // 光标落到新行末尾，方便接着写
        editor.setCursor({ line: insertedAt, ch: (lines[insertedAt] ?? "").length });
        new Notice("已插入阅读路标");
    }

    /**
     * 在指定文件的指定行收藏 / 取消收藏。
     * 命令、右键菜单、文档内星标（P2）共用同一入口——星标只有 filePath + 行号，拿不到 Editor。
     */
    /**
     * 指定文件 + 行号上的标题**现在是否已收藏**（只读，不改任何状态）。
     *
     * 给「更好的仓库」的块操作决定菜单该显示「收藏标题」还是「取消收藏标题」——
     * 与 toggleBookmarkAt 用同一套定位（索引优先、metadataCache 兜底、行号容差），
     * 否则会出现"点了取消收藏，其实本来就没收藏"的错位。
     */
    isBookmarkedAt(filePath: string, line: number): boolean {
        if (!this.settings.bookmarksEnabled) return false;
        try {
            const headingInfo = this.headingIndex.getHeadingAtCursorForBookmark(filePath, line);
            if (!headingInfo) return false;
            return !!this.bookmarkStore.findByLocation(filePath, headingInfo.coreTitle, line);
        } catch {
            return false;
        }
    }

    async toggleBookmarkAt(filePath: string, line: number): Promise<void> {
        if (!this.settings.bookmarksEnabled) return;
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return;

        // 收藏定位不依赖重复检测口径：先查索引，查不到再读 metadataCache（未过滤）兜底，
        // 否则被层级/最短长度/忽略规则滤掉的标题会"明明是 H1 却提示不是大纲标题"。
        const headingInfo = this.headingIndex.getHeadingAtCursorForBookmark(filePath, line);
        if (!headingInfo) {
            const hint = this.headingIndex.isReady()
                ? "（把光标放到标题行或其正文内再试）"
                : "（索引尚未就绪，请稍候或执行「重建大纲索引」）";
            new Notice(`这里不是大纲标题${hint}`);
            return;
        }

        // 已收藏 → 取消（行号容差识别，覆盖往前面插入几行导致的轻微漂移）
        const existing = this.bookmarkStore.findByLocation(filePath, headingInfo.coreTitle, line);
        if (existing) {
            const label = existing.displayName || existing.title;
            this.bookmarkStore.removeNode(existing.id);
            new Notice(`已取消收藏：${label}`);
            return;
        }

        if (headingInfo.level > this.settings.bookmarkMaxLevel) {
            new Notice(
                `当前设置只收藏 H${this.settings.bookmarkMaxLevel} 及以上的大纲（这里是 H${headingInfo.level}）`
            );
            return;
        }

        // 祖先链 / 同名次序按【未过滤】的完整大纲计算：收藏的自动归档层级应反映真实文档结构，
        // 而不是被重复检测的层级过滤裁过的结构。
        const lite = this.headingIndex.getFileHeadingsLiteUnfiltered(file.path);
        const ancestorTitles = buildAncestorChain(lite, headingInfo.position.startLine);
        const occurrence = computeOccurrence(lite, headingInfo.coreTitle, headingInfo.position.startLine);

        const fpInput = await this.bookmarkStore.collectFingerprintInput(
            file.path,
            headingInfo.position.startLine,
            headingInfo.level
        );
        const contentFingerprint = buildContentFingerprint(fpInput.subHeadings, fpInput.bodyHead);
        const wordCount = await this.bookmarkStore.computeWordCount(
            file.path,
            headingInfo.position.startLine,
            headingInfo.level,
            this.settings.wordCountMode
        );

        // 归属文件夹 + 显示名：开了「收藏时选择文件夹」就弹原生风格「添加书签」弹窗。
        // 返回 null 表示用户点了「取消」，此时放弃本次收藏。
        const placement = await this.resolveBookmarkPlacement(
            file.path,
            ancestorTitles,
            headingInfo.original
        );
        if (!placement) return;
        const parentId = placement.folderId;

        const res = this.bookmarkStore.addBookmark({
            filePath: file.path,
            title: headingInfo.original,
            coreTitle: headingInfo.coreTitle,
            level: headingInfo.level,
            line: headingInfo.position.startLine,
            ancestorTitles,
            contentFingerprint,
            occurrence,
            wordCount,
        }, parentId ?? undefined);

        if (!res.ok) {
            if (res.reason === "duplicate" && res.existing) {
                new Notice(`这个大纲已经收藏过了：${res.existing.displayName || res.existing.title}`);
            }
            return;
        }

        // 用户在弹窗里改过「标题」→ 存为显示名（只影响显示，不参与定位）
        if (placement.displayName && placement.displayName !== headingInfo.original) {
            this.bookmarkStore.setDisplayName(res.bookmark.id, placement.displayName);
        }

        if (this.settings.bookmarkWriteAnchor) {
            await this.bookmarkStore.writeAnchor(res.bookmark);
        }
        await this.bookmarkStore.saveNow();
        // 收藏类接撤销栈（只接「加收藏」方向：撤销=删掉刚加的那条，干净；
        // 取消收藏本身可"再收藏一次"恢复，不必入栈）。撤销删节点后无 toast，
        // 用户可在收藏面板看到结果——避免又一个通知。
        const addedId = res.bookmark.id;
        this.noticeWithUndo(
            `已收藏：${placement.displayName || headingInfo.original}`,
            "bookmark",
            `收藏《${placement.displayName || headingInfo.original}》`,
            () => this.bookmarkStore.removeNode(addedId)
        );
    }

    /**
     * 在编辑器右键菜单里，为"光标所在的已收藏标题"追加操作项。
     * 未收藏/非标题行则完全不改动菜单，避免干扰正常使用。
     */
    private addBookmarkContextMenu(menu: Menu, editor: Editor, view: MarkdownView): void {
        if (!this.settings.bookmarksEnabled) return;
        const file = view?.file;
        if (!file) return;

        const line = editor.getCursor().line;
        const headingInfo = this.headingIndex?.getHeadingAtCursorForBookmark?.(file.path, line);
        if (!headingInfo) return;
        const bm = this.bookmarkStore?.findByLocation?.(
            file.path,
            headingInfo.coreTitle,
            headingInfo.position.startLine
        );
        if (!bm) return;

        menu.addSeparator();
        this.appendBookmarkMenuItems(menu, bm);
    }

    /**
     * 收藏操作菜单：编辑器内行尾「⋯」、阅读视图行首「⋯」、桌面右键、移动端长按
     * 全部走这里（同一套实现，避免行为漂移）。
     *
     * ⚠️ 两条血案（2026-10-16 用户报「大纲名称左侧的菜单按钮点了没用」）：
     *   1. **别用 `getHeadingAtCursor`（走重复检测口径的过滤索引）**：收藏可以收到
     *      H6 / 短标题，这些标题被重复检测规则滤掉后该方法返回 null →
     *      此前是静默 `return`，表现为「角标画得出来、点它毫无反应」。
     *      改用 `getHeadingAtCursorForBookmark`（未过滤兜底），且优先用调用方直接
     *      传进来的 coreTitle（角标本来就知道自己是谁），连索引都不依赖。
     *   2. **任何一步失败都必须给 Notice**：静默失败 = 用户以为按钮坏了（本次就是这样）。
     *
     * @param coreTitleHint 调用方已知的 coreTitle（角标/装饰都持有），传了就不查索引
     */
    openBookmarkLineMenu(
        filePath: string,
        line: number,
        x: number,
        y: number,
        coreTitleHint?: string
    ): void {
        if (!this.settings.bookmarksEnabled) {
            new Notice("收藏功能已在设置里关闭，无法操作。");
            return;
        }
        const store = this.bookmarkStore;
        // 按「同文件 + coreTitle + 行号容差」找收藏；找不到再退化为同文件同名。
        const lookup = (core: string): HeadingBookmark | null =>
            store?.findByLocation?.(filePath, core, line) ??
            store?.findByCoreTitle?.(core)?.find((b: HeadingBookmark) => b.filePath === filePath) ??
            null;

        let core = coreTitleHint ?? "";
        let bm = core ? lookup(core) : null;
        // 提示的 coreTitle 过期（标题刚被改名）时，再用当前行号反查一次真实的 coreTitle
        if (!bm) {
            const info = this.headingIndex?.getHeadingAtCursorForBookmark?.(filePath, line);
            if (info?.coreTitle && info.coreTitle !== core) {
                core = info.coreTitle;
                bm = lookup(core);
            }
        }
        if (!bm) {
            new Notice(
                core
                    ? `「${core}」不在收藏夹里（可能刚被取消收藏或标题已改名）。`
                    : "这里没有可操作的大纲标题（请点标题行上的 ⋯，或先在标题行右键）。"
            );
            return;
        }

        const menu = new Menu();
        this.appendBookmarkMenuItems(menu, bm);
        menu.showAtPosition({ x, y });
    }

    /** 收藏操作菜单项：桌面右键菜单与移动端长按菜单共用同一份实现 */
    private appendBookmarkMenuItems(menu: Menu, bm: HeadingBookmark): void {
        const label = bm.displayName || bm.title;

        menu.addItem((i) =>
            i
                .setTitle("移动到文件夹…")
                .setIcon("folder-input")
                .onClick(async () => {
                    const chosen = await BookmarkFolderPicker.choose(
                        this.app,
                        this.bookmarkStore,
                        null
                    );
                    if (chosen === undefined) return; // Esc：保持原样
                    const parent: any = chosen
                        ? this.bookmarkStore.findNode(chosen)?.node
                        : (this.bookmarkStore.getRoot() as any);
                    this.bookmarkStore.moveNode(bm.id, chosen, parent?.children?.length ?? 0);
                    new Notice(`已移动「${label}」`);
                })
        );

        menu.addItem((i) =>
            i
                .setTitle("重命名标题（保持收藏）")
                .setIcon("pencil")
                .onClick(() => {
                    void this.renameBookmarkHeading(bm);
                })
        );

        // 别名 / 显示名（v2.0.75）：只改显示，不动收藏指向（留空 = 恢复原标题）
        menu.addItem((i) =>
            i
                .setTitle(bm.displayName ? "编辑别名…" : "设置别名…")
                .setIcon("tag")
                .onClick(async () => {
                    const name = await promptText(
                        this.app,
                        "别名（显示名）",
                        "只影响显示与搜索，不改变收藏指向的位置；留空恢复原标题",
                        bm.displayName ?? bm.title
                    );
                    if (name === null) return; // Esc：保持原样
                    this.bookmarkStore.setDisplayName(bm.id, name);
                })
        );

        // 复制大纲名称：originalTitle 是收藏时的原名快照（永不改），拿不到才退回当前标题
        menu.addItem((i) =>
            i
                .setTitle("复制大纲名称")
                .setIcon("copy")
                .onClick(() => {
                    void navigator.clipboard?.writeText(bm.originalTitle || bm.title);
                    new Notice("已复制大纲名称");
                })
        );

        menu.addItem((i) =>
            i
                .setTitle("复制 Obsidian 链接")
                .setIcon("link")
                .onClick(() => {
                    const file = bm.filePath.replace(/\.md$/, "");
                    void navigator.clipboard?.writeText(`[[${file}#${bm.title}]]`);
                    new Notice("已复制链接");
                })
        );

        // 阅读状态（v2.0.61）：与面板右键菜单同一套，文档内右键 / 移动端长按都能设置
        menu.addSeparator();
        menu.addItem((i) => {
            i.setTitle("阅读状态").setIcon("book-open");
            const sub = (i as any).setSubmenu ? (i as any).setSubmenu() : null;
            if (!sub) return;
            const curState = normalizeReadState(bm.readState) ?? "unread";
            for (const s of READ_STATES) {
                sub.addItem((x: any) =>
                    x
                        .setTitle(`${READ_STATE_ICON[s]} ${READ_STATE_LABEL[s]}`)
                        .setChecked(curState === s)
                        .onClick(() => {
                            this.bookmarkStore.setReadState(bm.id, s);
                        })
                );
            }
            sub.addSeparator();
            sub.addItem((x: any) =>
                x.setTitle("设置进度…").onClick(async () => {
                    const cur = normalizeProgress(bm.progress);
                    const raw = await promptText(
                        this.app,
                        "阅读进度",
                        "0~100 的整数（留空清除进度）",
                        cur === undefined ? "" : String(cur)
                    );
                    if (raw === null) return;
                    const t = raw.trim();
                    if (!t) {
                        this.bookmarkStore.setProgress(bm.id, undefined);
                        return;
                    }
                    const p = normalizeProgress(t);
                    if (p === undefined) {
                        new Notice("请输入 0~100 的数字。");
                        return;
                    }
                    this.bookmarkStore.setProgress(bm.id, p);
                })
            );
        });

        menu.addItem((i) =>
            i
                .setTitle("取消收藏")
                .setIcon("bookmark-x")
                .onClick(() => {
                    this.bookmarkStore.removeNode(bm.id);
                    new Notice(`已取消收藏：${label}`);
                })
        );
    }

    /**
     * 借助插件重命名标题：改文档里的标题行，并**立刻**同步收藏的定位字段。
     *
     * 与"直接在文档里改字"的区别：直接改字后，要等 resolver 防抖重解析才会把收藏的
     * coreTitle 改成新值（期间靠软锚点认回，极端情况会进入失效/歧义）。
     * 这里改完文档马上把 title 与 coreTitle 一起更新，所以**必定不会失效**，
     * 文档里的虚线也保持在原位不消失。
     *
     * 注意：`originalTitle` 永不动，失效时也还能告诉用户"你当时收藏的是这个"。
     */
    async renameBookmarkHeading(bm: HeadingBookmark): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(bm.filePath);
        if (!(file instanceof TFile)) {
            new Notice("找不到源文件，无法重命名");
            return;
        }

        const newTitle = await HeadingRenameModal.prompt(this.app, bm.title);
        if (!newTitle || newTitle === bm.title) return;
        const oldTitle = bm.title;

        const content = await this.app.vault.read(file);
        const lines = content.split("\n");
        if (bm.line < 0 || bm.line >= lines.length) {
            new Notice("标题行位置已变化，请重新打开文档后再试");
            return;
        }
        const m = /^(#{1,6})\s+/.exec(lines[bm.line]);
        if (!m) {
            new Notice("该行已不是标题，已取消重命名");
            return;
        }
        // 2026-11-20 审计 O1：收藏里存的 bm.line 会随用户编辑漂移。
        // 旧实现只校验"这一行是标题"，行号漂移时改掉的是**另一个标题**且无备份。
        const currentTitle = lines[bm.line].slice(m[0].length).trim();
        if (normalize(currentTitle) !== normalize(oldTitle)) {
            new Notice("该位置已不是你收藏的标题，请重新打开文档后再试");
            return;
        }

        // 改名前先同步全库指向该标题的 [[…#旧标题]] 链接（此时目标文件仍是旧标题，
        // 便于 rewriteLinksToHeading 的唯一性守卫判断）。一次改名 = 收藏 + 链接原子级同步。
        // 注意：同文件内若也有指向该标题的链接，会在这一步被改写；因此之后必须重新读取
        // 最新内容再改标题行，否则会把这个链接修复冲掉。
        const linkFix = await rewriteLinksToHeading(this.app, bm.filePath, oldTitle, newTitle);

        const contentAfterLinks = await this.app.vault.read(file);
        const linesAfterLinks = contentAfterLinks.split("\n");
        linesAfterLinks[bm.line] = `${m[1]} ${newTitle}`;
        await this.app.vault.modify(file, linesAfterLinks.join("\n"));

        // 立刻同步收藏定位字段，不等 resolver —— 这是"改名必定不失效"的关键
        const normalized = normalize(newTitle);
        const newCore = this.settings.enableAutoClean
            ? cleanTitle(normalized, this.settings.cleanSeparators)
            : normalized;
        bm.title = newTitle;
        bm.coreTitle = newCore;
        bm.status = "ok";
        bm.updatedAt = Date.now();
        bm.lastResolvedAt = Date.now();
        this.bookmarkStore.notifyChange();
        let msg = `已重命名并保持收藏：${newTitle}`;
        if (linkFix.count > 0) msg += `；同步更新 ${linkFix.count} 处链接`;
        new Notice(msg);
    }

    /** 半自动归档：按「自动归档层级」设置，计算收藏应放入的文件夹 id（不存在则创建/复用层级） */
    private resolveAutoNestParent(filePath: string, ancestorTitles: string[]): string | undefined {
        if (this.settings.bookmarkAutoNest === "off") return undefined;
        const base = filePath.split("/").pop()?.replace(/\.md$/i, "") ?? "";
        const parts: string[] = [];
        if (this.settings.bookmarkAutoNest === "byDoc") {
            if (base) parts.push(base);
        } else {
            if (base) parts.push(base);
            for (const a of ancestorTitles) parts.push(a);
        }
        if (parts.length === 0) return undefined;
        return this.bookmarkStore.ensureFolderPath(parts) ?? undefined;
    }

    /**
     * 决定新收藏放到哪个文件夹。
     * - 开了 bookmarkAskFolder：弹文件夹选择器（像 Obsidian 书签那样，收藏时直接选），
     *   预选"上次使用"的文件夹，连按回车即可快速收藏；自动归档算出的文件夹作为默认预选。
     * - 否则：按「自动归档层级」静默归档（off 时放顶层）。
     * @returns 文件夹 id；null = 顶层。（不再返回 undefined：选择器按 Esc 也照常收藏）
     */
    /**
     * 决定收藏放哪个文件夹，并允许用户在同一步改「显示名」（对齐原生「添加书签」弹窗）。
     * - 未开启「收藏时选择文件夹」：静默按自动归档层级归档，不打扰。
     * - 开启：弹原生风格弹窗（路径只读 / 标题可改 / 文件夹可新建）。
     * @returns null = 用户点「取消」，应放弃本次收藏
     */
    private async resolveBookmarkPlacement(
        filePath: string,
        ancestorTitles: string[],
        headingTitle: string
    ): Promise<{ folderId: string | null; displayName: string } | null> {
        const auto = this.resolveAutoNestParent(filePath, ancestorTitles) ?? null;
        if (!this.settings.bookmarkAskFolder) {
            return { folderId: auto, displayName: headingTitle };
        }
        const choice = await BookmarkAddModal.choose(
            this.app,
            this.bookmarkStore,
            filePath,
            headingTitle,
            this.bookmarkLastFolderId ?? auto
        );
        // 取消 = 放弃本次收藏（与原生「添加书签」一致）
        if (!choice) return null;
        this.bookmarkLastFolderId = choice.folderId;
        return { folderId: choice.folderId, displayName: choice.title || headingTitle };
    }

    /**
     * 把一条标题加入收藏（仅"加"，不处理"已收藏则取消"）。
     * 供「从 Obsidian 书签导入」等批量场景复用，去重交给 store.addBookmark 判断。
     * 返回 "added" / "duplicate" / "skipped"（skipped = 超过收藏最大层级或功能未启用）。
     */
    async addBookmarkForHeading(
        headingInfo: HeadingInfo,
        groupId?: string
    ): Promise<"added" | "duplicate" | "skipped"> {
        if (!this.settings.bookmarksEnabled) return "skipped";
        if (headingInfo.level > this.settings.bookmarkMaxLevel) return "skipped";

        const lite = this.headingIndex.getFileHeadingsLiteUnfiltered(headingInfo.filePath);
        const ancestorTitles = buildAncestorChain(lite, headingInfo.position.startLine);
        const occurrence = computeOccurrence(lite, headingInfo.coreTitle, headingInfo.position.startLine);
        const fpInput = await this.bookmarkStore.collectFingerprintInput(
            headingInfo.filePath,
            headingInfo.position.startLine,
            headingInfo.level
        );
        const contentFingerprint = buildContentFingerprint(fpInput.subHeadings, fpInput.bodyHead);
        const wordCount = await this.bookmarkStore.computeWordCount(
            headingInfo.filePath,
            headingInfo.position.startLine,
            headingInfo.level,
            this.settings.wordCountMode
        );
        const res = this.bookmarkStore.addBookmark({
            filePath: headingInfo.filePath,
            title: headingInfo.original,
            coreTitle: headingInfo.coreTitle,
            level: headingInfo.level,
            line: headingInfo.position.startLine,
            ancestorTitles,
            contentFingerprint,
            occurrence,
            wordCount,
        }, groupId);
        if (!res.ok) return res.reason === "duplicate" ? "duplicate" : "skipped";
        if (this.settings.bookmarkWriteAnchor) {
            await this.bookmarkStore.writeAnchor(res.bookmark);
        }
        return "added";
    }

    // ===== 设置管理 =====

    async loadSettings(): Promise<void> {
        const data = await this.loadData();
        // 合并时排除 headingIndexCache（缓存数据不进 settings 对象）
        const cleanData = { ...(data as Record<string, unknown> | null) };
        delete cleanData.headingIndexCache;
        // 3.0 序4（2026-11-17）：一次性历史搬迁统一走版本化框架（settings-migrations.ts）。
        // 以前是一个个 if 散在下面 —— 每加一项设置就多一行，而且没法知道用户的 data.json 停在哪一版。
        // 注意分工：这里只搬"旧结构 → 新结构"；"防改坏"的值域归一化（字号数组 / 层级 / 条数上限）仍留在下面，
        // 因为它每次启动都要跑，不属于版本差异。
        const migrated = runSettingsMigrations(cleanData);
        this.settingsDataVersion = migrated.to;
        if (migrated.error) {
            logWarn(
                `设置迁移「${migrated.error.title}」失败：${migrated.error.message}`,
                `已停在 v${migrated.to}（当前 v${CURRENT_SETTINGS_SCHEMA}），下次启动会重试；本次先用默认值继续加载`
            );
        }
        if (migrated.needsWrite) {
            // 只写回"迁移后的原样数据"，绝不把合并了默认值的整个 settings 落盘 ——
            // 否则会把 100 多个默认值一次性焊进 data.json，以后改默认值就再也影响不到这个库。
            try {
                await this.saveData({ ...migrated.data, schemaVersion: migrated.to });
            } catch (e) {
                // 写盘失败不该让插件加载失败：迁移结果在内存里已经生效，版本号下次启动再补写
                logWarn("设置迁移结果写回 data.json 失败", describeError(e));
            }
        }
        const base = { ...migrated.data };
        // 版本号是数据文件元信息，不进 settings（否则会飘到设置面板、默认值合并与"恢复默认"里）
        delete base.schemaVersion;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, base);
        // 「标题改名同步链接」三档迁移（2026-12-07）：老 data.json 只有布尔 relinkAskOnHeadingRename。
        // 当年弹窗第三个按钮「以后都不问」把它置 false，真实效果是**关闭监听**，所以迁成 off。
        // 用 base（落盘原样）判定，不能用已合并默认值的 settings —— 那样永远是 "ask"。
        if (!this.settings.relinkOnHeadingRename) {
            this.settings.relinkOnHeadingRename = resolveRelinkMode(base as Record<string, unknown>);
        }
        // 确保新字段有默认值
        if (!this.settings.ignoredTitles) this.settings.ignoredTitles = [];
        if (!this.settings.ignoredHeadings) this.settings.ignoredHeadings = [];
        if (this.settings.minTitleLength === undefined) this.settings.minTitleLength = 5;
        if (!this.settings.excludeRegexPatterns) this.settings.excludeRegexPatterns = [];
        if (this.settings.defaultCollapsed === undefined) this.settings.defaultCollapsed = true;
        if (this.settings.highlightCrossDuplicates === undefined) this.settings.highlightCrossDuplicates = true;
        if (this.settings.detectSameFileDuplicates === undefined) this.settings.detectSameFileDuplicates = true;
        // 大纲收藏（v2.0.57+）：老版本 data.json 没有这些字段，补齐默认值
        if (this.settings.bookmarksEnabled === undefined) this.settings.bookmarksEnabled = true;
        if (this.settings.bookmarkMaxLevel === undefined) this.settings.bookmarkMaxLevel = 6;
        if (this.settings.bookmarkWriteAnchor === undefined) this.settings.bookmarkWriteAnchor = false;
        if (!this.settings.bookmarkNoteDisplay) this.settings.bookmarkNoteDisplay = "icon";
        if (this.settings.bookmarkTitleFormat !== "heading" && this.settings.bookmarkTitleFormat !== "doc-heading") {
            this.settings.bookmarkTitleFormat = "heading";
        }
        if (!this.settings.bookmarkAutoNest) this.settings.bookmarkAutoNest = "off";
        if (this.settings.bookmarkShowMarks === undefined) this.settings.bookmarkShowMarks = true;
        if (this.settings.bookmarkAskFolder === undefined) this.settings.bookmarkAskFolder = true;
        // 大纲字数（v2.0.58）：层级字号。老 data.json 没有此字段 → 补默认；
        // 有但被改坏（缺项/非数字/越界）→ 夹紧归一，避免面板字号错乱。
        this.settings.wordCountLevelFontSizes = normalizeWordCountLevelFontSizes(
            this.settings.wordCountLevelFontSizes
        );
        // 大纲目录（v2.0.61）：收录层级。老 data.json 没有此字段 → 补默认；被改坏 → 夹紧归一。
        this.settings.tocMaxLevel = normalizeTocMaxLevel(this.settings.tocMaxLevel);
        // 单标题缓存条数上限（v2026.11.03）：老 data.json 没有此字段 → 补默认；被改坏 → 夹紧归一。
        this.settings.maxEntriesPerTitle = normalizeMaxEntriesPerTitle(this.settings.maxEntriesPerTitle);
    }

    /**
     * 把当前 settings 里"影响索引口径"的字段同步给 HeadingIndex。
     * onload 与 saveSettings 必须共用这一个入口 —— 分成两份手写列表必然写漏，
     * 而漏掉的字段若同时参与 settingsFingerprint()，会导致每次启动全量重建（见 P0-4）。
     */
    private applyIndexSettings(): void {
        if (!this.headingIndex) return;
        this.headingIndex.updateSettings({
            excludePatterns: this.settings.excludePatterns,
            excludeRegexPatterns: this.settings.excludeRegexPatterns,
            minTitleLength: this.settings.minTitleLength,
            minHeadingLevel: this.settings.minHeadingLevel,
            maxHeadingLevel: this.settings.maxHeadingLevel,
            excludeSameFile: this.settings.excludeSameFile,
            detectSameFileDuplicates: this.settings.detectSameFileDuplicates,
            similarityThreshold: this.settings.similarityThreshold,
            enableSimilarityDetection: this.settings.enableSimilarityDetection,
            enableAutoClean: this.settings.enableAutoClean,
            cleanSeparators: this.settings.cleanSeparators,
            maxClusteringItems: this.settings.maxClusteringItems,
            // v2026.11.03：单标题条数上限进指纹 → 改它会作废旧缓存并重建（否则被裁掉的条目永远回不来）
            maxEntriesPerTitle: this.settings.maxEntriesPerTitle,
            ignoreFolderPatterns: this.settings.ignoreFolderPatterns,
            ignoreFilePatterns: this.settings.ignoreFilePatterns,
            ignoreTitlePatterns: this.settings.ignoreTitlePatterns,
            ignoreDateHeadings: this.settings.ignoreDateHeadings,
            ignoreTitlePrefixes: this.settings.ignoreTitlePrefixes,
            aliasMatching: this.settings.aliasMatching,
            frontmatterTitle: this.settings.frontmatterTitle,
            bodyDuplicateCheck: this.settings.bodyDuplicateCheck,
        });
    }

    async saveSettings(): Promise<void> {
        // 索引缓存已独立存储到 heading-index-cache.json，data.json 只保存 settings，
        // 因此这里直接写 settings（并排除可能残留的旧 headingIndexCache 字段）。
        const settingsPlain: Record<string, unknown> = { ...this.settings };
        delete settingsPlain.headingIndexCache;
        // 3.0 序4（2026-11-17）：每次落盘都带上结构版本号。
        // 为什么必须在 saveSettings 里补：settings.ts 的「恢复默认值」是 `structuredClone(DEFAULT_SETTINGS)`，
        // 里面没有版本号 —— 不补的话下一次启动会被判回 v0，把所有历史迁移再跑一遍（虽可重入，但白写一次盘）。
        // 用 max 而不是直接赋值：用户装回旧版插件时不能把更高版本号降下来。
        settingsPlain.schemaVersion = Math.max(this.settingsDataVersion, CURRENT_SETTINGS_SCHEMA);
        await this.saveData(settingsPlain);

        if (this.headingIndex) {
            this.applyIndexSettings();
            // 从持久化的 ignoredHeadings 派生忽略集（确保准确）并同步兼容字段
            this.settings.ignoredTitles = this.settings.ignoredHeadings.map(h => h.coreTitle || h.target);
            this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
        }

        // P1 修复：原先这里还会透传 highlightColorExact / highlightColorSimilar，
        // 而接收方 NoopHighlighter 自 2.0.50 起完全忽略入参，两个颜色唯一的实际作用是
        // 写入 --hdd-exact-bg / --hdd-similar-bg，但消费它们的 CSS 规则早已废弃 —— 设置无效。
        // 颜色选项已从设置面板移除，这里一并停止引用。

        // 同步字数统计模式到侧边栏视图
        const wcLeaves = this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
        for (const leaf of wcLeaves) {
            const view = leaf.view;
            if (view instanceof WordCountView) {
                view.updateMode(this.settings.wordCountMode);
            }
        }

        // 「作者汇总」的卡片与作品字数同样按该口径缓存，改口径要作废重算
        for (const leaf of this.app.workspace.getLeavesOfType(AUTHOR_VIEW_TYPE)) {
            if (leaf.view instanceof AuthorSummaryView) {
                leaf.view.updateMode();
            }
        }

        // 书籍条目的字数是按「文件 + 标题行号」缓存的，同样要按口径作废
        for (const leaf of this.app.workspace.getLeavesOfType(BOOK_ENTRY_VIEW_TYPE)) {
            if (leaf.view instanceof BookEntryView) {
                leaf.view.updateMode();
            }
        }

        // 编辑器内章节字数：开关 / 口径 / 剩余字数显示变化后，立刻重建所有已打开编辑器的装饰
        this.headingCountMark?.refresh();
        // 章节评分开关变化：面板角标 / 文档分要立即生效，不等下次切文件
        this.floatingToc?.refreshAll();

    }

    /**
     * #9 微信摘录预设模式：一键套用/取消套用推荐配置。
     * 推荐配置针对微信摘录场景：分隔符含中文冒号/竖线/间隔号（不含空格，避免「第一章」被拆词误判），
     * 开启别名桥接与 frontmatter 标题识别，忽略「目录/参考」等常见非文章标题。
     */
    applyWechatPreset(enabled: boolean): void {
        if (enabled) {
            this.settings.enableAutoClean = false;            // 不按空格拆词，防止「人民网评：xxx」类漏报
            this.settings.cleanSeparators = "：|｜·——–";      // 微信常见分隔符（无空格）
            this.settings.aliasMatching = true;               // 别名桥接兜底
            this.settings.frontmatterTitle = true;            // frontmatter title 纳入判定
            if (!this.settings.ignoreTitlePatterns.includes("^(目录|参考|参考资料|导言|前言|后记)$")) {
                this.settings.ignoreTitlePatterns = [
                    ...this.settings.ignoreTitlePatterns,
                    "^(目录|参考|参考资料|导言|前言|后记)$",
                ];
            }
        } else {
            // 关闭预设：恢复为与 DEFAULT_SETTINGS 一致的保守默认值（保留用户手动追加的忽略正则）
            const manual = this.settings.ignoreTitlePatterns.filter(
                p => p !== "^(目录|参考|参考资料|导言|前言|后记)$"
            );
            this.settings.enableAutoClean = DEFAULT_SETTINGS.enableAutoClean;
            this.settings.cleanSeparators = DEFAULT_SETTINGS.cleanSeparators;
            this.settings.aliasMatching = DEFAULT_SETTINGS.aliasMatching;
            this.settings.frontmatterTitle = DEFAULT_SETTINGS.frontmatterTitle;
            this.settings.ignoreTitlePatterns = manual;
        }
    }


    // ===== 公开访问方法 =====

    getHeadingIndex(): HeadingIndex {
        return this.headingIndex;
    }

    getCurrentCursorHeading(): HeadingInfo | null {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return null;

        const cursor = view.editor.getCursor();
        return this.headingIndex.getHeadingAtCursor(
            view.file?.path ?? "",
            cursor.line
        );
    }

    // ===== 索引管理 =====

    /** 抽取正文首行在文件中的 0-based 行索引（diff 内部行号 + 该值 = 文件绝对 0-based 行） */
    private contentStartOffset(info: HeadingInfo): number {
        return info.contentRange?.startLine ?? info.position.startLine + 1;
    }

    /**
     * 全量重建索引。
     *
     * 2026-10-23 用户反馈：移动端满屏「正在重建大纲索引...」，界面被 Notice 糊住点不动。
     * 三个病根一起治：
     *  ① **并发合并**：同一时刻只跑一次。启动阶段 `metadataCache.resolved` 会连发，
     *     旧实现对每次投递各起一次全库扫描、各弹一条 Notice；
     *  ② **自动触发节流**：`reason === "auto"` 且距上次不足 5s 直接丢弃 ——
     *     保证"编辑不漏"的是 `changed` 增量队列，全量重建只是兜底，不需要每次都跑；
     *  ③ **单例进度提示**：`indexProgress` 永远只占一条，跑完才收回。
     */
    async rebuildIndex(reason: "manual" | "auto" = "manual"): Promise<void> {
        if (this.rebuildInFlight) return this.rebuildInFlight;
        if (reason === "auto" && Date.now() - this.lastRebuildAt < HeadingDuplicatePlugin.AUTO_REBUILD_MIN_GAP_MS) {
            return;
        }
        this.lastRebuildAt = Date.now();
        this.rebuildInFlight = this.doRebuild().finally(() => {
            this.rebuildInFlight = null;
        });
        return this.rebuildInFlight;
    }

    private async doRebuild(): Promise<void> {
        this.indexProgress.update();
        this.statusBarItem?.setText("大纲检测 · 正在重建索引…");
        try {
            await this.headingIndex.buildFull();
            this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
            await this.saveCachedIndex();
            // 索引重建后强制刷新所有编辑器的高亮装饰
            this.highlighter.invalidate();
            this.statusBarItem?.setText("大纲检测 · 索引已重建");
            this.indexProgress.done("大纲索引重建完成！");
        } catch (e) {
            this.statusBarItem?.setText("大纲检测 · 索引重建失败");
            this.indexProgress.done("大纲索引重建失败，详情见控制台。", NOTICE_MS.important);
            throw e;
        }
    }

    /**
     * v2.0.59：清除磁盘缓存文件后从零全量重建。
     * 与 rebuildIndex() 的区别：先删掉 heading-index-cache.json，保证完全不读旧缓存、
     * 纯从源头（metadataCache）重新扫描。用于怀疑缓存损坏/口径错乱时强制刷新。
     */
    async clearCacheAndRebuild(): Promise<void> {
        // 同一件事只用一条进度提示（见 ProgressNotice）：清缓存 → 重建 → 完成，全程一条
        this.indexProgress.update("（正在清除缓存）");
        this.statusBarItem?.setText("大纲检测 · 正在清除缓存…");
        await this.cacheManager.clearCacheFile();
        this.headingIndex.reset();
        await this.rebuildIndex("manual");
    }

    /** v2.0.51：刷新所有打开的"大纲字数"视图（设置变更后即时生效） */
    refreshWordCountView(): void {
        this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE).forEach((leaf) => {
            const view = leaf.view;
            if (view && typeof (view as any).refresh === "function") {
                (view as any).refresh();
            }
        });
    }

    private scheduleSimilarRebuild(): void {
        if (this.rebuildDebounceTimer) {
            clearTimeout(this.rebuildDebounceTimer);
        }
        this.rebuildDebounceTimer = setTimeout(async () => {
            const rebuilt = await this.headingIndex.rebuildIfDirty();
            // 兜底仍写入缓存：rebuildIfDirty 现在只在「coreTitle 集合变化」时才重算相似组，
            // 但仅改正文 / 行号也会改动索引里的 position，缓存仍需落盘（否则重启后跳转行号过期）。
            // scheduleCacheSave 自带 8s 防抖，不会因此增加写盘频率。
            void rebuilt;
            this.scheduleCacheSave();
            // 相似组重建后刷新高亮
            this.highlighter.invalidate();
            // 检测新增的跨文档重复标题并主动提醒
            this.notifyNewCrossDuplicates();
            // 2026-11-02 修复「标记显示几秒后整片消失」：
            // indexVersion 在 rebuild **开始**时、以及 updateFile 清空旧条目时就已递增，
            // 编辑器读到新版本号的那一刻索引正处于"半空"状态 → 装饰被重画成空白，
            // 并且版本号已被消费 → 完成态没有任何事件再触发重画。
            // 这里在**数据确实重建完**之后主动补一次重建，把空白补回来。
            this.duplicateHeadingMark?.refresh();
            this.bookmarkEditorMark?.refresh();
        }, 3000);
    }

    /**
     * 相似度阈值 / 相似检测开关变更后的轻量刷新：只重算相似组（复用 exactMap，不重扫全库），
     * 并刷新相关视图。与 scheduleSimilarRebuild 的区别：不调用 notifyNewCrossDuplicates——
     * exact 索引未变，跨文档重复不会新增，避免阈值微调时刷出无关的「新增重复」通知。
     */
    rescheduleSimilarityOnSettingsChange(): void {
        if (this.similarSettingsTimer) clearTimeout(this.similarSettingsTimer);
        this.similarSettingsTimer = setTimeout(async () => {
            this.similarSettingsTimer = null;
            const rebuilt = await this.headingIndex.rebuildSimilarGroupsOnly();
            if (rebuilt) this.scheduleCacheSave();
            this.highlighter.invalidate();
            this.refreshBrowserView();
            this.refreshWordCountView();
        }, 300);
    }

    /** 防抖写入缓存：多次重建合并为一次磁盘写入，降低大仓库频繁保存开销 */
    private scheduleCacheSave(): void {
        if (this.cacheSaveTimer) clearTimeout(this.cacheSaveTimer);
        this.cacheSaveTimer = setTimeout(() => {
            this.cacheSaveTimer = null;
            void this.saveCachedIndex();
        }, 8000);
    }

    /**
     * 活动文件切换：离开某个文件时，立刻把它的标题写进索引。
     *
     * 为什么必须这样：索引由 `metadataCache.getFileCache()` 构建（实时，不读磁盘），
     * 但触发时机原本依赖 `vault.modify`（要落盘）或 `metadataCache.changed`（不保证触发）。
     * 于是"刚输入、还没保存"的标题不在索引里，换到别的文件再输入同一标题时查不到它，
     * 用户只能重启（重启会全量重建索引）才看得到——即"重复检测有时效问题"。
     * 这里在离开文件的当下就补一次索引，把缺口堵上。
     */
    private onActiveFileSwitched(): void {
        const cur = this.app.workspace.getActiveFile()?.path ?? null;
        const prev = this.lastActiveFilePath;
        this.lastActiveFilePath = cur;
        if (!prev || prev === cur) return;
        this.indexFileNow(prev);
    }

    /** 立刻重索引单个文件：绕过 300ms 脏队列，保证切换后即可被跨文档查到 */
    private indexFileNow(filePath: string): void {
        if (!this.headingIndex?.isReady?.()) return;
        const f = this.app.vault.getAbstractFileByPath(filePath);
        if (f instanceof TFile && f.extension === "md") {
            void this.headingIndex.updateFile(f);
        }
    }

    /**
     * H3 修复：把待重索引的文件路径加入脏队列。
     * 同一文件在合并窗口内的多次变更只重索引一次；批量保存时多个文件合并为一次批处理，
     * 避免每个文件各自 removeFile + indexFile 造成的高频重复开销。
     */
    private enqueueDirtyFile(filePath: string): void {
        this.dirtyQueue.add(filePath);
        if (this.dirtyQueueTimer) {
            clearTimeout(this.dirtyQueueTimer);
        }
        this.dirtyQueueTimer = setTimeout(() => {
            this.dirtyQueueTimer = null;
            void this.flushDirtyQueue();
        }, HeadingDuplicatePlugin.DIRTY_QUEUE_DELAY_MS);
    }

    /** 批量处理脏队列：重索引所有排队文件，再统一触发相似组重建与状态栏刷新 */
    private async flushDirtyQueue(): Promise<void> {
        if (this.dirtyQueue.size === 0) return;
        const paths = Array.from(this.dirtyQueue);
        this.dirtyQueue.clear();
        for (const p of paths) {
            const f = this.app.vault.getAbstractFileByPath(p);
            if (f instanceof TFile && f.extension === "md") {
                await this.headingIndex.updateFile(f);
            }
        }
        this.scheduleSimilarRebuild();
        // 索引条目已经落地（exactMap 就绪）→ 立刻补画，不必再等相似组那 3 秒，
        // 否则重建窗口里被清掉的标记会空白好一会儿（2026-11-02）
        this.duplicateHeadingMark?.refresh();
        this.bookmarkEditorMark?.refresh();
        this.updateStatusBar();
    }

    /** 记录某文件变更前已有的跨库重复标题（coreTitle 集合） */
    private captureBeforeState(file: TFile): void {
        const before = new Set<string>();
        for (const h of this.headingIndex.getFileHeadings(file.path)) {
            if (this.headingIndex.getCrossDuplicate(file.path, h.coreTitle)) {
                before.add(h.coreTitle);
            }
        }
        this.pendingBeforeStates.set(file.path, before);
    }

    /**
     * 重建索引后，找出"本次变更新增"的跨库重复标题并弹通知。
     *
     * 通知收敛（2026-11-17）：原来对每个文件各弹一条「✅ 已收录过 / ⚠️ 相似标题」
     * Notice，批量导入十几篇笔记时就堆十几条遮住正文（用户实机截图）。现在改为
     * **整批收集 → 逐条记任务（信息不丢）→ 合并成至多一条带自动消失的 Notice**：
     * 单条保留原详情与「查看原文档」，多条只报分类计数并引导去任务板逐条看。
     */
    private notifyNewCrossDuplicates(): void {
        if (!this.settings.highlightCrossDuplicates) return; // 关闭跨文档高亮时不再提醒
        if (this.pendingBeforeStates.size === 0) return;

        const items: CrossDupNoticeItem[] = [];
        for (const [filePath, beforeSet] of this.pendingBeforeStates) {
            const infos = this.headingIndex.getFileHeadings(filePath);
            // 同一文件同一 core 可能多行：合并计数，避免把"本文件另有 N 处"算成 N 条独立提醒
            const perFileCount = new Map<string, number>();
            for (const h of infos) {
                const cross = this.headingIndex.getCrossDuplicate(filePath, h.coreTitle);
                if (!cross) continue; // 非跨库重复不提醒
                if (beforeSet.has(h.coreTitle)) continue; // 变更前已是重复，不算新增
                perFileCount.set(h.coreTitle, (perFileCount.get(h.coreTitle) ?? 0) + 1);
            }
            for (const [coreTitle, status, count] of Array.from(perFileCount, ([k, v]) => [k, this.headingIndex.getCrossDuplicate(filePath, k) ?? "exact", v] as const)) {
                const other = this.findOtherFile(coreTitle, filePath, status);
                items.push({
                    coreTitle,
                    status,
                    filePath,
                    otherFilePath: other?.filePath,
                    otherLine: other?.position.startLine,
                    totalInLibrary: this.headingIndex.getExactDuplicates(coreTitle).length,
                    sameFileExtra: count - 1,
                });
            }
        }
        this.pendingBeforeStates.clear();
        if (items.length === 0) return;

        // 任务仍逐条记录：收敛的只是通知，不是数据。想细看的人去任务板，每条都能跳原文档。
        this.recordCrossDuplicateTasks(items);

        const plan = buildCrossDuplicateNoticePlan(items);
        if (!plan) return;
        const actions: Array<{ name: string; callback: () => void }> = [];
        if (plan.jumpTarget) {
            const target = plan.jumpTarget;
            actions.push({
                name: "查看原文档",
                callback: () => {
                    void this.jumpToHeading(target.filePath, target.line);
                },
            });
        }
        if (plan.showTaskBoard) {
            actions.push({ name: "查看任务", callback: () => { void this.activateTaskBoardView(); } });
        }
        // duration 必传：原先带 actions 却没传时长 → Notice 不自动消失，是刷屏的直接原因
        new Notice(plan.text, { duration: NOTICE_MS.actionable, actions } as any);
        this.updateTaskStatusBar();
    }

    /** 把本批跨库重复逐条记入待处理任务（收敛通知时保持数据完整） */
    private recordCrossDuplicateTasks(items: CrossDupNoticeItem[]): void {
        if (!this.settings.taskTracking) return;
        for (const item of items) {
            this.taskManager.addOrUpdate({
                coreTitle: item.coreTitle,
                original: item.coreTitle,
                filePath: item.filePath,
                otherFilePath: item.otherFilePath,
                otherLine: item.otherLine,
                source: "cross",
                kind: item.status,
            });
        }
        this.updateTaskStatusBar();
    }

    /** 在重复组中找一个"其它文件"的标题位置，用于跳转 */
    private findOtherFile(
        coreTitle: string,
        filePath: string,
        status: "exact" | "similar"
    ): HeadingInfo | undefined {
        if (status === "exact") {
            return this.headingIndex.getExactDuplicates(coreTitle).find((i) => i.filePath !== filePath);
        }
        return this.headingIndex.getSimilarGroup(coreTitle).find((i) => i.filePath !== filePath);
    }

    /** 跳转到指定文件的某一行（标题处） */
    async jumpToHeading(filePath: string, line: number): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return;
        // 若原文档已打开则复用对应标签页，否则新建标签页（不覆盖当前编辑）
        const existing = this.app.workspace
            .getLeavesOfType("markdown")
            .find((l) => (l.getViewState().state as { file?: string } | null)?.file === filePath);
        const leaf = existing ?? this.app.workspace.getLeaf(true);
        await leaf.openFile(file, { active: true });
        const view = leaf.view;
        if (view instanceof MarkdownView) {
            view.editor.setCursor({ line, ch: 0 });
            view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
        }
        // 跳转后主动刷新字数视图，确保目标文档的重复标记（含同文档重复）立即显示
        this.refreshWordCountView();
    }

    /**
     * 缺口 E：粘贴内容时，提取其中的标题行，逐一判定在库里是否已收录（跨文档重复），
     * 命中则弹一条**持久**通知（默认 8 秒），且每次粘贴独立判断、不做防抖合并，避免错过。
     */
    private handlePasteCheck(file: TFile, text: string): void {
        const collected = this.detectPastedCollected(file, text);
        if (collected.length === 0) return;
        this.recordPasteTasks(file, collected);

        // #3 粘贴 Notice 升级为可点击：每个重复标题提供「查看原文档 / 忽略此标题」按钮
        const el = createEl("div", { cls: "hd-paste-notice" });
        if (collected.length === 1) {
            const c = collected[0];
            const target = c.hits[0] ?? c.same[0];
            let msg: string;
            if (c.hits.length > 0) {
                const files = [...new Set(c.hits.map((h) => h.filePath.split("/").pop() ?? h.filePath))];
                const where = files.length <= 2 ? `《${files.join("》《")}》` : `共 ${files.length} 篇文档`;
                msg =
                    c.same.length > 0
                        ? `📚《${c.title}》你之前已收录过（在${where}），且本文档内还有 ${c.same.length} 处同名标题。`
                        : `📚《${c.title}》你之前已收录过（在${where}）。这次粘贴不会重复创建。`;
            } else {
                msg = `🔁《${c.title}》在本文档内已有 ${c.same.length} 处同名标题。`;
            }
            el.createSpan({ text: msg, cls: "hd-paste-notice-msg" });
            this.appendPasteActions(el, c.title, file, target);
        } else {
            const preview = collected
                .slice(0, 3)
                .map((c) => `《${c.title}》`)
                .join("、");
            const tail = collected.length > 3 ? ` 等 ${collected.length} 个` : `${collected.length} 个`;
            el.createSpan({
                text: `📚 这 ${tail}标题与库内或本文档重复：${preview}${collected.length > 3 ? " 等" : ""}。`,
                cls: "hd-paste-notice-msg",
            });
            // 多标题时列出每个标题的「查看」入口（忽略按钮仅在单标题时提供，避免误点）
            const list = el.createEl("div", { cls: "hd-paste-notice-list" });
            for (const c of collected) {
                const target = c.hits[0] ?? c.same[0];
                const row = list.createEl("div", { cls: "hd-paste-notice-row" });
                row.createSpan({ text: `《${c.title}》`, cls: "hd-paste-notice-title" });
                this.appendPasteActions(row, c.title, file, target, true);
            }
        }
        new Notice(el as unknown as DocumentFragment, NOTICE_MS.important);

        // 粘贴后刷新状态栏与文档内横幅（本文档可能刚产生新的待处理任务）
        this.updateStatusBar();
        this.docBanner?.refresh();
    }

    // ===== S1：从粘贴文本抽取标题 / 判定已收录 / 记录任务（供前置拦截复用） =====

    /** 从粘贴文本中抽取"看起来像标题"的字符串（兼容 # 语法 / 书名号包裹 / 链接文本） */
    private extractPastedTitles(text: string): string[] {
        const lines = text.split(/\r?\n/);
        const titles: string[] = [];
        const looksLikeTitle = (s: string): boolean => {
            const t = s.trim();
            if (t.length < 5 || t.length > 120) return false;
            if (/[。！？!?；;：]\s*$/.test(t)) return false; // 句末标点
            if (/[。！？!?]\s/.test(t)) return false; // 含正文句子停顿
            const inner = t.replace(/^[《『"「]\s*/, "").replace(/[\s》』"」]+$/, "");
            return inner.length >= 3;
        };
        for (const line of lines) {
            const m = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
            if (m) {
                const title = m[2].trim();
                if (title.length >= (this.settings.minTitleLength ?? 1)) {
                    titles.push(title);
                    continue;
                }
            }
            if (!lines[0]) continue;
            const firstNonEmpty = lines.map((l) => l.trim()).find((l) => l.length > 0) ?? "";
            if (line === firstNonEmpty && looksLikeTitle(line)) {
                const stripped = line
                    .replace(/^[《『"「]\s*/, "")
                    .replace(/[\s》』"」]+$/, "")
                    .replace(/^\[(\s*.*?\s*)\]\([^)]+\)\s*$/, "$1"); // [标题](url) → 标题
                if (stripped.length >= (this.settings.minTitleLength ?? 1)) {
                    titles.push(stripped);
                }
            }
        }
        return titles;
    }

    /** 判定粘贴文本中的标题是否"已收录"，返回命中列表（纯查询，无副作用） */
    private detectPastedCollected(file: TFile, text: string): PasteHit[] {
        if (!this.headingIndex.isReady()) return [];
        const titles = this.extractPastedTitles(text);
        if (titles.length === 0) return [];
        const seen = new Set<string>();
        const collected: PasteHit[] = [];
        for (const t of titles) {
            if (seen.has(t)) continue;
            seen.add(t);
            const hits = this.headingIndex.findCollectedElsewhere(file.path, t);
            const same =
                this.settings.detectSameFileDuplicates &&
                this.headingIndex.detectSameFileDuplicatesEnabled()
                    ? this.headingIndex.sameFileDuplicates(
                          file.path,
                          this.headingIndex.computeCoreTitle(t) ?? normalize(t),
                          -1
                      )
                    : [];
            if (hits.length > 0 || same.length > 0) {
                collected.push({ title: t, hits, same });
            }
        }
        return collected;
    }

    /** 将粘贴命中的标题记录为待处理任务（taskTracking 开启时；同一标题不重复记录） */
    private recordPasteTasks(file: TFile, collected: PasteHit[]): void {
        if (!this.settings.taskTracking) return;
        const now = Date.now();
        for (const c of collected) {
            const target = c.hits[0] ?? c.same[0];
            this.taskManager.addOrUpdate({
                coreTitle: this.headingIndex.computeCoreTitle(c.title) ?? normalize(c.title),
                original: c.title,
                filePath: file.path,
                otherFilePath: target?.filePath,
                otherLine: target?.position.startLine,
                source: "paste",
                kind: "exact",
            });
            // 协调 input 防抖：本次粘贴已提示的标题，3 秒内手动输入检测不再重复弹窗
            this.inputNotifiedRecently.set(
                this.headingIndex.computeCoreTitle(c.title) ?? normalize(c.title),
                now
            );
        }
        this.updateTaskStatusBar();
    }

    /**
     * 缺口 E2（v2.0.50）：手动输入检测。
     * 思路：记录上一个快照里"已是标题"的 coreTitle 集合，本帧 diff 出"新增标题行"，
     * 仅对新增且库里已收录的标题弹一次警告。避免键入过程中每行持续触发、也避免
     * 对文档既有的旧重复标题刷屏。
     */
    private inputSnapshot: Map<string, Map<string, number>> = new Map(); // filePath → (coreTitle → 出现次数)
    private inputNotifiedRecently: Map<string, number> = new Map(); // coreTitle → 上次提示时间戳
    /** 输入检测防抖计时器（按文档路径），把连续按键合并为一次扫描 */
    private inputCheckTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
    /** 输入检测实际执行次数（自检用：为 0 说明 editor-change 根本没触发到检测） */
    private inputCheckRuns = 0;

    /**
     * 输入检测调度：连续键入时每个按键都会触发 editor-change，
     * 若每次都全量遍历文档会明显拖慢输入体验。这里做 150ms 防抖合并扫描。
     */
    private scheduleInputCheck(file: TFile, editor: Editor): void {
        const path = file.path;
        const existing = this.inputCheckTimers.get(path);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
            this.inputCheckTimers.delete(path);
            this.handleInputCheck(file, editor);
        }, 150);
        this.inputCheckTimers.set(path, timer);
    }

    /** 扫描文档中全部 # 标题行，返回 coreTitle → 出现次数 */
    /**
     * 自检：把"为什么输入重复标题没弹警告"相关的状态一次性列出来。
     * 用法：把光标放到那个标题行上，执行「重复检测自检」命令，
     * 把弹出来的内容发我，即可精确定位是哪一环断了（开关 / 索引 / 层级 / 命中）。
     */
    /** v2.0.61：改为 public —— 命令注册已拆到 commands.ts，需要调用它。 */
    runDuplicateSelfCheck(): void {
        const s = this.settings;
        const idx: any = this.headingIndex;
        const ready = !!idx?.isReady?.();
        const all: HeadingInfo[] = idx?.getAllHeadings?.() ?? [];

        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file ?? null;
        const editor = view?.editor ?? null;

        let core = "";
        let crossHits = 0;
        let inThisFile = 0;
        if (file && editor) {
            const line = editor.getCursor().line;
            const hi = idx?.getHeadingAtCursor?.(file.path, line);
            core = hi?.coreTitle ?? "";
            if (core) {
                crossHits = (idx?.findCollectedElsewhere?.(file.path, core) ?? []).length;
                inThisFile = all.filter(
                    (h: HeadingInfo) => h.filePath === file.path && h.coreTitle === core
                ).length;
            }
        }

        const lines = [
            `① 开关：输入提醒=${s.notifyOnInput}｜同文档重复=${s.detectSameFileDuplicates}｜跨文档=${s.highlightCrossDuplicates}`,
            `② 过滤：层级范围=H${s.minHeadingLevel}~H${s.maxHeadingLevel}｜最短标题=${s.minTitleLength ?? 1}｜自动清洗=${s.enableAutoClean}`,
            `③ 索引：就绪=${ready}｜标题总数=${all.length}`,
            `④ 输入检测已运行 ${this.inputCheckRuns} 次（为 0 = 编辑事件没进来）`,
            core
                ? `⑤ 当前标题 core=《${core}》｜跨文档命中=${crossHits}｜本文件条数=${inThisFile}`
                : "⑤ 当前光标不在标题行上（请把光标放到标题行再运行）",
            `判断：跨文档命中>0 或 本文件条数≥2 才应弹警告。`,
        ];
        const text = lines.join("\n");
        console.log("[重复检测自检]\n" + text);
        new Notice(text, NOTICE_MS.actionable);
    }

    private scanDocCores(editor: Editor): Map<string, number> {
        // 性能：改用 lineCount + getLine 逐行读取，避免 getValue() 拼接整篇文档
        // 产生的大字符串分配与随后的 split 数组分配（大文档下每次按键都会触发）。
        const cur = new Map<string, number>();
        const total = editor.lineCount();
        for (let i = 0; i < total; i++) {
            const line = editor.getLine(i);
            const m = /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
            if (!m) continue;
            const title = m[2].trim();
            if (title.length < (this.settings.minTitleLength ?? 1)) continue;
            const core = this.headingIndex.computeCoreTitle(title);
            if (core) cur.set(core, (cur.get(core) ?? 0) + 1);
        }
        return cur;
    }

    /**
     * 打开/切换文档时预置输入检测快照。
     * 不预置的话，新打开文档后第一次编辑会把文档里本来就有的标题全部当成"新增"，
     * 于是弹出一堆"你刚输入的 X 库里已收录过"的误报。
     */
    private initInputSnapshot(file: TFile): void {
        if (!this.headingIndex.isReady()) return;
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const editor = view?.file?.path === file.path ? view.editor : null;
        if (!editor) return;
        this.inputSnapshot.set(file.path, this.scanDocCores(editor));
    }

    private handleInputCheck(file: TFile, editor: Editor): void {
        if (!this.headingIndex.isReady()) return;
        this.inputCheckRuns++;
        const path = file.path;
        const prev = this.inputSnapshot.get(path) ?? new Map<string, number>();

        // 当前文档所有 # 标题行（记录每个 core 出现的次数，用于判断同文档重复）
        const cur = this.scanDocCores(editor);

        // diff 出两类变化：
        //   added     —— 上一帧没有、本帧才出现的标题（键入/粘贴了一个全新标题）
        //   increased —— 上一帧已有、本帧出现次数变多（把文档里已有的标题又复制/粘贴了一份）
        // 旧实现只认 added，导致"复制已有标题再粘贴"这类同文档重复完全检测不到。
        const changed: string[] = [];
        for (const [core, cnt] of cur) {
            const before = prev.get(core) ?? 0;
            if (before === 0 || cnt > before) changed.push(core);
        }
        // 更新快照
        this.inputSnapshot.set(path, new Map(cur));

        if (changed.length === 0) {
            // 编辑可能删除已存在的重复标题，使本文档同文档重复状态变化，仍刷新横幅
            this.docBanner?.refresh();
            return;
        }

        const now = Date.now();
        for (const core of changed) {
            // 3 秒内同一 coreTitle 不重复提示（跨文档防抖）
            const last = this.inputNotifiedRecently.get(core) ?? 0;
            if (now - last < 3000) continue;

            const hits = this.headingIndex.findCollectedElsewhere(path, core);
            // 同文档重复：本文档内已有同名标题（本次新增的是第二个及以上）
            const sameInDoc =
                this.settings.detectSameFileDuplicates &&
                this.headingIndex.detectSameFileDuplicatesEnabled() &&
                (cur.get(core) ?? 0) >= 2;
            if (hits.length === 0 && !sameInDoc) continue;

            this.inputNotifiedRecently.set(core, now);

            // 记录为待处理任务（taskTracking 开启时；同一标题不重复记录）
            if (this.settings.taskTracking) {
                this.taskManager.addOrUpdate({
                    coreTitle: core,
                    original: core,
                    filePath: path,
                    otherFilePath: hits[0]?.filePath ?? (sameInDoc ? path : undefined),
                    otherLine: hits[0]?.position.startLine,
                    source: "input",
                    kind: "exact",
                });
                this.updateTaskStatusBar();
            }

            const el = createEl("div", { cls: "hd-paste-notice" });
            if (hits.length > 0) {
                const where = [
                    ...new Set(hits.map((h) => h.filePath.split("/").pop() ?? h.filePath)),
                ];
                const whereText =
                    where.length <= 2 ? `《${where.join("》《")}》` : `共 ${where.length} 篇文档`;
                el.createSpan({
                    text: `⚠️ 你刚输入的《${core}》库里已收录过（在${whereText}）。`,
                    cls: "hd-paste-notice-msg",
                });
            } else {
                el.createSpan({
                    text: `🔁 你刚输入的《${core}》在本文档内已有同名标题。`,
                    cls: "hd-paste-notice-msg",
                });
            }
            this.appendPasteActions(el, core, file, hits[0] ?? undefined);
            new Notice(el as unknown as DocumentFragment, NOTICE_MS.important);
        }

        this.updateStatusBar();
        this.docBanner?.refresh();
    }

    /** #3 在粘贴提示里追加「查看原文档 / 忽略此标题」按钮 */
    private appendPasteActions(
        parent: HTMLElement,
        title: string,
        file: TFile,
        target: HeadingInfo | undefined,
        skipIgnore = false
    ): void {
        const actions = parent.createEl("span", { cls: "hd-paste-notice-actions" });
        const viewBtn = actions.createEl("button", { text: "查看原文档", cls: "hd-paste-btn" });
        viewBtn.addEventListener("click", () => {
            if (target) this.jumpToHeading(target.filePath, target.position.startLine);
        });
        if (!skipIgnore) {
            const ignoreBtn = actions.createEl("button", { text: "忽略此标题", cls: "hd-paste-btn hd-paste-btn-warn" });
            ignoreBtn.addEventListener("click", async () => {
                const info: HeadingInfo = {
                    original: title,
                    normalized: normalize(title),
                    coreTitle: this.headingIndex.computeCoreTitle(title),
                    level: 1,
                    filePath: file.path,
                    position: { startLine: 0, startCol: 0, endLine: 0, endCol: 0 },
                };
                await this.ignoreHeading(info);
            });
        }
    }

    /** 缺口 E：状态栏常驻显示当前文档"已收录 N 处"，不依赖编辑器可见性 */
    private updateStatusBar(): void {
        if (!this.statusBarItem) return;
        if (!this.settings.statusBarCollectedCount) {
            // 关闭时回退到就绪态提示
            this.statusBarItem.setText("大纲检测 · 就绪");
            return;
        }
        if (!this.headingIndex.isReady()) {
            this.statusBarItem.setText("大纲检测 · 索引中…");
            return;
        }
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") {
            this.statusBarItem.setText("📚 无活动文档");
            return;
        }
        const infos = this.headingIndex.getFileHeadings(file.path);
        let count = 0;
        const matchedTitles = new Set<string>();
        for (const h of infos) {
            const hits = this.headingIndex.findCollectedElsewhere(file.path, h.original);
            if (hits.length > 0) {
                count++;
                matchedTitles.add(h.coreTitle);
            }
        }
        if (count === 0) {
            this.statusBarItem.setText("📚 本文暂无已收录标题");
        } else {
            this.statusBarItem.setText(`📚 本文 ${count} 处已收录过`);
        }
    }

    /** 设置项切换 statusBarCollectedCount 时调用：立即刷新可见性 */
    updateStatusBarVisibility(): void {
        this.updateStatusBar();
    }

    /** 打开待处理任务列表（重复标题提醒日志） */
    openTaskModal(): void {
        if (!this.taskManager) return;
        new DuplicateTaskModal(
            this.app,
            this.taskManager,
            (filePath, line) => {
                void this.jumpToHeading(filePath, line ?? 0);
            },
            {
                // 待办清单原先只能跳转，发现重复还得切到重复浏览器才能对比/合并
                onDiff: (t) => {
                    const infos = sortRelatedPreferred(
                        this.headingIndex?.getAllRelated?.(t.coreTitle) ?? [],
                        t.filePath
                    );
                    if (infos.length < 2) {
                        new Notice("该标题当前索引中不足 2 处位置，无法对比（可先重建索引）。");
                        return;
                    }
                    void this.openDirectContentDiff(infos);
                },
                onMerge: (t) => {
                    const infos = sortRelatedPreferred(
                        this.headingIndex?.getAllRelated?.(t.coreTitle) ?? [],
                        t.filePath
                    );
                    if (infos.length < 2) {
                        new Notice("该标题当前索引中不足 2 处位置，无法合并。");
                        return;
                    }
                    void this.mergeExporter.previewAndMerge(infos[0], infos);
                },
            }
        ).open();
    }

    /** 刷新待处理任务状态栏显示（待处理任务数） */
    updateTaskStatusBar(): void {
        if (!this.taskStatusBarItem || !this.taskManager) return;
        const show = this.settings.taskTracking && this.settings.statusBarTaskCount;
        if (!show) {
            this.taskStatusBarItem.setText("");
            this.taskStatusBarItem.toggleClass("is-hidden", true);
            return;
        }
        const pending = this.taskManager.getPendingCount();
        this.taskStatusBarItem.toggleClass("is-hidden", false);
        this.taskStatusBarItem.toggleClass("has-pending", pending > 0);
        const threshold = this.settings.taskAlertThreshold ?? 0;
        this.taskStatusBarItem.toggleClass("hd-task-alert", threshold > 0 && pending >= threshold);
        this.taskStatusBarItem.setText(
            pending > 0 ? `📋 待办 ${pending}` : "📋 待办 0"
        );
    }

    /** 获取待处理任务管理器（设置面板/其它模块使用） */
    getTaskManager(): TaskManager {
        return this.taskManager;
    }

    /** 刷新当前文档内提醒横幅（设置面板切换横幅开关/折叠状态时调用） */
    refreshDocBanner(): void {
        this.docBanner?.refresh();
    }

    /** 设置页改完编辑工具栏后立即重绘 */
    refreshEditorToolbar(): void {
        this.editorToolbar?.refresh();
    }

    /** 命令：收起 / 展开编辑工具栏 */
    toggleEditorToolbar(): void {
        this.editorToolbar?.toggleCollapsed();
    }

    /** 刷新文档内收藏标记（设置面板切换下划线浓度 / 显示时机时调用，立即生效） */
    refreshBookmarkMarks(): void {
        this.bookmarkEditorMark?.refresh();
        this.bookmarkMarker?.refresh();
        // 重复标记与收藏标记共用同一批设置入口（浓度/显示时机），一并刷新
        this.duplicateHeadingMark?.refresh();
    }

    /** 状态栏点击：弹可观测面板（来源/耗时/重建次数/命中率/缓存大小/统计） */
    private async openCachePanel(): Promise<void> {
        const idx = this.headingIndex;
        if (!idx.isReady()) {
            new Notice("大纲索引尚未就绪。");
            return;
        }
        const stats = idx.getStats();
        const srcMap: Record<string, string> = {
            cache: "✅ 命中缓存（未重建）",
            rebuild: "🔄 全量重建（缓存失效/无缓存）",
            none: "⚪ 无缓存",
        };
        const source = srcMap[idx.cacheLoadedFrom] ?? "未知";
        const savedAt = idx.cacheSavedAt
            ? new Date(idx.cacheSavedAt).toLocaleString("zh-CN")
            : "（本次尚未写盘）";
        const loadMs = idx.lastCacheLoadDurationMs
            ? `${idx.lastCacheLoadDurationMs} ms`
            : "—";
        const rebuildMs = idx.lastRebuildDurationMs
            ? `${idx.lastRebuildDurationMs} ms`
            : "—";
        const totalLookups = idx.cacheHitCount + idx.cacheMissCount;
        const hitRate =
            totalLookups > 0
                ? `${Math.round((idx.cacheHitCount / totalLookups) * 100)}%`
                : "（暂无数据）";
        const cacheSize = await this.cacheManager.getCacheSizeKB();

        const lines = [
            `缓存来源：${source}`,
            `上次写盘：${savedAt}`,
            `缓存大小：${cacheSize} KB`,
            `本次缓存加载耗时：${loadMs}`,
            `上次全量重建耗时：${rebuildMs}`,
            `重建次数（本次启动）：${idx.rebuildCount}`,
            `缓存命中率：${hitRate}（命中 ${idx.cacheHitCount} / 未命中 ${idx.cacheMissCount}）`,
            `标题总数：${stats.totalHeadings}`,
            `精确重复组：${stats.exactDupGroups}`,
            `跨文档重复标题：${stats.crossDocTitles}`,
            `相似组：${stats.similarGroups}`,
        ];

        const el = createEl("div", { cls: "hd-cache-panel" });
        el.createSpan({ text: "📊 大纲索引可观测面板", cls: "hd-cache-panel-title" });
        const pre = el.createEl("pre", { cls: "hd-cache-panel-body", text: lines.join("\n") });
        const copyBtn = el.createEl("button", { text: "复制诊断信息", cls: "hd-paste-btn" });
        copyBtn.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(lines.join("\n"));
                new Notice("已复制诊断信息到剪贴板。", NOTICE_MS.normal);
            } catch {
                new Notice("复制失败，请手动选择文本。", NOTICE_MS.normal);
            }
        });
        new Notice(el as unknown as DocumentFragment, NOTICE_MS.actionable);
    }

    private async loadCachedIndex(): Promise<boolean> {
        return await this.cacheManager.load();
    }

    /**
     * 写索引缓存。
     *
     * 缺陷审查 X-3：过去直接把 cacheManager.save() 的异常抛给调用方——6 个调用点里
     * 有 5 个是 `await this.saveCachedIndex()` 之后紧跟"横幅销毁 / console 还原 / 视图摘除"，
     * 一旦写盘失败（磁盘满、权限、同步盘锁文件），后面的清理全部被跳过，退出时留下脏状态。
     * 写缓存失败不该改变业务结果，所以在这里收口并降级为一条日志，返回是否成功。
     */
    private async saveCachedIndex(): Promise<boolean> {
        try {
            await this.cacheManager.save();
            return true;
        } catch (e) {
            console.error("[HDD] 写入索引缓存失败（不影响本次会话，下次启动会重建）:", e);
            return false;
        }
    }

    /**
     * 启动后让「缓存索引」与「库里的真实文件」对账（补录缓存缺失的文件）。
     *
     * 见 HeadingIndex.indexMissingCandidateFiles 的注释：饥饿比例只能拦下低于 50% 的极端残缺，
     * 实测事故是 60.4%（313/518）会被当完好缓存放过，于是 171 个文件 / 715 条标题永久漏检。
     * 对账是 O(文件数) 的内存扫描 + 只索引真正缺失的文件，正常库上开销接近于零。
     */
    private async reconcileIndexWithVault(): Promise<void> {
        try {
            // 正向：补录缓存里缺的文件
            const added = await this.headingIndex.indexMissingCandidateFiles();
            // 反向（缺陷审查 03-1）：清掉库里已不存在的路径。目录在插件停用期间被删/移走时
            // 没有任何事件可捕获，缓存会一直留着这批幽灵标题，直到下次手动全量重建。
            // 空库直接跳过，避免"库还没加载完"时把整份缓存误判成全脏。
            const files = this.app.vault.getMarkdownFiles();
            const pruned = files.length > 0
                ? this.headingIndex.pruneMissingFiles(new Set(files.map((f) => f.path)))
                : 0;
            if (added <= 0 && pruned <= 0) return;
            // 2026-11-25：正常补录不该刷 warn（真机日志每次启动刷 33 条）；降为 debug，
            // 异常路径下面的 console.error 保持不变。
            console.debug(
                `[HDD] 索引缓存与全库对账：补录 ${added} 个文件、清理 ${pruned} 个已不存在路径`
            );
            await this.headingIndex.rebuildSimilarGroupsOnly();
            await this.saveCachedIndex();
            this.highlighter.invalidate();
            this.updateStatusBar();
            this.forceRefreshViews();
            this.refreshBookmarkMarks();
        } catch (e) {
            console.error("[HDD] 索引缓存与全库对账失败:", e);
        }
    }

    // ===== 视图管理 =====

    /**
     * 取「放置面板的 leaf」：优先右侧栏，取不到时回退到主区新建标签，最后才放弃。
     *
     * 为什么不再各处直接 `workspace.getRightLeaf(false)`：**移动端**（用户 2026-10-05 报
     * 「手机上点按钮没用」）与受限布局下它可能返回 null，而原来的写法是 `if (leaf) {…}` —— 静默跳过，
     * 用户点完屏幕上**什么都不发生**，既打不开也拿不到提示，无从判断是插件坏了还是没生效。
     * 这里保证「要么打开，要么明确告知」。
     */
    private viewLeaf(): WorkspaceLeaf | null {
        const { workspace } = this.app;
        const right = workspace.getRightLeaf(false);
        if (right) return right;
        // 移动端右栏可能不可用（无右抽屉/被折叠）：退回主区标签页，移动端同样支持标签
        const tab = workspace.getLeaf("tab");
        if (tab) return tab;
        new Notice("无法打开面板：当前布局下找不到可用的视图位置，请新建一个标签页后重试。", NOTICE_MS.important);
        return null;
    }

    /**
     * 悬浮大纲 ⋯ →「大纲字数」（2026-11-15 OD-15）。
     * 字数视图没有注册命令，浮层只能通过这个方法打开，行为与启动器入口一致。
     */
    openWordCountView(): void {
        void this.activateWordCountView();
    }

    /**
     * 收藏指定行到指定分组（OD-15 ②「收藏到指定分组…」用）。
     * 与 `toggleBookmarkAt` 的唯一区别：**只加不取消**，且能指定归属分组；
     * 软锚点装配整段复用 `addBookmarkForHeading`，不在两处各写一份。
     */
    async addBookmarkAtGroup(
        filePath: string,
        line: number,
        groupId?: string
    ): Promise<"added" | "duplicate" | "skipped"> {
        if (!this.settings.bookmarksEnabled) return "skipped";
        const headingInfo = this.headingIndex.getHeadingAtCursorForBookmark(filePath, line);
        if (!headingInfo) return "skipped";
        return this.addBookmarkForHeading(headingInfo, groupId);
    }

    async activateWordCountView(): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);

        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({
                    type: WORD_COUNT_VIEW_TYPE,
                    active: true,
                });
            }
        }

        if (leaf) {
            workspace.revealLeaf(leaf);
        }
    }

    /** 打开（或聚焦）书籍大纲侧边栏 */
    async activateFolderOutlineView(): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(FOLDER_OUTLINE_VIEW_TYPE);
        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            // 与其它浏览型面板同放右栏，split=false 复用已有 right leaf
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({ type: FOLDER_OUTLINE_VIEW_TYPE, active: true });
            }
        }
        if (leaf) {
            workspace.revealLeaf(leaf);
        }
    }

    /**
     * 收藏 / 取消收藏「当前笔记所在文件夹」为一本书（命令面板入口）。
     *
     * 与面板上的 ★ 是同一套数据，只是这里不要求面板已打开：
     * 收藏完顺手把面板唤出来，让用户立刻看到结果。
     */
    async toggleCurrentFolderBook(): Promise<void> {
        const store = this.folderBookStore;
        if (!store) return;
        const file = this.app.workspace.getActiveFile();
        if (!file) {
            new Notice("请先打开一篇笔记，再收藏它所在的文件夹。", NOTICE_MS.important);
            return;
        }
        const folderPath = file.parent?.path ?? "/";
        const existing = store.findByPath(folderPath);
        if (existing) {
            store.remove(existing.id);
            await store.saveNow();
            new Notice(`已取消收藏「${existing.name}」（笔记未受影响）`, NOTICE_MS.normal);
            return;
        }
        const book = store.add({
            folderPath,
            recursive: !!this.settings?.folderOutlineRecursive,
        });
        await store.saveNow();
        new Notice(`已收藏为书：${book.name}`, NOTICE_MS.normal);
        await this.activateFolderOutlineView();
    }

    /** 打开书库管理弹窗（重命名 / 含子文件夹 / 移除） */
    openFolderBookManager(): void {
        if (!this.folderBookStore) return;
        new FolderBookManagerModal(this.app, this.folderBookStore).open();
    }

    /**
     * 打开（或聚焦）标题链接健康度侧边栏。
     * @param opts.rescan true = 立即重新扫描；否则面板已有结果就只聚焦（保留勾选与滚动位置）
     */
    async activateLinkHealthView(opts?: { rescan?: boolean }): Promise<void> {
        // B9-1：入口合并到「链接体检」，预选「标题链接」页签；旧视图仍可直接打开（保留一版）
        await this.activateLinkCheckupView("title", opts);
    }

    /**
     * 打开（或聚焦）无意义链接体检侧边栏（死链 / 页码引用 / 空文字链接）。
     * 与 link-health 同一套「已有结果就只聚焦」策略，避免重扫丢掉勾选与滚动位置。
     */
    async activateMeaninglessLinkView(opts?: { rescan?: boolean }): Promise<void> {
        // B9-1：同上，预选「无意义链接」页签
        await this.activateLinkCheckupView("meaningless", opts);
    }

    /**
     * 打开（或聚焦）「链接体检」：两个体检共用一个视图、两个页签。
     * @param tab 落在哪个页签；未指定则沿用上次停留的页签
     * @param opts.rescan true = 立即重扫当前页签；否则已有结果只聚焦（保留勾选与滚动位置）
     */
    async activateLinkCheckupView(
        tab?: "title" | "meaningless",
        opts?: { rescan?: boolean }
    ): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(LINK_CHECKUP_VIEW_TYPE);
        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            // 与其它浏览型面板同放右栏，split=false 复用已有 right leaf
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({ type: LINK_CHECKUP_VIEW_TYPE, active: true });
            }
        }
        if (!leaf) return;
        workspace.revealLeaf(leaf);
        const view = leaf.view;
        if (view instanceof LinkCheckupView) {
            await view.selectTab(tab ?? view.activeTab(), opts);
        }
    }

    /** 打开（或聚焦）作者汇总侧边栏；索引更新后刷新聚合 */
    async activateAuthorSummaryView(): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(AUTHOR_VIEW_TYPE);
        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({ type: AUTHOR_VIEW_TYPE, active: true });
            }
        }
        if (!leaf) return;
        workspace.revealLeaf(leaf);
        const view = leaf.view;
        if (view instanceof AuthorSummaryView) view.refresh();
    }

    /** 打开（或聚焦）书籍条目侧边栏；已打开则刷新聚合。 */
    async activateBookEntryView(): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(BOOK_ENTRY_VIEW_TYPE);
        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({ type: BOOK_ENTRY_VIEW_TYPE, active: true });
            }
        }
        if (!leaf) return;
        workspace.revealLeaf(leaf);
        const view = leaf.view;
        if (view instanceof BookEntryView) view.refresh();
    }

    /**
     * 【唯一入口】按 viewType 打开（或聚焦）任一视图（2026-11-15 OD-02）。
     *
     * 背景：启动器（launcher-menu）与功能导航（guide-modal）各自手写了一份 switch，
     * 两份都只覆盖 7/10 个视图 —— 「作者汇总 / 书籍条目 / 大纲看板」点了**什么都不发生**
     * （而且因为弹窗不关，用户只看到"卡住了"）。手写 switch 必然再漂移，所以收敛到这里，
     * 两个导航只调本方法；新增视图时只需在 `ALL_VIEW_TYPES` + 本 switch 各加一处。
     *
     * @returns 是否认领了这个 viewType（false = 清单里有但这里没实现，调用方应提示）
     */
    async activateViewByType(viewType: string): Promise<boolean> {
        // 使用频次（3.0 批 0）：这里是所有导航打开视图的唯一入口，埋点放这一处
        // 就覆盖了启动器 / 功能导航 / 悬浮大纲三条路径，不必在 10 个 activate 方法里各加一遍。
        void recordUsage(this, "view", viewType);
        switch (viewType) {
            case WORD_COUNT_VIEW_TYPE:
                await this.activateWordCountView();
                return true;
            case DUP_BROWSER_VIEW_TYPE:
                await this.activateBrowserView();
                return true;
            case TASK_VIEW_TYPE:
                await this.activateTaskBoardView();
                return true;
            case BOOKMARK_VIEW_TYPE:
                await this.activateBookmarkView();
                return true;
            case FOLDER_OUTLINE_VIEW_TYPE:
                await this.activateFolderOutlineView();
                return true;
            case LINK_HEALTH_VIEW_TYPE:
                await this.activateLinkHealthView();
                return true;
            case MEANINGLESS_LINK_VIEW_TYPE:
                await this.activateMeaninglessLinkView();
                return true;
            case LINK_CHECKUP_VIEW_TYPE:
                await this.activateLinkCheckupView();
                return true;
            case AUTHOR_VIEW_TYPE:
                await this.activateAuthorSummaryView();
                return true;
            case BOOK_ENTRY_VIEW_TYPE:
                await this.activateBookEntryView();
                return true;
            case OUTLINE_BOARD_VIEW_TYPE:
                await this.activateOutlineBoard();
                return true;
            case HEALTH_CENTER_VIEW_TYPE:
                await this.activateHealthCenter();
                return true;
        }
        console.warn(`[超级大纲] 未实现的视图类型：${viewType}`);
        return false;
    }

    // ============================================================
    // v2.0.69：收藏 md 备份（安全网）+ 恢复
    // ============================================================

    /** 从设置把备份开关/路径同步给 BookmarkStore（设置加载与设置变更时都会调用） */
    syncBookmarkBackupConfig(): void {
        this.bookmarkStore?.syncBackupConfig(
            this.settings.bookmarkBackupEnabled,
            this.settings.bookmarkBackupPath
        );
    }

    /** 启动后检测"核心收藏文件缺失/为空，但仓库里存在备份"——提示用户可恢复 */
    private async maybePromptBackupRestore(): Promise<void> {
        if (!this.settings.bookmarkBackupEnabled) return;
        if (this.bookmarkStore.countAll() > 0) return;
        const adapter = this.app.vault.adapter;
        const path = this.settings.bookmarkBackupPath;
        if (!(await adapter.exists(path))) return;
        const content = await adapter.read(path).catch(() => "");
        if (!content.includes("outline-bookmark-backup: true")) return;
        new Notice(
            "检测到收藏为空、但存在备份「" + path + "」。如需找回收藏，请运行命令「从备份恢复收藏」。",
            NOTICE_MS.important
        );
    }

    /** 从仓库级备份 md 恢复收藏（核心数据丢失时的安全网） */
    async restoreBookmarksFromBackup(): Promise<void> {
        const path = this.settings.bookmarkBackupPath;
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(path))) {
            new Notice("未找到备份文件：" + path);
            return;
        }
        const content = await adapter.read(path).catch(() => "");
        const entries = parseBackupMarkdown(content);
        if (entries.length === 0) {
            new Notice("备份文件为空或格式无法解析：" + path);
            return;
        }
        let added = 0;
        let skipped = 0;
        for (const e of entries) {
            const filePath = e.filePath.endsWith(".md") ? e.filePath : e.filePath + ".md";
            // 粗略去重：同文件 + 同标题（显示名或归一名）已存在则跳过
            const dup = this.bookmarkStore
                .findByFile(filePath)
                .some((b) => b.title === e.heading || b.coreTitle === e.heading);
            if (dup) {
                skipped++;
                continue;
            }
            const res = this.bookmarkStore.addBookmark({
                filePath,
                title: e.heading,
                coreTitle: e.heading,
                level: 1,
                line: 0,
                ancestorTitles: [],
                contentFingerprint: "",
                occurrence: 0,
                wordCount: 0,
            });
            if (res.ok) {
                // 标记为待重锚定：恢复只给 file+heading 指针，交给「收藏体检」去认回真身
                res.bookmark.status = "lost";
                res.bookmark.originalTitle = e.heading;
                added++;
            } else {
                skipped++;
            }
        }
        if (added > 0) {
            this.bookmarkStore.notifyChange();
            // 立即跑一次全量重定位，能自动认回的转 ok，认不回的留在"需要关注"
            await this.bookmarkResolver?.checkup();
        }
        new Notice(
            `已从备份恢复：新增 ${added} 条，跳过 ${skipped} 条（已存在）。` +
                (added > 0 ? "恢复后请在收藏面板确认，并用「收藏体检」重定位失效项。" : "")
        );
    }

    /** 打开（或聚焦）大纲收藏侧边栏 */
    async activateBookmarkView(): Promise<void> {
        const { workspace } = this.app;
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE);
        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            // 右侧栏（与字数统计、重复浏览器同栏）：左栏会被文件浏览器挤成半高/半宽
            // （用户反馈"只占一半空间"），且收藏属浏览型面板，放右栏更符合阅读习惯。
            // split=false 复用已有 right leaf，避免再切一刀。
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({ type: BOOKMARK_VIEW_TYPE, active: true });
            }
        }
        if (leaf) {
            workspace.revealLeaf(leaf);
            if (leaf.view instanceof BookmarkView) leaf.view.refresh();
            // 2026-12-02 B5/O-05：面板一打开，顶部那张「找不到原位置」提示卡就没意义了
            // （用户正对着它对应的列表），顺手收掉并把基线对齐，免得刚开面板又弹一张。
            this.hideProblemNotice();
            this.bookmarkProblemBaseline = this.bookmarkResolver?.getProblematic?.()?.length ?? 0;
        }
    }

    async activateBrowserView(): Promise<void> {
        const { workspace } = this.app;

        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(DUP_BROWSER_VIEW_TYPE);

        if (leaves.length > 0) {
            leaf = leaves[0];
        } else {
            leaf = this.viewLeaf();
            if (leaf) {
                await leaf.setViewState({
                    type: DUP_BROWSER_VIEW_TYPE,
                    active: true,
                });
            }
        }

        if (leaf) {
            workspace.revealLeaf(leaf);
            // 打开浏览器前，如果相似组标记为脏，立即重建，确保用户看到最新结果
            const rebuilt = await this.headingIndex.rebuildIfDirty();
            if (rebuilt) {
                this.scheduleCacheSave();
                this.highlighter.invalidate();
            }
            // 同步默认折叠设置到视图
            const view = leaf.view;
            if (view instanceof DuplicateBrowserView) {
                view.setDefaultCollapsed(this.settings.defaultCollapsed);
            }
        }
    }

    /**
     * 打开「最近 7 天任务视图」（v2.0.54）。
     * 以新标签页形式在工作区打开（复用已打开的视图，避免堆积多个标签）。
     */
    async activateTaskBoardView(): Promise<void> {
        const { workspace } = this.app;

        const leaves = workspace.getLeavesOfType(TASK_VIEW_TYPE);
        if (leaves.length > 0) {
            workspace.revealLeaf(leaves[0]);
            (leaves[0].view as any)?.refresh?.();
            return;
        }

        const leaf = workspace.getLeaf("tab");
        if (leaf) {
            await leaf.setViewState({ type: TASK_VIEW_TYPE, active: true });
        }
    }

    /** 打开全库大纲看板（标签页；已有则复用并刷新） */
    async activateOutlineBoard(): Promise<void> {
        const { workspace } = this.app;
        const leaves = workspace.getLeavesOfType(OUTLINE_BOARD_VIEW_TYPE);
        if (leaves.length > 0) {
            workspace.revealLeaf(leaves[0]);
            (leaves[0].view as any)?.render?.();
            return;
        }
        const leaf = workspace.getLeaf("tab");
        if (leaf) await leaf.setViewState({ type: OUTLINE_BOARD_VIEW_TYPE, active: true });
    }

    /** 打开体检中心（标签页；已有则复用并读一次最新快照） */
    async activateHealthCenter(): Promise<void> {
        const { workspace } = this.app;
        const leaves = workspace.getLeavesOfType(HEALTH_CENTER_VIEW_TYPE);
        if (leaves.length > 0) {
            workspace.revealLeaf(leaves[0]);
            // 只重读快照，不触发全库扫描（扫描是视图里那颗「开始体检」按钮的事）
            void (leaves[0].view as any)?.reload?.();
            return;
        }
        const leaf = workspace.getLeaf("tab");
        if (leaf) await leaf.setViewState({ type: HEALTH_CENTER_VIEW_TYPE, active: true });
    }

    /** 设置面板按钮调用的任务视图打开入口 */
    async activateTaskBoard(): Promise<void> {
        await this.activateTaskBoardView();
    }

    /** 打开统一搜索外壳的「查重」页签（原"搜索大纲是否重复"命令/热键入口） */
    openSearchModal(): void {
        if (!this.headingIndex.isReady()) {
            new Notice("大纲索引尚未就绪，请稍候再试。");
            return;
        }
        new OutlineSearchModal(
            this.app,
            this.quickOutlineIndexForSearch(),
            this.headingIndex,
            (info) => this.ignoreHeading(info),
            this.settings.bodyDuplicateCheck,
            "duplicate"
        ).open();
    }

    /** 打开统一搜索外壳的「快速查找」页签（全库 H1~H6 即时筛选） */
    openQuickOutlineSearch(): void {
        new OutlineSearchModal(
            this.app,
            this.quickOutlineIndexForSearch(),
            this.headingIndex,
            (info) => this.ignoreHeading(info),
            this.settings.bodyDuplicateCheck,
            "quick"
        ).open();
    }

    /** 快速搜索索引惰性单例：两个入口共用一份，切页签不必重建。 */
    private quickOutlineIndexForSearch(): QuickOutlineIndex {
        if (!this.quickOutlineIndex) {
            this.quickOutlineIndex = new QuickOutlineIndex(
                this.app,
                (ref) => this.registerEvent(ref)
            );
        }
        return this.quickOutlineIndex;
    }

    /** 刷新已打开的重复大纲浏览器视图（设置变更后即时生效） */
    refreshBrowserView(): void {
        const leaves = this.app.workspace.getLeavesOfType(DUP_BROWSER_VIEW_TYPE);
        for (const leaf of leaves) {
            const view = leaf.view;
            if (view instanceof DuplicateBrowserView) {
                view.refresh();
            }
        }
    }

    /**
     * 强制刷新所有依赖索引的视图（字数视图 + 重复浏览器）。
     * 用于缓存加载/重建完成的收尾，避免"索引已就绪但视图因 ready 边沿
     * 时序竞争未被通知"而长期停留在未就绪/空状态。
     */
    forceRefreshViews(): void {
        const wcLeaves = this.app.workspace.getLeavesOfType(WORD_COUNT_VIEW_TYPE);
        for (const leaf of wcLeaves) {
            (leaf.view as any)?.refresh?.();
        }
        this.refreshBrowserView();
    }

    // ===== 命令实现 =====

    /**
     * 插入 / 更新当前笔记的大纲目录。
     * 「更新」是这里最常见的分支：标题改名后再执行一次，目录会被整块重建，
     * 不需要先手动删掉旧目录。
     */
    async runInsertOrUpdateToc(view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }
        try {
            const result = await insertOrUpdateToc(this.app, file, this.settings.tocMaxLevel);
            if (result.mode === "unchanged") {
                new Notice(
                    `当前笔记在 H1~H${this.settings.tocMaxLevel} 范围内没有标题，未生成目录。`
                );
                return;
            }
            new Notice(
                result.mode === "updated"
                    ? `已更新大纲目录（${result.count} 项）`
                    : `已插入大纲目录（${result.count} 项）`
            );
        } catch (e) {
            console.error("[outline-toc] 生成目录失败:", e);
            new Notice("生成大纲目录失败，详情见控制台。");
        }
    }

    async runRemoveToc(view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }
        try {
            const removed = await removeToc(this.app, file);
            if (!removed) {
                new Notice("当前笔记没有大纲目录。");
                return;
            }
            new Notice("已删除大纲目录。");
        } catch (e) {
            console.error("[outline-toc] 删除目录失败:", e);
            new Notice("删除大纲目录失败，详情见控制台。");
        }
    }

    /**
     * 标题链接健康度：扫描全库 `[[笔记#标题]]`，找出对不上目标标题的锚点。
     * 相似度门槛复用重复检测的 similarityThreshold（同一套"多像算同一个"的口径）。
     */
    async runLinkHealth(): Promise<void> {
        try {
            await this.activateLinkHealthView({ rescan: true });
        } catch (e) {
            console.error("[link-health] 扫描失败:", e);
            new Notice("标题链接健康度扫描失败，详情见控制台。");
        }
    }

    /**
     * 无意义链接体检：扫描全库 `[文字](目标)`，找出目标无效的链接。
     * 与 runLinkHealth 分开：一个管 `[[#标题]]` 锚点，一个管 `[文字](目标)` 的目标。
     */
    async runMeaninglessLinks(): Promise<void> {
        try {
            await this.activateMeaninglessLinkView({ rescan: true });
        } catch (e) {
            console.error("[meaningless-links] 扫描失败:", e);
            new Notice("无意义链接扫描失败，详情见控制台。");
        }
    }

    /**
     * 局部大纲导出：把光标所在（或其上方最近）标题的整节抽出来。
     * 只读源笔记、只新建目标笔记 —— 不改动原笔记。
     */
    async runExportSection(editor: Editor, view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }
        const raw = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        if (raw.length === 0) {
            new Notice("当前笔记没有标题，没有可导出的章节。");
            return;
        }
        const headings: SectionHeading[] = raw.map((h) => ({
            heading: h.heading,
            level: h.level,
            startLine: h.position.start.line,
        }));
        let index = findEnclosingHeadingIndex(headings, editor.getCursor().line);
        if (index < 0) index = 0; // 光标在第一个标题之前时，默认导出第一节

        try {
            const content = await this.app.vault.cachedRead(file);
            new SectionExportModal(
                this.app,
                file,
                content.split("\n"),
                headings,
                index,
                this.settings.commentStyle
            ).open();
        } catch (e) {
            console.error("[section-export] 读取笔记失败:", e);
            new Notice("读取笔记失败，详情见控制台。");
        }
    }

    /**
     * 标题规范化：清理当前笔记里的去重后缀 / 多余空白。
     * 规则刻意只保留高置信的两条（见 heading-normalize.ts 顶部说明），默认全选但可逐条取消。
     */
    async runNormalizeHeadings(view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }
        try {
            const enabled = new Set<NormalizeRuleId>(["trim", "dedupe-suffix"]);
            const items = collectNormalizeItems(this.app, file, enabled);
            new HeadingNormalizeModal(this.app, file, items).open();
        } catch (e) {
            console.error("[heading-normalize] 扫描失败:", e);
            new Notice("标题规范化扫描失败，详情见控制台。");
        }
    }

    /**
     * 章节健康度体检：空章节 / 层级跳级 / 嵌套过深 / 分节占比失衡。
     * 只读分析 + 弹窗列出问题，点击可跳转；不自动改动笔记结构。
     */
    async runOutlineHealth(view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }
        try {
            await openOutlineHealthReport(
                this.app,
                file,
                this.settings.wordCountMode,
                this.settings.sectionWordLimit
            );
        } catch (e) {
            console.error("[outline-health] 章节体检失败:", e);
            new Notice("章节健康度体检失败，详情见控制台。");
        }
    }

    /**
     * 成书体检（V1，2026-12-07）：把当前笔记所在文件夹的逐篇大纲拼成书稿目录，
     * 并列出跨篇硬伤（篇序重号/缺号、跨篇同名章节、书名漂移）。
     * 只读：不写任何笔记，产出是弹窗清单 + 可复制的 Markdown。
     */
    async runBookSkeleton(): Promise<void> {
        const file = this.app.workspace.getActiveFile();
        const folder = file?.parent;
        if (!folder) {
            new Notice("请先打开一本书里的任意一篇（按所在文件夹成书）");
            return;
        }
        try {
            await openBookSkeletonReport(this.app, folder.path, true, this.settings.wordCountMode);
        } catch (e) {
            console.error("[book-skeleton] 成书体检失败:", e);
            new Notice("成书体检失败，详情见控制台。");
        }
    }

    /**
     * 大纲演化史（V1 · B，2026-12-07）：把当前文档的历史快照与当前正文按时间排开，
     * 逐帧对比结构，标出新增 / 删除 / 改名 / 升降级。
     * 只读：不写任何笔记，产出是弹窗时间线 + 可复制的报告。
     */
    async runOutlineEvolution(): Promise<void> {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
            new Notice("请先打开一篇笔记");
            return;
        }
        try {
            await openEvolutionReport(this.app, file);
        } catch (e) {
            console.error("[outline-evolution] 演化史失败:", e);
            new Notice("大纲演化史失败，详情见控制台。");
        }
    }

    async checkCurrentFileDuplicates(): Promise<void> {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }

        const fileHeadings = this.headingIndex.getFileHeadings(file.path);
        if (fileHeadings.length === 0) {
            new Notice("当前文件没有标题。");
            return;
        }

        let dupCount = 0;
        let simCount = 0;

        for (const h of fileHeadings) {
            const status = this.headingIndex.getDuplicateStatus(h.coreTitle);
            if (status === "exact") dupCount++;
            if (status === "similar") simCount++;
        }

        new Notice(
            `当前文件：${dupCount} 个完全重复标题，${simCount} 个相似标题。`
        );
    }

    async compareHeadingContent(editor: Editor, view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }

        const cursor = editor.getCursor();
        const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
        if (!headingInfo) {
            new Notice("请将光标放在标题行上。");
            return;
        }

        const allRelated = this.headingIndex.getAllRelated(headingInfo.coreTitle);

        const others = allRelated.filter(
            h => !(h.filePath === file.path && h.position.startLine === headingInfo.position.startLine)
        );

        if (others.length === 0) {
            new Notice("没有找到与此标题重复或相似的标题。");
            return;
        }

        try {
            const localContent = await this.app.vault.read(file);
            const localText = DiffEngine.extractHeadingContent(localContent, headingInfo);

            const targets: DiffTarget[] = [];

            for (const other of others) {
                const otherFile = this.app.vault.getAbstractFileByPath(other.filePath);
                if (!(otherFile instanceof TFile)) continue;

                const similarity = this.headingIndex.getSimilarity(
                    headingInfo.coreTitle,
                    other.coreTitle
                );

                targets.push({
                    file: otherFile,
                    headingInfo: other,
                    similarity,
                });
            }

            if (targets.length === 0) {
                new Notice("无法读取远程文件。");
                return;
            }

            const firstTarget = targets[0];
            const remoteContent = await this.app.vault.read(firstTarget.file);
            const remoteText = DiffEngine.extractHeadingContent(
                remoteContent,
                firstTarget.headingInfo
            );

            const { result: diffResult, summary } = DiffEngine.computeDiff(
                localText,
                remoteText,
                file.path,
                firstTarget.file.path,
                headingInfo.original,
                firstTarget.headingInfo.original,
                firstTarget.similarity,
                { ignoreWhitespace: this.settings.flatIgnoreWhitespace },
                this.contentStartOffset(headingInfo),
                this.contentStartOffset(firstTarget.headingInfo)
            );

            const modal = new DiffModal(
                this.app,
                this,
                diffResult,
                summary,
                targets,
                () => {
                    this.mergeExporter.previewAndMerge(headingInfo, allRelated);
                },
                headingInfo, // ← 编辑器模式：固定左侧（光标所在标题）引用，供卡片统计正文字数
                file,        // ← 编辑器模式：固定左侧文件
                allRelated
            );
            modal.open();
        } catch (e) {
            console.error("Diff compare error:", e);
            const errMsg = e instanceof Error ? e.message : String(e);
            new Notice(`差异对比失败: ${errMsg}`);
        }
    }

    /**
     * 直接对比多个标题的章节内容（从浏览器面板触发，不依赖光标位置）。
     * @param headingInfos - 至少 2 个 HeadingInfo，第一个作为左侧基准
     */
    async openDirectContentDiff(headingInfos: HeadingInfo[]): Promise<void> {
        // H10 修复：frontmatter 来源的 HeadingInfo 没有 contentRange 且 position 全为 0，
        // extractHeadingContent 会回退成"第 1 行到文末"，把整篇文档当成该标题的正文，
        // 导致对比/合并结果里混入无关全文。这类条目只参与标题级查重，不参与内容级 diff/合并。
        const infos = headingInfos.filter((i) => i.from !== "frontmatter");
        if (infos.length < 2) {
            new Notice("至少需要 2 个有正文的标题才能对比内容（frontmatter 标题无正文，已排除）。");
            return;
        }

        try {
            const localInfo = infos[0];
            const localFile = this.app.vault.getAbstractFileByPath(localInfo.filePath);
            if (!(localFile instanceof TFile)) {
                new Notice(`找不到文件: ${localInfo.filePath}`);
                return;
            }

            // 读取本地（左侧）章节内容
            const localContent = await this.app.vault.read(localFile);
            const localText = DiffEngine.extractHeadingContent(localContent, localInfo);

            // 构建目标列表（右侧）
            const targets: DiffTarget[] = [];
            for (let i = 1; i < infos.length; i++) {
                const other = infos[i];
                const otherFile = this.app.vault.getAbstractFileByPath(other.filePath);
                if (!(otherFile instanceof TFile)) continue;

                const similarity = this.headingIndex.getSimilarity(
                    localInfo.coreTitle,
                    other.coreTitle
                );

                targets.push({
                    file: otherFile,
                    headingInfo: other,
                    similarity,
                });
            }

            if (targets.length === 0) {
                new Notice("无法读取任何对比目标文件。");
                return;
            }

            // 计算首个目标 diff
            const firstTarget = targets[0];
            const remoteContent = await this.app.vault.read(firstTarget.file);
            const remoteText = DiffEngine.extractHeadingContent(remoteContent, firstTarget.headingInfo);

            const { result: diffResult, summary } = DiffEngine.computeDiff(
                localText,
                remoteText,
                localInfo.filePath,
                firstTarget.file.path,
                localInfo.original,
                firstTarget.headingInfo.original,
                firstTarget.similarity,
                { ignoreWhitespace: this.settings.flatIgnoreWhitespace },
                this.contentStartOffset(localInfo),
                this.contentStartOffset(firstTarget.headingInfo)
            );

            // 创建 DiffModal，注入本地标题引用以支持多目标导航
            const modal = new DiffModal(
                this.app,
                this,
                diffResult,
                summary,
                targets,
                () => {
                    this.mergeExporter.previewAndMerge(localInfo, infos);
                },
                localInfo,      // ← 直接模式：固定左侧引用
                localFile,      // ← 直接模式：固定左侧文件
                infos           // ← 所有相关标题（用于合并预览，已剔除 frontmatter）
            );
            modal.open();
        } catch (e) {
            console.error("Direct content diff error:", e);
            const errMsg = e instanceof Error ? e.message : String(e);
            new Notice(`内容对比失败: ${errMsg}`);
        }
    }

    /**
     * 从字数视图角标触发对比：给定当前文件+起始行 + 其它文件命中列表，
     * 构造 HeadingInfo 序列并复用 openDirectContentDiff。
     * v2.0.48 字数视图「对比」按钮调用入口。
     */
    async openHeadingDiffFromView(filePath: string, startLine: number, hits: HeadingInfo[]): Promise<void> {
        if (!this.headingIndex.isReady()) {
            new Notice("大纲索引尚未就绪，请稍候再试。");
            return;
        }
        const localInfo = this.headingIndex.getHeadingAtCursor(filePath, startLine);
        if (!localInfo) {
            new Notice("无法定位当前标题，可能已被删除或忽略。");
            return;
        }
        const all = [localInfo, ...hits];
        await this.openDirectContentDiff(all);
    }

    async mergeHeadingContent(editor: Editor, view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) {
            new Notice("请先打开一个文件");
            return;
        }

        const cursor = editor.getCursor();
        const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
        if (!headingInfo) {
            new Notice("请将光标放在标题行上。");
            return;
        }

        const allRelated = this.headingIndex.getAllRelated(headingInfo.coreTitle);

        if (allRelated.length < 2) {
            new Notice("没有足够的关联标题可合并。");
            return;
        }

        await this.mergeExporter.showMergeSelector(headingInfo, allRelated);
    }

    /**
     * 高价值3：合并完成后联动关闭相关待办任务。
     * MergeExporter 在生成合并文件后回调此方法，自动把该核心标题的 pending 任务标记完成。
     */
    onMergeCompleted(coreTitle: string): void {
        const closed = this.taskManager.autoResolveByCore(coreTitle);
        if (closed) {
            new Notice(`已自动关闭「${coreTitle}」相关待办任务`);
            this.updateTaskStatusBar();
            this.refreshDocBanner();
        }
        // P4：合并后标题位置/数量变化，重定位相关收藏（P3 解析会自动跟随幸存标题）
        void this.bookmarkResolver?.resolveAll()
            .then(() => this.afterBookmarkResolve())
            .catch((e) => console.error("[HDD] 合并后重定位收藏失败:", e));
    }

    /**
     * 高价值1：全库体检。
     * 扫描整库全部重复标题（完全重复 + 相似），弹出聚合报告，
     * 并可直接打开「最近 7 天任务视图」或「重复浏览器」继续处理。
     */
    async showDuplicateScan(): Promise<void> {
        if (!this.headingIndex.isReady()) {
            new Notice("大纲索引尚未就绪，请稍候再试。");
            return;
        }
        await this.headingIndex.rebuildIfDirty();

        const headings = this.headingIndex.getAllHeadings();
        const exactGroups = new Map<string, number>();
        const similarSet = new Set<string>();
        const fileSet = new Set<string>();

        for (const h of headings) {
            fileSet.add(h.filePath);
            const st = this.headingIndex.getDuplicateStatus(h.coreTitle);
            if (st === "exact") {
                exactGroups.set(h.coreTitle, (exactGroups.get(h.coreTitle) ?? 0) + 1);
            } else if (st === "similar") {
                similarSet.add(h.coreTitle);
            }
        }

        const exactCnt = exactGroups.size;
        const similarCnt = similarSet.size;
        const totalDupHeadings = [...exactGroups.values()].reduce((a, b) => a + b, 0);

        // 统计待办（联动展示）
        const stats = this.taskManager.getStats();

        const lines: string[] = [];
        lines.push(`# 全库重复体检报告`);
        lines.push("");
        lines.push(`- 扫描文件数：${fileSet.size}`);
        lines.push(`- 扫描标题数：${headings.length}`);
        lines.push(`- 完全重复组：${exactCnt} 组（涉及 ${totalDupHeadings} 个标题）`);
        lines.push(`- 相似标题：${similarCnt} 个`);
        lines.push(`- 当前待处理任务：${stats.pending} 条`);
        lines.push("");
        if (exactCnt > 0) {
            lines.push(`## 完全重复组（前 20）`);
            lines.push("");
            let i = 0;
            for (const [core, cnt] of exactGroups) {
                if (i++ >= 20) {
                    lines.push(`… 其余 ${exactCnt - 20} 组`);
                    break;
                }
                lines.push(`- 《${core}》 ×${cnt}（点击可在浏览器中查看）`);
            }
            lines.push("");
        }

        const report = lines.join("\n");

        // 弹出可交互报告模态（复用轻量 Modal）
        new ScanReportModal(this.app, {
            exactCnt,
            similarCnt,
            totalDupHeadings,
            fileCount: fileSet.size,
            headingCount: headings.length,
            pending: stats.pending,
            body: report,
            onOpenBoard: () => void this.activateTaskBoardView(),
            onOpenBrowser: () => void this.activateBrowserView(),
        }).open();
    }

    /**
     * 高价值2：每日启动汇总。
     * 待处理任务较多时主动弹出近期新增统计，帮助用户回顾遗漏。
     */
    showDailyTaskDigest(): void {
        const pending = this.taskManager.getPendingCount();
        if (pending === 0) return;

        // 真·每日一次：用 localStorage 记录已提示日期，避免同日内多次启动重复弹窗
        const todayKey = new Date().toISOString().slice(0, 10);
        const digestKey = "hdd-daily-digest-date";
        try {
            if (localStorage.getItem(digestKey) === todayKey) return;
            localStorage.setItem(digestKey, todayKey);
        } catch (e) {
          /* localStorage 不可用时降级为原"每次启动提示"行为（layout-change 的 digestShown 已兜底） */
          swallow('main:silent', e)
        }

        const tasks = this.taskManager.getTasks();
        const now = Date.now();
        const day = 86400000;
        const last7 = tasks.filter((t) => now - t.createdAt <= 7 * day).length;
        const last1 = tasks.filter((t) => now - t.createdAt <= day).length;

        new Notice(
            `📋 你有 ${pending} 条待处理重复标题提醒\n最近 7 天新增 ${last7} 条（今日 ${last1} 条）\n打开「最近 7 天任务视图」可批量处理`,
            10000
        );
    }

    /**
     * 中价值6 / #12：导出重复标题 Markdown 清单。
     * 扫描全部完全重复与相似组，生成 Markdown 写入新笔记（同时复制到剪贴板）。
     */
    async generateMarkdownReport(): Promise<void> {
        if (!this.headingIndex.isReady()) {
            new Notice("大纲索引尚未就绪，请稍候再试。");
            return;
        }
        await this.headingIndex.rebuildIfDirty();

        const headings = this.headingIndex.getAllHeadings();
        const exactGroups = new Map<string, HeadingInfo[]>();
        const similarSet = new Set<string>();

        for (const h of headings) {
            const st = this.headingIndex.getDuplicateStatus(h.coreTitle);
            if (st === "exact") {
                const arr = exactGroups.get(h.coreTitle) ?? [];
                arr.push(h);
                exactGroups.set(h.coreTitle, arr);
            } else if (st === "similar") {
                similarSet.add(h.coreTitle);
            }
        }

        const date = new Date().toISOString().slice(0, 10);
        const lines: string[] = [];
        lines.push(`# 重复标题清单（${date}）`);
        lines.push("");
        lines.push(`> 由「超级大纲」插件导出。完全重复 ${exactGroups.size} 组，相似标题 ${similarSet.size} 个。`);
        lines.push("");

        if (exactGroups.size > 0) {
            lines.push(`## 完全重复（${exactGroups.size} 组）`);
            lines.push("");
            for (const [core, infos] of exactGroups) {
                lines.push(`### 《${core}》 ×${infos.length}`);
                for (const info of infos) {
                    lines.push(`- ${info.filePath} (行 ${info.position.startLine + 1})`);
                }
                lines.push("");
            }
        }

        if (similarSet.size > 0) {
            lines.push(`## 相似标题（${similarSet.size} 个）`);
            lines.push("");
            for (const core of similarSet) {
                lines.push(`- 《${core}》`);
            }
            lines.push("");
        }

        const content = lines.join("\n");

        // 复制到剪贴板
        try {
            await navigator.clipboard?.writeText(content);
        } catch (e) {
          /* 忽略剪贴板失败 */
          swallow('main:silent', e)
        }

        // 写入新笔记
        let fileName = `重复标题清单-${date}.md`;
        let counter = 1;
        while (this.app.vault.getAbstractFileByPath(fileName)) {
            fileName = `重复标题清单-${date} (${counter}).md`;
            counter++;
        }
        const newFile = await this.app.vault.create(fileName, content);
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(newFile);
        new Notice(`已导出重复清单到 ${fileName}（同时已复制到剪贴板）`);
    }

    // ===== 忽略功能 =====

    /**
     * 「文档内重复大纲」角标的动作面板（v2.0.75）。
     *
     * 与收藏的 openBookmarkLineMenu 是同一套菜单设施（Menu + showAtPosition），
     * 桌面点击角标 / 移动端点按角标都会走到这里 —— 普通用户终于能在正文里
     * 直接看到「这个名字全文库有几处、分别在哪、怎么处理」。
     *
     * 菜单结构（v2.0.76 由「两级子菜单」改为**逐处平铺**）：
     *   标题项（不可点）→ 其它每一处各一行「来源文件 · 第 N 行」（点哪行跳哪行，
     *   超过 12 处折叠成一行提示）→ 复制链接 / 忽略或取消忽略 / 收藏此标题 /
     *   在重复浏览器中查看全部。
     *
     * ⚠️ 为什么不再用子菜单：用户 2026-10-16 实测「其它文件 N 个 ▸」点进去只给
     * 「文件名 · N 处」，一个文件里有两处时**只能跳到第一处**；移动端上子菜单更难展开，
     * 观感就是"能看到有几处、但看不到来源文件与行号、也跳不过去"。
     * 平铺后每处都自带文件与行号，不依赖子菜单展开。
     */
    openDuplicateLineMenu(filePath: string, line: number, x: number, y: number): void {
        if (!this.settings.duplicateShowMarks) return;
        const idx = this.headingIndex;
        if (!idx?.isReady?.()) {
            new Notice("大纲索引尚未就绪，请稍候再试。");
            return;
        }
        // 行号 → 标题：先索引（信息更全），再用未过滤口径兜底（装饰用的就是不过滤那套）
        const headingInfo = idx.getHeadingAtCursorForBookmark(filePath, line);
        if (!headingInfo) return;
        const core = headingInfo.coreTitle;
        const all = idx.getExactDuplicates(core);
        const total = all.length;
        if (total < 2) return;

        const sameFile = all.filter((i) => i.filePath === filePath);
        const otherFiles = all.filter((i) => i.filePath !== filePath);
        const label = headingInfo.original || core;

        const menu = new Menu();
        // 标题项：把「×N」的答案直接写在菜单第一行（角标本身也是这个数）
        menu.addItem((i) =>
            i
                .setTitle(`「${label}」· 全文库 ${total} 处（本文档 ${sameFile.length} 处）`)
                .setIcon("copy-check")
                .setDisabled(true)
        );

        // ① 其它出现处**逐处平铺**：一行一个「来源文件 · 第 N 行」，点哪行跳哪行。
        //    本文档的其它出现处排在最前（跳转最省事），跨文件排在后面。
        const sameOthers = sameFile.filter((s) => s.position.startLine !== line);
        const others: Array<{ h: HeadingInfo; same: boolean }> = [
            ...sameOthers.map((h) => ({ h, same: true })),
            ...otherFiles.map((h) => ({ h, same: false })),
        ];
        // 上限 12 行：一处重复 300+ 次时菜单不该长到屏幕外；超出的给一行提示 +
        // 「在重复浏览器中查看全部」兜底（那里能搜索、能批量处理）。
        const MAX_ROWS = 12;
        for (const { h, same: isSame } of others.slice(0, MAX_ROWS)) {
            const fname = h.filePath.split("/").pop()?.replace(/\.md$/, "") || h.filePath;
            menu.addItem((i) =>
                i
                    .setTitle(`${isSame ? "本文档" : fname} · 第 ${h.position.startLine + 1} 行`)
                    .setIcon(isSame ? "text-cursor-input" : "file-text")
                    .onClick(() => {
                        void this.jumpToDuplicate(h.filePath, h.position.startLine);
                    })
            );
        }
        if (others.length > MAX_ROWS) {
            menu.addItem((i) =>
                i
                    .setTitle(`还有 ${others.length - MAX_ROWS} 处…（在重复浏览器中查看全部）`)
                    .setDisabled(true)
            );
        }

        menu.addSeparator();
        // ② 动作区
        menu.addItem((i) =>
            i.setTitle("复制 Obsidian 链接").setIcon("link").onClick(() => {
                const file = filePath.replace(/\.md$/, "");
                void navigator.clipboard?.writeText(`[[${file}#${label}]]`);
                new Notice("已复制链接");
            })
        );
        // 忽略 / 取消忽略：状态变化后要重画装饰（极淡 ⇄ 正常）
        if (idx.isIgnored(core)) {
            menu.addItem((i) =>
                i.setTitle("取消忽略此标题").setIcon("rotate-ccw").onClick(() => {
                    void this.unignoreHeading(core).then(() => this.refreshDuplicateMarks());
                })
            );
        } else {
            menu.addItem((i) =>
                i.setTitle("忽略此标题（不再计入重复）").setIcon("circle-slash").onClick(() => {
                    void this.ignoreHeading(headingInfo).then(() => this.refreshDuplicateMarks());
                })
            );
        }
        // 收藏此标题：直接进收藏夹顶层（更细的分组用收藏面板的「移动到…」）
        menu.addItem((i) =>
            i.setTitle("收藏此标题").setIcon("bookmark").onClick(() => {
                const res = this.bookmarkStore?.addBookmark?.(
                    {
                        filePath,
                        title: headingInfo.original || core,
                        coreTitle: core,
                        level: headingInfo.level,
                        line: headingInfo.position.startLine,
                        ancestorTitles: [],
                        contentFingerprint: "",
                        occurrence: 1,
                        wordCount: 0,
                    },
                    undefined
                );
                new Notice(
                    res?.ok ? `已收藏「${label}」` : res?.reason === "duplicate" ? "该标题已在收藏夹中" : "收藏失败"
                );
            })
        );
        menu.addItem((i) =>
            i.setTitle("在重复浏览器中查看全部").setIcon("search").onClick(() => {
                void this.activateBrowserView();
                new Notice(`请在重复浏览器的搜索框输入「${label}」定位`);
            })
        );

        menu.showAtPosition({ x, y });
    }

    /**
     * 跳到某篇笔记的指定行并临时高亮。
     * ⚠️ 不能用 `getLeaf(false)`：焦点在侧栏栏时它会返回侧栏叶子，openFile 会把面板自己替换掉
     * （link-health-view 的同款注释）。先找「已在显示该文件的 markdown 叶子」，找不到才新建标签页。
     */
    private async jumpToDuplicate(filePath: string, line0: number): Promise<void> {
        try {
            const file = this.app.vault.getAbstractFileByPath(filePath);
            if (!(file instanceof TFile)) {
                new Notice(`未找到笔记：${filePath}`);
                return;
            }
            let leaf: WorkspaceLeaf | null =
                this.app.workspace
                    .getLeavesOfType("markdown")
                    .find((l) => (l.view as MarkdownView).file?.path === filePath) ?? null;
            if (!leaf) {
                leaf = this.app.workspace.getLeaf(true);
                await leaf.openFile(file);
            }
            this.app.workspace.setActiveLeaf(leaf, { focus: true });
            const view = leaf.view as MarkdownView;
            const editor = view?.editor;
            if (editor) {
                editor.setCursor({ line: line0, ch: 0 });
                editor.scrollIntoView({ from: { line: line0, ch: 0 }, to: { line: line0, ch: 0 } }, true);
                flashHighlight(editor as any, line0, line0);
            }
        } catch (e) {
            console.warn("[HDD] 跳转重复标题失败:", e);
        }
    }

    /** 刷新文档内重复标记（设置变更 / 索引重建 / 忽略状态变化后调用） */
    refreshDuplicateMarks(): void {
        this.duplicateHeadingMark?.refresh();
    }

    async ignoreAtCursor(editor: Editor, view: MarkdownView): Promise<void> {
        const file = view.file;
        if (!file) return;

        const cursor = editor.getCursor();
        const headingInfo = this.headingIndex.getHeadingAtCursor(file.path, cursor.line);
        if (!headingInfo) {
            new Notice("请将光标放在标题行上。");
            return;
        }
        await this.ignoreHeading(headingInfo);
    }

    /**
     * 撤销栈统一入口：弹一条**带「撤销」按钮**的操作成功通知，并把撤销动作入栈。
     * 关键纪律（承接 3.0 批的通知收敛）：这里**替换**原本的成功 Notice，不是额外再弹一条，
     * 所以通知条数不增加，只是给同一条通知加了个按钮。点按钮用 `undoById` 精确撤销
     * （防期间又有新操作把栈顶顶掉），统一命令 `undo-last-action` 走 `undoLast`。
     */
    private noticeWithUndo(
        msg: string,
        kind: UndoKind,
        label: string,
        run: () => boolean | Promise<boolean>
    ): void {
        const entry = this.undoStack.push({ kind, label, run });
        const el = createEl("div", { cls: "hdd-undo-notice" });
        el.createSpan({ text: msg });
        const undoBtn = el.createEl("button", {
            text: "撤销",
            cls: "hdd-undo-btn",
            attr: { "aria-label": `撤销：${label}` },
        });
        undoBtn.addEventListener("click", () => {
            void this.undoStack.undoById(entry.id).then((r) => {
                if (!r.ok) {
                    new Notice(r.reason === "empty" ? "这次操作已撤销过或已被新操作覆盖。" : "撤销失败，请重试。", NOTICE_MS.normal);
                }
            });
        });
        new Notice(el as unknown as DocumentFragment, NOTICE_MS.actionable);
    }

    async ignoreHeading(headingInfo: HeadingInfo): Promise<void> {
        const coreTitle = headingInfo.coreTitle;
        if (this.headingIndex.isIgnored(coreTitle)) {
            new Notice("此标题已经被忽略了。");
            return;
        }

        // 添加到旧版兼容列表
        this.settings.ignoredTitles = [...this.settings.ignoredTitles, coreTitle];
        // 添加到新版持久化记录（含原始标题、文件路径、时间戳）
        const entry: IgnoredHeading = {
            target: coreTitle,
            original: headingInfo.original,
            coreTitle: coreTitle,
            filePath: headingInfo.filePath,
            scope: "global",
            ignoredAt: Date.now(),
        };
        this.settings.ignoredHeadings.push(entry);

        this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
        await this.saveSettings();

        // 刷新编辑器高亮装饰
        this.highlighter.invalidate();
        // 撤销动作复用已有的 unignoreHeading（元数据操作，不碰笔记正文）
        this.noticeWithUndo(
            `已忽略标题："${headingInfo.original}"`,
            "ignore",
            `忽略《${headingInfo.original}》`,
            () => { void this.unignoreHeading(coreTitle); return true; }
        );
    }

    /** 取消忽略某个标题 */
    async unignoreHeading(coreTitle: string): Promise<void> {
        this.settings.ignoredTitles = this.settings.ignoredTitles.filter(t => t !== coreTitle);
        this.settings.ignoredHeadings = this.settings.ignoredHeadings.filter(
            h => h.coreTitle !== coreTitle
        );
        this.headingIndex.setIgnoredTitlesFromHeadings(this.settings.ignoredHeadings);
        await this.saveSettings();

        this.highlighter.invalidate();
        new Notice("已取消忽略标题");
    }

    /** 清除所有忽略的标题 */
    async clearIgnored(): Promise<void> {
        this.settings.ignoredTitles = [];
        this.settings.ignoredHeadings = [];
        this.headingIndex.setIgnoredTitlesFromHeadings([]);
        await this.saveSettings();

        this.highlighter.invalidate();
        new Notice("已清除所有忽略的标题");
    }

    /** 获取已忽略的标题列表（用于设置页管理 UI） */
    getIgnoredHeadings(): IgnoredHeading[] {
        return [...this.settings.ignoredHeadings];
    }

    // ===== 报告生成 =====

    showAllDuplicates(): void {
        const exactGroups = this.headingIndex.getExactGroups();
        const similarGroups = this.headingIndex.getSimilarGroups();

        const lines: string[] = [];

        lines.push(`# 重复大纲检测报告`);
        lines.push(`_生成时间: ${new Date().toLocaleString("zh-CN")}_`);
        lines.push("");

        const totalExactHeadings = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
        lines.push(`## 📊 统计摘要`);
        lines.push(`- 完全重复组: ${exactGroups.size} 组，共 ${totalExactHeadings} 个标题`);
        lines.push(`- 相似标题组: ${similarGroups.length} 组`);
        lines.push(`- 全库标题总数: ${this.headingIndex.getAllHeadings().length}`);
        lines.push("");

        lines.push(`---`);
        lines.push("");
        lines.push(`## 🔴 完全重复 (${exactGroups.size} 组)`);
        lines.push("");

        for (const [title, infos] of exactGroups) {
            lines.push(`### "${title}" (出现 ${infos.length} 次)`);
            for (const info of infos) {
                lines.push(`- [[${info.filePath}]] (第 ${info.position.startLine + 1} 行)`);
            }
            lines.push("");
        }

        if (similarGroups.length > 0) {
            lines.push(`---`);
            lines.push("");
            lines.push(`## 🟠 相似标题组 (${similarGroups.length} 组)`);
            lines.push("");

            for (const group of similarGroups) {
                const titles = Array.from(group);
                lines.push(`### 相似组 (${titles.length} 个相似标题)`);
                for (const title of titles) {
                    lines.push(`- "${title}"`);
                }
                lines.push("");
            }
        }

        const content = lines.join("\n");

        const fileName = `重复大纲报告-${Date.now()}.md`;
        this.app.vault.create(fileName, content).then((newFile) => {
            this.app.workspace.getLeaf("tab").openFile(newFile);
            new Notice("重复报告已生成！");
        }).catch((e) => {
            console.error("[HDD] 生成重复报告失败:", e);
            new Notice("生成重复报告失败，详情见控制台。", NOTICE_MS.important);
        });
    }

    async exportHtmlReport(): Promise<void> {
        const exactGroups = this.headingIndex.getExactGroups();
        const similarGroups = this.headingIndex.getSimilarGroups();
        const totalHeadings = this.headingIndex.getAllHeadings().length;
        const totalExactHeadings = Array.from(exactGroups.values()).reduce((s, v) => s + v.length, 0);
        const totalSimilarTitles = similarGroups.reduce((s, g) => s + g.size, 0);

        let html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>重复大纲检测报告</title>
<style>
body { font-family: -apple-system, "Microsoft YaHei", sans-serif; max-width: 900px; margin: 2em auto; padding: 0 1em; color: #333; background: #fafafa; }
h1 { color: #c0392b; border-bottom: 2px solid #e74c3c; padding-bottom: 0.3em; }
h2 { color: #e67e22; margin-top: 1.5em; }
h3 { color: #555; font-size: 1.1em; }
.stat-box { background: #fff; border-radius: 8px; padding: 16px; margin: 12px 0; box-shadow: 0 1px 3px rgba(0,0,0,0.1); display: flex; gap: 24px; flex-wrap: wrap; }
.stat-item { text-align: center; min-width: 100px; }
.stat-num { font-size: 2em; font-weight: bold; }
.stat-num.exact { color: #e74c3c; }
.stat-num.similar { color: #f39c12; }
.stat-label { font-size: 0.85em; color: #888; }
.group-box { background: #fff; border-radius: 8px; padding: 12px 16px; margin: 8px 0; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
.file-link { color: #2980b9; }
.similar-group { border-left: 3px solid #f39c12; padding-left: 12px; margin: 8px 0; }
.meta { color: #999; font-size: 0.85em; border-bottom: 1px dotted #ddd; padding-bottom: 0.5em; margin-bottom: 1em; }
</style>
</head>
<body>
<h1>📋 重复大纲检测报告</h1>
<p class="meta">生成时间: ${new Date().toLocaleString("zh-CN")} | 全库标题总数: ${totalHeadings}</p>

<div class="stat-box">
<div class="stat-item"><div class="stat-num exact">${exactGroups.size}</div><div class="stat-label">完全重复组</div></div>
<div class="stat-item"><div class="stat-num exact">${totalExactHeadings}</div><div class="stat-label">重复标题数</div></div>
<div class="stat-item"><div class="stat-num similar">${similarGroups.length}</div><div class="stat-label">相似标题组</div></div>
<div class="stat-item"><div class="stat-num similar">${totalSimilarTitles}</div><div class="stat-label">相似标题数</div></div>
</div>

<h2>🔴 完全重复 (${exactGroups.size} 组)</h2>
`;

        for (const [title, infos] of exactGroups) {
            html += `<div class="group-box"><h3>"${this.escapeHtml(title)}" — ${infos.length} 次出现</h3><ul>`;
            for (const info of infos) {
                html += `<li><span class="file-link">${this.escapeHtml(info.filePath)}</span> (第 ${info.position.startLine + 1} 行)</li>`;
            }
            html += `</ul></div>\n`;
        }

        if (similarGroups.length > 0) {
            html += `<h2>🟠 相似标题组 (${similarGroups.length} 组)</h2>\n`;
            for (const group of similarGroups) {
                const titles = Array.from(group);
                html += `<div class="group-box similar-group"><h3>${titles.length} 个相似标题</h3><ul>`;
                for (const title of titles) {
                    html += `<li>"${this.escapeHtml(title)}"</li>`;
                }
                html += `</ul></div>\n`;
            }
        }

        html += `</body></html>`;

        const fileName = `重复大纲报告-${Date.now()}.html`;
        const file = await this.app.vault.create(fileName, html);
        this.app.workspace.getLeaf("tab").openFile(file);
        new Notice("HTML 报告已导出！");
    }

    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // ===== 点击重复标题的跳转与交互 =====

    /** 跳转到指定标题所在的文件与行 */
    private async navigateToHeading(info: HeadingInfo): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(info.filePath);
        if (!(file instanceof TFile)) return;
        const leaf = this.app.workspace.getLeaf(false);
        await leaf.openFile(file, { active: true });
        const view = leaf.view;
        if (view instanceof MarkdownView) {
            const editor = view.editor;
            const line = info.position.startLine;
            editor.setCursor({ line, ch: 0 });
            editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
        }
        // 跳转后主动刷新字数视图，确保目标文档的重复标记立即显示
        this.refreshWordCountView();
    }

    /**
     * 点击重复标题后弹出菜单：列出所有重复/相似位置，可点击跳转、对比或忽略。
     */
    private openDuplicateLocationMenu(
        coreTitle: string,
        filePath: string,
        line: number,
        evt: MouseEvent
    ): void {
        const related = this.headingIndex.getAllRelated(coreTitle);
        if (related.length === 0) return;

        const selfStartLine = line - 1;
        const isSelf = (h: HeadingInfo) =>
            h.filePath === filePath && h.position.startLine === selfStartLine;

        const menu = new Menu();
        menu.addItem((item) =>
            item
                .setTitle(
                    related.length === 1 ? "1 处重复 / 相似" : `${related.length} 处重复 / 相似`
                )
                .setDisabled(true)
        );
        menu.addSeparator();

        for (const h of related) {
            menu.addItem((item) => {
                const loc = `${h.filePath} : 第 ${h.position.startLine + 1} 行`;
                item.setTitle(isSelf(h) ? `（本文）${loc}` : loc);
                item.setIcon(isSelf(h) ? "dot" : "file");
                item.onClick(() => {
                    this.navigateToHeading(h);
                });
            });
        }

        const status = this.headingIndex.getDuplicateStatus(coreTitle);
        if (status !== "none") {
            menu.addSeparator();
            const ordered = [...related].sort((a, b) => (isSelf(a) ? -1 : 0) - (isSelf(b) ? -1 : 0));
            menu.addItem((item) =>
                item
                    .setTitle("对比大纲内容")
                    .setIcon("columns")
                    .onClick(() => {
                        this.openDirectContentDiff(ordered);
                    })
            );
            menu.addItem((item) =>
                item
                    .setTitle("忽略此标题")
                    .setIcon("circle-slash")
                    .onClick(() => {
                        const selfInfo = related.find(isSelf);
                        if (selfInfo) this.ignoreHeading(selfInfo);
                    })
            );
        }

        menu.showAtMouseEvent(evt);
    }

    // ===== 注：此处原有的 updateDynamicStyles()（写入 --hdd-exact-bg / --hdd-similar-bg）
    // 随 P1 修复一并移除 —— 两个变量的消费者是已废弃的编辑器内高亮 CSS，
    // 与之对应的「标记颜色」设置项也已从面板删除。
}
