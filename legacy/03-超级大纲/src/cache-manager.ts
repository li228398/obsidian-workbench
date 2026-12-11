import { Plugin, Notice } from "obsidian";
import type { HeadingIndex } from "./heading-index";
import type { SerializedIndex } from "./types";
import { isStarvedCache } from "./cache-integrity";
import {
    DEFAULT_MAX_ENTRIES_PER_TITLE,
    normalizeMaxEntriesPerTitle,
} from "./index-limits";
import { swallow } from './swallow'

/**
 * 缓存管理器（2.0.41 从 main.ts 抽离）
 * 负责索引缓存的读写、尺寸优化、版本兼容与统计标记。
 * 使用通用的 adapter.read/write + JSON.parse/stringify，不依赖
 * adapter.readJson/writeJson（部分 Obsidian 适配器未实现该方法）。
 */
export class CacheManager {
    private plugin: Plugin;
    private headingIndex: HeadingIndex;
    /** 缓存文件名（位于插件目录下） */
    private readonly cacheFileName = "heading-index-cache.json";
    /** 旧版遗留字段是否已检查过（避免每次保存都读一次 data.json） */
    private legacyFieldChecked = false;

    constructor(plugin: Plugin, headingIndex: HeadingIndex) {
        this.plugin = plugin;
        this.headingIndex = headingIndex;
    }

    private get dir(): string | null {
        return this.plugin.manifest.dir ?? null;
    }

    private get cachePath(): string | null {
        const d = this.dir;
        return d ? `${d}/${this.cacheFileName}` : null;
    }

    /** 启动后加载缓存；返回 true 表示缓存有效已载入，false 表示需全量重建 */
    async load(): Promise<boolean> {
        await this.cleanupTempFile();
        const start = performance.now();
        let cache = await this.readFile();
        if (!cache) {
            const data = (await this.plugin.loadData()) ?? {};
            cache = (data as Record<string, unknown>)?.headingIndexCache as
                | Record<string, unknown>
                | null;
        }
        if (cache) {
            // 完整性校验：合法但「饥饿」的缓存（只覆盖少数文件）比损坏更危险——
            // 版本/指纹都匹配、启动检查只查「是否为 0」，会被当完好缓存加载，
            // 之后重复检测静默遗漏大部分标题（2026-10-24 实测事故：62/605 文件）。
            const pool = (cache as Record<string, unknown>).stringPool;
            if (Array.isArray(pool)) {
                const candidates = this.headingIndex.countCandidateFiles();
                if (isStarvedCache(pool.length, candidates)) {
                    console.warn(
                        `[HDD] 索引缓存覆盖文件过少（${pool.length}/${candidates}），判为饥饿缓存，放弃加载并全量重建`,
                    );
                    this.headingIndex.reset();
                    this.headingIndex.cacheLoadedFrom = "rebuild";
                    this.headingIndex.cacheMissCount++;
                    return false;
                }
            }
            try {
                this.headingIndex.deserialize(cache as unknown as SerializedIndex);
                this.headingIndex.cacheLoadedFrom = "cache";
                this.headingIndex.lastCacheLoadDurationMs = Math.round(performance.now() - start);
                this.headingIndex.cacheHitCount++;
                this.headingIndex.setIgnoredTitlesFromHeadings(
                    (this.plugin as any).settings.ignoredHeadings ?? []
                );
                // 同步兼容字符串列表
                const s = (this.plugin as any).settings;
                s.ignoredTitles = (s.ignoredHeadings ?? []).map(
                    (h: any) => h.coreTitle || h.target
                );
                // v2.0.47 修复：缓存成功加载后强制 markReady（避免 deserialize 失败分支遗留 ready=false）
                this.headingIndex.markReady();
                // S5：缓存里不存领域标记，后台补扫一次（不改缓存格式、不阻塞启动）
                void this.headingIndex.refreshDomainH1s();
                (this.plugin as any).highlighter?.invalidate();
                return true;
            } catch (e) {
                console.warn("加载缓存索引失败，将全量重建:", e);
                // H2 修复：失败必须把索引恢复到干净的空状态，
                // 否则可能残留"非空但残缺"的数据，被上层误判为有效缓存而永不重建。
                this.headingIndex.reset();
                this.headingIndex.cacheLoadedFrom = "rebuild";
                this.headingIndex.cacheMissCount++;
                return false;
            }
        }
        this.headingIndex.cacheLoadedFrom = "none";
        this.headingIndex.cacheMissCount++;
        return false;
    }

