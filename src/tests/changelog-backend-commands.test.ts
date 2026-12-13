// M3-78 单测：01 后端依赖类命令的"表结构 + 三条不碰 DOM 的执行路径"。
//
// 这批命令绝大多数会 `new XxxModal(...).open()`，单测里没有 DOM 就没有意义去点开；
// 真正该在单测里守住的是三件事：
//   ① 表结构（条数 / 前缀 / id 唯一 / 全走普通 callback，不是 editorCallback）；
//   ② 后端没就绪时的降级文案 —— 这是"不做假命令"的最后一道闸：
//      宁可明说「后端未就绪」，也不能静默什么都不发生；
//   ③ 两条**只读**命令的真行为（索引体检读 diagnose、清理备份只动缓存目录）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_BACKEND_COMMANDS, registerChangelogBackendCommands } = await import(
  "../modules/changelog/backend-commands.ts"
);

type Spec = (typeof CHANGELOG_BACKEND_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_BACKEND_COMMANDS.find((c: Spec) => c.id === id);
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

test("后端表：17 条，id 唯一、文案带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_BACKEND_COMMANDS.length, 17);
  const seen = new Set<string>();
  for (const s of CHANGELOG_BACKEND_COMMANDS) {
    assert.equal(seen.has(s.id), false, `重复 id：${s.id}`);
    seen.add(s.id);
    assert.ok(s.name.startsWith("更好的仓库："), `${s.id} 丢了前缀`);
  }
});

test("后端表：不接的那几条确实不在表里（避免以后有人顺手加回来）", () => {
  const ids = new Set(CHANGELOG_BACKEND_COMMANDS.map((s: Spec) => s.id));
  for (const id of ["chronicle-stats", "undo-last-outline-capture"]) {
    assert.equal(ids.has(id), false, `${id} 依赖件未搬，不该出现在表里`);
  }
  // M3-79：这 7 条已接回，但落在 modal-commands.ts 的表里，不该又被塞回后端表
  for (const id of [
    "open-period-report",
    "open-time-travel",
    "time-travel-doc",
    "clear-time-travel-markers",
    "bulk-props-current-file",
    "bulk-props-current-folder",
    "bulk-props-undo",
  ]) {
    assert.equal(ids.has(id), false, `${id} 已在模态表（M3-79），不该重复出现在后端表`);
  }
});

test("注册：17 条全过注册器，全走 callback（不占活动编辑器就能触发）", () => {
  const got: Array<{ id: string; cb: boolean; ed: boolean }> = [];
  const { deps } = makeDeps({});
  const n = registerChangelogBackendCommands(
    (c) => got.push({ id: c.id, cb: typeof c.callback === "function", ed: typeof c.editorCallback === "function" }),
    deps,
  );
  assert.equal(n, 17);
  assert.equal(got.length, 17);
  for (const g of got) {
    assert.equal(g.cb, true, `${g.id} 没有 callback`);
    assert.equal(g.ed, false, `${g.id} 不该用 editorCallback`);
  }
});

test("后端未就绪：三条依赖 changeSource 的命令各给一句「后端未就绪」，不静默", async () => {
  const { notices, deps } = makeDeps({ app: {}, settings: {}, store: { getState: () => ({}) } });
  await spec("open-daily-report").run(deps);
  await spec("export-incremental-staging").run(deps);
  await spec("open-repo-diff").run(deps);
  assert.deepEqual(notices, ["后端未就绪", "后端未就绪", "后端未就绪"]);
});

test("open-file-history：没有活动 Markdown 文件时先提示，不要求后端", async () => {
  const { notices, deps } = makeDeps({
    app: { workspace: { getActiveViewOfType: () => null } },
    settings: {},
    store: {},
  });
  await spec("open-file-history").run(deps);
  assert.equal(notices[0], "请先打开一个 Markdown 文件");
});

test("索引体检：读 snapshot.diagnose 并念出健康结论（只读，不写盘）", async () => {
  const { notices, deps } = makeDeps({
    app: { vault: { adapter: {} } },
    settings: { storageDir: "cache/changelog/" },
    store: {},
    snapshot: {
      diagnose: async () => ({
        healthy: true,
        corruptBuckets: 0,
        recoveredCount: 0,
        fileCount: 12,
        journalLines: 3,
      }),
    },
  });
  await spec("index-health-check").run(deps);
  assert.match(notices[0], /索引健康 ✅/);
  assert.match(notices[0], /已索引文件 12/);
  assert.match(notices[0], /增量 journal 3 行/);
});

test("索引体检：diagnose 抛错时变成一句可读的失败提示，不把异常抛给命令面板", async () => {
  const { notices, deps } = makeDeps({
    app: { vault: { adapter: {} } },
    settings: { storageDir: "cache/changelog/" },
    store: {},
    snapshot: {
      diagnose: async () => {
        throw new Error("boom");
      },
    },
  });
  await spec("index-health-check").run(deps);
  assert.match(notices[0], /索引体检失败/);
});

test("清理冗余备份：adapter 不可用时收敛成一句失败提示（不抛）", async () => {
  const { notices, deps } = makeDeps({ app: { vault: {} }, settings: { storageDir: "cache/changelog/" } });
  await spec("clean-redundant-backups").run(deps);
  assert.match(notices[0], /清理备份失败|没有需要清理/);
});
