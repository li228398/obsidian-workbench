// 知识块缓存一致性回归（2026-12-27 · 豆包工作）
//
// 钉住四类曾会把整库块缓存写丢/复活的真实缺陷：
//   ① 单体模式下删除/改名/刷缓冲却只写分片 → 下次启动误判分片模式、只剩一个文件；
//   ② 单体模式 removeBlocksByFile 不写单体 → 删掉的块重启后复活；
//   ③ updateCachedBlock 待刷缓冲期内 deleteCachedBlock / removeBlocksByFile → 缓冲把块刷回；
//   ④ 单体丢失/损坏但分片仍在时启动丢全部块。
// 另加哈希/键碰撞回归：块 ID 长度、正则 flags 键、重复检测签名改名失效。

import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeCacheFs } from "./helpers/fake-cache-fs.ts";
import { installTestHooks } from "./helpers/test-hooks.mjs";
import type { BlocksCache, CachedBlock } from "../modules/knowledge/ports/02/cache/types.ts";

installTestHooks();
const { CacheManager } = await import("../modules/knowledge/ports/02/cache/cacheManager.ts");
const { generateBlockId } = await import("../modules/knowledge/ports/02/utils/helpers.ts");
const { getCompiledRegex } = await import("../modules/knowledge/ports/02/cache/compiledRegex.ts");
const { vaultDupSignature } = await import("../modules/changelog/ports/01/core/doc-dup-cache.ts");
const { scanModifiedFiles } = await import("../modules/knowledge/ports/02/core/storage.ts");
const { MANAGED_FIELDS, PRIVATE_FIELDS, isPrivateField, isManagedField } = await import(
  "../modules/changelog/ports/01/commands/bulk-props.ts"
);
const { applyPropertyPolicy, resetPropertyPolicy } = await import("../modules/changelog/property-policy.ts");

const ROOT = ".obsidian/plugins/obsidian-workbench/cache/knowledge";
// CacheManager 的单体同步定时器依赖 Electron 的 window；Node 单测里用 globalThis 顶替
(globalThis as any).window ??= globalThis;
const MONOLITH = `${ROOT}/blocks-cache.json`;

class CacheFs extends FakeCacheFs {
  async copy(src: string, dst: string): Promise<void> {
    const v = this.files.get(src);
    if (v === undefined) throw new Error(`ENOENT: ${src}`);
    this.files.set(dst, v);
    this.ensureParentsFor(dst);
  }
  private ensureParentsFor(p: string): void {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i += 1) this.dirs.add(parts.slice(0, i).join("/"));
  }
}

function cached(id: string, filePath: string): CachedBlock {
  return {
    id,
    content: `内容 ${id}`,
    title: `标题 ${id}`,
    tags: [],
    theme: "默认",
    filePath,
    fileName: filePath.split("/").pop() || filePath,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  };
}

function monolith(blocks: CachedBlock[]): BlocksCache {
  const out: BlocksCache = { version: 2, lastUpdated: 1, files: {}, blocks: {} };
  for (const b of blocks) {
    out.blocks[b.id] = b;
    const rec = out.files[b.filePath] ?? { mtime: b.updatedAt, blockIds: [] };
    rec.blockIds.push(b.id);
    out.files[b.filePath] = rec;
  }
  return out;
}

function makePlugin(fs: CacheFs, settings: Record<string, unknown> = {}) {
  const app = {
    vault: {
      adapter: fs,
      configDir: ".obsidian",
      getMarkdownFiles: () => [],
    },
  };
  return {
    app,
    manifest: { id: "obsidian-workbench", dir: ".obsidian/plugins/obsidian-workbench" },
    settings: { enableSharding: false, enableViewMemo: false, ...settings },
    async loadData() { return null; },
    async saveData() {},
  } as any;
}

function seedMonolith(fs: CacheFs, blocks: CachedBlock[]): void {
  fs.files.set(MONOLITH, JSON.stringify(monolith(blocks)));
}

function ids(manager: any): string[] {
  return (manager.getMergedBlocks() as Array<{ id: string }>).map((b) => b.id).sort();
}

test("单体模式：删块只改单体，不建 block-store，重启后其余文件仍在", async () => {
  const fs = new CacheFs();
  seedMonolith(fs, [
    cached("a1", "a.md"),
    cached("a2", "a.md"),
    cached("b1", "b.md"),
  ]);
  const m = new CacheManager(makePlugin(fs));
  await m.initialize();
  await m.deleteCachedBlock("a1");
  await m.shutdown();

  const shardFiles = [...fs.files.keys()].filter((k) => k.includes("/block-store/"));
  assert.deepEqual(shardFiles, [], "单体模式不应写出分片目录");
  const saved = JSON.parse(fs.files.get(MONOLITH) || "{}") as BlocksCache;
  assert.equal(saved.blocks.a1, undefined);
  assert.ok(saved.blocks.a2 && saved.blocks.b1);

  const m2 = new CacheManager(makePlugin(fs));
  await m2.initialize();
  assert.deepEqual(ids(m2), ["a2", "b1"], "重启后不能只剩一个文件");
  await m2.shutdown();
});

