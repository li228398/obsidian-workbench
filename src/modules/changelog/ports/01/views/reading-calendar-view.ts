// 读书日历视图（左侧栏 ItemView）· 2026-12-22 重做（豆包工作）
//
// 信息架构收敛为三块，自上而下：
//   ① 头部卡：月份 + 全库完成/在读/逾期摘要；展开后是「口径/筛选下拉 + 阅读概况一行」，可整块收起
//   ② 月历卡：紧凑周行网格（借鉴「时间跨度大纲」：周号列可点选整周、格高 28–32px），可收成单周或整块隐藏
//   ③ 阅读记录卡：单日/本周范围 + 时间线列表，占满剩余高度
//
// 说明：原「阅读明细 · 人工计时」模块已随本次重做整体下线（不再保留开始/暂停/停止计时卡与每秒 tick）；
// 阅读时长统一来自 reading-session 自动会话统计。

import { ItemView, WorkspaceLeaf, setIcon, TFile, Notice, Menu } from "obsidian";
import type VaultChangelog from "../main";
import {
	getReadingStatus,
	setReadingStatus,
	getReadingDates,
	getAddedAt,
	getNoteWordCount,
	isOverdue,
	READING_ADDED_FIELD,
	READING_PLAN_FIELD,
	READING_PRIORITY_FIELD,
} from "../reading-status";
import { buildCard } from "../ui/components";
import { buildHeaderCard, type ViewHeaderButtonSpec } from "../ui/header-card";
import { formatWordCount } from "../utils/format";
import { getReadingSessionService, fmtDuration, type NoteReadingStats } from "../core/reading-session";
import { swallow } from "../core/swallow";

const BOOKSHELF_VIEW_TYPE = "vault-changelog-bookshelf";

export const READING_CALENDAR_VIEW_TYPE = "vault-changelog-reading-calendar";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

