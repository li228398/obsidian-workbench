// 六·二 左侧变动浏览器：彩虹文件夹树（本月状态着色 + 字数统计）。
// 数据来自 ChangeSource.getFileChanges（本月）；字数来自单文件历史的末版本（懒加载）。

import { ItemView, WorkspaceLeaf, setIcon, TFile } from "obsidian";
import type VaultChangelog from "../main";
import type { ChangeStatus, FileChange } from "../models";
import { ChangelogStore } from "../store";
import { dateKey } from "../utils/date";
import {
	aggregateFileChanges,
	buildCard,
	buildStatusFilterBar,
	fmtCount,
	statusColor,
	statusSymbol,
} from "../ui/components";
import { changeCapsule } from "../ui/classify";
import { FileHistoryModal } from "../ui/file-history-modal";
import { ScopeDiffModal } from "../ui/scope-diff-modal";
import { ChangelogLogModal } from "../ui/changelog-log-modal";
import {
	buildPathEventMap,
	ChangelogEventType,
	eventBadge,
} from "../events";
import { loadMonth, monthLabel, shiftMonth } from "../ui/loader";
import { buildEmptyState } from "../ui/empty-state";
import { errorBanner } from "../ui/dom";
import { logError } from "../ui/error-log-panel";
import { openMoreMenu } from "../ui/more-menu";
import { isDayVisible } from "../core/explorer-day-filter";
import { swallow } from '../core/swallow'
import { iconBtn, ICON_EXPAND_ALL, ICON_COLLAPSE_ALL } from "../ui/icon-button";

/** loadMonth 的解析结果类型，用于月份数据缓存。 */
type LoadedMonth = Awaited<ReturnType<typeof loadMonth>>;

/** 把 YYYY-MM-DD 格式化为「MM-DD 周X」便于按日导航显示。 */
function prettyDay(d: string): string {
	const dt = new Date(d + "T00:00:00");
	const wd = ["日", "一", "二", "三", "四", "五", "六"][dt.getDay()];
	return `${d.slice(5)} 周${wd}`;
}

export const EXPLORER_VIEW_TYPE = "vault-changelog-explorer";

interface TreeNode {
	name: string;
	path: string;
	children: Map<string, TreeNode>;
	file?: FileChange;
	// 该节点（文件节点）的毛增加/毛减少字数（按各次版本 netWords 正负累加）；
	// 文件夹节点不在此存，统一用 agg 聚合。
	added?: number;
	reduced?: number;
	// 文件节点：本区间首次变动所对比的上一版本 ISO 时间戳；无则表示首次创建
	baseline?: string;
	// 仓库全量模式下：该节点在本区间内无任何变动（仅用于置灰，不参与统计）
	unchanged?: boolean;
	agg?: { files: number; words: number; net: number; added: number; reduced: number }; // 子树聚合
	// X/Y 徽标：X = 本区间变动文件数（= agg.files），Y = 仓库内该文件夹下**全部**文件数。
	// Y 在 mergeVaultSkeleton 之后一次性缓存（纯内存元数据），避免每行渲染反复数全库。
	totalFiles?: number;
	// 子树内最近一次变动时间（ISO）；文件夹信息行显示「最近 MM-DD」，无变动为空
	latest?: string;
	// 2026-12-19：文件信息行用的稳定变动口径。
	// firstChangeDate = 当前区间内最早一次变动日期（月视图作为基线日期展示）；
	// stableChangeDays = 按天去重后的稳定版本数（同日多次只算 1 次，今日多次临时版本不计）。
	firstChangeDate?: string;
	stableChangeDays?: number;
}

