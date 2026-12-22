// 时间跨文档大纲（侧栏视图）：日历仅作日期导航，选中某天后展示「那一天」的跨文件大纲树。
//
// 设计铁律（来自 2026-10-09 方案 + 用户补充约束）：
//   - 叶子粒度 = 大纲条目（一条 ChangelogEvent），不是「整个文件的 FileChange」；
//     因此某文件当天被改/新增，不会把它的全部条目塞进那天 —— 只放 date == 选中日 的条目。
//   - 增量、非全量：过滤 `date === D` 天然就是「当日新增的条目」，不回溯、不做 diff。
//   - 新建落点 = 方案 A（最小改动）：新条目 = 一条 ChangelogEvent（date=D、paths=[文件]、note=内容），
//     内容存在插件数据（events.json），**不写进文件正文**——零回环风险。
//   - 显示条目数量与字数（当日合计 / 每文件 / 每条目）。

import { App, ItemView, WorkspaceLeaf, Notice, Menu, Modal, setIcon, TFile, MarkdownView } from "obsidian";
import type VaultChangelog from "../main";
import { EVENT_META, type ChangelogEvent } from "../events";
import { promptText } from "../ui/prop-bulk-actions";
import { dsGroup, OBD_SHIM_GROUP } from "../ui/ds";
import {
	parseSections,
	mergeSectionRanges,
	countWordsInRanges,
	type CaptureSection,
} from "../core/outline-capture";
import { OutlineWriteHistory, type SnapshotHistoryLike } from "../core/outline-write-history";
import {
	planBackfill,
	groupByDate,
	type BackfillInput,
	type BackfillItem,
} from "../core/outline-backfill";
import { dateKey } from "../utils/date";
import { isMobile } from "../ui/responsive";
import { groupByDateDesc } from "../core/domain-summary";
import { fmtCount } from "../ui/components";
import { buildViewHeader } from "../ui/view-header";
import { headCollapseStore } from "../../../../../core/ui/head-card.ts";
import type { MoreMenuItem } from "../ui/more-menu";
import { swallow } from '../core/swallow'
import { iconBtn, ICON_EXPAND_ALL, ICON_COLLAPSE_ALL } from "../ui/icon-button";
import { ModalShell } from "../ui/modal-shell";

export const OUTLINE_BY_DATE_VIEW_TYPE = "vault-changelog-outline-by-date";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
/** 日历表头用周一起始（与 WEEKDAYS 的 getDay() 索引不同，别混用）。 */
const WEEKDAYS_MON = ["一", "二", "三", "四", "五", "六", "日"];

// 内联样式助手（驼峰 → kebab，setProperty 只认 kebab）
function vis(el: HTMLElement, props: Record<string, string>): void {
	for (const k in props) el.style.setProperty(k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()), props[k], "important");
}
function lay(el: HTMLElement, props: Record<string, string>): void {
	for (const k in props) el.style.setProperty(k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()), props[k]);
}
const pad2 = (n: number): string => (n < 10 ? "0" + n : String(n));

/**
 * 「⋯」菜单项（2026-10-23 按钮收敛；2026-10-30 BX-27 起统一走 `MoreMenuItem`）：
 * 一屏只直给高频操作，低频项全收进「⋯」—— 旧版把 5–7 个文字胶囊平铺在白底上，
 * 桌面靠空间大还能看，手机/窄侧栏直接挤成两行。
 */

/**
 * 收录时刻 → 小时桶标签（时间轴按小时分段）。
 * 注意：只改「展示分桶」，原始 createdAt 毫秒仍保留——簇内排序、批量去重、
 * 同小时先后都依赖完整时间戳；截断存储既不省空间（时间戳本就是一个定长数字），
 * 还会让同小时多条失去顺序与幂等键，故采集/缓存层不取整。
 */
function hourBucket(ms: number): string {
	const d = new Date(ms);
	return `${pad2(d.getHours())} 时`;
}

/** 一个时间桶（收录小时 / 写作日）超过该条数时默认折叠，避免大批量导入摊成一堵墙。 */
const COLLAPSE_BUCKET_ITEMS = 12;

/** 文件短名（时间轴里每条都要标来源，长路径只留末段）。 */
function shortName(p: string): string {
	const seg = p.split("/");
	return seg[seg.length - 1] || p;
}

// 打磨（2026-10-15）：文件 → 稳定色。同一天里靠这条左侧色条一眼区分「来自哪个文件」。
const FILE_COLORS = [
	"var(--vc-moss)",
	"var(--vc-sediment)",
	"var(--vc-clay)",
	"var(--vc-xdup)",
	"var(--interactive-accent)",
];
function fileColor(p: string): string {
	let h = 0;
		for (let i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) | 0;
	return FILE_COLORS[Math.abs(h) % FILE_COLORS.length];
}
// 柔雾热力：单色相只做透明度递进（与变动日历同口径，不强抢状态色）
// 2026-10-22 修（用户：「怎么是 1234 这种分级过小」）：原先写死「1 / 2 / 3 / 4+ 条」四档，
// 而实际一天动辄 20+ 条 → 几乎每天都落在最高档，热力图彻底没有区分度。
// 现在复用「变动日历」那套**可配置**阈值 settings.heatThresholds（默认 4 / 9 / 19 / 49），
// 同一组数字在两边含义一致，用户改一处两处都跟着变（SSOT，不新造第二套分级）。
const HEAT_TINT: string[] = [12, 24, 38, 52, 68].map(
	(p) => `color-mix(in srgb, var(--vc-moss) ${p}%, transparent)`,
);
const DEFAULT_HEAT_THRESHOLDS = [4, 9, 19, 49];

/** 当日条目数 → 色阶（0 = 不染色；1..5 由浅到深）。语义与变动日历一致：> t1 才进第 2 档。 */
export function heatTier(n: number, thresholds: number[]): number {
	if (!(n > 0)) return 0;
	let tier = 1;
	for (const t of thresholds) if (n > t) tier++;
	return Math.min(tier, HEAT_TINT.length);
}

/** 某档对应的条目数区间文案（图例 tooltip）：1–4 / 5–9 / 10–19 / 20–49 / 50+ */
export function heatRange(tier: number, thresholds: number[]): string {
	const lo = tier <= 1 ? 1 : (thresholds[tier - 2] ?? 0) + 1;
	const hi = thresholds[tier - 1];
	return hi === undefined ? `${lo}+` : `${lo}–${hi}`;
}

export class OutlineByDateView extends ItemView {
	private plugin: VaultChangelog;
	private selected: string; // YYYY-MM-DD
	private year: number;
	private month: number; // 1–12
	private calCollapsed = false;
	/** 被折叠的文件分组（vault 相对路径）。点组头切换，持久化在设置里。 */
	private collapsedFiles = new Set<string>();
	/** 展示形态（2026-10-22）：按文件分组 / 按收录时刻的时间轴。 */
	private groupMode: "file" | "timeline" = "file";
	/** S3：看全部文档（按选中日期）/ 只看当前文档（按日期分组）。 */
	private docScope: "all" | "current" = "all";
	/** 时间轴口径（2026-10-23）：收录时刻 / 真实写作日（只读，快照证据）。 */
	private timelineBasis: "recorded" | "written" = "recorded";
	/** 日历选中的周（当月第几周，1 起；null = 未选周）。点周数切换，用于整行高亮 + 联动选中日。 */
	private weekSel: number | null = null;
	/** 日历字体变体：default（衬线月份 + 圆体表头）/ round / serif。留给读书日历复用。 */
	private calFont: "default" | "round" | "serif" = "default";
	/**
	 * 时间轴的日期范围（F-01，2026-12-08）：day / week / month。
	 * 选周时自动切到 week（与日历整行高亮联动），取消选周回到 day。
	 */
	private timelineScope: "day" | "week" | "month" = "day";
	/**
	 * 章节字数缓存（2026-10-22）：`path → {mtime, sections, lines}`。
	 * 字数不写盘（写盘会跟着正文变动而失真、还会涨体积），只在本视图内存里按 mtime 缓存；
	 * 一个文件一次 cachedRead + 一次线性扫描，当天通常只涉及几个文件。
	 */
	private wordsCache = new Map<string, { mtime: number; sections: CaptureSection[]; lines: string[] }>();
	/** 渲染序号：异步补字数时若已重绘，丢弃旧结果（防止把旧数字写回新 DOM）。 */
	private renderSeq = 0;
	/** 取数是否失败：与「空库」分开，避免读盘报错被当成「还没有条目」（S1 G1）。 */
	private loadFailed = false;
	private closed = false;

	constructor(leaf: WorkspaceLeaf, plugin: VaultChangelog) {
		super(leaf);
		const now = new Date();
		this.plugin = plugin;
		this.selected = dateKey(now);
		this.year = now.getFullYear();
		this.month = now.getMonth() + 1;
		// 折叠态来自设置（视图重建后仍保持用户上次的选择）
		this.calCollapsed = plugin?.settings?.outlineCalCollapsed === true;
		this.collapsedFiles = new Set(plugin?.settings?.outlineCollapsedFiles ?? []);
		this.groupMode = plugin?.settings?.outlineGroupMode === "timeline" ? "timeline" : "file";
		this.timelineBasis =
			(plugin?.settings as { outlineTimelineBasis?: "recorded" | "written" } | undefined)
				?.outlineTimelineBasis === "written"
				? "written"
				: "recorded";
	}

	getViewType(): string {
		return OUTLINE_BY_DATE_VIEW_TYPE;
	}
	getDisplayText(): string {
		return "时间跨文档大纲";
	}
	getIcon(): string {
		return "calendar-days";
	}

	async onOpen(): Promise<void> {
		this.closed = false;
		this.containerEl.addClass("vc-outline-by-date-view");
		void this.render();
	}
	async onClose(): Promise<void> {
		this.closed = true;
	}

	/** 供外部跳到某天（如书卡联动）。 */
	public focusDate(date: string): void {
		this.selected = date;
		const d = new Date(date + "T00:00:00");
		if (!Number.isNaN(d.getTime())) {
			this.year = d.getFullYear();
			this.month = d.getMonth() + 1;
		}
		void this.render();
	}

	private async render(): Promise<void> {
		if (this.closed) return;
		const content = this.contentEl;

		// 打磨（2026-10-15）：**先取数、再清空**。原实现是 empty() 在前、两次 await 在后，
		// 切日期时会先白屏、再等读盘 —— 用户看到几秒全白，以为视图坏了。
		// 现在旧内容一直保留到新内容画出来的那一刻；配合 events 内存缓存，切换基本无感。
		let events: ChangelogEvent[] = [];
		try {
			events = await this.plugin.events.load();
			this.loadFailed = false;
		} catch (e) {
			this.loadFailed = true;
		  /* 事件读取失败则日历无标记、树为空 */
		  swallow('views/outline-by-date-view:silent', e)
		}
		const live = events.filter((e) => e.status !== "ignored");
		const currentPath = this.docScope === "current"
			? this.plugin.app.workspace.getActiveFile()?.path
			: undefined;
		const scoped = currentPath
			? live.filter((e) => (e.paths ?? []).includes(currentPath))
			: live;
		// S3 转置：「只看当前文档」不受 selected 约束，把同一份 events.json 从
		// 「选一天 → 看这天有哪些文档」翻成「选文档 → 看 1 号 10 篇 / 3 号 2 篇 / 5 号 5 篇」。
		const dayEvents = this.docScope === "current"
			? scoped
			: scoped.filter((e) => this.dateOf(e) === this.selected);
		// 日历底色 = 当天的**真实大纲条目数**（非仓库变动量）：有条目才变色，
		// 避免"那天有文件变动但没有大纲条目"也被染色的幽灵高亮（用户 2026-10-15 反馈）。
		// 热力也跟随日期口径：切到"导入日"时，日历反映的是哪天导入得多。
		const countByDate = new Map<string, number>();
		for (const e of scoped) {
			const d = this.dateOf(e);
			countByDate.set(d, (countByDate.get(d) ?? 0) + 1);
		}
		if (this.closed) return;

		// 261201：按文档 / 时间轴模式每次都重建滚动容器；先记滚动位置，画完再还回去，
		// 否则反复重绘会闪烁并弹回顶部。
		const prevScroll = content.scrollTop;
		const prevInner = content.querySelector<HTMLElement>(".vc-obd-scroll")?.scrollTop ?? 0;
		content.empty();
		this.renderSeq += 1; // 新一轮渲染：之前挂起的异步补字数立刻作废
		const root = content.createDiv({ cls: "vc-obd-root" });
		// 2026-12-03 修「列表离底部很远就截断」：只用 height:100% 时，高度取决于 .view-content
		// 的 content box（移动端还叠了底部安全区 padding），列表容器 flex:1 就提前收口。
		// 改成同时给 flex:1 + min-height:0 —— 让这一层去填满父级剩余高度，再由内层滚动区自己滚。
		lay(root, {
			display: "flex",
			flexDirection: "column",
			flex: "1 1 auto",
			minHeight: "0",
			height: "100%",
		});

		// 2026-12-05（V5c）：头部 / 范围 / 日历 / 形态切换收进一张顶卡。
		// 原来四块各自裸铺在主题底色上，看起来像「一行字 + 一排按钮」的工具条；
		// 合成一张白卡后才有卡片式视图的层级（用户对照参考图提的）。
		const topcard = root.createDiv({ cls: "vc-obd-topcard" });
		this.renderHeader(topcard, dayEvents);
		if (!this.calCollapsed) this.renderCalendar(topcard, countByDate, this.weekStatOf(scoped));
		this.renderModeSwitch(topcard, dayEvents);
		if (this.docScope === "current") this.renderDocByDate(root, dayEvents, currentPath ?? "");
		else await this.renderTree(root, dayEvents, scoped);

		// 滚动位置复位要等新 DOM 建完；优先恢复内部滚动容器（按文档模式）
		if (prevInner > 0) {
			const inner = content.querySelector<HTMLElement>(".vc-obd-scroll");
			if (inner) inner.scrollTop = prevInner;
		}
		if (prevScroll > 0) content.scrollTop = prevScroll;
	}

