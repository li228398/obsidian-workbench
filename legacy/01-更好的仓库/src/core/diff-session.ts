// 变更与历史三合一 · 共享 DiffSession（2026-12-25）
// ------------------------------------------------------------------
// 总览条、历史版本面板、时间旅行共用一份对比态：任何一处切换基准或退出对比，
// 都只改这里，再由订阅方各自刷新，避免多份副本互相不同步。
// 说明：本模块不依赖 Obsidian，可被单测直接引入。

import type { DiffHunk } from "../backends/diff";
import type { DiffStop, DiffStopStats } from "./diff-stops";

export type DiffSessionMode = "live" | "version" | "timetravel";

export interface DiffSessionBaseline {
	path: string;
	content: string;
	label: string;
	/** 版本引用（历史快照 ref）；live 基线为空。 */
	ref?: string;
}

/** 一份共享的 diff 结果：hunks / 段落级停靠点 / 统计，总览条、正文对比、历史摘要共用。 */
export interface DiffSessionDiff {
	path: string;
	hunks: readonly DiffHunk[];
	stops: DiffStop[];
	stats: DiffStopStats;
}

export interface DiffSessionState {
	mode: DiffSessionMode;
	baseline: DiffSessionBaseline | null;
	diff: DiffSessionDiff | null;
}

type Listener = (state: DiffSessionState) => void;

export class DiffSession {
	private state: DiffSessionState = { mode: "live", baseline: null, diff: null };
	private listeners = new Set<Listener>();

	getState(): DiffSessionState {
		return this.state;
	}

	/** 进入「版本对比」：临时把某个历史版本当作基线。 */
	compareVersion(path: string, content: string, label: string, ref?: string): void {
		this.set({ mode: "version", baseline: { path, content, label, ref }, diff: null });
	}

	/** 记录当前生效的共享 diff 结果（由总览条重算时写入）。 */
	setDiff(diff: DiffSessionDiff): void {
		this.set({ ...this.state, diff });
	}

	/** 退出对比，回到「上一个已保存版本」的 live 口径。 */
	reset(): void {
		if (this.state.mode === "live" && !this.state.baseline && !this.state.diff) return;
		this.set({ mode: "live", baseline: null, diff: null });
	}

	/** 取某个路径当前生效的临时对比基线；路径不一致返回 null。 */
	baselineFor(path: string): DiffSessionBaseline | null {
		const b = this.state.baseline;
		return b && b.path === path ? b : null;
	}

	/** 取某个路径当前生效的共享 diff 结果；路径不一致返回 null。 */
	diffFor(path: string): DiffSessionDiff | null {
		const d = this.state.diff;
		return d && d.path === path ? d : null;
	}

	subscribe(fn: Listener): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	private set(next: DiffSessionState): void {
		this.state = next;
		for (const fn of this.listeners) {
			try {
				fn(this.state);
			} catch {
				/* 单个订阅方异常不影响其余 */
			}
		}
	}
}

/** 进程内共享实例：总览条与历史面板共同读写这一份。 */
export const sharedDiffSession = new DiffSession();