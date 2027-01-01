// 2026-12-31：计划引用自然标记 / 段落扫描 / 自然内联引用回归
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractMarkDate,
  extractMarkNote,
  stripCitationMarkup,
  upsertCitationMarkup,
  buildNaturalCitation,
} from "../modules/knowledge/ports/02/services/citationService.ts";
import {
  scanParagraphMarksInContent,
  findParagraphAtLine,
} from "../modules/knowledge/ports/02/services/paragraphMarks.ts";

const read = (...parts: string[]): string => readFileSync(join(process.cwd(), ...parts), "utf8");

test("计划引用内联属性：可见写法日期与备注可解析、可剥除，不吞正文；兼容旧隐藏注释", () => {
  const raw = "这段写得很清楚。 #计划引用 [标记日期:: 2026-12-31] [标记备注:: 放开头解释概念]";
  assert.equal(extractMarkDate(raw), "2026-12-31");
  assert.equal(extractMarkNote(raw), "放开头解释概念");
  assert.equal(stripCitationMarkup(raw), "这段写得很清楚。");
  assert.equal(stripCitationMarkup("普通 #其它 标签保留"), "普通 #其它 标签保留");
  const legacy = "旧笔记段落 #计划引用 %% 标记日期:: 2026-12-30 %% %% 标记备注:: 旧隐藏备注 %%";
  assert.equal(extractMarkDate(legacy), "2026-12-30");
  assert.equal(extractMarkNote(legacy), "旧隐藏备注");
  assert.equal(stripCitationMarkup(legacy), "旧笔记段落");
});