	/** 一条条目在**当前口径**下的日期：创建日（默认）或导入日（没有导入日的条目回落创建日）。 */
	private dateOf(e: ChangelogEvent): string {
		// 条目日期 = 大纲实际写入的那天；缺失时回落文件创建时间（**不是**导入时间）
		return e.date || (e.importDate ?? "");
	}

	/** 热力阈值：与变动日历共用 settings.heatThresholds（4 个升序上界）；缺失/异常时用默认。 */
	private heatThresholds(): number[] {
		const raw = (this.plugin.settings as { heatThresholds?: number[] }).heatThresholds;
		const list = Array.isArray(raw) ? raw.filter((n) => Number.isFinite(n) && n > 0) : [];
		return list.length === 4 ? list : DEFAULT_HEAT_THRESHOLDS;
	}

	/**
	 * 头部：**一行**（2026-10-30 · BX-27 统一视图头部）。
	 *
	 * 旧版是两行 ——「今天/日历/收录/⋯」一行（≈38px）+「日期 · 共 N 条 · M 字 + 收起/新建/⋯」
	 * 一行（≈32px），侧栏 300–400px 宽时头部吃掉 1/5 屏。现在合并成一行：
	 * `[日期 · N 条 · M 字] [今天] [日历] [⋯]`，约 34px。
	 *
	 * VC-22（2026-11-13 用户拍板）：原「新建」主 CTA 收进「⋯」第一项，直给只剩
	 * 今天 / 日历 + ⋯。代价由分组头的「＋」兜住 —— 按篇新建仍是一步。
	 *
	 * 取舍（写进 BX-27 结论）：概率最低的两颗（收起全部 / 清理可疑 / 按写作日重排）都进「⋯」，
	 * 概要让位优先于操作 —— 窄栏里概要自动省略，操作永不被挤到第二行。
	 * 仍不放视图标题（侧栏 tab 已有），窄栏不会再被压成竖排。
	 */
	private renderHeader(root: HTMLElement, dayEvents: ChangelogEvent[]): void {
		const dateObj = new Date(this.selected + "T00:00:00");
		const wd = Number.isNaN(dateObj.getTime()) ? "" : WEEKDAYS[dateObj.getDay()];
		// 概要必须极短：360px 侧栏里要和 3 颗直给 + 主 CTA + ⋯ 同行。
		// 完整口径（年份 / 星期 / 「新增条目而非全部大纲」）全部写进 title，正文只留三个数：
		// 日期 → 条数 → 字数（放不下时从尾部省略，正好按这个优先级丢）。
		// 篇数 = 当天事件里不同文件数（同一篇多个标题只算一篇），回答「新收录了多少文章」。
		const fileCount = new Set(
			dayEvents.map((e) => e.paths?.[0]).filter((p): p is string => !!p),
		).size;
		const headPrefix = this.docScope === "current"
			? `本文档 · 共 ${dayEvents.length} 条 · `
			: `${this.selected.slice(5)} · ${fileCount} 篇 · 共 ${dayEvents.length} 条 · `;

			// 空日不要显示「0 篇 · 共 0 条 · … 字」——三个零比一句话还长，还留着没算完的省略号。
			const summaryText = !dayEvents.length
				? this.docScope === "current"
					? "本文档 · 暂无条目"
					: `${this.selected.slice(5)} · 暂无条目`
				: this.docScope === "current"
					? headPrefix.replace(/ · $/, "")
					: `${headPrefix}… 字`;

		const vh = buildViewHeader(root, {
			// 迁移期叠加旧类名：测试与既有 CSS 都还认 .vc-obd-head / .vc-obd-sum / .vc-obd-btn
			cls: "vc-obd-head",
			summaryCls: "vc-obd-sum",
			buttonCls: "vc-obd-btn",
			labelCls: "vc-obd-btn-label",
			moreCls: "vc-obd-more",
			summary: {
				// 字数先占位，等下面的 section 扫描补上（要读当天涉及的文件正文，不能阻塞首屏）
				text: summaryText,
				// 口径写进 title：正文必须单行，否则窄栏会把头部又撑成两行
				title: this.docScope === "current"
					? `当前文档的全部大纲条目，按写入日分组；共 ${dayEvents.length} 条。`
					: `${this.selected}${wd ? "（周" + wd + "）" : ""} · 共 ${dayEvents.length} 条大纲。` +
						"只显示这一天**新增**的大纲条目（不是这些文件的全部大纲）；" +
						"字数是这些章节的篇幅合计（每节含其子节、已去重；不是笔记全文，也不是标题那几个字）",
				dataset: { wcTotal: "1", wcHead: headPrefix },
			},
			buttons: [
				// OBD-V3.2（2026-12-07）：去掉「今天」直给按钮 —— 日历里"今天"格自带描边环，
			// 点它即可回到今天；头部省下约 52px 全给概要，390 宽下「共 20 条」不再被截。
				// 日历折叠：用 `is-on` 表达「当前展开中」，动作写进 title。
				// 旧版按状态改文案（显示日历 / 隐藏日历），一开一合宽度就跳，窄栏里很难受。
				{
					icon: "calendar-days",
					label: "日历",
					title: this.calCollapsed ? "展开日历" : "收起日历（腾出竖向空间，只看当天大纲）",
					on: !this.calCollapsed,
					onClick: () => {
						this.calCollapsed = !this.calCollapsed;
						// 折叠状态写进设置：侧栏视图会被反复重建，不持久化就每次都弹回展开
						this.plugin.settings.outlineCalCollapsed = this.calCollapsed;
						void this.plugin.saveSettings();
						void this.render();
					},
				},

			],
			more: this.headerMoreItems(dayEvents),
			moreTitle: "更多：新建条目、收录、视图形态、补录条目、清理与重排",
			});

			// P1-5b（2026-12-22）：顶卡可收起 —— 收起后只留这一行头部，隐藏日历、范围切换与形态切换。
			const headStore = headCollapseStore("outline-by-date");
			const paintHeadCollapsed = (): void => {
				const collapsed = headStore.get();
				root.toggleClass("is-head-collapsed", collapsed);
				const label = collapsed ? "展开头部卡片" : "收起头部卡片";
				headToggle.setAttr("aria-expanded", collapsed ? "false" : "true");
				headToggle.setAttr("aria-label", label);
				headToggle.setAttr("title", label);
				setIcon(headToggle, collapsed ? "chevron-down" : "chevron-up");
			};
			const headToggle = vh.actions.createEl("button", {
				cls: "vc-obd-head-toggle",
				attr: { type: "button" },
			});
			headToggle.addEventListener("click", () => {
				headStore.set(!headStore.get());
				paintHeadCollapsed();
			});
			paintHeadCollapsed();

			// VC-23（2026-11-12）：把「只看当前文档」从 ⋯ 放出来，落到头部第二行的分段控件。
			// 不塞进 .vc-obd-head —— BX-27 的「一行内 3 颗直给 + 主 CTA + ⋯」被仿真测试精确
			// 锁死，往里加按钮会挤掉概要；用户允许头部最多两行，故独立成行、宽窄屏同构。
			const scopeRow = root.createDiv({ cls: "vc-obd-scope-row" });
			const seg = scopeRow.createDiv({ cls: "vc-obd-scope-seg" });
			const addScope = (label: string, scope: "all" | "current", title: string): void => {
			const b = seg.createEl("button", { cls: "vc-obd-scope-btn", text: label });
			b.type = "button";
			b.title = title;
			b.setAttribute("aria-pressed", String(this.docScope === scope));
			b.toggleClass("is-active", this.docScope === scope);
			b.addEventListener("click", () => this.setDocScope(scope));
			};
			addScope("全库", "all", "按选中日期显示全部文档里新增的大纲条目");
			addScope("本文档", "current", "只看当前文档的大纲条目，按日期分组");

			// 2026-12-02 任务③：「全部展开 / 收起当天分组」原来藏在 ⋯ 里（要开两层菜单），
			// 移出来做成两颗纯图标放在本行右端 —— 不占头部第一行的宽度（BX-27 只锁第一行）。
			// 只在真有多篇文件分组的日子才出现：单篇日子的"分组"只有 1 个，点了等于让整棵树消失。
			const foldKeys = [...new Set(dayEvents.map((e) => e.paths[0] ?? "(未指定文件)"))];
			if (foldKeys.length > 1) {
				const acts = scopeRow.createDiv({ cls: "vc-obd-scope-act" });
				iconBtn(acts, ICON_EXPAND_ALL, "全部展开 · 当天文件分组", "vc-obd-expand-all", () => {
					this.collapsedFiles.clear();
					this.persistCollapsed();
					void this.render();
				});
				iconBtn(acts, ICON_COLLAPSE_ALL, "全部收起 · 当天文件分组", "vc-obd-collapse-all", () => {
					for (const f of foldKeys) this.collapsedFiles.add(f);
					this.persistCollapsed();
					void this.render();
				});
			}
			}

	/**
	 * 头部的「⋯」低频项（2026-10-30 合并了两处「⋯」）。
	 *
	 * 旧版头部与概要行各有一颗「⋯」：前者放形态/口径/补录，后者放清理可疑/按写作日重排。
	 * 同一个心智模型（低频操作）分两处，用户得先猜"我要的那项在哪颗 ⋯ 里"。合并后一组一分隔。
	 */
	private headerMoreItems(dayEvents: ChangelogEvent[]): MoreMenuItem[] {
		const out: MoreMenuItem[] = [];

		// VC-22（2026-11-13 用户拍板）：新建从头部主 CTA 收进「⋯」第一项。
		// 头部少一颗按钮，360px 侧栏里「共 N 条」多出约 50px；每篇文件分组头仍保留
		// 「＋」一步新建，日常按篇新建不必开菜单，全局新建才走这里。
		out.push({
			label: "新建条目…",
			icon: "plus",
			group: "build",
			onClick: () => void this.addItemFlow(),
		});

		// 手动兜底收录（2026-10-30 从直给降级到「⋯」）：关着 Obsidian 时导入的文件没有 create
		// 事件，只能靠手动收；但它不属于「每天都点」的高频动作（空态里另有一颗「＋ 收这天创建的」），
		// 为了给概要留出显示「共 N 条」的宽度，收进这里。
		out.push({
			label: "收录这天的标题…",
			icon: "import",
			group: "capture",
			onClick: () => void this.plugin.outlineCapture?.captureImportedOn(this.selected),
		});

		// 全局折叠：2026-12-02 任务③ 已从 ⋯ 移到头部第二行（纯图标两颗），
		// 这里不再重复放一份 —— 同一动作两个入口，用户只会更迷惑。

		out.push(
			{
				label: "按文件分组",
				icon: "list-tree",
				group: "shape",
				checked: this.groupMode === "file",
				onClick: () => this.setGroupMode("file"),
			},
			{
				label: "时间轴（按收录时刻排列）",
				icon: "clock",
				group: "shape",
				checked: this.groupMode === "timeline",
				onClick: () => this.setGroupMode("timeline"),
			},
		);

		// S3：视图形态再加一档「只看当前文档」，默认仍是全部文档（不改老行为）。
		out.push(
			{
				label: "看全部文档（按选中日期）",
				icon: "library",
				group: "shape",
				checked: this.docScope === "all",
				onClick: () => this.setDocScope("all"),
			},
			{
				label: "只看当前文档 · 按日期分组",
				icon: "file-clock",
				group: "shape",
				checked: this.docScope === "current",
				onClick: () => this.setDocScope("current"),
			},
		);

		// 口径只在时间轴下有意义：按文件分组时藏起来，别在菜单里放无效项
		if (this.groupMode === "timeline") {
			out.push(
				{
					label: "时间轴口径：按收录时刻",
					icon: "clock",
					group: "basis",
					checked: this.timelineBasis === "recorded",
					onClick: () => this.setTimelineBasis("recorded"),
				},
				{
					label: "时间轴口径：按写作日",
					icon: "history",
					group: "basis",
					checked: this.timelineBasis === "written",
					onClick: () => this.setTimelineBasis("written"),
				},
			);
		}

		// 补录条目（2026-10-23）：按快照链找「真实写作日」，把窗口内没有条目的标题补上。
		// 只读扫描 → 预览逐条确认 → 才写；规范见 文档储存/2026-10-23/大纲补录与写作时间轴-实施规范.md
		out.push({
			label: "补录条目…",
			icon: "list-plus",
			group: "backfill",
			onClick: () => void this.openBackfill(),
		});

		// 清理失效（2026-10-31 用户拍板）：正文里已找不到标题的条目（改名/删除后的残影）。
		// 当天有条目才给入口；点了才去读正文判定，没失效的直接说「没有」。
		if (dayEvents.length > 0) {
			out.push({
				label: "清理失效条目…",
				icon: "eraser",
				group: "clean",
				onClick: () => void this.openStaleCleanup(dayEvents),
			});
		}

		// 清理可疑（2026-10-22）：只在这一天真的存在「文件创建日 ≠ 该天」的收录条目时才出现 ——
		// 那正是「旧文档被整篇标题收录到某天」的特征。
		const suspects = this.misdatedEntries(dayEvents);
		if (suspects.length > 0) {
			out.push({
				label: `清理可疑 ${suspects.length}`,
				icon: "eraser",
				group: "clean",
				onClick: () => void this.openCleanup(suspects),
			});
		}
		if (this.writeHistoryOf().available) {
			// 条目日期长期是"收录那天"，快照里才有真实的写作日；只在有本地快照后端时给入口，
			// 点了才去查（查不到会 Notice 说明，不白占版面）。
			out.push({
				label: "按写作日重排",
				icon: "history",
				group: "clean",
				onClick: () => void this.openRedate(dayEvents),
			});
		}

		return out;
	}

