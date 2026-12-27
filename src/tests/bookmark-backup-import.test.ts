import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeBackupTitle,
  parseOutlineBackupJson,
  matchBackupHeading,
  type BackupHeadingCandidate,
} from "../modules/outline/bookmark-backup.ts";

function candidates(overrides: Partial<BackupHeadingCandidate>[] = []): BackupHeadingCandidate[] {
  const base: BackupHeadingCandidate[] = [
    { original: "开篇", coreTitle: "开篇", level: 1, line: 2, ancestors: [], occurrence: 0 },
    { original: "总结", coreTitle: "总结", level: 2, line: 10, ancestors: ["开篇"], occurrence: 0 },
    { original: "总结", coreTitle: "总结", level: 3, line: 60, ancestors: ["开篇", "中段"], occurrence: 1 },
  ];
  return overrides.length ? (overrides as BackupHeadingCandidate[]) : base;
}

test("备份解析：高亮块「喜欢与大纲」导出的 hlb-prefs-backup 能完整读出收藏与元数据", () => {
  const json = JSON.stringify({
    kind: "hlb-prefs-backup",
    version: 1,
    exportedAt: "2026-12-27T10:20:30.000Z",
    vaultName: "知识库",
    theme: "mist",
    favoriteDocs: [{ path: "a.md" }, { path: "b.md" }],
    outlineBookmarks: [
      {
        id: "bm-1",
        filePath: "项目/写作.md",
        fileName: "写作",
        title: "大纲标题：总结！",
        displayName: "我的别名",
        groupPath: ["项目", "  ", "写作"],
        level: 2,
        occurrence: 1,
        ancestorTitles: ["第一章", "小节"],
        readState: "reading",
        progress: 62.6,
        note: "回看这一段",
        status: "ok",
        wordCount: 321.4,
        updatedAt: 1798347630000,
      },
    ],
  });
  const res = parseOutlineBackupJson(json);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.value.format, "prefs");
  assert.equal(res.value.vaultName, "知识库");
  assert.equal(res.value.exportedAt, "2026-12-27T10:20:30.000Z");
  assert.equal(res.value.favoriteDocsCount, 2);
  assert.equal(res.value.skippedInvalid, 0);
  assert.equal(res.value.bookmarks.length, 1);
  const bm = res.value.bookmarks[0];
  assert.equal(bm.id, "bm-1");
  assert.equal(bm.filePath, "项目/写作.md");
  assert.equal(bm.fileName, "写作");
  assert.equal(bm.title, "大纲标题：总结！");
  assert.equal(bm.displayName, "我的别名");
  assert.deepEqual(bm.groupPath, ["项目", "写作"], "空分组段应被去掉");
  assert.equal(bm.level, 2);
  assert.equal(bm.occurrence, 1);
  assert.deepEqual(bm.ancestorTitles, ["第一章", "小节"]);
  assert.equal(bm.readState, "reading");
  assert.equal(bm.progress, 63, "进度取整并夹紧 0~100");
  assert.equal(bm.note, "回看这一段");
  assert.equal(bm.wordCount, 321);
  assert.equal(bm.updatedAt, 1798347630000);
});

test("备份解析：兼容 snapshot.json（library.outlineBookmarks）、顶层对象与数组，并跳过残缺条目", () => {
  const one = { filePath: "a.md", title: "标题 A", level: 1, readState: "done" };
  const snap = parseOutlineBackupJson(JSON.stringify({ library: { vaultName: "库 S", outlineBookmarks: [one, { title: "缺路径" }] } }));
  assert.equal(snap.ok, true);
  if (snap.ok) {
    assert.equal(snap.value.format, "snapshot");
    assert.equal(snap.value.vaultName, "库 S");
    assert.equal(snap.value.bookmarks.length, 1);
    assert.equal(snap.value.skippedInvalid, 1);
    assert.equal(snap.value.bookmarks[0].readState, "done");
    assert.equal(snap.value.bookmarks[0].fileName, "a", "缺 fileName 时从路径推导");
    assert.deepEqual(snap.value.bookmarks[0].groupPath, []);
    assert.equal(snap.value.bookmarks[0].level, 1);
  }

  const direct = parseOutlineBackupJson(JSON.stringify({ outlineBookmarks: [one] }));
  assert.equal(direct.ok, true);
  if (direct.ok) assert.equal(direct.value.format, "bookmarks");

  const arr = parseOutlineBackupJson(JSON.stringify([one]));
  assert.equal(arr.ok, true);
  if (arr.ok) {
    assert.equal(arr.value.format, "array");
    assert.equal(arr.value.bookmarks.length, 1);
  }
});

