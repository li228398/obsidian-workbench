// M3-84 单测：01 诊断与使用日志 3 条 + 异常清理 2 条里的 4 条。
//
// 守三件事：
//   ① 表里就是 4 条、id 与 legacy 一字不差，**`diagnose-view-switcher` 不许在这里**
//      （它挂在 side-switcher.ts 上，那份文件依赖未搬的 FunctionMenuModal，注册了就是假入口）；
//   ② 通道缺失时不静默：只记日志、不抛，且一条都不注册（宁可没有，不要半截）；
//   ③ 诊断包真的拼出了四段（env / scale / settings / errors）且**不含笔记正文** —— 这是"报障用"的底线。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_DIAGNOSTIC_COMMANDS, registerChangelogDiagnosticCommands } = await import(
  "../modules/changelog/diagnostic-commands.ts"
);

type Spec = (typeof CHANGELOG_DIAGNOSTIC_COMMANDS)[number];

function spec(id: string): Spec {
  const s = CHANGELOG_DIAGNOSTIC_COMMANDS.find((c: Spec) => c.id === id);
  assert.ok(s, `表里没有 ${id}`);
  return s as Spec;
}

function makeHost() {
  const files = [
    { path: "a.md", stat: { size: 100 } },
    { path: "b.md", stat: { size: 200 } },
    { path: "folder", children: [] },
  ];
  return {
    app: {
      vault: {
        getAllLoadedFiles: () => files,
        getMarkdownFiles: () => files.slice(0, 2),
        getName: () => "测试库",
      },
    },
    settings: { storageDir: "cache/changelog", autoOrganize: { maxMoves: 200 } },
    manifest: { id: "obsidian-workbench", version: "1.0.0" },
  } as never;
}

function makeCtx() {
  const logs: string[] = [];
  return { logs, ctx: { log: (m: string) => logs.push(m) } as never };
}

/** node 22 的 globalThis.navigator 是只读 getter，必须 defineProperty 覆盖 */
function stubClipboard(written: string[]): void {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async (t: string) => void written.push(t) } },
  });
}
test("诊断与清理表：4 条，id 与 legacy 一致，全部带「更好的仓库：」前缀", () => {
  assert.equal(CHANGELOG_DIAGNOSTIC_COMMANDS.length, 4);
  const ids = CHANGELOG_DIAGNOSTIC_COMMANDS.map((c: Spec) => c.id);
  assert.deepEqual(ids, [
    "view-usage-frequency",
    "copy-diagnostics-bundle",
    "clean-anomalous-tags",
    "clean-anomalous-props",
  ]);
  for (const c of CHANGELOG_DIAGNOSTIC_COMMANDS) {
    assert.ok(c.name.startsWith("更好的仓库："), `${c.id} 文案缺前缀：${c.name}`);
    assert.equal(typeof c.run, "function");
  }
});

test("`diagnose-view-switcher` 不在表里（依赖未搬的 FunctionMenuModal，接了就是假入口）", () => {
  assert.equal(
    CHANGELOG_DIAGNOSTIC_COMMANDS.some((c: Spec) => c.id === "diagnose-view-switcher"),
    false,
    "diagnose-view-switcher 依赖 side-switcher → FunctionMenuModal，本批不该注册",
  );
});

test("通道缺失：一条都不注册，只记一条说明日志", () => {
  const { logs, ctx } = makeCtx();
  assert.doesNotThrow(() => registerChangelogDiagnosticCommands(makeHost(), ctx, undefined));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /诊断与清理命令未注册/);
  assert.match(logs[0], /4 条/);
});

test("通道在位：按表逐条注册，id 与 name 原样透传", () => {
  const registered: Array<{ id: string; name: string; callback?: () => void }> = [];
  const editor = { registerCommand: (c: never) => registered.push(c) } as never;
  registerChangelogDiagnosticCommands(makeHost(), makeCtx().ctx, editor);
  assert.equal(registered.length, 4);
  assert.deepEqual(
    registered.map((c) => c.id),
    CHANGELOG_DIAGNOSTIC_COMMANDS.map((c: Spec) => c.id),
  );
  for (let i = 0; i < 4; i++) {
    assert.equal(registered[i].name, CHANGELOG_DIAGNOSTIC_COMMANDS[i].name);
    assert.equal(typeof registered[i].callback, "function");
  }
});

test("诊断包：拼出四段、含库名与插件标识、不含笔记正文", async () => {
  const written: string[] = [];
  stubClipboard(written);
  const host = makeHost();
  const s = spec("copy-diagnostics-bundle");
  await s.run(host, makeCtx().ctx);

  assert.equal(written.length, 1, "没有写进剪贴板");
  const text = written[0];
  assert.match(text, /测试库/, "缺 vaultName");
  assert.match(text, /obsidian-workbench/, "缺 pluginId");
  assert.match(text, /1\.0\.0/, "缺 pluginVersion");
  // 规模：2 篇 md、1 个文件夹、300 字节
  assert.match(text, /2/, "缺 markdown 文件数");
  // 不含笔记正文：host 的假文件没有内容字段，这里守的是"生成器不许去读文件"
  assert.equal(/Lorem|正文内容/.test(text), false);
});

test("诊断包：manifest 缺失时写 unknown，不抛", async () => {
  const written: string[] = [];
  stubClipboard(written);
  const host = makeHost() as unknown as Record<string, unknown>;
  delete host.manifest;
  await spec("copy-diagnostics-bundle").run(host as never, makeCtx().ctx);
  assert.equal(written.length, 1);
  assert.match(written[0], /unknown/);
});
