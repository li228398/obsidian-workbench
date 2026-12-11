import { App, Modal, Notice, setIcon, Platform } from "obsidian";
import type HeadingDuplicatePlugin from "./main";
import { WORD_COUNT_VIEW_TYPE } from "./word-count-view";
import { DUP_BROWSER_VIEW_TYPE } from "./duplicate-browser-view";
import { TASK_VIEW_TYPE } from "./task-view";
import { BOOKMARK_VIEW_TYPE } from "./bookmark-view";
import { FOLDER_OUTLINE_VIEW_TYPE } from "./folder-outline-view";
import { LINK_CHECKUP_VIEW_TYPE } from "./link-checkup-view";
import { AUTHOR_VIEW_TYPE } from "./author-summary-view";
import { BOOK_ENTRY_VIEW_TYPE } from "./book-entry-view";
import { OUTLINE_BOARD_VIEW_TYPE } from "./outline-board-view";
import { HEALTH_CENTER_VIEW_TYPE } from "./health-center-view";
import { GuideModal } from "./guide-modal";
import { getPluginCommandIds, resolveCommandId } from "./utils";
import { getErrorLog } from "./error-log";
import { ErrorLogModal } from "./error-log-modal";
import { swallow } from './swallow'

const MOSS = "var(--text-accent)";

/** 首页 Tab：常用入口 + 数据卡片 + 错误日志（对齐高亮块「功能导航」的首页）。 */
const HOME_TAB = "首页";
/** 视图分区的 Tab 标题（与命令分组区分开）。 */
const VIEW_TAB = "视图（侧边栏 / 新标签页）";

/** launcher 自己的「常用固定」持久化键（与 guide-modal 的 settings.pinned 分开，避免互相重置清空）。 */
const viewKey = (t: string) => `view:${t}`;
const cmdKey = (id: string) => `cmd:${id}`;

/** 默认常用项：书籍大纲 + 两个最高频命令。 */
const DEFAULT_LAUNCHER_PINNED: string[] = [
	"cmd:quick-outline-search",
	`view:${FOLDER_OUTLINE_VIEW_TYPE}`,
	"cmd:search-heading-duplicate",
	"cmd:open-duplicate-tasks",
];

/**
 * 视图清单：Tab「视图」与置顶项解析**共用这一份**。
 * 之前这两处各写了一遍同样的 7 个视图，加一个视图要改两处、漏一处就漂移。
 */
const LAUNCHER_VIEWS: Array<{ label: string; viewType: string }> = [
	// 2026-11-17：体检中心排第一 —— 它是「现在最该修什么」的总入口，其余视图是它的下钻层，
	// 排在末尾等于把总入口埋进第 11 条（用户实测反馈"没找到"）。
	{ label: "体检中心", viewType: HEALTH_CENTER_VIEW_TYPE },
	{ label: "书籍大纲", viewType: FOLDER_OUTLINE_VIEW_TYPE },
	{ label: "大纲字数统计", viewType: WORD_COUNT_VIEW_TYPE },
	{ label: "重复大纲浏览器", viewType: DUP_BROWSER_VIEW_TYPE },
	{ label: "最近 7 天任务视图", viewType: TASK_VIEW_TYPE },
	{ label: "大纲收藏面板", viewType: BOOKMARK_VIEW_TYPE },
	// 2026-12-10（用户实测反馈「合并了但功能菜单里还是俩」）：只留合并入口。
	// 「标题链接健康度」「无意义链接体检」不再是两个菜单项，它们是这个视图的两个页签
	// （命令面板里仍可按类型直接落到某个页签，见 commands.ts）。
	{ label: "链接体检（标题 + 无意义）", viewType: LINK_CHECKUP_VIEW_TYPE },
	{ label: "作者汇总", viewType: AUTHOR_VIEW_TYPE },
	{ label: "短书籍", viewType: BOOK_ENTRY_VIEW_TYPE },
	{ label: "大纲看板（全库）", viewType: OUTLINE_BOARD_VIEW_TYPE },
];

/** 菜单分区：Tab 由分区的 title 自动生成（不另维护一份 Tab 清单，避免两处不同步）。 */
interface Section {
	title: string;
	items: Item[];
	/** 常用置顶区：套一个淡底容器，与普通分组拉开层次。 */
	pinned?: boolean;
}

/**
 * 就地设置一组样式（本文件既有写法是逐条 setProperty，这里收敛成 helper，少写几十行）。
 * ⚠ 用 Object.keys 而不是 Object.entries：本仓库 tsconfig 的 lib 只到 ES7，
 *   Object.entries 属 ES2017，会直接编译不过。
 */
function lay(el: HTMLElement, styles: Record<string, string>): void {
	for (const k of Object.keys(styles)) {
		// ⚠️ `style.setProperty` **只认 kebab-case**，传 camelCase 会被**静默丢弃**（不报错、不生效）。
		// 2026-10-16 用户报「移动端功能导航强制一行、右侧被截断」：这里的 `flexWrap: "wrap"`
		// 被丢掉 → 容器退回默认 `nowrap` → 三个分页 Tab 挤在一行、第三个被裁掉。
		// 同一批被丢的还有 chip 的 borderRadius / boxShadow / whiteSpace / fontSize / lineHeight
		//（它们"看起来还行"是因为 Obsidian 默认 button 样式恰好补上了大部分）。
		// 修法：helper 内统一转 kebab，调用点继续写 camelCase（可读性不变）。
		const prop = k.startsWith("--") ? k : k.replace(/[A-Z]/g, (ch) => "-" + ch.toLowerCase());
		el.style.setProperty(prop, styles[k]);
	}
}

interface CmdEntry {
	label: string;
	commandId: string;
	section: string;
}

