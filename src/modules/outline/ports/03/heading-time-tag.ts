/**
 * 时间标记（`%%ht:...%%`）的读写层 —— 悬浮大纲的「时间信息」数据面。
 *
 * 载体决策（见 生成的文档/2026-10-03/悬浮大纲模块方案.md 第 5 节）：
 * 标记写在**标题下一行**，而不是标题行内，也不是插件 sidecar 文件。理由三条：
 *  1. 标题行被污染会直接改变重复检测的核心标题（`utils.ts` 的 `normalize()` 会把
 *     `（1368-1420）` 里的标点全换成空格）→ 同一标题一处写年代一处不写会判成
 *     「相似」假阳性，该判重复的反而判不出。
 *  2. `%%...%%` 在阅读视图不可见，也不进标题索引与链接健康度。
 *  3. 不新增持久化文件 → 避开「第 4 份原子写」带来的备份 / Sync 合并 / 丢数据风险。
 *
 * ⚠️ 写入范式**必须**照抄 `bookmark-store.ts` 的 `writeAnchor`（硬锚点已上线踩过坑）：
 *     cachedRead → split("\n") → splice → vault.modify → shiftLines
 * 漏掉最后一步会导致「插一行标记 = 把所有收藏的行号搞错」。
 */
import { TFile } from "obsidian";
import type { App } from "obsidian";
import {
    readTimeTagAt,
    writeTimeTagAt,
    findOrphanTimeTagLines,
    removeLinesAt,
    isTimeTagLine,
    type TimeTagInfo,
    parseTimeTag,
    buildTimeTagText,
} from "./floating-toc";

/** 依赖的最小接口（避免与 main.ts 循环依赖，仿 doc-banner.ts 的 DocBannerPluginLike） */
export interface TimeTagHost {
    app: App;
    /** 插入/删除标记行后必须通知它偏移行号，否则收藏定位全错 */
    bookmarkStore?: { shiftLines(filePath: string, fromLine: number, delta: number): void } | null;
}

export class HeadingTimeTagService {
    constructor(private host: TimeTagHost) {}

    /**
     * 读某个标题下的时间标记（标记内文本，未做 trim 之外的加工）。
     * @returns null = 该标题没有标记
     */
    async read(file: TFile, headingLine: number): Promise<string | null> {
        const content = await this.host.app.vault.cachedRead(file);
        return readTimeTagAt(content.split("\n"), headingLine);
    }

    /** 读并解析成结构化信息（供浮层显示徽标 / 按年代着色） */
    async readInfo(file: TFile, headingLine: number): Promise<TimeTagInfo | null> {
        const raw = await this.read(file, headingLine);
        if (raw == null) return null;
        const info = parseTimeTag(raw);
        return info.precision === "unknown" && !info.head ? null : info;
    }

    /**
     * 写入/更新/删除某个标题的时间标记。
     * @param text 空串 = 删除该标记行
     * @returns 文件是否真的被改动（未改动时不写盘，也不通知行号偏移）
     */
    async write(file: TFile, headingLine: number, text: string): Promise<boolean> {
        let delta = 0;
        let changed = false;
        await this.host.app.vault.process(file, (content) => {
        	const before = content.split("\n");
        	// 并发打字导致 headingLine 已漂移到普通段落时拒绝写入，防止标记插进正文里
        	if (!/^#{1,6}\s/.test(before[headingLine] || "")) { delta = 0; changed = false; return content; }
        	const res = writeTimeTagAt(before, headingLine, text);
        	if (!res.changed) { delta = 0; changed = false; return content; }
        	changed = true;
        	delta = res.lines.length - before.length;
        	return res.lines.join("\n");
        });
        if (!changed) return false;
        if (delta !== 0) this.host.bookmarkStore?.shiftLines(file.path, headingLine + 1, delta);
        return true;
    }

    /** 删除某个标题的时间标记（等价于 write(file, line, "")） */
    async clear(file: TFile, headingLine: number): Promise<boolean> {
        return this.write(file, headingLine, "");
    }

    /**
     * 扫描孤儿标记行：标题被删后残留的 `%%ht:%%`。
     * @returns 行号数组（升序）
     */
    async scanOrphans(file: TFile): Promise<number[]> {
        const content = await this.host.app.vault.cachedRead(file);
        return findOrphanTimeTagLines(content.split("\n"));
    }

    /**
     * 清理孤儿标记行。
     * @returns 清理掉几行
     */
    async cleanupOrphans(file: TFile): Promise<number> {
        let orphans: number[] = [];
        await this.host.app.vault.process(file, (content) => {
        	const before = content.split("\n");
        	const found = findOrphanTimeTagLines(before);
        	if (found.length === 0) { orphans = []; return content; }
        	orphans = found;
        	return removeLinesAt(before, found).join("\n");
        });
        if (orphans.length === 0) return 0;
        // 从下往上逐个删除行补偿偏移：非相邻多段孤儿各自只影响自己下方的行
        for (let i = orphans.length - 1; i >= 0; i--) {
        	this.host.bookmarkStore?.shiftLines(file.path, orphans[i] + 1, -1);
        }
        return orphans.length;
    }

    /**
     * 一次性读出整篇所有标题的时间标记 → Map<行号, TimeTagInfo>。
     * 浮层每次重建列表都调它，避免每个条目各读一次文件。
     */
    async readAll(file: TFile): Promise<Map<number, TimeTagInfo>> {
        const map = new Map<number, TimeTagInfo>();
        const content = await this.host.app.vault.cachedRead(file);
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
            if (!isTimeTagLine(lines[i])) continue;
            // 上一行必须是标题，否则是孤儿（由 scanOrphans 负责清理，这里不显示）
            const prev = i > 0 ? lines[i - 1].trim() : "";
            const m = /^#{1,6}\s/.exec(prev);
            if (!m) continue;
            const raw = lines[i].trim();
            const inner = raw.slice("%%ht:".length, raw.length - "%%".length);
            const info = parseTimeTag(inner);
            if (info.precision === "unknown" && !info.head) continue;
            map.set(i - 1, info);
        }
        return map;
    }

    /** 把解析结果与标签拼回标记内文本（编辑框里改完标签后回填用） */
    static composeText(info: TimeTagInfo): string {
        return buildTimeTagText(info);
    }
}
