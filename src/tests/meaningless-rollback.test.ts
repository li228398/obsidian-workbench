// 豆包工作 · 2026-12-30 无意义链接「差异回滚」回归单测：
// 撤销只回滚本批清理改过的行片段，用户后续新写/改动的内容绝不整篇覆盖；
// 已经被用户再次手改的清理行跳过不动并计入 skipped；旧格式备份走扫描重建不裸盖。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { TFile } = await import("obsidian");
const { rollbackCleanupSpans, scanContent } = await import(
    "../modules/outline/ports/03/meaningless-links.ts"
);
const { applyMeaninglessFixes, undoBatch } = await import(
    "../modules/outline/ports/03/meaningless-links-scan.ts"
);

function makeApp(initialNotes: Record<string, string>) {
    const contents = new Map<string, string>(Object.entries(initialNotes));
    const files = new Map<string, any>();
    for (const p of contents.keys()) {
        const f = new TFile();
        f.path = p;
        f.name = p.split("/").pop() ?? "note.md";
        f.extension = "md";
        files.set(p, f);
    }
    const disk = new Map<string, string>(); // 备份目录（adapter 层）
    const hook: { beforeProcess: (() => void) | null; hookUsed: boolean } = { beforeProcess: null, hookUsed: false };

    const adapter = {
        async mkdir(_dir: string) {},
        async write(p: string, text: string) { disk.set(p, String(text)); },
        async read(p: string) {
            if (!disk.has(p)) throw new Error("ENOENT: " + p);
            return disk.get(p) ?? "";
        },
        async list(dir: string) {
            const prefix = dir.endsWith("/") ? dir : dir + "/";
            const folders = new Set();
            const outFiles = [];
            for (const k of disk.keys()) {
                if (!k.startsWith(prefix)) continue;
                const rest = k.slice(prefix.length);
                const slash = rest.indexOf("/");
                if (slash < 0) outFiles.push(k);
                else folders.add(dir + "/" + rest.slice(0, slash));
            }
            return { folders: [...folders], files: outFiles };
        },
        async rmdir(dir: string, _recursive: boolean) {
            const prefix = dir.endsWith("/") ? dir : dir + "/";
            for (const k of [...disk.keys()]) if (k.startsWith(prefix) || k === dir) disk.delete(k);
        },
    };

    const app = {
        vault: {
            configDir: ".obsidian",
            adapter,
            getAbstractFileByPath: (p: string) => files.get(p) ?? null,
            cachedRead: async (file: any) => contents.get(file.path),
            modify: async (file: any, text: string) => { contents.set(file.path, text); },
            process: async (file: any, fn: (cur: string) => string) => {
                if (hook.beforeProcess && !hook.hookUsed) {
                    hook.hookUsed = true;
                    hook.beforeProcess();
                }
                const cur = contents.get(file.path) ?? "";
                const next = fn(cur);
                if (next !== undefined) contents.set(file.path, next);
                return contents.get(file.path);
            },
        },
        metadataCache: {
            getFirstLinkpathDest: (dest: string, _from: string) =>
                dest === "真实笔记" ? { path: "真实笔记.md" } : null,
        },
    };
    return { app, contents, disk, hook };
}

test("rollbackCleanupSpans：保留用户在其他行的新增与修改，只回滚清理片段", () => {
    const before = [
        "# 标题",
        "第一段：见 [17](javascript:void(0);) 这里。",
        "普通段保留。",
        "第二段：[42](javascript:void(0);) 和 [官网](https://example.com)。",
        "结尾段。",
    ].join("\n");
    const after = before
        .replace("[17](javascript:void(0);)", "17")
        .replace("[42](javascript:void(0);)", "42");
    // 用户后续在上方加了一段、在普通段里改了词、在末尾补了新句
    const current = [
        "> 用户新加的引言",
        "",
        "# 标题",
        "第一段：见 17 这里。",
        "普通段保留（用户补充了说明）。",
        "第二段：42 和 [官网](https://example.com)。",
        "结尾段。",
        "用户新写的结尾补充。",
    ].join("\n");

    const r = rollbackCleanupSpans(before, after, current);
    assert.equal(r.reverted, 2);
    assert.equal(r.skipped, 0);
    assert.equal(r.text, [
        "> 用户新加的引言",
        "",
        "# 标题",
        "第一段：见 [17](javascript:void(0);) 这里。",
        "普通段保留（用户补充了说明）。",
        "第二段：[42](javascript:void(0);) 和 [官网](https://example.com)。",
        "结尾段。",
        "用户新写的结尾补充。",
    ].join("\n"));
});

test("rollbackCleanupSpans：被用户再次手改的清理行跳过，不抹掉该行的手改", () => {
    const before = "甲 [17](javascript:void(0);) 乙\n中间\n丙 [42](javascript:void(0);) 丁";
    const after = "甲 17 乙\n中间\n丙 42 丁";
    const current = "用户头插一行\n甲 17 乙（我又改了这行）\n中间\n丙 42 丁";
    const r = rollbackCleanupSpans(before, after, current);
    assert.equal(r.reverted, 1);
    assert.equal(r.skipped, 1);
    assert.ok(r.text.includes("甲 17 乙（我又改了这行）"), "被手改的那行保持用户现状");
    assert.ok(r.text.includes("丙 [42](javascript:void(0);) 丁"), "未再动的另一处正常回滚");
    assert.ok(r.text.startsWith("用户头插一行\n"), "新增行保留");
});

