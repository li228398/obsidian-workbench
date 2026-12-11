/**
 * 作者收藏（vault-wide）：把「作者名」加星收藏，可在作者汇总视图里置顶 / 只看收藏。
 *
 * 为什么独立成文件（与 folder-books.json 同理）：
 * 1. **独立文件** author-favorites.json —— 不塞进 data.json。收藏是**用户资产**，
 *    历史上 workshopHistory 曾因与设置共用数据被竞态覆盖而丢失；与 settings 解耦最稳。
 * 2. **原子写** —— tmp + 「正式文件让位成 .bak」+ rename，任意时刻磁盘上都至少有一份
 *    可读副本。直接 remove 再 rename 存在"磁盘上没有数据文件"的窗口，此刻崩溃即全量丢失。
 * 3. **按作者名存储** —— 作者不是实体，没有 id；改名（手动修标题）后旧名字的收藏会残留，
 *    这是可接受的代价（视图里收藏的是"作者名"这个字符串，用户可自行取消收藏）。
 */
import { App, Notice, PluginManifest } from "obsidian";
import { swallow } from './swallow'

const FAV_FILE_NAME = "author-favorites.json";
const FORMAT_VERSION = 1;
/** 防抖保存间隔 */
const SAVE_DEBOUNCE_MS = 600;

function createEmpty(): string[] {
    return [];
}

/** 逐项 sanitize：磁盘文件可能被手改 / 同步工具塞进奇怪字段。坏项丢弃而不是整体回退。 */
function parse(raw: string): string[] {
    const probe = JSON.parse(raw) as unknown;
    const list = Array.isArray(probe)
        ? probe
        : (probe as { authors?: unknown })?.authors;
    if (!Array.isArray(list)) return createEmpty();
    const out: string[] = [];
    const seen = new Set<string>();
    for (const it of list) {
        if (typeof it !== "string") continue;
        const name = it.trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        out.push(name);
    }
    return out;
}

