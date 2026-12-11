/** 02 章节评分 §八 MVP：纯函数与不相关清单的回归护栏 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
    normalizeSectionTitle,
    scoreSections,
    sectionKey,
    sectionTitleNthMap,
    type SectionCountInput,
    type SectionHeadingInput,
} from "../section-score";
import {
    buildSectionKey,
    buildSectionKeyAtCursor,
    SectionIrrelevantStore,
} from "../section-irrelevant";

const doc = (lines: string[], headings: SectionHeadingInput[], counts: SectionCountInput[]) =>
    scoreSections(lines, headings, counts);

test("标题归一化：去 # 与空白、压空白、转小写", () => {
    assert.equal(normalizeSectionTitle("  ##  联邦  司法 "), "联邦 司法");
    assert.equal(normalizeSectionTitle("### API Reference"), "api reference");
});

test("过短章节落到「待整」，适中且有子章节升到「优」", () => {
    const stub = doc(
        ["# 空节", "几个字"],
        [{ line: 0, level: 1 }],
        [{ line: 0, level: 1, selfCount: 6, totalCount: 6 }]
    );
    assert.equal(stub.get(0)?.tier, "待整");
    assert.ok(stub.get(0)?.reasons.some((r) => r.includes("偏少")));

    const good = doc(
        ["# 主节", "正文", "## 子节", "正文"],
        [{ line: 0, level: 1 }, { line: 2, level: 2 }],
        [
            { line: 0, level: 1, selfCount: 200, totalCount: 300 },
            { line: 2, level: 2, selfCount: 100, totalCount: 100 },
        ]
    );
    assert.equal(good.get(0)?.tier, "优");
    assert.equal(good.get(0)?.hasChildren, true);
});

test("过长章节提示拆节，本节内同名子标题会记进理由", () => {
    const wall = doc(
        ["# 长节", "正文"],
        [{ line: 0, level: 1 }],
        [{ line: 0, level: 1, selfCount: 1500, totalCount: 1500 }]
    );
    assert.equal(wall.get(0)?.tier, "待整");
    assert.ok(wall.get(0)?.reasons.some((r) => r.includes("拆节")));

    const dup = doc(
        ["# A", "正文", "## B", "x", "## B", "y"],
        [{ line: 0, level: 1 }, { line: 2, level: 2 }, { line: 4, level: 2 }],
        [
            { line: 0, level: 1, selfCount: 200, totalCount: 300 },
            { line: 2, level: 2, selfCount: 60, totalCount: 60 },
            { line: 4, level: 2, selfCount: 60, totalCount: 60 },
        ]
    );
    assert.ok(dup.get(0)?.reasons.some((r) => r.includes("同名子标题")));
});

test("同名标题序号稳定：上方插一行后键不变", () => {
    const lines = ["# 重复", "正文", "# 重复", "正文"];
    const map = sectionTitleNthMap(lines, [
        { line: 0, level: 1 },
        { line: 2, level: 1 },
    ]);
    assert.equal(map.get(0), 1);
    assert.equal(map.get(2), 2);
    assert.equal(sectionKey("笔记.md", "## 重复", 2), "笔记.md::重复::2");

    const before = buildSectionKey("笔记.md", lines, 2);
    const after = buildSectionKey("笔记.md", ["", ...lines], 3);
    assert.equal(after, before, "插行不应让标记失效（键不能用裸行号）");
});

test("右键在章节正文中也能定位到上方标题行", () => {
    const lines = ["# 第一章", "正文", "## 小节", "正文"];
    assert.equal(
        buildSectionKeyAtCursor("笔记.md", lines, 2),
        "笔记.md::小节::1",
        "光标落在子标题行自身时应取该行"
    );
    assert.equal(
        buildSectionKeyAtCursor("笔记.md", lines, 1),
        "笔记.md::第一章::1",
        "光标落在正文时应回溯到上方最近标题"
    );
});

function makeAdapter() {
    const files = new Map<string, string>();
    return {
        files,
        exists: async (p: string) => files.has(p),
        read: async (p: string) => {
            if (!files.has(p)) throw new Error("ENOENT " + p);
            return files.get(p)!;
        },
        write: async (p: string, d: string) => {
            files.set(p, d);
        },
        remove: async (p: string) => {
            files.delete(p);
        },
        rename: async (a: string, b: string) => {
            if (!files.has(a)) throw new Error("ENOENT " + a);
            files.set(b, files.get(a)!);
            files.delete(a);
        },
    };
}

test("不相关清单：toggle 后原子写落盘，重新 load 仍在；再 toggle 可取消", async () => {
    const adapter = makeAdapter();
    const app = { vault: { adapter, configDir: ".obsidian" } };
    const manifest = { id: "heading-duplicate-detector", dir: "_cfg/plugins/hdd" };
    const key = "笔记.md::第一章::1";

    const store = new SectionIrrelevantStore(app as any, manifest);
    await store.load();
    assert.equal(store.has(key), false);
    assert.equal(store.toggle(key), true);
    await store.saveNow();

    const reloaded = new SectionIrrelevantStore(app as any, manifest);
    await reloaded.load();
    assert.equal(reloaded.has(key), true, "独立 JSON 应能读回");
    assert.equal(reloaded.toggle(key), false);
    assert.equal(reloaded.has(key), false);
});

test("损坏的清单文件会另存抢救副本并回退空清单", async () => {
    const adapter = makeAdapter();
    const path = "_cfg/plugins/hdd/section-irrelevant.json";
    adapter.files.set(path, "{ 坏了");
    const app = { vault: { adapter, configDir: ".obsidian" } };
    const store = new SectionIrrelevantStore(app as any, { id: "hdd", dir: "_cfg/plugins/hdd" });
    await store.load();
    assert.equal(store.has("any"), false);
    assert.ok([...adapter.files.keys()].some((p) => p.includes(".corrupted-")));
});