interface ViewEntry {
	label: string;
	viewType: string;
}

interface Item {
	icon: string;
	name: string;
	desc: string;
	onClick: () => void;
	pinKey?: string;
	/** 视图类：显示「已开 / 已关」徽标并支持一键开/关。 */
	viewType?: string;
}

/**
 * 下拉「快速启动」菜单（v2.0.59 → 2026-10-10 升级为可搜索 Modal，对齐 vault 的 FunctionMenuModal）。
 *
 * 解决用户痛点：分不清哪些是「侧边栏视图」、哪些是「会弹出的模态页面 / 命令」。
 * 因此明确分区：
 *   - 常用 · 快捷入口（置顶，星标固定，跨会话持久化到 settings.launcherPinned）
 *   - 视图（侧边栏 / 新标签页）：可一键开 / 关，带「已开 / 已关」徽标
 *   - 模态页面与命令（点击执行）
 *
 * 命令列表**从插件命令注册表自动派生**（B）：新增命令即自动出现在「其它功能」分区，不会漏；
 * 已知命令用下面的 CURATED_SECTIONS 给出中文分组，便于菜单自印证。
 *
 * 由 ribbon 图标或命令 open-launcher-menu 触发。
 */
export function openLauncherMenu(
	app: App,
	plugin: HeadingDuplicatePlugin,
	_evt?: MouseEvent,
	initialTab?: string
): void {
	new LauncherMenuModal(app, plugin, initialTab).open();
}

/** 不应出现在 launcher 里的「元命令」（打开自身 / 打开各类视图的快捷命令）。 */
const META_CMDS = new Set([
	"open-toolbox",
	"open-launcher-menu",
	"open-duplicate-browser",
	"open-task-board",
	"open-folder-outline",
	"check-link-health",
	"check-meaningless-links",
	"open-author-summary",
	// 2026-11-08：书籍条目是视图开关类命令（启动菜单里由「视图」分区承载），
	// 不排除会被 verify-nav 误报成「已注册但两个导航都没覆盖」。
	"open-book-entries",
	// 2026-11-15：大纲看板同理（OD-02 的同一处遗漏 —— 视图早就列在「视图」分区，
	// 但这条等价命令没进 meta，verify-nav ② 一直报「未在任何导航覆盖」）。
	"open-outline-board",
	// 2026-11-17：体检中心同理（视图开关类命令，视图已在「视图」分区列出）
	"open-health-center",
]);

/** 已知命令的中文分组（id → 分区）。未列出的命令自动归入「其它功能」。 */
const CURATED_SECTIONS: Record<string, string> = {
	"duplicate-self-check": "引导与自检",
	"show-doc-banner": "引导与自检",
	"open-error-log": "引导与自检",
	"view-usage-log": "引导与自检",
	"quick-outline-search": "检测与查重",
	"toggle-editor-toolbar": "检测与查重",
	"search-heading-duplicate": "检测与查重",
	"check-current-file-duplicates": "检测与查重",
	"scan-all-duplicates": "检测与查重",
	"ignore-heading-at-cursor": "检测与查重",
	"compare-heading-content": "对比与合并",
	"merge-duplicate-headings": "对比与合并",
	"undo-last-merge": "对比与合并",
	"undo-last-action": "对比与合并",
	"global-merge-preview": "对比与合并",
	"open-duplicate-tasks": "任务与报告",
	"show-all-duplicates": "任务与报告",
	"export-duplicate-report": "任务与报告",
	"export-html-report": "任务与报告",
	"toggle-heading-bookmark": "大纲收藏",
	"open-heading-bookmarks": "大纲收藏",
	"bookmark-checkup": "大纲收藏",
	"bookmark-import-native": "大纲收藏",
	"insert-reading-waypoint": "大纲收藏",
	"toggle-folder-book": "书库",
	"manage-folder-books": "书库",
	"bookmark-restore-backup": "书库",
	"rebuild-heading-index": "索引维护",
	"check-outline-health": "章节体检",
	"book-skeleton-check": "章节体检",
	// 2026-12-10：命令注册表自动派生虽能兜住，但静态导航检查只看字面 id，
	// 这条一直被判成「两个导航都没覆盖」。分组与中文名一并补上。
	"outline-evolution": "章节体检",
	"normalize-headings": "标题与目录",
	"normalize-author-separators": "标题与目录",
	"export-heading-section": "标题与目录",
	"insert-outline-toc": "标题与目录",
	"remove-outline-toc": "标题与目录",
	"toggle-floating-toc": "悬浮大纲",
	"tag-heading-time": "悬浮大纲",
	"clean-time-tags": "悬浮大纲",
	"replace-in-doc": "标题与目录",
	"replace-in-files": "标题与目录",
};

/**
 * 已知命令的中文名兜底：`app.commands.findCommand(id).name` 在部分版本/时序下取不到，
 * 此时会回退成英文 id（用户看到一片英文）。这里按 id 给出中文名，取不到 name 时优先用它。
 */
