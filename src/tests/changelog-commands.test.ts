// M3-75 · B2-1 单测：01 视图打开类命令表必须与 legacy 名册、导航落点严丝合缝。
// 只测纯逻辑（不 import obsidian）：表本身 + 注册函数 + 两条"不是纯跳转"的后置动作。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHANGELOG_VIEW_COMMANDS,
  registerChangelogViewCommands,
  runViewCommand,
  type ChangelogCommandDeps,
} from "../modules/changelog/commands.ts";
import { LEGACY_VIEW_IDS } from "../core/views/view-ids.ts";
import { navIndex } from "../core/views/nav.ts";

const VIEW_IDS = new Set(LEGACY_VIEW_IDS.map((v) => v.id));

test("01 命令表：19 条视图打开命令，id 唯一、名字非空", () => {
  assert.equal(CHANGELOG_VIEW_COMMANDS.length, 19);
  const seen = new Set<string>();
  for (const spec of CHANGELOG_VIEW_COMMANDS) {
    assert.equal(seen.has(spec.id), false, `命令 id 重复：${spec.id}`);
    seen.add(spec.id);
    assert.ok(spec.name.trim().length > 0, `${spec.id} 缺文案`);
    // 口径：命令名照抄 legacy 原文，01 侧一律带插件前缀
    assert.ok(spec.name.startsWith("更好的仓库："), `${spec.id} 丢了「更好的仓库：」前缀`);
  }
});

test("01 命令表：每条都指向一个真实存在并已进导航的视图 id（旧 id 或 workbench- 融合视图）", () => {
  const index = navIndex();
  for (const spec of CHANGELOG_VIEW_COMMANDS) {
    const isFusionView = spec.view.startsWith("workbench-");
    assert.ok(
      VIEW_IDS.has(spec.view) || index.has(spec.view),
      `${spec.id} 指向未知视图 ${spec.view}`,
    );
    assert.equal(
      spec.view.startsWith("vault-changelog-") || isFusionView,
      true,
      `${spec.id} 的 view 不像 01 id 或融合视图 id`,
    );
  }
});

test("01 命令表：只有「一视图两落点」那条写 side，其余交给导航索引", () => {
  const withSide = CHANGELOG_VIEW_COMMANDS.filter((s) => s.side);
  assert.deepEqual(
    withSide.map((s) => `${s.id}=${s.side}`),
    ["open-card-workspace=left", "open-card-workspace-main=main"],
  );
  // 其余条目必须能查到导航落点，否则 openView 会退化成 main
  const index = navIndex();
  for (const spec of CHANGELOG_VIEW_COMMANDS) {
    if (spec.side) continue;
    assert.ok(index.get(spec.view)?.view.side, `${spec.id} 在导航索引里查不到落点`);
  }
});

test("01 命令表：outline-by-date 的导航落点是 right（与旧命令文案一致）", () => {
  assert.equal(navIndex().get("vault-changelog-outline-by-date")?.view.side, "right");
  const spec = CHANGELOG_VIEW_COMMANDS.find((s) => s.id === "open-outline-by-date");
  assert.equal(spec?.view, "vault-changelog-outline-by-date");
  assert.equal(spec?.side, undefined, "这一条不该再覆盖，落点已由索引定义");
});

test("01 命令表：后置动作只挂在 doc-dup 的两条上", () => {
  const withAfter = CHANGELOG_VIEW_COMMANDS.filter((s) => s.after);
  assert.deepEqual(
    withAfter.map((s) => `${s.id}=${s.after}`),
    ["open-cross-doc=doc-dup-baselines", "open-doc-dup=doc-dup-highlight-hint"],
  );
});

test("注册函数：19 条全过注册器，返回条数对得上", () => {
  const registered: Array<{ id: string; name: string }> = [];
  const deps: ChangelogCommandDeps = {
    openView: async () => {},
    notice: () => {},
  };
  const n = registerChangelogViewCommands((c) => registered.push({ id: c.id, name: c.name }), deps);
  assert.equal(n, 19);
  assert.equal(registered.length, 19);
  assert.deepEqual(
    registered.map((r) => r.id),
    CHANGELOG_VIEW_COMMANDS.map((s) => s.id),
  );
});

test("执行：普通命令只打开视图、带 side 的覆盖落点", async () => {
  const calls: Array<{ view: string; side?: string }> = [];
  const deps: ChangelogCommandDeps = {
    openView: async (view, opts) => {
      calls.push({ view, side: opts?.side });
    },
    notice: () => {},
  };
  runViewCommand(
    CHANGELOG_VIEW_COMMANDS.find((s) => s.id === "open-card-workspace")!,
    deps,
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [{ view: "vault-changelog-card-workspace", side: "left" }]);

  calls.length = 0;
  runViewCommand(CHANGELOG_VIEW_COMMANDS.find((s) => s.id === "open-home")!, deps);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [{ view: "vault-changelog-home", side: undefined }]);
});

test("执行：open-cross-doc 打开后切「手动基准」页签", async () => {
  let opened = false;
  let baselines = 0;
  runViewCommand(CHANGELOG_VIEW_COMMANDS.find((s) => s.id === "open-cross-doc")!, {
    openView: async () => {
      opened = true;
    },
    openDocDupBaselines: () => {
      baselines += 1;
    },
    notice: () => {},
  });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(opened, true);
  assert.equal(baselines, 1);
});

test("执行：open-doc-dup 只在「编辑器内高亮」关着时解释一句", async () => {
  const spec = CHANGELOG_VIEW_COMMANDS.find((s) => s.id === "open-doc-dup")!;

  const on: string[] = [];
  runViewCommand(spec, {
    openView: async () => {},
    isDocDupHighlightOn: () => true,
    notice: (m) => on.push(m),
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(on, [], "高亮开着就不该打扰");

  const off: string[] = [];
  runViewCommand(spec, {
    openView: async () => {},
    isDocDupHighlightOn: () => false,
    notice: (m) => off.push(m),
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(off.length, 1);
  assert.ok(off[0].includes("高亮"), "提示里要说清是「高亮」没开");
});
