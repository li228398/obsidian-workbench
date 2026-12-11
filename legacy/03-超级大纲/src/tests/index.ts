/**
 * 自动化测试入口（纯逻辑单元测试）。
 *
 * 为什么只测这些：本插件大量逻辑依赖 Obsidian 运行时（App / Vault / metadataCache），
 * 在 Node 里跑需要一整套桩。这里先覆盖**零依赖的纯函数**——它们恰恰是
 * 最容易出错、也最影响结果正确性的部分（标题归一化、字数、相似度、别名键、ReDoS 判定）。
 * 运行：npm test（先由 esbuild 打包本文件，再交给 node:test 执行）。
 */
import { DEFAULT_SIMILARITY_THRESHOLD, SIM_HIGH_THRESHOLD, similarityClass, similarityLegendText, similarityThresholdText, formatPct } from "../similarity-metrics";
import { DIFF_ALGORITHM_VERSION } from "../diff-cache";
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    collectDomainH1s, parseDomainMarkerLine, isBookTitle, groupByDomain, NO_DOMAIN,
} from "../domain-heading";
import { parseDomainRegistry, loadDomainRegistry, resolveDomainId, domainNameOf } from "../domain-registry";
import {
    readCategoryValues,
    readCollectionValues,
    readRating,
    groupBooksByCategory,
    sortBooksByMtimeDesc,
    formatMtime,
    extractBookPreview,
    UNCATEGORIZED_KEY,
    UNCATEGORIZED_LABEL,
    UNCOLLECTED_LABEL,
    type BookRecord,
} from "../book-category";
import {
    buildWaypointLine,
    parseWaypointLine,
    isWaypointLine,
    scanWaypoints,
    sortByTimeDesc,
    groupByFile,
    insertLineAfter,
    replaceLine,
    removeLine,
    stampShort,
} from "../reading-waypoint";
import {
    BACKUP_DIR,
    KEEP_BACKUPS,
    backupPathFor,
    backupDirFor,
    backupTimestamp,
    parseBackupName,
    sourcePathOfBackup,
    sortBackupPathsDesc,
} from "../backup-paths";

import {
    normalize,
    cleanTitle,
    countChineseChars,
    countEnglishWords,
    diceCoefficient,
    computeAliasKeys,
    escapeHtml,
    calloutBlockRanges,
    isInRanges,
} from "../utils";
import {
    ReplaceOptions,
    parseExclusions,
    buildFindRegex,
    buildProtectContext,
    countMatches,
    collectHitGroups,
    applyReplace,
    CLEANUP_PRESETS,
    prefilterFor,
} from "../replace-core";
import { isDangerousRegex, safeCompileUserRegex } from "../regex-safety";
import {
    buildDiffCacheKey,
    getCachedDiff,
    putCachedDiff,
    clearDiffCache,
    diffCacheSize,
    type DiffCacheEntry,
} from "../diff-cache";
import {
    buildTocLines,
    buildTocBlock,
    findTocRange,
    frontmatterEnd,
    TOC_START,
    TOC_END,
} from "../outline-toc";
import { analyzeOutlineHealth } from "../outline-health";
import {
    collectFilesInFolder,
    naturalCompare,
    parentFolderPath,
    defaultBookName,
    pickBookForPath,
    countTextWords,
    stripFrontmatter,
    formatWordCount,
    nextReadState,
    normalizeProgress,
    normalizeReadState,
    buildFolderTree,
    computeDepths,
    flattenGroups,
    countGroupFiles,
    uniqueWithinLineTolerance,
    ProgressNotice,
} from "../utils";
import {
    scanHeadings,
    computeSectionCounts,
    sectionCountLabel,
} from "../heading-count";
import {
    collectDupMarks,
    dupBadgeLabel,
    dupTier,
    stripHeadingMarks,
} from "../duplicate-heading-mark-core";
import { matchHeadingAnchor, rewriteLinkAnchor } from "../link-health";
import { applyIssues, classifyDest, scanContent, suggestFor } from "../meaningless-links";
import {
    suggestNormalization,
    replaceHeadingTextInLine,
    NormalizeRuleId,
} from "../heading-normalize";
import {
    buildSectionMarkdown,
    computeSectionRange,
    promoteHeadingLevels,
    sanitizeFileName,
} from "../section-export";
import { serializeBackup, parseBackupMarkdown, BACKUP_FILE_MARKER, isPluginGeneratedCache } from "../backup-md";
import {
    parseAuthorHeading,
    detectAuthorNormalization,
    canonicalAuthorSide,
    looksLikeName,
    isConfidentName,
} from "../author-utils";
import {
    stripInlineMarkdown,
    buildTocTree,
    collapseKey,
    indicatorWidth,
    estimateContentWidthRem,
    autoWidthRem,
    FTOC_MIN_W,
    FTOC_MAX_W,
    computeProgress,
    pickActiveIndexByLine,
    pickActiveIndexByTops,
    parseTimeTag,
    buildTimeTagText,
    makeTimeTagLine,
    isTimeTagLine,
    readTimeTagAt,
    writeTimeTagAt,
    findOrphanTimeTagLines,
    removeLinesAt,
    fuzzyMatch,
    computeFollowScrollTop,
    sectionEndLine,
    buildSectionText,
    scrollProbeOffset,
    barGap,
} from "../floating-toc";
import { decodeHeadingTuple, encodeHeadingTuple } from "../heading-index-codec";
import { isStarvedCache, CACHE_STARVATION_RATIO } from "../cache-integrity";
import {
    DEFAULT_MAX_ENTRIES_PER_TITLE,
    MIN_MAX_ENTRIES_PER_TITLE,
    MAX_MAX_ENTRIES_PER_TITLE,
    normalizeMaxEntriesPerTitle,
} from "../index-limits";
import { fingerprintOf, fingerprintMatches } from "../stale-guard";
import { headingLineMatches } from "../heading-normalize";
import type { HeadingInfo } from "../types";

test("normalize：全角转半角、去标点、小写、折叠空白", () => {
    assert.equal(normalize("ＡＢＣ"), "abc");
    assert.equal(normalize("  A   B  "), "a b");
    // 标点应被替换为空格再折叠
    assert.equal(normalize("标题：测试"), normalize("标题 测试"));
    assert.equal(normalize(""), "");
});

test("normalize：幂等（归一化后再归一化结果不变）", () => {
    const once = normalize("人民网评：ＡＢＣ 测试！");
    assert.equal(normalize(once), once);
});

test("cleanTitle：按分隔符切分并取最长段", () => {
    // 分隔符含中文冒号：按分隔符切分、取最长段
    assert.equal(cleanTitle("前缀：真正标题", "：|｜·"), "真正标题");
    // 无分隔符应原样返回
    assert.equal(cleanTitle("没有分隔符", "："), "没有分隔符");
});

// ===== 文档内重复大纲标记（v2.0.75，纯函数核心）=====

test("dupBadgeLabel：N>=2 才显示，99+ 折叠防角标无限宽", () => {
    assert.equal(dupBadgeLabel(0), "");
    assert.equal(dupBadgeLabel(1), "");
    assert.equal(dupBadgeLabel(2), "×2");
    assert.equal(dupBadgeLabel(7), "×7");
    assert.equal(dupBadgeLabel(100), "×99+");
});

test("dupTier：忽略或已处理都走极淡痕记（留痕不消失）", () => {
    assert.equal(dupTier(false, false), "full");
    assert.equal(dupTier(true, false), "faint");
    assert.equal(dupTier(false, true), "faint");
    assert.equal(dupTier(true, true), "faint");
});

test("stripHeadingMarks：去掉 ATX 前缀（与索引的 heading 口径一致）", () => {
    assert.equal(stripHeadingMarks("## 标题"), "标题");
    assert.equal(stripHeadingMarks("#标题"), "标题");
    assert.equal(stripHeadingMarks("######  深层"), " 深层");
    assert.equal(stripHeadingMarks("正文行"), "正文行");
});

test("collectDupMarks：只标全库出现 >=2 的标题，且带上全库/本文档计数", () => {
    const lines = [
        "# 独一个",      // 全库 1 次 → 不标
        "## 重复甲",     // 全库 3 次、本文档 2 次 → 标
        "### 重复乙",    // 全库 2 次、本文档 1 次 → 标（跨文档重复）
        "## 重复甲",     // 同一标题第二次出现
        "正文",
        "```",
        "# 代码里不是标题", // 围栏内不得被误标
        "```",
    ];
    const marks = collectDupMarks(lines, {
        coreTitleOf: (t) => t,
        totalOf: (core) => (core === "重复甲" ? 3 : core === "重复乙" ? 2 : 1),
        ignoredOf: () => false,
        handled: new Set<string>(),
    });
    assert.equal(marks.length, 3, "两个重复标题、其中「重复甲」出现两行 → 共 3 个标记（围栏内的假标题不标）");
    assert.equal(marks[0].line, 1);
    assert.equal(marks[0].original, "重复甲");
    assert.equal(marks[0].total, 3);
    assert.equal(marks[0].sameFile, 2, "本文档同名数要单独统计");
    assert.equal(marks[1].line, 2);
    assert.equal(marks[1].original, "重复乙");
    assert.equal(marks[1].total, 2);
    assert.equal(marks[1].sameFile, 1, "跨文档重复：本文档只出现一次");
    assert.equal(marks[2].line, 3, "同一标题的第二次出现也要标（每行一个角标）");
    assert.equal(marks[2].original, "重复甲");
    assert.equal(marks[2].sameFile, 2);
    assert.ok(!marks.some((m) => m.original.includes("代码里")), "代码围栏内的 # 不得被误标");
});

test("collectDupMarks：忽略/已处理不取消标记，只降级痕记", () => {
    const lines = ["# 甲", "# 乙"];
    const marks = collectDupMarks(lines, {
        coreTitleOf: (t) => t,
        totalOf: () => 5,
        ignoredOf: (c) => c === "甲",
        handled: new Set<string>(["乙"]),
    });
    assert.equal(marks.length, 2, "忽略/已处理仍然要标（留痕）");
    assert.equal(marks[0].ignored, true);
    assert.equal(dupTier(marks[0].ignored, marks[0].handled), "faint");
    assert.equal(marks[1].handled, true);
    assert.equal(dupTier(marks[1].ignored, marks[1].handled), "faint");
});

test("collectDupMarks：maxLevel 之外的层级不标；frontmatter 里的 # 不算标题", () => {
    const lines = [
        "---",
        "title: 文档",
        "---",
        "# 一级重复",
        "#### 四级重复",
    ];
    const marks = collectDupMarks(lines, {
        coreTitleOf: (t) => t,
        totalOf: () => 4,
        ignoredOf: () => false,
        handled: new Set<string>(),
        maxLevel: 3,
    });
    assert.equal(marks.length, 1, "H4 超过 maxLevel=3，不标");
    assert.equal(marks[0].original, "一级重复");
    assert.equal(marks[0].line, 3, "frontmatter 不计入行号");
});

