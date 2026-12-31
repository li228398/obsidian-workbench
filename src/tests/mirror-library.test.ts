// 2026-12-27 v2.3：镜像 library 概况 / 阅读整理矩阵 / 大纲收藏投影 / 发布指纹。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  summarizeLibrary,
  summarizeReverseCreation,
  summarizePluginUsage,
  summarizeVaultWords,
  normalizeReadingStatus,
  type SnapshotLibraryDoc,
} from "../modules/knowledge/ports/02/cache/librarySummary.ts";
import { collectOutlineMirrorBookmarks } from "../modules/outline/bookmark-snapshot.ts";

function doc(path: string, has: boolean, readState: SnapshotLibraryDoc["readState"]): SnapshotLibraryDoc {
  return { path, name: path, ctime: 0, mtime: 0, blockCount: has ? 2 : 0, hasHighlights: has, readState };
}

test("阅读状态归一：中文 / 英文 / 空值按未读", () => {
  assert.equal(normalizeReadingStatus("已读"), "已读");
  assert.equal(normalizeReadingStatus(" done "), "已读");
  assert.equal(normalizeReadingStatus("在读"), "在读");
  assert.equal(normalizeReadingStatus("reading"), "在读");
  assert.equal(normalizeReadingStatus(undefined), "未读");
  assert.equal(normalizeReadingStatus("别的东西"), "未读");
});

test("全库阅读 × 高亮块矩阵：已读有块/无块、在读单列、未读有块/无块", () => {
  const docs = [
    doc("a.md", true, "已读"),
    doc("b.md", false, "已读"),
    doc("c.md", true, "在读"),
    doc("d.md", false, "在读"),
    doc("e.md", true, "未读"),
    doc("f.md", false, "未读"),
    doc("g.md", false, "未读"),
  ];
  assert.deepEqual(summarizeLibrary(docs), {
    totalDocs: 7,
    withHighlights: 3,
    withoutHighlights: 4,
    readTotal: 2,
    readWithHighlights: 1,
    readNoHighlights: 1,
    reading: 2,
    unreadWithHighlights: 1,
    unreadNoHighlights: 2,
  });
});

test("空库矩阵全 0，不产生 NaN", () => {
  assert.deepEqual(summarizeLibrary([]), {
    totalDocs: 0,
    withHighlights: 0,
    withoutHighlights: 0,
    readTotal: 0,
    readWithHighlights: 0,
    readNoHighlights: 0,
    reading: 0,
    unreadWithHighlights: 0,
    unreadNoHighlights: 0,
  });
});

test("大纲收藏投影：保留分组路径 / 阅读状态 / 进度 / 备注，坏节点跳过", () => {
  const root = {
    type: "group",
    title: "",
    children: [
      {
        type: "group",
        title: "论文",
        children: [
          {
            type: "bookmark",
            id: "b1",
            filePath: "notes/attention.md",
            title: "注意力机制",
            displayName: "Attention",
            level: 2,
            readState: "reading",
            progress: 140,
            note: "重读多头部分",
            status: "ok",
            wordCountNow: 3200,
            updatedAt: 100,
          },
        ],
      },
      { type: "bookmark", id: "b2", filePath: "a.md", title: "旧条目" },
      { type: "bookmark", id: "bad", filePath: "" },
      { type: "weird" },
    ],
  };
  const out = collectOutlineMirrorBookmarks(root);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    id: "b1",
    filePath: "notes/attention.md",
    fileName: "attention",
    title: "注意力机制",
    displayName: "Attention",
    groupPath: ["论文"],
    level: 2,
    readState: "reading",
    progress: 100,
    note: "重读多头部分",
    status: "ok",
    wordCount: 3200,
    updatedAt: 100,
  });
  assert.equal(out[1].readState, "unread");
  assert.equal(out[1].fileName, "a");
  assert.equal(collectOutlineMirrorBookmarks(null).length, 0);
});

test("v2.6 反向创作摘要：素材/作品/草稿/模板/复用计数 + 按日活跃 + 精选条目", () => {
  const d1 = new Date(2026, 11, 26, 9, 30, 0);
  const d2 = new Date(2026, 11, 27, 10, 0, 0);
  const raw = {
    version: 1,
    blocks: [
      { id: "c1", kind: "clip", title: "城市虹吸", text: "强省会吸走周边资源", tags: ["区域", "城市", "区域"], useCount: 5, lastUsedAt: d2.toISOString(), createdAt: d1.toISOString(), source: "web" },
      { id: "c2", kind: "clip", title: "财政依赖", text: "转移支付占比", tags: ["财政"], useCount: 1, lastUsedAt: d1.toISOString() },
      { id: "a1", kind: "artifact", title: "虹吸到溢出", text: "作品正文", tags: ["成稿"], useCount: 4, templateUseCount: 3, isTemplate: true, createdAt: d2.toISOString(), lastUsedAt: d2.toISOString() },
      { id: "a2", kind: "artifact", title: "县域提纲", text: "草稿正文", isDraft: true, tags: [], useCount: 0 },
      { id: "bad", kind: "clip", text: "" },
    ],
  };
  const rc = summarizeReverseCreation(raw);
  assert.ok(rc);
  assert.equal(rc!.available, true);
  assert.equal(rc!.clips, 2);
  assert.equal(rc!.artifacts, 2);
  assert.equal(rc!.drafts, 1);
  assert.equal(rc!.templates, 1);
  assert.equal(rc!.totalUses, 10);
  assert.equal(rc!.templateUses, 3);
  assert.equal(rc!.items.length, 4);
  const c1 = rc!.items.find((x) => x.id === "c1")!;
  assert.deepEqual(c1.tags, ["区域", "城市"]);
  assert.equal(c1.source, "web");
  const byDate = new Map(rc!.daily.map((d) => [d.date, d]));
  const k1 = `${d1.getFullYear()}-${String(d1.getMonth() + 1).padStart(2, "0")}-${String(d1.getDate()).padStart(2, "0")}`;
  const k2 = `${d2.getFullYear()}-${String(d2.getMonth() + 1).padStart(2, "0")}-${String(d2.getDate()).padStart(2, "0")}`;
  assert.deepEqual(byDate.get(k1), { date: k1, clips: 1, artifacts: 0, used: 1 });
  assert.deepEqual(byDate.get(k2), { date: k2, clips: 0, artifacts: 1, used: 2 });
});

