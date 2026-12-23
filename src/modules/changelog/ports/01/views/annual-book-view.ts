// 年度之书（P0 亮点 · 三合一）：把「年度之书 / 主题季 / 回声墙」收进同一本册子。
// 一屏三章：封皮（年份 + 当前季）→ 主题季（四季分布）→ 今年主册（年度笔迹）→ 回声墙（往年同月同日）。
// 数据只读真实库：按笔记当前修改时间编年，不造历史。
import { ItemView, TFile, WorkspaceLeaf, setIcon } from "obsidian";

export const ANNUAL_BOOK_VIEW_TYPE = "workbench-changelog-annual-book";

interface Season {
	key: "spring" | "summer" | "autumn" | "winter";
	label: string;
	note: string;
	icon: string;
	months: string;
}

const SEASONS: Season[] = [
	{ key: "spring", label: "春 · 萌芽", note: "新芽破土，先把想写的都记下来。", icon: "sprout", months: "3–5 月" },
	{ key: "summer", label: "夏 · 生长", note: "枝叶最盛，适合把长文往前推。", icon: "flower-2", months: "6–8 月" },
	{ key: "autumn", label: "秋 · 收成", note: "把散落的笔记收拢成册。", icon: "wheat", months: "9–11 月" },
	{ key: "winter", label: "冬 · 沉淀", note: "围炉回看，旧字里自有回声。", icon: "snowflake", months: "12–2 月" },
];