test("duplicate-heading-mark：必须注册编辑器扩展，否则行内标记不出现", async () => {
    const m = await readSrc("main.ts");
    assert.match(
        m,
        /registerEditorExtension\(this\.duplicateHeadingMark\.createExtension\(\)\)/,
        "必须在 onload 注册重复标记的 CodeMirror 扩展（Live Preview 只认行装饰）"
    );
    assert.match(m, /openDuplicateLineMenu\(filePath: string, line: number/, "角标必须能弹出动作面板");
});

test("duplicate-heading-mark：与收藏标记形态必须不同（双实线 vs 虚线）", async () => {
    const css = await readSrc("styles.css");
    assert.match(css, /\.hdd-dup-wave \{[\s\S]*?text-decoration-style: double/, "重复用双实线（2026-12-06 由波浪线改双实线）");
    assert.match(css, /\.hdd-dup-badge \{/, "重复有 ×N 角标");
    assert.match(css, /\.hdd-dup-wave\.is-cross \{[^}]*text-decoration-style: solid/, "跨文档重复用单实线（与文档内双实线二分）");
    const src = await readSrc("duplicate-heading-mark.ts");
    assert.match(src, /sameFile < 2 \? " is-cross"/, "本文档只 1 处时挂 is-cross");
});

test("字数统计：中文按字、英文按词", () => {
    assert.equal(countChineseChars("你好世界"), 4);
    assert.equal(countChineseChars("abc"), 0);
    assert.equal(countEnglishWords("hello world"), 2);
});

test("diceCoefficient：相同为 1、完全不同接近 0", () => {
    assert.equal(diceCoefficient("abc", "abc"), 1);
    assert.equal(diceCoefficient("abc", "xyz"), 0);
    // 长度不足 2 时按相等判定
    assert.equal(diceCoefficient("a", "a"), 1);
});

test("computeAliasKeys：剥离修饰前缀后仍能命中主题", () => {
    const normalized = normalize("人民网评：某某事件");
    const keys = computeAliasKeys("人民网评：某某事件", normalized, false, "");
    assert.ok(keys.includes(normalized));
    // 去前缀后的核心也应作为别名存在
    assert.ok(keys.some((k) => k.includes("某某事件") && !k.includes("人民网评")));
});

test("escapeHtml：防 XSS", () => {
    assert.equal(escapeHtml('<img src=x onerror="alert(1)">'),
        "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
});

test("calloutBlockRanges：高亮块整块受保护（含正文续行与 ^锚点 行）", () => {
    // 真实笔记结构：首行 + 正文续行 + 第三方插件写入的块 ID 锚点
    const content = [
        "# 标题",
        "",
        "> [!highlight-笔记]",
        "> 据记者了解，郑州是其中比较典型的例子。",
        "> ^hl-1784425029-9j2",
        "",
        "正文结尾。",
    ].join("\n");
    const ranges = calloutBlockRanges(content);
    assert.equal(ranges.length, 1);
    const [s, e] = ranges[0];
    // 旧规则只护首行，锚点与正文都会漏 —— 这里必须都在区间内
    const anchor = content.indexOf("^hl-1784425029-9j2");
    assert.ok(anchor >= s && anchor < e, "^锚点 行必须在保护区间内");
    const body = content.indexOf("据记者了解");
    assert.ok(body >= s && body < e, "高亮块正文必须在保护区间内");
    // 块外正文不应被误保护
    const outside = content.indexOf("正文结尾");
    assert.ok(!isInRanges(ranges, outside, outside + 4), "块外正文不应受保护");
});

test("calloutBlockRanges：普通引用块（无 [! 标记）不保护", () => {
    const content = "> 只是一句普通引用\n> 第二行\n\n正文";
    assert.equal(calloutBlockRanges(content).length, 0);
});

test("calloutBlockRanges：相邻无空行的多个高亮块并为一个连续区域", () => {
    const content = [
        "> [!highlight-笔记]",
        "> 内容A",
        "> ^hl-111",
        "> [!highlight-央地]",
        "> 内容B",
        "> ^hl-222",
    ].join("\n");
    const ranges = calloutBlockRanges(content);
    assert.equal(ranges.length, 1);
    const tail = content.indexOf("^hl-222");
    assert.ok(isInRanges(ranges, tail, tail + 7), "第二个块的锚点同样受保护");
});

test("isInRanges：跨边界的部分重叠按受保护处理（保守）", () => {
    const ranges: Array<[number, number]> = [
        [10, 20],
        [50, 60],
    ];
    assert.ok(isInRanges(ranges, 5, 15)); // 起点在块外、终点在块内
    assert.ok(isInRanges(ranges, 15, 25)); // 起点在块内、终点在块外
    assert.ok(!isInRanges(ranges, 0, 10)); // 紧贴左边界之外
    assert.ok(!isInRanges(ranges, 20, 50)); // 两个区间之间
    assert.equal(isInRanges([], 0, 5), false); // 无保护区间
});

// ===== replace-core：单文件与跨文件替换共用同一套算法，这里验证保护行为 =====

const mkOpts = (
    find: string,
    replacement = "",
    over: Partial<ReplaceOptions> = {}
): ReplaceOptions => ({
    find,
    replacement,
    regexMode: false,
    exclusions: "",
    protectCallout: true,
    protectFrontmatter: true,
    protectBlocks: true,
    ...over,
});

const runReplace = (content: string, opts: ReplaceOptions) => {
    const rules = parseExclusions(opts.exclusions, opts.protectCallout);
    const { re, error } = buildFindRegex(opts, rules);
    assert.equal(error, null);
    assert.ok(re);
    const ctx = buildProtectContext(content, rules, opts);
    return { ctx, ...applyReplace(content, re as RegExp, opts, ctx) };
};

test("applyReplace：高亮块整块内的命中不被替换（含正文续行与 ^锚点 行）", () => {
    const content = [
        "# 标题",
        "",
        "> [!highlight-笔记]",
        "> 郑州是典型例子[1]",
        "> ^hl-1784425029-9j2",
        "",
        "正文里的[1]应该被清理。",
    ].join("\n");
    const { text, count } = runReplace(content, mkOpts("[1]", ""));
    assert.equal(count, 1, "只有块外的 1 处应被替换");
    assert.ok(text.includes("^hl-1784425029-9j2"), "锚点行必须原样保留");
    assert.ok(text.includes("郑州是典型例子[1]"), "高亮块正文内的 [1] 必须保留");
    assert.ok(!text.includes("正文里的[1]应该被清理"), "块外的 [1] 应被删除");
});

test("applyReplace：frontmatter（笔记属性）内的命中不被替换", () => {
    const content = "---\ntags: [项目A]\n---\n\n正文提到[项目A]。";
    const { text, count } = runReplace(content, mkOpts("[项目A]", "[项目B]"));
    assert.equal(count, 1);
    assert.ok(text.includes("tags: [项目A]"), "frontmatter 不应被改");
    assert.ok(text.includes("正文提到[项目B]"), "正文应被替换");
});

test("countMatches 与 applyReplace 计数一致（干跑预览必须可信）", () => {
    const content = "> [!highlight]\n> 内容[1]\n> ^hl-1\n\n正文[1]与[1]。";
    const opts = mkOpts("[1]", "");
    const rules = parseExclusions(opts.exclusions, opts.protectCallout);
    const { re } = buildFindRegex(opts, rules);
    const ctx = buildProtectContext(content, rules, opts);
    const counted = countMatches(content, re as RegExp, ctx);
    const applied = applyReplace(content, re as RegExp, opts, ctx);
    assert.equal(counted.replaceable, applied.count, "干跑数必须等于实际替换数");
    assert.equal(counted.total, counted.replaceable + counted.protectedCount);
});

test("collectHitGroups：按行聚合，计数与 countMatches 一致（二级页不能和干跑数打架）", () => {
    const content = [
        "---",
        "tags: [A]",
        "---",
        "",
        "第一行[A]与[A]。",
        "",
        "> [!highlight]",
        "> 块内[A]",
        "> ^hl-1",
        "",
    ].join("\n");
    const opts = mkOpts("[A]", "[B]");
    const rules = parseExclusions(opts.exclusions, opts.protectCallout);
    const { re } = buildFindRegex(opts, rules);
    const ctx = buildProtectContext(content, rules, opts);
    const res = collectHitGroups(content, re as RegExp, opts, ctx);
    const counted = countMatches(content, re as RegExp, ctx);

    assert.equal(res.total, counted.total, "明细总数必须等于干跑总数");
    assert.equal(res.replaceable, counted.replaceable);
    assert.equal(res.protectedCount, counted.protectedCount);

    const g = res.groups.find((x) => x.text.includes("第一行"));
    assert.ok(g, "正文那行应有一条明细");
    assert.equal(g!.lineNo, 5, "行号是 1-based，且要算上空行");
    assert.equal(g!.marks.length, 2);
    // 偏移是相对行首的，切片必须正好是命中的 [A]
    assert.equal(g!.text.slice(g!.marks[0].start, g!.marks[0].end), "[A]");
    assert.equal(g!.marks[0].protected, false);
});

test("collectHitGroups：受保护原因分得清 frontmatter / 高亮块 / 行规则", () => {
    const content = ["---", "tags: [A]", "---", "", "> [!highlight]", "> 块内[A]", "", "正文[A]"].join(
        "\n"
    );
    const opts = mkOpts("[A]", "[B]", { exclusions: "line:正文" });
    const rules = parseExclusions(opts.exclusions, opts.protectCallout);
    const { re } = buildFindRegex(opts, rules);
    const ctx = buildProtectContext(content, rules, opts);
    const res = collectHitGroups(content, re as RegExp, opts, ctx);

    assert.equal(res.replaceable, 0, "三处都应被保护");
    assert.equal(res.fmCount, 1);
    assert.equal(res.blockCount, 1);
    assert.equal(res.lineCount, 1);
    assert.equal(res.protectedCount, 3);
    const kinds = res.groups.flatMap((g) => g.marks.map((mk) => mk.kind)).sort();
    assert.deepEqual(kinds, ["block", "fm", "line"]);
});

test("collectHitGroups：正则模式下 replacement 已展开 $1（预览的 → 行不能显示成 $1）", () => {
    const content = "第1章 正文\n第2章 正文";
    const opts = mkOpts("第(\\d)章", "章节$1", { regexMode: true });
    const rules = parseExclusions(opts.exclusions, opts.protectCallout);
    const { re } = buildFindRegex(opts, rules);
    const ctx = buildProtectContext(content, rules, opts);
    const res = collectHitGroups(content, re as RegExp, opts, ctx);
    assert.equal(res.groups.length, 2);
    assert.equal(res.groups[0].marks[0].replacement, "章节1");
    assert.equal(res.groups[1].marks[0].replacement, "章节2");
});

test("applyReplace：正则模式支持 $1 组引用", () => {
    const { text, count } = runReplace(
        "第1章 和第2章",
        mkOpts("第(\\d)章", "章节$1", { regexMode: true })
    );
    assert.equal(count, 2);
    assert.equal(text, "章节1 和章节2");
});

test("applyReplace：allowLine 只替换被勾选的行（逐处勾选批量替换）", () => {
    const content = "蒸汽 A\n蒸汽 B\n蒸汽 C";
    const opts = mkOpts("蒸汽", "水汽");
    const rules = parseExclusions(opts.exclusions, opts.protectCallout);
    const { re } = buildFindRegex(opts, rules);
    const ctx = buildProtectContext(content, rules, opts);
    const lineStarts = [
        0,
        content.indexOf("\n") + 1,
        content.indexOf("\n", content.indexOf("\n") + 1) + 1,
    ];
    // 只勾选第 2 行
    const only = new Set([lineStarts[1]]);
    const picked = applyReplace(content, re as RegExp, opts, ctx, (s) => only.has(s));
    assert.equal(picked.count, 1);
    assert.equal(picked.text, "蒸汽 A\n水汽 B\n蒸汽 C");
    // 不传 allowLine = 全部替换（旧行为不变）
    assert.equal(applyReplace(content, re as RegExp, opts, ctx).count, 3);
});

test("applyReplace：关闭整块保护后块内才会被替换（开关真实生效）", () => {
    const content = "> [!highlight]\n> 内容[1]\n> ^hl-1";
    const guarded = runReplace(content, mkOpts("[1]", "", { protectBlocks: true }));
    assert.equal(guarded.count, 0, "开启整块保护时不应替换");
    const unguarded = runReplace(content, mkOpts("[1]", "", { protectBlocks: false }));
    assert.equal(unguarded.count, 1, "关闭后才会替换（默认始终开启）");
});

const presetOf = (label: string) => {
    const p = CLEANUP_PRESETS.find((x) => x.label === label);
    assert.ok(p, `缺少预设：${label}`);
    return p as (typeof CLEANUP_PRESETS)[number];
};
const applyPreset = (label: string, input: string): string => {
    const p = presetOf(label);
    return input.replace(new RegExp(p.find, "g"), p.replacement);
};

test("CLEANUP_PRESETS：每个预设正则都能编译（点按钮不会报错）", () => {
    for (const p of CLEANUP_PRESETS) {
        assert.doesNotThrow(() => new RegExp(p.find, "g"), `预设「${p.label}」正则无效`);
    }
});

test("CLEANUP_PRESETS：链接→文字 保留可读文字，且不误伤内部链接/普通方括号", () => {
    assert.equal(
        applyPreset("链接→文字", "看这里[人民网报道](https://example.com/a?b=1)结束"),
        "看这里人民网报道结束"
    );
    // [[内部笔记]] 与 [普通方括号] 后面没有 (https://…) → 不应被匹配
    assert.equal(
        applyPreset("链接→文字", "[[内部笔记]]与[普通方括号]"),
        "[[内部笔记]]与[普通方括号]"
    );
});

test("CLEANUP_PRESETS：删裸链接不吃掉结尾的括号", () => {
    assert.equal(applyPreset("删裸链接", "见 https://example.com/x （说明）"), "见  （说明）");
    assert.equal(applyPreset("删裸链接", "(https://a.com/b)"), "()");
});

test("CLEANUP_PRESETS：删图片仅匹配 ![..](..) 形式", () => {
    assert.equal(applyPreset("删图片", "前![图](assets/a.png)后"), "前后");
    // 普通链接不是图片，不该被「删图片」命中
    assert.equal(applyPreset("删图片", "[文档](a.md)"), "[文档](a.md)");
});

test("CLEANUP_PRESETS：prefilter 是必要条件（不含它必定无命中，不会漏判）", () => {
    const samples = [
        "纯中文内容，没有链接。",
        "[[内部笔记]] 与 [普通方括号]",
        "![本地图](assets/a.png)",
        "普通文本 httpsx",
    ];
    for (const p of CLEANUP_PRESETS) {
        if (!p.prefilter) continue;
        for (const s of samples) {
            if (s.includes(p.prefilter)) continue;
            assert.equal(
                s.replace(new RegExp(p.find, "g"), p.replacement),
                s,
                `预设「${p.label}」在不含 prefilter「${p.prefilter}」的文本上产生了命中 → 预筛会漏判`
            );
        }
    }
});

test("prefilterFor：非正则用查找文本本身，正则靠预设必要条件，自定义正则无预筛", () => {
    assert.equal(prefilterFor(mkOpts("abc")), "abc");
    const p = CLEANUP_PRESETS[0];
    assert.equal(
        prefilterFor(mkOpts(p.find, p.replacement, { regexMode: true })),
        "http"
    );
    assert.equal(prefilterFor(mkOpts("\\d+", "", { regexMode: true })), null);
});

test("CLEANUP_PRESETS：链接清理同样受高亮块整块保护约束", () => {
    const content = "> [!highlight]\n> 重要[来源](https://x.com/a)\n> ^hl-1\n\n正文[来源](https://x.com/a)。";
    const p = presetOf("链接→文字");
    const { text, count } = runReplace(
        content,
        mkOpts(p.find, p.replacement, { regexMode: true })
    );
    assert.equal(count, 1, "只有块外的链接被处理");
    assert.ok(text.includes("[来源](https://x.com/a)"), "高亮块内的链接必须原样保留");
    assert.ok(text.includes("正文来源。"), "块外链接应被换成文字");
});

// ===== ReDoS 防护 =====
test("isDangerousRegex：识别典型灾难性回溯", () => {
    assert.equal(isDangerousRegex("(a+)+$"), true);
    assert.equal(isDangerousRegex("(a*)*"), true);
    assert.equal(isDangerousRegex("(a|b)+"), true);
    assert.equal(isDangerousRegex("a++"), true);
});

test("isDangerousRegex：不误伤正常规则", () => {
    // 内置预设（无尾随量词）必须放行
    assert.equal(isDangerousRegex("^(目录|参考|参考资料|导言|前言|后记)$"), false);
    assert.equal(isDangerousRegex("^第.*章$"), false);
    assert.equal(isDangerousRegex("^TODO.*"), false);
    assert.equal(isDangerousRegex("^草稿"), false);
});

// ===== 大纲目录（TOC）=====
test("buildTocLines：按层级过滤，且缩进相对最浅层级计算", () => {
    const hs = [
        { heading: "H2-A", level: 2 },
        { heading: "H3-A", level: 3 },
        { heading: "H4-A", level: 4 },
    ];
    // 只到 H3 → H4 被丢弃；最浅是 H2 → H2 不缩进、H3 缩进两格
    assert.deepEqual(buildTocLines(hs, 3), [
        "- [[#H2-A]]",
        "  - [[#H3-A]]",
    ]);
    // 收到 H4 → 全部收录
    assert.equal(buildTocLines(hs, 4).length, 3);
    // 非法值夹紧：0 → 1（只收 H1，故 H2+ 全被过滤）；99 → 6（全收）
    assert.deepEqual(buildTocLines(hs, 0), []);
    assert.equal(buildTocLines(hs, 99).length, 3);
});

test("buildTocLines：标题里的 | 必须转义（否则后半段会被当成别名吞掉）", () => {
    assert.deepEqual(buildTocLines([{ heading: "A|B", level: 1 }], 3), [
        "- [[#A\\|B]]",
    ]);
});

test("buildTocLines：空标题与空输入不产生垃圾行", () => {
    assert.deepEqual(buildTocLines([], 3), []);
    assert.deepEqual(buildTocLines([{ heading: "   ", level: 1 }], 3), []);
});

test("buildTocBlock：块首尾带标记；无可用标题时返回 null（调用方据此不写文件）", () => {
    const block = buildTocBlock([{ heading: "A", level: 1 }], 3);
    assert.ok(block);
    assert.ok(block!.startsWith(TOC_START));
    assert.ok(block!.endsWith(TOC_END));
    assert.equal(buildTocBlock([], 3), null);
});

test("findTocRange：定位目录块；标记缺失或不完整时返回 null", () => {
    const content = `前言\n${TOC_START}\n- [[#A]]\n${TOC_END}\n正文`;
    const r = findTocRange(content);
    assert.ok(r);
    assert.ok(content.slice(r!.start, r!.end).includes("- [[#A]]"));
    // 完全没目录
    assert.equal(findTocRange("正文"), null);
    // 只有开始标记（被手工删了一半）→ 视为没有目录，避免把正文吃进块里
    assert.equal(findTocRange(`${TOC_START}\n- [[#A]]\n正文`), null);
});

test("frontmatterEnd：目录必须插在 frontmatter 之后", () => {
    const fm = "---\ntitle: X\ntags: [a]\n---\n正文";
    assert.equal(fm.slice(0, frontmatterEnd(fm)), "---\ntitle: X\ntags: [a]\n---\n");
    // 没有 frontmatter → 从头插入
    assert.equal(frontmatterEnd("# 标题\n正文"), 0);
    // 只有开头没有收尾 → 不是合法 frontmatter，按无 frontmatter 处理
    assert.equal(frontmatterEnd("---\ntitle: X\n正文"), 0);
});

test("safeCompileUserRegex：危险与非法正则返回 null，正常正则可编译", () => {
    assert.equal(safeCompileUserRegex("(a+)+$"), null);
    assert.equal(safeCompileUserRegex("([unclosed"), null);
    const ok = safeCompileUserRegex("^目录$");
    assert.ok(ok instanceof RegExp);
    assert.equal(ok?.test("目录"), true);
    assert.equal(ok?.test("目录x"), false);
});

// ===== 章节健康度 =====
/** 从 markdown 文本解析出标题列表（仅测试用，模拟 metadataCache.headings） */
function headingsOf(md: string) {
    const out: Array<{ heading: string; level: number; startLine: number }> = [];
    md.split("\n").forEach((line, i) => {
        const m = line.match(/^(#{1,6})\s+(.+)$/);
        if (m) out.push({ level: m[1].length, heading: m[2].trim(), startLine: i });
    });
    return out;
}
const analyze = (md: string) =>
    analyzeOutlineHealth(headingsOf(md), md.split("\n"), { mode: "chinese" });

test("analyzeOutlineHealth：空章节 = 无子标题且自身无正文（有子标题的是分组标题，不算空）", () => {
    const md = ["# 标题", "", "## A", "", "正文内容", "", "## B", "", "## C", "", "### C1", "", "正文"].join("\n");
    const r = analyze(md);
    const empties = r.issues.filter((i) => i.kind === "empty");
    assert.deepEqual(empties.map((i) => i.heading), ["B"]);
    // C 有子标题 C1 → 不报空；C1 有正文 → 不报空
    assert.ok(!empties.some((i) => i.heading === "C"));
});

test("analyzeOutlineHealth：层级跳级（H1 直接到 H3）", () => {
    const r = analyze("# T\n### D\n正文\n");
    const skips = r.issues.filter((i) => i.kind === "level-skip");
    assert.equal(skips.length, 1);
    assert.equal(skips[0].heading, "D");
    assert.ok(skips[0].detail.includes("H1"));
});

test("analyzeOutlineHealth：嵌套过深（H5/H6 超过 4 层）", () => {
    // H1 → H5 同时命中跳级与过深两类
    const r = analyze("# T\n##### E\n正文\n");
    const kinds = r.issues.map((i) => i.kind);
    assert.ok(kinds.includes("too-deep"));
    assert.ok(kinds.includes("level-skip"));
    // H4 不算过深（阈值是"超过 4 层"）
    assert.ok(!analyze("# T\n#### D\n正文\n").issues.some((i) => i.kind === "too-deep"));
});

test("analyzeOutlineHealth：占比失衡（单节占全文 > 50%）", () => {
    const big = "字".repeat(300);
    const r = analyze(`# T\n## A\n${big}\n## B\n小\n`);
    const un = r.issues.filter((i) => i.kind === "unbalanced");
    assert.equal(un.length, 1);
    assert.equal(un[0].heading, "A");
    assert.ok((un[0].share ?? 0) > 0.9);
});

test("analyzeOutlineHealth：章节过长（自身正文超上限），父章节挂子章节不应误报", () => {
    // 父章节 P 自己几乎没写，却挂了一个 5000 字子章节 C：整节很大但自身正文很短。
    // 若用「整节字数」判，P 会被误报——必须用「自身正文」口径。
    const child = "字".repeat(5000);
    const md = `# P\n## C\n${child}\n`;
    const r = analyzeOutlineHealth(headingsOf(md), md.split("\n"), {
        mode: "chinese",
        sectionWordLimit: 3000,
    });
    const tooLong = r.issues.filter((i) => i.kind === "too-long");
    assert.ok(tooLong.some((i) => i.heading === "C"), "子章节自身 5000 字应报过长");
    assert.ok(!tooLong.some((i) => i.heading === "P"), "父章节自身 0 字不应误报");
});

test("analyzeOutlineHealth：无标题 / 只有一个 H1 时不做占比分析（避免 H1 恒等于 100% 的误报）", () => {
    assert.deepEqual(analyze("没有标题的正文"), { totalCount: 0, analysisLevel: 0, issues: [] });
    const single = analyze("# 唯一的 H1\n正文\n");
    assert.equal(single.analysisLevel, 0);
    assert.ok(!single.issues.some((i) => i.kind === "unbalanced"));
});

// ===== 同文件夹大纲：文件夹取文件 =====
/** 造一个最小文件桩：只需要 path 与 parent.path */
const stub = (path: string) => {
    const idx = path.lastIndexOf("/");
    return { path, parent: idx < 0 ? { path: "/" } : { path: path.slice(0, idx) } };
};
// 保持书写顺序（不用 localeCompare 预排：中文文件名排序结果不稳定，会让断言变得脆弱）
const all = [stub("根笔记.md"), stub("A/A1.md"), stub("A/A2.md"), stub("A/子/B1.md")];

test("collectFilesInFolder：非递归只取直接子文件", () => {
    assert.deepEqual(collectFilesInFolder(all, "A", false).map((f) => f.path), ["A/A1.md", "A/A2.md"]);
});

test("collectFilesInFolder：递归含所有子孙文件夹", () => {
    assert.deepEqual(collectFilesInFolder(all, "A", true).map((f) => f.path), [
        "A/A1.md",
        "A/A2.md",
        "A/子/B1.md",
    ]);
});

test("collectFilesInFolder：库根目录（parent.path === \"/\"）不会被 startsWith(\"//\") 漏掉", () => {
    assert.deepEqual(collectFilesInFolder(all, "/", false).map((f) => f.path), ["根笔记.md"]);
    assert.equal(collectFilesInFolder(all, "/", true).length, 4);
});

test("collectFilesInFolder：文件夹名前缀相同但不是其子目录的文件不会被误收（A ≠ AB）", () => {
    const tricky = [stub("A/x.md"), stub("AB/y.md")];
    assert.deepEqual(collectFilesInFolder(tricky, "A", true).map((f) => f.path), ["A/x.md"]);
});

// ===== 书籍大纲：层级深度压缩 =====
test("computeDepths：跳级（H2 下直接挂 H6）只占一级缩进", () => {
    // 若按 level 差算，6-2=4 会一步缩进 4 级，中间毫无过渡——那正是"六级标题看着很怪异"的根因
    assert.deepEqual(computeDepths([2, 6, 6, 3]), [0, 1, 1, 1]);
});

test("computeDepths：逐级加深，回退时回到对应层", () => {
    assert.deepEqual(computeDepths([1, 2, 3, 2, 3, 1]), [0, 1, 2, 1, 2, 0]);
});

test("computeDepths：同级不叠加缩进（整篇同为 H6 也不会越缩越深）", () => {
    assert.deepEqual(computeDepths([6, 6, 6]), [0, 0, 0]);
    assert.deepEqual(computeDepths([3, 2, 1]), [0, 0, 0]);
});

test("computeDepths：脏数据（0 / NaN / 越界）夹回 1~6，永远不会算出负缩进", () => {
    assert.deepEqual(computeDepths([0, 0]), [0, 0]); // 0 当作 H1
    assert.deepEqual(computeDepths([NaN, NaN]), [0, 0]); // NaN 当作 H1
    assert.deepEqual(computeDepths([9, 9]), [0, 0]); // 越界夹到 H6
    assert.ok(computeDepths([0, NaN, 9, 3]).every((d) => d >= 0));
});

// ===== 书籍大纲：子文件夹分组 =====
test("buildFolderTree：递归时按子文件夹分组，而不是把子孙文件平铺混排", () => {
    const tree = buildFolderTree(all, "A", true);
    assert.equal(tree.path, "A");
    assert.deepEqual(tree.files.map((f) => f.path), ["A/A1.md", "A/A2.md"]);
    assert.equal(tree.children.length, 1);
    assert.equal(tree.children[0].name, "子");
    assert.equal(tree.children[0].path, "A/子");
    assert.deepEqual(tree.children[0].files.map((f) => f.path), ["A/子/B1.md"]);
    // 摊平顺序 = 先本目录、后子目录（与渲染顺序一致）
    assert.deepEqual(flattenGroups(tree).map((f) => f.path), [
        "A/A1.md",
        "A/A2.md",
        "A/子/B1.md",
    ]);
    assert.equal(countGroupFiles(tree), 3);
    assert.equal(countGroupFiles(tree.children[0]), 1);
});

test("buildFolderTree：非递归只有一层，与 collectFilesInFolder 同口径", () => {
    const tree = buildFolderTree(all, "A", false);
    assert.deepEqual(tree.files.map((f) => f.path), ["A/A1.md", "A/A2.md"]);
    assert.equal(tree.children.length, 0);
});

test("buildFolderTree：篇序数字感知（10 排在 2 之后），且 A ≠ AB 不会误收兄弟目录", () => {
    const files = [stub("书/10《资本论》.md"), stub("书/2《资本论》.md"), stub("书/附/1《序》.md")];
    const tree = buildFolderTree(files, "书", true);
    assert.deepEqual(tree.files.map((f) => f.path), ["书/2《资本论》.md", "书/10《资本论》.md"]);
    assert.deepEqual(tree.children.map((c) => c.name), ["附"]);

    const t2 = buildFolderTree([stub("A/x.md"), stub("AB/y.md")], "A", true);
    assert.equal(t2.children.length, 0);
    assert.deepEqual(flattenGroups(t2).map((f) => f.path), ["A/x.md"]);
});

test("buildFolderTree：库根目录下按子文件夹分组（startsWith(\"//\") 陷阱不会漏文件）", () => {
    const tree = buildFolderTree(all, "/", true);
    assert.deepEqual(tree.files.map((f) => f.path), ["根笔记.md"]);
    assert.deepEqual(tree.children.map((c) => c.path), ["A"]);
    assert.deepEqual(tree.children[0].children.map((c) => c.path), ["A/子"]);
    assert.equal(countGroupFiles(tree), 4);
});

// 2026-11-16：本插件曾用 `--hb-warn-*` 当 CSS 变量前缀（`hb` 是"高亮块"的缩写），
// 与插件 id `hdd`（heading-duplicate-detector）对不上，容易被误读成跨插件共享令牌。
// 已统一改名 `--hdd-warn-*`；这条断言防回退（实测另外两个插件都没有定义过 `--hb-warn-*`，
// 所以本次改名纯属命名收口，不存在"抢了别人的变量"）。
test("CSS 令牌前缀统一为 hdd（不再出现 --hb-warn-*）", async () => {
    const css = await readSrc("styles.css");
    assert.doesNotMatch(css, /--hb-warn-/, "不许再出现 hb-warn 前缀");
    assert.match(css, /--hdd-warn-fg:/, "暗/亮两套主题都要定义 hdd-warn 令牌");
});

// 2026-11-16 用户截图：「需要关注」红卡一直悬挂在列表上方、跟着滚动挡内容 → 先挪进滚动区。
// 2026-12-03 用户再截图：它成了贴在视图最顶部的一条独立横条，把「切换视图的通用卡片」那一行占了。
// 定稿口径：**并进头部卡的卡体** —— 既不在列表顶部单独占一行，也不贴在视图顶上，
// 收起头部卡时随卡一起收走；标题行保留一枚带数字的角标，能力不丢。
test("大纲收藏：需要关注区并进头部卡卡体（不单独贴顶），且默认收起", async () => {
    const src = await readSrc("bookmark-view.ts");
    assert.ok(src.includes('cls: "hdbm-list"'), "必须存在滚动容器 .hdbm-list");
    // 卡体里挂（buildHeader 的 body 回调），而不是挂在列表或容器根上。
    // 2026-12-10：卡头容器改由通用骨架提供（shell.head），断言跟着认这个宿主。
    assert.match(
        src,
        /this\.buildHeader\(shell\.head, \(body\) => \{[\s\S]{0,160}this\.renderProblems\(body\)/,
        "需要关注必须渲染进头部卡的卡体"
    );
    assert.doesNotMatch(src, /this\.renderProblems\((listEl|container)\)/, "不许再挂在列表或容器根上");
    assert.match(src, /private problemsCollapsed = true/, "默认收起：数字留在卡头角标，细节点开才看");
    // 卡头角标：有失效项时才出现，点它展开头部卡并展开明细
    assert.match(src, /this\.problemCount\(\) > 0/, "卡头必须有「需要关注 N」角标入口");
    assert.match(src, /setHeadCollapsed\(this\.plugin, "bookmark", false\)/, "点角标要能展开头部卡");
});

// ===== 大纲收藏：重锚定消歧 =====
test("uniqueWithinLineTolerance：容差内恰好一个才认，多个或零个一律不猜", () => {
    const cands = [{ position: { startLine: 2 } }, { position: { startLine: 39 } }];
    // "蒸汽朋克"那个 case：收藏在第 2 行，同文件另一个 H1 在第 39 行 → 唯一命中
    assert.equal(uniqueWithinLineTolerance(cands, 2, 5), cands[0]);
    // 两个都落在容差内 → 交人工，绝不瞎猜（重锚定铁律）
    const close = [{ position: { startLine: 10 } }, { position: { startLine: 13 } }];
    assert.equal(uniqueWithinLineTolerance(close, 11, 5), null);
    // 一个都不在容差内 → 也不猜
    assert.equal(uniqueWithinLineTolerance(cands, 200, 5), null);
});

// ===== 书库：篇序与归属判定 =====
test("naturalCompare：拆成多篇时「10」不会排到「2」前面（localeCompare 会排错）", () => {
    const names = ["1《资本论》", "10《资本论》", "2《资本论》", "20《资本论》", "3《资本论》"];
    assert.deepEqual(names.slice().sort(naturalCompare), [
        "1《资本论》",
        "2《资本论》",
        "3《资本论》",
        "10《资本论》",
        "20《资本论》",
    ]);
    // 这正是 localeCompare 的错误结果，断言"必须不相等"以防哪天改回去
    assert.notDeepEqual(names.slice().sort((a, b) => a.localeCompare(b, "zh")), [
        "1《资本论》",
        "2《资本论》",
        "3《资本论》",
        "10《资本论》",
        "20《资本论》",
    ]);
});

test("naturalCompare：中文序号里嵌数字也能按数值比（第2章 < 第10章）", () => {
    assert.ok(naturalCompare("第2章", "第10章") < 0);
    assert.equal(naturalCompare("第2章", "第2章"), 0);
    assert.ok(naturalCompare("007", "8") < 0); // 前导零按数值 7 处理
});

test("parentFolderPath / defaultBookName：与 collectFilesInFolder 同一口径", () => {
    assert.equal(parentFolderPath("书/资本论/1.md"), "书/资本论");
    assert.equal(parentFolderPath("根笔记.md"), "/");
    assert.equal(defaultBookName("书/资本论"), "资本论");
    assert.equal(defaultBookName("/"), "库根目录");
});

test("pickBookForPath：多本书命中时取路径最长（最具体）的一本", () => {
    const books = [
        { folderPath: "书/资治通鉴", recursive: false },
        { folderPath: "书/资治通鉴/唐纪", recursive: true },
    ];
    assert.equal(pickBookForPath(books, "书/资治通鉴/1.md")?.folderPath, "书/资治通鉴");
    assert.equal(pickBookForPath(books, "书/资治通鉴/唐纪/3.md")?.folderPath, "书/资治通鉴/唐纪");
});

test("pickBookForPath：非递归的书不会收走更深层级的文件", () => {
    const books = [{ folderPath: "书/资本论", recursive: false }];
    assert.equal(pickBookForPath(books, "书/资本论/1.md")?.folderPath, "书/资本论");
    assert.equal(pickBookForPath(books, "书/资本论/卷一/1.md"), null);
    // 前缀相同但不是其子目录，同样不算命中（书/资本论 ≠ 书/资本论别册）
    assert.equal(pickBookForPath(books, "书/资本论别册/1.md"), null);
});

// ===== 书籍大纲：字数统计与展示 =====
test("stripFrontmatter：剥掉 YAML 头部，避免 title/tags 里的英文被算进字数", () => {
    const text = "---\ntitle: 资本论\ntags: [a, b, c]\n---\n正文内容";
    assert.equal(stripFrontmatter(text), "正文内容");
    // 本来就没有 frontmatter：原样返回
    assert.equal(stripFrontmatter("正文内容"), "正文内容");
    // `---` 没闭合（是正文里的分隔线，不是 frontmatter）：绝不能吞掉正文
    const unclosed = "---\n正文内容";
    assert.equal(stripFrontmatter(unclosed), unclosed);
});

test("countTextWords：中文字符 + 英文单词都算，纯英文笔记不会显示成 0 字", () => {
    assert.equal(countTextWords("你好世界"), 4);
    assert.equal(countTextWords("hello world"), 2);
    assert.equal(countTextWords("你好 hello"), 3);
    assert.equal(countTextWords(""), 0);
});

test("formatWordCount：过万换算成「万字」，侧边栏里一眼能读出量级", () => {
    assert.equal(formatWordCount(0), "");
    assert.equal(formatWordCount(999), "999 字");
    assert.equal(formatWordCount(9999), "9999 字");
    assert.equal(formatWordCount(10000), "1.0 万字");
    assert.equal(formatWordCount(123456), "12.3 万字");
    // 过百万不再留小数，否则字符串比正文标题还长
    assert.equal(formatWordCount(12345678), "1235 万字");
});

// ===== 标题链接健康度 =====
const H = (heading: string, level = 2, line = 0) => ({ heading, level, line });

test("matchHeadingAnchor：精确命中（大小写不敏感）→ ok", () => {
    assert.equal(matchHeadingAnchor("引言", [H("引言")]).status, "ok");
    assert.equal(matchHeadingAnchor("Introduction", [H("introduction")]).status, "ok");
});

test("matchHeadingAnchor：只是标点/全半角不同 → renamed（唯一候选，可自动修）", () => {
    const r = matchHeadingAnchor("第一章 引言", [H("第一章：引言")]);
    assert.equal(r.status, "renamed");
    assert.equal(r.candidates[0].heading, "第一章：引言");
});

test("matchHeadingAnchor：相似度命中 → renamed；多个候选 → ambiguous（绝不瞎猜）", () => {
    // dice("abcdefg","abcdefgh") ≈ 0.92 ≥ 0.85
    assert.equal(matchHeadingAnchor("abcdefg", [H("abcdefgh")]).status, "renamed");
    const amb = matchHeadingAnchor("abcdefg", [H("abcdefgh"), H("abcdefgi")]);
    assert.equal(amb.status, "ambiguous");
    assert.equal(amb.candidates.length, 2);
});

test("matchHeadingAnchor：毫无相近标题 → lost；目标笔记无标题 → lost", () => {
    assert.equal(matchHeadingAnchor("abcdefg", [H("完全不相关的内容")]).status, "lost");
    assert.equal(matchHeadingAnchor("引言", []).status, "lost");
});

test("matchHeadingAnchor：空锚点不算问题（避免 `[[笔记#]]` 刷屏）", () => {
    assert.equal(matchHeadingAnchor("", [H("引言")]).status, "ok");
    assert.equal(matchHeadingAnchor("   ", [H("引言")]).status, "ok");
});

test("matchHeadingAnchor：多个标题归一化后相同 → ambiguous", () => {
    // 锚点用全角空格：两条标题归一化后都与它相同，但都不是精确命中 → 二义，交人工
    const r = matchHeadingAnchor("第一章　引言", [H("第一章：引言"), H("第一章 引言")]);
    assert.equal(r.status, "ambiguous");
    assert.equal(r.candidates.length, 2);
});

// OD-10（2026-11-15）：每条判定都必须给出人话判据，否则用户没法自己复核
test("matchHeadingAnchor：六种结局都要带人话判据，且判据里带关键数字", () => {
    const ok = matchHeadingAnchor("引言", [H("引言")]);
    assert.ok(ok.reason.length > 0);

    const renamedExact = matchHeadingAnchor("第一章 引言", [H("第一章：引言")]);
    assert.match(renamedExact.reason, /只有 1 个标题对得上/, "改标点类要说明命中哪条规则");

    const renamedFuzzy = matchHeadingAnchor("abcdefg", [H("abcdefgh")]);
    assert.match(renamedFuzzy.reason, /相似度到 \d+%/, "模糊改名要给出相似度数字");

    const ambiguousMulti = matchHeadingAnchor("abcdefg", [H("abcdefgh"), H("abcdefgi")]);
    assert.match(ambiguousMulti.reason, /有 2 个标题/, "多候选要报候选数");

    const lostNone = matchHeadingAnchor("abcdefg", [H("完全不相关的内容")]);
    assert.match(lostNone.reason, /没有相似度 ≥ \d+%/, "丢失要报阈值");

    const shortAnchor = matchHeadingAnchor("引言序", [H("完全不相干")]);
    assert.match(shortAnchor.reason, /只有 3 字/, "短锚点要说明为何不猜");

    const emptyTarget = matchHeadingAnchor("引言", []);
    assert.match(emptyTarget.reason, /一个标题都没有/);
});

// OD-10（2026-11-15 真实库审查结论）：只差尾部标记的锚点不该被扔进「多个候选」
test("matchHeadingAnchor：核心文本一致（只差（S）/（A）类尾部标记）→ 直接判改名", () => {
    const r = matchHeadingAnchor("联邦权力扩张（B）", [H("联邦权力扩张（A）"), H("别的内容")]);
    assert.equal(r.status, "renamed");
    assert.match(r.reason, /去掉标题尾部的标记/);

    // 核心同名却真的有两处 → 仍然必须人工指定，不能因为剥标记就盲选
    const amb = matchHeadingAnchor("卡片1（book）", [H("卡片1（被引用/2024-05-13）"), H("卡片1（其他）")]);
    assert.equal(amb.status, "ambiguous");

    // 无标记的普通标题不该被这条规则"擦边命中"到含标记的另一个标题之外的东西
    assert.equal(matchHeadingAnchor("联邦权力扩张", [H("联邦权力扩张（A）")]).status, "renamed");
});

test("rewriteLinkAnchor：只换 # 后的标题，别名与嵌入标记原样保留", () => {
    assert.equal(rewriteLinkAnchor("[[笔记#旧标题|显示名]]", "旧标题", "新标题"), "[[笔记#新标题|显示名]]");
    assert.equal(rewriteLinkAnchor("![[笔记#旧标题]]", "旧标题", "新标题"), "![[笔记#新标题]]");
    assert.equal(rewriteLinkAnchor("[[笔记#旧标题]]", "旧标题", "新标题"), "[[笔记#新标题]]");
});

test("rewriteLinkAnchor：原文里找不到该锚点时返回 null（宁可不改，绝不乱改）", () => {
    assert.equal(rewriteLinkAnchor("[[笔记#别的]]", "旧标题", "新标题"), null);
});

// ===== 标题规范化 =====
const RULES = (...ids: NormalizeRuleId[]) => new Set<NormalizeRuleId>(ids);

test("suggestNormalization：去掉去重后缀 (1) / （1） / -副本 / -copy", () => {
    const r = RULES("trim", "dedupe-suffix");
    assert.equal(suggestNormalization("小结 (1)", r)?.newHeading, "小结");
    assert.equal(suggestNormalization("小结（1）", r)?.newHeading, "小结");
    assert.equal(suggestNormalization("小结-副本", r)?.newHeading, "小结");
    assert.equal(suggestNormalization("小结 - copy", r)?.newHeading, "小结");
    assert.equal(suggestNormalization("小结 (12)", r)?.newHeading, "小结");
});

test("suggestNormalization：不删裸数字后缀（否则「销量 2024」会被误杀）", () => {
    assert.equal(suggestNormalization("销量 2024", RULES("trim", "dedupe-suffix")), null);
    assert.equal(suggestNormalization("第一章 2", RULES("trim", "dedupe-suffix")), null);
});

test("suggestNormalization：去首尾空白并折叠中间连续空白", () => {
    assert.equal(suggestNormalization("  小结  ", RULES("trim"))?.newHeading, "小结");
    assert.equal(suggestNormalization("小结   要点", RULES("trim"))?.newHeading, "小结 要点");
});

test("suggestNormalization：干净标题不产生建议；规则未启用也不产生建议", () => {
    assert.equal(suggestNormalization("小结", RULES("trim", "dedupe-suffix")), null);
    assert.equal(suggestNormalization("小结 (1)", RULES()), null);
});

test("suggestNormalization：改完会变成空标题时拒绝（绝不把标题清空）", () => {
    assert.equal(suggestNormalization("  (1)  ", RULES("trim", "dedupe-suffix")), null);
});

test("replaceHeadingTextInLine：保留缩进、# 个数、空格与闭合式标题的尾部 #", () => {
    assert.equal(replaceHeadingTextInLine("## 旧标题", "新标题"), "## 新标题");
    assert.equal(replaceHeadingTextInLine("  ###   旧标题   ###  ", "新标题"), "  ###   新标题   ###  ");
    assert.equal(replaceHeadingTextInLine("#### 旧标题", "新标题"), "#### 新标题");
});

// ===== 作者汇总：标题解析与规范化 =====
test("parseAuthorHeading：半角 | 拆分作者与标题", () => {
    const r = parseAuthorHeading("刘红芹 | 城市层级、融资能力与都市协同发展");
    assert.deepEqual(r, { authors: ["刘红芹"], title: "城市层级、融资能力与都市协同发展" });
});

test("parseAuthorHeading：全角 ｜ 同样识别，且作者块内 、 拆成多位作者", () => {
    const r = parseAuthorHeading("杨阳、赖伯然｜传统民本论的起源");
    assert.deepEqual(r, { authors: ["杨阳", "赖伯然"], title: "传统民本论的起源" });
});

test("parseAuthorHeading：多作者按 、 ， / & 拆分", () => {
    assert.deepEqual(parseAuthorHeading("刘红芹、杨阳、赖伯然 | 论文")!.authors, [
        "刘红芹",
        "杨阳",
        "赖伯然",
    ]);
    assert.deepEqual(parseAuthorHeading("A, B & C | Paper")!.authors, ["A", "B", "C"]);
});

test("parseAuthorHeading：无竖杠返回 null（无作者信息）", () => {
    assert.equal(parseAuthorHeading("民主与民本"), null);
    assert.equal(parseAuthorHeading("引言"), null);
});

test("parseAuthorHeading：空格分隔的合著者拆开", () => {
    assert.deepEqual(
        parseAuthorHeading("王浦劬 张志超 | 德国央地事权划分及其启示")!.authors,
        ["王浦劬", "张志超"]
    );
    assert.deepEqual(
        parseAuthorHeading("曹正汉 钟珮 聂晶 | 郡县制国家现代化")!.authors,
        ["曹正汉", "钟珮", "聂晶"]
    );
});

test("parseAuthorHeading：双竖线 || 折叠为单竖线", () => {
    const r = parseAuthorHeading("温权 || 马克思对资本主义生产方式起源的历史唯物主义检视");
    assert.deepEqual(r!.authors, ["温权"]);
    assert.ok(r!.title.startsWith("马克思对资本主义"));
});

test("parseAuthorHeading：作者居右（标题 | 作者）翻转", () => {
    const r = parseAuthorHeading("县域治理 | 朱光磊：构建政府职责体系是解决基层治理负担过重问题的根本出路");
    assert.deepEqual(r!.authors, ["朱光磊"]);
    assert.ok(r!.title.startsWith("构建政府职责体系"));
});

test("parseAuthorHeading：栏目/专题标签不误当作者", () => {
    assert.equal(parseAuthorHeading("全球汇 | 中国城市规划实践——政府与市场的博弈"), null);
    assert.equal(parseAuthorHeading("都市圈研究 | 孤岛式聚集，还是连绵式展开？"), null);
});

test("parseAuthorHeading：× 分隔（主体×作者）", () => {
    const r = parseAuthorHeading("城市中央公园×张征骑 | 当代城市中央公园发展趋势与展望");
    assert.deepEqual(r!.authors, ["张征骑"]);
    assert.ok(r!.title.includes("当代城市中央公园发展趋势"));
});

test("parseAuthorHeading：【方括号】包裹的作者", () => {
    const r = parseAuthorHeading(
        "教育、伦理与自由专题 |【朱华辉】财富、支配与国家：亚当·斯密论奴隶制的废除与现代自由的基础"
    );
    assert.deepEqual(r!.authors, ["朱华辉"]);
    assert.ok(r!.title.includes("亚当·斯密"));
});

test("detectAuthorNormalization：收窄为「已是 | 但格式乱」", () => {
    // 无 | 不再猜冒号/空格
    assert.equal(detectAuthorNormalization("刘红芹：城市层级研究"), null);
    assert.equal(detectAuthorNormalization("刘红芹 城市层级研究"), null);
    assert.equal(detectAuthorNormalization("第一章 引言"), null);
    // 已是规范 | 不再改
    assert.equal(detectAuthorNormalization("刘红芹 | 城市层级研究"), null);
    // 无空格紧贴补空格
    assert.equal(detectAuthorNormalization("周望|优化纵向间政府职责"), "周望 | 优化纵向间政府职责");
    // 双竖线 → 单竖线
    assert.equal(detectAuthorNormalization("温权 || 马克思对资本主义"), "温权 | 马克思对资本主义");
    // 作者居右翻转
    assert.equal(
        detectAuthorNormalization("县域治理 | 朱光磊：构建政府职责体系"),
        "朱光磊 | 构建政府职责体系 县域治理"
    );
});

test("canonicalAuthorSide：合著分隔符规范（中文→顿号、西文→逗号、空格收拢）", () => {
    // 中文空格合著 → 顿号
    assert.equal(canonicalAuthorSide("王浦劬 张志超"), "王浦劬、张志超");
    // 中文已是顿号 → 不变
    assert.equal(canonicalAuthorSide("杨阳、赖伯然"), "杨阳、赖伯然");
    // 含拉丁名 → 半角逗号，且保留拉丁名内空格（"John Smith" 视为单作者）
    assert.equal(canonicalAuthorSide("A, B & C"), "A, B, C");
    assert.equal(canonicalAuthorSide("John Smith"), "John Smith");
    // 单作者原样
    assert.equal(canonicalAuthorSide("刘红芹"), "刘红芹");
});

test("detectAuthorNormalization：空格分隔的合著收拢为顿号", () => {
    assert.equal(
        detectAuthorNormalization("王浦劬 张志超 | 德国央地事权划分及其启示"),
        "王浦劬、张志超 | 德国央地事权划分及其启示"
    );
    // 已是顿号合著不再改动
    assert.equal(detectAuthorNormalization("杨阳、赖伯然 | 传统民本论的起源"), null);
});

test("looksLikeName / isConfidentName：含连词不是人名；长短阈值不同", () => {
    assert.equal(looksLikeName("民主与民本"), false);
    assert.equal(looksLikeName("刘红芹"), true);
    assert.equal(isConfidentName("刘红芹"), true);
    assert.equal(isConfidentName("a b c d e"), false); // 过长
});

// ===== 大纲收藏备份 md（安全网：序列化 / 解析往返） =====
test("serializeBackup：带 frontmatter 标记、分组区块与 [[笔记#标题]] 链接", () => {
    const md = serializeBackup([
        { filePath: "笔记A", heading: "第一章", groupPath: [] },
        { filePath: "子/笔记B", heading: "小结", groupPath: ["书1"] },
        { filePath: "子/笔记B", heading: "要点", groupPath: ["书1", "第二部分"] },
    ]);
    assert.ok(md.includes(`---`), "应有 frontmatter 分隔");
    assert.ok(md.includes(`${BACKUP_FILE_MARKER}: true`), "应标记备份文件身份");
    assert.ok(md.includes("- [[笔记A#第一章]]"), "顶层收藏应写成 wikilink");
    assert.ok(md.includes("## 书1"), "分组应以 ## 呈现");
    assert.ok(md.includes("### 第二部分") === false, "子分组用 / 拼进 ## 而非 ###");
    assert.ok(md.includes("[[子/笔记B#小结]]"), "带路径的笔记应保留路径");
    assert.ok(md.includes("[[子/笔记B#要点]]"), "嵌套分组下的收藏应正确归属");
});

test("备份 md 序列化↔解析 往返一致（file / heading / 分组路径）", () => {
    const entries = [
        { filePath: "笔记A", heading: "第一章", groupPath: [] as string[] },
        // 半角 | 曾被 wikilink 当显示文本截断锚点（"刘红芹 | 城市层级…"→锚点只剩"刘红芹"），
        // 序列化转全角、解析还原，往返必须拿回原标题。
        // 注意：输出按分组重排，同组条目须放在一起才能按下标比对
        { filePath: "笔记C", heading: "刘红芹 | 城市层级、融资能力与都市协同发展", groupPath: [] },
        { filePath: "子/笔记B", heading: "小结", groupPath: ["书1"] },
        { filePath: "子/笔记B", heading: "要点", groupPath: ["书1", "第二部分"] },
    ];
    const parsed = parseBackupMarkdown(serializeBackup(entries));
    assert.equal(parsed.length, entries.length);
    for (let i = 0; i < entries.length; i++) {
        assert.equal(parsed[i].filePath, entries[i].filePath);
        assert.equal(parsed[i].heading, entries[i].heading);
        assert.deepEqual(parsed[i].groupPath, entries[i].groupPath);
    }
});

test("parseBackupMarkdown：空内容 / 无标记内容 返回空数组（不误恢复）", () => {
    assert.deepEqual(parseBackupMarkdown(""), []);
    assert.deepEqual(parseBackupMarkdown("# 随手记的普通笔记\n随便写点"), []);
    // 缺 frontmatter 标记也不应被当成备份解析
    assert.deepEqual(parseBackupMarkdown("- [[笔记#标题]]"), []);
});

test("parseBackupMarkdown：容错忽略文件主标题与分隔线，只收列表项", () => {
    const md = [
        "---",
        `${BACKUP_FILE_MARKER}: true`,
        "---",
        "# 大纲收藏备份",
        "随便的说明文字",
        "## 分组一",
        "",
        "- [[a#标题1]]",
        "- [[b#标题2]]",
        "---",
        "*最后更新：xxx*",
    ].join("\n");
    const parsed = parseBackupMarkdown(md);
    assert.equal(parsed.length, 2);
    assert.deepEqual(parsed[0], { filePath: "a", heading: "标题1", groupPath: ["分组一"] });
    assert.deepEqual(parsed[1], { filePath: "b", heading: "标题2", groupPath: ["分组一"] });
});

// ===== 插件生成物排除（2026-12-07 · 三插件 V1 前置） =====
// 高亮块的成文/成书产物写 hb-generated，03 的重复标题索引与链接体检必须跳过，
// 否则「## 01 主题 · 首句」会被当成用户标题报重复，且越用越吵。
test("isPluginGeneratedCache：收藏备份 / 高亮块生成物都跳过，普通笔记不跳", () => {
    const mk = (fm: Record<string, unknown> | undefined) => ({ frontmatter: fm }) as any;
    // 收藏备份（旧行为）
    assert.equal(isPluginGeneratedCache(mk({ [BACKUP_FILE_MARKER]: true })), true);
    assert.equal(isPluginGeneratedCache(mk({ [BACKUP_FILE_MARKER]: "true" })), true);
    // 高亮块生成物：字符串与布尔都要认
    assert.equal(isPluginGeneratedCache(mk({ "hb-generated": "book" })), true);
    assert.equal(isPluginGeneratedCache(mk({ "hb-generated": "article" })), true);
    assert.equal(isPluginGeneratedCache(mk({ "hb-generated": true })), true);
    // 普通笔记 / 空值 / 空字符串不跳
    assert.equal(isPluginGeneratedCache(mk({ title: "普通笔记" })), false);
    assert.equal(isPluginGeneratedCache(mk({ "hb-generated": "" })), false);
    assert.equal(isPluginGeneratedCache(mk({ "hb-generated": "   " })), false);
    assert.equal(isPluginGeneratedCache(mk(undefined)), false);
    assert.equal(isPluginGeneratedCache(null), false);
});

test("replaceHeadingTextInLine：非标题行返回 null（调用方应跳过而非硬改）", () => {
    assert.equal(replaceHeadingTextInLine("正文不是标题", "新标题"), null);
    assert.equal(replaceHeadingTextInLine("#没有空格的", "新标题"), null);
});

// ===== 局部大纲导出 =====
const SH = (heading: string, level: number, startLine: number) => ({ heading, level, startLine });

test("computeSectionRange：整节 = 该标题到下一个同级或更高级标题之前（含子标题）", () => {
    const hs = [SH("A", 2, 0), SH("A1", 3, 3), SH("A2", 3, 6), SH("B", 2, 9)];
    assert.deepEqual(computeSectionRange(hs, 0, 20), { startLine: 0, endLine: 8 });
    assert.deepEqual(computeSectionRange(hs, 1, 20), { startLine: 3, endLine: 5 });
    // 最后一节一直到文件末尾
    assert.deepEqual(computeSectionRange(hs, 3, 20), { startLine: 9, endLine: 19 });
});

test("promoteHeadingLevels：H2→H1、H3→H2；层级不会被降到 0", () => {
    assert.deepEqual(promoteHeadingLevels(["## A", "### A1"], 1), ["# A", "## A1"]);
    assert.deepEqual(promoteHeadingLevels(["# A", "## B"], 1), ["# A", "# B"]);
});

test("promoteHeadingLevels：代码块里的 # 不是标题，绝不能被改", () => {
    const lines = ["## 标题", "```py", "# 这是注释不是标题", "```", "正文"];
    assert.deepEqual(promoteHeadingLevels(lines, 1), ["# 标题", "```py", "# 这是注释不是标题", "```", "正文"]);
});

test("buildSectionMarkdown：默认提升层级，并把来源标注插在标题行之后", () => {
    const lines = ["## 章节", "", "正文内容", "", "### 小节", "", "更多正文", "", "## 下一章", "", "不属于本节"];
    const md = buildSectionMarkdown({
        lines,
        range: computeSectionRange([SH("章节", 2, 0), SH("小节", 3, 4), SH("下一章", 2, 7)], 0, lines.length),
        headingLevel: 2,
        includeSource: true,
        sourceLink: "[[原笔记#章节]]",
    });
    const out = md.split("\n");
    assert.equal(out[0], "# 章节");                 // 已提升为 H1
    assert.ok(out.includes("### 小节".replace("###", "##")));  // 子标题同步提升
    assert.ok(md.includes("%% 来源：[[原笔记#章节]] %%"));
    assert.ok(!md.includes("## 下一章"));           // 不属于本节
    assert.ok(!md.includes("不属于本节"));
});

test("buildSectionMarkdown：关闭提升 / 关闭来源标注时保持原样", () => {
    const lines = ["## 章节", "正文"];
    const md = buildSectionMarkdown({
        lines,
        range: { startLine: 0, endLine: 1 },
        headingLevel: 2,
        promote: false,
        includeSource: false,
    });
    assert.equal(md, "## 章节\n正文\n");
});

test("sanitizeFileName：清理非法字符但保留 /（便于写子路径）", () => {
    assert.equal(sanitizeFileName("a/b"), "a/b");
    assert.equal(sanitizeFileName("a:b*?"), "a-b--");
    assert.equal(sanitizeFileName(" 章节 . "), "章节");
});

// ===== 收藏阅读状态 =====
test("normalizeReadState：只认三个合法值，其余（含未设置）一律 undefined", () => {
    assert.equal(normalizeReadState("done"), "done");
    assert.equal(normalizeReadState("reading"), "reading");
    assert.equal(normalizeReadState("unread"), "unread");
    assert.equal(normalizeReadState(undefined), undefined);
    assert.equal(normalizeReadState("done了"), undefined);
});

test("nextReadState：未设置→在读→已读→未读 循环", () => {
    assert.equal(nextReadState(undefined), "reading");
    assert.equal(nextReadState("reading"), "done");
    assert.equal(nextReadState("done"), "unread");
    assert.equal(nextReadState("unread"), "reading");
});

test("normalizeProgress：夹紧到 0~100 并取整；非法值返回 undefined", () => {
    assert.equal(normalizeProgress("60"), 60);
    assert.equal(normalizeProgress(120), 100);
    assert.equal(normalizeProgress(-5), 0);
    assert.equal(normalizeProgress(59.6), 60);
    assert.equal(normalizeProgress("abc"), undefined);
    assert.equal(normalizeProgress(undefined), undefined);
});

test("analyzeOutlineHealth：问题按行号升序返回，便于弹窗分组展示", () => {
    const r = analyze("# T\n##### E\n## F\n");
    const lines = r.issues.map((i) => i.line);
    assert.deepEqual(lines, [...lines].sort((a, b) => a - b));
});

// ===== 悬浮大纲（Floating TOC）=====
const HS = (...a: Array<[string, number, number]>) =>
    a.map(([heading, level, line]) => ({ heading, level, line }));

test("floating-toc / stripInlineMarkdown：剥离行内语法但保留可读文字", () => {
    assert.equal(stripInlineMarkdown("**第一节** 明清"), "第一节 明清");
    assert.equal(stripInlineMarkdown("[[某书#第二章|别名]]"), "某书#第二章");
    assert.equal(stripInlineMarkdown("`code` 与 *斜体*"), "code 与 斜体");
    assert.equal(stripInlineMarkdown("<span>x</span>"), "x");
    // 井号是标题文本的一部分，不能被当成语法剥掉
    assert.equal(stripInlineMarkdown("#hashtag 话题"), "#hashtag 话题");
});

test("floating-toc / buildTocTree：缩进相对最浅层级，只有 H2/H3 的笔记不该空两格", () => {
    const t = buildTocTree(HS(["甲", 2, 0], ["乙", 3, 2], ["丙", 2, 5]), 6);
    assert.deepEqual(t.map((n) => n.depth), [0, 1, 0]);
    assert.deepEqual(t.map((n) => n.line), [0, 2, 5]);
});

test("floating-toc / buildTocTree：标出有子级的条目（决定是否画折叠箭头）", () => {
    const t = buildTocTree(HS(["一", 1, 0], ["一.1", 2, 1], ["二", 1, 9]), 6);
    assert.deepEqual(t.map((n) => n.hasChildren), [true, false, false]);
});

test("floating-toc / buildTocTree：maxLevel 之外更深层被丢弃（默认 3 时不显示 H4+）", () => {
    const t = buildTocTree(HS(["一", 1, 0], ["一.1", 2, 1], ["一.1.1", 3, 2], ["一.1.1.1", 4, 3]), 3);
    assert.deepEqual(t.map((n) => n.level), [1, 2, 3]);
});

test("floating-toc / buildTocTree：折叠某节后其所有后代被标记隐藏", () => {
    const hs = HS(["一", 1, 0], ["一.1", 2, 1], ["一.1.1", 3, 2], ["一.1.1 深", 4, 3], ["二", 1, 8]);
    const key = collapseKey({ level: 2, text: "一.1" });
    const t = buildTocTree(hs, 6, new Set([key]));
    assert.deepEqual(t.map((n) => n.collapsedHidden), [false, false, true, true, false]);
});

test("floating-toc / buildTocTree：同文档同名标题靠行号区分（条目主键必须是 line）", () => {
    const t = buildTocTree(HS(["概述", 2, 3], ["概述", 2, 20]), 6);
    assert.deepEqual(t.map((n) => n.line), [3, 20]);
    assert.notEqual(t[0].index, t[1].index);
});

test("floating-toc / indicatorWidth：深度越深导轨条越短，且级差够大能看出层级", () => {
    const w = [0, 1, 2, 3, 4, 5].map(indicatorWidth);
    for (let i = 1; i < w.length; i++) assert.ok(w[i] < w[i - 1], `depth ${i} 应严格短于前一级`);
    assert.equal(w[0], 28);
    // 上限必须在参考插件的量级（20~36px）：再宽就会超出正文右侧留白、压住文字。
    assert.ok(w[0] <= 32, `最宽 ${w[0]}px 超出正文右侧留白，会遮挡文字`);
    // 级差至少 4px —— 差得太小在深色主题下看不出阶梯（用户实测反馈过）
    for (let i = 1; i < w.length; i++) {
        assert.ok(w[i - 1] - w[i] >= 4, `depth ${i} 的级差太小：${w[i - 1]}→${w[i]}`);
    }
    // 超范围的深度夹到最窄档（与 depth 5 同宽），不会算出负值或 NaN
    assert.equal(indicatorWidth(99), w[5]);
    assert.equal(indicatorWidth(-3), 28);
    assert.equal(indicatorWidth(NaN), 28);
});

test("floating-toc / estimateContentWidthRem：中文按 1、英文按 0.6，且被 cap 夹紧", () => {
    // 4 个汉字 → 4 单位；5 个英文字母 → 3 单位
    assert.ok(estimateContentWidthRem(["清末地理学"]) > estimateContentWidthRem(["abcde"]));
    assert.ok(estimateContentWidthRem(["很长很长很长很长很长很长很长很长很长的一个标题"], 10) <= 10);
});

/**
 * 2026-10-11 血案：悬浮大纲展开成「一字一行」竖排。
 * 真因：自适应宽度只算标题文字（「罗马秦汉」4 字 → 7rem），没算行内固定占位
 * （H1 导轨条 28px + `H1` 胶囊 + 折叠/更多按钮 + 内边距），再加上 `.ftoc-text`
 * 的 overflow-wrap: anywhere，文字列被挤到一两个字宽 → 逐字竖排。
 */
test("floating-toc / autoWidthRem：算入行内固定占位并夹在上下限内（2026-10-11 竖排血案）", async () => {
    // 短标题：必须补占位余量并落地到下限，否则一字一行
    assert.ok(
        autoWidthRem(["罗马秦汉"]) >= FTOC_MIN_W,
        "短标题也必须 ≥ 最小宽度（否则展开后逐字竖排）"
    );
    assert.ok(
        autoWidthRem(["罗马秦汉"]) > estimateContentWidthRem(["罗马秦汉"], 22),
        "自适应宽度必须大于纯文字估算（要把 H 胶囊/导轨条/按钮占位算进去）"
    );
    assert.ok(autoWidthRem(["很长".repeat(60)]) <= FTOC_MAX_W, "极长标题也不超过上限");
    // 接线：视图必须走 autoWidthRem，不能退回纯 estimateContentWidthRem
    const view = await readSrc("floating-toc-view.ts");
    assert.match(
        view,
        /autoWidthRem\(this\.nodes\.map/,
        "applyAutoWidth 必须走 autoWidthRem（含占位余量与下限）"
    );
});

test("floating-toc / computeProgress：不可滚动时为 0，其余夹在 0~100", () => {
    assert.equal(computeProgress(0, 100, 100), 0);
    assert.equal(computeProgress(50, 200, 100), 50);
    assert.equal(computeProgress(999, 200, 100), 100);
    assert.equal(computeProgress(-5, 200, 100), 0);
    assert.equal(computeProgress(10, 0, 0), 0);
});

test("floating-toc / pickActiveIndexByLine：取行号 ≤ 光标的最后一条（光标所在小节）", () => {
    const hs = HS(["一", 1, 0], ["一.1", 2, 5], ["二", 1, 10]);
    assert.equal(pickActiveIndexByLine(hs, 0), 0);
    assert.equal(pickActiveIndexByLine(hs, 7), 1);
    assert.equal(pickActiveIndexByLine(hs, 999), 2);
    assert.equal(pickActiveIndexByLine(hs, -1), -1);
    assert.equal(pickActiveIndexByLine([], 3), -1);
});

test("floating-toc / pickActiveIndexByTops：按元素位置判定，不拿像素和行号混算", () => {
    assert.equal(pickActiveIndexByTops([100, 300, 500], 0), 0);
    assert.equal(pickActiveIndexByTops([100, 300, 500], 320), 1);
    assert.equal(pickActiveIndexByTops([100, 300, 500], 9999), 2);
    // 还在首节之前（标题都还没进视口）也归到第 0 项，避免整条目录无高亮
    assert.equal(pickActiveIndexByTops([100, 300], -50), 0);
    assert.equal(pickActiveIndexByTops([], 0), -1);
});

test("floating-toc / parseTimeTag：年代范围 / 年月 / 年月日 / 公元前", () => {
    const r = parseTimeTag("1368-1420");
    assert.equal(r.start, 1368);
    assert.equal(r.end, 1420);
    assert.equal(r.precision, "year");
    // 各种分隔符等价
    for (const s of ["1368~1420", "1368—1420", "1368至1420", "1368到1420"]) {
        assert.equal(parseTimeTag(s).end, 1420, `"${s}" 的结束年解析不对`);
    }
    assert.equal(parseTimeTag("2026-05").precision, "month");
    assert.equal(parseTimeTag("2026-05-05").precision, "day");
    // 纪元前缀必须「前缀 + 数字」，否则「后勤」这类普通词会被误判
    assert.equal(parseTimeTag("公元前221").start, -221);
    assert.equal(parseTimeTag("前221").start, -221);
    assert.equal(parseTimeTag("后勤安排").precision, "period");
    assert.equal(parseTimeTag("后勤安排").start, undefined);
    assert.equal(parseTimeTag("1368").start, 1368);
});

test("floating-toc / parseTimeTag：文字时期只显示不猜年份，自由标签单独取出", () => {
    const r = parseTimeTag("清初 顾炎武");
    assert.equal(r.precision, "period");
    assert.equal(r.start, undefined);
    assert.equal(r.label, "顾炎武");
    assert.equal(parseTimeTag("19世纪").precision, "period");
});

test("floating-toc / parseTimeTag：空/无法识别时是 unknown（绝不猜、绝不编）", () => {
    assert.equal(parseTimeTag("").precision, "unknown");
    assert.equal(parseTimeTag("随便写点什么").precision, "period");
    assert.equal(parseTimeTag("随便写点什么").start, undefined);
});

test("floating-toc / buildTimeTagText：往返一致（编辑框回填后能原样存回）", () => {
    for (const s of ["1368-1420 清初", "2026-05", "2026-05-05", "公元前221", "清初", "19世纪", "清初 顾炎武"]) {
        const back = buildTimeTagText(parseTimeTag(s));
        assert.equal(back, s, `"${s}" 往返后变形了`);
    }
    assert.equal(buildTimeTagText(parseTimeTag("")), "");
    // head 为空时退化到 start/end 拼接（程序化生成场景）
    assert.equal(buildTimeTagText({ start: 1, end: 2, precision: "year", label: "", head: "", raw: "" }), "1-2");
    assert.equal(buildTimeTagText({ start: 5, end: 5, precision: "year", label: "备注", head: "", raw: "" }), "5 备注");
});

test("floating-toc / makeTimeTagLine + isTimeTagLine：标记行格式与识别", () => {
    const line = makeTimeTagLine("1368-1420 清初");
    assert.equal(line, "%%ht:1368-1420 清初%%");
    assert.ok(isTimeTagLine(line));
    assert.ok(isTimeTagLine("  " + line + "  "));
    assert.ok(!isTimeTagLine("## 普通标题"));
    assert.ok(!isTimeTagLine("%%hd-bm:abc%%"), "收藏硬锚点不能被误认成时间标记");
});

test("floating-toc / readTimeTagAt：只认标题下一行的标记，不跨行找", () => {
    const lines = ["## 甲", "%%ht:1368%%", "正文", "## 乙", "正文"];
    assert.equal(readTimeTagAt(lines, 0), "1368");
    assert.equal(readTimeTagAt(lines, 3), null);
    assert.equal(readTimeTagAt(lines, 99), null);
});

test("floating-toc / writeTimeTagAt：标记写在标题下一行，绝不污染标题行", () => {
    const lines = ["## 甲", "正文"];
    const r = writeTimeTagAt(lines, 0, "1368-1420");
    assert.deepEqual(r.lines, ["## 甲", "%%ht:1368-1420%%", "正文"]);
    // 标题行必须逐字不变 —— 变了会污染重复检测的核心标题
    assert.equal(r.lines[0], lines[0]);
    assert.equal(r.changed, true);
});

test("floating-toc / writeTimeTagAt：同值不重复写、无值不写（幂等，不产生无谓写盘）", () => {
    const lines = ["## 甲", "正文"];
    const same = writeTimeTagAt(lines, 0, "");
    assert.equal(same.changed, false);
    assert.equal(same.lines, lines, "未改动时应原样返回同一引用");

    const once = writeTimeTagAt(lines, 0, "1368").lines;
    const twice = writeTimeTagAt(once, 0, "1368");
    assert.equal(twice.changed, false);
    assert.deepEqual(twice.lines, once);
});

test("floating-toc / writeTimeTagAt：传空串等于删除标记行", () => {
    const lines = ["## 甲", "%%ht:1368%%", "正文"];
    const r = writeTimeTagAt(lines, 0, "");
    assert.equal(r.changed, true);
    assert.deepEqual(r.lines, ["## 甲", "正文"]);
});

test("floating-toc / findOrphanTimeTagLines：标题被删后残留的标记行能被发现", () => {
    const lines = ["## 甲", "%%ht:1368%%", "正文", "%%ht:1420%%", "## 乙"];
    assert.deepEqual(findOrphanTimeTagLines(lines), [3]);
    assert.deepEqual(removeLinesAt(lines, [3]), ["## 甲", "%%ht:1368%%", "正文", "## 乙"]);
    assert.equal(removeLinesAt(lines, []), lines, "无目标时原样返回");
});

test("floating-toc / fuzzyMatch：子序列匹配（片段、首字母缩写）", () => {
    assert.ok(fuzzyMatch("清末", "清末的地理学"));
    assert.ok(fuzzyMatch("明清", "关于明清的文献"));
    // 英文缩写：g(Guo) → m(Min) → w(Wen) 按顺序出现即命中
    assert.ok(fuzzyMatch("gmw", "Guo Min Wen"));
    assert.ok(!fuzzyMatch("清末", "明代地理"));
    assert.ok(!fuzzyMatch("wmg", "Guo Min Wen"), "顺序反了就不该命中");
    assert.ok(!fuzzyMatch("", "任意"), "空查询不该命中全部");
});

test("floating-toc / computeFollowScrollTop：把目标条目移到容器中间，且不滚成负数", () => {
    // 目标在容器下方 800 处，容器高 300、目标高 20 → 下移 800-140=660
    assert.equal(computeFollowScrollTop(0, 300, 800, 20), 660);
    // 目标已在容器上半部分（居中所需的 scrollTop 为负）→ 原地不动，不倒着滚
    assert.equal(computeFollowScrollTop(0, 300, 100, 20), 0);
    // 已在目标位置时原地不动
    assert.equal(computeFollowScrollTop(660, 300, 800, 20), 660);
    // 顶部不会滚成负数
    assert.equal(computeFollowScrollTop(10, 300, 0, 20), 0);
});

test("floating-toc / barGap：篇幅越长间距越大，但有上下限", () => {
    const short = barGap(3);
    const mid = barGap(40);
    const long = barGap(200);
    const huge = barGap(5000);
    assert.ok(long > mid && mid > short, `间距未随篇幅递增：${short}/${mid}/${long}`);
    // 下限 8px：再小就"几乎贴在一起"（用户实测反馈过）
    assert.ok(short >= 8, `短节间距 ${short}px 太小，横条会挤成一团`);
    // 上限 30px：防止某一节把整列撑爆
    assert.ok(huge <= 30, `超长节间距 ${huge}px 失控`);
    assert.equal(huge, 30);
    // 未知/非法行数一律落到下限 8，不能算出 NaN 或负数
    assert.equal(barGap(0), 8);
    assert.equal(barGap(NaN), 8);
    assert.equal(barGap(-100), 8);
    // 3 行的短节要比"未知长度"稍大一点（短节之间也要能分辨）
    assert.equal(short, 14);
    // 长到一定程度后不再增长（封顶）
    assert.equal(barGap(400), barGap(100000));
});

test("floating-toc / scrollProbeOffset：视口上部取样，且矮窗口有下限", () => {
    // 常规高度取 28%
    assert.equal(scrollProbeOffset(1000), 280);
    // 窗口很矮时也不能小于 60，否则取样点会落进标题自己的行里
    assert.equal(scrollProbeOffset(100), 60);
    assert.equal(scrollProbeOffset(0), 60);
    // 非法输入不产生 NaN（NaN 会让 lineBlockAtHeight 抛错）
    assert.equal(scrollProbeOffset(NaN), 60);
    assert.equal(scrollProbeOffset(undefined as unknown as number), 60);
});

test("floating-toc / sectionEndLine：到下一个同级或更高级标题为止", () => {
    const hs = HS(["一", 1, 0], ["一.1", 2, 5], ["一.2", 2, 9], ["二", 1, 20]);
    assert.equal(sectionEndLine(0, 1, hs), 20, "H1 那节要到下一个 H1");
    assert.equal(sectionEndLine(5, 2, hs), 9, "H2 那节要到下一个 H2");
    // 最后一个小节没有下一节 → 到文末
    assert.equal(sectionEndLine(20, 1, hs), -1);
});

test("floating-toc / sectionEndLine：跳级结构下用 level<= 而非 level== 找边界", () => {
    // 结构：H1(a) → H3(b) → H2(c) → H1(d)
    const hs = HS(["一", 1, 0], ["一.0.1", 3, 4], ["一.1", 2, 9], ["尾", 1, 15]);
    // H1 那节要包含它下面所有 H3/H2，直到下一个 H1
    assert.equal(sectionEndLine(0, 1, hs), 15, "H1 那一节要到下一个 H1");
    // H3 那节后面没有同级 H3，正确边界是 H2；
    // 若按 level==3 找会找不到 → 返回 -1，把 H2 与后面全吞进来
    assert.equal(sectionEndLine(4, 3, hs), 9, "H3 那一节到 H2 为止");
    assert.equal(sectionEndLine(9, 2, hs), 15, "H2 那一节到下一个 H1");
});

test("floating-toc / buildSectionText：取出整节原文且裁掉尾部空行", () => {
    const md = "## 甲\n正文甲\n\n## 乙\n正文乙\n\n\n";
    assert.equal(buildSectionText(md, 0, 2), "## 甲\n正文甲");
    assert.equal(buildSectionText(md, 3, 6), "## 乙\n正文乙");
    // endLine=-1 → 到文末
    assert.equal(buildSectionText(md, 3, -1), "## 乙\n正文乙");
    // 行号越界要被夹住，不能抛异常
    assert.equal(buildSectionText(md, -5, 2), "## 甲\n正文甲");
    assert.equal(buildSectionText(md, 99, -1), "");
});


/**
 * 回归护栏：悬浮大纲在移动端"看得见、打得开"（2026-10-05 血案）
 * ------------------------------------------------------------------
 * 用户报「移动端没有悬浮大纲」。查下来功能是**做完了的**（顶条 + 全屏抽屉齐全），
 * 卡在两个肉眼极难发现的地方，故各钉一条：
 *   ① 命令 `toggleFloatingToc` **只读不写** —— 从不翻转 floatingTocEnabled。
 *      关闭状态下点它只弹「已隐藏（可在设置里重新打开）」，用户以为"点了命令就开了"，
 *      实际什么都没发生（唯一能开的入口退回设置页），移动端尤其明显。
 *   ② `styles.css` 在 `min-width:620px` 时**无条件**隐藏移动端顶条+抽屉，
 *      而移动端**横屏 / 平板**宽度常 ≥620px，再叠加 `.is-mobile .ftoc-root` 的隐藏，
 *      两套 DOM 全隐 —— 开了也什么都看不到。
 * 这类"配置/条件写错"的问题读业务逻辑是看不出来的，只有把不变量写成断言才拦得住。
 */

/** 读源码（打包产物在 src/tests/.build/，故按 ../../ 解析到 src/）。 */
async function readSrc(rel: string): Promise<string> {
    const fs = await import("node:fs");
    const url = new URL(`../../${rel}`, import.meta.url);
    try {
        return fs.readFileSync(url, "utf8");
    } catch {
        throw new Error(`读不到 ${rel}（预期解析到 src/${rel}）`);
    }
}

test("命令 toggleFloatingToc 必须真正写回开关，不能只读不写", async () => {
    const src = await readSrc("main.ts");
    const i = src.indexOf("async toggleFloatingToc");
    assert.ok(i > 0, "main.ts 里找不到 toggleFloatingToc");
    const body = src.slice(i, i + 2000);
    assert.match(
        body,
        /this\.settings\.floatingTocEnabled\s*=/,
        "切换命令必须写回 settings.floatingTocEnabled —— 否则命令永远打不开浮层（只会弹一句「已隐藏」）"
    );
    assert.match(body, /refreshAll/, "切换后必须让浮层立即生效（挂载 / 卸载）");
});

test("styles.css：≥620px 隐藏移动端顶条时必须限定「非移动端」", async () => {
    const css = await readSrc("styles.css");
    const block2 = /@media \(min-width: 620px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    assert.ok(block2.includes(".ftoc-mbar"), "该媒体查询应仍负责隐藏移动端顶条");
    assert.match(
        block2,
        /body:not\(\.is-mobile\)/,
        "必须限定 body:not(.is-mobile)：移动端横屏/平板 ≥620px 时否则两套 DOM 全隐，浮层不可见"
    );
    assert.ok(css.includes(".is-mobile .ftoc-root"), "移动端仍须隐藏桌面浮层（这条不能删）");
});

test("移动端顶条标题必须有自己的引用，且 syncTitle 两处都更新", async () => {
    const src = await readSrc("floating-toc-view.ts");
    // 顶条标题不能存进 drawerTitle（会被抽屉标题覆盖 → 顶条永不更新，用户认不出悬浮大纲）
    assert.ok(
        /this\.mobileTitle\s*=\s*bar\.createDiv\(\{ cls: "ftoc-mbar-title"/.test(src),
        "buildMobile 必须把顶条标题存进 this.mobileTitle"
    );
    const i = src.indexOf("private syncTitle");
    const body = src.slice(i, i + 600);
    assert.match(body, /this\.mobileTitle\.textContent/, "syncTitle 必须同步更新移动端顶条标题");
    assert.match(body, /this\.drawerTitle\.textContent/, "syncTitle 也要更新抽屉标题");
});

test("移动端形态：默认「与桌面一致」，且 CSS 覆盖顺序正确", async () => {
    const s = await readSrc("settings.ts");
    assert.match(
        s,
        /floatingTocMobileStyle: "desktop"/,
        "settings 默认值必须是 desktop（用户 2026-10-05：不要阉割版移动端形态）"
    );
    const css = await readSrc("styles.css");
    const hide = css.indexOf(".is-mobile .ftoc-root");
    const show = css.indexOf(".ftoc-desktop-mode .ftoc-root");
    assert.ok(hide > 0 && show > 0, "两条规则都要存在");
    assert.ok(
        show > hide,
        "显示桌面浮层的规则必须写在 .is-mobile .ftoc-root 隐藏规则之后 —— 两者特异性相同且都 !important，靠顺序取胜"
    );
    assert.match(css, /\.ftoc-desktop-mode \.ftoc-root \{\s*display: flex !important;/, "必须用 display: flex 覆盖");
    assert.match(css, /\.ftoc-desktop-mode \.ftoc-mbar,[\s\S]{0,60}display: none !important;/, "顶条与抽屉必须被隐藏");
});

test("移动端「与桌面一致」：容器打标 + 触屏折叠/换行/高度适配，且不强制展开", async () => {
    const v = await readSrc("floating-toc-view.ts");
    assert.match(v, /contentEl\.toggleClass\("ftoc-desktop-mode"/, "必须给视图容器打形态标记");
    assert.match(v, /applyCollapseNow/, "折叠必须**就地**生效（只靠重建会静默无效）");
    assert.ok(
        !/pinByDefault/.test(v),
        "移动端不应强制常驻展开 —— 用户要求像桌面一样先显示横条（2026-10-05）"
    );
    const css = await readSrc("styles.css");
    assert.match(css, /body\.is-mobile \.ftoc-fold \{[^}]*width: 30px/, "触屏折叠按钮必须放大到可点");
    assert.match(css, /body\.is-mobile \.ftoc-text \{[^}]*white-space: normal/, "触屏标题必须完整换行显示");
    assert.match(css, /body\.is-mobile \.ftoc-desktop-mode \.ftoc-panel \{[^}]*height: auto/, "触屏面板高度须按内容自适应");
});

test("floating-toc 视图：重建必须把折叠集合传给 buildTocTree（否则折叠被重建撤销）", async () => {
    const v = await readSrc("floating-toc-view.ts");
    const m = v.match(/buildTocTree\([\s\S]{0,220}?\);/);
    assert.ok(m, "找不到 buildTocTree 调用");
    assert.match(
        m[0],
        /this\.collapsed/,
        "必须传第三个参数（折叠集合）：不传时 collapsedHidden 恒为 false → 用户折叠后一重建就被撤销，" +
            "表现是「图标变了但行没隐藏」（2026-10-05 用户实测两轮）"
    );
});

test("悬浮大纲：折叠只改列表、不重建 DOM（否则触屏面板收回 + 横条整列闪烁）", async () => {
    const v = await readSrc("floating-toc-view.ts");
    const fold = v.match(/fold\.addEventListener\("click"[\s\S]{0,1600}?\n            \}\);/);
    assert.ok(fold, "找不到折叠按钮的点击处理器");
    assert.ok(
        !/void this\.reload\(\)/.test(fold[0]),
        "折叠不得触发 reload：会重建整列条目，触屏下 hover 目标消失 → 面板收回（2026-10-19 用户实测）"
    );
    assert.ok(
        !/bumpEpoch/.test(fold[0]),
        "折叠不得 bumpEpoch：下一次重载清空重建整列，横条会整体闪一下"
    );
    const bars = v.match(/private renderBars\(\)[\s\S]*?\n    \}/);
    assert.ok(bars, "找不到 renderBars");
    assert.ok(!/is-hidden/.test(bars[0]), "导轨条不应随折叠隐藏 —— 它是全篇结构导航");
    const sync = v.match(/private syncActiveClasses\(\)[\s\S]*?\n    \}/);
    assert.ok(sync, "找不到 syncActiveClasses");
    assert.ok(!/is-hidden/.test(sync[0]), "滚动同步也不得按折叠隐藏横条");
    const apply = v.match(/private applyCollapseNow\(\)[\s\S]*?\n    \}/);
    assert.ok(apply, "找不到 applyCollapseNow");
    assert.match(
        apply[0],
        /collapsedHidden = hidden/,
        "就地折叠必须写回 nodes 的 collapsedHidden，否则下一次滚动同步会把折叠撤销"
    );
});

test("floating-toc / 厚度映射三档：等厚一律中档；细微按最长节压缩；明显五档阶梯且落差更大", async () => {
    const { computeThicknessContext, barThickness, THICKNESS_TIERS } = await import(
        "../floating-toc"
    );
    // 典型长笔记：一节独大（离群）+ 其余成梯度
    const chars = [300, 500, 800, 1200, 1600, 2400, 8000];

    // ① 等厚：无论多长都同一厚度，且取中档
    const uni = computeThicknessContext(chars, "uniform");
    assert.equal(barThickness(300, uni), barThickness(8000, uni), "等厚档必须全部相同");
    assert.equal(barThickness(300, uni), THICKNESS_TIERS[2], "等厚档取中档厚度");

    // ② 细微：按最长节平方根压缩（差异细腻、两端 2~5px）
    const sub = computeThicknessContext(chars, "subtle");
    assert.equal(barThickness(8000, sub), 5, "最长节 = 上限 5px");
    assert.ok(barThickness(300, sub) < barThickness(8000, sub), "长节必须更厚");
    assert.ok(barThickness(300, sub) >= 2, "下限 2px（不扁成一条线）");
    const spanSub = barThickness(8000, sub) - barThickness(300, sub);

    // ③ 明显：五档阶梯，级差固定 0.7px；总落差应大于「细微」档
    const dis = computeThicknessContext(chars, "distinct");
    assert.equal(barThickness(300, dis), THICKNESS_TIERS[0], "最短节 = 第一档");
    assert.equal(barThickness(8000, dis), THICKNESS_TIERS[4], "最长节 = 第五档（顶格）");
    const spanDis = barThickness(8000, dis) - barThickness(300, dis);
    assert.ok(spanDis > spanSub, `明显档落差应更大（${spanDis} vs ${spanSub}）`);
    assert.ok(
        barThickness(2400, dis) - barThickness(500, dis) >= 0.7,
        "相邻档差必须肉眼可辨"
    );

    // 单调不减 + 只能取五档
    let prev = 0;
    for (let c = 0; c <= 9000; c += 100) {
        const h = barThickness(c, dis);
        assert.ok(h >= prev, "必须单调不减");
        assert.ok(THICKNESS_TIERS.includes(h), "只能取五档之一");
        prev = h;
    }

    // 等长（书目类笔记每节一两行）→ 三档都统一中档，不凭空造差异
    const flatChars = [100, 105, 110, 108, 102];
    for (const mode of ["uniform", "subtle", "distinct"] as const) {
        const ctx = computeThicknessContext(flatChars, mode);
        assert.equal(ctx.uniform, true, `${mode}：长度几乎一致 → 判等长`);
        assert.equal(barThickness(100, ctx), THICKNESS_TIERS[2], `${mode}：等长统一中档`);
    }

    // 异常输入兜底：无法成分布 → 中档
    const odd = computeThicknessContext([0, -5, Number.NaN]);
    assert.equal(barThickness(0, odd), THICKNESS_TIERS[2], "无法成分布 → 中档");
});

test("floating-toc / 厚度绝对档：按绝对字数分档、跨篇可比、不被等长降级", async () => {
    const { computeThicknessContext, barThickness, ABS_THIN, ABS_NORMAL, ABS_THICK, MIX_TIERS } =
        await import("../floating-toc");

    // 全篇"超短"：绝对档必须整条都细（关键：不能被"等长"降级成中档）
    const allShort = [120, 130, 125, 118, 140];
    const absShort = computeThicknessContext(allShort, "absolute", {
        shortLimit: 500,
        longLimit: 7000,
    });
    assert.equal(absShort.uniform, false, "绝对档不做等长降级");
    for (const c of allShort) assert.equal(barThickness(c, absShort), ABS_THIN, "全篇超短 → 全部最细");

    // 全篇"超长"：整条都粗
    const allLong = [8000, 9000, 7500, 12000];
    const absLong = computeThicknessContext(allLong, "absolute", {
        shortLimit: 500,
        longLimit: 7000,
    });
    for (const c of allLong) assert.equal(barThickness(c, absLong), ABS_THICK, "全篇超长 → 全部顶格");

    // 门槛边界：<短=细、短..长=正常（含端点）、>长=粗
    const ctx = computeThicknessContext([300, 1000, 3000, 6000, 8000], "absolute", {
        shortLimit: 500,
        longLimit: 7000,
    });
    assert.equal(barThickness(499, ctx), ABS_THIN, "499 < 500 → 超短");
    assert.equal(barThickness(500, ctx), ABS_NORMAL, "500 = 门槛 → 正常");
    assert.equal(barThickness(7000, ctx), ABS_NORMAL, "7000 = 门槛 → 正常");
    assert.equal(barThickness(7001, ctx), ABS_THICK, "7001 > 7000 → 超长");
    assert.equal(ABS_NORMAL, 3.9, "正常锚定等厚档 3.9px");
    assert.equal(ABS_THICK, 7.8, "超长 = 正常 ×2");
    assert.equal(ABS_THIN, 2, "超短 = 2px（可见下限）");

    // 不传 opts → 用默认 500 / 7000
    const def = computeThicknessContext([100, 200, 30000], "absolute");
    assert.equal(barThickness(100, def), ABS_THIN, "默认 shortLimit=500");
    assert.equal(barThickness(30000, def), ABS_THICK, "默认 longLimit=7000");

    // 混合：两端按绝对、正常段按篇内分位细分
    const mixed = computeThicknessContext([100, 600, 1500, 3000, 6500, 9000], "mixed", {
        shortLimit: 500,
        longLimit: 7000,
    });
    assert.equal(barThickness(100, mixed), ABS_THIN, "混合：超短 → 最细");
    assert.equal(barThickness(9000, mixed), ABS_THICK, "混合：超长 → 顶格");
    const midVals = new Set([600, 1500, 3000, 6500].map((c) => barThickness(c, mixed)));
    assert.ok(midVals.size >= 2, "混合：正常段内要有分位差别");
    for (const h of midVals) assert.ok(MIX_TIERS.includes(h), "混合正常段只能取 MIX_TIERS");
});

test("floating-toc 视图：渲染目标必须跟随可见形态（抽屉不能恒空）", async () => {
    const v = await readSrc("floating-toc-view.ts");
    assert.match(v, /drawerVisible\(\)/, "必须有统一的抽屉可见判据");
    assert.match(
        v,
        /this\.mode = this\.drawerVisible\(\) \? "mobile" : "desktop"/,
        "renderList 里 mode 必须按可见形态定 —— 否则抽屉形态把列表灌进被隐藏的桌面 listEl，抽屉永远空"
    );
    assert.ok(
        !/if \(Platform\.isMobile\) this\.closeDrawer\(\)/.test(v),
        "点条目后是否关抽屉不能只看 Platform.isMobile（桌面窄窗也走抽屉）"
    );
    assert.match(v, /replayFilterAfterRebuild/, "重建后必须重放搜索过滤");
});

test("styles.css：触屏必须能用「更多」菜单、且隐藏调宽手柄", async () => {
    const css = await readSrc("styles.css");
    assert.match(
        css,
        /body\.is-mobile \.ftoc-desktop-mode \.ftoc-more \{[^}]*pointer-events: auto/,
        "触屏下 .ftoc-more 必须常显且可点（原为 opacity:0 + pointer-events:none 纯 hover）"
    );
    assert.match(css, /body\.is-mobile \.ftoc-grip \{[^}]*display: none/, "触屏隐藏调宽手柄（既摸不到又吞点击）");
    assert.match(css, /body\.is-mobile \.ftoc-search-input \{[^}]*font-size: 16px/, "搜索框 16px 防 iOS 聚焦缩放");
});

test("floating-toc / countDescendants：直接子级与全部后代分别计数", async () => {
    const { countDescendants } = await import("../floating-toc");
    // 结构：A(H1) / A.1(H2) / A.1.1(H3) / A.1.2(H3) / B(H1) / B.1(H2) / C(H1)
    const nodes = [0, 1, 2, 2, 0, 1, 0].map((depth) => ({ depth }));
    const r = countDescendants(nodes);
    assert.deepEqual(r[0], { direct: 1, total: 3 }, "A 直接子级 1 个(A.1)，全部后代 3 个");
    assert.deepEqual(r[1], { direct: 2, total: 2 }, "A.1 直接子级 2 个(A.1.1/A.1.2)，无更深层");
    assert.deepEqual(r[2], { direct: 0, total: 0 }, "叶子节点没有子级");
    assert.deepEqual(r[4], { direct: 1, total: 1 }, "B 只有 B.1");
    assert.deepEqual(r[6], { direct: 0, total: 0 }, "末尾 C 是叶子");
});

test("floating-toc / countDescendants：跳级结构下 direct 只算「紧邻下一层」", async () => {
    const { countDescendants } = await import("../floating-toc");
    // A(H1) 直接跳到 A.1.1(H3)，中间没有 H2：direct 应为 0，total 仍为 1
    const r = countDescendants([0, 2].map((depth) => ({ depth })));
    assert.deepEqual(r[0], { direct: 0, total: 1 });
});

test("styles.css：重复大纲必须有文本级标记（下划线），且层级线按深度就位", async () => {
    const css = await readSrc("styles.css");
    assert.match(css, /\.ftoc-item\.is-dup \.ftoc-text \{[^}]*text-decoration: underline/, "本文档同名必须有下划线");
    assert.match(css, /\.ftoc-item\.is-collected \.ftoc-text \{[^}]*text-decoration-style: dotted/, "全库已收录用点线（更轻）");
    for (const d of [1, 2, 3, 4, 5]) {
        assert.match(
            css,
            new RegExp("\\.ftoc-item\\[data-depth=\"" + d + "\"\\]::after \\{ left: "),
            "层级线必须为深度 " + d + " 指定位置"
        );
    }
    assert.match(css, /\.ftoc-item\[data-depth="0"\]::after \{ display: none/, "顶层不画层级线");
});

test("floating-toc 视图：重复状态要挂到条目上（不能只有 emoji 角标）", async () => {
    const v = await readSrc("floating-toc-view.ts");
    assert.match(v, /toggleClass\("is-dup", !!f\.dup && !f\.collected\)/, "本文档同名 → is-dup");
    assert.match(v, /toggleClass\("is-collected", !!f\.collected\)/, "全库已收录 → is-collected");
});

test("floating-toc：重复标题才出现「跳重复浏览器 / 对比 Diff」两项，且复用主插件命令", async () => {
    const v = await readSrc("floating-toc-view.ts");
    assert.match(v, /if \(selfDup \|\| this\.flags\.get\(n\.line\)\?\.dup/, "必须按「是否重复」决定是否显示这两项");
    assert.match(v, /heading-duplicate-detector:open-duplicate-browser/, "跳重复浏览器应复用命令");
    assert.match(v, /heading-duplicate-detector:compare-heading-content/, "Diff 应复用命令");
    assert.match(v, /private async compareWithDuplicate/, "Diff 前必须先 jumpTo（命令按光标所在标题对比）");
});

test("styles.css：文档内收藏标记的三档浓度必须「实机能看见」（不再 1px/50%）", async () => {
    const css = await readSrc("styles.css");
    // ⚠️ 必须取**最后一处**定义：优化块是在文件末尾追加的（覆盖前面的旧值），
    // 取第一处会读到旧规则，测试会假失败（2026-10-05 实际踩到）。
    const allSubtle = [...css.matchAll(/\.hdbm-mark-subtle \{[^}]*\}/g)];
    const subtle = allSubtle[allSubtle.length - 1];
    assert.ok(subtle, "淡档必须存在");
    assert.match(subtle[0], /--hdbm-dash-width: 1\.5px/, "淡档线宽提到 1.5px（原 1px 实机等于看不见）");
    assert.match(subtle[0], /--hdbm-dash-alpha: 66%/, "淡档 alpha 提到 66%");
    assert.match(css, /\.hdbm-mark-normal \{[^}]*--hdbm-dash-alpha: 85%/, "标准档 alpha 提到 85%");
    assert.match(css, /\.hdbm-cm-marked \{[^}]*box-shadow: inset/, "编辑器必须补上与阅读视图一致的左侧竖条");
});

// ===== v2026.10.06：编辑器内「章节字数」行内小签（纯算法 + 接线 + 样式）=====

test("heading-count.ts 必须零运行时依赖（否则测试包在 node 里打不起来）", async () => {
    const src = await readSrc("heading-count.ts");
    assert.ok(!/from\s+"@codemirror/.test(src), "纯算法文件不得 import codemirror");
    assert.ok(!/from\s+"obsidian"/.test(src), "纯算法文件不得 import obsidian");
});

test("scanHeadings：识别 ATX 标题，跳过代码围栏里的 # 行", () => {
    const lines = [
        "# 真标题",
        "```",
        "# 围栏里的假标题",
        "```",
        "## 真标题2",
    ];
    assert.deepEqual(
        scanHeadings(lines).map((h) => [h.line, h.level]),
        [[0, 1], [4, 2]]
    );
});

test("scanHeadings：frontmatter 内的 # 行不算标题", () => {
    const lines = ["---", "# 属性里的", "x: 1", "---", "# 真"];
    assert.deepEqual(scanHeadings(lines), [{ line: 4, level: 1 }]);
});

test("scanHeadings：`#无空格` 与 7 个 # 都不算标题；缩进三级仍算（与 Obsidian 渲染一致）", () => {
    assert.deepEqual(scanHeadings(["#无空格", "####### 七级"]), []);
    assert.deepEqual(scanHeadings(["   ### 缩进三级"]), [{ line: 0, level: 3 }]);
});

const HC_DOC = [
    "# 一",
    "甲甲甲",
    "## 二",
    "乙乙",
    "### 三",
    "丙",
    "## 四",
    "丁丁丁丁",
    "戊戊",
];

test("computeSectionCounts：X=自身、Y=含子章节、z=本节之后剩余（中文按字）", () => {
    const cs = computeSectionCounts(HC_DOC, scanHeadings(HC_DOC), "chinese");
    const by = new Map(cs.map((c) => [c.line, c]));
    // 全文 12 字；一=3/12、二=2/3、三=1/1（叶子）、四=6/6（叶子）
    assert.deepEqual(
        [by.get(0)!.selfCount, by.get(0)!.totalCount, by.get(0)!.remainingCount],
        [3, 12, 0],
        "H1 自身 3、整棵子树 12、后面没有剩余；⚠️ 12 而非 15 —— 中间那三个子标题行自身的文字不得计入"
    );
    assert.deepEqual(
        [by.get(2)!.selfCount, by.get(2)!.totalCount, by.get(2)!.remainingCount],
        [2, 3, 6],
        "H2 自身 2、含子章节 3、本节之后还剩 6"
    );
    assert.deepEqual(
        [by.get(4)!.selfCount, by.get(4)!.totalCount, by.get(4)!.remainingCount],
        [1, 1, 6],
        "H3 是叶子，自身=整节=1"
    );
    assert.deepEqual(
        [by.get(6)!.selfCount, by.get(6)!.totalCount, by.get(6)!.remainingCount],
        [6, 6, 0],
        "最后一个标题之后剩余 0"
    );
});

test("computeSectionCounts：X=0（标题下直接是子标题）不能被当成叶子", () => {
    const doc = ["# A", "## B", "文文"];
    const cs = computeSectionCounts(doc, scanHeadings(doc), "chinese");
    assert.equal(cs[0].selfCount, 0, "A 下面直接是子标题 → 自身 0");
    assert.equal(cs[0].totalCount, 2, "A 仍是二字的子树");
    assert.equal(sectionCountLabel(cs[0].selfCount, cs[0].totalCount), "0 / 2", "要显示两个数，不能退化成孤零零一个");
    assert.equal(sectionCountLabel(cs[1].selfCount, cs[1].totalCount), "2", "真正的叶子才只显示一个数");
});

test("computeSectionCounts：英文口径按词统计（标题行自身不计入）", () => {
    const doc = ["# Title", "one two three", "## Sub", "four five"];
    const cs = computeSectionCounts(doc, scanHeadings(doc), "english");
    assert.equal(cs[0].selfCount, 3, "H1 自身 3 个词（不含标题里的 Title）");
    assert.equal(cs[0].totalCount, 5, "H1 含子章节 5 个词（3 + 2；标题行的词同样不计）");
    assert.equal(cs[1].selfCount, 2);
});

test("sectionCountLabel：有子章节显示 `X / Y`，叶子只显示 `Y`", () => {
    assert.equal(sectionCountLabel(412, 1520), "412 / 1520");
    assert.equal(sectionCountLabel(1520, 1520), "1520");
    assert.equal(sectionCountLabel(0, 1520), "0 / 1520");
});

test("main.ts：行内章节字数已注册编辑器扩展，且设置变更后刷新", async () => {
    const src = await readSrc("main.ts");
    assert.match(
        src,
        /registerEditorExtension\(this\.headingCountMark\.createExtension\(\)\)/,
        "必须注册编辑器扩展，否则行内小签不会出现"
    );
    assert.match(src, /this\.headingCountMark\?\.refresh\(\)/, "改设置后要立刻重建，不必等下次敲键");
});


test("编辑器内小签：等级徽标 + 默认开启 + 移动端进度/面板契约（2026-10-06 用户反馈）", async () => {
    const mark = await readSrc("heading-count-mark.ts");
    // 2026-10-07 用户拍板：徽标拆到**行首**（H1 标题 字数），故等级由独立 Widget 承载。
    // 行首徽标 Widget 必须拿到层级并渲染 H1~H6 胶囊，且 eq 把层级纳入比较（否则标题改级后旧徽标残留）
    assert.match(
        mark,
        /new HeadingLevelWidget\(c\.level, levelBadge === "hover"\)/,
        "build 必须把标题层级与显示档传进行首徽标 Widget"
    );
    assert.match(mark, /new SectionCountWidget\(label, remaining\)/, "行尾字数 Widget 不再包含层级");
    assert.match(mark, /headingPrefixLength\(line\.text\)/, "徽标必须插到「# 」之后、标题文字之前");
    assert.match(mark, /hdd-hc-lv hdd-hc-lv-start/, "toDOM 必须渲染行首等级徽标元素");
    assert.match(mark, /other\.level === this\.level/, "行首徽标 eq 必须比较层级");
    const settings = await readSrc("settings.ts");
        assert.ok(
        /headingCountShowRemaining: false/.test(settings),
        "z 默认必须为 false（用户拍板：徽标 + X / Y + z 三个数字太吵，z 改为按需开启）"
    );
assert.ok(
        /headingCountEnabled: true/.test(settings),
        "headingCountEnabled 默认必须为 true（用户拍板「默认为开」）"
    );
    const css = await readSrc("styles.css");
    assert.match(css, /\.hdd-hc-lv \{[^}]*font-size: 11px/, "徽标必须显式写死字号且已放大（防继承标题大字号）");
    // 移动端进度：静止 0.35（入口可见）、滚动走全局 1（保留 1 秒淡出）；旧规则（恒 1）不得回流。
    // 0.45 → 0.35 是 e744960（2026-10-10「进度胶囊缩小降遮挡」）的有意下调，测试随之对齐。
    assert.match(
        css,
        /body\.is-mobile \.ftoc-desktop-mode \.ftoc-root:not\(\.is-scrolling\) \.ftoc-progress \{[^}]*opacity: 0\.35/,
        "移动端进度静止态应为 0.35，保留滚动淡出"
    );
    assert.doesNotMatch(
        css,
        /body\.is-mobile \.ftoc-desktop-mode \.ftoc-progress \{[^}]*opacity: 1/,
        "旧规则（恒 1，压死淡出）不得回流"
    );
    const ftoc = await readSrc("floating-toc-view.ts");
    assert.match(
        ftoc,
        /headerEl\.getBoundingClientRect\(\)\.bottom[\s\S]*?contentEl\.getBoundingClientRect\(\)\.top/,
        "面板 top 必须补偿 overlay 标题栏（量重叠高度，不猜平台常量）"
    );
});

/**
 * v2026.10.11：行首等级徽标支持「常驻 / 悬停 / 隐藏」三档。
 * 起因：Ink 等主题自带标题等级徽章（默认开启），与本插件的灰色 H1 胶囊并排
 * → 用户看到两个等级标记（"灰色方块 H1"）。**默认改 hidden**（用户拍板：直接去掉），
 * 三档保留以便换主题后能切回。
 */
test("编辑器内小签：行首等级徽标三档（2026-10-11 与主题徽章撞车修复）", async () => {
    const settings = await readSrc("settings.ts");
    assert.ok(
        /headingCountLevelBadge: "hidden"/.test(settings),
        "行首徽标默认必须为 hidden（2026-10-11 用户拍板：主题已显示等级，叠加会重复）"
    );
    assert.match(settings, /addOption\("hidden"/, "设置面板必须提供「隐藏」档");
    assert.match(settings, /addOption\("always"/, "设置面板必须提供「总是显示」档");
    const mark = await readSrc("heading-count-mark.ts");
    assert.match(
        mark,
        /hdd-hc-lv hdd-hc-lv-start" \+ \(this\.hoverOnly \? " hdd-hc-lv-hover"/,
        "悬停档必须给徽标加 hdd-hc-lv-hover 类"
    );
    assert.match(mark, /other\.hoverOnly === this\.hoverOnly/, "eq 必须比较显示档，否则改档后旧徽标残留");
    assert.match(mark, /if \(levelBadge !== "hidden"\)/, "隐藏档必须完全不渲染行首徽标");
    const css = await readSrc("styles.css");
    assert.match(css, /\.hdd-hc-lv-hover \{ opacity: 0; \}/, "悬停档静止必须完全透明");
    assert.match(
        css,
        /\.cm-line:hover \.hdd-hc-lv-hover \{ opacity: \.78; \}/,
        "悬停标题行才浮现悬停档徽标"
    );
});

test("styles.css：行内小签的样式契约（显式字号/颜色，z 默认不可见、悬停才现）", async () => {
    const css = await readSrc("styles.css");
    // 契约是"必须显式写死字号"，具体值随 24 号设计系统的字号档（12）走，
    // 2026-12-07 字号收敛批次把 12.5 归到 12，断言同步。
    assert.match(css, /\.hdd-wc \{[^}]*font-size: 12px/, "小签必须显式写死字号，否则会继承标题的大字号");
    assert.match(
        css,
        /\.hdd-hc-z \{[^}]*font-size: \.8em/,
        "z 必须明显小于 X / Y（用户要求：灰色小数字，字号小于 X 和 Y）"
    );
    assert.match(css, /\.hdd-wc \{[^}]*color: var\(--text-muted\)/, "小签颜色必须显式指定，否则会跟着标题染色");
    assert.match(css, /\.hdd-hc-z \{[^}]*opacity: 0/, "z 默认必须完全不可见");
    assert.match(css, /\.cm-line:hover \.hdd-hc-z \{ opacity: \.6/, "悬停标题行才浮出 z（不透明度已下调，弱于 X / Y）");
    assert.match(css, /body\.is-mobile \.hdd-hc-z \{ opacity: \.38/, "触屏没有 hover，z 要常显（更淡）");
});

test("字数小签类名不得与体检中心根容器撞名（2026-11-24 血案：被 flex + padding 撑成独占一行）", async () => {
    const ts = await readSrc("heading-count-mark.ts");
    const css = await readSrc("styles.css");
    assert.match(ts, /el\.className = "hdd-wc"/, "小签根元素必须用 hdd-wc");
    assert.ok(!/el\.className = "hdd-hc"/.test(ts), "禁止再用 hdd-hc（那是体检中心根容器）");
    assert.match(css, /\.hdd-wc \{[^}]*font-size: 12px/, "小签样式必须落在 hdd-wc 上");
});

/**
 * 缓存瘦身 v3（2026-10-09）：条目改紧凑元组后的**编解码往返一致性**。
 * 此前 serialize/deserialize 零测试覆盖。止损点：normalized 由 normalize(original) 重建、
 * coreTitle 由分组 key 重建 —— 必须与构建期一致，否则从缓存启动后精确/别名查询会静默错位。
 */
test("缓存条目编解码：往返保留全部运行时字段，且不重复落盘 normalized/coreTitle", () => {
    const original = "知识合成 · 冻土与遗忘曲线";
    const info: HeadingInfo = {
        original,
        normalized: normalize(original),
        coreTitle: normalize(original),   // 构建期 coreTitle 即分组 key
        level: 2,
        filePath: "甲/乙.md",
        position: { startLine: 10, startCol: 3, endLine: 10, endCol: 20 },
        contentRange: { startLine: 11, endLine: 25 },
    };
    const t = encodeHeadingTuple(info, 7);
    assert.equal(t.length, 8, "定长元组：多余字段说明又把可重建值写进去了");
    assert.deepEqual(t, [original, 7, 2, 10, 10, 11, 25, 0]);

    const back = decodeHeadingTuple(t, info.coreTitle, info.filePath);
    assert.equal(back.original, original);
    assert.equal(back.normalized, info.normalized, "normalized 必须由 original 重建且与构建期一致");
    assert.equal(back.coreTitle, info.coreTitle);
    assert.equal(back.level, 2);
    assert.equal(back.filePath, "甲/乙.md");
    assert.deepEqual(back.position, { startLine: 10, endLine: 10, startCol: 0, endCol: 0 });
    assert.deepEqual(back.contentRange, { startLine: 11, endLine: 25 });
    assert.equal(back.from, undefined, "正文标题的 from 应为 undefined");
});

test("缓存条目编解码：frontmatter 来源（无 contentRange、from=frontmatter、position 全 0）也往返一致", () => {
    const info: HeadingInfo = {
        original: "《示例》",
        normalized: normalize("《示例》"),
        coreTitle: normalize("《示例》"),
        level: 1,
        filePath: "a.md",
        position: { startLine: 0, startCol: 0, endLine: 0, endCol: 0 },
        from: "frontmatter",
    };
    const t = encodeHeadingTuple(info, 0);
    assert.equal(t[5], null, "无 contentRange → cStart 为 null");
    assert.equal(t[6], null, "无 contentRange → cEnd 为 null");
    assert.equal(t[7], 1, "frontmatter → fromFlag=1");

    const back = decodeHeadingTuple(t, info.coreTitle, info.filePath);
    assert.equal(back.contentRange, undefined, "null 必须还原为 undefined（不是 {startLine:null}）");
    assert.equal(back.from, "frontmatter");
    assert.equal(back.normalized, info.normalized);
});

// ===== 书籍分类（作者汇总 ·「按分类」模式，2026-10-10）=====
const BK = (p: Partial<BookRecord> & { path: string }): BookRecord => ({
    name: (p.path.split("/").pop() ?? p.path).replace(/\.md$/i, ""),
    mtime: Date.UTC(2026, 0, 1),
    rating: 0,
    categories: [],
    multi: false,
    ...p,
});

test("readCategoryValues：属性本身兼作「这是书」的标记（没有该属性 = 不收录）", () => {
    assert.deepEqual(readCategoryValues({ 书籍: "联邦" }, "书籍"), { hasProp: true, values: ["联邦"] });
    assert.deepEqual(
        readCategoryValues({ 其他: 1 }, "书籍"),
        { hasProp: false, values: [] },
        "没有该属性 → 不是书，视图里完全不显示（故无需再写一个「是书籍」属性）"
    );
});

test("readCategoryValues：多值（数组）全收；空值 → 有属性但无值（归未分类）；trim + 去重", () => {
    assert.deepEqual(readCategoryValues({ 书籍: ["欧盟", "联邦"] }, "书籍"), {
        hasProp: true,
        values: ["欧盟", "联邦"],
    });
    assert.deepEqual(readCategoryValues({ 书籍: "" }, "书籍"), { hasProp: true, values: [] });
    assert.deepEqual(readCategoryValues({ 书籍: null }, "书籍"), { hasProp: true, values: [] });
    assert.deepEqual(readCategoryValues({ 书籍: [" 欧盟 ", "欧盟"] }, "书籍"), {
        hasProp: true,
        values: ["欧盟"],
    });
});

// ===== 合集（2026-10-30：把主题相同/内容重叠的几篇收成一组）=====

test("readCollectionValues：没写该属性 → 空数组（合集不兼作「是书」标记，书库照常显示）", () => {
    assert.deepEqual(readCollectionValues({ 其他: 1 }, "合集"), []);
    assert.deepEqual(readCollectionValues({ 书籍: "欧盟" }, "合集"), [], "有类别不等于有合集");
});

test("readCollectionValues：单值 / 数组多值 / 有属性无值 / trim 去重", () => {
    assert.deepEqual(readCollectionValues({ 合集: "欧盟法" }, "合集"), ["欧盟法"]);
    assert.deepEqual(readCollectionValues({ 合集: ["欧盟法", "条约体系"] }, "合集"), [
        "欧盟法",
        "条约体系",
    ]);
    assert.deepEqual(readCollectionValues({ 合集: "" }, "合集"), []);
    assert.deepEqual(readCollectionValues({ 合集: [" 欧盟法 ", "欧盟法"] }, "合集"), ["欧盟法"]);
});

test("readCollectionValues：属性名留空 = 关闭该维度（永不分组）", () => {
    assert.deepEqual(readCollectionValues({ 合集: "欧盟法" }, ""), []);
});

test("UNCOLLECTED_LABEL：兜底桶文案是「未归入合集」，且与「未分类」是两个桶", () => {
    assert.equal(UNCOLLECTED_LABEL, "未归入合集");
    assert.notEqual(UNCOLLECTED_LABEL, UNCATEGORIZED_LABEL);
});

test("readRating：只认 >0 的数字，缺失 / 0 / 非数字一律当无评分（第二行不显示）", () => {
    assert.equal(readRating({ 评分: 3 }), 3);
    assert.equal(readRating({ rating: 4 }), 4, "兼容英文键 rating");
    assert.equal(readRating({}), 0);
    assert.equal(readRating({ 评分: 0 }), 0);
    assert.equal(readRating({ 评分: "abc" }), 0);
});

test("groupBooksByCategory：多值各归一组；无值归未分类且恒排最后（按书籍数降序）", () => {
    const books = [
        BK({ path: "a.md", categories: ["联邦"] }),
        BK({ path: "b.md", categories: ["欧盟", "联邦"], multi: true }),
        BK({ path: "c.md", categories: [] }), // 有属性无值 → 未分类
    ];
    const g = groupBooksByCategory(books);
    assert.deepEqual(
        g.map((x) => x.label),
        ["联邦", "欧盟", UNCATEGORIZED_LABEL],
        "联邦 2 本排前，未分类恒置底"
    );
    assert.equal(g.find((x) => x.label === "联邦")!.books.length, 2, "多值的书在每组各出现一次");
    assert.equal(g.find((x) => x.label === "欧盟")!.books.length, 1);
    const unc = g.find((x) => x.uncategorized)!;
    assert.equal(unc.key, UNCATEGORIZED_KEY);
    assert.deepEqual(unc.books.map((b) => b.path), ["c.md"]);
});

test("sortBooksByMtimeDesc：按最近修改时间降序（与第二行显示的日期同口径）", () => {
    const books = [
        BK({ path: "old.md", mtime: Date.UTC(2026, 0, 1) }),
        BK({ path: "new.md", mtime: Date.UTC(2026, 2, 1) }),
    ];
    assert.deepEqual(sortBooksByMtimeDesc(books).map((b) => b.path), ["new.md", "old.md"]);
});

test("formatMtime：YYYY-MM-DD（本地时区，月日补零）", () => {
    assert.equal(formatMtime(new Date(2026, 0, 5, 12, 0, 0).getTime()), "2026-01-05");
    assert.equal(formatMtime(new Date(2026, 11, 31, 0, 0, 0).getTime()), "2026-12-31");
});

test("extractBookPreview：跳过开头标题行与空行，取前几行拼接", () => {
    const body = ["# 书名", "", "第一段内容。", "第二段内容。", "第三段内容。"].join("\n");
    assert.equal(extractBookPreview(body, 2), "第一段内容。 第二段内容。");
});

test("extractBookPreview：没有标题行的正文从第一行起取", () => {
    const body = ["开头就是正文。", "第二行。", "第三行。"].join("\n");
    assert.equal(extractBookPreview(body, 2), "开头就是正文。 第二行。");
});

test("extractBookPreview：全文不足上限原样返回；空正文返回空串", () => {
    assert.equal(extractBookPreview("只有一行。", 5), "只有一行。");
    assert.equal(extractBookPreview("# 仅标题\n\n", 5), "");
    assert.equal(extractBookPreview("", 5), "");
});

// ===== 阅读路标（2026-10-10）=====
const TS_A = new Date(2026, 9, 10, 14, 32, 0).getTime(); // 2026-10-10 14:32
const TS_B = new Date(2025, 11, 31, 23, 59, 0).getTime(); // 2025-12-31 23:59（跨年）
const NOW = new Date(2026, 9, 10, 15, 0, 0).getTime();

test("阅读路标：同年省略年份、跨年补年份（否则隔年会误读成今年）", () => {
    assert.equal(stampShort(TS_A, NOW), "10-10 14:32");
    assert.equal(stampShort(TS_B, NOW), "2025-12-31 23:59");
});

test("阅读路标：可见行 / 隐藏行的构造与解析往返一致", () => {
    const vis = buildWaypointLine(TS_A, "这段让我很受触动", "visible", NOW);
    assert.equal(vis, "> 🧭 10-10 14:32 这段让我很受触动");
    const hid = buildWaypointLine(TS_A, "这段让我很受触动", "hidden", NOW);
    assert.equal(hid, "%%hw:2026-10-10 14:32 这段让我很受触动%%");
    // 两种形态都要能被认出来
    assert.ok(isWaypointLine(vis));
    assert.ok(isWaypointLine(hid));
    assert.deepEqual(parseWaypointLine(vis, 2026), { ts: TS_A, text: "这段让我很受触动" });
    assert.deepEqual(parseWaypointLine(hid, 2026), { ts: TS_A, text: "这段让我很受触动" });
});

test("阅读路标：只有时间戳、没有文字也是合法路标", () => {
    const line = buildWaypointLine(TS_A, "", "visible", NOW);
    assert.equal(line, "> 🧭 10-10 14:32");
    assert.deepEqual(parseWaypointLine(line, 2026), { ts: TS_A, text: "" });
});

test("阅读路标：普通正文行不得被误认成路标", () => {
    assert.ok(!isWaypointLine("> 这是一句普通的引用"));
    assert.ok(!isWaypointLine("2026-10-10 14:32 只是写了日期"));
    assert.ok(!isWaypointLine("%%ht:1368-1420%%"), "时间标记 %%ht:%% 不能被当成路标");
    assert.ok(!isWaypointLine("# 标题"));
});

test("阅读路标：插在光标行下方；缺年份的可见行按 fallbackYear 补", () => {
    const lines = ["甲", "乙", "丙"];
    const { lines: out, insertedAt } = insertLineAfter(lines, 1, "> 🧭 10-10 14:32 好句");
    assert.equal(insertedAt, 2, "插在光标行（索引 1）之后");
    assert.deepEqual(out, ["甲", "乙", "> 🧭 10-10 14:32 好句", "丙"]);
    // 省略年份 → 用 fallbackYear 推；换一年推出来的 ts 也跟着变
    const p = parseWaypointLine("> 🧭 10-10 14:32 好句", 2025);
    assert.equal(p!.ts, new Date(2025, 9, 10, 14, 32, 0).getTime());
});

test("阅读路标：扫描全文件（按行号升序），两种形态混合也能扫到", () => {
    const lines = [
        "# 标题",
        "正文",
        "> 🧭 10-10 14:32 第一处",
        "更多正文",
        "%%hw:2025-12-31 23:59 第二处%%",
    ];
    const wps = scanWaypoints(lines, "a.md", 2026);
    assert.deepEqual(wps.map((w) => w.line), [2, 4]);
    assert.equal(wps[0].text, "第一处");
    assert.equal(wps[1].text, "第二处");
    assert.equal(wps[1].ts, TS_B, "隐藏行写了完整年份 → 精确到 2025");
});

test("阅读路标：时间流按时间倒序；无时间戳的排最后", () => {
    const list = [
        { filePath: "a.md", line: 0, ts: TS_B, text: "旧", raw: "" },
        { filePath: "a.md", line: 1, ts: null, text: "没时间", raw: "" },
        { filePath: "a.md", line: 2, ts: TS_A, text: "新", raw: "" },
    ];
    assert.deepEqual(sortByTimeDesc(list).map((w) => w.text), ["新", "旧", "没时间"]);
});

test("阅读路标：按文件聚合，文件内按行号升序（保持笔记里的先后顺序）", () => {
    const list = [
        { filePath: "b.md", line: 5, ts: TS_A, text: "b5", raw: "" },
        { filePath: "a.md", line: 9, ts: TS_A, text: "a9", raw: "" },
        { filePath: "a.md", line: 2, ts: TS_A, text: "a2", raw: "" },
    ];
    const groups = groupByFile(list);
    assert.deepEqual(groups.map((g) => g.filePath), ["a.md", "b.md"], "a 有 2 条排前");
    assert.deepEqual(groups[0].items.map((w) => w.text), ["a2", "a9"]);
});

test("阅读路标：改写/删除必须校验原文（文件被动过就拒绝写回，防误伤）", () => {
    const lines = ["甲", "> 🧭 10-10 14:32 原话", "乙"];
    assert.deepEqual(replaceLine(lines, 1, "> 🧭 10-10 14:32 原话", "> 🧭 10-10 14:32 新话"), [
        "甲",
        "> 🧭 10-10 14:32 新话",
        "乙",
    ]);
    assert.equal(replaceLine(lines, 1, "别的内容", "X"), null, "原文对不上 → 拒绝");
    assert.deepEqual(removeLine(lines, 1, "> 🧭 10-10 14:32 原话"), ["甲", "乙"]);
    assert.equal(removeLine(lines, 1, "别的内容"), null);
    assert.equal(replaceLine(lines, 99, "x", "y"), null, "行号越界 → 拒绝");
});

// ═══ O6（2026-10-15）：对比对 diff 结果缓存 ═══
// 测的是「切回上一个对比对能不能命中」这件事本身：键必须随内容/开关/偏移变化而变化，
// 否则会拿旧结果当新的显示 —— 那比慢一点严重得多。

const DIFF_PARTS = {
    leftPath: "a.md",
    rightPath: "b.md",
    leftTitle: "标题 A",
    rightTitle: "标题 B",
    similarity: 0.9,
    ignoreWhitespace: false,
    leftOffset: 0,
    rightOffset: 0,
    leftText: "甲\n乙",
    rightText: "甲\n丙",
};

const fakeEntry = (tag: string): DiffCacheEntry =>
    ({ result: { tag }, summary: { tag } } as unknown as DiffCacheEntry);

test("diff 缓存：同一对比对命中；内容/开关/偏移一变即换键", () => {
    clearDiffCache();
    const k1 = buildDiffCacheKey(DIFF_PARTS);
    assert.equal(getCachedDiff(k1), undefined, "写入前不命中");
    putCachedDiff(k1, fakeEntry("v1"));
    assert.equal((getCachedDiff(k1) as any)?.result.tag, "v1", "写入后命中");

    assert.equal(buildDiffCacheKey({ ...DIFF_PARTS }), k1, "同参数 → 同键（来回切换能命中）");
    assert.notEqual(buildDiffCacheKey({ ...DIFF_PARTS, rightText: "甲\n丁" }), k1, "右文变了 → 换键");
    assert.notEqual(buildDiffCacheKey({ ...DIFF_PARTS, leftText: "甲" }), k1, "左文变了 → 换键");
    assert.notEqual(buildDiffCacheKey({ ...DIFF_PARTS, ignoreWhitespace: true }), k1, "忽略空白开关变了 → 换键");
    assert.notEqual(buildDiffCacheKey({ ...DIFF_PARTS, leftOffset: 3 }), k1, "行号偏移变了 → 换键");
    assert.notEqual(buildDiffCacheKey({ ...DIFF_PARTS, rightTitle: "标题 C" }), k1, "标题变了 → 换键");
    clearDiffCache();
});

test("diff 缓存：超过上限按插入顺序淘汰最旧的", () => {
    clearDiffCache();
    for (let i = 0; i < 13; i++) {
        putCachedDiff(buildDiffCacheKey({ ...DIFF_PARTS, leftText: "text-" + i }), fakeEntry("e" + i));
    }
    assert.equal(diffCacheSize(), 12, "容量封顶 12 组，不会无限涨");
    assert.equal(
        getCachedDiff(buildDiffCacheKey({ ...DIFF_PARTS, leftText: "text-0" })),
        undefined,
        "最旧的那一组已被淘汰",
    );
    assert.equal(
        (getCachedDiff(buildDiffCacheKey({ ...DIFF_PARTS, leftText: "text-12" })) as any)?.result.tag,
        "e12",
        "最新的一组还在",
    );
    clearDiffCache();
});

// ===== 回归护栏：行内角标「点了没用 / 松手就消失」（2026-10-16 血案）=====
/**
 * 用户报三处，其中两处的根因读业务逻辑看不出来：
 *   ① 电脑端点「×N」角标 —— 必须**一直按住**菜单才显示，一松手就消失；
 *   ② 阅读视图收藏行首「⋯」点了毫无反应（按钮画得出来、就是不动）。
 * 根因①：角标用 mousedown / touchstart 弹菜单 —— Menu 在弹出时注册"点外关闭"，
 *        同一次按压的收尾事件（mouseup / 合成 click）被当成"点在外面"，菜单刚弹出就被关。
 * 根因②：菜单端用 `getHeadingAtCursor`（走重复检测**过滤**索引）反查标题 ——
 *        收藏可以收到 H6 / 短标题，被过滤规则滤掉就返回 null，而代码当时是**静默 return**。
 * 两条都只有在真机上用起来才会暴露，故按源码断言钉住。
 */
test("角标：重复 ×N 必须用 click 弹菜单，不能用 mousedown / touchstart（松手就消失）", async () => {
    const src = await readSrc("duplicate-heading-mark.ts");
    const i = src.indexOf("class DupCountWidget");
    assert.ok(i > 0, "duplicate-heading-mark.ts 里找不到 DupCountWidget");
    const body = src.slice(i, i + 1800);
    assert.match(body, /addEventListener\("click"/, "×N 角标必须监听 click");
    assert.ok(
        !/addEventListener\("mousedown"/.test(body),
        "不能用 mousedown：菜单会被同一次按压的收尾事件立刻关掉"
    );
    assert.ok(
        !/addEventListener\("touchstart"/.test(body),
        "触摸端也走 click：touchstart 之后合成的 click 同样会关掉菜单"
    );
});

test("角标：编辑器内收藏「⋯」同样必须用 click", async () => {
    const src = await readSrc("bookmark-editor-mark.ts");
    const i = src.indexOf("class BookmarkActionWidget");
    assert.ok(i > 0, "bookmark-editor-mark.ts 里找不到 BookmarkActionWidget");
    const body = src.slice(i, i + 1600);
    assert.match(body, /addEventListener\("click"/, "行尾「⋯」必须监听 click");
    assert.ok(!/addEventListener\("mousedown"/.test(body), "不能用 mousedown（松手即关）");
    assert.ok(!/addEventListener\("touchstart"/.test(body), "不能用 touchstart（合成 click 会关掉）");
    assert.match(body, /this\.key/, "eq() 必须按身份键比较，否则改名后复用旧 DOM，回调里是过期行号");
});

test("收藏操作菜单：不许用过滤索引反查标题，且失败必须给 Notice", async () => {
    const src = await readSrc("main.ts");
    const i = src.indexOf("openBookmarkLineMenu(");
    assert.ok(i > 0, "main.ts 里找不到 openBookmarkLineMenu");
    const body = src.slice(i, i + 2600);
    assert.ok(
        !/getHeadingAtCursor\(/.test(body),
        "不能用 getHeadingAtCursor：收藏的 H6 / 短标题会被重复检测口径滤掉 → 菜单静默不弹"
    );
    assert.match(body, /getHeadingAtCursorForBookmark/, "必须用未过滤口径兜底");
    assert.match(body, /findByCoreTitle/, "行号漂移超出容差时要有「同文件同名」兜底");
    assert.match(body, /new Notice\(/, "失败必须可见（Notice），不能静默 return");
});

test("重复标题菜单：其它出现处逐处列出「文件 · 第 N 行」，不再用聚合子菜单", async () => {
	const src = await readSrc("main.ts");
	const i = src.indexOf("openDuplicateLineMenu(");
	const j = src.indexOf("private async jumpToDuplicate");
	assert.ok(i > 0 && j > i, "main.ts 里定位不到 openDuplicateLineMenu 主体");
	const body = src.slice(i, j);
	assert.match(body, /第 \$\{h\.position\.startLine \+ 1\} 行/, "每一处都要带行号");
	assert.match(body, /const MAX_ROWS = 12/, "超量要有上限，菜单不能长到屏幕外");
	assert.ok(!/setSubmenu/.test(body), "其它出现处不再走子菜单（移动端点不开、一个文件只能跳第一处）");
});

// ===== 回归护栏：功能菜单「分页 Tab 强制一行、右侧被截断」（2026-10-16 血案）=====
/**
 * 用户手机截图：功能菜单顶部「首页 / 视图（侧边栏 / 新标签页） / 引导与自检」三个分页
 * 挤在一行，第三个被右侧裁掉。
 *
 * 真因是本文件自己写的样式 helper：`lay()` 用 `style.setProperty(k, v)` 逐条设置，
 * 而 **setProperty 只认 kebab-case** —— 传 `flexWrap: "wrap"` 会被**静默丢弃**
 * （不报错、不生效），容器退回默认 `nowrap`，于是不换行、直接被裁。
 * 同一批被丢的还有 chip 的 borderRadius / boxShadow / whiteSpace / fontSize / lineHeight，
 * 它们"看起来还行"只是因为 Obsidian 默认 button 样式恰好补上了大部分。
 */
test("功能菜单：lay() 必须把 camelCase 转成 kebab（否则 setProperty 静默丢弃）", async () => {
	const src = await readSrc("launcher-menu.ts");
	const i = src.indexOf("function lay(");
	assert.ok(i > 0, "launcher-menu.ts 里找不到 lay()");
	const body = src.slice(i, i + 800);
	assert.match(body, /replace\(\/\[A-Z\]\/g/, "lay() 必须做 camelCase → kebab-case 转换");
	assert.match(body, /startsWith\("--"\)/, "自定义属性（--x）不能被转换");
	assert.match(
		src,
		/flexWrap:\s*"wrap"/,
		"分页 Tab 仍应声明 flexWrap: wrap（转换后它才真正生效）"
	);
});

/**
 * 用户手机截图（2026-10-23）：一屏十几条「正在重建大纲索引...」叠在一起，界面点不动。
 *
 * 真因：启动阶段 `metadataCache.resolved` 会连发，旧实现每次投递都各起一次全库扫描、
 * 各弹一条 3 秒 Notice → 触发频率高于消失速度就堆满屏。
 * 修法三件套：并发合并 + 自动触发最小间隔 + 单例进度提示（只改名，不新建）。
 */
test("进度提示：同一件事只占一条 Notice，重复触发只改文案", () => {
	let created = 0;
	const messages: string[] = [];
	let hidden = false;
	const p = new ProgressNotice("正在重建大纲索引…", (msg, timeout) => {
		created++;
		assert.equal(timeout, 0, "常驻进度必须 timeout=0，否则会自己消失");
		messages.push(msg);
		return {
			setMessage(m: string) {
				messages.push(m);
			},
			hide() {
				hidden = true;
			},
		};
	});

	p.update();
	p.update();
	p.update();
	assert.equal(created, 1, "连发三次也只能创建一条 Notice");
	assert.equal(messages[messages.length - 1], "正在重建大纲索引…");

	p.hide();
	assert.equal(hidden, true, "hide 必须真的收起");

	p.update();
	assert.equal(created, 2, "收起之后再 update 才允许重新开一条");
	p.done("大纲索引重建完成！");
	assert.equal(messages[messages.length - 1], "大纲索引重建完成！");
	// 清掉 done() 的收尾定时器，别让测试进程白等 3 秒
	p.hide();
});

test("重建索引：并发必须合并、自动触发必须节流、提示必须是单例进度", async () => {
	const src = await readSrc("main.ts");
	assert.match(
		src,
		/if \(this\.rebuildInFlight\) return this\.rebuildInFlight;/,
		"必须合并并发重建：resolved 连发时只跑一次"
	);
	assert.match(src, /AUTO_REBUILD_MIN_GAP_MS/, "自动触发必须有最小间隔（否则仍会反复起全库扫描）");
	assert.match(src, /private readonly indexProgress = new ProgressNotice\(/, "必须用单例进度提示");
	assert.doesNotMatch(
		src,
		/new Notice\("正在重建大纲索引\.\.\."\)/,
		"重建开始时不得直接 new Notice —— 那是满屏弹窗的直接原因"
	);
	assert.match(src, /this\.rebuildIndex\("auto"\)/, "resolved / 缓存失败路径必须标 auto，才能走节流");
});

test("缓存饥饿判定 isStarvedCache：真实事故形态必被杀", () => {
    // 2026-10-24 实测事故：605 文件的库，磁盘缓存只有 62 个文件（194/2400 条）
    assert.equal(isStarvedCache(62, 550), true);
    // 正常仓库：过滤后仍覆盖绝大多数有标题的文件
    assert.equal(isStarvedCache(500, 550), false);
    assert.equal(isStarvedCache(550, 550), false);
    // 边界：恰好卡在比例线上不算饥饿（严格小于才饿）
    assert.equal(isStarvedCache(Math.floor(550 * CACHE_STARVATION_RATIO), 550), false);
    assert.equal(isStarvedCache(Math.floor(550 * CACHE_STARVATION_RATIO) - 1, 550), true);
});

test("缓存饥饿判定：候选数为 0 / 非有限值不误判", () => {
    // 空库 / 全是无标题笔记 → 没有候选文件，无从判断饥饿
    assert.equal(isStarvedCache(0, 0), false);
    assert.equal(isStarvedCache(5, 0), false);
    assert.equal(isStarvedCache(NaN, 100), false);
    assert.equal(isStarvedCache(100, NaN), false);
    assert.equal(isStarvedCache(-1, 100), false);
});

/**
 * 命令口径守卫（2026-10-25 第 2/3 轮收口）。
 * ------------------------------------------------------------------
 * 核查结论：42 条命令里 39 条是纯动作名，2 条带功能性副标题（`全库体检：…` / `打开超级大纲：…`），
 * 1 条的冒号在括号内属描述文字 —— **不构成缺陷，不需要批量加「超级大纲：」前缀**：
 *   ① Obsidian 命令面板每行已经用副标题显示插件名，再加一遍是重复信息；
 *   ② 插件名改过两次（「大纲重复检测与合并」→「超级大纲」），把名字写死进 42 条等于埋一次全量改名；
 *   ③ 名字在注册表 / 启动菜单 / 功能导航三处各抄一份，改动面是 3 倍，收益只有观感。
 *
 * 真正会出事的是「三份文案漂移」：改了个 id 却漏改菜单，菜单项会静默失效（点了没反应）。
 * 所以这里锁三条硬约束：id 唯一、name 唯一、两处 UI 引用的 commandId 必须都还在注册表里。
 */
test("命令口径：id/name 不重复，UI 引用的 commandId 必须仍存在", async () => {
    const cmdSrc = await readSrc("commands.ts");
    const rows: { id: string; name: string }[] = [];
    // 2026-11-16：命令统一改走 `reg(plugin, { ... })` 包装（加使用频次埋点）。
    // 只认 addCommand 会让这里解析出 0 条 —— 下面那条 >=40 的断言就是为此设的。
    const reCmd = /(?:addCommand|reg)\(\s*(?:plugin\s*,\s*)?\{[\s\S]{0,400}?id:\s*["']([^"']+)["'][\s\S]{0,300}?name:\s*["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = reCmd.exec(cmdSrc))) rows.push({ id: m[1], name: m[2] });

    assert.ok(
        rows.length >= 40,
        `应解析出全部命令（实际 ${rows.length} 条）—— 解析口径变了就修测试，别让守卫静默失效`
    );

    const ids = new Set<string>();
    const names = new Set<string>();
    for (const r of rows) {
        assert.equal(ids.has(r.id), false, `命令 id 重复：${r.id}`);
        assert.equal(names.has(r.name), false, `命令名重复：${r.name}`);
        ids.add(r.id);
        names.add(r.name);
        assert.equal(
            /^超级大纲[:：]/.test(r.name),
            false,
            `命令名不要以「超级大纲：」开头（面板副标题已显示插件名）：${r.name}`
        );
    }

    // 启动菜单：id → 文案 的静态映射。键必须都是注册过的命令，否则菜单项点了没反应。
    const launcherSrc = await readSrc("launcher-menu.ts");
    const launcherIds = [...launcherSrc.matchAll(/^\t"([a-z0-9-]+)":\s*"[^"]+",?$/gm)].map((x) => x[1]);
    assert.ok(
        launcherIds.length >= 40,
        `启动菜单映射应覆盖全部命令（实际解析到 ${launcherIds.length} 条）`
    );
    for (const id of launcherIds) {
        assert.ok(ids.has(id), `启动菜单引用了不存在的命令 id：${id} —— 改 id 时必须同步 launcher-menu.ts`);
    }

    // 功能导航：只收录常用命令，但引用的 id 同样必须存在
    const guideSrc = await readSrc("guide-modal.ts");
    const guideIds = [...guideSrc.matchAll(/commandId:\s*"([^"]+)"/g)].map((x) => x[1]);
    assert.ok(guideIds.length > 20, `功能导航应收录常用命令（实际 ${guideIds.length} 条）`);
    for (const id of guideIds) {
        assert.ok(ids.has(id), `功能导航引用了不存在的命令 id：${id} —— 改 id 时必须同步 guide-modal.ts`);
    }
});

// 数据文件 store（错误日志 / 作者收藏）的单测，见 tests/stores.ts
import "./stores";
import "./kit-usage.test";
import "./section-score.test";
import "./section-score-doc.test";
import "./section-score-markup.test";
import "./outline-board-data.test";
// 使用频次（3.0 批 0）
import "./usage-log.test";
// 三插件字数口径共享件（3.0 批 1-④）
import "./word-count-core.test";
import "./quick-outline-search.test";
import "./editor-toolbar.test";
// 批61：重绘后按语义键锚定视口（设计件 design/scroll-keep）
import "./scroll-keep.test";

// 3.0 批 1：概览数字可点 / 空态补动作 / 高频命令带热键
import "./launcher-batch1.test";

// 3.0 序 3：体检纯逻辑（Issue 模型 + 四个 adapter + 快照）
import "./health-snapshot.test";

// 3.0 序 4：设置数据的版本化迁移框架
import "./settings-migrations.test";

// 3.0 序 5：体检取数层（口径 + 快照历史裁剪）
import "./health-sources.test";

// 通知收敛：批量导入时跨库重复提醒合并成一条（防刷屏）
import "./cross-dup-notice.test";

// 3.0 序 6：书籍大纲编辑模式（结构手术台）纯逻辑——整节移动/升降级/行号复核
import "./outline-structure-edit.test";
import "./outline-edit-ui.test";

// 3.0 序 7：撤销栈纯逻辑（包装四类写操作，成功才出栈）
import "./undo-stack.test";
import "./undo-stack-ui.test";

// 3.0 序 8：体检报告落笔记（Bases 可查 frontmatter + 自指过滤）
import "./health-report.test";

// UI 审查交接包 T1（2026-11-28）：悬浮目录签名 / 书签降序 / 书签筛选
import "./ui-handoff-t1.test";

// E-3a（2026-12-06）：别名键正则预编译 + 记忆化的等价性对拍
import "./alias-keys-equivalence.test";

// 悬浮大纲顶部避让回归护栏（2026-11-29）：宽泛搜索类不得进入高度测量
import "./ftoc-overlay-selectors.test";

// 错误日志自定义日期复制（2026-12-02）：日期范围纯逻辑护栏
import "./date-range.test";

// 看板 BI 打磨（2026-12-02）：竖柱统一 / 卡片顺序 / 下钻联动 / 配色收敛
import "./board-bi-redesign.test";

// ===== 标题改名检测（v2.0.76）=====
import { detectHeadingRenames } from "../heading-relink-detect";

const snap = (line: number, level: number, heading: string) => ({ line, level, heading });

test("改名检测：同行同层级文字变化 → 认作改名", () => {
    const before = [snap(3, 2, "欧盟法的理论")];
    const after = [snap(3, 2, "欧盟法的理论（上）")];
    const r = detectHeadingRenames("a.md", before, after);
    assert.equal(r.length, 1);
    assert.equal(r[0].oldTitle, "欧盟法的理论");
    assert.equal(r[0].newTitle, "欧盟法的理论（上）");
    assert.equal(r[0].path, "a.md");
});

test("改名检测：上方插入整行导致行号整体位移 → 不认（宁可漏报）", () => {
    const before = [snap(3, 2, "甲"), snap(5, 2, "乙")];
    const after = [snap(4, 2, "甲"), snap(6, 2, "乙")];
    assert.equal(detectHeadingRenames("a.md", before, after).length, 0);
});

test("改名检测：纯新增或纯删除标题 → 不认", () => {
    const before = [snap(1, 1, "甲")];
    const after = [snap(1, 1, "甲"), snap(4, 2, "乙")];
    assert.equal(detectHeadingRenames("a.md", before, after).length, 0);
    assert.equal(detectHeadingRenames("a.md", after, before).length, 0);
});

test("改名检测：改成文件里已存在的标题 → 不猜（链接有歧义）", () => {
    const before = [snap(1, 2, "甲"), snap(5, 2, "乙")];
    const after = [snap(1, 2, "乙"), snap(5, 2, "乙")];
    assert.equal(detectHeadingRenames("a.md", before, after).length, 0);
});

test("改名检测：旧标题在新快照里仍存在 → 不认（是新增同名而非改名）", () => {
    const before = [snap(1, 2, "甲")];
    const after = [snap(1, 2, "丙"), snap(9, 2, "甲")];
    assert.equal(detectHeadingRenames("a.md", before, after).length, 0);
});

test("改名检测：层级变了 → 不猜", () => {
    const before = [snap(1, 2, "甲")];
    const after = [snap(1, 3, "甲升级")];
    assert.equal(detectHeadingRenames("a.md", before, after).length, 0);
});

test("改名检测：只差首尾空白 → 不算改名", () => {
    const before = [snap(1, 2, "甲")];
    const after = [snap(1, 2, "  甲  ")];
    assert.equal(detectHeadingRenames("a.md", before, after).length, 0);
});

// ===== 单标题缓存条数上限（v2026.11.03，B1 漏报修复）=====

test("单标题上限归一化：非法值回落到默认 2000", () => {
    assert.equal(normalizeMaxEntriesPerTitle(undefined), DEFAULT_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(null), DEFAULT_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(NaN), DEFAULT_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle("abc"), DEFAULT_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(Infinity), DEFAULT_MAX_ENTRIES_PER_TITLE);
});

test("单标题上限归一化：越界夹紧，小于下限一律抬到 50", () => {
    // 下限必须是 50 —— 再小就等于回到旧版"漏报"状态
    assert.equal(normalizeMaxEntriesPerTitle(1), MIN_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(0), MIN_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(-999), MIN_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(99999), MAX_MAX_ENTRIES_PER_TITLE);
    assert.equal(normalizeMaxEntriesPerTitle(3000), 3000);
});

test("单标题上限归一化：字符串数字也能吃下（设置框输入）", () => {
    assert.equal(normalizeMaxEntriesPerTitle("2500"), 2500);
    assert.equal(normalizeMaxEntriesPerTitle("1200.7"), 1201);
});

test("单标题上限默认值必须是 2000（不能回到 50）", () => {
    assert.equal(DEFAULT_MAX_ENTRIES_PER_TITLE, 2000);
    assert.ok(DEFAULT_MAX_ENTRIES_PER_TITLE > MIN_MAX_ENTRIES_PER_TITLE);
});

test("缓存裁剪：不得再有硬编码的 50 条上限（漏报根因）", async () => {
    const src = await readSrc("cache-manager.ts");
    assert.doesNotMatch(
        src,
        /MAX_ENTRIES_PER_TITLE\s*=\s*50\b/,
        "单标题上限不能硬编码 50（真实库实测漏报 718 处）"
    );
    assert.match(
        src,
        /truncatedTitles/,
        "裁剪必须留痕（truncatedTitles），否则 UI 无法标「已截断」"
    );
});

test("裁剪留痕必须进缓存文件（重启后仍能提示已截断）", async () => {
    const types = await readSrc("types.ts");
    assert.match(types, /truncatedTitles\?/, "SerializedIndex 必须带 truncatedTitles");
    const idx = await readSrc("heading-index.ts");
    assert.match(idx, /truncatedTitles/, "索引必须能序列化/反序列化裁剪留痕");
});

test("上限必须进设置指纹（改上限要作废旧缓存重建）", async () => {
    const idx = await readSrc("heading-index.ts");
    assert.match(
        idx,
        /this\.maxEntriesPerTitle,\s*\n\s*this\.aliasMatching/,
        "settingsFingerprint 必须包含 maxEntriesPerTitle"
    );
});

test("重复浏览器必须显示「已截断」标记（防止误以为查干净了）", async () => {
    const view = await readSrc("duplicate-browser-view.ts");
    assert.match(view, /getTruncatedCount/, "重复浏览器必须读裁剪留痕");
    assert.match(view, /count-truncated/, "必须带 count-truncated 样式类");
    const css = await readSrc("styles.css");
    assert.match(css, /\.hdd-group-count\.count-truncated/, "必须有对应样式");
});

test("重复浏览器：卡片三行制、一卡至多 3 颗直给钮、同文件只写一次文件名", async () => {
    // 2026-12-10 用户口径：标题 / 统计 / 右侧固定区三行；100% 与「为什么算重复」
    // 必须右对齐成一条竖轴；按钮「一主一次 + 其余进 ⋯」；同文件多处折叠成一个文件名 + ×N。
    const view = await readSrc("duplicate-browser-view.ts");
    assert.match(view, /private buildGroupSide\(/, "右列（重复度 + 判据入口）要单独抽方法，所有卡片同宽");
    assert.match(view, /private fillGroupMeta\(/, "统计行统一走一个方法（纯灰字，不再各发彩色胶囊）");
    assert.match(view, /cls: "hdd-group-side"/);
    assert.match(view, /cls: "hdd-act-left"/);
    assert.match(view, /cls: "hdd-act-right"/);
    assert.match(view, /variant: "primary"/, "合并是唯一实心主操作");
    assert.doesNotMatch(
        view,
        /label: "忽略",\s*variant: "danger"/,
        "忽略是破坏性动作，必须降级进 ⋯，不得与主操作并列直给"
    );
    assert.match(view, /isFirstOfFile/, "同一文件的多处只让文件名出现一次");
    assert.match(view, /hdd-file-x/, "首行用 ×N 标出同文件出现次数");

    const css = await readSrc("styles.css");
    // 批47：卡间距交给网格 gap（14 / 两列 18），组卡自己不再加 margin；
    // 组卡仍须 min-width:0，否则标题的 min-content 会把卡片撑破。
    assert.match(css, /\.hdd-dup-group \{ margin: 0; min-width: 0;/, "组卡不许被标题撑破，卡间距交给网格");
    // 断言认「值」不认「写法」：令牌化之后 14px 会变成 var(--ds-hair-14)，两者等价
    assert.match(
        css,
        /\.hdd-exact-grid \{[^}]*gap: (?:14px|var\(--ds-hair-14\));/,
        "卡片间距 14（= 行间距 2 倍量级）"
    );
    assert.match(css, /\.hdd-group-side \{[\s\S]{0,200}?width: 84px;/, "右列定宽，才形成竖轴");
    assert.match(css, /\.hdd-file-item \.hdd-file-line \{ width: 62px; \}/, "行号列定宽右对齐");
    assert.match(css, /\.hdd-file-item \.hdd-file-count \{ width: 58px;/, "字数列定宽右对齐");
    assert.match(css, /\.hdd-group-lead \{/, "折叠钮与复选框同放引导列，网格列数才稳定");
});

// ===== 写入前陈旧性校验（v2026.11.03，B2 修复）=====

test("内容指纹：同一内容恒等，不同内容不等", () => {
    const a = "# 标题\n\n正文\n";
    assert.equal(fingerprintOf(a), fingerprintOf(a));
    assert.notEqual(fingerprintOf(a), fingerprintOf("# 标题\n\n正文X\n"));
    assert.notEqual(fingerprintOf(""), fingerprintOf("x"));
});

test("内容指纹：长度不同的内容不会碰撞（长度参与指纹）", () => {
    assert.notEqual(fingerprintOf("ab"), fingerprintOf("abc"));
    assert.notEqual(fingerprintOf("a".repeat(1000)), fingerprintOf("a".repeat(1001)));
});

test("指纹比对：没有基线一律判为「已变化」（宁可漏改不可错改）", () => {
    const fp = fingerprintOf("x");
    assert.equal(fingerprintMatches(fp, fingerprintOf("x")), true);
    assert.equal(fingerprintMatches(fp, fingerprintOf("y")), false);
    assert.equal(fingerprintMatches(undefined, fingerprintOf("x")), false);
    assert.equal(fingerprintMatches("", fingerprintOf("x")), false);
});

test("行内容复核：认得普通标题 / 闭合式标题 / 缩进标题", () => {
    assert.equal(headingLineMatches("# 标题", "标题"), true);
    assert.equal(headingLineMatches("## 标题", "标题"), true);
    assert.equal(headingLineMatches("### 标题", "标题"), true);
    assert.equal(headingLineMatches("  ## 标题", "标题"), true);
    assert.equal(headingLineMatches("## 标题 ##", "标题"), true);
});

test("行内容复核：不是标题行 / 标题文本不符 → 判为 false（防改错标题）", () => {
    assert.equal(headingLineMatches("普通正文", "标题"), false);
    assert.equal(headingLineMatches("- 列表项", "标题"), false);
    assert.equal(headingLineMatches("", "标题"), false);
    assert.equal(headingLineMatches("# 另一个标题", "标题"), false);
    assert.equal(headingLineMatches("# 标题 后缀", "标题"), false);
});

test("合并器：写入前必须做指纹整单校验（B2 回归）", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(src, /fingerprintOf/, "合并器必须用内容指纹校验");
    assert.match(src, /已取消合并/, "校验不过必须整单中止并告知用户");
    // 校验必须在备份之前（否则会为注定失败的合并留下无用 .hdd-bak）
    const staleIdx = src.indexOf("staleFiles");
    const backupIdx = src.indexOf("backupSourceFile");
    assert.ok(staleIdx > 0 && backupIdx > 0);
    assert.ok(staleIdx < backupIdx, "陈旧性校验必须排在备份之前");
});

test("合并采集基线时必须记下指纹", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(src, /fingerprint:\s*fingerprintOf\(content\)/, "采集来源时必须记下内容指纹");
    const types = await readSrc("types.ts");
    assert.match(types, /fingerprint\?:\s*string/, "MergeSource 必须带 fingerprint 字段");
});

test("规范化模态：按行号改标题前必须复核那一行还是那个标题", async () => {
    for (const f of ["heading-normalize-modal.ts", "author-normalize-modal.ts"]) {
        const src = await readSrc(f);
        assert.match(src, /headingLineMatches/, `${f} 必须做行内容复核`);
        assert.match(src, /skippedStale/, `${f} 必须统计并提示被跳过的陈旧项`);
    }
});

test("行内容复核与改写函数必须同源（解析口径一致）", async () => {
    const src = await readSrc("heading-normalize.ts");
    assert.match(src, /export function headingLineMatches/, "必须有 headingLineMatches");
    assert.match(src, /export function replaceHeadingTextInLine/, "必须有 replaceHeadingTextInLine");
});

// ===== 就地合并的「被替换段落」告知（M3，v2026.11.03）=====

test("就地合并预览必须列出将被替换成链接的段落", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(src, /interface ReplacedRange/, "必须有 ReplacedRange 类型");
    assert.match(src, /replacedRanges/, "MergePreviewModal 必须接收 replacedRanges");
    assert.match(src, /merge-preview-replaced/, "必须渲染「被替换段落」区块");
    assert.match(src, /会被替换成一行链接/, "必须写明原文不再留在原处");
});

test("被替换段落的行数必须算出来（用户要核对损失多少行）", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(
        src,
        /lines: Math\.max\(1, s\.endLine - s\.startLine \+ 1\)/,
        "必须算出每个被替换段落的行数"
    );
    assert.match(src, /totalLines/, "必须汇总总行数");
    assert.match(src, /fileCount/, "必须统计涉及几个文档");
});

test("主块不算进「被替换」清单（主块是写回并集的那一处）", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(src, /if \(i === base\) return;/, "必须跳过 baseIndex（主块）");
});

test("「被替换段落」样式必须存在且用主题色（不引外部配色）", async () => {
    const css = await readSrc("styles.css");
    assert.match(css, /\.merge-preview-replaced/, "必须有 .merge-preview-replaced 样式");
    assert.match(css, /\.merge-preview-warn/, "必须有 .merge-preview-warn 样式");
    assert.match(css, /var\(--text-warning\)/, "警告色必须走主题变量");
});

// ===== 备份集中目录 + 保留份数（M8：2026.11.03）====

test("备份必须落在库根隐藏目录，不得再生成在笔记同目录", () => {
    assert.equal(BACKUP_DIR, ".hdd-backups");
    const p = backupPathFor("笔记/a.md", "20261103120000123");
    assert.ok(p.startsWith(".hdd-backups/"), "备份必须在集中目录下");
    assert.ok(p.includes("笔记/a.md"), "要保留原目录层级，避免同名冲突");
    assert.ok(!p.startsWith("笔记/"), "备份不得落在笔记目录");
});

test("每份文件的备份保留 10 份（3 份太少，隔几天想撤销就没了）", () => {
    assert.equal(KEEP_BACKUPS, 10);
});

test("备份名可解析出源文件名与时间戳（新版/旧版通用）", () => {
    const p = parseBackupName("a.md.hdd-bak-20261103120000123");
    assert.ok(p);
    assert.equal(p.sourceName, "a.md");
    assert.equal(p.ts, "20261103120000123");
    assert.equal(parseBackupName("a.md"), null);
});

test("备份路径能反推源文件路径（集中目录与旧目录都要对）", () => {
    assert.equal(sourcePathOfBackup(".hdd-backups/笔记/a.md.hdd-bak-20261103120000123"), "笔记/a.md");
    assert.equal(sourcePathOfBackup(".hdd-backups/a.md.hdd-bak-20261103120000123"), "a.md");
    assert.equal(sourcePathOfBackup("笔记/a.md.hdd-bak-20261103120000123"), "笔记/a.md");
});

test("备份按时间倒序（新的在前），撤销回退时才不会拿到旧的那份", () => {
    const sorted = sortBackupPathsDesc([
        ".hdd-backups/a.md.hdd-bak-20261101100000000",
        ".hdd-backups/a.md.hdd-bak-20261103120000123",
        ".hdd-backups/a.md.hdd-bak-20261102000000000",
    ]);
    assert.equal(sorted[0].includes("20261103120000123"), true);
    assert.equal(sorted[2].includes("20261101100000000"), true);
});

test("备份目录层级：源文件在子目录时备份也放在对应子目录", () => {
    assert.equal(backupDirFor("笔记/a.md"), ".hdd-backups/笔记");
    assert.equal(backupDirFor("a.md"), ".hdd-backups");
});

test("备份时间戳固定长度且可排序（毫秒后缀防同秒覆盖）", () => {
    const ts = backupTimestamp(new Date("2026-11-03T12:00:00.123Z"));
    assert.equal(ts.length, 17);
    assert.match(ts, /^\d{17}$/);
});

test("合并器必须走集中备份，不得再自己拼同目录备份名", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(src, /backupFile\(this\.app, file\)/, "备份必须委托 backup-store");
    assert.ok(!/\.hdd-bak-\$\{/.test(src), "不得再把备份名直接拼在源文件路径后");
});

test("撤销合并必须用底层读取 + 回退到最新可用备份", async () => {
    const src = await readSrc("merge-exporter.ts");
    assert.match(src, /readBackup\(this\.app, e\.backupPath\)/, "必须用 readBackup 读（隐藏目录不在索引里）");
    assert.match(src, /listBackupsFor\(this\.app, e\.path\)/, "记录的那份没了要回退找最新可用备份");
});

// ===== 功能导航一致性（2026-11-03 修 verify-nav 失真）=====

test("阅读路标命令必须进两个导航（GuideModal 硬编码清单 + launcher 分区）", async () => {
    const guide = await readSrc("guide-modal.ts");
    assert.match(guide, /commandId: "insert-reading-waypoint"/, "GuideModal 必须列出阅读路标");
    const launcher = await readSrc("launcher-menu.ts");
    assert.match(
        launcher,
        /"insert-reading-waypoint": "大纲收藏"/,
        "launcher 必须给它分区，否则掉进「其它功能」"
    );
});

test("launcher 必须保留中文名兜底（findCommand 取不到 name 时不显示英文 id）", async () => {
    const launcher = await readSrc("launcher-menu.ts");
    assert.match(launcher, /const CURATED_LABELS/, "必须有中文名兜底表");
    assert.match(launcher, /CURATED_LABELS\[id\] \?\? findCommandName/, "取名时必须优先用兜底表");
});

// ===== 无意义链接体检（2026-11-06）=====

test("classifyDest：死链 / 页码 / 可疑 / 空文字 四类分对，正常外链放过", () => {
    assert.equal(classifyDest("javascript:void(0);", "17"), "deadlink");
    // 微信残留会把括号转义成 \( \)：整串仍要认成死链，否则这条规则等于只做一半
    assert.equal(classifyDest("javascript:void\\(0\\);", "原创 陈赟"), "deadlink");
    assert.equal(classifyDest("P．159", "15"), "pageref");
    assert.equal(classifyDest("p.12", "3"), "pageref");
    assert.equal(classifyDest("第89页", "2"), "pageref");
    // 真实库里的区间/全角/古籍变体（干跑时抓到的，规则必须覆盖，否则 45 处漏成"待人工"）
    assert.equal(classifyDest("P514-515", "9"), "pageref");
    assert.equal(classifyDest("pp4-8", "2"), "pageref");
    assert.equal(classifyDest("p521−523", "3"), "pageref");
    assert.equal(classifyDest("P288、296", "3"), "pageref");
    assert.equal(classifyDest("P１１２", "3"), "pageref");
    assert.equal(classifyDest("第35-36页", "3"), "pageref");
    assert.equal(classifyDest("卷117《刘祎之传》P.4251", "3"), "pageref");
    assert.equal(classifyDest("志第四礼仪上,3105", "2"), "pageref");
    assert.equal(classifyDest("https://a.com/x", "3"), null);
    assert.equal(classifyDest("#标题", "目录"), null);
    assert.equal(classifyDest("2008", "3"), "suspect");
    assert.equal(classifyDest("", "3"), null);
    assert.equal(classifyDest("https://a.com", ""), "emptylabel");
    assert.equal(classifyDest("javascript:;", ""), "deadlink");
});

test("suggestFor：死链去语法保文字，页码转 [编号]（页码），其余不乱给建议", () => {
    assert.equal(suggestFor("deadlink", "悸花", "javascript:void(0);"), "悸花");
    assert.equal(suggestFor("pageref", "15", "P．159"), "[15]（P．159）");
    assert.equal(suggestFor("suspect", "3", "2008"), null);
    assert.equal(suggestFor("emptylabel", "", "https://a.com"), null);
    assert.equal(suggestFor("deadlink", "  ", "javascript:;"), null, "空文字不自动改");
});

test("scanContent：死链含转义括号能整串认出，替换后文字不变", () => {
    const src = "正文 [悸花](javascript:void(0);) 续 [原创](javascript:void\\(0\\);) 完";
    const issues = scanContent("a.md", src);
    assert.equal(issues.length, 2);
    assert.equal(issues[0].original, "[悸花](javascript:void(0);)");
    assert.equal(issues[1].original, "[原创](javascript:void\\(0\\);)");
    const { text, count } = applyIssues(src, issues);
    assert.equal(count, 2);
    assert.equal(text, "正文 悸花 续 原创 完");
});

test("scanContent：图片 / 围栏代码块 / 行内代码一律不动", () => {
    const src = [
        "![图](javascript:void(0);)",
        "```js",
        "const a = [1](javascript:;);",
        "```",
        "行内 `[x](javascript:;)` 保留",
        "真问题 [15](P．159)",
    ].join("\n");
    const issues = scanContent("a.md", src);
    assert.equal(issues.length, 1, "只有最后一行的页码引用算问题");
    assert.equal(issues[0].kind, "pageref");
    assert.equal(issues[0].line, 5);
});

test("scanContent：跨行链接跳过（改它会合并行、破坏结构）", () => {
    const src = "[标题\n续](javascript:void(0);)";
    assert.equal(scanContent("a.md", src).length, 0);
});

test("scanContent：可解析成笔记的内链不算问题（防 suspect 误报）", () => {
    const src = "[3](https://a.com/x) 与 [某篇笔记](某篇笔记)";
    assert.equal(
        scanContent("a.md", src, { isResolvable: (d) => d === "某篇笔记" }).length,
        0
    );
    const raw = scanContent("a.md", src);
    assert.equal(raw.length, 1, "没有解析器时先按 suspect 报出");
    assert.equal(raw[0].kind, "suspect");
});

test("applyIssues：原文被手工改过就放弃这处，绝不按过期偏移盲改", () => {
    const src = "[15](P．159)";
    const issues = scanContent("a.md", src);
    assert.equal(issues.length, 1);
    const { text, count } = applyIssues("已被手工改掉 [15](P．160)", issues);
    assert.equal(count, 0);
    assert.equal(text, "已被手工改掉 [15](P．160)");
});

test("批量修复必须先备份再写盘（备份失败即中止）", async () => {
    const src = await readSrc("meaningless-links-scan.ts");
    const backupAt = src.indexOf("adapter.write(`${dir}/${name}`");
    const writeAt = src.indexOf("await app.vault.modify(");
    assert.ok(backupAt > 0, "必须有备份写入");
    assert.ok(writeAt > backupAt, "备份必须出现在 modify 之前");
    assert.match(src, /备份失败，已中止/, "备份失败必须中止整批");
});

test("[[wiki]] 断链必须用 Obsidian 自己的 unresolvedLinks，且只列不修", async () => {
    const src = await readSrc("meaningless-links-scan.ts");
    assert.match(src, /unresolvedLinks/, "必须读 metadataCache.unresolvedLinks");
    assert.match(
        src,
        /function collectUnresolvedWikiLinks/,
        "集中在一个函数里，避免别处又冒出第二套自写解析"
    );
    // 自写解析（按文件名/路径自己命中）正是 291 处 `[[A\|B]]` 被误判成断链的原因
    assert.doesNotMatch(
        src,
        /unresolvedWiki[\s\S]{0,400}basename\(/,
        "断链判定里不许出现自写的文件名匹配"
    );
    const ml = await readSrc("meaningless-links.ts");
    assert.match(ml, /wikilink: \{[\s\S]{0,200}bulk: false/, "[[wiki]] 断链不可批量修");
    assert.match(
        src,
        /cachedRead\(file\)[\s\S]{0,320}indexOf\(/,
        "wiki 断链要按原文算出真实行号，不能只给文件名让人自己翻"
    );
});

test("导航校验必须是通用抽取，不许写死视图常量白名单（否则新视图假绿）", async () => {
    const nav = await readSrc("../scripts/verify-nav.cjs");
    // 白名单式正则是"自己跟自己对答案"：新增视图根本不在它的检查集合里，却照样输出 ✅
    assert.doesNotMatch(
        nav,
        /\(\?:[^)]*_VIEW_TYPE\|/,
        "禁止在正则里枚举视图常量名（应统一用 \\w+_VIEW_TYPE）"
    );
    assert.match(nav, /\\w\+_VIEW_TYPE/, "必须用通配匹配视图常量");
});

test("三处视图集合必须一致（main 注册 == 启动菜单 == 功能导航）", async () => {
    const main = await readSrc("main.ts");
    const launcher = await readSrc("launcher-menu.ts");
    const guide = await readSrc("guide-modal.ts");
    const pick = (src: string, re: RegExp) =>
        new Set([...src.matchAll(re)].map((m) => m[1] as string));

    const registered = pick(main, /(?:registerView|registerOwnedView)\(\s*(\w+_VIEW_TYPE)/g);
    const inLauncher = pick(launcher, /viewType:\s*(\w+_VIEW_TYPE)/g);
    const inGuide = pick(guide, /viewType:\s*(\w+_VIEW_TYPE)/g);

    assert.ok(registered.size >= 8, `注册视图数异常：${registered.size}`);
    // 2026-12-10：两个体检并成一个视图（link-checkup-view 的两个页签），
    // 旧的两个视图仍注册作为回退路径，但不再出现在导航里（否则又会「菜单里还是俩」）。
    const LEGACY_HIDDEN = new Set(["LINK_HEALTH_VIEW_TYPE", "MEANINGLESS_LINK_VIEW_TYPE"]);
    for (const v of registered) {
        if (LEGACY_HIDDEN.has(v)) continue;
        assert.ok(inLauncher.has(v), `启动菜单漏了 ${v}`);
        assert.ok(inGuide.has(v), `功能导航漏了 ${v}`);
    }
    // 反过来：导航里不许出现未注册的视图（死链）
    for (const v of [...inLauncher, ...inGuide]) {
        assert.ok(registered.has(v), `导航引用了未注册的视图 ${v}`);
    }
});

test("每个注册视图都必须真能打开、且卸载清理不漏（OD-02 / OD-16 回归）", async () => {
    // 「列在导航里」≠「点得开」：旧 bug 是 10 个视图都列了，但两处导航各手写一份
    // 激活 switch 只覆盖 7 个，「作者汇总 / 书籍条目 / 大纲看板」点了什么都不发生。
    const main = await readSrc("main.ts");
    const pick = (src: string, re: RegExp) =>
        new Set([...src.matchAll(re)].map((m) => m[1] as string));

    const registered = pick(main, /(?:registerView|registerOwnedView)\(\s*(\w+_VIEW_TYPE)/g);
    // 唯一激活入口：activateViewByType 里的 case 分支
    const block = main.match(/activateViewByType\(viewType: string\)[\s\S]*?\n    \}/);
    assert.ok(block, "必须存在唯一激活入口 activateViewByType");
    const activatable = pick(block![0], /case\s+(\w+_VIEW_TYPE)\s*:/g);

    for (const v of registered) {
        assert.ok(activatable.has(v), `${v} 没有打开入口（activateViewByType 缺 case）`);
    }

    // 卸载清理清单必须覆盖全部注册视图，否则禁用/更新后残留空白标签页
    const listBlock = main.match(/const ALL_VIEW_TYPES: string\[\] = \[([\s\S]*?)\];/);
    assert.ok(listBlock, "必须存在 ALL_VIEW_TYPES 清单");
    const cleaned = pick(listBlock![1], /(\w+_VIEW_TYPE)/g);
    for (const v of registered) {
        assert.ok(cleaned.has(v), `ALL_VIEW_TYPES 漏了 ${v}（卸载后会残留）`);
    }
});

test("导航里的视图打开必须走 main.activateViewByType，不许再手写 switch", async () => {
    // 手写 switch 就是漂移源头：launcher 与 guide 各写一份，两份都漏过视图。
    const launcher = await readSrc("launcher-menu.ts");
    const guide = await readSrc("guide-modal.ts");
    for (const [name, src] of [["launcher-menu", launcher], ["guide-modal", guide]] as const) {
        assert.match(src, /activateViewByType\(/, `${name} 必须调用 activateViewByType`);
        assert.doesNotMatch(
            src,
            /case\s+\w+_VIEW_TYPE:/,
            `${name} 不许再自己 switch 视图类型（会再次漏视图）`
        );
    }
});

test("无意义链接：视图 + 命令都注册，两个导航只留合并入口（2026-12-10 收口）", async () => {
    const main = await readSrc("main.ts");
    assert.match(main, /(?:registerView|registerOwnedView)\(\s*MEANINGLESS_LINK_VIEW_TYPE/, "视图必须在 main.ts 注册");
    const cmds = await readSrc("commands.ts");
    assert.match(cmds, /id: "check-meaningless-links"/, "命令必须在 commands.ts 声明");
    // 两个体检已合成一个视图的两个页签：导航里只该有一条「链接体检」，
    // 旧的两个并列入口会让用户以为要各扫一遍（2026-12-10 用户实测反馈）。
    const launcher = await readSrc("launcher-menu.ts");
    assert.match(launcher, /viewType: LINK_CHECKUP_VIEW_TYPE/, "启动菜单必须列出合并视图");
    assert.doesNotMatch(
        launcher,
        /viewType: (LINK_HEALTH_VIEW_TYPE|MEANINGLESS_LINK_VIEW_TYPE)/,
        "启动菜单不许再并列两个旧视图入口"
    );
    const guide = await readSrc("guide-modal.ts");
    assert.match(guide, /viewType: LINK_CHECKUP_VIEW_TYPE/, "功能导航必须列出合并视图");
    assert.doesNotMatch(
        guide,
        /viewType: (LINK_HEALTH_VIEW_TYPE|MEANINGLESS_LINK_VIEW_TYPE)/,
        "功能导航不许再并列两个旧视图入口"
    );
});

test("视图容器必须用 this.contentEl，不许按子节点下标取（导航卡会顶位）", async () => {
    // 2026-12-03 实战：通用导航卡（.hd-nav-card）被插到 .view-content 之前，
    // `containerEl.children[1]` 就从「内容区」变成「那张横条」—— 字数视图的工具栏整个被
    // 塞进导航条（搜索框消失、范围/更多挤成窄条），收藏视图的头部也跟着错位。
    // 这类错位读代码完全看不出来，只有把「不许按下标取容器」写成断言才拦得住。
    const fs = await import("node:fs");
    const dirUrl = new URL("../../", import.meta.url);
    const files = (fs.readdirSync(dirUrl) as string[]).filter((f) => f.endsWith(".ts"));
    const bad: string[] = [];
    for (const f of files) {
        const src = fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
        // 只抓「真正拿它当容器」的写法（`= this.containerEl.children[N]`），注释里提到不算
        if (/=\s*this\.containerEl\.children\[\d+\]/.test(src)) bad.push(f);
    }
    assert.deepEqual(bad, [], `这些文件还在按子节点下标取容器，导航卡一插就错位：${bad.join(", ")}`);
});

test("全局展开/折叠：五个视图统一走 expand-collapse（两颗固定语义、禁用而非变脸）", async () => {
    // 2026-12-03 用户三次反馈的收敛：入口要一级可见、图标含义固定、点了必须有反应。
    // 之前各视图各写一套（有人一颗变脸、有人只在 ⋯ 菜单、书籍大纲干脆没有），
    // 所以这里锁的是「同一个出口」，不是某个视图的具体长相。
    const tool = await readSrc("expand-collapse.ts");
    assert.match(tool, /chevrons-up-down/, "展开必须是固定图标（不随状态变）");
    assert.match(tool, /chevrons-down-up/, "折叠必须是固定图标（不随状态变）");
    assert.match(tool, /disabled:\s*spec\.canExpand === false/, "全展开时「展开全部」要置灰");
    assert.match(tool, /disabled:\s*spec\.canCollapse === false/, "全折叠时「折叠全部」要置灰");

    const views = [
        "word-count-view.ts",
        "book-entry-view.ts",
        "bookmark-view.ts",
        "duplicate-browser-view.ts",
        "folder-outline-view.ts",
    ];
    for (const v of views) {
        const src = await readSrc(v);
        assert.match(src, /from "\.\/expand-collapse"/, `${v} 必须复用统一出口`);
        assert.match(
            src,
            /(expandCollapseButtons|appendExpandCollapseButtons)\(/,
            `${v} 必须真的用上它`
        );
        assert.doesNotMatch(
            src,
            /label:\s*"(全部折叠|全部展开)"/,
            `${v} 不许再把全局折叠留在 ⋯ 菜单里`
        );
    }
});

test("B9-1 链接体检：两页签、懒挂载、角标独立、旧视图保留一版", async () => {
    const main = await readSrc("main.ts");
    const checkup = await readSrc("link-checkup-view.ts");

    // 两个命令入口都必须落到合并视图，并各自预选页签
    assert.match(
        main,
        /async activateLinkHealthView\([\s\S]{0,220}activateLinkCheckupView\("title"/,
        "标题链接命令必须改为打开链接体检的「标题链接」页签"
    );
    assert.match(
        main,
        /async activateMeaninglessLinkView\([\s\S]{0,220}activateLinkCheckupView\("meaningless"/,
        "无意义链接命令必须改为打开链接体检的「无意义链接」页签"
    );

    // 旧视图仍要注册（保留一版，回退路径）
    assert.match(main, /registerOwnedView\(\s*LINK_HEALTH_VIEW_TYPE/, "旧视图要保留一版");
    assert.match(main, /registerOwnedView\(\s*MEANINGLESS_LINK_VIEW_TYPE/, "旧视图要保留一版");

    // 懒挂载：只有切到某页签才实例化/扫描那个视图
    assert.match(checkup, /private async ensureMounted/, "必须按页签懒挂载");
    // 一屏只有一张头卡：内嵌视图必须按 bare 挂载（头部由外壳统一出）
    assert.match(checkup, /mountInto\(panel, \{ bare: true \}\)/, "内嵌视图必须以 bare 模式挂载（头卡归外壳）");
    assert.match(checkup, /buildHeaderCard\(/, "外壳必须自己出唯一那张头卡");
    // 批47 用户口径：页签是互斥模式 → 分段切换（不是下拉、也不是独立页签条）
    assert.match(checkup, /segmented\(row, \{/, "两个页签必须收进模式行做分段切换");
    assert.match(checkup, /modeRow:/, "页签必须长在头卡的模式行上（一屏一张头卡）");
    assert.doesNotMatch(checkup, /lk-tabs/, "不许再出现独立的页签条（一屏一张头卡）");

    // 角标独立：每个页签各取自己的 issueCount，不许合成总数
    assert.match(checkup, /issueCount\(key: LinkCheckupTab\)/, "必须有按页签取数的接口");
    assert.doesNotMatch(checkup, /total/i, "不许出现合并总数角标");
});

// ===== 书籍条目识别 / 收录日期匹配（2026-11-08） =====
import {
    cleanBookTitle,
    hasShortBookMark,
    isBookEntryTitle,
    classifyBookEntry,
    hasAuthorSeparator,
    hasBookTitleHead,
    buildCaptureDateIndex,
    lookupCaptureDate,
    bookEntryKey,
} from "../book-entry";

test("书籍条目分类：竖杠分「书评」与「短书籍」，显式标记最高优先", () => {
    // 无竖杠的《书名》＝微信读书导出的短书籍 → 默认列出
    assert.equal(classifyBookEntry("《联邦司法》"), "plain");
    // 有竖杠的《书名》＝收录的书评 / 文章 → 默认不列
    assert.equal(classifyBookEntry("张三 | 《联邦司法》"), "review");
    // 显式标记最高优先：有竖杠也算已确认
    assert.equal(classifyBookEntry("张三 | 短书籍：联邦司法"), "confirmed");
    assert.equal(classifyBookEntry("《短书籍：联邦司法》"), "confirmed");
    // 既无标记也无书名号 → 不是书籍条目
    assert.equal(classifyBookEntry("联邦司法"), null);
    assert.equal(classifyBookEntry("短书籍：联邦司法"), "confirmed");

    assert.equal(hasAuthorSeparator("张三 | 《书》"), true);
    assert.equal(hasAuthorSeparator("张三｜《书》"), true);
    assert.equal(hasAuthorSeparator("《书》"), false);
    // 竖杠在书名号**内部** = 副标题，不是作者分隔
    assert.equal(hasAuthorSeparator("《学问 | 郡县制溯源史》"), false);
    // × 是作者/译者关系（真书），不算收录文章
    assert.equal(hasAuthorSeparator("《书名》 × 作者"), false);
});

test("书籍条目分类：《》必须在标题主体位置，句子中间引用不算", () => {
    // 书名号开头 = 书籍条目主体
    assert.equal(hasBookTitleHead("《联邦司法》"), true);
    assert.equal(hasBookTitleHead("张三 | 《联邦司法》"), true);
    // 《》只出现在句子中间 = 在引用书名，不是书籍条目
    assert.equal(hasBookTitleHead("2. 四大主干水系（严格对应《山海经》记载）"), false);
    assert.equal(hasBookTitleHead("试读 | 葛兆光：《说中国》解说"), false);
    assert.equal(classifyBookEntry("2. 四大主干水系（严格对应《山海经》记载）"), null);
    assert.equal(classifyBookEntry("历史|封建主义视角之外——读：科恩《中世纪的王权》"), null);
});

test("书籍条目：显式「短书籍：」优先于书名号，两者都算候选", () => {
    assert.equal(hasShortBookMark("短书籍：联邦司法"), true);
    assert.equal(hasShortBookMark("《短书籍：联邦司法》"), true);
    assert.equal(hasShortBookMark("短书籍:联邦司法"), true);
    assert.equal(hasShortBookMark("《联邦司法》"), false);

    assert.equal(isBookEntryTitle("《联邦司法》"), true);
    assert.equal(isBookEntryTitle("短书籍：联邦司法"), true);
    assert.equal(isBookEntryTitle("联邦司法"), false);
});

test("书籍条目：显示名去掉标记与外层书名号，不误删内层书名号", () => {
    assert.equal(cleanBookTitle("《短书籍：联邦司法》"), "联邦司法");
    assert.equal(cleanBookTitle("短书籍：联邦司法"), "联邦司法");
    assert.equal(cleanBookTitle("张三 | 短书籍：联邦司法"), "张三 | 联邦司法");
    assert.equal(cleanBookTitle("《联邦司法研究》"), "联邦司法研究");
});

test("书籍条目 / 收录日期：文件+层级+标题精确匹配，同 key 取最早日期", () => {
    const raw = [
        { date: "2026-01-03", paths: ["A.md"], note: "《联邦司法》", level: 2 },
        { date: "2026-01-01", paths: ["A.md"], note: "短书籍：联邦司法", level: 2 },
        { date: "2026-01-05", paths: ["B.md"], note: "《别的书》", level: 2 },
        // 合并 / 拆分事件没有 note → 不参与匹配
        { date: "2026-01-02", paths: ["A.md"], type: "merge" },
        // 非法日期跳过
        { date: "不是日期", paths: ["A.md"], note: "《联邦司法》", level: 2 },
    ];
    const idx = buildCaptureDateIndex(raw);
    // 用户后来补了「短书籍：」标记，仍能匹配到历史收录（两边都去标记）
    assert.equal(lookupCaptureDate(idx, "A.md", 2, "《短书籍：联邦司法》"), "2026-01-01");
    assert.equal(lookupCaptureDate(idx, "A.md", 2, "短书籍：联邦司法"), "2026-01-01");
    assert.equal(lookupCaptureDate(idx, "B.md", 2, "《别的书》"), "2026-01-05");
    assert.equal(lookupCaptureDate(idx, "C.md", 2, "《联邦司法》"), undefined);
});

test("书籍条目 / 收录日期：老 events 缺 level 时按「文件+标题」宽松兜底", () => {
    const idx = buildCaptureDateIndex([
        { date: "2026-02-02", paths: ["A.md"], note: "《联邦司法》" },
    ]);
    assert.equal(lookupCaptureDate(idx, "A.md", 3, "《联邦司法》"), "2026-02-02");
    assert.equal(buildCaptureDateIndex(null).exact.size, 0);
    assert.equal(buildCaptureDateIndex({ events: "坏结构" }).exact.size, 0);
});

test("书籍条目：忽略键是文件+行号，不是标题（同名文章不被一起吞掉）", () => {
    assert.notEqual(bookEntryKey("A.md", 3), bookEntryKey("A.md", 9));
    assert.equal(bookEntryKey("A.md", 3), "A.md::3");
});

// ===== S5 领域护栏 / 作者汇总书籍模式 =====

test("S5 领域标记：只认合法 id，拒绝空 id 与杂字符", () => {
    assert.equal(parseDomainMarkerLine("%%hd-domain:d-1%%"), "d-1");
    assert.equal(parseDomainMarkerLine("  %%hd-domain:abc_2%%  "), "abc_2");
    assert.equal(parseDomainMarkerLine("%%hd-domain:%%"), null);
    assert.equal(parseDomainMarkerLine("%%hd-domain:bad id%%"), null);
    assert.equal(parseDomainMarkerLine("普通正文"), null);
});

test("S5 领域容器 H1：容忍一个空行，H2 与同名文章不误判", () => {
    const lines = [
        "# 联邦司法",
        "%%hd-domain:d-1%%",
        "## 文章A",
        "# 政治学",
        "",
        "%%hd-domain:d-2%%",
        "### 《联邦司法》",
        "## 联邦司法",
    ];
    const ds = collectDomainH1s(lines);
    assert.deepEqual(ds, [{ line: 0, id: "d-1" }, { line: 3, id: "d-2" }]);
    assert.equal(isBookTitle("《法理中国论稿》"), true);
    assert.equal(isBookTitle("联邦司法"), false);
});

test("S5 按领域分组：向上最近 H1 + 未归领域桶", () => {
    const works = [
        { filePath: "A.md", line: 2 },
        { filePath: "A.md", line: 5 },
        { filePath: "B.md", line: 1 },
    ];
    const ds = [
        { filePath: "A.md", line: 0, id: "d-1" },
        { filePath: "A.md", line: 4, id: "d-2" },
    ];
    const g = groupByDomain(works, ds, (id) => (id === "d-1" ? "联邦司法" : "政治学"));
    assert.equal(g.get("联邦司法")?.length, 1);
    assert.equal(g.get("政治学")?.length, 1);
    assert.equal(g.get(NO_DOMAIN)?.length, 1);
});

test("S5 词表只读：合并解析 + 损坏降级为空 Map", async () => {
    const reg = parseDomainRegistry({ version: 1, domains: [
        { id: "d-1", name: "联邦司法" },
        { id: "d-3", name: "联邦法院", mergedInto: "d-1" },
        { id: "bad" },
    ] });
    assert.equal(reg.size, 2);
    assert.equal(resolveDomainId("d-3", reg), "d-1");
    assert.equal(domainNameOf("d-3", reg), "联邦司法");
    assert.equal(domainNameOf("d-x", new Map()), "d-x");
    const broken = { exists: async () => true, read: async () => "{坏掉" };
    assert.equal((await loadDomainRegistry(broken)).size, 0);
    const missing = { exists: async () => false, read: async () => "" };
    assert.equal((await loadDomainRegistry(missing)).size, 0);
});

test("S5 护栏接线：索引 / 健康度 / 作者汇总 / 缓存补扫都在", async () => {
    const idx = await readSrc("heading-index.ts");
    assert.match(idx, /isDomainContainer\(/);
    assert.match(idx, /refreshDomainH1s\(/);
    const health = await readSrc("outline-health.ts");
    assert.match(health, /collectDomainH1s\(/);
    const view = await readSrc("author-summary-view.ts");
    assert.match(view, /groupByDomain\(/);
    // 2026-11-08：「只看书籍」搬进独立视图，作者汇总回到纯作者维度（领域分组保留）
    assert.doesNotMatch(view, /只看书籍/);
    const bookView = await readSrc("book-entry-view.ts");
    assert.match(bookView, /BOOK_ENTRY_VIEW_TYPE/, "书籍条目视图必须自注册 view type");
    assert.match(bookView, /computeSectionCounts/, "条目字数必须与大纲字数同口径");
    // 2026-11-15 OD-13：同名多条（导出的读书笔记文件名与首个 H1 相同）必须能由用户指认，
    // 且处置只能进「忽略清单」（可撤销），绝不允许插件自动删改笔记原文。
    assert.match(bookView, /buildDupIndex\(/, "同名条目必须建索引");
    assert.match(bookView, /hd-bke-badge is-dup/, "同名角标必须存在（可点入口）");
    assert.match(bookView, /for \(const o of others\) store\.add\(/, "同名处置只能进忽略清单");
    assert.match(
        await readSrc("styles.css"),
        // 批次 01（2026-12-07）：同名角标从实心强调色降为「雨雪石蓝」16% 底 ——
        // 03 只吃夏的两个复合色（石蓝 / 冰青），绿和赭分别是 01、02 的季节，不许串。
        /\.hd-bkeview \.hd-bke-badge\.is-dup \{[^}]*color-mix\(in srgb, var\(--hd-blue\)/,
        "同名角标必须仍是可点入口（石蓝底 + 指针）"
    );
    const mainSrc = await readSrc("main.ts");
    assert.match(mainSrc, /BOOK_ENTRY_VIEW_TYPE/, "main.ts 必须注册书籍条目视图");
    const cmdSrc2 = await readSrc("commands.ts");
    assert.match(cmdSrc2, /open-book-entries/, "必须有打开书籍条目的命令");
    const cm = await readSrc("cache-manager.ts");
    assert.match(cm, /refreshDomainH1s\(\)/);
});

// ─── 批次 4：相似度口径与 diff 缓存键 ───
test("相似度阈值单一真相源：默认值与颜色分级一致", () => {
    assert.equal(DEFAULT_SIMILARITY_THRESHOLD, 0.85);
    assert.equal(similarityClass(0.85), "sim-high");
    assert.equal(similarityClass(0.6), "sim-medium");
    assert.equal(similarityClass(0.2), "sim-low");
    assert.ok(similarityLegendText().includes(formatPct(SIM_HIGH_THRESHOLD)));
    assert.ok(similarityThresholdText(DEFAULT_SIMILARITY_THRESHOLD).includes("85%"));
});

test("diff 缓存键含算法版本且随设置/文本变化", () => {
    const base = { leftPath: "a.md", rightPath: "b.md", leftTitle: "A", rightTitle: "B",
        similarity: 0.9, ignoreWhitespace: false, leftOffset: 0, rightOffset: 0,
        leftText: "x", rightText: "y" };
    const k1 = buildDiffCacheKey(base);
    assert.ok(k1.startsWith(`v${DIFF_ALGORITHM_VERSION}`));
    assert.notEqual(k1, buildDiffCacheKey({ ...base, ignoreWhitespace: true }));
    assert.notEqual(k1, buildDiffCacheKey({ ...base, leftText: "z" }));
});

// ─── 大纲看板增强四条（OD-14，2026-11-15）───
test("大纲看板：卡片折叠记忆 / 条形下钻 / 顺序可调 / 空卡不渲染", async () => {
    const src = await readSrc("outline-board-view.ts");
    // ① 折叠态落盘键必须带 board: 前缀，避免和视图头部卡抢同一个键
    assert.match(src, /board:\$\{key\}/, "卡片折叠态要落 headCollapsed 且带 board: 前缀");
    assert.match(src, /defaultCollapsed:\s*false/, "至少有一张卡默认展开");
    assert.match(src, /defaultCollapsed:\s*true/, "低频卡默认折叠");
    // ② 条形可点：bar 必须接受 onClick，且下钻有独立结果卡
    assert.match(src, /onClick\?:\s*\(\)\s*=>\s*void/, "bar 必须支持可点下钻");
    assert.match(src, /private renderDrillCard\(/, "下钻要有结果卡");
    assert.match(src, /drillTo\(\{\s*kind:\s*"score"/, "评分条形要能下钻到该分档");
    // ③ 顺序落 boardCardOrder，且缺项要补齐（旧配置不能把新卡弄丢）
    assert.match(src, /settings\?\.boardCardOrder/, "顺序必须读设置");
    assert.match(src, /for \(const k of all\) if \(!order\.includes\(k\)\) order\.push\(k\)/, "缺的卡要补到末尾");
    // ④ 空数据卡整张不渲染
    assert.match(src, /if \(!has\[key\]\) continue;/, "空卡必须跳过");
});

// ─── 悬浮大纲：工具条收敛 + 行内三条新能力（OD-15，2026-11-15）───
test("悬浮大纲：⋯ 收敛低频按钮，行内补字数 / 分组收藏 / 标题+正文复制", async () => {
    const src = await readSrc("floating-toc-view.ts");
    const mainSrc = await readSrc("main.ts");
    // ① 工具条：复制整篇 / 空小节 / 固定 / 回顶回底 都进 ⋯（菜单里必须还能找到，不能删能力）
    assert.match(src, /private openToolsMenu\(/, "工具条必须收敛出 ⋯ 菜单");
    assert.match(src, /setTitle\("复制整篇大纲"\)/, "复制整篇大纲要在 ⋯ 里");
    assert.match(src, /只看没有正文的空小节/, "空小节筛选要在 ⋯ 里");
    assert.match(src, /setIcon\("arrow-up-to-line"\)/, "回顶仍在（从工具条移进 ⋯）");
    // ② 两颗新常显按钮：重复浏览器 + 大纲字数
    assert.match(src, /openDuplicateBrowser|openDupBrowser/, "要有重复浏览器入口");
    assert.match(src, /private openWordCountView\(/, "要有大纲字数入口");
    assert.match(mainSrc, /openWordCountView\(\): void/, "主插件必须提供打开字数视图的方法");
    // ③ 行内三条新能力
    assert.match(src, /private async showSectionWordCount\(/, "要有「这一节多少字」");
    assert.match(src, /private async bookmarkIntoGroup\(/, "要有「收藏到指定分组」");
    assert.match(src, /private async copySectionWithHeading\(/, "要有「标题 + 自身正文」复制");
    // ④ 字数口径必须与「大纲字数」视图同源，不许自己数行
    assert.match(src, /computeSectionCounts\(lines, scanHeadings\(lines\), mode\)/, "字数必须走同一口径");
    // ⑤ 分组收藏复用主插件的软锚点装配，不另造一套
    assert.match(mainSrc, /async addBookmarkAtGroup\(/, "主插件要提供按分组收藏");
    assert.match(mainSrc, /return this\.addBookmarkForHeading\(headingInfo, groupId\)/, "必须复用既有装配");
});

// ─────────────────────────────────────────────────────────────
// 2026-11-16 阶段 0 同款加固（与高亮块 `945ac07c` 对齐）
// ─────────────────────────────────────────────────────────────

test("静默失败必须有痕：全仓不再有空 catch", async () => {
    const fs = await import("node:fs");
    // 注意：不能用 URL.pathname —— 中文目录会被百分号编码，必须走 fileURLToPath
    const { fileURLToPath } = await import("node:url");
    const srcRoot = fileURLToPath(new URL("../../", import.meta.url));
    const walk = (dir: string, acc: string[] = []): string[] => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.isDirectory()) {
                if (ent.name === "node_modules" || ent.name === "tests") continue;
                walk(`${dir}/${ent.name}`, acc);
            } else if (/\.ts$/.test(ent.name)) acc.push(`${dir}/${ent.name}`);
        }
        return acc;
    };
    const offenders: string[] = [];
    for (const abs of walk(srcRoot)) {
        const src = fs.readFileSync(abs, "utf8");
        // 注释里举例写的 `catch {}` 不算违规
        const ranges: Array<[number, number]> = [];
        for (const re2 of [/\/\*[\s\S]*?\*\//g, /\/\/[^\n]*/g]) {
            let c: RegExpExecArray | null;
            while ((c = re2.exec(src)) !== null) ranges.push([c.index, c.index + c[0].length]);
        }
        const re = /catch\s*(?:\([^)]*\))?\s*\{([^{}]*)\}/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(src)) !== null) {
            if (ranges.some(([a, b]) => m!.index >= a && m!.index < b)) continue;
            const body = m[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "").trim();
            if (body === "") offenders.push(`${abs}:${src.slice(0, m.index).split("\n").length}`);
        }
    }
    assert.equal(offenders.length, 0, `空 catch 必须改成 swallow(tag, e)：\n${offenders.join("\n")}`);
});

test("swallow：任何形态的异常都不外抛（Error / 字符串 / undefined / 循环对象）", async () => {
    const { swallow, __resetSwallowThrottle } = await import("../swallow");
    __resetSwallowThrottle();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    assert.doesNotThrow(() => swallow("test:error", new Error("boom")));
    assert.doesNotThrow(() => swallow("test:string", "plain"));
    assert.doesNotThrow(() => swallow("test:undefined", undefined));
    assert.doesNotThrow(() => swallow("test:circular", circular));
});

test("file-lock：同一路径严格串行，不同路径可并行", async () => {
    const { withFileWriteLock } = await import("../file-lock");
    const order: string[] = [];
    const job = (tag: string, wait: number) => () =>
        withFileWriteLock("a.md", async () => {
            order.push(`${tag}:in`);
            await new Promise((r) => setTimeout(r, wait));
            order.push(`${tag}:out`);
        });
    await Promise.all([job("A", 25)(), job("B", 1)()]);
    assert.deepEqual(order, ["A:in", "A:out", "B:in", "B:out"], "同路径必须排队，后一个等前一个写完");

    const parallel: string[] = [];
    await Promise.all([
        withFileWriteLock("x.md", async () => {
            await new Promise((r) => setTimeout(r, 15));
            parallel.push("x");
        }),
        withFileWriteLock("y.md", async () => {
            parallel.push("y");
        }),
    ]);
    assert.deepEqual(parallel, ["y", "x"], "不同路径不该互相排队");
});

test("删文档内横幅会改正文 —— 必须走写锁", async () => {
    const src = await readSrc("doc-banner.ts");
    const idx = src.indexOf("lines.splice(lineIdx, 1)");
    assert.ok(idx > 0, "找不到删横幅的 process 调用");
    const before = src.slice(Math.max(0, idx - 400), idx);
    assert.match(before, /withFileWriteLock\(file\.path/, "process 前 400 字符内必须有写锁");
});

test("☰ 视图目录：10 个视图、7 个右侧栏，入口位置无关、菜单列全部视图", async () => {
    const src = await readSrc("view-catalog.ts");
    const entries = [...src.matchAll(/\{ type: (\w+), name: "([^"]+)", icon: "([^"]+)", side: "(right|main)" \}/g)];
    // 2026-12-10：两个体检并成一个视图（两个页签），目录由 11 条收到 10 条
    assert.equal(entries.length, 10);
    assert.equal(entries.filter((m) => m[4] === "right").length, 7);
    assert.deepEqual(entries.map((m) => m[1]), [...new Set(entries.map((m) => m[1]))]);
    // 2026-11-19：不再按"当前在哪一侧"过滤——用户把视图拖到主区/另一侧就不能没入口。
    const switcher = await readSrc("side-switcher.ts");
    assert.match(switcher, /OUTLINE_VIEW_CATALOG\.map/);
    assert.ok(!/meta\.side\s*!==\s*side|RIGHT_VIEW_CATALOG/.test(switcher), "不得再按位置过滤入口");
});

test("二合一视图：书籍大纲切换按钮有 aria-pressed，收起态卡头写明当前模式", async () => {
    const src = await readSrc("folder-outline-view.ts");
    // 批47：用户口径 —— 互斥模式要做成「切换」（分段），不是一颗写着当前值的下拉。
    assert.match(
        src,
        /segmented\(null, \{[\s\S]{0,200}?ariaLabel: "大纲范围"/,
        "书籍大纲必须用 kit.segmented 出分段切换器（不是下拉）"
    );
    assert.match(src, /id: "overview"[\s\S]{0,160}?id: "current"/, "两段仍是书籍总览 / 当前书");
    const kit = await readSrc("design/kit.ts");
    assert.match(
        kit,
        /export function segmented\(/,
        "分段控件必须由 kit 统一出，不在视图里手写"
    );
    assert.match(
        kit,
        /b\.setAttribute\("aria-pressed", String\(on\)\)/,
        "分段钮必须声明 aria-pressed，屏幕阅读器才知道当前是哪一段"
    );
    assert.match(
        src,
        /modeRow:[\s\S]{0,120}?buildModeSwitch\(\)/,
        "模式行承载切换器（收起后仍在，用户能分辨当前模式）"
    );
});

test("书籍大纲：总览分支也有头卡和模式切换器（切过去不能被困住）", async () => {
    // 2026-12-09 真 bug：切换器只长在「当前书」分支的头卡上，
    // 一旦切到「书籍总览」(renderBookOverview)，头卡连同切换器一起消失 → 无法切回。
    // 这两种模式是同一容器的互斥状态，切换器必须属于共用头卡（收起后也还在）。
    const src = await readSrc("folder-outline-view.ts");
    assert.match(src, /private buildModeSwitch\(\): HTMLElement/, "切换器要抽成两分支共用方法");
    const uses = src.match(/this\.buildModeSwitch\(\)/g) ?? [];
    assert.equal(uses.length, 2, "两个渲染分支都必须挂同一颗切换器");

    const overview = src.slice(src.indexOf("private renderBookOverview"));
    assert.match(overview, /buildHeaderCard\(/, "总览分支必须也建头卡，不能只有工具条");
    assert.match(overview, /modeRow:[\s\S]{0,120}?buildModeSwitch\(\)/, "总览头卡上必须能切回当前书");
    assert.match(overview, /renderOverviewTools\(row\)/, "总览工具（分组 / 排序）进头卡工具行");
    assert.match(overview, /renderOverviewStats\(body/, "总览统计进头卡数据行");
});

test("书籍大纲：多层级列表走网盘式下钻（不再缩进成树），三个问题都有答案", async () => {
    // 2026-12-10 用户口径：多层级列表不用树形结构，改成网盘那种「一次只展示当前层」。
    // 三个问题必须各有答案：怎么回去 / 直属子节点有谁 / 直属叶子有谁。
    const src = await readSrc("folder-outline-view.ts");
    // 一次性只铺当前层：有子文件夹才分层，单层级仍旧是一列笔记行（不出多余分区标题）
    assert.match(
        src,
        /if \(tree\.children\.length > 0\) this\.renderDrill\(list, tree, scope\);/,
        "有子文件夹时走下钻渲染"
    );
    assert.doesNotMatch(src, /private renderGroup\(/, "递归缩进的树渲染必须删除");

    assert.match(src, /cls: "fov-drill-back"/, "必须有「上一层」返回入口");
    assert.match(src, /cls: "fov-crumb"/, "必须有可点回溯的面包屑");
    assert.match(src, /text: "子文件夹"/, "必须有直属子节点分区");
    assert.match(src, /text: "笔记"/, "必须有直属叶子分区");
    // 连续总纲也不能再逐层缩进：分组头同层平铺、名字带上父级
    assert.match(
        src,
        /this\.renderContinuousGroup\(parent, child, scope, ctx, label\);/,
        "连续总纲的子文件夹头必须同层平铺，不再套 .fov-group-body 缩进"
    );

    // 文件夹行是「进入下一层」而不是折叠开关；图标一律线性图标
    assert.match(src, /row\(parent, \{ cls: "fov-drow", clickable: true/, "文件夹行走 kit.row");
    assert.match(src, /setIcon\(r\.createSpan\(\{ cls: "fov-drow-ico" \}\), "folder"\)/);
    assert.match(src, /this\.drillTo\(group\.path\)/, "点文件夹整页换层");
    assert.doesNotMatch(src, /text: "→"|text: "›"/, "分隔与箭头不得用字符，要用图标");

    // 换书 / 换范围 / 文件夹改名后，旧下钻位置必须作废，不能停在空白层
    assert.match(src, /if \(this\.drillRoot !== scope\.folderPath\)/, "换作用域根要重置下钻");
    assert.match(src, /if \(!chain\) \{[\s\S]{0,120}this\.drillPath = "";/, "路径消失要退回根层");
});

test("B2（261202 O-01）：通用导航卡在移动端无 view-header 的视图留顶部安全区", async () => {
    const css = await readSrc("styles.css");
    assert.match(css, /body\.is-mobile \.workspace-leaf-content:not\(:has\(> \.view-header\)\) > \.hd-nav-card/);
    assert.match(css, /margin-top: max\(28px, env\(safe-area-inset-top, 0px\)\);/);
});

test("B2（261202 O-07）：四处弹窗硬下限改 min(原值,100%) 且高度用 dvh", async () => {
    const css = await readSrc("styles.css");
    assert.match(css, /\.merge-modal \{ min-width: min\(400px, 100%\)/);
    assert.match(css, /min-width: min\(500px, 100%\)/);
    assert.match(css, /min-width: min\(460px, 100%\)/);
    assert.match(css, /min-width: min\(420px, 100%\)/);
    assert.match(css, /max-height: min\(85dvh, 720px\)/);
});

test("B5（261202 O-04）：移动端 diff 工具栏不再强制单行，关闭钮 40×40 方形", async () => {
    const css = await readSrc("styles.css");
    // 2026-12-02 真渲染 321px 实测：上一版 flex-wrap:nowrap 把「✕ 关闭」从 62.8px
    // 压到 44.5px、文字顶出按钮框（用户截图：顶部行裁断 + 关闭钮溢出）。
    assert.match(css, /\.is-mobile \.diff-toolbar \{[^}]*flex-wrap: wrap;/, "移动端工具栏必须允许换行（不要求排在第一条声明）");
    assert.match(css, /\.is-mobile \.diff-toolbar \.diff-toolbar-btn \{\s*flex: 0 0 auto;/);
    assert.match(
        css,
        /\.is-mobile \.diff-toolbar \.diff-toolbar-close \{[^}]*width: 40px;[^}]*height: 40px;/
    );
    assert.match(css, /body\.is-mobile \.diff-toolbar-btn \{\s*min-height: 40px;\s*min-width: 40px;/);
    // 移动端关闭钮只留图标，文字版留给桌面
    // 2026-12-05 M1：字符 "✕" 改为线性图标 setIcon("x")，移动端仍不带文字标签
    const modal = await readSrc("diff-modal.ts");
    assert.match(modal, /setIcon\(closeBtn, "x"\)/);
    assert.match(modal, /if \(!Platform\.isMobile\) closeBtn\.createSpan\(\{ text: "关闭" \}\)/);
});

test("B5（261202 O-05）：失效收藏提示卡全插件只留一张，点开即收起", async () => {
    const src = await readSrc("main.ts");
    // 单例：已有卡片只改文字，不再叠第二张（启动时索引分批就绪，n 一路上涨会叠 2–3 张）
    assert.match(src, /private bookmarkProblemNotice: Notice \| null = null;/);
    assert.match(
        src,
        /if \(this\.bookmarkProblemNotice\) \{\s*this\.bookmarkProblemNotice\.setMessage\(text\);\s*return;/
    );
    assert.match(src, /private hideProblemNotice\(\): void/);
    // 点卡片：先收掉，再把基线对齐到当前数量，然后才开面板
    assert.match(src, /this\.hideProblemNotice\(\);\s*\/\/ 「点了」/);
    // 面板打开后同样收起（用户正对着列表看，没必要再挂一张卡）
    assert.match(
        src,
        /if \(leaf\.view instanceof BookmarkView\) leaf\.view\.refresh\(\);\s*\/\/ 2026-12-02 B5\/O-05/
    );
});
// 2026-12-10 定稿：侧栏视图共用同一套骨架（src/design/shell.ts）。
// 用户原话「每个视图其实使用的侧边栏区域都是差不多的，如果每个视图各自定义就很容易出现这种问题」。
test("侧栏视图共用同一套骨架：七个右侧栏视图都走 mountShell，视图根不再自己写高度/滚动", async () => {
    const sidebarViews = [
        "link-checkup-view.ts",
        "duplicate-browser-view.ts",
        "word-count-view.ts",
        "folder-outline-view.ts",
        "bookmark-view.ts",
        "author-summary-view.ts",
        "book-entry-view.ts",
    ];
    for (const file of sidebarViews) {
        const src = await readSrc(file);
        assert.match(src, /import \{ mountShell \} from "\.\/design\/shell"/, `${file} 必须用通用骨架`);
        assert.match(src, /mountShell\(/, `${file} 必须在渲染入口建骨架`);
    }
    const shell = await readSrc("design/shell.ts");
    assert.match(shell, /export function mountShell/, "骨架只有一份实现");
    assert.match(shell, /"vc-shell-head"/);
    const css = await readSrc("styles.css");
    // 结构规则只在这里定义一次
    assert.match(css, /^\.vc-shell \{/m);
    assert.match(css, /^\.vc-shell-body \{/m);
    assert.match(css, /^\.vc-shell-scroll \{/m);
    // 卡片式分区：头卡 / 列表卡 / 额外模块卡各自一张，骨架统一给材质
    assert.match(css, /^\.vc-shell-zone \{/m, "额外卡片模块（日历等）必须有独立卡片区");
    assert.match(
        css,
        /\.vc-shell-body,\s*\.vc-shell-zone \{[^}]*border-radius/m,
        "列表卡与额外模块卡必须共用同一套卡片材质（圆角/描边）"
    );
    // 平台给 .view-content 的 height / padding 特异性 (0,2,0)，会盖掉骨架自己的内距并
    // 让卡片区只占半屏 —— 必须用 (0,3,0) 的选择器改吃 flex 剩余空间。
    assert.match(
        css,
        /\.workspace-leaf-content \.view-content\.vc-shell \{[^}]*flex:\s*1 1 auto/m,
        "必须覆盖平台 .view-content 的高度链与 12/32 内边距，否则卡片区缩在上半截"
    );
    // 各视图根不许再自己定几何 —— 否则又是「修一次漂一次」。
    // 只检查「以这个类名打头的规则块」：`.theme-dark .hd-bkeview` 那类皮肤规则合法。
    for (const cls of ["hdbm-root", "hd-author-view", "hd-bkeview"]) {
        const m = css.match(new RegExp(`(?:^|\\n)\\.${cls}\\s*\\{([^}]*)\\}`));
        if (m) {
            assert.doesNotMatch(
                m[1],
                /height\s*:\s*100%|overflow\s*:\s*hidden/,
                `.${cls} 不许再声明视图根几何（交给 .vc-shell）`
            );
        }
    }
    assert.doesNotMatch(
        css,
        /\.fov-root\s*\{[^}]*overflow-y/,
        ".fov-root 是滚动层皮肤，不许再自己声明 overflow（由 .vc-shell-scroll 负责）"
    );
    // 2026-12-10 批53：实机量到 leaf 776 高、leaf-content 只有 258（百分比没算出父高），
    // 卡片区因此缩在上半截。骨架改成把 leaf 实测高度写进 --vc-leaf-h，CSS 用它定高外层；
    // 不依赖百分比 —— 否则换个主题 / 换个 leaf 又缩回去。
    assert.match(shell, /--vc-leaf-h/, "骨架必须把 leaf 实测高度交给 CSS（--vc-leaf-h）");
    assert.match(shell, /ResizeObserver/, "侧栏拖拽 / 窗口缩放要跟着更新，不能只在挂载时量一次");
    assert.match(
        css,
        /\.workspace-leaf-content:has\(> \.view-content\.vc-shell\) \{[^}]*height:\s*var\(--vc-leaf-h/m,
        "外层 .workspace-leaf-content 必须用 --vc-leaf-h 定高（百分比在本机没算出父高）"
    );
    // 临时自检代码不许留在业务视图里（改由 design/layout-probe.ts + 命令统一提供）
    const lk = await readSrc("link-checkup-view.ts");
    assert.doesNotMatch(lk, /dumpLayoutDebug/, "链接体检视图不许再挂临时布局自检");
    const probe = await readSrc("design/layout-probe.ts");
    assert.match(probe, /export async function probeLayout/, "布局自检必须是独立模块，由命令触发");
    assert.match(probe, /PALETTE/, "每个卡片区要有自己的颜色，不能一个颜色框到底");
});

import "./dice-bigram-equivalence.test";
import "./e3d-candidate-pruning.test";
import "./link-escape.test";
import "./relink-mode.test";
import "./book-skeleton.test";
import "./evolution.test";
import "./kit-alive.test";
import "./slot-ledger.test";
import "./header-standard.test";
import "./gates.test";
import "./artifacts-smoke.test";
