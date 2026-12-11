/**
 * E-3d（2026-12-06）：候选生成的两道剪枝里只有一道会碰召回，所以必须盯住「不丢对」。
 *
 * - 枢纽 token 剪枝（倒排表 > max(64, 桶内 10%) 的 token 不生成候选）：**会改召回**，靠第 1、2 例守。
 * - 长度上界剪枝（dice ≤ 2·min/合，上界都不到阈值就跳过）：数学上等价，第 3 例顺带守。
 *
 * 守法：拿「同一长度桶内全对暴力 dice」当参考实现（不做候选剪枝），
 * 让被测索引在同一份语料上跑 buildFull，要求两边**分组完全一致**。
 * 参考实现只复刻一件与本次改动无关、且本来就有的既有语义：按标题长度分桶（≤5/≤10/≤20/≤40/≤80/81+），
 * 桶内标题数 > 200 时再按首字符切子桶 —— E-3d 没有动这段，对拍时如实照抄。
 * 语料里特意堆了大量含高频 bigram（"管理""笔记""学习"）的标题，把枢纽 token 逼出来。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { HeadingIndex } from "../heading-index";
import { diceCoefficient } from "../utils";
import type { App } from "obsidian";

interface FakeFile {
    path: string;
    basename: string;
    extension: string;
    stat: { mtime: number; ctime: number; size: number };
    __headings: Array<{ heading: string; level: number; position: { start: { line: number; col: number; offset: number }; end: { line: number; col: number; offset: number } } }>;
}

function makeApp(titles: string[]): App {
    const per = 8;
    const files: FakeFile[] = [];
    for (let f = 0; f * per < titles.length; f++) {
        const headings = titles.slice(f * per, (f + 1) * per).map((t, h) => ({
            heading: t,
            level: (h % 3) + 1,
            position: {
                start: { line: h * 10, col: 0, offset: h * 100 },
                end: { line: h * 10, col: t.length, offset: h * 100 + t.length },
            },
        }));
        files.push({
            path: `notes/f${f}.md`,
            basename: `f${f}`,
            extension: "md",
            stat: { mtime: 0, ctime: 0, size: 1 },
            __headings: headings,
        });
    }
    return {
        vault: {
            getMarkdownFiles: () => files,
            cachedRead: async () => "",
            read: async () => "",
        },
        metadataCache: { getFileCache: (file: FakeFile) => ({ headings: file.__headings }) },
        workspace: { on: () => ({}), off: () => {} },
    } as unknown as App;
}

function settings(similar: boolean, threshold: number) {
    return {
        excludePatterns: [] as string[],
        similarityThreshold: threshold,
        enableSimilarityDetection: similar,
        enableAutoClean: false,
        cleanSeparators: "| - —— – ·",
        maxClusteringItems: 50000,
    };
}

/** 既有语义：长度分桶 + 大桶按首字符切子桶（见 heading-index.buildSimilarGroups）。 */
function bucketsOf(titles: string[]): string[][] {
    const buckets = new Map<string, string[]>();
    for (const title of titles) {
        const len = title.length;
        const key = len <= 5 ? "1-5" : len <= 10 ? "6-10" : len <= 20 ? "11-20" : len <= 40 ? "21-40" : len <= 80 ? "41-80" : "81+";
        const arr = buckets.get(key) ?? [];
        arr.push(title);
        buckets.set(key, arr);
    }
    const out: string[][] = [];
    for (const bucket of buckets.values()) {
        if (bucket.length <= 200) {
            out.push(bucket);
            continue;
        }
        const subs = new Map<string, string[]>();
        for (const title of bucket) {
            const arr = subs.get(title.charAt(0)) ?? [];
            arr.push(title);
            subs.set(title.charAt(0), arr);
        }
        for (const sub of subs.values()) out.push(sub);
    }
    return out;
}

