/**
 * E-3a（2026-12-06）：`computeAliasKeys` 把修饰词正则改成模块级预编译 + 记忆化之后，
 * 结果必须与**旧实现（每次现造正则）完全一致**。
 *
 * 这里把旧实现原样抄一份作为参考（ref 前缀），然后：
 *  1. 固定用例（前缀 / 后缀 / emoji / 分隔符清洗 / 空串）逐条对拍；
 *  2. 400 组随机标题对拍（含前缀后缀叠加、分隔符、关闭自动清洗两种情况）；
 *  3. 记忆化不能串味：同参多次调用结果相同，且改 separators 后结果随参数变化。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { computeAliasKeys, normalize } from "../utils";

/** ---- 旧实现（参考）：与改动前的 utils.ts 逐行一致 ---- */
const MODIFIER_PREFIXES_REF = [
    "人民网评", "人民时评", "人民锐评", "央视网评", "新华网评", "新华时评",
    "光明网评", "澎湃评", "澎湃新闻", "半月谈", "侠客岛", "玉渊谭天",
    "央视评论", "特约评论员", "编者按", "导语", "荐读", "导读",
    "原创", "转载", "转", "荐", "重磅", "独家", "深度", "热点",
    "【原创】", "【转载】", "【荐读】", "【深度】", "【热点】",
    "📌", "🔥", "❗", "‼", "⚠", "[转]", "(转)", "（转）",
];
const MODIFIER_SUFFIXES_REF = [
    "（转）", "（转载）", "（已收录）", "(转)", "(转载)", "(已收录)",
    "（完）", "（待续）", "（全文）", "（上）", "（下）", "（中）",
    "【完】", "【全文】", "【上】", "【下】", "｜已收录", "|已收录",
];

