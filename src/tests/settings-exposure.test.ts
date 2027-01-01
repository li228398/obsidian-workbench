// 2026-12-27 · 豆包工作：设置补全与标签前缀展示的回归测试
// 守三件事：
//   ① 01 补全 / 词典 / 标签根 / 忽略范围 / 未完成笔记的键都进了统一设置区，且能读时投影到 host.settings；
//   ② 旧 data.json 的 changelog.completion 整份对象在未显式保存新项时仍然生效（迁移不丢自定义词典与前缀）；
//   ③ 02 标签命名空间前缀的展示剥离与筛选匹配（展示态选中、原始标签命中）语义稳定。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { SettingsStore } = await import("../core/settings/store.ts");
const { CHANGELOG_SETTINGS_SECTION, bindSettingsProjection, parseSettingList } = await import(
  "../modules/changelog/settings-section.ts"
);
const { DEFAULT_COMPLETION } = await import("../modules/changelog/ports/01/settings.ts");
const { configureTagNamespaces, displayTag, displayTags, stripTagNamespace, tagMatchesDisplay } = await import(
  "../modules/knowledge/ports/02/core/tagNamespace.ts"
);

function makeStore(): InstanceType<typeof SettingsStore> {
  return new SettingsStore({ schemaVersion: 1, modules: {} } as never, [CHANGELOG_SETTINGS_SECTION], async () => {});
}

function makeCtx(store: InstanceType<typeof SettingsStore>) {
  // 与运行期 ModuleContext.settings 同形：has 只认显式落盘；state 读旧 state 桶；get 含默认值
  return {
    settings: {
      has: (key: string) => store.has("changelog", key),
      get: (key: string) => store.get("changelog", key),
      set: (key: string, value: unknown) => store.set("changelog", key, value),
      state: {
        get: <T>(path: string, fallback: T): T =>
          path.startsWith("changelog.")
            ? store.getState("changelog", path.slice("changelog.".length), fallback)
            : fallback,
      },
    },
  } as never;
}

test("设置区已暴露：自动补全与词典、标签根、扫描排除、未完成笔记", () => {
  const keys = new Set(CHANGELOG_SETTINGS_SECTION.items.map((it) => it.key));
  for (const k of [
    "completion-enabled",
    "completion-scopes",
    "completion-dictionary-paths",
    "completion-dictionary-col-delim",
    "completion-dictionary-insert-delim",
    "completion-dictionary-caret",
    "completion-semantic-prefix",
    "completion-block-ref-prefix",
    "completion-min-score",
    "completion-rank-match",
    "completion-rank-semantic",
    "completion-rank-history",
    "completion-rank-freshness",
    "completion-rank-scope",
    "completion-rank-prior",
    "completion-match-prefix",
    "completion-match-coverage",
    "completion-match-position",
    "completion-weight-current-file",
    "completion-weight-vault",
    "completion-weight-dictionary",
    "completion-weight-semantic",
    "completion-weight-frontmatter-key",
    "completion-weight-frontmatter-value",
    "completion-weight-tag",
    "completion-weight-block-ref",
    "km-tag-roots",
    "tag-tree-skip-roots",
    "tag-tree-ignore-tags",
    "ignore-folders",
    "excluded-tags",
    "incomplete-target-words",
    "incomplete-include-folders",
    "incomplete-exclude-folders",
    "incomplete-exclude-tags",
  ]) {
    assert.ok(keys.has(k), `缺少设置项 ${k}`);
  }
  const scopes = CHANGELOG_SETTINGS_SECTION.items.find((it) => it.key === "completion-scopes");
  assert.equal(scopes?.kind, "multiselect");
  assert.ok(scopes && scopes.kind === "multiselect" && scopes.options.length >= 6, "补全范围选项应覆盖 ready 范围");
});

