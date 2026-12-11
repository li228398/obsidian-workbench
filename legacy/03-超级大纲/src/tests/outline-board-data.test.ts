/**
 * 全库大纲看板聚合护栏（2026-11-11）。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    buildBoardStats,
    buildDocHighlights,
    buildDomainBreakdown,
    buildStructureStats,
    fileLabel,
    rankLinkIssues,
    scoreCoveragePct,
    searchHeadings,
    summarizeLinkIssues,
    type BoardHeading,
} from "../outline-board-data";

const h = (level: number, title: string, filePath = "a.md", line = 0): BoardHeading => ({
    filePath,
    line,
    level,
    title,
});

test("看板：按等级筛选，未评分单列", () => {
    const rows = [h(1, "甲"), h(2, "乙（★5）"), h(4, "丙（★2）")];
    const s = buildBoardStats(rows, { levels: [1, 2] });
    assert.equal(s.total, 2, "H4 被筛掉");
    assert.equal(s.scored, 1);
    assert.equal(s.unscored, 1);
    assert.deepEqual(s.scoreDist, [0, 0, 0, 0, 1, 0]);
    assert.equal(s.high.length, 1);
    assert.equal(s.low.length, 0);
});

test("看板：空等级集合 = 全部等级（含 H4+ / H6，覆盖 headingIndex 口径的漏项）", () => {
    const s = buildBoardStats([h(1, "甲"), h(4, "丁"), h(6, "己")], { levels: [] });
    assert.equal(s.total, 3);
    assert.deepEqual(
        s.levels.map((l) => l.level),
        [1, 4, 6]
    );
});

test("看板：等级均分只算已评分章节", () => {
    const s = buildBoardStats([h(2, "甲（★4）"), h(2, "乙（★2）"), h(2, "丙")], { levels: [2] });
    const lv = s.levels[0];
    assert.equal(lv.total, 3);
    assert.equal(lv.scored, 2);
    assert.equal(lv.avg, 3);
});

test("看板：领域分布按「向上最近的领域 H1」归属，无容器归未归领域", () => {
    const domainH1s = [{ filePath: "a.md", line: 0, id: "law" }];
    const s = buildBoardStats(
        [h(1, "法律", "a.md", 0), h(2, "宪法（★5）", "a.md", 3), h(2, "杂项", "b.md", 0)],
        { levels: [], domainH1s, domainName: (id) => (id === "law" ? "法学" : id) }
    );
    const law = s.domains.find((d) => d.domain === "法学");
    if (!law) throw new Error("应识别出「法学」领域");
    // 2026-11-11 起领域容器 H1 本身不算章节（与 outline-health.ts 同口径），
    // 所以「法学」下只有「宪法」这一章，不再把容器标题算成一条未评分章节。
    assert.equal(law.total, 1);
    assert.equal(law.avg, 5);

    const other = s.domains.find((d) => d.domain === "未归领域");
    if (!other) throw new Error("应识别出「未归领域」");
    assert.equal(other.total, 1);
});

test("看板：覆盖率与空数据", () => {
    assert.equal(scoreCoveragePct({ total: 0, scored: 0 }), 0);
    assert.equal(scoreCoveragePct({ total: 4, scored: 1 }), 25);

    const s = buildBoardStats([], { levels: [] });
    assert.equal(s.total, 0);
    assert.equal(s.domains.length, 0);
    assert.equal(s.unscoredList.length, 0);
});

test("文档分：只列高分文档，未评分不计入", () => {
    const rows = [
        h(2, "甲（★6）", "good.md", 0),
        h(2, "乙（★5）", "good.md", 5),
        h(2, "丙（★1）", "mid.md", 0),
        h(2, "丁（★2）", "mid.md", 5),
        h(2, "己", "unscored.md", 0),
    ];
    const docs = buildDocHighlights(rows);
    assert.equal(docs.length, 1, "只有 good.md 过 5.0 且有 ★5/★6");
    assert.equal(docs[0].filePath, "good.md");
    assert.ok(docs[0].score >= 5, `实际 ${docs[0].score}`);
    assert.equal(docs[0].ratedCount, 2);
});

// 2026-11-11 用户：「我怎么没有看到文档评分」——v1 用等级筛选 + 要求 ≥2 章，
// 把评分打在 H4/H5 上的人、或只打了一章的人永远看不到。这里锁死两条口径。
test("文档分不看等级筛选：H4/H5 上打的 5、6 分同样计入", () => {
    const rows = [h(4, "甲（★6）", "deep.md", 0), h(5, "乙（★5）", "deep.md", 9)];
    const docs = buildDocHighlights(rows);
    assert.equal(docs.length, 1);
    assert.equal(docs[0].ratedCount, 2);
    assert.ok(docs[0].score >= 5);
});

test("文档分：只评了 1 章的高分文档也列出来（视图标注「样本少 · 参考」）", () => {
    const docs = buildDocHighlights([h(2, "甲（★6）", "one.md", 0)]);
    assert.equal(docs.length, 1);
    assert.equal(docs[0].ratedCount, 1);
    assert.equal(docs[0].score, 6);
});

// 2026-11-11 用户：「高分文档不要等于四分的，只有五分和六分的才是特殊的」
test("文档分：4 分是正常档，全 4 分的文档不进高分榜", () => {
    const rows = [h(2, "甲（★4）", "plain.md", 0), h(2, "乙（★4）", "plain.md", 5)];
    assert.equal(buildDocHighlights(rows).length, 0);
});

test("文档分：夹着一堆 4 分把文档分拉到 4.x 的，即使有一章 ★5 也不进榜", () => {
    const rows = [
        h(2, "甲（★4）", "mix.md", 0),
        h(2, "乙（★4）", "mix.md", 5),
        h(2, "丙（★5）", "mix.md", 10),
    ];
    assert.equal(buildDocHighlights(rows).length, 0, "文档分约 4.6，没到 5.0");
    // 但这条 ★5 章节本身仍在「高分章节 ★5–6」卡里，不会凭空消失
    const s = buildBoardStats(rows, { levels: [] });
    assert.equal(s.high.length, 1);
});

test("文档分：minScore 可配（默认 5.0；调低才放进「有一章 ★5 但均分 4.x」的文档）", () => {
    const rows = [
        h(2, "甲（★4）", "mix.md", 0),
        h(2, "乙（★4）", "mix.md", 5),
        h(2, "丙（★5）", "mix.md", 10),
    ];
    assert.equal(buildDocHighlights(rows).length, 0);
    assert.deepEqual(buildDocHighlights(rows, { minScore: 4 }).map((d) => d.filePath), ["mix.md"]);
    // 无论阈值怎么调，「全 4 分、一章 ★5/★6 都没有」的文档都不算特殊
    const plain = [h(2, "甲（★4）", "plain.md", 0), h(2, "乙（★4）", "plain.md", 5)];
    assert.equal(buildDocHighlights(plain, { minScore: 1 }).length, 0);
});

test("文档分：展开明细只给 ★5–★6，按分数降序，带行号与等级", () => {
    const rows = [h(2, "低（★4）", "d.md", 2), h(2, "高（★6）", "d.md", 10), h(3, "中（★5）", "d.md", 30)];
    const docs = buildDocHighlights(rows);
    assert.equal(docs.length, 1);
    assert.equal(docs[0].ratedCount, 3, "4 分章节仍计入已评章数");
    assert.deepEqual(
        docs[0].sections.map((s) => s.score),
        [6, 5],
        "4 分章节不进高分明细"
    );
    assert.equal(docs[0].sections[0].line, 10);
    assert.equal(docs[0].sections[1].level, 3);
});

test("「（★×）不相关」既不进未评分清单，也不算已评", () => {
    const s = buildBoardStats([h(2, "甲（★5）"), h(2, "乙（★×）"), h(2, "丙")], { levels: [] });
    assert.equal(s.total, 3);
    assert.equal(s.scored, 1);
    assert.equal(s.excluded, 1);
    assert.equal(s.unscored, 1);
    assert.deepEqual(
        s.unscoredList.map((x) => x.title),
        ["丙"]
    );
});

test("fileLabel：去目录、去 .md（给看板行用）", () => {
    assert.equal(fileLabel("2.1封建/草稿/某笔记.md"), "某笔记");
    assert.equal(fileLabel("a.md"), "a");
    assert.equal(fileLabel(""), "");
});

/* ── 结构体检（零 IO，只读 headings 的层级 / 行号 / 文本） ── */

