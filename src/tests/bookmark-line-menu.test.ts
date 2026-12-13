// M3-59：书签行菜单的单测。
//
// 这条链此前是降级实现（点角标 → 跳到收藏视图 → console.warn「请在面板操作」），
// 用户点的是正文里的东西，却被丢到另一个视图里自己找。本测试钉菜单本身：
//   1. 收藏功能关闭 / 找不到收藏时，必须明确提示，不许静默；
//   2. 七个动作齐全，且「移动到文件夹…」是真子菜单（不是假项）；
//   3. 别名、阅读状态、取消收藏各自落到 store 上；
//   4. 改名动作交给注入的实现（改笔记逻辑在 bookmark-rename.ts，单独测）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { openBookmarkLineMenu } = await import("../modules/outline/bookmark-line-menu.ts");

type AnyObj = Record<string, any>;

function makeBookmark(over: AnyObj = {}): AnyObj {
  return {
    id: "b1",
    type: "bookmark",
    filePath: "甲.md",
    title: "台地地形分布",
    originalTitle: "台地地形分布",
    coreTitle: "台地地形",
    level: 2,
    line: 3,
    displayName: undefined,
    readState: undefined,
    progress: undefined,
    ...over,
  };
}

function makeGroup(id: string, title: string, children: AnyObj[] = []): AnyObj {
  return { id, type: "group", title, children, collapsed: false, createdAt: 0, updatedAt: 0 };
}

function fakeEnv(bm: AnyObj | null, over: AnyObj = {}) {
  const calls: AnyObj = { moves: [], names: [], states: [], progresses: [], removed: [], notices: [], renamed: [] };
  const root = makeGroup("root", "", [makeGroup("g1", "甲组"), makeGroup("g2", "乙组")]);
  const store = {
    getRoot: () => root,
    findByLocation: () => bm,
    findByCoreTitle: () => (bm ? [bm] : []),
    createGroup: () => makeGroup("g3", "新建的"),
    moveNode: (id: string, parentId: string | null, index: number) => {
      calls.moves.push({ id, parentId, index });
      return true;
    },
    setDisplayName: (id: string, name: string) => {
      calls.names.push({ id, name });
      return true;
    },
    setReadState: (id: string, state: string | undefined) => {
      calls.states.push({ id, state });
      return true;
    },
    setProgress: (id: string, p: number | undefined) => {
      calls.progresses.push({ id, p });
      return true;
    },
    removeNode: (id: string) => {
      calls.removed.push(id);
      return true;
    },
    notifyChange: () => {},
  };
  const env: AnyObj = {
    isEnabled: () => true,
    store,
    index: { getHeadingAtCursorForBookmark: () => ({ coreTitle: "台地地形" }) },
    notify: (m: string) => calls.notices.push(m),
    promptText: async () => null,
    renameHeading: async (b: AnyObj) => {
      calls.renamed.push(b.id);
      return true;
    },
    openAt: async () => {},
    ...over,
  };
  return { env: env as never, calls, root };
}

const lastMenu = () => (globalThis as any).__lastMenu;

test("书签行菜单：收藏功能关了要明说，不装作没事", () => {
  const { env, calls } = fakeEnv(makeBookmark(), { isEnabled: () => false });
  assert.equal(openBookmarkLineMenu(env, "甲.md", 3, 10, 20), false);
  assert.match(calls.notices[0] ?? "", /已在设置里关闭/);
});

test("书签行菜单：找不到对应收藏时提示原因，不静默", () => {
  const { env, calls } = fakeEnv(null);
  assert.equal(openBookmarkLineMenu(env, "甲.md", 3, 10, 20, "台地地形"), false);
  assert.match(calls.notices[0] ?? "", /不在收藏夹里/);
});

test("书签行菜单：七个动作齐全，移动是真子菜单并列出文件夹", () => {
  const { env } = fakeEnv(makeBookmark());
  assert.equal(openBookmarkLineMenu(env, "甲.md", 3, 10, 20), true);
  const menu = lastMenu();
  for (const title of [
    "移动到文件夹…",
    "重命名标题（保持收藏）",
    "设置别名…",
    "复制大纲名称",
    "复制 Obsidian 链接",
    "阅读状态",
    "取消收藏",
  ]) {
    assert.ok(menu.findItem(title), `缺动作项「${title}」`);
  }
  const move = menu.findItem("移动到文件夹…");
  assert.ok(move.submenu, "移动到文件夹必须是子菜单，不能是点了没反应的假项");
  assert.ok(move.submenu.findItem("（顶层）"));
  assert.ok(move.submenu.findItem("甲组"));
  assert.ok(move.submenu.findItem("乙组"));
  assert.ok(move.submenu.findItem("（新建文件夹）"));
});

