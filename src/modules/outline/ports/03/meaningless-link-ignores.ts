/**
 * 无意义链接体检的「忽略清单」（2026-11-15 OD-11）。
 *
 * 为什么要它：用户的原话是「很多页码链接都是死链接，根本没有意义也不需要修复，
 * 是我摘录时复制产生的」—— 这类条目每次扫描都会重新出现，而 `suspect` / `emptylabel`
 * 里也混着大量"其实是合理的"误报。没有豁免机制，体检结果永远清不干净。
 *
 * 设计取舍：
 *   · 键 = 文件 + 行号 + 原文片段。**带上原文**是因为同一行可能有两处链接，
 *     只按「文件+行号」忽略会连坐整行；行号变了（上方插行）会失效，用户重新点一次即可
 *     —— 宁可豁免过期，也不要误伤同一位置换了内容的另一条链接。
 *   · 独立文件而不是塞进 data.json：这是用户手工判断出来的**资产**，不能被设置重置清掉。
 *   · 写盘：tmp + rename（拿不到 rename 时退化为直接写），出错只 console，不阻断体检。
 */
import { App, PluginManifest } from "obsidian";
import { swallow } from './swallow'

export const ML_IGNORE_FILE = "meaningless-link-ignores.json";
const FORMAT_VERSION = 1;
const SAVE_DEBOUNCE_MS = 600;

export interface MlIgnoreItem {
    key: string;
    filePath: string;
    /** 0 基行号；-1 = 没有行号（[[wiki]] 断链来自 metadataCache） */
    line: number;
    /** 忽略时的链接原文，仅供管理列表辨认 */
    text: string;
    ignoredAt: number;
}

interface MlIgnoreData {
    version: number;
    items: MlIgnoreItem[];
}

function emptyData(): MlIgnoreData {
    return { version: FORMAT_VERSION, items: [] };
}

/** 忽略键：文件 + 行号 + 原文前 60 字 */
export function mlIgnoreKey(filePath: string, line: number, text: string): string {
    return `${filePath}::${line}::${String(text ?? "").slice(0, 60)}`;
}

export class MlIgnoreStore {
    private app: App;
    private readonly filePath: string;
    private data: MlIgnoreData = emptyData();
    private saveTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(app: App, manifest: PluginManifest) {
        const dir = `${manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`}/cache/outline`;
        this.app = app;
        this.filePath = `${dir}/${ML_IGNORE_FILE}`;
    }

    async load(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            if (!(await adapter.exists(this.filePath))) {
                this.data = emptyData();
                return;
            }
            const raw = await adapter.read(this.filePath);
            const probe = JSON.parse(raw) as unknown;
            const obj = (probe ?? {}) as Partial<MlIgnoreData>;
            const list = Array.isArray(obj.items) ? obj.items : [];
            const items: MlIgnoreItem[] = [];
            const seen = new Set<string>();
            for (const it of list) {
                if (!it || typeof it !== "object") continue;
                const r = it as Partial<MlIgnoreItem>;
                const filePath = typeof r.filePath === "string" ? r.filePath : "";
                const text = typeof r.text === "string" ? r.text : "";
                const line = typeof r.line === "number" ? Math.floor(r.line) : -1;
                if (!filePath) continue;
                const key = mlIgnoreKey(filePath, line, text);
                if (seen.has(key)) continue;
                seen.add(key);
                items.push({
                    key,
                    filePath,
                    line,
                    text,
                    ignoredAt: typeof r.ignoredAt === "number" ? r.ignoredAt : Date.now(),
                });
            }
            this.data = { version: FORMAT_VERSION, items };
        } catch (e) {
            console.error("[MlIgnoreStore] 忽略清单读取失败，按空清单处理:", e);
            this.data = emptyData();
        }
    }

    has(key: string): boolean {
        return this.data.items.some((it) => it.key === key);
    }

    list(): MlIgnoreItem[] {
        return this.data.items.slice();
    }

    get size(): number {
        return this.data.items.length;
    }

    /** 忽略一条（幂等） */
    add(filePath: string, line: number, text: string): void {
        const key = mlIgnoreKey(filePath, line, text);
        if (this.has(key)) return;
        this.data.items.push({ key, filePath, line, text, ignoredAt: Date.now() });
        this.scheduleSave();
    }

    /** 撤销一条；返回是否真的删掉了 */
    remove(key: string): boolean {
        const i = this.data.items.findIndex((it) => it.key === key);
        if (i < 0) return false;
        this.data.items.splice(i, 1);
        this.scheduleSave();
        return true;
    }

    private scheduleSave(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.persist();
        }, SAVE_DEBOUNCE_MS);
    }

    private async persist(): Promise<void> {
        const adapter = this.app.vault.adapter;
        const payload = JSON.stringify(this.data, null, 2);
        const dir = this.filePath.split("/").slice(0, -1).join("/");
        const tmp = `${this.filePath}.${Date.now().toString(36)}.tmp`;
        try {
            if (dir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
            await adapter.write(tmp, payload);
            try {
                await adapter.rename(tmp, this.filePath);
            } catch {
                // 某些同步盘不允许 rename 覆盖：退化为直接写
                await adapter.write(this.filePath, payload);
                if (await adapter.exists(tmp)) await adapter.remove(tmp);
            }
        } catch (e) {
            console.error("[MlIgnoreStore] 忽略清单保存失败:", e);
            try {
                if (await adapter.exists(tmp)) await adapter.remove(tmp);
            } catch (e) {
              /* 清理失败忽略 */
              swallow('meaningless-link-ignores:silent', e)
            }
        }
    }
}
