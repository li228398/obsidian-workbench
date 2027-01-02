// 2027-01-02 豆包工作 · 1.1.9 原生书签导入迁回单测
// 覆盖：JSON 校验、headingPath 精确定位（含同名祖先消歧）、file → 首个 H1、纯增量统计。
import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { parseNativeBookmarkJson, resolveNativeHeading, resolveNativeFileH1, runNativeBookmarkImport } = await import(
  "../modules/outline/bookmark-native-import.ts"
);

type H = {
  original: string;
  coreTitle: string;
  level: number;
  filePath: string;
  position: { startLine: number };
};

function makeIndex(headingsByFile: Record<string, H[]>) {
  return {
    computeCoreTitle: (t: string) => t.trim(),
    getFileHeadingsUnfiltered: (path: string) => headingsByFile[path] ?? [],
    getFileHeadingsLiteUnfiltered: (path: string) => headingsByFile[path] ?? [],
  };
}

test("parseNativeBookmarkJson 只接受含 items 数组的合法 JSON", () => {
  assert.deepEqual(parseNativeBookmarkJson('{"items":[]}'), []);
  assert.equal(parseNativeBookmarkJson("not json"), null);
  assert.equal(parseNativeBookmarkJson('{"items":{}}'), null);
  assert.equal(parseNativeBookmarkJson("[]"), null);
});

test("resolveNativeHeading 用祖先链消歧同名标题，兜底取第一个", () => {
  const index = makeIndex({
    "a.md": [
      { original: "甲", coreTitle: "甲", level: 1, filePath: "a.md", position: { startLine: 0 } },
      { original: "目标", coreTitle: "目标", level: 2, filePath: "a.md", position: { startLine: 3 } },
      { original: "乙", coreTitle: "乙", level: 1, filePath: "a.md", position: { startLine: 6 } },
      { original: "目标", coreTitle: "目标", level: 2, filePath: "a.md", position: { startLine: 9 } },
    ],
  });
  const hit = resolveNativeHeading(index as never, {
    type: "heading",
    path: "a.md",
    headingPath: ["乙", "目标"],
  });
  assert.equal(hit?.position.startLine, 9);
  const fallback = resolveNativeHeading(index as never, {
    type: "heading",
    path: "a.md",
    headingPath: ["不存在", "目标"],
  });
  assert.equal(fallback?.position.startLine, 3);
  assert.equal(resolveNativeHeading(index as never, { path: "a.md", headingPath: [] }), null);
});

test("resolveNativeFileH1 取首个 H1，没有则跳过", () => {
  const index = makeIndex({
    "has.md": [
      { original: "H2", coreTitle: "H2", level: 2, filePath: "has.md", position: { startLine: 0 } },
      { original: "H1", coreTitle: "H1", level: 1, filePath: "has.md", position: { startLine: 2 } },
    ],
    "none.md": [{ original: "H2", coreTitle: "H2", level: 2, filePath: "none.md", position: { startLine: 0 } }],
  });
  assert.equal(resolveNativeFileH1(index as never, "has.md")?.position.startLine, 2);
  assert.equal(resolveNativeFileH1(index as never, "none.md"), null);
});

test("runNativeBookmarkImport 保留文件夹层级、去重统计并纯增量写入", async () => {
  const index = makeIndex({
    "dir/a.md": [{ original: "A", coreTitle: "A", level: 1, filePath: "dir/a.md", position: { startLine: 0 } }],
    "b.md": [{ original: "B", coreTitle: "B", level: 1, filePath: "b.md", position: { startLine: 0 } }],
    "c.md": [{ original: "C", coreTitle: "C", level: 1, filePath: "c.md", position: { startLine: 0 } }],
  });
  const existing = new Set(["dir/a.md#0"]);
  const groups: Array<{ id: string; title: string; parent?: string }> = [];
  const added: Array<{ filePath: string; line: number; parent?: string }> = [];
  let notified = 0;
  const store = {
    collectFingerprintInput: async () => ({ subHeadings: [], bodyHead: "" }),
    computeWordCount: async () => 12,
    createGroup: (title: string, parent?: string) => {
      const g = { id: `g${groups.length + 1}`, title, parent };
      groups.push(g);
      return g;
    },
    addBookmark: (spec: { filePath: string; line: number }, parent?: string) => {
      const key = `${spec.filePath}#${spec.line}`;
      if (existing.has(key)) return { ok: false, reason: "duplicate" };
      existing.add(key);
      added.push({ filePath: spec.filePath, line: spec.line, parent });
      return { ok: true, bookmark: { id: key } };
    },
    notifyChange: () => {
      notified++;
    },
  };
  const raw = JSON.stringify({
    items: [
      {
        type: "folder",
        title: "外层",
        items: [{ type: "file", path: "dir/a.md" }, { type: "file", path: "b.md" }, { type: "file", path: "c.md" }],
      },
      { type: "heading", path: "b.md", headingPath: ["B"] },
      { type: "file", path: "missing.md" },
      { type: "search", title: "忽略" },
    ],
  });
  const res = await runNativeBookmarkImport({
    store: store as never,
    headingIndex: index as never,
    configDir: ".obsidian",
    readConfigFile: async () => raw,
  });
  assert.equal(res.ok, true);
  assert.equal(res.added, 2);
  assert.equal(res.duplicate, 2);
  assert.equal(res.notFound, 1);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, "外层");
  assert.equal(added[0].parent, groups[0].id);
  assert.equal(notified, 1);
});

test("runNativeBookmarkImport 文件缺失或格式错误时明确失败", async () => {
  const base = { store: {} as never, headingIndex: makeIndex({}) as never, configDir: ".obsidian" };
  const missing = await runNativeBookmarkImport({
    ...base,
    readConfigFile: async () => {
      throw new Error("missing");
    },
  });
  assert.equal(missing.ok, false);
  const bad = await runNativeBookmarkImport({ ...base, readConfigFile: async () => "{}" });
  assert.equal(bad.ok, false);
});
