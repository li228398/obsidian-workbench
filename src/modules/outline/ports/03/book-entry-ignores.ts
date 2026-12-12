/**
 * 书籍条目的「忽略清单」数据层（2026-11-08）。
 *
 * 为什么独立文件、不塞 data.json：
 *   ① 与「书籍条目」视图的生命周期绑定，属于**用户资产**（他手工判断过哪些《…》
 *      不是书），不能被设置重置清掉；
 *   ② 沿用书库（folder-books.json）已验证的原子写范式：tmp + 让位成 .bak + rename，
 *      任意时刻磁盘上都有一份可读副本。
 *
 * 为什么键是「文件 + 行号」而不是标题字符串：
 *   真有一篇文章就叫《联邦司法》时，按标题豁免会把那篇也一起吞掉。
 *   行号变了（上方插了行）会失效，用户重新点一次即可——宁可让豁免过期，
 *   也不要误伤同名但其实是书的那一条。
 */
import { App, PluginManifest } from "obsidian";
import { bookEntryKey } from "./book-entry";
import { swallow } from './swallow'

export const BOOK_ENTRY_IGNORE_FILE = "book-entry-ignores.json";
const FORMAT_VERSION = 1;
const SAVE_DEBOUNCE_MS = 600;

export interface BookEntryIgnoreItem {
    /** `文件::行号`，与 book-entry.ts 的 bookEntryKey 同源 */
    key: string;
    filePath: string;
    /** 0 基行号 */
    line: number;
    /** 忽略时的标题，仅用于管理列表显示（不参与匹配） */
    title: string;
    ignoredAt: number;
}

export interface BookEntryIgnoreData {
    version: number;
    items: BookEntryIgnoreItem[];
}

function createEmpty(): BookEntryIgnoreData {
    return { version: FORMAT_VERSION, items: [] };
}

/** 逐项 sanitize：坏项丢弃，不连累整份清单。 */
export function parseBookEntryIgnores(raw: string): BookEntryIgnoreData {
    const probe = JSON.parse(raw) as unknown;
    if (!probe || typeof probe !== "object") throw new Error("忽略清单不是对象");
    const obj = probe as Partial<BookEntryIgnoreData>;
    const list = Array.isArray(obj.items) ? obj.items : [];
    const out: BookEntryIgnoreItem[] = [];
    const seen = new Set<string>();
    for (const it of list) {
        if (!it || typeof it !== "object") continue;
        const r = it as Partial<BookEntryIgnoreItem>;
        const filePath = typeof r.filePath === "string" ? r.filePath : "";
        const line = typeof r.line === "number" && r.line >= 0 ? Math.floor(r.line) : -1;
        if (!filePath || line < 0) continue;
        const key = bookEntryKey(filePath, line);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
            key,
            filePath,
            line,
            title: typeof r.title === "string" ? r.title : "",
            ignoredAt: typeof r.ignoredAt === "number" ? r.ignoredAt : Date.now(),
        });
    }
    return { version: FORMAT_VERSION, items: out };
}

export class BookEntryIgnoreStore {
    private app: App;
    private readonly filePath: string;
    private data: BookEntryIgnoreData = createEmpty();
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private saveChain: Promise<void> | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(app: App, manifest: PluginManifest) {
        const dir = `${manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`}/cache/outline`;
        this.app = app;
        this.filePath = `${dir}/${BOOK_ENTRY_IGNORE_FILE}`;
    }

    async load(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            if (!(await adapter.exists(this.filePath))) {
                this.data = createEmpty();
                return;
            }
            const raw = await adapter.read(this.filePath);
            try {
                this.data = parseBookEntryIgnores(raw);
            } catch (e) {
                await this.salvage(raw);
                console.error("[BookEntryIgnoreStore] 忽略清单损坏，已回退为空清单:", e);
                this.data = createEmpty();
            }
        } catch (e) {
            console.error("[BookEntryIgnoreStore] 加载忽略清单失败，使用空清单:", e);
            this.data = createEmpty();
        }
    }

    private async salvage(raw: string): Promise<void> {
        try {
            const ts = new Date().toISOString().replace(/[:.]/g, "-");
            const p = `${this.filePath}.corrupted-${ts}.json`;
            const adapter = this.app.vault.adapter;
            if (await adapter.exists(p)) return;
            await adapter.write(p, raw);
        } catch (e) {
          /* 抢救失败不影响主流程 */
          swallow('book-entry-ignores:silent', e)
        }
    }

    onDidChange(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    private notifyChange(): void {
        for (const fn of this.listeners) {
            try {
                fn();
            } catch (e) {
                console.error("[BookEntryIgnoreStore] 订阅回调异常:", e);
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
                  swallow('book-entry-ignores:silent', e)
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

            let movedAside = false;
            if (await adapter.exists(this.filePath)) {
                if (await adapter.exists(bakPath)) {
                    try {
                        await adapter.remove(bakPath);
                    } catch (e) {
                      /* 旧备份清理失败忽略 */
                      swallow('book-entry-ignores:silent', e)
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
                      swallow('book-entry-ignores:silent', e)
                    }
                }
                throw e;
            }
            try {
                if (await adapter.exists(bakPath)) await adapter.remove(bakPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('book-entry-ignores:silent', e)
            }
            this.notifyChange();
        } catch (e) {
            console.error("[BookEntryIgnoreStore] 保存忽略清单失败:", e);
            try {
                if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('book-entry-ignores:silent', e)
            }
        }
    }

    // ===== 查询 =====

    has(filePath: string, line: number): boolean {
        const key = bookEntryKey(filePath, line);
        return this.data.items.some((it) => it.key === key);
    }

    list(): BookEntryIgnoreItem[] {
        return this.data.items.slice();
    }

    get size(): number {
        return this.data.items.length;
    }

    // ===== 修改 =====

    /** 忽略一条；已存在则直接返回（幂等）。 */
    add(filePath: string, line: number, title: string): void {
        const key = bookEntryKey(filePath, line);
        if (this.data.items.some((it) => it.key === key)) return;
        this.data.items.push({ key, filePath, line, title, ignoredAt: Date.now() });
        this.scheduleSave();
        this.notifyChange();
    }

    /** 撤销忽略；返回是否真的删掉了一条。 */
    remove(key: string): boolean {
        const i = this.data.items.findIndex((it) => it.key === key);
        if (i < 0) return false;
        this.data.items.splice(i, 1);
        this.scheduleSave();
        this.notifyChange();
        return true;
    }

    /** 清空（设置页「清空忽略清单」用）。 */
    clear(): void {
        if (this.data.items.length === 0) return;
        this.data.items = [];
        this.scheduleSave();
        this.notifyChange();
    }
}
