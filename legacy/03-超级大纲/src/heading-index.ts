import { DEFAULT_SIMILARITY_THRESHOLD } from "./similarity-metrics";
import { App, TFile, HeadingCache } from "obsidian";
import { collectDomainH1s, type DomainH1 } from "./domain-heading";
import { HeadingInfo, SerializedIndex, IgnoredHeading, SerializedHeadingTuple } from "./types";
import { normalize, cleanTitle, diceCoefficient, computeAliasKeys, bigramsOf, diceFromBigrams } from "./utils";
import { decodeHeadingTuple, encodeHeadingTuple } from "./heading-index-codec";
import { safeCompileUserRegex } from "./regex-safety";
import { isPluginGeneratedCache } from "./backup-md";
import { isHealthReportCache } from "./health/health-report";
import {
    DEFAULT_MAX_ENTRIES_PER_TITLE,
    normalizeMaxEntriesPerTitle,
} from "./index-limits";

/** 引用式作品渲染笔记带 frontmatter 豁免标记：大纲索引/重复检测跳过它。 */
function isWorkbenchExemptCache(cache: { frontmatter?: Record<string, unknown> } | null | undefined): boolean {
    const v = cache?.frontmatter?.["workbench-rc-exempt"];
    return v === true || v === "true";
}
/**
 * 缓存格式版本（H2 修复）。
 * 每次序列化结构（含 position/normalized 等瘦身字段的口径）变更时递增。
 * 与缓存中记录的 version 不一致 → 一律丢弃并全量重建，
 * 避免旧格式缓存被新代码读出"结构合法但语义错误"的索引。
 * 旧缓存无此字段（undefined）→ 视为版本不符，会重建一次（一次性代价，换取正确性）。
 *
 * v3（2026-10-09 缓存瘦身）：coreToInfos 由对象改为**紧凑元组**，且不再落盘 normalized / coreTitle
 *   （二者加载时重建：normalized=normalize(original)、coreTitle=Map key）。见 `heading-index-codec.ts`。
 */
export const CACHE_FORMAT_VERSION = 3;

/**
 * E-3d（2026-12-06）：候选生成的「枢纽 token」判定。
 * 倒排表长度超过 `max(64, 桶内标题数 × 10%)` 的 token 不参与候选生成。
 * 依据：这类 token（"管理""笔记"等高频 bigram、被大量标题复用的通用词）覆盖几乎整个桶，
 * 由它产生的候选对绝大多数会被 dice 淘汰；只共享它的两个标题即便被漏掉，也几乎不可能是真相似。
 * 这是**会改召回**的剪枝，真值观测量见 `src/perf/bench-index.cjs` 与修改日志。
 */
const HEADING_COMMON_TOKEN_MIN_LIST = 64;
const HEADING_COMMON_TOKEN_RATIO = 0.1;

export class HeadingIndex {
    private app: App;
    private exactMap: Map<string, HeadingInfo[]> = new Map();
    private similarGroups: Array<Set<string>> = [];
    /** S5：领域容器 H1（filePath → [{line,id}]）。派生信息，不落盘缓存；缓存恢复后由 refreshDomainH1s() 补扫。 */
    private domainH1ByFile: Map<string, DomainH1[]> = new Map();
    /* title → group index in similarGroups; rebuilt together with similarGroups */
    private titleToSimilarGroupIndex: Map<string, number> = new Map();
    private coreToInfos: Map<string, HeadingInfo[]> = new Map();
    private dirtyFlag: boolean = false;
    private excludePatterns: RegExp[] = [];
    private allHeadings: HeadingInfo[] = [];
    private fileHeadings: Map<string, HeadingInfo[]> = new Map();
    private similarTitlesCache: Set<string> = new Set();
    private excludeSet: Set<string> = new Set();
    private ignoredTitles: Set<string> = new Set();
    private similarityThreshold: number = DEFAULT_SIMILARITY_THRESHOLD;
    private enableSimilarity: boolean = true;
    private enableAutoClean: boolean = false;
    /** 索引版本号：每次索引内容结构性变更（重建/增量更新/加载缓存/忽略变更）时递增，
     *  供高亮器检测是否需要重新装饰编辑器。 */
    private indexVersion: number = 0;
    private cleanSeparators: string = "| - —— – ·";
    private maxClusteringItems: number = 50000;
    /**
     * 单个标题在缓存里最多保留多少条记录（超出部分被裁掉）。
     * v2026.11.03：旧实现硬编码 50，真实库实测「摘要」出现 768 次 → 缓存只剩 50 条
     * → 重启后重复浏览器只显示 50 处，**漏报 718 处**且用户毫无察觉。
     * 现改为可设置项，默认 2000（见 index-limits.ts）。
     */
    private maxEntriesPerTitle: number = DEFAULT_MAX_ENTRIES_PER_TITLE;
    /**
     * 被上限裁掉的标题 → 裁**前**的总条数。
     * 由 CacheManager.optimize() 在写盘时回填；用于在 UI 上标「已截断」，
     * 杜绝"静默漏报"（用户以为查干净了，其实漏了一大片）。
     */
    private truncatedTitles: Map<string, number> = new Map();
    private minTitleLength: number = 5;
    /** 默认检测 H1~H3（# / ## / ###），与 DEFAULT_SETTINGS 保持一致 */
    private minHeadingLevel: number = 1;
    private maxHeadingLevel: number = 3;
    /** 排除同一文档内的重复/相似（如网页导出导致同文档 H1/H2 相同） */
    private excludeSameFile: boolean = false;
    /** v2.0.51：是否检测同一文档内的重复标题（复制同一文档多个相同标题时标记）。
     *  与 excludeSameFile 解耦：excludeSameFile 控制"跨文档重复是否排除自身文件"，
     *  本开关单独控制"本文件内重复是否也算重复"。 */
    private detectSameFileDuplicates: boolean = true;
    private excludeRegexPatterns: RegExp[] = [];
    private statusCallback: ((msg: string, progress?: number) => void) | null = null;
    /** v2.0.47 ready 由 false 转 true 时回调，用于通知视图强制刷新（修复"缓存加载后索引长期未就绪"） */
    private readyListeners: Array<() => void> = [];

    /** 忽略规则：文件夹/文件名模式 */
    private ignoreFolderPatterns: RegExp[] = [];
    private ignoreFilePatterns: RegExp[] = [];
    private ignoreTitleRegex: RegExp[] = [];
    private ignoreTitlePatternsSrc: string[] = [];
    /** 是否把日期型标题（如 `2026-09-05 星期六`、`2026年9月5日`）排除出重复检测 */
    private ignoreDateHeadings: boolean = false;
    /** 被忽略的标题前缀列表（标题以其中任一开头则排除），如"文章"、"卡片" */
    private ignoreTitlePrefixes: string[] = [];
    private ignorePrefixSet: Set<string> = new Set();

    /**
     * 别名核心键 -> 规范 coreTitle 集合（缺口 C）。
     * 例如 "人民网评：xxx" 与 "xxx" 归一后不同，但二者别名都含 "xxx"，
     * 通过 aliasMap 把二者桥接为同一规范键，避免"以为没收录其实已收录"。
     * 仅用于跨文档 exact 兜底匹配，不参与相似聚类。
     */
    private aliasMap = new Map<string, Set<string>>();

    /** 缺口 C：别名桥接匹配总开关（对应设置 aliasMatching） */
    private aliasMatching = true;

    /** #1 frontmatter title 识别总开关（对应设置 frontmatterTitle） */
    private frontmatterTitle = false;
    /** S7 正文级查重总开关（对应设置 bodyDuplicateCheck） */
    private enableBodyCheck = true;
    /** S7 单次正文分析最多读取的文件数（命中过多时截断，避免搜索卡顿） */
    private static readonly MAX_BODY_SCAN_FILES = 12;
    /** S7 正文分析读盘并发上限 */
    private static readonly BODY_SCAN_CONCURRENCY = 8;

    /** 索引是否已构建完成（供外部查询，如状态栏/粘贴判定） */
    private ready = false;

    /** 缓存来源标记：本次启动是从缓存加载 / 全量重建 / 无缓存，供状态栏面板展示 */
    cacheLoadedFrom: "cache" | "rebuild" | "none" = "none";
    /** 上次缓存写盘时间戳（ms），供状态栏面板展示 */
    cacheSavedAt = 0;

    // ===== #11 可观测性埋点 =====
    /** 上次全量重建的耗时（ms），未重建过为 0 */
    lastRebuildDurationMs = 0;
    /** 上次缓存加载的耗时（ms），未加载过为 0 */
    lastCacheLoadDurationMs = 0;
    /** 累计全量重建次数（启动期内） */
    rebuildCount = 0;
    /** P3-4：重建进行中守卫，避免并发/重复触发导致主线程被多次占满 */
    private rebuildPromise: Promise<void> | null = null;
    /** 累计缓存命中次数（启动期内） */
    cacheHitCount = 0;
    /** 累计缓存未命中（需重建）次数（启动期内） */
    cacheMissCount = 0;
    /**
     * 上一次正文级查重的读盘失败计数（默认 0）。
     * 存在的意义：worker 里读文件失败历来是 `catch { continue }` 静默吞掉——
     * 仿真桩缺 API 时整套正文查重会「不报错、恒不出组」，名存实亡（2026-10-24 踩过）。
     * 计数器让这种腐烂变聋：仿真/诊断断言它为 0。
     */
    bodyScanReadFailures = 0;

    constructor(app: App) {
        this.app = app;
    }

    setStatusCallback(cb: (msg: string, progress?: number) => void) {
        this.statusCallback = cb;
    }

    /**
     * v2.0.47：手动将索引标记为"已就绪"。
     *
     * 用途：缓存反序列化（deserialize）只会填充数据结构，但历史上没有置 ready，
     * 导致 isReady() 长期返回 false，从而搜索模态/字数视图/状态栏「本文 N 处已收录」/
     * 粘贴提示全部短路为"未就绪"。此方法由 cache-manager.load() 在反序列化
     * 成功后调用，统一把 ready 标志归位，并通知已注册的视图刷新回调。
     */
    markReady(): void {
        const wasReady = this.ready;
        this.ready = true;
        // v2.0.47 修复：bump 索引版本，强制所有 CodeMirror 编辑器 ViewPlugin 在
        // 下次 update 时重算装饰。否则 deserialize 后 indexVersion 仍为 0，编辑器
        // 在插件加载时已消费过版本 0 的空装饰，之后不会再触发 buildDecorations，
        // 导致"索引已就绪但编辑器标题不高亮"（字数视图/搜索因各自刷新机制正常）。
        this.indexVersion++;
        // 仅在 false→true 边沿触发刷新通知，避免重复启动时无谓 rerender
        if (!wasReady) {
            for (const cb of this.readyListeners) {
                try { cb(); } catch (e) { console.warn("ready listener error:", e); }
            }
        }
    }

    /**
     * v2.0.47：注册 ready 边沿回调（false→true 时触发一次）。
     * 多次注册会按序调用，全部先注册再一次性触发。
     */
    onReadyChange(cb: () => void): void {
        this.readyListeners.push(cb);
        // 如果当前已经 ready，立即触发（避免插件启动顺序导致 listener 错过事件）
        if (this.ready) {
            try { cb(); } catch (e) { console.warn("ready listener error:", e); }
        }
    }

