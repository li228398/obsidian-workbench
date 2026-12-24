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
import { statusSymbol } from "./components";
import { dateToKey, shiftDay, RestoreImpactModal, TimeTravelModal } from "./time-travel-modal";

export interface HistoryVaultTabDeps {
	app: App;
	src: ChangeSource;
	storageDir: string;
	snapshot?: unknown;
	host: HTMLElement;
}

const LIST_LIMIT = 120;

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
	private loading = false;
	private error = "";
	private preview: { path: string; content: string; status: ChangeStatus } | null = null;
	private previewLoading = false;
	private built = false;
	private disposed = false;
	private token = 0;

	private dateInputEl!: HTMLInputElement;
	private listEl!: HTMLElement;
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
		if (this.preview || this.previewLoading) {
			this.showPreview();
			return;
		}
		body.empty();
		if (this.loading) {
			body.createDiv({ cls: "vc-hp-state", text: "正在读取当日整库状态…" });
			return;
		}
		if (this.error) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-error" });
			box.createDiv({ text: this.error });
			const retry = box.createEl("button", { cls: "vc-hp-btn", text: "重试" });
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
		body.createDiv({ cls: "vc-hp-meta", text: `该日存在 ${existed} 个文件 · 当日不存在 ${gone} 个` });

		const search = body.createEl("input", {
			cls: "vc-hp-vault-search",
			attr: { type: "search", placeholder: "按路径搜索…", "aria-label": "按路径搜索当天文件" },
		}) as HTMLInputElement;
		search.value = this.q;
		search.addEventListener("input", () => {
			this.q = search.value;
			this.renderRowsOnly();
			const next = this.listEl.querySelector(".vc-hp-vault-search") as HTMLInputElement | null;
			if (next) {
				next.focus();
				try {
					next.setSelectionRange(next.value.length, next.value.length);
				} catch {
					/* ignore */
				}
			}
		});
		body.createDiv({ cls: "vc-hp-vault-rows" });
		this.renderRowsOnly();
	}

	/** 只重绘列表行（搜索输入时保留焦点） */
	private renderRowsOnly(): void {
		const rowsHost = this.listEl?.querySelector(".vc-hp-vault-rows") as HTMLElement | null;
		if (!rowsHost) return;
		rowsHost.empty();
		const q = this.q.trim().toLowerCase();
		const shown = q ? this.states.filter((s) => s.path.toLowerCase().includes(q)) : this.states;
		if (shown.length === 0) {
			rowsHost.createDiv({ cls: "vc-hp-state", text: "没有匹配的文件" });
			return;
		}
		for (const s of shown.slice(0, LIST_LIMIT)) {
			const row = rowsHost.createEl("button", {
				cls: "vc-hp-vrow is-" + s.status + (s.existedAtDate ? "" : " is-gone"),
				attr: { type: "button", title: s.existedAtDate ? `查看 ${s.path} 当日内容` : `${s.path}（该日不存在）` },
			});
			row.createSpan({ cls: "vc-hp-vrow-sym", text: statusSymbol(s.status) });
			row.createSpan({ cls: "vc-hp-vrow-path", text: s.path });
			if (s.existedAtDate && s.hasContent === false) row.createSpan({ cls: "vc-hp-vrow-warn", text: "已回收" });
			row.addEventListener("click", () => {
				if (s.existedAtDate) void this.openFile(s);
				else new Notice(s.status === "deleted" ? "该日此文件状态为「已删除」" : "该日此文件尚未创建");
			});
		}
		if (shown.length > LIST_LIMIT) {
			rowsHost.createDiv({ cls: "vc-hp-empty-sub", text: `还有 ${shown.length - LIST_LIMIT} 个文件未显示，请搜索缩小范围` });
		}
	}
}