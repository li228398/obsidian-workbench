import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    escapeHeadingAnchorForWikilink,
    unescapeHeadingAnchorFromWikilink,
} from "../link-escape";
import { serializeBackup, parseBackupMarkdown } from "../backup-md";

test("link-escape：竖线转成 \\|，且可逆", () => {
    assert.equal(escapeHeadingAnchorForWikilink("刘红芹 | 城市层级"), "刘红芹 \\| 城市层级");
    assert.equal(unescapeHeadingAnchorFromWikilink("刘红芹 \\| 城市层级"), "刘红芹 | 城市层级");
    assert.equal(escapeHeadingAnchorForWikilink("没有竖线"), "没有竖线");
});

test("link-escape：解析兼容历史全角 ｜ 备份", () => {
    assert.equal(unescapeHeadingAnchorFromWikilink("刘红芹 ｜ 城市层级"), "刘红芹 | 城市层级");
});

test("backup-md：标题含竖线时序列化→解析可还原", () => {
    const md = serializeBackup([
        { filePath: "书/某书", heading: "刘红芹 | 城市层级", groupPath: ["在读"] },
        { filePath: "书/另一本", heading: "", groupPath: [] },
    ]);
    // 备份里必须是字面竖线写法，不能出现全角 ｜
    assert.ok(md.includes("\\|"), "应写成 \\|");
    assert.ok(!md.includes("｜"), "不应再用全角 ｜");
    const back = parseBackupMarkdown(md);
    assert.equal(back.length, 2);
    // 顶层条目先输出，按 filePath 取，避免依赖顺序
    const piped = back.find((e) => e.filePath === "书/某书");
    const plain = back.find((e) => e.filePath === "书/另一本");
    assert.ok(piped && plain, "两条都应解析出来");
    assert.equal(piped.heading, "刘红芹 | 城市层级");
    assert.deepEqual(piped.groupPath, ["在读"]);
    assert.equal(plain.heading, "");
});
