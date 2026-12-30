// 豆包工作 · 2026-12-30 全面审查回归单测：
// ① 非原子写防护：改用 vault.process 后，命令执行间隙用户在编辑器里新打的字不被整篇覆盖；
//    孤儿时间标记清理时书签行号逐个偏移准确；行号漂移到普通段落时拒绝写入时间标记。
// ② 中文输入法（IME）组字保护：各输入框 keydown 处理器在 isComposing 期间不提交/不跳首条/不清空。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { TFile } = await import("obsidian");
const { insertOrUpdateToc, removeToc, TOC_START, TOC_END } = await import("../modules/outline/ports/03/outline-toc.ts");
const { toggleHeadingIrrelevant } = await import("../modules/outline/ports/03/outline-attr-writer.ts");
const { HeadingTimeTagService } = await import("../modules/outline/ports/03/heading-time-tag.ts");
const { applyLinkFixes } = await import("../modules/outline/ports/03/link-health-scan.ts");

type AnyObj = Record<string, any>;
type AppLike = import("obsidian").App;

/**
 * 内存仓库模拟 Obsidian vault.process 原子语义：
 * onBeforeProcess 在回调执行前向 files 注入「用户在间隙内刚打的新字」，随后 fn 只能看到最新文本。
 */
function makeVault(initial: Record<string, string>, onBeforeProcess?: (files: Record<string, string>) => void) {
  const files: Record<string, string> = { ...initial };
  const objects = new Map<string, any>();
  for (const p of Object.keys(initial)) {
    const f = new TFile();
    f.path = p;
    f.extension = "md";
    objects.set(p, f);
  }
  const vault = {
    getAbstractFileByPath: (p: string) => objects.get(p) ?? null,
    read: async (f: AnyObj) => files[f.path] ?? "",
    cachedRead: async (f: AnyObj) => files[f.path] ?? "",
    modify: async (f: AnyObj, data: string) => { files[f.path] = data; },
    process: async (f: AnyObj, fn: (c: string) => string) => {
      if (onBeforeProcess) { onBeforeProcess(files); onBeforeProcess = undefined; }
      const cur = files[f.path] ?? "";
      const next = fn(cur);
      if (next !== cur) files[f.path] = next;
      return files[f.path] ?? "";
    },
  };
  const metadataCache = {
    getFileCache: () => ({ headings: [{ heading: "章节甲", level: 2 }, { heading: "章节乙", level: 2 }] }),
  };
  return { app: { vault, metadataCache } as unknown as AppLike, files };
}

test("目录插入：执行间隙用户刚打的正文不被覆盖", async () => {
  const { app, files } = makeVault(
    { "a.md": "正文第一句。\n" },
    (fs) => { fs["a.md"] = "用户在间隙里新写的一段话。\n" + fs["a.md"]; },
  );
  const r = await insertOrUpdateToc(app, app.vault.getAbstractFileByPath("a.md") as any, 3);
  assert.equal(r.mode, "inserted");
  assert.ok(files["a.md"].startsWith(TOC_START), "目录块放在笔记顶部");
  assert.ok(files["a.md"].includes("用户在间隙里新写的一段话。\n正文第一句。"), "用户新输入完整保留在目录下方");
});

test("目录删除：执行间隙用户新打的字不被旧快照盖回", async () => {
  const init = `${TOC_START}\n- [[#旧]]\n${TOC_END}\n正文甲。\n`;
  const { app, files } = makeVault(
    { "b.md": init },
    (fs) => { fs["b.md"] = fs["b.md"] + "刚补的后半句。\n"; },
  );
  const ok = await removeToc(app, app.vault.getAbstractFileByPath("b.md") as any);
  assert.equal(ok, true);
  assert.ok(!files["b.md"].includes(TOC_START), "目录块被移除");
  assert.ok(files["b.md"].includes("刚补的后半句。"), "用户补写的文字仍在");
});

test("大纲属性写回：并发新输入不丢失、标题改属性成功", async () => {
  const { app, files } = makeVault(
    { "c.md": "## 我的标题\n内容。\n" },
    (fs) => { fs["c.md"] = "顶部新插的一行\n" + fs["c.md"]; },
  );
  const r = await toggleHeadingIrrelevant(app, "c.md", 0, "我的标题");
  assert.equal(r.ok, true);
  assert.equal(r.irrelevant, true);
  assert.ok(files["c.md"].startsWith("顶部新插的一行\n"), "顶部并发新行保留");
  assert.ok(files["c.md"].split("\n")[1].includes("我的标题"));
});

