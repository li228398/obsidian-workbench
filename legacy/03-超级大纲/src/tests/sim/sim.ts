/**
 * 仿真运行器：用合成测试库 + Obsidian 运行时桩，把真实的核心逻辑模块（索引 / 差异 /
 * 合并 / 收藏重锚定 / 任务）真正跑一遍，捕获异常并校验关键不变量。
 *
 * 目的：插件大量路径依赖真实库数据，作者无法离线验证。本脚本在 Node 里构造一个
 * 包含各种边界情况的"假库"，驱动真实算法，找出崩溃 / 逻辑错误 / 数值异常。
 *
 * 运行：见 run-sim.mjs（esbuild 把本文件与真实模块打包，obsidian 别名到 _obsidian_stub.ts）。
 */
import { HeadingIndex } from "../../heading-index";
import { DiffEngine } from "../../diff-engine";
import { MergeEngine } from "../../merge-engine";
import { BookmarkStore } from "../../bookmark-store";
import { TaskManager } from "../../task-manager";
import { CacheManager } from "../../cache-manager";
import type { HeadingCache } from "obsidian";
import type { MergeSource } from "../../types";
import { normalize } from "../../utils";
import { TFile } from "./_obsidian_stub";
import { scrollToEdge } from "../../floating-toc-scroll";

