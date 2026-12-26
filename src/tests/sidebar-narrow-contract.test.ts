/**
 * P2-6 侧栏八视图窄容器契约（豆包工作 · 2026-12-26）
 * 锁住：八个侧栏视图根节点都进了 mobile-safety.css 的侧栏容器查询第三批，且该批不新增 !important。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../styles/mobile-safety.css", import.meta.url), "utf8");
const MARK = "P2-6 第三批（2026-12-26）";
const from = css.indexOf(MARK);
const commentStart = from >= 0 ? css.lastIndexOf("/*", from) : -1;
const block = commentStart >= 0 ? css.slice(commentStart) : "";
const code = block.replace(/\/\*[\s\S]*?\*\//g, "");

test("侧栏八视图根节点全部纳入容器查询第三批，且 0 !important", () => {
  assert.ok(from >= 0, "mobile-safety.css 缺少 P2-6 第三批段落");
  for (const cls of [".vc-cw", ".os-root", ".hdbm-root", ".wb-books-center", ".vc-pt-root", ".vc-obd-root", ".vc-ul-root", ".vc-staging-root"]) {
    assert.ok(block.includes(cls), `第三批缺少 ${cls}`);
  }
  assert.ok(block.includes("@container (max-width: 360px)"), "缺少 360px 容器查询");
  assert.ok(block.includes("container-type: inline-size"), "缺少容器查询挂载");
  assert.ok(block.includes("env(safe-area-inset-bottom"), "缺少底部安全区避让");
  assert.ok(!/!important/.test(code), "第三批不得新增 !important");
});