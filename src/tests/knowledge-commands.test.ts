// M3-60 · B1：02 命令表的单测。
//
// 钉的不是"注册了几条"，而是**每条命令都指向一个真的存在的东西**：
//   ① 视图类命令的 type 必须出现在 `index.ts` 的 `ctx.views.register(...)` 里；
//   ② 动作类命令必须落到 host 上已有方法（不是凭空造一个 `p.xxx`）；
//   ③ 找不到活动编辑器时，`add-block` 要给提示，不能静默什么都不发生。
//
// 用户红线是"不做假命令"——所以这里宁可失败，也不接受"命令注册了、点了没反应"。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { KNOWLEDGE_COMMANDS, registerKnowledgeCommands, runCommand } = await import(
  "../modules/knowledge/commands.ts"
);

type AnyObj = Record<string, any>;

/** 从模块壳里抽出真正注册过的 view type（真相只有这一份） */
function registeredViewTypes(): Set<string> {
  const src = readFileSync("src/modules/knowledge/index.ts", "utf8");
  const set = new Set<string>();
  const re = /ctx\.views\.register\(\s*\n?\s*"([a-z0-9-]+)"/g;
  let m: RegExpExecArray | null = null;
  while ((m = re.exec(src))) set.add(m[1]);
  return set;
}

test("命令表：id 唯一，分组文案齐，总数 47（收敛下线 3 条打开命令）", () => {
  const ids = KNOWLEDGE_COMMANDS.map((c: AnyObj) => c.id);
  assert.equal(new Set(ids).size, ids.length, "命令 id 有重复");
  assert.equal(KNOWLEDGE_COMMANDS.length, 47, "本批应注册 47 条（视图 14 + 动作 33）");
  for (const c of KNOWLEDGE_COMMANDS as AnyObj[]) {
    assert.ok(c.name.includes(" · "), `命令「${c.id}」名字缺「动作 · 对象」结构`);
    assert.ok(
      ["打开", "切换", "采集", "复习", "整理", "维护"].includes(c.group),
      `命令「${c.id}」分组非法`,
    );
  }
});

test("命令文案：与 legacy 原文一字不差（防「自己起名」）", () => {
  // M3-70 踩过：初版把「采集 · 收件箱」写成「打开 · 收件箱」——功能没坏，但用户找不到原来那条命令。
  // 守门规则：新仓每条命令只要 id 能在 legacy 名册里找到，`name` 就必须与 legacy 完全一致。
  const src = readFileSync("legacy/02-高亮块/src/registerCommands.ts", "utf8");
  const legacyName = new Map<string, string>();
  const re = /id:\s*['"]([^'"]+)['"][\s\S]{0,80}?name:\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null = null;
  while ((m = re.exec(src))) legacyName.set(m[1], m[2]);
  assert.ok(legacyName.size >= 40, `只解出 ${legacyName.size} 条 legacy 命令，解析正则可能失效`);
  const wrong: string[] = [];
  for (const c of KNOWLEDGE_COMMANDS as AnyObj[]) {
    const want = legacyName.get(c.id);
    if (want !== undefined && want !== c.name) wrong.push(`${c.id}: 新「${c.name}」/ 旧「${want}」`);
  }
  assert.deepEqual(wrong, [], `命令名与 legacy 不一致：\n${wrong.join("\n")}`);
});

test("命令表：每条视图命令都指向 index.ts 真注册过的视图，或装配根注册的 workbench- 融合视图", () => {
  const types = registeredViewTypes();
  assert.ok(types.size >= 17, `只抽到 ${types.size} 个视图 type，抽取正则可能失效`);
  for (const c of KNOWLEDGE_COMMANDS as AnyObj[]) {
    if (c.target.kind !== "view") continue;
    const view = c.target.view as string;
    // 融合视图（治理中心等）在装配根 main.ts 注册，不在 knowledge/index.ts 里出现
    const ok = types.has(view) || view.startsWith("workbench-");
    assert.ok(ok, `命令「${c.id}」指向未注册视图「${view}」——这就是假命令`);
  }
});

test("命令表：动作命令只允许落在已接好的宿主能力上", () => {
  const allowed = new Set([
    "add-block",
    "quick-capture-inbox",
    "quick-capture-memoria",
    "reply-draft",
    "export",
    "refresh",
    "rescan",
    "prune-ghosts",
    "clean-dirty",
    "fix-defective",
    "format-audit",
    "fix-anchor-spacing",
    "insert-draft-idea",
    "diagnostics",
    "selfcheck",
    "mark-start",
    "open-frontline",
    "open-topography",
    "open-inbox",
    "collect-inbox",
    "open-stream-strata",
    "open-view-switcher",
    "focus-search",
    "export-snapshot",
    "export-doc-full",
    "check-and-fix-current",
    "pos-diag",
    "migrate-tags",
    "data-maintenance",
    "tag-management",
    "clean-metadata",
    "show-usage",
    "merge-app-usage",
  ]);
  for (const c of KNOWLEDGE_COMMANDS as AnyObj[]) {
    if (c.target.kind !== "action") continue;
    assert.ok(allowed.has(c.target.action), `命令「${c.id}」的动作「${c.target.action}」没有实现`);
  }
});

test("注册：表长多少就注册多少，不静默跳过", () => {
  const got: AnyObj[] = [];
  const n = registerKnowledgeCommands((cmd: AnyObj) => got.push(cmd), {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: () => {},
  });
  assert.equal(n, KNOWLEDGE_COMMANDS.length);
  assert.equal(got.length, KNOWLEDGE_COMMANDS.length);
  for (const cmd of got) {
    assert.equal(typeof cmd.callback, "function", `命令「${cmd.id}」没有 callback`);
  }
});

test("执行：视图命令只调 openView，不碰别的", () => {
  const opened: string[] = [];
  const deps = {
    openView: (t: string) => opened.push(t),
    host: { openQuickCapture: () => assert.fail("视图命令不该调 openQuickCapture"), app: {}, blocks: [] },
    notice: () => {},
  };
  runCommand({ id: "x", name: "打开 · 某视图", group: "打开", target: { kind: "view", view: "stats-view" } } as never, deps as never);
  assert.deepEqual(opened, ["stats-view"]);
});

test("执行：两条采集命令分别落到收件箱与闪念，不互相串", () => {
  const targets: string[] = [];
  const deps = {
    openView: () => {},
    host: { openQuickCapture: (t?: string) => targets.push(t ?? "(default)"), app: {}, blocks: [] },
    notice: () => {},
  };
  runCommand(
    { id: "a", name: "采集 · 收件箱", group: "采集", target: { kind: "action", action: "quick-capture-inbox" } } as never,
    deps as never,
  );
  runCommand(
    { id: "b", name: "采集 · 闪念", group: "采集", target: { kind: "action", action: "quick-capture-memoria" } } as never,
    deps as never,
  );
  assert.deepEqual(targets, ["inbox", "memoria"]);
});

test("执行：没有活动的 Markdown 编辑器时，新建高亮块要明说，不静默", async () => {
  const notices: string[] = [];
  const deps = {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: { workspace: { getActiveViewOfType: () => null } }, blocks: [] },
    notice: (m: string) => notices.push(m),
  };
  runCommand(
    { id: "c", name: "采集 · 新建高亮块", group: "采集", target: { kind: "action", action: "add-block" } } as never,
    deps as never,
  );
  // add-block 是 async 分支：等一拍再断言，否则测试会"跑完就绿"（假绿）
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notices.length, 1);
  assert.match(notices[0], /请先打开一个 Markdown 文件/);
});

