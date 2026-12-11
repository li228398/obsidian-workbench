/**
 * 撤销栈护栏（3.0 序 7，2026-11-17）。
 * 撤销一旦做错就是丢用户数据，故把最关键的四条钉死：
 * 成功才出栈 / 失败保留可重试 / 精确 id 撤销不被新操作顶掉 / 有界裁剪。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { UndoStack, type UndoKind } from "../undo-stack";

const entry = (kind: UndoKind, label: string, run: () => boolean | Promise<boolean> = () => true) => ({
    kind, label, run,
});

test("撤销栈：空栈返回 empty，不抛错", async () => {
    const s = new UndoStack();
    assert.equal(s.size, 0);
    assert.equal(s.peek(), null);
    const r = await s.undoLast();
    assert.deepEqual({ ok: r.ok, reason: r.reason }, { ok: false, reason: "empty" });
});

test("撤销栈：push 后栈顶是最近一条，list 从旧到新", () => {
    const s = new UndoStack();
    s.push(entry("merge", "合并A"));
    s.push(entry("ignore", "忽略B"));
    assert.equal(s.peek()!.label, "忽略B");
    assert.deepEqual(s.list().map((e) => e.label), ["合并A", "忽略B"]);
});

test("撤销栈：成功才出栈，label / kind / at 都带回", async () => {
    const s = new UndoStack();
    s.push(entry("bookmark", "收藏《X》", () => true));
    const before = s.peek()!;
    const r = await s.undoLast();
    assert.equal(r.ok, true);
    assert.equal(r.reason, "done");
    assert.equal(r.entry!.label, "收藏《X》");
    assert.equal(r.entry!.kind, "bookmark");
    assert.ok(typeof r.entry!.at === "number");
    assert.equal(s.size, 0);
    assert.equal(before.id, r.entry!.id);
});

test("撤销栈：run 返回 false 保留在栈里，可重试", async () => {
    const s = new UndoStack();
    let calls = 0;
    s.push(entry("replace", "替换C", () => { calls++; return calls >= 2; }));
    const r1 = await s.undoLast();
    assert.deepEqual({ ok: r1.ok, reason: r1.reason }, { ok: false, reason: "failed" });
    assert.equal(s.size, 1, "失败不能出栈，否则用户没有重试机会");
    const r2 = await s.undoLast();
    assert.equal(r2.ok, true);
    assert.equal(calls, 2);
    assert.equal(s.size, 0);
});

test("撤销栈：run 抛异常按失败处理，异常不外抛", async () => {
    const s = new UndoStack();
    s.push(entry("merge", "会抛错的撤销", () => { throw new Error("boom"); }));
    const r = await s.undoLast();
    assert.equal(r.ok, false);
    assert.equal(r.reason, "failed");
    assert.equal(s.size, 1);
});

test("撤销栈：undoKind 只撤指定类型里最近的一条", async () => {
    const s = new UndoStack();
    const undone: string[] = [];
    s.push(entry("ignore", "忽略A", () => { undone.push("A"); return true; }));
    s.push(entry("merge", "合并B", () => { undone.push("B"); return true; }));
    s.push(entry("ignore", "忽略C", () => { undone.push("C"); return true; }));
    const r = await s.undoKind("ignore");
    assert.equal(r.ok, true);
    assert.equal(r.entry!.label, "忽略C");
    assert.deepEqual(undone, ["C"]);
    assert.deepEqual(s.list().map((e) => e.label), ["忽略A", "合并B"]);
});

test("撤销栈：undoById 精确撤销，不被期间新 push 的条目顶掉", async () => {
    const s = new UndoStack();
    const first = s.push(entry("replace", "替换旧", () => true));
    const second = s.push(entry("merge", "合并新", () => true));
    // 模拟：toast 还指着 first，但用户又做了新操作 second 入栈
    const r = await s.undoById(first.id);
    assert.equal(r.ok, true);
    assert.equal(r.entry!.label, "替换旧");
    assert.deepEqual(s.list().map((e) => e.label), ["合并新"], "只移除被点撤销的那条");
    assert.equal(second.id > first.id, true);
});

test("撤销栈：forget 让外部已撤销的操作出栈，避免陈旧条目", () => {
    const s = new UndoStack();
    const e = s.push(entry("ignore", "已在别处撤销"));
    assert.equal(s.forget(e.id), true);
    assert.equal(s.size, 0);
    assert.equal(s.forget(e.id), false);
});

test("撤销栈：超过 limit 从最旧端裁剪，永远只留最新 N 条", () => {
    const s = new UndoStack(3);
    for (let i = 1; i <= 5; i++) s.push(entry("ignore", `第${i}次`));
    assert.equal(s.size, 3);
    assert.deepEqual(s.list().map((e) => e.label), ["第3次", "第4次", "第5次"]);
    assert.equal(s.peek()!.label, "第5次");
});

test("撤销栈：limit 非法直接拒绝（避免配置错导致栈无限长）", () => {
    assert.throws(() => new UndoStack(0), /limit/);
    assert.throws(() => new UndoStack(-1), /limit/);
    assert.throws(() => new UndoStack(1.5), /limit/);
});

test("撤销栈：async run 同样受成功才出栈约束", async () => {
    const s = new UndoStack(5);
    s.push(entry("bookmark", "异步撤销", async () => { await Promise.resolve(); return true; }));
    const r = await s.undoLast();
    assert.equal(r.ok, true);
    assert.equal(s.size, 0);
});
