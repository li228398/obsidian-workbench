/**
 * 历史版本悬浮面板（P0 / P1 · 豆包工作）
 * 左侧悬浮把手展开面板：版本时间轴、选中版摘要与对比、导出、恢复（备份→快照→恢复→审计）。
 * 与左侧悬浮大纲互斥；保留右侧总览条与 Alt+↑/↓；P1-1 联动正文内对比与单处恢复。
 */
import { MarkdownView, Notice, TFile, normalizePath, setIcon } from "obsidian";
import type { App, EventRef } from "obsidian";
import type { ChangeSource, FileVersion } from "../models";
import type { ChangelogStore } from "../store";
import type { DiffHunk } from "../backends/diff";
import { diffLines, diffLinesStructured } from "../backends/diff";
import { HISTORY_DIFF_MAX_CHARS, HISTORY_DIFF_MAX_LINES } from "../backends/diff-guards";
import { confirmAction } from "./confirm";
import { writeRestoreBackup } from "../../../restore-backup";
import { auditLog } from "../core/audit-log";
import { chronicle } from "../core/chronicle";
import {
	buildTimelineRows,
	exceedsDiffGuard,
	formatAbsTime,
	indexOfRef,
	loadVersionDiffSummary,
	mergeTimelineVersions,
	pickSelectedRef,
	spanLabel,
	stepDiffIndex,
	totalsFromHunks,
	versionDiffSummaryText,
	versionNoOf,
	versionRestoreNote,
	type HistoryVersion,
	type VersionDiffSummary,
} from "./history-panel-model";
import { probeFileRecovery } from "./file-recovery-source";
import { HistoryVaultTab } from "./history-vault-tab";
import { HistoryReplay, type ReplaySource } from "./history-replay";

const PIN_KEY = "wb:ui:historyPanelPinned";
const TAB_KEY = "wb:ui:historyPanelTab";
const EXPORT_DIR = "_历史导出";
const BACKUP_DIR = "_恢复备份";

export interface HistoryPanelPluginLike {
	settings?: Record<string, unknown>;
	store?: ChangelogStore;
	changeSource?: ChangeSource | null;
	[key: string]: unknown;
}

export interface HistoryPanelDeps {
	app: App;
	plugin: HistoryPanelPluginLike;
}

type DiffMode = "onlydiff" | "inline" | "split";

function readPinned(): boolean {
	try {
		return localStorage.getItem(PIN_KEY) === "1";
	} catch {
		return false;
	}
}

function writePinned(on: boolean): void {
	try {
		if (on) localStorage.setItem(PIN_KEY, "1");
		else localStorage.removeItem(PIN_KEY);
	} catch {
		/* 隐私模式等忽略 */
	}
}

type PanelTab = "doc" | "vault";

function readTab(): PanelTab {
	try {
		return localStorage.getItem(TAB_KEY) === "vault" ? "vault" : "doc";
	} catch {
		return "doc";
	}
}

function writeTab(tab: PanelTab): void {
	try {
		if (tab === "vault") localStorage.setItem(TAB_KEY, "vault");
		else localStorage.removeItem(TAB_KEY);
	} catch {
		/* 忽略 */
	}
}

function baseNameOf(path: string): string {
	return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}

export class HistoryPanelManager {
	private app: App;
	private plugin: HistoryPanelPluginLike;
	private refs: EventRef[] = [];

	private view: MarkdownView | null = null;
	private viewEl: HTMLElement | null = null;
	private rootEl: HTMLElement | null = null;
	private handleEl: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private panelEl: HTMLElement | null = null;
	private bodyEl: HTMLElement | null = null;

	private filePath = "";
	private open = false;
	private pinned = false;
	private loading = false;
	private error = "";
	private versions: HistoryVersion[] = [];
	private selectedRef: string | null = null;
	private frContents: Record<string, string> = {};
	private frNote = "";
	private tab: PanelTab = readTab();
	private vaultHostEl: HTMLElement | null = null;
	private vaultTab: HistoryVaultTab | null = null;

	private showDiff = false;
	private diffMode: DiffMode = "onlydiff";
	/** 面板内差异导航游标（-1 = 尚未开始）。 */
	private diffNavIdx = -1;
	private diffLoading = false;
	private diffError = "";
	private diffOld = "";
	private diffNew = "";
	private summary: (VersionDiffSummary & { key: string }) | null = null;
	private summaryLoading = false;
	private summaryToken = 0;

	private tocHidden: HTMLElement | null = null;
	private tocPrevDisplay = "";
	private pointerBound = false;
	private onHistoryOpen = (ev?: Event): void => {
		// 2026-12-25（P0-3）：变更总览条浮条上的「历史 / 时间旅行」入口发来请求，只让当前挂载文档的实例打开面板。
		if (this.viewEl && this.rootEl && this.viewEl.isConnected) {
			// 浮条入口可指定页签：历史默认当前文档版本，时间旅行直达整库日期回看。
			const want = (ev as CustomEvent<{ tab?: PanelTab }> | undefined)?.detail?.tab;
			const target: PanelTab = want === "vault" ? "vault" : "doc";
			if (this.tab !== target) this.switchTab(target);
			this.openPanel();
		}
	};
	private onSummaryRefresh = (): void => {
		if (!this.open) return;
		this.summaryToken++; this.summary = null;
		void this.loadSelectedSummary();
		if (!this.showDiff) return;
		const path = this.filePath;
		void this.loadCurrentText(path).then((cur) => {
			if (this.showDiff && this.filePath === path) { this.diffNew = cur ?? ""; this.renderBody(); }
		});
	};
	private destroyed = false;
	private replay: HistoryReplay | null = null;