/** 参考实现：桶内全部无序对逐个算 dice，完全不做候选生成。 */
function bruteForceGroups(titles: string[], threshold: number): string[][] {
    const parent = new Map<string, string>();
    for (const t of titles) parent.set(t, t);
    const find = (x: string): string => {
        let r = x;
        while (parent.get(r) !== r) r = parent.get(r)!;
        while (parent.get(x) !== r) {
            const nx = parent.get(x)!;
            parent.set(x, r);
            x = nx;
        }
        return r;
    };
    for (const bucket of bucketsOf(titles)) {
        for (let i = 0; i < bucket.length; i++) {
            for (let j = i + 1; j < bucket.length; j++) {
                if (diceCoefficient(bucket[i], bucket[j]) >= threshold) {
                    const a = find(bucket[i]);
                    const b = find(bucket[j]);
                    if (a !== b) parent.set(a, b);
                }
            }
        }
    }
    const groups = new Map<string, string[]>();
    for (const t of titles) {
        const r = find(t);
        const arr = groups.get(r) ?? [];
        arr.push(t);
        groups.set(r, arr);
    }
    return Array.from(groups.values()).filter(g => g.length > 1);
}

const canon = (groups: string[][]): string[] =>
    groups.map(g => [...g].sort().join(" ‖ ")).sort();

/** 一堆「共享高频词但整体不像」的标题把倒排表撑长；再混入几对等长的真相似。 */
function makeCorpus(): string[] {
    const hubs = ["时间管理", "知识管理", "阅读管理", "写作管理", "项目管理", "绩效管理",
        "读书笔记", "学习笔记", "会议笔记", "产品笔记", "研究笔记", "实验笔记"];
    const tails = ["清单", "模板", "复盘", "小结", "路线", "心法", "入门", "进阶", "示例", "问答"];
    const out: string[] = [];
    for (let i = 0; i < hubs.length; i++) {
        for (let j = 0; j < tails.length; j++) {
            out.push(`${hubs[i]}的${tails[j]}${(i + j) % 7 === 0 ? String(i + j) : ""}`);
        }
    }
    // 真相似对，且刻意等长/同桶（比的是「剪枝会不会丢对」，不是长度分桶）。
    // 每组都是「主干 + 两字尾巴」：bigram 交并比落在 0.93~0.94，稳稳高于阈值。
    out.push(
        "联邦司法体系下地方法院管辖权的划界",
        "联邦司法体系下地方法院管辖权的划界原则",
        "苹果手机在低温环境下的充电异常排查",
        "苹果手机在低温环境下的充电异常排查处置",
        "项目复盘的四层结构拆解与落地",
        "项目复盘的四层结构拆解与落地模板",
    );
    return out;
}

test("E-3d：候选剪枝后分组与桶内全对暴力 dice 完全一致（不丢真相似对）", async () => {
    const titles = makeCorpus();
    const threshold = 0.9;
    const idx = new HeadingIndex(makeApp(titles));
    idx.updateSettings(settings(true, threshold));
    await idx.buildFull();

    const actual = canon(idx.getSimilarGroups().map(g => Array.from(g)));
    const expected = canon(bruteForceGroups(titles, threshold));
    assert.deepEqual(
        actual,
        expected,
        `分组不一致：actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`
    );
    assert.ok(expected.length >= 3, "语料本身至少要造出 3 个相似组，否则这个用例没有判别力");
});

test("E-3d：低阈值下（0.7）候选剪枝同样不丢对", async () => {
    const titles = makeCorpus();
    const threshold = 0.7;
    const idx = new HeadingIndex(makeApp(titles));
    idx.updateSettings(settings(true, threshold));
    await idx.buildFull();

    assert.deepEqual(
        canon(idx.getSimilarGroups().map(g => Array.from(g))),
        canon(bruteForceGroups(titles, threshold))
    );
});

test("E-3d：长度上界剪枝不影响「共享前缀但长度差很大」的判断", async () => {
    const titles = [
        "苹果手机低温充电异常排查手册",
        "苹果手机低温充电异常排查手册含实测数据与处置流程",
        "项目复盘的四层结构拆解模板",
        "项目复盘的四层结构拆解模板说明版",
    ];
    const threshold = 0.92;
    const idx = new HeadingIndex(makeApp(titles));
    idx.updateSettings(settings(true, threshold));
    await idx.buildFull();

    assert.deepEqual(
        canon(idx.getSimilarGroups().map(g => Array.from(g))),
        canon(bruteForceGroups(titles, threshold))
    );
});
