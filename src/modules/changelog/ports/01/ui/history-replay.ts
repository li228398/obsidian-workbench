/**
 * 文档生长回放舞台（历史方案 v3 · P1）
 * 豆包工作 · 2026-12-24
 *
 * 叠在当前笔记视图上的只读 Markdown 舞台（不挂活编辑器、退出即恢复原编辑视图、不写文件）：
 *  - 从最早版本开始，按版本推进逐块生长：新增段落淡入高亮、修改段落替换淡入、删除段落淡出收起
 *  - 控制条：播放 / 暂停、1x / 3x / 5x、时间轴滑杆（拖到任意进度）、当前版本信息、导出该版、恢复到此版、退出回放
 *  - 节奏：按段落操作步数自适应，整篇 1x 约 15–30 秒；超大文档自动降级为静态版本预览
 */
import { Component, MarkdownRenderer, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { FileVersion } from "../models";
import {
	computeVisibleBlocks,
	diffBlocks,
	formatAbsTime,
	splitBlocks,
	stepDelayMs,
	type BlockOp,
	type VisibleBlock,
} from "./history-panel-model";

export interface ReplaySource {
	version: FileVersion;
	versionNo: number;
	/** 来源：本插件快照 / File Recovery 补充快照（P2） */
	source?: "snapshot" | "file-recovery";
	text: string;
}

export interface HistoryReplayDeps {
	app: App;
	path: string;
	hostEl: HTMLElement;
	/** 按时间升序（最早 → 所选） */
	items: ReplaySource[];
	onExport: (item: ReplaySource) => void | Promise<void>;
	onRestore: (item: ReplaySource) => void | Promise<void>;
	onExit: () => void;
}

interface StepDesc {
	frame: number;
	initK?: number;
	applied?: number;
}

const STATIC_MAX_CHARS = 300_000;
const STATIC_MAX_BLOCKS = 400;

export class HistoryReplay {
	private deps: HistoryReplayDeps;
	private rootEl!: HTMLElement;
	private docEl!: HTMLElement;
	private infoEl!: HTMLElement;
	private playBtn!: HTMLButtonElement;
	private sliderEl!: HTMLInputElement;
	private speedBtns: HTMLButtonElement[] = [];
	private comp = new Component();

	private items: ReplaySource[];
	private blocksByFrame: string[][];
	private opsByFrame: BlockOp[][];
	private steps: StepDesc[] = [];
	private stepIndex = 0;
	private staticMode = false;

	private playing = false;
	private speed = 1;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private disposed = false;

	private blockCache = new Map<string, HTMLElement>();
	private currentKeys = new Set<string>();
	private renderToken = 0;

	private keyHandler = (e: KeyboardEvent): void => {
		if (e.key !== "Escape") return;
		if (this.disposed) return;
		e.preventDefault();
		e.stopPropagation();
		this.deps.onExit();
	};

	constructor(deps: HistoryReplayDeps) {
		this.deps = deps;
		this.items = deps.items.length > 0 ? deps.items : [];
		this.blocksByFrame = this.items.map((it) => splitBlocks(it.text));
		this.opsByFrame = this.blocksByFrame.map((cur, idx) => (idx === 0 ? [] : diffBlocks(this.blocksByFrame[idx - 1], cur)));
		const totalChars = this.items.reduce((s, it) => s + it.text.length, 0);
		const maxBlocks = this.blocksByFrame.reduce((m, b) => Math.max(m, b.length), 0);
		this.staticMode = totalChars > STATIC_MAX_CHARS || maxBlocks > STATIC_MAX_BLOCKS || this.items.length === 0;
		if (!this.staticMode) this.buildSteps();
	}

	/** 挂载舞台并自动开始播放（静态降级只显示所选版本） */
	start(): void {
		this.comp.load();
		this.mount();
		window.addEventListener("keydown", this.keyHandler, true);
		void this.renderStep(false).then(() => {
			if (this.disposed) return;
			if (!this.staticMode) this.play();
		});
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.pause();
		window.removeEventListener("keydown", this.keyHandler, true);
		try {
			this.comp.unload();
		} catch {
			/* ignore */
		}
		try {
			this.rootEl?.remove();
		} catch {
			/* ignore */
		}
		this.blockCache.clear();
	}

	private buildSteps(): void {
		const steps: StepDesc[] = [];
		const first = this.blocksByFrame[0]?.length ?? 0;
		if (first === 0) steps.push({ frame: 0, initK: 0 });
		for (let k = 1; k <= first; k++) steps.push({ frame: 0, initK: k });
		for (let f = 1; f < this.blocksByFrame.length; f++) {
			const ops = this.opsByFrame[f] ?? [];
			for (let k = 1; k <= ops.length; k++) steps.push({ frame: f, applied: k });
		}
		if (steps.length === 0) steps.push({ frame: 0, initK: 0 });
		this.steps = steps;
		this.stepIndex = 0;
	}

	// ── DOM ──────────────────────────────────────────────────

	private mount(): void {
		const root = document.createElement("div");
		root.className = "vc-hp-stage";
		root.setAttribute("role", "dialog");
		root.setAttribute("aria-modal", "false");
		root.setAttribute("aria-label", "文档生长回放");

		const bar = root.createDiv({ cls: "vc-hp-stage-bar" });
		const info = bar.createDiv({ cls: "vc-hp-stage-info" });
		const icon = info.createSpan({ cls: "vc-hp-stage-info-icon" });
		setIcon(icon, "history");
		const title = info.createSpan({ cls: "vc-hp-stage-title", text: "文档生长回放" });
		void title;
		this.infoEl = info.createSpan({ cls: "vc-hp-stage-meta" });

		const ctrls = bar.createDiv({ cls: "vc-hp-stage-ctrls" });
		const play = ctrls.createEl("button", {
			cls: "vc-hp-icon-btn vc-hp-rp-play",
			attr: { type: "button", "aria-label": "播放回放", title: "播放 / 暂停" },
		});
		this.playBtn = play;
		play.addEventListener("click", () => this.togglePlay());

		const speeds = ctrls.createDiv({ cls: "vc-hp-rp-speeds" });
		for (const s of [1, 3, 5]) {
			const b = speeds.createEl("button", {
				cls: "vc-hp-mode" + (s === 1 ? " is-on" : ""),
				text: `${s}x`,
				attr: { type: "button", "aria-pressed": String(s === 1) },
			});
			b.disabled = this.staticMode;
			b.addEventListener("click", () => this.setSpeed(s));
			this.speedBtns.push(b);
		}

		const slider = ctrls.createEl("input", {
			cls: "vc-hp-rp-slider",
			attr: {
				type: "range",
				min: "0",
				max: String(Math.max(0, this.steps.length - 1)),
				step: "1",
				value: "0",
				"aria-label": "回放时间轴",
			},
		});
		this.sliderEl = slider;
		slider.disabled = this.staticMode;
		slider.addEventListener("input", () => {
			this.seek(Number(slider.value));
		});

		const actions = bar.createDiv({ cls: "vc-hp-stage-actions" });
		const exp = actions.createEl("button", { cls: "vc-hp-btn", attr: { type: "button", title: "导出当前画面的版本 Markdown" } });
		setIcon(exp.createSpan({ cls: "vc-hp-btn-ic" }), "download");
		exp.createSpan({ text: "导出该版" });
		exp.addEventListener("click", () => void this.deps.onExport(this.currentItem()));
		const rst = actions.createEl("button", { cls: "vc-hp-btn vc-hp-btn--danger", attr: { type: "button", title: "恢复到这个版本（确认 + 自动备份）" } });
		setIcon(rst.createSpan({ cls: "vc-hp-btn-ic" }), "undo-2");
		rst.createSpan({ text: "恢复到此版" });
		rst.addEventListener("click", () => void this.deps.onRestore(this.currentItem()));
		const exit = actions.createEl("button", { cls: "vc-hp-icon-btn", attr: { type: "button", "aria-label": "退出回放", title: "退出回放（不修改笔记）" } });
		setIcon(exit, "x");
		exit.addEventListener("click", () => this.deps.onExit());

		const doc = root.createDiv({ cls: "vc-hp-stage-doc" });
		this.docEl = doc;
		this.rootEl = root;
		this.deps.hostEl.appendChild(root);
		this.updateControls();
	}

	private currentFrame(): number {
		if (this.items.length === 0) return 0;
		if (this.staticMode) return this.items.length - 1;
		const desc = this.steps[Math.max(0, Math.min(this.stepIndex, this.steps.length - 1))];
		return Math.max(0, Math.min(desc?.frame ?? 0, this.items.length - 1));
	}

	private currentItem(): ReplaySource {
		return this.items[this.currentFrame()] ?? this.items[this.items.length - 1];
	}

	private visibleFor(stepIndex: number): VisibleBlock[] {
		if (this.items.length === 0) return [];
		if (this.staticMode) {
			const blocks = this.blocksByFrame[this.items.length - 1] ?? [];
			return blocks.map((text, i) => ({ key: `n${i}`, text, kind: "normal" as const }));
		}
		const desc = this.steps[Math.max(0, Math.min(stepIndex, this.steps.length - 1))];
		if (!desc) return [];
		if (desc.frame === 0) {
			const blocks = this.blocksByFrame[0] ?? [];
			const k = desc.initK ?? blocks.length;
			return blocks.slice(0, k).map((text, i) => ({ key: `n${i}`, text, kind: "normal" as const }));
		}
		return computeVisibleBlocks(this.blocksByFrame[desc.frame - 1], this.blocksByFrame[desc.frame], this.opsByFrame[desc.frame] ?? [], desc.applied ?? 0);
	}

	private async ensureBlock(text: string): Promise<void> {
		if (this.blockCache.has(text)) return;
		const wrap = document.createElement("div");
		wrap.className = "vc-hp-rp-block-inner";
		try {
			await MarkdownRenderer.render(this.deps.app, text, wrap, this.deps.path, this.comp);
		} catch {
			try {
				wrap.empty();
				wrap.createEl("pre", { cls: "vc-hp-rp-plain", text });
			} catch {
				wrap.textContent = text;
			}
		}
		this.blockCache.set(text, wrap);
	}

	private async renderStep(animate: boolean): Promise<void> {
		if (this.disposed || !this.docEl) return;
		const token = ++this.renderToken;
		const visible = this.visibleFor(this.stepIndex);
		try {
			await Promise.all(visible.map((v) => this.ensureBlock(v.text)));
		} catch {
			/* ensureBlock 内部已降级 */
		}
		if (token !== this.renderToken || this.disposed) return;
		const prevKeys = this.currentKeys;
		const doc = this.docEl;
		doc.empty();
		let enterEl: HTMLElement | null = null;
		const nextKeys = new Set<string>();
		for (const vb of visible) {
			nextKeys.add(vb.key);
			const cached = this.blockCache.get(vb.text);
			const block = document.createElement("div");
			block.className = "vc-hp-rp-block";
			block.dataset.key = vb.key;
			if (vb.kind === "removing") block.classList.add("is-removing");
			const entering = animate && !prevKeys.has(vb.key);
			if (entering) {
				block.classList.add("is-enter");
				if (vb.kind === "added" || vb.kind === "replaced") block.classList.add("is-enter-add");
				enterEl = block;
			}
			if (cached) block.appendChild(cached.cloneNode(true));
			else block.textContent = vb.text;
			doc.appendChild(block);
		}
		this.currentKeys = nextKeys;
		if (enterEl && this.playing) {
			try {
				enterEl.scrollIntoView({ block: "nearest" });
			} catch {
				/* 某些环境不支持 scrollIntoView 选项 */
			}
		}
		this.updateControls();
	}

	private updateControls(): void {
		if (this.disposed || !this.infoEl || !this.playBtn || !this.sliderEl) return;
		const item = this.currentItem();
		if (!item) {
			this.infoEl.textContent = "";
			return;
		}
		const v = item.version;
		const time = formatAbsTime(v.timestamp);
		const growthNote = this.staticMode
			? " · 文档较大，静态预览"
			: this.playing
				? " · 回放中"
				: this.stepIndex >= this.steps.length - 1
					? " · 回放结束"
					: " · 已暂停";
		this.infoEl.textContent = `${this.deps.path.split("/").pop()?.replace(/\.md$/i, "") ?? ""} · ${item.source === "file-recovery" ? "文件恢复快照" : `第 ${item.versionNo} 版`} · ${time} · ${v.words} 字${growthNote}`;
		try {
			this.playBtn.empty();
			setIcon(this.playBtn, this.playing ? "pause" : "play");
		} catch {
			/* ignore */
		}
		this.playBtn.setAttribute("aria-label", this.playing ? "暂停回放" : "播放回放");
		this.playBtn.disabled = this.staticMode;
		this.sliderEl.value = String(this.staticMode ? 0 : this.stepIndex);
		for (const b of this.speedBtns) {
			const on = b.textContent === `${this.speed}x`;
			b.classList.toggle("is-on", on);
			b.setAttribute("aria-pressed", String(on));
		}
	}

	// ── 播放控制 ─────────────────────────────────────────────

	private togglePlay(): void {
		if (this.staticMode) return;
		if (this.playing) this.pause();
		else this.play();
	}

	private play(): void {
		if (this.staticMode || this.disposed) return;
		if (this.stepIndex >= this.steps.length - 1) {
			this.stepIndex = 0;
			void this.renderStep(false);
		}
		this.playing = true;
		this.scheduleNext();
		this.updateControls();
	}

	private pause(): void {
		this.playing = false;
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		this.updateControls();
	}

	private scheduleNext(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.timer = null;
			if (!this.playing || this.disposed) return;
			if (this.stepIndex >= this.steps.length - 1) {
				this.playing = false;
				this.updateControls();
				return;
			}
			this.stepIndex++;
			void this.renderStep(true);
			if (this.stepIndex >= this.steps.length - 1) {
				// 最后一步渲染完停住
				this.timer = setTimeout(() => {
					this.timer = null;
					this.playing = false;
					this.updateControls();
				}, 260);
			} else {
				this.scheduleNext();
			}
		}, stepDelayMs(this.steps.length, this.speed));
	}

	private setSpeed(speed: number): void {
		this.speed = speed;
		if (this.playing) this.scheduleNext();
		this.updateControls();
	}

	private seek(idx: number): void {
		if (this.staticMode) return;
		this.pause();
		const clamped = Math.max(0, Math.min(idx, this.steps.length - 1));
		this.stepIndex = clamped;
		void this.renderStep(false);
	}
}