export class AuthorFavoriteStore {
    private app: App;
    private readonly filePath: string;
    private names = new Set<string>();
    /** 保持插入顺序，写盘时按收藏先后输出，便于人工查看 */
    private order: string[] = [];
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private saveChain: Promise<void> | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(app: App, manifest: PluginManifest) {
        const dir = manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`;
        this.app = app;
        this.filePath = `${dir}/${FAV_FILE_NAME}`;
    }

    // ===== 生命周期 =====

    async load(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            // 先清上一次「写盘中途被强杀」留下的 tmp：persist 的 catch 只覆盖写盘抛错，
            // 进程被结束/断电时谁都没机会清理，这些文件会一直堆在插件目录里。
            await this.cleanupTempFiles();

            const raw = await this.readIfExists(this.filePath);
            if (raw !== null) {
                try {
                    this.order = parse(raw);
                    this.names = new Set(this.order);
                    return;
                } catch (e) {
                    // 主文件损坏：先试 .bak —— 原子写的「让位」副本，通常就是上一次的完整数据，
                    // 比直接回退成空收藏好得多（收藏是用户资产）。
                    if (await this.recoverFromBak(raw)) return;
                    await this.salvageCorrupted(raw);
                    new Notice(
                        "⚠️ 作者收藏文件已损坏，已回退为空；原文件另存为 .corrupted-*.json（在插件目录内），可手动找回。",
                        12000
                    );
                    console.error("[AuthorFavoriteStore] 收藏文件损坏，已抢救副本:", e);
                    this.names = new Set();
                    this.order = [];
                    return;
                }
            }

            // 主文件不存在：若 .bak 还在（上次写盘在「让位→顶上」之间被打断），恢复它。
            // 旧实现直接当空收藏 → 用户看到「收藏全没了」，其实数据就在隔壁 .bak 里。
            if (await this.recoverFromBak(null)) return;

            this.names = new Set();
            this.order = [];
        } catch (e) {
            console.error("[AuthorFavoriteStore] 加载作者收藏失败，使用空收藏:", e);
            this.names = new Set();
            this.order = [];
        }
    }

    private get bakPath(): string {
        return `${this.filePath}.bak`;
    }

    private async readIfExists(p: string): Promise<string | null> {
        try {
            const adapter = this.app.vault.adapter;
            if (!(await adapter.exists(p))) return null;
            return await adapter.read(p);
        } catch {
            return null;
        }
    }

    /**
     * 从 `.bak` 恢复收藏并把它顶上主文件（恢复后立即 persist，避免下次启动又走一遍）。
     * @param corruptedRaw 主文件原始内容（主文件损坏时传入，用于另存 .corrupted 副本）；主文件缺失传 null
     * @returns 是否成功恢复
     */
    private async recoverFromBak(corruptedRaw: string | null): Promise<boolean> {
        const bak = await this.readIfExists(this.bakPath);
        if (bak === null) return false;
        let names: string[];
        try {
            names = parse(bak);
        } catch {
            return false;
        }
        this.order = names;
        this.names = new Set(names);
        if (corruptedRaw !== null) await this.salvageCorrupted(corruptedRaw);
        console.warn(`[AuthorFavoriteStore] 已从 .bak 恢复 ${names.length} 个作者收藏`);
        new Notice(`已从备份恢复 ${names.length} 个作者收藏。`, 8000);
        // 恢复即落盘：把 .bak 的内容正式写回主文件
        await this.persist();
        return true;
    }

    /**
     * 清理原子写中断残留的临时文件（`author-favorites.json.<rand>.tmp`）。
     * 只删本文件专属的 tmp，不动目录里其它东西；任何失败都静默。
     */
    private async cleanupTempFiles(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            const dir = this.filePath.split("/").slice(0, -1).join("/");
            const listed = await adapter.list(dir);
            const prefix = `${FAV_FILE_NAME}.`;
            for (const p of listed?.files ?? []) {
                const base = p.split("/").pop() ?? "";
                if (!base.startsWith(prefix) || !base.endsWith(".tmp")) continue;
                try {
                    await adapter.remove(p);
                } catch (e) {
                  /* 单个残留删不掉不影响主流程 */
                  swallow('author-favorites:silent', e)
                }
            }
        } catch (e) {
          /* adapter 不支持 list 时跳过清理 */
          swallow('author-favorites:silent', e)
        }
    }

    private async salvageCorrupted(raw: string): Promise<void> {
        try {
            const ts = new Date().toISOString().replace(/[:.]/g, "-");
            const p = `${this.filePath}.corrupted-${ts}.json`;
            if (await this.app.vault.adapter.exists(p)) return;
            await this.app.vault.adapter.write(p, raw);
        } catch (e) {
            console.error("[AuthorFavoriteStore] 抢救损坏收藏副本失败:", e);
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
                console.error("[AuthorFavoriteStore] 订阅回调异常:", e);
            }
        }
    }

    // ===== 查询 =====

    has(name: string): boolean {
        return this.names.has(name);
    }

    /** 收藏顺序（= 收藏先后），用于视图置顶排序 */
    list(): string[] {
        return this.order.slice();
    }

    get count(): number {
        return this.names.size;
    }

    // ===== 修改 =====

    add(name: string): void {
        const n = name.trim();
        if (!n || this.names.has(n)) return;
        this.names.add(n);
        this.order.push(n);
        this.scheduleSave();
    }

    remove(name: string): void {
        const n = name.trim();
        if (!this.names.has(n)) return;
        this.names.delete(n);
        this.order = this.order.filter((x) => x !== n);
        this.scheduleSave();
    }

    /** 切换收藏状态，返回切换后是否收藏 */
    toggle(name: string): boolean {
        if (this.has(name)) {
            this.remove(name);
            return false;
        }
        this.add(name);
        return true;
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
                  swallow('author-favorites:silent', e)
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
            const payload = JSON.stringify({ version: FORMAT_VERSION, authors: this.order }, null, 2);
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
                      swallow('author-favorites:silent', e)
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
                      swallow('author-favorites:silent', e)
                    }
                }
                throw e;
            }
            try {
                if (await adapter.exists(bakPath)) await adapter.remove(bakPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('author-favorites:silent', e)
            }
            this.notifyChange();
        } catch (e) {
            console.error("[AuthorFavoriteStore] 保存作者收藏失败:", e);
            try {
                if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
            } catch (e) {
              /* 忽略清理失败 */
              swallow('author-favorites:silent', e)
            }
        }
    }
}
