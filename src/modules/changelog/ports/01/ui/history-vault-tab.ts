/**
 * 历史版本面板 ·「整库」页签（历史方案 v3 · P2）
 * 豆包工作 · 2026-12-24
 *
 * 把原有整库时间旅行能力并入左侧悬浮面板的第二个页签（不混入单文件时间轴）：
 *  - 选日期（前一天 / 后一天 / 今天）+ 看当天文件树（可搜索）+ 点文件只读预览当日内容
 *  - 该日无记录时自动找附近两周内最近有记录的一天，一键跳转
 *  - 导出时间胶囊 / 预览还原影响 / 还原整库：复用既有 TimeTravelModal（同一套确认 + 整库备份 + 审计链），
 *    打开时带入本页签当前所选日期，避免另写第二套高危逻辑
 */
import { Component, MarkdownRenderer, Notice, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { ChangeSource, ChangeStatus, VaultFileState } from "../models";
import { dateToKey, shiftDay, RestoreImpactModal, TimeTravelModal } from "./time-travel-modal";

export interface HistoryVaultTabDeps {
	app: App;
	src: ChangeSource;
	storageDir: string;
	snapshot?: unknown;
	host: HTMLElement;
}

type VaultFilter = "all" | "existed" | "gone";

const STATUS_LABEL: Record<ChangeStatus, string> = {
	added: "新增",
	modified: "修改",
	deleted: "删除",
	renamed: "重命名",
};

/** 顶层文件夹分组；根目录散文件归到「根目录」。 */
function groupKeyOf(path: string): string {
	const i = path.indexOf("/");
	return i > 0 ? path.slice(0, i) : "根目录";
}

function baseName(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1);
	return name.replace(/\.md$/i, "") || name;
}

function folderOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i > 0 ? path.slice(0, i) : "根目录";
}

export class HistoryVaultTab {
	private app: App;
	private src: ChangeSource;
	private storageDir: string;
	private snapshot?: unknown;
	private host: HTMLElement;

	private renderComp = new Component();
	private dateKey: string;
	private states: VaultFileState[] = [];
	private q = "";
	private filter: VaultFilter = "all";
	/** 已展开的顶层文件夹；日期切换时重置为默认展开前两组。 */
	private expanded = new Set<string>();
	private loading = false;
	private error = "";
	private preview: { path: string; content: string; status: ChangeStatus } | null = null;
	private previewLoading = false;
	private built = false;
	private disposed = false;
	private token = 0;

	private dateInputEl!: HTMLInputElement;
	private listEl!: HTMLElement;
	private rowsEl: HTMLElement | null = null;
	private progressEl!: HTMLElement;

	constructor(deps: HistoryVaultTabDeps) {
		this.app = deps.app;
		this.src = deps.src;
		this.storageDir = deps.storageDir;
		this.snapshot = deps.snapshot;
		this.host = deps.host;
		this.dateKey = dateToKey(new Date());
	}

	mount(): void {
		if (this.built) return;
		this.built = true;
		this.renderComp.load();
		this.build();
		void this.load();
	}

	destroy(): void {
		this.disposed = true;
		try {
			this.renderComp.unload();
		} catch {
			/* ignore */
		}
		try {
			this.host.empty();
		} catch {
			/* ignore */
		}
	}

