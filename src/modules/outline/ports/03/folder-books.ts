/**
 * 书库（Folder Books）数据层：把「库里的一个文件夹」当成一本书收藏起来。
 *
 * 场景：一本书太长，拆成 `1《书名》` `2《书名》` … 若干篇塞进同一个文件夹。
 * 收藏这个文件夹后，就能在「书籍大纲」面板里一键切到这本书，看到它全部篇目的大纲。
 *
 * 设计要点（与 heading-bookmarks.json 同源，理由一致）：
 * 1. **独立文件** folder-books.json —— 不塞进 data.json。
 *    历史教训：workshopHistory 曾因与 analytics 共用数据被竞态覆盖而丢失；书库是用户资产，
 *    必须与 settings 解耦。
 * 2. **原子写** —— tmp + 「正式文件让位成 .bak」+ rename，任意时刻磁盘上都至少有一份
 *    可读副本。直接 remove 再 rename 存在"磁盘上没有数据文件"的窗口，此刻崩溃即全量丢失。
 * 3. **不需要 LWW 合并** —— 与收藏不同，书库是扁平数组、条目极少（通常几十本），
 *    多端同时改动的概率远低于收藏；做整文件覆盖的代价可以接受，故此处不做按 id 合并。
 *
 * ⚠️ 纯逻辑（自然排序 / 归属判定 / 默认书名）放在 utils.ts —— 那个文件不依赖 obsidian，
 * 才能进 `npm test`。本文件 import 了 App，不要在测试里直接引它。
 */
import { App, Notice, PluginManifest } from "obsidian";
import { defaultBookName, pickBookForPath } from "./utils";
import { swallow } from './swallow'

export interface FolderBook {
    id: string;
    /** 显示名，可改；默认取文件夹名 */
    name: string;
    /** 库内文件夹路径，库根为 "/" */
    folderPath: string;
    /**
     * 是否含子文件夹。**按书记忆**，不用全局设置：
     * 有的书是扁平多篇，有的是"卷/篇"两层，一本书的范围不该被另一本书的开关影响。
     */
    recursive: boolean;
    /**
     * 连续总纲模式：true = 所有篇的大纲拼成**一条流**（每篇一个 sticky 分节头 + 篇色条），
     * false = 按篇折叠（点开哪篇看哪篇）。同样按书记忆：有的书适合连续读，有的适合按篇找。
     */
    continuous: boolean;
    /** 上次读到哪一篇。文件被删除/移动后自然失效（读到时找不到就当没有） */
    lastFilePath?: string;
    /** 上次读到的标题；只有从面板点过某条标题跳转才会有 */
    lastHeading?: string;
    lastReadAt?: number;
    addedAt: number;
    /** 最近一次在书籍大纲面板里打开这本书的时间，用于书库菜单排序 */
    lastOpenedAt: number;
}

export interface FolderBookData {
    version: number;
    books: FolderBook[];
}

const BOOKS_FILE_NAME = "folder-books.json";
const BOOKS_FORMAT_VERSION = 1;
/** 防抖保存间隔 */
const SAVE_DEBOUNCE_MS = 600;

function createEmptyData(): FolderBookData {
    return { version: BOOKS_FORMAT_VERSION, books: [] };
}