	/** S3：切到「只看当前文档」——只改内存态、不写设置，视图重建后回默认全部文档。 */
	private setDocScope(scope: "all" | "current"): void {
		if (this.docScope === scope) return;
		this.docScope = scope;
		void this.render();
	}

	/** S3：当前文档的条目按写入日分组（日期降序），点条目跳到正文对应标题行。 */
	private renderDocByDate(root: HTMLElement, events: ChangelogEvent[], path: string): void {
		const sec = root.createDiv();
		lay(sec, { flex: "1", display: "flex", flexDirection: "column", minHeight: "0", padding: "4px 10px 10px" });
		const scroll = sec.createDiv({ cls: "vc-obd-scroll" });
		lay(scroll, { flex: "1", overflowY: "auto", minHeight: "0", marginTop: "4px" });
		if (!path) {
			scroll.createDiv({ cls: "vc-obd-empty", text: "请先打开一篇 Markdown 笔记，再切到「只看当前文档」。" });
			return;
		}
		if (this.loadFailed) { this.renderLoadFailed(scroll); return; }
		if (!events.length) {
			scroll.createDiv({ cls: "vc-obd-empty", text: "这篇文档还没有收录到任何大纲条目。" });
			return;
		}
		for (const g of groupByDateDesc(events, (e) => this.dateOf(e))) {
			const head = scroll.createDiv({ cls: "vc-obd-group-head vc-obd-date-head" });
			lay(head, { display: "flex", alignItems: "center", gap: "6px", padding: "4px 2px" });
			head.createSpan({ text: `${g.date}`, cls: "vc-obd-date-label" });
			head.createSpan({ text: `该日 ${g.items.length} 条`, cls: "vc-obd-group-meta" }); // OBD-V3.2：加「该日」，和头部的总计区分开
			for (const e of g.items) {
				const row = scroll.createDiv({ cls: "vc-obd-entry vc-obd-doc-entry" });
				const label = (e.note ?? "").trim() || "（无标题）";
				// 2026-12-07：字符「›」换成线性图标 —— 与折叠箭头同源，且不再随长标题一起被省略
				const ico = row.createSpan({ cls: "vc-obd-doc-entry-ico" });
				setIcon(ico, "chevron-right");
				row.createSpan({ text: label, cls: "vc-obd-doc-entry-label" });
				row.title = `跳到 ${path} 里的「${label}」`;
				// S1 I2：条目行可点但键盘不可达 → 补 role/tabIndex + Enter·Space。
				row.setAttribute("role", "button");
				row.tabIndex = 0;
				row.setAttribute("aria-label", row.title);
				row.addEventListener("click", () => void this.jumpToHeading(path, label));
				row.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						void this.jumpToHeading(path, label);
					}
				});
			}
		}
	}

	/** 事件里没有行号：按标题在正文里现找（同名取第一处），跳过去不写正文。 */
	private async jumpToHeading(path: string, title: string): Promise<void> {
		const f = this.plugin.app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) return;
		const leaf = this.plugin.app.workspace.getLeaf(true);
		await leaf.openFile(f);
		let text = "";
		try { text = await this.plugin.app.vault.cachedRead(f); } catch { return; }
		const lines = text.split(/\r?\n/);
		const idx = lines.findIndex((l) =>
			/^#{1,6}[ \t]+/.test(l) && l.replace(/^#{1,6}[ \t]+/, "").trim() === title);
		const view = leaf.view as MarkdownView;
		if (idx >= 0 && view?.editor) view.editor.setCursor({ line: idx, ch: 0 });
	}

	/** 视图形态切换（2026-10-23 收进「⋯」）。 */
	/**
	 * 「按文件 / 按时间」一级切换（2026-12-03 视图重构）。
	 *
	 * 用户要的两个看法：按来源文件 = 看「今天哪些文件有增量大纲」，
	 * 按时间轴 = 看「今天哪些时刻进来了大纲」。同一批数据、两个切面，
	 * 所以切换必须摆在正文里（原来只能从 ⋯ 菜单换，等于没有）。
	 */
	private renderModeSwitch(root: HTMLElement, dayEvents: ChangelogEvent[]): void {
		if (this.docScope === "current") return; // 本文档模式自带按日期分组，不掺和
		const bar = root.createDiv({ cls: "vc-obd-mode" });
		const seg = bar.createDiv({ cls: "vc-obd-seg" });
		const modes = [
			{ k: "file" as const, icon: "files", label: "按文件" },
			{ k: "timeline" as const, icon: "clock", label: "按时间" },
		];
		for (const m of modes) {
			const btn = seg.createEl("button", { cls: "vc-obd-seg-btn" });
			const on = this.groupMode === m.k;
			btn.toggleClass("is-active", on);
			btn.setAttribute("aria-pressed", on ? "true" : "false");
			const ico = btn.createSpan({ cls: "vc-obd-seg-ico" });
			setIcon(ico, m.icon);
			btn.createSpan({ text: m.label });
			btn.addEventListener("click", () => this.setGroupMode(m.k));
		}
		// OBD-V3.2：删掉「当日 N 条 · M 篇」—— 头部概要已经报过一次数，
		// 同屏两处报数且口径不同（20 vs 21），是这张视图最容易被误读的地方。
		// F-01：这一格改放时间轴范围（只在「按时间」下才有意义，按文件模式没有多天概念）。
		if (this.groupMode === "timeline") {
			const rseg = bar.createDiv({ cls: "vc-obd-seg vc-obd-seg-sm" });
			const ranges = [
				{ k: "day" as const, label: "日", tip: "只看选中这一天" },
				{ k: "week" as const, label: "周", tip: "看选中这一周（点日历周数会自动切到周）" },
				{ k: "month" as const, label: "月", tip: "看当前显示的这一整个月" },
			];
			for (const r of ranges) {
				const btn = rseg.createEl("button", { cls: "vc-obd-seg-btn", text: r.label });
				const on = this.timelineScope === r.k;
				btn.toggleClass("is-active", on);
				btn.setAttribute("aria-pressed", on ? "true" : "false");
				btn.title = r.tip;
				btn.addEventListener("click", () => this.setTimelineScope(r.k));
			}
		}
	}

	/** 时间轴范围切换（F-01）：只影响时间轴视图的跨度，不改条目日期。 */
	private setTimelineScope(scope: "day" | "week" | "month"): void {
		if (this.timelineScope === scope) return;
		this.timelineScope = scope;
		// S1 I1：整树重建只还了 scrollTop，没还焦点 → 切换后落回 body，键盘流断。
		// 重绘完成后把焦点还给当前激活的切换钮，用户能继续用键盘切范围。
		void this.render().then(() => {
			if (this.closed) return;
			this.contentEl.querySelector<HTMLElement>('.vc-obd-seg-btn[aria-pressed="true"]')?.focus();
		});
	}

	private setGroupMode(mode: "file" | "timeline"): void {
		if (this.groupMode === mode) return;
		this.groupMode = mode;
		this.plugin.settings.outlineGroupMode = mode;
		void this.plugin.saveSettings();
		void this.render().then(() => {
			if (this.closed) return;
			this.contentEl.querySelector<HTMLElement>('.vc-obd-seg-btn[aria-pressed="true"]')?.focus();
		});
	}

	/** 时间轴口径切换（2026-10-23 收进「⋯」）：只读，不改条目日期。 */
	private setTimelineBasis(basis: "recorded" | "written"): void {
		if (this.timelineBasis === basis) return;
		this.timelineBasis = basis;
		this.plugin.settings.outlineTimelineBasis = basis;
		void this.plugin.saveSettings();
		void this.render();
	}

	/**
	 * 日历（ds-cal 组件的 01 实例）。
	 *
	 * 2026-12-08 重做：结构与样式彻底分手 —— TS 只产出结构与数据，样式全在 styles/76-cal.css。
	 * 旧版每个格子都带 lay() 内联（fontSize / padding / borderRadius / textAlign），内联优先级
	 * 高于样式表，CSS 改不动，只能再加 !important 去压，于是同一批规则在 obd.css 里写了两遍
	 * （L91-95 一遍、L360-364 再一遍并带 !important）—— 这就是"新的强调但不废除旧的"的病根。
	 *
	 * 三个视觉通道各管一件事，互不抢：
	 *   填充高度 = 当天条目量（--cal-v）
	 *   描边环   = 今天
	 *   整行底   = 选中的周（点周数切换，联动选中日）
	 */
	private renderCalendar(
		root: HTMLElement,
		countByDate: Map<string, number>,
		weekStat: { items: number; docs: number; activeDays: number; weekNo: number },
	): void {
		const wrap = root.createDiv({ cls: "vc-obd-cal" });
		wrap.setAttribute("data-cal", "changelog");
		wrap.setAttribute("data-font", this.calFont);

		const monthPrefix = `${this.year}-${pad2(this.month)}-`;
		const monthDays = [...countByDate.keys()].filter((k) => k.startsWith(monthPrefix)).length;

		/* ── 头部：月份（衬线）+ N 天有内容 + 三颗导航 ── */
		const hd = wrap.createDiv({ cls: "vc-obd-cal-hd" });
		hd.createSpan({ cls: "vc-obd-cal-month", text: `${this.year} 年 ${this.month} 月` });
		hd.createSpan({
			cls: "vc-obd-cal-days",
			text: monthDays ? `${monthDays} 天有内容` : "本月无条目",
		});
		const nav = hd.createDiv({ cls: "vc-obd-cal-nav" });
		iconBtn(nav, "chevron-left", "上个月", "vc-obd-cal-btn", () => this.shiftMonth(-1));
		iconBtn(nav, "crosshair", "跳到最近一个有条目的日子", "vc-obd-cal-btn", () => {
			const keys = [...countByDate.keys()].sort();
			if (!keys.length) return;
			const today = dateKey(new Date());
			const target = [...keys].reverse().find((k) => k <= today) ?? keys[keys.length - 1];
			this.selected = target;
			this.year = Number(target.slice(0, 4));
			this.month = Number(target.slice(5, 7));
			this.weekSel = null;
			void this.render();
		});
		iconBtn(nav, "chevron-right", "下个月", "vc-obd-cal-btn", () => this.shiftMonth(1));

		/* ── 表头行：W + 一二三四五六日 ── */
		const hrow = wrap.createDiv({ cls: "vc-obd-cal-hrow" });
		hrow.createDiv({ cls: "vc-obd-cal-wkcell", text: "W" });
		for (const w of WEEKDAYS_MON) hrow.createDiv({ cls: "vc-obd-cal-wd", text: w });

		/* ── 周行 ── */
		const first = new Date(this.year, this.month - 1, 1);
		const lead = (first.getDay() + 6) % 7; // 周一起始
		const days = new Date(this.year, this.month, 0).getDate();
		const weekCount = Math.ceil((lead + days) / 7);
		const todayKeyStr = dateKey(new Date());

		// 当月峰值：比例填充的基准（0 条不画柱）
		let peak = 0;
		for (let d = 1; d <= days; d++) {
			peak = Math.max(peak, countByDate.get(`${monthPrefix}${pad2(d)}`) ?? 0);
		}

		for (let w = 0; w < weekCount; w++) {
			const row = wrap.createDiv({ cls: "vc-obd-cal-wkrow" });
			const weekNo = w + 1;
			if (this.weekSel === weekNo) row.setAttribute("data-sel", "true");

			const wk = row.createDiv({ cls: "vc-obd-cal-wk", text: String(weekNo) });
			wk.tabIndex = 0;
			wk.setAttribute("role", "button");
			wk.setAttribute("aria-label", `第 ${weekNo} 周`);
			wk.title = `选中第 ${weekNo} 周`;
			const toggleWeek = (): void => {
				if (this.weekSel === weekNo) {
					this.weekSel = null;
					// 取消选周：时间轴若因此扩到「周」，收回「日」，否则选中日只有一条、
					// 列表却还挂着一整周的条目，看着像切错了。
					if (this.timelineScope === "week") this.timelineScope = "day";
				} else {
					this.weekSel = weekNo;
					// F-01 联动：选周即把时间轴范围切到「周」——不然日历高亮一整周、
					// 下面时间轴还是单日，两个尺度对不上。已手动选了「月」的不覆盖。
					if (this.timelineScope === "day") this.timelineScope = "week";
					// 联动选中日：该周内优先「今天」，其次第一个有内容的日子，最后周一
					const firstDayNo = weekNo * 7 - 6 - lead;
					const candidates: string[] = [];
					for (let i = 0; i < 7; i++) {
						const dn = firstDayNo + i;
						if (dn >= 1 && dn <= days) candidates.push(`${monthPrefix}${pad2(dn)}`);
					}
					const pick = candidates.includes(todayKeyStr)
						? todayKeyStr
						: candidates.find((k) => (countByDate.get(k) ?? 0) > 0) ?? candidates[0];
					if (pick) this.selected = pick;
				}
				void this.render();
			};
			wk.addEventListener("click", toggleWeek);
			wk.addEventListener("keydown", (e: KeyboardEvent) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					toggleWeek();
				}
			});

			for (let i = 0; i < 7; i++) {
				const dayNum = w * 7 + i - lead + 1;
				if (dayNum < 1 || dayNum > days) {
					row.createDiv({ cls: "vc-obd-cal-cell is-empty" });
					continue;
				}
				const key = `${monthPrefix}${pad2(dayNum)}`;
				const n = countByDate.get(key) ?? 0;
				const cell = row.createDiv({ cls: "vc-obd-cal-cell" });
				if (n > 0 && peak > 0) {
					// 只传数据不传样式：高度公式归 76-cal.css 的 .vc-obd-cal-fill
					const fill = cell.createDiv({ cls: "vc-obd-cal-fill" });
					fill.style.setProperty("--cal-v", String(Math.round((n / peak) * 100)));
				}
				cell.createSpan({ cls: "vc-obd-cal-num", text: String(dayNum) });
				cell.toggleClass("is-today", key === todayKeyStr);
				cell.toggleClass("is-selected", key === this.selected);
				cell.setAttribute("aria-selected", key === this.selected ? "true" : "false");
				cell.setAttribute("role", "gridcell");
				cell.title = n > 0 ? `${key} · ${n} 条大纲条目` : `${key} · 无大纲条目`;
				cell.tabIndex = 0;
				cell.addEventListener("click", () => {
					this.selected = key;
					this.weekSel = null;
					void this.render();
				});
				cell.addEventListener("keydown", (e: KeyboardEvent) => {
					const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1
						: e.key === "ArrowUp" ? -7 : e.key === "ArrowDown" ? 7 : 0;
					if (step) {
						e.preventDefault();
						const d2 = new Date(this.year, this.month - 1, dayNum + step);
						this.selected = dateKey(d2);
						this.year = d2.getFullYear();
						this.month = d2.getMonth() + 1;
						this.weekSel = null;
						void this.render();
						return;
					}
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						this.selected = key;
						this.weekSel = null;
						void this.render();
					}
				});
			}
		}

		/* ── 图例：柱高即条目量（不再是 5 档色块）── */
		const legend = wrap.createDiv({ cls: "vc-obd-cal-legend" });
		legend.createSpan({ cls: "vc-obd-cal-legend-end", text: "少" });
		for (const v of [25, 50, 75, 100]) {
			const bar = legend.createSpan({ cls: "vc-obd-cal-legend-bar" });
			bar.style.setProperty("--cal-v", String(v));
		}
		legend.createSpan({ cls: "vc-obd-cal-legend-end", text: "多" });
		legend.createSpan({ cls: "vc-obd-cal-legend-hint", text: "柱高 = 当天条目" });

		/* ── 周指标三卡 ──
		   第三张原设计是「新增字数」，但字数要逐条读文件算（wordsCache 是按文件缓存的），
		   一屏日历就要读十来个文件，代价太大。改用「活跃天数」——同样是节奏信息，且零成本。 */
		const stats = wrap.createDiv({ cls: "vc-obd-cal-stats" });
		const stat = (label: string, value: number, unit: string): void => {
			const box = stats.createDiv({ cls: "vc-obd-cal-stat" });
			box.createDiv({ cls: "vc-obd-cal-stat-k", text: label });
			const v = box.createDiv({ cls: "vc-obd-cal-stat-v" });
			v.createSpan({ text: String(value) });
			v.createSpan({ cls: "vc-obd-cal-stat-u", text: unit });
		};
		stat(`第 ${weekStat.weekNo} 周`, weekStat.items, "条");
		stat("涉及文档", weekStat.docs, "篇");
		stat("活跃", weekStat.activeDays, "天");
	}

	/** 当前显示月里「第 n 周」覆盖的日期键（周一起始，与日历同口径）。 */
	private weekDateKeys(weekNo: number): Set<string> {
		const first = new Date(this.year, this.month - 1, 1);
		const lead = (first.getDay() + 6) % 7;
		const days = new Date(this.year, this.month, 0).getDate();
		const startNo = weekNo * 7 - 6 - lead;
		const keys = new Set<string>();
		for (let i = 0; i < 7; i++) {
			const dn = startNo + i;
			if (dn >= 1 && dn <= days) keys.add(`${this.year}-${pad2(this.month)}-${pad2(dn)}`);
		}
		return keys;
	}

	/** 当前选中的周号：`weekSel` 优先，否则跟随选中日。 */
	private currentWeekNo(): number {
		const first = new Date(this.year, this.month - 1, 1);
		const lead = (first.getDay() + 6) % 7;
		const selDay = Number(this.selected.slice(8, 10)) || 1;
		return this.weekSel ?? Math.floor((lead + selDay - 1) / 7) + 1;
	}

	/** 时间轴范围 → 日期键集合（month 取整个显示月）。 */
	private timelineDateKeys(): Set<string> {
		if (this.timelineScope === "week") return this.weekDateKeys(this.currentWeekNo());
		const days = new Date(this.year, this.month, 0).getDate();
		const keys = new Set<string>();
		for (let dn = 1; dn <= days; dn++) keys.add(`${this.year}-${pad2(this.month)}-${pad2(dn)}`);
		return keys;
	}

	/**
	 * 时间轴要显示的条目。
	 * day = 就用当天的 dayEvents（现状）；week / month = 从 scoped 里按日期范围筛。
	 * 注意 week 不能只靠 dayEvents 累加 —— 选中日可能落在没有条目的那天。
	 */
	private timelineEventsOf(scoped: ChangelogEvent[], dayEvents: ChangelogEvent[]): ChangelogEvent[] {
		if (this.timelineScope === "day") return dayEvents;
		const keys = this.timelineDateKeys();
		return scoped.filter((e) => keys.has(this.dateOf(e)));
	}

	/**
	 * 某一周的汇总（供日历下方指标卡）。
	 * 周口径与日历一致：周一起始、当月第几周；`weekSel` 有值时以它为准，否则跟随选中日。
	 */
	private weekStatOf(events: ChangelogEvent[]): { items: number; docs: number; activeDays: number; weekNo: number } {
		const weekNo = this.currentWeekNo();
		const keys = this.weekDateKeys(weekNo);
		let items = 0;
		const docs = new Set<string>();
		const active = new Set<string>();
		for (const e of events) {
			const d = this.dateOf(e);
			if (!keys.has(d)) continue;
			items += 1;
			active.add(d);
			const p = e.paths?.[0];
			if (p) docs.add(p);
		}
		return { items, docs: docs.size, activeDays: active.size, weekNo };
	}
	private shiftMonth(delta: number): void {
		let m = this.month + delta;
		let y = this.year;
		if (m < 1) {
			m = 12;
			y--;
		} else if (m > 12) {
			m = 1;
			y++;
		}
		this.month = m;
		this.year = y;
		void this.render();
	}

	/** 读取失败态（S1 G1）：与「空库」分开，给重试出口，避免读盘报错被当成「还没有条目」。 */
	private renderLoadFailed(scroll: HTMLElement): void {
		const empty = scroll.createDiv({ cls: "vc-obd-empty" });
		const card = empty.createDiv({ cls: "vc-obd-empty-card" });
		const ico = card.createSpan({ cls: "vc-obd-empty-ico" });
		setIcon(ico, "cloud-off");
		card.createDiv({ cls: "vc-obd-empty-title", text: "变动记录读取失败。" });
		card.createDiv({ cls: "vc-obd-empty-hint", text: "不是空库——刚才读盘出错，可能是文件被占用或格式损坏。" });
		const retry = card.createEl("button", { cls: "vc-obd-empty-btn" });
		const retryIco = retry.createSpan({ cls: "vc-obd-empty-btn-ico" });
		setIcon(retryIco, "refresh-cw");
		retry.createSpan({ text: "重试" });
		retry.setAttribute("aria-label", "重新读取变动记录");
		retry.addEventListener("click", () => void this.render());
	}

	private async renderTree(
		root: HTMLElement,
		dayEvents: ChangelogEvent[],
		scoped: ChangelogEvent[],
	): Promise<void> {
		const sec = root.createDiv();
		lay(sec, { flex: "1", display: "flex", flexDirection: "column", minHeight: "0", padding: "4px 10px 10px" });

		// 概要 / 常用操作 / 「⋯」已统一收进 renderHeader 的单行头部（BX-27）：
		// 这一层只剩滚动列表，头部不再占两行。
		const scroll = sec.createDiv({ cls: "vc-obd-scroll" });
		lay(scroll, { flex: "1", overflowY: "auto", minHeight: "0", marginTop: "4px" });

		// 时间轴形态优先（F-01）：它的范围可能不是一天，不能用 dayEvents 判空。
		if (this.groupMode === "timeline") {
			const tl = this.timelineEventsOf(scoped, dayEvents);
			if (!tl.length) {
				if (this.loadFailed) { this.renderLoadFailed(scroll); return; }
				const empty = scroll.createDiv({ cls: "vc-obd-empty" });
				const card = empty.createDiv({ cls: "vc-obd-empty-card" });
				const ico = card.createSpan({ cls: "vc-obd-empty-ico" });
				setIcon(ico, "clock");
				const span =
					this.timelineScope === "day" ? "这一天" : this.timelineScope === "week" ? "这一周" : "这个月";
				card.createDiv({ cls: "vc-obd-empty-title", text: `${span}还没有大纲条目。` });
				card.createDiv({ cls: "vc-obd-empty-hint", text: "切回「按文件」可以按文档看这一天的收录情况。" });
				return;
			}
			await this.renderTimeline(scroll, tl);
			await this.fillSectionWords(tl);
			return;
		}

		if (!dayEvents.length) {
			if (this.loadFailed) { this.renderLoadFailed(scroll); return; }
			// 2026-12-05（V5b）：空态从「三行裸文字 + 一颗默认按钮」改成一张虚线占位卡。
			// 原来 hint 里写了 Markdown 的 `**…**`，setText 不解析，屏幕上直接显示星号。
			const empty = scroll.createDiv({ cls: "vc-obd-empty" });
			const card = empty.createDiv({ cls: "vc-obd-empty-card" });
			const ico = card.createSpan({ cls: "vc-obd-empty-ico" });
			setIcon(ico, "inbox");
			card.createDiv({ cls: "vc-obd-empty-title", text: "这一天还没有大纲条目。" });
			card.createDiv({
				cls: "vc-obd-empty-hint",
				text: "创建于这一天的文档，可以一键收录其中的标题；老文件请切到它自己的创建日。",
			});
			const cap = card.createEl("button", { cls: "vc-obd-empty-btn" });
			const capIco = cap.createSpan({ cls: "vc-obd-empty-btn-ico" });
			setIcon(capIco, "plus");
			cap.createSpan({ text: "收这天创建的" });
			cap.setAttribute("aria-label", "收录这一天创建的文档里的标题");
			cap.title = "按文件的创建时间找这一天的文档（带最初创建时间的导入文件算它自己的那天）";
			cap.addEventListener("click", () => void this.plugin.outlineCapture?.captureImportedOn(this.selected));
			return;
		}

		// 按文件分组（顶层 = 文件）；组内保持创建顺序
		const byFile = new Map<string, ChangelogEvent[]>();
		for (const e of dayEvents) {
			const p = e.paths[0] ?? "(未指定文件)";
			if (!byFile.has(p)) byFile.set(p, []);
			byFile.get(p)!.push(e);
		}
		for (const [file, items] of byFile) {
			const collapsed = this.collapsedFiles.has(file);
			// 2026-12-08 设计系统接入：根节点走 dsGroup 工厂（唯一入口），
			// 迁移期 shim 挂 vc-obd-group 让旧 CSS 命中，视觉零变化；旧类清完即删 shim。
			const group = dsGroup(scroll, { shape: "card", shim: OBD_SHIM_GROUP });
			// 槽位迁移（2026-12-08）：ds-group__head 是设计系统槽位，旧类保留到 shim 退出
			const gHead = group.createDiv({ cls: "ds-group__head vc-obd-group-head" });
			lay(gHead, {
				// 2026-10-29 BX-22：`wrap` → `nowrap`（原来名字 100% basis 独占一行、
				// meta 再撑满一行、＋ 被挤到第三行，组头实测 86.8px，比 3 条大纲还高）
				display: "flex", alignItems: "center", gap: "6px", flexWrap: "nowrap",
				padding: "3px 2px", borderTop: "1px solid var(--background-modifier-border)",
			});
			// 折叠（2026-10-15，用户要求）：组头整行可点 → 收起/展开该文件的条目。
			// 箭头 + 左侧色点先给「这是一组、可折叠」的视觉线索，长文件名的日子能一眼收起来。
			const caret = gHead.createSpan({ cls: "vc-obd-caret" });
			setIcon(caret, collapsed ? "chevron-right" : "chevron-down");
			const dot = gHead.createSpan({ cls: "vc-obd-group-dot" });
			// 允许的内联例外：色点颜色来自文件指纹（fileColor 哈希），不是设计令牌可枚举的值。
		// 设计系统只管“该怎么长”，不管“这个文件天生是什么色”。
		vis(dot, { background: fileColor(file) });
			// 单行结构（2026-10-29 BX-22 修订，推翻 2026-10-23 的两行方案）：
			// 箭头 + 色点 + 文档名（占满剩余宽度、**单行省略**）+ 「N 条 · 字数」+「＋」。
			// 两行方案在窄栏确实防挤压，但代价是组头 86.8px —— 一个 28 条的日子，
			// 光组头就吃掉 170px。改成单行 + ellipsis：窄栏只会截断文件名，不会竖排。
			// 完整路径在 title 里，需要看全时悬停即可。
			// 2026-12-03：去掉 "📄" emoji（线性图标铁律），改 setIcon；卡片化由 CSS 的 .is-card-* 接管。
			const fic = gHead.createSpan({ cls: "vc-obd-file-ico" });
			setIcon(fic, "file-text");
			gHead.addClass("is-card-head");
			// OBD-V3（2026-12-07 用户）：组头只显示**文档名**，不显示路径 ——
		// 390 宽里 "测试库/读书笔记/261016参考笔记.md" 会把名字本身挤没，
		// 用户原话「按文件时不需要显示路径，不然根本看不到文档名称」。
		// 完整路径仍写进 title，需要时悬停可看。
		const baseName = file.split("/").pop() || file;
		const name = gHead.createSpan({ text: baseName, cls: "ds-group__title vc-obd-group-name" });
			name.title = file;
			// 2026-12-08 删掉此处 vis() 内联 !important（手机15/桌面13 + nowrap + ellipsis）：
			// 它压过 CSS 的 15/600 与「允许换行」，实机文件名仍被截成「261016参考笔…」。字号与换行交给 ds-group__title。
			// 字数先占位（章节字数要读正文，异步补），补完再回填
			const meta = gHead.createSpan({
				text: `${items.length} 条 · … 字${collapsed ? " · 已折叠" : ""}`,
				cls: "ds-group__meta vc-obd-group-meta",
			});
			meta.dataset.wcFile = file;
			// 口径：当天该文件这几条**大纲章节**的篇幅合计（按行区间去重，不是整篇笔记）
			meta.title = "当天该文件这几条大纲章节的篇幅合计（每节含子节、已去重；不是整篇笔记）";
			const plus = gHead.createEl("button", { cls: "ds-btn vc-tool-btn vc-tool-btn-icon", attr: { "data-intent": "icon", "data-size": "sm" } });
			plus.title = `在 ${file} 下新建条目（日期=${this.selected}）`;
			plus.setAttribute("aria-label", `在 ${file} 下新建条目`);
			setIcon(plus, "plus");
			plus.addEventListener("click", (e) => {
				e.stopPropagation(); // 别让「＋新建」顺带把整组折叠了
				void this.addItemFlow(file);
			});

			const gBody = group.createDiv({ cls: "vc-obd-group-body is-card-body" });
			if (collapsed) gBody.addClass("is-collapsed");
			for (const ev of items) this.renderItem(gBody, ev);

			// 就地切换（不整篇重绘）：只动这一组的显隐 / 箭头 / 计数，滚动位置也不跳。
			// S1 I2：组头补键盘可达（Enter/Space 折叠），aria-expanded 同步折叠态。
			const toggleGroup = () => {
				const nowCollapsed = !this.collapsedFiles.has(file);
				if (nowCollapsed) this.collapsedFiles.add(file);
				else this.collapsedFiles.delete(file);
				gBody.toggleClass("is-collapsed", nowCollapsed);
				setIcon(caret, nowCollapsed ? "chevron-right" : "chevron-down");
				gHead.setAttribute("aria-expanded", nowCollapsed ? "false" : "true");
				meta.setText(this.groupMeta(items.length, Number(meta.dataset.words ?? "0"), nowCollapsed));
				this.persistCollapsed();
			};
			gHead.setAttribute("role", "button");
			gHead.tabIndex = 0;
			gHead.setAttribute("aria-expanded", collapsed ? "false" : "true");
			gHead.addEventListener("click", toggleGroup);
			gHead.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					toggleGroup();
				}
			});
		}

		// BH-44（2026-10-29）：条目少时下方一大片空白，观感像「没加载完」。
		// 给一行收尾说明，让空白有解释 —— 与文档划线 BX-18 同一策略（空白留着，但说明白）。
		if (dayEvents.length) {
			scroll.createDiv({ cls: "vc-obd-end", text: `共 ${dayEvents.length} 条大纲 · 已到末尾` });
		}

		await this.fillSectionWords(dayEvents);
	}

	/** 组头右侧元信息：条数 · 字数（折叠时补一句「已折叠」，避免用户以为条目丢了）。 */
	private groupMeta(count: number, words: number, collapsed: boolean): string {
		return `${count} 条 · ${fmtCount(words)} 字${collapsed ? " · 已折叠" : ""}`;
	}

	/** 折叠集合写进设置：侧栏视图会被重建，不持久化就会每次弹回展开。 */
	private persistCollapsed(): void {
		this.plugin.settings.outlineCollapsedFiles = [...this.collapsedFiles];
		void this.plugin.saveSettings();
	}

	/**
	 * 时间轴（2026-10-22 起，F-01 于 2026-12-08 加日期层）。
	 *
	 * ⚠️ 数据只能到「收录时刻」：`ChangelogEvent.createdAt` = 写入那一瞬的 `Date.now()`；
	 * 而 `date` 按设计只有年月日、不含时分（`core/outline-capture` 顶部红线）。所以这里明确是
	 * **收录时间轴**，不是写作时间轴 —— 批量收录（导入弹框 / 整篇补收）会让同一批 createdAt
	 * 完全相同；按小时分桶后它们与同一小时内的其他收录合为一段，段头「N 条 · M 篇」仍能反映这一段（或同批导入）的规模。
	 *
	 * F-01：外层按**日期**分组，日期内再按时刻分簇。之前只画选中日一天，时间轴和日历
	 * 是两套互不相干的时间尺度。现在范围可切 day / week / month，日期头只在跨天时出现
	 * ——单日时多一行日期头纯属噪音。日期从新到旧排，因为这里回答的是「最近发生了什么」，
	 * 和文件视图的字母序不同。
	 */
	private async renderTimeline(scroll: HTMLElement, events: ChangelogEvent[]): Promise<void> {
		const hint = scroll.createDiv({ cls: "vc-obd-tl-hint" });

		// written 模式的桶键本来就是「写于哪天」，已经是一次日期分组了；
		// 再在外面套一层收录日会把两层不同的时间尺度叠在一起（日期头 12-15、簇头 写于 10-23）。
		if (this.timelineBasis === "written") {
			hint.setText("按真实写作日分组（快照证据；没有证据的进「未知」）。想按写作日归档请用「补录条目…」。");
			await this.renderTlClusters(scroll, events);
			return;
		}

		const byDate = new Map<string, ChangelogEvent[]>();
		for (const e of events) {
			const d = this.dateOf(e);
			if (!byDate.has(d)) byDate.set(d, []);
			byDate.get(d)!.push(e);
		}
		const dates = [...byDate.keys()].sort().reverse();
		const multi = dates.length > 1;
		hint.setText(
			multi
				? `按日期分 ${dates.length} 天，新的在上；同一天内按小时分段。`
				: "按收录时刻排列（不是写作时间）；同一小时内的收录归为一段。",
		);

		for (const d of dates) {
			const items = byDate.get(d)!;
			if (multi) this.renderTlDateHead(scroll, d, items);
			await this.renderTlClusters(scroll, items);
		}
	}

	/** 日期头：跨度超过一天时才出现。 */
	private renderTlDateHead(parent: HTMLElement, date: string, items: ChangelogEvent[]): void {
		const files = new Set(items.map((e) => e.paths?.[0] ?? "(未指定文件)"));
		const head = parent.createDiv({ cls: "vc-obd-tl-date" });
		if (date === this.selected) head.addClass("is-sel");
		const d = new Date(`${date}T00:00:00`);
		const wd = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][d.getDay()] ?? "";
		head.createSpan({ cls: "vc-obd-tl-date-d", text: `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日` });
		head.createSpan({ cls: "vc-obd-tl-date-w", text: wd });
		head.createSpan({ cls: "vc-obd-tl-date-n", text: `${items.length} 条 · ${files.size} 篇` });
		head.title = "点击跳回这一天";
		head.setAttribute("role", "button");
		head.tabIndex = 0;
		head.setAttribute("aria-label", `跳回 ${date} 这一天`);
		head.addEventListener("click", () => this.focusDate(date));
		head.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				this.focusDate(date);
			}
		});
	}

	/** 单个日期内的时刻分簇（原来 renderTimeline 的全部逻辑）。 */
	private async renderTlClusters(scroll: HTMLElement, events: ChangelogEvent[]): Promise<void> {
		const written = this.timelineBasis === "written";
		const buckets = new Map<string, ChangelogEvent[]>();
		/** 桶标签的悬停说明。 */
		let label: (k: string) => string;

		if (written) {
			// 按**真实写作日**分组（2026-10-23）：取自快照证据，没有证据的进「未知」。
			// 只读不写——想把这些条目真的挪到写作日，用「补录条目…」。
			const hist = this.writeHistoryOf();
			const byPath = new Map<string, Set<string>>();
			for (const e of events) {
				const p = e.paths?.[0];
				const t = (e.note ?? "").trim();
				if (!p || !t) continue;
				let set = byPath.get(p);
				if (!set) {
					set = new Set<string>();
					byPath.set(p, set);
				}
				set.add(t);
			}
			const firsts = new Map<string, Map<string, string>>();
			if (hist.available) {
				for (const [p, titles] of byPath) firsts.set(p, await hist.firstWriteDates(p, [...titles]));
			}
			for (const e of events) {
				const p = e.paths?.[0] ?? "";
				const t = (e.note ?? "").trim();
				const d = p && t ? firsts.get(p)?.get(t) : undefined;
				const key = d ?? "未知";
				if (!buckets.has(key)) buckets.set(key, []);
				buckets.get(key)!.push(e);
			}
			label = (k) => (k === "未知" ? "没有快照证据能证明写作日" : `写于 ${k}`);
		} else {
			for (const e of events) {
				const key = typeof e.createdAt === "number" && e.createdAt > 0 ? hourBucket(e.createdAt) : "未知";
				if (!buckets.has(key)) buckets.set(key, []);
				buckets.get(key)!.push(e);
			}
			label = (k) => (k === "未知" ? "这些条目没有记录收录时刻（老数据）" : `收录于 ${k}`);
		}

		const keys = [...buckets.keys()].filter((k) => k !== "未知").sort();
		if (buckets.has("未知")) keys.push("未知");

		for (const key of keys) {
			const items = buckets.get(key)!;
			const row = scroll.createDiv({ cls: "vc-obd-tl-row" });

			const time = row.createDiv({ cls: "vc-obd-tl-time", text: key });
			time.title = label(key);

			const rail = row.createDiv({ cls: "vc-obd-tl-rail" });
			rail.createSpan({ cls: "vc-obd-tl-dot" });

			// 2026-12-08 信息层级重排：
			// 原来 time 在 36px 网格列里，只能压到 11px 字号；卡片又从第二列开始，左边白空一整列。
			// 改成「簇头一行（时间 + N 条·M 篇）+ 卡片整宽」，时间回到 20px。
			const files = [...new Set(items.map((e) => e.paths?.[0] ?? "(未指定文件)"))];
			// 261201：单文件来源不是「分组」，不该占分组的字号和权重
			if (files.length > 1) row.addClass("is-group");
			// 2026-12-16：分桶从「分钟」放宽到「小时」后，>3 就折叠会让一个普通活跃小时
			// （如 20:00–20:17 的 11 条）默认只剩段头；阈值放宽到 12，只折叠真正的大批量。
			const collapsible = items.length > COLLAPSE_BUCKET_ITEMS;
			const head = row.createDiv({ cls: "vc-obd-tl-head" });
			head.createSpan({ cls: "vc-obd-tl-count", text: `${items.length} 条 · ${files.length} 篇` });
			const body = row.createDiv({ cls: "vc-obd-tl-body" });
			const list = body.createDiv({ cls: "vc-obd-tl-list" });
			if (collapsible) {
				// 一簇 21 条时默认收起：时间轴的作用是"看清什么时候进来了什么"，不是再摊一遍列表
				list.addClass("is-collapsed");
				head.addClass("is-toggle");
				head.title = "点开这一簇";
				// S1 I2：簇头补键盘可达；aria-expanded 同步开合。
				head.setAttribute("role", "button");
				head.tabIndex = 0;
				head.setAttribute("aria-expanded", "false");
				const toggleCluster = () => {
					const nowOpen = list.classList.contains("is-collapsed");
					list.toggleClass("is-collapsed", !nowOpen);
					head.toggleClass("is-open", nowOpen);
					head.title = nowOpen ? "收起这一簇" : "点开这一簇";
					head.setAttribute("aria-expanded", nowOpen ? "true" : "false");
				};
				head.addEventListener("click", toggleCluster);
				head.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						toggleCluster();
					}
				});
			}
			// V4（2026-12-16）：按时间模式以时间为核心，不再在每个时刻簇里套一层文档卡；
			// 条目直接平铺，来源文档短名收进每条的信息行（renderItem 传 showFile=true）。
			// 「按文档分组」只发生在 groupMode === "file" 的 renderTree。
			for (const ev of items) this.renderItem(list, ev, true);
		}
	}

	/**
	 * 疑似「旧文档被整篇收录到这一天」的条目：文件创建日 ≠ 本视图选中的日期，且带 level
	 * （level 只有「大纲收录」会写，手动新建的条目没有 → 天然排除，不会误伤）。
	 * 只用于**生成预览清单**，删除必须用户在弹窗里逐条勾选确认。
	 */
	private misdatedEntries(events: ChangelogEvent[]): ChangelogEvent[] {
		return events.filter((e) => {
			if (typeof e.level !== "number") return false;
			const p = e.paths?.[0];
			if (!p) return false;
			const f = this.app.vault.getAbstractFileByPath(p);
			if (!(f instanceof TFile)) return false;
			return dateKey(new Date(f.stat.ctime)) !== this.selected;
		});
	}

	/** 读某文件的节（内存缓存，mtime 变了才重读正文）。 */
	private async sectionsOfPath(
		path: string,
	): Promise<{ sections: CaptureSection[]; lines: string[]; mtime: number } | null> {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) return null;
		const hit = this.wordsCache.get(path);
		if (hit && hit.mtime === f.stat.mtime) return hit;
		let text = "";
		try {
			text = await this.app.vault.cachedRead(f);
		} catch {
			return null;
		}
		const maxLevel = this.plugin.settings.outlineCaptureMaxLevel ?? 3;
		const rec = { mtime: f.stat.mtime, sections: parseSections(text, maxLevel), lines: text.split(/\r?\n/) };
		this.wordsCache.set(path, rec);
		return rec;
	}

	/**
	 * 把「每一条目对应章节的篇幅」填进 DOM（2026-10-22 修字数口径）。
	 *
	 * 为什么异步：要读当天涉及的文件正文才知道每节多长，不能卡住首屏。
	 * 为什么按行区间去重：一节包含它的子节，若 H1 和它的 H2 这一天都收了条目，直接相加会把子节算两遍。
	 * 找不到标题时显示「—」而不是 0：文件被改名 / 删掉这一节时，0 字会让人以为那节是空的。
	 */
	private async fillSectionWords(dayEvents: ChangelogEvent[]): Promise<void> {
		const seq = this.renderSeq;
		const byFile = new Map<string, ChangelogEvent[]>();
		for (const e of dayEvents) {
			const p = e.paths?.[0];
			if (!p) continue;
			if (!byFile.has(p)) byFile.set(p, []);
			byFile.get(p)!.push(e);
		}

		const elByEid = new Map<string, HTMLElement>();
		for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".vc-obd-item-wc"))) {
			const id = el.dataset.eid;
			if (id) elByEid.set(id, el);
		}

		let total = 0;
		let staleCount = 0;
		for (const [path, items] of byFile) {
			const rec = await this.sectionsOfPath(path);
			if (this.closed || seq !== this.renderSeq) return; // 已经重绘过，别把旧数字写回新 DOM
			const used = new Map<string, number>();
			const ranges: Array<{ line: number; end: number }> = [];
			for (const ev of items) {
				const title = (ev.note ?? "").trim();
				const nth = used.get(title) ?? 0;
				used.set(title, nth + 1);
				// 同一文件里两节同名时按出现顺序对号，不会两条都指向第一节
				const same = rec ? rec.sections.filter((s) => s.title === title) : [];
				const sec = same.length > 0 ? same[Math.min(nth, same.length - 1)] : null;
				const el = elByEid.get(ev.id);
				if (!el) continue;
				if (sec) {
					ranges.push({ line: sec.line, end: sec.end });
					el.setText(`${fmtCount(sec.words)} 字`);
				} else {
					staleCount++;
					this.markStaleWordCount(el, ev, path);
				}
			}
			const fileWords = rec && ranges.length > 0 ? countWordsInRanges(rec.lines, mergeSectionRanges(ranges)) : 0;
			total += fileWords;
			const meta = Array.from(this.contentEl.querySelectorAll<HTMLElement>("[data-wc-file]")).find(
				(n) => n.dataset.wcFile === path,
			);
			if (meta) {
				meta.dataset.words = String(fileWords);
				const collapsed = this.collapsedFiles.has(path);
				const staleGroup = !(rec && ranges.length > 0);
				meta.setText(
					!staleGroup
						? this.groupMeta(items.length, fileWords, collapsed)
						: `${items.length} 条 · 已失效 · 点条目处理${collapsed ? " · 已折叠" : ""}`,
				);
				if (staleGroup) {
					meta.title = "这些标题在正文里已找不到，可能是改名或删除。点条目上的「已失效 · ?」可查看原因、重新扫描或从大纲移除。";
				}
			}
		}

		const totalEl = this.contentEl.querySelector<HTMLElement>("[data-wc-total]");
		if (totalEl) {
			const head = totalEl.dataset.wcHead ?? "";
			// 2026-11-19 用户反馈：残影只标右侧小字容易误判「那天真的写过」。概要与整行一起标，
			// 一进视图就知道这天有几条已失效；0 条时不多占一个字。
			totalEl.setText(`${head}${fmtCount(total)} 字${staleCount ? ` · ${staleCount} 条已失效` : ""}`);
			totalEl.toggleClass("is-has-stale", staleCount > 0);
			if (staleCount > 0) {
				totalEl.title =
					`其中 ${staleCount} 条大纲的标题在正文里已找不到（改名/删除后的残影），已用陶土色删除线标出；` +
					`点条目右侧「已失效 · ?」或「⋯ → 清理失效条目…」处理。`;
			}
		}
	}

	/** 真实写作日还原器（懒建：没有快照后端时 available=false，UI 就不出现入口）。 */
	private writeHistory: OutlineWriteHistory | null = null;

	private writeHistoryOf(): OutlineWriteHistory {
		if (!this.writeHistory) {
			const backend = (this.plugin.snapshot ?? null) as unknown as SnapshotHistoryLike | null;
			this.writeHistory = new OutlineWriteHistory(backend, this.plugin.settings.outlineCaptureMaxLevel ?? 3);
		}
		return this.writeHistory;
	}

	/**
	 * 「按写作日重排」：把记错日期的条目改回**快照里那一节真正出现的那天**（2026-10-23）。
	 *
	 * 为什么必须先看再改：判定依据是"标题在某个版本里第一次出现"。若那一节后来被删了、
	 * 或 blob 被保留策略回收，就**没有证据**，此时保持原日期（宁可不改，也不乱挪）。
	 */
	// ── 补录条目（2026-10-23）────────────────────────────────────

	/**
	 * 只读扫描：对「已经有过条目的文件」用快照链取每个标题的真实写作日，
	 * 再挑出窗口内（默认最近 7 天）**没有条目**的那些。
	 *
	 * 候选范围刻意限定为"有条目记录的文件"：补录要解决的是老文件漏收录，
	 * 而不是把全库每个文件都扫一遍（那是整理台的活，且太慢）。
	 */
	private async scanBackfill(): Promise<BackfillItem[]> {
		const hist = this.writeHistoryOf();
		if (!hist.available) {
			new Notice("没有本地快照历史，找不到真实写作日（设置里把「后端策略」改成快照即可）");
			return [];
		}
		const days = Math.max(1, Math.floor(this.plugin.settings.outlineBackfillDays ?? 7));
		const now = new Date();
		const to = dateKey(now);
		const from = dateKey(new Date(now.getTime() - (days - 1) * 86_400_000));
		let events: ChangelogEvent[] = [];
		try {
			events = await this.plugin.events.load();
		} catch {
			new Notice("读取大纲条目失败");
			return [];
		}
		const live = events.filter((e) => e.status !== "ignored");
		const has = new Set<string>();
		const byPath = new Map<string, Set<string>>();
		for (const e of live) {
			const p = e.paths?.[0];
			const title = (e.note ?? "").trim();
			if (!p) continue;
			has.add(`${this.dateOf(e)}|${p}|${title}`);
			let set = byPath.get(p);
			if (!set) {
				set = new Set<string>();
				byPath.set(p, set);
			}
			if (title) set.add(title);
		}
		const inputs: BackfillInput[] = [];
		for (const [path, titles] of byPath) {
			const dates = await hist.firstWriteDates(path, [...titles]);
			if (dates.size > 0) inputs.push({ path, dates });
		}
		return planBackfill(inputs, (d, p, t) => has.has(`${d}|${p}|${t}`), { from, to });
	}

	/** 入口：扫描 → 有缺口才开预览模态；没有就给明确反馈（规范验收标准 5）。 */
	async openBackfill(): Promise<void> {
		const plan = await this.scanBackfill();
		if (plan.length === 0) {
			new Notice("没有可补录的条目（窗口内该有的标题都已收录）");
			return;
		}
		const modal = new OutlineBackfillModal(this.app, plan);
		const picked = modal.waitForChoice();
		modal.open();
		const chosen = await picked;
		if (chosen.length === 0) return;
		await this.applyBackfill(chosen);
	}

	/** 执行：逐条按「收录这天」同款形状写条目，再刷新视图。 */
	private async applyBackfill(items: BackfillItem[]): Promise<void> {
		let done = 0;
		for (const it of items) {
			try {
				const ev: ChangelogEvent = {
					id: (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
						`ev-${Date.now()}-${Math.random().toString(36).slice(2)}`,
					type: "custom",
					date: it.date,
					paths: [it.path],
					note: it.title,
					createdAt: Date.now(),
					source: "backfill",
				};
				await this.plugin.events.add(ev);
				done++;
			} catch (e) {
			  /* 单条失败不影响其余 */
			  swallow('views/outline-by-date-view:silent', e)
			}
		}
		new Notice(`已补录 ${done} / ${items.length} 条`);
		await this.render();
	}

	private async openRedate(dayEvents: ChangelogEvent[]): Promise<void> {
		const hist = this.writeHistoryOf();
		if (!hist.available) {
			new Notice("没有本地快照历史，还原不了写作日（设置里把「后端策略」改成快照即可）");
			return;
		}
		const byFile = new Map<string, ChangelogEvent[]>();
		for (const e of dayEvents) {
			const p = e.paths?.[0];
			if (!p) continue;
			if (!byFile.has(p)) byFile.set(p, []);
			byFile.get(p)!.push(e);
		}

		const plans: RedatePlan[] = [];
		for (const [path, items] of byFile) {
			const titles = items.map((e) => (e.note ?? "").trim());
			const first = await hist.firstWriteDates(path, titles);
			for (const ev of items) {
				const real = first.get((ev.note ?? "").trim());
				// 只改"有证据且和当前这天不同"的；没证据的保持原样（不猜测）
				if (real && real !== this.selected) plans.push({ ev, to: real });
			}
		}
		if (plans.length === 0) {
			new Notice("这些条目已经在它们的写作日上了（或没有快照证据可还原）");
			return;
		}
		const modal = new OutlineRedateModal(this.app, this.selected, plans);
		const choice = modal.waitForChoice();
		modal.open();
		const picked = await choice;
		if (picked.length > 0) await this.applyRedate(picked);
	}

	/** 执行重排：只改 `date`，其它字段（note / paths / createdAt）一律不动。 */
	private async applyRedate(plans: RedatePlan[]): Promise<void> {
		let done = 0;
		for (const p of plans) {
			try {
				await this.plugin.events.update(p.ev.id, { date: p.to });
				done++;
			} catch (e) {
			  /* 单条失败不阻断其余 */
			  swallow('views/outline-by-date-view:silent', e)
			}
		}
		new Notice(`已把 ${done} 条条目改到真实写作日`);
		await this.render();
	}

	/** 打开清理预览框；用户确认后逐条删除（只删 events.json 里的条目，绝不碰笔记正文）。 */
	private async openCleanup(
		suspects: ChangelogEvent[],
		copy?: { title: string; tip: string },
	): Promise<void> {
		const modal = new OutlineCleanupModal(this.app, this.selected, suspects, copy);
		const choice = modal.waitForChoice();
		modal.open();
		const ids = await choice;
		if (!ids.length) return;
		let done = 0;
		for (const id of ids) {
			try {
				await this.plugin.events.remove(id);
				done++;
			} catch (e) {
			  /* 单条失败不阻断其余（与「撤销上次收录」同策略） */
			  swallow('views/outline-by-date-view:silent', e)
			}
		}
		new Notice(`已删除 ${done} 条条目`);
		await this.render();
	}

	/**
	 * 「清理失效条目」：挑出当天的条目里，标题在正文中**已找不到**的那些（改名/删除后的残影），
	 * 进预览框逐条确认后删除（2026-10-31 用户拍板：只标记、手动清，不自动删）。
	 *
	 * 判定与 `fillSectionWords` 的「已失效」口径一致：读当前正文，标题精确匹配不到就算失效。
	 * 文件被删 / 被移走也归入失效（条目无从定位）。
	 */
	private async openStaleCleanup(dayEvents: ChangelogEvent[]): Promise<void> {
		const byFile = new Map<string, ChangelogEvent[]>();
		for (const e of dayEvents) {
			const p = e.paths?.[0];
			if (!p) {
				// 没关联文件的条目同样无从定位
				if (!byFile.has("")) byFile.set("", []);
				byFile.get("")!.push(e);
				continue;
			}
			if (!byFile.has(p)) byFile.set(p, []);
			byFile.get(p)!.push(e);
		}

		const stale: ChangelogEvent[] = [];
		for (const [path, items] of byFile) {
			const rec = path ? await this.sectionsOfPath(path) : null;
			const titles = new Set((rec?.sections ?? []).map((s) => s.title));
			for (const ev of items) {
				const title = (ev.note ?? "").trim();
				if (!rec || !title || !titles.has(title)) stale.push(ev);
			}
		}

		if (stale.length === 0) {
			new Notice("这一天没有失效条目：每条都能在正文里找到对应标题");
			return;
		}
		await this.openCleanup(stale, {
			title: `清理 ${this.selected} 的失效条目`,
			tip:
				"这些条目的标题在正文里已经找不到了（被改名或删除），字数没法计算。\n" +
				"想保留「那天写过什么」就不勾它；只删除大纲条目，不会改动任何笔记正文。",
		});
	}

	private renderItem(parent: HTMLElement, ev: ChangelogEvent, showFile = false): void {
		const wrap = parent.createDiv({ cls: "vc-obd-item" });
		// 视觉打磨（2026-10-22，用户：希望「更舒适」）：
		//  ① 去掉整行静态灰底 + 每条目一根 3px 色条 —— 一个文件 21 条时，21 个灰块连成一堵墙，
		//     21 根同色条更是纯噪音（组头已有色点标识来源）。改为只用 hover 出底（CSS）。
		//  ② 按标题层级缩进：H1 起手，每级右移 16px —— 「文档标题 → 小节 → 子项」的结构一眼能读出来。
		//     2026-10-29 BX-21：12px/级在 400px 侧栏里几乎看不出来（用户验收原话「H2/H3 无缩进层级」），
		//     加到 16px/级；实测 H1=6 / H2=22 / H3=38，缩进差在半行以内就能分辨。
		const lvRaw = typeof ev.level === "number" && ev.level >= 1 && ev.level <= 6 ? Math.round(ev.level) : 1;
		wrap.dataset.lv = String(lvRaw);
		lay(wrap, {
			// 2026-12-07 三行堆叠真因：flex-wrap:wrap + 标题 flex-basis:auto。
			// 标题的 max-content 一旦超过剩余宽度，整块就折到下一行 —— 于是「H2 徽标独占第一行、
			// 标题第二行、字数第三行」（用户窄栏截图）。同一份代码在 587px 宽下又恰好排得开，
			// 同视图出现两种语法。这里改成**永不换行**：徽标 | 标题（≤2 行 clamp）| 字数右列。
			display: "flex", alignItems: "flex-start", flexWrap: "wrap", gap: "2px 8px",
			// OBD-V3（2026-12-07）：行距与圆角归到设计系统档位 —— 上下 6 / 圆角 8。
			// 层级缩进 18px/级（H1 起手 0）：390 窄栏里 12 与 16 都看不出差，18 刚好半格。
			// OBD-V3.1：行距用**行内 padding** 而不是行间 margin ——
			// margin 会在每两行之间留 5px 缝，自绘的竖轨就断成虚线（用户「看不到分割线」）。
			// 上 10 / 下 6：既有呼吸，又让相邻行的轨道首尾相接成一条实线。
			padding: "10px 8px 6px", borderRadius: "8px",
			paddingLeft: `${lvRaw > 1 ? 18 + Math.min(lvRaw - 2, 2) * 18 : 0}px`,
			cursor: "pointer",
		});
		// 整行点击跳转（2026-11-27 用户要求：取消 ↗ 按钮、点整行即跳）。
		// 边界：失效标签 el.onclick / 右键菜单均 stopPropagation，不会误跳。
		wrap.setAttribute("role", "button"); wrap.tabIndex = 0;
		wrap.setAttribute("aria-label", `${ev.note ?? "空条目"}，回车跳转到笔记`);
		wrap.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void this.jumpToEntry(ev); }
		});
		wrap.addEventListener("click", () => void this.jumpToEntry(ev));

		// V4（2026-12-16）：标题独占第一行（最多两行，CSS clamp）；徽标 / 来源 / 字数
		// 统一收进第二行 .vc-obd-item-meta，长标题不再把徽标和字数挤成第三行。
		const note = wrap.createSpan({ cls: "vc-obd-item-title", text: ev.note ?? "（空条目）" });
		// 2026-12-08 只保留布局（flex 分配 / 指针），字号·字重·行高交回 CSS。
		lay(note, {
			flex: "1 1 100%",
			minWidth: "0",
			cursor: "pointer",
		});

		const meta = wrap.createDiv({ cls: "vc-obd-item-meta" });

		// 等级徽标（2026-10-15，用户要求）：H1/H2/H3 一眼看出这条大纲的层级。
		// 只有「大纲收录」写进来的条目带 level；手动新建的没有 → 就不显示，不硬凑。
		if (typeof ev.level === "number" && ev.level >= 1 && ev.level <= 6) {
			const lv = meta.createSpan({ cls: "vc-obd-lv", text: `H${ev.level}` });
			lv.title = `标题层级 H${ev.level}（收录时的原始层级，不随正文后续改动变化）`;
		}

		// V4：按时间模式（showFile=true）每条直接带来源文档短名，不显示路径，完整路径在 title；
		// 按文件模式外层已有文档组头，不重复渲染。
		if (showFile) {
			const filePath = ev.paths?.[0];
			if (filePath) {
				const src = meta.createSpan({ cls: "vc-obd-item-src" });
				const srcIco = src.createSpan({ cls: "vc-obd-item-src-ico" });
				setIcon(srcIco, "file-text");
				const srcName = src.createSpan({ cls: "vc-obd-item-src-name", text: shortName(filePath) });
				srcName.title = filePath;
			}
		}
		note.title =
			(ev.note ?? "（空条目）") +
			"\n点击跳转到笔记中的位置（编辑内容请右键）" +
			(ev.type !== "custom" ? `（${EVENT_META[ev.type]?.label ?? ev.type}）` : "");

		// 跳转到该条目在笔记中的位置（用户 2026-10-15：跨时间大纲要能跳转，不能只读）
		// 2026-11-29：时间轴也有来源分组头了，条目不再重复标文件名（用户明确要求去掉）。
		// showFile 参数保留以兼容调用签名，但不再渲染 .vc-obd-item-file。

		// 2026-11-27：↗ 跳转按钮已移除——整行点击即跳转（见 wrap.addEventListener("click")）。

		// 字数先占位，等 fillSectionWords() 读完正文算出**这一节**的篇幅再回填。
		// 口径（2026-10-22 修正）：显示的是标题下面这段正文 + 子节的字数，不是标题本身的字数
		// —— 之前显示 "3 字" 就是因为只数了 `读书-08` 这几个字，用户当场发现不对。
		const wc = meta.createSpan({ text: "…", cls: "vc-obd-item-wc" });
		wc.dataset.eid = ev.id;
		// 2026-12-08：字数原本整块靠 vis() 内联 !important（12/11px、faint、右对齐列），
		// 而 styles.css:16601 的 .vc-obd-item-wc 是个空规则 —— 样式根本不在 CSS 里。
		// 现在全部移交 obd.css V3.19（列宽 3.2em 被 s7-outline-density 测试锁定，值不变）。
		wc.title = "这一节的篇幅（含子节与标题行），不是标题本身的字数，也不是今天新增的字数";

		// 打磨（2026-10-15）：行内不再放「× 删除」——用户不会随手删内容，× 反而碍眼且容易误点。
		// 编辑/删除收进右键菜单：既清掉视觉噪音，又保留「误建条目可清」的退路。
		wrap.addEventListener("contextmenu", (e: MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			const menu = new Menu();
			menu.addItem((it) => it.setTitle("编辑内容").setIcon("pencil").onClick(() => void this.editItem(ev)));
			menu.addItem((it) => it.setTitle("删除该条目").setIcon("trash").onClick(() => void this.deleteItem(ev.id)));
			// Menu 在同一 tick 同步弹出会被立刻关掉（已知平台坑），延到下一 tick
			// 用全局 setTimeout（非 window.*）：本文件可能被单测 require，node 环境没有 window（规范 §26）
			setTimeout(() => { if (!wrap.isConnected) return; menu.showAtMouseEvent(e); }, 0);
		});
	}

	/** 跳转到该条目对应的笔记，并尽量把光标/视口落到匹配的标题行。 */
	private async jumpToEntry(ev: ChangelogEvent): Promise<void> {
		const path = ev.paths[0];
		if (!path) {
			new Notice("该条目未关联文件");
			return;
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice(`文件不存在或已删除：${path}`);
			return;
		}
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(file);
		// 条目 note 多是大纲标题原文：据此定位标题行（精确 → 包含 → 放弃，绝不猜错位置硬跳）
		const heading = (ev.note ?? "").replace(/^#+\s*/, "").trim();
		if (!heading) return;
		const hs = this.app.metadataCache.getFileCache(file)?.headings ?? [];
		const hit =
			hs.find((h) => h.heading === heading) ??
			hs.find((h) => h.heading.includes(heading) || heading.includes(h.heading));
		if (!hit) return; // 找不到对应标题（改名/删除）就只打开文件，不硬跳
		const view = leaf.view instanceof MarkdownView ? leaf.view : null;
		const editor = view?.editor;
		if (!editor) return;
		const line = hit.position.start.line;
		editor.setCursor({ line, ch: 0 });
		editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
	}

	// ── 新建 / 编辑 / 删除（方案 A：全走 ChangelogEvent，不碰文件正文）──

	private async addItemFlow(presetFile?: string): Promise<void> {
		let path: string | null = presetFile ?? null;
		if (!path) {
			const def = this.app.workspace.getActiveFile()?.path ?? "";
			path = await promptText(this.plugin, {
				title: "新建大纲条目",
				label: "所属文件（相对 vault 路径，如 日记/2026-10-09.md）",
				placeholder: "path/to/file.md",
				initial: def,
			});
			if (!path) return;
			path = path.trim();
			if (!path) return;
		}
		const note = await promptText(this.plugin, {
			title: "新建大纲条目",
			label: `条目内容（将带上隐藏日期标记 ${this.selected}）`,
			placeholder: "例如：散步 30 分钟",
		});
		if (note == null) return;
		if (!note.trim()) {
			new Notice("条目内容为空，未创建。");
			return;
		}
		const ev: ChangelogEvent = {
			id: (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ?? `ev-${Date.now()}-${Math.random().toString(36).slice(2)}`,
			type: "custom",
			date: this.selected,
			paths: [path],
			note: note.trim(),
			createdAt: Date.now(),
			source: "manual",
		};
		await this.plugin.events.add(ev);
		new Notice(`已在 ${this.selected} 记入「${path}」的条目。`);
		await this.render();
	}

	private async editItem(ev: ChangelogEvent): Promise<void> {
		const note = await promptText(this.plugin, {
			title: "编辑大纲条目",
			label: "条目内容",
			initial: ev.note ?? "",
		});
		if (note == null) return;
		if (!note.trim()) {
			// 内容清空 = 删除该条目（用户显式动作，给一次原生确认兜底）
			if (window.confirm("内容已清空，将删除该条目。确认？")) await this.deleteItem(ev.id);
			return;
		}
		await this.plugin.events.update(ev.id, { note: note.trim() });
		await this.render();
	}

	/** VC-20：把「已失效」从纯文字变成可解释、可重扫、可移除的入口。 */
	private markStaleWordCount(el: HTMLElement, ev: ChangelogEvent, path: string): void {
		const why = "正文里找不到这个标题了（可能被改名或删除），没法算这一节的字数。";
		el.setText("已失效 · ?");
		el.addClass("is-stale");
		// 2026-11-19 用户反馈：只在最右侧小字标「已失效」，扫标题列表时仍会被误当成真实大纲。
		// 整行一起标（⚠ + 陶土底色 + 左条 + 标题删除线），一眼可辨「这条正文里已经没有了」。
		el.parentElement?.addClass("is-stale");
		el.setAttribute("role", "button");
		el.tabIndex = 0;
		el.title = `${why}\n点这里：查看原因 / 重新扫描 / 从大纲移除这一条。`;
		el.setAttribute("aria-label", `已失效：${why} 按回车可处理`);
		const open = (x: number, y: number): void => {
			const menu = new Menu();
			menu.addItem((it) =>
				it.setTitle("为什么已失效").setIcon("help-circle").onClick(() => new Notice(why)),
			);
			menu.addItem((it) =>
				it
					.setTitle("重新扫描这篇")
					.setIcon("refresh-cw")
					.onClick(() => {
						this.wordsCache.delete(path);
						void this.render();
					}),
			);
			menu.addItem((it) =>
				it
					.setTitle("从大纲移除这一条…")
					.setIcon("trash")
					.onClick(() =>
						void this.openCleanup([ev], {
							title: "清理这条失效条目",
							tip: "只删除大纲条目，不改动任何笔记正文。想保留「那天写过什么」就取消。",
						}),
					),
			);
			const mouseEv = new MouseEvent("contextmenu", { clientX: x, clientY: y, bubbles: true });
			setTimeout(() => menu.showAtMouseEvent(mouseEv), 0);
		};
		el.onclick = (e) => {
			e.preventDefault();
			e.stopPropagation();
			open(e.clientX, e.clientY);
		};
		el.onkeydown = (e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				e.stopPropagation();
				const r = el.getBoundingClientRect();
				open(r.left, r.bottom);
			}
		};
	}

	private async deleteItem(id: string): Promise<void> {
		await this.plugin.events.remove(id);
		await this.render();
	}
}

