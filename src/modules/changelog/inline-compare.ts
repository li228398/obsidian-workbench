// 豆包工作 · 正文内历史对比（2026-12-26 · P1-1）
// 与总览条/历史面板共享 DiffSession 基线：新增/修改行着色、删除折叠条（可展开旧文）、
// 当前差异点高亮、底部紧凑上/下一处浮条、单处恢复（先写恢复备份）。
// 只加 CM6 装饰与浮条，不改正文；文档一编辑即清理装饰，等下一次重算接管。

import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { StateEffect, StateField, type Range, type Text } from "@codemirror/state";
import { setIcon } from "obsidian";
import {
	hunkActiveLines,
	hunkAnchorLine,
	hunkDeletedLines,
	inlineHunkKey,
	type InlineCompareHunk,
} from "./inline-compare-model";

interface InlineFieldState {
	hunks: InlineCompareHunk[];
	active: number;
	expanded: Set<number>;
	key: string;
	label: string;
	decos: DecorationSet;
}

const EMPTY: InlineFieldState = {
	hunks: [],
	active: 0,
	expanded: new Set<number>(),
	key: "",
	label: "",
	decos: Decoration.none,
};

export const setInlineCompareEffect = StateEffect.define<{ hunks: InlineCompareHunk[]; key: string; label: string }>();
export const setInlineCompareActiveEffect = StateEffect.define<number>();
export const toggleInlineCompareFoldEffect = StateEffect.define<number>();
export const clearInlineCompareEffect = StateEffect.define<null>();

class DeleteFoldWidget extends WidgetType {
	constructor(
		readonly hunkIndex: number,
		readonly oldLines: string[],
		readonly expanded: boolean,
		readonly active: boolean,
	) {
		super();
	}

	eq(other: DeleteFoldWidget): boolean {
		return (
			other.hunkIndex === this.hunkIndex &&
			other.expanded === this.expanded &&
			other.active === this.active &&
			other.oldLines.length === this.oldLines.length &&
			other.oldLines.join("\n") === this.oldLines.join("\n")
		);
	}

	toDOM(view: EditorView): HTMLElement {
		const wrap = document.createElement("div");
		wrap.className = "vc-inline-fold" + (this.expanded ? " is-expanded" : "") + (this.active ? " is-active" : "");
		wrap.dataset.hunk = String(this.hunkIndex);
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = "vc-inline-fold-btn";
		btn.textContent = this.expanded ? `收起已删除的 ${this.oldLines.length} 行` : `已删除 ${this.oldLines.length} 行`;
		btn.setAttribute("aria-expanded", String(this.expanded));
		btn.addEventListener("mousedown", (e) => e.preventDefault());
		btn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			view.dispatch({ effects: toggleInlineCompareFoldEffect.of(this.hunkIndex) });
		});
		wrap.appendChild(btn);
		if (this.expanded) {
			const old = document.createElement("div");
			old.className = "vc-inline-fold-old";
			for (const line of this.oldLines) {
				const row = document.createElement("div");
				row.className = "vc-inline-fold-oldline";
				row.textContent = line || " ";
				old.appendChild(row);
			}
			wrap.appendChild(old);
		}
		return wrap;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

function buildDecorations(doc: Text, hunks: InlineCompareHunk[], active: number, expanded: Set<number>, label: string): DecorationSet {
	if (!hunks.length) return Decoration.none;
	const ranges: Range<Decoration>[] = [];
	for (const h of hunks) {
		const isActive = h.index === active;
		const deleted = hunkDeletedLines(h);
		const lines = hunkActiveLines(h, doc.lines);
		if (lines) {
			const cls = (h.kind === "add" ? "vc-ediff-add" : "vc-ediff-mod") + (isActive ? " vc-inline-active" : "");
			const title = `${label}：${h.kind === "add" ? "本次新增" : "本次修改"}`;
			for (let ln = lines.start; ln <= lines.end; ln++) {
				if (ln < 1 || ln > doc.lines) continue;
				ranges.push(Decoration.line({ attributes: { class: cls, title } }).range(doc.line(ln).from));
			}
		}
		if (!deleted.length) continue;
		let pos: number;
		if (h.kind === "del") {
			const anchor = hunkAnchorLine(h, doc.lines);
			pos = h.newStart <= doc.lines ? doc.line(anchor).from : doc.line(doc.lines).to;
		} else {
			const end = lines?.end ?? Math.min(doc.lines, Math.max(1, h.newStart));
			pos = end < doc.lines ? doc.line(end + 1).from : doc.line(end).to;
		}
		const widget = new DeleteFoldWidget(h.index, deleted, expanded.has(h.index), isActive);
		ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(pos));
	}
	return Decoration.set(ranges, true);
}

