// M3-76 · B2-2 单测：01 动作类命令的"表结构 + 三条能纯内存跑通的执行路径"。
//
// 这批命令每条都真改东西，冒烟只能证明"注册了、没抛"。这里补两类冒烟抓不到的：
//   ① 表结构：条数、前缀、哪些必须走 editorCallback（走错会导致"无活动编辑器时点了报错"）；
//   ② 行为：插入待办的落点/缩进、高亮开关的翻转+持久化、刷新动作真的调到宿主 store。
//
// 搬迁件里有 `import ... from "obsidian"`，所以先装 test-hooks 的 obsidian stub 再动态 import。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_ACTION_COMMANDS, registerChangelogActionCommands } = await import(
  "../modules/changelog/actions.ts"
);

type Spec = (typeof CHANGELOG_ACTION_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_ACTION_COMMANDS.find((c: Spec) => c.id === id);
  assert.ok(s, `表里没有 ${id}`);
  return s as Spec;
}

/** 最小假 deps：记 notice、记刷新、可注入视图实例 */
function makeDeps(over?: { view?: unknown }) {
  const notices: string[] = [];
  const opened: string[] = [];
  const deps = {
    host: {} as unknown,
    getView: () => over?.view,
    notice: (m: string) => notices.push(m),
    openView: async (v: string) => {
      opened.push(v);
    },
  };
  return { notices, opened, deps };
}

test("动作表：13 条，id 唯一、文案带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_ACTION_COMMANDS.length, 13);
  const seen = new Set<string>();
  for (const s of CHANGELOG_ACTION_COMMANDS) {
    assert.equal(seen.has(s.id), false, `重复 id：${s.id}`);
    seen.add(s.id);
    assert.ok(s.name.startsWith("更好的仓库："), `${s.id} 丢了前缀`);
  }
});

test("动作表：三条编辑器命令必须标 needsEditor，其余不标", () => {
  const editors = CHANGELOG_ACTION_COMMANDS.filter((s: Spec) => s.needsEditor).map((s: Spec) => s.id);
  assert.deepEqual(editors, ["quick-task-insert", "quick-task-from-selection", "add-selection-to-saved-phrase"]);
});

test("注册：13 条全过注册器，编辑器命令走 editorCallback 而不是 callback", () => {
  const got: Array<{ id: string; cb: boolean; ed: boolean }> = [];
  const { deps } = makeDeps();
  const n = registerChangelogActionCommands((c) => {
    got.push({ id: c.id, cb: typeof c.callback === "function", ed: typeof c.editorCallback === "function" });
  }, deps);
  assert.equal(n, 13);
  assert.equal(got.length, 13);
  for (const g of got) {
    // 二者必须恰好其一（两条都挂 = Obsidian 行为不确定；都没挂 = 假命令）
    assert.notEqual(g.cb, g.ed, `${g.id} 的 callback/editorCallback 应该二选一`);
  }
});

test("插入待办：光标行下一行、缩进沿用当前行、光标停在标题位置", () => {
  const calls: string[] = [];
  let replaced = "";
  const editor = {
    getCursor: () => ({ line: 2, ch: 9 }),
    getLine: () => "    - 上级任务",
    replaceRange: (text: string) => {
      replaced = text;
    },
    setCursor: (pos: { line: number; ch: number }) => {
      calls.push(`${pos.line}:${pos.ch}`);
    },
    getSelection: () => "",
  };
  const { deps } = makeDeps();
  void spec("quick-task-insert").run(deps, editor as never);
  assert.ok(replaced.startsWith("\n    - [ ] "), `插入文本不对：${JSON.stringify(replaced)}`);
  assert.match(replaced, /\d{4}-\d{2}-\d{2}/, "待办行里必须带今天日期");
  // 缩进 4 + "- [ ] ".length(6) = 10；行号是光标下一行
  assert.deepEqual(calls, ["3:10"]);
});

test("选中文转待办：没有选中时只提示，不动正文", () => {
  let touched = false;
  const editor = {
    getCursor: () => ({ line: 0, ch: 0 }),
    getLine: () => "",
    replaceRange: () => {
      touched = true;
    },
    replaceSelection: () => {
      touched = true;
    },
    setCursor: () => {},
    getSelection: () => "   ",
  };
  const { deps, notices } = makeDeps();
  void spec("quick-task-from-selection").run(deps, editor as never);
  assert.equal(touched, false);
  assert.equal(notices.length, 1);
  assert.ok(notices[0].includes("选中"));
});

test("高亮开关：翻转 + 写 docDupHighlightMigrated + 持久化后按开/关调不同方法", async () => {
  const saved: string[] = [];
  const settings: Record<string, unknown> = { docDupHighlight: false };
  const host = {
    settings,
    saveSettings: async () => {
      saved.push("save");
    },
    docDup: {
      scheduleActive: () => saved.push("scheduleActive"),
      clearAll: () => saved.push("clearAll"),
    },
  };
  const { deps, notices } = makeDeps();
  await spec("toggle-doc-dup-highlight").run({ ...deps, host } as never);
  assert.equal(settings.docDupHighlight, true);
  assert.equal(settings.docDupHighlightMigrated, true, "显式选择后必须打标记，否则升级会被自动改回");
  assert.deepEqual(saved, ["save", "scheduleActive"]);
  assert.ok(notices[0].includes("已开启"));

  await spec("toggle-doc-dup-highlight").run({ ...deps, host } as never);
  assert.equal(settings.docDupHighlight, false);
  assert.deepEqual(saved.slice(2), ["save", "clearAll"]);
});

test("刷新变动数据：调到宿主的 store.refresh，并给一句可见反馈", () => {
  let refreshed = 0;
  const host = {
    store: {
      refresh: () => {
        refreshed += 1;
      },
    },
  };
  const { deps, notices } = makeDeps();
  void spec("refresh-changelog").run({ ...deps, host } as never);
  assert.equal(refreshed, 1);
  assert.equal(notices.length, 1);
});

test("频道切换：先开视图，再让视图自己换（视图没开也不能静默无事发生）", async () => {
  const seen: number[] = [];
  const { deps, opened } = makeDeps({ view: { cycleChannel: (d: number) => seen.push(d) } });
  await spec("channel-next").run(deps);
  assert.deepEqual(opened, ["vault-changelog-channel"]);
  assert.deepEqual(seen, [1]);
  opened.length = 0;
  await spec("channel-prev").run(deps);
  assert.deepEqual(seen, [1, -1]);
});