/** 一条重排建议：把 `ev` 的日期改到 `to`（依据 = 快照里这一节在 `to` 这天第一次出现）。 */
interface RedatePlan {
	ev: ChangelogEvent;
	to: string;
}

/**
 * 「按写作日重排」预览框（2026-10-23）。
 *
 * 为什么先看再改：依据是"标题在某版本第一次出现"，属于**推断**。
 * 让用户逐条确认，既能顺手去掉误判，也避免"条目突然不见了"的恐慌（它只是换了一天）。
 * 只改 `date`，`note` / `paths` / `createdAt` 一律不动。
 */
class OutlineRedateModal extends ModalShell {
	private picked = new Set<string>();
	private settled = false;
	private finish: (plans: RedatePlan[]) => void = () => {};

	constructor(
		app: App,
		private readonly from: string,
		private readonly plans: RedatePlan[],
	) {
		super(app);
		for (const p of plans) this.picked.add(p.ev.id); // 默认全选：这批本来就是记错日的
	}

	/** 选中的建议（供调用方执行）。 */
	selection(): RedatePlan[] {
		return this.plans.filter((p) => this.picked.has(p.ev.id));
	}

	/** 等用户决定：确认 → 选中的建议；取消/关闭 → 空数组。 */
	waitForChoice(): Promise<RedatePlan[]> {
		return new Promise((resolve) => {
			this.finish = (picked) => {
				if (this.settled) return;
				this.settled = true;
				resolve(picked);
			};
		});
	}

