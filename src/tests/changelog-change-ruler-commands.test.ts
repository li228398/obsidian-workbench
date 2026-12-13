// M3-85 单测：01「变更总览条」九条命令。
//
// 守四件事：
//   ① 表里就是 9 条、id 与 legacy `main.ts:1095-1199` 一字不差，文案全带「更好的仓库：」前缀；
//   ② 通道或实例缺失时**一条都不注册**（全是 editorCallback，注册了就是空转的假入口）；
//   ③ 每条的落点对得上：跳转命令真的按 ±1 调 `jumpByDir`，书签命令真的带上了当前文件路径；
//   ④ 失败分支的 Notice 必须说清原因（旧代码三种提示各有各的语义，不许都简化成"操作失败"）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_CHANGE_RULER_COMMANDS, registerChangelogChangeRulerCommands } = await import(
  "../modules/changelog/change-ruler-commands.ts"
);
const { Notice } = await import("obsidian");
/** `Notice.all` 是我们测试替身加的收集器，Obsidian 真类型里没有 —— 转一次窄面 */
const NoticeRecorder = Notice as unknown as { all: string[] };

type Spec = (typeof CHANGELOG_CHANGE_RULER_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_CHANGE_RULER_COMMANDS.find((c: Spec) => c.id === id);
  assert.ok(s, `表里没有 ${id}`);
  return s as Spec;
}

/** 总览条替身：记录它被怎么调 */
function makeRuler(opts: { hasChanges?: boolean; pinned?: boolean } = {}) {
  const calls: string[] = [];
  let pinned = opts.pinned ?? false;
  const strip = {
    jumpByDir: (dir: 1 | -1) => calls.push(`jump:${dir}`),
    hasChanges: () => opts.hasChanges ?? true,
    togglePinned: () => {
      pinned = !pinned;
      calls.push(`pin:${pinned}`);
      return pinned;
    },
  };
  const ruler = {
    getStrip: (cm: unknown) => (cm ? strip : undefined),
    openList: () => void calls.push("openList"),
    diagnose: () => void calls.push("diagnose"),
    toggleBookmark: (_cm: unknown, path: string) => {
      calls.push(`bookmark:${path}`);
      return true;
    },
    clearBookmarks: (path: string) => {
      calls.push(`clearBookmarks:${path}`);
      return 2;
    },
    setSearchQuery: (_cm: unknown, q: string) => void calls.push(`search:${q}`),
    clearSearch: (_cm: unknown) => void calls.push("clearSearch"),
  };
  return { ruler, calls };
}

function makeHost(activeFile: { path: string } | null = { path: "笔记/a.md" }, ruler?: unknown) {
  return {
    app: { workspace: { getActiveFile: () => activeFile } },
    settings: {},
    changeRuler: ruler === undefined ? makeRuler().ruler : ruler,
  } as never;
}

function makeCtx() {
  const logs: string[] = [];
  return { logs, ctx: { log: (m: string) => logs.push(m) } as never };
}

/** 最小编辑器面：`cm` + 选区（旧代码只读这两样）。注意显式 undefined 会命中默认参数，无 cm 用 null */
const makeEditor = (cm: unknown = { fake: "cm" }, selection = "") => ({
  cm,
  getSelection: () => selection,
});

function drainNotices(): string[] {
  const out = [...NoticeRecorder.all];
  NoticeRecorder.all.length = 0;
  return out;
}

test("变更总览条表：9 条，id 与 legacy 一致，全部带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_CHANGE_RULER_COMMANDS.length, 9);
  assert.deepEqual(
    CHANGELOG_CHANGE_RULER_COMMANDS.map((c: Spec) => c.id),
    [
      "jump-to-next-change",
      "jump-to-prev-change",
      "change-ruler-open-list",
      "change-ruler-diagnose",
      "change-ruler-pin-nav",
      "change-ruler-toggle-bookmark",
      "change-ruler-clear-bookmarks",
      "change-ruler-mark-selection",
      "change-ruler-clear-search",
    ],
  );
  for (const c of CHANGELOG_CHANGE_RULER_COMMANDS) {
    assert.ok(c.name.startsWith("更好的仓库："), `${c.id} 文案缺前缀：${c.name}`);
  }
});

test("缺编辑器通道：一条都不注册，只记日志", () => {
  const { logs, ctx } = makeCtx();
  assert.equal(registerChangelogChangeRulerCommands(makeHost(), ctx, undefined), 0);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /变更总览条命令未注册/);
  assert.match(logs[0], /9 条/);
});

test("宿主上没有 changeRuler 实例：一条都不注册（注册了全是空转）", () => {
  const { logs, ctx } = makeCtx();
  const editor = { registerCommand: () => assert.fail("不该注册") } as never;
  const host = makeHost({ path: "a.md" }, null);
  assert.equal(registerChangelogChangeRulerCommands(host, ctx, editor), 0);
  assert.match(logs[0], /changeRuler 实例/);
});

test("通道在位：九条全注册，且都是 editorCallback（不是 callback）", () => {
  const registered: Array<{ id: string; name: string; editorCallback?: unknown; callback?: unknown }> = [];
  const editor = { registerCommand: (c: never) => registered.push(c) } as never;
  const n = registerChangelogChangeRulerCommands(makeHost(), makeCtx().ctx, editor);
  assert.equal(n, 9);
  assert.equal(registered.length, 9);
  for (const c of registered) {
    assert.equal(typeof c.editorCallback, "function", `${c.id} 缺 editorCallback`);
    assert.equal(c.callback, undefined, `${c.id} 不该有 callback：没有编辑器时它没有语义`);
  }
});