test("结构体检：H1 直接跳 H3 记为层级跳级", () => {
    const st = buildStructureStats([h(1, "大节", "a.md", 0), h(3, "小节", "a.md", 20)]);
    assert.equal(st.levelSkip, 1);
    assert.equal(st.issues[0].kind, "level-skip");
    assert.match(st.issues[0].detail, /H1 → H3/);
});

test("结构体检：两行标题紧挨且同级才算确定空节；父→子相邻不算", () => {
    const adjacent = buildStructureStats([
        h(2, "甲", "a.md", 0),
        h(2, "乙", "a.md", 1),
        h(3, "甲的子节", "a.md", 2),
    ]);
    assert.equal(adjacent.adjacentEmpty, 1, "0→1 同级相邻算一处；1→2 是父→子不算");
    const spaced = buildStructureStats([h(2, "甲", "a.md", 0), h(2, "乙", "a.md", 5)]);
    assert.equal(spaced.adjacentEmpty, 0, "中间可能写了正文，不妄断为空");
});

test("结构体检：同一父节下的同名子标题才报，不同父节 / 不同文件不误报", () => {
    const sameParent = buildStructureStats([
        h(1, "父", "a.md", 0),
        h(2, "同名（★5）", "a.md", 5),
        h(2, "同名（★6）", "a.md", 10), // 评分标记不同也算同名
    ]);
    assert.equal(sameParent.duplicateSibling, 1);
    const diffParent = buildStructureStats([
        h(1, "父A", "a.md", 0),
        h(2, "同名", "a.md", 5),
        h(1, "父B", "a.md", 10),
        h(2, "同名", "a.md", 15),
    ]);
    assert.equal(diffParent.duplicateSibling, 0);
    const diffFile = buildStructureStats([h(2, "同名", "a.md", 0), h(2, "同名", "b.md", 0)]);
    assert.equal(diffFile.duplicateSibling, 0);
    assert.equal(diffFile.docCount, 2);
});

