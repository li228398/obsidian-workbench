/**
 * 章节级「不相关」清单（02 章节评分机制 §八 MVP）。
 *
 * 独立 JSON + 原子写（tmp / .bak / rename）+ 防抖 + 串行链 + 损坏抢救，
 * 范式与 book-entry-ignores.ts 一致。键刻意用「文件路径::归一化标题::第 n 次出现」：
 * 不用裸行号（上方插一行就失效），不用纯标题（同名章节会误伤）。
 * 这是用户资产，绝不塞进 data.json 被设置重置清掉。
 */
import { scanHeadings } from "./heading-count";
import {
    normalizeSectionTitle,
    sectionKey,
    sectionTitleNth,
    type SectionHeadingInput,
} from "./section-score";
import { swallow } from './swallow'

export const SECTION_IRRELEVANT_FILE = "section-irrelevant.json";

interface StoredData {
    version: 1;
    keys: string[];
    updatedAt: number;
}

function empty(): StoredData {
    return { version: 1, keys: [], updatedAt: 0 };
}

/** 构造某标题行的稳定键；传入 headings 可避免调用方重复扫描 */
export function buildSectionKey(
    filePath: string,
    lines: string[],
    line: number,
    headings?: SectionHeadingInput[]
): string {
    const hs = headings ?? scanHeadings(lines);
    return sectionKey(filePath, lines[line] ?? "", sectionTitleNth(lines, hs, line));
}

/** 右键入口：光标可能落在章节正文中，取它上方最近的标题行 */
export function buildSectionKeyAtCursor(
    filePath: string,
    lines: string[],
    cursorLine: number
): string {
    const hs = scanHeadings(lines);
    let at = cursorLine;
    for (const h of hs) {
        if (h.line <= cursorLine) at = h.line;
        else break;
    }
    return sectionKey(
        filePath,
        lines[at] ?? "",
        sectionTitleNth(lines, hs, at)
    );
}

export class SectionIrrelevantStore {
    private data: StoredData = empty();
    private keys = new Set<string>();
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    private saveChain: Promise<void> = Promise.resolve();
    private readonly filePath: string;
    private readonly adapter: any;

    constructor(app: any, manifest: any) {
        const dir =
            manifest?.dir ??
            `${app?.vault?.configDir ?? ".obsidian"}/plugins/${manifest?.id ?? "heading-duplicate-detector"}`;
        this.filePath = `${dir}/${SECTION_IRRELEVANT_FILE}`;
        this.adapter = app?.vault?.adapter;
    }

    async load(): Promise<void> {
        try {
            if (!(await this.adapter.exists(this.filePath))) return;
            const raw = await this.adapter.read(this.filePath);
            const parsed = JSON.parse(raw);
            const keys: string[] = Array.isArray(parsed?.keys)
                ? parsed.keys.filter((k: unknown) => typeof k === "string")
                : [];
            this.data = {
                version: 1,
                keys: [...new Set<string>(keys)],
                updatedAt: Number(parsed?.updatedAt) || 0,
            };
            this.keys = new Set(this.data.keys);
        } catch {
            // 损坏文件另存一份再回退空清单，绝不静默丢掉用户资产
            try {
                const bad = await this.adapter.read(this.filePath).catch(() => "");
                await this.adapter.write(
                    `${this.filePath}.corrupted-${Date.now().toString(36)}.json`,
                    bad
                );
            } catch (e) {
              /* 抢救失败也只回退空清单 */
              swallow('section-irrelevant:silent', e)
            }
            this.data = empty();
            this.keys = new Set();
        }
    }

    has(key: string): boolean {
        return this.keys.has(key);
    }

    list(): string[] {
        return [...this.keys];
    }

    /** 切换标记，返回切换后是否仍为「不相关」 */
    toggle(key: string): boolean {
        let marked: boolean;
        if (this.keys.has(key)) {
            this.keys.delete(key);
            marked = false;
        } else {
            this.keys.add(key);
            marked = true;
        }
        this.data = { version: 1, keys: [...this.keys], updatedAt: Date.now() };
        this.scheduleSave();
        return marked;
    }

    private scheduleSave(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.saveNow();
        }, 600);
    }

    saveNow(): Promise<void> {
        this.saveChain = this.saveChain.then(() => this.persist()).catch(() => undefined);
        return this.saveChain;
    }

    private async persist(): Promise<void> {
        const tmp = `${this.filePath}.${Date.now().toString(36)}.tmp`;
        const bak = `${this.filePath}.bak`;
        await this.adapter.write(tmp, JSON.stringify(this.data, null, 2));
        const hadOriginal = await this.adapter.exists(this.filePath);
        if (hadOriginal) await this.adapter.rename(this.filePath, bak);
        try {
            await this.adapter.rename(tmp, this.filePath);
        } catch (err) {
            if (hadOriginal) await this.adapter.rename(bak, this.filePath).catch(() => undefined);
            throw err;
        }
        if (await this.adapter.exists(bak)) await this.adapter.remove(bak);
    }
}