	constructor(deps: HistoryPanelDeps) {
		this.app = deps.app;
		this.plugin = deps.plugin;
		this.pinned = readPinned();
	}

	// ── 生命周期 ──────────────────────────────────────────────

	start(): void {
		const ws = this.app.workspace as unknown as {
			on?: (name: string, cb: (...args: unknown[]) => unknown) => EventRef;
		};
		if (typeof ws?.on === "function") {
			const sync = (): void => this.syncToActive();
			this.refs.push(ws.on("active-leaf-change", sync));
			this.refs.push(ws.on("file-open", sync));
			this.refs.push(ws.on("layout-change", sync));
		}
		if (!this.pointerBound) {
			this.pointerBound = true;
			window.addEventListener("keydown", this.onKeyDown, true);
			document.addEventListener("pointerdown", this.onPointerDown, true);
			window.addEventListener("wb-history-open", this.onHistoryOpen);
			window.addEventListener("wb-history-refresh", this.onSummaryRefresh);
			window.addEventListener("wb-inline-compare-exit", this.onInlineExit);
		}
		this.syncToActive();
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		for (const r of this.refs) {
			try {
				this.app.workspace.offref(r);
			} catch {
				/* ignore */
			}
		}
		this.refs = [];
		if (this.pointerBound) {
			this.pointerBound = false;
			window.removeEventListener("keydown", this.onKeyDown, true);
			document.removeEventListener("pointerdown", this.onPointerDown, true);
			window.removeEventListener("wb-history-open", this.onHistoryOpen);
			window.removeEventListener("wb-history-refresh", this.onSummaryRefresh);
			window.removeEventListener("wb-inline-compare-exit", this.onInlineExit);
		}
		this.detach();
	}

