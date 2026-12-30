import { App, Notice, TFile, PluginManifest } from "obsidian";
import {
    countChineseChars,
    countEnglishWords,
    normalizeProgress,
    normalizeReadState,
} from "./utils";
import type { ReadState } from "./utils";
import { serializeBackup, type BackupEntry } from "./backup-md";
import { swallow } from './swallow'

/**
 * 大纲收藏（Heading Bookmarks）数据层。
 *
 * 设计要点（2026-09-07 方案评审结论）：
 * 1. **独立文件** heading-bookmarks.json —— 不塞进 data.json。
 *    历史教训：workshopHistory 曾因与 analytics 共用数据被竞态覆盖而丢失。
 * 2. **原子写** —— tmp + rename，直接写目标文件时崩溃会留下截断 JSON，导致收藏全丢。
 * 3. **LWW 逐节点合并** —— bookmarks.json 会被 Obsidian Sync 同步，多端同时改动时
 *    按节点 id 做 last-write-wins 合并，而不是整文件覆盖（否则一端收藏全丢）。
 * 4. **软锚点 + 可选硬锚点** —— 主键是永久 UUID；定位靠 filePath/coreTitle/祖先链/
 *    正文指纹/行号容差 的加权解析（P3 实现 resolve），硬锚点（写入 %%hd-bm:<id>%%）
 *    为可选增强，默认关闭。
 */

export const BOOKMARK_FORMAT_VERSION = 1;
const BOOKMARK_FILE_NAME = "heading-bookmarks.json";

/** 书签状态：正常 / 已重命名 / 已移动 / 歧义（多候选，需人工选）/ 失效 */
export type BookmarkStatus = "ok" | "renamed" | "moved" | "ambiguous" | "lost";

/** 备注在面板中的展示密度（P1 面板使用） */
export type BookmarkNoteDisplay = "hidden" | "icon" | "first-line" | "full";

export interface HeadingBookmark {
    id: string;
    type: "bookmark";

    // ===== 定位（软锚点，全部只是"提示"，没有一个是真理）=====
    filePath: string;
    /** 当前显示名，会跟随重命名更新 */
    title: string;
    /** 收藏时的原名快照，永不改（失效时还能告诉用户"你当时收藏的是这个"） */
    originalTitle: string;
    /** 归一后的键，用于快速命中 */
    coreTitle: string;
    level: number;
    /** 近似行号，仅作兜底与容差匹配 */
    line: number;
    /** 祖先标题链（自外向内），抗"整段搬家" */
    ancestorTitles: string[];
    /** 正文指纹（子标题 + 正文前段），抗"重命名" */
    contentFingerprint: string;
    /** 同文件同 coreTitle 的第几次出现（从 0 起），解决重复标题歧义 */
    occurrence: number;

    // ===== 元数据 =====
    /** 自定义显示名/简称：只影响显示与搜索，**绝不参与定位** */
    displayName?: string;
    note: string;
    createdAt: number;
    updatedAt: number;
    wordCount: number;
    /** 最近一次解析时算出的"当前字数"。用于展示与收藏时的差值（P4 字数变化） */
    wordCountNow?: number;
    /** 当前「自身正文」字数（不含子章节）。用于「章节过长」标红——与健康报告 too-long 同一口径 */
    ownCountNow?: number;
    /** 字数计算时间：用于懒更新（P1 面板按需重算） */
    wordCountAt: number;
    status: BookmarkStatus;
    lastResolvedAt: number;

    // ===== 阅读状态（v2.0.61）=====
    /**
     * ⚠️ 与上面的 `status`（**重锚定状态**：收藏还能否定位到）**完全无关**，
     * 这个才是"读到哪了"。命名上绝不复用 status，否则语义打架。
     * 全部可选：老数据没有这些字段时按"未读"处理，**不要为此升 BOOKMARK_FORMAT_VERSION**
     * （升版本会让 parseData 判定格式不符 → salvageCorrupted → 收藏被清空）。
     */
    readState?: ReadState;
    /** 阅读进度 0~100（可选） */
    progress?: number;
    /** 标记为已读的时间戳 */
    readAt?: number;
}

export interface BookmarkGroup {
    id: string;
    type: "group";
    title: string;
    children: BookmarkNode[];
    collapsed: boolean;
    createdAt: number;
    updatedAt: number;
}

export type BookmarkNode = HeadingBookmark | BookmarkGroup;

export interface BookmarkData {
    version: number;
    root: BookmarkGroup;
    /** 墓碑：id -> 删除时间。用于多端同步时区分"删除"与"另一端新增" */
    deletedIds?: Record<string, number>;
}

/** 新增书签所需的最小信息，由调用方（main.ts）从 HeadingIndex 组装 */
export interface BookmarkSpec {
    filePath: string;
    title: string;
    coreTitle: string;
    level: number;
    line: number;
    ancestorTitles: string[];
    contentFingerprint: string;
    occurrence: number;
    wordCount: number;
}

/** 备份回导条目：软锚点 + 分组路径 + 可选元数据（来自高亮块 App 的喜欢与大纲 JSON 或 snapshot.json） */
export interface BookmarkImportEntry extends BookmarkSpec {
    /** 备份里的原 id；合并导入时若与现有 id 冲突会自动换新 id，覆盖恢复时优先保留 */
    id?: string;
    groupPath: string[];
    displayName?: string;
    note?: string;
    readState?: ReadState;
    progress?: number;
    createdAt?: number;
    /** 备份时间仅作参考；实际落盘 updatedAt 取导入时刻，避免被旧墓碑或旧同步副本压掉 */
    updatedAt?: number;
}

export interface ImportBookmarksResult {
    added: number;
    updated: number;
    skipped: number;
    groupsCreated: number;
    removed: number;
}

export type AddBookmarkResult =
    | { ok: true; bookmark: HeadingBookmark }
    | { ok: false; reason: "duplicate" | "not-found"; existing?: HeadingBookmark };

/** 标题的最小结构（避免本文件反向依赖 heading-index 的具体实现） */
export interface HeadingLite {
    level: number;
    original: string;
    coreTitle: string;
    position: { startLine: number };
}

/** 供 main.ts 计算祖先链 / occurrence 用的列表项 */
export function isGroup(node: BookmarkNode): node is BookmarkGroup {
    return node.type === "group";
}

export function isBookmark(node: BookmarkNode): node is HeadingBookmark {
    return node.type === "bookmark";
}

/** djb2 指纹（32 位无符号，16 进制） */
export function djb2(input: string): string {
    let h = 5381;
    for (let i = 0; i < input.length; i++) {
        h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
    }
    return h.toString(16);
}

/**
 * 生成正文指纹。
 *
 * 刻意**不**用"标题下整段正文"——改一个字就失效。只用：
 * ① 直接子标题名拼接（结构指纹）② 正文前 200 字。
 * 这样"重命名标题"扛得住，"改正文后半段"也扛得住。
 */
