// 阅读模式只读差异（P2-3 · 豆包工作 · 2026-12-26）
// ------------------------------------------------------------------
// 目标：在「阅读模式」里也能看当前稿相对某个历史版本的差异 ——
//   ① 变更段落高亮（新增 / 修改），纯删除段落在原位置留一条可展开的「此处删除了 N 行」；
//   ② 未改动段落默认折叠成一条「⋯ 未改动 N 段 · 点击展开」，顶部浮条可切「只看改动：开/关」；
//   ③ **只读**：只往渲染后的 DOM 挂 data-* 属性与占位元素，绝不写正文、不碰 vault 文件；
//      恢复仍走历史面板既有的「恢复此版」确认链路。
//
// 接入方式（与改前口径一致）：
//   · 历史面板点「对比差异」→ 派发 `wb-change-ruler-compare` → 共享 DiffSession.compareVersion；
//   · 本模块订阅 sharedDiffSession，发现活动阅读视图的 path 命中基线就重画；
//   · 阅读视图渲染钩子（registerMarkdownPostProcessor）只给每个块贴 `data-wb-src-start/end` 行号，
//     不参与布局，也不依赖编辑器（阅读模式没有 CM6）。
//
// 视觉：类名一律 `wb-readdiff-*`，样式在 reading-diff.css（全部令牌，0 !important）。

import { diffLinesStructured } from "./ports/01/backends/diff";
import { sharedDiffSession } from "./ports/01/core/diff-session";
import {
	buildReadingDiff,
	classifyReadingBlock,
	deletionMarkerText,
	foldGroups,
	foldLabelText,
	hasReadingDiff,
	readingDiffSummaryText,
	type ReadingBlockClass,
	type ReadingDiffPlan,
} from "./reading-diff-model";

/** 单篇超过该字符数不做阅读差异（与编辑器侧 300KB 护栏同口径）。 */
const MAX_READING_DIFF_CHARS = 300_000;
const DECORATE_DEBOUNCE_MS = 60;

export interface ReadingDiffHost {
	app: {
		workspace?: {
			getLeavesOfType?: (type: string) => unknown[];
			on?: (name: string, cb: (...args: unknown[]) => unknown) => unknown;
			offref?: (ref: unknown) => void;
		};
		vault?: { cachedRead?: (file: unknown) => Promise<string> };
	};
	registerMarkdownPostProcessor(cb: (el: HTMLElement, ctx: unknown) => void): void;
}

interface ReadingDiffContext {
	sourcePath?: string;
	getSectionInfo?: (el: HTMLElement) => { lineStart?: number; lineEnd?: number } | null;
}

/** 极简字符串哈希：只用来判断「内容是否变了」，不做任何持久化或安全用途。 */
function hashText(s: string): number {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
	return h >>> 0;
}

class ReadingDiffManager {
	private timer: number | null = null;
	/** 每个阅读根节点是否处于「只看改动」（默认开，即默认折叠未改动段落）。 */
	private onlyChanges = new WeakMap<HTMLElement, boolean>();
	/** 并发渲染防串：后发的装饰请求会递增，旧的异步结果作废。 */
	private tokens = new WeakMap<HTMLElement, number>();
	private refs: unknown[] = [];

	constructor(private host: ReadingDiffHost) {}

	start(): void {
		const ws = this.host.app?.workspace;
		if (!ws || typeof ws.on !== "function") return;
		for (const name of ["layout-change", "active-leaf-change", "file-open"]) {
			try {
				this.refs.push(ws.on(name, () => this.schedule()));
			} catch {
				/* ignore */
			}
		}
	}

	dispose(): void {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		const ws = this.host.app?.workspace;
		for (const ref of this.refs) {
			try {
				ws?.offref?.(ref);
			} catch {
				/* ignore */
			}
		}
		this.refs = [];
	}

