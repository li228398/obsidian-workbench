/**
 * 章节评分标记「（★5）」回归护栏（2026-11-10）。
 *
 * 最重要的一条：用户自有的「（1）」「（A）」绝不能被当评分剥掉 ——
 * 「（1）」在用户的笔记里代表「第几部分」，误伤会直接改坏标题语义。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    formatScoreMark,
    parseScoreMark,
    isExcludedMark,
    stripScoreMark,
    withScoreMark,
    hasScoreMark,
} from "../section-score-markup";
import { normalize } from "../utils";
import { normalizeSectionTitle } from "../section-score";
import { isScoreOnlyRename } from "../heading-relink-detect";

test("评分标记：生成 / 解析 / 剥离", () => {
    assert.equal(formatScoreMark(5), "（★5）");
    assert.equal(formatScoreMark(4.6), "（★5）", "整数档四舍五入");
    assert.equal(formatScoreMark(9), "（★6）", "越界夹紧");

    assert.equal(parseScoreMark("方法（★5）"), 5);
    assert.equal(parseScoreMark("方法 （★ 5 ）"), 5, "容忍空格");
    assert.equal(parseScoreMark("方法(★3)"), 3, "容忍半角括号");
    assert.equal(parseScoreMark("方法"), null);
    assert.equal(parseScoreMark("方法（1）"), null, "用户分部标记不算评分");

    assert.equal(stripScoreMark("方法（★5）"), "方法");
    assert.equal(stripScoreMark("方法 (★3) "), "方法");
    assert.equal(stripScoreMark("方法（1）"), "方法（1）", "不得误伤分部标记");
    assert.equal(stripScoreMark("方法（A）3万"), "方法（A）3万");
});

test("评分标记：写入 / 替换 / 删除", () => {
    assert.equal(withScoreMark("方法", 5), "方法（★5）");
    assert.equal(withScoreMark("方法（★3）", 5), "方法（★5）", "替换而不是叠加");
    assert.equal(withScoreMark("方法（★5）", null), "方法", "删除回到未评分");
    assert.equal(withScoreMark("方法（1）", 4), "方法（1）（★4）", "保留用户分部标记");
    assert.equal(withScoreMark("方法", "exclude"), "方法（★×）");
    assert.equal(isExcludedMark("方法（★×）"), true);
    assert.equal(parseScoreMark("方法（★×）"), null, "不相关不当作分数");
    assert.equal(hasScoreMark("方法"), false);
});

test("归一化必须剥离评分标记：否则同名标题会认不出来", () => {
    assert.equal(normalize("方法（★5）"), normalize("方法"));
    assert.equal(normalize("方法（★×）"), normalize("方法"));
    assert.equal(normalizeSectionTitle("## 方法（★5）"), normalizeSectionTitle("## 方法"));
    // 用户自有的分部标记仍参与区分
    assert.notEqual(normalize("方法（1）"), normalize("方法"));
});

test("打分不算标题改名：不能因此弹「是否更新链接」", () => {
    const r = (oldTitle: string, newTitle: string) =>
        isScoreOnlyRename({ path: "a.md", line: 1, oldTitle, newTitle });

    assert.equal(r("方法", "方法（★5）"), true, "首次打分");
    assert.equal(r("方法（★5）", "方法（★3）"), true, "改分");
    assert.equal(r("方法（★5）", "方法"), true, "撤分");
    assert.equal(r("方法", "新方法（★5）"), false, "真改名仍要触发链接更新询问");
    assert.equal(r("方法（1）", "方法（2）"), false, "用户自己的分部标记变更属于改名");
});
