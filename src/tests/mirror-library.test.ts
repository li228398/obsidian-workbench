// 2026-12-27 v2.3：镜像 library 概况 / 阅读整理矩阵 / 大纲收藏投影 / 发布指纹。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  summarizeLibrary,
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