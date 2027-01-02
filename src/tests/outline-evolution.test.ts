import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    buildEvolution,
    changeLabel,
    countChanges,
    diffHeadings,
    formatEvolutionReport,
    formatTs,
    parseHeadings,
    titleSimilarity,
    tsOfBackup,
} from "../modules/outline/evolution.ts";

test("演化史：解析标题时跳过 frontmatter、代码围栏与空标题", () => {
    const md = [
        "---",
        "title: 伪装成标题的一行",
        "level: 2",
        "---",
        "# 第一章",
        "",
        "```md",
        "# 代码里的井号不算标题",
        "```",
        "## 1.1 小节",
        "### ",
        "#### 1.1.1 更深",
        "~~~",
        "# 也是代码",
        "~~~",
        "正文 ## 不是标题",
    ].join("\n");
    const heads = parseHeadings(md);
    assert.deepEqual(heads, [
        { level: 1, text: "第一章" },
        { level: 2, text: "1.1 小节" },
        { level: 4, text: "1.1.1 更深" },
    ]);
});

test("演化史：解析标题兼容 CRLF 与行尾井号", () => {
    const heads = parseHeadings("## 小节 ##\r\n# 章\r\n");
    assert.deepEqual(heads, [
        { level: 2, text: "小节" },
        { level: 1, text: "章" },
    ]);
});

test("演化史：增删改名升降级各归其类，位置变动不当成变化", () => {
    const prev = [
        { level: 1, text: "第一章 起因" },
        { level: 2, text: "场景" },
        { level: 2, text: "人物" },
        { level: 2, text: "结尾" },
    ];
    const next = [
        { level: 1, text: "第一章 起因" },
        { level: 2, text: "结尾" },
        { level: 2, text: "场景与气氛" },
        { level: 1, text: "人物" },
        { level: 2, text: "附录" },
    ];
    const changes = diffHeadings(prev, next);
    const c = countChanges(changes);
    assert.equal(c.added, 1, JSON.stringify(changes));
    assert.equal(c.removed, 0, JSON.stringify(changes));
    assert.equal(c.renamed, 1, JSON.stringify(changes));
    assert.equal(c.leveled, 1, JSON.stringify(changes));

    const rename = changes.find((x) => x.type === "rename")!;
    assert.equal(rename.text, "场景");
    assert.equal(rename.to, "场景与气氛");

    const level = changes.find((x) => x.type === "level")!;
    assert.equal(level.text, "人物");
    assert.equal(level.fromLevel, 2);
    assert.equal(level.toLevel, 1);
    assert.equal(changes.some((x) => x.text === "结尾"), false);
});

test("演化史：不相干的删一加一不硬凑成改名", () => {
    const prev = [
        { level: 2, text: "参考文献" },
        { level: 2, text: "附录甲" },
    ];
    const next = [
        { level: 2, text: "致谢" },
        { level: 2, text: "附录乙" },
    ];
    const changes = diffHeadings(prev, next);
    const c = countChanges(changes);
    assert.equal(c.renamed, 1, JSON.stringify(changes));
    assert.equal(c.added, 1, JSON.stringify(changes));
    assert.equal(c.removed, 1, JSON.stringify(changes));
});

test("演化史：相似度归一化掉标点与空白", () => {
    assert.equal(titleSimilarity("1.1 场景、人物", "1.1场景人物"), 1);
    assert.ok(titleSimilarity("参考文献", "致谢") < 0.6);
});

test("演化史：结构完全一致时零变化", () => {
    const heads = [
        { level: 1, text: "一" },
        { level: 2, text: "1.1" },
    ];
    assert.deepEqual(diffHeadings(heads, heads), []);
});

test("演化史：首帧 diff 为 null，其后按时间正序对比", () => {
    const points = buildEvolution([
        { ts: 2000, label: "后", markdown: "# 一\n## 1.1\n## 1.2" },
        { ts: 1000, label: "前", markdown: "# 一\n## 1.1" },
    ]);
    assert.equal(points.length, 2);
    assert.equal(points[0].label, "前");
    assert.equal(points[0].changes, null);
    assert.equal(points[1].changes!.length, 1);
    assert.equal(points[1].changes![0].type, "add");
});

test("演化史：报告含逐帧小结与总账，且不含正文", () => {
    const points = buildEvolution([
        { ts: 1000, label: "前", markdown: "# 甲\n正文第一段\n## 小节" },
        { ts: 2000, label: "后", markdown: "# 甲\n正文第一段\n## 小节\n### 新小节" },
    ]);
    const report = formatEvolutionReport("测试篇", points);
    assert.match(report, /大纲演化史：测试篇/);
    assert.match(report, /起点（2 章）/);
    assert.match(report, /新增：新小节/);
    assert.match(report, /总账/);
    assert.equal(report.includes("正文第一段"), false);
});

test("演化史：变动文案可读", () => {
    assert.equal(changeLabel({ type: "add", text: "附录", toLevel: 2 }), "新增：附录（H2）");
    assert.equal(changeLabel({ type: "remove", text: "旧节" }), "删除：旧节");
    assert.equal(changeLabel({ type: "rename", text: "甲", to: "乙" }), "改名：甲 → 乙");
    assert.equal(changeLabel({ type: "level", text: "丙", fromLevel: 3, toLevel: 2 }), "升降级：丙（H3 → H2）");
    assert.match(formatTs(Date.now()), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("演化史：备份路径时间戳按 UTC 还原（支持无 T 与带 T 两种历史格式）", () => {
    assert.equal(
        tsOfBackup(".hdd-backups/note.md.hdd-bak-20260102085412300"),
        Date.UTC(2026, 0, 2, 8, 54, 12, 300),
    );
    assert.equal(
        tsOfBackup(".hdd-backups/note.md.hdd-bak-20261205T142233123"),
        Date.UTC(2026, 11, 5, 14, 22, 33, 123),
    );
    assert.equal(tsOfBackup("note.md"), 0);
});