test("结构体检：H5/H6 记嵌套过深；issues 有上限但计数是完整值", () => {
    const rows: BoardHeading[] = [];
    for (let i = 0; i < 10; i++) rows.push(h(6, `深${i}`, "a.md", i * 2));
    const st = buildStructureStats(rows, 3);
    assert.equal(st.tooDeep, 10);
    assert.equal(st.total, 10);
    assert.equal(st.issues.length, 3, "明细被截到 limit，但计数不跟着缩水");
});

/* ── 全库大纲检索 ── */

test("检索：空词、大小写、评分标记、路径命中", () => {
    const rows = [h(2, "方法（★5）", "笔记/丙.md", 0), h(3, "杂谈", "方法/甲.md", 5)];
    assert.equal(searchHeadings(rows, "  ").total, 0);
    assert.equal(searchHeadings(rows, "方法").total, 2, "标题一个、路径一个");
    assert.equal(searchHeadings(rows, "★5").total, 0, "评分标记不参与匹配");
    assert.equal(searchHeadings(rows, "FANGFA").total, 0, "中文不吃大小写，这条只验不炸");
});

test("检索：多词可跨「标题 + 路径」同时命中", () => {
    const rows = [h(2, "方法（★5）", "笔记/丙.md", 0), h(3, "杂谈", "方法/甲.md", 5)];
    const r = searchHeadings(rows, "方法 笔记");
    assert.equal(r.total, 1);
    assert.equal(r.items[0].filePath, "笔记/丙.md");
});

test("检索：标题命中的排在纯路径命中之前；total 是完整命中数", () => {
    const rows = [h(3, "杂谈", "方法/甲.md", 5), h(2, "方法", "笔记/丙.md", 0)];
    const r = searchHeadings(rows, "方法", 1);
    assert.equal(r.total, 2);
    assert.equal(r.items.length, 1);
    assert.equal(r.items[0].title, "方法", "标题命中优先");
});