const CURATED_LABELS: Record<string, string> = {
	"compare-heading-content": "对比大纲内容（Diff）",
	"merge-duplicate-headings": "合并重复大纲内容",
	"undo-last-merge": "撤销上一次合并",
	"undo-last-action": "撤销上一步操作（忽略/合并/替换/收藏）",
	"global-merge-preview": "全局合并去重预览",
	"rebuild-heading-index": "重建大纲索引",
	"show-all-duplicates": "生成重复大纲报告",
	"export-html-report": "导出 HTML 重复报告",
	"open-duplicate-browser": "打开重复大纲浏览器",
	"open-author-summary": "打开作者汇总",
	"open-book-entries": "打开短书籍",
	"normalize-author-separators": "规范化作者分隔符",
	"quick-outline-search": "快速搜索大纲（全库即时）",
	"toggle-editor-toolbar": "编辑工具栏：收起 / 展开",
	"search-heading-duplicate": "搜索大纲是否重复",
	"check-current-file-duplicates": "检查当前文件重复标题",
	"ignore-heading-at-cursor": "忽略当前标题",
	"open-duplicate-tasks": "打开重复标题待办清单",
	"open-task-board": "打开最近 7 天任务视图",
	"open-folder-outline": "打开书籍大纲视图",
	"toggle-folder-book": "收藏 / 取消收藏当前文件夹为一本书",
	"manage-folder-books": "管理书库（重命名 / 移除）",
	"show-doc-banner": "显示当前文档内重复提醒横幅",
	"scan-all-duplicates": "全库体检：扫描全部重复标题",
	"export-duplicate-report": "导出重复标题 Markdown 清单",
	"toggle-heading-bookmark": "收藏 / 取消收藏当前大纲",
	"open-heading-bookmarks": "打开大纲收藏面板",
	"insert-reading-waypoint": "插入阅读路标（时间戳 + 一句话）",
	"bookmark-checkup": "大纲收藏体检",
	"duplicate-self-check": "重复检测自检",
	"bookmark-import-native": "从 Obsidian 书签导入大纲收藏",
	"bookmark-restore-backup": "从备份恢复收藏",
	"insert-outline-toc": "插入 / 更新大纲目录（TOC）",
	"remove-outline-toc": "删除大纲目录（TOC）",
	"check-outline-health": "章节健康度体检",
	"book-skeleton-check": "成书体检（一本书的跨篇大纲）",
	"outline-evolution": "演化史（当前笔记）",
	"check-link-health": "链接体检：标题链接",
	"check-meaningless-links": "链接体检：无意义链接",
	"toggle-floating-toc": "显示 / 隐藏悬浮大纲",
	"tag-heading-time": "给当前大纲打时间标记",
	"clean-time-tags": "清理当前文档残留的时间标记",
	"normalize-headings": "标题规范化",
	"export-heading-section": "导出当前大纲章节为 Markdown",
	"replace-in-doc": "文档内批量替换",
	"replace-in-files": "跨文件批量替换",
	"open-error-log": "打开错误与运行日志",
	"view-usage-log": "查看使用频次（近 4 周）",
	"open-toolbox": "打开超级大纲：功能导航",
	"open-launcher-menu": "打开快速启动菜单",
};

/** 会弹出独立窗口的入口：单开「模态页面」分区，与常驻视图 / 普通命令区分。 */
const MODAL_TAB = "模态页面";
const MODAL_COMMANDS = new Set([
    "global-merge-preview",
    "normalize-author-separators",
    "search-heading-duplicate",
    "quick-outline-search",
    "open-duplicate-tasks",
    "manage-folder-books",
    "bookmark-checkup",
    "bookmark-import-native",
    "bookmark-restore-backup",
    "replace-in-doc",
    "replace-in-files",
    "open-error-log",
    "view-usage-log",
    "open-toolbox",
]);

/** 分区展示顺序（顶部常用区与底部完整导航单独处理）。 */
const SECTION_ORDER = [
	"引导与自检",
	"检测与查重",
	"对比与合并",
	"任务与报告",
	"大纲收藏",
	"书库",
	"索引维护",
	"章节体检",
	"标题与目录",
	"悬浮大纲",
	"其它功能",
];

/**
 * obsidian.d.ts 没有声明 `app.commands`（Obsidian 内部 API，运行时确实存在）。
 * 收敛成这一处断言，避免各处散落 `as any` —— 将来官方补了类型，只需改这里。
 */
function findCommandName(app: App, id: string): string | undefined {
	const cmds = (app as unknown as {
		commands?: { findCommand: (id: string) => { name?: string } | undefined };
	}).commands;
	return cmds?.findCommand(id)?.name;
}

export class LauncherMenuModal extends Modal {
	private query = "";
	/** 搜索框引用：空态里的「清空搜索」要能把输入框一起清掉（只清 query 会留下骗人的文字）。 */
	private searchEl: HTMLInputElement | null = null;
	private bodyEl!: HTMLElement;
	private tabsEl!: HTMLElement;
	/** 当前分页：`首页` 或某个分区标题（列表只在搜索态下跨 Tab 汇总）。 */
	private tab: string = HOME_TAB;

	// `app` 不再用 private 重复声明：基类 Modal 已有 public app: App，
	// 再声明一次会与基类冲突（TS2415）。这里直接用继承来的 this.app 即可。
	/** initialTab：打开即落到指定分区（R2 收尾：「⋯ → 模态页面」一步直达）。 */
	constructor(app: App, private plugin: HeadingDuplicatePlugin, initialTab?: string) {
		super(app);
		if (initialTab) this.tab = initialTab;
	}

