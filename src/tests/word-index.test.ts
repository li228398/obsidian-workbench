// WordIndex 单测：分片增量构建、mtime 缓存命中与单文件失效。
import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { WordIndex } from "../core/data/word-index.ts";

interface FakeFile {
  path: string;
  stat: { mtime: number };
  text: string;
}

function makeApp(files: FakeFile[]) {
  let reads = 0;
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      cachedRead: async (file: FakeFile) => {
        reads += 1;
        return file.text;
      },
    },
  };
  return { app: app as unknown as App, getReads: () => reads };
}

test("WordIndex：首轮读盘、快照复用不重读、单文件失效只重读该文件", async () => {
  const files: FakeFile[] = Array.from({ length: 30 }, (_, i) => ({
    path: `note-${i}.md`,
    stat: { mtime: 1 },
    text: `# 标题 ${i}\n${"字".repeat(i + 1)}`,
  }));
  const { app, getReads } = makeApp(files);
  const index = new WordIndex(app);

  const first = await index.get();
  assert.equal(first.reads, 30);
  assert.equal(getReads(), 30);
  assert.equal(first.summary.files, 30);

  const second = await index.get();
  assert.equal(second, first);
  assert.equal(getReads(), 30, "快照未失效时直接复用，不再读盘");

  files[3].stat.mtime = 2;
  files[3].text = "# 新标题\n十个字十个字十";
  index.invalidate(files[3].path);
  const third = await index.get();
  assert.equal(third.reads, 1, "只重读被失效的文件");
  assert.equal(getReads(), 31);
  assert.equal(third.summary.files, 30);
  assert.ok(third.rows.some((r) => r.text === "新标题"));
});

test("WordIndex：视图关闭期间文件被改，无失效事件也能发现快照过期并增量重读", async () => {
  const files: FakeFile[] = [
    { path: "a.md", stat: { mtime: 1 }, text: "# A\n原文" },
    { path: "b.md", stat: { mtime: 1 }, text: "# B\n原文" },
  ];
  const { app, getReads } = makeApp(files);
  const index = new WordIndex(app);
  await index.get();
  files[0].stat.mtime = 2;
  files[0].text = "# A2\n新正文";
  const next = await index.get();
  assert.equal(next.reads, 1, "只重读变化的文件");
  assert.equal(getReads(), 3);
  assert.ok(next.rows.some((r) => r.text === "A2"));
});

test("WordIndex：并发 get 合并成一次构建", async () => {
  const files: FakeFile[] = [{ path: "a.md", stat: { mtime: 1 }, text: "# A\n正文" }];
  const { app, getReads } = makeApp(files);
  const index = new WordIndex(app);
  const [a, b] = await Promise.all([index.get(), index.get()]);
  assert.equal(a, b);
  assert.equal(getReads(), 1);
});