test("执行：导出命令落到 host.showExportModal；host 没接线时如实提示，不静默", () => {
  let called = 0;
  const notices: string[] = [];
  const wired = {
    openView: () => {},
    host: { openQuickCapture: () => {}, showExportModal: () => void (called += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  };
  const spec = {
    id: "highlight-blocks-export",
    name: "导出 · 高亮块",
    group: "维护",
    target: { kind: "action", action: "export" },
  } as never;
  runCommand(spec, wired as never);
  assert.equal(called, 1, "导出命令没有调到 host.showExportModal");
  assert.equal(notices.length, 0);

  // 未接线：必须有一条提示，而不是"点了没反应"
  const unwired = {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  };
  runCommand(spec, unwired as never);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /导出面板未接线/);
});

test("执行：维护域五条各自落到 host 对应方法，0 条/未接线都要明说", async () => {
  const calls: string[] = [];
  const notices: string[] = [];
  const make = (action: string) =>
    ({ id: `x-${action}`, name: "维护 · 某动作", group: "维护", target: { kind: "action", action } }) as never;
  const deps = {
    openView: () => {},
    host: {
      openQuickCapture: () => {},
      rescanBlocks: async (mode: string) => void calls.push(`rescan:${mode}`),
      pruneGhostBlocks: async () => 0,
      cleanDirtyBlocks: async () => 2,
      fixDefectiveCallouts: async () => 1,
      app: {},
      blocks: [],
    },
    notice: (m: string) => notices.push(m),
  };
  runCommand(make("refresh"), deps as never);
  runCommand(make("rescan"), deps as never);
  runCommand(make("prune-ghosts"), deps as never);
  runCommand(make("clean-dirty"), deps as never);
  runCommand(make("fix-defective"), deps as never);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, ["rescan:refresh", "rescan:full"]);
  assert.equal(notices.length, 3);
  assert.match(notices[0], /未发现幽灵块/);
  assert.match(notices[1], /已修复 2 个脏数据块/);
  assert.match(notices[2], /已补 1 个缺陷块的锚点/);

  // host 未接线：五条都必须给提示（这四条会动数据，静默最危险）
  const bare = { openView: () => {}, host: { openQuickCapture: () => {}, app: {}, blocks: [] }, notice: (m: string) => notices.push(m) };
  notices.length = 0;
  for (const a of ["refresh", "prune-ghosts", "clean-dirty", "fix-defective"]) {
    runCommand(make(a), bare as never);
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notices.length, 4);
  for (const n of notices) assert.match(n, /未接线/);
});