/** ISO 8601 周号（周一为一周起点，含 1 月 4 日的那周为第 1 周）。 */
function isoWeekNumber(date: Date): number {
	const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
	const dayNum = d.getUTCDay() || 7;
	d.setUTCDate(d.getUTCDate() + 4 - dayNum);
	const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
	return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Filter = "all" | "reading" | "overdue" | "done";
type Anchor = "added" | "done" | "plan";

interface CalItem {
	file: TFile;
	status: "未读" | "在读" | "已读";
	addedAt: string;
	dateKey: string;
	timeKey: string;
	plan?: string;
	done?: string;
	words: number;
	progress: number;
	hasTime: boolean;
	viaDone: boolean;
	overdue: boolean;
	priority?: string;
}

function parseAdded(s: string): { date: string; time: string } | null {
	const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(s);
	if (!m) return null;
	return { date: m[1], time: m[2] };
}

function pad2(n: number): string {
	return n < 10 ? "0" + n : String(n);
}

function todayDateKey(): string {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dateKeyOf(d: Date): string {
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 按「日期+时分」降序排序（最新在最上）。纯函数，便于测试。 */
export function sortByTimeDesc(items: CalItem[]): CalItem[] {
	return items.slice().sort((a, b) =>
		a.dateKey + a.timeKey < b.dateKey + b.timeKey ? 1 : -1,
	);
}

/** 跨日逾期列表：按逾期天数降序（最久未还的排最前）。纯函数，便于测试。 */
export function sortOverdueDesc(items: CalItem[], daysFromToday: (d: string) => number): CalItem[] {
	return items.slice().sort((a, b) => daysFromToday(b.plan ?? "") - daysFromToday(a.plan ?? ""));
}

/** 归集某天单元格的展示元数据（是否有书、逾期数）。纯函数，便于测试。 */
export function aggregateDay(items: CalItem[]): { hasItems: boolean; overdue: number } {
	if (items.length === 0) return { hasItems: false, overdue: 0 };
	return { hasItems: true, overdue: items.filter((it) => it.overdue).length };
}

/** 完成度 → 5 档填充（≤60→50，61–70→60 … ≥100→100）。 */
function snapReadingLevel(pct: number): number {
	if (pct <= 0) return 0;
	if (pct >= 100) return 100;
	return Math.min(90, Math.max(50, Math.ceil(pct / 10) * 10 - 10));
}

export class ReadingCalendarView extends ItemView {
	private plugin: VaultChangelog;
	private year: number;
	private month: number;
	private selectedDate: string;
	private filter: Filter = "all";
	private anchor: Anchor = "added";
	private weekScope = false;
	private items: CalItem[] = [];
	private sessionStats: Record<string, NoteReadingStats> = {};
	private closed = false;
	private loadError: string | null = null;
	private headerCollapsed = false;
	/** 列表聚焦（2026-12-22）：一次收起头部卡 + 日历 + 非列表区；恢复时还原原来的收起/日历状态。 */
	private listFocus = false;
	private calendarMode: "month" | "week" | "hidden" = "month";
	private didInitialFocus = false;

	constructor(leaf: WorkspaceLeaf, plugin: VaultChangelog) {
		super(leaf);
		this.plugin = plugin;
		const now = new Date();
		this.year = now.getFullYear();
		this.month = now.getMonth() + 1;
		this.selectedDate = todayDateKey();
		this.containerEl.addClass("vc-reading-calendar");
	}

	getViewType(): string {
		return READING_CALENDAR_VIEW_TYPE;
	}
	getDisplayText(): string {
		return "读书日历";
	}
	getIcon(): string {
		return "book-clock";
	}

	async onOpen(): Promise<void> {
		this.closed = false;
		this.loadError = null;
		const rc = (this.plugin as unknown as {
			settings?: { readingCalendar?: Record<string, unknown> };
		})?.settings?.readingCalendar;
		if (rc) {
			this.headerCollapsed = rc.headerCollapsed === true;
			const mode = rc.calendarMode;
			if (mode === "month" || mode === "week" || mode === "hidden") {
				this.calendarMode = mode;
			} else {
				// 旧字段迁移：旧版 calendarHidden / calendarCollapsed 可能残留隐藏态，
				// 统一让重做后的视图首次进入先看到完整月历（用户 2026-12-22 反馈“没有日历”）。
				this.calendarMode = rc.calendarCollapsed === true ? "week" : "month";
			}
		}
		this.registerEvent(
			this.app.workspace.on("vc:note-props-changed" as unknown as never, () => void this.reload()),
		);
		await this.reload();
	}

	private persistCollapse(): void {
		try {
			const holder = this.plugin as unknown as {
				settings?: { readingCalendar?: Record<string, unknown> };
				saveSettings?: () => Promise<void> | void;
			};
			if (!holder?.settings) return;
			holder.settings.readingCalendar = {
				headerCollapsed: this.headerCollapsed,
				calendarMode: this.calendarMode,
			};
			void holder.saveSettings?.();
		} catch (e) {
			swallow("views/reading-calendar-view:silent", e);
		}
	}

	async onClose(): Promise<void> {
		this.closed = true;
	}

	private async reload(): Promise<void> {
		if (this.closed) return;
		this.loadError = null;
		try {
			await this.loadAll();
		} catch (e) {
			this.loadError = e instanceof Error ? e.message : String(e);
			console.error("[读书日历] 加载失败：", e);
		}
		try {
			this.sessionStats = (await getReadingSessionService()?.getAllNoteStats()) ?? {};
		} catch {
			this.sessionStats = {};
		}
		if (!this.didInitialFocus) {
			this.didInitialFocus = true;
			this.gotoDate(this.pickFocusDate());
		}
		void this.doRender();
	}

	public focusDate(dateKey: string): void {
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
		if (!m) return;
		this.year = Number(m[1]);
		this.month = Number(m[2]);
		this.selectedDate = dateKey;
		this.weekScope = false;
		void this.doRender();
	}

	private gotoDate(dateKey: string): void {
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
		if (!m) return;
		this.year = Number(m[1]);
		this.month = Number(m[2]);
		this.selectedDate = dateKey;
	}

	private anchorDateOf(it: CalItem): string | null {
		if (this.anchor === "done") {
			return it.done && DATE_RE.test(it.done) ? it.done : null;
		}
		if (this.anchor === "plan") {
			return it.plan && DATE_RE.test(it.plan) ? it.plan : null;
		}
		return it.dateKey;
	}

	private buildAnchorIndex(): Map<string, CalItem[]> {
		const idx = new Map<string, CalItem[]>();
		for (const it of this.items) {
			const k = this.anchorDateOf(it);
			if (!k) continue;
			const arr = idx.get(k);
			if (arr) arr.push(it);
			else idx.set(k, [it]);
		}
		return idx;
	}

	private latestAnchorDate(): string | null {
		let best: string | null = null;
		for (const it of this.items) {
			const k = this.anchorDateOf(it);
			if (k && (!best || k > best)) best = k;
		}
		return best;
	}

	private pickFocusDate(): string {
		const today = todayDateKey();
		if ((this.buildAnchorIndex().get(today)?.length ?? 0) > 0) return today;
		return this.latestAnchorDate() ?? today;
	}

	private cellTitleParts(dayItems: CalItem[]): string[] {
		const parts: string[] = [];
		const overdueCount = dayItems.filter((it) => it.overdue).length;
		const cDone = dayItems.filter((it) => it.status === "已读").length;
		const cTotal = cDone + dayItems.filter((it) => it.status === "在读").length;
		if (cTotal > 0) parts.push(`完成度 ${Math.round((cDone / cTotal) * 100)}%`);
		if (this.anchor === "done") {
			parts.push(`完成 ${dayItems.length} 本`);
		} else if (this.anchor === "plan") {
			parts.push(`到期 ${dayItems.length} 本`);
			if (overdueCount > 0) parts.push(`${overdueCount} 本逾期`);
		} else {
			const doneViaCount = dayItems.filter((it) => it.viaDone).length;
			const addedCount = dayItems.length - doneViaCount;
			if (addedCount > 0) parts.push(`添加 ${addedCount} 本`);
			if (doneViaCount > 0) parts.push(`完成 ${doneViaCount} 本`);
			if (overdueCount > 0) parts.push(`${overdueCount} 本逾期`);
		}
		return parts;
	}

	private progressFromMark(text: string): number {
		let bestLine = -1;
		let bestPct = -1;
		const re = /📖\s*阅读到[:：]\s*(\d+)\s*[（(]\s*(\d+)%\s*[）)]/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(text)) !== null) {
			const line = parseInt(m[1], 10);
			const pct = parseInt(m[2], 10);
			if (line > bestLine) {
				bestLine = line;
				bestPct = pct;
			}
		}
		return bestPct;
	}

	private async loadAll(): Promise<void> {
		const files = this.app.vault.getMarkdownFiles();
		const out: CalItem[] = [];
		for (const file of files) {
			const status = getReadingStatus(this.app, file);
			if (status === "未读") continue;
			const cache = this.app.metadataCache.getFileCache(file);
			const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
			const addedAt = getAddedAt(fm);
			const parsed = parseAdded(addedAt);
			const dates = getReadingDates(fm);
			const rawAdded = fm[READING_ADDED_FIELD];
			const hasTime =
				typeof rawAdded === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(rawAdded.trim());
			let viaDone = false;
			let dateKey = "";
			let timeKey = "";
			let addedAtStr = "";
			if (parsed) {
				dateKey = parsed.date;
				timeKey = parsed.time;
				addedAtStr = addedAt;
			} else if (
				status === "已读" &&
				typeof dates.done === "string" &&
				/^\d{4}-\d{2}-\d{2}$/.test(dates.done)
			) {
				viaDone = true;
				dateKey = dates.done;
				timeKey = "00:00";
				addedAtStr = `${dates.done} 00:00`;
			} else {
				continue;
			}
			let progress = -1;
			try {
				const text = await this.app.vault.cachedRead(file);
				progress = this.progressFromMark(text);
			} catch {
				progress = -1;
			}
			if (progress < 0) {
				const progRaw = fm["阅读进度"];
				if (typeof progRaw === "number") progress = Math.max(0, Math.min(100, progRaw));
				else if (typeof progRaw === "string" && /^\d+(\.?\d*)%?$/.test(progRaw.trim())) {
					progress = Math.max(0, Math.min(100, parseFloat(progRaw)));
				} else {
					progress = 0;
				}
			}
			const overdue = status === "在读" && isOverdue(dates.plan);
			out.push({
				file,
				status,
				hasTime,
				viaDone,
				addedAt: addedAtStr,
				dateKey,
				timeKey,
				plan: dates.plan,
				done: dates.done,
				words: getNoteWordCount(this.app, file),
				progress,
				overdue,
				priority:
					fm[READING_PRIORITY_FIELD] === "优先" || fm[READING_PRIORITY_FIELD] === "普通"
						? (fm[READING_PRIORITY_FIELD] as string)
						: undefined,
			});
		}
		this.items = out;
	}

	private async doRender(): Promise<void> {
		if (this.closed) return;
		const root = this.contentEl;
		root.empty();
		root.addClass("vc-rc-root");

		if (this.loadError) {
			this.renderErrorCard(root, this.loadError);
			return;
		}
		root.toggleClass("is-list-focus", this.listFocus);
		if (!this.listFocus) this.renderHeader(root);
		if (this.items.length === 0) this.renderEmptyGuide(root);
		if (!this.listFocus && this.calendarMode !== "hidden") this.renderCalendar(root);
		if (this.items.length > 0 || this.listFocus) this.renderListFocusBar(root);
		this.renderList(root);
	}

	/** 列表区上沿常驻的聚焦开关：进入后只留列表，恢复时原位一键展开。 */
	private renderListFocusBar(root: HTMLElement): void {
		const bar = root.createDiv({ cls: "vc-rc-listbar" });
		const label = bar.createDiv({ cls: "vc-rc-listbar-label" });
		const ico = label.createSpan({ cls: "vc-rc-listbar-ico" });
		setIcon(ico, "list");
		label.createSpan({ text: "阅读记录列表" });
		if (this.listFocus) label.createSpan({ cls: "vc-rc-listbar-state", text: "已聚焦 · 头部与日历已收起" });
		const btn = bar.createEl("button", {
			cls: "vc-rc-focus-btn",
			attr: {
				type: "button",
				"aria-expanded": String(!this.listFocus),
				title: this.listFocus ? "展开头部卡与日历" : "只看列表：一次收起头部卡与日历",
			},
		});
		const bIco = btn.createSpan({ cls: "vc-rc-focus-ico" });
		setIcon(bIco, this.listFocus ? "chevron-up" : "chevron-down");
		btn.createSpan({ text: this.listFocus ? "展开非列表区" : "聚焦列表" });
		btn.addEventListener("click", () => {
			this.listFocus = !this.listFocus;
			void this.doRender();
		});
	}

	private renderErrorCard(root: HTMLElement, msg: string): void {
		const content = document.createElement("div");
		content.addClass("vc-rc-statecard");
		content.createDiv({ cls: "vc-rc-state-msg", text: "渲染时发生错误，已拦截以免整视图空白。错误信息：" + msg });
		content.createDiv({
			cls: "vc-rc-state-hint",
			text: "可在命令面板执行「工作台：打开错误与运行日志」查看完整堆栈。",
		});
		root.appendChild(buildCard({ icon: "alert-triangle", title: "读书日历加载失败", content }));
	}

	private renderEmptyGuide(root: HTMLElement): void {
		const content = document.createElement("div");
		content.addClass("vc-rc-statecard");
		content.createDiv({
			cls: "vc-rc-state-msg",
			text: "读书日历按「添加时间 / 已读日期」展示处于「在读 / 已读」的笔记。当前库还没有符合条件的笔记，请先在仓库书架里借阅或标记读过。",
		});
		const btn = content.createEl("button", { cls: "vc-rc-linkbtn", text: "打开仓库书架", attr: { type: "button" } });
		btn.addEventListener("click", () => {
			void this.plugin.activateView(BOOKSHELF_VIEW_TYPE).catch(() => {});
		});
		root.appendChild(buildCard({ icon: "info", title: "还没有可显示的读书记录", content }));
	}

	/** 头部卡：摘要 + 可收起 body（口径/筛选下拉 + 阅读概况一行）。 */
	private renderHeader(root: HTMLElement): void {
		const mDone = this.items.filter((it) => it.status === "已读").length;
		const mReading = this.items.filter((it) => it.status === "在读").length;
		const mOverdue = this.items.filter((it) => it.overdue).length;
		const buttons: ViewHeaderButtonSpec[] = [];
		if (this.calendarMode === "hidden") {
			buttons.push({
				icon: "calendar",
				label: "展开日历",
				title: "把紧凑月历放回来",
				onClick: () => {
					this.calendarMode = "month";
					this.persistCollapse();
					void this.doRender();
				},
			});
		}
		const header = buildHeaderCard(root, {
			cls: "vc-rc-headcard",
			icon: "book-open",
			title: "读书日历",
			summary: {
				text: `${this.year}年${this.month}月 · 完成 ${mDone} · 在读 ${mReading} · 逾期 ${mOverdue}`,
				short: `完${mDone} · 读${mReading} · 逾${mOverdue}`,
				title: "完成 / 在读 / 逾期 均为全库总账，不随浏览月份变化",
			},
			buttons,
			collapsed: this.headerCollapsed,
			onToggleCollapsed: (collapsed: boolean) => {
				this.headerCollapsed = collapsed;
				this.persistCollapse();
				void this.doRender();
			},
			bodyCls: "vc-rc-headbody",
			buildBody: (body: HTMLElement) => {
				this.renderHeaderBody(body);
			},
		});
		// 与列表卡「收起上方」区分：这里明确写「收起头部 / 展开头部」
		const toggleLabel = header.head.querySelector(".vc-hcard-toggle-label");
		if (toggleLabel) toggleLabel.textContent = this.headerCollapsed ? "展开头部" : "收起头部";
		const toggleBtn = header.head.querySelector<HTMLButtonElement>(".vc-hcard-toggle");
		if (toggleBtn) {
			toggleBtn.title = this.headerCollapsed
				? "展开头部卡片的筛选与概况（日历不受影响）"
				: "只收起头部卡片的筛选与概况（日历保持显示）";
		}
	}

	private renderHeaderBody(body: HTMLElement): void {
		const controls = body.createDiv({ cls: "vc-rc-controls" });

		const anchorSel = controls.createEl("select", {
			cls: "vc-rc-select",
			attr: { "aria-label": "日历日期口径", title: "月历按哪套日期排布" },
		});
		const anchorDefs: [Anchor, string][] = [
			["added", "按借阅日"],
			["done", "按完成日"],
			["plan", "按到期日"],
		];
		for (const [key, label] of anchorDefs) {
			const opt = anchorSel.createEl("option", { text: label, value: key });
			opt.selected = this.anchor === key;
		}
		anchorSel.addEventListener("change", () => {
			this.anchor = anchorSel.value as Anchor;
			if ((this.buildAnchorIndex().get(this.selectedDate)?.length ?? 0) === 0) {
				this.gotoDate(this.pickFocusDate());
			}
			void this.doRender();
		});

		const filterSel = controls.createEl("select", {
			cls: "vc-rc-select",
			attr: { "aria-label": "阅读记录筛选", title: "选择要查看的记录范围" },
		});
		const filterDefs: [Filter, string][] = [
			["all", "选中日 / 周"],
			["reading", "在读（全库）"],
			["done", "已完成（全库）"],
			["overdue", "逾期（全库）"],
		];
		for (const [key, label] of filterDefs) {
			const opt = filterSel.createEl("option", { text: label, value: key });
			opt.selected = this.filter === key;
		}
		filterSel.addEventListener("change", () => {
			this.filter = filterSel.value as Filter;
			void this.doRender();
		});

		// 阅读概况（自动会话统计，一行；不再有独立计时卡）
		let totalSecs = 0;
		let totalSessions = 0;
		let covered = 0;
		for (const st of Object.values(this.sessionStats ?? {})) {
			if (!st || st.secs <= 0) continue;
			totalSecs += st.secs;
			totalSessions += st.sessions;
			covered++;
		}
		const overview = body.createDiv({ cls: "vc-rc-overview" });
		if (covered === 0) {
			overview.setText("暂无阅读会话记录（可在设置 → 书架与阅读里开启自动采集）");
		} else {
			overview.setText(`阅读累计 ${fmtDuration(totalSecs)} · ${totalSessions} 次 · 覆盖 ${covered} 篇`);
		}
	}

	/** 紧凑月历：周行网格 + 左侧 ISO 周号按钮（点周号选中整周，联动下方列表切到本周）。 */
	private renderCalendar(root: HTMLElement): void {
		const content = document.createElement("div");
		content.addClass("vc-rc-calcontent");
		const activeDays = new Set<string>();
		for (const it of this.items) {
			const k = this.anchorDateOf(it);
			if (k && k.startsWith(`${this.year}-${pad2(this.month)}-`)) activeDays.add(k);
		}

		const mkBtn = (icon: string, label: string, onClick: () => void): HTMLButtonElement => {
			const b = document.createElement("button");
			b.type = "button";
			b.className = "vc-rc-ibtn";
			b.setAttribute("aria-label", label);
			b.title = label;
			setIcon(b, icon);
			b.addEventListener("click", onClick);
			return b;
		};
		const actions = [
			mkBtn(this.calendarMode === "week" ? "maximize-2" : "minimize-2",
				this.calendarMode === "week" ? "展开整月" : "只留选中周",
				() => {
					this.calendarMode = this.calendarMode === "week" ? "month" : "week";
					this.persistCollapse();
					void this.doRender();
				}),
			mkBtn("chevron-left", "上个月", () => this.shiftMonth(-1)),
			mkBtn("crosshair", "回到今天", () => {
				const now = new Date();
				this.year = now.getFullYear();
				this.month = now.getMonth() + 1;
				this.selectedDate = todayDateKey();
				this.weekScope = false;
				void this.doRender();
			}),
			mkBtn("chevron-right", "下个月", () => this.shiftMonth(1)),
			mkBtn("chevron-up", "收起上方（隐藏月历）", () => {
				this.calendarMode = "hidden";
				this.persistCollapse();
				void this.doRender();
			}),
		];

		const grid = content.createDiv({ cls: "vc-rc-grid" });
		const byDate = this.buildAnchorIndex();
		const headRow = grid.createDiv({ cls: "vc-rc-weekrow is-head" });
		headRow.createDiv({ cls: "vc-rc-wn vc-rc-wn-head", text: "W" });
		for (const w of WEEKDAYS) headRow.createDiv({ cls: "vc-rc-wd", text: w });

		const first = new Date(this.year, this.month - 1, 1);
		const offset = (first.getDay() + 6) % 7;
		const daysInMonth = new Date(this.year, this.month, 0).getDate();
		const monthPrefix = `${this.year}-${pad2(this.month)}-`;
		const selectedKeys = this.weekKeysOf(this.selectedDate);
		const selectedKeySet = new Set(selectedKeys);

		const renderWeek = (rowStartDay: number): void => {
			const rowBase = new Date(this.year, this.month - 1, rowStartDay);
			const keys = this.weekKeysOf(dateKeyOf(rowBase));
			const row = grid.createDiv({ cls: "vc-rc-weekrow" });
			const isSelWeek = keys.some((k) => selectedKeySet.has(k));
			if (isSelWeek) row.addClass("is-selected-week");

			const wn = row.createDiv({ cls: "vc-rc-wn", text: String(isoWeekNumber(rowBase)) });
			wn.setAttribute("role", "button");
			wn.tabIndex = 0;
			wn.setAttribute("aria-label", `第 ${isoWeekNumber(rowBase)} 周`);
			wn.title = `第 ${isoWeekNumber(rowBase)} 周（周一→周日）· 点击查看整周`;
			const pickWeek = (): void => {
				const sameWeek = this.weekScope && keys.some((k) => k === this.selectedDate);
				if (sameWeek) {
					this.weekScope = false;
				} else {
					const inMonth = keys.filter((k) => k.startsWith(monthPrefix));
					const today = todayDateKey();
					const pick =
						keys.includes(today)
							? today
							: inMonth.find((k) => (byDate.get(k)?.length ?? 0) > 0) ?? inMonth[0] ?? keys[0];
					this.selectedDate = pick;
					this.year = Number(pick.slice(0, 4));
					this.month = Number(pick.slice(5, 7));
					this.weekScope = true;
				}
				void this.doRender();
			};
			wn.addEventListener("click", pickWeek);
			wn.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					pickWeek();
				}
			});

			for (let c = 0; c < 7; c++) {
				const dn = rowStartDay + c;
				if (dn < 1 || dn > daysInMonth) {
					row.createDiv({ cls: "vc-rc-cell is-empty" });
					continue;
				}
				const dayKey = `${monthPrefix}${pad2(dn)}`;
				this.renderCell(row, dn, dayKey, byDate.get(dayKey) ?? []);
			}
		};

		if (this.calendarMode === "week") {
			// 只保留选中日所在的一整周（跨月也补全 7 天，按当月日序相对计算避免跨月错位）
			const selDn = Number(this.selectedDate.slice(8, 10));
			const selOffset = (new Date(this.year, this.month - 1, selDn).getDay() + 6) % 7;
			renderWeek(selDn - selOffset);
		} else {
			const rows = Math.ceil((offset + daysInMonth) / 7);
			for (let r = 0; r < rows; r++) renderWeek(1 - offset + r * 7);
		}

		// 注意：必须先填好 content 再交给 buildCard —— buildCard 用 childElementCount 判断是否空态，
		// 传空节点会被替换成「暂无数据」且原节点不再挂进 DOM（2026-12-22 真机半成品根因）。
		const card = buildCard({
			icon: "calendar",
			title: `${this.year}年${this.month}月`,
			sub: activeDays.size > 0 ? `本月 ${activeDays.size} 天有记录` : "本月暂无记录",
			content,
			actions,
			cls: "vc-rc-cal-card",
		});
		root.appendChild(card);
	}

	private renderCell(row: HTMLElement, d: number, dayKey: string, dayItems: CalItem[]): void {
		const cell = row.createDiv({ cls: "vc-rc-cell" });
		const isToday = dayKey === todayDateKey();
		const isSelected = dayKey === this.selectedDate;
		const overdueCount = dayItems.filter((it) => it.overdue).length;
		cell.toggleClass("is-today", isToday);
		cell.toggleClass("is-selected", isSelected);
		cell.toggleClass("has-items", dayItems.length > 0);
		if (overdueCount > 0) cell.addClass("is-overdue");
		if (dayItems.length > 0) {
			cell.setAttribute("title", this.cellTitleParts(dayItems).join(" · ") || "有记录");
		}
		cell.setAttribute("role", "gridcell");
		cell.setAttribute("aria-selected", isSelected ? "true" : "false");
		cell.tabIndex = 0;

		const doneItems = dayItems.filter((it) => it.status === "已读");
		const readingItems = dayItems.filter((it) => it.status === "在读");
		const total = doneItems.length + readingItems.length;
		const fillLevel = snapReadingLevel(total > 0 ? Math.round((doneItems.length / total) * 100) : 0);

		cell.createSpan({ cls: "vc-rc-num", text: String(d) });
		// 与旧版一致：按「完成度」从底向上填满整格 —— 全部已读 100% 满格，一半已读约半格
		if (fillLevel > 0) {
			const fill = cell.createSpan({ cls: "vc-rc-fill" + (fillLevel >= 100 ? " is-full" : "") });
			fill.style.setProperty("--rc-fill-h", `${fillLevel}%`);
		}
		if (readingItems.length > 0) {
			cell.createSpan({ cls: "vc-rc-count", text: String(readingItems.length) });
		}
		if (total > 0 && doneItems.length === total) {
			const mark = cell.createSpan({ cls: "vc-rc-done-mark" });
			setIcon(mark, "check");
		}
		if (overdueCount > 0) {
			const omark = cell.createSpan({ cls: "vc-rc-overdue-mark" });
			setIcon(omark, "alert-triangle");
			omark.setAttribute("aria-label", `${overdueCount} 本逾期`);
		}

		const pick = (): void => {
			this.selectedDate = dayKey;
			this.weekScope = false;
			void this.doRender();
		};
		cell.addEventListener("click", pick);
		cell.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				pick();
			}
		});
	}

	private shiftMonth(delta: number): void {
		this.month += delta;
		while (this.month < 1) {
			this.month += 12;
			this.year -= 1;
		}
		while (this.month > 12) {
			this.month -= 12;
			this.year += 1;
		}
		void this.doRender();
	}

	/** 阅读记录卡：单日/本周范围 + 时间线列表，占满剩余高度。 */
	private renderList(root: HTMLElement): void {
		const byDate = this.buildAnchorIndex();
		const showScope = this.filter !== "overdue";
		const useWeek = this.weekScope && showScope;
		const weekKeys = this.weekKeysOf(this.selectedDate);
		const weekSet = new Set(weekKeys);

		let list: CalItem[];
		if (this.filter === "all") {
			list = useWeek
				? weekKeys.flatMap((k) => byDate.get(k) ?? [])
				: (byDate.get(this.selectedDate) ?? []);
		} else if (this.filter === "reading") {
			list = this.items.filter((it) => it.status === "在读");
		} else if (this.filter === "done") {
			list = this.items.filter((it) => it.status === "已读");
		} else {
			list = sortOverdueDesc(
				this.items.filter((it) => it.overdue),
				(d) => this.daysFromToday(d),
			);
		}
		if (useWeek && this.filter !== "all") {
			list = list.filter((it) => weekSet.has(this.anchorDateOf(it) ?? ""));
		}
		if (this.filter !== "overdue") list = sortByTimeDesc(list);

		const [y, m, d] = this.selectedDate.split("-").map(Number);
		const wdNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
		const wd = wdNames[new Date(y, m - 1, d).getDay()];
		const [, sm, sd] = weekKeys[0].split("-").map(Number);
		const [, em, ed] = weekKeys[6].split("-").map(Number);
		const rangeText = useWeek ? `${sm}月${sd}日–${em}月${ed}日` : `${m}月${d}日 ${wd}`;
		let subText: string;
		if (this.filter === "overdue") subText = `${list.length} 本逾期（全库）`;
		else if (this.filter === "reading") subText = `${list.length} 本在读（全库）`;
		else if (this.filter === "done") subText = `${list.length} 本已完成（全库）`;
		else subText = `${rangeText} · ${list.length} 条`;

		const body = document.createElement("div");
		body.addClass("vc-rc-listcontent");

		let bar: HTMLElement | null = null;
		if (showScope || this.calendarMode === "hidden" || this.filter === "overdue") {
			bar = body.createDiv({ cls: "vc-rc-listbar" });
		}
		if (showScope && bar) {
			bar.createSpan({ cls: "vc-rc-datepill", text: rangeText });
			const streak = this.currentStreak();
			if (streak >= 2) {
				const chip = bar.createSpan({
					cls: "vc-rc-streak",
					attr: { title: `按「${this.anchor === "done" ? "完成日" : this.anchor === "plan" ? "到期日" : "借阅日"}」口径，最近连续 ${streak} 天有记录` },
				});
				const ico = chip.createSpan({ cls: "vc-rc-streak-ico" });
				setIcon(ico, "flame");
				chip.createSpan({ text: `连续 ${streak} 天` });
			}
			const scope = bar.createDiv({ cls: "vc-rc-scope" });
			for (const [val, label, tip] of [
				[false, "单日", "只看选中的一天"],
				[true, "本周", "看选中日所在整周（周一→周日）"],
			] as [boolean, string, string][]) {
				const b = scope.createEl("button", {
					cls: "vc-rc-scope-btn" + (this.weekScope === val ? " is-active" : ""),
					text: label,
					attr: { type: "button", title: tip, "aria-pressed": this.weekScope === val ? "true" : "false" },
				});
				b.addEventListener("click", () => {
					if (this.weekScope === val) return;
					this.weekScope = val;
					void this.doRender();
				});
			}
		}
		// 逾期速查：一直在列表工具条可见，不用去头部下拉里找
		if (bar && this.filter !== "overdue") {
			const overdueAll = this.items.filter((it) => it.overdue);
			if (overdueAll.length > 0) {
				const maxDays = overdueAll.reduce((mx, it) => {
					const n = it.plan ? Math.max(0, this.daysFromToday(it.plan)) : 0;
					return Math.max(mx, n);
				}, 0);
				const chip = bar.createEl("button", {
					cls: "vc-rc-overduechip",
					attr: { type: "button", title: "查看全部逾期笔记（按逾期最久排序）" },
				});
				const ico = chip.createSpan({ cls: "vc-rc-overduechip-ico" });
				setIcon(ico, "alert-triangle");
				chip.createSpan({
					text: maxDays > 0 ? `逾期 ${overdueAll.length} · 最久 ${maxDays} 天` : `逾期 ${overdueAll.length}`,
				});
				chip.addEventListener("click", () => {
					this.filter = "overdue";
					void this.doRender();
				});
			}
		} else if (bar && this.filter === "overdue") {
			const back = bar.createEl("button", {
				cls: "vc-rc-backbtn",
				text: "返回单日 / 本周",
				attr: { type: "button", title: "回到按日期查看" },
			});
			back.addEventListener("click", () => {
				this.filter = "all";
				void this.doRender();
			});
		}

		if (list.length === 0) {
			const empty = body.createDiv({ cls: "vc-rc-empty" });
			const emptyIco = empty.createDiv({ cls: "vc-rc-empty-ico" });
			setIcon(emptyIco, this.filter === "overdue" ? "check-circle" : "book-open");
			empty.createDiv({
				text: this.filter === "overdue" ? "没有逾期笔记" : "这一天还没有记录",
			});
			if (this.filter !== "overdue") {
				const latest = this.latestAnchorDate();
				if (latest && latest !== this.selectedDate) {
					const jump = empty.createEl("button", {
						cls: "vc-rc-linkbtn",
						text: `跳到最近有记录的一天（${latest.slice(5)}）`,
						attr: { type: "button" },
					});
					jump.addEventListener("click", () => {
						this.weekScope = false;
						this.gotoDate(latest);
						void this.doRender();
					});
				}
			}
			this.mountListCard(root, body, subText);
			return;
		}

		const axis = body.createDiv({ cls: "vc-rc-axis" });
		const globalList = this.filter === "reading" || this.filter === "done" || this.filter === "overdue";
		if (globalList) {
			list = [...list].sort((a, b) =>
				(this.groupDateOf(b) ?? "").localeCompare(this.groupDateOf(a) ?? ""),
			);
		}
		let lastYear = "";
		let lastMonth = "";
		let lastDay = "";
		for (const it of list) {
			const dayKey = globalList ? (this.groupDateOf(it) ?? "") : (this.anchorDateOf(it) ?? "");
			if (globalList && dayKey) {
				const yy = dayKey.slice(0, 4);
				const mo = dayKey.slice(0, 7);
				if (yy !== lastYear) {
					this.renderYearHeader(axis, yy);
					lastYear = yy;
					lastMonth = "";
					lastDay = "";
				}
				if (mo !== lastMonth) {
					this.renderMonthHeader(axis, mo);
					lastMonth = mo;
					lastDay = "";
				}
				if (dayKey !== lastDay) {
					lastDay = dayKey;
					this.renderDayHeader(axis, dayKey, byDate.get(dayKey) ?? []);
				}
			} else if (useWeek && dayKey && dayKey !== lastDay) {
				lastDay = dayKey;
				this.renderDayHeader(axis, dayKey, byDate.get(dayKey) ?? []);
			}
			this.renderRow(axis, it);
		}
		this.mountListCard(root, body, subText);
	}

	private mountListCard(root: HTMLElement, body: HTMLElement, subText: string): void {
		// 「收起上方」= 头部卡片 + 月历一起收纳，只留阅读记录；与头部自己的「收起头部」明确分两档
		const allUpCollapsed = this.headerCollapsed && this.calendarMode === "hidden";
		const upperBtn = document.createElement("button");
		upperBtn.type = "button";
		upperBtn.className = "vc-rc-upperbtn" + (allUpCollapsed ? " is-collapsed" : "");
		upperBtn.title = allUpCollapsed
			? "展开头部卡片与月历"
			: "收起头部卡片和月历，把整屏让给阅读记录";
		const upperIco = upperBtn.createSpan({ cls: "vc-rc-upperbtn-ico" });
		setIcon(upperIco, allUpCollapsed ? "chevrons-down" : "chevrons-up");
		upperBtn.createSpan({ text: allUpCollapsed ? "展开上方" : "收起上方" });
		upperBtn.addEventListener("click", () => {
			const next = !(this.headerCollapsed && this.calendarMode === "hidden");
			this.headerCollapsed = next;
			this.calendarMode = next ? "hidden" : "month";
			this.persistCollapse();
			void this.doRender();
		});
		const card = buildCard({
			icon: "list",
			title: "阅读记录",
			sub: subText,
			content: body,
			actions: [upperBtn],
			cls: "vc-rc-tl-card",
		});
		card.addClass("vc-rc-listcard");
		root.appendChild(card);
	}

	private weekKeysOf(dateKey: string): string[] {
		const [y, m, d] = dateKey.split("-").map(Number);
		const base = new Date(y, m - 1, d);
		const start = new Date(base);
		start.setDate(base.getDate() - ((base.getDay() + 6) % 7));
		const keys: string[] = [];
		for (let i = 0; i < 7; i++) {
			const dt = new Date(start);
			dt.setDate(start.getDate() + i);
			keys.push(dateKeyOf(dt));
		}
		return keys;
	}

	private renderDayHeader(axis: HTMLElement, dayKey: string, items: CalItem[]): void {
		const [y, m, d] = dayKey.split("-").map(Number);
		const wdNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
		const wd = wdNames[new Date(y, m - 1, d).getDay()];
		const head = axis.createDiv({ cls: "vc-rc-dayhead" });
		head.createSpan({ cls: "vc-rc-daylabel", text: `${m}月${d}日 ${wd}` });
		head.createSpan({ cls: "vc-rc-daycount", text: `${items.length} 条` });
	}

	private renderRow(axis: HTMLElement, it: CalItem): void {
		const row = axis.createDiv({ cls: "vc-rc-row" + (it.overdue ? " is-overdue" : it.status === "已读" ? " is-done" : " is-reading") });
		row.tabIndex = 0;
		row.setAttribute("role", "button");
		row.setAttribute("aria-label", `打开《${it.file.basename}》`);
		row.addEventListener("click", () => {
			void this.plugin.app.workspace.getLeaf(false).openFile(it.file);
		});
		row.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				void this.plugin.app.workspace.getLeaf(false).openFile(it.file);
			}
		});

		const tile = row.createDiv({ cls: "vc-rc-tile" });
		tile.setAttribute("aria-hidden", "true");
		setIcon(tile, it.overdue ? "alert-triangle" : it.status === "已读" ? "check" : "book-open");

		const main = row.createDiv({ cls: "vc-rc-rowmain" });

		const l1 = main.createDiv({ cls: "vc-rc-l1" });
		const name = l1.createSpan({ cls: "vc-rc-name", text: it.file.basename });
		name.title = it.file.basename;
		const rawPct = Math.round(it.progress / 10) * 10;
		const progPct = it.status === "已读" && rawPct <= 0 ? 100 : rawPct;

		const l2 = main.createDiv({ cls: "vc-rc-l2" });
		const tag = l2.createSpan({
			cls: "vc-rc-tag" + (it.overdue ? " is-overdue" : it.status === "已读" ? " is-done" : ""),
			text: it.overdue ? "逾期" : it.status === "已读" ? "已完成" : "在读",
		});
		tag.setAttribute("aria-hidden", "true");
		if (progPct > 0) {
			const prog = l2.createSpan({ cls: "vc-rc-prog" });
			const track = prog.createSpan({ cls: "vc-rc-progtrack" });
			const fill = track.createSpan({ cls: "vc-rc-progfill" });
			fill.style.setProperty("--rc-prog", `${progPct}%`);
			prog.createSpan({ cls: "vc-rc-progtxt", text: `${progPct}%` });
		}
		l2.createSpan({ cls: "vc-rc-words", text: formatWordCount(it.words) });

		const l3 = main.createDiv({ cls: "vc-rc-l3" });
		const timeTxt = it.viaDone ? "完成记录" : it.hasTime ? it.timeKey : "仅日期";
		const timeEl = l3.createSpan({ cls: "vc-rc-time", text: timeTxt });
		if (it.viaDone) timeEl.title = "按「已读日期」定位到这一天";
		else if (!it.hasTime) timeEl.title = "旧笔记只记录了开始日期，没有精确添加时分";
		let dateTxt = "";
		let dateCls = "vc-rc-datelabel";
		if (it.status === "已读") {
			const done = it.done ? it.done.slice(5) : it.dateKey.slice(5);
			dateTxt = `完成于 ${done}`;
		} else if (it.overdue) {
			const plan = it.plan ?? "";
			const days = plan ? this.daysFromToday(plan) : 0;
			dateTxt = plan ? `逾期 ${days} 天 · 计划 ${plan.slice(5)}` : "逾期 · 未设计划";
			dateCls += " is-overdue";
		} else {
			const plan = it.plan ? it.plan.slice(5) : "未设计划";
			dateTxt = `计划 ${plan}`;
		}
		l3.createSpan({ cls: "vc-rc-sep", text: "·", attr: { "aria-hidden": "true" } });
		l3.createSpan({ cls: dateCls, text: dateTxt });

		const side = row.createDiv({ cls: "vc-rc-rowside" });
		const more = side.createEl("button", {
			cls: "vc-rc-more",
			attr: { type: "button", "aria-label": "更多操作", title: "更多操作" },
		});
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (e) => {
			e.stopPropagation();
			const menu = new Menu();
			if (it.overdue) {
				menu.addItem((i) =>
					i.setTitle("延期 7 天").setIcon("calendar-plus").onClick(() => void this.postpone(it, 7)),
				);
				menu.addItem((i) =>
					i.setTitle("标已读").setIcon("check").onClick(() => void this.markDone(it)),
				);
			}
			menu.addItem((i) =>
				i.setTitle("在书架中定位").setIcon("book").onClick(() => void this.plugin.focusBookshelfNote(it.file.path)),
			);
			menu.addItem((i) =>
				i.setTitle("打开笔记").setIcon("file-text").onClick(() => void this.plugin.app.workspace.getLeaf(false).openFile(it.file)),
			);
			menu.showAtMouseEvent(e);
		});
	}

	private groupDateOf(it: CalItem): string {
		if (this.filter === "done" && it.done && DATE_RE.test(it.done)) return it.done;
		if (this.filter === "overdue" && it.plan && DATE_RE.test(it.plan)) return it.plan;
		return this.anchorDateOf(it) ?? "";
	}

	private renderYearHeader(axis: HTMLElement, year: string): void {
		axis.createDiv({ cls: "vc-rc-yearhead", text: `${year} 年` });
	}

	private renderMonthHeader(axis: HTMLElement, monthKey: string): void {
		const m = Number(monthKey.slice(5, 7));
		axis.createDiv({ cls: "vc-rc-monthhead", text: `${m} 月` });
	}

	private async postpone(it: CalItem, days: number): Promise<void> {
		const d = new Date();
		d.setDate(d.getDate() + days);
		const key = dateKeyOf(d);
		try {
			await this.app.fileManager.processFrontMatter(it.file, (fm) => {
				(fm as Record<string, unknown>)[READING_PLAN_FIELD] = key;
			});
			this.app.workspace.trigger("vc:note-props-changed" as unknown as never);
			new Notice(`已把计划日期改到 ${key}`);
		} catch (e) {
			new Notice(`延期失败：${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async markDone(it: CalItem): Promise<void> {
		try {
			await setReadingStatus(this.app, it.file, "已读");
			this.app.workspace.trigger("vc:note-props-changed" as unknown as never);
			new Notice(`已标记《${it.file.basename}》为已读`);
		} catch (e) {
			new Notice(`标记已读失败：${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private daysFromToday(dateKey: string): number {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return 0;
		const a = new Date(dateKey + "T00:00:00");
		const b = new Date(todayDateKey() + "T00:00:00");
		return Math.round((b.getTime() - a.getTime()) / 86400000);
	}

	private prevDateKey(dateKey: string): string {
		const [y, m, d] = dateKey.split("-").map(Number);
		const dt = new Date(y, m - 1, d);
		dt.setDate(dt.getDate() - 1);
		return dateKeyOf(dt);
	}

	/** 按当前口径计算最近连续有记录的天数（今天没记录则从最近有记录的一天往前数）。 */
	private currentStreak(): number {
		const keys = new Set<string>();
		for (const it of this.items) {
			const k = this.anchorDateOf(it);
			if (k) keys.add(k);
		}
		if (keys.size === 0) return 0;
		const today = todayDateKey();
		let cursor = keys.has(today) ? today : this.latestAnchorDate();
		let count = 0;
		while (cursor && keys.has(cursor)) {
			count++;
			cursor = this.prevDateKey(cursor);
		}
		return count;
	}
}