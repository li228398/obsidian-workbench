import { test } from "node:test";
import assert from "node:assert/strict";

import { seasonOfDate, seasonOfMonth } from "../core/tokens/season.ts";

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