test("rollbackCleanupSpans：重复相同片段按上下文与顺序各归其位，保留 CRLF", () => {
    const before = "甲章\r\n要点 17 项\r\n[17](javascript:void(0);)\r\n尾\r\n乙章\r\n[17](javascript:void(0);)\r\n";
    const after = "甲章\r\n要点 17 项\r\n17\r\n尾\r\n乙章\r\n17\r\n";
    const current = "插在最前\r\n甲章\r\n要点 17 项\r\n17\r\n尾\r\n乙章\r\n17\r\n用户补尾\r\n";
    const r = rollbackCleanupSpans(before, after, current);
    assert.equal(r.reverted, 2);
    assert.equal(r.skipped, 0);
    assert.equal(r.text, "插在最前\r\n甲章\r\n要点 17 项\r\n[17](javascript:void(0);)\r\n尾\r\n乙章\r\n[17](javascript:void(0);)\r\n用户补尾\r\n");
});

test("端到端：apply → 用户后续编辑 → undoBatch 差异回滚不覆盖新编辑，且防二次撤销", async () => {
    const orig = [
        "# 摘录笔记",
        "引用一 [17](javascript:void(0);) 结束。",
        "真实网址 [官网](https://example.com) 不动。",
        "引用二 [99](javascript:void(0);) 收尾。",
    ].join("\n");
    const { app, contents } = makeApp({ "笔记.md": orig });
    const issues = scanContent("笔记.md", orig).filter((i) => i.suggestion !== null);
    assert.ok(issues.length >= 2, "扫描能识别出至少两处可清理死链");

    const ap = await applyMeaninglessFixes(app as any, "test-plugin", issues);
    assert.equal(ap.error, undefined);
    assert.equal(ap.files, 1);
    const cleaned = contents.get("笔记.md") ?? "";
    assert.ok(cleaned.includes("引用一 17 结束"), "清理已生效");

    // 用户在清理后又写了一段并改了普通行
    contents.set(
        "笔记.md",
        cleaned.replace("真实网址 [官网](https://example.com) 不动。", "真实网址 [官网](https://example.com) 不动（用户追加批注）。") +
            "\n用户清理后新写的一段感悟。"
    );

    const un = await undoBatch(app as any, "test-plugin", ap.stamp);
    assert.equal(un.error, undefined);
    assert.equal(un.files, 1);
    assert.ok((un.reverted ?? 0) >= 2);
    assert.equal(un.skipped, 0);
    const finalText = contents.get("笔记.md") ?? "";
    assert.ok(finalText.includes("[17](javascript:void(0);)"), "死链 1 已恢复原文");
    assert.ok(finalText.includes("[99](javascript:void(0);)"), "死链 2 已恢复原文");
    assert.ok(finalText.includes("用户追加批注"), "用户在其它行上的后续编辑保留");
    assert.ok(finalText.includes("用户清理后新写的一段感悟"), "用户新写的段落完整保留");
    assert.ok(finalText.includes("[官网](https://example.com)"), "本来就正常的外链从头到尾未被误改");

    const again = await undoBatch(app as any, "test-plugin", ap.stamp);
    assert.equal(again.files, 0);
    assert.ok(again.error, "重复撤销被拒绝");
});

test("旧格式备份（无 .after 字段与文件）通过扫描重建安全回滚，仍不覆盖用户新内容", async () => {
    const orig = "段落 A [17](javascript:void(0);) 完\n普通行\n";
    const { app, contents, disk } = makeApp({ "老备份.md": orig });
    const issues = scanContent("老备份.md", orig).filter((i) => i.suggestion !== null);
    const ap = await applyMeaninglessFixes(app as any, "test-plugin", issues);

    // 模拟旧版备份：删掉 afterBackup 字段和 .after 文件
    const idxPath = [...disk.keys()].find((k) => k.endsWith("/index.json")) ?? ""; const rootDir = idxPath.slice(0, -"/index.json".length);
    const idx = JSON.parse(disk.get(rootDir + "/index.json") ?? "{}");
    for (const f of idx.files) {
        delete f.afterBackup;
        disk.delete(`${rootDir}/${f.backup}.after`);
    }
    disk.set(rootDir + "/index.json", JSON.stringify(idx));

    contents.set("老备份.md", (contents.get("老备份.md") ?? "") + "后来新加的一行。\n");
    const un = await undoBatch(app as any, "test-plugin", ap.stamp);
    assert.equal(un.files, 1);
    assert.equal(un.skipped, 0);
    assert.equal(contents.get("老备份.md"), orig + "后来新加的一行。\n");
});

test("备份完成到落盘之间用户抢先手改 → 写回与撤销都不整篇覆盖用户改动", async () => {
    const orig = "行一 [17](javascript:void(0);) 尾\n";
    const { app, contents, hook } = makeApp({ "并发.md": orig });
    hook.beforeProcess = () => {
        contents.set("并发.md", "用户在备份后抢先输入的一句话\n" + orig);
    };
    const issues = scanContent("并发.md", orig).filter((i) => i.suggestion !== null);
    const ap = await applyMeaninglessFixes(app as any, "test-plugin", issues);
    assert.equal(ap.files, 0, "检测到原文已被并发修改，跳过本次写回");
    assert.equal(contents.get("并发.md"), "用户在备份后抢先输入的一句话\n" + orig);
});
