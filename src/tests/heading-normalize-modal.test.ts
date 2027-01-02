// 2027-01-02 豆包工作 · 1.1.8 标题规范化迁回单测
// 覆盖：建议收集（只做高置信 trim / 去重后缀）与改名应用（行号+内容双白名单、跳过预览期漂移）
import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { collectNormalizeItems, applyNormalization } = await import(
  "../modules/outline/heading-normalize-modal.ts"
);

function makeApp(content: string, headings: Array<{ heading: string; line: number; level: number }>) {
  let text = content;
  return {
    app: {
      metadataCache: {
        getFileCache: () => ({
          headings: headings.map((h) => ({
            heading: h.heading,
            level: h.level,
            position: { start: { line: h.line, col: 0 }, end: { line: h.line, col: h.heading.length } },
          })),
        }),
      },
      vault: {
        cachedRead: async () => text,
        modify: async (_file: unknown, next: string) => {
          text = next;
        },
      },
    },
    getText: () => text,
  };
}

test("collectNormalizeItems 只收集高置信脏标题并默认全选", () => {
  const file = { path: "note.md", basename: "note" } as never;
  const { app } = makeApp("# Alpha (1)\n正文\n##  Beta   标题  \n### 销量 2024", [
    { heading: "Alpha (1)", line: 0, level: 1 },
    { heading: " Beta   标题 ", line: 2, level: 2 },
    { heading: "销量 2024", line: 3, level: 3 },
  ]);
  const items = collectNormalizeItems(app as never, file, new Set(["trim", "dedupe-suffix"]));
  assert.equal(items.length, 2);
  assert.deepEqual(
    items.map((i) => [i.oldHeading, i.newHeading, i.rule, i.chosen]),
    [
      ["Alpha (1)", "Alpha", "dedupe-suffix", true],
      [" Beta   标题 ", "Beta 标题", "trim", true],
    ].map(([a, b, r, c]) => [a, b, r, c]),
  );
});

test("applyNormalization 改标题并跳过预览期已漂移的行", async () => {
  const file = { path: "note.md", basename: "note" } as never;
  const { app, getText } = makeApp("# Alpha (1)\n正文\n## Gamma (2)\n", []);
  const res = await applyNormalization(
    app as never,
    file,
    [
      { line: 0, level: 1, oldHeading: "Alpha (1)", newHeading: "Alpha", rule: "dedupe-suffix", chosen: true },
      { line: 2, level: 2, oldHeading: "Beta (2)", newHeading: "Beta", rule: "dedupe-suffix", chosen: true },
    ],
    false,
  );
  assert.equal(res.renamed, 1);
  assert.equal(res.skippedStale, 1);
  assert.equal(getText(), "# Alpha\n正文\n## Gamma (2)\n");
});

test("applyNormalization 未勾选项不落盘", async () => {
  const file = { path: "note.md", basename: "note" } as never;
  const { app, getText } = makeApp("# Alpha (1)\n", []);
  const res = await applyNormalization(
    app as never,
    file,
    [{ line: 0, level: 1, oldHeading: "Alpha (1)", newHeading: "Alpha", rule: "dedupe-suffix", chosen: false }],
    false,
  );
  assert.deepEqual(res, { renamed: 0, relinked: 0, files: 0, skippedStale: 0 });
  assert.equal(getText(), "# Alpha (1)\n");
});