/* ── 领域评分榜 / 按领域下钻未评分 ── */

const DOMAIN_H1S = [{ filePath: "a.md", line: 0, id: "d1" }];
const domainName = (id: string): string => (id === "d1" ? "领域甲" : id);

test("领域拆解：均分 / 高分 / 待整 / 未评分明细一次算齐", () => {
    const rows = [
        h(1, "领域容器", "a.md", 0),
        h(2, "甲（★6）", "a.md", 2),
        h(2, "乙（★1）", "a.md", 5),
        h(2, "丙", "a.md", 8),
        h(2, "丁（★×）", "a.md", 10),
        h(2, "戊", "b.md", 0),
    ];
    const list = buildDomainBreakdown(rows, DOMAIN_H1S, domainName);
    const d1 = list.find((d) => d.domain === "领域甲");
    assert.ok(d1);
    assert.equal(d1!.total, 4, "领域容器 H1 被剔除；★× 仍计入总数但不算分");
    assert.equal(d1!.scored, 2);
    assert.equal(d1!.avg, 3.5);
    assert.equal(d1!.high, 1);
    assert.equal(d1!.low, 1);
    assert.equal(d1!.unscored, 1, "★× 不计入未评分");
    assert.deepEqual(d1!.unscoredItems.map((x) => x.title), ["丙"]);
    const none = list.find((d) => d.domain === "未归领域");
    assert.ok(none);
    assert.equal(none!.avg, null);
    assert.deepEqual(none!.unscoredItems.map((x) => x.title), ["戊"]);
});

test("领域拆解：itemLimit 只截明细不截计数；无领域标记时返回空", () => {
    const rows = [
        h(1, "容器", "a.md", 0),
        h(2, "一", "a.md", 2),
        h(2, "二", "a.md", 3),
        h(2, "三", "a.md", 4),
    ];
    const list = buildDomainBreakdown(rows, DOMAIN_H1S, domainName, 2);
    assert.equal(list[0].unscored, 3);
    assert.equal(list[0].unscoredItems.length, 2);
    assert.deepEqual(buildDomainBreakdown(rows, undefined, domainName), []);
});

test("SSOT：BoardStats.domains 就是 domainDetails 的投影，两个卡不会算出不同数字", () => {
    const rows = [
        h(1, "容器", "a.md", 0),
        h(2, "甲（★6）", "a.md", 2),
        h(2, "丙", "a.md", 5),
    ];
    const s = buildBoardStats(rows, { levels: [], domainH1s: DOMAIN_H1S, domainName });
    assert.equal(s.domains.length, s.domainDetails.length);
    assert.deepEqual(
        s.domains.map((d) => [d.domain, d.total, d.scored, d.avg]),
        s.domainDetails.map((d) => [d.domain, d.total, d.scored, d.avg])
    );
});

/* ── 标题链接健康汇总 ── */

test("链接健康：三类状态计数 + 锚点总数；未知状态不算进任何一类", () => {
    const issues = [
        { status: "renamed" },
        { status: "lost" },
        { status: "ambiguous" },
        { status: "lost" },
        { status: "unknown" },
    ];
    const sum = summarizeLinkIssues(issues, 120, 1735);
    assert.equal(sum.anchorLinkCount, 120);
    assert.equal(sum.issueCount, 5);
    assert.equal(sum.renamed, 1);
    assert.equal(sum.ambiguous, 1);
    assert.equal(sum.lost, 2);
    assert.equal(sum.fileCount, 1735);
    assert.deepEqual(summarizeLinkIssues([], 0, 0), {
        anchorLinkCount: 0,
        issueCount: 0,
        renamed: 0,
        ambiguous: 0,
        lost: 0,
        fileCount: 0,
    });
});

test("链接明细：疑似改名排最前、完全丢失排最后，且不改原数组", () => {
    const issues = [
        { status: "lost", id: 1 },
        { status: "ambiguous", id: 2 },
        { status: "renamed", id: 3 },
    ];
    assert.deepEqual(rankLinkIssues(issues).map((x) => x.id), [3, 2, 1]);
    assert.deepEqual(issues.map((x) => x.id), [1, 2, 3], "不能就地改原数组");
});