test("执行：格式体检走 12s 长提示（报告多行，2s 看不完）；补空行报真实行数", async () => {
  const notices: { text: string; ms?: number }[] = [];
  const deps = {
    openView: () => {},
    host: {
      openQuickCapture: () => {},
      auditFormatIssues: async () => ({ files: 2, total: 3, text: "⚠️ 格式体检：2 个文件 / 3 处问题" }),
      fixAnchorSpacing: async () => ({ filesFixed: 2, linesFixed: 5 }),
      app: {},
      blocks: [],
    },
    notice: (text: string, ms?: number) => notices.push({ text, ms }),
  };
  runCommand(
    { id: "a", name: "维护 · 格式体检（只读）", group: "维护", target: { kind: "action", action: "format-audit" } } as never,
    deps as never,
  );
  runCommand(
    { id: "b", name: "维护 · 补锚点后的空行", group: "维护", target: { kind: "action", action: "fix-anchor-spacing" } } as never,
    deps as never,
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notices.length, 2);
  assert.equal(notices[0].ms, 12000, "格式体检提示必须是长驻，否则多行报告来不及看");
  assert.match(notices[0].text, /格式体检/);
  // legacy 这里把「文件数」当成「处数」写进文案（total 每文件 +1）；本批按真实插入行数报
  assert.match(notices[1].text, /2 篇文档补了 5 处/);
});

