/**
 * 设置迁移框架护栏（3.0 序 4，2026-11-17）。
 *
 * 这里锁的是**行为契约**，不是实现细节。四条最要紧的：
 * 1. 坏 data.json 不许让插件加载失败（迁移失败只记录 + 停在失败点）；
 * 2. 数据比代码新时一个迁移都不许跑（用户装回旧版插件不能改坏新版数据）；
 * 3. 幂等：同一份数据第二次跑必须 0 迁移、不写盘；
 * 4. `schemaVersion` 是数据文件元信息，**不许进设置项**（3.0 验收口径：115 项不增加）。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
    CURRENT_SETTINGS_SCHEMA,
    SCHEMA_VERSION_KEY,
    SETTINGS_MIGRATIONS,
    readSchemaVersion,
    runSettingsMigrations,
    type SettingsMigration,
} from "../settings-migrations";

// 打包产物在 src/tests/.build/tests.mjs，向上两级就是 src/
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string): string =>
    fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r\n/g, "\n");

// ───────────────── 版本号读取 ─────────────────

test("readSchemaVersion：缺失/坏值一律当 0，数字与数字字符串都认", () => {
    assert.equal(readSchemaVersion(undefined), 0);
    assert.equal(readSchemaVersion(null), 0);
    assert.equal(readSchemaVersion(""), 0);
    assert.equal(readSchemaVersion("abc"), 0);
    assert.equal(readSchemaVersion(-3), 0);
    assert.equal(readSchemaVersion(NaN), 0);
    assert.equal(readSchemaVersion(Infinity), 0, "Infinity 不能当版本号，否则永远判降级");
    assert.equal(readSchemaVersion(true), 0, "布尔不是版本号（Number(true) 会得到 1，必须拦住）");
    assert.equal(readSchemaVersion(3), 3);
    assert.equal(readSchemaVersion(3.7), 3, "小数向下取整，不四舍五入（3.7 已经跑过 v3）");
    assert.equal(readSchemaVersion(" 4 "), 4, "data.json 被手改成字符串也应能读");
});

// ───────────────── 正常路径 ─────────────────

test("空/坏数据：不抛错，从 v0 跑到当前版本并要求写盘", () => {
    for (const raw of [undefined, null, "字符串", 42, [], {}]) {
        const r = runSettingsMigrations(raw);
        assert.equal(r.from, 0);
        assert.equal(r.to, CURRENT_SETTINGS_SCHEMA);
        assert.equal(r.error, null);
        assert.ok(r.applied.length >= 1, "至少应跑完第 1 版迁移");
        assert.equal(r.needsWrite, true);
        assert.equal(r.data[SCHEMA_VERSION_KEY], CURRENT_SETTINGS_SCHEMA);
    }
});

test("已是当前版本：0 迁移、不写盘、一个字都不动", () => {
    const raw = {
        schemaVersion: CURRENT_SETTINGS_SCHEMA,
        minTitleLength: 7,
        ignoredTitles: ["手动加的"],
    };
    const r = runSettingsMigrations(raw);
    assert.equal(r.from, CURRENT_SETTINGS_SCHEMA);
    assert.equal(r.to, CURRENT_SETTINGS_SCHEMA);
    assert.deepEqual(r.applied, []);
    assert.equal(r.needsWrite, false, "版本没前进就不该写盘，否则每次启动都写一遍 data.json");
    assert.deepEqual(r.data, raw);
});

test("幂等：同一份数据跑两次，第二次 0 迁移且结果完全相同", () => {
    const raw = { sectionScoreDisplay: "always", ignoredTitles: ["摘要", "  "] };
    const first = runSettingsMigrations(raw);
    const second = runSettingsMigrations(first.data);
    assert.ok(first.applied.length >= 1);
    assert.deepEqual(second.applied, []);
    assert.equal(second.needsWrite, false);
    assert.deepEqual(second.data, first.data, "第二次不许再动任何键（含 ignoredAt 时间戳）");
});

test("入参不被修改（纯函数）：调用方手里的原对象保持原样", () => {
    const raw: Record<string, unknown> = { sectionScoreDisplay: "hover" };
    runSettingsMigrations(raw);
    assert.deepEqual(raw, { sectionScoreDisplay: "hover" });
});

// ───────────────── v1 迁移内容 ─────────────────

test("v1：章节评分三档 → 编辑器开关，旧键必须被删掉", () => {
    const always = runSettingsMigrations({ sectionScoreDisplay: "always" });
    assert.equal(always.data.sectionScoreInline, true);
    assert.equal("sectionScoreDisplay" in always.data, false, "旧键留着会让「是否迁移过」不可判断");

    const hover = runSettingsMigrations({ sectionScoreDisplay: "hover" });
    assert.equal(hover.data.sectionScoreInline, false);
    const hidden = runSettingsMigrations({ sectionScoreDisplay: "hidden" });
    assert.equal(hidden.data.sectionScoreInline, false);
});

test("v1：两键并存时以新版键为准（比旧代码收紧的一处）", () => {
    // 旧代码会无条件用 legacy 覆盖；这里改成新版键优先，并在 issue 里记了原因
    const r = runSettingsMigrations({ sectionScoreDisplay: "always", sectionScoreInline: false });
    assert.equal(r.data.sectionScoreInline, false);
    assert.equal("sectionScoreDisplay" in r.data, false);
});

test("v1：ignoredTitles → ignoredHeadings（全局作用域 + 时间戳）", () => {
    const r = runSettingsMigrations({ ignoredTitles: ["摘要", "", "   ", "方法"] });
    const headings = r.data.ignoredHeadings as Array<Record<string, unknown>>;
    assert.equal(headings.length, 2, "空串/纯空白要滤掉，否则会往忽略集里塞一条永远匹配不到的空标题");
    assert.deepEqual(
        headings.map((h) => h.target),
        ["摘要", "方法"]
    );
    for (const h of headings) {
        assert.equal(h.scope, "global");
        assert.equal(h.filePath, "");
        assert.equal(h.coreTitle, h.target);
        assert.equal(typeof h.ignoredAt, "number");
    }
});

test("v1：已有 ignoredHeadings 时不覆盖（用户后来加的结构化忽略必须保住）", () => {
    const existing = [{ target: "摘要", original: "摘要", coreTitle: "摘要", filePath: "a.md", scope: "file", ignoredAt: 1 }];
    const r = runSettingsMigrations({ ignoredTitles: ["旧的"], ignoredHeadings: existing });
    assert.deepEqual(r.data.ignoredHeadings, existing);
});

test("未知键原样保留：迁移不许当'清理器'把用户手改的键吞掉", () => {
    const r = runSettingsMigrations({ myOwnKey: { a: 1 }, otherThing: [1, 2, 3] });
    assert.deepEqual(r.data.myOwnKey, { a: 1 });
    assert.deepEqual(r.data.otherThing, [1, 2, 3]);
});

// ───────────────── 降级 / 失败 ─────────────────

test("降级保护：数据版本高于代码时一个迁移都不跑、版本号不降", () => {
    const raw = { schemaVersion: 99, sectionScoreDisplay: "always" };
    const r = runSettingsMigrations(raw);
    assert.equal(r.downgraded, true);
    assert.deepEqual(r.applied, []);
    assert.equal(r.to, 99);
    assert.equal(r.needsWrite, false);
    assert.deepEqual(r.data, raw, "旧版插件绝不能把新版数据改坏（含把版本号降成 1）");
});

test("迁移抛错：停在失败点之前，版本号只记到已成功的那一步", () => {
    const migrations: SettingsMigration[] = [
        { to: 1, title: "ok-1", run: (d) => void (d.a = 1) },
        {
            to: 2,
            title: "boom",
            run: () => {
                throw new Error("磁盘炸了");
            },
        },
        { to: 3, title: "ok-3", run: (d) => void (d.c = 3) },
    ];
    const r = runSettingsMigrations({}, migrations, 3);
    assert.equal(r.error?.title, "boom");
    assert.equal(r.error?.message, "磁盘炸了");
    assert.deepEqual(r.applied, ["ok-1"], "失败点之后的迁移不许继续跑");
    assert.equal(r.to, 1, "版本停在 1，下次启动从 2 重试（已成功的 1 不会重跑）");
    assert.equal(r.data[SCHEMA_VERSION_KEY], 1);
    assert.equal(r.needsWrite, true, "已成功的部分要落盘，否则下次又从头跑");
    assert.equal(r.data.a, 1);
    assert.equal("c" in r.data, false);
});

test("版本号只前进：已跑过的迁移不会再跑一遍（有副作用的迁移尤其要紧）", () => {
    const calls: number[] = [];
    const migrations: SettingsMigration[] = [
        { to: 1, title: "m1", run: () => calls.push(1) },
        { to: 2, title: "m2", run: () => calls.push(2) },
        { to: 3, title: "m3", run: () => calls.push(3) },
    ];
    const r = runSettingsMigrations({ schemaVersion: 2 }, migrations, 3);
    assert.deepEqual(calls, [3]);
    assert.equal(r.to, 3);
    assert.equal(r.needsWrite, true);
});

// ───────────────── 清单自洽 ─────────────────

test("迁移清单自洽：to 严格递增且从 1 连续到 CURRENT（删掉旧迁移会拦在这里）", () => {
    const tos = SETTINGS_MIGRATIONS.map((m) => m.to);
    assert.deepEqual(
        tos,
        [...tos].sort((a, b) => a - b),
        "清单必须按 to 升序写，顺序错了会让迁移跑在错误的结构上"
    );
    assert.deepEqual(
        tos,
        Array.from({ length: tos.length }, (_, i) => i + 1),
        "to 必须从 1 连续递增：删掉已发布的迁移 = 把老用户永久留在旧结构上"
    );
    assert.equal(CURRENT_SETTINGS_SCHEMA, tos[tos.length - 1], "CURRENT 必须等于最后一条迁移的 to");
    for (const m of SETTINGS_MIGRATIONS) {
        assert.ok(m.title.trim().length > 0, `v${m.to} 缺少说明`);
    }
});

// ───────────────── 接线契约（源码断言） ─────────────────

test("loadSettings 走框架：历史迁移不再手写 if，且版本号落盘", () => {
    const src = read("main.ts");
    assert.ok(src.includes("runSettingsMigrations(cleanData)"), "loadSettings 必须调用迁移框架");
    assert.ok(src.includes("this.settingsDataVersion = migrated.to"), "必须记住本库的数据版本");
    assert.ok(src.includes("settingsPlain.schemaVersion"), "saveSettings 落盘要带版本号");
    // 老的两段手写迁移必须搬走，否则两套逻辑会各说各话
    assert.ok(!src.includes("legacyScoreDisplay"), "sectionScoreDisplay 的手写迁移应已搬进框架");
    assert.ok(!src.includes("// 迁移旧版 ignoredTitles"), "ignoredTitles 的手写迁移应已搬进框架");
});

test("schemaVersion 不是设置项：DEFAULT_SETTINGS 里不许出现它", () => {
    const src = read("settings.ts");
    const start = src.indexOf("export const DEFAULT_SETTINGS");
    assert.ok(start >= 0, "找不到 DEFAULT_SETTINGS");
    const block = src.slice(start, src.indexOf("\n};", start));
    assert.ok(!block.includes("schemaVersion"), "版本号进了默认设置会让设置项 +1，且飘进设置面板");
});
