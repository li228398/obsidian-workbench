import { test } from "node:test";
import assert from "node:assert/strict";
import { fusionRedirectIds, resolveFusionTarget } from "../core/views/fusion-redirect.ts";

test("融合重定向：被收编的旧视图都指向新融合视图与页签", () => {
  assert.deepEqual(resolveFusionTarget("heading-dup-browser"), {
    viewId: "workbench-outline-governance",
    opts: { tab: "dup:headings" },
  });
  assert.deepEqual(resolveFusionTarget("vault-changelog-doc-dup"), {
    viewId: "workbench-outline-governance",
    opts: { tab: "dup:fragments" },
  });
  assert.deepEqual(resolveFusionTarget("link-health-view"), {
    viewId: "workbench-outline-governance",
    opts: { tab: "quality:links" },
  });
  assert.deepEqual(resolveFusionTarget("recycle-bin-view"), {
    viewId: "workbench-outline-governance",
    opts: { tab: "recycle" },
  });
  assert.deepEqual(resolveFusionTarget("author-summary-view"), {
    viewId: "workbench-outline-books-center",
    opts: { tab: "authors" },
  });
  assert.deepEqual(resolveFusionTarget("lighthouse-sidebar-view"), {
    viewId: "workbench-changelog-advanced-search",
    opts: { tab: "lighthouse" },
  });
});

test("融合重定向：显式 tab 优先、未收编视图原样返回", () => {
  const withTab = resolveFusionTarget("vault-changelog-doc-dup", { tab: "dup:headings" });
  assert.equal(withTab.viewId, "workbench-outline-governance");
  assert.equal(withTab.opts?.tab, "dup:headings");
  const plain = { tab: "x", side: "right" as const };
  assert.deepEqual(resolveFusionTarget("vault-changelog-home", plain), {
    viewId: "vault-changelog-home",
    opts: plain,
  });
});

test("融合重定向：清单稳定覆盖 13 个旧视图", () => {
  assert.equal(fusionRedirectIds().length, 13);
});