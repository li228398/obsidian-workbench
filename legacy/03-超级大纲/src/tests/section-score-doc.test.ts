/**
 * 文档加权分 + 面板接线护栏（2026-11-10）。
 *
 * 评分已改为「写进标题行尾（★N）、读取时全局剥离」，不再有任何评分 JSON：
 * 数据跟着笔记走，插件不可用 / 换设备 / 目录被删都不丢。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { computeDocScore, suggestScore, SECTION_AUTO_SCORE_MAX, type SectionGrade } from "../section-score";

const grade = (tier: SectionGrade["tier"]): SectionGrade => ({
    tier,
    reasons: [],
    selfCount: 100,
    hasChildren: false,
});

test("自动建议分上限 4：5/6 分只能人工给", () => {
    assert.equal(suggestScore(grade("优")), 4);
    assert.equal(suggestScore(grade("良")), 3);
    assert.equal(suggestScore(grade("待整")), 1);
    assert.equal(SECTION_AUTO_SCORE_MAX, 4);
});

test("文档加权分：一两章 5/6 分不被大量 3 分埋没", () => {
    const items = [
        ...Array.from({ length: 8 }, () => ({ score: 3 })),
        { score: 5 },
        { score: 6 },
    ];
    const r = computeDocScore(items);
    if (!r) throw new Error("应算出文档分");
    assert.ok(r.score > 4.4 && r.score < 5, `实际 ${r.score}`);
    assert.equal(r.peakCount, 2);
    assert.equal(r.ratedCount, 10);
});

test("文档加权分：全一般时不虚高，单章 6 分只小幅抬升", () => {
    const flat = computeDocScore([3, 3, 3, 3].map((score) => ({ score })));
    if (!flat) throw new Error("应算出文档分");
    assert.equal(flat.score, 3);

    const one = computeDocScore([
        ...Array.from({ length: 9 }, () => ({ score: 2 })),
        { score: 6 },
    ]);
    if (!one) throw new Error("应算出文档分");
    assert.ok(one.score > 3.5 && one.score < 4.5, `实际 ${one.score}`);
    assert.equal(one.peakCount, 1);
});

test("文档加权分：不相关章节不参与；空输入 / 非法分返回 null", () => {
    const r = computeDocScore([
        { score: 6 },
        { score: 1, irrelevant: true },
        { score: 1, irrelevant: true },
    ]);
    if (!r) throw new Error("应算出文档分");
    assert.equal(r.ratedCount, 1);
    assert.equal(r.score, 6);

    assert.equal(computeDocScore([]), null);
    assert.equal(computeDocScore([{ score: 0 }, { score: 9 }]), null);
});

test("面板接线护栏：从标题解析评分，不再有评分 JSON", async () => {
    const fs = await import("node:fs");
    const read = (rel: string) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

    const view = read("floating-toc-view.ts");
    assert.match(view, /parseScoreMark\(n\.raw\)/, "角标分数必须从标题解析");
    assert.match(view, /parseScoreMark\(node\.raw\)/, "文档分必须从标题解析");
    assert.match(view, /setScore\(file\.path, n\.line, n\.raw, s\)/, "菜单必须写标题标记");

    const main = read("main.ts");
    // N2/03-3 之后写入改成「vault.process 内定位 → withScoreMark → 写回」：
    // 断言口径跟着实现走，但守的还是同一件事 —— 必须走标记函数、必须防行号漂移、
    // 不许再退回「整篇读 → 整篇写」的竞态写法。
    assert.match(main, /withScoreMark\(lines\[idx\], score\)/, "写入必须走 withScoreMark");
    assert.match(main, /locateScoredHeadingLine/, "写前必须在最新正文里定位标题行");
    assert.match(main, /bare\(at\) === want/, "写前必须防行号漂移");
    assert.match(main, /vault\.process\(file/, "写入必须走 vault.process（串行化，避免覆盖用户输入）");
    assert.doesNotMatch(main, /cachedRead\(file\);\s*\n\s*const lines = content\.split/, "不许退回整篇读-改-写");
    assert.doesNotMatch(main, /SectionScoreStore/, "评分 JSON 必须彻底移除");

    // 评分不能被缓存成第二份真相
    assert.throws(() => read("section-score-store.ts"), "section-score-store.ts 应已删除");

    const css = read("styles.css");
    assert.match(css, /\.ftoc-scorebar\{/, "缺少文档分样式");
});
