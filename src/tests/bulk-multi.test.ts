// 批量属性/标签 · 一次添加多项（豆包工作 2026-12-25）
// 覆盖：多标签 / 多属性预览与执行、existing=skip/append/overwrite 策略、单项撤销快照。
import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { previewBulkApply, applyBulk } = await import(
  "../modules/changelog/ports/01/commands/bulk-props.ts"
);

interface FakeFile {
  path: string;
  fm: Record<string, unknown>;
}

function makeApp(files: FakeFile[]) {
  const fmByPath = new Map(files.map((f) => [f.path, f.fm]));
  const app = {
    metadataCache: {
      getFileCache: (f: FakeFile) => ({ frontmatter: fmByPath.get(f.path) ?? {} }),
    },
    fileManager: {
      processFrontMatter: async (f: FakeFile, fn: (fm: Record<string, unknown>) => void) => {
        const fm = fmByPath.get(f.path)!;
        fn(fm);
      },
    },
  };
  return app;
}

test("多标签添加：预览按文件列出缺失标签，已有标签跳过", async () => {
  const a: FakeFile = { path: "a.md", fm: { tags: ["已有"] } };
  const b: FakeFile = { path: "b.md", fm: {} };
  const app = makeApp([a, b]);
  const pv = await previewBulkApply(app as never, {
    files: [a, b] as never,
    kind: "tag",
    mode: "add",
    tags: ["已有", "甲", "乙/丙"],
  });
  assert.equal(pv.willAffect, 2);
  assert.match(pv.rows[0].detail, /#甲 #乙\/丙/);
  assert.doesNotMatch(pv.rows[0].detail, /#已有/);
  assert.match(pv.rows[1].detail, /#已有 #甲 #乙\/丙/);
});

test("多标签添加：一次 processFrontMatter 全部写入且每文件只记一条快照", async () => {
  const a: FakeFile = { path: "a.md", fm: { tags: ["已读"] } };
  const b: FakeFile = { path: "b.md", fm: {} };
  const app = makeApp([a, b]);
  const { record, applied } = await applyBulk(app as never, {
    files: [a, b] as never,
    kind: "tag",
    mode: "add",
    tags: ["专题/联邦制", "待整理"],
  });
  assert.equal(applied, 2);
  assert.deepEqual(a.fm.tags, ["已读", "专题/联邦制", "待整理"]);
  assert.deepEqual(b.fm.tags, ["专题/联邦制", "待整理"]);
  assert.equal(record.snapshots.length, 2);
  assert.equal(record.fileCount, 2);
  assert.match(record.label, /#专题\/联邦制、#待整理/);
  // 快照是改动前状态：a 只有「已读」，b 无 tags
  assert.deepEqual(record.snapshots[0].frontmatter, { tags: ["已读"] });
  assert.deepEqual(record.snapshots[1].frontmatter, {});
});

test("多属性添加：skip 策略已存在项保持原值，其余一次补齐", async () => {
  const a: FakeFile = { path: "a.md", fm: { 状态: "旧" } };
  const b: FakeFile = { path: "b.md", fm: {} };
  const app = makeApp([a, b]);
  const req = {
    files: [a, b] as never,
    kind: "property" as const,
    mode: "add" as const,
    props: [
      { name: "状态", value: "新" },
      { name: "年份", value: "2026" },
    ],
    existing: "skip" as const,
  };
  const pv = await previewBulkApply(app as never, req);
  assert.equal(pv.willAffect, 2);
  assert.match(pv.rows[0].detail, /新增 年份: 2026/);
  assert.doesNotMatch(pv.rows[0].detail, /状态/);

  const { record, applied } = await applyBulk(app as never, req);
  assert.equal(applied, 2);
  assert.equal(a.fm["状态"], "旧");
  assert.equal(a.fm["年份"], 2026);
  assert.equal(b.fm["状态"], "新");
  assert.equal(b.fm["年份"], 2026);
  assert.equal(record.snapshots.length, 2);
});

test("多属性添加：append 并入已有值、forceText 保留文本", async () => {
  const a: FakeFile = { path: "a.md", fm: { 优先级: "低", 标签组: "初始" } };
  const b: FakeFile = { path: "b.md", fm: {} };
  const app = makeApp([a, b]);
  const { applied } = await applyBulk(app as never, {
    files: [a, b] as never,
    kind: "property",
    mode: "add",
    props: [
      { name: "优先级", value: "高" },
      { name: "标签组", value: "补充" },
      { name: "编号", value: "260925" },
    ],
    existing: "append",
    forceText: true,
  });
  assert.equal(applied, 2);
  assert.deepEqual(a.fm["优先级"], ["低", "高"]);
  assert.deepEqual(a.fm["标签组"], ["初始", "补充"]);
  assert.equal(a.fm["编号"], "260925");
  assert.equal(b.fm["编号"], "260925");
});

test("多属性添加：全部已存在且 skip 时预览 0 影响、执行 0 篇", async () => {
  const a: FakeFile = { path: "a.md", fm: { 状态: "旧", 年份: 2026 } };
  const app = makeApp([a]);
  const req = {
    files: [a] as never,
    kind: "property" as const,
    mode: "add" as const,
    props: [
      { name: "状态", value: "新" },
      { name: "年份", value: "2027" },
    ],
    existing: "skip" as const,
  };
  const pv = await previewBulkApply(app as never, req);
  assert.equal(pv.willAffect, 0);
  assert.equal(pv.skipped, 1);
  const { applied, record } = await applyBulk(app as never, req);
  assert.equal(applied, 0);
  assert.equal(record.snapshots.length, 0);
  assert.equal(a.fm["状态"], "旧");
});