    updateSettings(settings: {
        excludePatterns: string[];
        excludeRegexPatterns?: string[];
        minTitleLength?: number;
        minHeadingLevel?: number;
        maxHeadingLevel?: number;
        excludeSameFile?: boolean;
        detectSameFileDuplicates?: boolean;
        similarityThreshold: number;
        enableSimilarityDetection: boolean;
        enableAutoClean: boolean;
        cleanSeparators: string;
        maxClusteringItems: number;
        /** 单标题缓存条数上限（可设置项，v2026.11.03）。省略时用默认值 2000。 */
        maxEntriesPerTitle?: number;
        ignoreFolderPatterns?: string[];
        ignoreFilePatterns?: string[];
        ignoreTitlePatterns?: string[];
        ignoreDateHeadings?: boolean;
        ignoreTitlePrefixes?: string[];
        aliasMatching?: boolean;
        frontmatterTitle?: boolean;
        bodyDuplicateCheck?: boolean;
    }) {
        this.similarityThreshold = settings.similarityThreshold;
        this.enableSimilarity = settings.enableSimilarityDetection;
        if (!this.enableSimilarity) {
            this.similarTitlesCache.clear();
            this.titleToSimilarGroupIndex.clear();
        }
        this.enableAutoClean = settings.enableAutoClean;
        this.cleanSeparators = settings.cleanSeparators;
        this.maxClusteringItems = settings.maxClusteringItems;
        this.maxEntriesPerTitle = normalizeMaxEntriesPerTitle(
            settings.maxEntriesPerTitle ?? DEFAULT_MAX_ENTRIES_PER_TITLE
        );
        this.minTitleLength = settings.minTitleLength ?? 5;
        this.minHeadingLevel = settings.minHeadingLevel ?? 1;
        this.maxHeadingLevel = settings.maxHeadingLevel ?? 3;
        this.excludeSameFile = settings.excludeSameFile ?? false;
        this.detectSameFileDuplicates = settings.detectSameFileDuplicates ?? true;
        this.aliasMatching = settings.aliasMatching ?? true;
        this.frontmatterTitle = settings.frontmatterTitle ?? false;
        this.enableBodyCheck = settings.bodyDuplicateCheck ?? true;

        this.excludePatterns = settings.excludePatterns
            .map(p => {
                if (p.startsWith("/") && p.endsWith("/") && p.length > 2) {
                    // 用户直接写的正则 → 走安全编译（拒绝 ReDoS 高危写法）
                    return safeCompileUserRegex(p.slice(1, -1), "");
                }
                const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                return new RegExp("^" + escaped.replace(/\\\*/g, ".*") + "$", "i");
            })
            .filter((r): r is RegExp => r !== null);

        // 编译正则排除规则
        // ReDoS 防护：用户自填正则一律走 safeCompileUserRegex（拒绝灾难性回溯写法）
        this.excludeRegexPatterns = (settings.excludeRegexPatterns ?? [])
            .map(p => safeCompileUserRegex(p, "i"))
            .filter((r): r is RegExp => r !== null);

        // 编译忽略文件夹/文件模式
        this.ignoreFolderPatterns = this.compileGlobPatterns(settings.ignoreFolderPatterns ?? []);
        this.ignoreFilePatterns = this.compileGlobPatterns(settings.ignoreFilePatterns ?? []);

        // 编译"忽略标题（正则）"规则：每行一条正则，匹配则该类标题不参与检测（与手动忽略等效）
        this.ignoreTitlePatternsSrc = settings.ignoreTitlePatterns ?? [];
        this.ignoreTitleRegex = this.ignoreTitlePatternsSrc
            .map(p => safeCompileUserRegex(p, "i"))
            .filter((r): r is RegExp => r !== null);

        // 忽略日期型标题开关
        this.ignoreDateHeadings = settings.ignoreDateHeadings ?? false;
        // 忽略标题前缀：标题以任一前缀开头则排除
        this.ignoreTitlePrefixes = settings.ignoreTitlePrefixes ?? [];
        this.ignorePrefixSet = new Set(
            this.ignoreTitlePrefixes.map(p => p.trim()).filter(Boolean)
        );
    }

    /** 将通配符模式编译为正则 */
    private compileGlobPatterns(patterns: string[]): RegExp[] {
        return patterns
            .map(p => {
                const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                return new RegExp(escaped.replace(/\\\*/g, ".*"), "i");
            });
    }

    /** 检查文件路径是否应被忽略（按文件夹/文件名模式） */
    private isFileIgnored(filePath: string): boolean {
        if (this.ignoreFolderPatterns.some(re => re.test(filePath))) return true;
        if (this.ignoreFilePatterns.some(re => re.test(filePath))) return true;
        return false;
    }

    private isExcluded(heading: string): boolean {
        return this.excludePatterns.some(re => re.test(heading));
    }

    /** 检查标题是否匹配正则排除规则 */
    private isExcludedByRegex(heading: string): boolean {
        return this.excludeRegexPatterns.some(re => re.test(heading));
    }

    /** 检查标题长度是否不足 */
    private isTooShort(heading: string): boolean {
        if (this.minTitleLength <= 0) return false;
        // 统计实际可见字符数（中日韩字符计1，英文单词计1，忽略空白）
        const stripped = heading.trim();
        if (!stripped) return true;
        return [...stripped].length < this.minTitleLength;
    }

    /**
     * 判断标题是否为"日期型"：整行基本就是一个日期，可能带星期/分隔符/空白。
     * 用于把"文件系统层级用标题表达"时的日期分组维度（如 `# 2026-09-05 星期六`）排除出重复检测。
     */
    private isDateHeading(heading: string): boolean {
        const s = heading.trim();
        if (!s) return false;
        const datePart = "\\d{4}\\s*[-/.年]\\s*\\d{1,2}\\s*[-/.月]\\s*\\d{1,2}\\s*[日号]?";
        const re = new RegExp(
            "^" + datePart +
            "(?:\\s*(?:周[一二三四五六日天]|星期[一二三四五六日天]))?" +
            "(?:\\s*[-–—·:|].*)?\\s*$"
        );
        return re.test(s);
    }

    /** 判断标题是否以被忽略的前缀开头（覆盖卡片/模板固定开头的标题） */
    private startsWithIgnorePrefix(heading: string): boolean {
        if (this.ignorePrefixSet.size === 0) return false;
        const s = heading.trim();
        for (const p of this.ignorePrefixSet) {
            if (s.startsWith(p)) return true;
        }
        return false;
    }

    /**
     * Full rebuild of the heading index from all markdown files.
     */
    async buildFull(): Promise<void> {
        // P3-4：并发重建守卫——已有重建在跑则直接复用其结果，避免主线程被多次占满
        if (this.rebuildPromise) return this.rebuildPromise;
        this.rebuildPromise = this.doBuildFull();
        try {
            return await this.rebuildPromise;
        } finally {
            this.rebuildPromise = null;
        }
    }

    /**
     * 是否正处于全量重建中（coreToInfos 已清空、正在逐文件重填）。
     * 缓存保存必须避开这个窗口：此刻序列化会把**半个索引**写盘，
     * 而那份缓存版本/指纹都合法，下次启动会被当完好缓存加载 → 静默遗漏大部分标题
     * （2026-10-24 实测事故）。CacheManager.save() 靠此方法做守卫。
     */
    isBuilding(): boolean {
        return this.rebuildPromise !== null;
    }

    /**
     * 估算「本应进索引」的文件数：有标题、未被忽略、非收藏备份的 md。
     * 供缓存加载时的饥饿判定用（缓存覆盖的文件数远低于它 → 缓存不可信）。
     * 口径与 indexFile 的准入口径一致，过滤逻辑只此一处，避免两处漂移。
     */
    countCandidateFiles(): number {
        const files = this.app.vault.getMarkdownFiles();
        let n = 0;
        for (const file of files) {
            if (this.isFileIgnored(file.path)) continue;
            const cache = this.app.metadataCache.getFileCache(file);
            if (!cache?.headings?.length) continue;
            if (isPluginGeneratedCache(cache)) continue;
            if (isHealthReportCache(cache)) continue; // 体检报告笔记不自指（3.0 序 8）
            if (isWorkbenchExemptCache(cache)) continue; // 引用式作品渲染笔记：查重豁免
            n++;
        }
        return n;
    }

    /**
     * 缓存与全库「对账」：把「有标题但不在索引里」的文件补进来，返回补录文件数。
     *
     * 为什么必须有这一步（2026-10-25 实测事故）：插件停用 / Obsidian 关闭期间整个目录被
     * 拷入库，不会产生任何 create 事件；下次启动只会 load 缓存，**从不与真实文件集合对账**。
     * 测试库实测：缓存覆盖 313 个文件，库里有可索引标题的文件 484 个（差 171 个 / 715 条标题），
     * 而饥饿比例 313/518 = 0.604 高于 0.5 阈值 → 判为「完好缓存」直接加载，
     * 重复检测静默漏掉约 29% 标题，用户只看到「明明重复却不显示」。
     *
     * 与 countCandidateFiles 的区别：那个只数个数（给饥饿判定用），这里要逐文件路径去补录。
     * 准入判断与 indexFile 保持一致（忽略规则 / 收藏备份 / 是否有标题或 frontmatter title）。
     */
    async indexMissingCandidateFiles(): Promise<number> {
        // 全量重建在飞时不必对账：重建本身会扫全库，这里再扫一遍只会重复劳动
        if (this.isBuilding()) return 0;
        const files = this.app.vault.getMarkdownFiles();
        let added = 0;
        for (const file of files) {
            if (this.isFileIgnored(file.path)) continue;
            if (this.fileHeadings.has(file.path)) continue;
            const cache = this.app.metadataCache.getFileCache(file);
            if (isPluginGeneratedCache(cache)) continue;
            if (isHealthReportCache(cache)) continue; // 体检报告笔记不自指（3.0 序 8）
            if (isWorkbenchExemptCache(cache)) continue; // 引用式作品渲染笔记：查重豁免
            const fmTitle = (cache?.frontmatter && typeof cache.frontmatter.title === "string")
                ? (cache.frontmatter.title as string).trim()
                : "";
            if (!cache?.headings?.length && !fmTitle) continue;
            await this.indexFile(file);
            // 只把「真的产出了条目」的文件算补录成功；标题全被过滤的文件下次启动会再扫一遍，
            // 但那只读内存里的 metadataCache，代价可忽略（换的是不引入额外状态）。
            if (this.fileHeadings.has(file.path)) added++;
        }
        return added;
    }

    private async doBuildFull(): Promise<void> {
        const start = performance.now();
        this.indexVersion++;
        this.statusCallback?.("Indexing headings...", 0);
        this.exactMap.clear();
        this.coreToInfos.clear();
        this.aliasMap.clear();
        this.similarGroups = [];
        this.titleToSimilarGroupIndex.clear();
        this.allHeadings = [];
        this.fileHeadings.clear();
        this.excludeSet.clear();
        // v2026.11.03：全量重建后旧的"裁剪留痕"作废（本次数据是全的）
        this.truncatedTitles.clear();

        const files = this.app.vault.getMarkdownFiles();
        const totalFiles = files.length;

        let processed = 0;
        const batchSize = 50;

        for (let i = 0; i < files.length; i += batchSize) {
            const batch = files.slice(i, i + batchSize);

            for (const file of batch) {
                await this.indexFile(file);
                processed++;
            }

            const progress = Math.min(100, Math.round((processed / totalFiles) * 50));
            this.statusCallback?.(`Indexing headings ${processed}/${totalFiles}...`, progress);
            await this.yieldToUI();
        }

        // 索引时直接维护 exactMap / coreToInfos，无需二次重建
        this.statusCallback?.("Building exact match index...", 50);
        await this.yieldToUI();

        // Build similar groups
        if (this.enableSimilarity) {
            this.statusCallback?.("Clustering similar headings...", 55);
            await this.buildSimilarGroups();
        }

        this.statusCallback?.("Indexing complete!", 100);
        this.dirtyFlag = false;
        this.ready = true;
        this.lastRebuildDurationMs = Math.round(performance.now() - start);
        this.rebuildCount++;
        this.cacheLoadedFrom = "rebuild";
    }

