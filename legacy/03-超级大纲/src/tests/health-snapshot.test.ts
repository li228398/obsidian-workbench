/**
 * 体检纯逻辑护栏（3.0 序 3，2026-11-17）。
 *
 * 这里锁的是**口径**，不是实现细节：
 * - 重复率的分子是「条数」不是「组数」（否则一个标题出现 200 次看起来跟出现 2 次一样）；
 * - 结构问题率的分子是「受影响文档数」不是「问题条数」；
 * - 第二次跑同一份数据必须是 **100% 存量、0 新增**（id 稳定性的唯一验收方式）；
 * - 坏快照一律当首次运行，绝不让体检页打不开。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    makeIssue,
    makeIssueId,
    normalizeIssues,
    KIND_LABEL,
    type Issue,
} from "../health/issue";
import {
    adaptAnchorSource,
    adaptDuplicateSource,
    adaptLinkSource,
    adaptStructSource,
} from "../health/adapters";
import {
    buildHealthSnapshot,
    parseSnapshot,
    serializeSnapshot,
    summarizeMetric,
    type HealthSnapshot,
} from "../health/health-snapshot";

// ───────────────── Issue 模型 ─────────────────

test("Issue id 稳定且对内容敏感：同处同因同 id，内容一变就是新问题", () => {
    const a = makeIssueId("invalid-link", { path: "笔记\\a.md", line: 12 }, "P.89");
    const b = makeIssueId("invalid-link", { path: "笔记/a.md", line: 12 }, "P.89");
    assert.equal(a, b, "反斜杠必须归一，否则同一处在两种路径写法下算两个问题");

    const c = makeIssueId("invalid-link", { path: "笔记/a.md", line: 12 }, "P.90");
    assert.notEqual(a, c, "内容变了应当算新问题（用户改过链接）");

    const d = makeIssueId("invalid-link", { path: "笔记/a.md", line: 13 }, "P.89");
    assert.notEqual(a, d, "行号变了就是另一处");
});

test("normalizeIssues 按 id 去重并保持稳定排序（严重度 → 路径 → 行号）", () => {
    const list: Issue[] = [
        makeIssue({ kind: "invalid-link", title: "低", discriminator: "x", location: { path: "b.md", line: 5 } }),
        makeIssue({ kind: "dangling-anchor", title: "高", discriminator: "y", location: { path: "c.md", line: 1 } }),
        makeIssue({ kind: "invalid-link", title: "低-重复", discriminator: "x", location: { path: "b.md", line: 5 } }),
    ];
    const out = normalizeIssues(list);
    assert.equal(out.length, 2, "同 id 只留一条");
    assert.equal(out[0].severity, "high");
    assert.equal(out[1].location?.path, "b.md");
    // 同一份输入两次调用顺序必须一致
    assert.deepEqual(
        normalizeIssues(list).map((i) => i.id),
        out.map((i) => i.id),
    );
});

// ───────────────── 四个 adapter 的口径 ─────────────────

test("重复率分子是「条数」不是「组数」，且单处不成组", () => {
    const r = adaptDuplicateSource({
        totalHeadings: 100,
        groups: [
            { title: "摘要", occurrences: [{ path: "a.md", line: 1 }, { path: "b.md", line: 2 }, { path: "c.md", line: 3 }] },
            { title: "结论", occurrences: [{ path: "a.md", line: 9 }, { path: "a.md", line: 30 }] },
            { title: "孤例", occurrences: [{ path: "a.md", line: 40 }] },
        ],
    });
    assert.equal(r.issues.length, 2, "单处不成组，不报");
    assert.equal(r.numerator, 5, "3 + 2 条被重复占用的标题");
    assert.equal(r.denominator, 100);
    assert.match(r.issues[0].title, /出现 3 处/);
});

test("锚点：lost 比 renamed 更严重；分子=问题数、分母=全部锚点", () => {
    const r = adaptAnchorSource({
        totalAnchors: 500,
        problems: [
            { path: "a.md", line: 1, anchor: "旧标题", status: "lost" },
            { path: "a.md", line: 2, anchor: "新标题", status: "renamed", reason: "唯一候选" },
        ],
    });
    assert.equal(r.numerator, 2);
    assert.equal(r.denominator, 500);
    const lost = r.issues.find((i) => i.title.includes("找不到目标"))!;
    const renamed = r.issues.find((i) => i.title.includes("疑似改名"))!;
    assert.equal(lost.severity, "high");
    assert.equal(renamed.severity, "medium");
    assert.match(renamed.title, /唯一候选/);
});

test("无效链接：每条一条 Issue，带原始目标串便于人工复核", () => {
    const r = adaptLinkSource({
        totalLinks: 40,
        problems: [
            { path: "a.md", line: 3, text: "这里", target: "javascript:void(0)", kind: "deadlink" },
            { path: "b.md", line: 7, text: "", target: "P.89", kind: "pageref" },
        ],
    });
    assert.equal(r.issues.length, 2);
    assert.equal(r.numerator, 2);
    assert.equal(r.denominator, 40);
    assert.ok(r.issues.some((i) => i.title.includes("无文字")), "空文字要显式说出来");
});

test("结构问题率分子是「文档数」：一篇 3 个毛病只算 1", () => {
    const r = adaptStructSource({
        totalDocs: 20,
        docs: [
            {
                path: "a.md",
                problems: [
                    { kind: "empty", line: 5, heading: "空节", detail: "标题下没有正文" },
                    { kind: "level-skip", line: 9, heading: "跳级", detail: "H1 直接到 H3" },
                    { kind: "too-deep", line: 12, heading: "太深", detail: "嵌套到 H6" },
                ],
            },
            { path: "b.md", problems: [] },
        ],
    });
    assert.equal(r.numerator, 1, "文档数口径");
    assert.equal(r.denominator, 20);
    assert.equal(r.issues.length, 1);
    assert.match(r.issues[0].title, /3 处结构问题/);
    assert.equal(r.issues[0].severity, "medium", "有跳级就按 medium");
});

// ───────────────── 快照：存量 / 增量 / 已修复 ─────────────────

const SOURCES = {
    duplicate: {
        totalHeadings: 100,
        groups: [
            { title: "摘要", occurrences: [{ path: "a.md", line: 1 }, { path: "b.md", line: 2 }] },
        ],
    },
    anchor: { totalAnchors: 50, problems: [{ path: "a.md", line: 3, anchor: "旧", status: "lost" as const }] },
    link: { totalLinks: 30, problems: [{ path: "b.md", line: 4, text: "x", target: "P.1", kind: "pageref" }] },
    struct: {
        totalDocs: 10,
        docs: [{ path: "c.md", problems: [{ kind: "empty" as const, line: 2, heading: "空", detail: "没正文" }] }],
    },
};

test("首次运行：全部算新增，四项比率按口径算", () => {
    const s = buildHealthSnapshot(SOURCES, null, 1000);
    assert.equal(s.version, 1);
    assert.equal(s.at, 1000);
    assert.equal(s.metrics.duplicate.numerator, 2);
    assert.equal(s.metrics.duplicate.ratio, 0.02);
    assert.equal(s.metrics["dangling-anchor"].ratio, 1 / 50);
    assert.equal(s.metrics["invalid-link"].ratio, 1 / 30);
    assert.equal(s.metrics.structure.ratio, 1 / 10);
    for (const k of ["duplicate", "dangling-anchor", "invalid-link", "structure"] as const) {
        assert.equal(s.flow[k].stock, 0, `${k} 首跑不应有存量`);
        assert.equal(s.flow[k].added, 1, `${k} 首跑全部算新增`);
    }
    assert.equal(s.fixed.length, 0);
});

test("第二次跑同一份数据：100% 存量、0 新增（id 稳定性的唯一验收）", () => {
    const first = buildHealthSnapshot(SOURCES, null, 1000);
    const second = buildHealthSnapshot(SOURCES, first, 2000);
    for (const k of ["duplicate", "dangling-anchor", "invalid-link", "structure"] as const) {
        assert.equal(second.flow[k].added, 0, `${k} 第二次不应有新增`);
        assert.equal(second.flow[k].stock, 1, `${k} 全部应算存量`);
    }
    assert.equal(second.fixed.length, 0);
});

test("问题消失 → 进 fixed；新问题 → 进 added", () => {
    const first = buildHealthSnapshot(SOURCES, null, 1000);
    const changed = {
        ...SOURCES,
        anchor: { totalAnchors: 50, problems: [] },
        link: {
            totalLinks: 30,
            problems: [{ path: "b.md", line: 9, text: "新", target: "javascript:x", kind: "deadlink" }],
        },
    };
    const second = buildHealthSnapshot(changed, first, 2000);
    assert.equal(second.metrics["dangling-anchor"].numerator, 0, "锚点问题已修复");
    assert.equal(second.flow["dangling-anchor"].stock, 0);
    assert.equal(second.flow["invalid-link"].added, 1, "换了一处链接 = 一个新问题");
    assert.equal(second.flow["invalid-link"].stock, 0);
    assert.equal(second.fixed.length, 2, "旧锚点 + 旧链接两处消失");
});

test("分母为 0 时比率取 0，不产生 NaN", () => {
    const s = buildHealthSnapshot(
        {
            duplicate: { totalHeadings: 0, groups: [] },
            anchor: { totalAnchors: 0, problems: [] },
            link: { totalLinks: 0, problems: [] },
            struct: { totalDocs: 0, docs: [] },
        },
        null,
        1,
    );
    for (const k of ["duplicate", "dangling-anchor", "invalid-link", "structure"] as const) {
        assert.equal(s.metrics[k].ratio, 0);
        assert.ok(Number.isFinite(s.metrics[k].ratio));
    }
});

test("快照序列化往返一致；坏数据/版本不符一律当首次运行", () => {
    const s = buildHealthSnapshot(SOURCES, null, 1234);
    const back = parseSnapshot(serializeSnapshot(s));
    assert.ok(back);
    assert.deepEqual(back!.metrics, s.metrics);
    assert.equal(back!.issues.length, s.issues.length);

    assert.equal(parseSnapshot(null), null);
    assert.equal(parseSnapshot(""), null);
    assert.equal(parseSnapshot("{不是 JSON"), null);
    assert.equal(parseSnapshot(JSON.stringify({ version: 99, at: 1, issues: [] })), null, "版本不符当首次");
    // 2026-11-17 第五项上线后改为**补 0**：旧快照缺 low-score 时不能整份判废，
    // 否则用户升级后会看到"从没体检过"、历史全丢。
    const legacy = parseSnapshot(
        JSON.stringify({ version: 1, at: 1, issues: [], metrics: {}, flow: {}, counts: {} })
    );
    assert.ok(legacy, "旧快照（缺指标）应能读，不能当首次");
    assert.deepEqual(legacy!.metrics["low-score"], { numerator: 0, denominator: 0, ratio: 0 });
    assert.deepEqual(legacy!.flow["low-score"], { stock: 0, added: 0 });
    assert.equal(legacy!.counts["low-score"], 0);
});

test("摘要文案带存量/新增，能直接放视图头部", () => {
    const s: HealthSnapshot = buildHealthSnapshot(SOURCES, null, 1);
    assert.equal(summarizeMetric(s, "duplicate"), "重复率 2.0%（存量 0 · 新增 1）");
    assert.equal(KIND_LABEL["dangling-anchor"], "悬空锚点");
});