	private build(): void {
		const host = this.host;
		host.empty();
		host.classList.add("vc-hp-vault");

		const head = host.createDiv({ cls: "vc-hp-vault-head" });
		const prev = head.createEl("button", { cls: "vc-hp-icon-btn", attr: { type: "button", "aria-label": "前一天", title: "前一天" } });
		setIcon(prev, "chevron-left");
		prev.addEventListener("click", () => this.goDate(shiftDay(this.dateKey, -1)));
		const input = head.createEl("input", { cls: "vc-hp-vault-date", attr: { type: "date", "aria-label": "选择日期" } }) as HTMLInputElement;
		this.dateInputEl = input;
		input.value = this.dateKey;
		input.addEventListener("change", () => {
			if (input.value) this.goDate(input.value);
		});
		const next = head.createEl("button", { cls: "vc-hp-icon-btn", attr: { type: "button", "aria-label": "后一天", title: "后一天" } });
		setIcon(next, "chevron-right");
		next.addEventListener("click", () => this.goDate(shiftDay(this.dateKey, 1)));
		const today = head.createEl("button", { cls: "vc-hp-btn", text: "今天", attr: { type: "button" } });
		today.addEventListener("click", () => this.goDate(dateToKey(new Date())));

		const actions = host.createDiv({ cls: "vc-hp-vault-actions" });
		const openFull = actions.createEl("button", {
			cls: "vc-hp-btn vc-hp-btn--primary",
			text: "导出 / 还原整库…",
			attr: { type: "button", title: "打开整库时间旅行：导出时间胶囊、预览还原影响、还原整库（确认 + 整库备份）" },
		});
		openFull.addEventListener("click", () => this.openModal());
		const impact = actions.createEl("button", { cls: "vc-hp-btn", text: "预览还原影响", attr: { type: "button" } });
		impact.addEventListener("click", () => this.previewImpact());

		this.progressEl = host.createDiv({ cls: "vc-hp-vault-progress" });
		this.progressEl.hidden = true;
		this.listEl = host.createDiv({ cls: "vc-hp-vault-body" });
	}

	private goDate(key: string): void {
		this.dateKey = key;
		if (this.dateInputEl) this.dateInputEl.value = key;
		this.preview = null;
		this.q = "";
		this.filter = "all";
		this.expanded.clear();
		void this.load();
	}

	private openModal(): void {
		new TimeTravelModal(
			this.app,
			this.src,
			this.storageDir,
			this.snapshot as never,
			this.dateKey,
			() => {
				if (!this.disposed) void this.load();
			},
		).open();
	}

	private async load(): Promise<void> {
		const key = this.dateKey;
		const myToken = ++this.token;
		this.loading = true;
		this.error = "";
		this.preview = null;
		this.renderList();
		try {
			const res = await this.src.getVaultStateAt?.(key);
			if (this.disposed || myToken !== this.token) return;
			this.states = Array.isArray(res?.states) ? res!.states : [];
			// 默认只展开前两个文件夹，避免 600+ 文件一次铺满；其余按文件夹折叠。
			this.expanded.clear();
			const keys = Array.from(new Set(this.states.map((s) => groupKeyOf(s.path)))).sort((a, b) => a.localeCompare(b, "zh"));
			for (const k of keys.slice(0, 2)) this.expanded.add(k);
			this.loading = false;
			this.renderList();
		} catch (e) {
			if (this.disposed || myToken !== this.token) return;
			this.loading = false;
			this.error = "读取整库状态失败：" + (e instanceof Error ? e.message : String(e));
			this.renderList();
		}
	}

	private previewImpact(): void {
		const all = this.states.filter((s) => s.existedAtDate && s.ref);
		const usable = all.filter((s) => s.hasContent !== false);
		if (usable.length === 0) {
			new Notice("该日无可用于还原的文件（内容可能已被自动回收）");
			return;
		}
		new RestoreImpactModal(this.app, this.dateKey, usable, all.length - usable.length).open();
	}

	private async findNearestDay(): Promise<string | null> {
		for (let d = 1; d <= 14; d++) {
			for (const key of [shiftDay(this.dateKey, -d), shiftDay(this.dateKey, d)]) {
				try {
					const st = (await this.src.getVaultStateAt?.(key))?.states ?? [];
					if (st.length > 0) return key;
				} catch {
					/* 该日不可读，继续探测 */
				}
			}
		}
		return null;
	}