function seasonOfMonth(month: number): Season {
	if (month >= 3 && month <= 5) return SEASONS[0];
	if (month >= 6 && month <= 8) return SEASONS[1];
	if (month >= 9 && month <= 11) return SEASONS[2];
	return SEASONS[3];
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

export class AnnualBookView extends ItemView {
	private year: number;
	private years: number[] = [];
	private renderSeq = 0;

	constructor(leaf: WorkspaceLeaf, _host?: unknown) {
		super(leaf);
		this.year = new Date().getFullYear();
	}

	getViewType(): string {
		return ANNUAL_BOOK_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "年度之书";
	}

	getIcon(): string {
		return "book-open";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("vc-ab-root");
		await this.render();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	private get allFiles(): TFile[] {
		return this.app.vault.getMarkdownFiles().filter((f) => f.path !== "");
	}

	private async render(): Promise<void> {
		const seq = ++this.renderSeq;
		const root = this.contentEl;
		root.empty();
		root.addClass("vc-ab-root");

		const now = new Date();
		const files = this.allFiles;
		const yearSet = new Set<number>([now.getFullYear()]);
		for (const f of files) yearSet.add(new Date(f.stat.mtime).getFullYear());
		this.years = [...yearSet].sort((a, b) => b - a);
		if (!this.years.includes(this.year)) this.year = this.years[0] ?? now.getFullYear();

		const inYear = files.filter((f) => new Date(f.stat.mtime).getFullYear() === this.year);
		const nowSeason = seasonOfMonth(now.getMonth() + 1);

		this.renderCover(root, inYear, nowSeason);
		const chapters = root.createDiv({ cls: "vc-ab-chapters" });
		this.renderStats(chapters, inYear);
		this.renderSeasons(chapters, inYear, nowSeason, files);
		this.renderVolume(chapters, inYear);
		this.renderEcho(chapters, files, seq, root);
	}

	private renderCover(root: HTMLElement, inYear: TFile[], nowSeason: Season): void {
		const hero = root.createDiv({ cls: "vc-ab-hero" });
		const badge = hero.createDiv({ cls: "vc-ab-hero-badge" });
		setIcon(badge, "book-open");
		const main = hero.createDiv({ cls: "vc-ab-hero-main" });
		main.createDiv({ cls: "vc-ab-hero-title", text: "年度之书" });
		main.createDiv({ cls: "vc-ab-hero-sub", text: "把这一年的笔迹装订成册：主题季、今年主册与回声墙，都在这里。" });
		const right = hero.createDiv({ cls: "vc-ab-hero-right" });
		const seasonChip = right.createDiv({ cls: "vc-ab-season-chip" });
		seasonChip.dataset.season = nowSeason.key;
		const sico = seasonChip.createSpan({ cls: "vc-ab-ico" });
		setIcon(sico, nowSeason.icon);
		seasonChip.createSpan({ text: `此刻 · ${nowSeason.label}` });

		const nav = right.createDiv({ cls: "vc-ab-year-nav" });
		const prev = nav.createEl("button", { cls: "vc-ab-year-btn", attr: { type: "button", "aria-label": "上一年" } });
		setIcon(prev, "chevron-left");
		const hit = this.years.indexOf(this.year);
		prev.disabled = hit < 0 || hit >= this.years.length - 1;
		prev.addEventListener("click", () => {
			const i = this.years.indexOf(this.year);
			if (i >= 0 && i < this.years.length - 1) {
				this.year = this.years[i + 1];
				void this.render();
			}
		});
		nav.createSpan({ cls: "vc-ab-year", text: `${this.year} 年` });
		const next = nav.createEl("button", { cls: "vc-ab-year-btn", attr: { type: "button", "aria-label": "下一年" } });
		setIcon(next, "chevron-right");
		next.disabled = hit <= 0;
		next.addEventListener("click", () => {
			const i = this.years.indexOf(this.year);
			if (i > 0) {
				this.year = this.years[i - 1];
				void this.render();
			}
		});
		hero.createDiv({ cls: "vc-ab-hero-foot", text: `编年依据：笔记当前修改时间 · 本年 ${inYear.length} 篇留痕` });
	}

	private renderStats(parent: HTMLElement, inYear: TFile[]): void {
		const months = new Map<number, number>();
		for (const f of inYear) {
			const m = new Date(f.stat.mtime).getMonth() + 1;
			months.set(m, (months.get(m) ?? 0) + 1);
		}
		let hotMonth = 0;
		let hotCount = 0;
		for (const [m, c] of months) {
			if (c > hotCount) { hotMonth = m; hotCount = c; }
		}
		let hotSeason = SEASONS[0];
		let hotSeasonCount = -1;
		const seasonCounts = new Map<string, number>();
		for (const f of inYear) {
			const s = seasonOfMonth(new Date(f.stat.mtime).getMonth() + 1);
			const c = (seasonCounts.get(s.key) ?? 0) + 1;
			seasonCounts.set(s.key, c);
			if (c > hotSeasonCount) { hotSeasonCount = c; hotSeason = s; }
		}
		const strip = parent.createDiv({ cls: "vc-ab-stats" });
		const items: Array<[string, string, string]> = [
			["book-marked", `${inYear.length}`, "本年留痕笔记"],
			["calendar-check", `${months.size} / 12`, "动过笔的月份"],
			["flame", hotMonth ? `${hotMonth} 月` : "—", hotMonth ? `最热月份 · ${hotCount} 篇` : "尚无记录"],
			["leaf", inYear.length ? hotSeason.label : "—", inYear.length ? "最丰的一季" : "等待第一篇"],
		];
		for (const [icon, value, label] of items) {
			const cell = strip.createDiv({ cls: "vc-ab-stat" });
			const ic = cell.createSpan({ cls: "vc-ab-stat-ico" });
			setIcon(ic, icon);
			cell.createDiv({ cls: "vc-ab-stat-val", text: value });
			cell.createDiv({ cls: "vc-ab-stat-label", text: label });
		}
	}

	private renderSeasons(parent: HTMLElement, inYear: TFile[], nowSeason: Season, all: TFile[]): void {
		const sec = this.section(parent, "主题季", "seasons", "四季各有各的写法，当前正在哪一季。");
		const counts = new Map<string, number>();
		for (const s of SEASONS) counts.set(s.key, 0);
		for (const f of inYear) {
			const s = seasonOfMonth(new Date(f.stat.mtime).getMonth() + 1);
			counts.set(s.key, (counts.get(s.key) ?? 0) + 1);
		}
		const total = inYear.length || 1;
		const grid = sec.createDiv({ cls: "vc-ab-seasons" });
		const currentYear = new Date().getFullYear();
		for (const s of SEASONS) {
			const count = counts.get(s.key) ?? 0;
			const pct = Math.round((count / total) * 100);
			const card = grid.createDiv({ cls: "vc-ab-season" });
			card.dataset.season = s.key;
			if (this.year === currentYear && s.key === nowSeason.key) card.addClass("is-now");
			const top = card.createDiv({ cls: "vc-ab-season-top" });
			const ic = top.createSpan({ cls: "vc-ab-ico" });
			setIcon(ic, s.icon);
			top.createSpan({ cls: "vc-ab-season-name", text: s.label });
			top.createSpan({ cls: "vc-ab-season-month", text: s.months });
			card.createDiv({ cls: "vc-ab-season-note", text: s.note });
			const bar = card.createDiv({ cls: "vc-ab-season-bar" });
			const fill = bar.createDiv({ cls: "vc-ab-season-fill" });
			fill.dataset.pct = String(Math.min(100, Math.round(pct / 10) * 10));
			const foot = card.createDiv({ cls: "vc-ab-season-foot" });
			foot.createSpan({ text: `${count} 篇 · ${pct}%` });
			if (this.year === currentYear && s.key === nowSeason.key) {
				foot.createSpan({ cls: "vc-ab-season-nowtag", text: "当前季" });
			}
		}
		const past = all.filter((f) => new Date(f.stat.mtime).getFullYear() < this.year).length;
		if (past > 0) {
			sec.createDiv({ cls: "vc-ab-hint", text: `另有 ${past} 篇更早年份的笔记，切换到往年即可翻看。` });
		}
	}

	private renderVolume(parent: HTMLElement, inYear: TFile[]): void {
		const sec = this.section(parent, "今年主册", "volume", "这一年在手边反复摩挲的篇章。");
		if (!inYear.length) {
			sec.createDiv({ cls: "vc-ab-empty", text: `${this.year} 年的书页还空着，去写下一段吧。` });
			return;
		}
		const top = [...inYear]
			.sort((a, b) => (b.stat.mtime - a.stat.mtime) || (b.stat.size - a.stat.size))
			.slice(0, 6);
		const list = sec.createDiv({ cls: "vc-ab-list" });
		top.forEach((f, i) => {
			const row = list.createEl("button", { cls: "vc-ab-row", attr: { type: "button", title: `打开 ${f.path}` } });
			row.createSpan({ cls: "vc-ab-row-no", text: pad2(i + 1) });
			const body = row.createSpan({ cls: "vc-ab-row-body" });
			body.createSpan({ cls: "vc-ab-row-title", text: f.basename });
			const d = new Date(f.stat.mtime);
			body.createSpan({ cls: "vc-ab-row-meta", text: `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${seasonOfMonth(d.getMonth() + 1).label.split(" ")[0]} · ${Math.max(1, Math.round(f.stat.size / 1024))} KB` });
			const arrow = row.createSpan({ cls: "vc-ab-row-arrow" });
			setIcon(arrow, "arrow-up-right");
			row.addEventListener("click", () => {
				void this.app.workspace.getLeaf(false).openFile(f);
			});
		});
	}

	private renderEcho(parent: HTMLElement, all: TFile[], seq: number, root: HTMLElement): void {
		const sec = this.section(parent, "回声墙", "echo", "往年同一时节留下的字，今天读来是回声。");
		const now = new Date();
		const todayM = now.getMonth() + 1;
		const todayD = now.getDate();
		const sameDay = all.filter((f) => {
			const d = new Date(f.stat.mtime);
			return d.getFullYear() < now.getFullYear() && d.getMonth() + 1 === todayM && d.getDate() === todayD;
		});
		let picks = sameDay;
		let label = "往年今日";
		if (!picks.length) {
			picks = all.filter((f) => {
				const d = new Date(f.stat.mtime);
				return d.getFullYear() < now.getFullYear() && d.getMonth() + 1 === todayM;
			});
			label = "往年同月";
		}
		if (!picks.length) {
			picks = all.filter((f) => {
				const d = new Date(f.stat.mtime);
				return d.getFullYear() < now.getFullYear() && seasonOfMonth(d.getMonth() + 1).key === seasonOfMonth(todayM).key;
			});
			label = "往年同季";
		}
		if (!picks.length) {
			sec.createDiv({ cls: "vc-ab-empty", text: "还没有往年的回声。等明年今天，今年的字会回来找你。" });
			return;
		}
		const picked = picks.sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, 6);
		sec.createDiv({ cls: "vc-ab-echo-label", text: `${label} · ${picked.length} 封` });
		const wall = sec.createDiv({ cls: "vc-ab-echo-wall" });
		for (const f of picked) {
			const d = new Date(f.stat.mtime);
			const card = wall.createEl("button", { cls: "vc-ab-echo-card", attr: { type: "button", title: `打开 ${f.path}` } });
			card.createDiv({ cls: "vc-ab-echo-year", text: String(d.getFullYear()) });
			card.createDiv({ cls: "vc-ab-echo-title", text: f.basename });
			const body = card.createDiv({ cls: "vc-ab-echo-body", text: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日，你曾写下这篇。` });
			card.addEventListener("click", () => {
				void this.app.workspace.getLeaf(false).openFile(f);
			});
			void this.fillEchoSnippet(body, f, seq, root);
		}
	}

	private async fillEchoSnippet(el: HTMLElement, f: TFile, seq: number, root: HTMLElement): Promise<void> {
		try {
			const raw = await this.app.vault.cachedRead(f);
			if (seq !== this.renderSeq || !root.isConnected) return;
			const text = raw
				.replace(/^---\n[\s\S]*?\n---\n?/, "")
				.replace(/```[\s\S]*?```/g, " ")
				.replace(/[#>*`\-\[\]()|]/g, " ")
				.replace(/\s+/g, " ")
				.trim();
			if (text) {
				const d = new Date(f.stat.mtime);
				el.setText(`「${text.slice(0, 64)}${text.length > 64 ? "…" : ""}」`);
				el.dataset.year = String(d.getFullYear());
			}
		} catch { /* 读不到正文就保留日期描述 */ }
	}

	private section(parent: HTMLElement, title: string, key: string, sub: string): HTMLElement {
		const sec = parent.createEl("section", { cls: "vc-ab-section", attr: { "data-chapter": key } });
		const head = sec.createDiv({ cls: "vc-ab-sec-head" });
		const t = head.createDiv({ cls: "vc-ab-sec-title-wrap" });
		t.createSpan({ cls: "vc-ab-sec-title", text: title });
		t.createSpan({ cls: "vc-ab-sec-sub", text: sub });
		return sec;
	}
}