	onOpen(): void {
		// P9（2026-12-05）：收进外壳。说明进正文，计数与出口进底栏（原来底栏是自建 div）。
		this.contentEl.addClass("vc-obd-clean");
		const body = this.buildShell(`把 ${this.from} 的条目改回真实写作日`, "calendar-clock", { size: "lg" });
		body.createEl("p", {
			cls: "vc-obd-clean-tip",
			text:
				"依据：快照版本链里，这一节**第一次出现**的那天（不是收录那天）。" +
				"只改日期，其它不动；没有快照证据的条目不会出现在这里。",
		});

		const list = body.createDiv({ cls: "vc-obd-clean-list" });
		for (const p of this.plans) {
			const row = list.createEl("label", { cls: "vc-obd-clean-row" });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.checked = true;
			cb.addEventListener("change", () => {
				if (cb.checked) this.picked.add(p.ev.id);
				else this.picked.delete(p.ev.id);
				refresh();
			});
			const main = row.createSpan({ cls: "vc-obd-clean-main" });
			main.createSpan({ cls: "vc-obd-clean-title", text: p.ev.note ?? "（空条目）" });
			main.createSpan({ cls: "vc-obd-clean-lv", text: `${this.from} → ${p.to}` });
			row.createSpan({ cls: "vc-obd-clean-file", text: shortName(p.ev.paths?.[0] ?? "") });
		}

		const count = this.footEl.createDiv({ cls: "vc-obd-clean-count" });
		const spacer = this.footEl.createDiv({ cls: "vc-obd-clean-fill" });
		spacer.style.flex = "1";
		const cancel = this.footEl.createEl("button", { text: "取消" });
		cancel.addEventListener("click", () => this.close());
		const ok = this.footEl.createEl("button", { cls: "mod-warning" });
		ok.addEventListener("click", () => {
			this.finish(this.plans.filter((p) => this.picked.has(p.ev.id)));
			this.close();
		});

		const refresh = (): void => {
			count.setText(`已选 ${this.picked.size} / ${this.plans.length} 条`);
			ok.setText(`改到写作日（${this.picked.size} 条）`);
			ok.disabled = this.picked.size === 0;
		};
		refresh();
	}

