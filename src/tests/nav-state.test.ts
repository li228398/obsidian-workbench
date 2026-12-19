// P3-2 单测：导航弹窗的纯规则（core/views/nav-state.ts）
//
// 这三条都是"看起来只是界面"，实际最容易悄悄坏掉的：
//   ① 搜索只筛不改表 —— 51 条全量地图不能被筛少；
//   ② 最近/图钉是界面状态，盘上的坏值不能进内存（state 没有 schema）；
//   ③ 图钉满额时不挤掉已有的（用户钉的东西不能被新钉顶掉）。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  NAV_MODAL_FAVS_MAX,
  NAV_PINS_MAX,
  NAV_RECENT_MAX,
  datelineText,
  functionModalOf,
  navHitOf,
  normalizeModalFavIds,
  normalizeViewIds,
  pushRecent,
  searchFunctionModal,
  searchNav,
  toggleModalFav,
  togglePin,
} from "../core/views/nav-state.ts";
import { FUNCTION_CATALOG } from "../core/views/function-menu-catalog.ts";
import { NAV } from "../core/views/nav.ts";

const firstId = NAV[0]!.groups[0]!.views[0]!.id;

test("搜索：命中 label / 说明 / 分组 / 模块名，可跨模块", () => {
  const byLabel = searchNav("首页");
  assert.ok(byLabel.length >= 1);
  assert.ok(byLabel.some((h) => h.view.id === firstId));

  const byModule = searchNav("知识花园");
  assert.ok(byModule.length >= 10, `按模块名搜应命中 02 的多数视图，实得 ${byModule.length}`);
  assert.ok(byModule.every((h) => h.moduleId === "knowledge"));

  assert.equal(searchNav("   ").length, 0);
  assert.equal(searchNav("不存在的视图名").length, 0);
});

test("normalizeViewIds：丢未知 id、丢重复、丢非字符串", () => {
  assert.deepEqual(normalizeViewIds(undefined), []);
  assert.deepEqual(normalizeViewIds("vault-changelog-home"), []);
  assert.deepEqual(
    normalizeViewIds(["not-a-view", firstId, firstId, 42, null]),
    [firstId],
  );
});

test("最近：新打的排最前，去重，超上限截尾", () => {
  const list = pushRecent([firstId], firstId);
  assert.deepEqual(list, [firstId]);

  const ids = NAV.flatMap((m) => m.groups.flatMap((g) => g.views.map((v) => v.id)));
  const many = pushRecent(ids.slice(0, 10), ids[10]!);
  assert.equal(many.length, NAV_RECENT_MAX);
  assert.equal(many[0], ids[10]);
  assert.deepEqual(many, [ids[10], ids[0], ids[1], ids[2], ids[3], ids[4]]);
  assert.ok(!many.includes(ids[9]), "第 10 条应被截尾");
});

test("图钉：点一次加、再点去；满额不挤掉已有的", () => {
  const add = togglePin([], firstId);
  assert.deepEqual(add, { list: [firstId], pinned: true });
  const remove = togglePin(add.list, firstId);
  assert.deepEqual(remove, { list: [], pinned: false });

  const full = Array.from({ length: NAV_PINS_MAX }, (_, i) => NAV[0]!.groups.flatMap((g) => g.views)[i]!.id);
  const extra = NAV.flatMap((m) => m.groups.flatMap((g) => g.views)).find((v) => !full.includes(v.id))!;
  const overflow = togglePin(full, extra.id);
  assert.equal(overflow.pinned, false);
  assert.deepEqual(overflow.list, full);
});

test("navHitOf：已知 id 能还原模块与分组；脏 id 返回 null", () => {
  const hit = navHitOf(firstId);
  assert.ok(hit);
  assert.equal(hit?.moduleId, "changelog");
  assert.equal(navHitOf("not-a-view"), null);
});

test("datelineText：日报日期栏格式稳定（YYYY.MM.DD 星期X · 共 N 条）", () => {
  // 固定参考时间：2026-12-14 是星期一
  const fixed = new Date(2026, 11, 14, 10, 0, 0);
  assert.equal(datelineText(52, fixed), "2026.12.14 星期一 · 共 52 条");
  const d2 = new Date(2026, 0, 3, 9, 0, 0); // 星期六
  assert.equal(datelineText(29, d2), "2026.01.03 星期六 · 共 29 条");
});

test("模态页面：搜索、收藏规范化与满额护栏", () => {
  const hits = searchFunctionModal("随机漫游");
  assert.ok(hits.some((e) => e.id === "random-note"));
  assert.equal(searchFunctionModal("   ").length, 0);

  const first = FUNCTION_CATALOG[0]!.id;
  assert.deepEqual(normalizeModalFavIds(["bad-id", first, first, 42]), [first]);

  const add = toggleModalFav([], first);
  assert.deepEqual(add, { list: [first], fav: true });
  assert.deepEqual(toggleModalFav(add.list, first), { list: [], fav: false });

  const full = FUNCTION_CATALOG.slice(0, NAV_MODAL_FAVS_MAX).map((e) => e.id);
  const extra = FUNCTION_CATALOG[NAV_MODAL_FAVS_MAX]?.id;
  if (extra) {
    const overflow = toggleModalFav(full, extra);
    assert.equal(overflow.fav, false);
    assert.deepEqual(overflow.list, full);
  }
  assert.equal(functionModalOf(first)?.id, first);
  assert.equal(functionModalOf("bad-id"), null);
});
