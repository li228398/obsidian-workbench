/**
 * E-3b（2026-12-06）：相似聚类把「每对现切 bigram」改成「按 bucket 预切一次」之后，
 * dice 结果必须与原来**逐位一致**。
 *
 * 这里对拍的是 `diceCoefficient(a,b)`（原路径）与 `diceFromBigrams(a,b,bigramsOf(a),bigramsOf(b))`
 * （聚类的实际调用方式）：固定用例（相等 / 空串 / 单字符 / 中英混排 / 重复 bigram）+ 500 组随机对拍，
 * 并要求 |差| === 0 且完全相同（含 0 与 1 的边界）。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { diceCoefficient, diceFromBigrams, bigramsOf } from "../utils";

const quote = (a: string, b: string) => {
    const p = diceFromBigrams(a, b, bigramsOf(a), bigramsOf(b));
    const n = diceCoefficient(a, b);
    assert.equal(p, n, `precomputed≠plain for ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    return p;
};

test("dice 预切 bigram：固定用例与逐对重切完全一致", () => {
    const cases: Array<[string, string]> = [
        ["", ""],
        ["", "苹果"],
        ["a", "a"],
        ["a", "b"],
        ["苹", "苹果"],
        ["苹果手机", "苹果手机"],
        ["苹果手机", "苹果电脑"],
        ["复盘的四层结构", "复盘的四层结构（上）"],
        ["AI 时代的笔记法", "ai 时代的笔记法"],
        ["重复重复重复", "重复重复"],
        ["联邦司法", "联邦司法体系"],
    ];
    for (const [a, b] of cases) {
        const v = quote(a, b);
        assert.ok(v >= 0 && v <= 1, `dice 越界: ${v}`);
    }
    // 相等串恒为 1，完全无关的中文串为 0
    assert.equal(quote("苹果", "苹果"), 1);
    assert.equal(quote("苹果", "香蕉"), 0);
    // 对称
    assert.equal(quote("苹果手机", "苹果电脑"), quote("苹果电脑", "苹果手机"));
});

test("dice 预切 bigram：随机标题对 500 组对拍差值为 0", () => {
    const pool = "苹果手机电脑笔记方法复盘结构体系联邦司法大纲森林记忆高亮块插件性能优化";
    let seed = 20261206;
    const rnd = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
    };
    const randTitle = () => {
        const len = 1 + Math.floor(rnd() * 8);
        let s = "";
        for (let i = 0; i < len; i++) s += pool[Math.floor(rnd() * pool.length)];
        return s;
    };
    let nonzero = 0;
    for (let i = 0; i < 500; i++) {
        const v = quote(randTitle(), randTitle());
        if (v > 0) nonzero++;
    }
    assert.ok(nonzero > 0, "随机样本应当出现命中的情况");
});