	onClose(): void {
		this.contentEl.empty();
		this.finish([]);
	}
}

/**
 * 「清理可疑条目」预览框（2026-10-22）。
 *
 * 为什么一定要预览 + 逐条勾选：判定依据是「文件创建日 ≠ 该天」，这能抓住"旧文档被整篇收录"，
 * 但**也可能误伤**「今天确实在老笔记里新增了一节」。所以默认全选、允许取消，且不提供"一键静默删"。
 * 只删 `events.json` 里的条目，绝不触碰笔记正文。
 */
class OutlineCleanupModal extends ModalShell {
	private picked = new Set<string>();
	private settled = false;
	private finish: (ids: string[]) => void = () => {};

	constructor(
		app: App,
		private readonly date: string,
		private readonly items: ChangelogEvent[],
		/** 文案可换（2026-10-31）：同一个预览框既用于「日期可疑」，也用于「标题已失效」。 */
		private readonly copy?: { title: string; tip: string },
	) {
		super(app);
		for (const it of items) this.picked.add(it.id);
	}

	/** 等用户做出选择：确认 → 返回选中的 id；取消/关闭 → 空数组。 */
	waitForChoice(): Promise<string[]> {
		return new Promise((resolve) => {
			this.finish = (ids) => {
				if (this.settled) return;
				this.settled = true;
				resolve(ids);
			};
		});
	}