/** 生成 id：时间戳 + 随机后缀，够短且不会碰撞 */
function makeId(): string {
    return `bk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 逐项 sanitize：磁盘文件可能被手改、被旧版本写坏、被同步工具塞进奇怪字段。
 * 坏项丢弃而不是整体回退——一本书坏掉不该连累其它书。
 */
function parseData(raw: string): FolderBookData {
    const probe = JSON.parse(raw) as unknown;
    if (!probe || typeof probe !== "object") throw new Error("书库文件不是对象");
    const obj = probe as Partial<FolderBookData>;
    const list = Array.isArray(obj.books) ? obj.books : [];
    const books: FolderBook[] = [];
    const seen = new Set<string>();
    for (const it of list) {
        if (!it || typeof it !== "object") continue;
        const b = it as Partial<FolderBook>;
        // folderPath 缺失 = 这本书指向哪里都不知道，只能丢
        if (typeof b.folderPath !== "string" || !b.folderPath) continue;
        const id = typeof b.id === "string" && b.id ? b.id : makeId();
        if (seen.has(id)) continue;
        seen.add(id);
        books.push({
            id,
            name: typeof b.name === "string" && b.name ? b.name : defaultBookName(b.folderPath),
            folderPath: b.folderPath,
            recursive: b.recursive === true,
            // 后加的字段一律可选且容错：老数据在库里存着，缺字段按默认处理，
            // 绝不因为新增字段而升版本（升版本会让旧数据被判为损坏）
            continuous: b.continuous === true,
            lastFilePath: typeof b.lastFilePath === "string" ? b.lastFilePath : undefined,
            lastHeading: typeof b.lastHeading === "string" ? b.lastHeading : undefined,
            lastReadAt: typeof b.lastReadAt === "number" ? b.lastReadAt : undefined,
            addedAt: typeof b.addedAt === "number" ? b.addedAt : Date.now(),
            lastOpenedAt: typeof b.lastOpenedAt === "number" ? b.lastOpenedAt : 0,
        });
    }
    return { version: BOOKS_FORMAT_VERSION, books };
}

export class FolderBookStore {
    private app: App;
    private readonly filePath: string;
    private data: FolderBookData = createEmptyData();
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    /** 写盘串行链：避免并发 saveNow 互相踩踏（同 BookmarkStore P0-5 的教训） */
    private saveChain: Promise<void> | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(app: App, manifest: PluginManifest) {
        const dir = `${manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`}/cache/outline`;
        this.app = app;
        this.filePath = `${dir}/${BOOKS_FILE_NAME}`;
    }

    // ===== 生命周期 =====

    async load(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            if (!(await adapter.exists(this.filePath))) {
                this.data = createEmptyData();
                return;
            }
            const raw = await adapter.read(this.filePath);
            try {
                this.data = parseData(raw);
            } catch (e) {
                await this.salvageCorrupted(raw);
                new Notice(
                    "⚠️ 书库数据文件已损坏，已回退到空书库；原文件另存为 .corrupted-*.json（在插件目录内），可手动找回。",
                    12000
                );
                console.error("[FolderBookStore] 书库文件损坏，已抢救副本:", e);
                this.data = createEmptyData();
            }
        } catch (e) {
            console.error("[FolderBookStore] 加载书库失败，使用空书库:", e);
            this.data = createEmptyData();
        }
    }

    private async salvageCorrupted(raw: string): Promise<void> {
        try {
            const ts = new Date().toISOString().replace(/[:.]/g, "-");
            const p = `${this.filePath}.corrupted-${ts}.json`;
            if (await this.app.vault.adapter.exists(p)) return;
            await this.app.vault.adapter.write(p, raw);
        } catch (e) {
            console.error("[FolderBookStore] 抢救损坏书库副本失败:", e);
        }
    }

    /** 数据变更订阅（视图据此重绘） */
    onDidChange(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    private notifyChange(): void {
        for (const fn of this.listeners) {
            try {
                fn();
            } catch (e) {
                console.error("[FolderBookStore] 订阅回调异常:", e);
            }
        }
    }

    scheduleSave(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.saveNow();
        }, SAVE_DEBOUNCE_MS);
    }

    async saveNow(): Promise<void> {
        const prev = this.saveChain;
        const current = (async () => {
            if (prev) {
                try {
                    await prev;
                } catch (e) {
                  /* 前一次失败不阻断本次 */
                  swallow('folder-books:silent', e)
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

    private async persist(): Promise<void> {
        if (this.saveTimer !== null) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        const adapter = this.app.vault.adapter;
        const dir = this.filePath.split("/").slice(0, -1).join("/");
        const tmpPath = `${this.filePath}.${Date.now().toString(36)}${Math.random()
            .toString(36)
            .slice(2, 8)}.tmp`;
        const bakPath = `${this.filePath}.bak`;
        try {
            const payload = JSON.stringify(this.data, null, 2);
            if (dir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
            await adapter.write(tmpPath, payload);

            // 让位而非删除：保证"任何时刻磁盘上都有一份完整数据"
            let movedAside = false;
            if (await adapter.exists(this.filePath)) {
                if (await adapter.exists(bakPath)) {
                    try {
                        await adapter.remove(bakPath);
                    } catch (e) {
                      /* 忽略旧备份清理失败 */
                      swallow('folder-books:silent', e)
                    }
                }
                await adapter.rename(this.filePath, bakPath);
                movedAside = true;
            }
            try {
                await adapter.rename(tmpPath, this.filePath);
            } catch (e) {
                if (movedAside) {
                    try {
                        await adapter.rename(bakPath, this.filePath);
                    } catch (e) {
                      /* 尽力而为 */
                      swallow('folder-books:silent', e)
                    }
                }
                throw e;
            }
            try {
                if (await adapter.exists(bakPath)) await adapter.remove(bakPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('folder-books:silent', e)
            }
            this.notifyChange();
        } catch (e) {
            console.error("[FolderBookStore] 保存书库失败:", e);
            try {
                if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('folder-books:silent', e)
            }
        }
    }

    // ===== 查询 =====

    /** 存储顺序（= 添加顺序），用于"管理书库"里按加入先后陈列 */
    list(): FolderBook[] {
        return this.data.books.slice();
    }

    /** 按最近打开排序（没打开过的按加入时间排在后面） */
    listByRecent(): FolderBook[] {
        return this.data.books
            .slice()
            .sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));
    }

    findById(id: string): FolderBook | null {
        return this.data.books.find((b) => b.id === id) ?? null;
    }

    findByPath(folderPath: string): FolderBook | null {
        return this.data.books.find((b) => b.folderPath === folderPath) ?? null;
    }

    /** 某个文件属于哪本书（取最具体的一本） */
    bookOfFile(filePath: string): FolderBook | null {
        return pickBookForPath(this.data.books, filePath);
    }

    get count(): number {
        return this.data.books.length;
    }

    // ===== 修改 =====

    /**
     * 收藏一个文件夹。同一文件夹已收藏过则直接返回已有的那本（不重复添加）。
     */
    add(input: {
        folderPath: string;
        name?: string;
        recursive?: boolean;
        continuous?: boolean;
    }): FolderBook {
        const existing = this.findByPath(input.folderPath);
        if (existing) return existing;
        const now = Date.now();
        const book: FolderBook = {
            id: makeId(),
            name: input.name?.trim() || defaultBookName(input.folderPath),
            folderPath: input.folderPath,
            recursive: input.recursive === true,
            continuous: input.continuous === true,
            addedAt: now,
            lastOpenedAt: now,
        };
        this.data.books.push(book);
        this.scheduleSave();
        return book;
    }

    remove(id: string): boolean {
        const i = this.data.books.findIndex((b) => b.id === id);
        if (i < 0) return false;
        this.data.books.splice(i, 1);
        this.scheduleSave();
        return true;
    }

    rename(id: string, name: string): void {
        const b = this.findById(id);
        if (!b) return;
        const t = name.trim();
        b.name = t || defaultBookName(b.folderPath);
        this.scheduleSave();
    }

    /**
     * 文件夹改名 / 移动：迁移书库里指向该目录（含子目录）的记录。
     *
     * Obsidian 对整目录移动只发一次 TFolder 事件，没有这一步的话书库会指向旧路径，
     * 「书籍大纲」里整本书直接消失（缺陷审查 03-1）。
     * 书名若仍是按旧路径生成的默认名，则跟着换成新默认名；用户手改过的不动。
     * @returns 被改写的书数
     */
    migrateFolderPath(oldFolder: string, newFolder: string): number {
        const oldPrefix = `${oldFolder.replace(/\/+$/, "")}/`;
        const newPrefix = `${newFolder.replace(/\/+$/, "")}/`;
        if (oldPrefix === newPrefix) return 0;
        let n = 0;
        for (const b of this.data.books) {
            let changed = false;
            if (b.folderPath === oldFolder) {
                const wasDefault = b.name === defaultBookName(b.folderPath);
                b.folderPath = newFolder;
                if (wasDefault) b.name = defaultBookName(newFolder);
                changed = true;
            } else if (b.folderPath.startsWith(oldPrefix)) {
                const wasDefault = b.name === defaultBookName(b.folderPath);
                b.folderPath = newPrefix + b.folderPath.slice(oldPrefix.length);
                if (wasDefault) b.name = defaultBookName(b.folderPath);
                changed = true;
            }
            if (b.lastFilePath && b.lastFilePath.startsWith(oldPrefix)) {
                b.lastFilePath = newPrefix + b.lastFilePath.slice(oldPrefix.length);
                changed = true;
            }
            if (changed) n++;
        }
        if (n > 0) {
            this.scheduleSave();
            this.notifyChange();
        }
        return n;
    }

    setRecursive(id: string, recursive: boolean): void {
        const b = this.findById(id);
        if (!b) return;
        b.recursive = recursive;
        this.scheduleSave();
    }

    setContinuous(id: string, continuous: boolean): void {
        const b = this.findById(id);
        if (!b) return;
        b.continuous = continuous;
        this.scheduleSave();
    }

    /**
     * 记录这本书「读到哪了」。
     *
     * @param heading 省略 = 只更新到「篇」的粒度（直接打开了某一篇）。
     *   ⚠️ 换篇时必须把 heading 一起传 undefined，否则会拿上一篇的标题去新篇里匹配，
     *   定位到一个张冠李戴的位置——比没有记录更糟。
     */
    setLastRead(id: string, filePath: string, heading?: string): void {
        const b = this.findById(id);
        if (!b) return;
        b.lastFilePath = filePath;
        b.lastHeading = heading;
        b.lastReadAt = Date.now();
        this.scheduleSave();
    }

    /** 记录"刚打开过这本书"，用于书库菜单排序 */
    touch(id: string): void {
        const b = this.findById(id);
        if (!b) return;
        b.lastOpenedAt = Date.now();
        this.scheduleSave();
    }
}