export const inlineCompareField = StateField.define<InlineFieldState>({
	create: () => EMPTY,
	update(value, tr) {
		let next = value;
		if (tr.docChanged && value.hunks.length) next = { ...EMPTY, expanded: new Set<number>() };
		for (const e of tr.effects) {
			if (e.is(setInlineCompareEffect)) {
				const { hunks, key, label } = e.value;
				const same = key === next.key;
				const active = same ? Math.min(Math.max(0, next.active), Math.max(0, hunks.length - 1)) : 0;
				const expanded = same ? next.expanded : new Set<number>();
				next = { hunks, active, expanded, key, label, decos: buildDecorations(tr.state.doc, hunks, active, expanded, label) };
			} else if (e.is(setInlineCompareActiveEffect)) {
				const active = hunksClamp(e.value, next.hunks.length);
				if (active !== next.active || tr.docChanged) {
					next = { ...next, active, decos: buildDecorations(tr.state.doc, next.hunks, active, next.expanded, next.label) };
				}
			} else if (e.is(toggleInlineCompareFoldEffect)) {
				const expanded = new Set(next.expanded);
				if (expanded.has(e.value)) expanded.delete(e.value);
				else expanded.add(e.value);
				next = { ...next, expanded, decos: buildDecorations(tr.state.doc, next.hunks, next.active, expanded, next.label) };
			} else if (e.is(clearInlineCompareEffect)) {
				next = { ...EMPTY, expanded: new Set<number>() };
			}
		}
		return next;
	},
	provide: (f) => EditorView.decorations.from(f, (s) => s.decos),
});

export const inlineCompareExtension = [inlineCompareField];

function hunksClamp(i: number, total: number): number {
	if (total <= 0) return 0;
	return ((i % total) + total) % total;
}

export interface InlineCompareOptions {
	label: string;
	key: string;
	onRestore?: (hunk: InlineCompareHunk, currentText: string) => Promise<void> | void;
}

const uiMap = new WeakMap<EditorView, InlineCompareUi>();

class InlineCompareUi {
	private bar: HTMLElement;
	private labelEl: HTMLElement;
	private countEl: HTMLElement;
	private prevBtn: HTMLButtonElement;
	private nextBtn: HTMLButtonElement;
	private restoreBtn: HTMLButtonElement;
	private closeBtn: HTMLButtonElement;
	private options: InlineCompareOptions = { label: "", key: "" };
	private hunks: InlineCompareHunk[] = [];
	private active = 0;
	private busy = false;

	constructor(private view: EditorView) {
		this.bar = document.createElement("div");
		this.bar.className = "vc-inline-bar";
		this.bar.setAttribute("role", "toolbar");
		this.bar.setAttribute("aria-label", "正文对比导航");

		this.labelEl = document.createElement("span");
		this.labelEl.className = "vc-inline-bar-label";
		this.labelEl.hidden = true;
		this.countEl = document.createElement("span");
		this.countEl.className = "vc-inline-bar-count";

		this.prevBtn = this.iconBtn("chevron-up", "上一处改动");
		this.nextBtn = this.iconBtn("chevron-down", "下一处改动");
		this.prevBtn.addEventListener("click", () => this.step(-1));
		this.nextBtn.addEventListener("click", () => this.step(1));

		this.restoreBtn = document.createElement("button");
		this.restoreBtn.type = "button";
		this.restoreBtn.className = "vc-inline-bar-btn vc-inline-bar-restore";
		this.restoreBtn.textContent = "恢复此处";
		this.restoreBtn.title = "只把这一处恢复成旧版内容，恢复前自动备份当前稿";
		this.restoreBtn.addEventListener("click", () => void this.restoreActive());

		this.closeBtn = document.createElement("button");
		this.closeBtn.type = "button";
		this.closeBtn.className = "vc-inline-bar-btn vc-inline-bar-close";
		this.closeBtn.textContent = "退出对比";
		this.closeBtn.title = "退出正文对比（Esc）";
		this.closeBtn.addEventListener("click", () => this.exit());

		this.bar.append(this.labelEl, this.countEl, this.prevBtn, this.nextBtn, this.restoreBtn, this.closeBtn);
		this.view.dom.appendChild(this.bar);
		this.view.dom.addEventListener("keydown", this.onKeyDown, true);
	}

