// M1-3 单测：视图导航表与 51 个旧 id 必须严丝合缝
// 只测纯逻辑，不 import obsidian。

import { test } from "node:test";
import assert from "node:assert/strict";

import { LEGACY_VIEW_IDS } from "../core/views/view-ids.ts";
import { NAV, navCoverage, navIndex } from "../core/views/nav.ts";

test("导航表：51 个旧视图一条不缺（下线视图除外）、无重复、无未知（另允许 workbench- 新视图）", () => {
  const c = navCoverage();
  assert.equal(c.total, 51);
  assert.equal(c.inNav, 36);
  assert.deepEqual([...c.removed].sort(), [
    "author-summary-view",
    "book-entry-view",
    "duplicate-task-board",
    "flomo-view",
    "folder-outline-view",
    "friend-view",
    "growth-trajectory-view",
    "heading-dup-browser",
    "heading-word-count",
    "highlight-blocks-view",
    "lighthouse-sidebar-view",
    "link-checkup-view",
    "link-health-view",
    "meaningless-link-view",
    "memoria-view",
    "mine-view",
    "outline-health-center-view",
    "recycle-bin-view",
    "star-map-view",
    "stats-view",
    "vault-changelog-ai-search",
    "vault-changelog-capture-inbox",
    "vault-changelog-doc-dup",
    "vault-changelog-knowledge-map",
    "vault-changelog-reading-profile",
  ]);
  assert.deepEqual(c.missing, []);
  assert.deepEqual(c.duplicated, []);
  assert.deepEqual(c.unknown, []);
});

test("导航表：三个模块都在，且模块归属与视图表一致", () => {
  assert.deepEqual(NAV.map((m) => m.id), ["changelog", "outline", "knowledge"]);
  const byId = new Map(LEGACY_VIEW_IDS.map((v) => [v.id, v.module]));
  for (const module of NAV) {
    for (const group of module.groups) {
      for (const view of group.views) {
        const expected = byId.get(view.id) ?? (view.id.startsWith(`workbench-${module.id}-`) ? module.id : undefined);
        assert.equal(expected, module.id, `${view.id} 挂错模块`);
      }
    }
  }
});

test("导航表：分组不空、组 id 在模块内唯一", () => {
  for (const module of NAV) {
    const seen = new Set<string>();
    for (const group of module.groups) {
      assert.ok(group.views.length > 0, `${module.id}/${group.id} 是空组`);
      assert.equal(seen.has(group.id), false, `${module.id} 组 id 重复：${group.id}`);
      seen.add(group.id);
      assert.ok(group.label.trim().length > 0);
    }
  }
});

test("导航表：每条都有名字、图标、位置", () => {
  for (const module of NAV) {
    for (const group of module.groups) {
      for (const view of group.views) {
        assert.ok(view.label.trim().length > 0, `${view.id} 缺 label`);
        assert.ok(view.icon.trim().length > 0, `${view.id} 缺 icon`);
        assert.ok(["main", "left", "right"].includes(view.side), `${view.id} 的 side 不合法`);
      }
    }
  }
});

test("导航索引：按 id 能查到所属模块与分组", () => {
  const index = navIndex();
  const hit = index.get("outline-board-view");
  assert.equal(hit?.module, "outline");
  assert.equal(hit?.group, "大纲");
  assert.equal(index.size, 36);
});

test("导航表：侧栏视图落点不回落到主区（含写作台左栏）", () => {
  const index = navIndex();
  const expected: Record<string, string> = {
    "vault-changelog-explorer": "left",
    "vault-changelog-property-tree": "left",
    "vault-changelog-reading-calendar": "left",
    "vault-changelog-tag-tree": "left",
    "vault-changelog-card-workspace": "left",
    "writing-desk-view": "left",
    "vault-changelog-panel": "right",
    "vault-changelog-outline-by-date": "right",
    "vault-changelog-incomplete-notes": "right",
    "vault-changelog-staging": "right",
    "vault-changelog-underlines": "right",
    "heading-bookmarks-view": "right",
    "workbench-outline-structure": "right",
    "workbench-outline-books-center": "right",
    "highlight-blocks-sidebar-view": "right",
  };
  for (const [id, side] of Object.entries(expected)) {
    assert.equal(index.get(id)?.view.side, side, `${id} 应落 ${side}`);
  }
});

test("导航表：模块分组数与已知旧目录一致（01 四组 / 03 四组 / 02 六组）", () => {
  const counts = Object.fromEntries(NAV.map((m) => [m.id, m.groups.length]));
  assert.deepEqual(counts, { changelog: 4, outline: 4, knowledge: 6 });
});