	private onKeyDown = (e: KeyboardEvent): void => {
		if (e.key !== "Escape") return;
		if (!this.open || !this.rootEl || !this.rootEl.isConnected) return;
		// 正文对比进行中（编辑模式内联浮条 / 阅读模式只读差异条）：Esc 先退出对比（面板保留），再按一次才关面板。
		if (this.viewEl?.querySelector(".vc-inline-bar:not([hidden]), .wb-readdiff-bar")) {
			e.preventDefault();
			e.stopPropagation();
			window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
			this.showDiff = false;
			this.renderBody();
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		this.closePanel();
	};
	private onInlineExit = (): void => {
		if (!this.showDiff) return;
		this.showDiff = false;
		this.renderBody();
	};

	private onPointerDown = (e: PointerEvent): void => {
		if (!this.open || !this.rootEl || !this.rootEl.isConnected) return;
		const target = e.target as HTMLElement | null;
		if (!target || typeof target.closest !== "function") return;
		// 点左侧悬浮大纲：让位给大纲（面板自动收起并恢复大纲显示）
		if (target.closest(".ftoc-root.is-left")) {
			this.closePanel();
			return;
		}
		if (target.closest(".vc-hp-root")) return;
		// 正文对比浮条 / 删除折叠条 / 阅读模式只读差异条属于当前对比会话的一部分，点击不应把面板和对比一起关掉。
		if (target.closest(".vc-inline-bar, .vc-inline-fold, .wb-readdiff-bar, .wb-readdiff-fold, .wb-readdiff-del")) return;
		if (target.closest(".modal-container")) return;
		if (this.pinned) return;
		this.closePanel();
	};

	// ── 挂载 / 卸载 ───────────────────────────────────────────

	private activeMarkdownView(): MarkdownView | null {
		try {
			const ws = this.app.workspace as unknown as {
				getActiveViewOfType?: (t: unknown) => unknown;
			};
			const v = ws.getActiveViewOfType?.(MarkdownView) as MarkdownView | null;
			if (v && typeof v.getViewType === "function" && v.getViewType() === "markdown") return v;
		} catch {
			/* ignore */
		}
		return null;
	}

	syncToActive(): void {
		if (this.destroyed) return;
		const view = this.activeMarkdownView();
		if (!view) {
			this.detach();
			return;
		}
		const contentEl = (view as unknown as { contentEl?: HTMLElement }).contentEl;
		if (!contentEl) {
			this.detach();
			return;
		}
		const nextPath = view.file?.path ?? "";
		if (this.view === view && this.rootEl?.isConnected && this.viewEl === contentEl) {
			if (nextPath !== this.filePath) {
				this.filePath = nextPath;
				this.versions = [];
				this.frContents = {};
				this.frNote = "";
				this.selectedRef = null;
				if (this.showDiff) window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
				this.showDiff = false;
				this.error = "";
				this.updateCount();
				if (this.open && this.tab === "doc") void this.loadVersions(false);
				else this.renderBody();
			}
			return;
		}
		this.detach();
		this.view = view;
		this.viewEl = contentEl;
		this.filePath = nextPath;
		this.mount();
		if (this.pinned) this.openPanel();
	}

	private detach(): void {
		// 切走文档时退出对比：清掉总览条临时基准与面板内的差异状态，避免回来时残留错位。
		if (this.showDiff) window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
		this.showDiff = false;
		this.exitReplay();
		this.disposeVaultTab();
		this.restoreToc();
		if (this.rootEl) {
			try {
				this.rootEl.remove();
			} catch {
				/* ignore */
			}
		}
		this.rootEl = null;
		this.handleEl = null;
		this.countEl = null;
		this.panelEl = null;
		this.bodyEl = null;
		this.view = null;
		this.viewEl = null;
		this.open = false;
		this.versions = [];
		this.selectedRef = null;
		this.frContents = {};
		this.frNote = "";
		this.filePath = "";
		this.showDiff = false;
		this.loading = false;
		this.error = "";
	}

	private mount(): void {
		if (!this.viewEl) return;
		const root = document.createElement("div");
		root.className = "vc-hp-root";
		root.dataset.open = "false";
		root.dataset.pinned = this.pinned ? "true" : "false";

		const handle = document.createElement("button");
		handle.type = "button";
		handle.className = "vc-hp-handle";
		handle.setAttribute("aria-label", "历史版本");
		handle.title = "历史版本";
		handle.setAttribute("aria-expanded", "false");
		const iconWrap = document.createElement("span");
		iconWrap.className = "vc-hp-handle-icon";
		setIcon(iconWrap, "history");
		handle.appendChild(iconWrap);
		const count = document.createElement("span");
		count.className = "vc-hp-handle-count";
		count.hidden = true;
		handle.appendChild(count);
		handle.addEventListener("click", (e) => {
			e.stopPropagation();
			if (this.open) this.closePanel();
			else this.openPanel();
		});

		const panel = document.createElement("aside");
		panel.className = "vc-hp-panel";
		panel.setAttribute("role", "complementary");
		panel.setAttribute("aria-label", "历史版本");
		panel.hidden = true;
		const body = document.createElement("div");
		body.className = "vc-hp-body";
		panel.appendChild(body);

		root.appendChild(handle);
		root.appendChild(panel);
		this.viewEl.appendChild(root);
		this.rootEl = root;
		this.handleEl = handle;
		this.countEl = count;
		this.panelEl = panel;
		this.bodyEl = body;
	}

	// ── 展开 / 收起 ───────────────────────────────────────────

	private openPanel(): void {
		if (!this.rootEl || !this.panelEl || !this.bodyEl) return;
		this.open = true;
		this.handleEl?.setAttribute("aria-expanded", "true");
		this.rootEl.dataset.open = "true";
		this.panelEl.hidden = false;
		this.suppressTocIfLeft();
		if (this.tab === "vault") this.renderBody();
		else void this.loadVersions(true);
	}

	private closePanel(): void {
		if (!this.rootEl) return;
		this.open = false;
		this.handleEl?.setAttribute("aria-expanded", "false");
		window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
		this.rootEl.dataset.open = "false";
		if (this.panelEl) this.panelEl.hidden = true;
		this.restoreToc();
	}

	private togglePin(): void {
		this.pinned = !this.pinned;
		writePinned(this.pinned);
		if (this.rootEl) this.rootEl.dataset.pinned = this.pinned ? "true" : "false";
		this.renderBody();
	}

	/** 左侧悬浮大纲同侧互斥：展开面板时暂隐大纲，关闭时恢复（不改大纲代码） */
	private suppressTocIfLeft(): void {
		if (this.tocHidden || !this.viewEl) return;
		const toc = this.viewEl.querySelector(".ftoc-root.is-left") as HTMLElement | null;
		if (!toc) return;
		if (toc.style.display === "none") return;
		this.tocHidden = toc;
		this.tocPrevDisplay = toc.style.display;
		toc.style.display = "none";
	}

	private restoreToc(): void {
		if (!this.tocHidden) return;
		try {
			this.tocHidden.style.display = this.tocPrevDisplay;
		} catch {
			/* 大纲根节点可能已被移除 */
		}
		this.tocHidden = null;
		this.tocPrevDisplay = "";
	}

	private source(): ChangeSource | null {
		const src = this.plugin.changeSource ?? null;
		if (!src || typeof src.getFileHistory !== "function") return null;
		return src;
	}

	// ── 数据 ──────────────────────────────────────────────────

	private async loadVersions(resetSelection: boolean): Promise<void> {
		const path = this.filePath;
		const src = this.source();
		if (!path) {
			this.versions = [];
			this.frContents = {};
			this.frNote = "";
			this.error = "";
			this.renderBody();
			return;
		}
		if (!src) {
			this.versions = [];
			this.frContents = {};
			this.frNote = "";
			this.error = "历史服务还没就绪（快照后端正在初始化），稍后再试。";
			this.renderBody();
			return;
		}
		this.loading = true;
		this.error = "";
		this.renderBody();
		const prevRef = resetSelection ? null : this.selectedRef;
		const sameFile = !resetSelection && prevRef !== null;
		try {
			const history = await src.getFileHistory(path);
			if (this.filePath !== path || this.destroyed) return;
			const raw: FileVersion[] = Array.isArray(history?.versions) ? history.versions : [];
			// P2：File Recovery 可选补充源（探测失败 / 未启用 / 无接口时静默降级，只影响时间轴合并与脚注说明）
			const probe = await probeFileRecovery(this.app, path);
			if (this.filePath !== path || this.destroyed) return;
			const merged = mergeTimelineVersions(raw, probe.status === "available" ? probe.snapshots : []);
			this.versions = merged.timeline;
			this.frContents = merged.contents;
			this.frNote =
				probe.status === "available"
					? `已合并 File Recovery 本机快照 ${probe.snapshots.length} 条（仅本机保留，默认约 7 天，以 Obsidian 设置为准）`
					: probe.status === "empty"
						? "File Recovery 补充源可用：本篇暂无本机快照"
						: `File Recovery 补充源未接入：${probe.reason}`;
			this.selectedRef = pickSelectedRef(this.versions, prevRef, sameFile);
			if (resetSelection) {
				this.showDiff = false;
				this.diffError = "";
				this.diffOld = "";
				this.diffNew = "";
				this.summary = null;
				this.summaryLoading = false;
				this.summaryToken++;
			}
			this.loading = false;
			this.updateCount();
			this.renderBody();
			void this.loadSelectedSummary();
		} catch (e) {
			if (this.filePath !== path || this.destroyed) return;
			this.loading = false;
			this.versions = [];
			this.frContents = {};
			this.frNote = "";
			this.error = "读取版本链失败：" + (e instanceof Error ? e.message : String(e));
			this.renderBody();
		}
	}

	private updateCount(): void {
		if (!this.countEl) return;
		const n = this.versions.length;
		this.countEl.hidden = n <= 0;
		this.countEl.textContent = n > 0 ? String(n) : "";
		if (this.handleEl) {
			const t = n > 0 ? `历史版本（${n} 个保存节点）` : "历史版本（暂无记录）";
			this.handleEl.title = t;
			this.handleEl.setAttribute("aria-label", t);
		}
	}

	private selectedVersion(): HistoryVersion | null {
		if (this.versions.length === 0) return null;
		const idx = indexOfRef(this.versions, this.selectedRef);
		return this.versions[idx] ?? null;
	}

	private selectedVersionNo(): number {
		const idx = indexOfRef(this.versions, this.selectedRef);
		const v = this.versions[idx];
		if (!v) return 0;
		if (v.source === "file-recovery") return 0;
		return versionNoOf(v, idx, this.versions.length);
	}

	/** 取某版本正文：File Recovery 补充快照读内存映射，本插件快照走后端 */
	private async contentOf(v: HistoryVersion, path: string): Promise<string | null> {
		if (v.source === "file-recovery") return this.frContents[v.ref] ?? null;
		const src = this.source();
		if (!src) return null;
		try {
			return (await src.getFileContent(v.ref, path)) ?? null;
		} catch {
			return null;
		}
	}

	private async loadCurrentText(path: string): Promise<string> {
		try {
			const abs = normalizePath(path);
			const f = this.app.vault.getAbstractFileByPath(abs);
			if (f instanceof TFile) return await this.app.vault.cachedRead(f);
			return (await this.app.vault.adapter.read(abs)) ?? "";
		} catch {
			return "";
		}
	}

	private async loadSelectedSummary(): Promise<void> {
		if (!this.open) return;
		const v = this.selectedVersion();
		const path = this.filePath;
		if (!v || !this.source() || !path) {
			this.summary = null;
			this.summaryLoading = false;
			return;
		}
		const key = `${path}|${v.ref}`;
		if (this.summary?.key === key && !this.summaryLoading) return;
		const token = ++this.summaryToken;
		this.summaryLoading = true;
		this.summary = null;
		this.renderBody();
		try {
			const next = await loadVersionDiffSummary(
				v,
				() => this.loadCurrentText(path),
				() => this.contentOf(v, path),
				HISTORY_DIFF_MAX_CHARS,
				HISTORY_DIFF_MAX_LINES,
				diffLinesStructured,
			);
			if (token !== this.summaryToken || this.filePath !== path || this.selectedRef !== v.ref) return;
			this.summary = { ...next, key };
		} catch {
			if (token === this.summaryToken) this.summary = null;
		} finally {
			if (token === this.summaryToken) {
				this.summaryLoading = false;
				if (this.filePath === path && this.open) this.renderBody();
			}
		}
	}

	private async toggleDiff(): Promise<void> {
		if (this.showDiff) {
			this.showDiff = false;
			window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
			this.renderBody();
			return;
		}
		const v = this.selectedVersion();
		const src = this.source();
		const path = this.filePath;
		if (!v || !src) return;
		this.showDiff = true;
		this.diffNavIdx = -1;
		this.diffError = "";
		this.diffLoading = true;
		this.renderBody();
		try {
			if (v.hasContent === false) {
				this.diffError = "该版本正文已被快照清理，仅保留元数据，无法对比。";
				this.diffOld = "";
				this.diffNew = "";
			} else {
				const [cur, old] = await Promise.all([this.loadCurrentText(path), this.contentOf(v, path)]);
				if (this.filePath !== path || this.destroyed) return;
				// diffOld = 历史版本（旧）/ diffNew = 当前稿（新）：与 renderDiff 的 +新增 / -删除 口径一致。
				this.diffOld = old ?? "";
				this.diffNew = cur ?? "";
				// 2026-12-25（P0-3）：把总览条临时切到「当前 vs 所选历史版」，并标明正在对比哪一版。
				const no = this.selectedVersionNo();
				window.dispatchEvent(
					new CustomEvent("wb-change-ruler-compare", {
						detail: {
							path,
							content: old ?? "",
							label: no > 0 ? `正在对比第 ${no} 版 · 关闭差异恢复基线` : "正在对比历史版 · 关闭差异恢复基线",
						},
					}),
				);
			}
		} catch (e) {
			this.diffError = "读取版本内容失败：" + (e instanceof Error ? e.message : String(e));
		} finally {
			if (this.filePath === path) {
				this.diffLoading = false;
				this.renderBody();
			}
		}
	}

	private async exportVersion(): Promise<void> {
		const v = this.selectedVersion();
		if (!v) return;
		await this.exportVersionBy(v, this.selectedVersionNo());
	}

	private async exportVersionBy(v: HistoryVersion, no: number): Promise<void> {
		const path = this.filePath;
		if (!path) return;
		try {
			if (v.hasContent === false) {
				new Notice("该版本正文已被快照清理，无法导出。");
				return;
			}
			const content = await this.contentOf(v, path);
			if (content == null) {
				new Notice("读取该版本内容失败，未导出。");
				return;
			}
			const adapter = this.app.vault.adapter;
			if (!(await adapter.exists(EXPORT_DIR))) {
				try {
					await adapter.mkdir(EXPORT_DIR);
				} catch {
					/* 并发已创建 */
				}
			}
			const stamp = formatAbsTime(v.timestamp).replace(/[: ]/g, "-");
			const label = v.source === "file-recovery" ? "文件恢复" : `第${no}版`;
			const fileName = `${baseNameOf(path)}-${label}-${stamp || "版本"}.md`;
			const outPath = normalizePath(`${EXPORT_DIR}/${fileName}`);
			await adapter.write(outPath, content);
			new Notice(`已导出到 ${outPath}（只读导出，不改当前稿）`);
		} catch (e) {
			new Notice("导出失败：" + (e instanceof Error ? e.message : String(e)));
		}
	}

	private async restoreSelected(): Promise<void> {
		const v = this.selectedVersion();
		if (!v) return;
		const ok = await this.restoreBy(v, this.selectedVersionNo());
		if (ok) {
			// 恢复后当前稿已变回历史版：退出对比并清掉总览条临时基准，避免拿旧基准继续画。
			if (this.showDiff) window.dispatchEvent(new CustomEvent("wb-change-ruler-compare", { detail: { clear: true } }));
			this.showDiff = false;
			this.summary = null;
			this.summaryLoading = false;
			this.summaryToken++;
			void this.loadVersions(false);
		}
	}

	private async restoreBy(v: HistoryVersion, no: number): Promise<boolean> {
		const src = this.source();
		const path = this.filePath;
		if (!src || !path) return false;
		if (v.hasContent === false) {
			new Notice("该版本正文已被快照清理，无法恢复。");
			return false;
		}
		const isFR = v.source === "file-recovery";
		const name = path.split("/").pop() ?? path;
		const targetLabel = isFR ? `文件恢复快照（${formatAbsTime(v.timestamp)}）` : `第 ${no} 版（${formatAbsTime(v.timestamp)}）`;
		const diffNote = versionRestoreNote(this.summary, `${path}|${v.ref}`);
		const ok = await confirmAction(
			this.app,
			`确定把《${name}》恢复到${targetLabel}吗？\n\n恢复前会自动把当前内容备份到 ${BACKUP_DIR}/ 并记入版本链，可再次恢复回来。${diffNote}`,
			{ title: "恢复历史版本", confirmText: "恢复此版本", cancelText: "取消" },
		);
		if (!ok) return false;
		try {
			const backed = await writeRestoreBackup(this.app, path);
			await src.snapshotCurrent?.(path);
			if (isFR) {
				const content = this.frContents[v.ref] ?? "";
				const abs = normalizePath(path);
				const f = this.app.vault.getAbstractFileByPath(abs);
				if (f instanceof TFile) await this.app.vault.modify(f, content);
				else await this.app.vault.adapter.write(abs, content);
			} else {
				await src.restoreVersion(v.ref, path);
			}
			this.plugin.store?.refresh?.();
			new Notice(backed ? "已恢复；恢复前内容已备份到 _恢复备份/ 且记入版本链" : "已恢复（未找到可备份的当前内容）");
			auditLog.record({
				op: "recover",
				files: [path],
				ok: true,
				backupDir: backed ? BACKUP_DIR : undefined,
			});
			chronicle.opRecover(path);
			return true;
		} catch (e) {
			new Notice("恢复失败：" + (e instanceof Error ? e.message : String(e)));
			auditLog.record({
				op: "recover",
				files: [path],
				ok: false,
				detail: e instanceof Error ? e.message : String(e),
			});
			return false;
		}
	}

	// ── 生长回放（P1）──────────────────────────────────────────

	private async startReplay(): Promise<void> {
		const src = this.source();
		const path = this.filePath;
		const hostEl = this.viewEl;
		if (!src || !path || !hostEl) return;
		const selIdx = indexOfRef(this.versions, this.selectedRef);
		const ordered = this.versions.slice(selIdx).reverse().filter((v) => v.hasContent !== false);
		if (ordered.length < 2) {
			new Notice("至少需要两个可读版本才能回放。");
			return;
		}
		try {
			const texts = await Promise.all(ordered.map((v) => this.contentOf(v, path)));
			if (this.filePath !== path || this.destroyed) return;
			const items: ReplaySource[] = ordered.map((v, i) => ({
				version: v,
				versionNo: v.source === "file-recovery" ? 0 : versionNoOf(v, this.versions.indexOf(v), this.versions.length),
				source: v.source,
				text: texts[i] ?? "",
			}));
			this.pauseReplayIfAny();
			this.closePanel();
			if (this.rootEl) this.rootEl.style.display = "none";
			this.replay = new HistoryReplay({
				app: this.app,
				path,
				hostEl,
				items,
				onExport: (item) => this.exportVersionBy(item.version, item.versionNo),
				onRestore: async (item) => {
					const ok = await this.restoreBy(item.version, item.versionNo);
					if (ok) {
						this.exitReplay();
						this.openPanel();
					}
				},
				onExit: () => this.exitReplay(),
			});
			this.replay.start();
		} catch (e) {
			new Notice("准备回放失败：" + (e instanceof Error ? e.message : String(e)));
		}
	}

	private pauseReplayIfAny(): void {
		if (this.replay) {
			try {
				this.replay.dispose();
			} catch {
				/* ignore */
			}
			this.replay = null;
		}
	}

	private exitReplay(): void {
		this.pauseReplayIfAny();
		if (this.rootEl) this.rootEl.style.display = "";
	}

	// ── 渲染 ──────────────────────────────────────────────────

	private renderBody(): void {
		const body = this.bodyEl;
		if (!body) return;
		body.empty();
		this.renderHeader(body);
		if (this.tab === "vault") {
			this.renderVaultTab(body);
			return;
		}
		this.disposeVaultTab();

		if (this.loading) {
			body.createDiv({ cls: "vc-hp-state", text: "正在读取版本…" });
			return;
		}
		if (this.error) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-error" });
			box.createDiv({ text: this.error });
			const retry = box.createEl("button", { cls: "vc-hp-btn", text: "重试" });
			retry.addEventListener("click", () => void this.loadVersions(true));
			return;
		}
		if (this.versions.length === 0) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-empty" });
			setIcon(box.createSpan({ cls: "vc-hp-empty-icon" }), "clock");
			box.createDiv({ cls: "vc-hp-empty-title", text: "这篇还没有记录到版本变化" });
			box.createDiv({ cls: "vc-hp-empty-sub", text: "编辑并保存后再回来看。" });
			return;
		}

