/**
 * 撤销栈接线护栏（3.0 序 7，2026-11-17）。
 * 视图/命令依赖 Obsidian 运行时，这里用源码断言锁住"接线有没有接上"：
 * - 栈实例挂在主插件上，忽略操作入栈且复用已有的 unignore（不重造写逻辑）；
 * - 撤销通知是"替换原成功通知"而非新增一条（承接通知收敛）；
 * - 按钮用 undoById 精确撤销（防期间新操作顶掉），统一命令走 undoLast；
 * - 新命令在两处导航都登记（verify:nav 的纪律）。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string): string =>
    readFileSync(join(SRC, f), "utf8").replace(/\r\n/g, "\n");
const main = () => read("main.ts");
const commands = () => read("commands.ts");

test("撤销栈接线：实例挂在主插件上，import 了 UndoStack", () => {
    const src = main();
    assert.match(src, /import \{ UndoStack, type UndoKind \} from "\.\/undo-stack"/);
    assert.match(src, /readonly undoStack = new UndoStack\(\)/);
});

test("撤销栈接线：忽略成功后入栈，撤销复用已有 unignoreHeading（不重写元数据逻辑）", () => {
    const src = main();
    const block = src.slice(src.indexOf("async ignoreHeading"), src.indexOf("async unignoreHeading"));
    assert.match(block, /this\.noticeWithUndo\(/);
    assert.match(block, /"ignore"/);
    assert.match(block, /void this\.unignoreHeading\(coreTitle\)/);
});

test("撤销栈接线：收藏只接「加收藏」方向，撤销=删掉刚加的节点", () => {
    const src = main();
    const idx = src.indexOf("const addedId = res.bookmark.id");
    assert.ok(idx >= 0, "加收藏成功后应把节点 id 交给撤销栈");
    const block = src.slice(idx, idx + 400);
    assert.match(block, /"bookmark"/);
    assert.match(block, /this\.bookmarkStore\.removeNode\(addedId\)/);
    // 取消收藏分支不得入栈（再收藏一次即可恢复，避免重复入口）
    const cancelBlock = src.slice(src.indexOf("// 已收藏 → 取消"), src.indexOf("if (headingInfo.level >"));
    assert.ok(!cancelBlock.includes("noticeWithUndo"), "取消收藏不入栈");
});

test("撤销栈接线：成功通知带撤销按钮，且忽略原位不再重复弹裸通知", () => {
    const src = main();
    const block = src.slice(src.indexOf("private noticeWithUndo"), src.indexOf("async ignoreHeading"));
    assert.match(block, /undoStack\.push\(\{ kind, label, run \}\)/);
    assert.match(block, /undoById\(entry\.id\)/);
    assert.match(block, /hdd-undo-notice/);
    assert.match(block, /hdd-undo-btn/);
    // 成功路径只有一条带按钮的通知；块里第二条 new Notice 是"点撤销失败"时的错误提示，
    // 只有用户真的点了撤销且失败才出现，不属于"额外成功通知"。
    const ignoreBlock = src.slice(src.indexOf("async ignoreHeading"), src.indexOf("async unignoreHeading"));
    const bareSuccess = /new Notice\(`已忽略标题/.test(ignoreBlock);
    assert.ok(!bareSuccess, "忽略成功通知必须走 noticeWithUndo，不得保留旧的裸 Notice");
});

test("撤销栈接线：统一命令走 undoLast，带 Mod+Shift+Z 默认热键", () => {
    const src = commands();
    const idx = src.indexOf('id: "undo-last-action"');
    assert.ok(idx >= 0, "缺少 undo-last-action 命令");
    const block = src.slice(idx, src.indexOf("reg(plugin,", idx + 10));
    assert.match(block, /plugin\.undoStack\.undoLast\(\)/);
    assert.match(block, /hotkeys: \[[\s\S]*"Mod"[\s\S]*"Shift"[\s\S]*"Z"/);
});

test("撤销栈接线：新命令在 guide-modal 与 launcher-menu 两处都登记", () => {
    const guide = read("guide-modal.ts");
    const launcher = read("launcher-menu.ts");
    assert.match(guide, /commandId: "undo-last-action"/);
    assert.equal((launcher.match(/"undo-last-action"/g) || []).length, 2, "launcher 两张表都要有");
});

test("撤销栈接线边界：合并/替换保留各自专属撤销入口，不硬塞统一栈", () => {
    // 合并有 undo-last-merge（mtime 校验 + 二次确认 + 备份恢复，护栏最全），
    // 跨文件替换有 modal 内 undo。把它们塞进统一栈会出现"两个撤销入口不同步"且
    // 统一栈缺 mtime 校验，更危险。这里锁住合并命令仍在、文档内替换未被半成品接入。
    const commands = read("commands.ts");
    assert.match(commands, /id: "undo-last-merge"/);
    const docReplace = read("doc-replace-modal.ts");
    assert.ok(!/undoStack|noticeWithUndo/.test(docReplace), "文档内替换不接半成品撤销");
});