	onOpen(): void {
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.style.setProperty("padding", "0");

		const shell = contentEl.createDiv({ cls: "hd-fm-shell" });
		shell.style.setProperty("display", "flex");
		shell.style.setProperty("flex-direction", "column");
		shell.style.setProperty("max-height", "84vh");
		shell.style.setProperty("width", Platform.isMobile ? "92vw" : "640px");
		// 640px 是期望宽度，不得超过模态框可用宽度（否则横向溢出 → 滚动条）
		shell.style.setProperty("max-width", "100%", "important");
		shell.style.setProperty("box-sizing", "border-box", "important");
		shell.style.setProperty("border-radius", "12px", "important");
		shell.style.setProperty("overflow", "hidden");
		shell.style.setProperty("background", "var(--background-primary)", "important");
		shell.style.setProperty("border", "1px solid var(--background-modifier-border)", "important");

		// 标题栏
		const head = shell.createDiv({ cls: "hd-fm-head" });
		head.style.setProperty("display", "flex");
		head.style.setProperty("align-items", "center");
		head.style.setProperty("gap", "8px");
		head.style.setProperty("padding", "12px 16px");
		head.style.setProperty("background", `color-mix(in srgb, ${MOSS} 16%, var(--background-primary))`, "important");
		head.style.setProperty("border-bottom", "1px solid var(--background-modifier-border)", "important");
		const titleEl = head.createSpan();
		titleEl.textContent = "超级大纲：功能菜单";
		titleEl.style.setProperty("font-weight", "700", "important");
		titleEl.style.setProperty("font-size", "15px", "important");
		titleEl.style.setProperty("flex", "1");
		titleEl.style.setProperty("color", "var(--text-normal)", "important");

		// 搜索框
		const searchWrap = shell.createDiv();
		searchWrap.style.setProperty("padding", "10px 16px");
		searchWrap.style.setProperty("border-bottom", "1px solid var(--background-modifier-border)", "important");
		const search = searchWrap.createEl("input", { cls: "hd-fm-search" });
		search.type = "text";
		search.placeholder = "搜索视图 / 命令 / 功能…";
		search.style.setProperty("width", "100%", "important");
		search.style.setProperty("box-sizing", "border-box", "important");
		search.style.setProperty("padding", "8px 10px");
		search.style.setProperty("border-radius", "8px", "important");
		search.style.setProperty("border", "1px solid var(--background-modifier-border)", "important");
		search.style.setProperty("background", "var(--background-secondary)", "important");
		search.style.setProperty("color", "var(--text-normal)", "important");
		search.addEventListener("input", () => {
			this.query = search.value.trim().toLowerCase();
			this.renderList();
		});
		this.searchEl = search;
		window.setTimeout(() => search.focus(), 0);

		// 分页 Tab（首页 + 各分区）：避免一屏到底、要下翻很久才找得到功能
		this.tabsEl = shell.createDiv({ cls: "hd-fm-tabs" });
		// 2026-10-16：补 maxWidth —— Tab 文案再长也不许把这一行撑出模态框（配合 lay 的
		// kebab 转换，flex-wrap 现在才真正生效，窄屏会换行而不是被裁掉）。
		lay(this.tabsEl, {
			display: "flex",
			flexWrap: "wrap",
			gap: "6px",
			padding: "8px 12px 0",
			maxWidth: "100%",
			boxSizing: "border-box",
		});

		// 列表主体
		const body = shell.createDiv({ cls: "hd-fm-body" });
		body.style.setProperty("padding", "8px 12px 14px");
		body.style.setProperty("overflow-y", "auto");
		body.style.setProperty("box-sizing", "border-box");
		body.style.setProperty("min-width", "0");
		body.style.setProperty("flex", "1");
		this.bodyEl = body;
		this.renderList();
	}

	/** 从注册表自动派生命令（B）：已知命令按中文分组，未列出的归「其它功能」。 */
	private collectCommands(): CmdEntry[] {
		const plugin = this.plugin;
		const manifestId = plugin.manifest.id;
		const registry: string[] = [];
		try {
			for (const id of getPluginCommandIds(this.app, manifestId)) registry.push(id);
		} catch (e) {
		  /* 注册表读取失败 → 退回空，不阻塞菜单 */
		  swallow('launcher-menu:silent', e)
		}
		const known = new Set(Object.keys(CURATED_SECTIONS));
		const out: CmdEntry[] = [];
		for (const id of registry) {
			if (META_CMDS.has(id)) continue;
			const name = CURATED_LABELS[id] ?? findCommandName(this.app, id) ?? id;
			out.push({ label: name, commandId: id, section: known.has(id) ? CURATED_SECTIONS[id] : "其它功能" });
		}
		return out;
	}

	private renderList(): void {
		const body = this.bodyEl;
		body.empty();
		this.renderTabs();
		const q = this.query;

		// 首页：常用入口 + 数据卡片 + 错误日志。
		// 搜索态下即使停在第 1 页也走"跨 Tab 搜索"，否则用户会因为"当前 Tab 不对"而搜不到东西。
		if (!q && this.tab === HOME_TAB) {
			this.renderHome(body);
			return;
		}

		const sections = this.buildSections();
		let shown = 0;
		for (const sec of sections) {
			// 「常用 · 快捷入口」属于首页，不在普通 Tab 里重复占位
			if (sec.pinned) continue;
			// 非搜索态：只渲染当前 Tab 对应的分区（这就是"分页"要解决的问题——不必一路下翻）
			if (!q && sec.title !== this.tab) continue;
			const items = sec.items.filter(
				(it) => !q || it.name.toLowerCase().includes(q) || (it.desc ?? "").toLowerCase().includes(q)
			);
			if (items.length === 0) continue;
			shown += items.length;
			this.renderSection(body, sec.title, items, this.pinnedList(), false);
		}

		if (shown === 0) {
			// 空态补「下一步」（3.0 批 1-②）：原来只有一句"换个关键词试试"，
			// 用户唯一的动作是自己去删输入框 —— 这里直接给按钮。
			const empty = body.createDiv();
			empty.style.setProperty("padding", "20px 4px");
			empty.style.setProperty("text-align", "center", "important");
			empty.style.setProperty("color", "var(--text-muted)", "important");
			const msg = empty.createDiv({
				text: q ? "没有匹配的功能，换个关键词试试。" : "这一页暂时没有内容。",
			});
			msg.style.setProperty("margin-bottom", "10px");
			if (q) {
				const clear = empty.createEl("button", { text: "清空搜索" });
				lay(clear, {
					cursor: "pointer",
					padding: "4px 12px",
					borderRadius: "999px",
					border: "1px solid var(--background-modifier-border)",
					background: "var(--background-secondary)",
					color: "var(--text-normal)",
				});
				clear.addEventListener("click", () => {
					this.query = "";
					if (this.searchEl) {
						this.searchEl.value = "";
						this.searchEl.focus();
					}
					this.renderList();
				});
			}
		}
	}