		const rows = buildTimelineRows(this.versions);
		const meta = body.createDiv({ cls: "vc-hp-meta" });
		meta.setText(`共 ${this.versions.length} 版${spanLabel(this.versions) ? ` · ${spanLabel(this.versions)}` : ""}`);

		const list = body.createDiv({ cls: "vc-hp-list" });
		for (const row of rows) {
			const item = list.createEl("button", {
				cls: "vc-hp-item" + (row.ref === this.selectedRef ? " is-selected" : "") + (row.isLatest ? " is-latest" : "") + (row.source === "file-recovery" ? " is-fr" : ""),
				attr: { type: "button", "aria-pressed": String(row.ref === this.selectedRef) },
			});
			const titleRow = item.createDiv({ cls: "vc-hp-item-title" });
			titleRow.createSpan({ text: row.title });
			titleRow.createSpan({
				cls: "vc-hp-src",
				attr: { "data-source": row.source, title: row.source === "file-recovery" ? "来源：Obsidian 文件恢复本机快照（可选补充源）" : "来源：本插件变动追踪快照" },
				text: row.source === "file-recovery" ? "文件恢复" : "本插件",
			});
			const sub = item.createDiv({ cls: "vc-hp-item-sub" });
			sub.createSpan({ text: row.subtitle });
			if (!row.hasContent) sub.createSpan({ cls: "vc-hp-item-warn", text: "正文已清理" });
			item.addEventListener("click", () => {
				if (this.selectedRef === row.ref) return;
				this.selectedRef = row.ref;
				this.showDiff = false;
				this.diffError = "";
				this.summary = null;
				this.summaryToken++;
				this.renderBody();
				void this.loadSelectedSummary();
			});
		}