    /**
     * P3-4：后台空闲重建——在浏览器空闲时段分块执行，最大化降低对 UI 的抢占。
     * 内部仍走 buildFull 的并发守卫，重复调用会被合并。适合设置变更后非紧急的重建。
     */
    rebuildInBackground(): void {
        const idle = (window as any).requestIdleCallback
            ?? ((cb: () => void) => setTimeout(cb, 200));
        idle(() => { this.buildFull().catch((e) => console.warn("background rebuild error:", e)); });
    }

    /** 将单个标题增量加入 exactMap / coreToInfos / aliasMap */
    private addHeadingToMaps(info: HeadingInfo): void {
        const key = info.coreTitle;
        let arr = this.exactMap.get(key);
        if (!arr) { arr = []; this.exactMap.set(key, arr); }
        arr.push(info);
        let c = this.coreToInfos.get(key);
        if (!c) { c = []; this.coreToInfos.set(key, c); }
        c.push(info);
        this.registerAliases(info);
    }

    /** 将单个标题的别名键登记到 aliasMap（缺口 C：桥接"人民网评：xxx" 与 "xxx"） */
    private registerAliases(info: HeadingInfo): void {
        this.registerAliasesInto(this.aliasMap, info);
    }

    /**
     * 把一条标题的别名键登记到**指定** aliasMap。
     * 反序列化需要构建到局部 map（构建成功后再一次性提交），故抽出可指定目标的底层实现，
     * 保证"从缓存加载"与"增量登记"两条路径的别名口径完全一致。
     *
     * 注意：normalized 在序列化时可能因与 coreTitle 相同而被省略，此处必须兜底，
     * 否则 computeAliasKeys 拿到 undefined 会直接抛错、拖垮整个缓存加载。
     */
    private registerAliasesInto(aliasMap: Map<string, Set<string>>, info: HeadingInfo): void {
        const aliases = computeAliasKeys(
            info.original ?? info.coreTitle,
            info.normalized || info.coreTitle,
            this.enableAutoClean,
            this.cleanSeparators
        );
        for (const a of aliases) {
            if (a === info.coreTitle) continue; // 自身主键不必登记
            let set = aliasMap.get(a);
            if (!set) { set = new Set(); aliasMap.set(a, set); }
            set.add(info.coreTitle);
        }
    }

    /** 将单个标题从 exactMap / coreToInfos / aliasMap 中移除 */
    private removeHeadingFromMaps(info: HeadingInfo): void {
        const key = info.coreTitle;
        const arr = this.exactMap.get(key);
        if (arr) {
            const idx = arr.indexOf(info);
            if (idx >= 0) arr.splice(idx, 1);
            if (arr.length === 0) this.exactMap.delete(key);
        }
        const c = this.coreToInfos.get(key);
        if (c) {
            const idx = c.indexOf(info);
            if (idx >= 0) c.splice(idx, 1);
            if (c.length === 0) this.coreToInfos.delete(key);
        }
        this.unregisterAliases(info);
    }

    /** 从 aliasMap 移除单个标题登记的别名（引用计数式：仅当无其他标题使用才删键） */
    private unregisterAliases(info: HeadingInfo): void {
        const aliases = computeAliasKeys(
            info.original,
            info.normalized,
            this.enableAutoClean,
            this.cleanSeparators
        );
        for (const a of aliases) {
            if (a === info.coreTitle) continue;
            const set = this.aliasMap.get(a);
            if (!set) continue;
            set.delete(info.coreTitle);
            if (set.size === 0) this.aliasMap.delete(a);
        }
    }

    /**
     * Index a single file's headings.
     */
    private async indexFile(file: TFile): Promise<void> {
        // 按文件夹/文件名模式忽略整个文件
        if (this.isFileIgnored(file.path)) return;

        const cache = this.app.metadataCache.getFileCache(file);
        // 收藏备份 md（含用户复制的 -9/10 等副本，frontmatter 都带 outline-bookmark-backup）
        // 不进索引——快照里的人名/书名标题会互相"重复"，还会和真笔记撞车（如"刘红芹"）。
        if (isPluginGeneratedCache(cache)) return;
        if (isHealthReportCache(cache)) return; // 体检报告笔记不自指（3.0 序 8）
        if (isWorkbenchExemptCache(cache)) return; // 引用式作品渲染笔记：查重豁免
        const fmTitle = (cache?.frontmatter && typeof cache.frontmatter.title === "string")
            ? (cache.frontmatter.title as string).trim()
            : "";
        if (!cache?.headings?.length && !fmTitle) return;

        const headings = cache?.headings ?? [];

        // S5：领域容器 H1 下一行带 %%hd-domain:<id>%%。只对含 H1 的文件读一次正文
        // （cachedRead 走 Obsidian 内存缓存），读不到就降级按原逻辑，不影响其它功能。
        if (headings.some(h => h.level === 1)) {
            try {
                const text = await this.app.vault.cachedRead(file);
                const ds = collectDomainH1s(text.split(/\r?\n/));
                if (ds.length) this.domainH1ByFile.set(file.path, ds);
                else this.domainH1ByFile.delete(file.path);
            } catch {
                this.domainH1ByFile.delete(file.path);
            }
        } else {
            this.domainH1ByFile.delete(file.path);
        }

        for (let i = 0; i < headings.length; i++) {
            const h = headings[i];
            const original = h.heading;

            if (this.isExcluded(original)) {
                this.excludeSet.add(`${file.path}::${original}`);
                continue;
            }

            // 正则排除规则
            if (this.isExcludedByRegex(original)) {
                this.excludeSet.add(`${file.path}::${original}`);
                continue;
            }

            // 最短标题长度过滤
            if (this.isTooShort(original)) {
                continue;
            }

            // 正则匹配忽略标题：匹配则该类标题不参与检测（与手动"忽略"等效）
            if (this.ignoreTitleRegex.some(re => re.test(original))) {
                continue;
            }

            // 忽略日期型标题（如 `# 2026-09-05 星期六`）：文件系统层级用标题表达时，日期只是分组维度
            if (this.ignoreDateHeadings && this.isDateHeading(original)) {
                continue;
            }

            // 忽略以指定前缀开头的标题（如"文章"、"卡片"、"📌"）：覆盖卡片/模板固定开头的标题
            if (this.startsWithIgnorePrefix(original)) {
                continue;
            }

            // 标题等级过滤：仅在 [minHeadingLevel, maxHeadingLevel] 区间内的标题参与重复判定
            if (h.level < this.minHeadingLevel || h.level > this.maxHeadingLevel) {
                continue;
            }

            const normalized = normalize(original);
            let coreTitle: string;
            if (this.enableAutoClean) {
                coreTitle = cleanTitle(normalized, this.cleanSeparators);
            } else {
                coreTitle = normalized;
            }

            const contentRange = this.calculateContentRange(headings, i);

            const info: HeadingInfo = {
                original,
                normalized,
                coreTitle,
                level: h.level,
                filePath: file.path,
                position: {
                    startLine: h.position.start.line,
                    startCol: h.position.start.col,
                    endLine: h.position.end.line,
                    endCol: h.position.end.col,
                },
                contentRange,
            };

            this.allHeadings.push(info);
            this.addHeadingToMaps(info);
            let fh = this.fileHeadings.get(file.path);
            if (!fh) {
                fh = [];
                this.fileHeadings.set(file.path, fh);
            }
            fh.push(info);
        }

        // #1 frontmatter title 识别：把 YAML frontmatter 的 title 作为额外标题纳入索引，
        // 参与跨文档重复判定（不渲染编辑器高亮，但会被 paste/状态栏/搜索/字数视图命中）。
        if (fmTitle && this.frontmatterTitle && !this.isTooShort(fmTitle) &&
            !this.ignoreTitleRegex.some(re => re.test(fmTitle)) &&
            !(this.ignoreDateHeadings && this.isDateHeading(fmTitle)) &&
            !this.startsWithIgnorePrefix(fmTitle) &&
            !this.isFileIgnored(file.path)) {
            const normalized = normalize(fmTitle);
            const coreTitle = this.enableAutoClean ? cleanTitle(normalized, this.cleanSeparators) : normalized;
            const info: HeadingInfo = {
                original: fmTitle,
                normalized,
                coreTitle,
                level: 1,
                filePath: file.path,
                position: { startLine: 0, startCol: 0, endLine: 0, endCol: 0 },
                from: "frontmatter",
            };
            this.allHeadings.push(info);
            this.addHeadingToMaps(info);
            let fh = this.fileHeadings.get(file.path);
            if (!fh) {
                fh = [];
                this.fileHeadings.set(file.path, fh);
            }
            fh.push(info);
        }
    }

    /**
     * Calculate the content range (start/end lines) for a heading.
     */
    private calculateContentRange(
        headings: HeadingCache[],
        currentIndex: number
    ): { startLine: number; endLine: number } {
        const currentHeading = headings[currentIndex];
        const currentLevel = currentHeading.level;
        const currentStartLine = currentHeading.position.start.line;

        // Find the next heading at same or higher level
        for (let j = currentIndex + 1; j < headings.length; j++) {
            const next = headings[j];
            if (next.level <= currentLevel) {
                return {
                    startLine: currentStartLine + 1,
                    endLine: next.position.start.line - 1,
                };
            }
        }

        // Fallback: to end of file
        return {
            startLine: currentStartLine + 1,
            endLine: -1,
        };
    }

