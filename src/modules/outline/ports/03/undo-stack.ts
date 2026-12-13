/**
 * 全局撤销栈的纯逻辑层（3.0 序 7，2026-11-17）。
 *
 * 定位：不重造任何写逻辑，只做「最近 N 次写操作」的统一指针 + 统一撤销入口。
 * 四类写操作（合并 / 忽略 / 批量替换 / 收藏）各自把撤销动作以闭包塞进来，
 * 栈只负责记顺序、限时裁剪、成功后出栈、失败保留可重试。
 *
 * 为什么是「包装」不是「统一快照」：
 * - 合并已有 `undoLastMerge`（mtime 校验 + 二次确认 + `.hdd-bak` 恢复），重造必然丢这些护栏；
 * - 跨文件替换已有 modal 内 `backups`；忽略/收藏是 store 的 add/remove（可逆元数据）。
 * 统一成"整文件快照"既要全库读盘、又会把四类语义抹平，风险远大于收益。
 *
 * 硬约束（写法即验收）：
 * 1. 零 Obsidian 依赖，可单测；
 * 2. `undoLast` 只在 run() 返回 true 时才出栈——撤销失败必须保留，让用户能重试；
 * 3. 空栈 / 未知 id → 明确返回 "empty"，绝不静默；
 * 4. 栈顶 = 最近一次操作；`undoKind` 只撤指定类型里最近的一条；
 * 5. 超过 limit 时从最旧端裁剪，栈内永远是最新的 N 条。
 */

export type UndoKind = "merge" | "ignore" | "replace" | "bookmark";

export interface UndoEntry {
    /** 唯一 id（栈内自增，用于精确撤销与去重） */
    id: number;
    kind: UndoKind;
    /** 给人看的动作名，用于 toast / 命令提示，如「合并《A》」 */
    label: string;
    /** 入栈时间戳 */
    at: number;
    /** 撤销动作：返回 true 表示成功（才会出栈）；抛错按失败处理 */
    run: () => boolean | Promise<boolean>;
}

export interface UndoResult {
    ok: boolean;
    reason: "done" | "empty" | "failed";
    entry?: UndoEntry;
}

let seq = 0;

/** 简易有界撤销栈。实例由插件持有；本类本身不碰 Obsidian、不读写文件。 */
export class UndoStack {
    private entries: UndoEntry[] = [];
    private nextId = ++seq;

    constructor(private readonly limit: number = 10) {
        if (!Number.isInteger(limit) || limit < 1) throw new Error("UndoStack limit must be >= 1");
    }

    /** 记一次可撤销的操作。返回刚入栈的条目（调用方可拿 id 做 toast）。 */
    push(input: Omit<UndoEntry, "id" | "at"> & { at?: number }): UndoEntry {
        const entry: UndoEntry = {
            ...input,
            id: this.nextId++,
            at: input.at ?? Date.now(),
        };
        this.entries.push(entry);
        while (this.entries.length > this.limit) this.entries.shift();
        return entry;
    }

    /** 最近的条目（只读视图），空栈返回 null */
    peek(): UndoEntry | null {
        return this.entries.length > 0 ? this.entries[this.entries.length - 1] : null;
    }

    /** 当前栈快照（最旧 → 最新），用于「撤销历史」展示 */
    list(): ReadonlyArray<UndoEntry> {
        return this.entries.slice();
    }

    get size(): number {
        return this.entries.length;
    }

    /** 撤销最近一次；成功才出栈，失败/空栈都有明确结果 */
    async undoLast(): Promise<UndoResult> {
        const top = this.peek();
        if (!top) return { ok: false, reason: "empty" };
        return this.runEntry(top);
    }

    /** 撤销指定类型里最近的一条（不影响其它类型的条目） */
    async undoKind(kind: UndoKind): Promise<UndoResult> {
        for (let i = this.entries.length - 1; i >= 0; i--) {
            if (this.entries[i].kind !== kind) continue;
            return this.runEntry(this.entries[i]);
        }
        return { ok: false, reason: "empty" };
    }

    /** 按 id 精确撤销（toast 里的「撤销」按钮用，防期间又有新操作顶掉栈顶） */
    async undoById(id: number): Promise<UndoResult> {
        const idx = this.entries.findIndex((e) => e.id === id);
        if (idx < 0) return { ok: false, reason: "empty" };
        return this.runEntry(this.entries[idx]);
    }

    /** 外部已用别的入口撤销掉了该操作 → 从栈里摘掉，避免陈旧条目留在栈里 */
    forget(id: number): boolean {
        const idx = this.entries.findIndex((e) => e.id === id);
        if (idx < 0) return false;
        this.entries.splice(idx, 1);
        return true;
    }

    clear(): void {
        this.entries.length = 0;
    }

    private async runEntry(entry: UndoEntry): Promise<UndoResult> {
        let ok = false;
        try {
            ok = await entry.run();
        } catch (e) {
            console.error("[UndoStack] 撤销动作抛错:", e);
            ok = false;
        }
        if (!ok) return { ok: false, reason: "failed", entry };
        // 只移除这一个：期间若 push 了新条目，不能连它一起带走
        const idx = this.entries.findIndex((e) => e.id === entry.id);
        if (idx >= 0) this.entries.splice(idx, 1);
        return { ok: true, reason: "done", entry };
    }
}
