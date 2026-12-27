// 收藏库批量回导（2026-12-27）：合并判重 / 元数据更新 / 覆盖重建 / 空备份不清空
import test from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { BookmarkStore } = await import("../modules/outline/ports/03/bookmark-store.ts");

function makeStore(): InstanceType<typeof BookmarkStore> {
  const app = {
    vault: {
      configDir: ".obsidian",
      adapter: {
        write: async () => {},
        mkdir: async () => {},
        exists: async () => false,
        read: async () => "",
      },
    },
  };
  const store = new BookmarkStore(app as never, { id: "test", dir: ".obsidian/plugins/test" } as never);
  store.syncBackupConfig(false, "");
  return store;
}

const baseEntry = {
  filePath: "项目/写作.md",
  title: "大纲标题",
  coreTitle: "大纲标题",
  level: 2,
  line: 5,
  ancestorTitles: ["父标题"],
  contentFingerprint: "fp1",
  occurrence: 0,
  wordCount: 10,
};

test("批量回导：合并模式按「文件+coreTitle+occurrence」判重，新条目按分组路径建组，已有条目按备份时间更新元数据", () => {
  const store = makeStore();
  const r1 = store.importBookmarkEntries([
    {
      ...baseEntry,
      id: "bk-1",
      groupPath: ["项目", "写作"],
      note: "旧备注",
      displayName: "别名",
      readState: "reading",
      progress: 50,
      updatedAt: 1000,
    },
  ]);
  assert.deepEqual(r1, { added: 1, updated: 0, skipped: 0, groupsCreated: 2, removed: 0 });
  assert.equal(store.listAllBookmarks().length, 1);
  const first = store.listAllBookmarks()[0];
  assert.equal(first.id, "bk-1");
  assert.equal(first.note, "旧备注");
  assert.equal(first.displayName, "别名");
  assert.equal(first.readState, "reading");
  assert.equal(first.progress, 50);
  assert.equal(first.status, "ok");
  assert.deepEqual(store.getRoot().children.map((c) => c.title), ["项目"]);
  const project = store.getRoot().children[0];
  assert.equal(project.type, "group");
  if (project.type === "group") assert.deepEqual(project.children.map((c) => c.title), ["写作"]);

  // 同锚点再次导入（备份时间更晚）：不新增、不改动原分组，只更新元数据
  const r2 = store.importBookmarkEntries([
    {
      ...baseEntry,
      id: "bk-2",
      groupPath: ["另一个分组"],
      note: "新备注",
      progress: 80,
      updatedAt: Date.now() + 10_000,
    },
  ]);
  assert.equal(r2.added, 0);
  assert.equal(r2.updated, 1);
  assert.equal(r2.groupsCreated, 0);
  assert.equal(store.listAllBookmarks().length, 1);
  const after = store.listAllBookmarks()[0];
  assert.equal(after.id, "bk-1", "已存在条目保留原 id 与原分组");
  assert.equal(after.note, "新备注");
  assert.equal(after.progress, 80);
  assert.equal(after.displayName, undefined, "备份里没有别名时清除旧别名");
  assert.deepEqual(store.getRoot().children.map((c) => c.title), ["项目"]);

  // 备份时间早于现有记录：不倒退
  const r3 = store.importBookmarkEntries([
    { ...baseEntry, groupPath: [], note: "很旧的备注", updatedAt: 1 },
  ]);
  assert.equal(r3.skipped, 1);
  assert.equal(store.listAllBookmarks()[0].note, "新备注");
});

test("批量回导：覆盖模式清空旧树并按备份重建；备份里可复用原 id；空备份不会清空", () => {
  const store = makeStore();
  store.importBookmarkEntries([
    { ...baseEntry, id: "old-1", groupPath: ["旧分组"], note: "A" },
    { ...baseEntry, id: "old-2", coreTitle: "另一标题", title: "另一标题", line: 20, groupPath: ["旧分组"], note: "B" },
  ]);
  assert.equal(store.listAllBookmarks().length, 2);

  const r = store.importBookmarkEntries(
    [
      {
        ...baseEntry,
        id: "old-1",
        title: "新标题",
        coreTitle: "新标题",
        line: 9,
        groupPath: ["覆盖后"],
        note: "恢复",
      },
    ],
    { replace: true },
  );
  assert.equal(r.added, 1);
  assert.equal(r.removed, 3, "旧树含 2 书签 + 1 个旧分组节点；分组节点也计入移除");
  assert.equal(store.listAllBookmarks().length, 1);
  const only = store.listAllBookmarks()[0];
  assert.equal(only.id, "old-1");
  assert.equal(only.title, "新标题");
  assert.equal(only.note, "恢复");
  assert.deepEqual(store.getRoot().children.map((c) => c.title), ["覆盖后"]);

  // 空列表 + 覆盖：直接拒绝，现有收藏不受影响
  const guard = store.importBookmarkEntries([], { replace: true });
  assert.deepEqual(guard, { added: 0, updated: 0, skipped: 0, groupsCreated: 0, removed: 0 });
  assert.equal(store.listAllBookmarks().length, 1);
});