test("备份解析：非法 JSON / 空文件 / 找不到 outlineBookmarks 都给可读中文原因且不抛异常", () => {
  const bad = parseOutlineBackupJson("{ not json");
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /不是合法的 JSON/);

  const empty = parseOutlineBackupJson("   ");
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /空的/);

  const wrong = parseOutlineBackupJson(JSON.stringify({ kind: "other", data: [] }));
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.error, /outlineBookmarks/);

  const emptyList = parseOutlineBackupJson(JSON.stringify({ kind: "hlb-prefs-backup", outlineBookmarks: [] }));
  assert.equal(emptyList.ok, true);
  if (emptyList.ok) assert.equal(emptyList.value.bookmarks.length, 0);
});

test("标题宽松归一：全角符号、标点、空白不参与匹配；英文大小写不敏感", () => {
  assert.equal(normalizeBackupTitle(" 第 一 章：总结！ "), "第一章总结");
  assert.equal(normalizeBackupTitle("My  Heading, Part-2"), "myheadingpart2");
});

test("标题匹配：新备份带 occurrence + ancestorTitles 时能区分同文件重复标题与不同层级", () => {
  const headings = candidates();
  const m = matchBackupHeading(
    { title: "总结", level: 3, occurrence: 1, ancestorTitles: ["开篇", "中段"] },
    headings,
    (t) => normalizeBackupTitle(t),
  );
  assert.ok(m);
  assert.equal(m.heading.line, 60);
  assert.equal(m.heading.level, 3);
  assert.equal(m.ambiguous, false);
});

test("标题匹配：旧备份只有标题 + 层级也能定位；同层同名无序号线索时取首个并标记 ambiguous", () => {
  const headings = candidates();
  const byLevel = matchBackupHeading({ title: "总结", level: 2 }, headings, (t) => normalizeBackupTitle(t));
  assert.ok(byLevel);
  assert.equal(byLevel.heading.line, 10);
  assert.equal(byLevel.ambiguous, false, "层级不同，2 级候选得分更高且唯一");

  const sameLevel = candidates([
    { original: "结论", coreTitle: "结论", level: 2, line: 12, ancestors: ["A"], occurrence: 0 },
    { original: "结论", coreTitle: "结论", level: 2, line: 40, ancestors: ["B"], occurrence: 0 },
  ]);
  const noHints = matchBackupHeading({ title: "结论", level: 2 }, sameLevel, (t) => normalizeBackupTitle(t));
  assert.ok(noHints);
  assert.equal(noHints.heading.line, 12, "同分取文件里靠前的一个");
  assert.equal(noHints.ambiguous, true);

  const byAncestor = matchBackupHeading(
    { title: "结论", level: 2, ancestorTitles: ["B"] },
    sameLevel,
    (t) => normalizeBackupTitle(t),
  );
  assert.ok(byAncestor);
  assert.equal(byAncestor.heading.line, 40, "祖先链给唯一线索时选中 B 下的同名标题");
  assert.equal(byAncestor.ambiguous, false);
});

test("标题匹配：找不到（标题已改或删除）返回 null；空标题/空候选列表不抛错", () => {
  const headings = candidates();
  assert.equal(matchBackupHeading({ title: "已经不存在的标题", level: 2 }, headings), null);
  assert.equal(matchBackupHeading({ title: "总结", level: 2 }, []), null);
  assert.equal(matchBackupHeading({ title: "   ", level: 2 }, headings), null);
});