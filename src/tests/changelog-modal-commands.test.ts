// M3-79 单测：01 模态类 7 条命令。
//
// 这批命令体只有两种活：判前置条件（有没有文件 / 开没开开关 / 后端在不在），然后开模态。
// 模态本身依赖 DOM，单测不去点开；真正该守的是：
//   ① 表结构（7 条 / 前缀 / id 唯一 / 不占编辑器）；
//   ② **前置条件与降级文案** —— 这是"不做假命令"的那道闸：拿不到文件或没开后端，
//      必须明说一句，不能静默什么都不发生；
//   ③ 撤销栈空时的提示（连按到最后一批之后，要说清"没有可撤销的"，而不是没反应）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_MODAL_COMMANDS, registerChangelogModalCommands } = await import(
  "../modules/changelog/modal-commands.ts"
);

type Spec = (typeof CHANGELOG_MODAL_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_MODAL_COMMANDS.find((c: Spec) => c.id === id);
  assert.ok(s, `表里没有 ${id}`);
  return s as Spec;
}

function makeDeps(host: unknown) {
  const notices: string[] = [];
  const deps = {
    host,
    getView: () => undefined,
    notice: (m: string) => notices.push(m),
    openView: async () => {},
  };
  return { notices, deps };
}

test("模态表：7 条，id 唯一、文案带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_MODAL_COMMANDS.length, 7);
  const seen = new Set<string>();
  for (const s of CHANGELOG_MODAL_COMMANDS) {
    assert.equal(seen.has(s.id), false, `重复 id：${s.id}`);
    seen.add(s.id);
    assert.ok(s.name.startsWith("更好的仓库："), `${s.id} 丢了前缀`);
  }
});

test("模态表：旧 id 一个不差地照抄（命令面板里叫原来的名字）", () => {
  const ids = CHANGELOG_MODAL_COMMANDS.map((s: Spec) => s.id).sort();
  assert.deepEqual(ids, [
    "bulk-props-current-file",
    "bulk-props-current-folder",
    "bulk-props-undo",
    "clear-time-travel-markers",
    "open-period-report",
    "open-time-travel",
    "time-travel-doc",
  ]);
});

test("注册：7 条全过注册器，全走 callback（不占活动编辑器就能触发）", () => {
  const got: Array<{ id: string; cb: boolean; ed: boolean }> = [];
  const { deps } = makeDeps({});
  const n = registerChangelogModalCommands(
    (c) => got.push({ id: c.id, cb: typeof c.callback === "function", ed: typeof c.editorCallback === "function" }),
    deps,
  );
  assert.equal(n, 7);
  assert.equal(got.length, 7);
  for (const g of got) {
    assert.equal(g.cb, true, `${g.id} 没有 callback`);
    assert.equal(g.ed, false, `${g.id} 不该用 editorCallback`);
  }
});

test("旬报：changeSource 未就绪时明说「后端未就绪」，不静默", async () => {
  const { notices, deps } = makeDeps({ app: {}, settings: {} });
  await spec("open-period-report").run(deps);
  assert.deepEqual(notices, ["后端未就绪"]);
});

test("时间旅行（整库）：changeSource 未就绪时明说「后端未就绪」", async () => {
  const { notices, deps } = makeDeps({ app: {}, settings: {} });
  await spec("open-time-travel").run(deps);
  assert.deepEqual(notices, ["后端未就绪"]);
});

test("时间旅行（本文档）：没有 Markdown 文件 → 提示先打开一篇", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
    settings: {},
  });
  await spec("time-travel-doc").run(deps);
  assert.deepEqual(notices, ["请先打开一个 Markdown 文件"]);
});

test("时间旅行（本文档）：非 Markdown 文件按「没有打开笔记」处理", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => ({ path: "画板/全景.canvas", parent: {} }) } },
    settings: {},
  });
  await spec("time-travel-doc").run(deps);
  assert.deepEqual(notices, ["请先打开一个 Markdown 文件"]);
});

test("时间旅行（本文档）：设置里没开启时给出开启提示，且不弹模态", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => ({ path: "a.md", parent: {} }) } },
    settings: {},
    timeTravel: { isEnabled: () => false, clearMarkers: async () => true },
  });
  await spec("time-travel-doc").run(deps);
  assert.deepEqual(notices, ["请在设置中开启「文档内时间旅行查看」"]);
});

test("清除时间戳：没有文件 → 同一句前置提示", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
    settings: {},
    timeTravel: { isEnabled: () => true, clearMarkers: async () => true },
  });
  await spec("clear-time-travel-markers").run(deps);
  assert.deepEqual(notices, ["请先打开一个 Markdown 文件"]);
});

test("清除时间戳：有改动与无改动各一句（照抄 legacy 两种文案）", async () => {
  for (const [ok, expect] of [
    [true, "已清除本文档的时间戳注释。"],
    [false, "本文档没有可清除的时间戳注释。"],
  ] as const) {
    const { notices, deps } = makeDeps({
      app: { workspace: { getActiveFile: () => ({ path: "a.md", parent: {} }) } },
      settings: {},
      timeTravel: { isEnabled: () => true, clearMarkers: async () => ok },
    });
    await spec("clear-time-travel-markers").run(deps);
    assert.deepEqual(notices, [expect]);
  }
});

test("批量属性（当前文件夹）：没有文件 → 提示无法定位文件夹", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
    settings: {},
  });
  await spec("bulk-props-current-folder").run(deps);
  assert.deepEqual(notices, ["没有打开的笔记，无法定位文件夹。"]);
});

test("批量属性（仅当前文件）：没有文件 → 提示没有打开的笔记", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
    settings: {},
  });
  await spec("bulk-props-current-file").run(deps);
  assert.deepEqual(notices, ["没有打开的笔记。"]);
});

test("撤销批量操作：栈空时明说没有记录（连按到最后一批也不会没反应）", async () => {
  const { notices, deps } = makeDeps({
    app: {},
    settings: {},
    popBulkUndo: () => null,
    bulkUndoStack: [],
  });
  await spec("bulk-props-undo").run(deps);
  assert.deepEqual(notices, ["没有可撤销的批量操作记录。"]);
});