    /**
     * Build similar groups using bucketed Dice coefficient clustering.
     */
    private async buildSimilarGroups(): Promise<void> {
        this.indexVersion++;
        this.similarGroups = [];
        this.titleToSimilarGroupIndex.clear();

        const uniqueCoreTitles = new Map<string, HeadingInfo[]>();
        for (const [key, infos] of this.coreToInfos) {
            // S5：领域 H1 不参与相似组（否则不同领域的容器名会互相聚成「相似重复」）
            const active = infos.filter(i => !this.isDomainContainer(i.filePath, i.position.startLine));
            if (active.length > 0) {
                uniqueCoreTitles.set(key, active);
            }
        }

        const titles = Array.from(uniqueCoreTitles.keys());
        
        if (titles.length === 0) return;
        if (titles.length > this.maxClusteringItems) {
            console.warn(`Heading Duplicate Detector: Too many unique titles (${titles.length}), skipping similarity clustering`);
            return;
        }

        // Bucket by length range
        const buckets = new Map<string, string[]>();
        for (const title of titles) {
            const len = title.length;
            let bucketKey: string;
            if (len <= 5) bucketKey = "1-5";
            else if (len <= 10) bucketKey = "6-10";
            else if (len <= 20) bucketKey = "11-20";
            else if (len <= 40) bucketKey = "21-40";
            else if (len <= 80) bucketKey = "41-80";
            else bucketKey = "81+";

            if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
            buckets.get(bucketKey)!.push(title);
        }

        // Sub-bucket large buckets by first character
        const finalBuckets: string[][] = [];
        for (const bucket of buckets.values()) {
            if (bucket.length <= 200) {
                finalBuckets.push(bucket);
            } else {
                const subBuckets = new Map<string, string[]>();
                for (const title of bucket) {
                    const firstChar = title.charAt(0);
                    if (!subBuckets.has(firstChar)) subBuckets.set(firstChar, []);
                    subBuckets.get(firstChar)!.push(title);
                }
                for (const sub of subBuckets.values()) {
                    if (sub.length > 0) finalBuckets.push(sub);
                }
            }
        }

        // Union-Find within each bucket
        const parent = new Map<string, string>();
        // P1 修复：原先是递归版 find，遇到长链（同首字大桶里连续归并）会层层递归，
        // 链长上千即有爆栈风险，而相似聚类一旦抛错会导致整组标题都不参与相似检测。
        // 改为迭代 + 路径压缩。
        const find = (x: string): string => {
            if (!parent.has(x)) parent.set(x, x);
            let r = x;
            while (parent.get(r) !== undefined && parent.get(r) !== r) {
                r = parent.get(r)!;
            }
            let cur = x;
            while (parent.get(cur) !== undefined && parent.get(cur) !== cur && parent.get(cur) !== r) {
                const nxt = parent.get(cur)!;
                parent.set(cur, r);
                cur = nxt;
            }
            return r;
        };
        const union = (a: string, b: string) => {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent.set(ra, rb);
        };

        let comparisons = 0;
        let batchComparisons = 0;
        const YIELD_INTERVAL = 5000; // 每 5000 次比较让出一次主线程
        const totalBuckets = finalBuckets.length || 1;

        for (let bi = 0; bi < finalBuckets.length; bi++) {
            const bucket = finalBuckets[bi];
            const n = bucket.length;

            // B2 修复：原实现对每个 bucket 做 O(n²) 两两 dice 比较。
            // 现用 token 倒排索引做候选剪枝：仅为"共享至少一个 token（词或字符 bigram）"
            // 的标题对调用 diceCoefficient，把比较次数从 O(n²) 降到 O(n·k)。
            // dice 仍作为最终判定，因此聚类结果与原来完全一致，仅更快。
            if (n > 1) {
                const candidates = this.buildCandidatePairs(bucket);
                // E-3b（2026-12-06）：同一标题会和几十上百个候选配对，原实现每对都重切两遍 bigram。
                // 这里按 bucket 预切一次（bucket 内标题互不相同，且不同 bucket 不互相比较），语义完全等价。
                const bigramCache = new Map<string, Set<string>>();
                const bgOf = (t: string): Set<string> => {
                    let s = bigramCache.get(t);
                    if (!s) {
                        s = bigramsOf(t);
                        bigramCache.set(t, s);
                    }
                    return s;
                };
                for (const [a, partners] of candidates) {
                    const setA = bgOf(a);
                    for (const b of partners) {
                        if (a >= b) continue; // 每对无序标题只判定一次（union 对称）
                        const setB = bgOf(b);
                        // E-3d（2026-12-06）：上界剪枝，**不改结果**。
                        // dice ≤ 2·min(|A|,|B|)/(|A|+|B|)，连上界都到不了阈值的一对必然不成组，
                        // 直接跳过交集计算（长度差很多的两串在这里就被挡掉）。
                        const sA = setA.size;
                        const sB = setB.size;
                        if (sA === 0 || sB === 0) continue;
                        if ((2 * (sA < sB ? sA : sB)) / (sA + sB) < this.similarityThreshold) continue;
                        const coeff = diceFromBigrams(a, b, setA, setB);
                        if (coeff >= this.similarityThreshold) union(a, b);
                        comparisons++;
                        batchComparisons++;
                    }
                    // 大桶内让出主线程，避免长时间 UI 冻结
                    if (batchComparisons >= YIELD_INTERVAL) {
                        batchComparisons = 0;
                        await this.yieldToUI();
                    }
                }
            }

            const progress = 55 + Math.round(((bi + 1) / totalBuckets) * 40);
            this.statusCallback?.(`Clustering similar headings...`, progress);
            // 每个 bucket 处理完后也让出主线程
            await this.yieldToUI();
        }

        // Collect groups
        const groupMap = new Map<string, Set<string>>();
        for (const title of titles) {
            const root = find(title);
            if (!groupMap.has(root)) groupMap.set(root, new Set());
            groupMap.get(root)!.add(title);
        }

        this.similarGroups = Array.from(groupMap.values())
            .filter(group => group.size > 1);

        // 重建 O(1) 反向索引：title → group index
        this.titleToSimilarGroupIndex.clear();
        for (let gi = 0; gi < this.similarGroups.length; gi++) {
            for (const title of this.similarGroups[gi]) {
                this.titleToSimilarGroupIndex.set(title, gi);
            }
        }

        // 构建 O(1) 查找缓存，加速 isSimilarDuplicate / getDuplicateStatus
        this.similarTitlesCache = new Set<string>();
        for (const group of this.similarGroups) {
            for (const title of group) this.similarTitlesCache.add(title);
        }

        this.statusCallback?.(`Found ${this.similarGroups.length} similar groups`, 95);
    }

    /**
     * B2 修复：基于 token 倒排索引生成候选相似对。
     * 把每个标题规范化为「词 token + 字符 bigram」集合，token→titles 倒排，
     * 再为每个标题收集"共享任一 token"的其它标题。这样只需对真正可能相似的
     * 候选对做 dice 比较，整体比较次数从 O(n²) 降到 O(n·k)。
     *
     * E-3d（2026-12-06，用户点头）：倒排表过长的 token（"管理""笔记"这类高频 bigram、
     * 以及被大量标题复用的词）**不参与候选生成**。这类 token 的倒排表几乎是整个桶，
     * 由它产生的候选对几乎全部会被 dice 淘汰，属于纯浪费。
     * 阈值取「桶内 10%，且不少于 64 条」：只砍真正的大枢纽，长尾 token 全部保留。
     *
     * ⚠ 这是**会改召回**的剪枝（只共享一个枢纽 token 的标题不再配对），不是等价重构。
     */
    private buildCandidatePairs(bucket: string[]): Map<string, Set<string>> {
        const n = bucket.length;
        const tokenToTitles = new Map<string, string[]>();
        // E-3b：原实现对每个标题调用两次 tokensOf（建倒排一次、收候选一次），这里复用同一份。
        const tokensByTitle = new Map<string, string[]>();
        for (const t of bucket) {
            const toks = HeadingIndex.tokensOf(t);
            tokensByTitle.set(t, toks);
            for (const tok of toks) {
                let arr = tokenToTitles.get(tok);
                if (!arr) {
                    arr = [];
                    tokenToTitles.set(tok, arr);
                }
                arr.push(t);
            }
        }
        const commonLimit = Math.max(HEADING_COMMON_TOKEN_MIN_LIST, Math.floor(n * HEADING_COMMON_TOKEN_RATIO));
        const result = new Map<string, Set<string>>();
        for (const t of bucket) {
            const cands = new Set<string>();
            for (const tok of tokensByTitle.get(t) ?? []) {
                const list = tokenToTitles.get(tok);
                if (!list || list.length > commonLimit) continue; // 枢纽 token 不生成候选
                for (const other of list) {
                    if (other !== t) cands.add(other);
                }
            }
            result.set(t, cands);
        }
        return result;
    }

    /** 标题 → token 集合：词（按非词字符切分）+ 字符 bigram（覆盖 CJK 复合词） */
    private static tokensOf(t: string): string[] {
        const norm = t.toLowerCase();
        const out = new Set<string>();
        const words = norm.split(/[^一-龥a-z0-9]+/i).filter(w => w.length > 0);
        for (const w of words) out.add(w);
        // 字符 bigram 兜底/增强：保证"苹果手机"与"苹果电脑"因共享 bigram "苹果"被纳入候选
        for (let i = 0; i + 1 < norm.length; i++) out.add(norm.slice(i, i + 2));
        return Array.from(out);
    }

    // ===== Query Methods =====

    /** S5：按文件 + 行号判定，绝不按标题文本 —— 真有一篇叫《联邦司法》的文章不能被误伤。 */
    isDomainContainer(filePath: string, line: number): boolean {
        const ds = this.domainH1ByFile.get(filePath);
        return !!ds && ds.some(d => d.line === line);
    }

    /** S5：某文件的领域容器 H1（作者汇总「按领域分组」用）。 */
    getDomainH1s(filePath: string): ReadonlyArray<DomainH1> {
        return this.domainH1ByFile.get(filePath) ?? [];
    }

    /** S5：全库领域容器 H1，扁平化成带 filePath 的数组。 */
    getAllDomainH1s(): Array<DomainH1 & { filePath: string }> {
        const out: Array<DomainH1 & { filePath: string }> = [];
        for (const [filePath, ds] of this.domainH1ByFile) {
            for (const d of ds) out.push({ ...d, filePath });
        }
        return out;
    }

    /**
     * S5：从缓存恢复后补扫领域标记（缓存里不存这个派生信息，故不改缓存格式、不 bump 版本）。
     * 后台执行，每 40 篇让出一次事件循环；读失败只降级，不影响其它功能。
     */
    async refreshDomainH1s(): Promise<void> {
        const paths = new Set<string>();
        for (const h of this.allHeadings) {
            if (h.level === 1) paths.add(h.filePath);
        }
        let n = 0;
        for (const p of paths) {
            const f = this.app.vault.getAbstractFileByPath(p);
            if (!f) continue;
            try {
                const text = await this.app.vault.cachedRead(f as TFile);
                const ds = collectDomainH1s(text.split(/\r?\n/));
                if (ds.length) this.domainH1ByFile.set(p, ds);
                else this.domainH1ByFile.delete(p);
            } catch {
                this.domainH1ByFile.delete(p);
            }
            if (++n % 40 === 0) await this.yieldToUI();
        }
    }

    getExactDuplicates(coreTitle: string): HeadingInfo[] {
        const arr = this.exactMap.get(coreTitle) ?? [];
        // S5：领域容器 H1 不贡献重复条目；所有基于本方法的编辑器角标 / 横幅 / 状态栏自动生效。
        if (!this.domainH1ByFile.size) return arr;
        return arr.filter(i => !this.isDomainContainer(i.filePath, i.position.startLine));
    }

    /**
     * v2.0.51：本文件内重复检测。返回与给定标题 coreTitle 相同、且同属 filePath 的
     * 其它标题位置（排除调用者传入的自身行号），用于"复制同一文档内多个相同标题"时
     * 仍能标记为重复。与 excludeSameFile（跨文档是否排除自身）解耦：无论跨文档如何配置，
     * 本文件内重复都可单独开关（见 detectSameFileDuplicates）。
     *
     * @param filePath 当前文件
     * @param coreTitle 归一后的 coreTitle
     * @param excludeLine 自身行号（0-based），用于排除自己
     */
    sameFileDuplicates(
        filePath: string,
        coreTitle: string,
        excludeLine: number
    ): HeadingInfo[] {
        return (this.exactMap.get(coreTitle) ?? []).filter(
            (i) => i.filePath === filePath && i.position.startLine !== excludeLine
        );
    }

    /** v2.0.51：读取"同文档重复检测"开关状态（供字数视图判定用） */
    detectSameFileDuplicatesEnabled(): boolean {
        return this.detectSameFileDuplicates;
    }

