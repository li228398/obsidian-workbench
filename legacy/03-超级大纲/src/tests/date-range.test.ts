/** 日期范围筛选（错误日志自定义日期复制）纯逻辑回归护栏 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    dayBounds, dateToStr, shiftDayStr, resolveRange, inRange, rangeLabel, parseLocaleTimestamp,
} from "../date-range";

const d = (s: string): number => dayBounds(s)!.from;

test("dayBounds 取本地日起止且非法日期返回 null", () => {
    const b = dayBounds("2026-12-01")!;
    assert.equal(b.to - b.from, 86_399_999);
    assert.equal(dayBounds("bad"), null);
    assert.equal(dateToStr(new Date(b.from)), "2026-12-01");
});

test("shiftDayStr 跨月正确", () => {
    assert.equal(shiftDayStr("2026-12-01", -1), "2026-11-30");
    assert.equal(shiftDayStr("2026-01-01", -1), "2025-12-31");
});

test("预设 today / 7d / 30d 覆盖正确天数", () => {
    const today = dateToStr(new Date());
    const r7 = resolveRange("7d");
    assert.equal(dateToStr(new Date(r7.from!)), shiftDayStr(today, -6));
    assert.equal(dateToStr(new Date(r7.to!)), today);
    const r30 = resolveRange("30d");
    assert.equal(dateToStr(new Date(r30.from!)), shiftDayStr(today, -29));
});

test("自定义只填一端：另一端不限制", () => {
    const r = resolveRange("custom", "2026-12-01", "");
    assert.equal(inRange(d("2026-12-01"), r), true);
    assert.equal(inRange(d("2026-11-30"), r), false);
    assert.equal(inRange(d("2027-01-01"), r), true);
    assert.equal(rangeLabel(r), "2026-12-01 ~ 至今");
});

test("自定义起止含边界，越界被排除", () => {
    const r = resolveRange("custom", "2026-12-01", "2026-12-03");
    assert.equal(inRange(dayBounds("2026-12-01")!.from, r), true);
    assert.equal(inRange(dayBounds("2026-12-03")!.to, r), true);
    assert.equal(inRange(dayBounds("2026-12-03")!.to + 1, r), false);
    assert.equal(inRange(dayBounds("2026-11-30")!.to, r), false);
});

test("parseLocaleTimestamp 解析 zh-CN 时间文本", () => {
    const t = parseLocaleTimestamp("2026/12/1 22:51:28");
    assert.notEqual(t, null);
    assert.equal(dateToStr(new Date(t!)), "2026-12-01");
    assert.equal(parseLocaleTimestamp(""), null);
});
