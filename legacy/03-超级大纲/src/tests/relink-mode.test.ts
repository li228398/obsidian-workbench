import { test } from "node:test";
import * as assert from "node:assert/strict";
import { resolveRelinkMode } from "../relink-mode";

test("relink-mode：新三档字段直接生效", () => {
    assert.equal(resolveRelinkMode({ relinkOnHeadingRename: "ask" }), "ask");
    assert.equal(resolveRelinkMode({ relinkOnHeadingRename: "auto" }), "auto");
    assert.equal(resolveRelinkMode({ relinkOnHeadingRename: "off" }), "off");
});

test("relink-mode：只有旧布尔字段时 false → off（当年就是关闭监听）", () => {
    assert.equal(resolveRelinkMode({ relinkAskOnHeadingRename: false }), "off");
    assert.equal(resolveRelinkMode({ relinkAskOnHeadingRename: true }), "ask");
});

test("relink-mode：什么都没有 / 非法值 → ask", () => {
    assert.equal(resolveRelinkMode({}), "ask");
    assert.equal(resolveRelinkMode(null), "ask");
    assert.equal(resolveRelinkMode({ relinkOnHeadingRename: "whatever" }), "ask");
});

test("relink-mode：新字段优先于旧字段", () => {
    assert.equal(resolveRelinkMode({ relinkOnHeadingRename: "auto", relinkAskOnHeadingRename: false }), "auto");
});