test("v2.6 反向创作摘要：坏输入返回 undefined、空库给全 0、大库裁剪且正文/标签限长", () => {
  assert.equal(summarizeReverseCreation(null), undefined);
  assert.equal(summarizeReverseCreation("not json"), undefined);
  assert.equal(summarizeReverseCreation({ version: 1 }), undefined);
  const empty = summarizeReverseCreation({ version: 1, blocks: [] })!;
  assert.equal(empty.clips + empty.artifacts + empty.totalUses, 0);
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.daily, []);
  const long = "字".repeat(500);
  const blocks = Array.from({ length: 150 }, (_, i) => ({
    id: `c${i}`, kind: "clip", title: `素材${i}`, text: long,
    tags: ["a", "b", "c", "d", "e", "f", "g", "h"], useCount: i % 7,
    createdAt: new Date(2026, 0, 1 + (i % 20)).toISOString(),
  }));
  const rc = summarizeReverseCreation(JSON.stringify({ blocks }))!;
  assert.equal(rc.clips, 150);
  assert.ok(rc.items.length <= 120);
  assert.equal(rc.items[0].text.length, 280);
  assert.ok(rc.items[0].tags.length <= 6);
});

test("v0.9.4 插件使用概况投影：字段裁剪、排序、无墙钟时间且坏输入安全降级", () => {
  assert.equal(summarizePluginUsage(null), undefined);
  assert.equal(summarizePluginUsage({} as any), undefined);
  const row = (id: string, sec: number, t: "hot" | "warm" | "cold" = "warm") => ({
    id, label: `标签${id}`, moduleId: "m", moduleLabel: `模块${id}`,
    seconds: sec, todaySeconds: Math.round(sec / 10), share: sec / 1000, temperature: t,
  });
  const mkOverview = () => ({
    totalSec: 123456, todaySec: 3600, weekSec: 20000, activeDays: 12,
    rows: [row("a", 100, "cold"), row("b", 900, "hot"), row("c", 300, "warm")],
    hot: [row("b", 900, "hot")], cold: [row("a", 100, "cold")], unused: ["u1", "u2"],
    daily: Array.from({ length: 40 }, (_, i) => ({ date: new Date(2026, 10, i + 1).toISOString().slice(0, 10), sec: i * 10 })),
    hotRows: [], eventTotal: 42,
    eventKinds: [{ kind: "capture", label: "采集", count: 20 }, { kind: "review", label: "复习", count: 22 }],
    today: "2026-12-27",
  }) as any;
  const ov = mkOverview();
  const s1 = summarizePluginUsage(ov)!;
  assert.equal(s1.topViews.length, 3);
  assert.equal(s1.topViews[0].id, "b");
  assert.equal(s1.topViews[1].id, "c");
  assert.equal(s1.hotCount, 1);
  assert.equal(s1.coldCount, 1);
  assert.equal(s1.warmCount, 1);
  assert.equal(s1.unusedCount, 2);
  assert.equal(s1.daily.length, 30);
  assert.equal(s1.eventKinds.length, 2);
  assert.equal(s1.windowDays, 180);
  const s2 = summarizePluginUsage(ov)!;
  assert.deepEqual(s1, s2, "同一输入两次投影必须完全一致（不含 Date.now 抖动）");
  const big = { ...ov, rows: Array.from({ length: 80 }, (_, i) => row(`v${i}`, i + 1)) };
  assert.equal(summarizePluginUsage(big)!.topViews.length, 16);
});

test("v1.3 全库字数汇总：只认当前库内路径，缺失不假装 0 字，坏输入降级 undefined", () => {
  assert.equal(summarizeVaultWords(null, ["a.md"]), undefined);
  assert.equal(summarizeVaultWords(new Map(), ["a.md"]), undefined);
  assert.equal(summarizeVaultWords({ "a.md": 100 } as any, []), undefined);
  const map = new Map<string, number>([["a.md", 1200], ["b.md", 800], ["deleted.md", 9999]]);
  assert.deepEqual(summarizeVaultWords(map, ["a.md", "b.md", "not-scanned.md"]), { totalWords: 2000, wordDocs: 2 });
  assert.deepEqual(summarizeVaultWords({ "a.md": 10.4, "b.md": 0 }, ["a.md", "b.md"]), { totalWords: 10, wordDocs: 2 });
  // 一条都对不上：不返回 0 字假数据
  assert.equal(summarizeVaultWords({ "x.md": 5 }, ["a.md"]), undefined);
  // 负值 / 非法值不计入
  assert.deepEqual(summarizeVaultWords(new Map<string, number>([["a.md", -3], ["b.md", 50]]), ["a.md", "b.md"]), { totalWords: 50, wordDocs: 1 });
});