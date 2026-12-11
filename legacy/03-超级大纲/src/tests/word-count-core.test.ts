/**
 * 三插件字数口径护栏（2026-11-16）。
 *
 * 为什么期望值写死而不是"算一遍再断言"：这些数字是三个插件共用的对外口径，
 * 一旦有人改了正则（比如把数字也算进中文、把 `\w` 换成更宽的定义），
 * 用户会在三个插件里看到三个不同的字数。写死才能把"悄悄改口径"挡在门外。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    countChineseChars,
    countEnglishWords,
    countTextWords,
    countWords,
    formatWordCount,
} from "../word-count-core";

/** 中英混排样本：汉字 12 个、英文/数字词 6 个 */
const SAMPLE = "知识管理 2026 实践：Zettelkasten 与 PARA 方法。\n第二行 abc def 123";

test("中文字数：只数汉字，标点 / 数字 / 拉丁字母一律不计", () => {
    assert.equal(countChineseChars(SAMPLE), 12);
    assert.equal(countChineseChars(""), 0);
    assert.equal(countChineseChars("abc 123 !!! 。，、"), 0);
    assert.equal(countChineseChars("汉字"), 2);
});

test("英文字数：按单词计，数字串算一个词", () => {
    assert.equal(countEnglishWords(SAMPLE), 6);
    assert.equal(countEnglishWords(""), 0);
    assert.equal(countEnglishWords("don't stop"), 3); // don / t / stop
    assert.equal(countEnglishWords("汉字"), 0); // 汉字不属于 \w
});

test("countWords 两档与底层函数严格一致（不另立口径）", () => {
    assert.equal(countWords(SAMPLE, "chinese"), countChineseChars(SAMPLE));
    assert.equal(countWords(SAMPLE, "english"), countEnglishWords(SAMPLE));
    assert.equal(countWords(SAMPLE, "chinese"), 12);
    assert.equal(countWords(SAMPLE, "english"), 6);
});

test("混合口径 = 中文 + 英文，避免全英文笔记显示 0 字", () => {
    assert.equal(countTextWords(SAMPLE), 18);
    assert.equal(countTextWords("pure english words here"), 4);
    assert.equal(countTextWords("纯中文"), 3);
});

test("formatWordCount：万以下原样、过万换算、百万以上不保留小数", () => {
    assert.equal(formatWordCount(0), "");
    assert.equal(formatWordCount(-5), "");
    assert.equal(formatWordCount(NaN), "");
    assert.equal(formatWordCount(1), "1 字");
    assert.equal(formatWordCount(9999), "9999 字");
    assert.equal(formatWordCount(10000), "1.0 万字");
    assert.equal(formatWordCount(123456), "12.3 万字");
    assert.equal(formatWordCount(1000000), "100 万字");
    assert.equal(formatWordCount(1234567), "123 万字");
});

test("跨插件契约：口径常量不随实现漂移（改这里 = 三插件同改）", () => {
    // 若这条挂了，说明有人改了字数的正则或取整规则。
    // 改之前请先读 word-count-core.ts 头部的「三处同改」清单。
    const mixed = "中文abc";
    assert.equal(countChineseChars(mixed), 2);
    assert.equal(countEnglishWords(mixed), 1);
    assert.equal(countTextWords(mixed), 3);
});
