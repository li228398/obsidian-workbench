// M3-80 单测：01 体检 / 格式 / 重构批 11 条命令。
//
// 这批的活都在模态与写事务内部（扫描 → 预览 → 二次确认 → 备份 → 整批撤销），
// 命令体只做三件事：选通道（普通 / 编辑器）、判前置、把入口接上。单测守的就是这三件：
//   ① 表结构（11 条 / 前缀 / id 唯一）；
//   ② **通道分布**：4 条走 editorCallback（旧实现如此），7 条走普通 callback；
//   ③ 前置缺失时明说一句（不许静默）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_CURATION_COMMANDS, registerChangelogCurationCommands } = await import(
  "../modules/changelog/curation-commands.ts"
);

type Spec = (typeof CHANGELOG_CURATION_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_CURATION_COMMANDS.find((c: Spec) => c.id === id);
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

test("体检格式重构表：11 条，id 唯一、文案带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_CURATION_COMMANDS.length, 11);
  const seen = new Set<string>();
  for (const s of CHANGELOG_CURATION_COMMANDS) {
    assert.equal(seen.has(s.id), false, `重复 id：${s.id}`);
    seen.add(s.id);
    assert.ok(s.name.startsWith("更好的仓库："), `${s.id} 丢了前缀`);
  }
});

test("体检格式重构表：id 与 legacy 逐字一致", () => {
  const ids = CHANGELOG_CURATION_COMMANDS.map((s: Spec) => s.id).sort();
  assert.deepEqual(ids, [
    "batch-switch-reading-status",
    "completion-manual",
    "create-capture-note-titled",
    "format-normalize",
    "note-health",
    "refactor-outline-view",
    "refactor-route-split",
    "refactor-route-subsplit",
    "refactor-route-undo",
    "repair-frontmatter",
    "undo-last-format-normalize",
  ]);
});

test("通道：4 条走编辑器通道（补全 / 重构大纲 / 两级分流），7 条普通 callback", () => {
  const got: Array<{ id: string; cb: boolean; ed: boolean }> = [];
  const { deps } = makeDeps({});
  const n = registerChangelogCurationCommands(
    (c) => got.push({ id: c.id, cb: typeof c.callback === "function", ed: typeof c.editorCallback === "function" }),
    deps,
  );
  assert.equal(n, 11);
  assert.equal(got.length, 11);
  const editorIds = got.filter((g) => g.ed).map((g) => g.id).sort();
  assert.deepEqual(editorIds, [
    "completion-manual",
    "refactor-outline-view",
    "refactor-route-split",
    "refactor-route-subsplit",
  ]);
  for (const g of got) {
    assert.equal(g.cb !== g.ed, true, `${g.id} 必须恰好走一种通道`);
  }
});

test("补全：没有编辑器上下文时提示先打开笔记，不静默", async () => {
  const { notices, deps } = makeDeps({ app: {}, settings: {} });
  await spec("completion-manual").run(deps, undefined);
  assert.deepEqual(notices, ["请先打开一篇笔记"]);
});

test("重构大纲：没有活动 Markdown 文件时提示先打开笔记", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
    settings: {},
  });
  await spec("refactor-outline-view").run(deps, {});
  assert.deepEqual(notices, ["请先打开一个笔记"]);
});

test("重构大纲：非 Markdown（如 canvas）按「没有打开笔记」处理", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => ({ path: "画板/全景.canvas" }) } },
    settings: {},
  });
  await spec("refactor-outline-view").run(deps, {});
  assert.deepEqual(notices, ["请先打开一个笔记"]);
});