test("单体模式：removeBlocksByFile 落盘，重启后已删文件的块不复活", async () => {
  const fs = new CacheFs();
  seedMonolith(fs, [cached("a1", "a.md"), cached("b1", "b.md")]);
  const m = new CacheManager(makePlugin(fs));
  await m.initialize();
  await m.removeBlocksByFile("a.md");
  await m.shutdown();

  const saved = JSON.parse(fs.files.get(MONOLITH) || "{}") as BlocksCache;
  assert.equal(saved.blocks.a1, undefined);
  assert.equal(saved.files["a.md"], undefined);
  assert.ok(saved.blocks.b1);

  const m2 = new CacheManager(makePlugin(fs));
  await m2.initialize();
  assert.deepEqual(ids(m2), ["b1"]);
  await m2.shutdown();
});

test("单体模式：rename 只写单体、保留其它文件，旧路径清理正确", async () => {
  const fs = new CacheFs();
  seedMonolith(fs, [cached("a1", "old/a.md"), cached("b1", "b.md")]);
  const m = new CacheManager(makePlugin(fs));
  await m.initialize();
  const n = await m.updateBlockFilePath("old/a.md", "new/a.md");
  assert.equal(n, 1);
  await m.shutdown();

  assert.deepEqual(
    [...fs.files.keys()].filter((k) => k.includes("/block-store/")),
    [],
    "改名也不应诱发分片目录",
  );
  const saved = JSON.parse(fs.files.get(MONOLITH) || "{}") as BlocksCache;
  assert.equal(saved.blocks.a1.filePath, "new/a.md");
  assert.equal(saved.files["old/a.md"], undefined);
  assert.ok(saved.files["new/a.md"]);
  assert.ok(saved.blocks.b1, "b.md 不能被改名写丢");

  const m2 = new CacheManager(makePlugin(fs));
  await m2.initialize();
  const list = m2.getMergedBlocks();
  assert.equal(list.find((b) => b.id === "a1")?.filePath, "new/a.md");
  assert.ok(list.find((b) => b.id === "b1"), "重启后 b1 必须还在");
  await m2.shutdown();
});

test("待刷缓冲期内删块：500ms 缓冲不能把已删块复活", async () => {
  const fs = new CacheFs();
  seedMonolith(fs, [cached("a1", "a.md"), cached("b1", "b.md")]);
  const m = new CacheManager(makePlugin(fs));
  await m.initialize();
  await m.updateCachedBlock({ ...cached("a1", "a.md"), content: "改到一半" });
  await m.deleteCachedBlock("a1");
  await m.shutdown();
  assert.equal(m.getPendingWriteCount(), 0);

  const saved = JSON.parse(fs.files.get(MONOLITH) || "{}") as BlocksCache;
  assert.equal(saved.blocks.a1, undefined, "缓冲里的待写块不能盖回删除");
  const m2 = new CacheManager(makePlugin(fs));
  await m2.initialize();
  assert.deepEqual(ids(m2), ["b1"]);
  await m2.shutdown();
});

test("待刷缓冲期内删文件：未落盘的块不能把整个文件刷回", async () => {
  const fs = new CacheFs();
  seedMonolith(fs, [cached("a1", "a.md"), cached("b1", "b.md")]);
  const m = new CacheManager(makePlugin(fs));
  await m.initialize();
  await m.updateCachedBlock({ ...cached("a1", "a.md"), content: "改到一半" });
  const removed = await m.removeBlocksByFile("a.md");
  assert.equal(removed, 1);
  await m.shutdown();

  const saved = JSON.parse(fs.files.get(MONOLITH) || "{}") as BlocksCache;
  assert.equal(saved.blocks.a1, undefined);
  assert.equal(saved.files["a.md"], undefined);
  const m2 = new CacheManager(makePlugin(fs));
  await m2.initialize();
  assert.deepEqual(ids(m2), ["b1"]);
  await m2.shutdown();
});

test("分片存在但单体缺失：启动仍从分片恢复全部块", async () => {
  const fs = new CacheFs();
  seedMonolith(fs, [cached("a1", "a.md"), cached("b1", "b.md")]);
  const first = new CacheManager(makePlugin(fs, { enableSharding: true }));
  await first.initialize();
  await first.shutdown();
  assert.ok([...fs.files.keys()].some((k) => k.includes("/block-store/")), "应已建出分片");
  fs.files.delete(MONOLITH);
  fs.files.delete(`${MONOLITH}.bak`);

  const second = new CacheManager(makePlugin(fs, { enableSharding: false }));
  await second.initialize();
  assert.deepEqual(ids(second), ["a1", "b1"]);
  await second.shutdown();
});

test("块 ID：增加随机位到 10 位，格式仍符合 ^hl- 锚点规则", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 300; i += 1) {
    const id = generateBlockId();
    assert.match(id, /^hl-\d+-[a-z0-9]{10}$/);
    assert.equal(seen.has(id), false);
    seen.add(id);
  }
});