	private iconBtn(icon: string, aria: string): HTMLButtonElement {
		const b = document.createElement("button");
		b.type = "button";
		b.className = "vc-inline-bar-btn vc-inline-bar-nav";
		b.setAttribute("aria-label", aria);
		b.title = aria;
		setIcon(b, icon);
		return b;
	}

	private onKeyDown = (e: KeyboardEvent): void => {
		if (e.key !== "Escape" || e.defaultPrevented) return;
		if (this.bar.hidden || !this.hunks.length) return;
		e.preventDefault();
		e.stopPropagation();
		this.exit();
	};

	update(hunks: InlineCompareHunk[], active: number, options: InlineCompareOptions): void {
		this.hunks = hunks;
		this.options = options;
		this.active = Math.max(0, Math.min(active, Math.max(0, hunks.length - 1)));
		const short = options.label.replace(/^正在对比\s*/, "").split(" · ")[0] || "历史版本";
		this.labelEl.textContent = `对比 · ${short}`;
		this.labelEl.title = options.label;
		this.bar.title = options.label;
		this.bar.setAttribute("aria-label", `正文对比导航 · ${short}`);
		this.restoreBtn.hidden = !options.onRestore;
		if (!hunks.length) {
			this.bar.hidden = true;
			return;
		}
		this.bar.hidden = false;
		this.refresh();
	}

	private refresh(): void {
		this.countEl.textContent = `${this.active + 1} / ${this.hunks.length}`;
		const h = this.hunks[this.active];
		this.prevBtn.disabled = this.nextBtn.disabled = !h;
		this.restoreBtn.disabled = !h || this.busy;
	}

	private step(dir: 1 | -1): void {
		if (!this.hunks.length) return;
		const active = hunksClamp(this.active + dir, this.hunks.length);
		this.active = active;
		this.scrollToActive();
		this.view.dispatch({ effects: setInlineCompareActiveEffect.of(active) });
		this.refresh();
	}

	private scrollToActive(): void {
		const h = this.hunks[this.active];
		if (!h) return;
		const doc = this.view.state.doc;
		const line = hunkAnchorLine(h, doc.lines);
		const pos = doc.line(Math.min(Math.max(1, line), doc.lines)).from;
		this.view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
	}

	private async restoreActive(): Promise<void> {
		const h = this.hunks[this.active];
		if (!h || this.busy || !this.options.onRestore) return;
		this.busy = true;
		this.refresh();
		try {
			await this.options.onRestore(h, this.view.state.doc.toString());
		} finally {
			this.busy = false;
			this.refresh();
		}
	}

	private exit(): void {
		const ev = new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } });
		window.dispatchEvent(ev);
		window.dispatchEvent(new CustomEvent("wb-inline-compare-exit"));
		clearInlineCompare(this.view);
	}

	destroy(): void {
		this.view.dom.removeEventListener("keydown", this.onKeyDown, true);
		this.bar.remove();
	}
}

/** 根据最新对比块更新正文装饰与底部浮条；结构未变时保留当前焦点。 */
export function showInlineCompare(view: EditorView, hunks: InlineCompareHunk[], options: InlineCompareOptions): void {
	if (!hunks.length) {
		clearInlineCompare(view);
		return;
	}
	let ui = uiMap.get(view);
	if (!ui) {
		ui = new InlineCompareUi(view);
		uiMap.set(view, ui);
	}
	const prev = view.state.field(inlineCompareField, false);
	const key = `${options.key}::${inlineHunkKey(hunks)}`;
	if (!prev || prev.key !== key) {
		view.dispatch({ effects: setInlineCompareEffect.of({ hunks, key, label: options.label }) });
	}
	const state = view.state.field(inlineCompareField, false) ?? EMPTY;
	ui.update(state.hunks, state.active, options);
}

/** 清理某编辑器上的正文对比装饰与浮条（退出对比 / 切文件 / 无基线 / 文档过大）。 */
export function clearInlineCompare(view: EditorView): void {
	const ui = uiMap.get(view);
	if (ui) {
		ui.destroy();
		uiMap.delete(view);
	}
	if (view.state.field(inlineCompareField, false)) {
		view.dispatch({ effects: clearInlineCompareEffect.of(null) });
	}
}