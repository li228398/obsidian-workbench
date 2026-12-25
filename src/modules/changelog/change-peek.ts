// 豆包工作 · 「对比此处」段落改动卡片（2026-12-25）
//
// 旧的 editor-diff 浮卡只给整段改前加删除线、改后加底色，看不出具体改了哪几个字。
// 这里复用同一套 diffWords 引擎做词/字级着色：改前只高亮被替换的字，改后只高亮新增的字；
// 卡片只读，不改文档；桌面浮在编辑器右下，移动端贴底，关闭/再点一次/Esc 均可收起。

import { Notice, Platform, setIcon } from "obsidian";
import { diffWords } from "./ports/01/backends/diff";

const MATCH_MAX_LINES = 30;
const MATCH_THRESHOLD = 0.26;
const MATCH_WINDOW = 12;

export interface PeekInfo {
	kind: string;
	baseline: string;
	now: string;
	before: string;
	startLine: number;
	endLine: number;
}

function similarity(a: string, b: string): number {
	if (!a && !b) return 1;
	if (!a || !b) return 0;
	const dw = diffWords(a, b);
	let changed = 0;
	let total = 0;
	for (const p of dw) {
		const len = p.text.replace(/\s/g, "").length;
		total += len;
		if (p.type !== "eq") changed += len;
	}
	if (total === 0) return a === b ? 1 : 0;
	return 1 - changed / total;
}

/**
 * 在基线全文里为当前这几行找最相近的旧行。
 * 先按行号窗口找（避免同款短行匹配到别处），窗口不够再全文兜底；匹配不上返回空串（纯新增）。
 */
export function findBefore(baselineContent: string, nowLines: string[], hintLine?: number): string {
	const base = baselineContent.split("\n");
	if (!base.length || !nowLines.length) return "";
	const take = nowLines.slice(0, MATCH_MAX_LINES);
	const out: (string | null)[] = [];
	for (let i = 0; i < take.length; i++) {
		const t = take[i].trim();
		if (!t) {
			out.push("");
			continue;
		}
		const at = hintLine ? hintLine + i : 0;
		const windowed: string[] =
			at > 0
				? base.slice(Math.max(0, at - 1 - MATCH_WINDOW), Math.min(base.length, at + MATCH_WINDOW))
				: base;
		let bestScore = 0;
		let bestLine = "";
		const scan = (pool: string[]): void => {
			for (const b of pool) {
				const bt = b.trim();
				if (!bt) continue;
				if (Math.abs(bt.length - t.length) > Math.max(12, t.length * 0.8)) continue;
				const score = similarity(t, bt);
				if (score > bestScore) {
					bestScore = score;
					bestLine = b;
				}
			}
		};
		scan(windowed);
		if (bestScore < MATCH_THRESHOLD && windowed !== base) scan(base);
		out.push(bestScore >= MATCH_THRESHOLD ? bestLine : null);
	}
	if (!out.some((x) => x !== null)) return "";
	return out.map((x) => (x === null ? "……" : x)).join("\n");
}

/** 把 diffWords 的结果渲染为只读文本：旧稿保留 eq + del，新稿保留 eq + add。 */
function renderWordDiff(el: HTMLElement, before: string, after: string, side: "old" | "new"): void {
	const parts = diffWords(before, after);
	el.empty();
	for (const p of parts) {
		const isChange = side === "old" ? p.type === "del" : p.type === "add";
		if (side === "old" && p.type === "add") continue;
		if (side === "new" && p.type === "del") continue;
		if (isChange && p.text) {
			el.createSpan({ cls: `vc-cpeek-diff is-${side}`, text: p.text });
		} else {
			el.appendText(p.text);
		}
	}
}

export class ChangePeekPanel {
	private el: HTMLElement | null = null;
	private key = "";
	private onKey = (ev: KeyboardEvent): void => {
		if (ev.key === "Escape") this.close();
	};

	/** 打开卡片；同一段再点一次由调用方通过 isSame 判断后关闭。 */
	open(parent: HTMLElement, info: PeekInfo, key: string): void {
		if (this.el && this.key === key) {
			this.close();
			return;
		}
		this.close();
		this.key = key;
		const card = parent.createDiv({ cls: "vc-cpeek" + (Platform.isMobile ? " is-mobile" : "") });
		card.setAttribute("role", "dialog");
		card.setAttribute("aria-label", "这段改了什么");
		this.el = card;

		const head = card.createDiv({ cls: "vc-cpeek-head" });
		const title = head.createDiv({ cls: "vc-cpeek-title" });
		setIcon(title.createSpan({ cls: "vc-cpeek-ic" }), "git-compare");
		title.createSpan({ cls: "vc-cpeek-kind", text: info.kind });
		const where = info.startLine === info.endLine ? `第 ${info.startLine} 行` : `第 ${info.startLine}–${info.endLine} 行`;
		title.createSpan({ cls: "vc-cpeek-where", text: where });
		const close = head.createEl("button", {
			cls: "vc-cpeek-x",
			attr: { type: "button", "aria-label": "关闭对比卡片", title: "关闭（Esc）" },
		});
		setIcon(close, "x");
		close.addEventListener("click", () => this.close());

		if (info.baseline) card.createDiv({ cls: "vc-cpeek-base", text: `对比基线：${info.baseline}` });

		const body = card.createDiv({ cls: "vc-cpeek-body" });
		if (info.before) {
			const oldSec = body.createDiv({ cls: "vc-cpeek-sec is-old" });
			oldSec.createDiv({ cls: "vc-cpeek-sec-label", text: "改前 · 基线里对应的内容" });
			const oldText = oldSec.createDiv({ cls: "vc-cpeek-text is-old" });
			renderWordDiff(oldText, info.before, info.now, "old");
		}
		const newSec = body.createDiv({ cls: "vc-cpeek-sec is-new" });
		newSec.createDiv({ cls: "vc-cpeek-sec-label", text: info.before ? "改后 · 当前稿" : "当前稿 · 新增内容" });
		const newText = newSec.createDiv({ cls: "vc-cpeek-text is-new" });
		if (info.before) renderWordDiff(newText, info.before, info.now, "new");
		else newText.setText(info.now);

		const foot = card.createDiv({ cls: "vc-cpeek-foot" });
		const copy = foot.createEl("button", { cls: "vc-cpeek-btn", attr: { type: "button" } });
		setIcon(copy.createSpan({ cls: "vc-cpeek-btn-ic" }), "copy");
		copy.createSpan({ text: "复制当前段" });
		copy.addEventListener("click", () => {
			try {
				void navigator.clipboard?.writeText(info.now);
				new Notice("已复制当前段内容");
			} catch {
				new Notice("当前环境不支持剪贴板，请手动复制");
			}
		});

		// 只让卡片自身接事件；其余点按仍落到编辑器，保持「看一眼继续写」。
		card.addEventListener("mousedown", (e) => e.stopPropagation());
		document.addEventListener("keydown", this.onKey, true);
	}

	close(): void {
		if (!this.el) return;
		this.el.remove();
		this.el = null;
		this.key = "";
		document.removeEventListener("keydown", this.onKey, true);
	}

	get opened(): boolean {
		return !!this.el;
	}
}