	/** 当前置顶列表（设置里从未存过时回退默认）。 */
	private pinnedList(): string[] {
		return this.plugin.settings.launcherPinned ?? DEFAULT_LAUNCHER_PINNED;
	}

	/** 分类汇总：置顶区 + 视图 + 各命令分组。Tab 也从这里派生，避免两处清单不同步。 */
	private buildSections(): Section[] {
		const pinned = this.pinnedList();
		const pinnedSet = new Set(pinned);
		const sections: Section[] = [];

		// ── 常用 · 快捷入口（置顶）──
		const pinnedItems: Item[] = pinned
			.map((k) => this.resolvePinned(k))
			.filter((it): it is Item => !!it);
		if (pinnedItems.length) sections.push({ title: "常用 · 快捷入口", items: pinnedItems, pinned: true });

		// ── 视图（侧边栏 / 新标签页）──
		const viewItems: Item[] = LAUNCHER_VIEWS.map((v) => ({
			icon: "panels-top-left",
			name: v.label,
			desc: "侧边栏 / 新标签页视图",
			viewType: v.viewType,
			// 只打开、不 toggle（OD-01）：菜单点完就关，用户不会「再点一下」把视图关掉
			onClick: () => void openView(this.plugin, v.viewType),
			pinKey: viewKey(v.viewType),
		})).filter((it) => !pinnedSet.has(it.pinKey ?? ""));
		if (viewItems.length) sections.push({ title: VIEW_TAB, items: viewItems });

		// ── 命令（按中文分组，自动派生）──
		const cmds = this.collectCommands();
		for (const sec of SECTION_ORDER) {
			const items = cmds
				.filter((c) => c.section === sec && !MODAL_COMMANDS.has(c.commandId) && !pinnedSet.has(cmdKey(c.commandId)))
				.map<Item>((c) => ({
					icon: "terminal",
					name: c.label,
					desc: "命令（点击执行）",
					onClick: () => this.exec(c.commandId),
					pinKey: cmdKey(c.commandId),
				}));
			if (items.length) sections.push({ title: sec, items });
		}

		// 「⋯ → 模态页面」现在能落到真实分区：原来这个 Tab 根本不存在，
		// renderTabs 会把 tab 重置回首页，用户以为「只接入了菜单、看不出哪些是弹窗」。
		const modalItems: Item[] = cmds
			.filter((c) => MODAL_COMMANDS.has(c.commandId) && !pinnedSet.has(cmdKey(c.commandId)))
			.map<Item>((c) => ({
				icon: "app-window",
				name: c.label,
				desc: "模态页面（弹窗处理，不占视图）",
				onClick: () => this.exec(c.commandId),
				pinKey: cmdKey(c.commandId),
			}));
		if (modalItems.length) sections.push({ title: MODAL_TAB, items: modalItems });
		return sections;
	}

	/** 分页 Tab：首页 + 各分区。只列**有内容**的分区，点进去不会空手。 */
	private renderTabs(): void {
		const bar = this.tabsEl;
		bar.empty();
		const titles: string[] = [HOME_TAB];
		for (const sec of this.buildSections()) {
			if (!sec.pinned) titles.push(sec.title);
		}
		// 置顶项变化等导致当前 Tab 消失时回首页，避免点开后一片空白
		if (!titles.includes(this.tab)) this.tab = HOME_TAB;

		for (const t of titles) {
			const on = t === this.tab;
			const chip = bar.createEl("button", { cls: "hd-fm-tab", text: t });
			chip.type = "button";
			lay(chip, {
				height: "auto",
				padding: "2px 10px",
				borderRadius: "999px",
				border: `1px solid ${on ? MOSS : "var(--background-modifier-border)"}`,
				background: on ? `color-mix(in srgb, ${MOSS} 18%, transparent)` : "var(--background-secondary)",
				boxShadow: "none",
				color: on ? MOSS : "var(--text-normal)",
				cursor: "pointer",
				fontSize: "11.5px",
				lineHeight: "1.7",
				whiteSpace: "nowrap",
			});
			chip.addEventListener("click", () => {
				this.tab = t;
				this.renderList();
			});
		}
	}

	/** 首页内容：引导 → 常用入口 → 数据卡片 → 错误日志。 */
	private renderHome(body: HTMLElement): void {
		// ① 引导（首页专属，不再常驻占普通 Tab 的位置）
		body.appendChild(
			this.makeRow("compass", "插件介绍 / 新手引导", "三句话看懂本插件能做什么、从哪里开始。", () =>
				new GuideModal(this.app, this.plugin).open()
			)
		);

		// ② 常用 · 快捷入口
		const pinned = this.pinnedList();
		const pinnedItems = pinned.map((k) => this.resolvePinned(k)).filter((it): it is Item => !!it);
		if (pinnedItems.length) {
			this.renderSection(body, "常用 · 快捷入口", pinnedItems, pinned, true);
		} else {
			// 空态补下一步（3.0 批 1-②）：置顶全被取消后这里原来是一片空白，
			// 用户不知道"常用"是自己能加的，也不知道加在哪。
			const tip = body.createDiv({
				text: "还没有常用项：在下面各分区的入口右侧点星标就能置顶到这里。",
			});
			lay(tip, {
				fontSize: "12px",
				color: "var(--text-muted)",
				padding: "2px 6px 8px",
			});
		}

		// ③ 数据卡片
		this.renderStats(body);

		// ④ 错误日志
		this.renderLogSummary(body);
	}