test("正则缓存键带 flags：同 source 不同 flags 不互相污染，g 标志 lastIndex 归零", () => {
  const a = getCompiledRegex(/foo/);
  const b = getCompiledRegex(/foo/i);
  const c = getCompiledRegex(/foo/g);
  assert.notEqual(a, b);
  assert.equal(b.flags, "i");
  assert.equal(c.flags, "g");
  assert.equal(a.test("FOO"), false);
  assert.equal(b.test("FOO"), true);
  c.test("foo");
  const c2 = getCompiledRegex(/foo/g);
  assert.notEqual(c, c2, "带 g 的正则不能共享可变 lastIndex");
  assert.equal(c2.lastIndex, 0, "新取的全局正则 lastIndex 归零");
  assert.equal(c2.test("foo"), true);
});

test("增量刷新：未改文件不读盘，改动文件重扫但保留用户标题/备注", async () => {
  const fs = new CacheFs();
  let data: any = {
    "highlight-blocks-scan-records": {
      "a.md": { filePath: "a.md", lastModified: 100, scanTime: 100, ctime: 100 },
      "b.md": { filePath: "b.md", lastModified: 200, scanTime: 100, ctime: 200 },
    },
  };
  const readPaths: string[] = [];
  const mdA = {
    path: "a.md",
    extension: "md",
    stat: { mtime: 300, size: 10, ctime: 300 },
  };
  const mdB = {
    path: "b.md",
    extension: "md",
    stat: { mtime: 200, size: 10, ctime: 200 },
  };
  const texts: Record<string, string> = {
    "a.md": "> [!highlight]\n> 新内容\n> ^hl-1700000000-abcdefghij\n",
    "b.md": "> [!highlight]\n> 不会读\n> ^hl-1700000000-bbbbbbbbbb\n",
  };
  const app = {
    vault: {
      adapter: fs,
      getMarkdownFiles: () => [mdA, mdB],
      read: async (f: any) => {
        readPaths.push(f.path);
        return texts[f.path] ?? "";
      },
    },
  };
  const plugin = {
    app,
    manifest: { id: "obsidian-workbench", dir: ".obsidian/plugins/obsidian-workbench" },
    async loadData() { return data; },
    async saveData(next: any) { data = next; },
  } as any;
  const baseline = [
    {
      ...cached("hl-1700000000-abcdefghij", "a.md"),
      title: "我的标题",
      note: "我的备注",
    },
    { ...cached("hl-1700000000-bbbbbbbbbb", "b.md"), title: "B 标题" },
  ] as any[];
  const res = await scanModifiedFiles(plugin, baseline);
  assert.deepEqual(readPaths, ["a.md"], "mtime 未变的 b.md 不应读盘");
  const a = res.updated.find((b: any) => b.id === "hl-1700000000-abcdefghij");
  const b = res.updated.find((b: any) => b.id === "hl-1700000000-bbbbbbbbbb");
  assert.ok(a && b);
  assert.equal(a.title, "我的标题", "重扫不能把用户标题冲成兜底");
  assert.equal(a.note, "我的备注");
  assert.equal(b.title, "B 标题");
  assert.equal(res.removed.length, 0);
});

test("受管属性口径：整理时间 / 评分 与阅读状态等一并纳入受管与删除保护", () => {
  for (const f of ["整理时间", "评分", "整理次数", "笔记状态"]) {
    assert.ok((PRIVATE_FIELDS as readonly string[]).includes(f), `${f} 应在受保护字段`);
  }
  for (const f of ["整理时间", "评分", "整理次数", "笔记状态", "阅读状态", "阅读进度"]) {
    assert.ok((MANAGED_FIELDS as readonly string[]).includes(f), `${f} 应在受管属性`);
  }
});

test("受管属性名单跟随设置调整：批量保护实时切换，重置后恢复默认", () => {
  try {
    applyPropertyPolicy("自定义受管", "自定义写入");
    assert.equal(isPrivateField("自定义受管"), true);
    assert.equal(isManagedField("自定义受管"), true);
    assert.equal(isPrivateField("评分"), false, "从受管名单移除后应解除保护");
  } finally {
    resetPropertyPolicy();
  }
  assert.equal(isPrivateField("评分"), true, "重置后默认受管保护恢复");
  assert.equal(isManagedField("阅读状态"), true);
});

test("库内重复落盘签名：改名等同于失效，不再因 mtime/size 总和不变误命中", () => {
  const base = {
    minLength: 20,
    ignoreLinks: false,
    ignoreHeadings: true,
    ignored: ["abc"],
  };
  const before = vaultDupSignature({
    ...base,
    files: [
      { path: "a.md", mtime: 100, size: 50 },
      { path: "b.md", mtime: 200, size: 60 },
    ],
  });
  const renamed = vaultDupSignature({
    ...base,
    files: [
      { path: "a-renamed.md", mtime: 100, size: 50 },
      { path: "b.md", mtime: 200, size: 60 },
    ],
  });
  const edited = vaultDupSignature({
    ...base,
    files: [
      { path: "a.md", mtime: 101, size: 50 },
      { path: "b.md", mtime: 199, size: 60 }, // 两篇 mtime 改动相互抵消，旧求和口径会误命中
    ],
  });
  assert.notEqual(before, renamed);
  assert.notEqual(before, edited);
});