test("时间标记清理：不相邻多段孤儿删除后书签行号逐个精确偏移", async () => {
  const doc = [
    "# 一级标题",
    "正文甲",
    "%%ht:2024-01%%",
    "正文乙",
    "%%ht:2024-02%%",
    "正文丙",
  ].join("\n");
  const bookmarks = [{ line: 1 }, { line: 3 }, { line: 5 }];
  const bookmarkStore = {
    shiftLines(_p: string, fromLine: number, delta: number) {
      for (const bm of bookmarks) if (bm.line >= fromLine) bm.line = Math.max(0, bm.line + delta);
    },
  };
  const { app } = makeVault({ "d.md": doc });
  const svc = new HeadingTimeTagService({ app, bookmarkStore } as any);
  const removed = await svc.cleanupOrphans(app.vault.getAbstractFileByPath("d.md") as any);
  assert.equal(removed, 2);
  // 清理后文本为：[# 一级标题, 正文甲, 正文乙, 正文丙] → 三个书签分别在 1 / 2 / 3
  assert.deepEqual(bookmarks.map(b => b.line), [1, 2, 3]);
});

test("时间标记写入：headingLine 因并发插入漂移到普通行时拒绝写入", async () => {
  const { app, files } = makeVault(
    { "e.md": "## 标题\n正文。\n" },
    (fs) => { fs["e.md"] = "新段落第一行\n" + fs["e.md"]; },
  );
  const svc = new HeadingTimeTagService({ app } as any);
  // 原 headingLine=0 现在指向新段落第一行，不是标题 → 不写脏标记
  const wrote = await svc.write(app.vault.getAbstractFileByPath("e.md") as any, 0, "2026-12");
  assert.equal(wrote, false);
  assert.ok(!files["e.md"].includes("%%ht:"), "未生成任何时间标记");
});

test("链接锚点修复：vault.process 原子改写且行内不含原文时不乱改并发新内容", async () => {
  const { app, files } = makeVault(
    { "f.md": "见 [[目标#旧标题]] 这里。\n" },
    (fs) => { fs["f.md"] = "新加的首行链接 [[目标#旧标题]] 不带换行偏移不动。\n" + fs["f.md"]; },
  );
  // 行号 0 上的 original 仍在（模拟只插入不改原行文本场景改用原位追加验证正常改写）
  const issue: AnyObj = {
    sourcePath: "f.md", line: 1, original: "[[目标#旧标题]]", linkpath: "目标", anchor: "旧标题",
    targetPath: "目标.md", status: "renamed", candidates: [], reason: "测试", chosen: "新标题",
  };
  const r = await applyLinkFixes(app, [issue as any]);
  assert.equal(r.files, 1);
  assert.equal(r.count, 1);
  assert.ok(files["f.md"].startsWith("新加的首行链接 [[目标#旧标题]]"), "并发新首行不被误改");
  assert.ok(files["f.md"].includes("见 [[目标#新标题]] 这里。"), "目标行链接已修好");

  // 并发把原行改掉导致 original 消失 → 跳过而不是强改
  const { app: app2, files: files2 } = makeVault(
    { "g.md": "旧内容 [[目标#旧标题]]\n" },
    (fs) => { fs["g.md"] = "用户已彻底改写的行\n"; },
  );
  const r2 = await applyLinkFixes(app2, [{ ...issue, sourcePath: "g.md", line: 0 } as any]);
  assert.equal(r2.files, 0);
  assert.equal(files2["g.md"], "用户已彻底改写的行\n");
});

test("IME 组字守卫：已修输入框 keydown 处理器均含 isComposing 检查", () => {
  const root = join(process.cwd(), "src");
  const checks: Array<[string, string, string]> = [
    ["modules/changelog/ports/01/capture-inbox.ts", 'if (e.key !== "Enter") return;', 'e.isComposing || e.keyCode === 229'],
    ["modules/changelog/ports/01/commands/note-refactor.ts", "ok.click();", "isComposing"],
    ["modules/changelog/ports/01/ui/note-flow-modal.ts", 'if (ev.key === "Enter") {', "isComposing"],
    ["core/review/review-marker.ts", 'if (ev.key === "Enter" && !ev.shiftKey) {', "isComposing"],
  ];
  for (const [rel, target, guard] of checks) {
    const lines = readFileSync(join(root, rel), "utf8").split(/\r?\n/);
    if (rel.includes("capture-inbox")) {
      assert.equal(lines.filter(l => l.includes('e.key !== "Enter" || e.isComposing')).length, 2);
      continue;
    }
    const idxs = lines.map((l, i) => l.includes(target) ? i : -1).filter(i => i >= 0);
    assert.ok(idxs.length >= 1, `${rel} 应包含 ${target}`);
    for (const i of idxs) {
      const windowText = lines.slice(Math.max(0, i - 3), i + 4).join("\n");
      assert.ok(windowText.includes(guard), `${rel} 的 ${target} 附近应有 ${guard}`);
    }
  }
});
