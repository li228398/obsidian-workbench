// M3-59：书签「重命名标题并保持收藏」的单测。
//
// 这是全项目唯一一处会改用户正文的收藏动作，所以本文件只钉三件事：
//   ① 三处安全阀（行号 / 内容 / 撤销时再校验）真的会拒绝，不是写在注释里；
//   ② 正常改名：标题行改了、别处 `[[甲#旧标题]]` 跟着改了、收藏字段就地更新；
//   ③ 撤销：能退回去，且"用户之后又手动改过"时拒绝撤销而不是改错东西。
//
// app 用内存假仓库（read/cachedRead/modify + metadataCache 现算标题与链接），
// 跑的是**真** rewriteLinksToHeading —— 链接同步本身不进这条链就等于没验。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { TFile } = await import("obsidian");
const { renameBookmarkHeading } = await import("../modules/outline/bookmark-rename.ts");

type AnyObj = Record<string, any>;

/** 内存仓库：files 是 path → 正文 */
function makeApp(files: Record<string, string>) {
  const objects = new Map<string, any>();
  for (const p of Object.keys(files)) {
    const f = new TFile();
    f.path = p;
    f.extension = "md";
    objects.set(p, f);
  }
  const cacheOf = (file: AnyObj): AnyObj => {
    const content = files[file.path] ?? "";
    const lines = content.split("\n");
    const headings: AnyObj[] = [];
    const links: AnyObj[] = [];
    lines.forEach((line, i) => {
      const hm = /^(#{1,6})\s+(.+)$/.exec(line);
      if (hm) headings.push({ heading: hm[2].trim(), level: hm[1].length, position: { start: { line: i } } });
      const re = /\[\[([^\]]+)\]\]/g;
      let m: RegExpExecArray | null = null;
      while ((m = re.exec(line))) {
        links.push({ link: m[1], original: m[0], position: { start: { line: i } } });
      }
    });
    return { headings, links, embeds: [], frontmatter: {} };
  };
  const vault = {
    getAbstractFileByPath: (p: string) => objects.get(p) ?? null,
    getMarkdownFiles: () => [...objects.values()],
    read: async (f: AnyObj) => files[f.path] ?? "",
    cachedRead: async (f: AnyObj) => files[f.path] ?? "",
    modify: async (f: AnyObj, data: string) => {
      files[f.path] = data;
    },
    process: async (f: AnyObj, fn: (d: string) => string) => {
      const next = fn(files[f.path] ?? "");
      if (next !== (files[f.path] ?? "")) files[f.path] = next;
      return files[f.path] ?? "";
    },
  };
  const metadataCache = {
    getFileCache: (f: AnyObj) => cacheOf(f),
    getFirstLinkpathDest: (linkpath: string, _from: string) => {
      const p = linkpath.endsWith(".md") ? linkpath : `${linkpath}.md`;
      return objects.get(p) ?? null;
    },
  };
  return { app: { vault, metadataCache } as AnyObj, files };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeBook(over: AnyObj = {}): any {
  return {
    id: "b1",
    type: "bookmark",
    filePath: "甲.md",
    title: "台地地形",
    originalTitle: "台地地形",
    coreTitle: "台地地形",
    level: 2,
    line: 1,
    ...over,
  } as never;
}

function makeEnv(app: AnyObj, over: AnyObj = {}) {
  const calls: AnyObj = { notices: [], undos: [], storeChanged: 0 };
  const env: AnyObj = {
    app,
    readSetting: (_k: string, fallback: any) => fallback,
    notify: (m: string) => calls.notices.push(m),
    notifyStoreChanged: () => {
      calls.storeChanged++;
    },
    pushUndo: (label: string, run: () => Promise<boolean>) => {
      calls.undos.push({ label, run });
    },
    ...over,
  };
  return { env: env as never, calls };
}

const DOC = ["# 总览", "## 台地地形", "正文一段", ""].join("\n");
const REF = ["参见 [[甲#台地地形]] 那一节", ""].join("\n");

test("改笔记：用户取消弹窗 → 什么都不动", async () => {
  const { app, files } = makeApp({ "甲.md": DOC, "乙.md": REF });
  const { env, calls } = makeEnv(app, { promptTitle: async () => null });
  assert.equal(await renameBookmarkHeading(env, makeBook()), false);
  assert.equal(files["甲.md"], DOC);
  assert.equal(calls.undos.length, 0);
});

test("改笔记：空标题 / 带 # 号 → 拒绝并说明，不落盘", async () => {
  const { app, files } = makeApp({ "甲.md": DOC });
  for (const bad of ["   ", "## 台地地形", "两行\n标题"]) {
    const { env, calls } = makeEnv(app, { promptTitle: async () => bad });
    assert.equal(await renameBookmarkHeading(env, makeBook()), false, `「${bad}」该被拒`);
    assert.ok(calls.notices.length > 0, "拒绝必须给提示，不许静默");
  }
  assert.equal(files["甲.md"], DOC);
});

test("改笔记：行号漂移（该行已不是标题）→ 拒绝，不动正文", async () => {
  const { app, files } = makeApp({ "甲.md": DOC });
  const { env, calls } = makeEnv(app, { promptTitle: async () => "台地分布" });
  const bm = makeBook({ line: 2 }); // 第 2 行是正文
  assert.equal(await renameBookmarkHeading(env, bm), false);
  assert.match(calls.notices[0], /已不是标题/);
  assert.equal(files["甲.md"], DOC);
});

test("改笔记：行号还在但标题已被别人改掉 → 拒绝（内容白名单）", async () => {
  const { app, files } = makeApp({ "甲.md": ["# 总览", "## 被改过的标题", ""].join("\n") });
  const { env, calls } = makeEnv(app, { promptTitle: async () => "台地分布" });
  assert.equal(await renameBookmarkHeading(env, makeBook()), false);
  assert.match(calls.notices[0], /已不是你收藏的标题/);
  assert.ok(!files["甲.md"].includes("台地分布"));
});

test("改笔记：正常改名 → 标题行改、别处链接同步、收藏字段就地更新、压一条撤销", async () => {
  const { app, files } = makeApp({ "甲.md": DOC, "乙.md": REF });
  const { env, calls } = makeEnv(app, { promptTitle: async () => "台地分布" });
  const bm = makeBook();
  assert.equal(await renameBookmarkHeading(env, bm), true);

  assert.equal(files["甲.md"], ["# 总览", "## 台地分布", "正文一段", ""].join("\n"));
  assert.ok(files["乙.md"].includes("[[甲#台地分布]]"), "别处的锚点链接必须跟着改");
  assert.equal(bm.title, "台地分布");
  assert.equal(bm.coreTitle, "台地分布");
  assert.equal(bm.status, "ok");
  assert.equal(calls.storeChanged, 1);
  assert.equal(calls.undos.length, 1);
  assert.match(calls.undos[0].label, /台地地形》→《台地分布/);
  assert.match(calls.notices.at(-1), /同步更新 1 处链接/);
});

test("改笔记：撤销能把标题和链接一起退回去", async () => {
  const { app, files } = makeApp({ "甲.md": DOC, "乙.md": REF });
  const { env, calls } = makeEnv(app, { promptTitle: async () => "台地分布" });
  const bm = makeBook();
  await renameBookmarkHeading(env, bm);
  assert.equal(await calls.undos[0].run(), true);

  assert.equal(files["甲.md"], DOC);
  assert.equal(files["乙.md"], REF);
  assert.equal(bm.title, "台地地形");
  assert.match(calls.notices.at(-1), /已撤销改名/);
});

test("改笔记：撤销时用户又手动改过标题 → 拒绝，不许改错东西", async () => {
  const { app, files } = makeApp({ "甲.md": DOC, "乙.md": REF });
  const { env, calls } = makeEnv(app, { promptTitle: async () => "台地分布" });
  const bm = makeBook();
  await renameBookmarkHeading(env, bm);

  // 用户随后自己把标题又改成第三个名字
  files["甲.md"] = files["甲.md"].replace("## 台地分布", "## 我自己改的");
  assert.equal(await calls.undos[0].run(), false);
  assert.ok(files["甲.md"].includes("## 我自己改的"), "用户的改动不能被撤销动作冲掉");
  assert.match(calls.notices.at(-1), /无法自动撤销/);
});

test("改笔记：源文件不在了 → 提示而不是崩", async () => {
  const { app } = makeApp({});
  const { env, calls } = makeEnv(app, { promptTitle: async () => "台地分布" });
  assert.equal(await renameBookmarkHeading(env, makeBook()), false);
  assert.match(calls.notices[0], /找不到源文件/);
});