	private showPreview(): void {
		const p = this.preview;
		if (!p) return;
		const body = this.listEl;
		body.empty();
		const head = body.createDiv({ cls: "vc-hp-vault-prevhead" });
		const back = head.createEl("button", { cls: "vc-hp-btn", attr: { type: "button" } });
		setIcon(back.createSpan({ cls: "vc-hp-btn-ic" }), "arrow-left");
		back.createSpan({ text: "返回列表" });
		back.addEventListener("click", () => {
			this.preview = null;
			this.renderList();
		});
		head.createSpan({ cls: "vc-hp-vault-prevpath", text: p.path });
		const pane = body.createDiv({ cls: "vc-hp-vault-prev" });
		if (this.previewLoading) {
			pane.createDiv({ cls: "vc-hp-state", text: "正在读取当日内容…" });
			return;
		}
		void Promise.resolve(MarkdownRenderer.render(this.app, p.content, pane, p.path, this.renderComp)).catch(() => {
			pane.empty();
			pane.createEl("pre", { cls: "vc-hp-vault-plain", text: p.content });
		});
	}

	private async openFile(s: VaultFileState): Promise<void> {
		if (!s.existedAtDate) return;
		if (s.hasContent === false) {
			new Notice("该版本内容已被自动回收（仅保留元数据），无法预览");
			return;
		}
		const myToken = ++this.token;
		this.previewLoading = true;
		this.preview = { path: s.path, content: "", status: s.status };
		this.showPreview();
		try {
			const content = await this.src.getFileContent(s.ref!, s.path);
			if (this.disposed || myToken !== this.token) return;
			this.previewLoading = false;
			this.preview = { path: s.path, content: content ?? "", status: s.status };
			this.showPreview();
		} catch (e) {
			if (this.disposed || myToken !== this.token) return;
			this.previewLoading = false;
			this.preview = null;
			this.error = "预览失败：" + (e instanceof Error ? e.message : String(e));
			this.renderList();
		}
	}

