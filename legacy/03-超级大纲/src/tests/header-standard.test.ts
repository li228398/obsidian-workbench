/**
 * 头部标准化闸（棘轮）
 * ================================
 * 背景（2026-12-09 批36）：用户发现「大纲看板和体检中心的头部一模一样，任务视图却是老样子」。
 * 实测根因和直觉相反 —— 漂亮的那两个是**手拼的**，通用件 `buildHeaderCard` 反而是旧版式；
 * 而且有人把 46px 图标块往右侧栏视图上也盖了一层（`.so-headcard .hd-hcard-icon`）。
 *
 * 定下的口径（唯一判据，不看心情）：
 *   · `view-catalog.ts` 里 `side: "main"` 的主视图 → 头部必须 `layout: "hero"`；
 *   · `side: "right"` 的侧栏视图 → 不许用 hero（窄栏放不下 44px 图标块）；
 *   · 任何视图都不许再手拼头部（`hdd-board-head` / `hdd-hc-head` 这类族名，0 处）。
 *
 * 这条闸的意义：头部是「每个视图都有一份」的位置，最容易被各写一套；
 * 人眼看三个视图觉得像，不等于第四个视图会跟着变 —— 得让机器盯着。
 *
 * ⚠️ 判 hero 只能看 `buildHeaderCard(...)` 那一段调用，不能整文件里搜 `layout: "hero"`：
 *    `statStrip({ layout: "hero" })` 是另一位大图标档，重复浏览器视图真有这个。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

const srcDir = path.resolve(process.cwd(), "src");

/** 取 buildHeaderCard( 之后的一小段调用体（够装下 spec 字面量） */
function headerCall(text: string): string {
    const i = text.indexOf("buildHeaderCard(");
    if (i < 0) return "";
    return text.slice(i, i + 1200);
}

/** 从 view-catalog.ts 里读出 (常量名, side)，再把常量名解析成「哪个文件导出的」 */
function catalog(): Array<{ constName: string; side: "main" | "right"; file: string }> {
    const catalogText = fs.readFileSync(path.join(srcDir, "view-catalog.ts"), "utf8");
    const entries: Array<{ constName: string; side: "main" | "right" }> = [];
    for (const line of catalogText.split(/\r?\n/)) {
        const m = /type:\s*([A-Z_0-9]+)\s*,.*?side:\s*"(main|right)"/.exec(line);
        if (m) entries.push({ constName: m[1], side: m[2] as "main" | "right" });
    }

    const files = fs
        .readdirSync(srcDir)
        .filter((f: string) => f.endsWith(".ts"))
        .map((f: string) => ({ name: f, text: fs.readFileSync(path.join(srcDir, f), "utf8") }));

    return entries.map((e) => {
        const owner = files.find((t) => new RegExp(`export\\s+const\\s+${e.constName}\\b`).test(t.text));
        return { ...e, file: owner ? owner.name : "" };
    });
}

test("头部：主视图（side=main）必须走 buildHeaderCard 的 hero 档", () => {
    const rows = catalog();
    assert.ok(rows.length >= 10, `view-catalog 只解析到 ${rows.length} 个视图，解析器失效了`);
    const bad: string[] = [];
    for (const row of rows) {
        if (row.side !== "main") continue;
        assert.ok(row.file, `${row.constName} 找不到导出它的视图文件`);
        const text = fs.readFileSync(path.join(srcDir, row.file), "utf8");
        if (!/layout:\s*"hero"/.test(headerCall(text))) bad.push(`${row.file}（${row.constName}）`);
    }
    assert.deepEqual(
        bad,
        [],
        `这些主视图的头部没走 layout: "hero"（会和大纲看板 / 体检中心长得不一样）：${bad.join("、")}`
    );
});

test("头部：侧栏视图（side=right）不许用 hero 档", () => {
    const rows = catalog();
    const bad: string[] = [];
    for (const row of rows) {
        if (row.side !== "right" || !row.file) continue;
        const text = fs.readFileSync(path.join(srcDir, row.file), "utf8");
        if (/layout:\s*"hero"/.test(headerCall(text))) bad.push(`${row.file}（${row.constName}）`);
    }
    assert.deepEqual(
        bad,
        [],
        `右侧栏窄，扛不住 44px 图标块 + 两行标题；这些视图请用默认单行档：${bad.join("、")}`
    );
});

test("头部：视图不许手拼头部族名（一律走 buildHeaderCard）", () => {
    const banned = ["hdd-board-head", "hdd-hc-head", "hdd-hc-head-top", "hdd-board-mark", "hdd-hc-mark"];
    const files = fs.readdirSync(srcDir).filter((f: string) => f.endsWith(".ts"));
    const bad: string[] = [];
    for (const f of files) {
        const text = fs.readFileSync(path.join(srcDir, f), "utf8");
        // 注释里提到旧族名（说明为什么改）不算手拼：先剥掉 // 与 /* */ 再数
        const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        for (const b of banned) {
            if (new RegExp(`cls:\\s*"${b}`).test(code)) bad.push(`${f} → ${b}`);
        }
    }
    assert.deepEqual(bad, [], `视图又手拼头部了，请改调 buildHeaderCard（layout 按 view-catalog 的 side 选）：${bad.join("、")}`);
});