    /** 序列化并写盘（含尺寸优化 + 清理旧 data.json 字段） */
    async save(): Promise<void> {
        if (!this.cachePath) return;
        // 防「重建中被序列化」：全量重建中途 coreToInfos 已清空、正在重填，
        // 此刻保存会把半个索引写盘；那份缓存版本/指纹都合法，下次启动会被当完好缓存
        // 加载 → 重复检测静默遗漏大部分标题（2026-10-24 实测事故，62/605 文件）。
        // 正确做法：跳过本次保存，磁盘上保留上一份完整缓存，等重建完成后再存。
        if (this.headingIndex.isBuilding()) {
            console.warn("[HDD] 全量重建进行中，跳过本次索引缓存保存（避免写入半个索引）");
            return;
        }
        const serialized = this.headingIndex.serialize();
        const optimized = this.optimize(serialized as unknown as Record<string, unknown>);
        const tmpPath = `${this.cachePath}.tmp`;
        try {
            // H2 修复：原子写——先写临时文件再 rename，避免写盘被中断（崩溃/退出）
            // 留下截断的 JSON，导致下次启动解析失败或解析出残缺索引。
            await this.plugin.app.vault.adapter.write(tmpPath, JSON.stringify(optimized));
            if (await this.plugin.app.vault.adapter.exists(this.cachePath)) {
                await this.plugin.app.vault.adapter.remove(this.cachePath);
            }
            // R2 收尾：Windows 下 rename 偶发 ENOENT（杀软/索引器短暂占用），重试一次再放弃。
            let renamed = false;
            for (let attempt = 0; attempt < 2 && !renamed; attempt++) {
                try {
                    await this.plugin.app.vault.adapter.rename(tmpPath, this.cachePath);
                    renamed = true;
                } catch (e) {
                    if (attempt === 1) throw e;
                    await new Promise((resolve) => setTimeout(resolve, 80));
                }
            }
            this.headingIndex.cacheSavedAt = Date.now();
        } catch (e) {
            console.warn("写入索引缓存文件失败:", e);
            // 清理可能残留的临时文件，避免下次启动读到半成品
            try {
                if (await this.plugin.app.vault.adapter.exists(tmpPath)) {
                    await this.plugin.app.vault.adapter.remove(tmpPath);
                }
            } catch (e) {
              /* 忽略 */
              swallow('cache-manager:silent', e)
            }
        }

        // 清理 data.json 中残留的旧 headingIndexCache 字段（若曾用旧格式存储）。
        // 性能：该字段一旦清理就不会再现，无需每次保存都读一遍 data.json
        // （原先每次保存缓存都会额外触发一次 data.json 全量读取与 JSON 解析）。
        if (!this.legacyFieldChecked) {
            this.legacyFieldChecked = true;
            try {
                const existing = (await this.plugin.loadData()) ?? {};
                if ("headingIndexCache" in existing) {
                    const cleaned = { ...existing };
                    delete (cleaned as Record<string, unknown>).headingIndexCache;
                    await this.plugin.saveData(cleaned);
                }
            } catch {
                this.legacyFieldChecked = false; // 失败则下次保存时重试
                /* 清理失败不阻断主流程 */
            }
        }
    }

    /** 删除磁盘上的索引缓存文件（含残留临时文件），下次重建时从零生成。
     *  用于怀疑缓存损坏/口径错乱时强制刷新（设置页「清除缓存文件并重建」按钮调用）。 */
    async clearCacheFile(): Promise<void> {
        if (!this.cachePath) return;
        try {
            if (await this.plugin.app.vault.adapter.exists(this.cachePath)) {
                await this.plugin.app.vault.adapter.remove(this.cachePath);
            }
        } catch (e) {
            console.warn("删除索引缓存文件失败:", e);
        }
        await this.cleanupTempFile();
    }

