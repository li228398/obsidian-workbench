/**
 * 体检报告落笔记护栏（3.0 序 8，2026-11-17）。
 * frontmatter 字段名是**对外契约**——用户存的 .base 查询依赖它，一旦漂移全废；
 * 自指标记是数据安全底线——报告若被下次体检扫进去会越体检越脏。两条都钉死。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    buildHealthReportBody,
    buildHealthReportFrontMatter,
    buildHealthReportNote,
    HEALTH_REPORT_FOLDER,
    HEALTH_REPORT_MARK,
    isHealthReportCache,
} from "../health/health-report";
import { METRIC_KEYS, type HealthSnapshot } from "../health/health-snapshot";

const snap: HealthSnapshot = {
    version: 3,
    at: Date.UTC(2026, 10, 17, 9, 30, 0),
    metrics: {
        duplicate: { numerator: 12, denominator: 100, ratio: 0.12 },
        "dangling-anchor": { numerator: 1, denominator: 50, ratio: 0.02 },
        "invalid-link": { numerator: 3, denominator: 60, ratio: 0.05 },
        structure: { numerator: 4, denominator: 80, ratio: 0.05 },
        "low-score": { numerator: 2, denominator: 40, ratio: 0.05 },
    },
    flow: {
        duplicate: { stock: 10, added: 2 },
        "dangling-anchor": { stock: 1, added: 0 },
        "invalid-link": { stock: 3, added: 0 },
        structure: { stock: 4, added: 0 },
        "low-score": { stock: 2, added: 0 },
    },
    counts: {
        "dup-heading": 12,
        "dangling-anchor": 1,
        "invalid-link": 3,
        "struct-empty": 1,
        "struct-level-skip": 2,
        "struct-too-deep": 1,
        "low-score": 2,
    },
    issues: [
        { id: "a", kind: "dangling-anchor", metric: "dangling-anchor", severity: "high", state: "open", title: "悬空锚点X", path: "笔记A.md", line: 3 },
        { id: "b", kind: "dup-heading", metric: "duplicate", severity: "medium", state: "open", title: "重复标题Y" },
        { id: "c", kind: "invalid-link", metric: "invalid-link", severity: "low", state: "open", title: "无效链接Z" },
    ],
    fixed: [{ id: "d", title: "已修好的问题" }],
};

test("报告 frontmatter：带自指标记 + 稳定元字段，值为 Bases 可查标量", () => {
    const fm = buildHealthReportFrontMatter(snap, 1734);
    const kv = new Map(fm.map((line) => {
        const i = line.indexOf(":");
        return [line.slice(0, i), line.slice(i + 1).trim()] as const;
    }));
    assert.equal(kv.get(HEALTH_REPORT_MARK), "true");
    assert.equal(kv.get("health-version"), "3");
    assert.equal(kv.get("checked-at-unix"), String(snap.at));
    assert.match(kv.get("checked-at")!, /^"\d{4}-\d{2}-\d{2}T/);
    assert.equal(kv.get("vault-files"), "1734");
    // ISO 串用 JSON.stringify 包了引号，Bases 能解析为日期/字符串
    assert.match(kv.get("checked-at")!, /^"/);
});

test("报告 frontmatter：五项指标各有 ratio/num/den/added 四个标量字段", () => {
    const fm = buildHealthReportFrontMatter(snap);
    const keys = fm.map((l) => l.slice(0, l.indexOf(":")));
    for (const k of METRIC_KEYS) {
        for (const suffix of ["ratio", "num", "den", "added"]) {
            assert.ok(keys.includes(`${k}-${suffix}`), `缺字段 ${k}-${suffix}`);
        }
    }
    assert.ok(fm.includes("duplicate-ratio: 0.12"));
    assert.ok(fm.includes("duplicate-num: 12"));
    assert.ok(fm.includes("duplicate-added: 2"));
    assert.ok(fm.includes("dangling-anchor-ratio: 0.02"));
});

test("报告 frontmatter：严重度分类计数正确", () => {
    const fm = buildHealthReportFrontMatter(snap);
    assert.ok(fm.includes("issues-total: 3"));
    assert.ok(fm.includes("issues-high: 1"));
    assert.ok(fm.includes("issues-medium: 1"));
    assert.ok(fm.includes("issues-low: 1"));
    assert.ok(fm.includes("fixed-total: 1"));
});

test("报告正文：五项摘要 + 待处理问题 + 已修复，中文可读", () => {
    const body = buildHealthReportBody(snap);
    assert.match(body, /^# 大纲体检报告/);
    assert.match(body, /重复率 12\.0%/);
    assert.match(body, /悬空锚点率 2\.0%/);
    assert.match(body, /低分章节率 5\.0%/);
    assert.ok(body.includes("- [ ] [高] 悬空锚点X"), "待处理问题应有勾选框+严重度");
    assert.match(body, /笔记A\.md:4/); // 行号 0 基 +1 给人看
    assert.match(body, /\[x\] 已修好的问题/);
});

test("报告笔记整体：frontmatter 在顶部且与正文分隔", () => {
    const md = buildHealthReportNote(snap, 1734);
    assert.ok(md.startsWith("---\n"));
    assert.ok(md.includes(`\n---\n\n# 大纲体检报告`));
    assert.ok(md.includes(`${HEALTH_REPORT_MARK}: true`));
});

test("自指过滤：带标记的 cache 被识别，缺标记/非 true 不误伤", () => {
    assert.equal(isHealthReportCache({ frontmatter: { [HEALTH_REPORT_MARK]: true } }), true);
    assert.equal(isHealthReportCache({ frontmatter: { [HEALTH_REPORT_MARK]: false } }), false);
    assert.equal(isHealthReportCache({ frontmatter: { other: 1 } }), false);
    assert.equal(isHealthReportCache({}), false);
    assert.equal(isHealthReportCache(null), false);
    assert.equal(isHealthReportCache(undefined), false);
});

test("落盘目录是常规目录（Bases 可索引），不是隐藏目录", () => {
    assert.equal(HEALTH_REPORT_FOLDER, "_体检报告");
    assert.ok(!HEALTH_REPORT_FOLDER.startsWith("."), "隐藏目录 Bases 查不到，会违背需求");
});

test("自指过滤接线：标题索引 3 处 + 体检分母 1 处都用了真源判断", () => {
    const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const hi = readFileSync(join(SRC, "heading-index.ts"), "utf8").replace(/\r\n/g, "\n");
    const hs = readFileSync(join(SRC, "health-service.ts"), "utf8").replace(/\r\n/g, "\n");
    const hiHits = (hi.match(/isHealthReportCache\(cache\)/g) || []).length;
    assert.equal(hiHits, 3, "标题索引 3 处过滤点（计数/增量/单文件）都要加，漏一处报告标题就进索引");
    assert.equal((hs.match(/isHealthReportCache\(cache\)/g) || []).length, 1, "体检分母过滤要有");
    assert.match(hi, /import \{ isHealthReportCache \} from "\.\/health\/health-report"/);
    assert.match(hs, /import \{ isHealthReportCache \} from "\.\/health\/health-report"/);
});

test("导出接线：体检中心有导出按钮且只在有快照时显示，走 vault.create", () => {
    const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const view = readFileSync(join(SRC, "health-center-view.ts"), "utf8").replace(/\r\n/g, "\n");
    assert.match(view, /buildHealthReportNote\(this\.snapshot\)/);
    assert.match(view, /vault\.create\(path, md\)/);
    assert.match(view, /is-export/);
    // 按钮在 else if (this.snapshot) 分支内——没体检时不出现
    const block = view.slice(view.indexOf("} else if (this.snapshot)"), view.indexOf("// 进度区"));
    assert.match(block, /导出报告/);
});