export function buildContentFingerprint(subHeadings: string[], bodyHead: string): string {
    const norm = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);
    return djb2(`${norm(subHeadings.join("|"))}\x00${norm(bodyHead)}`);
}

/**
 * 计算祖先标题链（自外向内，不含自身）。
 * 从目标标题向前回溯，收集层级严格递减的标题。
 */
export function buildAncestorChain(headings: HeadingLite[], startLine: number): string[] {
    const sorted = [...headings].sort((a, b) => a.position.startLine - b.position.startLine);
    let idx = -1;
    for (let i = 0; i < sorted.length; i++) {
        if (sorted[i].position.startLine === startLine) { idx = i; break; }
    }
    if (idx < 0) return [];

    const chain: string[] = [];
    let expectLevel = sorted[idx].level - 1;
    for (let i = idx - 1; i >= 0 && expectLevel >= 1; i--) {
        if (sorted[i].level === expectLevel) {
            chain.unshift(sorted[i].original);
            expectLevel--;
        }
    }
    return chain;
}

/** 同文件内同 coreTitle 的出现序号（0 起） */
export function computeOccurrence(headings: HeadingLite[], coreTitle: string, startLine: number): number {
    let n = 0;
    for (const h of headings) {
        if (h.coreTitle === coreTitle && h.position.startLine < startLine) n++;
    }
    return n;
}

export class BookmarkStore {
    private readonly filePath: string;
    private data: BookmarkData;
    /** 最近一次写入/读取到的磁盘快照，用于检测外部（Sync）改动 */
    private lastSerialized = "";
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    /** 写盘串行链：所有 saveNow 依次排队，避免并发 delete/rename 互相踩踏（P0-5） */
    private saveChain: Promise<void> | null = null;
    /** 墓碑数量上限（超过才按顺序裁剪，见 purgeTombstones） */
    private static readonly MAX_TOMBSTONES = 5000;
    private readonly listeners = new Set<() => void>();

    /** 仓库级 md 备份配置（由 main.ts 从设置同步，默认开、仓库根 `大纲收藏备份.md`） */
    private backupEnabled = true;
    private backupPath = "大纲收藏备份.md";
    private backupTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * filePath -> 该文件的收藏条目（惰性构建，收藏变更时失效）。
     *
     * 为什么需要：编辑器装饰在 `docChanged` 时**每次重建**，若继续用
     * `listAllBookmarks().filter(b => b.filePath === path)`，就是"每敲一个字符
     * 深度优先遍历整棵收藏树 + 分配一个全量数组"。收藏上千条时这是纯浪费。
     * 这里缓存按文件的分组，查询降为 O(1)，只在收藏真正变化时重建。
     */
    private fileIndex: Map<string, HeadingBookmark[]> | null = null;

