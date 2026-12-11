/**
 * 取数层护栏（3.0 序 5，2026-11-17）。
 *
 * 锁的是**口径**，不是实现：
 * - 重复率分母 = 索引标题数，分子 = 落在重复组里的**条数**；
 * - 一个标题既精确重复又相似时**不能算两遍**（否则分子虚高）；
 * - 结构问题只收「空章节 / 跳级 / 过深」三类，占比失衡与章节过长属于内容质量，不收；
 * - 快照历史只保最新一份明细（旧的那份要够画趋势，但不能把插件目录写肿）。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    anchorSourceFromScan,
    dupSourceFromIndex,
    linkSourceFromScan,
    scoreSourceFromHeadings,
    structDocFromReport,
    structSourceFromDocs,
    type DuplicateIndexReader,
    type HeadingLike,
} from "../health/health-sources";
import { appendHealthSnapshot, emptyHistory, loadHealthHistory, overallRatio, trimForHistory } from "../health-service";
import { adaptScoreSource } from "../health/adapters";
import { parseScoreMark } from "../section-score-markup";
import { buildHealthSnapshot, type HealthSnapshot } from "../health/health-snapshot";
import { countInlineLinks, countWikiLinks } from "../meaningless-links";

// ───────────────── 构造一个假的索引读取口 ─────────────────

function h(path: string, line: number): HeadingLike {
    return { filePath: path, position: { startLine: line } };
}

function fakeIndex(opts: {
    exact?: Array<[string, HeadingLike[]]>;
    similar?: string[][];
    similarMap?: Record<string, HeadingLike[]>;
    total?: number;
}): DuplicateIndexReader {
    return {
        getExactGroups: () => new Map(opts.exact ?? []),
        getSimilarGroups: () => (opts.similar ?? []).map((g) => new Set(g)),
        getSimilarGroup: (t: string) => opts.similarMap?.[t] ?? [],
        getAllHeadings: () => new Array(opts.total ?? 10).fill(h("x.md", 0)),
    };
}

// ───────────────── ① 重复标题 ─────────────────

test("重复取数：精确组只收 ≥2 处，分母是索引标题数", () => {
    const src = dupSourceFromIndex(
        fakeIndex({
            exact: [
                ["摘要", [h("a.md", 1), h("b.md", 3)]],
                ["孤立", [h("c.md", 0)]],
            ],
            total: 42,
        })
    );
    assert.equal(src.totalHeadings, 42);
    assert.equal(src.groups.length, 1);
    assert.deepEqual(src.groups[0].occurrences, [
        { path: "a.md", line: 1 },
        { path: "b.md", line: 3 },
    ]);
    assert.equal(src.groups[0].similar, false);
});

test("重复取数：相似组要剔除已被精确重复占用的标题，避免同一处算两遍", () => {
    const src = dupSourceFromIndex(
        fakeIndex({
            exact: [["摘要", [h("a.md", 1), h("b.md", 3)]]],
            similar: [["摘要", "摘要（转载）", "摘要小结"]],
            similarMap: {
                摘要: [h("a.md", 1), h("b.md", 3)],
                "摘要（转载）": [h("c.md", 5), h("d.md", 7)],
                摘要小结: [h("e.md", 9)],
            },
            total: 100,
        })
    );
    // 精确组 1 个；相似组里只剩「摘要（转载）」+「摘要小结」两处 → 构成一组
    assert.equal(src.groups.length, 2);
    const sim = src.groups[1];
    assert.equal(sim.similar, true);
    assert.deepEqual(
        sim.occurrences.map((o) => o.path),
        ["c.md", "d.md", "e.md"],
        "「摘要」的两处必须被剔除（它们已在精确组里算过）"
    );
});

test("重复取数：同一处位置在多个标题下重复出现时按 path#line 去重", () => {
    const src = dupSourceFromIndex(
        fakeIndex({
            similar: [["甲", "乙"]],
            similarMap: {
                甲: [h("a.md", 1), h("b.md", 2)],
                乙: [h("a.md", 1), h("c.md", 3)],
            },
            total: 9,
        })
    );
    assert.equal(src.groups.length, 1);
    assert.equal(src.groups[0].occurrences.length, 3, "a.md#1 只算一次");
});

test("重复取数：剔除后不足两处的相似组直接丢弃", () => {
    const src = dupSourceFromIndex(
        fakeIndex({
            similar: [["甲", "乙"]],
            similarMap: { 甲: [h("a.md", 1)], 乙: [h("a.md", 1)] },
            total: 9,
        })
    );
    assert.equal(src.groups.length, 0, "两处其实是同一处 → 不构成组");
});

// ───────────────── ② 悬空锚点 ─────────────────

test("锚点取数：字段搬家正确，分母用全部锚点引用数（不是问题数）", () => {
    const src = anchorSourceFromScan({
        issues: [
            { sourcePath: "a.md", line: 4, anchor: "方法", status: "lost", reason: "目标笔记里没有这个标题" },
            { sourcePath: "b.md", line: 9, anchor: "步骤", status: "renamed" },
        ],
        anchorLinkCount: 320,
    });
    assert.equal(src.totalAnchors, 320);
    assert.deepEqual(src.problems[0], {
        path: "a.md",
        line: 4,
        anchor: "方法",
        status: "lost",
        reason: "目标笔记里没有这个标题",
    });
});

// ───────────────── ③ 无效链接 ─────────────────

test("链接取数：目标串取 dest，kind 原样透传", () => {
    const src = linkSourceFromScan({
        issues: [{ path: "a.md", line: 2, text: "这里", dest: "javascript:void(0);", kind: "deadlink" }],
        linkCount: 77,
    });
    assert.equal(src.totalLinks, 77);
    assert.deepEqual(src.problems[0], {
        path: "a.md",
        line: 2,
        text: "这里",
        target: "javascript:void(0);",
        kind: "deadlink",
    });
});

test("无效链接率分母必须含 wiki 链接（否则出现 214/179=100% 的假指标）", () => {
    const src = linkSourceFromScan({
        issues: [{ path: "a.md", line: 2, text: "", dest: "不存在的笔记", kind: "wikilink" }],
        linkCount: 179,
        wikiLinkCount: 35,
    });
    assert.equal(src.totalLinks, 214);
    assert.ok(src.problems.length <= src.totalLinks, "问题数不可能大于分母");
});

test("countWikiLinks：只数 `[[...]]` / `![[...]]`，排除代码块与未闭合", () => {
    const content = ["[[甲]]", "![[乙|别名]]", "`[[丙]]`", "```", "[[丁]]", "```", "[[未闭合"].join("\n");
    assert.equal(countWikiLinks(content), 2);
    assert.equal(countWikiLinks("没有 wiki 链接"), 0);
});

test("countInlineLinks：只数 `[](...)`，排除图片 / 代码块 / 行内代码 / 未闭合", () => {
    const content = [
        "[正常](https://a.com) 和 [内链](笔记.md)",
        "![图片](x.png)",
        "`[行内代码](y.md)`",
        "```",
        "[代码块里的](z.md)",
        "```",
        "[未闭合](没有右括号",
    ].join("\n");
    assert.equal(countInlineLinks(content), 2);
    assert.equal(countInlineLinks("没有链接"), 0);
});

// ───────────────── ④ 结构问题 ─────────────────

test("结构取数：只收空章节 / 跳级 / 过深，占比失衡与章节过长不算结构问题", () => {
    const doc = structDocFromReport("a.md", [
        { kind: "empty", heading: "空", line: 3, detail: "标题下面没有正文" },
        { kind: "level-skip", heading: "跳", line: 8, detail: "H1 → H3" },
        { kind: "too-deep", heading: "深", line: 12, detail: "H6" },
        { kind: "unbalanced", heading: "失衡", line: 20, detail: "占 71%" },
        { kind: "too-long", heading: "长", line: 30, detail: "9000 字" },
    ]);
    assert.equal(doc.path, "a.md");
    assert.deepEqual(
        doc.problems.map((p) => p.kind),
        ["empty", "level-skip", "too-deep"]
    );
});

test("结构取数：无问题的文档不进 docs，但仍计入分母", () => {
    const src = structSourceFromDocs(
        [
            { path: "a.md", problems: [] },
            { path: "b.md", problems: [{ kind: "empty", line: 1, heading: "x", detail: "y" }] },
        ],
        1734
    );
    assert.equal(src.docs.length, 1);
    assert.equal(src.totalDocs, 1734);
});

// ───────────────── ⑤ 快照历史裁剪 ─────────────────

function fakeSnapshot(at: number, issueCount: number, fixedCount = 0): HealthSnapshot {
    const snap = buildHealthSnapshot(
        {
            duplicate: { groups: [], totalHeadings: 10 },
            anchor: { problems: [], totalAnchors: 0 },
            link: { problems: [], totalLinks: 0 },
            struct: { docs: [], totalDocs: 0 },
        },
        null,
        at
    );
    snap.issues = new Array(issueCount).fill(0).map((_, i) => ({
        id: `id-${at}-${i}`,
        kind: "invalid-link" as const,
        metric: "invalid-link" as const,
        severity: "low" as const,
        state: "open" as const,
        title: `问题 ${i}`,
    }));
    snap.fixed = new Array(fixedCount).fill(0).map((_, i) => ({ id: `f-${i}`, title: `修好 ${i}` }));
    return snap;
}

test("回归：旧四指标快照经 loadHealthHistory 必须补出第五项（否则 renderMetrics 抛 undefined）", async () => {
    const legacy = buildHealthSnapshot(
        {
            duplicate: { groups: [], totalHeadings: 10 },
            anchor: { problems: [], totalAnchors: 0 },
            link: { problems: [], totalLinks: 0 },
            struct: { docs: [], totalDocs: 0 },
        },
        null,
        1
    ) as any;
    // 模拟第五类上线前磁盘上的真实快照：四个指标齐全，但没有 low-score
    delete legacy.metrics["low-score"];
    delete legacy.flow["low-score"];
    delete legacy.counts["low-score"];

    const plugin = {
        manifest: { dir: "/vault/.obsidian/plugins/outline" },
        app: {
            vault: {
                adapter: {
                    exists: async () => true,
                    read: async () => JSON.stringify({ version: 1, snapshots: [legacy] }),
                },
            },
        },
    };
    const history = await loadHealthHistory(plugin);
    const loaded = history.snapshots[0];
    assert.ok(loaded, "旧快照不能整份判废");
    assert.deepEqual(loaded.metrics["low-score"], { numerator: 0, denominator: 0, ratio: 0 });
    assert.deepEqual(loaded.flow["low-score"], { stock: 0, added: 0 });
});

test("快照历史：新的在前、只有最新一份留明细、超出上限丢最旧", () => {
    let history = emptyHistory();
    history = appendHealthSnapshot(history, fakeSnapshot(1, 3, 2));
    history = appendHealthSnapshot(history, fakeSnapshot(2, 5, 1));
    assert.equal(history.snapshots.length, 2);
    assert.equal(history.snapshots[0].at, 2, "最新的必须排第一（view 直接取 [0]）");
    assert.equal(history.snapshots[0].issues.length, 5);
    assert.equal(history.snapshots[1].issues.length, 0, "旧快照的明细必须清掉，否则文件会肿到几 MB");
    assert.equal(history.snapshots[1].fixed.length, 0);

    for (let i = 3; i <= 20; i++) history = appendHealthSnapshot(history, fakeSnapshot(i, 1));
    assert.equal(history.snapshots.length, 12);
    assert.equal(history.snapshots[0].at, 20);
});

test("第五类低分章节：只有★1算待整，★2及以上进分母但不进分子", () => {
    // 评分标记解析走唯一真相源，别在体检里另写正则
    assert.equal(parseScoreMark("方法（★1）"), 1);
    assert.equal(parseScoreMark("方法（★×）"), null, "不相关不计入");

    const src = scoreSourceFromHeadings([
        { path: "a.md", line: 1, title: "甲", score: 1 },
        { path: "b.md", line: 2, title: "乙", score: 2 },
        { path: "c.md", line: 3, title: "丙", score: 4 },
        { path: "d.md", line: 4, title: "丁", score: 0 }, // 非法值直接丢
    ]);
    assert.equal(src.totalScored, 3, "未评分/非法值不进分母");
    const r = adaptScoreSource(src);
    assert.equal(r.numerator, 1);
    assert.equal(r.denominator, 3);
    assert.equal(r.issues.length, 1);
    assert.equal(r.issues[0].severity, "high");
    assert.equal(r.issues[0].metric, "low-score");
    assert.equal(r.issues[0].title, "「甲」评分 ★1（待整）");
});

test("第五类进快照：metrics/flow/counts 都要有 low-score 槽位", () => {
    const score = scoreSourceFromHeadings([{ path: "a.md", line: 1, title: "甲", score: 1 }]);
    const snap = buildHealthSnapshot(
        {
            duplicate: { groups: [], totalHeadings: 10 },
            anchor: { problems: [], totalAnchors: 0 },
            link: { problems: [], totalLinks: 0 },
            struct: { docs: [], totalDocs: 0 },
            score,
        },
        null,
        1
    );
    assert.equal(snap.metrics["low-score"].numerator, 1);
    assert.equal(snap.metrics["low-score"].denominator, 1);
    assert.deepEqual(snap.flow["low-score"], { stock: 0, added: 1 });
    assert.equal(snap.counts["low-score"], 1);
    assert.equal(snap.issues[0].kind, "low-score");
});

test("总进度折算：五阶段权重连续、单调、封顶 1", () => {
    // 阶段边界：进入下一阶段时总进度必须等于上一阶段跑满的值（否则进度条会跳）
    assert.equal(overallRatio("duplicate", 0, 1), 0);
    assert.equal(overallRatio("duplicate", 1, 1), 0.05);
    assert.equal(overallRatio("anchor", 0, 1), 0.05);
    assert.equal(overallRatio("anchor", 1, 1), 0.1);
    assert.equal(overallRatio("links", 0, 100), 0.1);
    assert.equal(overallRatio("links", 100, 100), 0.54);
    assert.equal(overallRatio("structure", 0, 100), 0.54);
    assert.equal(overallRatio("structure", 100, 100), 0.98);
    assert.equal(overallRatio("score", 0, 1), 0.98);
    assert.equal(overallRatio("score", 1, 1), 1);
    assert.equal(overallRatio("done", 0, 0), 1);

    // 单调：同一阶段内 done 增大会让总进度非降
    let last = -1;
    for (let d = 0; d <= 100; d += 10) {
        const r = overallRatio("links", d, 100);
        assert.ok(r >= last, `links ${d}% 时总进度回退了`);
        last = r;
    }

    // 夹紧：越界不越区间，total=0 时停在本阶段起点（不显示假进度）
    assert.ok(overallRatio("links", 999, 100) <= 1);
    assert.ok(overallRatio("links", -5, 100) >= 0.1);
    assert.equal(overallRatio("structure", 0, 0), 0.54);
    assert.equal(overallRatio("score", 0, 0), 0.98);
});

test("快照历史：trimForHistory 保留指标与计数（够画趋势）", () => {
    const snap = fakeSnapshot(100, 4, 1);
    const trimmed = trimForHistory(snap, false);
    assert.equal(trimmed.issues.length, 0);
    assert.deepEqual(trimmed.metrics, snap.metrics);
    assert.deepEqual(trimmed.counts, snap.counts);
    assert.deepEqual(trimmed.flow, snap.flow);
    assert.equal(trimmed.at, 100);
});