    /**
     * 公开查询：给定一个"原始标题"，返回它在库内的完整命中情况。
     * 统一走归一化 → autoClean → 精确/别名兜底链路，供搜索模态等外部入口复用，
     * 避免调用方自行猜测 coreTitle 的归一规则。
     *
     * @param original 用户输入的原始标题（未归一化）
     * @param excludePath 可选，排除该路径下的命中（如查"当前文件之外"的重复）
     * @returns kind: "exact" | "similar" | "alias" | null；hits 为命中的 HeadingInfo（已排除 excludePath）
     */
    searchTitle(
        original: string,
        excludePath?: string
    ): { kind: "exact" | "similar" | "alias" | "substring" | null; hits: HeadingInfo[] } {
        const normalized = normalize(original);
        const coreTitle = this.enableAutoClean
            ? cleanTitle(normalized, this.cleanSeparators)
            : normalized;

        const filter = (arr: HeadingInfo[]): HeadingInfo[] =>
            excludePath ? arr.filter((i) => i.filePath !== excludePath) : arr;

        // 1) 精确
        const exact = filter(this.getExactDuplicates(coreTitle));
        if (exact.length > 0) {
            return { kind: "exact", hits: exact };
        }

        // 2) 别名桥接兜底（exact 层级）
        if (this.aliasMatching) {
            const canonicalKeys = new Set<string>();
            const direct = this.aliasMap.get(coreTitle);
            if (direct) for (const k of direct) canonicalKeys.add(k);
            const aliases = computeAliasKeys(original, normalized, this.enableAutoClean, this.cleanSeparators);
            for (const a of aliases) {
                const set = this.aliasMap.get(a);
                if (set) for (const k of set) canonicalKeys.add(k);
            }
            for (const k of canonicalKeys) {
                if (k === coreTitle) continue;
                const r = filter(this.exactMap.get(k) ?? []);
                if (r.length > 0) return { kind: "alias", hits: r };
            }
        }

        // 3) 相似
        if (this.enableSimilarity) {
            const similar = filter(this.getSimilarGroup(coreTitle));
            if (similar.length > 0) {
                return { kind: "similar", hits: similar };
            }
        }

        // 4) 子串包含匹配（S6）：库内某标题包含查询词，或查询词包含某标题。
        //    用于「人民网评」查到所有《人民网评：xxx》这类场景。结果标注为 substring，
        //    与 exact/similar 分级展示；限制上限避免超短查询词（如"的"）爆炸。
        if (coreTitle.length >= 2) {
            const subHits: HeadingInfo[] = [];
            const seen = new Set<string>();
            const MAX_SUB = 200;
            outer: for (const key of this.coreToInfos.keys()) {
                if (!(key.includes(coreTitle) || coreTitle.includes(key))) continue;
                const arr = this.coreToInfos.get(key) ?? [];
                for (const info of arr) {
                    if (excludePath && info.filePath === excludePath) continue;
                    const k = `${info.filePath}::${info.position.startLine}`;
                    if (seen.has(k)) continue;
                    seen.add(k);
                    subHits.push(info);
                    if (subHits.length >= MAX_SUB) break outer;
                }
            }
            if (subHits.length > 0) return { kind: "substring", hits: subHits };
        }

        return { kind: null, hits: [] };
    }

    /**
     * S7 正文级查重：给定某 coreTitle，读取其精确/相似命中的全部标题所在文件正文，
     * 计算正文指纹并按指纹分组，找出「标题不同、但正文内容高度一致」的摘录组
     * （典型场景：同一段微信摘录被不同人起了不同标题分别保存）。
     * 仅对 enableBodyCheck 开启且命中 ≥ 2 才工作，避免无谓读盘。
     * @returns 正文重复组（每组 ≥ 2 条且 coreTitle 不完全相同）
     */
    async getBodyDuplicateAnalysis(coreTitle: string): Promise<HeadingInfo[][]> {
        this.bodyScanReadFailures = 0;
        if (!this.enableBodyCheck) return [];
        const related: HeadingInfo[] = [...this.getExactDuplicates(coreTitle)];
        if (this.enableSimilarity) related.push(...this.getSimilarGroup(coreTitle));
        // 去重（按 文件::行号）
        const seen = new Set<string>();
        const unique = related.filter((i) => {
            const k = `${i.filePath}::${i.position.startLine}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
        if (unique.length < 2) {
            this.bodyScanReadFailures = 0;
            return [];
        }

        // 性能：命中过多时只取前 N 个参与正文比对，避免一次搜索触发大量文件读取
        const scanList = unique.slice(0, HeadingIndex.MAX_BODY_SCAN_FILES);

        // 性能：限并发读盘而非串行 await（多命中时串行等待会明显拖慢搜索响应）
        const entries: { info: HeadingInfo; fp: string }[] = [];
        let cursor = 0;
        const worker = async (): Promise<void> => {
            while (cursor < scanList.length) {
                const info = scanList[cursor++];
                const file = this.app.vault.getAbstractFileByPath(info.filePath);
                if (!(file instanceof TFile)) continue;
                let content: string;
                try {
                    // 用 cachedRead：同一批搜索/正文比对常重复命中同一文件，read() 每次都真读盘
                    content = await this.app.vault.cachedRead(file);
                } catch {
                    // 不再静默：计数供仿真/诊断断言（桩 API 不齐时整套查重会名存实亡）
                    this.bodyScanReadFailures++;
                    continue;
                }
                const fp = this.bodyFingerprint(this.extractBodyText(content, info));
                if (!fp) continue;
                entries.push({ info, fp });
            }
        };
        const workerCount = Math.min(HeadingIndex.BODY_SCAN_CONCURRENCY, scanList.length);
        const workers: Promise<void>[] = [];
        for (let i = 0; i < workerCount; i++) workers.push(worker());
        await Promise.all(workers);

        const byFp = new Map<string, HeadingInfo[]>();
        for (const e of entries) {
            const arr = byFp.get(e.fp);
            if (arr) arr.push(e.info);
            else byFp.set(e.fp, [e.info]);
        }

        const groups: HeadingInfo[][] = [];
        for (const arr of byFp.values()) {
            if (arr.length < 2) continue;
            // 仅保留"标题不同"的正文重复组（S7 核心：标题不同但内容相同）
            const distinctTitles = new Set(arr.map((i) => i.coreTitle));
            if (distinctTitles.size >= 2) groups.push(arr);
        }
        return groups;
    }

    /** 抽取某标题章节的正文文本（基于 contentRange，兜底到标题下一行到文件末） */
    private extractBodyText(content: string, info: HeadingInfo): string {
        const lines = content.split("\n");
        const from = info.contentRange?.startLine ?? info.position.startLine + 1;
        let to = info.contentRange?.endLine ?? -1;
        if (to < 0 || to >= lines.length) to = lines.length - 1;
        if (from > to || from < 0) return "";
        return lines.slice(from, to + 1).join("\n");
    }

    /** 正文指纹：去除空白+小写后做 djb2 哈希，并附长度分桶，降低"前缀不同但整体相近"的漏判 */
    private bodyFingerprint(body: string): string {
        const norm = body.replace(/\s+/g, "").toLowerCase();
        if (norm.length < 20) return "";
        let h = 5381;
        for (let i = 0; i < norm.length; i++) {
            // P1 修复：原先写作 `h = (h * 33) ^ c`，乘积累积到 2^53 之后失去精度，
            // XOR 进去的低位在下一轮乘法里被抹平 → 长正文的指纹实际只由开头几个字符决定，
            // 大段不同的正文可能算出同一个指纹（正文查重误报）。imul 保证按 32 位整数回绕。
            h = (Math.imul(h, 33) ^ norm.charCodeAt(i)) >>> 0;
        }
        const lenBucket = Math.floor(norm.length / 200);
        return `${lenBucket}:${(h >>> 0).toString(16)}`;
    }

    getSimilarGroup(coreTitle: string): HeadingInfo[] {
        if (!this.enableSimilarity) return [];

        const idx = this.titleToSimilarGroupIndex.get(coreTitle);
        if (idx === undefined) return [];

        const group = this.similarGroups[idx];
        const result: HeadingInfo[] = [];
        for (const title of group) {
            const infos = this.coreToInfos.get(title);
            if (infos) result.push(...infos);
        }
        return result;
    }

    /** 返回与指定标题相似的其他标题（用于合并导出；merge-exporter 依赖此方法） */
    getSimilarTitles(coreTitle: string): string[] {
        if (!this.enableSimilarity) return [];
        const idx = this.titleToSimilarGroupIndex.get(coreTitle);
        if (idx === undefined) return [];
        const res: string[] = [];
        for (const t of this.similarGroups[idx]) {
            if (t !== coreTitle) res.push(t);
        }
        return res;
    }

    /**
     * Get all headings related to the given heading.
     * Priority: exact duplicates > similar group > empty.
     * Deduplicates by (filePath, startLine) to avoid returning the same heading twice
     * when it appears in both exactMap and similarGroup.
     */
    getAllRelated(coreTitle: string): HeadingInfo[] {
        const seen = new Set<string>();
        const result: HeadingInfo[] = [];

        const addUnique = (infos: HeadingInfo[]) => {
            for (const info of infos) {
                const key = `${info.filePath}::${info.position.startLine}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    result.push(info);
                }
            }
        };

        // Exact duplicates first
        const exact = this.getExactDuplicates(coreTitle);
        addUnique(exact);

        if (exact.length <= 1 && this.enableSimilarity) {
            // If no exact duplicates, try similar group
            const similar = this.getSimilarGroup(coreTitle);
            addUnique(similar);
        }