    /** #11 可观测性：返回缓存文件大小（KB，未写盘返回 0） */
    async getCacheSizeKB(): Promise<number> {
        if (!this.cachePath) return 0;
        try {
            if (await this.plugin.app.vault.adapter.exists(this.cachePath)) {
                const stat = await this.plugin.app.vault.adapter.stat(this.cachePath);
                return stat ? Math.round((stat.size / 1024) * 10) / 10 : 0;
            }
        } catch (e) {
          /* 忽略 */
          swallow('cache-manager:silent', e)
        }
        return 0;
    }

    /** 清理上次写盘中断残留的临时文件，避免下次启动读到半成品缓存 */
    private async cleanupTempFile(): Promise<void> {
        if (!this.cachePath) return;
        const tmpPath = `${this.cachePath}.tmp`;
        try {
            if (await this.plugin.app.vault.adapter.exists(tmpPath)) {
                await this.plugin.app.vault.adapter.remove(tmpPath);
            }
        } catch (e) {
          /* 忽略 */
          swallow('cache-manager:silent', e)
        }
    }

    private async readFile(): Promise<Record<string, unknown> | null> {
        if (!this.cachePath) return null;
        try {
            if (await this.plugin.app.vault.adapter.exists(this.cachePath)) {
                const raw = await this.plugin.app.vault.adapter.read(this.cachePath);
                return JSON.parse(raw) as Record<string, unknown>;
            }
        } catch (e) {
            console.warn("读取索引缓存文件失败:", e);
        }
        return null;
    }

    /**
     * 缓存尺寸优化：压缩每个标题的冗余条目数、限制相似组数量。
     * 防止缓存随仓库规模线性膨胀。
     *
     * v2026.11.03：单标题条数上限从硬编码 50 改为**可设置项**（默认 2000），
     * 并且**裁过就必须留痕**（truncatedTitles）——
     * 旧实现静默丢弃超出部分，真实库实测「摘要」出现 768 次 → 只剩 50 条 →
     * 重启后重复浏览器只显示 50 处，用户误以为"已经查干净"，实际漏报 718 处。
     * 现在：① 默认上限足以覆盖真实库；② 真裁了会在 UI 上标「已截断」，不再静默。
     */
    private optimize(cache: Record<string, unknown>): Record<string, unknown> {
        const limit = this.getMaxEntriesPerTitle();
        const MAX_SIMILAR_GROUPS = 200; // 最多保留 200 个相似组

        const result: Record<string, unknown> = { ...cache };
        /** 被裁掉的标题 → 裁前总条数（留痕，供 UI 提示） */
        const truncated: Record<string, number> = {};

        const trim = (field: string) => {
            const map = result[field];
            if (map && typeof map === "object") {
                const m = map as Record<string, unknown[]>;
                for (const key of Object.keys(m)) {
                    if (Array.isArray(m[key]) && m[key].length > limit) {
                        truncated[key] = m[key].length;
                        m[key] = m[key].slice(0, limit);
                    }
                }
            }
        };
        // #2 缓存瘦身：exactMap 不再序列化，仅 coreToInfos 承载标题数据
        trim("coreToInfos");

        if (
            Array.isArray(result.similarGroups) &&
            result.similarGroups.length > MAX_SIMILAR_GROUPS
        ) {
            const groups = result.similarGroups as string[][];
            groups.sort((a, b) => b.length - a.length);
            result.similarGroups = groups.slice(0, MAX_SIMILAR_GROUPS);
        }

        // 留痕：写盘值以本次实际裁剪结果为准，同时回填到索引（供 UI 即时显示）
        result.truncatedTitles = truncated;
        this.headingIndex.setTruncatedTitles(truncated);
        const nTruncated = Object.keys(truncated).length;
        if (nTruncated > 0) {
            console.warn(
                `[HDD] ${nTruncated} 个标题超过单标题上限 ${limit} 条，已裁剪（重复浏览器会标「已截断」）`
            );
        }

        return result;
    }

    /**
     * 单标题条数上限：优先取插件设置；取不到（老 data.json / 测试桩）回落到默认值 2000。
     */
    private getMaxEntriesPerTitle(): number {
        const raw = (this.plugin as unknown as { settings?: { maxEntriesPerTitle?: unknown } })
            ?.settings?.maxEntriesPerTitle;
        return normalizeMaxEntriesPerTitle(raw ?? DEFAULT_MAX_ENTRIES_PER_TITLE);
    }
}