	onOpen(): void {
		// P9（2026-12-05）：收进外壳。删条目是破坏性动作 → 壳头走危险档（红收边），
		// 「删除选中的 N 条」仍在底栏最右，计数实时更。
		this.contentEl.addClass("vc-obd-clean");
		const body = this.buildShell(this.copy?.title ?? `清理 ${this.date} 的可疑条目`, "eraser", {
			size: "lg",
			danger: true,
		});
		body.createEl("p", {
			cls: "vc-obd-clean-tip",
			text:
				this.copy?.tip ??
				"这些条目的**文件创建日不是这一天**，多半是「旧文档被整篇标题收录」。若你今天确实在该文档里新增了某个标题，请取消勾选它。" +
					"（只删除大纲条目，不会改动任何笔记正文）",
		});

		const list = body.createDiv({ cls: "vc-obd-clean-list" });
		for (const it of this.items) {
			const row = list.createEl("label", { cls: "vc-obd-clean-row" });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.checked = true;
			cb.addEventListener("change", () => {
				if (cb.checked) this.picked.add(it.id);
				else this.picked.delete(it.id);
				refresh();
			});
			const main = row.createSpan({ cls: "vc-obd-clean-main" });
			if (typeof it.level === "number") {
				main.createSpan({ cls: "vc-obd-clean-lv", text: `H${it.level}` });
			}
			main.createSpan({ cls: "vc-obd-clean-title", text: it.note ?? "（空条目）" });
			row.createSpan({ cls: "vc-obd-clean-file", text: shortName(it.paths?.[0] ?? "") });
		}

		const count = this.footEl.createDiv({ cls: "vc-obd-clean-count" });
		const spacer = this.footEl.createDiv({ cls: "vc-obd-clean-fill" });
		spacer.style.flex = "1";
		const cancel = this.footEl.createEl("button", { text: "取消" });
		cancel.addEventListener("click", () => this.close());
		const ok = this.footEl.createEl("button", { cls: "mod-warning" });
		ok.addEventListener("click", () => {
			this.finish([...this.picked]);
			this.close();
		});

		const refresh = (): void => {
			count.setText(`已选 ${this.picked.size} / ${this.items.length} 条`);
			ok.setText(`删除选中的 ${this.picked.size} 条`);
			ok.disabled = this.picked.size === 0;
		};
		refresh();
	}