	/** 阅读模式渲染钩子：只贴源码行号，不装饰、不改布局。 */
	onPostProcess(el: HTMLElement, rawCtx: unknown): void {
		try {
			const ctx = rawCtx as ReadingDiffContext;
			const path = ctx?.sourcePath ?? "";
			const info = typeof ctx?.getSectionInfo === "function" ? ctx.getSectionInfo(el) : null;
			if (!path || !info || typeof info.lineStart !== "number" || typeof info.lineEnd !== "number") return;
			if (!el.dataset) return;
			el.dataset.wbSrcStart = String(info.lineStart);
			el.dataset.wbSrcEnd = String(info.lineEnd);
			el.dataset.wbSrcPath = path;
			// 正处于对比态且就是这篇 → 等这一批块渲染完再刷一次
			if (sharedDiffSession.baselineFor(path)) this.schedule();
		} catch {
			/* 阅读渲染钩子不得影响宿主渲染 */
		}
	}

	schedule(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			this.timer = null;
			this.refreshAll();
		}, DECORATE_DEBOUNCE_MS);
	}

	private refreshAll(): void {
		const ws = this.host.app?.workspace;
		const leaves = typeof ws?.getLeavesOfType === "function" ? ws.getLeavesOfType("markdown") : [];
		for (const leaf of leaves) {
			const view = (leaf as { view?: any })?.view;
			if (!view || typeof view.getViewType !== "function" || view.getViewType() !== "markdown") continue;
			const mode = typeof view.getMode === "function" ? view.getMode() : "source";
			const container: HTMLElement | undefined = view.containerEl ?? view.contentEl;
			const root = container?.querySelector?.<HTMLElement>(".markdown-preview-view");
			if (!root) continue;
			if (mode !== "preview") {
				// 切回编辑模式时清掉上一轮残留（只清装饰，不动 data-wb-src-*）
				if (root.dataset.wbReadDiffSig) this.clearRoot(root);
				continue;
			}
			const path: string = view.file?.path ?? "";
			void this.decorateView(root, path, view.file ?? null);
		}
	}

	private async decorateView(root: HTMLElement, path: string, file: unknown): Promise<void> {
		const token = (this.tokens.get(root) ?? 0) + 1;
		this.tokens.set(root, token);
		const baseline = path ? sharedDiffSession.baselineFor(path) : null;
		if (!baseline || !file) {
			this.clearRoot(root);
			return;
		}
		let current = "";
		try {
			current = (await this.host.app.vault?.cachedRead?.(file)) ?? "";
		} catch {
			this.clearRoot(root);
			return;
		}
		if (this.tokens.get(root) !== token || !root.isConnected) return;

		const only = this.onlyChanges.get(root) ?? true;
		const sig = `${path}|${baseline.label}|${hashText(baseline.content)}|${hashText(current)}|${only ? 1 : 0}`;
		if (root.dataset.wbReadDiffSig === sig && root.querySelector(".wb-readdiff-bar")) return;

		// 超大文档：不画差异（与编辑器侧同护栏），只留一条只读说明
		if (current.length > MAX_READING_DIFF_CHARS || baseline.content.length > MAX_READING_DIFF_CHARS) {
			this.clearRoot(root);
			this.mountBar(root, {
				badge: "只读差异",
				text: "文档较大，阅读差异已暂停（不改正文）。",
				only: false,
				allowToggle: false,
				onToggle: () => {},
				onExit: () => this.exitCompare(),
			});
			root.dataset.wbReadDiffSig = sig;
			return;
		}

		const blocks = this.collectBlocks(root, path);
		if (blocks.length === 0) {
			// 块还没渲染完：postProcessor 每贴一个块都会再 schedule，这里不写 sig 等重试
			return;
		}

		this.clearRoot(root);
		const plan = buildReadingDiff(diffLinesStructured(baseline.content, current));
		this.decorateBlocks(blocks, plan, only);
		this.insertDeletionMarkers(root, blocks, plan);
		this.mountBar(root, {
			badge: "只读差异",
			text: readingDiffSummaryText(plan, baseline.label),
			only,
			allowToggle: true,
			onToggle: () => {
				this.onlyChanges.set(root, !(this.onlyChanges.get(root) ?? true));
				root.dataset.wbReadDiffSig = "";
				this.schedule();
			},
			onExit: () => this.exitCompare(),
		});
		root.dataset.wbReadDiffSig = sig;
	}

	/** 取本文档的顶层渲染块（嵌套的 postProcessor 块只留最外层）。 */
	private collectBlocks(root: HTMLElement, path: string): HTMLElement[] {
		const all = Array.from(root.querySelectorAll<HTMLElement>("[data-wb-src-start]"));
		return all.filter((el) => {
			if (el.dataset.wbSrcPath !== path) return false;
			if (el.closest(".wb-readdiff-bar, .wb-readdiff-fold, .wb-readdiff-del")) return false;
			let p = el.parentElement;
			while (p && p !== root) {
				if (p.dataset.wbSrcPath === path && p.hasAttribute("data-wb-src-start")) return false;
				p = p.parentElement;
			}
			return true;
		});
	}

	private decorateBlocks(blocks: HTMLElement[], plan: ReadingDiffPlan, onlyChanges: boolean): void {
		const kinds: ReadingBlockClass[] = [];
		const ranges: Array<{ start: number; end: number }> = [];
		for (const el of blocks) {
			const start0 = Number(el.dataset.wbSrcStart);
			const end0 = Number(el.dataset.wbSrcEnd);
			if (!Number.isFinite(start0) || !Number.isFinite(end0)) {
				kinds.push("unknown");
				ranges.push({ start: NaN, end: NaN });
				continue;
			}
			const start = start0 + 1;
			const end = Math.max(start, end0 + 1);
			ranges.push({ start, end });
			const kind = classifyReadingBlock(start, end, plan.ranges);
			kinds.push(kind);
			if (kind === "same") el.dataset.wbReaddiff = "same";
			else el.dataset.wbReaddiff = kind;
		}
		if (!onlyChanges) return;
		for (const g of foldGroups(kinds)) {
			const fromEl = blocks[g.from];
			const parent = fromEl?.parentElement;
			if (!fromEl || !parent) continue;
			for (let i = g.from; i <= g.to; i++) blocks[i].dataset.wbReaddiffHide = "true";
			const fold = document.createElement("button");
			fold.type = "button";
			fold.className = "wb-readdiff-fold";
			fold.textContent = foldLabelText(g.count);
			fold.setAttribute("aria-label", `展开这 ${g.count} 段未改动内容`);
			fold.addEventListener("click", () => {
				for (let i = g.from; i <= g.to; i++) delete blocks[i].dataset.wbReaddiffHide;
				fold.remove();
			});
			parent.insertBefore(fold, fromEl);
		}
	}

	private insertDeletionMarkers(root: HTMLElement, blocks: HTMLElement[], plan: ReadingDiffPlan): void {
		for (const del of plan.deletions) {
			const marker = document.createElement("div");
			marker.className = "wb-readdiff-del";
			marker.dataset.open = "false";
			const head = document.createElement("button");
			head.type = "button";
			head.className = "wb-readdiff-del-head";
			head.textContent = deletionMarkerText(del.lines.length);
			head.setAttribute("aria-expanded", "false");
			const body = document.createElement("div");
			body.className = "wb-readdiff-del-body";
			for (const line of del.lines) {
				const row = document.createElement("div");
				row.className = "wb-readdiff-del-line";
				row.textContent = line === "" ? " " : line;
				body.appendChild(row);
			}
			head.addEventListener("click", () => {
				const open = marker.dataset.open === "true";
				marker.dataset.open = open ? "false" : "true";
				head.setAttribute("aria-expanded", open ? "false" : "true");
			});
			marker.appendChild(head);
			marker.appendChild(body);

			// 找第一块起点 >= 删除锚点的块，插在它前面；找不到就接在最后一块后面
			const target = blocks.find((el) => {
				const s = Number(el.dataset.wbSrcStart);
				return Number.isFinite(s) && s + 1 >= del.atLine;
			});
			if (target?.parentElement) {
				target.parentElement.insertBefore(marker, target);
			} else if (blocks.length) {
				const last = blocks[blocks.length - 1];
				last.parentElement?.insertBefore(marker, last.nextSibling);
			} else {
				root.appendChild(marker);
			}
		}
	}

	private mountBar(
		root: HTMLElement,
		opts: {
			badge: string;
			text: string;
			only: boolean;
			allowToggle: boolean;
			onToggle: () => void;
			onExit: () => void;
		},
	): void {
		const existing = root.querySelector(".wb-readdiff-bar");
		if (existing) existing.remove();
		const bar = document.createElement("div");
		bar.className = "wb-readdiff-bar";
		bar.setAttribute("role", "status");
		bar.dataset.only = opts.only ? "true" : "false";

		const badge = document.createElement("span");
		badge.className = "wb-readdiff-bar-badge";
		badge.textContent = opts.badge;
		const text = document.createElement("span");
		text.className = "wb-readdiff-bar-text";
		text.textContent = opts.text;
		bar.appendChild(badge);
		bar.appendChild(text);

		const actions = document.createElement("span");
		actions.className = "wb-readdiff-bar-actions";
		if (opts.allowToggle) {
			const toggle = document.createElement("button");
			toggle.type = "button";
			toggle.className = "wb-readdiff-btn";
			toggle.textContent = opts.only ? "只看改动：开" : "只看改动：关";
			toggle.setAttribute("aria-pressed", opts.only ? "true" : "false");
			toggle.title = opts.only ? "点一下显示全部段落" : "点一下折叠未改动段落";
			toggle.addEventListener("click", opts.onToggle);
			actions.appendChild(toggle);
		}
		const exit = document.createElement("button");
		exit.type = "button";
		exit.className = "wb-readdiff-btn";
		exit.textContent = "退出对比";
		exit.addEventListener("click", opts.onExit);
		actions.appendChild(exit);
		bar.appendChild(actions);

		root.insertBefore(bar, root.firstChild);
	}

	private exitCompare(): void {
		window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
		// 让历史面板同步收起「对比差异」态（与编辑模式底部浮条退出同一事件）
		window.dispatchEvent(new CustomEvent("wb-inline-compare-exit"));
		this.schedule();
	}

	/** 清掉本模块挂上的所有装饰（保留 postProcessor 贴的 data-wb-src-*，供下次直接复用）。 */
	private clearRoot(root: HTMLElement): void {
		for (const el of Array.from(root.querySelectorAll(".wb-readdiff-bar, .wb-readdiff-fold, .wb-readdiff-del"))) {
			el.remove();
		}
		for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-wb-readdiff], [data-wb-readdiff-hide]"))) {
			delete el.dataset.wbReaddiff;
			delete el.dataset.wbReaddiffHide;
		}
		root.dataset.wbReadDiffSig = "";
	}
}

/**
 * 注册阅读模式只读差异（由 01 模块 onload 调用一次）。
 * 返回清理函数：退订共享 DiffSession 与会话事件（供模块卸载时调用）。
 */
export function registerReadingDiff(host: ReadingDiffHost): () => void {
	const mgr = new ReadingDiffManager(host);
	try {
		host.registerMarkdownPostProcessor((el, ctx) => mgr.onPostProcess(el, ctx));
	} catch {
		/* 无编辑器端口（单测/冒烟）时静默降级 */
	}
	const unsubscribe = sharedDiffSession.subscribe(() => mgr.schedule());
	mgr.start();
	return () => {
		unsubscribe();
		mgr.dispose();
	};
}