        return result;
    }

    isExactDuplicate(coreTitle: string): boolean {
        const infos = this.exactMap.get(coreTitle);
        return infos !== undefined && infos.length > 1;
    }

    isSimilarDuplicate(coreTitle: string): boolean {
        if (!this.enableSimilarity) return false;
        if (this.isExactDuplicate(coreTitle)) return false;
        return this.similarTitlesCache.has(coreTitle);
    }

    getDuplicateStatus(coreTitle: string): "exact" | "similar" | "none" {
        if (this.isExactDuplicate(coreTitle)) return "exact";
        if (this.isSimilarDuplicate(coreTitle)) return "similar";
        return "none";
    }

    /**
     * 返回某 coreTitle 被判为重复的人类可读「判定依据」，供 UI tooltip 展示，
     * 让用户看懂为什么标红：是完全重复（同名跨 N 文件），还是相似标题（最高相似度多少、阈值多少）。
     * 仅 exact / similar 两种；别名桥接是内部匹配细节，不在此暴露。
     */
    getDuplicateReason(coreTitle: string): { kind: "exact" | "similar" | "none"; text: string } {
        if (!this.ready) return { kind: "none", text: "" };
        if (this.isExactDuplicate(coreTitle)) {
            const all = this.exactMap.get(coreTitle) ?? [];
            const files = new Set(all.map((i) => i.filePath));
            return {
                kind: "exact",
                text: `完全重复：库内 ${all.length} 处同名，跨 ${files.size} 个文件（标题文本归一后完全一致）`,
            };
        }
        if (this.isSimilarDuplicate(coreTitle)) {
            const group = this.getSimilarGroup(coreTitle);
            let maxCoeff = 0;
            for (const other of group) {
                if (other.coreTitle === coreTitle) continue;
                const c = this.getSimilarity(coreTitle, other.coreTitle);
                if (c > maxCoeff) maxCoeff = c;
            }
            const pct = Math.round(maxCoeff * 100);
            const thr = Math.round(this.similarityThreshold * 100);
            return {
                kind: "similar",
                text: `相似标题：与同组其他标题最高相似度约 ${pct}%（判定阈值 ${thr}%），并非完全同名`,
            };
        }
        return { kind: "none", text: "" };
    }

    /**
     * 判断某个标题是否在「其它文件」中存在重复/相似（跨文档）。
     * 与高亮器 cross 判定一致：要求存在不同于 currentPath 的文件出现该标题。
     * @returns "exact" | "similar" 表示跨库重复类型，否则 null
     */
    getCrossDuplicate(currentPath: string, coreTitle: string): "exact" | "similar" | null {
        const exact = this.getExactDuplicates(coreTitle);
        if (exact.length > 0) {
            const otherFiles = new Set(
                exact.filter((i) => i.filePath !== currentPath).map((i) => i.filePath)
            );
            if (otherFiles.size >= 1) return "exact";
        }
        if (this.enableSimilarity) {
            const similar = this.getSimilarGroup(coreTitle);
            if (similar.length > 0) {
                const otherFiles = new Set(
                    similar.filter((i) => i.filePath !== currentPath).map((i) => i.filePath)
                );
                if (otherFiles.size >= 1) return "similar";
            }
        }
        // 缺口 C 兜底：归一化/清洗差异（如"人民网评：xxx" vs "xxx"）可能让主键不匹配，
        // 通过 aliasMap 桥接其它规范键再做跨文档精确判定。
        return this.resolveCrossViaAlias(currentPath, coreTitle);
    }

    /**
     * 缺口 C：通过别名桥接查找跨文档精确重复。
     * 当标题的主 coreTitle 在库里没有直接跨文件命中时，用其别名键去 aliasMap
     * 找"规范键"，再检查该规范键是否有其它文件的精确重复。
     * 仅用于 exact 兜底，不引入相似匹配，避免误报扩散。
     */
    /** 计算某标题文本对应的 coreTitle（与索引时一致），供外部构造 HeadingInfo 用 */
    computeCoreTitle(text: string): string {
        const normalized = normalize(text);
        return this.enableAutoClean ? cleanTitle(normalized, this.cleanSeparators) : normalized;
    }

    private resolveCrossViaAlias(currentPath: string, coreTitle: string): "exact" | null {        if (!this.aliasMatching) return null;
        // 用 coreTitle 反查别名：先试探它自身是否就是某别名
        const aliasHits = this.aliasMap.get(coreTitle);
        const canonicalKeys = new Set<string>();
        if (aliasHits) for (const k of aliasHits) canonicalKeys.add(k);

        // 再用 computeAliasKeys 推算本标题的别名集合，逐一把每个别名映射到规范键
        const aliases = computeAliasKeys(coreTitle, coreTitle, this.enableAutoClean, this.cleanSeparators);
        for (const a of aliases) {
            const set = this.aliasMap.get(a);
            if (set) for (const k of set) canonicalKeys.add(k);
        }

        for (const k of canonicalKeys) {
            if (k === coreTitle) continue;
            const infos = this.exactMap.get(k);
            if (infos && infos.length > 1) {
                const otherFiles = new Set(
                    infos.filter((i) => i.filePath !== currentPath).map((i) => i.filePath)
                );
                if (otherFiles.size >= 1) return "exact";
            }
        }
        return null;
    }

    /**
     * 缺口 E 辅助：给定一个"未归一化的原始标题"，返回它在库里所有跨文档重复的
     * 规范标题信息（含别名桥接）。用于粘贴/输入时的主动"已收录"提示。
     * @returns 命中的 HeadingInfo 数组（来自库里其它文件），为空表示未收录
     */
    findCollectedElsewhere(currentPath: string, originalTitle: string): HeadingInfo[] {
        if (!this.aliasMatching) {
            // 关闭别名桥接时，退化为直接用 coreTitle 查询
            const coreTitle = this.enableAutoClean
                ? cleanTitle(normalize(originalTitle), this.cleanSeparators)
                : normalize(originalTitle);
            return (this.exactMap.get(coreTitle) ?? []).filter(
                (i) => i.filePath !== currentPath
            );
        }
        const normalized = normalize(originalTitle);
        const coreTitle = this.enableAutoClean
            ? cleanTitle(normalized, this.cleanSeparators)
            : normalized;

        const collect = (key: string): HeadingInfo[] => {
            const infos = this.exactMap.get(key);
            if (!infos) return [];
            return infos.filter((i) => i.filePath !== currentPath);
        };

        const result = collect(coreTitle);
        if (result.length > 0) return result;

        // 别名桥接兜底
        const canonicalKeys = new Set<string>();
        const direct = this.aliasMap.get(coreTitle);
        if (direct) for (const k of direct) canonicalKeys.add(k);
        const aliases = computeAliasKeys(originalTitle, normalized, this.enableAutoClean, this.cleanSeparators);
        for (const a of aliases) {
            const set = this.aliasMap.get(a);
            if (set) for (const k of set) canonicalKeys.add(k);
        }
        for (const k of canonicalKeys) {
            if (k === coreTitle) continue;
            const r = collect(k);
            if (r.length > 0) return r;
        }
        return [];
    }

    isHeadingExcluded(filePath: string, heading: string): boolean {
        return this.excludeSet.has(`${filePath}::${heading}`);
    }

    getExactGroups(): Map<string, HeadingInfo[]> {
        const groups = new Map<string, HeadingInfo[]>();
        for (const [key, infos] of this.exactMap) {
            if (infos.length > 1) {
                groups.set(key, infos);
            }
        }
        return groups;
    }

    getSimilarGroups(): Array<Set<string>> {
        return this.similarGroups;
    }

    getSimilarity(a: string, b: string): number {
        return diceCoefficient(a, b);
    }

    getFileHeadings(filePath: string): HeadingInfo[] {
        return this.fileHeadings.get(filePath) ?? [];
    }

    /** 索引是否已就绪（供状态栏/粘贴判定等外部查询） */
    isReady(): boolean {
        return this.ready;
    }

    // ===== Incremental Update =====

    /**
     * Remove all entries for a file from the index.
     */
    removeFile(filePath: string): void {
        this.indexVersion++;
        const removed = this.fileHeadings.get(filePath);
        if (removed) {
            for (const info of removed) this.removeHeadingFromMaps(info);
            this.fileHeadings.delete(filePath);
        }
        this.domainH1ByFile.delete(filePath);
        this.allHeadings = this.allHeadings.filter(h => h.filePath !== filePath);
        this.dirtyFlag = true;
    }

    /**
     * 批量移除一组文件路径（内部用；只递增一次 indexVersion）。
     */
    private removeFiles(paths: string[]): number {
        if (paths.length === 0) return 0;
        this.indexVersion++;
        const gone = new Set(paths);
        for (const p of paths) {
            const removed = this.fileHeadings.get(p);
            if (removed) {
                for (const info of removed) this.removeHeadingFromMaps(info);
            }
            this.fileHeadings.delete(p);
            this.domainH1ByFile.delete(p);
        }
        this.allHeadings = this.allHeadings.filter(h => !gone.has(h.filePath));
        this.dirtyFlag = true;
        return paths.length;
    }

    /**
     * 文件夹被删除 / 改名：批量移除该目录下所有文件的条目。
     *
     * 为什么必须有这个方法（2026-12-05 缺陷审查 03-1）：Obsidian 对「移动 / 删除整个文件夹」
     * **只发一次 TFolder 事件**，子文件不会逐个补发 rename / delete。只监听 TFile 时，
     * 旧前缀下的条目永远不会被移除 → 幽灵标题长期参与重复判定，收藏也全部指向不存在的路径。
     *
     * @param folderPath 文件夹路径（不含末尾斜杠；库根为 ""）
     * @returns 被移除的文件数
     */
    removeFolder(folderPath: string): number {
        const prefix = `${folderPath.replace(/\/+$/, "")}/`;
        const targets: string[] = [];
        for (const p of this.fileHeadings.keys()) {
            if (p.startsWith(prefix)) targets.push(p);
        }
        return this.removeFiles(targets);
    }

    /**
     * 反向对账：把「索引里有、库里已经不存在」的路径清掉。
     *
     * 与 indexMissingCandidateFiles（只补不删）配对：缓存加载时若某个目录在插件停用期间
     * 被删除或移出库，它没有任何事件可捕获，旧条目会一直留在缓存里直到下次全量重建。
     *
     * @param existingPaths 库里真实存在的 md 路径全集（由调用方一次性给出，避免 O(n²) 查询）
     * @returns 被清理的文件数
     */
    pruneMissingFiles(existingPaths: ReadonlySet<string>): number {
        const stale: string[] = [];
        for (const p of this.fileHeadings.keys()) {
            if (!existingPaths.has(p)) stale.push(p);
        }
        return this.removeFiles(stale);
    }

    /**
     * Update a file in the index (remove old + re-index).
     */
    async updateFile(file: TFile): Promise<void> {
        this.indexVersion++;
        // 记录改动前后「该文件的 coreTitle 集合」：全库相似分组**只由 coreTitle 的多重集决定**，
        // 集合没变（例如只改正文 / 只挪行号）时无需重算相似组 —— 大库下 `buildSimilarGroups`
        // 是每轮编辑后的主要 CPU 开销。注意用 wasDirty 兜底：别的改动已置脏时不能被本次覆盖掉。
        const beforeTitles = new Set((this.fileHeadings.get(file.path) ?? []).map(h => h.coreTitle));
        const wasDirty = this.dirtyFlag;
        this.removeFile(file.path);
        await this.indexFile(file);
        const afterTitles = new Set((this.fileHeadings.get(file.path) ?? []).map(h => h.coreTitle));
        let sameTitles = beforeTitles.size === afterTitles.size;
        if (sameTitles) {
            for (const t of beforeTitles) {
                if (!afterTitles.has(t)) { sameTitles = false; break; }
            }
        }
        this.dirtyFlag = wasDirty || !sameTitles;
    }

    /**
     * Rebuild similar groups if dirty flag is set.
     * @returns 是否真的执行了重建（false 表示无需重建，可直接跳过缓存写入）
     */
    async rebuildIfDirty(): Promise<boolean> {
        if (this.dirtyFlag && this.enableSimilarity) {
            await this.buildSimilarGroups();
            this.dirtyFlag = false;
            return true;
        }
        return false;
    }

    /**
     * 仅重算相似组（复用已有 exactMap，跳过全文件重扫）。
     * 供「相似度阈值 / 相似检测开关」变更后即时刷新——这两类设置不影响 exact 索引（coreTitle 不变），
     * 没必要像 rebuildIndex() 那样重新扫描全库 metadataCache。忽略 dirtyFlag 强制重算。
     */
    async rebuildSimilarGroupsOnly(): Promise<boolean> {
        if (!this.ready) return false;
        if (!this.enableSimilarity) {
            // 关闭相似检测：清空相关缓存（updateSettings 已清，这里兜底保证一致）
            this.similarGroups = [];
            this.similarTitlesCache.clear();
            this.titleToSimilarGroupIndex.clear();
            return true;
        }
        await this.buildSimilarGroups();
        return true;
    }

    // ===== 「单标题条数上限」相关（v2026.11.03）=====

    /**
     * 记录本次写盘时被上限裁掉的标题（标题 → 裁前总条数）。
     * 由 CacheManager.optimize() 在裁剪后回填；空表示没裁过任何标题。
     */
    setTruncatedTitles(map: Map<string, number> | Record<string, number>): void {
        const next = new Map<string, number>();
        const entries = map instanceof Map ? map.entries() : Object.entries(map);
        for (const [k, v] of entries) {
            const n = Number(v);
            if (Number.isFinite(n) && n > 0) next.set(k, n);
        }
        this.truncatedTitles = next;
    }

    /** 某标题被上限裁掉了多少条（0 = 没裁过 / 全部保留）。 */
    getTruncatedCount(title: string): number {
        return this.truncatedTitles.get(title) ?? 0;
    }

    /** 全部被裁标题 → 裁前总条数（副本，调用方改不动内部状态）。 */
    getTruncatedTitles(): Map<string, number> {
        return new Map(this.truncatedTitles);
    }

    /** 当前生效的单标题条数上限（供设置面板与诊断显示）。 */
    getMaxEntriesPerTitle(): number {
        return this.maxEntriesPerTitle;
    }

    // ===== Serialization =====

    /**
     * H2 修复：索引设置指纹。凡影响"哪些标题会被收进索引"以及"coreTitle 如何归一化"
     * 的配置项都纳入指纹；任一项变化都会让旧缓存失效并触发全量重建。
     * 解决历史问题：缓存结构合法但口径已变（例如 minTitleLength/maxHeadingLevel/cleanSeparators
     * 改动后旧缓存仍含应被排除的标题），上层按 length>0 判定"缓存有效"→ 长期漏报。
     */
    settingsFingerprint(): string {
        return JSON.stringify([
            CACHE_FORMAT_VERSION,
            this.minTitleLength,
            this.minHeadingLevel,
            this.maxHeadingLevel,
            this.excludeSameFile,
            this.detectSameFileDuplicates,
            this.similarityThreshold,
            this.enableSimilarity,
            this.enableAutoClean,
            this.cleanSeparators,
            this.maxClusteringItems,
            // v2026.11.03：单标题条数上限也进指纹 —— 改了它，旧的（可能被裁过的）缓存必须作废重建，
            // 否则"上次裁掉了 718 条"这件事会一直留在缓存里，用户改大设置也看不到那些条目。
            this.maxEntriesPerTitle,
            this.aliasMatching,
            this.frontmatterTitle,
            this.ignoreTitlePatternsSrc,
            this.ignoreDateHeadings,
            this.ignoreTitlePrefixes,
            this.excludePatterns.map(String),
            this.excludeRegexPatterns.map(String),
            this.ignoreFolderPatterns.map(String),
            this.ignoreFilePatterns.map(String),
        ]);
    }

    serialize(): SerializedIndex {
        // filePath 字符串池化：同一长路径只存一次，HeadingInfo 改为 fp 整数索引，
        // 大幅缩减带大量重复文件路径的仓库的缓存体积。
        const pool = new Map<string, number>();
        const fpOf = (filePath: string): number => {
            let idx = pool.get(filePath);
            if (idx === undefined) {
                idx = pool.size;
                pool.set(filePath, idx);
            }
            return idx;
        };

        const similarGroups: string[][] = this.similarGroups.map(g => Array.from(g));

        // 缓存瘦身 v3：exactMap 与 coreToInfos 的 key/value 完全一致，只存 coreToInfos；
        // 每条压成**紧凑元组**（见 heading-index-codec.ts），不再重复存 normalized / coreTitle，
        // 也不再为每条写 8~9 个 JSON 键名。
        const coreToInfos: Record<string, SerializedHeadingTuple[]> = {};
        for (const [key, infos] of this.coreToInfos) {
            coreToInfos[key] = infos.map((info) => encodeHeadingTuple(info, fpOf(info.filePath)));
        }

        return {
            // H2 修复：写入缓存头（格式版本 + 设置指纹），供加载时校验
            version: CACHE_FORMAT_VERSION,
            settingsFingerprint: this.settingsFingerprint(),
            stringPool: Array.from(pool.keys()),
            similarGroups,
            coreToInfos,
            ignoredTitles: Array.from(this.ignoredTitles),
            lastUpdate: Date.now(),
            // v2026.11.03：被裁掉的标题留痕（标题 → 裁前条数）。
            // 注意：写盘时 CacheManager.optimize() 会用**本次实际裁剪结果**覆盖这一项，
            // 所以这里落的是"当前已知"值，optimize 落的是"本次真值"。
            truncatedTitles: Object.fromEntries(this.truncatedTitles),
        };
    }

    /**
     * H2 修复：反序列化。
     * 关键改进：
     *  1) 加载前先做缓存头 + 结构校验，任何一项不通过直接抛错 → 由 CacheManager 捕获并 reset，
     *     避免"非空但残缺"的索引被上层误判为有效 → 永不重建（历史长期漏报根因）。
     *  2) 全部构建到局部变量，成功后再一次性提交，中途抛错不会留下半吊子状态。
     *  3) 重建 titleToSimilarGroupIndex 反向索引，修复"从缓存加载后相似组查询恒为空"
     *     （getSimilarGroup/getSimilarTitles 一直返回 []，相似重复不显示，直到改动文件触发重建）。
     */
    deserialize(data: SerializedIndex): void {
        if (!data || typeof data !== "object" || Array.isArray(data)) {
            throw new Error("缓存数据为空或格式非法");
        }
        if (data.version !== CACHE_FORMAT_VERSION) {
            throw new Error(
                `缓存格式版本不匹配（${data.version} ≠ ${CACHE_FORMAT_VERSION}），需全量重建`
            );
        }
        const fp = this.settingsFingerprint();
        if (typeof data.settingsFingerprint === "string" && data.settingsFingerprint !== fp) {
            throw new Error("缓存与当前索引设置不匹配（设置口径已变更），需全量重建");
        }
        if (!data.coreToInfos || typeof data.coreToInfos !== "object") {
            throw new Error("缓存 coreToInfos 缺失或格式非法");
        }
        if (!Array.isArray(data.similarGroups)) {
            throw new Error("缓存 similarGroups 缺失或格式非法");
        }
        if (!Array.isArray(data.stringPool)) {
            throw new Error("缓存 stringPool 缺失或格式非法（v3 起必填）");
        }

        // v2026.11.03：恢复"被裁标题"留痕（老缓存无此字段 → 空 Map = 没裁过）
        this.truncatedTitles = new Map();
        if (data.truncatedTitles && typeof data.truncatedTitles === "object") {
            for (const [k, v] of Object.entries(data.truncatedTitles)) {
                const n = Number(v);
                if (Number.isFinite(n) && n > 0) this.truncatedTitles.set(k, n);
            }
        }

        // 全部构建到局部变量，成功后再一次性提交（H2 原子性）
        // v3：条目为**紧凑元组** —— filePath 由 stringPool[fp] 还原；normalized / coreTitle 在此重建
        // （coreTitle 就是本组的 key，与构建期 addHeadingToMaps 用的 key 恒等）。
        const pool = data.stringPool;
        const coreToInfos = new Map<string, HeadingInfo[]>();
        for (const [k, v] of Object.entries(data.coreToInfos)) {
            if (!Array.isArray(v)) throw new Error(`缓存条目格式非法: ${k}`);
            coreToInfos.set(
                k,
                (v as SerializedHeadingTuple[]).map((t) => decodeHeadingTuple(t, k, pool[t[1]] ?? ""))
            );
        }
        // exactMap 与 coreToInfos 内容天然一致（history: addHeadingToMaps 同步 push），
        // 故一律由 coreToInfos 重建；旧缓存里冗余的 exactMap 只作校验，不再作为数据来源。
        //
        // ⚠️ 必须 slice() 复制数组，绝不能共用同一引用：
        // addHeadingToMaps 会向 exactMap 与 coreToInfos 的数组各 push 一次，
        // 若二者是同一个数组，同一条标题就会被加两遍，导致：
        //   1) 「幻影重复」——单条标题在数组里出现 2 次，isExactDuplicate()
        //      按 length>1 判定，于是凭空误报"这个标题库里已收录过"；
        //   2) 缓存异常膨胀——之后每次增量更新都继续塞重复项；
        //   3) 删不干净——removeHeadingFromMaps 用 indexOf 只移除一份，
        //      残留副本永久滞留在索引里，重复误报无法自愈。
        //
        // 另外，旧分支曾用 `data.exactMap` 重新 restore 出**另一批** HeadingInfo 对象，
        // 与 coreToInfos 里的对象不是同一引用 → removeHeadingFromMaps 的 indexOf 永不命中，
        // 幻影重复依旧删不掉（与上面同源的第二条路径）。统一从 coreToInfos 派生即可根治。
        // （全新构建路径两个数组本就是各自新建的，故只有"从缓存加载后"才会触发。）
        const exactMap = new Map(Array.from(coreToInfos, ([k, v]) => [k, v.slice()]));

        // 只有成员数 >1 的组才可能是"相似重复"；单元素组会让 set 里的每个标题都被误判为相似。
        // 重建路径（buildSimilarGroups）本就只产出多元素组，这里补齐同样的过滤。
        const similarGroups: Array<Set<string>> = data.similarGroups
            .map(g => new Set(g))
            .filter(g => g.size > 1);
        const similarTitlesCache = new Set<string>();
        for (const group of similarGroups) {
            for (const title of group) similarTitlesCache.add(title);
        }

        const allHeadings: HeadingInfo[] = [];
        const fileHeadings = new Map<string, HeadingInfo[]>();
        const aliasMap = new Map<string, Set<string>>();
        for (const [k, infos] of coreToInfos) {
            // P0-3 修复：aliasMap 过去只在 addHeadingToMaps 里登记，deserialize 从未重建
            // → 从缓存启动（即正常启动路径）后别名表恒为空，"人民网评：xxx" 与 "xxx"
            //   不再互认，核心诉求"这篇我是不是收录过"直接漏报，且不会出现任何报错，
            //   直到某个文件被改动触发增量登记才局部恢复。此处按同一口径整体重建。
            //
            // 别名键最终登记的是 coreTitle，因此同一 key 下只需对不同 original 各算一次；
            // 同标题的重复出处（多文件）不会带来新别名，去重后按需截断上限，避免启动耗时失控。
            const seenOriginals = new Set<string>();
            for (const info of infos) {
                allHeadings.push(info);
                const originalKey = info.original ?? k;
                if (!seenOriginals.has(originalKey)) {
                    seenOriginals.add(originalKey);
                    if (seenOriginals.size <= 5) {
                        this.registerAliasesInto(aliasMap, {
                            ...info,
                            normalized: info.normalized || info.coreTitle,
                        });
                    }
                }
                let fh = fileHeadings.get(info.filePath);
                if (!fh) {
                    fh = [];
                    fileHeadings.set(info.filePath, fh);
                }
                fh.push(info);
            }
        }

        // 重建相似组反向索引（历史遗漏：仅重建路径会填充，导致缓存加载后相似查询恒为空）
        const titleToSimilarGroupIndex = new Map<string, number>();
        for (let gi = 0; gi < similarGroups.length; gi++) {
            for (const title of similarGroups[gi]) {
                titleToSimilarGroupIndex.set(title, gi);
            }
        }

        // 一次性提交
        this.coreToInfos = coreToInfos;
        this.exactMap = exactMap;
        this.aliasMap = aliasMap;
        this.similarGroups = similarGroups;
        this.similarTitlesCache = similarTitlesCache;
        this.titleToSimilarGroupIndex = titleToSimilarGroupIndex;
        this.allHeadings = allHeadings;
        this.fileHeadings = fileHeadings;
        this.ignoredTitles = new Set(data.ignoredTitles ?? []);
        this.dirtyFlag = false;

        // v2.0.47：反序列化路径标记 ready（修复历史 bug：缓存加载后
        // isReady() 长期返回 false，导致搜索模态/字数视图/状态栏/粘贴提示全部失效）
        this.markReady();
    }

    /**
     * H2 修复：把索引清空到"未初始化"状态。
     * 反序列化失败（版本不符 / 设置指纹不符 / 数据损坏）时调用，
     * 确保 getAllHeadings() 为空 → 上层触发全量重建，而不是带着残缺数据继续运行。
     */
    reset(): void {
        this.coreToInfos = new Map();
        this.exactMap = new Map();
        this.similarGroups = [];
        this.similarTitlesCache = new Set();
        this.titleToSimilarGroupIndex = new Map();
        this.allHeadings = [];
        this.fileHeadings = new Map();
        this.ignoredTitles = new Set();
        this.aliasMap = new Map();
        this.domainH1ByFile = new Map();
        this.dirtyFlag = false;
        this.ready = false;
    }

    /**
     * 返回能桥接到该 coreTitle 的"别名短称"候选（供收藏显示名做半自动建议）。
     * 例如标题 "人民网评：xxx" 会登记别名 "xxx"，则对 "人民网评：xxx" 取候选可得 ["xxx"]，
     * 用户可一键把收藏显示名设为更短更顺眼的 "xxx"。
     * 不参与定位，仅作展示建议。
     */
    getAliasCandidates(coreTitle: string): string[] {
        const out: string[] = [];
        for (const [alias, set] of this.aliasMap) {
            if (alias !== coreTitle && set.has(coreTitle)) out.push(alias);
        }
        return out;
    }

    // ===== Cursor / Editor Helpers =====

    /**
     * Get the heading that contains or is at the given cursor line.
     * - If cursor is exactly on a heading line, return that heading.
     * - If cursor is in content under a heading, return the parent heading.
     * Returns the innermost heading (deepest level) that contains the line.
     */
    getHeadingAtCursor(filePath: string, line: number): HeadingInfo | null {
        const fileHeadings = this.fileHeadings.get(filePath) ?? [];
        if (fileHeadings.length === 0) return null;

        // Sort by startLine ascending
        const sorted = [...fileHeadings].sort((a, b) => a.position.startLine - b.position.startLine);

        // First, check if cursor is exactly on a heading line
        for (const h of sorted) {
            if (h.position.startLine === line) {
                return h;
            }
        }

        // Otherwise, find the innermost heading whose contentRange contains the line
        let bestMatch: HeadingInfo | null = null;
        for (const h of sorted) {
            const startLine = h.position.startLine;
            const endLine = h.contentRange?.endLine;
            const effectiveEnd = (endLine === undefined || endLine === -1) ? Infinity : endLine;

            if (line > startLine && line <= effectiveEnd) {
                // Choose the deepest (highest startLine) heading that contains this line
                if (!bestMatch || h.position.startLine > bestMatch.position.startLine) {
                    bestMatch = h;
                }
            }
        }

        return bestMatch;
    }

    /**
     * 【收藏专用】未经检测规则过滤的大纲定位（直接读 metadataCache）。
     *
     * 背景（v2.0.60 实测踩坑）：fileHeadings 存的是【重复检测口径】的标题，会按
     * min/max 层级、最短标题长度、排除/忽略规则逐条过滤。而收藏有独立的
     * bookmarkMaxLevel（默认 6），不该被重复检测口径连坐。
     * 只要标题被上述任一规则滤掉，即使光标正停在 H1 上，getHeadingAtCursor 也返回 null，
     * 表现为"不论光标放标题行还是正文，都提示不是大纲标题"。
     */
    getHeadingAtCursorUnfiltered(filePath: string, line: number): HeadingInfo | null {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return null;
        const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        if (headings.length === 0) return null;

        // 1) 光标正好在标题行
        for (const h of headings) {
            if (h.position.start.line === line) return this.headingCacheToInfo(filePath, h, headings);
        }
        // 2) 光标在正文：取包含该行的最内层（起始行最靠下）标题
        let best: HeadingCache | null = null;
        for (const h of headings) {
            const start = h.position.start.line;
            if (line > start && (!best || start > best.position.start.line)) best = h;
        }
        return best ? this.headingCacheToInfo(filePath, best, headings) : null;
    }

    private headingCacheToInfo(
        filePath: string,
        h: HeadingCache,
        all: HeadingCache[],
        idx: number = all.indexOf(h)
    ): HeadingInfo {
        const startLine = h.position.start.line;
        // 内容范围：到下一个「同级或更高级」标题前一行
        let endLine = h.position.end.line;
        for (let i = idx + 1; i < all.length; i++) {
            if (all[i].level <= h.level) {
                endLine = all[i].position.start.line - 1;
                break;
            }
        }
        return {
            original: h.heading,
            normalized: normalize(h.heading),
            coreTitle: this.computeCoreTitle(h.heading),
            level: h.level,
            filePath,
            position: {
                startLine,
                startCol: h.position.start.col,
                endLine: h.position.end.line,
                endCol: h.position.end.col,
            },
            contentRange: { startLine, endLine },
        };
    }

    /** 收藏 / 右键统一入口：先查索引（信息更全），查不到再用未过滤的 metadataCache 兜底 */
    getHeadingAtCursorForBookmark(filePath: string, line: number): HeadingInfo | null {
        return this.getHeadingAtCursor(filePath, line) ?? this.getHeadingAtCursorUnfiltered(filePath, line);
    }

    /**
     * 收藏用：该文件【全部】大纲（未过滤），返回完整 HeadingInfo。
     * 与 getFileHeadings 的唯一区别是不受重复检测规则（层级/最短长度/忽略）影响——
     * 收藏的文档内标记、重锚定、导入定位都必须用它，否则 H4+ 或短标题的收藏会
     * "收藏成功但文档里没有标记 / 重锚定失败"。（重复检测场景仍用 getFileHeadings）
     */
    getFileHeadingsUnfiltered(filePath: string): HeadingInfo[] {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return [];
        const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        return headings.map((h, i) => this.headingCacheToInfo(filePath, h, headings, i));
    }

    /** 收藏用：该文件【全部】大纲的精简列表（未过滤），供祖先链与同名出现次序计算 */
    getFileHeadingsLiteUnfiltered(
        filePath: string
    ): Array<{ level: number; original: string; coreTitle: string; position: { startLine: number } }> {
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) return [];
        const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
        return headings.map((h) => ({
            level: h.level,
            original: h.heading,
            coreTitle: this.computeCoreTitle(h.heading),
            position: { startLine: h.position.start.line },
        }));
    }

    // ===== Accessors =====

    getExactMap(): Map<string, HeadingInfo[]> {
        return this.exactMap;
    }

    getAllHeadings(): HeadingInfo[] {
        return this.allHeadings;
    }

    /** 返回索引统计信息，供状态栏缓存面板展示 */
    getStats(): {
        totalHeadings: number;
        exactDupGroups: number;
        similarGroups: number;
        crossDocTitles: number;
    } {
        let exactDupGroups = 0;
        let crossDocTitles = 0;
        for (const [key, infos] of this.exactMap) {
            const active = infos.filter(i => !this.isDomainContainer(i.filePath, i.position.startLine));
            if (active.length > 1) {
                exactDupGroups++;
                const files = new Set(infos.map((i) => i.filePath));
                if (files.size > 1) crossDocTitles++;
            }
            void key;
        }
        return {
            totalHeadings: this.allHeadings.length,
            exactDupGroups,
            similarGroups: this.similarGroups.length,
            crossDocTitles,
        };
    }

    // ===== Utility =====

    private yieldToUI(): Promise<void> {
        return new Promise(resolve => {
            if (typeof requestIdleCallback !== 'undefined') {
                requestIdleCallback(() => resolve());
            } else {
                setTimeout(resolve, 0);
            }
        });
    }

    // ===== 忽略管理 =====
    setIgnoredTitles(titles: string[]): void {
        this.ignoredTitles = new Set(titles);
    }

    /** 从 IgnoredHeading[] 同步忽略集（优先使用 coreTitle，回退到 target） */
    setIgnoredTitlesFromHeadings(headings: IgnoredHeading[]): void {
        this.ignoredTitles = new Set(headings.map(h => h.coreTitle || h.target));
    }

    ignoreTitle(coreTitle: string): void {
        this.ignoredTitles.add(coreTitle);
        this.indexVersion++;
    }

    unignoreTitle(coreTitle: string): void {
        this.ignoredTitles.delete(coreTitle);
        this.indexVersion++;
    }

    isIgnored(coreTitle: string): boolean {
        if (this.ignoredTitles.has(coreTitle)) return true;
        // 正则匹配忽略标题（用 coreTitle 归一化后的文本比对）
        return this.ignoreTitleRegex.some(re => re.test(coreTitle));
    }

    getIgnoredCount(): number {
        return this.ignoredTitles.size;
    }

    /** 返回所有已忽略标题的 coreTitle 列表（用于浏览器视图展示与管理） */
    getIgnoredTitles(): string[] {
        return Array.from(this.ignoredTitles);
    }

    /** 当前索引版本号，供高亮器等订阅者判断索引是否已变更 */
    getIndexVersion(): number {
        return this.indexVersion;
    }

    clearIgnored(): void {
        this.ignoredTitles.clear();
    }

    getDisplayGroups(options?: { 
        filter?: string;
        showIgnored?: boolean;
        sortBy?: "count" | "name";
        maxGroups?: number;
    }): {
        exactGroups: Map<string, HeadingInfo[]>;
        similarGroups: Array<Set<string>>;
        filteredExactCount: number;
        filteredSimilarCount: number;
    } {
        const rawExact = this.getExactGroups();
        const rawSimilar = this.getSimilarGroups();

        let exactGroups = new Map(rawExact);
        let similarGroups = [...rawSimilar];

        if (!options?.showIgnored && this.ignoredTitles.size > 0) {
            const filtered = new Map<string, HeadingInfo[]>();
            for (const [title, infos] of exactGroups) {
                if (!this.ignoredTitles.has(title)) {
                    filtered.set(title, infos);
                }
            }
            exactGroups = filtered;

            similarGroups = similarGroups
                .map(group => {
                    const filtered = new Set<string>();
                    for (const title of group) {
                        if (!this.ignoredTitles.has(title)) filtered.add(title);
                    }
                    return filtered;
                })
                .filter(group => group.size > 1);
        }

        // 排除同一文档内的重复/相似：仅当组内所有标题都来自同一篇笔记时才过滤
        // （如网页导出导致同一文本被同时记为一级标题和二级标题的情况）
        if (this.excludeSameFile) {
            const allSameFile = (infos: HeadingInfo[]) =>
                infos.length > 0 && infos.every(i => i.filePath === infos[0].filePath);

            const filteredExact = new Map<string, HeadingInfo[]>();
            for (const [title, infos] of exactGroups) {
                if (!allSameFile(infos)) filteredExact.set(title, infos);
            }
            exactGroups = filteredExact;

            similarGroups = similarGroups.filter(group => {
                const all: HeadingInfo[] = [];
                for (const title of group) {
                    all.push(...this.getExactDuplicates(title));
                }
                return !allSameFile(all);
            });
        }

        if (options?.filter) {
            const q = options.filter.toLowerCase();
            const filtered = new Map<string, HeadingInfo[]>();
            for (const [title, infos] of exactGroups) {
                if (title.toLowerCase().includes(q)) {
                    filtered.set(title, infos);
                }
            }
            exactGroups = filtered;

            similarGroups = similarGroups.filter(group => {
                for (const title of group) {
                    if (title.toLowerCase().includes(q)) return true;
                }
                return false;
            });
        }

        const filteredExactCount = exactGroups.size;
        const filteredSimilarCount = similarGroups.length;

        if (options?.sortBy === "count") {
            const sortedExact = new Map([...exactGroups.entries()]
                .sort((a, b) => b[1].length - a[1].length));
            exactGroups = sortedExact;
            similarGroups.sort((a, b) => b.size - a.size);
        }

        if (options?.maxGroups && options.maxGroups > 0) {
            const limited = new Map<string, HeadingInfo[]>();
            let i = 0;
            for (const [title, infos] of exactGroups) {
                if (i++ >= options.maxGroups) break;
                limited.set(title, infos);
            }
            exactGroups = limited;
            similarGroups = similarGroups.slice(0, options.maxGroups);
        }

        return { exactGroups, similarGroups, filteredExactCount, filteredSimilarCount };
    }
}