	/**
	 * 首页数据卡片：紧凑小卡（一行 4 个，不占纵向空间）。
	 * 取数**全部走已建好的内存索引**，绝不在打开菜单时触发全库扫描——否则菜单要转圈。
	 *
	 * 2026-11-17（3.0 批 1-①）：四个数字全部变可点。原来只是 `div`，看到「重复组 37」
	 * 想知道是哪 37 组，得关掉菜单再自己去开视图 —— 正是"五步变一步"要反对的那种。
	 * 可点提示走点状下划线，不额外加底色（卡片本身已经有底色）。
	 */
	private renderStats(body: HTMLElement): void {
		this.renderSectionTitle(body, "概览");
		const wrap = body.createDiv({ cls: "hd-fm-cards" });
		lay(wrap, { display: "flex", flexWrap: "wrap", gap: "8px", margin: "0 4px 4px" });
		for (const s of this.buildStats()) {
			const card = wrap.createDiv({ cls: "hd-fm-card is-clickable" });
			lay(card, {
				flex: "1 1 84px",
				minWidth: "84px",
				padding: "6px 8px",
				borderRadius: "8px",
				background: "var(--background-secondary)",
				border: "1px solid var(--background-modifier-border)",
				cursor: "pointer",
			});
			// 口径悬停：这些数字此前没有任何解释（「重复组」到底是精确还是含相似，没人猜得到）
			card.title = s.hint;
			card.setAttribute("role", "button");
			card.tabIndex = 0;
			const go = () => {
				this.close();
				s.onOpen();
			};
			card.addEventListener("click", go);
			card.addEventListener("keydown", (e: KeyboardEvent) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					go();
				}
			});
			const v = card.createDiv({ cls: "hd-fm-card-v", text: s.value });
			lay(v, { fontSize: "17px", fontWeight: "800", lineHeight: "1.15" });
			v.style.setProperty("text-decoration", "underline dotted");
			v.style.setProperty("text-underline-offset", "3px");
			const k = card.createDiv({ cls: "hd-fm-card-k", text: s.label });
			lay(k, { fontSize: "11px", color: "var(--text-muted)" });
		}
	}

	/** 四个指标的取数：全部读现成索引，零 I/O、零 await。 */
	private buildStats(): Array<{
		label: string;
		value: string;
		hint: string;
		onOpen: () => void;
	}> {
		const idx = this.plugin.headingIndex;
		let headings = 0;
		let groups = 0;
		try {
			headings = idx?.getAllHeadings?.().length ?? 0;
			groups = (idx?.getExactGroups?.().size ?? 0) + (idx?.getSimilarGroups?.().length ?? 0);
		} catch {
			// 启动早期索引未就绪：显示 0 即可，绝不让菜单因此打不开
			headings = 0;
			groups = 0;
		}
		const open = (viewType: string) => () => void openView(this.plugin, viewType);
		return [
			{
				label: "大纲标题",
				value: String(headings),
				hint: "索引里的标题总数（受层级范围 / 最小长度 / 忽略规则影响，不是全文标题数）· 点开看逐条字数",
				onOpen: open(WORD_COUNT_VIEW_TYPE),
			},
			{
				label: "重复组",
				value: String(groups),
				hint: "精确重复组 + 相似组之和 · 点开看每组出现在哪些位置",
				onOpen: open(DUP_BROWSER_VIEW_TYPE),
			},
			{
				label: "大纲收藏",
				value: String(this.plugin.bookmarkStore?.listAllBookmarks?.().length ?? 0),
				hint: "收藏的标题条数 · 点开管理收藏",
				onOpen: open(BOOKMARK_VIEW_TYPE),
			},
			{
				label: "书库文件夹",
				value: String(this.plugin.folderBookStore?.count ?? 0),
				hint: "书库里登记的书（文件夹）数 · 点开书籍大纲",
				onOpen: open(FOLDER_OUTLINE_VIEW_TYPE),
			},
		];
	}

	/** 首页的错误日志：最多列最近 5 条 + 「查看全部」打开完整面板。 */
	private renderLogSummary(body: HTMLElement): void {
		const entries = getErrorLog()?.getAll() ?? [];
		const errCount = entries.filter((e) => e.level === "error").length;
		const summary = entries.length === 0 ? "暂无" : `${entries.length} 条${errCount ? ` · ${errCount} 个错误` : ""}`;
		this.renderSectionTitle(
			body,
			"错误与运行日志",
			{ label: "查看全部", onClick: () => new ErrorLogModal(this.app).open() },
			summary
		);

		if (entries.length === 0) {
			const empty = body.createDiv({ cls: "hd-fm-log-empty", text: "暂无日志，一切正常" });
			lay(empty, { fontSize: "12px", color: "var(--text-faint)", padding: "2px 6px 4px" });
			return;
		}

		for (const e of entries.slice(0, 5)) {
			const row = body.createDiv({ cls: "hd-fm-log-row" });
			lay(row, {
				display: "flex",
				alignItems: "flex-start",
				gap: "8px",
				margin: "0 4px 4px",
				padding: "5px 8px",
				borderRadius: "6px",
				background: "var(--background-secondary)",
			});
			const icon = row.createSpan({ cls: "hd-fm-log-icon" });
			setIcon(icon, e.level === "error" ? "circle-x" : e.level === "warn" ? "alert-triangle" : "info");
			lay(icon, { flexShrink: "0", fontSize: "11px", lineHeight: "1.5" });
			const msg = row.createDiv({ cls: "hd-fm-log-msg", text: e.message });
			// 折行而非截断：错误信息被省略号吃掉就等于没记（首页只列 5 条，不会太长）
			lay(msg, { flex: "1", minWidth: "0", fontSize: "12px", lineHeight: "1.45", overflowWrap: "anywhere" });
			const time = row.createSpan({ cls: "hd-fm-log-time", text: e.time });
			lay(time, {
				flexShrink: "0",
				fontSize: "10.5px",
				color: "var(--text-faint)",
				fontVariantNumeric: "tabular-nums",
			});
		}
	}

	/** 分区小标题（可选：右侧说明文字与一个「查看全部」小按钮）。 */
	private renderSectionTitle(
		body: HTMLElement,
		title: string,
		action?: { label: string; onClick: () => void },
		trailing?: string
	): void {
		const header = body.createDiv({ cls: "hd-fm-section-row" });
		lay(header, { display: "flex", alignItems: "center", gap: "8px", margin: "12px 4px 6px" });
		const t = header.createDiv({ cls: "hd-fm-section", text: title });
		lay(t, {
			flex: "1",
			fontSize: "12px",
			fontWeight: "600",
			letterSpacing: "0.04em",
			color: MOSS,
			textTransform: "uppercase",
		});
		if (trailing) {
			const s = header.createSpan({ cls: "hd-fm-section-note", text: trailing });
			lay(s, { fontSize: "11px", color: "var(--text-muted)" });
		}
		if (action) {
			const btn = header.createEl("button", { cls: "hd-fm-mini", text: action.label });
			btn.type = "button";
			lay(btn, {
				height: "auto",
				padding: "1px 8px",
				borderRadius: "6px",
				border: "1px solid var(--background-modifier-border)",
				background: "transparent",
				boxShadow: "none",
				color: MOSS,
				cursor: "pointer",
				fontSize: "11px",
				lineHeight: "1.7",
			});
			btn.addEventListener("click", (e) => {
				e.stopPropagation();
				action.onClick();
			});
		}
	}

	private renderSection(
		parent: HTMLElement,
		title: string,
		items: Item[],
		pinned: string[],
		pinnedZone: boolean
	): void {
		const q = this.query;
		const filtered = items.filter(
			(it) => !q || it.name.toLowerCase().includes(q) || (it.desc ?? "").toLowerCase().includes(q)
		);
		if (filtered.length === 0) return;
		const pinnedSet = new Set(pinned);

		const container = pinnedZone ? parent.createDiv() : parent;
		if (pinnedZone) {
			container.style.setProperty("background", `color-mix(in srgb, ${MOSS} 8%, var(--background-primary))`, "important");
			container.style.setProperty("border", `1px solid color-mix(in srgb, ${MOSS} 28%, transparent)`, "important");
			container.style.setProperty("border-radius", "10px", "important");
			container.style.setProperty("padding", "4px 6px 6px");
			container.style.setProperty("margin", "2px 2px 4px");
		}

		const header = container.createDiv();
		header.style.setProperty("display", "flex");
		header.style.setProperty("align-items", "center");
		header.style.setProperty("gap", "8px");
		header.style.setProperty("margin", pinnedZone ? "6px 4px 6px" : "10px 4px 6px");
		const titleEl = header.createDiv();
		titleEl.textContent = title;
		titleEl.style.setProperty("font-size", "12px", "important");
		titleEl.style.setProperty("font-weight", "600", "important");
		titleEl.style.setProperty("letter-spacing", "0.04em", "important");
		titleEl.style.setProperty("color", MOSS, "important");
		titleEl.style.setProperty("text-transform", "uppercase", "important");
		titleEl.style.setProperty("flex", "1");
		if (pinnedZone) {
			const reset = header.createEl("button");
			reset.type = "button";
			reset.textContent = "重置";
			reset.title = "恢复默认常用项";
			reset.style.setProperty("font-size", "11px", "important");
			reset.style.setProperty("padding", "2px 8px", "important");
			reset.style.setProperty("border-radius", "6px", "important");
			reset.style.setProperty("border", "1px solid var(--background-modifier-border)", "important");
			reset.style.setProperty("background", "transparent", "important");
			reset.style.setProperty("color", "var(--text-muted)", "important");
			reset.style.setProperty("cursor", "pointer", "important");
			reset.addEventListener("click", (e) => {
				e.stopPropagation();
				void this.resetPins();
			});
		}
		for (const it of filtered) container.appendChild(this.makeRow(it.icon, it.name, it.desc, it.onClick, it.pinKey, it.viewType, pinnedSet.has(it.pinKey ?? "")));
	}

	private makeRow(
		icon: string,
		name: string,
		desc: string,
		onClick: () => void,
		pinKey?: string,
		viewType?: string,
		isPinned = false
	): HTMLElement {
		const row = document.createElement("div");
		row.className = "hd-fm-item";
		row.style.setProperty("display", "flex");
		row.style.setProperty("align-items", "center");
		row.style.setProperty("gap", "10px");
		row.style.setProperty("padding", "8px 10px");
		row.style.setProperty("border-radius", "8px", "important");
		row.style.setProperty("cursor", "pointer", "important");
		row.style.setProperty("border", "1px solid transparent");

		const ico = row.createSpan();
		setIcon(ico, icon);
		ico.style.setProperty("color", MOSS, "important");
		ico.style.setProperty("display", "inline-flex");
		ico.style.setProperty("flex-shrink", "0");

		const text = row.createDiv();
		text.style.setProperty("display", "flex");
		text.style.setProperty("flex-direction", "column");
		text.style.setProperty("min-width", "0");
		text.style.setProperty("flex", "1");
		const nm = text.createSpan();
		nm.textContent = name;
		nm.style.setProperty("font-weight", "600", "important");
		nm.style.setProperty("color", "var(--text-normal)", "important");
		const ds = text.createSpan();
		ds.textContent = desc;
		ds.style.setProperty("font-size", "12px", "important");
		ds.style.setProperty("opacity", "0.7", "important");
		// 介绍文字**允许折行**（最多 2 行）：强制一行会让长说明被省略号吃掉，用户看不到完整含义。
		// 用 -webkit-line-clamp 限 2 行，既完整又不至于让一行撑得过高。
		ds.style.setProperty("white-space", "normal", "important");
		ds.style.setProperty("overflow-wrap", "anywhere", "important");
		ds.style.setProperty("display", "-webkit-box", "important");
		ds.style.setProperty("-webkit-line-clamp", "2", "important");
		ds.style.setProperty("-webkit-box-orient", "vertical", "important");
		ds.style.setProperty("overflow", "hidden", "important");
		ds.style.setProperty("line-height", "1.45", "important");

		row.addEventListener("mouseenter", () => {
			row.style.setProperty("background", `color-mix(in srgb, ${MOSS} 12%, var(--background-primary))`, "important");
			row.style.setProperty("border", `1px solid color-mix(in srgb, ${MOSS} 40%, transparent)`, "important");
		});
		row.addEventListener("mouseleave", () => {
			row.style.setProperty("background", "transparent", "important");
			row.style.setProperty("border", "1px solid transparent", "important");
		});

		// 已开/已关徽标（视图类）
		if (viewType) {
			const open = this.app.workspace.getLeavesOfType(viewType).length > 0;
			row.createEl("span", {
				text: open ? "已开" : "已关",
				cls: `hd-guide-badge ${open ? "hd-guide-badge-on" : "hd-guide-badge-off"}`,
			});
		}

		if (pinKey) {
			const star = row.createEl("button");
			star.type = "button";
			setIcon(star, isPinned ? "star-filled" : "star");
			star.title = isPinned ? "取消固定到常用" : "固定到常用";
			star.style.setProperty("margin-left", "auto", "important");
			star.style.setProperty("flex-shrink", "0");
			star.style.setProperty("display", "inline-flex", "important");
			star.style.setProperty("align-items", "center", "important");
			star.style.setProperty("justify-content", "center", "important");
			star.style.setProperty("padding", "4px", "important");
			star.style.setProperty("background", "transparent", "important");
			star.style.setProperty("border", "none", "important");
			star.style.setProperty("color", isPinned ? MOSS : "var(--text-muted)", "important");
			star.style.setProperty("opacity", isPinned ? "1" : "0.5", "important");
			star.style.setProperty("cursor", "pointer", "important");
			star.addEventListener("click", (e) => {
				e.stopPropagation();
				void this.togglePin(pinKey);
			});
		}

		row.addEventListener("click", () => {
			onClick();
			// 2026-11-15 OD-01：**一律关窗**。
			// 旧行为是「视图行点完不关」——配合 toggleViewWith 的「再点=关闭」，
			// 用户看不到视图（弹窗还盖着）就再点一次，结果把刚打开的视图关掉了，
			// 现象是「点了没反应 / 跳转有问题」。菜单只负责"打开并让路"，不承担开关语义。
			this.close();
		});
		return row;
	}

	private resolvePinned(key: string): Item | null {
		if (key.startsWith("view:")) {
			const t = key.slice(5);
			const v = LAUNCHER_VIEWS.find((x) => x.viewType === t);
			if (!v) return null;
			return {
				icon: "panels-top-left",
				name: v.label,
				desc: "侧边栏 / 新标签页视图",
				viewType: v.viewType,
				onClick: () => void openView(this.plugin, v.viewType),
				pinKey: key,
			};
		}
		if (key.startsWith("cmd:")) {
			const id = key.slice(4);
			const name = CURATED_LABELS[id] ?? findCommandName(this.app, id) ?? id;
			return {
				icon: "terminal",
				name,
				desc: "命令（点击执行）",
				onClick: () => this.exec(id),
				pinKey: key,
			};
		}
		return null;
	}

	private exec(commandId: string): void {
		const id = resolveCommandId(this.app, this.plugin.manifest.id, commandId);
		if (!id) {
			console.warn(`[launcher-menu] 未找到命令：${commandId}`);
			return;
		}
		void (this.app as unknown as { commands: { executeCommandById(id: string): void } }).commands.executeCommandById(id);
		this.close();
	}

	private async togglePin(key: string): Promise<void> {
		const list = (this.plugin.settings.launcherPinned ?? []).slice();
		const i = list.indexOf(key);
		if (i >= 0) list.splice(i, 1);
		else list.push(key);
		this.plugin.settings.launcherPinned = list;
		await this.plugin.saveSettings();
		this.renderList();
	}

	private async resetPins(): Promise<void> {
		this.plugin.settings.launcherPinned = DEFAULT_LAUNCHER_PINNED.slice();
		await this.plugin.saveSettings();
		this.renderList();
	}
}

async function openView(plugin: HeadingDuplicatePlugin, viewType: string): Promise<void> {
	// 2026-11-15 OD-02：不再在这份文件里手写 switch —— 旧 switch 只覆盖 7/10 个视图，
	// 「作者汇总 / 书籍条目 / 大纲看板」点了什么都不发生。统一交给 main.activateViewByType。
	const ok = await plugin.activateViewByType(viewType);
	if (!ok) new Notice(`这个视图暂时打不开：${viewType}`);
}
