// 首页（Homepage）· 插件01 的开机落点。
//
// 定位（见 打包交付/04_首页homepage构想）：一个能当普通首页用的 Obsidian 首页，
// 再往下接三插件联动的入口。**一期只做能对得上真实数据的部分**：
//   A 顶栏（问候 / 日期 / 刷新）
//   B 启动条（本地模糊搜笔记，回车跳转；右侧三个高频动作）
//   C 脉搏（笔记总数 / 近 7 天有改动 / 收件箱待分流 / 在读）
//   F 最近文件
//   F2 快捷入口（从视图目录取，不手写第二份清单）
//
// 刻意没做（有据，不留假数字）：
//   · 三插件泳道 / 阅读×高亮矩阵 / 整理进度：要全库遍历 + 另一个插件的 blocks，
//     属于重活，按方案应「先骨架后填充」，留到二期，不在首页里塞同步扫描。
//   · 「今日行动」清单：依赖任务中心的四类聚合（todo / 阅读 / 收件箱 / 计划），
//     直接搬会复制一套扫描逻辑，等把任务中心 collect() 抽成公共函数后再接。
import { ItemView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import type VaultChangelog from "../../main";
import { iconBtn } from "../../ui/icon-button";
import { collectCaptureItems, ensureCaptureSettings, normCaptureRoot } from "../../capture-inbox";
import { getReadingStatus } from "../../reading-status";
import { countTextWords, formatWordCount, stripFrontmatter } from "../../../../../../core/util/word-count";
import { VIEW_CATALOG } from "../catalog";
import { buildMatrix, openHighlightCross, readHighlight, readOutline, readVaultLane, type HighlightData } from "../../ui/hub-overview";
import { collectTaskItems, type TaskItem } from "../../core/task-collect";
import { swallow } from "../../core/swallow";
import { changelogCachePath } from "../../../../../../core/paths/changelog-cache";
import { dateKey, monthKey } from "../../utils/date";
import { gatherWeekTrendData, type WeekTrendData } from "../../ui/change-trend";
import type { FileChange } from "../../models";
import {
	buildActionItems,
	filterSnoozedItems,
	parseSnoozed,
	snoozeStorageKey,
	type HubPriorityItem,
	type HubTaskLane,
} from "../../core/hub-stats";

export const HOME_VIEW_TYPE = "vault-changelog-home";
/** 「稍后」名单存 localStorage（按天重置）；容器不可用时静默降级。 */
function readSnooze(key: string): string | null {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
}
function writeSnooze(key: string, set: Set<string>): void {
	try {
		window.localStorage.setItem(key, JSON.stringify([...set]));
	} catch (e) {
		swallow("views/home:write-snooze", e);
	}
}

/** 首页快捷入口只放 main 侧的大屏视图，侧栏小工具不进首页。 */
/**
 * 晨报每列最多几行。
 * 晨报是"一眼三条主线"的摘要，不是全量列表——之前把 116 条断链全倒进第三列，
 * 卡片被撑到两三屏高、三列高度严重失衡，看着就是"裸元素堆叠"。超出部分收成
 * 一行「还有 N 条」，点了去对应视图看全量。
 */
const MORNING_ROWS = 4;

const ENTRY_TYPES = [
	"vault-changelog-dashboard",
	"vault-changelog-bookshelf",
	"workbench-changelog-advanced-search",
	"vault-changelog-card-workspace",
	"vault-changelog-calendar",
	"vault-changelog-staging",
];

export class HomeView extends ItemView {
	private plugin: VaultChangelog;
	private query = "";
	private searchResultsEl: HTMLElement | null = null;
	private searchInput: HTMLInputElement | null = null;
	/** 快搜模式：文件名 / 大纲标题。两者分开搜索，都不搜正文内容（用户 2026-12-15 拍板） */
	private searchMode: "file" | "heading" = "file";
	/** 首页筛选：属性条件（如 评分 ≥ 5）与全屏态；跨重绘保持当前输入 */
	private filterProp = "";
	private filterOp: ">=" | "<=" | "=" | ">" | "<" | "contains" = ">=";
	private filterValue = "";
	private filterFull = false;
	private filterEscHandler: ((ev: KeyboardEvent) => void) | null = null;
	/** 首页内 `/` 聚焦快搜框（输入态不拦截）。 */
	private quickFocusHandler: ((ev: KeyboardEvent) => void) | null = null;
	/** 一次渲染内只扫一遍库：今日行动与三插件泳道共用同一份结果 */
	private daily: Promise<{ lane: HubTaskLane; items: TaskItem[]; hl: HighlightData }> | null = null;
	/** 本周脉络：只读变动记录，与扫库无关，单独缓存 */
	private week: Promise<WeekTrendData | null> | null = null;
	/** 晨报（批二 A0-1）：三数 + 三列一次取数，刷新时作废 */
	private morning: Promise<MorningData> | null = null;
	/** 今日处理台重绘代次：连续稍后/恢复时丢弃旧异步结果，避免列表重复叠加。 */
	private actionFillToken = 0;
	/** hero 顶部三模块状态灯容器（中枢带填充时一并更新，重绘前置空） */
	private heroStatusEl: HTMLElement | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: VaultChangelog) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return HOME_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "首页";
	}

	getIcon(): string {
		return "house";
	}

	async onOpen(): Promise<void> {
		if (!this.quickFocusHandler) {
			this.quickFocusHandler = (ev: KeyboardEvent) => {
				if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
				const t = ev.target as HTMLElement | null;
				if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
				const input = this.searchInput;
				if (!input || !input.isConnected) return;
				ev.preventDefault();
				input.focus();
				input.select();
			};
			this.contentEl.addEventListener("keydown", this.quickFocusHandler);
		}
		this.render();
	}

	async onClose(): Promise<void> {
		if (this.filterEscHandler) {
			document.removeEventListener("keydown", this.filterEscHandler, true);
			this.filterEscHandler = null;
		}
		if (this.quickFocusHandler) {
			this.contentEl.removeEventListener("keydown", this.quickFocusHandler);
			this.quickFocusHandler = null;
		}
		this.contentEl.empty();
	}

	private render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("vc-home");
		root.toggleClass("is-filter-full", this.filterFull);
		// 探针识别钩子：布局自检按 [data-wb-view] 锁定宿主。
		root.dataset.wbView = "home";
		// 2026-12-27（R-7-A）：bz-reader 暖纸样板变体，样式见 home-view.css 末段。
		root.dataset.wbSample = "paper";
		this.daily = null;
		this.week = null;
		this.morning = null;
		this.heroStatusEl = null;

		const files = this.app.vault.getMarkdownFiles();
		// 季节皮肤（A0-3d 修正口径）：不是按月份自动换季，而是按《四季视觉方向.md》的
		// **子模块分配**——「更好的仓库」数据密集面 = 夏季·数据工坊（暖沙纸底/鼠尾草/格线/
		// 等宽数字）；阅读面（卡片工作台）= 春季·青绿烟雨。首页是晨报/统计/行动的账本型
		// 视图，属数据面 → 固定 summer。同模块内只换令牌与纹理，不换布局与组件结构。
		root.dataset.season = "summer";
		// A0-3 首页重造（只换壳/装配/样式，取数口径与 fill*/load* 一行不动）：
		// 原先是十个模块单列平铺，信息密度低、层级平。现在 hero 横幅 + 双栏卡片网格：
		//   主列（8 栏）= 叙事与行动：晨报 / 今日行动 / 三插件泳道 / 本周脉络；
		//   侧栏（4 栏）= 库存与入口：库脉搏 / 整理概况 / 最近文件 / 快捷入口。
		this.renderHero(root);
		this.renderHubBand(root); // 三模块中枢带：01 仓库 / 02 花园 / 03 大纲，真实状态与主数
		this.renderLaunchBar(root, files); // 快搜条：hero 与网格之间的全宽启动条
		// 2026-12-23：整理进度改由全宽卡片承载，五段构成条形图不再挤在右侧窄列里。
		this.renderCuration(root);
		const grid = root.createDiv({ cls: "vc-home-grid" });
		const main = grid.createDiv({ cls: "vc-home-col vc-home-col-main" });
		const side = grid.createDiv({ cls: "vc-home-col vc-home-col-side" });

		// 今日处理台放主列第一位：先处理最要紧的，再按需往下看晨报与趋势，减少每日开多个视图
		// 今日一案放主列第一位（P0 点睛）：先给一个「今天只推这一条」的切入点，再往下展开。
		this.renderTodayCase(main, files);
		this.renderEcho(main, files); // 去年今日：同一月日里留下过的文字，给今天一个回声
		this.renderActions(main);
		this.renderMorning(main);
		this.renderFlow(main); // 联动脉络：01 变动 → 02 摘录 → 03 体检，真实数字
		this.renderLanes(main);
		this.renderWeek(main);

		this.renderPulse(side, files);
		this.renderRecent(side, files);
		this.renderEntries(side);
	}

	/** 卡片内联重试：重绘当前首页并把焦点还给刷新入口，避免用户找不到「右上刷新」。 */
	private createInlineRetry(parent: HTMLElement): void {
		const btn = parent.createEl("button", {
			cls: "vc-home-retry-btn",
			text: "重试",
			attr: { type: "button", title: "重新读取首页数据" },
		});
		btn.addEventListener("click", () => {
			this.render();
			requestAnimationFrame(() => this.contentEl.querySelector<HTMLElement>(".vc-home-refresh")?.focus());
		});
	}

	// ——— 去年今日 · 回声（点睛：让首页不只是“今天”，还能看见过去的自己）———
	private renderEcho(parent: HTMLElement, files: TFile[]): void {
		const now = new Date();
		const pad = (n: number): string => String(n).padStart(2, "0");
		const md = `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
		const echo = files
			.filter((f) => {
				const d = new Date(f.stat?.mtime ?? 0);
				return d.getFullYear() < now.getFullYear() && `${pad(d.getMonth() + 1)}-${pad(d.getDate())}` === md;
			})
			.sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0))
			.slice(0, 3);
		if (echo.length === 0) return;

		const card = parent.createDiv({ cls: "vc-home-echo" });
		const head = card.createDiv({ cls: "vc-home-echo-head" });
		head.createSpan({ cls: "vc-home-echo-kicker", text: "去年今日 · 回声" });
		head.createSpan({ cls: "vc-home-echo-count", text: `${echo.length} 篇旧字` });
		for (const f of echo) {
			const item = card.createEl("button", {
				cls: "vc-home-echo-item",
				attr: { type: "button", title: `打开 ${f.path}` },
			});
			const d = new Date(f.stat?.mtime ?? 0);
			item.createSpan({ cls: "vc-home-echo-year", text: `${d.getFullYear()} 年今日` });
			item.createSpan({ cls: "vc-home-echo-title", text: f.basename });
			const snip = item.createSpan({ cls: "vc-home-echo-snip", text: "……" });
			item.addEventListener("click", () => void this.openFile(f));
			void this.app.vault.cachedRead(f).then((raw) => {
				const text = raw
					.replace(/^---[\s\S]*?---\s*/, "")
					.replace(/^#{1,6}\s+.*$/gm, "")
					.replace(/[>*_`#\[\]()!-]/g, " ")
					.replace(/\s+/g, " ")
					.trim();
				if (text) snip.textContent = text.slice(0, 52) + (text.length > 52 ? "…" : "");
			}).catch(() => {});
		}
	}

	// ——— 今日一案（P0 点睛：首页只回答「今天最值得推进哪条线」，可换一案）———
	private renderTodayCase(parent: HTMLElement, files: TFile[]): void {
		const now = Date.now();
		const day = 86400000;
		const pad = (n: number): string => String(n).padStart(2, "0");
		const dateKey = `${new Date().getFullYear()}-${pad(new Date().getMonth() + 1)}-${pad(new Date().getDate())}`;
		const reading = files.filter((f) => getReadingStatus(this.app, f) === "在读");
		const asleep = files
			.filter((f) => {
				const age = now - (f.stat?.mtime ?? 0);
				return age > 30 * day && age < 240 * day && (f.stat?.size ?? 0) > 3000;
			})
			.sort((a, b) => (b.stat?.size ?? 0) - (a.stat?.size ?? 0));
		const fresh = files
			.filter((f) => now - (f.stat?.mtime ?? 0) < 3 * day)
			.sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0));
		const shorty = files
			.filter((f) => {
				const age = now - (f.stat?.mtime ?? 0);
				return age < 45 * day && (f.stat?.size ?? 0) < 700;
			})
			.sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0));

		type Case = { tone: string; icon: string; kicker: string; title: string; desc: string; cta: string; file: TFile };
		const candidates: Case[] = [];
		if (reading.length) {
			const f = reading.sort((a, b) => (a.stat?.mtime ?? 0) - (b.stat?.mtime ?? 0))[0];
			candidates.push({
				tone: "fire", icon: "book-open", kicker: "续读 · 在读", title: f.basename,
				desc: `这本还在读，已经放了 ${Math.max(1, Math.round((now - (f.stat?.mtime ?? now)) / day))} 天。今天读几页，把它往前推一章。`,
				cta: "继续读", file: f,
			});
		}
		if (asleep.length) {
			const f = asleep[0];
			candidates.push({
				tone: "ice", icon: "snowflake", kicker: "叫醒 · 沉睡好文", title: f.basename,
				desc: `一篇约 ${Math.max(1, Math.round((f.stat?.size ?? 0) / 1024))} KB 的旧笔记，已经沉睡 ${Math.round((now - (f.stat?.mtime ?? now)) / day)} 天。翻出来改一段，比新开一篇更值。`,
				cta: "叫醒它", file: f,
			});
		}
		if (fresh.length) {
			const f = fresh[0];
			candidates.push({
				tone: "leaf", icon: "sprout", kicker: "趁热 · 新苗头", title: f.basename,
				desc: "最近三天刚动过，趁思路还热，把刚才停下的那一句接完。",
				cta: "接着写", file: f,
			});
		}
		if (shorty.length) {
			const f = shorty[0];
			candidates.push({
				tone: "pen", icon: "pen-line", kicker: "补完 · 短笔记", title: f.basename,
				desc: "还只是一颗种子，今天给它补两段，就能从收件箱毕业。",
				cta: "补两段", file: f,
			});
		}
		if (!candidates.length) return;

		let idx = 0;
		try {
			const saved = parseInt(localStorage.getItem(`wb-today-case-${dateKey}`) || "0", 10);
			if (Number.isFinite(saved) && saved >= 0) idx = saved % candidates.length;
		} catch { /* 储值不可用不影响使用 */ }

		const card = parent.createDiv({ cls: "vc-home-case" });
		const draw = (): void => {
			const cur = candidates[idx % candidates.length];
			card.empty();
			card.dataset.tone = cur.tone;
			const head = card.createDiv({ cls: "vc-home-case-head" });
			const kick = head.createSpan({ cls: "vc-home-case-kicker" });
			const kico = kick.createSpan({ cls: "vc-home-case-kico" });
			setIcon(kico, cur.icon);
			kick.createSpan({ text: "今日一案 · " + cur.kicker });
			const swap = head.createEl("button", {
				cls: "vc-home-case-swap",
				attr: { type: "button", title: "从候选里换一案，今天内记住你的选择" },
			});
			const sico = swap.createSpan({ cls: "vc-home-case-kico" });
			setIcon(sico, "refresh-cw");
			swap.createSpan({ text: "换一案" });
			swap.addEventListener("click", () => {
				idx = (idx + 1) % candidates.length;
				try { localStorage.setItem(`wb-today-case-${dateKey}`, String(idx)); } catch { /* ignore */ }
				draw();
			});
			card.createDiv({ cls: "vc-home-case-title", text: cur.title });
			card.createDiv({ cls: "vc-home-case-desc", text: cur.desc });
			const foot = card.createDiv({ cls: "vc-home-case-foot" });
			const cta = foot.createEl("button", {
				cls: "vc-home-case-cta",
				attr: { type: "button", title: `打开 ${cur.file.path}` },
			});
			cta.createSpan({ text: cur.cta });
			const aico = cta.createSpan({ cls: "vc-home-case-kico" });
			setIcon(aico, "arrow-right");
			cta.addEventListener("click", () => void this.openFile(cur.file));
			foot.createSpan({ cls: "vc-home-case-idx", text: `${(idx % candidates.length) + 1} / ${candidates.length}` });
		};
		draw();
	}

	// ——— A 顶栏（A0-3 升级 hero 横幅：问候 + 日期 + 库存短语 + 操作）———
	private renderHero(root: HTMLElement): void {
		const bar = root.createDiv({ cls: "vc-home-top vc-home-hero" });
		// 季节装饰层（纯装饰，pointer-events:none，不进焦点序）
		bar.createDiv({ cls: "vc-home-hero-deco" });
		const left = bar.createDiv({ cls: "vc-home-greetwrap" });
		left.createDiv({ cls: "vc-home-greet", text: greetText() });
		left.createDiv({ cls: "vc-home-date", text: dateText() });

		// 三模块状态灯（中枢在调度三者）：读真实启用状态，pill 挂 hero 内、不进焦点序。
		// 初值只渲染骨架，真实状态在 fillHubBand 里同一次取数填入（不额外扫库）。
		const lamps = bar.createDiv({ cls: "vc-home-herolamps" });
		lamps.setAttribute("aria-hidden", "true");
		this.heroStatusEl = lamps;

		const acts = bar.createDiv({ cls: "vc-home-topacts" });
		// 复盘模态（2026-12-24）：不新增视图，首页直达；命令面板也能单独打开
		const retroBtn = acts.createEl("button", {
			cls: "vc-home-topbtn",
			attr: { type: "button", title: "打开本周复盘", "aria-label": "打开本周复盘" },
		});
		setIcon(retroBtn.createSpan({ cls: "vc-home-topbtn-ico" }), "clipboard-list");
		retroBtn.createSpan({ text: "复盘" });
		retroBtn.addEventListener("click", () => {
			void import("../../ui/retro-modal").then(({ RetroModal }) => new RetroModal(this.app).open());
		});
		iconBtn(acts, "refresh-cw", "重新读取首页数据", "vc-home-refresh", () => {
			this.render();
			// 走查项：全量重绘会把焦点打丢——重绘后把焦点还给刷新按钮
			this.contentEl.querySelector<HTMLElement>(".vc-home-refresh")?.focus();
		});
		// 头部卡收起/放下（A1，用户口径）：收起后问候缩成一行小字、日期隐藏，给内容腾空间；
		// 语义「收起/放下」与列表全局折叠（纯图标）区分；状态存 localStorage。
		const tog = bar.createEl("button", { cls: "wb-head-toggle", attr: { type: "button" } });
		const setTog = (collapsed: boolean): void => {
			bar.toggleClass("is-collapsed", collapsed);
			tog.empty();
			setIcon(tog, collapsed ? "chevrons-down" : "chevrons-up");
			tog.createSpan({ text: collapsed ? "放下" : "收起" });
			tog.setAttribute("aria-expanded", String(!collapsed));
			tog.title = collapsed ? "放下头部卡（恢复问候与日期）" : "收起头部卡（给内容腾空间）";
		};
		let headCollapsed = false;
		try {
			headCollapsed = localStorage.getItem("wb-head-collapsed:home") === "1";
		} catch {
			/* 隐私模式等读不到就默认展开 */
		}
		setTog(headCollapsed);
		tog.addEventListener("click", () => {
			headCollapsed = !bar.hasClass("is-collapsed");
			setTog(headCollapsed);
			try {
				localStorage.setItem("wb-head-collapsed:home", headCollapsed ? "1" : "0");
			} catch {
				/* 忽略 */
			}
		});
	}

	// ——— A2 三模块中枢带（用户 2026-12-15：首页要撑起"核心中枢之一"）———
	// 三个一级模块各一张卡：编号 + 名称 + 季别 + 主指标 + 启用状态 + 进入口。
	// 数据源全部复用晨报那次取数（loadMorning/loadDaily），不新增扫库、不新增缓存键。
	// 定位：一眼看清"三个模块现在怎么样、各有一件什么事要我管"，点卡片直达对应视图。
	private renderHubBand(root: HTMLElement): void {
		const band = root.createDiv({ cls: "vc-home-hubband" });
		const body = band.createDiv({ cls: "vc-home-hubbody is-loading" });
		body.createDiv({ cls: "vc-home-actload", text: "正在汇总三个模块…" });
		void this.fillHubBand(body);
	}

	private async fillHubBand(body: HTMLElement): Promise<void> {
		try {
			const d = await this.loadMorning();
			if (!body.isConnected) return;
			body.empty();
			body.removeClass("is-loading");

			// hero 三灯与中枢带共用同一份数据：01 恒在（本插件）、02 看高亮块、03 断链扫描恒可用
			if (this.heroStatusEl?.isConnected) {
				this.heroStatusEl.empty();
				this.heroLamp(this.heroStatusEl, "01", "仓库", true);
				this.heroLamp(this.heroStatusEl, "02", "花园", d.hlInstalled);
				this.heroLamp(this.heroStatusEl, "03", "大纲", true);
			}

			const dueText = d.dueReview === null ? "—" : String(d.dueReview);
			const cards: Array<{
				no: string; name: string; season: string; mod: string;
				val: string; unit: string; live: string; on: boolean; run: () => void; tip: string;
				/** 次要指标：降级为卡内独立可点入口，不再抢主指标位 */
				sub?: { text: string; run: () => void; tip: string };
			}> = [
				{
					no: "01", name: "仓库变动", season: "春 · 夏", mod: "m1",
					val: String(d.changedCount), unit: "篇 · 昨日变动",
					live: "已启用 · 变动记录", on: true,
					run: () => this.openView("vault-changelog-calendar"),
					tip: "昨天有改动的文件数 → 打开变动日历看全部",
				},
				{
					no: "02", name: "知识花园", season: "秋", mod: "m2",
					val: d.hlInstalled && d.hlTodayNew !== null ? String(d.hlTodayNew) : "—",
					unit: "条 · 今日新增高亮块",
					live: d.hlInstalled ? "已启用 · 数据同步" : "未检测到高亮块",
					on: d.hlInstalled,
					run: d.hlInstalled ? () => this.openView("field-manor-view") : () => {},
					tip: d.hlInstalled ? "今天新增的高亮块条数 → 打开大河田野看全部高亮块" : "未检测到高亮块插件，数字留空",
					sub: d.hlInstalled
						? {
							text: "今日到期复习 " + dueText + " 条",
							run: () => this.openView("memory-eco-view"),
							tip: "今天到期的摘录数 → 打开记忆森林复习",
						}
						: undefined,
				},
				{
					no: "03", name: "大纲质量", season: "冬", mod: "m3",
					val: d.newOutlines === null ? "—" : String(d.newOutlines),
					unit: "条 · 今日新增大纲",
					live: "已启用 · 标题索引", on: true,
					run: () => this.openView("outline-board-view"),
					tip: "今天收录的大纲条目数 → 打开大纲看板",
					sub: {
						text: "待修断链 " + d.brokenTotal + " 处",
						run: () => this.openView("meaningless-link-view"),
						tip: "全库未解析的 wiki 链接目标数 → 打开链接体检",
					},
				},
			];
			for (const c of cards) {
				// 2026-12-19：卡片改为「主入口按钮 + 次要指标按钮 + 进入按钮」，不再整卡 role=button 套按钮
				const card = body.createDiv({ cls: `vc-home-hubcard ${c.mod}` + (c.on ? "" : " is-off") });
				const main = card.createDiv({
					cls: "vc-home-hubmain",
					attr: { role: "button", tabindex: "0", "aria-label": `${c.name}：${c.tip}` },
				});
				main.title = c.tip;
				main.addEventListener("click", c.run);
				main.addEventListener("keydown", (ev) => {
					if (ev.key !== "Enter" && ev.key !== " ") return;
					ev.preventDefault();
					c.run();
				});
				const top = main.createDiv({ cls: "vc-home-hubtop" });
				top.createSpan({ cls: "vc-home-hubno", text: c.no });
				top.createSpan({ cls: "vc-home-hubname", text: c.name });
				top.createSpan({ cls: "vc-home-hubseason", text: c.season });
				const mid = main.createDiv({ cls: "vc-home-hubmid" });
				mid.createSpan({ cls: "vc-home-hubval", text: c.val });
				mid.createSpan({ cls: "vc-home-hubunit", text: c.unit });
				if (c.sub) {
					const sub = card.createEl("button", {
						cls: "vc-home-hubsub",
						text: `${c.sub.text} →`,
						attr: { type: "button" },
					});
					sub.title = c.sub.tip;
					sub.addEventListener("click", (ev) => {
						ev.stopPropagation();
						c.sub!.run();
					});
				}
				const foot = card.createDiv({ cls: "vc-home-hubfoot" });
				const live = foot.createSpan({ cls: "vc-home-hublive" + (c.on ? "" : " is-off") });
				live.createSpan({ cls: "vc-home-hubdot" });
				live.createSpan({ text: c.live });
				const go = foot.createEl("button", {
					cls: "vc-home-hubgo",
					text: "进入 →",
					attr: { type: "button", "aria-label": `进入${c.name}` },
				});
				go.title = c.tip;
				go.addEventListener("click", c.run);
			}
		} catch (e) {
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error", text: "模块状态读取失败" });
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
		}
	}

	private heroLamp(host: HTMLElement, no: string, name: string, on: boolean): void {
		const lamp = host.createSpan({ cls: "vc-home-hlamp" + (on ? "" : " is-off") });
		lamp.createSpan({ cls: "vc-home-hlamp-no", text: no });
		lamp.createSpan({ text: name });
		lamp.createSpan({ cls: "vc-home-hlamp-dot" });
	}

	// ——— A2b 联动脉络（用户 2026-12-15：首页要显示三模块数据流向）———
	// 01 变动 → 02 摘录 → 03 体检：一条链看清"改动进来、被摘录、最后被体检"。
	// 三段数字全部来自已缓存的 loadMorning/loadDaily，零新增 IO。
	private renderFlow(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card vc-home-flow" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "workflow");
		head.createSpan({ cls: "vc-home-cardtitle", text: "联动脉络" });
		head.createSpan({ cls: "vc-home-cardsub", text: "三模块今日数据流向" });
		const body = card.createDiv({ cls: "vc-home-flowbody is-loading" });
		body.createDiv({ cls: "vc-home-actload", text: "正在汇总联动数据…" });
		void this.fillFlow(body);
	}

	private async fillFlow(body: HTMLElement): Promise<void> {
		try {
			const [d, { hl }] = await Promise.all([this.loadMorning(), this.loadDaily()]);
			if (!body.isConnected) return;
			body.empty();
			body.removeClass("is-loading");
			const weekEx = hl.installed && hl.excerpts7d.length === 7
				? hl.excerpts7d.reduce((a, b) => a + b, 0)
				: null;
			const nodes: Array<{ no: string; name: string; val: string; mod: string }> = [
				{ no: "01", name: "仓库变动", val: `${d.changedCount} 篇改动`, mod: "n1" },
				{ no: "02", name: "知识花园", val: weekEx === null ? "摘录待同步" : `本周 ${weekEx} 条摘录`, mod: "n2" },
				{ no: "03", name: "大纲质量", val: `${d.brokenTotal} 处待修`, mod: "n3" },
			];
			const flow = body.createDiv({ cls: "vc-home-flowchain" });
			nodes.forEach((n, i) => {
				if (i > 0) {
					const arrow = flow.createDiv({ cls: "vc-home-flowarrow" });
					setIcon(arrow, "arrow-right");
				}
				const node = flow.createDiv({ cls: `vc-home-flownode ${n.mod}` });
				node.createDiv({ cls: "vc-home-flowdot", text: n.no });
				node.createDiv({ cls: "vc-home-flowname", text: n.name });
				node.createDiv({ cls: "vc-home-flowval", text: n.val });
			});
		} catch (e) {
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error", text: "联动数据读取失败" });
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
		}
	}

	// ——— A1 三模块晨报（批二 A0-1，docs/131）———
	// 三数：昨天变动文件数（01 变动记录）/ 今日到期复习数（02 计数）/ 现存断链数（03 wiki 断链）。
	// 三列：昨天变了什么（01 按字数幅度排序）/ 今天该复习什么（02 计数+入口）/ 哪里断了（03 按被引排序）。
	// 诚实口径：02 复习队列是流式内部状态、无静态清单 API，v1 列 = 计数 + 入口，不伪造清单；
	// 标题锚点断链扫描较重，留体检视图，这里只报 wiki 断链（metadataCache.unresolvedLinks，零 IO）。
	private renderMorning(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card vc-home-morning" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "newspaper");
		head.createSpan({ cls: "vc-home-cardtitle", text: "晨报" });
		head.createSpan({ cls: "vc-home-cardsub", text: "昨天与今天的三条主线" });

		const body = card.createDiv({ cls: "vc-home-morningbody is-loading" });
		body.createDiv({ cls: "vc-home-actload", text: "正在汇总昨天与今天…" });
		void this.fillMorning(body);
	}

	private async fillMorning(body: HTMLElement): Promise<void> {
		try {
			const d = await this.loadMorning();
			if (!body.isConnected) return;
			body.empty();
			body.removeClass("is-loading");

			// 顶部三数（等宽三卡，点数字进对应视图；取不到显示 —，不伪造 0）
			const nums = body.createDiv({ cls: "vc-home-mnums" });
			this.morningNum(nums, String(d.changedCount), "昨天变动", "昨天有改动的文件数（按变动记录统计）", () =>
				this.openView("vault-changelog-calendar"),
			);
			this.morningNum(
				nums,
				d.dueReview === null ? "—" : String(d.dueReview),
				"今日到期复习",
				d.hlInstalled ? "记忆森林今天到期的摘录数" : "未检测到「高亮块」插件",
				d.hlInstalled ? () => openHighlightCross(this.app, "review") : undefined,
			);
			this.morningNum(nums, String(d.brokenTotal), "现存断链", "全库未解析的 wiki 链接目标数（即时统计）", () =>
				this.openView("meaningless-link-view"),
			);

			// 三条主线：纵向分组清单（C 方案，替代原三列平铺）。
			// 三列窄栏每列塞 4 行(main+meta) → 文字挤、杂乱、抓取慢（用户 2026-12-15 拍板 C）。
			// 每条主线一个 section 独占整行：名称左对齐为主角、定量为配角，
			// section 间大留白 + 行间轻分隔 → 层级清楚、5 秒扫完三条主线。
			// 2026-12-19 密度再调（SOP §六.2「行内 meta 回同行分隔点，降低堆叠感」）：
			// 定量不再右置成第二列（行行左文右数形成两列对叠），改为跟随主文同行、
			// 以「·」分隔点连接成一条读得完的单行；样式在 home-view.css 同步。
			const list = body.createDiv({ cls: "vc-home-mlist" });
			const sectionHead = (
				host: HTMLElement,
				idx: number,
				icon: string,
				label: string,
				count: string,
				run?: () => void,
			): void => {
				const h = host.createDiv({ cls: "vc-home-msection-head" });
				h.dataset.section = String(idx);
				const ci = h.createSpan({ cls: "vc-home-msection-ico" });
				setIcon(ci, icon);
				h.createSpan({ cls: "vc-home-msection-title", text: label });
				h.createSpan({ cls: "vc-home-msection-count", text: count });
				if (run) {
					const more = h.createSpan({ cls: "vc-home-msection-more", text: "查看 →" });
					more.setAttribute("role", "button");
					more.setAttribute("tabindex", "0");
					more.addEventListener("click", run);
					more.addEventListener("keydown", (ev) => {
						if (ev.key !== "Enter" && ev.key !== " ") return;
						ev.preventDefault();
						run();
					});
				}
			};
			const sectionRow = (
				host: HTMLElement,
				main: string,
				meta: string,
				run?: () => void,
				tip?: string,
			): void => {
				const r = host.createDiv({ cls: "vc-home-mrow" + (run ? " is-link" : "") });
				if (tip) r.title = tip;
				if (run) {
					r.setAttribute("role", "button");
					r.setAttribute("tabindex", "0");
					r.addEventListener("click", run);
					r.addEventListener("keydown", (ev) => {
						if (ev.key !== "Enter" && ev.key !== " ") return;
						ev.preventDefault();
						run();
					});
				}
				r.createSpan({ cls: "vc-home-mrow-main", text: main });
				if (meta) r.createSpan({ cls: "vc-home-mrow-meta", text: meta });
			};
			const section = (
				idx: number,
				icon: string,
				label: string,
				count: string,
				run?: () => void,
			): HTMLElement => {
				const s = list.createDiv({ cls: "vc-home-msection" });
				sectionHead(s, idx, icon, label, count, run);
				return s.createDiv({ cls: "vc-home-msection-rows" });
			};

			// 主线一：昨天变了什么（01，按幅度降序）
			const r1 = section(1, "pencil-line", "昨天变了什么", d.changedCount ? `${d.changedCount} 篇` : "—", () =>
				this.openView("vault-changelog-calendar"),
			);
			if (!d.changed.length) {
				r1.createDiv({ cls: "vc-home-mrow-empty", text: "昨天没有文件改动，安静的一天" });
			} else {
				for (const f of d.changed.slice(0, MORNING_ROWS)) {
					sectionRow(r1, basenameOf(f.path), deltaText(f.delta), () => void this.openPath(f.path), f.path);
				}
				if (d.changed.length > MORNING_ROWS) {
					// L2 口径：截断≠可展开，文案「共 N 篇 · 查看全部」不暗示展开（首页诊断 L2）
					sectionRow(r1, `共 ${d.changed.length} 篇 · 查看全部`, "", () =>
						this.openView("vault-changelog-calendar"),
					);
				}
			}

			// 主线二：今天该复习什么（02，计数 + 入口；模块未装降级一行）
			const r2 = section(
				2,
				"highlighter",
				"今天该复习什么",
				d.hlInstalled ? (d.dueReview === null ? "—" : `${d.dueReview} 条到期`) : "—",
				d.hlInstalled ? () => openHighlightCross(this.app, "review") : undefined,
			);
			if (!d.hlInstalled) {
				r2.createDiv({ cls: "vc-home-mrow-empty", text: "未检测到「高亮块」插件，复习数据留空" });
			} else {
				sectionRow(r2, "到期摘录", d.dueReview === null ? "—" : `${d.dueReview} 条`, d.dueReview === null ? undefined : () => openHighlightCross(this.app, "review"));
				sectionRow(r2, "待分配摘录", `${d.hlInbox} 条`, () => openHighlightCross(this.app, "inbox"));
				sectionRow(r2, "未解问题", `${d.hlQuestions} 条`, () => openHighlightCross(this.app, "questions"));
			}

			// 主线三：哪里断了（03，按被引次数降序）
			const r3 = section(3, "unlink", "哪里断了", d.brokenTotal ? `${d.brokenTotal} 处待修` : "—", () =>
				this.openView("meaningless-link-view"),
			);
			if (!d.brokenTop.length) {
				r3.createDiv({ cls: "vc-home-mrow-empty", text: "没有断链，全库链接都健康" });
			} else {
				for (const b of d.brokenTop.slice(0, MORNING_ROWS)) {
					// b.name 是 wiki 目标原文（可能带长路径），正文显 basename，完整目标放 title。
					sectionRow(r3, basenameOf(b.name), `被引 ${b.refs} 次`, () => this.openView("meaningless-link-view"), b.name);
				}
				if (d.brokenTop.length > MORNING_ROWS) {
					sectionRow(r3, `共 ${d.brokenTotal} 处 · 查看全部`, "", () =>
						this.openView("meaningless-link-view"),
					);
				}
			}
		} catch (e) {
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error", text: "晨报读取失败" });
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
		}
	}

	private morningNum(
		host: HTMLElement,
		val: string,
		label: string,
		tip: string,
		run?: () => void,
	): void {
		// I6（首页诊断）：取不到数据/未装依赖时不可点的数字不能再长得像可点——
		// is-off 弱化 + aria-disabled，title 说明原因；有动作才挂 is-link。
		const el = host.createDiv({ cls: "vc-home-mnum" + (run ? " is-link" : " is-off") });
		el.title = tip;
		if (run) {
			el.setAttribute("role", "button");
			el.setAttribute("tabindex", "0");
			el.addEventListener("click", run);
			el.addEventListener("keydown", (ev) => {
				if (ev.key !== "Enter" && ev.key !== " ") return;
				ev.preventDefault();
				run();
			});
		} else {
			el.setAttribute("aria-disabled", "true");
		}
		el.createDiv({ cls: "vc-home-mnum-val", text: val });
		el.createDiv({ cls: "vc-home-mnum-lbl", text: label });
	}

	/** 晨报一次取数：01 变动记录（昨天）+ 02 计数（loadDaily 共用）+ 03 wiki 断链聚合。 */
	private loadMorning(): Promise<MorningData> {
		if (!this.morning) {
			this.morning = (async () => {
				// 01 变动：本+上月记录，取昨天本地自然日；同文件多条记录合并净字数
				const api = (this.plugin as unknown as { getApi?: () => { getFileChanges?: (q: { month: string }) => FileChange[] } })
					.getApi?.();
				const changed: Array<{ path: string; delta: number }> = [];
				if (api?.getFileChanges) {
					try {
						const now = new Date();
						const y0 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
						const y1 = y0 + 86_400_000;
						const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
						const changes = [
							...(api.getFileChanges({ month: monthKey(prev) }) ?? []),
							...(api.getFileChanges({ month: monthKey(now) }) ?? []),
						];
						const perFile = new Map<string, number>();
						for (const c of changes) {
							const t = Date.parse(c.timestamp);
							if (!(t >= y0 && t < y1)) continue;
							const d = typeof c.netWords === "number" ? c.netWords : c.addedLines - c.removedLines;
							perFile.set(c.path, (perFile.get(c.path) ?? 0) + d);
						}
						for (const [path, delta] of perFile) changed.push({ path, delta });
						changed.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
					} catch (e) {
						swallow("views/home:morning-changes", e);
					}
				}

				// 02 计数：与今日行动/泳道共用同一份扫描缓存，不额外扫库
				const { hl } = await this.loadDaily();
				const hlTodayNew = hl.installed && hl.excerpts7d.length === 7 ? (hl.excerpts7d[6] ?? 0) : null;

				// 03 今日新增大纲：读 events.json 的「大纲收录」事件，口径同大纲看板「最近大纲条目增量」
				// （date 前 10 位 = 本地日期、note 非空、非 ignored）；文件不存在时保持 null 显示「—」。
				let newOutlines: number | null = null;
				try {
					const adapter = this.app.vault.adapter;
					const p = changelogCachePath("events.json");
					if (adapter && (await adapter.exists(p))) {
						const parsed = JSON.parse(await adapter.read(p));
						const rows = Array.isArray(parsed) ? parsed : (parsed?.events ?? []);
						const todayKey = dateKey(new Date());
						newOutlines = (Array.isArray(rows) ? rows : []).filter(
							(e: any) =>
								e &&
								typeof e.date === "string" &&
								String(e.date).slice(0, 10) === todayKey &&
								typeof e.note === "string" &&
								e.note.trim() &&
								e.status !== "ignored",
						).length;
					}
				} catch (e) {
					swallow("views/home:morning-new-outlines", e);
				}

				// 03 wiki 断链：metadataCache.unresolvedLinks 即时聚合（零 IO），按被引次数排序
				const agg = new Map<string, number>();
				const raw = this.app.metadataCache.unresolvedLinks ?? {};
				for (const src of Object.keys(raw)) {
					const links = raw[src] ?? {};
					for (const name of Object.keys(links)) {
						const n = links[name] ?? 0;
						if (n > 0) agg.set(name, (agg.get(name) ?? 0) + n);
					}
				}
				const broken = [...agg.entries()]
					.map(([name, refs]) => ({ name, refs }))
					.sort((a, b) => b.refs - a.refs);

				return {
					changed: changed.slice(0, 5),
					changedCount: changed.length,
					dueReview: hl.dueReview,
					hlTodayNew,
					hlInstalled: hl.installed,
					hlInbox: hl.inbox,
					hlQuestions: hl.openQuestions,
					newOutlines,
					brokenTop: broken.slice(0, 5),
					brokenTotal: broken.length,
				};
			})();
		}
		return this.morning;
	}

	private async openPath(path: string): Promise<void> {
		// 变动记录里的路径可能已被改名/删除（记录滞后于现实），失败吞掉不冒未处理 rejection
		try {
			await this.app.workspace.openLinkText(path, "", false);
		} catch (e) {
			swallow("views/home:open-path", e);
		}
	}

	// ——— B 启动条 ———
	private hasPropertyFilter(): boolean {
		return this.filterProp.trim().length > 0 && this.filterValue.trim().length > 0;
	}

	private opLabel(op: HomeView["filterOp"]): string {
		switch (op) {
			case ">=": return "≥";
			case "<=": return "≤";
			case ">": return ">";
			case "<": return "<";
			case "contains": return "包含";
			default: return "=";
		}
	}

	/** 读 frontmatter 属性值；「评分 / rating / score」互为别名兜底，用户写哪个都能命中。 */
	private propValue(file: TFile, key: string): unknown {
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
		if (!fm) return undefined;
		if (Object.prototype.hasOwnProperty.call(fm, key)) return fm[key];
		const low = key.toLowerCase();
		const hit = Object.keys(fm).find((k) => k.toLowerCase() === low);
		if (hit) return fm[hit];
		if (/^(评分|rating|score)$/i.test(key)) {
			for (const k of Object.keys(fm)) {
				if (/^(评分|rating|score)$/i.test(k)) return fm[k];
			}
		}
		return undefined;
	}

	private matchesPropertyFilter(file: TFile): boolean {
		if (!this.hasPropertyFilter()) return true;
		const raw = this.propValue(file, this.filterProp);
		if (raw === undefined || raw === null) return false;
		const target = this.filterValue.trim();
		if (this.filterOp === "contains") {
			const low = target.toLowerCase();
			if (Array.isArray(raw)) return raw.some((v) => String(v).toLowerCase().includes(low));
			return String(raw).toLowerCase().includes(low);
		}
		const scalar = Array.isArray(raw) ? raw[0] : raw;
		const rn = Number(String(scalar).trim());
		const tn = Number(target);
		if (Number.isFinite(rn) && Number.isFinite(tn) && String(scalar).trim() !== "" && target !== "") {
			switch (this.filterOp) {
				case ">=": return rn >= tn;
				case "<=": return rn <= tn;
				case ">": return rn > tn;
				case "<": return rn < tn;
				default: return rn === tn;
			}
		}
		return String(scalar).trim().toLowerCase() === target.toLowerCase();
	}

	/** 首页可选属性：按出现频次排序；若库里没有评分键，仍补一个「评分」入口（匹配时回退 rating/score）。 */
	private collectFilterProps(files: TFile[]): string[] {
		const counts = new Map<string, number>();
		const skip = new Set(["position", "created", "updated", "aliases", "cssclasses"]);
		for (const f of files) {
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter as Record<string, unknown> | undefined;
			if (!fm) continue;
			for (const k of Object.keys(fm)) {
				if (skip.has(k.toLowerCase())) continue;
				counts.set(k, (counts.get(k) ?? 0) + 1);
			}
		}
		const keys = [...counts.entries()]
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([k]) => k);
		if (!keys.some((k) => /^(评分|rating|score)$/i.test(k))) keys.splice(Math.min(1, keys.length), 0, "评分");
		return keys.slice(0, 40);
	}

	private renderLaunchBar(root: HTMLElement, files: TFile[]): void {
		const card = root.createDiv({ cls: "vc-home-searchcard" });
		const box = card.createDiv({ cls: "vc-home-searchbox" });
		const ico = box.createSpan({ cls: "vc-home-searchico" });
		setIcon(ico, "search");
		const input = box.createEl("input", {
			type: "text",
			cls: "vc-home-search",
			attr: {
				placeholder: "搜索笔记名，回车打开第一条",
				"aria-label": "搜索笔记名或大纲标题",
				spellcheck: "false",
			},
		});
		this.searchInput = input;
		input.value = this.query;

		// 模式切换：文件名 / 大纲标题各自独立的一组结果，不混排、不搜正文。
		// 切换不清空输入，同一关键词可直接对比两种命中；placeholder 与 aria 同步跟随。
		const modes = box.createDiv({ cls: "vc-home-searchmodes" });
		modes.setAttribute("role", "tablist");
		modes.setAttribute("aria-label", "快搜范围");
		const modeBtn = (mode: "file" | "heading", label: string, tip: string): HTMLButtonElement => {
			const b = modes.createEl("button", { cls: "vc-home-searchmode", text: label });
			b.type = "button";
			b.dataset.mode = mode;
			b.title = tip;
			b.setAttribute("role", "tab");
			b.addEventListener("click", () => {
				this.searchMode = mode;
				for (const sib of modes.querySelectorAll<HTMLButtonElement>(".vc-home-searchmode")) {
					const on = sib.dataset.mode === mode;
					sib.toggleClass("is-active", on);
					sib.setAttribute("aria-selected", on ? "true" : "false");
				}
				input.placeholder = mode === "file" ? "搜索笔记名，回车打开第一条" : "搜索大纲标题，回车跳到第一条";
				input.setAttribute("aria-label", mode === "file" ? "搜索笔记名" : "搜索大纲标题");
				input.dataset.mode = mode;
				paint();
				input.focus();
			});
			return b;
		};
		const fileBtn = modeBtn("file", "文件名", "只匹配笔记文件名，不搜正文");
		const headBtn = modeBtn("heading", "大纲", "只匹配标题大纲，不搜正文");
		(this.searchMode === "file" ? fileBtn : headBtn).addClass("is-active");
		(this.searchMode === "file" ? fileBtn : headBtn).setAttribute("aria-selected", "true");
		fileBtn.setAttribute("aria-selected", this.searchMode === "file" ? "true" : "false");
		headBtn.setAttribute("aria-selected", this.searchMode === "heading" ? "true" : "false");
		input.placeholder = this.searchMode === "file" ? "搜索笔记名，回车打开第一条" : "搜索大纲标题，回车跳到第一条";
		input.dataset.mode = this.searchMode;

		// 全屏筛选：展开后只保留筛选卡并占满首页视图，Esc 退出。
		const fullBtn = box.createEl("button", {
			cls: "vc-home-searchfull",
			attr: { type: "button", "aria-label": "展开或收起全屏筛选" },
		});
		const fullIco = fullBtn.createSpan({ cls: "vc-home-searchfull-ico" });
		setIcon(fullIco, this.filterFull ? "minimize-2" : "maximize-2");
		const fullTxt = fullBtn.createSpan({ cls: "vc-home-searchfull-txt", text: this.filterFull ? "退出全屏" : "全屏" });
		const applyFull = (on: boolean): void => {
			this.filterFull = on;
			root.toggleClass("is-filter-full", on);
			fullBtn.dataset.active = on ? "true" : "false";
			fullBtn.setAttribute("aria-pressed", on ? "true" : "false");
			fullTxt.setText(on ? "退出全屏" : "全屏");
			fullIco.empty();
			setIcon(fullIco, on ? "minimize-2" : "maximize-2");
			paint();
			if (!on) input.focus();
		};
		fullBtn.dataset.active = this.filterFull ? "true" : "false";
		fullBtn.setAttribute("aria-pressed", this.filterFull ? "true" : "false");
		fullBtn.addEventListener("click", () => applyFull(!this.filterFull));
		if (!this.filterEscHandler) {
			this.filterEscHandler = (ev: KeyboardEvent) => {
				if (ev.key !== "Escape" || !this.filterFull) return;
				ev.preventDefault();
				this.contentEl.querySelector<HTMLButtonElement>(".vc-home-searchfull")?.click();
			};
			document.addEventListener("keydown", this.filterEscHandler, true);
		}

		// 属性筛选：与关键词 AND 组合；文件/大纲两种范围共用同一条件。
		const filterBar = card.createDiv({ cls: "vc-home-filterbar" });
		filterBar.createSpan({ cls: "vc-home-filter-label", text: "属性" });
		const propSel = filterBar.createEl("select", {
			cls: "vc-home-filter-select vc-home-filter-select--prop",
			attr: { "aria-label": "按属性筛选" },
		});
		const noneOpt = propSel.createEl("option", { text: "不按属性" });
		noneOpt.value = "";
		for (const k of this.collectFilterProps(files)) {
			const opt = propSel.createEl("option", { text: k });
			opt.value = k;
		}
		propSel.value = this.filterProp;

		const opSel = filterBar.createEl("select", {
			cls: "vc-home-filter-select vc-home-filter-select--op",
			attr: { "aria-label": "属性比较方式" },
		});
		const opDefs: Array<[HomeView["filterOp"], string]> = [
			[">=", "≥ 大于等于"],
			["<=", "≤ 小于等于"],
			["=", "= 等于"],
			[">", "> 大于"],
			["<", "< 小于"],
			["contains", "包含"],
		];
		for (const [value, label] of opDefs) {
			const opt = opSel.createEl("option", { text: label });
			opt.value = value;
		}
		opSel.value = this.filterOp;

		const valInput = filterBar.createEl("input", {
			cls: "vc-home-filter-value",
			attr: { type: "text", placeholder: "属性值，如 5", "aria-label": "属性值" },
		});
		valInput.value = this.filterValue;
		const clearBtn = filterBar.createEl("button", {
			cls: "vc-home-filter-clear",
			attr: { type: "button" },
		});
		clearBtn.setText("清空筛选");
		clearBtn.title = "清空关键词与属性条件";

		const results = card.createDiv({ cls: "vc-home-results is-empty" });
		results.dataset.mode = this.searchMode;
		this.searchResultsEl = results;

		const syncFilterUi = (): void => {
			propSel.value = this.filterProp;
			opSel.value = this.filterOp;
			valInput.value = this.filterValue;
			valInput.disabled = !this.filterProp;
			clearBtn.disabled = !this.hasPropertyFilter() && input.value.trim().length === 0;
		};
		const paint = (): void => {
			this.query = input.value.trim();
			results.dataset.mode = this.searchMode;
			syncFilterUi();
			this.paintResults(results, files);
		};
		input.addEventListener("input", paint);
		input.addEventListener("keydown", (ev) => {
			if (ev.key === "Escape" && !ev.isComposing) {
				if (input.value) {
					ev.preventDefault();
					ev.stopPropagation();
					input.value = "";
					paint();
					input.focus();
				} else if (this.hasPropertyFilter()) {
					ev.preventDefault();
					ev.stopPropagation();
					this.filterProp = "";
					this.filterValue = "";
					this.filterOp = ">=";
					paint();
					input.focus();
				} else {
					input.blur();
				}
				return;
			}
			if (ev.key !== "Enter" || ev.isComposing || ev.keyCode === 229) return;
			ev.preventDefault();
			// 空输入不触发“回车打开第一条”，避免误开文件。
			const q = input.value.trim();
			if (!q) return;
			if (this.searchMode === "file") {
				const first = this.matchFiles(files)[0];
				if (first) void this.openFile(first);
				return;
			}
			const h = this.matchHeadings(files, q.toLowerCase())[0];
			if (h) void this.app.workspace.openLinkText(`${h.path}#${h.heading}`, "", false);
		});
		propSel.addEventListener("change", () => {
			this.filterProp = propSel.value;
			if (!this.filterProp) this.filterValue = "";
			paint();
			if (this.filterProp) valInput.focus();
		});
		opSel.addEventListener("change", () => {
			this.filterOp = opSel.value as HomeView["filterOp"];
			paint();
		});
		valInput.addEventListener("input", () => {
			this.filterValue = valInput.value;
			paint();
		});
		valInput.addEventListener("keydown", (ev) => {
			if (ev.key !== "Escape" || ev.isComposing || !valInput.value) return;
			ev.preventDefault();
			ev.stopPropagation();
			valInput.value = "";
			this.filterValue = "";
			paint();
			valInput.focus();
		});
		clearBtn.addEventListener("click", () => {
			input.value = "";
			this.query = "";
			this.filterProp = "";
			this.filterValue = "";
			this.filterOp = ">=";
			paint();
			input.focus();
		});

		const acts = card.createDiv({ cls: "vc-home-launchacts" });
		this.actionButton(acts, "file-plus", "新建笔记", () => void this.newNote());
		this.actionButton(acts, "calendar-days", "今日日记", () => void this.openDailyNote());
		this.actionButton(acts, "inbox", "收件箱", () => this.openView("vault-changelog-capture-inbox"));
				this.actionButton(acts, "sliders-horizontal", "高级搜索", () => this.openView("workbench-changelog-advanced-search"));

		// 2026-12-25（P0-5）：把快搜边界写在入口旁，避免用户搜正文搜不到以为坏了。
		card.createDiv({
			cls: "vc-home-searchhint",
			text: "快搜只匹配文件名 / 大纲标题，不扫正文；找正文请点「高级搜索」。",
		});

		paint();
	}

	private paintSummary(host: HTMLElement, total: number, unit: string, hasQuery: boolean, hasFilter: boolean): void {
		const row = host.createDiv({ cls: "vc-home-searchsummary" });
		row.createSpan({ cls: "vc-home-searchsummary-count", text: `命中 ${total} ${unit}` });
		const parts: string[] = [];
		if (hasQuery) parts.push(`关键词「${this.query}」`);
		if (hasFilter) parts.push(`${this.filterProp} ${this.opLabel(this.filterOp)} ${this.filterValue}`);
		if (parts.length) row.createSpan({ cls: "vc-home-searchsummary-cond", text: parts.join(" · ") });
	}

	private formatPropValue(file: TFile): string {
		if (!this.filterProp) return "";
		const v = this.propValue(file, this.filterProp);
		if (v === undefined || v === null) return "";
		return Array.isArray(v) ? v.map(String).join(" / ") : String(v);
	}

	private paintResults(host: HTMLElement, files: TFile[]): void {
		host.empty();
		const q = this.query.toLowerCase();
		const hasFilter = this.hasPropertyFilter();
		host.toggleClass("is-empty", q.length === 0 && !hasFilter);
		if (!q && !hasFilter) return;
		const limit = this.filterFull ? 120 : 8;
		// 两种范围分开：文件名模式只出文件、大纲模式只出标题，绝不混排、都不搜正文。
		if (this.searchMode === "file") {
			const all = this.matchFiles(files);
			this.paintSummary(host, all.length, "篇笔记", q.length > 0, hasFilter);
			if (!all.length) {
				host.createDiv({
					cls: "vc-home-searchnone",
					text: hasFilter && !q ? "没有找到带这个属性条件的笔记 · 检查属性名或值试试" : "没有匹配的笔记名 · 可切到「大纲」试试",
				});
				return;
			}
			for (const f of all.slice(0, limit)) {
				const row = host.createDiv({ cls: "vc-home-searchrow" });
				row.setAttribute("role", "button");
				row.setAttribute("tabindex", "0");
				const fi = row.createSpan({ cls: "vc-home-searchrow-ico" });
				setIcon(fi, "file-text");
				row.createSpan({ cls: "vc-home-searchrow-name", text: f.basename });
				row.createSpan({ cls: "vc-home-searchrow-path", text: parentLabel(f.path) });
				const pv = this.formatPropValue(f);
				if (pv) row.createSpan({ cls: "vc-home-searchrow-prop", text: pv });
				row.addEventListener("click", () => void this.openFile(f));
				row.addEventListener("keydown", (ev) => {
					if (ev.key !== "Enter" && ev.key !== " ") return;
					ev.preventDefault();
					void this.openFile(f);
				});
			}
			if (all.length > limit) {
				host.createDiv({ cls: "vc-home-searchmore", text: `还有 ${all.length - limit} 篇 · 点右上「全屏」看全部` });
			}
			return;
		}
		// 大纲模式：口径同高级搜索「标题」模式，匹配标题文本、显示所属文件、跳 path#heading 锚点
		const headsAll = this.matchHeadings(files, q);
		this.paintSummary(host, headsAll.length, "条大纲", q.length > 0, hasFilter);
		if (!headsAll.length) {
			host.createDiv({
				cls: "vc-home-searchnone",
				text: hasFilter && !q ? "属性条件内没有可展示的大纲标题" : "没有匹配的大纲标题 · 可切到「文件名」试试",
			});
			return;
		}
		for (const h of headsAll.slice(0, limit)) {
			const row = host.createDiv({ cls: "vc-home-searchrow is-heading" });
			row.setAttribute("role", "button");
			row.setAttribute("tabindex", "0");
			const fi = row.createSpan({ cls: "vc-home-searchrow-ico" });
			setIcon(fi, "list-tree");
			row.createSpan({ cls: "vc-home-searchrow-name", text: h.heading });
			row.createSpan({ cls: "vc-home-searchrow-path", text: basenameOf(h.path) });
			const jump = (): void => {
				void this.app.workspace.openLinkText(`${h.path}#${h.heading}`, "", false);
			};
			row.addEventListener("click", jump);
			row.addEventListener("keydown", (ev) => {
				if (ev.key !== "Enter" && ev.key !== " ") return;
				ev.preventDefault();
				jump();
			});
		}
		if (headsAll.length > limit) {
			host.createDiv({ cls: "vc-home-searchmore", text: `还有 ${headsAll.length - limit} 条 · 点右上「全屏」看全部` });
		}
	}

	private matchFiles(files: TFile[]): TFile[] {
		const q = this.query.toLowerCase();
		const hasFilter = this.hasPropertyFilter();
		if (!q && !hasFilter) return [];
		return files
			.filter((f) => {
				if (q && !f.basename.toLowerCase().includes(q)) return false;
				if (!this.matchesPropertyFilter(f)) return false;
				return true;
			})
			.sort((a, b) => {
				// 前缀命中的排前面，再按修改时间新→旧
				if (q) {
					const ap = a.basename.toLowerCase().startsWith(q) ? 0 : 1;
					const bp = b.basename.toLowerCase().startsWith(q) ? 0 : 1;
					if (ap !== bp) return ap - bp;
				}
				return b.stat.mtime - a.stat.mtime;
			});
	}

	/**
	 * 大纲标题搜索（A0-3c）：metadataCache 即时扫，零 IO。匹配标题文本（包含、大小写不敏感），
	 * 前缀命中与浅层级优先。跳转走 `path#heading` 锚点，与高级搜索「标题」模式同一口径。
	 * 属性筛选生效时先按属性收窄文件范围；关键词为空时列出这些文件里的标题。
	 */
	private matchHeadings(files: TFile[], q: string): Array<{ path: string; heading: string; level: number }> {
		const out: Array<{ path: string; heading: string; level: number }> = [];
		for (const f of files) {
			if (!this.matchesPropertyFilter(f)) continue;
			const cache = this.app.metadataCache.getFileCache(f);
			for (const h of cache?.headings ?? []) {
				const low = h.heading.toLowerCase();
				if (q && !low.includes(q)) continue;
				out.push({ path: f.path, heading: h.heading, level: h.level });
			}
		}
		return out.sort((a, b) => {
			if (q) {
				const ap = a.heading.toLowerCase().startsWith(q) ? 0 : 1;
				const bp = b.heading.toLowerCase().startsWith(q) ? 0 : 1;
				if (ap !== bp) return ap - bp;
			}
			return a.level - b.level || a.path.localeCompare(b.path);
		});
	}

	// ——— C 脉搏 ———
	private renderPulse(root: HTMLElement, files: TFile[]): void {
		// A0-3b：补卡壳与卡头——原先 tiles 裸排在侧栏，与其它带壳模块不统一（质感断裂）
		const card = root.createDiv({ cls: "vc-home-card" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "gauge");
		head.createSpan({ cls: "vc-home-cardtitle", text: "库脉搏" });
		head.createSpan({ cls: "vc-home-cardsub", text: "全库一眼数" });
		const wrap = card.createDiv({ cls: "vc-home-pulse" });
		const weekAgo = Date.now() - 7 * 86400_000;
		const recent = files.filter((f) => f.stat.mtime >= weekAgo).length;
		let inbox: number | null = null;
		try {
			const cfg = ensureCaptureSettings(this.plugin.settings);
			inbox = collectCaptureItems(this.app, normCaptureRoot(cfg.root)).length;
		} catch {
			inbox = null; // 收件箱未配置 → 显示 —，不伪造 0
		}
		let reading: number | null = null;
		try {
			reading = files.filter((f) => getReadingStatus(this.app, f) === "在读").length;
		} catch {
			reading = null;
		}

		const tile = (icon: string, val: string, lbl: string, tip: string, onClick?: () => void): HTMLElement => {
			const el = wrap.createDiv({ cls: "vc-home-tile" + (onClick ? " is-clickable" : "") });
			el.title = tip;
			const head = el.createDiv({ cls: "vc-home-tile-head" });
			const ico = head.createSpan({ cls: "vc-home-tile-ico" });
			setIcon(ico, icon);
			head.createSpan({ cls: "vc-home-tile-lbl", text: lbl });
			const valEl = el.createDiv({ cls: "vc-home-tile-val", text: val });
			if (onClick) {
				el.setAttribute("role", "button");
				el.setAttribute("tabindex", "0");
				el.addEventListener("click", onClick);
				el.addEventListener("keydown", (ev) => {
					if (ev.key !== "Enter" && ev.key !== " ") return;
					ev.preventDefault();
					onClick();
				});
			}
			return valEl;
		};

		tile("library", String(files.length), "笔记总数", "全库 Markdown 笔记数");
		tile("pencil", String(recent), "近 7 天有改动", "按文件修改时间统计，不是版本记录");
		tile("inbox", inbox === null ? "—" : String(inbox), "收件箱待分流", "收件箱根目录下未处理的条目", () =>
			this.openView("vault-changelog-capture-inbox"),
		);
		tile("book-open", reading === null ? "—" : String(reading), "在读", "阅读状态为「在读」的笔记", () =>
			this.openView("vault-changelog-bookshelf"),
		);
		const emptyVal = tile("file-x", "…", "空笔记", "去掉 frontmatter 后正文没有文字的 Markdown 笔记");
		const wordsVal = tile("type", "…", "库总字数", "全库 Markdown 正文字数合计（中文字符 + 英文单词）");
		void this.fillVaultPulseStats(files, emptyVal, wordsVal);
	}

	/** 库脉搏补充统计：空笔记数与全库正文字数（异步读缓存正文，避免阻塞首页首屏）。 */
	private async fillVaultPulseStats(
		files: TFile[],
		emptyEl: HTMLElement,
		wordsEl: HTMLElement,
	): Promise<void> {
		let empty = 0;
		let words = 0;
		let readCount = 0;
		const CHUNK = 24;
		for (let i = 0; i < files.length; i += CHUNK) {
			if (!emptyEl.isConnected || !wordsEl.isConnected) return;
			const slice = files.slice(i, i + CHUNK);
			const results = await Promise.all(slice.map(async (f) => {
				try {
					const text = await this.app.vault.cachedRead(f);
					const count = countTextWords(stripFrontmatter(text));
					return { ok: true, count };
				} catch {
					return { ok: false, count: 0 };
				}
			}));
			for (const r of results) {
				if (!r.ok) continue;
				readCount += 1;
				words += r.count;
				if (r.count === 0) empty += 1;
			}
		}
		if (!emptyEl.isConnected || !wordsEl.isConnected) return;
		if (files.length > 0 && readCount === 0) {
			emptyEl.setText("—");
			wordsEl.setText("—");
			return;
		}
		emptyEl.setText(String(empty));
		wordsEl.setText(formatWordCount(words));
	}

	// ——— C 今日行动（全局中枢的行动清单迁来）———
	// 取数：core/task-collect 聚合四类事项 → readVaultLane/readOutline/readHighlight 拼泳道
	//      → buildActionItems 排序 → 当天「稍后」过滤。全链路复用中枢原有纯函数。
	private renderActions(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card vc-home-actions" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "zap");
		head.createSpan({ cls: "vc-home-cardtitle", text: "今日处理台" });
		const sum = head.createSpan({ cls: "vc-home-cardsub", text: "读取中…" });
		const body = card.createDiv({ cls: "vc-home-actbody is-loading" });
		body.createDiv({ cls: "vc-home-actload", text: "正在聚合待办、阅读、复习与收件箱…" });
		void this.fillActions(body, sum, false, head);
	}

	private async fillActions(body: HTMLElement, sum: HTMLElement, focusFirst = false, head?: HTMLElement): Promise<void> {
		const token = ++this.actionFillToken;
		try {
			const { lane } = await this.loadDaily();
			if (token !== this.actionFillToken || !body.isConnected) return;

			const today = new Date();
			const p2 = (n: number): string => String(n).padStart(2, "0");
			const todayISO = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;
			const key = snoozeStorageKey(todayISO);
			const snoozed = parseSnoozed(readSnooze(key));
			const allActions = buildActionItems(lane);
			const actions = filterSnoozedItems(allActions, snoozed);

			body.empty();
			body.removeClass("is-loading");
			head?.querySelector(".vc-home-actlater[data-action='snooze-all']")?.remove();

			// 先给全局数字：不用逐个开视图，一眼知道今天哪里压着事；每块可点击直达对应处理页
			const chips = body.createDiv({ cls: "vc-home-lanechips" });
			const addChip = (label: string, value: number | string, tip: string, run: () => void): void => {
				const chip = chips.createEl("button", {
					cls: "vc-home-lanechip",
					attr: { type: "button", title: tip, "aria-label": `${label} ${value} → ${tip}` },
				});
				chip.createSpan({ cls: "vc-home-lanechip-label", text: label });
				chip.createSpan({ cls: "vc-home-lanechip-val", text: String(value) });
				chip.addEventListener("click", run);
			};
			addChip("待办", lane.vault.todo, "未完成待办 → 打开任务中心", () => this.openView("vault-changelog-task-center"));
			addChip("逾期阅读", lane.vault.overdueReading, "阅读逾期 → 打开书架", () => this.openView("vault-changelog-bookshelf"));
			addChip("收件箱", lane.vault.inbox + lane.highlight.inbox, "待分流 → 打开收件箱", () => this.openView("vault-changelog-capture-inbox"));
			addChip(
				"到期复习",
				lane.highlight.installed ? (lane.highlight.dueReview === null ? "—" : lane.highlight.dueReview) : "—",
				"今天到期的高亮块 → 打开记忆森林复习",
				() => this.runTarget({ id: "chip-review", kind: "review-due", title: "到期复习", detail: "", target: { command: "obsidian-highlight-blocks:memory-eco-open" } }),
			);
			addChip(
				"未解问题",
				lane.highlight.installed ? lane.highlight.openQuestions : "—",
				"问题台未解决 → 打开大河田野",
				() => this.runTarget({ id: "chip-question", kind: "question-open", title: "未解问题", detail: "", target: { command: "obsidian-highlight-blocks:field-manor-open" } }),
			);
			addChip(
				"重复标题",
				lane.outline.installed ? lane.outline.pending : "—",
				"待处理重复标题 → 打开大纲看板",
				() => this.openView("outline-board-view"),
			);

			const snoozedCount = allActions.length - actions.length;
			if (snoozedCount > 0) {
				addChip("已稍后", snoozedCount, "恢复今天所有稍后事项，让它们重新回到处理台", () => {
					writeSnooze(key, new Set());
					new Notice(`已恢复 ${snoozedCount} 项稍后事项`);
					void this.fillActions(body, sum, true, head);
				});
			}

			if (actions.length > 1 && head) {
				const snoozeAll = head.createEl("button", {
					cls: "vc-home-actlater",
					text: `全部稍后（${actions.length}）`,
					attr: {
						type: "button",
						"data-action": "snooze-all",
						title: "把今天剩余事项全部移到明天，可随时恢复",
						"aria-label": `把今天剩余 ${actions.length} 项事项全部稍后`,
					},
				});
				snoozeAll.addEventListener("click", () => {
					const set = parseSnoozed(readSnooze(key));
					for (const item of actions) set.add(item.id);
					writeSnooze(key, set);
					new Notice(`已稍后 ${actions.length} 项，可在处理台恢复`);
					void this.fillActions(body, sum, false, head);
				});
			}

			if (!actions.length) {
				sum.setText(snoozedCount > 0 ? `已全部稍后（${snoozedCount} 项）` : "今天没有阻塞项");
				const ok = body.createDiv({ cls: "vc-home-actempty" });
				const oi = ok.createSpan({ cls: "vc-home-actempty-ico" });
				setIcon(oi, "check-circle-2");
				ok.createSpan({
					text:
						snoozedCount > 0
							? `今天的事项已全部稍后；点上方「已稍后」可随时恢复 ${snoozedCount} 项`
							: "今天没有需要优先处理的事项，保持节奏就好",
				});
				if (focusFirst) {
					body.tabIndex = -1;
					body.focus({ preventScroll: true });
				}
				return;
			}

			sum.setText(`还有 ${actions.length} 件要处理 · 最要紧的是「${actions[0].title}」`);
			actions.forEach((a) => body.appendChild(this.actionRow(a, key, body, sum, head)));
			if (focusFirst) {
				body.querySelector<HTMLButtonElement>(".vc-home-actgo")?.focus({ preventScroll: true });
			}
		} catch (e) {
			if (token !== this.actionFillToken) return;
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error", text: "今日处理台读取失败" });
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
			sum.setText("读取失败");
		}
	}

	private actionRow(
		a: HubPriorityItem,
		storageKey: string,
		body: HTMLElement,
		sum: HTMLElement,
		head?: HTMLElement,
	): HTMLElement {
		const r = document.createElement("div");
		r.className = "vc-home-actrow";
		const main = r.createDiv({ cls: "vc-home-actmain" });
		main.createDiv({ cls: "vc-home-acttitle", text: a.title });
		main.createDiv({ cls: "vc-home-actdetail", text: a.detail });

		const acts = r.createDiv({ cls: "vc-home-actbtns" });
		const go = acts.createEl("button", {
			cls: "vc-home-actgo",
			text: "去做",
			attr: { type: "button", "aria-label": `去处理：${a.title}` },
		});
		go.addEventListener("click", () => this.runTarget(a));
		const later = acts.createEl("button", {
			cls: "vc-home-actlater",
			text: "稍后",
			attr: { type: "button", "aria-label": `今天稍后处理：${a.title}`, title: "今天先不显示，明天会重新出现" },
		});
		later.addEventListener("click", () => {
			const set = parseSnoozed(readSnooze(storageKey));
			set.add(a.id);
			writeSnooze(storageKey, set);
			// 整台重算：数量、空态、「已稍后」恢复入口保持同步；把焦点交给下一件，避免掉回 body。
			void this.fillActions(body, sum, true, head);
		});
		return r;
	}

	private runTarget(a: HubPriorityItem): void {
		const t = a.target;
		if (t.type) {
			this.openView(t.type);
			return;
		}
		if (t.command) {
			const cmd = (this.app as unknown as { commands: { executeCommandById: (id: string) => boolean } }).commands;
			cmd.executeCommandById(t.command);
			return;
		}
		if (t.filePath) void this.app.workspace.openLinkText(t.filePath, "", false);
	}
	// ——— C1b 三插件泳道（全局中枢的泳道卡迁来）———
	// 三个插件各一列，只放「今天要动」的数：仓库的待办/逾期/收件箱、
	// 记忆森林的待消化/今日复习/未解问题、大纲的重复标题待办。
	// 未装的插件不伪造 0，直接写「未检测到」。
	private renderLanes(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card vc-home-lanes" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "workflow");
		head.createSpan({ cls: "vc-home-cardtitle", text: "三插件泳道" });
		head.createSpan({ cls: "vc-home-cardsub", text: "各自主线，只看今天要动的数" });

		const body = card.createDiv({ cls: "vc-home-lanebody is-loading" });
		body.createDiv({ cls: "vc-home-actload", text: "正在汇总三个插件的待办…" });
		void this.fillLanes(body);
	}

	private async fillLanes(body: HTMLElement): Promise<void> {
		try {
			const { lane } = await this.loadDaily();
			if (!body.isConnected) return;
			body.empty();
			body.removeClass("is-loading");

			const col = (
				icon: string,
				name: string,
				installed: boolean,
				rows: Array<[string, number | null, (() => void)?]>,
				openRun?: () => void
			): void => {
				const c = body.createDiv({ cls: "vc-home-lanecol" });
				if (openRun) {
					c.addClass("is-link");
					c.setAttribute("role", "button");
					c.setAttribute("tabindex", "0");
					c.addEventListener("click", () => openRun());
					c.addEventListener("keydown", (ev) => {
						if (ev.key === "Enter" || ev.key === " ") {
							ev.preventDefault();
							openRun();
						}
					});
				}
				const h = c.createDiv({ cls: "vc-home-lanehead" });
				const ic = h.createSpan({ cls: "vc-home-laneico" });
				setIcon(ic, icon);
				h.createSpan({ cls: "vc-home-lanename", text: name });
				h.createSpan({
					cls: installed ? "vc-home-lanedot" : "vc-home-lanedot is-off",
					text: installed ? "已连" : "未装",
				});
				if (!installed) {
					c.createDiv({ cls: "vc-home-laneoff", text: "未检测到该插件，数字留空" });
					return;
				}
				const list = c.createDiv({ cls: "vc-home-lanelist" });
				for (const [k, v, run] of rows) {
					const r = list.createDiv({ cls: "vc-home-lanerow" });
					if (run) {
						r.addClass("is-link");
						r.setAttribute("role", "button");
						r.setAttribute("tabindex", "0");
						r.title = `${k} → 在记忆森林里打开`;
						r.addEventListener("click", (ev) => {
							// 行自己处理，别让整列再跳一次（否则永远落在收件箱）
							ev.stopPropagation();
							run();
						});
						r.addEventListener("keydown", (ev) => {
							if (ev.key === "Enter" || ev.key === " ") {
								ev.preventDefault();
								ev.stopPropagation();
								run();
							}
						});
					}
					r.createSpan({ cls: "vc-home-lanek", text: k });
					const val = r.createSpan({ cls: "vc-home-lanev", text: v === null ? "—" : String(v) });
					if (typeof v === "number" && v > 0) val.addClass("is-live");
				}
			};

			col("library", "更好的仓库", true, [
				["待办", lane.vault.todo],
				["逾期待办", lane.vault.overdueTodo ?? 0],
				["阅读逾期", lane.vault.overdueReading],
				["收件箱", lane.vault.inbox],
			], () => this.openView("vault-changelog-task-center"));

			// 记忆森林：列头进收件箱，三行各自落到对应视图（2026-12-05 P1-1）
			const forestOn = lane.highlight.installed;
			col("highlighter", "记忆森林", forestOn, [
				["待消化", lane.highlight.inbox, forestOn ? () => openHighlightCross(this.app, "inbox") : undefined],
				["今日复习", lane.highlight.dueReview, forestOn ? () => openHighlightCross(this.app, "review") : undefined],
				["未解问题", lane.highlight.openQuestions, forestOn ? () => openHighlightCross(this.app, "questions") : undefined],
			], forestOn ? () => openHighlightCross(this.app, "inbox") : undefined);

			col("list-tree", "三体大纲", lane.outline.installed, [["重复标题待办", lane.outline.pending]], () =>
				this.openView("duplicate-task-board")
			);
		} catch (e) {
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error", text: "泳道读取失败" });
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
		}
	}

	/** 一次渲染只扫一遍库：两个卡共用同一个 Promise，刷新时作废。 */
	private loadDaily(): Promise<{ lane: HubTaskLane; items: TaskItem[]; hl: HighlightData }> {
		if (!this.daily) {
			this.daily = (async () => {
				const items = await collectTaskItems(this.app, this.plugin);
				const hl = await readHighlight(this.app);
				const lane: HubTaskLane = {
					vault: readVaultLane(items),
					outline: readOutline(this.app),
					highlight: {
						installed: hl.installed,
						inbox: hl.inbox,
						dueReview: hl.dueReview,
						openQuestions: hl.openQuestions,
					},
				};
				return { lane, items, hl };
			})();
		}
		return this.daily;
	}
	// ——— C3 本周脉络（全局中枢「本周 vs 上周」的落地版）———
	// 数据源是插件已有的变动记录（只读 API，两月覆盖两个自然周），不新增存储。
	// 七根柱子 = 周一…周日当天有改动的去重文件数，今天那根用苔绿实心。
	private renderWeek(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card vc-home-week" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "activity");
		head.createSpan({ cls: "vc-home-cardtitle", text: "本周脉络" });
		const sub = head.createSpan({ cls: "vc-home-cardsub", text: "读取变动记录…" });
		const body = card.createDiv({ cls: "vc-home-weekbody is-loading" });
		body.createDiv({ cls: "vc-home-actload", text: "正在汇总本周与上周的改动…" });
		void this.fillWeek(body, sub);
	}

	private async fillWeek(body: HTMLElement, sub: HTMLElement): Promise<void> {
		try {
			const data = await this.loadWeek();
			if (!body.isConnected) return;
			body.empty();
			body.removeClass("is-loading");
			if (!data) {
				sub.setText("暂无变动记录");
				body.createDiv({ cls: "vc-home-weekempty", text: "还没读到变动记录，改几篇笔记再回来看" });
				return;
			}
			const diff = data.thisWeekFiles - data.lastWeekFiles;
			const diffTxt = diff === 0 ? "与上周持平" : diff > 0 ? `比上周多 ${diff} 个` : `比上周少 ${-diff} 个`;
			sub.setText(`本周 ${data.thisWeekFiles} 个文件有改动 · ${diffTxt}`);

			const max = Math.max(1, ...data.thisSeries, ...data.lastSeries);
			const dow = (new Date().getDay() + 6) % 7; // 0 = 周一
			const labels = ["一", "二", "三", "四", "五", "六", "日"];
			const chart = body.createDiv({ cls: "vc-home-weekchart" });
			data.thisSeries.forEach((v, i) => {
				const col = chart.createDiv({ cls: "vc-home-weekcol" });
				const stack = col.createDiv({ cls: "vc-home-weekstack" });
				const ghost = stack.createDiv({ cls: "vc-home-weekbar is-last" });
				ghost.style.height = `${Math.round((data.lastSeries[i] / max) * 100)}%`;
				ghost.title = `上周${labels[i]} ${data.lastSeries[i]} 个文件`;
				const bar = stack.createDiv({ cls: "vc-home-weekbar" });
				bar.style.height = `${Math.round((v / max) * 100)}%`;
				bar.title = `本周${labels[i]} ${v} 个文件`;
				if (i === dow) {
					bar.addClass("is-today");
					col.addClass("is-today");
				}
				if (v > 0) bar.addClass("is-live");
				col.createDiv({ cls: "vc-home-weeklbl", text: labels[i] });
			});
			body.createDiv({
				cls: "vc-home-weeknote",
				text: `上周同期 ${data.lastWeekFiles} 个文件 · 本周新增 ${data.thisAdded} 行、删减 ${data.thisRemoved ?? 0} 行`,
			});

			// 高亮摘录脚注（P1-4）：同一次 loadDaily 缓存，不额外扫库；没有数据就整行不出现
			const { hl } = await this.loadDaily();
			if (hl.installed && hl.excerpts7d.length === 7) {
				const week = hl.excerpts7d.reduce((a, b) => a + b, 0);
				const today = hl.excerpts7d[6] ?? 0;
				body.createDiv({
					cls: "vc-home-weeknote vc-home-weekhl",
					text: week > 0 ? `高亮摘录 本周 ${week} 条 · 今天 ${today} 条` : "高亮摘录 本周还没有新摘录",
				});
			}
		} catch (e) {
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error", text: "本周脉络读取失败" });
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
			sub.setText("读取失败");
		}
	}

	/** 只读变动记录：取本月与上月，覆盖两个自然周；无 API / 无数据返回 null，不伪造 0。 */
	private loadWeek(): Promise<WeekTrendData | null> {
		if (!this.week) {
			this.week = (async () => {
				const api = (this.plugin as unknown as { getApi?: () => { getFileChanges?: (q: { month: string }) => FileChange[] } })
					.getApi?.();
				if (!api?.getFileChanges) return null;
				try {
					const now = new Date();
					const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
					const cur = api.getFileChanges({ month: monthKey(now) }) ?? [];
					const old = api.getFileChanges({ month: monthKey(prev) }) ?? [];
					const changes = [...old, ...cur];
					if (!changes.length) return null;
					return gatherWeekTrendData(changes, dateKey(now));
				} catch (e) {
					swallow("views/home:week-trend", e);
					return null;
				}
			})();
		}
		return this.week;
	}
	// ——— C2 整理概况（阅读 × 高亮块 · 从全局中枢迁来）———
	// 口径不另写：直接用 hub-overview 现有的 readHighlight / buildMatrix，
	// 保证首页与任务中心旧中枢、以及将来的任何入口数字完全一致。
	private renderCuration(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card vc-home-curation" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "layers");
		head.createSpan({ cls: "vc-home-cardtitle", text: "整理概况" });
		// 口径小字精简（2026-12-19）：「（只读）」是冗余注释且撑破窄列换行，删去保一行
		head.createSpan({ cls: "vc-home-cardsub", text: "已读 / 总数 · 高亮块覆盖" });

		const body = card.createDiv({ cls: "vc-home-curbody is-loading" });
		body.createDiv({ cls: "vc-home-curload", text: "读取阅读情况与高亮块…" });
		void this.fillCuration(body);
	}

	private async fillCuration(body: HTMLElement): Promise<void> {
		try {
			const { hl } = await this.loadDaily();
			const m = await buildMatrix(this.app, hl.blockCountByFile);
			if (!body.isConnected) return; // 已重绘，丢弃这次结果
			body.empty();
			body.removeClass("is-loading");

			const readTotal = m.readWithBlock + m.readNoBlock;
			const pct = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

			const top = body.createDiv({ cls: "vc-home-curtop" });
			const big = top.createDiv({ cls: "vc-home-curnum" });
			big.createSpan({ cls: "vc-home-curnum-main", text: String(readTotal) });
			big.createSpan({ cls: "vc-home-curnum-sep", text: " / " });
			big.createSpan({ cls: "vc-home-curnum-sub", text: String(m.total) });
			top.createDiv({ cls: "vc-home-curlabel", text: `已读 / 总计 · 读完率 ${pct(readTotal, m.total)}` });

			const bar = body.createDiv({ cls: "vc-home-curbar", attr: { role: "img", "aria-label": "已读与未读构成条形图" } });
			// 2026-12-23：单一进度条升级为四段构成条：已读有块 / 已读无块 / 未读有块 / 未读无块。
			const segs: Array<[number, string, string]> = [
				[m.readWithBlock, "is-read-hl", `已读·有高亮块 ${m.readWithBlock} 篇`],
				[m.readNoBlock, "is-read-plain", `已读·无高亮块 ${m.readNoBlock} 篇`],
				[m.reading, "is-reading", `在读 ${m.reading} 篇（过渡态，不按高亮块拆分）`],
				[hl.installed ? m.unreadWithBlock : 0, "is-unread-hl", `未读·有高亮块 ${m.unreadWithBlock} 篇`],
				[hl.installed ? m.unreadNoBlock : m.unreadWithBlock + m.unreadNoBlock, "is-unread-plain", `未读 ${m.unreadNoBlock + (hl.installed ? 0 : m.unreadWithBlock)} 篇`],
			];
			for (const [val, cls, tip] of segs) {
				if (val <= 0 || m.total <= 0) continue;
				const seg = bar.createDiv({ cls: `vc-home-curbar-seg ${cls}`, attr: { title: tip } });
				seg.style.width = `${(val / m.total) * 100}%`;
			}
			const legend = body.createDiv({ cls: "vc-home-curlegend" });
			const leg = (cls: string, label: string): void => {
				const it = legend.createSpan({ cls: "vc-home-curlegend-item" });
				it.createSpan({ cls: `vc-home-curlegend-dot ${cls}` });
				it.createSpan({ text: label });
			};
			leg("is-read-hl", "已读有块");
			leg("is-read-plain", "已读无块");
			leg("is-reading", "在读");
			leg("is-unread-hl", "未读有块");
			leg("is-unread-plain", "未读无块");

			const grid = body.createDiv({ cls: "vc-home-curstats" });
			const cell = (icon: string, val: string, lbl: string, tip: string, sub?: string, run?: () => void): void => {
				const el = grid.createDiv({ cls: "vc-home-curcell" });
				el.title = tip;
				if (run) {
					el.addClass("is-link");
					el.setAttribute("role", "button");
					el.setAttribute("tabindex", "0");
					el.addEventListener("click", () => run());
					el.addEventListener("keydown", (ev) => {
						if (ev.key === "Enter" || ev.key === " ") {
							ev.preventDefault();
							run();
						}
					});
				}
				const h = el.createDiv({ cls: "vc-home-curcell-head" });
				const i2 = h.createSpan({ cls: "vc-home-curcell-ico" });
				setIcon(i2, icon);
				h.createSpan({ cls: "vc-home-curcell-lbl", text: lbl });
				el.createDiv({ cls: "vc-home-curcell-val", text: val });
				if (sub) el.createDiv({ cls: "vc-home-curcell-sub", text: sub });
			};
			cell(
				"check-circle-2",
				hl.installed ? `${m.readWithBlock}` : "—",
				"已读有块",
				hl.installed ? `已读且含高亮块的笔记 ${m.readWithBlock} 篇 · 占已读 ${pct(m.readWithBlock, readTotal)}` : "未检测到高亮块插件",
				hl.installed ? `占已读 ${pct(m.readWithBlock, readTotal)}` : "",
			);
			cell("file-text", String(m.readNoBlock), "已读无块", `已读但没有任何高亮块 ${m.readNoBlock} 篇`);
			cell(
				"book",
				hl.installed ? String(m.unreadWithBlock) : "—",
				"未读有块",
				hl.installed ? `未读但已经划了高亮块 ${m.unreadWithBlock} 篇 · 占未读 ${pct(m.unreadWithBlock, m.unreadWithBlock + m.unreadNoBlock)}` : "未检测到高亮块插件",
				hl.installed ? `占未读 ${pct(m.unreadWithBlock, m.unreadWithBlock + m.unreadNoBlock)}` : "",
				hl.installed
					? () => {
							void (this.plugin as unknown as {
								openBookshelfWithFilter?: (p: { read?: "未读"; hasBlock?: boolean }) => Promise<void>;
							}).openBookshelfWithFilter?.({ read: "未读", hasBlock: true });
						}
					: undefined,
			);

			if (hl.installed) {
				const note = body.createDiv({ cls: "vc-home-curnote" });
				note.setText(`高亮块覆盖：已读 ${pct(m.readWithBlock, readTotal)} · 未读有块 ${m.unreadWithBlock} 篇待回看`);
			} else {
				body.createDiv({
					cls: "vc-home-curnote",
					text: "未检测到「高亮块」插件：块数显示 —，阅读状态仍按本插件统计，不伪造 0。",
				});
			}
		} catch (e) {
			body.empty();
			body.removeClass("is-loading");
			const err = body.createDiv({ cls: "vc-home-curnote is-error" });
			err.setText("读取失败");
			err.title = e instanceof Error ? e.message : String(e);
			this.createInlineRetry(body);
		}
	}
	// ——— F 最近文件 ———
	private renderRecent(root: HTMLElement, files: TFile[]): void {
		const card = root.createDiv({ cls: "vc-home-card" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "history");
		head.createSpan({ cls: "vc-home-cardtitle", text: "最近文件" });
		head.createSpan({ cls: "vc-home-cardsub", text: "按修改时间，取前 6 篇" });

		const list = card.createDiv({ cls: "vc-home-recent" });
		const top = [...files].sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, 6);
		if (!top.length) {
			list.createDiv({ cls: "vc-home-empty", text: "这个库里还没有 Markdown 笔记" });
			return;
		}
		for (const f of top) {
			const row = list.createDiv({ cls: "vc-home-recentrow" });
			row.setAttribute("role", "button");
			row.setAttribute("tabindex", "0");
			const fi = row.createSpan({ cls: "vc-home-recentico" });
			setIcon(fi, "file-text");
			row.createSpan({ cls: "vc-home-recentname", text: f.basename });
			row.createSpan({ cls: "vc-home-recentpath", text: parentLabel(f.path) });
			row.createSpan({ cls: "vc-home-recenttime", text: relTime(f.stat.mtime) });
			row.addEventListener("click", () => void this.openFile(f));
			row.addEventListener("keydown", (ev) => {
				if (ev.key !== "Enter" && ev.key !== " ") return;
				ev.preventDefault();
				void this.openFile(f);
			});
		}
	}

	// ——— F2 快捷入口（A0-3：三插件融合导航卡——图标 + 名称 + 说明，一行式按钮，去白底）———
	private renderEntries(root: HTMLElement): void {
		const card = root.createDiv({ cls: "vc-home-card" });
		const head = card.createDiv({ cls: "vc-home-cardhead" });
		const ico = head.createSpan({ cls: "vc-home-cardico" });
		setIcon(ico, "layout-grid");
		head.createSpan({ cls: "vc-home-cardtitle", text: "快捷入口" });
		head.createSpan({ cls: "vc-home-cardsub", text: "常用视图，点了直接在标签页打开" });

		const grid = card.createDiv({ cls: "vc-home-entries" });
		for (const type of ENTRY_TYPES) {
			const meta = VIEW_CATALOG.find((m) => m.type === type);
			if (!meta) continue;
			const b = grid.createEl("button", { cls: "vc-home-entry" });
			b.title = meta.desc;
			const bi = b.createSpan({ cls: "vc-home-entry-ico" });
			setIcon(bi, meta.icon);
			const txt = b.createSpan({ cls: "vc-home-entry-txt" });
			txt.createSpan({ cls: "vc-home-entry-name", text: meta.name });
			txt.createSpan({ cls: "vc-home-entry-desc", text: meta.desc });
			b.addEventListener("click", () => this.openView(type));
		}
	}

	// ——— 动作 ———
	private actionButton(host: HTMLElement, icon: string, label: string, run: () => void): void {
		const b = host.createEl("button", { cls: "vc-home-action" });
		b.title = label;
		const bi = b.createSpan({ cls: "vc-home-action-ico" });
		setIcon(bi, icon);
		b.createSpan({ text: label });
		b.addEventListener("click", run);
	}

	private openView(type: string): void {
		void this.plugin.activateView(type).catch(() => {});
	}

	private async openFile(f: TFile): Promise<void> {
		try {
			await this.app.workspace.getLeaf(false).openFile(f);
		} catch (e) {
			new Notice(`打开失败：${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async newNote(): Promise<void> {
		try {
			const path = await uniquePath(this.app, "未命名");
			const f = await this.app.vault.create(path, "");
			await this.openFile(f);
		} catch (e) {
			new Notice(`新建笔记失败：${e instanceof Error ? e.message : String(e)}`);
		}
	}

	private async openDailyNote(): Promise<void> {
		const cmd = (this.app as unknown as { commands: { executeCommandById: (id: string) => boolean } }).commands;
		const ok = cmd.executeCommandById("daily-notes");
		if (!ok) cmd.executeCommandById("periodic-notes:open-daily-note");
	}

	}

// ——— 纯函数 ———
/** 晨报数据（批二 A0-1）：全部来自只读门面，任何取不到都是 —/空态，不伪造 0。 */
interface MorningData {
	/** 昨天有改动的文件（按 |净字数| 降序，top 5） */
	changed: Array<{ path: string; delta: number }>;
	changedCount: number;
	/** 02 今日到期摘录数；null = 读不到 */
	dueReview: number | null;
	/** 02 今天新增摘录数；null = 未装或读不到 */
	hlTodayNew: number | null;
	hlInstalled: boolean;
	hlInbox: number;
	hlQuestions: number;
	/** 03 今天新建笔记里的大纲标题数；null = 读不到 */
	newOutlines: number | null;
	/** wiki 断链目标（按被引次数降序，top 5） */
	brokenTop: Array<{ name: string; refs: number }>;
	brokenTotal: number;
}

function basenameOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i >= 0 ? path.slice(i + 1) : path;
}

function deltaText(delta: number): string {
	if (delta > 0) return `+${delta} 字`;
	if (delta < 0) return `${delta} 字`;
	return "改动";
}

function greetText(): string {
	const h = new Date().getHours();
	if (h < 6) return "夜深了";
	if (h < 11) return "早上好";
	if (h < 14) return "中午好";
	if (h < 18) return "下午好";
	return "晚上好";
}

function dateText(): string {
	const d = new Date();
	const wd = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
	return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${wd}`;
}

function parentLabel(path: string): string {
	const i = path.lastIndexOf("/");
	return i > 0 ? path.slice(0, i) : "库根目录";
}

function relTime(ms: number): string {
	const diff = Date.now() - ms;
	if (diff < 60_000) return "刚刚";
	if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
	if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
	if (diff < 30 * 86400_000) return `${Math.floor(diff / 86400_000)} 天前`;
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function uniquePath(app: { vault: { getAbstractFileByPath: (p: string) => unknown } }, base: string): Promise<string> {
	let i = 0;
	for (;;) {
		const name = i === 0 ? base : `${base} ${i}`;
		const p = `${name}.md`;
		if (!app.vault.getAbstractFileByPath(p)) return p;
		i++;
	}
}