	onClose(): void {
		this.contentEl.empty();
		this.finish([]);
	}
}

/** 补录预览模态：按天分组列出待补条目，默认全选，可逐条取消。 */
class OutlineBackfillModal extends ModalShell {
	private picked = new Set<string>();
	private settled = false;
	private finish: (items: BackfillItem[]) => void = () => {};
	private listEl!: HTMLElement;

	constructor(
		app: App,
		private readonly items: BackfillItem[],
	) {
		super(app);
		// 默认全选：预览的意义是让人**取消**不该补的，而不是逐条去勾
		for (const it of items) this.picked.add(keyOf(it));
	}

	selection(): BackfillItem[] {
		return this.items.filter((it) => this.picked.has(keyOf(it)));
	}

	/** 等用户决定：确认 → 选中的条目；取消/关闭 → 空数组。 */
	waitForChoice(): Promise<BackfillItem[]> {
		return new Promise((resolve) => {
			this.finish = (picked) => {
				if (this.settled) return;
				this.settled = true;
				resolve(picked);
			};
		});
	}

	onOpen(): void {
		// P9（2026-12-05）：收进外壳。全选 / 清空从正文顶部挪到底栏左侧（列表操作贴近列表），
		// 「补录选中的」作为主行动留在右下。
		const body = this.buildShell(`补录条目（${this.items.length} 条待补）`, "clipboard-list", { size: "lg" });
		body.addClass("vc-sm");
		body.createDiv({
			cls: "vc-sm-hint",
			text: "按快照里的真实写作日分组；默认全选，取消不该补的那些。执行后可在对应日期看到条目。",
		});

		this.listEl = body.createDiv({ cls: "vc-sm-outline" });
		for (const group of groupByDate(this.items)) {
			this.listEl.createDiv({ cls: "vc-sm-section", text: group.date });
			for (const it of group.items) {
				const row = this.listEl.createDiv({ cls: "vc-sm-outline-row" });
				const cb = row.createEl("input", { type: "checkbox" }) as HTMLInputElement;
				cb.checked = this.picked.has(keyOf(it));
				cb.addEventListener("change", () => {
					if (cb.checked) this.picked.add(keyOf(it));
					else this.picked.delete(keyOf(it));
					refresh();
				});
				row.createSpan({ cls: "vc-sm-outline-text", text: it.title });
				row.createSpan({ cls: "vc-sm-outline-words", text: it.path });
			}
		}

		const count = this.footEl.createDiv({ cls: "vc-obd-clean-count" });
		const spacer = this.footEl.createDiv({ cls: "vc-obd-clean-fill" });
		spacer.style.flex = "1";
		const all = this.footEl.createEl("button", { text: "全选" });
		all.addEventListener("click", () => {
			this.setAll(true);
			refresh();
		});
		const none = this.footEl.createEl("button", { text: "清空" });
		none.addEventListener("click", () => {
			this.setAll(false);
			refresh();
		});
		const cancel = this.footEl.createEl("button", { text: "取消" });
		cancel.addEventListener("click", () => this.close());
		const ok = this.footEl.createEl("button", { cls: "vc-sm-jump-outline mod-cta" });
		ok.addEventListener("click", () => {
			this.close();
			this.finish(this.selection());
		});

		const refresh = (): void => {
			count.setText(`已选 ${this.picked.size} / ${this.items.length} 条`);
			ok.setText(`补录选中的 ${this.picked.size} 条`);
			ok.disabled = this.picked.size === 0;
		};
		refresh();
	}

	private setAll(on: boolean): void {
		this.picked.clear();
		if (on) for (const it of this.items) this.picked.add(keyOf(it));
		this.listEl
			.findAll("input[type=checkbox]")
			.forEach((cb) => ((cb as HTMLInputElement).checked = on));
	}

	onClose(): void {
		this.contentEl.empty();
		this.finish([]);
	}
}

/** 补录条目的稳定键（同日 + 同文件 + 同标题才算同一条）。 */
function keyOf(it: BackfillItem): string {
	return `${it.date}|${it.path}|${it.title}`;
}