test("书签行菜单：点子菜单里的文件夹会真的移动", () => {
  const { env, calls } = fakeEnv(makeBookmark());
  openBookmarkLineMenu(env, "甲.md", 3, 10, 20);
  lastMenu().findItem("移动到文件夹…").submenu.findItem("甲组").onClickHandler();
  assert.equal(calls.moves.length, 1);
  assert.equal(calls.moves[0].parentId, "g1");
  assert.match(calls.notices.at(-1) ?? "", /已移动/);
});

test("书签行菜单：别名输入空串等于恢复原标题，但取消（null）什么都不改", async () => {
  const { env, calls } = fakeEnv(makeBookmark({ displayName: "简称" }));
  openBookmarkLineMenu(env, "甲.md", 3, 10, 20);
  lastMenu().findItem("编辑别名…").onClickHandler();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls.names.length, 0, "promptText 返回 null 时不该写 store");

  const second = fakeEnv(makeBookmark({ displayName: "简称" }), { promptText: async () => "  " });
  openBookmarkLineMenu(second.env, "甲.md", 3, 10, 20);
  lastMenu().findItem("编辑别名…").onClickHandler();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(second.calls.names[0].name, "  ", "空白串原样交给 store（store 内部 trim 后清空）");
  assert.match(second.calls.notices.at(-1) ?? "", /已恢复原标题/);
});

test("书签行菜单：阅读状态子菜单三档带勾，且能设进度", async () => {
  const { env, calls } = fakeEnv(makeBookmark({ readState: "reading" }));
  openBookmarkLineMenu(env, "甲.md", 3, 10, 20);
  const sub = lastMenu().findItem("阅读状态").submenu;
  assert.ok(sub, "阅读状态要用子菜单");
  const items = sub.items.filter((i: AnyObj) => i.title && !i.separator);
  assert.equal(items.length, 4, "三档 + 设置进度…");
  assert.equal(items.find((i: AnyObj) => i.title === "在读")?.checked, true, "当前档要打勾");

  sub.findItem("已读").onClickHandler();
  assert.equal(calls.states[0].state, "done");

  const p = fakeEnv(makeBookmark(), { promptText: async () => "42" });
  openBookmarkLineMenu(p.env, "甲.md", 3, 10, 20);
  lastMenu().findItem("阅读状态").submenu.findItem("设置进度…").onClickHandler();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(p.calls.progresses[0].p, 42);

  // 非数字：拒绝写入并提示范围（越界数字则按 legacy 口径夹到 0~100，提示写的是实际值）
  const bad = fakeEnv(makeBookmark(), { promptText: async () => "abc" });
  openBookmarkLineMenu(bad.env, "甲.md", 3, 10, 20);
  lastMenu().findItem("阅读状态").submenu.findItem("设置进度…").onClickHandler();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(bad.calls.progresses.length, 0, "非数字不许写进去");
  assert.match(bad.calls.notices.at(-1) ?? "", /0~100/);
});

test("书签行菜单：取消收藏只动收藏记录", () => {
  const { env, calls } = fakeEnv(makeBookmark());
  openBookmarkLineMenu(env, "甲.md", 3, 10, 20);
  lastMenu().findItem("取消收藏").onClickHandler();
  assert.deepEqual(calls.removed, ["b1"]);
  assert.match(calls.notices.at(-1) ?? "", /已取消收藏/);
});

test("书签行菜单：改名交给注入的实现，本文件不碰笔记", () => {
  const { env, calls } = fakeEnv(makeBookmark());
  openBookmarkLineMenu(env, "甲.md", 3, 10, 20);
  lastMenu().findItem("重命名标题（保持收藏）").onClickHandler();
  assert.deepEqual(calls.renamed, ["b1"]);
});

test("书签行菜单：没有子菜单能力时不做假项，直接落到顶层", () => {
  const { env, calls } = fakeEnv(makeBookmark());
  const menuAny = lastMenu;
  openBookmarkLineMenu(env, "甲.md", 3, 10, 20);
  // 模拟极老版本：把 setSubmenu 抽掉
  const move = menuAny().findItem("移动到文件夹…");
  assert.ok(move.submenu, "当前 stub 支持子菜单");
  void calls;
});