test("投影：补全旧对象兜底 + 新设置覆盖，字典与前缀读时现算", async () => {
  const store = makeStore();
  const legacy = {
    ...DEFAULT_COMPLETION,
    dictionaryPaths: "词典/我的词库.md",
    dictionaryInsertDelim: "->",
    semanticPrefix: "::",
    blockRefRender: false,
    minChars: 2,
  };
  const host: any = {
    settings: {
      completion: legacy,
      kmTagRoots: ["文章"],
      tagTreeSkipRoots: ["文章"],
      tagTreeIgnoreTags: ["高亮块*"],
      ignoreFolders: [".obsidian"],
      excludedTags: [],
      incompleteNotes: { targetWords: 12345, excludeFolders: ["模板"], excludeTags: ["草稿"], ignoredPaths: [], headerCollapsed: false },
    },
  };
  bindSettingsProjection(host, makeCtx(store));

  // 未显式保存任何新键：全部沿用旧 data.json 的 completion
  assert.equal(host.settings.completion.dictionaryPaths, "词典/我的词库.md");
  assert.equal(host.settings.completion.dictionaryInsertDelim, "->");
  assert.equal(host.settings.completion.semanticPrefix, "::");
  assert.equal(host.settings.completion.blockRefRender, false);
  assert.equal(host.settings.completion.minChars, 2);

  // 改设置项立刻反映到 host.settings.completion
  await store.set("changelog", "completion-dictionary-paths", "词典/A.md\n词典/B.md");
  await store.set("changelog", "completion-min-chars", 3);
  await store.set("changelog", "completion-scopes", ["currentFile", "dictionary"]);
  assert.equal(host.settings.completion.dictionaryPaths, "词典/A.md\n词典/B.md");
  assert.equal(host.settings.completion.minChars, 3);
  assert.deepEqual(host.settings.completion.scopes, ["currentFile", "dictionary"]);

  // 列表 / 数字类设置：文本解析并投影
  await store.set("changelog", "km-tag-roots", "关键词, 文章\n#选题");
  await store.set("changelog", "ignore-folders", "/.obsidian/\n模板");
  await store.set("changelog", "incomplete-include-folders", "/A永久笔记/\nB日常笔记");
  await store.set("changelog", "incomplete-exclude-folders", "模板\n归档");
  assert.deepEqual(host.settings.kmTagRoots, ["关键词", "文章", "选题"]);
  assert.deepEqual(host.settings.ignoreFolders, [".obsidian", "模板"]);
  assert.deepEqual(host.settings.incompleteNotes.includeFolders, ["A永久笔记", "B日常笔记"]);
  assert.deepEqual(host.settings.incompleteNotes.excludeFolders, ["模板", "归档"]);
  assert.equal(host.settings.incompleteNotes.targetWords, 12345);
});

test("parseSettingList：逗号/换行混排、去 # 与去首尾斜杠、去重保序", () => {
  assert.deepEqual(parseSettingList(" #草稿, 模板\n草稿\n", { stripHash: true }), ["草稿", "模板"]);
  assert.deepEqual(parseSettingList("/a/\n/a\nb/", { stripSlashes: true }), ["a", "b"]);
});

test("标签前缀：展示剥离、父级筛选命中、无前缀与非目标前缀保持原样", () => {
  configureTagNamespaces(["高亮块"]);
  assert.equal(stripTagNamespace("高亮块/编程/前端"), "编程/前端");
  assert.equal(displayTag("高亮块/编程/前端"), "编程/前端");
  assert.equal(displayTag("#高亮块/编程/前端"), "#编程/前端");
  assert.equal(displayTag("高亮块"), "高亮块", "只有根没有子级时不剥");
  assert.equal(displayTag("普通标签"), "普通标签");
  assert.equal(stripTagNamespace("编程/前端"), "编程/前端");
  assert.deepEqual(displayTags(["高亮块/编程/前端", "普通标签", "编程/前端"]), ["编程/前端", "普通标签"]);

  assert.equal(tagMatchesDisplay("高亮块/编程/前端", "编程/前端"), true);
  assert.equal(tagMatchesDisplay("高亮块/编程/前端", "编程"), true, "父级按段前缀命中子标签");
  assert.equal(tagMatchesDisplay("高亮块/编程/前端", "编程/后端"), false);

  configureTagNamespaces([]);
  assert.equal(displayTag("高亮块/编程/前端"), "高亮块/编程/前端", "留空配置表示不剥前缀");
  configureTagNamespaces(["高亮块"]);
});