		const v = this.selectedVersion();
		if (!v) return;
		const detail = body.createDiv({ cls: "vc-hp-detail" });
		const isFR = v.source === "file-recovery";
		detail.createDiv({
			cls: "vc-hp-detail-title",
			text: isFR
				? `文件恢复快照 · ${formatAbsTime(v.timestamp)} · ${v.words} 字`
				: `第 ${this.selectedVersionNo()} 版 · ${formatAbsTime(v.timestamp)} · ${v.words} 字`,
		});
		detail.createDiv({
			cls: "vc-hp-detail-hint",
			text: "对比只读不改稿；恢复会覆盖当前内容，恢复前自动备份。",
		});
		const sumKey = `${this.filePath}|${v.ref}`;
		const sum = this.summary && this.summary.key === sumKey ? this.summary : null;
		const tip = versionDiffSummaryText(sum, this.summaryLoading, this.open);
		detail.createDiv({ cls: "vc-hp-summary", attr: { "data-tone": tip.tone }, text: tip.text });
		const actions = detail.createDiv({ cls: "vc-hp-actions" });
		const cmpBtn = actions.createEl("button", {
			cls: "vc-hp-btn vc-hp-btn--primary" + (this.showDiff ? " is-on" : ""),
			text: this.showDiff ? "收起对比" : "对比当前稿",
			attr: { type: "button", "aria-expanded": String(this.showDiff) },
		});
		cmpBtn.disabled = v.hasContent === false;
		cmpBtn.addEventListener("click", () => void this.toggleDiff());
		const selIdx = indexOfRef(this.versions, this.selectedRef);
		const readableCount = this.versions.slice(selIdx).filter((x) => x.hasContent !== false).length;
		const replayBtn = actions.createEl("button", {
			cls: "vc-hp-btn",
			text: "回放写作过程",
			attr: { type: "button", title: readableCount >= 2 ? "从最早版本开始逐块回放写作过程（只读舞台，不改稿）" : "至少需要两个可读版本才能回放" },
		});
		replayBtn.disabled = readableCount < 2;
		replayBtn.addEventListener("click", () => void this.startReplay());
		const exportBtn = actions.createEl("button", { cls: "vc-hp-btn", text: "导出此版", attr: { type: "button", title: "把所选版本另存为 Markdown 文件，不改当前稿" } });
		exportBtn.disabled = v.hasContent === false;
		exportBtn.addEventListener("click", () => void this.exportVersion());
		const restoreBtn = actions.createEl("button", { cls: "vc-hp-btn vc-hp-btn--danger", text: "恢复此版本", attr: { type: "button", title: "用所选版本覆盖当前内容（先自动备份）" } });
		restoreBtn.disabled = v.hasContent === false;
		restoreBtn.addEventListener("click", () => void this.restoreSelected());

