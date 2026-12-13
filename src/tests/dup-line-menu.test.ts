// M3-58：「文档内重复大纲」角标菜单的单测。
//
// 这条能力此前的失败方式最安静：搬迁件里是 `plugin.openDuplicateLineMenu?.()`，
// 桥里没有这一项时可选链直接跳过 —— 用户点「×N」角标什么都不发生，不报错、不崩溃，
// 视图 51/51 冒烟照样全绿。所以这里钉的是**菜单内容本身**：
//   1. 开关关了不弹、索引没就绪给提示、只此一处不弹；
//   2. 各处逐处平铺（不用子菜单），超过 12 处折叠成一行提示；
//   3. 忽略/取消忽略按当前状态二选一，点下去会刷新装饰；
//   4. 「收藏此标题」的三种结果（成功/已存在/失败）文案分开。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

// 必须动态导入：静态 import 会在 hook 之前被提升求值，`obsidian` 裸包当场 resolve 失败。
const { openDuplicateLineMenu } = await import("../modules/outline/dup-line-menu.ts");
import type { HeadingInfo } from "../modules/outline/ports/03/types.ts";

function info(filePath: string, line: number, original = "台地地形分布", coreTitle = "台地地形"): HeadingInfo {
  return {
    filePath,
    original,
    coreTitle,
    level: 2,
    position: { startLine: line, startCol: 0, endLine: line, endCol: 6 },
    wordCount: 6,
  } as unknown as HeadingInfo;
}

function fakeEnv(overrides: Partial<Parameters<typeof openDuplicateLineMenu>[0]> = {}) {
  const calls = { opened: [] as Array<[string, number]>, browser: 0, refreshed: 0, ignored: [] as string[], unignored: [] as string[], notices: [] as string[] };
  const dup = [info("甲.md", 3), info("乙.md", 9), info("丙.md", 20)];
  const env: Parameters<typeof openDuplicateLineMenu>[0] = {
    isEnabled: () => true,
    idx: {
      isReady: () => true,
      getHeadingAtCursorForBookmark: () => info("甲.md", 3),
      getExactDuplicates: () => dup,
      isIgnored: () => false,
    },
    openAt: async (p, l) => {
      calls.opened.push([p, l]);
    },
    openBrowser: async () => {
      calls.browser += 1;
    },
    isIgnored: () => false,
    ignore: async (i) => {
      calls.ignored.push(i.coreTitle);
    },
    unignore: async (c) => {
      calls.unignored.push(c);
    },
    addBookmark: () => ({ ok: true }),
    notify: (m) => calls.notices.push(m),
    refreshMarks: () => {
      calls.refreshed += 1;
    },
    ...overrides,
  };
  return { env, calls };
}

const lastMenu = () => (globalThis as any).__lastMenu;

test("重复角标菜单：开关关了就不弹", () => {
  const { env } = fakeEnv({ isEnabled: () => false });
  assert.equal(openDuplicateLineMenu(env, "甲.md", 3, 10, 20), false);
});

test("重复角标菜单：索引没就绪给一条提示，不静默", () => {
  const { env, calls } = fakeEnv({
    idx: { isReady: () => false, getHeadingAtCursorForBookmark: () => null, getExactDuplicates: () => [], isIgnored: () => false },
  });
  assert.equal(openDuplicateLineMenu(env, "甲.md", 3, 10, 20), false);
  assert.match(calls.notices[0] ?? "", /索引尚未就绪/);
});

test("重复角标菜单：只此一处不弹（角标本身不会出现，属于防御）", () => {
  const { env } = fakeEnv({
    idx: { isReady: () => true, getHeadingAtCursorForBookmark: () => info("甲.md", 3), getExactDuplicates: () => [info("甲.md", 3)], isIgnored: () => false },
  });
  assert.equal(openDuplicateLineMenu(env, "甲.md", 3, 10, 20), false);
});

test("重复角标菜单：第一行给出总数与本文档数，其它各处逐处平铺且点得动", () => {
  const { env, calls } = fakeEnv();
  assert.equal(openDuplicateLineMenu(env, "甲.md", 3, 10, 20), true);

  const menu = lastMenu();
  const head = menu.items[0];
  assert.equal(head.disabled, true, "第一行是信息行，不可点");
  assert.match(head.title, /全文库 3 处/);
  assert.match(head.title, /本文档 1 处/);

  const row = menu.findItem("乙 · 第 10 行");
  assert.ok(row, "跨文件那处要带文件名与行号（行号是 1 基显示，文件名去掉 .md）");
  row.onClickHandler();
  assert.deepEqual(calls.opened, [["乙.md", 9]], "点哪行跳哪行，落到 0 基行号");

  assert.ok(menu.findItem("复制 Obsidian 链接"));
  assert.ok(menu.findItem("收藏此标题"));
  assert.ok(menu.findItem("在重复浏览器中查看全部"));
});

test("重复角标菜单：超过 12 处折叠成一行提示，不再平铺", () => {
  const many = Array.from({ length: 30 }, (_, i) => info(`文件${i}.md`, i));
  const { env } = fakeEnv({
    idx: { isReady: () => true, getHeadingAtCursorForBookmark: () => info("甲.md", 3), getExactDuplicates: () => many, isIgnored: () => false },
  });
  openDuplicateLineMenu(env, "甲.md", 3, 10, 20);
  const menu = lastMenu();
  const overflow = menu.items.find((i: any) => /还有 \d+ 处/.test(i.title ?? ""));
  assert.ok(overflow, "超出部分必须给一行提示兜底");
  assert.match(overflow.title, /还有 18 处/);
});

test("重复角标菜单：未忽略时给「忽略」，点了会写清单并重画装饰", async () => {
  const { env, calls } = fakeEnv();
  openDuplicateLineMenu(env, "甲.md", 3, 10, 20);
  const item = lastMenu().findItem("忽略此标题（不再计入重复）");
  assert.ok(item);
  item.onClickHandler();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls.ignored, ["台地地形"]);
  assert.equal(calls.refreshed, 1, "忽略后不重画，正文装饰还停在正常态");
});

test("重复角标菜单：已忽略时给「取消忽略」，不再显示忽略项", async () => {
  const { env, calls } = fakeEnv({ isIgnored: () => true });
  openDuplicateLineMenu(env, "甲.md", 3, 10, 20);
  const menu = lastMenu();
  assert.equal(menu.findItem("忽略此标题（不再计入重复）"), undefined);
  menu.findItem("取消忽略此标题").onClickHandler();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls.unignored, ["台地地形"]);
});

test("重复角标菜单：收藏三种结果文案分开，不许一律说「收藏失败」", () => {
  const cases: Array<[Parameters<typeof openDuplicateLineMenu>[0]["addBookmark"], RegExp]> = [
    [() => ({ ok: true }), /已收藏/],
    [() => ({ ok: false, reason: "duplicate" }), /已在收藏夹中/],
    [() => ({ ok: false }), /收藏失败/],
  ];
  for (const [addBookmark, expected] of cases) {
    const { env, calls } = fakeEnv({ addBookmark });
    openDuplicateLineMenu(env, "甲.md", 3, 10, 20);
    lastMenu().findItem("收藏此标题").onClickHandler();
    assert.match(calls.notices.at(-1) ?? "", expected);
  }
});
