// M3-82 单测：01 编辑器侧 4 条命令（来源是旧主类 `main.ts` 的 addCommand，不在 register.ts）。
//
// 这批只守三件事：
//   ① 表结构（4 条 / 前缀 / id 与 legacy 逐字一致）；
//   ② **全部走编辑器通道**（旧实现就是 editorCallback，没有一条是纯 callback）；
//   ③ 空选时不写正文（旧方法体第一行就是 `if (!sel || !sel.trim()) return`，不许改成静默替换空串）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_EDITOR_COMMANDS, registerChangelogEditorCommands } = await import(
  "../modules/changelog/editor-commands.ts"
);

type Spec = (typeof CHANGELOG_EDITOR_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_EDITOR_COMMANDS.find((c: Spec) => c.id === id);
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

/** 记录 replaceSelection 的假编辑器 */
function fakeEditor(selection: string) {
  const replaced: string[] = [];
  return {
    replaced,
    editor: {
      getSelection: () => selection,
      replaceSelection: (t: string) => replaced.push(t),
    },
  };
}

test("编辑器批：5 条，id 唯一、文案带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_EDITOR_COMMANDS.length, 5);
  const seen = new Set<string>();
  for (const s of CHANGELOG_EDITOR_COMMANDS) {
    assert.equal(seen.has(s.id), false, `重复 id：${s.id}`);
    seen.add(s.id);
    assert.ok(s.name.startsWith("更好的仓库："), `${s.id} 丢了前缀`);
  }
});

test("编辑器批：id 与 legacy 逐字一致", () => {
  // split-merge-note 来源是 legacy note-refactor.ts 的 registerNoteRefactorCommands（id 逐字一致，
  // 保用户热键）；其余 4 条来自旧主类 main.ts 的 addCommand。
  assert.deepEqual(CHANGELOG_EDITOR_COMMANDS.map((s: Spec) => s.id).sort(), [
    "delete-strikethrough-content",
    "new-numbered-note-current",
    "split-merge-note",
    "toggle-doc-strikethrough",
    "toggle-doc-underline",
  ]);
});

test("通道：4 条全部注册成 editorCallback（不允许有纯 callback）", () => {
  const got: Array<{ id: string; cb: boolean; ed: boolean }> = [];
  const { deps } = makeDeps({});
  const n = registerChangelogEditorCommands(
    (c) => got.push({ id: c.id, cb: typeof c.callback === "function", ed: typeof c.editorCallback === "function" }),
    deps,
  );
  assert.equal(n, 5);
  assert.equal(got.length, 5);
  for (const g of got) {
    assert.equal(g.ed, true, `${g.id} 必须走编辑器通道`);
    assert.equal(g.cb, false, `${g.id} 不该有纯 callback`);
  }
});

test("划线：空选 / 纯空白一律不写正文", async () => {
  for (const sel of ["", "   ", "\n"]) {
    const { replaced, editor } = fakeEditor(sel);
    const { deps } = makeDeps({ app: {} });
    await spec("toggle-doc-underline").run(deps, editor);
    assert.deepEqual(replaced, [], `选中 ${JSON.stringify(sel)} 时不该改写`);
  }
});

test("删除线：空选不写正文；有选中时包一层 ~~", async () => {
  const empty = fakeEditor("");
  const { deps } = makeDeps({ app: {} });
  await spec("toggle-doc-strikethrough").run(deps, empty.editor);
  assert.deepEqual(empty.replaced, []);

  const some = fakeEditor("要被划掉的句子");
  await spec("toggle-doc-strikethrough").run(deps, some.editor);
  assert.equal(some.replaced.length, 1);
  assert.match(some.replaced[0]!, /^~~.*~~$/s);
});

test("划线：有选中时包一层 <u>", async () => {
  const { replaced, editor } = fakeEditor("要划线的句子");
  const { deps } = makeDeps({ app: {} });
  await spec("toggle-doc-underline").run(deps, editor);
  assert.equal(replaced.length, 1);
  assert.match(replaced[0]!, /^<u>.*<\/u>$/s);
});

test("删删除线内容：没有活动文件时静默返回（旧实现第一行 `if (!file) return`）", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveFile: () => null } },
  });
  await spec("delete-strikethrough-content").run(deps, {});
  assert.deepEqual(notices, []);
});