		if (this.showDiff) this.renderDiff(detail);

		detail.createDiv({
			cls: "vc-hp-foot",
			text: this.showDiff
				? "绿色 = 当前稿新增 / 改动；红色 = 旧版有而当前稿已没有。"
				: "版本来自本插件快照；恢复前自动备份到 _恢复备份/。",
		});
	}

	private renderHeader(body: HTMLElement): void {
		const head = body.createDiv({ cls: "vc-hp-head" });
		const titleWrap = head.createDiv({ cls: "vc-hp-head-title" });
		setIcon(titleWrap.createSpan({ cls: "vc-hp-head-icon" }), "history");
		titleWrap.createSpan({ cls: "vc-hp-head-label", text: "历史版本" });
		titleWrap.createSpan({ cls: "vc-hp-head-doc", text: baseNameOf(this.filePath) || "未打开笔记" });
		const tools = head.createDiv({ cls: "vc-hp-head-tools" });
		const pin = tools.createEl("button", {
			cls: "vc-hp-icon-btn" + (this.pinned ? " is-on" : ""),
			attr: { type: "button", "aria-label": this.pinned ? "取消固定" : "固定面板", title: this.pinned ? "取消固定（当前：固定展开）" : "固定面板（点击外部不收起）", "aria-pressed": String(this.pinned) },
		});
		setIcon(pin, "pin");
		pin.addEventListener("click", () => this.togglePin());
		const close = tools.createEl("button", {
			cls: "vc-hp-icon-btn",
			attr: { type: "button", "aria-label": "收起历史版本面板", title: "收起" },
		});
		setIcon(close, "x");
		close.addEventListener("click", () => this.closePanel());

		const tabs = body.createDiv({ cls: "vc-hp-tabs", attr: { role: "tablist", "aria-label": "历史范围" } });
		// 2026-12-25：用用户任务命名——「版本」看本文档历史，「时间旅行」按日期回看整库。
		const tabDefs: Array<{ id: PanelTab; label: string; icon: string }> = [
			{ id: "doc", label: "版本", icon: "file-clock" },
			{ id: "vault", label: "时间旅行", icon: "archive" },
		];
		for (const t of tabDefs) {
			const on = this.tab === t.id;
			const b = tabs.createEl("button", {
				cls: "vc-hp-tab" + (on ? " is-on" : ""),
				text: t.label,
				attr: { type: "button", role: "tab", "aria-selected": String(on) },
			});
			setIcon(b.createSpan({ cls: "vc-hp-tab-ic" }), t.icon);
			b.addEventListener("click", () => this.switchTab(t.id));
		}
	}

	private switchTab(tab: PanelTab): void {
		if (this.tab === tab) return;
		this.tab = tab;
		writeTab(tab);
		if (tab === "doc") {
			this.disposeVaultTab();
			if (this.open) void this.loadVersions(false);
			else this.renderBody();
		} else {
			this.renderBody();
		}
	}

	private disposeVaultTab(): void {
		if (this.vaultTab) {
			try {
				this.vaultTab.destroy();
			} catch {
				/* ignore */
			}
			this.vaultTab = null;
		}
		this.vaultHostEl = null;
	}

	/** 整库页签：复用既有整库时间旅行能力（日期 + 文件树 + 只读预览 + 导出 / 还原入口） */
	private renderVaultTab(body: HTMLElement): void {
		if (this.vaultHostEl && this.vaultHostEl.isConnected && this.vaultTab) return;
		this.disposeVaultTab();
		const src = this.source();
		if (!src) {
			const box = body.createDiv({ cls: "vc-hp-state vc-hp-error" });
			box.createDiv({ text: "历史服务还没就绪（快照后端正在初始化），稍后再试。" });
			const retry = box.createEl("button", { cls: "vc-hp-btn", text: "重试" });
			retry.addEventListener("click", () => this.renderBody());
			return;
		}
		const host = body.createDiv({ cls: "vc-hp-vault-wrap" });
		this.vaultHostEl = host;
		const settings = this.plugin.settings as { storageDir?: string } | undefined;
		const storageDir = typeof settings?.storageDir === "string" ? settings.storageDir : "";
		const snapshot = (this.plugin as { snapshot?: unknown }).snapshot;
		this.vaultTab = new HistoryVaultTab({
			app: this.app,
			src,
			storageDir,
			snapshot,
			host,
		});
		this.vaultTab.mount();
	}

	private renderDiff(detail: HTMLElement): void {
		const box = detail.createDiv({ cls: "vc-hp-diffwrap" });
		if (this.diffLoading) {
			box.createDiv({ cls: "vc-hp-state", text: "正在对比当前稿…" });
			return;
		}
		if (this.diffError) {
			box.createDiv({ cls: "vc-hp-state vc-hp-error", text: this.diffError });
			return;
		}
		const tooBig = exceedsDiffGuard(this.diffOld, this.diffNew, HISTORY_DIFF_MAX_CHARS, HISTORY_DIFF_MAX_LINES);
		const hunks = tooBig ? [] : diffLinesStructured(this.diffOld, this.diffNew);
		const totals = tooBig ? this.rawTotals() : totalsFromHunks(hunks as Array<{ type: string; old?: string; new?: string }>);

		let pane: HTMLElement;
		const bar = box.createDiv({ cls: "vc-hp-diffbar" });
		const modes: Array<{ id: DiffMode; label: string }> = [
			{ id: "onlydiff", label: "仅差异" },
			{ id: "inline", label: "内联" },
			{ id: "split", label: "并排" },
		];
		for (const m of modes) {
			const b = bar.createEl("button", {
				cls: "vc-hp-mode" + (this.diffMode === m.id ? " is-on" : ""),
				text: m.label,
				attr: { type: "button", "aria-pressed": String(this.diffMode === m.id) },
			});
			b.disabled = tooBig && m.id === "split";
			b.addEventListener("click", () => {
				this.diffMode = m.id;
				this.renderBody();
			});
		}
		const stat = bar.createSpan({ cls: "vc-hp-diffstat" });
		stat.createSpan({ cls: "vc-hp-add", text: `+${totals.added}` });
		stat.createSpan({ cls: "vc-hp-del", text: `−${totals.removed}` });
		if (tooBig) bar.createSpan({ cls: "vc-hp-diffnote", text: "文本较大，按逐行对照" });

		// 2026-12-25：面板内上一处 / 下一处差异，和总览条共用同一份 hunk 列表。
		const goDiff = (dir: 1 | -1): void => {
			const els = Array.from(pane.querySelectorAll<HTMLElement>(".vc-hp-line.vc-hp-add, .vc-hp-line.vc-hp-del"));
			if (!els.length) return;
			let next = this.diffNavIdx;
			next = stepDiffIndex(next, els.length, dir);
			if (next < 0) return;
			this.diffNavIdx = next;
			const el = els[next];
			el.scrollIntoView({ block: "center", behavior: "smooth" });
			for (const x of els) x.classList.remove("is-nav-focus");
			el.classList.add("is-nav-focus");
			window.setTimeout(() => el.classList.remove("is-nav-focus"), 1400);
		};
		const navPrev = bar.createEl("button", { cls: "vc-hp-navbtn", text: "↑", attr: { type: "button", title: "上一处差异", "aria-label": "上一处差异" } });
		const navNext = bar.createEl("button", { cls: "vc-hp-navbtn", text: "↓", attr: { type: "button", title: "下一处差异", "aria-label": "下一处差异" } });
		navPrev.addEventListener("click", () => goDiff(-1));
		navNext.addEventListener("click", () => goDiff(1));

		pane = box.createDiv({ cls: "vc-hp-diffpane" });
		if (tooBig) {
			this.renderRawDiff(pane);
			return;
		}
		if (hunks.every((h) => h.type === "equal")) {
			pane.createDiv({ cls: "vc-hp-diffsame", text: "当前稿与这个版本内容一致" });
			return;
		}
		if (this.diffMode === "split" && typeof document !== "undefined") {
			pane.addClass("is-split");
			const grid = pane.createDiv({ cls: "vc-hp-split" });
			const left = grid.createDiv({ cls: "vc-hp-split-col" });
			const right = grid.createDiv({ cls: "vc-hp-split-col" });
			left.createDiv({ cls: "vc-hp-split-head is-del", text: `第 ${this.selectedVersionNo()} 版（旧）` });
			right.createDiv({ cls: "vc-hp-split-head is-add", text: "当前稿（新）" });
			for (const h of hunks) {
				if (h.type === "equal") continue;
				for (const l of (h.old ?? "").split("\n")) if (l.length) left.createDiv({ cls: "vc-hp-line vc-hp-del", text: l });
				for (const l of (h.new ?? "").split("\n")) if (l.length) right.createDiv({ cls: "vc-hp-line vc-hp-add", text: l });
			}
			return;
		}
		for (const h of hunks) {
			if (h.type === "equal") {
				if (this.diffMode === "inline") {
					for (const l of (h.old ?? "").split("\n")) if (l.length) pane.createDiv({ cls: "vc-hp-line vc-hp-ctx", text: l });
				}
				continue;
			}
			for (const l of (h.old ?? "").split("\n")) if (l.length) pane.createDiv({ cls: "vc-hp-line vc-hp-del", text: l });
			for (const l of (h.new ?? "").split("\n")) if (l.length) pane.createDiv({ cls: "vc-hp-line vc-hp-add", text: l });
		}
	}

	private rawTotals(): { added: number; removed: number } {
		const diff = diffLines(this.diffOld, this.diffNew);
		let added = 0;
		let removed = 0;
		for (const raw of diff.text.split("\n")) {
			if (raw.startsWith("+ ")) added++;
			else if (raw.startsWith("- ")) removed++;
		}
		return { added, removed };
	}

	private renderRawDiff(pane: HTMLElement): void {
		const diff = diffLines(this.diffOld, this.diffNew);
		for (const raw of diff.text.split("\n")) {
			if (raw.startsWith("+ ")) pane.createDiv({ cls: "vc-hp-line vc-hp-add", text: raw.slice(2) });
			else if (raw.startsWith("- ")) pane.createDiv({ cls: "vc-hp-line vc-hp-del", text: raw.slice(2) });
			else if (raw.startsWith("  ")) {
				if (this.diffMode === "inline") pane.createDiv({ cls: "vc-hp-line vc-hp-ctx", text: raw.slice(2) });
			} else if (raw.length && this.diffMode === "inline") {
				pane.createDiv({ cls: "vc-hp-line vc-hp-ctx", text: raw });
			}
		}
	}
}