export class ChangelogExplorerView extends ItemView {
	plugin: VaultChangelog;
	private unsub: (() => void) | null = null;
	private collapsed = new Set<string>(); // 已折叠的文件夹路径
	private viewCleanups: Array<() => void> = []; // 视图卸载时需清理的监听器
	private filterText = ""; // 变动文件搜索关键字（路径/文件名，小写）
	private filterRaw = ""; // 搜索框原始文本（保留大小写，用于回填输入框）
	// BUG-04：搜索输入触发整页重建，输入框被替换。保存光标偏移以便重建后还原，
	// 并用 searchCollapseCleared 保证「展开全部」只在开始搜索那一刻做一次，
	// 后续每敲一字不再清掉用户手动展开的文件夹。
	private searchSelStart: number | null = null;
	private searchCollapseCleared = false;
	// 观看颗粒度：按月（保留原行为）/ 按日（下钻到单日，导航跳过无变动日）
	private granularity: "month" | "day" = "month";
	// 2026-12-18：文件夹面包屑下钻——当前所在文件夹的路径片段（相对仓库根）。
	// 月级全仓模式不再用缩进嵌套树：列表只显示当前目录的直接子级，点文件夹进入，
	// 顶部面包屑回跳；按日 / 搜索模式仍沿用嵌套递归。
	private drillPath: string[] = [];
	// 下钻路径对应的作用域快照（月份 / 颗粒度 / 选中日 / 关键字 / 状态筛）；
	// 作用域一变就丢弃下钻位置，避免旧路径在新范围里指向错节点。
	private drillScopeKey = "";
	// 「预览一级」：已展开行内预览的文件夹路径（不改变下钻基准）。
	// 口径来自已拍板方案：至多一级面包屑，但能多预览一级（预览封顶 20 条）。
	private previewPaths = new Set<string>();
	/** 行内预览带的筛选词（按文件夹路径）。关闭预览即忘；重开同文件夹时仍在会话里保留。 */
	private peekQueries = new Map<string, string>();
	private readonly PEEK_CAP = 20;
	// 「版本信息」就地展开集合（按文件 path）：时钟钮点开才显示基线时间 + ref。
	// 移动端没有 hover，所以这类次要信息一律用「点开」而不是 tooltip 藏。
	private expandedMeta = new Set<string>();
	// 进入/返回一层后要还原的键盘焦点：整页重建会吞掉焦点，键盘用户会掉回页首。
	// 值 = 目标行 data-path；"__first__" 表示聚焦新一层的第一行。
	private pendingFocusPath: string | null = null;
	// 2026-12-19：交互（面包屑下钻/返回、展开详情等）会重建 DOM，contentEl 的 scrollTop 被清零。
	// 下面三件套负责保住视口：作用域内重渲恢复原滚动位置；每层下钻路径各记一份滚动位置；
	// 月级搜索虚拟滚动容器（.vc-tree-scroll）单独记一个待恢复值。
	private pendingScrollTop: number | null = null;
	private pendingVirtualScrollTop = 0;
	private drillScrollMemory = new Map<string, number>();
	// 虚拟滚动状态：按路径缓存实测行高，仅挂载可视区行
	private virtualHeights = new Map<string, number>();
	private virtualMounted = new Map<string, HTMLElement>();
	// 虚拟滚动局部重渲函数（仅在 renderTreeVirtual 内赋值）：折叠切换时只重算可见窗口、
	// 保留 scroll 容器与 scrollTop，避免整页重建回到顶部。非虚拟模式为 undefined。
	private treeRerender: (() => void) | undefined = undefined;
	// 按月视图默认折叠文件夹（仅首次进入时应用一次，用户手动展开后不再强制）
	private defaultCollapsedApplied = false;
	// 2026-12-18：文件夹行从三行收成两行（增删数字并回统计行），估算高度同步下调；
	// 估算只影响首帧滚动条长度，实测会回写覆盖，但估得准能少一次重排。
	private readonly EST_FOLDER = 44;
	private readonly EST_FILE = 76;
	// 261202：虚拟滚动下行走 absolute，fl-row 的 margin-bottom 不产生间距 → 按月视图行贴行。
	// 在 offsets 累加时显式加这个 gap，与 .fl-row 的 --fl-row-gap(8px) 对齐。
	private readonly ROW_GAP = 8;
	private selectedDay: string | undefined = undefined;
	// 按日模式的月历是否收起（点击标题切换；跨重渲染保留用户选择）
	private calendarCollapsed = false;
	// 当前月份数据缓存：按日切换时复用已加载数据，避免重复 loadMonth，提升切换速度
	// 缓存键 = 月份 + 刷新序号 + 状态筛选；按日筛选在本地 buildTree 完成，不进缓存键
	private cacheKey: string | null = null;
	private cacheData: LoadedMonth | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: VaultChangelog) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return EXPLORER_VIEW_TYPE;
	}
	getDisplayText(): string {
		return "变动浏览器";
	}
	getIcon(): string {
		return "folder-tree";
	}

	async onOpen(): Promise<void> {
		this.closed = false;
		this.unsub = this.plugin.store.subscribe(() => this.scheduleRender());
		this.render();
	}

	/** 防抖 + 指纹跳过：store 高频广播时只在实际数据变化才重建，
	 * 避免每次 store.emit 都整体重渲染导致滚动位置丢失（"点一下回头部"）。
	 * 指纹必须涵盖所有影响渲染的状态（月份 / 日筛 / 状态筛 / 刷新序号），
	 * 否则 setMonth / setStatusFilter 等「不改 refreshSignal」的调用会被误判为「数据无变化」而整页不重渲。 */
	private renderTimer: number | null = null;
	private lastRenderFp = "";
	private closed = false;
	private stateFp(): string {
		const s = this.plugin.store.getState();
		return `${s.selectedMonth}|${s.refreshSignal}|${s.dayFilter ?? ""}|${s.weekFilter ?? ""}|${s.statusFilter?.join(",") ?? ""}|${s.sinceOpen ?? ""}`;
	}
	private scheduleRender(): void {
		const fp = this.stateFp();
		if (fp === this.lastRenderFp) return; // 数据无变化，跳过全量重建（保留滚动位置）
		if (this.isRendering) {
			if (this.renderTimer !== null) return;
			this.renderTimer = window.setTimeout(() => {
				this.renderTimer = null;
				void this.render();
			}, 400);
			return;
		}
		if (this.renderTimer !== null) return;
		this.renderTimer = window.setTimeout(() => {
			this.renderTimer = null;
			void this.render();
		}, 400);
	}
	async onClose(): Promise<void> {
		if (this.searchDebounce !== null) { window.clearTimeout(this.searchDebounce); this.searchDebounce = null; }
		this.closed = true;
		this.unsub?.();
		this.unsub = null;
		for (const fn of this.viewCleanups) fn();
		this.viewCleanups = [];
		if (this.renderTimer !== null) {
			clearTimeout(this.renderTimer);
			this.renderTimer = null;
		}
		this.contentEl.empty();
	}

	private get src() {
		return this.plugin.changeSource;
	}

	private isRendering = false;
	private searchComposing = false;
	private searchDebounce: number | null = null;
	private pendingRender = false;

	private scheduleSearchRender(search: HTMLInputElement, immediate: boolean): void {
	this.searchSelStart = search.selectionStart;
	this.filterRaw = search.value.trim();
	this.filterText = this.filterRaw.toLowerCase();
	if (this.searchDebounce !== null) { window.clearTimeout(this.searchDebounce); this.searchDebounce = null; }
	if (immediate) { this.render(); return; }
	this.searchDebounce = window.setTimeout(() => {
		this.searchDebounce = null;
		void this.render();
	}, 120);
	}

	private async render(): Promise<void> {
		// 重入熔断：防止 store 订阅回调在渲染进行中再次同步触发 render 导致递归死循环
		if (this.closed) return; // 视图已关闭，放弃渲染，避免写入已卸载 DOM
		if (this.isRendering) { this.pendingRender = true; return; }
		this.isRendering = true;
		try {
			await this.doRender();
		} catch (e) {
			logError("[Vault Changelog] 浏览器渲染失败", e instanceof Error ? e.message : String(e));
			this.contentEl.empty();
			errorBanner(this.contentEl, {
				message: "浏览器渲染出错：" + (e instanceof Error ? e.message : String(e)),
				retry: () => this.render(),
			});
			} finally {
			this.isRendering = false;
			// 记录已渲染的数据指纹，供 scheduleRender 判断「数据无变化则跳过」
			if (this.pendingRender && !this.closed) {
				this.pendingRender = false;
				void this.render();
			}
			this.lastRenderFp = this.stateFp();
		}
	}

	private async doRender(): Promise<void> {
		const store: ChangelogStore = this.plugin.store;
		const state = store.getState();
		const month = state.selectedMonth;

		// 数据加载 + 月份级缓存：同月、未刷新、状态筛选不变时复用；
		// 加载时剥离 dayFilter，让月份数据保持「全月」，按日筛选在本地 buildTree 完成。
		const sig = state.refreshSignal;
		const cacheKey = `${month}|${sig}|${state.statusFilter?.join(",") ?? ""}`;
		let data = this.cacheKey === cacheKey ? this.cacheData : null;
		if (!data) {
			data = await loadMonth(this.src, { ...state, dayFilter: undefined });
			this.cacheKey = cacheKey;
			this.cacheData = data;
		}

		// 本月有变动的日期（升序去重），供按日导航跳过无变动日
		const daysWithChanges = Array.from(
			new Set(data.changes.map((c) => c.timestamp.slice(0, 10))),
		).sort();

		// 按日模式：确定当前选中日（默认本月最近一个有变动的日期，今天若在则优先）
		let effectiveDay: string | undefined = undefined;
		if (this.granularity === "day") {
			if (this.selectedDay && daysWithChanges.includes(this.selectedDay)) {
				effectiveDay = this.selectedDay;
			} else if (daysWithChanges.length) {
				effectiveDay = daysWithChanges[daysWithChanges.length - 1];
				this.selectedDay = effectiveDay;
			}
		}
		const dayArg = this.granularity === "day" ? effectiveDay : undefined;

		// 作用域切换（换月 / 切颗粒度 / 换日 / 改搜索 / 改状态筛）时重置下钻位置。
		const scopeKey = `${month}|${this.granularity}|${dayArg ?? ""}|${this.filterRaw}|${state.statusFilter?.join(",") ?? ""}`;
		const scopeChanged = scopeKey !== this.drillScopeKey;
		if (scopeChanged) {
			this.drillPath = [];
			this.drillScopeKey = scopeKey;
			this.drillScrollMemory.clear();
			this.pendingScrollTop = null;
		}

		// 2026-12-19：重建前先记下滚动位置。同作用域内的交互（进入/返回、展开详情、
		// 折叠切换回退整页渲染等）重建后恢复；只有作用域变化或显式跳层才回顶/去目标层。
		const prevScrollTop = this.contentEl.scrollTop;
		const prevInnerEl = this.contentEl.querySelector<HTMLElement>(".vc-tree-scroll");
		const prevInnerScrollTop = prevInnerEl ? prevInnerEl.scrollTop : 0;
		const targetScroll = scopeChanged ? 0 : (this.pendingScrollTop ?? prevScrollTop);
		this.pendingScrollTop = null;
		this.pendingVirtualScrollTop = scopeChanged ? 0 : prevInnerScrollTop;

		this.contentEl.empty();
		const root = this.contentEl.createDiv({ cls: "vc-explorer" });

		// BH-21（2026-10-29）：头部三行重排 —— 按用户原始人工批注
		// 「按月按日收敛为一个 / 第二行 2026年10月移到第一行 / 全部变动新增删除收敛为一个，
		//   展开折叠 / 日志则和仓库diff收进更多菜单 / 搜索栏单独组成第三行」。
		//   第一行 = 月份/日期导航 + 「按月 / 按日」合一开关
		//   第二行 = 状态筛选（4 颗 → 1 颗可展开）+ 更多菜单（展开全部 / 日志 / 仓库 Diff）
		//   第三行 = 搜索栏（独立一行）
		// 导航栏：按月=月份前后；按日=前后有变动的日期（跳过无变动日）
		const header = root.createDiv({ cls: "vc-panel-header vc-explorer-head" });
		const prev = header.createEl("button", { cls: "vc-nav" });
		setIcon(prev, "chevron-left");
		const title = header.createEl("span", { cls: "vc-month-title" });
		const next = header.createEl("button", { cls: "vc-nav" });
		setIcon(next, "chevron-right");
		if (this.granularity === "month") {
			title.textContent = monthLabel(month);
			prev.addEventListener("click", () => {
				this.defaultCollapsedApplied = false;
				store.setMonth(shiftMonth(month, -1));
			});
			next.addEventListener("click", () => {
				this.defaultCollapsedApplied = false;
				store.setMonth(shiftMonth(month, 1));
			});
		} else {
			const idx = effectiveDay ? daysWithChanges.indexOf(effectiveDay) : -1;
			title.textContent = effectiveDay ? prettyDay(effectiveDay) : monthLabel(month);
			const prevDay = idx > 0 ? daysWithChanges[idx - 1] : undefined;
			const nextDay =
				idx >= 0 && idx < daysWithChanges.length - 1
					? daysWithChanges[idx + 1]
					: undefined;
			prev.disabled = !prevDay;
			next.disabled = !nextDay;
			prev.addEventListener("click", () => {
				if (prevDay) {
					this.selectedDay = prevDay;
					void this.doRender();
				}
			});
			next.addEventListener("click", () => {
				if (nextDay) {
					this.selectedDay = nextDay;
					void this.doRender();
				}
			});
			// 返回本月视图
			const back = header.createEl("button", {
				cls: "vc-nav vc-today",
				text: "本月",
			});
			back.addEventListener("click", () => {
				this.granularity = "month";
				this.selectedDay = undefined;
				void this.doRender();
			});
			// 2026-12-18：按日模式补一颗「今天」。
			// 看完历史想跳回今天只能一路点箭头（还要跳过无变动的日子），
			// 或先回本月再重进按日。今天在本月且有变动时才出现，没变动就没必要给一颗空钮。
			const todayKey = dateKey(new Date());
			if (todayKey.startsWith(month) && daysWithChanges.includes(todayKey)) {
				const todayBtn = header.createEl("button", {
					cls: "vc-nav vc-today",
					text: "今天",
				});
				todayBtn.title = "跳到今天";
				todayBtn.disabled = effectiveDay === todayKey;
				todayBtn.addEventListener("click", () => {
					this.selectedDay = todayKey;
					void this.doRender();
				});
			}
		}

		// 「按月 / 按日」收敛成一个开关：点一下在两种颗粒度间切换（不再占一整行）
		// 2026-12-18：纯文字二态钮（显示「按月」= 当前模式还是 = 点下去的结果？）加图标定调，
		// 图标永远指「现在是哪种颗粒度」：按月=calendar-days / 按日=calendar。
		const modeBtn = header.createEl("button", {
			cls: "vc-tool-btn vc-mode-btn",
			title: this.granularity === "month" ? "当前按月聚合 · 点击切到按日" : "当前按日聚合 · 点击切到按月",
		});
		const modeIco = modeBtn.createSpan({ cls: "vc-tool-btn-ico" });
		setIcon(modeIco, this.granularity === "month" ? "calendar-days" : "calendar");
		modeBtn.createSpan({ text: this.granularity === "month" ? "按月" : "按日" });
		modeBtn.setAttribute("aria-label", "切换按月 / 按日视图");
		modeBtn.addEventListener("click", () => {
			this.granularity = this.granularity === "month" ? "day" : "month";
			this.selectedDay = undefined;
			this.defaultCollapsedApplied = false; // 切换颗粒度后重新应用默认折叠
			void this.doRender();
		});

		// 按日模式：简单月历，点击有变动的日期即可快速切换
		if (this.granularity === "day") {
			this.buildDayCalendar(root, daysWithChanges, effectiveDay ?? "", month);
		}

		let changes = data.changes;
		if (this.filterText) {
			changes = changes.filter((c) =>
				c.path.toLowerCase().includes(this.filterText),
			);
			// BUG-04：只在「开始搜索」那一刻展开全部，后续输入保留用户手动展开的文件夹。
			if (!this.searchCollapseCleared) {
				this.collapsed.clear();
				this.searchCollapseCleared = true;
			}
		} else {
			this.searchCollapseCleared = false;
		}
		const tree = this.buildTree(changes, dayArg);
		// 按月全仓库模式：补全仓库全部文件/文件夹骨架，未变动的节点标灰（变暗+透明），
		// 让「本月变动」与「仓库全貌」一目了然；按日 / 搜索模式仍只展示变动节点。
		// 骨架合并用 app.vault.getFiles()（内存元数据，零 IO），虚拟滚动只渲染可视区，无卡顿。
		if (this.granularity === "month" && !dayArg && !this.filterText) {
			this.mergeVaultSkeleton(tree);
		}
		this.computeAgg(tree, dayArg);
		// 默认折叠全部文件夹（仅首次进入应用一次，用户手动展开后保留其选择）。
		// 按月全仓库模式不自动折叠：虚拟滚动只渲染可视区，扛得住全量展开，
		// 且用户期望进入即看到完整仓库结构（未变动节点已置灰区分）。
		if (!this.filterText && !this.defaultCollapsedApplied && this.granularity !== "month") {
			const allFolders: string[] = [];
			const collect = (n: TreeNode) => {
				for (const c of n.children.values()) {
					if (!c.file) {
						allFolders.push(c.path);
						collect(c);
					}
				}
			};
			collect(tree);
			this.collapsed = new Set(allFolders);
			this.defaultCollapsedApplied = true;
		}

		// 已确认的合并/拆分/重组事件 → 文件树徽章（受设置 explorerEventBadges 控制）
		let pathEvents = new Map<string, ChangelogEventType>();
		if (this.plugin.settings.explorerEventBadges) {
			try {
				const events = await this.plugin.events.load();
				pathEvents = buildPathEventMap(events);
			} catch (e) {
			  /* 事件读取失败则徽章不显示 */
			  swallow('views/changelog-explorer-view:silent', e)
			}
		}

		// —— 第二行：状态筛选（4 颗收敛成 1 颗可展开）+ 更多菜单 ——
		const allFolders: string[] = [];
		this.collectFolders(tree, allFolders);
		const tools = root.createDiv({ cls: "vc-explorer-tools" });

		// 状态筛选：全部 / 新增 / 变动 / 删除 → 一颗按钮，点开展开这 4 项
		const filterBtn = tools.createEl("button", {
			cls: "vc-tool-btn vc-filter-toggle",
		});
		// 2026-12-18：去掉「筛选：」前缀，图标 + 当前态短文案（界面克制口径：
		// 次按钮用图标 + 短文案，语义靠图标和 aria-label 交代，不靠冗余前缀占宽）。
		const filterIco = filterBtn.createSpan({ cls: "vc-tool-btn-ico" });
		setIcon(filterIco, "filter");
		const filterLabel = filterBtn.createSpan({ cls: "vc-filter-toggle-label" });
		const statusLabel = (): string => {
			const f = state.statusFilter;
			if (!f || f.length === 0) return "全部";
			if (f.length === 1) {
				return f[0] === "added" ? "新增" : f[0] === "deleted" ? "删除" : "变动";
			}
			return `${f.length} 项`;
		};
		const statusBar = buildStatusFilterBar(state.statusFilter, (s) => {
			store.setStatusFilter(s);
			// 单选语义：选完即走，顺手收起面板
			statusBar.classList.add("is-hidden");
			filterBtn.classList.remove("is-open");
		});
		statusBar.classList.add("vc-status-seg", "is-hidden");
		const syncFilterLabel = (): void => {
			const label = statusLabel();
			filterLabel.textContent = label;
			filterBtn.setAttribute("aria-label", `状态筛选：${label}`);
			filterBtn.title = `状态筛选：${label}`;
			// 非「全部」时点亮图标，让当前处于筛选中这件事在收起状态下也看得见
			filterBtn.toggleClass("is-filtering", label !== "全部");
			filterBtn.setAttribute(
				"aria-expanded",
				String(!statusBar.classList.contains("is-hidden")),
			);
		};
		filterBtn.addEventListener("click", () => {
			const open = statusBar.classList.contains("is-hidden");
			statusBar.classList.toggle("is-hidden", !open);
			filterBtn.classList.toggle("is-open", open);
			syncFilterLabel();
		});
		syncFilterLabel();
		tools.appendChild(filterBtn);

		// 展开/折叠全部：高频批量操作，留在外面（用户原批注里它是第二行的一颗）
		// 2026-12-05：文字二态钮 → 两颗固定语义图标钮。
		// 一颗钮既管展开又管折叠，图标/文案随状态翻转，点之前猜不到会发生什么；文字版在 360px 卡头还要吃掉 ~120px。
		// 当前没意义的那颗置灰，不换语义。
		// 2026-12-18：月级全仓模式改成「进入 + 预览」模型（文件夹单击即进入，不再逐级折叠），
		// 这两颗钮在该模式下没有作用对象，换成一颗「收起预览」，避免留下点了没反应的死钮。
		const enterModel = this.enterModel;
		if (enterModel) {
			const collapsePeek = iconBtn(
				tools,
				ICON_COLLAPSE_ALL,
				"收起全部展开（预览与版本信息）",
				"vc-tool-iconbtn vc-fold-all-collapse vc-peek-collapse",
				() => {
					this.previewPaths.clear();
					this.peekQueries.clear();
					this.expandedMeta.clear();
					this.render();
				},
			);
			collapsePeek.disabled = this.previewPaths.size === 0 && this.expandedMeta.size === 0;
		} else {
			const canExpand = this.collapsed.size > 0;
			const canCollapse = this.collapsed.size < allFolders.length;
			const foldExpand = iconBtn(tools, ICON_EXPAND_ALL, "全部展开 · 文件夹", "vc-tool-iconbtn vc-fold-all-btn", () => {
				this.collapsed.clear();
				this.render();
			});
			foldExpand.disabled = !canExpand;
			const foldCollapse = iconBtn(tools, ICON_COLLAPSE_ALL, "全部折叠 · 文件夹", "vc-tool-iconbtn vc-fold-all-collapse", () => {
				this.collapsed = new Set(allFolders);
				this.render();
			});
			foldCollapse.disabled = !canCollapse;
		}

		// 更多：每日变动日志 + 仓库 Diff
		const moreBtn = tools.createEl("button", {
			cls: "vc-tool-btn vc-explorer-more",
			text: "⋯",
		});
		moreBtn.setAttribute("aria-label", "更多操作");
		moreBtn.setAttribute("aria-haspopup", "menu");
		moreBtn.addEventListener("click", (evt) => {
			openMoreMenu(
				[
					{
						label: "每日变动日志",
						icon: "notebook-pen",
						onClick: () => {
							new ChangelogLogModal(
								this.app,
								this.src!,
								this.plugin.store,
								data.changes,
								effectiveDay,
								month,
							).open();
						},
					},
					{
						label: "仓库 Diff",
						icon: "git-compare",
						onClick: () => {
							new ScopeDiffModal(
								this.app,
								this.src!,
								this.plugin.store,
								"",
								this.granularity === "day" ? effectiveDay : undefined,
							).open();
						},
					},
				],
				{ evt },
			);
		});
		tools.appendChild(moreBtn);
		root.appendChild(tools);
		// 状态面板挂在工具行下方（不是工具行的 flex item）—— 否则它会把「更多」挤到第三行
		root.appendChild(statusBar);

		// —— 第三行：搜索栏（独立一行）——
		const searchRow = root.createDiv({ cls: "vc-explorer-searchrow" });
		const search = searchRow.createEl("input", {
			cls: "vc-explorer-search",
			type: "text",
		});
		search.placeholder = "搜索文件 / 路径…";
		search.value = this.filterRaw;
		search.addEventListener("compositionstart", () => { this.searchComposing = true; });
		search.addEventListener("compositionend", () => {
			this.searchComposing = false;
			this.scheduleSearchRender(search, true);
		});
		search.addEventListener("input", () => {
			if (this.searchComposing) return; // 中文组字期间不按拼音字母重绘列表
			this.scheduleSearchRender(search, false);
		});
		// 2026-12-18：搜索快捷键。`/` 直接跳进搜索框（Obsidian 习惯），Esc 清空并退出搜索。
		// 只在焦点不在输入框里时接管 `/`，否则用户在别的输入框打斜杠会被抢走。
		root.addEventListener("keydown", (ev: KeyboardEvent) => {
			const target = ev.target as HTMLElement | null;
			const inField =
				!!target &&
				(target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
			if (ev.key === "/" && !inField) {
				ev.preventDefault();
				search.focus();
				search.select();
			} else if (ev.key === "Escape" && !ev.isComposing && target === search && this.filterRaw) {
				ev.preventDefault();
				if (this.searchDebounce !== null) { window.clearTimeout(this.searchDebounce); this.searchDebounce = null; }
				this.filterRaw = "";
				this.filterText = "";
				this.searchSelStart = null;
				search.value = "";
				this.render();
			}
		});
		search.title = "搜索文件 / 路径（/ 聚焦，Esc 清空）";

		// 重建后把焦点还回搜索框，并还原光标位置（含中间插入字符的场景）。
		if (this.filterRaw) {
			search.focus({ preventScroll: true });
			const pos = this.searchSelStart ?? search.value.length;
			search.setSelectionRange(pos, pos);
			this.searchSelStart = null;
		}

		const treeCard = buildCard({
			icon: "folder",
			title: "变动文件",
			content: (() => {
				const body = document.createElement("div");
				body.className = "vc-tree";
				// 解析下钻目标节点；路径失效（重命名 / 搬家 / 作用域已变）就退回根目录。
				let drillNode: TreeNode = tree;
				if (this.drillPath.length > 0) {
					const at = this.getNodeAt(tree, this.drillPath);
					if (at && !at.file) drillNode = at;
					else this.drillPath = [];
				}
				// 位置先于统计：面包屑在上，概览条在下（读的顺序是「我在哪」→「这层有多少」）。
				// 根层不画面包屑——一颗孤零零的「全部」不提供任何信息，只是噪音。
				if (this.drillPath.length > 0) this.buildBreadcrumb(body);
				if (changes.length > 0) {
					body.appendChild(
						this.buildScopeSummary(changes, dayArg, () => {
							new ChangelogLogModal(
								this.app,
								this.src!,
								this.plugin.store,
								data.changes,
								effectiveDay,
								month,
							).open();
						}),
					);
				}

				if (drillNode.children.size === 0) {
					let msg = "此范围内暂无变动文件";
					let icon = "folder-search";
					if (this.drillPath.length > 0) {
						msg = "此文件夹内暂无匹配文件";
						icon = "folder-open";
					} else if (this.filterText) {
						msg = `无匹配「${this.filterText}」的变动文件`;
						icon = "search";
					} else if (this.granularity === "day" && effectiveDay) {
						msg = `${prettyDay(effectiveDay)} 当天没有变动`;
						icon = "calendar-off";
					} else if (this.granularity === "day") {
						msg = "本月暂无任何变动记录";
						icon = "calendar-off";
					}
					// 空态补一个「下一步」：在文件夹内就返回上一级；搜不到就清搜索；
					// 确实没变动就记录一次版本。
					const action = this.drillPath.length > 0
						? {
								label: "返回上一级",
								onClick: () => {
									this.pendingFocusPath = this.drillPath.join("/");
									const parent = this.drillPath.slice(0, -1);
									this.pendingScrollTop = this.captureAndLookupScroll(parent);
									this.drillPath = parent;
									this.render();
								},
							}
						: this.filterText
							? {
									label: "清空搜索",
									onClick: () => {
										this.filterText = "";
										this.render();
									},
								}
							: {
									label: "记录一次版本（本地快照）",
									primary: false,
									onClick: () => {
										void this.plugin
											.recordCheckpoint()
											.then(() => this.plugin.store.refresh());
									},
								};
					body.appendChild(buildEmptyState({ icon, text: msg, action }));
				} else if (this.drillPath.length > 0) {
					// 下钻层：只渲染当前文件夹的直接子级（一层），量小无需虚拟化。
					this.renderDrillLevel(body, drillNode, dayArg, pathEvents);
				} else if (this.enterModel) {
					// 月级全仓（无搜索）=「进入 + 预览」模型：根层也只列一级。
					// 全量扁平会让深层文件混进根层，把「先进文件夹」的层级感冲掉。
					this.renderDrillLevel(body, tree, dayArg, pathEvents);
				} else if (this.granularity === "month") {
					// 月级搜索：命中项可能散落在任意深度，用虚拟滚动扁平渲染 + 忽略折叠。
					this.renderTreeVirtual(body, tree, dayArg, pathEvents);
				} else {
					// 按日 / 搜索模式：嵌套递归渲染（保留竖直从属导引线，量级小无需虚拟化）。
					this.treeRerender = undefined;
					this.renderNode(body, tree, 0, dayArg, pathEvents);
				}
				// 键盘导航挂在 body 上做事件委托：虚拟滚动会反复挂卸行，逐行绑会丢。
				this.attachTreeKeyboard(body);
				return body;
			})(),
		});
		root.appendChild(treeCard);
		// 重建后恢复视口：contentEl 是主滚动容器，虚拟列表由 renderTreeVirtual 自行恢复内部滚动。
		this.contentEl.scrollTop = targetScroll;
		if (targetScroll > 0) {
			const want = targetScroll;
			requestAnimationFrame(() => {
				if (this.closed) return;
				// 仅当首帧被浏览器夹回顶部时补一次；用户已主动滚动则不打扰。
				if (this.contentEl.scrollTop < 1) this.contentEl.scrollTop = want;
			});
		}
	}

	/** 按日模式下的简易月历：展示当前月，标记有变动的日期（圆点），点击即可跳转。 */
	private buildDayCalendar(
		root: HTMLElement,
		daysWithChanges: string[],
		effectiveDay: string,
		month: string,
	): void {
		const cal = root.createDiv({ cls: "vc-day-calendar" });
		// 头部：上一月 / 标题 / 下一月
		const head = cal.createDiv({ cls: "vc-cal-head" });
		const prevM = head.createEl("button", { cls: "vc-cal-nav" });
		setIcon(prevM, "chevron-left");
		const [yy, mm] = month.split("-").map(Number);
		// 标题即折叠开关（chevron 指示状态）：点击可收起/展开整块月历，左右切月不受影响。
		const title = head.createEl("button", {
			cls: "vc-cal-title vc-cal-title-toggle",
		});
		setIcon(
			title.createSpan({ cls: "vc-cal-caret" }),
			this.calendarCollapsed ? "chevron-right" : "chevron-down",
		);
		title.createSpan({ text: `${yy}年${mm}月` });
		title.setAttribute("aria-label", this.calendarCollapsed ? "展开日历" : "收起日历");
		title.addEventListener("click", () => {
			this.calendarCollapsed = !this.calendarCollapsed;
			void this.doRender();
		});
		const nextM = head.createEl("button", { cls: "vc-cal-nav" });
		setIcon(nextM, "chevron-right");
		prevM.addEventListener("click", () =>
			this.plugin.store.setMonth(shiftMonth(month, -1)),
		);
		nextM.addEventListener("click", () =>
			this.plugin.store.setMonth(shiftMonth(month, 1)),
		);

		// 星期表头（周日起始·单字「日 一 二 … 六」，提供「今天是周几」锚点）+ 日期格
		const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
		const grid = cal.createDiv({ cls: "vc-cal-grid" });
		grid.style.setProperty("display", this.calendarCollapsed ? "none" : "grid");
		// minmax(0,1fr)：1fr=minmax(auto,1fr) 的 auto 下限会被单元格内容撑住，
		// 轨道无法收缩到视口宽 → 窄屏 7 列月历横向溢出（与读书日历同源）。
		grid.style.setProperty("grid-template-columns", "repeat(7, minmax(0, 1fr))");
		grid.style.setProperty("width", "100%");
		grid.style.setProperty("box-sizing", "border-box");
		grid.style.setProperty("gap", "3px");
		for (const w of weekdays) {
			const wd = grid.createSpan({ cls: "vc-cal-wd", text: w });
			wd.style.setProperty("text-align", "center", "important");
			wd.style.setProperty("font-size", "10px", "important");
			wd.style.setProperty(
				"color",
				"var(--text-muted)",
				"important",
			);
			wd.style.setProperty("font-weight", "600", "important");
			wd.style.setProperty("padding", "2px 0");
		}
		const startW = new Date(yy, mm - 1, 1).getDay(); // 0=周日
		const daysInMonth = new Date(yy, mm, 0).getDate();
		const hasSet = new Set(daysWithChanges);
		const pad = (n: number) => String(n).padStart(2, "0");
		for (let i = 0; i < startW; i++) {
			const e = grid.createSpan({ cls: "vc-cal-cell empty" });
			// 留白格：纯 CSS 可能被主题压制，内联兜底保证不可见且不占位
			e.style.setProperty("visibility", "hidden", "important");
		}
		for (let d = 1; d <= daysInMonth; d++) {
			const dateStr = dateKey(new Date(yy, mm - 1, d));
			const has = hasSet.has(dateStr);
			const isSel = dateStr === effectiveDay;
			const cell = grid.createSpan({
				cls:
					"vc-cal-cell" +
					(has ? " has" : " off") +
					(isSel ? " sel" : ""),
			});
			// 内联兜底：保证单元格尺寸/字色/圆点/选中态在任意主题下可靠显示
			cell.style.setProperty("position", "relative", "important");
			cell.style.setProperty("aspect-ratio", "1 / 1");
			cell.style.setProperty(
				"display",
				"flex",
				"important",
			);
			cell.style.setProperty("align-items", "center");
			cell.style.setProperty("justify-content", "center");
			cell.style.setProperty("border-radius", "var(--radius-s)", "important");
			cell.style.setProperty("font-size", "12px", "important");
			cell.style.setProperty("font-weight", "600", "important");
			if (has) {
				cell.style.setProperty("color", "var(--text-normal)", "important");
				cell.style.setProperty(
					"background",
					"color-mix(in srgb, var(--vc-amber) 12%, transparent)",
					"important",
				);
				cell.style.setProperty(
					"border",
					"1px solid color-mix(in srgb, var(--vc-amber) 22%, transparent)",
					"important",
				);
			} else if (isSel) {
				cell.style.setProperty("background", "var(--interactive-accent)", "important");
				cell.style.setProperty("color", "var(--text-on-accent)", "important");
			} else {
				// 空日期（当天无变动）：明确不可交互——禁掉指针事件与手型，减少"点空日期以为有数据"的困惑
				cell.style.setProperty("color", "var(--text-faint)", "important");
				cell.style.setProperty("opacity", "0.4", "important");
				cell.style.setProperty("pointer-events", "none", "important");
				cell.style.setProperty("cursor", "default", "important");
				cell.setAttribute("title", "无变动");
			}
			cell.textContent = String(d);
			// 选中日加一圈强调环：即使该日"有变动"（琥珀底）也能一眼看出当前看的是哪天
			if (isSel) {
				cell.style.setProperty("box-shadow", "inset 0 0 0 2px var(--interactive-accent)", "important");
				cell.style.setProperty("font-weight", "700", "important");
			}
			// 仅「有变动」的日期可点击跳转；空日期不挂监听（与上方 pointer-events:none 双重保证）
			if (has) {
				cell.addEventListener("click", () => {
					this.selectedDay = dateStr;
					void this.doRender();
				});
			}
		}
	}

	private buildTree(changes: FileChange[], dayFilter?: string): TreeNode {
		// 按日下钻时先按当天过滤再聚合：避免同一文件跨多天变动被 aggregateFileChanges
		// 合并到「最新一天」的 timestamp，导致较早变动日在日历有点、下钻却整页「当天无变动」。
		const scoped =
			dayFilter
				? changes.filter((c) => c.timestamp.slice(0, 10) === dayFilter)
				: changes;
		// 同一文件多次变更合并为单条统计（累计净字数，状态取最新）
		const latest = new Map<string, FileChange>();
		for (const c of aggregateFileChanges(scoped)) latest.set(c.path, c);
		// 毛增加/毛减少字数：按各次版本 netWords 的正负分别累加（同一文件可能既有增又有减）
		const wordDelta = new Map<string, { added: number; reduced: number }>();
		for (const c of scoped) {
			const nw = c.netWords ?? 0;
			const e = wordDelta.get(c.path) ?? { added: 0, reduced: 0 };
			if (nw > 0) e.added += nw;
			else if (nw < 0) e.reduced += -nw;
			wordDelta.set(c.path, e);
		}
		// 2026-12-19：稳定变动统计（文件信息行用）。
		// 按天去重：当日多次保存/临时版本只算一次；月视图日期取「当月首次变动日」作为基线日期，
		// 次数 = 当月稳定版本天数（相对区间开始/上一版基线）。
		const changeStats = new Map<string, { days: Set<string>; first: string }>();
		for (const c of scoped) {
			const day = (c.timestamp ?? "").slice(0, 10);
			if (!day) continue;
			const st = changeStats.get(c.path) ?? { days: new Set<string>(), first: day };
			st.days.add(day);
			if (day < st.first) st.first = day;
			changeStats.set(c.path, st);
		}
		// 基线日期 = 本区间内「最早一次变动」所对比的上一版本时间戳。
		// aggregateFileChanges 会把多次变动并成最新一条，故这里单独按最早变动取 prevTimestamp。
		const baseline = new Map<string, string>();
		{
			const earliest = new Map<string, FileChange>();
			for (const c of scoped) {
				const cur = earliest.get(c.path);
				if (!cur || c.timestamp < cur.timestamp) earliest.set(c.path, c);
			}
			for (const [p, c] of earliest) {
				if (c.prevTimestamp) baseline.set(p, c.prevTimestamp);
			}
		}
		const rootNode: TreeNode = { name: "", path: "", children: new Map() };
		for (const c of latest.values()) {
			const parts = c.path.split("/");
			let cur = rootNode;
			let acc = "";
			for (let i = 0; i < parts.length; i++) {
				const part = parts[i];
				acc = acc ? acc + "/" + part : part;
				const isFile = i === parts.length - 1;
				if (!cur.children.has(part)) {
					const wd = isFile ? wordDelta.get(acc) : undefined;
					const cs = isFile ? changeStats.get(acc) : undefined;
					cur.children.set(part, {
						name: part,
						path: acc,
						children: new Map(),
						file: isFile ? c : undefined,
						added: isFile ? wd?.added ?? 0 : undefined,
						reduced: isFile ? wd?.reduced ?? 0 : undefined,
						baseline: isFile ? baseline.get(acc) : undefined,
						firstChangeDate: isFile ? cs?.first : undefined,
						stableChangeDays: isFile ? cs?.days.size : undefined,
					});
				}
				cur = cur.children.get(part)!;
				if (isFile) {
					cur.file = c;
					const wd = wordDelta.get(acc);
					const cs = changeStats.get(acc);
					cur.added = wd?.added ?? 0;
					cur.reduced = wd?.reduced ?? 0;
					cur.baseline = baseline.get(acc);
					cur.firstChangeDate = cs?.first;
					cur.stableChangeDays = cs?.days.size;
				}
			}
		}
		// 子树聚合（文件数 / 总字数 / 净字数 / 毛增 / 毛减），全部来自 change 数据，零额外 IO
		this.computeAgg(rootNode, dayFilter);
		return rootNode;
	}

	/**
	 * 把仓库全量文件/文件夹骨架合并进已有的变动树：vault 中存在但本区间无变动的
	 * 节点补为 unchanged（标记置灰），已存在的变动节点保持不变。
	 * 用 app.vault.getFiles() 纯内存元数据，零 IO；结构会同 computeAgg 一起参与统计，
	 * 但 unchanged 节点不计入文件夹/字数聚合（见 computeAgg 的 unchanged 跳过）。
	 */
	private mergeVaultSkeleton(root: TreeNode): void {
		const all = this.app.vault.getFiles();
		for (const f of all) {
			const parts = f.path.split("/");
			let cur = root;
			let acc = "";
			for (let i = 0; i < parts.length; i++) {
				const part = parts[i];
				acc = acc ? acc + "/" + part : part;
				const isFile = i === parts.length - 1;
				let child = cur.children.get(part);
				if (!child) {
					child = {
						name: part,
						path: acc,
						children: new Map(),
						unchanged: true,
						file: isFile
							? ({
									path: acc,
									status: "modified",
									addedLines: 0,
									removedLines: 0,
									timestamp: "",
									ref: "",
							  } as FileChange)
							: undefined,
					};
					cur.children.set(part, child);
				}
				// X/Y 的 Y：沿路径给每个祖先 +1，得到「该文件夹下全部文件数」（含无变动）。
				// 一次遍历缓存到节点上，渲染时零计算。
				child.totalFiles = (child.totalFiles ?? 0) + 1;
				cur = child;
			}
		}
	}

	/** 后序聚合：文件夹统计 = 直接子节点之和；文件计入自身 words/netWords/added/reduced。 */
	private computeAgg(node: TreeNode, dayFilter?: string): void {
		let files = 0;
		let words = 0;
		let net = 0;
		let added = 0;
		let reduced = 0;
		let latest = "";
		for (const child of node.children.values()) {
			if (child.file) {
				if (child.unchanged) continue; // 仓库骨架补齐的无变动文件不计入统计
				if (!dayFilter || child.file.timestamp.slice(0, 10) === dayFilter) {
					files++;
					words += child.file.words ?? 0;
					net += child.file.netWords ?? 0;
					added += child.added ?? 0;
					reduced += child.reduced ?? 0;
					if (!latest || child.file.timestamp > latest) latest = child.file.timestamp;
				}
			} else {
				this.computeAgg(child, dayFilter);
				const a = child.agg!;
				files += a.files;
				words += a.words;
				net += a.net;
				added += a.added;
				reduced += a.reduced;
				if (child.latest && (!latest || child.latest > latest)) latest = child.latest;
			}
		}
		node.agg = { files, words, net, added, reduced };
		// 子树内最近一次变动时间（ISO）：文件夹卡信息行用它回答「这层最近热不热」，
		// 比「本月无变动」这类二值判断细一档，又不占一个额外徽标位。
		node.latest = latest || undefined;
	}

	/** 子节点排序：文件夹在前，再按名称排序。 */
	private sortChildren(node: TreeNode): TreeNode[] {
		return Array.from(node.children.values()).sort((a, b) => {
			const af = a.file ? 1 : 0;
			const bf = b.file ? 1 : 0;
			if (af !== bf) return af - bf; // 文件夹在前
			return a.name.localeCompare(b.name);
		});
	}

	/** 「进入 + 预览」模型：月级全仓视图（无搜索关键字）用目录下钻，其余模式仍用嵌套树。 */
	private get enterModel(): boolean {
		return this.granularity === "month" && !this.filterText;
	}

	/** 按路径片段解析树节点；任一段缺失返回 undefined（重命名 / 搬家后旧路径失效）。 */
	private getNodeAt(root: TreeNode, segments: string[]): TreeNode | undefined {
		let cur: TreeNode | undefined = root;
		for (const seg of segments) {
			cur = cur?.children.get(seg);
			if (!cur) return undefined;
		}
		return cur;
	}

	/** 下钻层滚动记忆的键：根层用固定键，其余按路径片段拼接。 */
	private drillKey(path: string[] = this.drillPath): string {
		return path.length ? path.join("/") : "__root__";
	}

	/** 记录当前层滚动位置（在跳层/进入/返回前调用），并返回目标层应恢复的位置。 */
	private captureAndLookupScroll(target: string[]): number {
		this.drillScrollMemory.set(this.drillKey(), this.contentEl.scrollTop);
		return this.drillScrollMemory.get(this.drillKey(target)) ?? 0;
	}

	/** 面包屑导航：全部 › A › B。层级 >4 时首尾常显、中段折叠成 …（已拍板方案 P3）。
	 *  2026-12-19：补显式「上一级」返回钮 + 面包屑单行横向滚动，解决下钻后不好退回的问题。 */
	private buildBreadcrumb(body: HTMLElement): void {
		const bar = body.createDiv({ cls: "vc-crumb" });
		const segs = this.drillPath;
		const jump = (next: string[]) => {
			// 返回上层后把焦点还给「刚离开的那一层」那一行，键盘不用重新找位置
			this.pendingFocusPath = next.length > 0 ? next.join("/") : "__first__";
			this.pendingScrollTop = this.captureAndLookupScroll(next);
			this.drillPath = next;
			this.render();
		};
		if (segs.length > 0) {
			const back = bar.createEl("button", {
				cls: "vc-crumb-back",
				attr: { "aria-label": "返回上一级", title: "返回上一级（← / Backspace）" },
			});
			setIcon(back.createSpan({ cls: "vc-crumb-back-ico" }), "arrow-left");
			back.createSpan({ text: "上一级" });
			back.addEventListener("click", () => jump(segs.slice(0, -1)));
		}
		const trail = bar.createDiv({ cls: "vc-crumb-trail" });
		const mkBtn = (parent: HTMLElement, label: string, target: string[], title?: string) => {
			const b = parent.createEl("button", { cls: "vc-crumb-btn", text: label });
			if (title) b.title = title;
			b.addEventListener("click", () => jump(target));
			return b;
		};
		mkBtn(trail, "全部", [], "回到仓库根目录");
		// 超过 4 层：展示首层 + 末两层，中间收成一颗 …。… 点开是跳层菜单，不是死符。
		const collapsed = segs.length > 4;
		const shown: Array<{ label: string; segs: string[] }> = collapsed
			? [
					{ label: segs[0], segs: [segs[0]] },
					{ label: "", segs: [] },
					...segs.slice(-2).map((s, i) => ({
						label: s,
						segs: segs.slice(0, segs.length - 2 + i + 1),
					})),
				]
			: segs.map((s, i) => ({ label: s, segs: segs.slice(0, i + 1) }));
		const middle = segs.slice(1, segs.length - 2);
		for (const item of shown) {
			trail.createSpan({ cls: "vc-crumb-sep", text: "›" });
			if (item.label === "" && collapsed) {
				const more = trail.createEl("button", { cls: "vc-crumb-btn vc-crumb-more", text: "…" });
				more.title = `展开中间 ${middle.length} 层`;
				more.setAttribute("aria-label", `中间还有 ${middle.length} 层`);
				more.addEventListener("click", (evt) => {
					openMoreMenu(
						middle.map((name, i) => ({
							label: name,
							icon: "corner-down-right",
							onClick: () => jump(segs.slice(0, i + 2)),
						})),
						{ evt },
					);
				});
				continue;
			}
			const isLast = item.segs.length === segs.length;
			if (isLast) {
				trail.createSpan({
					cls: "vc-crumb-cur",
					text: item.label,
					attr: { "aria-current": "page", title: item.label },
				});
			} else {
				mkBtn(trail, item.label, item.segs, `回到 ${item.label}`);
			}
		}
	}

	/** 返回上一级（面包屑后退）。返回是否有过变动。 */
	private leaveFolderToParent(): boolean {
		if (this.drillPath.length === 0) return false;
		this.pendingFocusPath = this.drillPath.join("/");
		const parent = this.drillPath.slice(0, -1);
		this.pendingScrollTop = this.captureAndLookupScroll(parent);
		this.drillPath = parent;
		this.previewPaths.clear();
		this.peekQueries.clear();
		this.render();
		return true;
	}

	/** 进入某个文件夹（面包屑前进一层）。 */
	private enterFolder(path: string): void {
		const next = path ? path.split("/") : [];
		// 记住当前层滚到哪了，进入后恢复目标层上次的位置（新层默认顶部）
		this.pendingScrollTop = this.captureAndLookupScroll(next);
		this.drillPath = next;
		// 进入后清掉预览：同一批节点已经在列表里，留着预览只会重复两遍
		this.previewPaths.clear();
		this.peekQueries.clear();
		// 整页重建会吞掉焦点 → 下一帧把焦点放到新一层第一行，键盘可继续 ↑↓
		this.pendingFocusPath = "__first__";
		this.render();
	}

	/**
	 * 预览下一级（不改变下钻基准）。
	 * 非虚拟层（进入态 / 下钻层）就地替换这一行：只动一行，滚动位置和别行的悬停都不受影响；
	 * 虚拟层交给 treeRerender 重排窗口。
	 */
	private togglePeek(
		path: string,
		row?: HTMLElement,
		child?: TreeNode,
		dayFilter?: string,
		pathEvents?: Map<string, ChangelogEventType>,
	): void {
		if (this.previewPaths.has(path)) {
			this.previewPaths.delete(path);
			this.peekQueries.delete(path);
		} else this.previewPaths.add(path);
		if (this.treeRerender) {
			this.treeRerender();
			return;
		}
		if (row && child && pathEvents) {
			const fresh = this.buildTreeNodeRow(child, dayFilter, pathEvents);
			row.replaceWith(fresh);
			// 焦点还给新行上的同一颗钮：连点两级预览不用重新找鼠标位置
			fresh.querySelector<HTMLElement>(".vc-tree-peek-btn")?.focus({ preventScroll: true });
			return;
		}
		this.render();
	}

	/**
	 * 行内预览带：把文件夹的直接子项摊在行下面（封顶 20 条，超出给「还有 N 条」）。
	 * 只列本区间内可见的子项，避免把整库骨架塞进一行。
	 * 2026-12-18：进入模型下子项多于 6 个时带一个轻量筛选框（按名称过滤，状态存 peekQueries，
	 * 重开预览仍在）。没有它时封顶 20 条的大文件夹只能「进入」才能找文件，预览本身就少了一半用。
	 */
	private appendPeekBand(row: HTMLElement, folder: TreeNode, dayFilter?: string): void {
		const kids = this.sortChildren(folder).filter((k) => !dayFilter || isDayVisible(k, dayFilter));
		const band = row.createDiv({ cls: "vc-tree-peek" });
		const rowsBox = band.createDiv({ cls: "vc-tree-peek-rows" });

		const drawRows = (rawQuery: string): void => {
			rowsBox.empty();
			const q = rawQuery.trim().toLowerCase();
			const shown = q ? kids.filter((k) => k.name.toLowerCase().includes(q)) : kids;
			for (const k of shown.slice(0, this.PEEK_CAP)) {
				const r = rowsBox.createDiv({ cls: "vc-tree-peek-row" });
				if (k.file) {
					const dot = r.createSpan({ cls: "vc-tree-dot", text: k.unchanged ? "·" : statusSymbol(k.file.status) });
					if (!k.unchanged) dot.style.color = statusColor(k.file.status);
					r.createSpan({ cls: "vc-tree-peek-name", text: k.name });
					const a = k.added ?? 0;
					const rd = k.reduced ?? 0;
					if (a > 0 || rd > 0) {
						const d = r.createSpan({ cls: "vc-tree-peek-delta" });
						if (a > 0) d.createSpan({ cls: "vc-wd-plus", text: `+${fmtCount(a)}` });
						if (a > 0 && rd > 0) d.createSpan({ cls: "vc-tree-delta-sep", text: " · " });
						if (rd > 0) d.createSpan({ cls: "vc-wd-minus", text: `-${fmtCount(rd)}` });
					}
					r.title = k.path;
					r.addEventListener("click", (e) => {
						e.stopPropagation();
						this.openFileOrHistory(k.path);
					});
				} else {
					setIcon(r.createSpan({ cls: "vc-tree-peek-ico" }), "folder");
					r.createSpan({ cls: "vc-tree-peek-name", text: k.name });
					const n = k.agg?.files ?? 0;
					const total = k.totalFiles;
					if (n > 0 || (total ?? 0) > 0) {
						const c = r.createSpan({ cls: "vc-tree-peek-count" });
						c.createSpan({ cls: "wb-num", text: String(n) });
						if (total !== undefined) {
							c.createSpan({ cls: "vc-tree-meta-k", text: "/" });
							c.createSpan({ cls: "wb-num", text: String(total) });
						}
					}
					r.title = `${k.path}（进入）`;
					r.addEventListener("click", (e) => {
						e.stopPropagation();
						this.enterFolder(k.path);
					});
				}
			}
			if (shown.length === 0) {
				rowsBox.createDiv({ cls: "vc-tree-peek-empty", text: `没有名称包含「${rawQuery.trim()}」的项` });
			} else if (shown.length > this.PEEK_CAP) {
				const rest = shown.length - this.PEEK_CAP;
				const more = rowsBox.createDiv({ cls: "vc-tree-peek-more" });
				more.textContent = `还有 ${rest} 项 · 进入查看`;
				more.addEventListener("click", (e) => {
					e.stopPropagation();
					this.enterFolder(folder.path);
				});
			}
		};

		if (this.enterModel && kids.length > 6) {
			const filter = band.createDiv({ cls: "vc-tree-peek-filter" });
			const input = filter.createEl("input", {
				type: "search",
				cls: "vc-tree-peek-input",
				attr: { placeholder: `在「${folder.name}」里找…`, "aria-label": `筛选 ${folder.name} 的预览项` },
			});
			input.value = this.peekQueries.get(folder.path) ?? "";
			input.addEventListener("input", () => {
				const v = input.value;
				if (v) this.peekQueries.set(folder.path, v);
				else this.peekQueries.delete(folder.path);
				drawRows(v);
			});
			input.addEventListener("click", (e) => e.stopPropagation());
			input.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.isComposing || e.keyCode === 229) return;
				if (e.key === "Escape") {
					input.value = "";
					this.peekQueries.delete(folder.path);
					drawRows("");
					input.blur();
				}
			});
		}
		drawRows(this.peekQueries.get(folder.path) ?? "");
	}

	/** 下钻层渲染：只渲染当前文件夹的直接子级（一层），量小无需虚拟化。 */
	private renderDrillLevel(
		container: HTMLElement,
		node: TreeNode,
		dayFilter: string | undefined,
		pathEvents: Map<string, ChangelogEventType>,
	): void {
		this.treeRerender = undefined;
		const list = container.createDiv({ cls: "vc-tree-drill" });
		for (const child of this.sortChildren(node)) {
			if (dayFilter && !isDayVisible(child, dayFilter)) continue;
			list.appendChild(this.buildTreeNodeRow(child, dayFilter, pathEvents));
		}
		// 进入/返回后的焦点还原（整页重建吞焦点）：把焦点放回指定行或新层第一行。
		const want = this.pendingFocusPath;
		this.pendingFocusPath = null;
		if (want) {
			requestAnimationFrame(() => {
				const rows = Array.from(list.querySelectorAll<HTMLElement>(":scope > .vc-tree-row"));
				if (rows.length === 0) return;
				const target =
					want === "__first__" ? rows[0] : rows.find((r) => r.dataset.path === want) ?? rows[0];
				target.focus({ preventScroll: true });
				target.scrollIntoView({ block: "nearest" });
			});
		}
	}

	/**
	 * 构建单个树节点对应的「行」元素（不含子节点）。
	 * 抽取出来供两种渲染共用：① 嵌套递归（按日/搜索模式）；② 虚拟滚动（按月全仓库）。
	 * 文件夹行不在此方法内渲染子节点——虚拟模式由 flatten 处理，嵌套模式由 renderNode 处理。
	 */
	private buildTreeNodeRow(
		child: TreeNode,
		dayFilter: string | undefined,
		pathEvents: Map<string, ChangelogEventType>,
	): HTMLElement {
		const isFile = !!child.file;
		// 无变动：① 仓库骨架补齐的文件；② 文件夹子树内无任何变动文件
		const isUnchanged = isFile
			? !!child.unchanged
			: (child.agg?.files ?? 0) === 0;
		// 当天有无变动：文件看自身时间戳，文件夹看子树当日文件数
		const changedToday =
			!isUnchanged &&
			(!dayFilter ||
				(isFile
					? child.file!.timestamp.slice(0, 10) === dayFilter
					: (child.agg?.files ?? 0) > 0));
		const row = document.createElement("div");
		row.className =
			"vc-tree-row fl-row " +
			(isFile ? "file fl-row--md" : "folder fl-row--sm") +
			(changedToday ? "" : " vc-tree-muted");
		// 2026-12-18 键盘可达：行可聚焦（tabindex=-1 由 ↑↓ 程序化聚焦），
		// path / kind 落在 data-* 上供键盘逻辑判断，不额外加类名。
		row.tabIndex = -1;
		row.dataset.path = child.path;
		row.dataset.kind = isFile ? "file" : "folder";
		row.setAttribute(
			"aria-label",
			isFile
				? `${child.name}${child.unchanged ? "（无变动）" : "，" + (child.added ?? 0) + " 字增 " + (child.reduced ?? 0) + " 字减"}`
				: `文件夹 ${child.name}`,
		);
		if (child.file) {
			const c = child.file;
			// 状态类驱动左侧颜色条：绿=新增 / 黄=变动 / 红=删除（仅当日有变动时着色）
			if (changedToday) row.addClass("is-" + c.status);
			// BX-11（2026-10-29）：卡片由 3 行压到 2 行 —— 用户反馈 7 个信息点
			//（文件名 / V4 / 调色 / 总121k / 基线 / +9字 / -21字）挤在约 60px 高的小卡里、
			// 字号还小，扫读困难。主行只留「文件名 + 增删数字」，
			// 版本号 / 状态胶囊 / 改名 / 事件 / 未提交 全部下沉到第二行小字。
			const head = row.createDiv({ cls: "vc-tree-file-head" });
			// 无变动文件用中性圆点，避免误读为「已修改」
			const dot = head.createSpan({
				cls: "vc-tree-dot",
				text: child.unchanged ? "·" : statusSymbol(c.status),
			});
			if (!child.unchanged) dot.style.color = statusColor(c.status as ChangeStatus);
			// 261201：版本号是这条记录的身份，放在文件名前面（V2 / V9）。
			// 2026-12-18 曾试挪到信息行，用户否掉：挪下去等于看不出这是第几版。
			if (c.versionNo !== undefined) {
				const vp = head.createSpan({ cls: "vc-tree-ver vc-tree-ver-head", text: "V" + c.versionNo });
				vp.title = c.ref ? `版本号 V${c.versionNo}（ref：${c.ref}）` : `版本号 V${c.versionNo}`;
			}
			// 2026-12-19 两行制收紧：名称行只放「状态点 + 版本号 + 文件名 + 历史钮」，
			// 名称最多两行换行展示；增删字数下沉到信息行，绝不与名称抢同一行。
			const nameSpan = head.createSpan({ text: child.name, cls: "vc-tree-name" });
			// 搜索命中：高亮文件名（仅当搜索关键字非空且命中该路径）
			if (this.filterText && child.path.toLowerCase().includes(this.filterText)) {
				nameSpan.addClass("vc-tree-hit");
			}
			// 单文件「历史」入口：始终可见，移动端无 hover/右键也能打开版本历史
			const histBtn = head.createSpan({ cls: "vc-tree-hist-btn" });
			setIcon(histBtn, "history");
			histBtn.setAttribute("aria-label", "查看版本历史");
			histBtn.addEventListener("click", (e) => {
				e.stopPropagation();
				new FileHistoryModal(this.app, this.src!, c.path, this.plugin.store).open();
			});
			if (c.status === "deleted") row.addClass("vc-tree-deleted");

			// 第二行：辅助信息小字 —— 徽标簇（版本号 / 状态胶囊 / 改名 / 事件 / 未提交）+ 总字数 · 基线
			const stats = row.createDiv({ cls: "vc-tree-stats" });
			if (changedToday) {
				const badges = stats.createSpan({ cls: "vc-tree-badges vc-tree-badges-inline" });
				// 状态胶囊：内部重组（拆分/合并/重组）优先用事件胶囊代替新增/删除/润色
				const pathEv = pathEvents.get(c.path);
				const cap = changeCapsule(c, pathEv);
				badges.createSpan({
					cls: "vc-type-pill " + cap.cls,
					text: cap.label,
					attr: pathEv
						? { title: `由笔记${cap.label}产生（事件标记），不计入真实内容新增` }
						: undefined,
				});
				// 当天该文件若还发生过重命名（已并入本行），补一枚极小的「⇄ 改名」标记
				if (c.renamed && cap.cls !== "is-rename") {
					const rg = badges.createSpan({
						cls: "vc-rename-glyph",
						text: "⇄",
					});
					rg.title = "当天该文件还发生过重命名 / 移动";
				}
				// 已确认的合并/拆分/重组事件徽章（已升格为主胶囊时不再重复挂一枚）
				if (pathEv && !cap.cls.includes("is-event")) {
					const badge = eventBadge(pathEv);
					badge.addClass("vc-tree-event-badge");
					badges.appendChild(badge);
				}
				// 未提交的工作区改动（ref=WORKING）加「未提交」徽标，区别于已提交历史
				if (c.ref === "WORKING") {
					badges.createSpan({ cls: "vc-tree-working-pill", text: "未提交" });
				}
				// 2026-12-19：文件信息行 = 状态胶囊 + 变动日期（次数）+ 净变动字数 + 版本信息钮。
				// 日期口径：月视图取「当月首次变动日」作为基线日期（每月从哪天开始动）；
				// 次数 = 当月稳定版本天数（按天去重，当日多次只算 1 次）。总字数 / 上次基线收进 info 详情。
				const firstDate = child.firstChangeDate ?? (c.timestamp ?? "").slice(0, 10);
				const stableDays = child.stableChangeDays ?? 1;
				const chg = stats.createSpan({ cls: "vc-tree-chgdate" });
				chg.createSpan({ cls: "wb-num", text: firstDate || "—" });
				if (!dayFilter && stableDays > 0) {
					chg.createSpan({ cls: "vc-tree-chgcount", text: `(${stableDays}次)` });
				}
				chg.title = dayFilter
					? `变动日期 ${firstDate || "—"}`
					: `当月首次变动 ${firstDate || "—"} · 稳定变动 ${stableDays} 次（按天去重，当日多次只算 1 次）`;
				const net = c.netWords ?? 0;
				const netEl = stats.createSpan({ cls: "vc-tree-net" });
				netEl.createSpan({ cls: "vc-tree-meta-k", text: "净 " });
				netEl.createSpan({
					cls:
						"wb-num " +
						(net > 0 ? "vc-wd-plus" : net < 0 ? "vc-wd-minus" : ""),
					text: (net > 0 ? "+" : net < 0 ? "-" : "") + fmtCount(Math.abs(net)),
				});
				netEl.createSpan({ cls: "vc-tree-meta-k", text: "字" });
				netEl.title = `本区间净变动 ${net > 0 ? "+" : ""}${fmtCount(net)} 字（毛增 ${fmtCount(child.added ?? 0)} / 毛减 ${fmtCount(child.reduced ?? 0)}）`;
				// 版本号仍留在名称行（用户口径），这里不再重复一枚 V 号。
				// 渐进披露（2026-12-18 二改）：基线日期原来是第二行常显的「· 基线 12-03」。
				// 它是追溯信息、历史弹窗里本来就有，常驻只会让第二行更挤。
				// 关键约束：**移动端没有 hover**，所以不能靠 title 藏 —— 换成一颗可点的钟表钮，
				// 点一下把这行的时间就地摊开（再点收起）。触屏和键盘都能用。
				const metaOpen = this.expandedMeta.has(c.path);
				if (child.baseline || c.versionNo !== undefined) {
					const metaBtn = stats.createSpan({ cls: "vc-tree-meta-btn" });
					// 与名称行的「历史」纽区分开图标（info vs history），避免两颗钟表看起来重复
					setIcon(metaBtn, "info");
					metaBtn.setAttribute("role", "button");
					metaBtn.setAttribute("tabindex", "0");
					metaBtn.setAttribute("aria-expanded", String(metaOpen));
					metaBtn.setAttribute(
						"aria-label",
						child.baseline ? `版本信息：上一版 ${child.baseline.slice(0, 10)}` : "版本信息：首个版本",
					);
					metaBtn.title = "版本信息";
					const toggle = (e: Event) => {
						e.stopPropagation();
						if (this.expandedMeta.has(c.path)) this.expandedMeta.delete(c.path);
						else this.expandedMeta.add(c.path);
						if (this.treeRerender) {
							this.treeRerender();
						} else {
							const fresh = this.buildTreeNodeRow(child, dayFilter, pathEvents);
							row.replaceWith(fresh);
							fresh.querySelector<HTMLElement>(".vc-tree-meta-btn")?.focus({ preventScroll: true });
						}
					};
					metaBtn.addEventListener("click", toggle);
					metaBtn.addEventListener("keydown", (e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							toggle(e);
						}
					});
				}
				// 展开后的详情行：总字数 + 当月首次变动 + 完整基线时间 + ref（精确追溯时才需要）
				if (metaOpen) {
					const det = row.createDiv({ cls: "vc-tree-meta-detail" });
					det.createSpan({ cls: "vc-tree-meta-k", text: "总字数 " });
					det.createSpan({ cls: "wb-num", text: `${fmtCount(c.words ?? 0)} 字` });
					if (!dayFilter && firstDate) {
						det.createSpan({ cls: "vc-tree-meta-k", text: " · 本月首次 " });
						det.createSpan({ cls: "wb-num", text: firstDate });
					}
					det.createSpan({ cls: "vc-tree-meta-k", text: " · 基线 " });
					det.createSpan({
						cls: "wb-num",
						text: child.baseline
							? child.baseline.slice(0, 16).replace("T", " ")
							: "首个版本",
					});
					if (c.ref) {
						det.createSpan({ cls: "vc-tree-meta-k", text: " · ref " });
						det.createSpan({ cls: "wb-num", text: c.ref });
					}
				}
			} else {
				// 无变动：淡化显示，标注文案而非具体字数统计
				stats.textContent = child.unchanged ? "本月无变动" : "当天无变动";
				stats.addClass("vc-tree-muted-note");
			}
			row.addEventListener("click", () => this.openFileOrHistory(c.path));
			// 完整路径进 title：进入模型下每次只看到一层，同名文件（索引.md / 待办.md）
			// 在列表里长得一模一样，悬停能立刻分辨自己看到的是哪一个。
			row.title = c.path;
			nameSpan.title = c.path;
		} else {
			const isCollapsed = this.collapsed.has(child.path);
			const peeking = this.previewPaths.has(child.path);
			// 上下排布：标题行（图标 + 名称 + Diff 按钮）在上，统计数字在下
			const head = row.createDiv({ cls: "vc-tree-folder-head" });
			const folderIcon = head.createSpan({ cls: "vc-tree-folder-icon" });
			setIcon(folderIcon, isCollapsed ? "folder" : "folder-open");
			const folder = head.createSpan({
				cls: "vc-tree-folder vc-tree-folder-name",
				// 进入模型：行本身就是「进入」入口，不再用 ▸/▾ 表达折叠状态；
				// 嵌套模式（按日 / 搜索）保留原折叠三角。
				text: this.enterModel ? child.name : (isCollapsed ? "▸ " : "▾ ") + child.name,
			});
			if (isCollapsed) folder.addClass("vc-tree-folder-collapsed");
			// 261202 X/Y：X=本区间变动文件数（accent 着色），Y=该文件夹下全部文件数（含无变动）。
			// 只在全仓库模式（骨架已合并，totalFiles 有值）显示；按日/搜索模式 Y 未知则只显 X。
			const aggForCount = child.agg ?? { files: 0, words: 0, net: 0, added: 0, reduced: 0 };
			if (aggForCount.files > 0 || (child.totalFiles ?? 0) > 0) {
				const count = head.createSpan({ cls: "vc-tree-folder-count" });
				count.createSpan({ cls: "vc-tree-folder-count-x", text: String(aggForCount.files) });
				if (child.totalFiles !== undefined) {
					count.createSpan({ cls: "vc-tree-folder-count-sep", text: "/" });
					count.createSpan({ cls: "vc-tree-folder-count-y", text: String(child.totalFiles) });
				}
				count.setAttribute(
					"aria-label",
					`本区间变动 ${aggForCount.files} 个 / 共 ${child.totalFiles ?? aggForCount.files} 个文件`,
				);
				count.title = `变动 ${aggForCount.files} 个 / 共 ${child.totalFiles ?? aggForCount.files} 个文件`;
			}
			// 「预览一级」入口：行尾箭钮（不改变下钻基准，只把下一级摊开在行内）。
			// 进入模型下文件夹行单击=进入，所以预览必须有自己的钮，不能靠单击。
			if (this.enterModel && child.children.size > 0) {
				const peekBtn = head.createSpan({ cls: "vc-tree-peek-btn" });
				setIcon(peekBtn, peeking ? "chevron-down" : "chevron-right");
				peekBtn.setAttribute("role", "button");
				peekBtn.setAttribute("tabindex", "0");
				peekBtn.setAttribute("aria-label", peeking ? "收起预览" : "预览下一级");
				peekBtn.setAttribute("aria-expanded", String(peeking));
				peekBtn.title = peeking ? "收起预览" : "预览下一级（不进入）";
				peekBtn.addEventListener("click", (e) => {
					e.stopPropagation();
					this.togglePeek(child.path, row, child, dayFilter, pathEvents);
				});
				peekBtn.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						e.stopPropagation();
						this.togglePeek(child.path, row, child, dayFilter, pathEvents);
					}
				});
			}
			// 261202 V-04：文件夹行右侧不再挂 ± diff 按钮，避免与 X/Y 徽标挤在一起。
			const agg = child.agg ?? { files: 0, words: 0, net: 0, added: 0, reduced: 0 };
			const stats = row.createDiv({ cls: "vc-tree-stats" });
			if (isUnchanged) {
				// 子树内无任何变动：不展示 0 值统计，直接标注
				stats.textContent = dayFilter ? "当天无变动" : "本月无变动";
				stats.addClass("vc-tree-muted-note");
			} else {
				// 2026-12-19：文件夹信息行 = 总字数 + 新增字数 + 减少字数（不再展示「最近」日期；
				// 文件数已上移到标题行右侧的 X/Y 徽标，避免同一数字出现两次）。
				stats.createSpan({ cls: "vc-tree-meta-k", text: "总" });
				stats.createSpan({ cls: "wb-num", text: fmtCount(agg.words) });
				stats.createSpan({ cls: "vc-tree-meta-k", text: "字" });
				this.appendDeltaInline(stats, agg.added, agg.reduced);
				// 现在统一两行：文件夹=名称 + 右侧 X/Y / 信息行总字数+增删；文件=名称 + 信息行状态/日期(次数)/净变动。
			}
			// 预览带：展开的下一级（封顶 20 条），挂在行内、跟着行高走。
			if (peeking) this.appendPeekBand(row, child, dayFilter);
			row.addEventListener("click", () => {
				// 进入模型：点文件夹 = 进入这一层（面包屑前进）；嵌套模式：折叠/展开。
				if (this.enterModel) {
					this.enterFolder(child.path);
					return;
				}
				if (this.collapsed.has(child.path)) this.collapsed.delete(child.path);
				else this.collapsed.add(child.path);
				// 虚拟滚动模式：只重算可见窗口、保留 scrollTop，避免整页重建回到顶部；
				// 非虚拟模式（renderNode 路径）回退到整页重渲。
				if (this.treeRerender) this.treeRerender();
				else this.render();
			});
			// 文件夹行在进入模型下也是「进入」的激活目标，补键盘语义。
			if (this.enterModel) {
				row.setAttribute("role", "button");
				row.setAttribute("aria-label", `进入文件夹 ${child.name}`);
			}
			row.title = child.path;
		}
		// 预览展开状态写进 data-*：虚拟滚动复用已挂载行时据此判断要不要重建（高度已变）。
		if (!child.file) row.dataset.peek = String(this.previewPaths.has(child.path));
		else row.dataset.meta = String(this.expandedMeta.has(child.path));
		return row;
	}

	/** 嵌套递归渲染（按日 / 搜索模式沿用，保留竖直从属导引线）。 */
	private renderNode(
		parent: HTMLElement,
		node: TreeNode,
		depth: number,
		dayFilter: string | undefined,
		pathEvents: Map<string, ChangelogEventType>,
	): void {
		for (const child of this.sortChildren(node)) {
			// VC-14：按日模式只渲染当天有变动的节点，展开全部也不会带出全库骨架 / 别的日期。
			if (dayFilter && !isDayVisible(child, dayFilter)) continue;
			const row = this.buildTreeNodeRow(child, dayFilter, pathEvents);
			parent.appendChild(row);
			// 文件夹：未折叠时递归渲染子节点，放进带竖直连接导引线的容器
			if (!child.file && !this.collapsed.has(child.path)) {
				const childrenWrap = parent.createDiv({ cls: "vc-tree-children" });
				this.renderNode(childrenWrap, child, depth + 1, dayFilter, pathEvents);
			}
		}
	}

	/**
	 * 虚拟滚动渲染：仅渲染可视区内的行，应对按月全仓库（数千文件）卡顿。
	 * 把树按折叠状态扁平化为有序行列表，用「估算高度 + 实测修正」做绝对定位窗口，
	 * 滚动时只挂载可视区 + 缓冲区的行，其余以占位高度撑出总滚动范围。
	 *
	 * 健壮版要点：
	 *  - 每次重渲染清空挂载缓存，避免旧 index→DOM 引用错位（空白/闪烁根因）。
	 *  - 已挂载行每帧都重新定位 top，offset 因实测高度变化后立即同步（防错位）。
	 *  - 挂载后用真实高度回写并发生偏差时整体重排 offsets，再统一刷新所有行位置。
	 *  - 空树 / 全部折叠后只剩顶层文件夹时也能正确显示（不整片空白）。
	 */
	private renderTreeVirtual(
		container: HTMLElement,
		root: TreeNode,
		dayFilter: string | undefined,
		pathEvents: Map<string, ChangelogEventType>,
	): void {
		const scroll = container.createDiv({ cls: "vc-tree-scroll" });
		// 仅保留仍在树中的路径高度缓存，过期路径清掉，避免 stale 高度污染重排
		const livePaths = new Set<string>();
		{
			const mark = (n: TreeNode) => {
				livePaths.add(n.path);
				for (const c of n.children.values()) mark(c);
			};
			mark(root);
		}
		for (const p of Array.from(this.virtualHeights.keys())) {
			if (!livePaths.has(p)) this.virtualHeights.delete(p);
		}
		const spacer = scroll.createDiv({ cls: "vc-tree-spacer" });

		const estHeight = (n: TreeNode) => (n.file ? this.EST_FILE : this.EST_FOLDER);

		let raf = 0;
		// 已挂载行的「索引 → 元素」由 virtualMounted 记录，但折叠/展开会改变 flat 顺序，
		// 因此不能按索引缓存元素，必须按路径定位。这里用 path 缓存已挂载元素。
		const mountedByPath = new Map<string, HTMLElement>();

		const render = () => {
			// 1) 扁平化可见行（尊重折叠状态）
			const flat: { node: TreeNode; depth: number }[] = [];
			{
				const walk = (node: TreeNode, depth: number) => {
					for (const child of this.sortChildren(node)) {
						flat.push({ node: child, depth });
						if (!child.file && !this.collapsed.has(child.path)) {
							walk(child, depth + 1);
						}
					}
				};
				walk(root, 0);
			}

			// 2) 计算每行偏移（用估算或已实测高度）
			const offsets = new Array<number>(flat.length);
			let total = 0;
			for (let i = 0; i < flat.length; i++) {
				offsets[i] = total;
				total += (this.virtualHeights.get(flat[i].node.path) ?? estHeight(flat[i].node)) + this.ROW_GAP;
			}

			// 3) 求可视窗口 [start, end]
			const vh = scroll.clientHeight;
			const top = scroll.scrollTop;
			const buffer = 240;
			// 首帧防护：容器尚未完成布局（抽屉延迟展开 / clientHeight 仍为 0）时，
			// 不裁剪窗口，直接挂载全部可见行，避免「刚打开显示不全、滚动一下才全」的问题。
			// 等 ResizeObserver 侦测到真实高度后会再次重渲并正常虚拟化。
			const ready = vh > 0;
			let start = 0;
			let end = flat.length - 1;
			if (ready) {
				while (
					start < flat.length &&
					offsets[start] +
						(this.virtualHeights.get(flat[start].node.path) ??
							estHeight(flat[start].node)) <
						top - buffer
				) {
					start++;
				}
				end = start;
				while (end < flat.length && offsets[end] < top + vh + buffer) end++;
			}

			// 4) 增量挂载：复用已挂载（同路径）的行，只卸载窗口外、挂载窗口内。
			//    不全清重建——避免滚动时整片消失再出现造成的闪烁。
			const needed = new Set<string>();
			for (let i = start; i <= end && i < flat.length; i++) needed.add(flat[i].node.path);
			// 卸载窗口外
			for (const [p, el] of mountedByPath) {
				if (!needed.has(p)) {
					el.remove();
					mountedByPath.delete(p);
					this.virtualMounted.delete(p);
				}
			}
			// 挂载窗口内（已存在则复用并刷新位置）
			const toMeasure: { i: number; el: HTMLElement }[] = [];
			for (let i = start; i <= end && i < flat.length; i++) {
				const { node, depth } = flat[i];
				const path = node.path;
				let row = mountedByPath.get(path);
				// 预览展开 / 版本详情展开都会改变行高：复用旧行前先核对 data-*，
				// 不一致就丢掉重建，让它走 toMeasure 重新回写高度（否则后面行全错位）。
				if (
					row &&
					(row.dataset.peek !== String(this.previewPaths.has(path)) ||
						row.dataset.meta !== String(this.expandedMeta.has(path)))
				) {
					row.remove();
					mountedByPath.delete(path);
					this.virtualMounted.delete(path);
					row = undefined;
				}
				if (!row) {
					row = this.buildTreeNodeRow(node, dayFilter, pathEvents);
					row.style.position = "absolute";
					row.style.left = "0";
					row.style.right = "0";
					// ⚠️ 2026-10-28 修 BH-15「展开文件夹后所有行叠在一起」：
					//   新挂载的行原来**没有在这里设 top**，只有下面 `if (drift)` 分支才补；
					//   一旦估算高度恰好等于实测（drift=false），这些行就一直是 `top:auto`，
					//   绝对定位全部堆在 0 点 → 互相压住（截图里文字重叠就是这个）。
					//   新建时立刻按当前 offsets 落位，drift 分支再按实测高度精细校正。
					row.style.top = offsets[i] + "px";
					if (depth > 0) row.style.marginLeft = `${depth * 14}px`;
					spacer.appendChild(row);
					mountedByPath.set(path, row);
					this.virtualMounted.set(path, row);
					toMeasure.push({ i, el: row });
				} else {
					row.style.top = offsets[i] + "px";
				}
			}

			// 5) 实测新挂载行真实高度；若有偏差，整体重排 offsets 并同步所有行位置。
			//    重排 spacer 总高度可能改变，需在修改前锚定当前视口顶部内容位置，
			//    修改后补偿 scrollTop，防止内容变矮导致浏览器把滚动条夹紧回顶部。
			let drift = false;
			for (const { i, el } of toMeasure) {
				const h = el.getBoundingClientRect().height;
				if (h > 0) {
					const prev = this.virtualHeights.get(flat[i].node.path) ?? -1;
					if (Math.abs(prev - h) > 1) {
						this.virtualHeights.set(flat[i].node.path, h);
						drift = true;
					}
				}
			}
			if (drift) {
				// 锚定：重排前视口顶对应的内容偏移
				const anchorOffsetBefore = start < flat.length ? offsets[start] : 0;
				const scrollAnchorBefore = top - anchorOffsetBefore; // 视口顶相对首行的偏移
				// 重新累计偏移并刷新已挂载行 top
				let acc = 0;
				for (let i = 0; i < flat.length; i++) {
					offsets[i] = acc;
					acc += (this.virtualHeights.get(flat[i].node.path) ?? estHeight(flat[i].node)) + this.ROW_GAP;
				}
				spacer.style.height = acc + "px";
				for (let i = start; i <= end && i < flat.length; i++) {
					const row = mountedByPath.get(flat[i].node.path);
					if (row) row.style.top = offsets[i] + "px";
				}
				// 补偿 scrollTop：保持视口顶对应的内容位置不变
				const anchorOffsetAfter = start < flat.length ? offsets[start] : 0;
				const newTop = anchorOffsetAfter + scrollAnchorBefore;
				if (Math.abs(newTop - scroll.scrollTop) > 0.5) {
					scroll.scrollTop = newTop;
				}
			} else {
				// 无漂移也要确保 spacer 高度与当前估算一致（首帧后稳定）
				spacer.style.height = total + "px";
				}
				};
				// 暴露局部重渲：折叠切换时只重算可见窗口（保留 scroll 容器与 scrollTop），不整页重建回到顶部
				this.treeRerender = render;

		scroll.addEventListener("scroll", () => {
			if (raf) cancelAnimationFrame(raf);
			raf = requestAnimationFrame(render);
		});
		// 容器尺寸观测：抽屉延迟展开 / 窗口 resize 导致 clientHeight 从 0 变为真实值时，
		// 自动重渲并切换回正常虚拟化，根治「首屏显示不全、滚动一下才全」。
		let ro: ResizeObserver | undefined;
		if (typeof ResizeObserver !== "undefined") {
			ro = new ResizeObserver(() => {
				if (raf) cancelAnimationFrame(raf);
				raf = requestAnimationFrame(render);
			});
			ro.observe(scroll);
		}
		// 保险：窗口尺寸变化也重渲（部分环境 ResizeObserver 不触发）
		const onResize = () => {
			if (raf) cancelAnimationFrame(raf);
			raf = requestAnimationFrame(render);
		};
		window.addEventListener("resize", onResize);
		// 注册清理函数，视图 onClose 时解绑，避免监听器泄漏
		this.viewCleanups.push(() => {
			ro?.disconnect();
			window.removeEventListener("resize", onResize);
		});
		// 首帧渲染：等布局稳定后测真实行高，确保初始偏移准确（防顶部行错位/空白）。
		// 2026-12-19：整页重建后恢复内部滚动位置（spacer 高度要先由首帧 render 写出来，
		// 所以恢复放在首帧之后、再触发一次 render 重算可视窗口）。
		const restoreScroll = this.pendingVirtualScrollTop;
		this.pendingVirtualScrollTop = 0;
		requestAnimationFrame(() => {
			render();
			if (restoreScroll > 0 && scroll.isConnected) {
				scroll.scrollTop = restoreScroll;
				requestAnimationFrame(render);
			}
		});
	}

	/** 收集树中所有文件夹路径（用于「折叠全部」）。 */
	private collectFolders(node: TreeNode, acc: string[]): void {
		for (const child of node.children.values()) {
			if (!child.file) {
				acc.push(child.path);
				this.collectFolders(child, acc);
			}
		}
	}

	/** 追加第三行：毛增加 / 毛减少字数（增绿、减红，靠 +/- 号区分方向，不写「增/减」汉字）。
	 *  优化：任一项为 0 时直接省略该项（如增 100、减 0 → 只显示「+100字」）。 */
	/**
	 * 本范围概览条（2026-12-18）。
	 *
	 * 口径：文件数按**去重路径**算（同一天里一个文件的多条记录算一次），
	 * 净字数用各条 `netWords` 累加，增删行数用 `addedLines` / `removedLines`。
	 * 按日模式前缀「当天」，按月模式前缀「本月」，避免"这个数到底是哪段"含混。
	 */
	private buildScopeSummary(
		changes: FileChange[],
		dayFilter?: string,
		onOpenLog?: () => void,
	): HTMLElement {
		const bar = document.createElement("div");
		bar.className = "vc-scope-sum";
		// 整条可点（读数字的人下一步往往想看"哪天动的"）：点了开本范围的每日变动日志。
		// 用 role=button + tabindex 而不是真 <button>，因为里面是几颗 span 的排版组。
		if (onOpenLog) {
			bar.setAttribute("role", "button");
			bar.tabIndex = 0;
			bar.setAttribute("aria-label", "打开本范围的每日变动日志");
			bar.title = "查看每日变动日志";
			bar.addClass("is-clickable");
			bar.addEventListener("click", onOpenLog);
			bar.addEventListener("keydown", (ev: KeyboardEvent) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					onOpenLog();
				}
			});
		}
		const scope = dayFilter ? "当天" : "本月";

		const paths = new Set(changes.map((c) => c.path));
		let net = 0;
		let added = 0;
		let removed = 0;
		for (const c of changes) {
			net += c.netWords ?? 0;
			added += c.addedLines ?? 0;
			removed += c.removedLines ?? 0;
		}

		const seg = (label: string, value: string, cls?: string): void => {
			const cell = bar.createSpan({ cls: "vc-scope-sum-cell" });
			cell.createSpan({ cls: "vc-scope-sum-k", text: label });
			cell.createSpan({ cls: "wb-num " + (cls ?? ""), text: value });
		};
		const unit = (text: string): void => {
			bar.createSpan({ cls: "vc-scope-sum-unit wb-num-unit", text });
		};
		seg(scope + "变动 ", fmtCount(paths.size));
		unit("个文件");
		seg(" · 净 ", (net >= 0 ? "+" : "") + fmtCount(net), net >= 0 ? "vc-wd-plus" : "vc-wd-minus");
		unit("字");
		seg(" · 增删 ", fmtCount(added) + " / " + fmtCount(removed));
		unit("行");
		return bar;
	}

	/**
	 * 树内键盘导航（2026-12-18）。
	 *
	 * 这个视图是个"浏览器"，但原来只能鼠标点：翻文件、展开文件夹、看历史全要点。
	 * 现在按 WAI-ARIA tree 的常见键位补齐，且**复用行自身的 click**（Enter = 点一下），
	 * 不另写一套开关逻辑 —— 折叠状态、打开文件、历史弹窗都只有一处实现。
	 *
	 * ↑↓ 上下行 · Home/End 首尾 · Enter 打开/折叠 · ←→ 折叠/展开文件夹 · H 看版本历史
	 *
	 * 事件委托挂在容器上：虚拟滚动每次滚动都会挂卸行，逐行绑监听会丢。
	 */
	private attachTreeKeyboard(body: HTMLElement): void {
		const rowsOf = (): HTMLElement[] =>
			Array.from(body.querySelectorAll<HTMLElement>(".vc-tree-row"));
		const focusAt = (idx: number): void => {
			const rows = rowsOf();
			if (rows.length === 0) return;
			const clamped = Math.min(Math.max(idx, 0), rows.length - 1);
			const row = rows[clamped];
			const path = row.dataset.path;
			row.focus({ preventScroll: true });
			row.scrollIntoView({ block: "nearest" });
			// 虚拟滚动下 scrollIntoView 会触发重挂行 → 焦点随旧节点一起没了。
			// 下一帧按 path 找回来（找不到就算了，说明已滚出窗口）。
			if (path) {
				requestAnimationFrame(() => {
					const again = rowsOf().find((r) => r.dataset.path === path);
					if (again && document.activeElement !== again) again.focus({ preventScroll: true });
				});
			}
		};
		body.addEventListener("keydown", (ev: KeyboardEvent) => {
			const el = ev.target as HTMLElement | null;
			const row = el?.closest<HTMLElement>(".vc-tree-row");
			// 2026-12-19：下钻后返回上一级补键盘入口（行聚焦时 ← / Backspace / Alt+← 都能退回）。
			const typing =
				!!el &&
				(el.tagName === "INPUT" ||
					el.tagName === "TEXTAREA" ||
					el.isContentEditable === true);
			if (
				this.enterModel &&
				this.drillPath.length > 0 &&
				!typing &&
				(ev.key === "Backspace" || (ev.altKey && ev.key === "ArrowLeft"))
			) {
				ev.preventDefault();
				this.leaveFolderToParent();
				return;
			}
			if (!row) return;
			const rows = rowsOf();
			const at = rows.indexOf(row);
			const isFolder = row.dataset.kind === "folder";
			const collapsedNow = isFolder && !!row.querySelector(".vc-tree-folder-collapsed");
			switch (ev.key) {
				case "ArrowDown":
					ev.preventDefault();
					focusAt(at + 1);
					break;
				case "ArrowUp":
					ev.preventDefault();
					focusAt(at - 1);
					break;
				case "Home":
					ev.preventDefault();
					focusAt(0);
					break;
				case "End":
					ev.preventDefault();
					focusAt(rows.length - 1);
					break;
				case "Enter":
				case " ":
					ev.preventDefault();
					row.click();
					break;
				case "ArrowRight":
					// 进入模型：→ = 进入文件夹（与单击一致）。
					// 嵌套模式：只展开不折叠——已展开时按 → 不做事，避免"按错了把内容收起来"
					if (isFolder && this.enterModel) {
						ev.preventDefault();
						row.click();
					} else if (isFolder && collapsedNow) {
						ev.preventDefault();
						row.click();
					}
					break;
				case "ArrowLeft":
					// 进入模型：← = 返回上一级（面包屑后退），不再有「折叠」这层含义。
					if (this.enterModel) {
						if (this.drillPath.length > 0) {
							ev.preventDefault();
							// 焦点留给「刚离开的这一层」：回到上层后光标落在刚才那个文件夹行上
							this.leaveFolderToParent();
						}
					} else if (isFolder && !collapsedNow) {
						ev.preventDefault();
						row.click();
					}
					break;
				case "h":
				case "H": {
					if (isFolder) break;
					const hist = row.querySelector<HTMLElement>(".vc-tree-hist-btn");
					if (hist) {
						ev.preventDefault();
						hist.click();
					}
					break;
				}
				default:
					break;
			}
		});
		body.title = this.enterModel
			? "↑↓ 移动 · Enter / → 进入 · ← 返回上一级 · H 版本历史"
			: "↑↓ 移动 · Enter 打开/折叠 · ←→ 折叠展开 · H 版本历史";
	}

	/** 行内增删（+A字 · -B字），零项省略。取代原来的 appendDeltaRow 第三行。 */
	private appendDeltaInline(parent: HTMLElement, added: number, reduced: number): void {
		if (added <= 0 && reduced <= 0) return;
		const delta = parent.createSpan({ cls: "vc-tree-delta-inline" });
		delta.createSpan({ cls: "vc-tree-delta-sep", text: " · " });
		if (added > 0) {
			delta.createSpan({ cls: "vc-wd-plus", text: "+" });
			delta.createSpan({ cls: "wb-num vc-wd-plus", text: fmtCount(added) });
			delta.createSpan({ cls: "vc-wd-plus", text: "字" });
		}
		if (added > 0 && reduced > 0) {
			delta.createSpan({ cls: "vc-tree-delta-sep", text: " · " });
		}
		if (reduced > 0) {
			delta.createSpan({ cls: "vc-wd-minus", text: "-" });
			delta.createSpan({ cls: "wb-num vc-wd-minus", text: fmtCount(reduced) });
			delta.createSpan({ cls: "vc-wd-minus", text: "字" });
		}
	}

	private openFileOrHistory(path: string): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			void this.app.workspace.getLeaf(false).openFile(file);
		} else {
			new FileHistoryModal(this.app, this.src!, path, this.plugin.store).open();
		}
	}
}