// ===================== 轻量断言框架 =====================
let passed = 0;
let failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
    if (cond) {
        passed++;
        console.log(`  OK ${name}`);
    } else {
        failed++;
        failures.push(`${name}${detail ? " — " + detail : ""}`);
        console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`);
    }
}
function section(title: string) {
    console.log(`\n=== ${title} ===`);
}

// 仿真用桩 manifest（满足 obsidian PluginManifest 必填字段，避免 tsc 报错）
const SIM_MANIFEST = {
    id: "sim",
    dir: "/plugins/sim",
    name: "sim",
    version: "0.0.0",
    author: "sim",
    minAppVersion: "0.15.0",
    description: "离线仿真桩 manifest",
};

// ===================== 合成库数据 =====================
interface SynFile {
    path: string;
    headings: { heading: string; level: number; line: number }[];
    frontmatterTitle?: string;
    body?: string;
}

const FILES: SynFile[] = [
    {
        path: "笔记/A.md",
        body:
            "人工智能导论\n这是关于人工智能的导论正文，用于正文级查重测试。\n第二段也相同。\n结论\n小结。\n2026-09-05 星期六\n日记条目。\n人工智能导论\n第三个同名标题用于测试同核心不同层级。",
        headings: [
            { heading: "人工智能导论", level: 2, line: 0 },
            { heading: "结论", level: 2, line: 4 },
            { heading: "2026-09-05 星期六", level: 1, line: 6 },
            { heading: "人工智能导论", level: 3, line: 8 },
        ],
    },
    {
        path: "笔记/B.md",
        body: "人工智能导论\n导论正文。\n人工智能\n简介。\nＦＵＬＬＷＩＤＴＨ\n全角测试。",
        headings: [
            { heading: "人工智能导论", level: 2, line: 0 },
            { heading: "人工智能", level: 2, line: 2 },
            { heading: "ＦＵＬＬＷＩＤＴＨ", level: 2, line: 4 },
        ],
    },
    {
        path: "笔记/C.md",
        body: "本章小结与展望\n第一段小结。\n本章小结与展望\n第二段小结（同文件重复）。\nfullwidth\n半角。",
        headings: [
            { heading: "本章小结与展望", level: 2, line: 0 },
            { heading: "本章小结与展望", level: 2, line: 2 },
            { heading: "fullwidth", level: 2, line: 4 },
        ],
    },
    {
        path: "笔记/D.md",
        frontmatterTitle: "人工智能导论",
        body: "frontmatter 标题文件，正文与 A 相同用于正文级查重。\n第二段也相同。",
        headings: [{ heading: "正文", level: 1, line: 0 }],
    },
    {
        path: "笔记/E.md",
        body:
            "人民网评：气候变暖\n评论正文。\n📌 测试标题 🔥\n带 emoji 的标题。\n构建高可用的分布式微服务架构设计实践总结报告第一版\n这是一段用于正文级查重测试的长正文内容需要超过二十个字符才能生成有效的指纹用于比对。",
        headings: [
            { heading: "人民网评：气候变暖", level: 2, line: 0 },
            { heading: "📌 测试标题 🔥", level: 2, line: 2 },
            { heading: "构建高可用的分布式微服务架构设计实践总结报告第一版", level: 2, line: 4 },
        ],
    },
    {
        path: "笔记/F.md",
        // 正文刻意与 E.md 完全相同，仅标题近似不同，用于验证"标题不同但正文相同"的正文级查重
        body:
            "人民网评：气候变暖\n评论正文。\n📌 测试标题 🔥\n带 emoji 的标题。\n构建高可用的分布式微服务架构设计实践总结报告第二版\n这是一段用于正文级查重测试的长正文内容需要超过二十个字符才能生成有效的指纹用于比对。",
        headings: [
            { heading: "构建高可用的分布式微服务架构设计实践总结报告第二版", level: 2, line: 4 },
        ],
    },
    {
        // 用于测试"标题不同（相似）但正文相同"的正文级查重：
        // 标题 "人工智能导论详解" 与 "人工智能导论" 相似，但正文与 A 完全相同
        path: "笔记/G.md",
        body:
            "人工智能导论详解\n这是关于人工智能的导论正文，用于正文级查重测试。\n第二段也相同。",
        headings: [{ heading: "人工智能导论详解", level: 2, line: 0 }],
    },
];

// ===================== 内存文件系统（适配器） =====================
const disk = new Map<string, string>();
const adapter = {
    async exists(p: string) {
        return disk.has(p);
    },
    async read(p: string) {
        const v = disk.get(p);
        if (v === undefined) throw new Error("ENOENT: " + p);
        return v;
    },
    async write(p: string, content: string) {
        disk.set(p, content);
    },
    async mkdir() {
        /* 内存里无需真建目录 */
    },
    async rename(p: string, to: string) {
        const v = disk.get(p);
        if (v !== undefined) {
            disk.set(to, v);
            disk.delete(p);
        }
    },
    async remove(p: string) {
        disk.delete(p);
    },
};

const fileObjs = new Map<string, TFile>();
function getFile(path: string): TFile {
    let f = fileObjs.get(path);
    if (!f) {
        f = new TFile();
        f.path = path;
        fileObjs.set(path, f);
    }
    return f;
}

const headingCacheMap = new Map<string, { headings: HeadingCache[]; frontmatter?: { title: string } }>();
for (const f of FILES) {
    headingCacheMap.set(f.path, {
        headings: f.headings.map((h) => ({
            heading: h.heading,
            level: h.level,
            position: {
                start: { line: h.line, col: 0, offset: h.line },
                end: { line: h.line, col: h.heading.length, offset: h.line + h.heading.length },
            },
        })),
        frontmatter: f.frontmatterTitle ? { title: f.frontmatterTitle } : undefined,
    });
}

/**
 * 运行时「往库里塞一个文件」——用于模拟「插件停用期间整个目录被拷入库」：
 * 这种场景不会产生 vault create 事件，缓存也就永远不会知道这些文件存在。
 */
function addSynFile(f: SynFile) {
    FILES.push(f);
    headingCacheMap.set(f.path, {
        headings: f.headings.map((h) => ({
            heading: h.heading,
            level: h.level,
            position: {
                start: { line: h.line, col: 0, offset: h.line },
                end: { line: h.line, col: h.heading.length, offset: h.line + h.heading.length },
            },
        })),
        frontmatter: f.frontmatterTitle ? { title: f.frontmatterTitle } : undefined,
    });
    getFile(f.path);
}

const app: any = {
    metadataCache: {
        getFileCache: (file: TFile) => headingCacheMap.get(file.path) ?? null,
    },
    vault: {
        configDir: "/.obsidian",
        getMarkdownFiles: () => FILES.map((f) => getFile(f.path)),
        getAbstractFileByPath: (p: string) => (fileObjs.has(p) ? fileObjs.get(p)! : null),
        read: async (file: TFile) => FILES.find((f) => f.path === file.path)?.body ?? "",
        // 2026-10-24 补：产品代码（heading-index 正文查重）用的是 cachedRead，
        // 桩里一直没有 → 读文件全抛错又被静默吞掉 → 整套正文查重仿真名存实亡。
        cachedRead: async (file: TFile) => FILES.find((f) => f.path === file.path)?.body ?? "",
        // 2026-10-24 补：收藏重锚定写回（bookmark-store）用 vault.modify，桩同样缺过。
        modify: async (file: TFile, content: string) => {
            const f = FILES.find((x) => x.path === file.path);
            if (f) f.body = content;
        },
        adapter,
    },
};

// ===================== 场景 1：索引构建 =====================
async function scenarioIndex() {
    section("1. HeadingIndex 全量构建 + 查询");
    const idx = new HeadingIndex(app);
    idx.updateSettings({
        excludePatterns: [],
        excludeRegexPatterns: [],
        minTitleLength: 5,
        minHeadingLevel: 1,
        maxHeadingLevel: 3,
        excludeSameFile: false,
        detectSameFileDuplicates: true,
        similarityThreshold: 0.85,
        enableSimilarityDetection: true,
        enableAutoClean: false,
        cleanSeparators: "| - —— – ·",
        maxClusteringItems: 50000,
        aliasMatching: true,
        frontmatterTitle: true,
        bodyDuplicateCheck: true,
    });

    let threw = false;
    let errMsg = "";
    try {
        await idx.buildFull();
    } catch (e) {
        threw = true;
        errMsg = (e as Error).stack || String(e);
    }
    check("buildFull 无异常", !threw, errMsg);

    // 精确重复：A(H2)+A(H3)+B(H2)+D(frontmatter) 共 4 处 "人工智能导论"
    const exact = idx.getExactDuplicates("人工智能导论");
    check("精确重复 '人工智能导论' 命中 4 处（A×2 + B + D frontmatter）", exact.length === 4, `实际=${exact.length}`);
    check("所有命中 position 数值有效（无 NaN）",
        exact.every((i) => Number.isFinite(i.position.startLine) && Number.isFinite(i.position.endLine)));

    // 同文件重复：C 的 "本章小结与展望" 有 2 处
    const sameFile = idx.sameFileDuplicates("笔记/C.md", "本章小结与展望", -1);
    check("同文件重复 '本章小结与展望'（C.md）命中 2 处", sameFile.length === 2, `实际=${sameFile.length}`);

    // 全角→半角归一：B 的 ＦＵＬＬＷＩＤＴＨ 与 C 的 fullwidth 应视为同一 coreTitle
    const fw = idx.getExactDuplicates("fullwidth");
    check("全角/半角归一后 'fullwidth' 跨文件命中 2 处", fw.length === 2, `实际=${fw.length}`);

    // 别名桥接：查询 "气候变暖" 应命中 "人民网评：气候变暖"
    const aliasHit = idx.searchTitle("气候变暖");
    check("别名桥接：查 '气候变暖' 命中 '人民网评：气候变暖'（alias）",
        aliasHit.kind === "alias" && aliasHit.hits.length >= 1,
        `kind=${aliasHit.kind}, hits=${aliasHit.hits.length}`);

    // 相似聚类
    const simGroup = idx.getSimilarGroup("构建高可用的分布式微服务架构设计实践总结报告第一版");
    check("相似聚类：长标题近似对进入同一相似组",
        simGroup.some((i) => i.coreTitle.includes("第二版")), `组大小=${simGroup.length}`);

    // 日期型标题默认不排除（ignoreDateHeadings=false），应被索引（查询需用归一化 coreTitle）
    const dateHits = idx.getExactDuplicates(normalize("2026-09-05 星期六"));
    check("日期型标题被索引（ignoreDateHeadings=false）", dateHits.length >= 1, `命中=${dateHits.length}`);
}

// ===================== 场景 2：正文级查重 =====================
async function scenarioBody() {
    section("2. 正文级查重 getBodyDuplicateAnalysis");
    const idx = new HeadingIndex(app);
    idx.updateSettings({
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    });
    await idx.buildFull();

    let threw = false, errMsg = "";
    let groups: any[] = [];
    try {
        groups = await idx.getBodyDuplicateAnalysis("构建高可用的分布式微服务架构设计实践总结报告第一版");
    } catch (e) {
        threw = true; errMsg = (e as Error).stack || String(e);
    }
    check("getBodyDuplicateAnalysis 无异常", !threw, errMsg);
    // E 与 F 标题近似不同、但正文相同 → 应形成一组
    const foundBodyGroup = groups.some((g) => g.length >= 2 && new Set(g.map((i: any) => i.coreTitle)).size >= 2);
    check("正文相同、标题不同的摘录被识别为一组（E/F）", foundBodyGroup, `组数=${groups.length}`);
    // 2026-10-24 补：读盘失败必须为 0。曾经桩里缺 cachedRead，读文件全抛错又被
    // catch{continue} 静默吞掉 → 上面两条断言「不报错但恒不出组」，名存实亡。
    check("正文比对读盘零失败（桩 API 齐全，防静默吞错）", idx.bodyScanReadFailures === 0, `失败=${idx.bodyScanReadFailures}`);
}

// ===================== 场景 3：DiffEngine =====================
function scenarioDiff() {
    section("3. DiffEngine.computeDiff");
    const left = "第一章 概述\n本项目旨在解决重复标题问题。\n我们通过索引与相似度计算实现。\n结尾。";
    const right = "第一章 概述\n本项目用于检测重复标题。\n我们通过相似度与索引实现。\n结尾说明。";
    let threw = false, errMsg = "", result: any = null, summary: any = null;
    try {
        const r = DiffEngine.computeDiff(left, right, "A.md", "B.md", "标题", "标题", 0.9);
        result = r.result; summary = r.summary;
    } catch (e) {
        threw = true; errMsg = (e as Error).stack || String(e);
    }
    check("computeDiff 无异常", !threw, errMsg);
    if (result) {
        check("diff 返回 rows 数组", Array.isArray(result.rows) && result.rows.length > 0);
        check("diff summary 字段完整", summary && typeof summary.totalLeftLines === "number" && typeof summary.normalizedSimilarity === "number");
        check("similarity 在 [0,1] 区间（位于 DiffResult 上）", result && result.similarity >= 0 && result.similarity <= 1,
            `similarity=${result?.similarity}`);
    }

    // 超大文本回退路径
    const huge = "x".repeat(20000) + "\n" + "y".repeat(20000);
    let threw2 = false, errMsg2 = "";
    try {
        DiffEngine.computeDiff(huge, huge + "\nz", "A.md", "B.md", "t", "t", 1);
    } catch (e) {
        threw2 = true; errMsg2 = (e as Error).stack || String(e);
    }
    check("超大文本 diff 回退路径无异常", !threw2, errMsg2);
}

// ===================== 场景 4：MergeEngine =====================
function scenarioMerge() {
    section("4. MergeEngine.merge");
    const mk = (filePath: string, heading: string, lines: string[]): MergeSource => ({
        filePath, heading, contentLines: lines, startLine: 0, endLine: lines.length - 1,
    });

    // 两来源有公共锚点行 + 各自独有行
    const s1 = [mk("A.md", "H", ["公共行一", "A 独有行", "公共行二"])];
    const s2 = [mk("B.md", "H", ["公共行一", "B 独有行", "公共行二"])];
    let threw = false, errMsg = "", out = "", summary: any = null;
    try {
        const r = MergeEngine.mergeSegments(s1.concat(s2), {
            baseIndex: 0, commentStyle: "hidden", autoIncludeSourceLabel: false, baseHeading: "H",
        });
        out = r.segments.map((s) => s.text).join("\n");
        summary = r.summary;
    } catch (e) {
        threw = true; errMsg = (e as Error).stack || String(e);
    }
    check("merge 无异常", !threw, errMsg);
    check("merge 输出包含公共行", out.includes("公共行一") && out.includes("公共行二"));
    check("merge 输出包含两来源独有行", out.includes("A 独有行") && out.includes("B 独有行"));
    check("merge summary 统计自洽（consensus≥1）", summary && summary.consensusLines >= 1, JSON.stringify(summary));

    // 单来源
    const one = MergeEngine.merge([mk("A.md", "H", ["仅一行"])], {
        baseIndex: 0, commentStyle: "hidden", autoIncludeSourceLabel: false, baseHeading: "H",
    });
    check("单来源 merge 原样输出", one === "仅一行", JSON.stringify(one));

    // 空来源
    const empty = MergeEngine.merge([], {
        baseIndex: 0, commentStyle: "hidden", autoIncludeSourceLabel: false, baseHeading: "H",
    });
    check("空来源 merge 返回空串", empty === "", JSON.stringify(empty));

    // 段落级近似去重开启
    const s3 = [mk("A.md", "H", ["这是一段很长的介绍文字用于测试近似去重功能是否正常工作"])];
    const s4 = [mk("B.md", "H", ["这是一段很长的介绍文字用于测试近似去重功能是否正常工作。"])]; // 仅差句号
    let threw3 = false, errMsg3 = "", out3 = "";
    try {
        const r = MergeEngine.mergeSegments(s3.concat(s4), {
            baseIndex: 0, commentStyle: "hidden", autoIncludeSourceLabel: false, baseHeading: "H",
            paragraphDedup: true, paragraphDedupThreshold: 0.9,
        });
        out3 = r.segments.map((s) => s.text).join("\n");
    } catch (e) {
        threw3 = true; errMsg3 = (e as Error).stack || String(e);
    }
    check("段落级近似去重 merge 无异常", !threw3, errMsg3);
    check("近似去重后两来源近似行合并为一条（不重复）", (out3.match(/介绍文字/g) || []).length === 1, out3);
}

// ===================== 场景 5：BookmarkStore 重锚定 =====================
async function scenarioBookmark() {
    section("5. BookmarkStore 收藏 + 重锚定");
    const store = new BookmarkStore(app, SIM_MANIFEST);
    await store.load();

    const res = store.addBookmark({
        filePath: "笔记/A.md", title: "人工智能导论", coreTitle: "人工智能导论",
        level: 2, line: 0, ancestorTitles: [], contentFingerprint: "fp1", occurrence: 1, wordCount: 10,
    });
    check("addBookmark 成功", res.ok === true);
    check("按锚点可找回刚收藏项", store.findByAnchor("笔记/A.md", "人工智能导论", 1) !== null);

    // 行号漂移（前面插入 3 行）→ 容差内仍认得出
    const drifted = store.findByLocation("笔记/A.md", "人工智能导论", 3, 5);
    check("行号漂移 ±5 容差内仍可定位", drifted !== null);

    // 文件重命名后重锚定
    const n = store.updateFilePath("笔记/A.md", "笔记/A2.md");
    check("updateFilePath 重锚定后新路径可找回", store.findByAnchor("笔记/A2.md", "人工智能导论", 1) !== null);

    // 整目录改名（缺陷 03-1）：Obsidian 只发一次 TFolder 事件，必须按前缀整体迁移
    const moved = store.updateFolderPath("笔记", "新笔记");
    check("updateFolderPath 迁移该目录下全部收藏", moved >= 1 && store.findByAnchor("新笔记/A2.md", "人工智能导论", 1) !== null, `迁移 ${moved} 条`);
    check("updateFolderPath 前缀边界：不误伤其它目录",
        store.listAllBookmarks().every((b: any) => b.filePath.startsWith("新笔记/")));

    // 行号平移
    store.shiftLines("新笔记/A2.md", 0, 10);
    const shifted = store.findByLocation("新笔记/A2.md", "人工智能导论", 10, 2);
    check("shiftLines 平移后可按新行号定位", shifted !== null);

    // 落盘 + 重新加载往返
    let saveErr = "";
    try {
        await store.saveNow();
    } catch (e) {
        saveErr = (e as Error).stack || String(e);
    }
    check("saveNow 落盘无异常", saveErr === "", saveErr);

    const store2 = new BookmarkStore(app, SIM_MANIFEST);
    await store2.load();
    check("重载后收藏数量一致（持久化往返）",
        store2.listAllBookmarks().length === store.listAllBookmarks().length,
        `store=${store.listAllBookmarks().length}, store2=${store2.listAllBookmarks().length}`);
}

// ===================== 场景 6：TaskManager =====================
async function scenarioTask() {
    section("6. TaskManager 任务生命周期");
    disk.delete("/plugins/sim/duplicate-tasks.json");
    const tm = new TaskManager(app, SIM_MANIFEST);
    await tm.load();

    const created = tm.addOrUpdate({
        coreTitle: "人工智能导论", original: "人工智能导论", filePath: "笔记/A.md",
        otherFilePath: "笔记/B.md", otherLine: 0, source: "cross", kind: "exact",
    });
    check("addOrUpdate 新建任务返回 true", created === true);
    // 再次添加同一 coreTitle → 不新建
    const dup = tm.addOrUpdate({
        coreTitle: "人工智能导论", original: "人工智能导论", filePath: "笔记/A.md",
        otherFilePath: "笔记/C.md", otherLine: 0, source: "cross", kind: "exact",
    });
    check("同 coreTitle 重复 addTask 不新建", dup === false);
    check("任务总数=1", tm.getTasks().length === 1, `实际=${tm.getTasks().length}`);
    check("命中计数累加 hitCount>=2", (tm.getTasks()[0]?.hitCount ?? 0) >= 2);

    const resolved = tm.autoResolveByCore("人工智能导论");
    check("autoResolveByCore 解决成功", resolved === true);
    check("解决后 pending 计数=0", tm.getPendingCount() === 0, `pending=${tm.getPendingCount()}`);

    let saveErr = "";
    try {
        await tm.saveNow();
    } catch (e) {
        saveErr = (e as Error).stack || String(e);
    }
    check("任务 saveNow 无异常", saveErr === "", saveErr);

    const tm2 = new TaskManager(app, SIM_MANIFEST);
    await tm2.load();
    check("任务重载后数量一致（持久化往返）", tm2.getTasks().length === 1, `实际=${tm2.getTasks().length}`);
}

// ===================== 场景 7：缓存加载/保存守卫（2026-10-24 数据事故回归）=====================
async function scenarioCacheGuards() {
    section("7. CacheManager 保存/加载守卫");
    const idx: any = new HeadingIndex(app);
    idx.updateSettings({
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    });
    const cachePath = "/plugins/sim/heading-index-cache.json";
    disk.delete(cachePath);
    const pluginStub: any = {
        manifest: { dir: "/plugins/sim" },
        app,
        settings: { ignoredHeadings: [] },
        loadData: async () => ({}),
        saveData: async () => {},
    };
    const cm = new CacheManager(pluginStub, idx);

    // 7a 重建进行中 → 保存必须被跳过（否则会把半个索引写盘）
    const building = idx.buildFull();
    check("重建进行中 isBuilding()=true", idx.isBuilding() === true);
    await cm.save();
    check("重建中 save() 被跳过，不写盘", !disk.has(cachePath));
    await building;
    check("重建完成后 isBuilding()=false", idx.isBuilding() === false);

    // 7b 重建完成后 → 保存正常，且内容完整
    await cm.save();
    check("重建完成后 save() 正常写盘", disk.has(cachePath));
    const written = JSON.parse(disk.get(cachePath)!);
    const total = Object.values(written.coreToInfos as Record<string, any[]>).reduce((n, a) => n + a.length, 0);
    check("写出的缓存是完整索引（≥10 条）", total >= 10, `实际=${total}`);

    // 7c 完整缓存可正常加载
    const idx2: any = new HeadingIndex(app);
    idx2.updateSettings({
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    });
    const cm2 = new CacheManager(pluginStub, idx2);
    const okLoad = await cm2.load();
    check("完整缓存正常加载", okLoad === true, `条目=${idx2.getAllHeadings().length}`);
    check("加载后缓存来源标记为 cache", idx2.cacheLoadedFrom === "cache");

    // 7d 饥饿缓存（只覆盖 1-2 个文件）必须被拒绝加载 → 走全量重建
    const candidates = idx2.countCandidateFiles();
    const starved = {
        version: written.version,
        settingsFingerprint: written.settingsFingerprint,
        stringPool: ["笔记/A.md"],
        similarGroups: [],
        coreToInfos: { "人工智能导论": [["人工智能导论", 0, 2, 0, 0, null, null, 0]] },
        ignoredTitles: [],
        lastUpdate: Date.now(),
    };
    disk.set(cachePath, JSON.stringify(starved));
    const idx3: any = new HeadingIndex(app);
    idx3.updateSettings({
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    });
    const cm3 = new CacheManager(pluginStub, idx3);
    const okStarved = await cm3.load();
    check(`饥饿缓存（1 文件 vs 候选 ${candidates}）被拒绝加载`, okStarved === false);
    check("拒绝后索引被清空（上层会重建）", idx3.getAllHeadings().length === 0);
}

// ===================== 场景 8：缓存损坏自恢复（清单第 7 步 🤖 项实测）=====================
async function scenarioCacheCorruption() {
    section("8. 缓存损坏自恢复（截断/版本/指纹/结构）");
    const idx: any = new HeadingIndex(app);
    idx.updateSettings({
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    });
    const cachePath = "/plugins/sim/heading-index-cache.json";
    const pluginStub: any = {
        manifest: { dir: "/plugins/sim" },
        app,
        settings: { ignoredHeadings: [] },
        loadData: async () => ({}), // 无 data.json 旧字段兜底
        saveData: async () => {},
    };
    // 先造一份完整缓存当模板
    await idx.buildFull();
    const good = JSON.stringify(idx.serialize());
    const goodObj = JSON.parse(good);

    const tryLoad = async (name: string, diskContent: string | null) => {
        if (diskContent === null) disk.delete(cachePath);
        else disk.set(cachePath, diskContent);
        const fresh: any = new HeadingIndex(app);
        fresh.updateSettings({
            excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
            maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
            similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
            cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
            frontmatterTitle: true, bodyDuplicateCheck: true,
        });
        const cm = new CacheManager(pluginStub, fresh);
        const ok = await cm.load();
        check(`${name} → 拒绝加载(返回 false)`, ok === false);
        check(`${name} → 索引被清空(上层会重建)`, fresh.getAllHeadings().length === 0);
    };

    // 8a 写盘中断的截断 JSON（最常见的崩溃残留）
    await tryLoad("截断的 JSON", good.slice(0, Math.floor(good.length / 2)));
    // 8b 格式版本不符（旧版缓存）
    await tryLoad("版本不符", JSON.stringify({ ...goodObj, version: 999 }));
    // 8c 设置指纹不符（用户改过相似度阈值等口径）
    await tryLoad("指纹不符", JSON.stringify({ ...goodObj, settingsFingerprint: "deadbeef" }));
    // 8d 结构损坏（coreToInfos 缺失）
    await tryLoad("结构损坏(coreToInfos 缺失)", JSON.stringify({ ...goodObj, coreToInfos: undefined }));
    // 8e 缓存文件彻底不存在
    await tryLoad("缓存文件不存在", null);

    // 8f 对照组：完好的缓存仍然加载成功（防止把「拒绝」做成一律拒绝）
    disk.set(cachePath, good);
    const fresh: any = new HeadingIndex(app);
    fresh.updateSettings({
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    });
    const cm = new CacheManager(pluginStub, fresh);
    const ok = await cm.load();
    check("对照组：完好缓存仍能加载(返回 true)", ok === true, `条目=${fresh.getAllHeadings().length}`);
    check("对照组：加载后查询可用", fresh.getExactDuplicates("人工智能导论").length >= 2);
}

// ===================== 主流程 =====================
// ===================== 场景 9：缓存与全库对账 =====================
/**
 * 复现 2026-10-25 实测事故：插件停用期间整目录被拷入库 → 没有 create 事件 →
 * 磁盘缓存里永远缺这些文件，而缓存本身版本/指纹合法、覆盖率 60.4% 高于饥饿阈值 →
 * 被判「完好缓存」加载，重复检测静默漏掉约三成标题。
 */
async function scenarioCacheReconcile() {
    section("9. 缓存与全库对账（补录缓存缺失的文件）");
    const SETTINGS = {
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    };
    const cachePath = "/plugins/sim/heading-index-cache.json";
    disk.delete(cachePath);
    const pluginStub: any = {
        manifest: { dir: "/plugins/sim" },
        app,
        settings: { ignoredHeadings: [] },
        loadData: async () => ({}),
        saveData: async () => {},
    };

    // 1) 先在「文件还没拷进来」的状态下建库并落盘缓存
    const idx: any = new HeadingIndex(app);
    idx.updateSettings(SETTINGS);
    await idx.buildFull();
    const cm = new CacheManager(pluginStub, idx);
    await cm.save();
    check("基准缓存已落盘", disk.has(cachePath));

    // 2) 模拟拷贝入库：绕开 vault 事件，直接塞进库与 metadataCache
    const newPath = "拷入/新笔记.md";
    addSynFile({
        path: newPath,
        body: "对账补录专用标题\n正文。",
        headings: [{ heading: "对账补录专用标题", level: 2, line: 0 }],
    });

    // 3) 新实例加载缓存：版本/指纹都合法 → 加载成功，但文件缺失（复现静默漏检）
    const idx2: any = new HeadingIndex(app);
    idx2.updateSettings(SETTINGS);
    const cm2 = new CacheManager(pluginStub, idx2);
    const loaded = await cm2.load();
    check("合法缓存仍能加载（饥饿阈值拦不住 60% 残缺失）", loaded === true);
    check(
        "加载后确实缺这个文件（复现漏检）",
        !idx2.getAllHeadings().some((h: any) => h.filePath === newPath),
    );

    // 4) 对账补录
    const added = await idx2.indexMissingCandidateFiles();
    check("对账补录 1 个文件", added === 1, `实际 ${added}`);
    check(
        "补录后能查到该文件的标题",
        idx2.getAllHeadings().some((h: any) => h.filePath === newPath),
    );

    // 5) 幂等：已经补过的文件不会重复补，也不会重复计入
    const again = await idx2.indexMissingCandidateFiles();
    check("再次对账不重复补录", again === 0, `实际 ${again}`);

    // 6) 全量重建在飞时对账应直接返回 0（避免与重建抢同一份可变态）
    const idx3: any = new HeadingIndex(app);
    idx3.updateSettings(SETTINGS);
    const building = idx3.buildFull();
    const duringBuild = await idx3.indexMissingCandidateFiles();
    check("重建进行中对账返回 0（不与全量重建重复劳动）", duringBuild === 0, `实际 ${duringBuild}`);
    await building;
}

// ===================== 场景 10：悬浮大纲跨模式滚动（2026-10-26 回到底部跳顶部回归）=====================
/**
 * 复现并锁死 bug：旧实现「bottom」在实时预览下误用隐藏的 .markdown-preview-view
 * （其 scrollHeight≈clientHeight，算出的 top=0），把刚滚到底的内容拉回顶部。
 * 用合成 view mock 三种 getMode，断言滚动目标正确且不误改 preview 容器。
 */
async function scenarioScroll() {
    section("10. 悬浮大纲 跨模式滚动（回到底部 / 回到顶部）");
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    // 合成 view：getMode 决定模式；editor 记录滚动调用；contentEl.querySelector 返回"预览容器"
    function makeView(mode: string, pv?: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
        const preview = pv ?? { scrollHeight: 5000, clientHeight: 800, scrollTop: 0 };
        const scrolls: any[] = [];
        return {
            getMode: () => mode,
            editor: mode === "preview"
                ? undefined
                : { scrollIntoView: (r: any) => scrolls.push(r), lineCount: () => 100 },
            contentEl: { querySelector: (sel: string) => (sel === ".markdown-preview-view" ? (preview as any) : null) },
            _scrolls: scrolls,
            _preview: preview,
        };
    }

    // 10a 阅读模式：回到底部 → preview 像素滚动到最底
    {
        const v = makeView("preview");
        scrollToEdge(v as any, "bottom");
        await wait(90);
        check("preview 回到底部 → scrollTop = scrollHeight - clientHeight", v._preview.scrollTop === 4200, `实际=${v._preview.scrollTop}`);
    }

    // 10b 实时预览：preview 容器高度异常（scrollHeight≈clientHeight）正是历史 bug 触发条件。
    //      修复后非 preview 模式绝不碰 preview 容器 → scrollTop 保持原值、编辑器滚末行（不跳顶）。
    {
        const v = makeView("live", { scrollHeight: 800, clientHeight: 800, scrollTop: 100 });
        scrollToEdge(v as any, "bottom");
        await wait(90);
        check("live 回到底部不误改 preview.scrollTop（不跳顶）", v._preview.scrollTop === 100, `实际=${v._preview.scrollTop}`);
        check("live 回到底部编辑器滚到末行(line 99)", v._scrolls.length === 1 && v._scrolls[0].from.line === 99, JSON.stringify(v._scrolls));
    }

    // 10c 源码模式：编辑器滚末行，preview 容器不被触碰
    {
        const v = makeView("source", { scrollHeight: 5000, clientHeight: 800, scrollTop: 50 });
        scrollToEdge(v as any, "bottom");
        await wait(90);
        check("source 回到底部编辑器滚到末行(line 99)", v._scrolls.length === 1 && v._scrolls[0].from.line === 99, JSON.stringify(v._scrolls));
        check("source 回到底部不误改 preview.scrollTop", v._preview.scrollTop === 50, `实际=${v._preview.scrollTop}`);
    }

    // 10d 阅读模式回顶部：preview.scrollTop = 0
    {
        const v = makeView("preview", { scrollHeight: 5000, clientHeight: 800, scrollTop: 3000 });
        scrollToEdge(v as any, "top");
        check("preview 回到顶部 → scrollTop = 0", v._preview.scrollTop === 0, `实际=${v._preview.scrollTop}`);
    }

    // 10e 源码模式回顶部：编辑器滚首行，preview 不被改
    {
        const v = makeView("source", { scrollHeight: 5000, clientHeight: 800, scrollTop: 50 });
        scrollToEdge(v as any, "top");
        check("source 回到顶部编辑器滚首行(line 0)", v._scrolls.length === 1 && v._scrolls[0].from.line === 0, JSON.stringify(v._scrolls));
        check("source 回到顶部不误改 preview.scrollTop", v._preview.scrollTop === 50, `实际=${v._preview.scrollTop}`);
    }
}

// ===================== 场景 11：整目录事件与反向对账（缺陷 03-1）=====================
/**
 * Obsidian 对「移动 / 删除整个文件夹」只发一次 TFolder 事件，子文件不补发 rename/delete。
 * 这里锁死两个新增能力：removeFolder（按前缀整体清）与 pruneMissingFiles（清已不存在路径），
 * 并断言前缀边界（"笔/" 不能命中 "笔记/"）。
 */
async function scenarioFolderEvents() {
    section("11. 整目录删除/改名 + 反向对账");
    const SETTINGS = {
        excludePatterns: [], excludeRegexPatterns: [], minTitleLength: 1, minHeadingLevel: 1,
        maxHeadingLevel: 6, excludeSameFile: false, detectSameFileDuplicates: true,
        similarityThreshold: 0.7, enableSimilarityDetection: true, enableAutoClean: false,
        cleanSeparators: "| - —— – ·", maxClusteringItems: 50000, aliasMatching: true,
        frontmatterTitle: true, bodyDuplicateCheck: true,
    };

    const idx: any = new HeadingIndex(app);
    idx.updateSettings(SETTINGS);
    await idx.buildFull();
    const before = idx.getAllHeadings().filter((h: any) => h.filePath.startsWith("笔记/")).length;
    check("初始索引含 笔记/ 下的标题", before > 0, `实际 ${before}`);

    // 边界：前缀必须带斜杠，删 "笔" 不该误伤 "笔记/"
    const wrong = idx.removeFolder("笔");
    check("removeFolder('笔') 不误删 笔记/（前缀边界）", wrong === 0, `实际 ${wrong}`);
    check("误伤检查后条目数不变",
        idx.getAllHeadings().filter((h: any) => h.filePath.startsWith("笔记/")).length === before);

    // 整目录删除
    const removed = idx.removeFolder("笔记");
    check("removeFolder('笔记') 清掉该目录下全部 7 个文件", removed === 7, `实际 ${removed}`);
    check("目录删除后索引里没有 笔记/ 条目",
        !idx.getAllHeadings().some((h: any) => h.filePath.startsWith("笔记/")));
    check("目录删除后精确重复归零（无幽灵标题）", idx.getExactDuplicates("人工智能导论").length === 0);

    // 反向对账：只剩 A.md 存在 → 清掉其余 6 个
    const idx2: any = new HeadingIndex(app);
    idx2.updateSettings(SETTINGS);
    await idx2.buildFull();
    const pruned = idx2.pruneMissingFiles(new Set(["笔记/A.md"]));
    // 7 = 笔记/B..G 共 6 个 + 上一场景补录进来的 "拷入/新笔记.md"
    check("pruneMissingFiles 清理全部其它文件（7 个）", pruned === 7, `实际 ${pruned}`);
    check("保留的文件条目仍在", idx2.getAllHeadings().every((h: any) => h.filePath === "笔记/A.md"));
    check("幂等：再对账一次返回 0", idx2.pruneMissingFiles(new Set(app.vault.getMarkdownFiles().map((f: any) => f.path))) === 0);
}

async function main() {
    console.log("=== Obsidian 大纲插件 离线仿真 ===");
    await scenarioIndex();
    await scenarioBody();
    scenarioDiff();
    scenarioMerge();
    await scenarioBookmark();
    await scenarioTask();
    await scenarioCacheGuards();
    await scenarioCacheCorruption();
    await scenarioCacheReconcile();
    await scenarioScroll();
    await scenarioFolderEvents();

    console.log(`\n=== 结果：通过 ${passed} / 失败 ${failed} ===`);
    if (failed > 0) {
        console.log("失败项：");
        for (const f of failures) console.log("  - " + f);
        process.exit(1);
    }
}

main().catch((e) => {
    console.error("仿真器自身崩溃：", e);
    process.exit(2);
});