test("jump-to-next / prev：按 ±1 调 jumpByDir，方向不能反", () => {
  const { ruler, calls } = makeRuler();
  const host = makeHost({ path: "a.md" }, ruler);
  const editor = makeEditor();

  spec("jump-to-next-change").run(host, editor);
  assert.deepEqual(calls, ["jump:1"]);
  spec("jump-to-prev-change").run(host, editor);
  assert.deepEqual(calls, ["jump:1", "jump:-1"]);
});

test("jump：没有 cm 时静默返回，不抛也不发通知", () => {
  drainNotices();
  const host = makeHost();
  assert.doesNotThrow(() => spec("jump-to-next-change").run(host, makeEditor(null)));
  assert.doesNotThrow(() => spec("jump-to-prev-change").run(host, makeEditor(null)));
  assert.deepEqual(drainNotices(), []);
});

test("pin-nav：连 cm 都没有时，仍然走「去设置开启」这条提示（旧代码没有静默分支）", () => {
  drainNotices();
  spec("change-ruler-pin-nav").run(makeHost(), makeEditor(null));
  const msgs = drainNotices();
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /请先在设置里开启/);
});

test("pin-nav：没拿到 strip 时提示「去设置开启」，不是笼统的失败", () => {
  drainNotices();
  // getStrip 对任何 cm 都返回 undefined：模拟"总览条没开"
  const ruler = { ...makeRuler().ruler, getStrip: () => undefined };
  spec("change-ruler-pin-nav").run(makeHost({ path: "a.md" }, ruler), makeEditor());
  const msgs = drainNotices();
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /请先在设置里开启/);
});

test("pin-nav：有 strip 但当前文档没改动时，说清「没有改动」而不是给假的已钉住", () => {
  drainNotices();
  const { ruler, calls } = makeRuler({ hasChanges: false });
  spec("change-ruler-pin-nav").run(makeHost({ path: "a.md" }, ruler), makeEditor());
  assert.deepEqual(calls, [], "不该调 togglePinned");
  const msgs = drainNotices();
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /没有检测到的改动/);
});

test("pin-nav：钉住与取消两种文案分开（再执行一次就是取消）", () => {
  drainNotices();
  const { ruler } = makeRuler({ hasChanges: true });
  const host = makeHost({ path: "a.md" }, ruler);
  spec("change-ruler-pin-nav").run(host, makeEditor());
  spec("change-ruler-pin-nav").run(host, makeEditor());
  const msgs = drainNotices();
  assert.equal(msgs.length, 2);
  assert.match(msgs[0], /已钉住浮条/);
  assert.match(msgs[1], /已取消钉住/);
});

test("toggle-bookmark：带上当前文件路径；没有活动文件时不动作", () => {
  drainNotices();
  const { ruler, calls } = makeRuler();
  spec("change-ruler-toggle-bookmark").run(makeHost({ path: "笔记/b.md" }, ruler), makeEditor());
  assert.deepEqual(calls, ["bookmark:笔记/b.md"]);
  assert.match(drainNotices()[0], /已添加书签/);

  const before = calls.length;
  spec("change-ruler-toggle-bookmark").run(makeHost(null, ruler), makeEditor());
  assert.equal(calls.length, before, "没有活动文件却调用了写入");
});

test("clear-bookmarks：清掉 0 个时说「本文没有书签」，不是「已清除 0 个」", () => {
  drainNotices();
  const ruler = { ...makeRuler().ruler, clearBookmarks: () => 0 };
  spec("change-ruler-clear-bookmarks").run(makeHost({ path: "a.md" }, ruler), makeEditor());
  assert.match(drainNotices()[0], /本文没有书签/);

  const ruler2 = { ...makeRuler().ruler, clearBookmarks: () => 3 };
  spec("change-ruler-clear-bookmarks").run(makeHost({ path: "a.md" }, ruler2), makeEditor());
  assert.match(drainNotices()[0], /已清除 3 个书签/);
});

test("mark-selection：空选区提示「请先选中」，有选区则把裁剪后的文本交给搜索标记", () => {
  drainNotices();
  const { ruler, calls } = makeRuler();
  const host = makeHost({ path: "a.md" }, ruler);

  spec("change-ruler-mark-selection").run(host, makeEditor({ cm: 1 }, "   "));
  assert.deepEqual(calls, [], "空选区不该写标记");
  assert.match(drainNotices()[0], /请先选中要标记的内容/);

  spec("change-ruler-mark-selection").run(host, makeEditor({ cm: 1 }, "  关键词  "));
  assert.deepEqual(calls, ["search:关键词"], "交给 setSearchQuery 的应是裁剪后的文本");
});

test("mark-selection：长文本在提示里截到 12 字加省略号（旧文案口径）", () => {
  drainNotices();
  const { ruler } = makeRuler();
  const long = "一二三四五六七八九十一二三四五";
  spec("change-ruler-mark-selection").run(makeHost({ path: "a.md" }, ruler), makeEditor({ cm: 1 }, long));
  const msg = drainNotices()[0];
  assert.match(msg, /一二三四五六七八九十一二…/);
  assert.equal(msg.includes(long), false, "不该在提示里回显整段长文本");
});

test("clear-search：有 cm 才调，没有就静默", () => {
  const { ruler, calls } = makeRuler();
  spec("change-ruler-clear-search").run(makeHost({ path: "a.md" }, ruler), makeEditor());
  assert.deepEqual(calls, ["clearSearch"]);
  const before = calls.length;
  spec("change-ruler-clear-search").run(makeHost({ path: "a.md" }, ruler), makeEditor(null));
  assert.equal(calls.length, before, "没有 cm 还调用了");
});