test("upsertCitationMarkup：保留段尾块锚点、其它标签与正文，只替换引用字段", () => {
  const base = "这一段很重要 #写作 ^hl-p-123";
  const planned = upsertCitationMarkup(base, {
    planned: true,
    date: "2026-12-31",
    note: "以后写作可用",
    target: "我的长文",
  });
  assert.ok(planned.includes("这一段很重要"));
  assert.ok(planned.includes("#写作"));
  assert.ok(planned.includes("#计划引用"));
  assert.ok(planned.includes("[标记日期:: 2026-12-31]"));
  assert.ok(planned.includes("[标记备注:: 以后写作可用]"));
  assert.ok(planned.includes("[引用目标:: [[我的长文]]]"));
  assert.ok(!planned.includes("%%"), "新保存不应再写隐藏注释");
  assert.ok(planned.endsWith("^hl-p-123"), "段尾锚点必须留在最后");

  const updated = upsertCitationMarkup(planned, { planned: true, date: "2027-01-01" });
  assert.equal((updated.match(/#计划引用/g) || []).length, 1, "不重复写计划引用标签");
  assert.ok(updated.includes("[标记日期:: 2027-01-01]"));
  assert.ok(!updated.includes("以后写作可用"), "空备注会清掉旧备注");

  const migrated = upsertCitationMarkup("旧段落 #计划引用 %% 标记日期:: 2026-12-30 %% %% 标记备注:: 旧备注 %% %% 引用目标:: [[旧文]] %% ^hl-old", { planned: true, date: "2026-12-31", note: "新备注" });
  assert.ok(migrated.includes("[标记日期:: 2026-12-31]"));
  assert.ok(migrated.includes("[标记备注:: 新备注]"));
  assert.ok(!migrated.includes("%%"), "旧隐藏注释保存后应转成可见属性");
  assert.ok(migrated.endsWith("^hl-old"));

  const removed = upsertCitationMarkup(updated, { planned: false });
  assert.ok(!removed.includes("#计划引用"));
  assert.ok(!removed.includes("标记日期"));
  assert.ok(removed.includes("这一段很重要"));
  assert.ok(removed.endsWith("^hl-p-123"));
});

test("行内原文引用：只生成不带 ! / 别名的块链接，交给「更好的嵌入」渲染原文，不复制原文", () => {
  const cite = buildNaturalCitation({
    id: "hl-1730000000-abcd",
    title: "目录树与高频工作台的张力",
    content: "完整原文不应该被复制进引用文本",
    filePath: "笔记/思考.md",
    fileName: "思考.md",
  });
  assert.equal(cite, "[[思考#^hl-1730000000-abcd]]");
  assert.ok(!cite.startsWith("![["));
  assert.ok(!cite.includes("|目录树"), "不带别名，否则「更好的嵌入」编辑器扩展匹配不到");
  assert.ok(!cite.includes("完整原文不应该被复制"));
  const bare = buildNaturalCitation({ id: "hl-1-a", title: "标题", filePath: "a.md" }, { withSee: false });
  assert.equal(bare, "[[a#^hl-1-a]]");
});

test("普通段落扫描：识别 #计划引用 与日期/备注，跳过 callout/代码块/标题", () => {
  const md = [
    "---",
    "tags: [日记]",
    "---",
    "# 标题",
    "",
    "第一段普通正文，觉得写得不错。 #计划引用 [标记日期:: 2026-12-31] [标记备注:: 留作素材] ^hl-p-abc",
    "",
    "> [!highlight] 高亮块",
    "> callout 里的 #计划引用 不归段落扫描",
    "> ^hl-block-1",
    "",
    "```",
    "代码里的 #计划引用 不算",
    "```",
    "",
    "手写没锚点的段落 #计划引用",
  ].join("\n");
  const marks = scanParagraphMarksInContent(md, "笔记/a.md", "a.md");
  assert.equal(marks.length, 2);
  assert.equal(marks[0].id, "hl-p-abc");
  assert.equal(marks[0].sourceKind, "paragraph");
  assert.equal(marks[0].markDate, "2026-12-31");
  assert.equal(marks[0].markNote, "留作素材");
  assert.equal(marks[0].content, "第一段普通正文，觉得写得不错。");
  assert.equal(marks[0].anchored, true);
  assert.equal(marks[1].anchored, false);
  assert.ok(marks[1].id.startsWith("p-"));
  assert.equal(marks[1].content, "手写没锚点的段落");
});

test("findParagraphAtLine：光标落在 callout/空行不返回段落，普通段落返回起止行", () => {
  const md = "第一行\n第二行\n\n> callout";
  const found = findParagraphAtLine(md, 1);
  assert.deepEqual(found, { start: 0, end: 1, raw: "第一行\n第二行" });
  assert.equal(findParagraphAtLine(md, 2), null);
  assert.equal(findParagraphAtLine(md, 3), null);
});

test("接线：高亮块更多菜单/编辑器右键/文档弹窗/大河田野/写作素材都接入同一链路", () => {
  const mdProc = read("src", "modules", "knowledge", "ports", "02", "components", "MarkdownProcessors.ts");
  assert.ok(mdProc.includes("计划引用管理…"));
  assert.ok(mdProc.includes("openCitationManagerModal"));
  const blockRef = read("src", "modules", "changelog", "ports", "01", "ui", "block-ref-inline.ts");
  assert.ok(blockRef.includes("BlockRefWidget"), "更好的嵌入：编辑模式把块链接行内渲染成原文");
  assert.ok(blockRef.includes('class: "vc-cite-sup"'), "块引用后紧跟的 [^n] 角标压成上标样式");
  assert.ok(blockRef.includes(":not(.footnotes a"), "文末脚注来源保持可点击出处链接，不重复展开原文");
  const tokens = read("src", "core", "tokens", "tokens.css");
  assert.ok(tokens.includes("--wb-c-cite:"), "引用色进语义令牌，随亮暗主题派生");
  assert.ok(tokens.includes("--wb-c-cite-line:"), "引用下划线用语义令牌");
  const refCss = read("src", "modules", "changelog", "ports", "01", "sync-refs-view.css");
  assert.ok(refCss.includes(".vc-blockref-body::before"), "行内引用前挂引用图标，与原生链接区分");
  assert.ok(refCss.includes("text-decoration-line: underline"), "行内引用带彩色下划线");
  assert.ok(refCss.includes("--p01-vc-cite-icon"), "引用图标走 SVG mask，跟随引用色");

  const index = read("src", "modules", "knowledge", "index.ts");
  assert.ok(index.includes("workbench-citation-manager"));
  assert.ok(index.includes("计划引用管理…"));

  const field = read("src", "modules", "knowledge", "ports", "02", "views", "FieldManorView", "FieldManorView.tsx");
  assert.ok(field.includes("paragraphMarks"), "大河田野需合并段落标记");

  const longform = read("src", "modules", "knowledge", "ports", "02", "components", "writing-desk", "longform", "LongformMode.tsx");
  assert.ok(longform.includes("paragraphMarks"), "写作台素材层需合并段落标记");

  const modal = read("src", "modules", "knowledge", "ports", "02", "components", "CitationManagerModal.ts");
  assert.ok(modal.includes("加入计划引用"));
  assert.ok(modal.includes("标记日期"));
  assert.ok(modal.includes("标记备注"));
  assert.ok(modal.includes("插入自然引用"));
  assert.ok(modal.includes("buildNaturalCitation"));

  const host = read("src", "modules", "knowledge", "host.ts");
  assert.ok(host.includes("rescanParagraphMarks"));
  assert.ok(host.includes("saveCitationItem"));
});
