import { App, Notice, PluginManifest } from "obsidian";
import { swallow } from './swallow'

export type DuplicateTaskStatus = "pending" | "done" | "ignored";
export type DuplicateTaskSource = "paste" | "input" | "cross" | "index";
export type DuplicateTaskKind = "exact" | "similar";

/**
 * 一条"重复标题待处理任务"记录。
 * 用户在粘贴/输入已收录标题、或新产生跨文档重复时，自动落一条待办，
 * 之后可在任务列表里标记完成/忽略，用于追踪清理进度。
 */
export interface DuplicateTask {
    /** 唯一 id */
    id: string;
    /** 核心标题（去重键：同一 coreTitle 只保留一条任务，不重复记录） */
    coreTitle: string;
    /** 原始标题文本（用于展示） */
    original: string;
    /** 命中的当前文件路径 */
    filePath: string;
    /** 库内另一个位置的文件路径（跳转目标） */
    otherFilePath?: string;
    /** 跳转目标所在行（标题行，0 基） */
    otherLine?: number;
    /** 状态：待处理 / 已完成 / 已忽略 */
    status: DuplicateTaskStatus;
    /** 触发来源 */
    source: DuplicateTaskSource;
    /** 重复类型 */
    kind: DuplicateTaskKind;
    /** 首次记录时间 */
    createdAt: number;
    /** 最近一次命中时间 */
    updatedAt: number;
    /** 完成/忽略时间 */
    resolvedAt?: number;
    /** 累计命中次数（同一标题再次出现时 +1，不新增任务） */
    hitCount: number;
    /** 用户备注（可选，便于记录为何忽略/标记完成） */
    note?: string;
}

const TASK_FILE_NAME = "duplicate-tasks.json";

/**
 * 待处理任务管理器。
 * 持久化到插件目录下的 duplicate-tasks.json（独立于 data.json 与索引缓存，
 * 避免与设置/缓存互相覆盖）。写盘采用 800ms 防抖，卸载时 flush。
 */