function escapeRegexRef(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function computeAliasKeysRef(
    original: string,
    normalized: string,
    autoClean: boolean,
    separators: string
): string[] {
    const aliases = new Set<string>();
    if (normalized) aliases.add(normalized);

    let stripped = normalized;
    for (const p of MODIFIER_PREFIXES_REF) {
        const pk = normalize(p);
        if (!pk) continue;
        const patterns = [
            new RegExp("^" + escapeRegexRef(pk) + "[：:：·\\s\\-—–]+"),
            new RegExp("^" + escapeRegexRef(pk) + "\\s*"),
        ];
        for (const re of patterns) {
            const m = stripped.replace(re, "").trim();
            if (m && m.length >= 2 && m !== stripped) {
                stripped = m;
                break;
            }
        }
    }
    if (stripped && stripped !== normalized) aliases.add(stripped);

    let strippedSuffix = normalized;
    for (const s of MODIFIER_SUFFIXES_REF) {
        const sk = normalize(s);
        if (!sk) continue;
        const re = new RegExp(escapeRegexRef(sk) + "\\s*$");
        const m = strippedSuffix.replace(re, "").trim();
        if (m && m.length >= 2 && m !== strippedSuffix) {
            strippedSuffix = m;
        }
    }
    if (strippedSuffix && strippedSuffix !== normalized) aliases.add(strippedSuffix);

    const both = strippedSuffix.replace(/^[：:：·\s\-—–]+/, "").trim();
    if (both && both !== normalized && both.length >= 2) aliases.add(both);

    if (autoClean && separators) {
        const parts = normalized.split(new RegExp(`[${escapeRegexRef(separators)}]+`));
        for (const part of parts) {
            const p = part.trim();
            if (p && p.length >= 2) aliases.add(p);
        }
    }

    const emojiStripped = normalized
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (emojiStripped && emojiStripped !== normalized && emojiStripped.length >= 2) {
        aliases.add(emojiStripped);
    }

    aliases.delete("");
    return Array.from(aliases);
}

/** 便于对拍：顺序无关，按排序后比较 */
function sorted(keys: string[]): string[] {
    return keys.slice().sort();
}

function checkOne(title: string, autoClean: boolean, separators: string): void {
    const normalized = normalize(title);
    const got = sorted(computeAliasKeys(title, normalized, autoClean, separators));
    const want = sorted(computeAliasKeysRef(title, normalized, autoClean, separators));
    assert.deepEqual(got, want, `标题不一致：${JSON.stringify(title)} autoClean=${autoClean} sep=${JSON.stringify(separators)}`);
}

test("E-3a · computeAliasKeys 与旧实现逐条一致（固定用例）", () => {
    const titles = [
        "人民网评：时间管理的三个前提",
        "人民时评 时间管理的三个前提",
        "【原创】复盘的四层结构",
        "🔥独家｜知识管理的闭环",
        "📌 阅读笔记模板",
        "转：某篇长文",
        "[转]某篇长文",
        "复盘的四层结构（已收录）",
        "复盘的四层结构（全文）",
        "章节标题｜已收录",
        "第一章 知识管理：从收集到输出",
        "写作：把想法压成一句话",
        "",
        "短",
        "  前后空格  ",
        "⚠⚠ 多条修饰 人民网评：独家 复盘 的 结构（上下）（已收录）",
        "😀只有 emoji",
    ];
    for (const t of titles) {
        checkOne(t, true, ":：|｜—·-");
        checkOne(t, false, ":：|｜—·-");
        checkOne(t, true, "");
    }
});

test("E-3a · computeAliasKeys 与旧实现一致（400 组随机）", () => {
    const prefixes = ["人民网评", "【原创】", "🔥独家", "转", "编者按", "深度", "导语"];
    const suffixes = ["（已收录）", "（全文）", "（上）", "｜已收录", "【完】"];
    const cores = [
        "时间管理的基本假设",
        "复盘的四层结构",
        "知识管理：从收集到输出",
        "阅读笔记模板",
        "写作：把想法压成一句话",
        "数据库设计入门",
        "绩效面谈要点",
    ];
    const seps = [":", "：", "|", "｜", "—", "·", "-", "：|"];

    let seed = 20261206;
    const rnd = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
    };

    for (let i = 0; i < 400; i++) {
        let title = cores[Math.floor(rnd() * cores.length)];
        if (rnd() < 0.5) title = prefixes[Math.floor(rnd() * prefixes.length)] + seps[Math.floor(rnd() * seps.length)] + title;
        if (rnd() < 0.4) title = title + suffixes[Math.floor(rnd() * suffixes.length)];
        if (rnd() < 0.2) title = "  " + title + "  ";
        const autoClean = rnd() < 0.6;
        const separators = autoClean ? seps.slice(0, 1 + Math.floor(rnd() * seps.length)).join("") : "";
        checkOne(title, autoClean, separators);
    }
});

test("E-3a · 记忆化：同参结果稳定，换参数即换结果", () => {
    const title = "写作：把想法压成一句话";
    const normalized = normalize(title);

    const a1 = computeAliasKeys(title, normalized, true, "：");
    const a2 = computeAliasKeys(title, normalized, true, "：");
    assert.deepEqual(sorted(a1), sorted(a2));
    assert.equal(a1, a2, "同参应命中同一份记忆化结果");

    const off = computeAliasKeys(title, normalized, false, "：");
    // 关掉自动清洗后，分隔符切分出来的片段不再进别名
    assert.ok(sorted(off).length <= sorted(a1).length);
    assert.notEqual(off, a1);
});

test("E-3a · 别名能把「带修饰」与「不带修饰」的标题连起来", () => {
    const separators = ":：|｜—·-";
    const withPrefix = "【原创】复盘的四层结构";
    const plain = "复盘的四层结构";

    // cleanTitle 取「最长片段」，带前缀时核心串仍是整句——这正是需要别名兜底的原因，
    // 所以这里不对 cleanTitle 相等下断言，只验别名集合有交集。
    const keysA = computeAliasKeys(withPrefix, normalize(withPrefix), true, separators);
    const keysB = computeAliasKeys(plain, normalize(plain), true, separators);

    const shared = keysA.filter((k) => keysB.includes(k));
    assert.ok(shared.length > 0, `两边的别名应至少共享一个键：${JSON.stringify(keysA)} / ${JSON.stringify(keysB)}`);
});
