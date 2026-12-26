// 年度之书（P0 亮点 · 三合一）：把「年度之书 / 主题季 / 回声墙」收进同一本册子。
// 一屏四章：封皮（年份 + 当前季 + 随机翻页）→ 十二个月条 → 主题季（四季分布）→ 今年主册（可搜可按月筛）→ 回声墙（往年同月同日，可换一批）。
// 数据只读真实库：按笔记当前修改时间编年，不造历史。
import { ItemView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";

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

function bucket10(value: number, max: number): string {
	if (max <= 0 || value <= 0) return "0";
	return String(Math.max(1, Math.min(10, Math.round((value / max) * 10))));
}

export class AnnualBookView extends ItemView {
	private year: number;
	private years: number[] = [];
	private renderSeq = 0;
	private monthFilter: number | null = null;
	private tagFilter: string | null = null;
	private query = "";
	private echoOffset = 0;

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
		// 2026-12-23：切回本页时按最新库内容重绘；首屏渲染失败时给出错误现场与重试，而不是整页打不开。
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf === this.leaf) void this.safeRender();
			}),
		);
		await this.safeRender();
	}

	private async safeRender(): Promise<void> {
		try {
			await this.render();
		} catch (e) {
			console.error("[年度之书] 渲染失败", e);
			const msg = e instanceof Error ? e.message : String(e);
			this.contentEl.empty();
			const box = this.contentEl.createDiv({ cls: "vc-ab-empty" });
			box.createDiv({ text: `年度之书渲染失败：${msg}` });
			const retry = box.createEl("button", { cls: "vc-ab-year-btn", text: "重试" });
			retry.addEventListener("click", () => void this.safeRender());
		}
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
		this.renderKeywords(root, inYear);
		const chapters = root.createDiv({ cls: "vc-ab-chapters" });
		this.renderStats(chapters, inYear);
		this.renderMonthStrip(chapters, inYear, now);
		this.renderSeasons(chapters, inYear, nowSeason, files, now);
		this.renderVolume(chapters, inYear);
		this.renderEcho(chapters, files, seq, root);
	}

	private setYear(next: number): void {
		this.year = next;
		this.monthFilter = null;
		this.tagFilter = null;
		this.query = "";
		this.echoOffset = 0;
		void this.render();
	}

	private open(f: TFile): void {
		void this.app.workspace.getLeaf(false).openFile(f);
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

		const actions = right.createDiv({ cls: "vc-ab-hero-actions" });
		const nav = actions.createDiv({ cls: "vc-ab-year-nav" });
		const prev = nav.createEl("button", { cls: "vc-ab-year-btn", attr: { type: "button", "aria-label": "上一年", title: "上一年" } });
		setIcon(prev, "chevron-left");
		const hit = this.years.indexOf(this.year);
		prev.disabled = hit < 0 || hit >= this.years.length - 1;
		prev.addEventListener("click", () => {
			const i = this.years.indexOf(this.year);
			if (i >= 0 && i < this.years.length - 1) this.setYear(this.years[i + 1]);
		});
		nav.createSpan({ cls: "vc-ab-year", text: `${this.year} 年` });
		const next = nav.createEl("button", { cls: "vc-ab-year-btn", attr: { type: "button", "aria-label": "下一年", title: "下一年" } });
		setIcon(next, "chevron-right");
		next.disabled = hit <= 0;
		next.addEventListener("click", () => {
			const i = this.years.indexOf(this.year);
			if (i > 0) this.setYear(this.years[i - 1]);
		});
		const shuffle = actions.createEl("button", {
			cls: "vc-ab-shuffle",
			attr: { type: "button", title: "随机翻开本年的一篇笔记" },
		});
		const shico = shuffle.createSpan({ cls: "vc-ab-ico" });
		setIcon(shico, "shuffle");
		shuffle.createSpan({ text: "翻一页" });
		shuffle.disabled = !inYear.length;
		shuffle.addEventListener("click", () => {
			if (!inYear.length) {
				new Notice("这一年还没有笔记可翻");
				return;
			}
			const pick = inYear[Math.floor(Math.random() * inYear.length)];
			this.open(pick);
		});
		hero.createDiv({ cls: "vc-ab-hero-foot", text: `编年依据：笔记当前修改时间 · 本年 ${inYear.length} 篇留痕` });
	}

	private fileTags(f: TFile): string[] {
		const cache = this.app.metadataCache.getFileCache(f);
		const out: string[] = [];
		for (const t of cache?.tags ?? []) {
			const name = t.tag.replace(/^#/, "").trim();
			if (name) out.push(name);
		}
		const fm = cache?.frontmatter?.tags;
		const fmList: unknown[] = Array.isArray(fm) ? fm : fm ? [fm] : [];
		for (const t of fmList) {
			if (typeof t === "string" && t.trim()) out.push(t.replace(/^#/, "").trim());
		}
		return [...new Set(out)];
	}

	/** 年度关键词：今年笔记里最常出现的标签，点一下筛主册。 */
	private renderKeywords(parent: HTMLElement, inYear: TFile[]): void {
		if (!inYear.length) return;
		const counts = new Map<string, number>();
		for (const f of inYear) {
			for (const t of this.fileTags(f)) counts.set(t, (counts.get(t) ?? 0) + 1);
		}
		const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
		if (!top.length) return;
		const sec = parent.createDiv({ cls: "vc-ab-keywords" });
		const head = sec.createDiv({ cls: "vc-ab-kw-head" });
		const ico = head.createSpan({ cls: "vc-ab-ico" });
		setIcon(ico, "hash");
		head.createSpan({ cls: "vc-ab-kw-title", text: `${this.year} 年度关键词` });
		const wrap = sec.createDiv({ cls: "vc-ab-kw-wrap" });
		for (const [tag, n] of top) {
			const active = this.tagFilter === tag;
			const chip = wrap.createEl("button", {
				cls: "vc-ab-kw-chip",
				attr: { type: "button", "aria-pressed": active ? "true" : "false", title: `只看标签 #${tag} 的篇章` },
			});
			if (active) chip.addClass("is-active");
			chip.createSpan({ cls: "vc-ab-kw-name", text: `#${tag}` });
			chip.createSpan({ cls: "vc-ab-kw-count", text: String(n) });
			chip.addEventListener("click", () => {
				this.tagFilter = active ? null : tag;
				void this.render();
			});
		}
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
			["leaf", inYear.length ? hotSeason.label.split(" ")[0] : "—", inYear.length ? "最丰的一季" : "等待第一篇"],
		];
		for (const [icon, value, label] of items) {
			const cell = strip.createDiv({ cls: "vc-ab-stat" });
			const ic = cell.createSpan({ cls: "vc-ab-stat-ico" });
			setIcon(ic, icon);
			cell.createDiv({ cls: "vc-ab-stat-val", text: value });
			cell.createDiv({ cls: "vc-ab-stat-label", text: label });
		}
	}

	private renderMonthStrip(parent: HTMLElement, inYear: TFile[], now: Date): void {
		const counts = new Array<number>(12).fill(0);
		for (const f of inYear) counts[new Date(f.stat.mtime).getMonth()] += 1;
		const max = Math.max(...counts, 0);
		const sec = this.section(parent, "十二个月", "months", "哪几个月写得最勤，一眼看出；点月份可只看当月。");
		const chart = sec.createDiv({ cls: "vc-ab-months" });
		const thisYear = this.year === now.getFullYear();
		for (let i = 0; i < 12; i++) {
			const c = counts[i];
			const col = chart.createEl("button", {
				cls: "vc-ab-month",
				attr: { type: "button", title: `${i + 1} 月 · ${c} 篇`, "aria-pressed": this.monthFilter === i + 1 ? "true" : "false" },
			});
			if (this.monthFilter === i + 1) col.addClass("is-active");
			if (thisYear && i === now.getMonth()) col.addClass("is-now");
			if (!c) col.addClass("is-empty");
			const track = col.createSpan({ cls: "vc-ab-month-track" });
			const bar = track.createSpan({ cls: "vc-ab-month-bar" });
			bar.dataset.level = bucket10(c, max);
			col.createSpan({ cls: "vc-ab-month-num", text: String(i + 1) });
			col.createSpan({ cls: "vc-ab-month-count", text: c ? String(c) : "" });
			col.addEventListener("click", () => {
				this.monthFilter = this.monthFilter === i + 1 ? null : i + 1;
				void this.render();
			});
		}
	}

	private renderSeasons(parent: HTMLElement, inYear: TFile[], nowSeason: Season, all: TFile[], now: Date): void {
		const sec = this.section(parent, "主题季", "seasons", "四季各有各的写法，当前正在哪一季。");
		const counts = new Map<string, number>();
		const rep = new Map<string, TFile>();
		for (const s of SEASONS) counts.set(s.key, 0);
		for (const f of inYear) {
			const s = seasonOfMonth(new Date(f.stat.mtime).getMonth() + 1);
			counts.set(s.key, (counts.get(s.key) ?? 0) + 1);
			const prev = rep.get(s.key);
			if (!prev || f.stat.mtime > prev.stat.mtime) rep.set(s.key, f);
		}
		const total = inYear.length || 1;
		const grid = sec.createDiv({ cls: "vc-ab-seasons" });
		const currentYear = now.getFullYear();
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
			const repFile = rep.get(s.key);
			if (repFile) {
				const line = card.createDiv({ cls: "vc-ab-season-rep" });
				const rbtn = line.createEl("button", { cls: "vc-ab-season-replink", attr: { type: "button", title: `打开 ${repFile.path}` } });
				rbtn.createSpan({ text: "代表 · " });
				rbtn.createSpan({ cls: "vc-ab-season-repname", text: `《${repFile.basename}》` });
				rbtn.addEventListener("click", () => this.open(repFile));
			} else {
				card.createDiv({ cls: "vc-ab-season-rep vc-ab-season-rep-empty", text: "这一季还没有落笔" });
			}
		}
		const past = all.filter((f) => new Date(f.stat.mtime).getFullYear() < this.year).length;
		if (past > 0) {
			sec.createDiv({ cls: "vc-ab-hint", text: `另有 ${past} 篇更早年份的笔记，切换到往年即可翻看。` });
		}
	}

	private renderVolume(parent: HTMLElement, inYear: TFile[]): void {
		const sec = this.section(parent, "今年主册", "volume", "这一年在手边反复摩挲的篇章。");
		const head = sec.querySelector(".vc-ab-sec-head") as HTMLElement | null;
		if (head) {
			const tools = head.createDiv({ cls: "vc-ab-sec-tools" });
			const search = tools.createEl("input", {
				cls: "vc-ab-search",
				attr: { type: "search", placeholder: "搜标题或标签…", "aria-label": "搜索本年主册标题或标签" },
			});
			search.value = this.query;
			if (this.monthFilter != null) {
				const chip = tools.createEl("button", {
					cls: "vc-ab-filter-chip",
					attr: { type: "button", title: "清除月份筛选" },
				});
				chip.createSpan({ text: `${this.monthFilter} 月` });
				const x = chip.createSpan({ cls: "vc-ab-ico" });
				setIcon(x, "x");
				chip.addEventListener("click", () => {
					this.monthFilter = null;
					void this.render();
				});
			}
			if (this.tagFilter != null) {
				const chip = tools.createEl("button", {
					cls: "vc-ab-filter-chip vc-ab-tag-filter",
					attr: { type: "button", title: "清除标签筛选" },
				});
				chip.createSpan({ text: `#${this.tagFilter}` });
				const x = chip.createSpan({ cls: "vc-ab-ico" });
				setIcon(x, "x");
				chip.addEventListener("click", () => {
					this.tagFilter = null;
					void this.render();
				});
			}
			const count = tools.createSpan({ cls: "vc-ab-result-count" });
			const list = sec.createDiv({ cls: "vc-ab-list" });
			let limit = 12;
			const draw = (): void => {
				const q = this.query.trim().toLowerCase();
				let rows = inYear;
				if (this.monthFilter != null) rows = rows.filter((f) => new Date(f.stat.mtime).getMonth() + 1 === this.monthFilter);
				if (this.tagFilter != null) rows = rows.filter((f) => this.fileTags(f).includes(this.tagFilter as string));
				if (q) {
					const qq = q.replace(/^#/, "");
					rows = rows.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q) || this.fileTags(f).some((t) => t.toLowerCase().includes(qq)));
				}
				rows = [...rows].sort((a, b) => (b.stat.mtime - a.stat.mtime) || (b.stat.size - a.stat.size));
				count.setText(`${rows.length} 篇`);
				list.empty();
				if (!rows.length) {
					const msg = inYear.length ? "没有符合条件的篇章，换个关键词或月份试试。" : `${this.year} 年的书页还空着，去写下一段吧。`;
					list.createDiv({ cls: "vc-ab-empty", text: msg });
					return;
				}
				const shown = rows.slice(0, limit);
				shown.forEach((f, i) => {
					const row = list.createEl("button", { cls: "vc-ab-row", attr: { type: "button", title: `打开 ${f.path}` } });
					row.createSpan({ cls: "vc-ab-row-no", text: pad2(i + 1) });
					const body = row.createSpan({ cls: "vc-ab-row-body" });
					body.createSpan({ cls: "vc-ab-row-title", text: f.basename });
					const d = new Date(f.stat.mtime);
					const folder = f.path.includes("/") ? f.path.split("/")[0] : "根目录";
					body.createSpan({ cls: "vc-ab-row-meta", text: `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${seasonOfMonth(d.getMonth() + 1).label.split(" ")[0]} · ${folder} · ${Math.max(1, Math.round(f.stat.size / 1024))} KB` });
					const arrow = row.createSpan({ cls: "vc-ab-row-arrow" });
					setIcon(arrow, "arrow-up-right");
					row.addEventListener("click", () => this.open(f));
				});
				if (rows.length > shown.length) {
					const more = list.createEl("button", {
						cls: "vc-ab-list-more vc-ab-list-more-btn",
						attr: { type: "button", title: "再展开 12 篇本年主册" },
					});
					more.setText(`再看 12 篇（还有 ${rows.length - shown.length} 篇）`);
					more.addEventListener("click", () => {
						limit += 12;
						draw();
					});
				}
			};
			search.addEventListener("input", () => {
				this.query = search.value;
				limit = 12;
				draw();
			});
			draw();
			return;
		}
		if (!inYear.length) {
			sec.createDiv({ cls: "vc-ab-empty", text: `${this.year} 年的书页还空着，去写下一段吧。` });
		}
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
		const sorted = [...picks].sort((a, b) => b.stat.mtime - a.stat.mtime);
		const top = sec.querySelector(".vc-ab-sec-head") as HTMLElement | null;
		if (top) {
			const tools = top.createDiv({ cls: "vc-ab-sec-tools" });
			tools.createSpan({ cls: "vc-ab-echo-label", text: `${label} · ${sorted.length} 封` });
			if (sorted.length > 6) {
				const swap = tools.createEl("button", { cls: "vc-ab-mini-btn", attr: { type: "button", title: "换一批回声" } });
				const ic = swap.createSpan({ cls: "vc-ab-ico" });
				setIcon(ic, "refresh-cw");
				swap.createSpan({ text: "换一批" });
				swap.addEventListener("click", () => {
					this.echoOffset = (this.echoOffset + 6) % sorted.length;
					void this.render();
				});
			}
		}
		const start = sorted.length > 6 ? this.echoOffset % sorted.length : 0;
		const picked: TFile[] = [];
		for (let i = 0; i < Math.min(6, sorted.length); i++) {
			picked.push(sorted[(start + i) % sorted.length]);
		}
		const wall = sec.createDiv({ cls: "vc-ab-echo-wall" });
		for (const f of picked) {
			const d = new Date(f.stat.mtime);
			const card = wall.createEl("button", { cls: "vc-ab-echo-card", attr: { type: "button", title: `打开 ${f.path}` } });
			card.createDiv({ cls: "vc-ab-echo-year", text: String(d.getFullYear()) });
			card.createDiv({ cls: "vc-ab-echo-title", text: f.basename });
			const body = card.createDiv({ cls: "vc-ab-echo-body", text: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日，你曾写下这篇。` });
			card.addEventListener("click", () => this.open(f));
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
				el.setText(`「${text.slice(0, 88)}${text.length > 88 ? "…" : ""}」`);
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