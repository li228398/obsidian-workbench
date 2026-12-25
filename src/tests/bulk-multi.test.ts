// 批量属性/标签 · 一次添加多项（豆包工作 2026-12-25）
// 覆盖：多标签 / 多属性预览与执行、existing=skip/append/overwrite 策略、单项撤销快照。
import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { previewBulkApply, applyBulk, splitTagInput, splitValueInput } = await import(
  "../modules/changelog/ports/01/commands/bulk-props.ts"
);

interface FakeFile {
  path: string;
  fm: Record<string, unknown>;
  content?: string;
}

function makeApp(files: FakeFile[]) {
  const fmByPath = new Map(files.map((f) => [f.path, f.fm]));
  const contentByPath = new Map(files.map((f) => [f.path, f.content ?? ""]));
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
    vault: {
      cachedRead: async (f: FakeFile) => contentByPath.get(f.path) ?? "",
      modify: async (f: FakeFile, text: string) => {
        contentByPath.set(f.path, text);
      },
    },
  };
  return Object.assign(app, { contentByPath });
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

test("标签输入分隔：中英文逗号、分号、空白都能一次解析多个并去掉 #", () => {
  assert.deepEqual(splitTagInput("甲,乙，丙;丁；戊 己"), ["甲", "乙", "丙", "丁", "戊", "己"]);
  assert.deepEqual(splitTagInput("#专题/联邦制， #待整理,"), ["专题/联邦制", "待整理"]);
  assert.deepEqual(splitTagInput(" ，, ；"), []);
});

test("同属性多值添加：缺属性写数组，重复同名行自动合并", async () => {
  const a: FakeFile = { path: "a.md", fm: {} };
  const b: FakeFile = { path: "b.md", fm: {} };
  const app = makeApp([a, b]);
  const req = {
    files: [a, b] as never,
    kind: "property" as const,
    mode: "add" as const,
    props: [
      { name: "关键词", value: "联邦制", values: ["联邦制", "分权"] },
      { name: "关键词", value: "司法审查" },
      { name: "年份", value: "2026" },
    ],
    existing: "skip" as const,
  };
  const pv = await previewBulkApply(app as never, req);
  assert.equal(pv.willAffect, 2);
  assert.match(pv.rows[0].detail, /新增 关键词: \[联邦制, 分权, 司法审查\]/);
  assert.match(pv.rows[0].detail, /新增 年份: 2026/);

  const { record, applied } = await applyBulk(app as never, req);
  assert.equal(applied, 2);
  assert.deepEqual(a.fm["关键词"], ["联邦制", "分权", "司法审查"]);
  assert.equal(a.fm["年份"], 2026);
  assert.deepEqual(b.fm["关键词"], ["联邦制", "分权", "司法审查"]);
  assert.match(record.label, /关键词=\[联邦制，分权，司法审查\]/);
});

test("同属性多值追加：标量已有值并入为数组并去重", async () => {
  const a: FakeFile = { path: "a.md", fm: { 关键词: "联邦制" } };
  const b: FakeFile = { path: "b.md", fm: { 关键词: ["分权"] } };
  const app = makeApp([a, b]);
  const { applied } = await applyBulk(app as never, {
    files: [a, b] as never,
    kind: "property",
    mode: "add",
    props: [{ name: "关键词", value: "", values: ["联邦制", "司法审查"] }],
    existing: "append",
  });
  assert.equal(applied, 2);
  assert.deepEqual(a.fm["关键词"], ["联邦制", "司法审查"]);
  assert.deepEqual(b.fm["关键词"], ["分权", "联邦制", "司法审查"]);
});

test("同属性多值覆盖（set）：propValues 多值一次改为数组", async () => {
  const a: FakeFile = { path: "a.md", fm: { 关键词: "旧" } };
  const app = makeApp([a]);
  const { applied } = await applyBulk(app as never, {
    files: [a] as never,
    kind: "property",
    mode: "set",
    propName: "关键词",
    propValues: ["甲", "乙"],
  });
  assert.equal(applied, 1);
  assert.deepEqual(a.fm["关键词"], ["甲", "乙"]);
});

test("多属性同时删除：propNames 一次整键删除多个属性，未命中的文件跳过", async () => {
  const a: FakeFile = { path: "a.md", fm: { 状态: "草稿", 年份: 2024, 保留: 1 } };
  const b: FakeFile = { path: "b.md", fm: { 状态: "定稿", 保留: 2 } };
  const app = makeApp([a, b]);
  const pv = await previewBulkApply(app as never, {
    files: [a, b] as never,
    kind: "property",
    mode: "delete",
    propNames: ["状态", "年份"],
  });
  assert.equal(pv.willAffect, 2);
  assert.equal(pv.skipped, 0);
  assert.match(pv.rows[0].detail, /删除 状态: 草稿；年份: 2024/);
  assert.match(pv.rows[1].detail, /删除 状态: 定稿/);

  const { record, applied } = await applyBulk(app as never, {
    files: [a, b] as never,
    kind: "property",
    mode: "delete",
    propNames: ["状态", "年份"],
  });
  assert.equal(applied, 2);
  assert.deepEqual(a.fm, { 保留: 1 });
  assert.deepEqual(b.fm, { 保留: 2 });
  assert.equal(record.snapshots.length, 2);
  assert.deepEqual(record.snapshots[0].frontmatter, { 状态: "草稿", 年份: 2024, 保留: 1 });
});