    constructor(
        private app: App,
        manifest: PluginManifest
    ) {
        const dir = `${manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`}/cache/outline`;
        this.filePath = `${dir}/${BOOKMARK_FILE_NAME}`;
        this.data = createEmptyData();
    }

    // ===== 生命周期 =====

    async load(): Promise<void> {
        try {
            const exists = await this.app.vault.adapter.exists(this.filePath);
            if (!exists) {
                this.data = createEmptyData();
                this.lastSerialized = "";
                return;
            }
            const raw = await this.app.vault.adapter.read(this.filePath);
            // parseData 内部对"损坏"会静默回退空数据（绝不抛错，避免启动失败），
            // 但那样会无声吞掉用户收藏。这里用一次纯 JSON.parse 预检：
            // 只要原文不是「结构合法的收藏文件」，就视为损坏——抢救副本 + 弹提示，
            // 否则才交给 parseData 做逐节点容错解析（sanitize）。
            try {
                const probe = JSON.parse(raw);
                if (!probe || !probe.root || probe.root.type !== "group") {
                    throw new Error("收藏文件结构不合法");
                }
                this.data = parseData(raw);
            } catch (corruptErr) {
                await this.salvageCorrupted(raw);
                new Notice(
                    "⚠️ 收藏数据文件已损坏，已回退到空收藏夹；原文件已另存为 .corrupted-*.json（在插件目录内），可手动找回。",
                    12000
                );
                console.error("[BookmarkStore] 收藏数据文件损坏，已抢救副本:", corruptErr);
                this.data = createEmptyData();
                this.lastSerialized = "";
                return;
            }
            // 记录磁盘原文而非重新序列化：只要写出来比对的就是"我们写进去的那份字节"，
            // 格式口径不一致（缩进/紧凑）不会被误判成外部改动。
            this.lastSerialized = raw;
            // 启动时若已有收藏，确保备份 md 存在（核心文件此前可能从未触发过保存）
            if (this.backupEnabled && this.countAll() > 0) this.scheduleBackup();
        } catch (e) {
            console.error("[BookmarkStore] 加载收藏失败，使用空收藏夹:", e);
            this.data = createEmptyData();
            this.lastSerialized = "";
        }
    }

    /** 由 main.ts 在设置加载/变更时调用：同步备份开关与路径 */
    syncBackupConfig(enabled: boolean, path: string): void {
        this.backupEnabled = enabled;
        this.backupPath = path.trim() || "大纲收藏备份.md";
        if (this.backupEnabled && this.countAll() > 0) this.scheduleBackup();
    }

    /**
     * 防抖写仓库级 md 备份（与 persist 解耦：即使备份写失败也不影响核心数据落盘）。
     * 默认 1s 合并连续变更；备份文件内容无变化则跳过写盘。
     */
    scheduleBackup(): void {
        if (!this.backupEnabled || !this.backupPath) return;
        if (this.backupTimer !== null) clearTimeout(this.backupTimer);
        this.backupTimer = setTimeout(() => {
            this.backupTimer = null;
            void this.writeBackup();
        }, 1000);
    }

    /** 把当前收藏树拍平成备份条目（file + heading + 分组路径） */
    private buildBackupEntries(): BackupEntry[] {
        const out: BackupEntry[] = [];
        const stripMd = (p: string) => p.replace(/\.md$/i, "");
        const walk = (nodes: BookmarkNode[], path: string[]): void => {
            for (const n of nodes) {
                if (isBookmark(n)) {
                    out.push({ filePath: stripMd(n.filePath), heading: n.title, groupPath: path });
                } else if (isGroup(n)) {
                    walk(n.children, [...path, n.title]);
                }
            }
        };
        walk(this.data.root.children, []);
        return out;
    }

    private async writeBackup(): Promise<void> {
        try {
            const md = serializeBackup(this.buildBackupEntries());
            const adapter = this.app.vault.adapter;
            const exists = await adapter.exists(this.backupPath);
            if (exists) {
                const cur = await adapter.read(this.backupPath);
                if (cur === md) return; // 无变化不写
            }
            await adapter.write(this.backupPath, md);
        } catch (e) {
            console.error("[BookmarkStore] 写入收藏备份失败（不影响核心数据）:", e);
        }
    }

    /** 数据文件损坏时，把原文抢救到 .corrupted-<时间戳>.json，避免覆盖后永久丢失 */
    private async salvageCorrupted(raw: string): Promise<void> {
        try {
            const ts = new Date().toISOString().replace(/[:.]/g, "-");
            const salvagePath = `${this.filePath}.corrupted-${ts}.json`;
            if (await this.app.vault.adapter.exists(salvagePath)) return;
            await this.app.vault.adapter.write(salvagePath, raw);
        } catch (e) {
            console.error("[BookmarkStore] 抢救损坏收藏文件副本失败:", e);
        }
    }

    /** 防抖保存（P0 命令/菜单触发的写入量很小，600ms 足够合并连续操作） */
    scheduleSave(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.saveNow();
        }, 600);
    }

    /**
     * 立即落盘。
     *
     * P0-5 修复：两个 saveNow 若并发执行，旧实现存在"收藏文件整体消失"的竞态——
     * 两者共用同一个固定 tmp 名，后者的 `remove(正式文件)` 会把前者刚落盘的唯一副本删掉，
     * 后者的 rename 随即失败，磁盘上再无数据文件，下次 load() 判空 → 全量收藏丢失。
     * 这里用一条 Promise 串行链把所有写入排队，杜绝交错。
     */
    async saveNow(): Promise<void> {
        const prev = this.saveChain;
        const current = (async () => {
            if (prev) {
                try { await prev; } catch (e) {
                  /* 前一次失败不阻断本次 */
                  swallow('bookmark-store:silent', e)
                }
            }
            await this.persist();
        })();
        this.saveChain = current;
        try {
            await current;
        } finally {
            if (this.saveChain === current) this.saveChain = null;
        }
    }

    /** 真正的一次写盘（始终被 saveNow 串行化调用） */
    private async persist(): Promise<void> {
        if (this.saveTimer !== null) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        const adapter = this.app.vault.adapter;
        const dir = this.filePath.split("/").slice(0, -1).join("/");
        // tmp 名带时间戳 + 随机后缀：并发写入或上次遗留都不会互相踩踏
        const tmpPath = `${this.filePath}.${Date.now().toString(36)}${Math.random()
            .toString(36)
            .slice(2, 8)}.tmp`;
        const bakPath = `${this.filePath}.bak`;
        try {
            // 写前先读盘：若磁盘内容已被另一端（Sync）改动，按 id 做 LWW 合并，
            // 避免整文件覆盖导致另一端的收藏丢失。
            const diskRaw = (await adapter.exists(this.filePath))
                ? await adapter.read(this.filePath)
                : null;
            if (diskRaw !== null && diskRaw !== this.lastSerialized) {
                this.data = mergeData(this.data, parseData(diskRaw));
                // Sync 合并可能新增条目或改动 filePath，按文件索引一并失效
                this.fileIndex = null;
            }

            this.purgeTombstones();
            const payload = JSON.stringify(this.data, null, 2);

            if (!(await adapter.exists(dir))) {
                await adapter.mkdir(dir);
            }
            await adapter.write(tmpPath, payload);

            // 先让位：把当前正式文件挪成 .bak，而不是直接 remove。
            // 旧实现的 remove → rename 之间存在"磁盘上没有任何副本"的窗口，
            // 此刻崩溃/断电即全量丢失；让位后任意时刻都至少有一份可读副本。
            let movedAside = false;
            if (await adapter.exists(this.filePath)) {
                if (await adapter.exists(bakPath)) {
                    try { await adapter.remove(bakPath); } catch (e) {
                      /* 忽略旧备份清理失败 */
                      swallow('bookmark-store:silent', e)
                    }
                }
                await adapter.rename(this.filePath, bakPath);
                movedAside = true;
            }
            try {
                await adapter.rename(tmpPath, this.filePath);
            } catch (e) {
                // 落盘失败必须立刻还原让位出来的原文件，绝不能留下"没有数据文件"的状态
                if (movedAside) {
                    try { await adapter.rename(bakPath, this.filePath); } catch (e) {
                      /* 尽力而为 */
                      swallow('bookmark-store:silent', e)
                    }
                }
                throw e;
            }

            // 成功后再清理让位副本
            try {
                if (await adapter.exists(bakPath)) await adapter.remove(bakPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('bookmark-store:silent', e)
            }

            // P1 修复：必须与 payload 用同一种序列化格式。
            // 旧实现这里存的是紧凑 JSON，而 payload 是缩进 JSON，二者永不相等 →
            // 每次保存都误判"文件被外部改动"，白白跑一次全量 mergeData 并失效文件索引。
            this.lastSerialized = payload;

            // 核心数据落盘成功后，顺手（防抖）刷新仓库级 md 备份
            this.scheduleBackup();
        } catch (e) {
            console.error("[BookmarkStore] 保存收藏失败:", e);
            try {
                if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('bookmark-store:silent', e)
            }
        }
    }

    /**
     * 墓碑清理。
     *
     * P1 修复：原先按"保留 90 天"删除墓碑 —— 但墓碑的作用是防止**已删除的收藏被另一台设备
     * （或旧备份）同步回来后复活**。按时间清理意味着：离线超过 90 天的设备重新联网时，
     * 它那份含旧条目的数据会被当成"新增"合并进库，用户以为早就删掉的收藏集体复活。
     *
     * 改为**不按时间清理，只在数量超过上限时裁掉最旧的一批**，把"正确性"放在"文件体积"之前；
     * 上限取一个日常远达不到、但足以兜住无限膨胀的值。
     */
    private purgeTombstones(): void {
        const tombs = this.data.deletedIds;
        if (!tombs) return;
        const entries = Object.entries(tombs);
        if (entries.length <= BookmarkStore.MAX_TOMBSTONES) return;
        entries.sort((a, b) => a[1] - b[1]);
        const excess = entries.length - BookmarkStore.MAX_TOMBSTONES;
        for (let i = 0; i < excess; i++) {
            delete tombs[entries[i][0]];
        }
    }

    /** 订阅变更，返回取消订阅函数（视图关闭时必须调用，否则监听器会随面板反复开关而堆积） */
    onDidChange(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => { this.listeners.delete(fn); };
    }

    private notify(): void {
        // 收藏结构已变，按文件索引必须失效，否则编辑器装饰会用到旧分组
        this.fileIndex = null;
        for (const fn of this.listeners) {
            try { fn(); } catch (e) { console.error("[BookmarkStore] listener error:", e); }
        }
    }

    /**
     * 外部直接改了书签字段后调用（如 resolver 的重定位 / 重新链接）。
     * 这些路径不经过 addBookmark 等 CRUD，需要手动通知面板刷新。
     */
    notifyChange(): void {
        this.notify();
        this.scheduleSave();
    }

    // ===== 读取 =====

    getRoot(): BookmarkGroup {
        return this.data.root;
    }

    /** 深度优先遍历（树顺序）返回全部书签 */
    listAllBookmarks(): HeadingBookmark[] {
        const out: HeadingBookmark[] = [];
        const walk = (nodes: BookmarkNode[]) => {
            for (const n of nodes) {
                if (isBookmark(n)) out.push(n);
                else walk(n.children);
            }
        };
        walk(this.data.root.children);
        return out;
    }

    /** 定位节点及其父容器与下标 */
    findNode(id: string): { node: BookmarkNode; parent: BookmarkGroup; index: number } | null {
        if (this.data.root.id === id) {
            return null; // root 不可操作
        }
        const search = (parent: BookmarkGroup): { node: BookmarkNode; parent: BookmarkGroup; index: number } | null => {
            for (let i = 0; i < parent.children.length; i++) {
                const child = parent.children[i];
                if (child.id === id) return { node: child, parent, index: i };
                if (isGroup(child)) {
                    const r = search(child);
                    if (r) return r;
                }
            }
            return null;
        };
        return search(this.data.root);
    }

    findBookmark(id: string): HeadingBookmark | null {
        const r = this.findNode(id);
        return r && isBookmark(r.node) ? r.node : null;
    }

    /** 精确锚点查重：同文件 + 同 coreTitle + 同 occurrence */
    findByAnchor(filePath: string, coreTitle: string, occurrence: number): HeadingBookmark | null {
        return (
            this.listAllBookmarks().find(
                (b) => b.filePath === filePath && b.coreTitle === coreTitle && b.occurrence === occurrence
            ) ?? null
        );
    }

    findByCoreTitle(coreTitle: string): HeadingBookmark[] {
        return this.listAllBookmarks().filter((b) => b.coreTitle === coreTitle);
    }

    /**
     * 按"同文件 + 同 coreTitle + 行号容差"查找。
     * 用于判断"当前光标处是否已收藏"——容差能覆盖轻微的行号漂移（往前面插入几行后仍认得出）。
     */
    findByLocation(filePath: string, coreTitle: string, line: number, tolerance = 5): HeadingBookmark | null {
        const cands = this.listAllBookmarks().filter(
            (b) => b.filePath === filePath && b.coreTitle === coreTitle
        );
        let best: HeadingBookmark | null = null;
        let bestDiff = Infinity;
        for (const b of cands) {
            const d = Math.abs(b.line - line);
            if (d <= tolerance && d < bestDiff) {
                bestDiff = d;
                best = b;
            }
        }
        return best;
    }

    /**
     * 按文件取收藏：O(1)（走惰性索引），不再每次 DFS 全库。
     * ⚠️ 返回的是**内部数组，只读**；需要改动或长期持有请用 findByFile（返回副本）。
     */
    getBookmarksOfFile(filePath: string): HeadingBookmark[] {
        return this.ensureFileIndex().get(filePath) ?? [];
    }

    /** 惰性构建"按文件"索引；任何收藏变更（notify）都会把它置空重建 */
    private ensureFileIndex(): Map<string, HeadingBookmark[]> {
        if (this.fileIndex) return this.fileIndex;
        const m = new Map<string, HeadingBookmark[]>();
        for (const bm of this.listAllBookmarks()) {
            let arr = m.get(bm.filePath);
            if (!arr) {
                arr = [];
                m.set(bm.filePath, arr);
            }
            arr.push(bm);
        }
        this.fileIndex = m;
        return m;
    }

    /** 按文件取收藏（返回副本，可安全改动/长期持有） */
    findByFile(filePath: string): HeadingBookmark[] {
        return this.getBookmarksOfFile(filePath).slice();
    }

    countAll(): number {
        return this.listAllBookmarks().length;
    }

    // ===== 写入 =====

    /**
     * 新增书签。命中同锚点（filePath + coreTitle + occurrence）时拒绝，
     * 由调用方提示"已收藏在 X"并给出跳转/移动入口。
     */
    addBookmark(spec: BookmarkSpec, parentId?: string): AddBookmarkResult {
        const existing = this.findByAnchor(spec.filePath, spec.coreTitle, spec.occurrence);
        if (existing) {
            return { ok: false, reason: "duplicate", existing };
        }
        const parent = parentId ? this.findNode(parentId) : null;
        if (parentId && (!parent || !isGroup(parent.node))) {
            return { ok: false, reason: "not-found" };
        }
        const now = Date.now();
        const bm: HeadingBookmark = {
            id: genId(),
            type: "bookmark",
            filePath: spec.filePath,
            title: spec.title,
            originalTitle: spec.title,
            coreTitle: spec.coreTitle,
            level: spec.level,
            line: spec.line,
            ancestorTitles: spec.ancestorTitles,
            contentFingerprint: spec.contentFingerprint,
            occurrence: spec.occurrence,
            note: "",
            createdAt: now,
            updatedAt: now,
            wordCount: spec.wordCount,
            wordCountAt: now,
            status: "ok",
            lastResolvedAt: now,
        };
        const target = parent ? (parent.node as BookmarkGroup) : this.data.root;
        target.children.push(bm);
        target.updatedAt = now;
        this.notify();
        this.scheduleSave();
        return { ok: true, bookmark: bm };
    }

    /**
     * 批量回导收藏（2026-12-27）：一次 notify / 一次落盘。
     *
     * - 合并模式（默认）：按「文件 + coreTitle + occurrence」判重；已存在的只在新备份时间不早于现记录时
     *   更新锚点与元数据（备注/别名/阅读状态/进度），不改动它当前所在分组；新条目按备份 groupPath 建/复用分组。
     * - 覆盖模式（replace=true）：先清空当前整棵收藏树并给旧 id 记墓碑，再按备份重建；空备份直接拒绝，防止误清空。
     * - 回导条目一律记为 ok 且 updatedAt=now：它们是刚在当前库里重新解析到的标题，不能被旧墓碑当成历史删除压掉。
     */
    importBookmarkEntries(
        entries: BookmarkImportEntry[],
        opts?: { replace?: boolean }
    ): ImportBookmarksResult {
        const list = Array.isArray(entries) ? entries : [];
        const result: ImportBookmarksResult = { added: 0, updated: 0, skipped: 0, groupsCreated: 0, removed: 0 };
        const replace = opts?.replace === true;
        if (replace && list.length === 0) return result;
        const now = Date.now();

        const anchorKey = (b: { filePath: string; coreTitle: string; occurrence: number }) =>
            `${b.filePath}\u0000${b.coreTitle}\u0000${b.occurrence}`;
        const existingByAnchor = new Map<string, HeadingBookmark>();
        const usedIds = new Set<string>();

        if (replace) {
            const collectIds = (nodes: BookmarkNode[]): string[] =>
                nodes.flatMap((n) => (isGroup(n) ? [n.id, ...collectIds(n.children)] : [n.id]));
            if (!this.data.deletedIds) this.data.deletedIds = {};
            for (const id of collectIds(this.data.root.children)) {
                this.data.deletedIds[id] = now;
                result.removed++;
            }
            this.data.root.children = [];
            this.data.root.updatedAt = now;
        } else {
            for (const b of this.listAllBookmarks()) {
                existingByAnchor.set(anchorKey(b), b);
                usedIds.add(b.id);
            }
        }

        // 与 ensureFolderPath 同语义，但内部静默建组：整批只 notify / 落盘一次
        const ensureGroup = (parts: string[]): BookmarkGroup => {
            let parent: BookmarkGroup = this.data.root;
            for (const rawTitle of parts ?? []) {
                const title = String(rawTitle ?? "").trim();
                if (!title) continue;
                let child = parent.children.find((c) => isGroup(c) && c.title === title) as BookmarkGroup | undefined;
                if (!child) {
                    const g: BookmarkGroup = {
                        id: genId(),
                        type: "group",
                        title,
                        children: [],
                        collapsed: false,
                        createdAt: now,
                        updatedAt: now,
                    };
                    parent.children.push(g);
                    parent.updatedAt = now;
                    child = g;
                    result.groupsCreated++;
                }
                parent = child;
            }
            return parent;
        };

        for (const e of list) {
            if (!e || !e.filePath || !e.coreTitle || !e.title) {
                result.skipped++;
                continue;
            }
            const occurrence = Number.isFinite(e.occurrence) ? Math.max(0, Math.round(e.occurrence)) : 0;
            const key = anchorKey({ filePath: e.filePath, coreTitle: e.coreTitle, occurrence });
            const ex = existingByAnchor.get(key);
            if (ex) {
                const incomingAt = Number.isFinite(e.updatedAt) && (e.updatedAt ?? 0) > 0 ? (e.updatedAt as number) : now;
                if (incomingAt < ex.updatedAt) {
                    result.skipped++;
                    continue;
                }
                let changed = false;
                if (e.title && ex.title !== e.title) { ex.title = e.title; changed = true; }
                if (e.line !== ex.line) { ex.line = e.line; changed = true; }
                if (JSON.stringify(e.ancestorTitles) !== JSON.stringify(ex.ancestorTitles)) {
                    ex.ancestorTitles = e.ancestorTitles.slice();
                    changed = true;
                }
                if (e.contentFingerprint && ex.contentFingerprint !== e.contentFingerprint) {
                    ex.contentFingerprint = e.contentFingerprint;
                    changed = true;
                }
                if (Number.isFinite(e.wordCount) && ex.wordCount !== e.wordCount) {
                    ex.wordCount = e.wordCount;
                    changed = true;
                }
                const displayName = (e.displayName ?? "").trim();
                if (displayName && ex.displayName !== displayName) {
                    ex.displayName = displayName;
                    changed = true;
                } else if (!displayName && ex.displayName) {
                    delete ex.displayName;
                    changed = true;
                }
                if (e.note !== undefined && ex.note !== e.note) { ex.note = e.note; changed = true; }
                if (e.readState !== undefined) {
                    const rs = normalizeReadState(e.readState);
                    if (rs && rs !== "unread") {
                        if (ex.readState !== rs) { ex.readState = rs; ex.readAt = now; changed = true; }
                    } else if (ex.readState) {
                        delete ex.readState;
                        delete ex.readAt;
                        changed = true;
                    }
                }
                if (e.progress !== undefined) {
                    const p = normalizeProgress(e.progress);
                    if (p === undefined) {
                        if (ex.progress !== undefined) { delete ex.progress; changed = true; }
                    } else if (ex.progress !== p) {
                        ex.progress = p;
                        changed = true;
                    }
                }
                if (changed) {
                    ex.status = "ok";
                    ex.lastResolvedAt = now;
                    ex.updatedAt = now;
                    result.updated++;
                } else {
                    result.skipped++;
                }
                continue;
            }

            const parent = ensureGroup(e.groupPath ?? []);
            const wantedId = (e.id ?? "").trim();
            const id = wantedId && !usedIds.has(wantedId) ? wantedId : genId();
            usedIds.add(id);
            if (this.data.deletedIds && this.data.deletedIds[id] !== undefined) {
                delete this.data.deletedIds[id];
            }
            const createdAt =
                Number.isFinite(e.createdAt) && (e.createdAt ?? 0) > 0 ? (e.createdAt as number) : now;
            const bm: HeadingBookmark = {
                id,
                type: "bookmark",
                filePath: e.filePath,
                title: e.title,
                originalTitle: e.title,
                coreTitle: e.coreTitle,
                level: e.level,
                line: e.line,
                ancestorTitles: e.ancestorTitles.slice(),
                contentFingerprint: e.contentFingerprint,
                occurrence,
                note: e.note ?? "",
                createdAt,
                updatedAt: now,
                wordCount: e.wordCount,
                wordCountAt: now,
                status: "ok",
                lastResolvedAt: now,
            };
            const dn = (e.displayName ?? "").trim();
            if (dn) bm.displayName = dn;
            const rs = normalizeReadState(e.readState);
            if (rs && rs !== "unread") {
                bm.readState = rs;
                bm.readAt = now;
            }
            const p = normalizeProgress(e.progress);
            if (p !== undefined) bm.progress = p;
            parent.children.push(bm);
            parent.updatedAt = now;
            existingByAnchor.set(key, bm);
            result.added++;
        }

        if (result.added || result.updated || result.removed) {
            this.notify();
            this.scheduleSave();
        }
        return result;
    }

    /** 删除节点（书签或文件夹，文件夹递归删除），并记录墓碑用于同步合并 */
    removeNode(id: string): boolean {
        const r = this.findNode(id);
        if (!r) return false;
        const collect = (n: BookmarkNode): string[] =>
            isGroup(n) ? [n.id, ...n.children.flatMap(collect)] : [n.id];
        const ids = collect(r.node);
        if (!this.data.deletedIds) this.data.deletedIds = {};
        const now = Date.now();
        for (const i of ids) this.data.deletedIds[i] = now;
        r.parent.children.splice(r.index, 1);
        r.parent.updatedAt = now;
        this.notify();
        this.scheduleSave();
        return true;
    }

    /**
     * 批量删除（2026-11-15 OD-09）。
     *
     * 语义与 `removeNode` 完全一致（墓碑 + 递归删文件夹），差别只在**只 notify / 只落盘一次** ——
     * 循环调单条会让面板重绘 N 次、写盘排队 N 次，选 20 条时肉眼可见地卡。
     * 已被父节点带走的孩子 findNode 会失败 → 自动跳过，不会重复计数。
     *
     * @returns 实际删除的顶层节点数
     */
    removeMany(ids: string[]): number {
        let removed = 0;
        const now = Date.now();
        const done = new Set<string>();
        for (const id of ids) {
            if (done.has(id)) continue;
            done.add(id);
            const r = this.findNode(id);
            if (!r) continue;
            const collect = (n: BookmarkNode): string[] =>
                isGroup(n) ? [n.id, ...n.children.flatMap(collect)] : [n.id];
            if (!this.data.deletedIds) this.data.deletedIds = {};
            for (const i of collect(r.node)) this.data.deletedIds[i] = now;
            r.parent.children.splice(r.index, 1);
            r.parent.updatedAt = now;
            removed++;
        }
        if (removed > 0) {
            this.notify();
            this.scheduleSave();
        }
        return removed;
    }

    /**
     * 批量移动（2026-11-15 OD-09）：把这些节点依次挂到目标容器的**末尾**。
     *
     * 跳过三种非法/无意义情况：目标容器自身、移进自己子孙、本来就在目标容器里。
     * 同样只 notify / 落盘一次。
     *
     * @returns 实际移动的节点数
     */
    moveMany(ids: string[], targetParentId: string | null): number {
        let target: BookmarkGroup = this.data.root;
        if (targetParentId) {
            const t = this.findNode(targetParentId);
            if (!t || !isGroup(t.node)) return 0;
            target = t.node;
        }
        let moved = 0;
        const now = Date.now();
        for (const id of ids) {
            if (id === targetParentId) continue;
            if (targetParentId && this.isDescendant(id, targetParentId)) continue;
            const r = this.findNode(id);
            if (!r || r.parent === target) continue;
            const [node] = r.parent.children.splice(r.index, 1);
            node.updatedAt = now;
            r.parent.updatedAt = now;
            target.children.push(node);
            moved++;
        }
        if (moved > 0) {
            target.updatedAt = now;
            this.notify();
            this.scheduleSave();
        }
        return moved;
    }

    createGroup(title: string, parentId?: string): BookmarkGroup | null {
        const parent = parentId ? this.findNode(parentId) : null;
        if (parentId && (!parent || !isGroup(parent.node))) return null;
        const now = Date.now();
        const g: BookmarkGroup = {
            id: genId(),
            type: "group",
            title,
            children: [],
            collapsed: false,
            createdAt: now,
            updatedAt: now,
        };
        const target = parent ? (parent.node as BookmarkGroup) : this.data.root;
        target.children.push(g);
        target.updatedAt = now;
        this.notify();
        this.scheduleSave();
        return g;
    }

    /**
     * 半自动归档：按名称链（如 [文档名, 父标题, 父标题]）逐级创建/复用文件夹，
     * 返回最末级文件夹 id。若某一级创建失败则返回已成功部分的最末 id。
     * 供"自动按层级归档收藏"使用，避免用户手动建文件夹 + 拖拽。
     */
    ensureFolderPath(parts: string[]): string | null {
        let parent: BookmarkGroup = this.data.root;
        let leafId: string | null = null;
        for (const raw of parts) {
            const title = (raw ?? "").trim();
            if (!title) continue;
            let child = parent.children.find(
                (c) => isGroup(c) && c.title === title
            ) as BookmarkGroup | undefined;
            if (!child) {
                const created = this.createGroup(title, parent.id === this.data.root.id ? undefined : parent.id);
                if (!created) break;
                child = created;
            }
            parent = child;
            leafId = child.id;
        }
        return leafId;
    }

    renameGroup(id: string, title: string): boolean {
        const r = this.findNode(id);
        if (!r || !isGroup(r.node)) return false;
        r.node.title = title;
        r.node.updatedAt = Date.now();
        this.notify();
        this.scheduleSave();
        return true;
    }

    setCollapsed(id: string, collapsed: boolean): boolean {
        const r = this.findNode(id);
        if (!r || !isGroup(r.node)) return false;
        r.node.collapsed = collapsed;
        r.node.updatedAt = Date.now();
        this.scheduleSave();
        return true;
    }

    /** 移动节点到目标父容器（P1 面板拖放使用）。返回 false 表示非法（如移入自身子孙） */
    moveNode(id: string, targetParentId: string | null, targetIndex: number): boolean {
        if (id === targetParentId) return false;
        if (targetParentId && this.isDescendant(id, targetParentId)) return false;
        const r = this.findNode(id);
        if (!r) return false;
        let target: BookmarkGroup = this.data.root;
        if (targetParentId) {
            const t = this.findNode(targetParentId);
            if (!t || !isGroup(t.node)) return false;
            target = t.node;
        }
        // 同一父容器内移动时，先 splice 移除会让目标下标之后的索引整体 -1，
        // 这里提前修正，保证"拖到第 k 个位置"语义正确。
        const sameParent = r.parent === target;
        let insertAt = Math.max(0, Math.min(targetIndex, target.children.length));
        if (sameParent && r.index < insertAt) insertAt--;
        const [moved] = r.parent.children.splice(r.index, 1);
        target.children.splice(insertAt, 0, moved);
        const now = Date.now();
        moved.updatedAt = now;
        r.parent.updatedAt = now;
        target.updatedAt = now;
        this.notify();
        this.scheduleSave();
        return true;
    }

    private isDescendant(ancestorId: string, nodeId: string): boolean {
        const a = this.findNode(ancestorId);
        if (!a || !isGroup(a.node)) return false;
        const walk = (g: BookmarkGroup): boolean => {
            for (const c of g.children) {
                if (c.id === nodeId) return true;
                if (isGroup(c) && walk(c)) return true;
            }
            return false;
        };
        return walk(a.node);
    }

    setNote(id: string, note: string): boolean {
        const bm = this.findBookmark(id);
        if (!bm) return false;
        bm.note = note;
        bm.updatedAt = Date.now();
        this.notify();
        this.scheduleSave();
        return true;
    }

    /**
     * 设置阅读状态（v2.0.61）。
     * "未读"是默认值：切回未读时**直接删字段**而不写 `readState: "unread"`，
     * 免得每收藏一条都多存一个毫无信息量的键（也让老数据保持原样）。
     */
    setReadState(id: string, state: ReadState | undefined): boolean {
        const bm = this.findBookmark(id);
        if (!bm) return false;
        const next = normalizeReadState(state);
        if (next && next !== "unread") {
            bm.readState = next;
            bm.readAt = next === "done" ? Date.now() : Date.now();
        } else {
            delete bm.readState;
            delete bm.readAt;
        }
        bm.updatedAt = Date.now();
        this.notify();
        this.scheduleSave();
        return true;
    }

    /** 设置阅读进度 0~100；传 undefined / 非法值表示清除进度 */
    setProgress(id: string, progress: number | undefined): boolean {
        const bm = this.findBookmark(id);
        if (!bm) return false;
        const p = normalizeProgress(progress);
        if (p === undefined) delete bm.progress;
        else bm.progress = p;
        bm.updatedAt = Date.now();
        this.notify();
        this.scheduleSave();
        return true;
    }

    setDisplayName(id: string, name: string): boolean {
        const bm = this.findBookmark(id);
        if (!bm) return false;
        const t = name.trim();
        if (t) bm.displayName = t;
        else delete bm.displayName;
        bm.updatedAt = Date.now();
        this.notify();
        this.scheduleSave();
        return true;
    }

    /** 文件重命名/移动：唯一能 100% 精确处理的场景，由 vault rename 事件驱动 */
    updateFilePath(oldPath: string, newPath: string): number {
        let n = 0;
        for (const bm of this.listAllBookmarks()) {
            if (bm.filePath === oldPath) {
                bm.filePath = newPath;
                bm.updatedAt = Date.now();
                n++;
            }
        }
        if (n > 0) {
            this.notify();
            this.scheduleSave();
        }
        return n;
    }

    /**
     * 文件夹改名 / 移动：把该目录（含子目录）下所有收藏的路径一次性迁移。
     *
     * 与 updateFilePath 的区别：Obsidian 对整目录移动**只发一次 TFolder 事件**，
     * 子文件不会逐个补发 rename，逐文件精确匹配会全部落空（缺陷审查 03-1）。
     * @returns 实际改写的条数
     */
    updateFolderPath(oldFolder: string, newFolder: string): number {
        const oldPrefix = `${oldFolder.replace(/\/+$/, "")}/`;
        const newPrefix = `${newFolder.replace(/\/+$/, "")}/`;
        if (oldPrefix === newPrefix) return 0;
        let n = 0;
        for (const bm of this.listAllBookmarks()) {
            if (bm.filePath.startsWith(oldPrefix)) {
                bm.filePath = newPrefix + bm.filePath.slice(oldPrefix.length);
                bm.updatedAt = Date.now();
                n++;
            }
        }
        if (n > 0) {
            this.notify();
            this.scheduleSave();
        }
        return n;
    }

    /**
     * 文件内插入/删除行后，修正该文件内书签的行号。
     * 用于「写入硬锚点」后回写偏移（硬锚点会在标题下方插入一行）。
     */
    shiftLines(filePath: string, fromLine: number, delta: number): void {
        if (delta === 0) return;
        let dirty = false;
        for (const bm of this.listAllBookmarks()) {
            if (bm.filePath === filePath && bm.line >= fromLine) {
                bm.line = Math.max(0, bm.line + delta);
                bm.updatedAt = Date.now();
                dirty = true;
            }
        }
        if (dirty) this.scheduleSave();
    }

    /**
     * 在标题行下方写入一行硬锚点注释 `%%hd-bm:<id>%%`。
     * 默认关闭（bookmarkWriteAnchor）——会改动用户笔记，仅在用户明确开启时使用。
     * @returns 是否写入成功
     */
    async writeAnchor(bm: HeadingBookmark): Promise<boolean> {
        const file = this.app.vault.getAbstractFileByPath(bm.filePath);
        if (!(file instanceof TFile)) return false;
        try {
            const marker = `%%hd-bm:${bm.id}%%`;
            let inserted = false;
            await this.app.vault.process(file, (current) => {
            	const lines = current.split("\n");
            	if (bm.line >= lines.length || lines[bm.line + 1] === marker) return current;
            	lines.splice(bm.line + 1, 0, marker);
            	inserted = true;
            	return lines.join("\n");
            });
            if (!inserted) return true;
            // 插入点之下的书签行号整体 +1（自身 line 不变，因为在标题行之后插入）
            this.shiftLines(bm.filePath, bm.line + 1, 1);
            return true;
        } catch (e) {
            console.error("[BookmarkStore] 写入硬锚点失败:", e);
            return false;
        }
    }

    /**
     * 统计某标题下的字数（Chinese=汉字数 / English=英文词数）。
     * 区间为：标题行之后，直到下一个同级或更高级标题之前。
     */
    async computeWordCount(
        filePath: string,
        startLine: number,
        level: number,
        mode: "chinese" | "english"
    ): Promise<number> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return 0;
        try {
            const content = await this.app.vault.cachedRead(file);
            const lines = content.split("\n");
            let end = lines.length - 1;
            for (let i = startLine + 1; i < lines.length; i++) {
                const m = /^(#{1,6})\s/.exec(lines[i]);
                if (m && m[1].length <= level) { end = i - 1; break; }
            }
            const seg = lines
                .slice(startLine + 1, end + 1)
                .filter((l) => !/^\s*%%/.test(l))
                .join("\n");
            return mode === "chinese" ? countChineseChars(seg) : countEnglishWords(seg);
        } catch (e) {
            console.error("[BookmarkStore] 统计字数失败:", e);
            return 0;
        }
    }

    /** 收集某标题下的直接子标题名与正文前段，供生成指纹 */
    async collectFingerprintInput(
        filePath: string,
        startLine: number,
        level: number
    ): Promise<{ subHeadings: string[]; bodyHead: string }> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return { subHeadings: [], bodyHead: "" };
        try {
            const content = await this.app.vault.cachedRead(file);
            const lines = content.split("\n");
            const subHeadings: string[] = [];
            const body: string[] = [];
            let collectingBody = true;
            for (let i = startLine + 1; i < lines.length; i++) {
                const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
                if (m) {
                    if (m[1].length <= level) break;
                    if (m[1].length === level + 1) subHeadings.push(m[2].trim());
                    collectingBody = false;
                    continue;
                }
                if (collectingBody) body.push(lines[i]);
            }
            return { subHeadings, bodyHead: body.join("\n").trim() };
        } catch (e) {
            console.error("[BookmarkStore] 采集指纹输入失败:", e);
            return { subHeadings: [], bodyHead: "" };
        }
    }
}

// ===== 内部工具 =====

function genId(): string {
    // 时间戳 + 随机，够用且不引依赖
    return `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function createEmptyData(): BookmarkData {
    const now = Date.now();
    return {
        version: BOOKMARK_FORMAT_VERSION,
        root: {
            id: "root",
            type: "group",
            title: "收藏夹",
            children: [],
            collapsed: false,
            createdAt: now,
            updatedAt: now,
        },
        deletedIds: {},
    };
}

/** 容错解析：任何异常都退化为合法空数据，绝不让插件启动失败 */
function parseData(raw: string): BookmarkData {
    try {
        const parsed = JSON.parse(raw) as Partial<BookmarkData>;
        if (!parsed || !parsed.root || parsed.root.type !== "group") return createEmptyData();
        return {
            version: typeof parsed.version === "number" ? parsed.version : BOOKMARK_FORMAT_VERSION,
            root: sanitizeGroup(parsed.root),
            deletedIds: parsed.deletedIds ?? {},
        };
    } catch (e) {
        console.error("[BookmarkStore] 收藏数据解析失败，使用空收藏夹:", e);
        return createEmptyData();
    }
}

function sanitizeGroup(g: BookmarkGroup): BookmarkGroup {
    const children: BookmarkNode[] = [];
    for (const c of Array.isArray(g.children) ? g.children : []) {
        if (isGroup(c)) {
            children.push(sanitizeGroup(c));
        } else if (isBookmark(c) && typeof c.id === "string" && typeof c.filePath === "string") {
            // 字段兜底：导入 / 旧版 / 被 Sync 截断的数据可能缺字段。缺 wordCount 之类会让
            // 面板渲染在"绑定点击/右键"之前抛错（表现为"列表能显示但没有任何操作"），
            // 也可能让编辑器的软锚点匹配落空（不显示下划线）。这里一次性补齐。
            const now = Date.now();
            children.push({
                ...c,
                type: "bookmark",
                title: typeof c.title === "string" ? c.title : (typeof c.coreTitle === "string" ? c.coreTitle : ""),
                originalTitle: typeof c.originalTitle === "string"
                    ? c.originalTitle
                    : (typeof c.title === "string" ? c.title : ""),
                coreTitle: typeof c.coreTitle === "string" ? c.coreTitle : "",
                level: typeof c.level === "number" ? c.level : 1,
                line: typeof c.line === "number" ? c.line : 0,
                ancestorTitles: Array.isArray(c.ancestorTitles) ? c.ancestorTitles : [],
                contentFingerprint: typeof c.contentFingerprint === "string" ? c.contentFingerprint : "",
                note: typeof c.note === "string" ? c.note : "",
                status: c.status ?? "ok",
                occurrence: typeof c.occurrence === "number" ? c.occurrence : 0,
                createdAt: typeof c.createdAt === "number" ? c.createdAt : now,
                updatedAt: typeof c.updatedAt === "number" ? c.updatedAt : now,
                wordCount: typeof c.wordCount === "number" ? c.wordCount : 0,
                wordCountAt: typeof c.wordCountAt === "number" ? c.wordCountAt : now,
                lastResolvedAt: typeof c.lastResolvedAt === "number" ? c.lastResolvedAt : 0,
                // 阅读状态（v2.0.61）：非法值归一为 undefined，JSON 序列化时会被自动省略，
                // 老数据缺这两个字段完全不受影响。
                readState: normalizeReadState(c.readState),
                progress: normalizeProgress(c.progress),
            });
        }
        // 未知 type 一律跳过（未来 Obsidian 导入可能带来别的字段）
    }
    return {
        id: g.id ?? "root",
        type: "group",
        title: typeof g.title === "string" ? g.title : "未命名",
        children,
        collapsed: !!g.collapsed,
        createdAt: g.createdAt ?? Date.now(),
        updatedAt: g.updatedAt ?? Date.now(),
    };
}

/**
 * 「删除 vs 延迟编辑」的复活容差（毫秒）。
 *
 * 多端（Sync）合并是 LWW：某端删掉节点会写入墓碑时间 T_del；另一端的节点若
 * `updatedAt > T_del`，旧实现判定为"删除后又编辑"从而复活该节点。问题在于两端时钟
 * 未必同步（设备时间漂移可达分钟级）：一端刚"删除"，另一端只是稍晚写了一次，
 * 就可能被误判成"复活"，让用户以为删掉的收藏又回来了。
 *
 * 因此只有本地更新时间**明显**晚于墓碑时间（超出此容差）才认为是真的复活；
 * 差距在容差内一律按"删除"处理。取 2 分钟：足以吸收常见时钟漂移，又不会吞掉
 * 用户"删掉之后确实又重新编辑过"的合法场景（那种间隔通常远大于 2 分钟）。
 */
const DELETION_RESURRECT_TOLERANCE_MS = 2 * 60 * 1000;

/**
 * 双端合并（Sync 冲突）：按 id 做 LWW。
 * - 书签：直接取 updatedAt 更大的整条。
 * - 文件夹：字段取更新的，children 递归合并（本地顺序优先，远端新增的追加在末尾）。
 * - 墓碑：取双方并集（时间取较大值），用于区分"删除"与"另一端新增"；
 *   复活判定带 DELETION_RESURRECT_TOLERANCE_MS 时钟漂移容差（见常量注释）。
 */
function mergeData(local: BookmarkData, remote: BookmarkData): BookmarkData {
    const localTombs = local.deletedIds ?? {};
    const remoteTombs = remote.deletedIds ?? {};
    const mergedRoot = mergeGroup(local.root, remote.root, localTombs, remoteTombs);
    const tombs: Record<string, number> = { ...remoteTombs };
    for (const [id, t] of Object.entries(localTombs)) {
        tombs[id] = Math.max(tombs[id] ?? 0, t);
    }
    return {
        version: BOOKMARK_FORMAT_VERSION,
        root: mergedRoot,
        deletedIds: tombs,
    };
}

function mergeGroup(
    local: BookmarkGroup,
    remote: BookmarkGroup,
    localTombs: Record<string, number>,
    remoteTombs: Record<string, number>
): BookmarkGroup {
    const remoteMap = new Map<string, BookmarkNode>();
    for (const c of remote.children) remoteMap.set(c.id, c);

    const tomb = (id: string, deletedIds: Record<string, number>): number | null => {
        const t = deletedIds[id];
        return typeof t === "number" ? t : null;
    };

    // 1) 本地节点：与远端同名节点做 LWW；被墓碑标记且远端未更新的 → 视为已删除
    const children: BookmarkNode[] = [];
    for (const lc of local.children) {
        const rc = remoteMap.get(lc.id);
        const remoteDeletedAt = tomb(lc.id, remoteTombs);
        // 远端已删：本地更新时间没有"明显晚于"墓碑（含时钟漂移容差）→ 保持删除，不复活
        if (remoteDeletedAt !== null && lc.updatedAt <= remoteDeletedAt + DELETION_RESURRECT_TOLERANCE_MS) continue;
        if (!rc) { children.push(lc); continue; }
        if (isBookmark(lc) && isBookmark(rc)) {
            children.push(lc.updatedAt >= rc.updatedAt ? lc : rc);
        } else if (isGroup(lc) && isGroup(rc)) {
            children.push(mergeGroup(lc, rc, localTombs, remoteTombs));
        } else {
            // 类型不一致（极端情况）：取更新的那个
            children.push(lc.updatedAt >= rc.updatedAt ? lc : rc);
        }
    }

    // 2) 远端独有节点：本地没有，或本地已删但远端在删除之后又更新过 → 采纳
    const localIds = new Set(local.children.map((c) => c.id));
    for (const rc of remote.children) {
        if (localIds.has(rc.id)) continue;
        const localDeletedAt = tomb(rc.id, localTombs);
        // 本地已删：远端更新时间没有"明显晚于"墓碑（含时钟漂移容差）→ 保持删除，不复活
        if (localDeletedAt !== null && rc.updatedAt <= localDeletedAt + DELETION_RESURRECT_TOLERANCE_MS) continue;
        children.push(rc);
    }

    return {
        ...(local.updatedAt >= remote.updatedAt ? local : remote),
        children,
    };
}
