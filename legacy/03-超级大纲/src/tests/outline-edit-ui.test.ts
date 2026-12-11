/**
 * 编辑模式 UI 接线的源码契约护栏（3.0 序 6，2026-11-17）。
 * 视图 DOM 无桩可渲染，故用源码断言锁住关键安全链路，回归会立刻报：
 * - 写回必须走写锁 + vault.process（不许直接 vault.modify 裸写）；
 * - 必须有逐标题复核，且调用纯逻辑 plan* 函数（不许在视图里另算一套）；
 * - 编辑开关只在非总览模式的卡头，四个操作都接到 applyStructureEdit；
 * - 没新增视图类型（不破坏"结构手术台不新增第 11 视图"的约束）。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// 打包产物在 src/tests/.build/tests.mjs，向上两级就是 src/
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = readFileSync(join(SRC, "folder-outline-view.ts"), "utf8").replace(/\r\n/g, "\n");

test("结构手术台 UI：写回走写锁 + vault.process，无裸 vault.modify", () => {
    assert.match(src, /withFileWriteLock\(file\.path/);
    assert.match(src, /this\.app\.vault\.process\(file/);
    assert.ok(!/this\.app\.vault\.modify\(/.test(src), "结构编辑不得绕过写锁直接 modify");
});

test("结构手术台 UI：写回前有逐标题复核（层级/文本/行号），并调用纯逻辑 plan 函数", () => {
    assert.match(src, /liveHeadings\.length !== outlineHeadings\.length/);
    assert.match(src, /lh\.position\.start\.line !== oh\.startLine/);
    assert.match(src, /planMoveSection\(lines, fresh, index, -1\)/);
    assert.match(src, /planMoveSection\(lines, fresh, index, 1\)/);
    assert.match(src, /planAdjustSectionLevel\(lines, fresh, index, -1\)/);
    assert.match(src, /planAdjustSectionLevel\(lines, fresh, index, 1\)/);
});

test("结构手术台 UI：四种操作区分 done/boundary/stale，不误报成功", () => {
    assert.match(src, /outcome === "stale"/);
    assert.match(src, /outcome === "done"/);
    assert.match(src, /已取消本次结构编辑/);
    assert.match(src, /无法继续\$\{verb\}/);
});

test("结构手术台 UI：编辑开关在非总览模式的卡头，条目四按钮接 applyStructureEdit", () => {
    assert.match(src, /if \(!this\.overview\)[\s\S]*?fov-edit-toggle/);
    assert.match(src, /editable: boolean = false/);
    const ops = ["up", "down", "promote", "demote"];
    for (const op of ops) {
        assert.match(src, new RegExp(`"${op}"`), `缺少操作 ${op}`);
    }
    assert.match(src, /void this\.applyStructureEdit\(file, headings, i, op\)/);
    // 编辑态禁止跳转点击（按钮 stopPropagation），避免点按钮却跳走
    assert.match(src, /e\.stopPropagation\(\); \/\/ 别触发条目的「跳转」/);
});

test("结构手术台 UI：不新增视图类型，viewType 仍是 folder-outline-view", () => {
    assert.match(src, /FOLDER_OUTLINE_VIEW_TYPE = "folder-outline-view"/);
    assert.ok(!/registerView\(/.test(src), "视图注册仍在 main.ts，本文件不得自行注册新视图");
});
