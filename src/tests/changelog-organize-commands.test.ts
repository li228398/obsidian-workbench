// M3-81 单测：01 编号 / 整理台 + 大纲领域 10 条命令。
//
// 这批比前几批多了一件要守的事：**旧命令层那道「roots 为空就拒绝」的门槛不许搬回来**。
// core 的 `resolveNumberingRoot` 本就会自动发现编号根（任何以数字开头的祖先文件夹），
// 旧门槛是设置页时代的产物；合一没有「设置 → 整理与编号」页，搬回来等于四条命令永远弹「去设置里配」。
// 所以单测不只守表结构与通道，还要守住"没有活动文件时才提示，有文件就交给 core"。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_ORGANIZE_COMMANDS, registerChangelogOrganizeCommands } = await import(
  "../modules/changelog/organize-commands.ts"
);

type Spec = (typeof CHANGELOG_ORGANIZE_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_ORGANIZE_COMMANDS.find((c: Spec) => c.id === id);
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

test("编号整理与领域表：10 条，id 唯一、文案带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_ORGANIZE_COMMANDS.length, 10);
  const seen = new Set<string>();
  for (const s of CHANGELOG_ORGANIZE_COMMANDS) {
    assert.equal(seen.has(s.id), false, `重复 id：${s.id}`);
    seen.add(s.id);
    assert.ok(s.name.startsWith("更好的仓库："), `${s.id} 丢了前缀`);
  }
});

test("编号整理与领域表：id 与 legacy 逐字一致（10 条）", () => {
  const ids = CHANGELOG_ORGANIZE_COMMANDS.map((s: Spec) => s.id).sort();
  assert.deepEqual(ids, [
    "assign-numbering-cascade",
    "domain-variants",
    "insert-outline-domain",
    "new-numbered-folder-here",
    "new-numbered-note-here",
    "open-domain-summary",
    "open-organize",
    "organize-current-file",
    "organize-undo",
    "undo-last-outline-domain-insert",
  ]);
});

test("通道：只有「插入大纲领域」走编辑器通道（旧 editorCallback），其余 9 条普通 callback", () => {
  const got: Array<{ id: string; cb: boolean; ed: boolean }> = [];
  const { deps } = makeDeps({});
  const n = registerChangelogOrganizeCommands(
    (c) => got.push({ id: c.id, cb: typeof c.callback === "function", ed: typeof c.editorCallback === "function" }),
    deps,
  );
  assert.equal(n, 10);
  assert.equal(got.length, 10);
  assert.deepEqual(got.filter((g) => g.ed).map((g) => g.id), ["insert-outline-domain"]);
  for (const g of got) assert.equal(g.cb !== g.ed, true, `${g.id} 必须恰好走一种通道`);
});

test("分配编号：没有活动文件时提示「请先打开一个笔记。」，不静默", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
    settings: { autoOrganize: { numbering: { roots: [] } } },
  });
  await spec("assign-numbering-cascade").run(deps);
  assert.deepEqual(notices, ["请先打开一个笔记。"]);
});

test("新建编号笔记：没有父文件夹时提示定位失败，不落到「尚未配置编号根」", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => ({ path: "散笔记.md", parent: null }) } },
    settings: { autoOrganize: { numbering: { roots: [] } } },
  });
  await spec("new-numbered-note-here").run(deps);
  assert.deepEqual(notices, ["请先打开一个笔记以定位父文件夹。"]);
});

test("为当前笔记分配编号：非 TFile 时提示「请先打开一篇笔记。」", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => ({ path: "x.md" }) } },
    settings: { autoOrganize: { numbering: { roots: [] } } },
  });
  await spec("organize-current-file").run(deps);
  assert.deepEqual(notices, ["请先打开一篇笔记。"]);
});

test("撤销整理：没有记录时提示「没有可撤销的整理记录。」", async () => {
  const { notices, deps } = makeDeps({ app: {}, settings: {}, lastOrganizeRecord: null });
  await spec("organize-undo").run(deps);
  assert.deepEqual(notices, ["没有可撤销的整理记录。"]);
});

test("插入大纲领域：没有编辑器上下文时提示「请先打开一个 Markdown 笔记」", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => ({ path: "a.md" }) } },
    settings: {},
  });
  await spec("insert-outline-domain").run(deps, undefined);
  assert.deepEqual(notices, ["请先打开一个 Markdown 笔记"]);
});
