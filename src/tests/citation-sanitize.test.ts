// 2026-12-30 大河田野落地 P0 回归：
// 1) 计划引用唯一判定（标签 / 正文手写 #计划引用 / planToCite 并集）；
// 2) 引用目标语法解析（隐藏注释优先，兼容 [引用目标:: …]，去重、去别名与标题锚点）；
// 3) 高亮块内联属性「神秘收起」回归：旧 CSS 无差别隐藏 inline-field / 整段 p / internal-link 已撤掉，
//    仅按旧插件元数据 key 精准隐藏；正文改动 → 增量刷新宿主链已接上。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hasPlanTag,
  hasPlanTagInContent,
  isCitationPlanned,
  planTagInBlock,
  extractCitationTargets,
  stripCitationTargetMarkup,
  citationTierOf,
  CITATION_DISPOSITION_META,
} from "../modules/knowledge/ports/02/services/citationService.ts";

const read = (...parts: string[]): string => readFileSync(join(process.cwd(), ...parts), "utf8");

test("计划引用判定：tags / 正文手写 / 动态标记三路并集", () => {
  assert.equal(hasPlanTag(["计划引用"]), true);
  assert.equal(hasPlanTag(["#计划引用", "写作"]), true);
  assert.equal(hasPlanTag(["计划引用清单"]), false);
  assert.equal(hasPlanTag(undefined), false);

  assert.equal(hasPlanTagInContent("这段想写进文章 #计划引用"), true);
  assert.equal(hasPlanTagInContent("第一行\n#计划引用\n第三行"), true);
  assert.equal(hasPlanTagInContent("话题 #计划引用清单 不算"), false);
  assert.equal(hasPlanTagInContent("没有标签"), false);

  assert.equal(isCitationPlanned({ planToCite: true }), true);
  assert.equal(isCitationPlanned({ tags: ["计划引用"] }), true);
  assert.equal(isCitationPlanned({ content: "手写 #计划引用" }), true);
  assert.equal(isCitationPlanned({ content: "普通内容", tags: ["其它"] }), false);
  assert.equal(planTagInBlock({ planToCite: true, content: "没有标签" }), false);
});

test("引用目标解析：注释优先、兼容方括号、去重并清理别名/标题锚点", () => {
  assert.deepEqual(extractCitationTargets("正文\n%% 引用目标:: [[长文甲]] %%"), ["长文甲"]);
  assert.deepEqual(extractCitationTargets("[引用目标:: [[长文乙#二节|别名]]]"), ["长文乙"]);
  assert.deepEqual(
    extractCitationTargets("%% 引用目标:: [[A]] %%\n%% 引用目标:: [[A#x]] %%\n[引用目标:: [[B]]]"),
    ["A", "B"],
  );
  assert.deepEqual(extractCitationTargets("[引用目标:: 纯文本目标]"), ["纯文本目标"]);
  assert.deepEqual(extractCitationTargets("普通 [[链接]] 不是引用目标"), []);
});

test("引用目标语法不进展示正文；分流档位五类齐全", () => {
  const clean = stripCitationTargetMarkup("第一段\n%% 引用目标:: [[长文甲]] %%\n第二段");
  assert.equal(clean, "第一段\n\n第二段");
  assert.equal(stripCitationTargetMarkup("保留 [计划:: 明天] 不动"), "保留 [计划:: 明天] 不动");

  assert.equal(citationTierOf({ citedCount: 2, planned: true, directionCount: 1 }), "cited");
  assert.equal(citationTierOf({ planned: true, directionCount: 2 }), "writing");
  assert.equal(citationTierOf({ planned: true, directionCount: 0 }), "inbox");
  assert.equal(citationTierOf({}), "none");
  for (const k of ["keep", "essence", "writing", "reverse", "archive"] as const) {
    assert.ok(CITATION_DISPOSITION_META[k]?.label, `缺少分流档位 ${k}`);
  }
});

test("内联属性吞段修复：旧 CSS 不再无差别隐藏 inline-field / internal-link / 整段 p", () => {
  const cssRaw = read("src", "modules", "knowledge", "ports", "02", "services", "CalloutStyles.ts");
  const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!css.includes('*[class*="inline-field"]'), "不得再按 class 子串隐藏 inline-field");
  assert.ok(!css.includes('p:has(span[class*="inline-field"])'), "不得再隐藏包含 inline-field 的整段 p");
  assert.ok(!css.includes("a.internal-link"), "不得隐藏正文里的普通 [[双链]]");
  assert.ok(css.includes('a[href^="#hl-"]'), "仅保留高亮锚点链接隐藏");

  const md = read("src", "modules", "knowledge", "ports", "02", "components", "MarkdownProcessors.ts");
  assert.ok(md.includes("LEGACY_META_FIELD_KEYS"), "元数据隐藏必须按旧插件 key 白名单");
  assert.ok(!/el\.classList\.contains\('dataview'\)/.test(md), "不得再按 dataview class 无差别隐藏");
});

test("反向同步链路：宿主提供 refreshFiles，modify 事件防抖增量刷新并同步标签", () => {
  const host = read("src", "modules", "knowledge", "host.ts");
  assert.ok(host.includes("refreshFiles(paths: string[]): Promise<void>"), "接口需声明 refreshFiles");
  assert.ok(host.includes("syncCitationFlagsFromBlocks"), "需有标签→planToCite 同步函数");
  assert.ok(host.includes("updateBlockMetaBatch"), "批量写动态元数据，避免逐块落盘");

  const index = read("src", "modules", "knowledge", "index.ts");
  assert.ok(index.includes("pendingModifiedPaths"), "需按路径收集修改文件");
  assert.ok(index.includes("host.refreshFiles(batch)"), "修改后调用增量刷新");
  assert.ok(index.includes("services.appPort.vault.offref(modifyRef)"), "卸载时需摘除监听");
  assert.ok(index.includes("clearTimeout(vaultModifyTimer)"), "卸载时需清防抖定时器");
});
