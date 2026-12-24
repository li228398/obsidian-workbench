// M3-87 单测：01「今天 / 新建任务 / 编年史统计」三条命令 + 编年史写入侧接线；M3-89 追加「文件浏览器诊断」；M3-90 追加「撤销大纲收录」。
//
// 要守的是**装配与文案**，不是面板渲染（面板本体 M3-75 起就在 `ports/01/ui/today-panel.ts`，
// 有独立的 today-aggregate 测试）：
//   ① 表里 5 条，id 与 legacy 一致，文案带「工作台：」前缀且逐字照抄；
//   ② 三条都走 app 级 `callback`（没有 editorCallback —— 它们不依赖编辑器）；
//   ③ `chronicle-stats` 的两条文案（空账本 / 统计摘要）与 `register.ts:877-905` 逐字一致，
//      避免"账本有数据却提示暂无记录"这类只能实机才发现的错。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_MISC_COMMANDS, registerChangelogMiscCommands } = await import(
  "../modules/changelog/misc-commands.ts"
);
const { chronicle } = await import("../modules/changelog/ports/01/core/chronicle.ts");
const { Notice } = await import("obsidian");
const NoticeRecorder = Notice as unknown as { all: string[] };

test("M3-87/89/90 · 命令表 5 条，id 与文案照抄 legacy", () => {
  assert.deepEqual(
    CHANGELOG_MISC_COMMANDS.map((c: { id: string }) => c.id),
    ["open-retro-modal", "open-today-panel", "quick-task-new", "chronicle-stats", "debug-explorer-decor", "undo-last-outline-capture"],
  );
  const names: Record<string, string> = {
    "open-retro-modal": "工作台：复盘（本周改动脉络）",
    "open-today-panel": "工作台：今天（此刻该干什么）",
    "quick-task-new": "工作台：新建任务（可选到期日）",
    "chronicle-stats": "工作台：查看编年史统计",
    "debug-explorer-decor": "工作台：诊断：文件浏览器装饰（写 explorer-debug.json）",
    "undo-last-outline-capture": "工作台：撤销上次大纲收录（自动收录的条目）",
  };
  for (const spec of CHANGELOG_MISC_COMMANDS as Array<{ id: string; name: string }>) {
    assert.equal(spec.name, names[spec.id], `${spec.id} 的文案与 legacy 不一致`);
    assert.match(spec.name, /^工作台：/);
  }
});

test("M3-87/89/90 · 注册 5 条，全部是 app 级 callback", () => {
  const registered: Array<{ id: string; name: string; callback?: Function; editorCallback?: Function }> = [];
  const count = registerChangelogMiscCommands(
    (command: { id: string; name: string; callback?: Function; editorCallback?: Function }) => {
      registered.push(command);
    },
    {} as never,
  );
  // 2026-12-24 豆包工作：追加复盘模态命令，原 5 条 legacy 命令仍逐条保留
  assert.equal(count, 6);
  assert.equal(registered.length, 6);
  for (const cmd of registered) {
    assert.equal(typeof cmd.callback, "function", `${cmd.id} 缺 callback`);
    assert.equal(cmd.editorCallback, undefined, `${cmd.id} 不该是编辑器侧命令`);
  }
});

test("M3-87 · chronicle-stats 空账本 → 文案与 legacy 逐字一致", async () => {
  chronicle.getStats = (async () => ({
    total: 0,
    byKind: {},
    monthKeys: [],
    firstAt: null,
    lastAt: null,
  })) as never;
  NoticeRecorder.all.length = 0;
  const spec = (CHANGELOG_MISC_COMMANDS as Array<{ id: string; run: (h: unknown) => unknown }>).find(
    (c) => c.id === "chronicle-stats",
  )!;
  await spec.run({} as never);
  assert.equal(
    NoticeRecorder.all.at(-1),
    "编年史暂无记录。开启后，新建/编辑/删除笔记、改变阅读状态、执行批量与重组操作都会写入账本。",
  );
});

test("M3-87 · chronicle-stats 有记录 → 取 byKind 前 5 拼接", async () => {
  chronicle.getStats = (async () => ({
    total: 12,
    byKind: { "file.new": 5, "act.edit": 3, "file.del": 2, "read.set": 1, "op.bulk": 1, "op.reorg": 0 },
    monthKeys: ["2026-11", "2026-12"],
    firstAt: Date.UTC(2026, 10, 3),
    lastAt: Date.UTC(2026, 11, 13),
  })) as never;
  NoticeRecorder.all.length = 0;
  const spec = (CHANGELOG_MISC_COMMANDS as Array<{ id: string; run: (h: unknown) => unknown }>).find(
    (c) => c.id === "chronicle-stats",
  )!;
  await spec.run({} as never);
  const text = String(NoticeRecorder.all.at(-1) ?? "");
  assert.match(text, /^编年史：12 条 · 覆盖 2 个月 · 始于 /);
  // 前 5 = 新建 5 · 编辑活跃 3 · 删除 2 · 阅读变迁 1 · 批量属性 1（op.reorg 0 被截掉）
  assert.match(text, /新建 5 · 编辑活跃 3 · 删除 2 · 阅读变迁 1 · 批量属性 1/);
  assert.ok(!text.includes("重组"), "第 6 项不该出现在前 5 摘要里");
});

test("M3-89 · debug-explorer-decor：增强未启用时给带路径的提示，不静默", async () => {
  NoticeRecorder.all.length = 0;
  const spec = (CHANGELOG_MISC_COMMANDS as Array<{ id: string; run: (h: unknown) => unknown }>).find(
    (c) => c.id === "debug-explorer-decor",
  )!;
  await spec.run({} as never);
  assert.equal(NoticeRecorder.all.at(-1), "文件浏览器增强未启用（设置 → 文件浏览器增强）");
});

test("M3-89 · debug-explorer-decor：启用后调 dumpDiagnostics 并报总条数/异常数", async () => {
  NoticeRecorder.all.length = 0;
  const spec = (CHANGELOG_MISC_COMMANDS as Array<{ id: string; run: (h: unknown) => unknown }>).find(
    (c) => c.id === "debug-explorer-decor",
  )!;
  let called = 0;
  const host = {
    explorerEnhance: {
      async dumpDiagnostics() {
        called += 1;
        return { file: ".repo-dashboard/explorer-debug.json", total: 7, bad: 2 };
      },
    },
  };
  await spec.run(host as never);
  assert.equal(called, 1);
  assert.equal(
    NoticeRecorder.all.at(-1),
    "诊断已写入 .repo-dashboard/explorer-debug.json\n共 7 个条目，异常 2 个",
  );
});

test("M3-90 · undo-last-outline-capture：运行时缺席时不抛、不弹假提示", async () => {
  NoticeRecorder.all.length = 0;
  const spec = (CHANGELOG_MISC_COMMANDS as Array<{ id: string; run: (h: unknown) => unknown }>).find(
    (c) => c.id === "undo-last-outline-capture",
  )!;
  await spec.run({} as never);
  assert.equal(NoticeRecorder.all.length, 0, "没有运行时时不该由命令层编一条提示");
});

test("M3-90 · undo-last-outline-capture：有运行时则调它的 undoLast 一次", async () => {
  NoticeRecorder.all.length = 0;
  const spec = (CHANGELOG_MISC_COMMANDS as Array<{ id: string; run: (h: unknown) => unknown }>).find(
    (c) => c.id === "undo-last-outline-capture",
  )!;
  let called = 0;
  const host = {
    outlineCapture: {
      async undoLast() {
        called += 1;
      },
    },
  };
  await spec.run(host as never);
  assert.equal(called, 1);
});