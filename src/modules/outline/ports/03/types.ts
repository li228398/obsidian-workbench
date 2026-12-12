/**
 * HeadingInfo - 全库标题元数据
 */
export interface HeadingInfo {
    original: string;
    normalized: string;
    coreTitle: string;
    level: number;
    filePath: string;
    position: {
        startLine: number;
        startCol: number;
        endLine: number;
        endCol: number;
    };
    contentRange?: {
        startLine: number;
        endLine: number;
    };
    /** 来源：文档内 # 标题，或 frontmatter 的 title 字段（#1 frontmatter 识别） */
    from?: "heading" | "frontmatter";
}

/**
 * WordCountItem - 字数统计树节点
 */
export interface WordCountItem {
    heading: string;
    level: number;
    /** 该标题在文件中的行号（0-based），用于点击跳转 */
    startLine: number;
    charCount: number;
    wordCount: number;
    children: WordCountItem[];
    /** 含所有子项的总字数 */
    totalCharCount?: number;
    totalWordCount?: number;
    /** 该标题在 cache.headings（即文档全部标题）中的全局序号，用于阅读视图按序定位渲染后的标题元素 */
    index: number;
}

/**
 * MergeSource - 多路合并的来源
 */
export interface MergeSource {
    filePath: string;
    heading: string;
    contentLines: string[];
    /** 来源标题在源文件中的起止行（0-based，含标题行到正文末尾），用于 S9 合并回写定位 */
    startLine: number;
    endLine: number;
    /**
     * 采集基线时该源文件的**内容指纹**（v2026.11.03，B2）。
     * 合并预览期间用户可能改过源文档（手改 / Sync / 别的插件）→ 行号漂移，
     * 按旧行号写回会切掉无关正文。写入前用它整单校验：指纹不一致就中止合并。
     */
    fingerprint?: string;
}

/**
 * SerializedHeadingTuple - 序列化到磁盘时的**紧凑条目**（数组编码，去掉全部 JSON 键名）。
 *
 * 为什么用数组而不是对象（2026-10-09 缓存瘦身）：
 *   实测缓存 787KB / 2143 条 ≈ **每条 150 字节**，而单条真正信息不足 20 字节 ——
 *   8~9 个 JSON 键名（original/normalized/coreTitle/level/contentRange/from/fp/position）就占 70+ 字节。
 *   且 `normalized`（=`normalize(original)`，纯函数）与 `coreTitle`（=`coreToInfos` 的 Map key）
 *   都是**可重建的派生值**，本就不该落盘。
 *
 * 下标：`[0]original [1]fp [2]level [3]startLine [4]endLine [5]cStart [6]cEnd [7]fromFlag`
 *   · `fp` = filePath 在 stringPool 的下标；`cStart/cEnd` 为 `null` 表示无 contentRange；
 *   · `fromFlag`：1 = frontmatter 来源，0 = 正文 `#` 标题。
 * 编解码实现见 `heading-index-codec.ts`（纯函数、已单测）。
 */
export type SerializedHeadingTuple = [
    string,
    number,
    number,
    number,
    number,
    number | null,
    number | null,
    number,
];

/**
 * SerializedIndex - 可序列化的索引缓存
 * stringPool: filePath 字符串池，SerializedHeadingTuple.fp 为该数组下标。
 * exactMap 不再序列化（与 coreToInfos 内容天然一致，反序列化时由 coreToInfos 重建）。
 */
export interface SerializedIndex {
    /** H2 修复：写入时的缓存格式版本，与 CACHE_FORMAT_VERSION 不一致即丢弃重建 */
    version?: number;
    /** H2 修复：写缓存时的索引设置指纹，设置口径变化后旧缓存自动失效 */
    settingsFingerprint?: string;
    stringPool: string[];
    similarGroups: string[][];
    coreToInfos: Record<string, SerializedHeadingTuple[]>;
    ignoredTitles: string[];
    lastUpdate: number;
    /**
     * v2026.11.03：因「单标题条数上限」被裁掉的标题 → 裁**前**的总条数。
     *
     * 背景（真实库实测事故）：旧实现硬编码「每个标题最多留 50 条」，超出部分**静默丢弃**。
     * 用户库里「摘要」出现 768 次 → 缓存里只剩 50 条 → 重启后重复浏览器只显示 50 处，
     * 用户会误以为「这个标题已经查干净了」，实际漏报 718 处。
     *
     * 现在上限是可设置项（settings.maxEntriesPerTitle，默认 2000），并且**裁过就必须留痕**：
     * 本字段记录每个被裁标题的裁前条数，UI 据此标「已截断」，杜绝"静默漏报"。
     * 缺失 / 空 = 本次缓存没有裁过任何标题（老缓存没有此字段）。
     */
    truncatedTitles?: Record<string, number>;
}

/**
 * IgnoredHeading - 用户标记忽略的标题记录（持久化）
 * 存储原始标题和文件路径，确保即使 coreTitle 计算方式改变也能正确匹配。
 */
export interface IgnoredHeading {
    target: string;          // 匹配用的 coreTitle（处理后的归一化标题）
    original: string;        // 用户看到的原始标题文本
    coreTitle: string;       // 忽略时的 coreTitle，用于回溯匹配
    filePath: string;        // 来源文件路径
    scope: "global" | "file";   // 全局忽略 / 仅当前文件忽略
    ignoredAt: number;       // 忽略时间戳
}
