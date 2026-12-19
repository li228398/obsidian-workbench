import { test } from "node:test";
import assert from "node:assert/strict";

import { seasonOfDate, seasonOfMonth, seasonForView, markSeasonForView } from "../core/tokens/season.ts";

test("五季月份映射：3-5 春 / 6 夏 / 7-8 长夏 / 9-11 秋 / 12-2 冬", () => {
  assert.equal(seasonOfMonth(1), "winter");
  assert.equal(seasonOfMonth(2), "winter");
  assert.equal(seasonOfMonth(3), "spring");
  assert.equal(seasonOfMonth(5), "spring");
  assert.equal(seasonOfMonth(6), "summer");
  assert.equal(seasonOfMonth(7), "changxia");
  assert.equal(seasonOfMonth(8), "changxia");
  assert.equal(seasonOfMonth(9), "autumn");
  assert.equal(seasonOfMonth(11), "autumn");
  assert.equal(seasonOfMonth(12), "winter");
});

test("五季月份映射：非法月份回退 winter", () => {
  assert.equal(seasonOfMonth(0), "winter");
  assert.equal(seasonOfMonth(13), "winter");
  assert.equal(seasonOfMonth(Number.NaN), "winter");
});

test("五季日期映射：按本地月份判定", () => {
  assert.equal(seasonOfDate(new Date(2026, 11, 17)), "winter");
  assert.equal(seasonOfDate(new Date(2026, 3, 1)), "spring");
  assert.equal(seasonOfDate(new Date(2026, 5, 15)), "summer");
  assert.equal(seasonOfDate(new Date(2026, 6, 15)), "changxia");
  assert.equal(seasonOfDate(new Date(2026, 9, 1)), "autumn");
});

test("风格统一：knowledge→秋 / outline→冬，全模块固定不随月漂移", () => {
  assert.equal(seasonForView("memory-eco-view"), "autumn");
  assert.equal(seasonForView("writing-desk-view"), "autumn");
  assert.equal(seasonForView("flomo-view"), "autumn");
  assert.equal(seasonForView("outline-board-view"), "winter");
  assert.equal(seasonForView("link-health-view"), "winter");
  assert.equal(seasonForView("book-entry-view"), "winter");
  assert.equal(seasonForView("outline-health-center-view"), "winter"); // outline 优先，别被 knowledge 的 health-center 抢走
});

test("风格统一：changelog 三季——阅读春 / 数据夏 / 时间长夏，含既定 home=夏 卡片=春", () => {
  assert.equal(seasonForView("vault-changelog-bookshelf"), "spring");
  assert.equal(seasonForView("vault-changelog-card-workspace"), "spring");
  assert.equal(seasonForView("vault-changelog-dashboard"), "summer");
  assert.equal(seasonForView("vault-changelog-home"), "summer");
  assert.equal(seasonForView("vault-changelog-calendar"), "changxia");
  assert.equal(seasonForView("vault-changelog-reading-calendar"), "changxia");
});

test("风格统一：markSeasonForView 按视图挂固定季节", () => {
  const el = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
  assert.equal(markSeasonForView(el, "memory-eco-view"), "autumn");
  assert.equal(el.dataset.season, "autumn");
});