	private async renderList(): Promise<void> {
		const body = this.listEl;
		if (!body) return;
		this.rowsEl = null;
		if (this.preview || this.previewLoading) {
			this.showPreview();
			return;
		}
		body.empty();
		if (this.loading) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-vault-loading" });
			box.createDiv({ cls: "vc-hp-skel vc-hp-skel-title" });
			box.createDiv({ cls: "vc-hp-skel vc-hp-skel-row" });
			box.createDiv({ cls: "vc-hp-skel vc-hp-skel-row is-short" });
			box.createDiv({ cls: "vc-hp-skel-line", text: "正在读取当日整库状态…" });
			return;
		}
		if (this.error) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-error" });
			box.createDiv({ text: this.error });
			const retry = box.createEl("button", { cls: "vc-hp-btn", text: "重试", attr: { type: "button" } });
			retry.addEventListener("click", () => void this.load());
			return;
		}
		if (this.states.length === 0) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-empty" });
			setIcon(box.createSpan({ cls: "vc-hp-empty-icon" }), "calendar-clock");
			box.createDiv({ cls: "vc-hp-empty-title", text: `${this.dateKey} 没有版本记录` });
			box.createDiv({ cls: "vc-hp-empty-sub", text: "正在查找附近两周内最近有记录的一天…" });
			const near = await this.findNearestDay();
			if (this.disposed) return;
			box.empty();
			setIcon(box.createSpan({ cls: "vc-hp-empty-icon" }), "calendar-clock");
			box.createDiv({ cls: "vc-hp-empty-title", text: `${this.dateKey} 没有版本记录` });
			if (near) {
				const jump = box.createEl("button", { cls: "vc-hp-btn", text: `跳到 ${near}`, attr: { type: "button" } });
				jump.addEventListener("click", () => this.goDate(near));
				box.createDiv({ cls: "vc-hp-empty-sub", text: "附近最近有记录的一天" });
			} else {
				box.createDiv({ cls: "vc-hp-empty-sub", text: "附近两周内都没有版本记录" });
			}
			return;
		}

		const existed = this.states.filter((s) => s.existedAtDate).length;
		const gone = this.states.length - existed;
		const usable = this.states.filter((s) => s.existedAtDate && s.hasContent !== false).length;
		const recycled = existed - usable;

		// ① 概览卡：先给规模与可信度（哪些能预览、哪些不在库）
		const overview = body.createDiv({ cls: "vc-hp-vault-overview" });
		const stats = overview.createDiv({ cls: "vc-hp-vault-stats" });
		const stat = (value: string, label: string, tone = ""): void => {
			const cell = stats.createDiv({ cls: "vc-hp-vstat" + (tone ? " " + tone : "") });
			cell.createDiv({ cls: "vc-hp-vstat-num", text: value });
			cell.createDiv({ cls: "vc-hp-vstat-label", text: label });
		};
		stat(String(existed), "当日在库");
		stat(String(usable), "可预览");
		stat(String(gone), "当日不在库");
		if (recycled > 0) stat(String(recycled), "内容已回收", "is-warn");
		overview.createDiv({
			cls: "vc-hp-vault-overview-note",
			text: `按文件夹查看 ${this.dateKey} 这天的整库快照；点任意文件可只读预览当天内容。`,
		});

		// ② 搜索 + 筛选条
		const tools = body.createDiv({ cls: "vc-hp-vault-tools" });
		const searchWrap = tools.createDiv({ cls: "vc-hp-vault-searchwrap" });
		setIcon(searchWrap.createSpan({ cls: "vc-hp-vault-search-ic" }), "search");
		const search = searchWrap.createEl("input", {
			cls: "vc-hp-vault-search",
			attr: { type: "search", placeholder: "搜索文件名或路径…", "aria-label": "按文件名或路径搜索当天文件" },
		}) as HTMLInputElement;
		search.value = this.q;
		const chips = tools.createDiv({ cls: "vc-hp-vault-chips" });
		const chipDefs: Array<{ id: VaultFilter; label: string; count: number }> = [
			{ id: "all", label: "全部", count: this.states.length },
			{ id: "existed", label: "在库", count: existed },
			{ id: "gone", label: "不在库", count: gone },
		];
		for (const f of chipDefs) {
			const b = chips.createEl("button", {
				cls: "vc-hp-vchip" + (this.filter === f.id ? " is-on" : ""),
				attr: { type: "button", "data-filter": f.id, "aria-pressed": String(this.filter === f.id) },
			});
			b.createSpan({ cls: "vc-hp-vchip-label", text: f.label });
			b.createSpan({ cls: "vc-hp-vchip-count", text: String(f.count) });
			b.addEventListener("click", () => {
				this.filter = f.id;
				chips.querySelectorAll<HTMLButtonElement>(".vc-hp-vchip").forEach((x) => {
					const on = x.dataset.filter === f.id;
					x.classList.toggle("is-on", on);
					x.setAttribute("aria-pressed", String(on));
				});
				this.renderRowsOnly();
			});
		}
		search.addEventListener("input", () => {
			this.q = search.value;
			this.renderRowsOnly();
		});

		this.rowsEl = body.createDiv({ cls: "vc-hp-vault-groups" });
		this.renderRowsOnly();
	}

	/** 只重绘分组列表（搜索输入 / 筛选切换 / 折叠展开时调用；不重建输入框，焦点不丢） */
	private renderRowsOnly(): void {
		const rowsHost = this.rowsEl;
		if (!rowsHost) return;
		rowsHost.empty();
		const q = this.q.trim().toLowerCase();
		const shown = this.states
			.filter((s) => {
				if (this.filter === "existed" && !s.existedAtDate) return false;
				if (this.filter === "gone" && s.existedAtDate) return false;
				return !q || s.path.toLowerCase().includes(q);
			})
			.slice()
			.sort((a, b) => a.path.localeCompare(b.path, "zh"));

		if (shown.length === 0) {
			const box = rowsHost.createDiv({ cls: "vc-hp-vault-noresult" });
			setIcon(box.createSpan({ cls: "vc-hp-vault-noresult-ic" }), "search-x");
			box.createDiv({ cls: "vc-hp-vault-noresult-title", text: "没有匹配的文件" });
			box.createDiv({
				cls: "vc-hp-vault-noresult-sub",
				text: this.filter === "gone" ? "这天所有文件都在库里，换个筛选看看。" : "换个关键词，或切换上方筛选条件。",
			});
			return;
		}

		const groups = new Map<string, VaultFileState[]>();
		for (const s of shown) {
			const key = groupKeyOf(s.path);
			const list = groups.get(key);
			if (list) list.push(s);
			else groups.set(key, [s]);
		}

		const summary = rowsHost.createDiv({ cls: "vc-hp-vault-summary" });
		summary.createSpan({ text: `${shown.length} 个文件` });
		summary.createSpan({ cls: "vc-hp-vault-summary-dot" });
		summary.createSpan({ text: `${groups.size} 个文件夹` });
		summary.createSpan({ cls: "vc-hp-vault-summary-hint", text: q ? "搜索时自动展开全部文件夹" : "点文件夹标题可展开 / 收起" });

		for (const [key, list] of groups) {
			const open = !!q || this.expanded.has(key);
			const group = rowsHost.createDiv({ cls: "vc-hp-vgroup" + (open ? " is-open" : "") });
			const head = group.createEl("button", {
				cls: "vc-hp-vgroup-head",
				attr: { type: "button", "aria-expanded": String(open), title: open ? `收起 ${key}` : `展开 ${key}` },
			});
			const chev = head.createSpan({ cls: "vc-hp-vgroup-chev" });
			setIcon(chev, "chevron-right");
			const fico = head.createSpan({ cls: "vc-hp-vgroup-fico" });
			setIcon(fico, open ? "folder-open" : "folder");
			head.createSpan({ cls: "vc-hp-vgroup-name", text: key });
			head.createSpan({ cls: "vc-hp-vgroup-count", text: `${list.length} 个文件` });
			if (!q) {
				head.addEventListener("click", () => {
					if (this.expanded.has(key)) this.expanded.delete(key);
					else this.expanded.add(key);
					this.renderRowsOnly();
				});
			}
			if (!open) continue;

			const rows = group.createDiv({ cls: "vc-hp-vgroup-rows" });
			for (const s of list) {
				const label = !s.existedAtDate
					? s.status === "deleted"
						? "当日已删除"
						: "当日未创建"
					: s.hasContent === false
						? "内容已回收"
						: STATUS_LABEL[s.status] ?? s.status;
				const tone = !s.existedAtDate ? "is-gone" : s.hasContent === false ? "is-warn" : "is-" + s.status;
				const row = rows.createEl("button", {
					cls: "vc-hp-vrow" + (s.existedAtDate ? "" : " is-gone"),
					attr: {
						type: "button",
						title: s.existedAtDate ? `只读预览 ${s.path}（${this.dateKey}）` : `${s.path}（${label}）`,
					},
				});
				const ico = row.createSpan({ cls: "vc-hp-vrow-ico" });
				setIcon(ico, /\.md$/i.test(s.path) ? "file-text" : "file");
				const main = row.createDiv({ cls: "vc-hp-vrow-main" });
				main.createDiv({ cls: "vc-hp-vrow-name", text: baseName(s.path) });
				main.createDiv({ cls: "vc-hp-vrow-sub", text: folderOf(s.path) });
				row.createSpan({ cls: `vc-hp-vrow-badge ${tone}`, text: label });
				row.addEventListener("click", () => {
					if (s.existedAtDate) void this.openFile(s);
					else new Notice(s.status === "deleted" ? "该日此文件状态为「已删除」" : "该日此文件尚未创建");
				});
			}
		}
	}
}