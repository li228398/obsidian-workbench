/** 使用频次（大纲 3.0 批 0）：schema / 裁剪 / 排行 / 未点补集 的回归护栏 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    USAGE_LOG_VERSION,
    emptyUsageLog,
    makeKey,
    normalizeEntry,
    normalizeUsageLog,
    pruneUsageLog,
    rankUsage,
    unusedEntries,
    type UsageLog,
} from "../usage-log";

const DAY = 86400000;
const NOW = Date.parse("2026-11-16T12:00:00.000Z");
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

test("makeKey 统一前缀，空白 id 产出空尾键", () => {
    assert.equal(makeKey("view", "task-view"), "view:task-view");
    assert.equal(makeKey("cmd", "  rebuild  "), "cmd:rebuild");
    assert.equal(makeKey("cmd", "   "), "cmd:");
});

test("脏条目一律丢弃：kind 非法 / 前缀与 kind 不符 / 时间不可解析 / 非对象", () => {
    const raw = {
        entries: [
            { key: "view:ok", kind: "view", at: iso(1) },
            { key: "view:bad-kind", kind: "menu", at: iso(1) },
            { key: "cmd:prefix-mismatch", kind: "view", at: iso(1) },
            { key: "cmd:", kind: "cmd", at: iso(1) },
            { key: "cmd:bad-time", kind: "cmd", at: "not-a-date" },
            { key: "cmd:no-time", kind: "cmd" },
            null,
            "string",
            42,
        ],
    };
    const log = normalizeUsageLog(raw);
    assert.equal(log.version, USAGE_LOG_VERSION);
    assert.deepEqual(log.entries.map((e) => e.key), ["view:ok"]);
});

test("完全相同的 key+at 去重，但同 key 不同时间保留", () => {
    const at = iso(1);
    const log = normalizeUsageLog({
        entries: [
            { key: "cmd:a", kind: "cmd", at },
            { key: "cmd:a", kind: "cmd", at },
            { key: "cmd:a", kind: "cmd", at: iso(2) },
        ],
    });
    assert.equal(log.entries.length, 2);
});

test("空/损坏的原始数据回落到空日志，不抛错", () => {
    assert.deepEqual(normalizeUsageLog(null), emptyUsageLog());
    assert.deepEqual(normalizeUsageLog({}), emptyUsageLog());
    assert.deepEqual(normalizeUsageLog({ entries: "not-array" }), emptyUsageLog());
});

test("裁剪：超过 12 周（按月分桶）的条目被丢掉，未来时间戳也丢", () => {
    const log: UsageLog = {
        version: USAGE_LOG_VERSION,
        entries: [
            { key: "view:recent", kind: "view", at: iso(1) },
            { key: "view:edge", kind: "view", at: iso(80) },
            { key: "view:ancient", kind: "view", at: iso(200) },
            { key: "view:future", kind: "view", at: new Date(NOW + 3 * DAY).toISOString() },
        ],
    };
    const pruned = pruneUsageLog(log, NOW);
    const keys = pruned.entries.map((e) => e.key);
    assert.ok(keys.includes("view:recent"));
    assert.ok(keys.includes("view:edge"));
    assert.ok(!keys.includes("view:ancient"));
    assert.ok(!keys.includes("view:future"));
});

test("排行只统计近 4 周，按次数降序", () => {
    const log: UsageLog = {
        version: USAGE_LOG_VERSION,
        entries: [
            { key: "cmd:a", kind: "cmd", at: iso(1) },
            { key: "cmd:a", kind: "cmd", at: iso(2) },
            { key: "cmd:a", kind: "cmd", at: iso(3) },
            { key: "view:b", kind: "view", at: iso(1) },
            { key: "view:b", kind: "view", at: iso(5) },
            { key: "cmd:old", kind: "cmd", at: iso(40) },
        ],
    };
    const rank = rankUsage(log, 4, NOW);
    assert.deepEqual(rank.map((r) => r.key), ["cmd:a", "view:b"]);
    assert.equal(rank[0].count, 3);
    assert.equal(rank[1].count, 2);
    assert.equal(rank[0].kind, "cmd");
});

test("排行次数相同时，最近用过的排前面；再相同按 key 稳定排序", () => {
    const log: UsageLog = {
        version: USAGE_LOG_VERSION,
        entries: [
            { key: "cmd:newer", kind: "cmd", at: iso(1) },
            { key: "cmd:older", kind: "cmd", at: iso(3) },
            { key: "cmd:zzz", kind: "cmd", at: iso(2) },
            { key: "cmd:aaa", kind: "cmd", at: iso(2) },
        ],
    };
    const keys = rankUsage(log, 4, NOW).map((r) => r.key);
    assert.deepEqual(keys, ["cmd:newer", "cmd:aaa", "cmd:zzz", "cmd:older"]);
});

test("limit 生效，默认最多 10 条", () => {
    const entries = Array.from({ length: 15 }, (_, i) => ({
        key: `cmd:c${i}`,
        kind: "cmd" as const,
        at: iso(1),
    }));
    const log: UsageLog = { version: USAGE_LOG_VERSION, entries };
    assert.equal(rankUsage(log, 4, NOW).length, 10);
    assert.equal(rankUsage(log, 4, NOW, 3).length, 3);
});

test("从未点过的入口：按全量目录键取补集，并去重", () => {
    const log: UsageLog = {
        version: USAGE_LOG_VERSION,
        entries: [{ key: "cmd:a", kind: "cmd", at: iso(1) }],
    };
    const all = ["cmd:a", "cmd:b", "", "cmd:c", "cmd:b"];
    assert.deepEqual(unusedEntries(log, all), ["cmd:b", "cmd:c"]);
});