test("执行：诊断命令落到 host.showDiagnosticModal；未接线要提示", () => {
  let opened = 0;
  const notices: string[] = [];
  const spec = {
    id: "highlight-blocks-diagnostics",
    name: "维护 · 诊断与错误日志",
    group: "维护",
    target: { kind: "action", action: "diagnostics" },
  } as never;
  runCommand(spec, {
    openView: () => {},
    host: { openQuickCapture: () => {}, showDiagnosticModal: () => void (opened += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(opened, 1, "诊断命令没调到 host.showDiagnosticModal");

  runCommand(spec, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /诊断弹窗未接线/);
});

test("执行：自检命令落到 host.showSelfCheckModal；未接线要提示", () => {
  let opened = 0;
  const notices: string[] = [];
  const spec = {
    id: "highlight-blocks-selfcheck",
    name: "维护 · 全面自检",
    group: "维护",
    target: { kind: "action", action: "selfcheck" },
  } as never;
  runCommand(spec, {
    openView: () => {},
    host: { openQuickCapture: () => {}, showSelfCheckModal: () => void (opened += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(opened, 1, "自检命令没调到 host.showSelfCheckModal");

  runCommand(spec, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /自检弹窗未接线/);
});

test("执行：多段选择命令落到 host.markMultiSelectStart，双快捷键沿用 legacy", () => {
  let called = 0;
  const notices: string[] = [];
  const spec = {
    id: "highlight-blocks-mark-start",
    name: "采集 · 多段选择（标记 / 完成）",
    group: "采集",
    target: { kind: "action", action: "mark-start" },
  } as never;

  runCommand(spec, {
    openView: () => {},
    host: { openQuickCapture: () => {}, markMultiSelectStart: () => void (called += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(called, 1, "多段选择命令没调到 host.markMultiSelectStart");

  runCommand(spec, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /多段选择未接线/);

  // legacy V1-D：Mod+Shift+M 与 Mod+Shift+Enter 都挂在同一条命令上，别丢
  const entry = KNOWLEDGE_COMMANDS.find((c: AnyObj) => c.id === "highlight-blocks-mark-start") as AnyObj;
  const keys = (entry.hotkeys ?? []).map((h: AnyObj) => `${h.modifiers.join("+")}+${h.key}`.toLowerCase());
  assert.deepEqual(keys.sort(), ["mod+shift+enter", "mod+shift+m"]);
});

test("执行：今日战线命令落到 host.showFrontlineModal，缺了要明示（legacy 是硬调用）", () => {
  let called = 0;
  const notices: string[] = [];
  const spec = KNOWLEDGE_COMMANDS.find((c: AnyObj) => c.id === "highlight-blocks-open-frontline") as AnyObj;
  assert.ok(spec, "命令表里没有 highlight-blocks-open-frontline");
  assert.equal(spec.name, "复习 · 今日战线", "命令文案要与 legacy 一致（命令面板靠它检索）");
  assert.equal(spec.hotkeys, undefined, "legacy 这条没有快捷键，别自己加");

  runCommand(spec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, showFrontlineModal: () => void (called += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(called, 1, "战线命令没调到 host.showFrontlineModal");

  runCommand(spec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /战线面板未接线/);
});

test("执行：用户画像命令落到 host.showTopographyModal，文案与 legacy 一致", () => {
  let called = 0;
  const notices: string[] = [];
  const spec = KNOWLEDGE_COMMANDS.find((c: AnyObj) => c.id === "highlight-blocks-open-topography") as AnyObj;
  assert.ok(spec, "命令表里没有 highlight-blocks-open-topography");
  assert.equal(spec.name, "打开 · 我的用户画像");
  assert.equal(spec.group, "打开");
  assert.equal(spec.hotkeys, undefined, "legacy 这条没有快捷键");

  runCommand(spec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, showTopographyModal: () => void (called += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(called, 1, "用户画像命令没调到 host.showTopographyModal");

  runCommand(spec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /用户画像面板未接线/);
});

test("执行：收件箱与一键归入各自落到 host，缺了要明示（同一面板的两半）", () => {
  let inboxOpened = 0;
  let collected = 0;
  const notices: string[] = [];

  const openSpec = KNOWLEDGE_COMMANDS.find((c: AnyObj) => c.id === "highlight-blocks-open-inbox") as AnyObj;
  assert.ok(openSpec, "命令表里没有 highlight-blocks-open-inbox");
  assert.equal(openSpec.name, "采集 · 收件箱", "文案要与 legacy 一致（命令面板靠名字检索）");
  assert.equal(openSpec.group, "采集");
  assert.equal(openSpec.hotkeys, undefined, "legacy 这条没有快捷键");

  const collectSpec = KNOWLEDGE_COMMANDS.find((c: AnyObj) => c.id === "highlight-blocks-collect-inbox") as AnyObj;
  assert.ok(collectSpec, "命令表里没有 highlight-blocks-collect-inbox");
  assert.equal(collectSpec.name, "整理 · 未分配归入收件箱");
  assert.equal(collectSpec.group, "整理");
  assert.equal(collectSpec.hotkeys, undefined);

  runCommand(openSpec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, showInboxModal: () => void (inboxOpened += 1), app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(inboxOpened, 1, "收件箱命令没调到 host.showInboxModal");

  runCommand(collectSpec as never, {
    openView: () => {},
    host: {
      openQuickCapture: () => {},
      collectInboxBlocks: () => { collected += 1; return Promise.resolve(); },
      app: {},
      blocks: [],
    },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(collected, 1, "一键归入没调到 host.collectInboxBlocks");

  runCommand(openSpec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  runCommand(collectSpec as never, {
    openView: () => {},
    host: { openQuickCapture: () => {}, app: {}, blocks: [] },
    notice: (m: string) => notices.push(m),
  } as never);
  assert.equal(notices.length, 2, "两条命令都缺方法时必须各给一条提示，不许静默");
  assert.match(notices[0], /收件箱未接线/);
  assert.match(notices[1], /一键归入未接线/);
});