test("多属性删除 + 值匹配：列表移除元素、标量整键删除同时完成", async () => {
  const a: FakeFile = { path: "a.md", fm: { 标签组: ["旧", "新"], 状态: "旧" } };
  const app = makeApp([a]);
  const { applied } = await applyBulk(app as never, {
    files: [a] as never,
    kind: "property",
    mode: "delete",
    propNames: ["标签组", "状态"],
    propMatchValue: "旧",
    listOp: "remove-element",
  });
  assert.equal(applied, 1);
  assert.deepEqual(a.fm["标签组"], ["新"]);
  assert.equal("状态" in a.fm, false);
});

test("多标签同时删除：正文内联 + frontmatter 一次清理并保留其它标签", async () => {
  const a: FakeFile = {
    path: "a.md",
    fm: { tags: ["甲", "乙", "保留"] },
    content: "正文 #甲 和 #乙 还有 #甲/子",
  };
  const b: FakeFile = { path: "b.md", fm: { tags: ["甲"] } };
  const app = makeApp([a, b]);
  const req = {
    files: [a, b] as never,
    kind: "tag" as const,
    mode: "delete" as const,
    tags: ["甲", "乙"],
  };
  const pv = await previewBulkApply(app as never, req);
  assert.equal(pv.willAffect, 2);
  assert.match(pv.rows[0].detail, /#甲 frontmatter 1 处 正文 1 处/);
  assert.match(pv.rows[0].detail, /#乙 frontmatter 1 处 正文 1 处/);

  const { record, applied } = await applyBulk(app as never, req);
  assert.equal(applied, 2);
  assert.deepEqual(a.fm.tags, ["保留"]);
  const text = app.contentByPath.get("a.md") ?? "";
  assert.equal(text.includes("#乙"), false);
  assert.equal(/(^|\s)#甲(\s|$)/.test(text), false);
  assert.equal(text.includes("#甲/子"), true);
  assert.equal(record.snapshots.length, 2);
  assert.equal(record.snapshots[0].content, "正文 #甲 和 #乙 还有 #甲/子");
  assert.equal("tags" in b.fm, false);
});

test("多属性同时重命名：propRenames 一次原子改写全部新键", async () => {
  const a: FakeFile = { path: "a.md", fm: { 旧一: 1, 旧二: 2, 旧三: 3 } };
  const b: FakeFile = { path: "b.md", fm: { 旧一: "x" } };
  const app = makeApp([a, b]);
  const req = {
    files: [a, b] as never,
    kind: "property" as const,
    mode: "rename" as const,
    propRenames: [
      { from: "旧一", to: "新一" },
      { from: "旧二", to: "新二" },
    ],
  };
  const pv = await previewBulkApply(app as never, req);
  assert.equal(pv.willAffect, 2);
  assert.match(pv.rows[0].detail, /重命名 旧一 → 新一、旧二 → 新二/);

  const { record, applied } = await applyBulk(app as never, req);
  assert.equal(applied, 2);
  assert.deepEqual(a.fm, { 新一: 1, 新二: 2, 旧三: 3 });
  assert.deepEqual(b.fm, { 新一: "x" });
  assert.match(record.label, /批量重命名属性 旧一 → 新一、旧二 → 新二/);
});

test("多标签同时重命名：tagRenames 正文 + frontmatter 一次完成", async () => {
  const a: FakeFile = {
    path: "a.md",
    fm: { tags: ["甲", "乙", "留"] },
    content: "正文 #甲 与 #乙 还有 #乙/子",
  };
  const app = makeApp([a]);
  const { record, applied } = await applyBulk(app as never, {
    files: [a] as never,
    kind: "tag",
    mode: "rename",
    includeDescendants: true,
    tagRenames: [
      { from: "甲", to: "新甲" },
      { from: "乙", to: "新乙" },
    ],
  });
  assert.equal(applied, 1);
  assert.deepEqual(a.fm.tags, ["新甲", "新乙", "留"]);
  const text = app.contentByPath.get("a.md") ?? "";
  assert.equal(text.includes("#新甲"), true);
  assert.equal(text.includes("#新乙/子"), true);
  assert.equal(record.snapshots[0].content, "正文 #甲 与 #乙 还有 #乙/子");
  assert.match(record.label, /批量重命名标签 #甲 → #新甲、#乙 → #新乙/);
});

test("输入拆分：标签与属性值都支持中英文逗号一次多个", () => {
  assert.deepEqual(splitTagInput("#甲,乙，丙；丁  戊"), ["甲", "乙", "丙", "丁", "戊"]);
  assert.deepEqual(splitValueInput("甲,乙，丙\n丁"), ["甲", "乙", "丙", "丁"]);
  // 属性值保留内容里的空格与分号，只在逗号/换行处拆分
  assert.deepEqual(splitValueInput("Hello World; v2，第二值"), ["Hello World; v2", "第二值"]);
  assert.deepEqual(splitValueInput(" , ， "), []);
});

test("预览对象值：不显示 [object Object]，改为紧凑 JSON", async () => {
  const a: FakeFile = { path: "a.md", fm: { 复杂: [{ k: 1 }, { n: "v" }] } };
  const app = makeApp([a]);
  const pv = await previewBulkApply(app as never, {
    files: [a] as never,
    kind: "property",
    mode: "delete",
    propNames: ["复杂"],
  });
  assert.equal(pv.willAffect, 1);
  assert.equal(pv.rows[0].detail.includes("[object Object]"), false);
  assert.match(pv.rows[0].detail, /\{"k":1\}/);
});