export class TaskManager {
    private tasks: DuplicateTask[] = [];
    private readonly filePath: string;
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(
        private app: App,
        manifest: PluginManifest
    ) {
        const dir = `${manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`}/cache/outline`;
        this.filePath = `${dir}/${TASK_FILE_NAME}`;
    }

    async load(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            if (await adapter.exists(this.filePath)) {
                const raw = await adapter.read(this.filePath);
                const data = JSON.parse(raw);
                const list = Array.isArray(data) ? data : data?.tasks;
                if (Array.isArray(list)) {
                    const now = Date.now();
                    this.tasks = list
                        .filter(
                            (t): t is DuplicateTask =>
                                t &&
                                typeof t === "object" &&
                                typeof (t as DuplicateTask).coreTitle === "string"
                        )
                        // M11 修复：旧版任务的 JSON 可能缺少 updatedAt / createdAt /
                        // hitCount 字段（这些字段是后续版本新增的）。若不补默认值，
                        // 缺 updatedAt 的任务会被 `updatedAt >= cutoff` 过滤掉（永远不可见），
                        // 排序与聚类也会得到 NaN。这里在加载时统一归一化。
                        .map((t) => ({
                            ...t,
                            createdAt: t.createdAt ?? now,
                            updatedAt: t.updatedAt ?? t.createdAt ?? now,
                            hitCount: t.hitCount ?? 0,
                        }));
                }
            }
        } catch (e) {
            console.error("[TaskManager] 加载待处理任务失败:", e);
            // 任务日志是用户可见数据：解析失败时明确提示，避免"待办凭空消失"而无从察觉
            try {
                new Notice(
                    "⚠️ 待处理任务数据读取失败（文件可能已损坏）。原文件未被改动，可手动检查插件目录下 duplicate-tasks.json。",
                    10000
                );
            } catch (e) {
              /* Notice 不可用时忽略 */
              swallow('task-manager:silent', e)
            }
        }
    }

    /**
     * 添加或更新任务。以 coreTitle 为去重键：
     * - 已存在待处理任务 → 只更新命中信息与计数，不重复新增；
     * - 已存在已完成任务 → 自动重新打开为待处理（问题再次出现），仍不新增；
     * - 已存在已忽略任务 → 不再记录（尊重用户忽略意图）。
     * @returns true 表示本次是新建任务
     */
    addOrUpdate(input: {
        coreTitle: string;
        original: string;
        filePath: string;
        otherFilePath?: string;
        otherLine?: number;
        source: DuplicateTaskSource;
        kind: DuplicateTaskKind;
    }): boolean {
        const now = Date.now();
        const existing = this.tasks.find((t) => t.coreTitle === input.coreTitle);
        if (existing) {
            if (existing.status === "ignored") return false;
            existing.hitCount++;
            existing.updatedAt = now;
            existing.filePath = input.filePath;
            if (input.otherFilePath) existing.otherFilePath = input.otherFilePath;
            if (input.otherLine !== undefined) existing.otherLine = input.otherLine;
            existing.source = input.source;
            existing.kind = input.kind;
            if (existing.status === "done") {
                existing.status = "pending";
                existing.resolvedAt = undefined;
            }
            this.scheduleSave();
            this.emitChange();
            return false;
        }

        const task: DuplicateTask = {
            id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            coreTitle: input.coreTitle,
            original: input.original,
            filePath: input.filePath,
            otherFilePath: input.otherFilePath,
            otherLine: input.otherLine,
            status: "pending",
            source: input.source,
            kind: input.kind,
            createdAt: now,
            updatedAt: now,
            hitCount: 1,
        };
        this.tasks.unshift(task);
        this.scheduleSave();
        this.emitChange();
        return true;
    }

    markDone(id: string): void {
        const t = this.tasks.find((x) => x.id === id);
        if (!t || t.status === "done") return;
        t.status = "done";
        t.resolvedAt = Date.now();
        this.scheduleSave();
        this.emitChange();
    }

    markIgnored(id: string): void {
        const t = this.tasks.find((x) => x.id === id);
        if (!t || t.status === "ignored") return;
        t.status = "ignored";
        t.resolvedAt = Date.now();
        this.scheduleSave();
        this.emitChange();
    }

    markPending(id: string): void {
        const t = this.tasks.find((x) => x.id === id);
        if (!t || t.status === "pending") return;
        t.status = "pending";
        t.resolvedAt = undefined;
        this.scheduleSave();
        this.emitChange();
    }

    removeTask(id: string): void {
        const before = this.tasks.length;
        this.tasks = this.tasks.filter((x) => x.id !== id);
        if (this.tasks.length !== before) {
            this.scheduleSave();
            this.emitChange();
        }
    }

    clearDone(): number {
        const before = this.tasks.length;
        this.tasks = this.tasks.filter((x) => x.status !== "done");
        const removed = before - this.tasks.length;
        if (removed > 0) {
            this.scheduleSave();
            this.emitChange();
        }
        return removed;
    }

    clearAll(): number {
        const n = this.tasks.length;
        if (n > 0) {
            this.tasks = [];
            this.scheduleSave();
            this.emitChange();
        }
        return n;
    }

    /** 设置某任务备注（用于记录忽略/完成原因） */
    setNote(id: string, note: string): void {
        const t = this.tasks.find((x) => x.id === id);
        if (!t) return;
        const trimmed = note.trim();
        if (trimmed) t.note = trimmed;
        else delete t.note;
        this.scheduleSave();
        this.emitChange();
    }

    /**
     * 按核心标题关闭任务（标记完成）。供"合并/删除源后自动收口"联动使用：
     * 返回是否有关闭动作发生。
     */
    autoResolveByCore(coreTitle: string): boolean {
        const t = this.tasks.find((x) => x.coreTitle === coreTitle && x.status === "pending");
        if (!t) return false;
        t.status = "done";
        t.resolvedAt = Date.now();
        this.scheduleSave();
        this.emitChange();
        return true;
    }

    getTasks(): DuplicateTask[] {
        return [...this.tasks];
    }

    getPendingCount(): number {
        let n = 0;
        for (const t of this.tasks) {
            if (t.status === "pending") n++;
        }
        return n;
    }

    getStats(): { pending: number; done: number; ignored: number; total: number } {
        let pending = 0;
        let done = 0;
        let ignored = 0;
        for (const t of this.tasks) {
            if (t.status === "pending") pending++;
            else if (t.status === "done") done++;
            else ignored++;
        }
        return { pending, done, ignored, total: this.tasks.length };
    }

    onDidChange(cb: () => void): void {
        this.listeners.add(cb);
    }

    offDidChange(cb: () => void): void {
        this.listeners.delete(cb);
    }

    private emitChange(): void {
        for (const cb of this.listeners) cb();
    }

    private scheduleSave(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.saveNow();
        }, 800);
    }

    async saveNow(): Promise<void> {
        if (this.saveTimer !== null) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        const adapter = this.app.vault.adapter;
        const dir = this.filePath.split("/").slice(0, -1).join("/");
        const tmpPath = `${this.filePath}.tmp`;
        try {
            if (!(await adapter.exists(dir))) {
                await adapter.mkdir(dir);
            }
            // 原子写：先写临时文件再 rename（与 CacheManager 一致）。
            // 直接写目标文件时，若写盘被中断（崩溃/强制退出/同步冲突）会留下截断的 JSON，
            // 导致下次启动解析失败、全部待办任务丢失。
            await adapter.write(
                tmpPath,
                JSON.stringify({ version: 1, tasks: this.tasks }, null, 2)
            );
            if (await adapter.exists(this.filePath)) {
                await adapter.remove(this.filePath);
            }
            await adapter.rename(tmpPath, this.filePath);
        } catch (e) {
            console.error("[TaskManager] 保存待处理任务失败:", e);
            // 清理可能残留的临时文件，避免下次启动读到半成品
            try {
                if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('task-manager:silent', e)
            }
        }
    }
}
