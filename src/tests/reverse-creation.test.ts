import { test } from "node:test";
import assert from "node:assert/strict";
import {
  composeWorkMarkdown,
  contentHash,
  diffVersions,
  emptyReverseData,
  extractNoteExcerpt,
  findSourceCandidates,
  groupDuplicateBlocks,
  isReverseExemptFrontmatter,
  mergeDuplicateGroup,
  normalizeText,
  rankByReuse,
  REVERSE_EXEMPT_FLAG,
  similarity,
  type ReverseBlock,
} from "../core/reverse-creation/reverse-creation.ts";

function block(partial: Partial<ReverseBlock> & { id: string; text: string }): ReverseBlock {
  return {
    kind: "clip",
    tags: [],
    createdAt: "2026-12-17T00:00:00.000Z",
    useCount: 0,
    ...partial,
  };
}

test("规范化与 hash：空白/全半角/尾标点不同但内容相同 → 同 hash", () => {
  assert.equal(normalizeText("  你好，世界  "), normalizeText("你好,世界。"));
  assert.equal(contentHash(normalizeText("ＡＢＣ １２３")), contentHash(normalizeText("abc 123")));
  assert.notEqual(contentHash("内容A"), contentHash("内容B"));
});

test("相似度：相同为 1，无关接近 0，微调版高相似", () => {
  assert.equal(similarity("一段完全相同的文字", "一段完全相同的文字"), 1);
  assert.ok(similarity("床前明月光，疑是地上霜", "今天天气不错，出门散步") < 0.2);
  assert.ok(similarity("床前明月光，疑是地上霜", "床前明月光，疑似地上霜") > 0.6);
});

test("句级 diff：保留/新增/删除与相似度", () => {
  const base = "第一句保留。第二句会被改写。第三句会被删掉。";
  const next = "第一句保留。第二句被改写成了新说法。第四句是新增的。";
  const d = diffVersions(base, next);
  assert.deepEqual(d.kept, ["第一句保留"]);
  assert.ok(d.added.includes("第四句是新增的"));
  assert.ok(d.removed.includes("第三句会被删掉"));
  assert.ok(d.similarity > 0 && d.similarity < 1);
});

test("重复簇：精确归簇 + 近似并簇，主块取复用多者", () => {
  const blocks = [
    block({ id: "a", text: "重复检测应保留差异而不是堆副本。", useCount: 0 }),
    block({ id: "b", text: "  重复检测应保留差异而不是堆副本 ", useCount: 2, createdAt: "2026-12-17T01:00:00.000Z" }),
    block({ id: "c", text: "重复检测应保留差异而非堆副本。", useCount: 0 }),
    block({ id: "d", text: "完全无关的一段内容，讲的是别的事情。" }),
  ];
  const groups = groupDuplicateBlocks(blocks);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].primaryId, "b");
  assert.deepEqual([...groups[0].memberIds].sort(), ["a", "c"]);
  assert.equal(groups[0].relation, "near");
});

test("合并重复簇：复用次数累计、副本移除、其余块保留", () => {
  const data = {
    ...emptyReverseData(),
    blocks: [
      block({ id: "p", text: "主块内容", useCount: 3, templateUseCount: 1 }),
      block({ id: "m1", text: "主块内容", useCount: 2 }),
      block({ id: "m2", text: "别的块", useCount: 5 }),
    ],
  };
  const next = mergeDuplicateGroup(data, { primaryId: "p", memberIds: ["m1"], relation: "exact", minSimilarity: 1 });
  assert.equal(next.blocks.length, 2);
  const p = next.blocks.find((b) => b.id === "p");
  assert.equal(p?.useCount, 5);
  assert.equal(p?.templateUseCount, 1);
  assert.ok(next.blocks.some((b) => b.id === "m2" && b.useCount === 5));
});

test("复用排序：直接用 > 模板派生 > 采集时间", () => {
  const list = [
    block({ id: "new", text: "x", createdAt: "2026-12-17T10:00:00.000Z" }),
    block({ id: "hot", text: "x", useCount: 2, createdAt: "2026-12-01T00:00:00.000Z" }),
    block({ id: "tpl", text: "x", isTemplate: true, templateUseCount: 1, createdAt: "2026-12-01T00:00:00.000Z" }),
  ];
  assert.deepEqual(rankByReuse(list).map((b) => b.id), ["hot", "tpl", "new"]);
});

test("来源候选：为产出找最相近素材并附 diff", () => {
  const clips = [
    block({ id: "c1", text: "第一句保留。第二句会被改写。" }),
    block({ id: "c2", text: "完全不相关的内容。" }),
  ];
  const hits = findSourceCandidates("第一句保留。第二句被改写成了新说法。", clips, 2);
  assert.equal(hits[0].block.id, "c1");
  assert.ok(hits[0].similarity > hits[1].similarity);
  assert.equal(hits[0].diff.kept.length, 1);
});

test("引用式作品：按标题/块锚点提取正文，整篇去 frontmatter", () => {
  const md = "---\ntitle: 源\n---\n# 第一章\n正文甲。\n## 小节\n小节内容。\n# 第二章\n正文乙。\n\n独立段落有块锚点。 ^blk-1\n紧跟的同一段。";
  assert.ok(!extractNoteExcerpt(md).includes("title: 源"));
  assert.equal(extractNoteExcerpt(md, "#第一章").includes("小节内容"), true);
  assert.ok(!extractNoteExcerpt(md, "#第一章").includes("正文乙"));
  assert.equal(extractNoteExcerpt(md, "#第二章").includes("正文乙"), true);
  const blk = extractNoteExcerpt(md, "^blk-1");
  assert.ok(blk.includes("独立段落有块锚点"));
  assert.ok(blk.includes("紧跟的同一段"));
  assert.ok(!blk.includes("^blk-1"));
  assert.equal(extractNoteExcerpt(md, "#不存在").includes("正文乙"), true);
});

test("引用式作品：渲染 Markdown 带豁免标记与来源双链，frontmatter 判定可读", () => {
  const md = composeWorkMarkdown(
    "我的成稿",
    [
      { kind: "note", path: "笔记/源一.md", anchor: "#第一章" },
      { kind: "clip", blockId: "c1", label: "素材" },
    ],
    [{ label: "源一", text: "第一段正文" }, { label: "素材", text: "第二段正文" }],
  );
  assert.ok(md.startsWith("---\n"));
  assert.ok(md.includes(`${REVERSE_EXEMPT_FLAG}: true`));
  assert.ok(md.includes('"[[笔记/源一#第一章]]"'));
  assert.ok(md.includes("第一段正文\n\n第二段正文"));
  assert.equal(isReverseExemptFrontmatter({ [REVERSE_EXEMPT_FLAG]: true }), true);
  assert.equal(isReverseExemptFrontmatter({ [REVERSE_EXEMPT_FLAG]: "true" }), true);
  assert.equal(isReverseExemptFrontmatter({}), false);
  assert.equal(isReverseExemptFrontmatter(undefined), false);
});

test("豁免查重：exemptFromDup 的块不进入重复簇", () => {
  const blocks = [
    block({ id: "a", text: "一句会被反复引用的成稿内容。", exemptFromDup: true }),
    block({ id: "b", text: "一句会被反复引用的成稿内容。" }),
  ];
  assert.equal(groupDuplicateBlocks(blocks).length, 0);
  assert.equal(groupDuplicateBlocks([{ ...blocks[0], exemptFromDup: false }, blocks[1]]).length, 1);
});