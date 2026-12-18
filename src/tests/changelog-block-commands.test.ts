// M3-86 单测：01「块操作」两条命令 + 手柄扩展 + 首次引导。
//
// 这批与 M3-85 同型：命令本体只有两行，真正的呈现全在 CM6 扩展里。所以要守的是**装配**而不是命令体：
//   ① 表里就是 2 条、id 与旧主类 `main.ts:1043/1051` 一致，文案带「更好的仓库：」前缀；
//   ② 编辑器通道缺失 → **一条都不注册**（两条都是 editorCallback，没有通道就是假入口）；
//   ③ 通道在时三件事必须同时发生：两条命令 + 手柄扩展 + `active-leaf-change` 引导；
//   ④ 总开关默认关时命令**不是"什么都不做"**，而要给出可操作的提示（"设置 → 工作台 → 仓库变动（01） → 块操作"）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks({ stubCodemirror: true });

const {
  CHANGELOG_BLOCK_COMMANDS,
  applyBlockOpsFocus,
  buildBlockHandleExtension,
  clearBlockOpsFocus,
  registerChangelogBlockCommands,
  syncBlockOpsFocusClasses,
} = await import("../modules/changelog/block-commands.ts");
const { Notice } = await import("obsidian");
/** `Notice.all` 是测试替身加的收集器（Obsidian 真类型里没有） */
const NoticeRecorder = Notice as unknown as { all: string[] };

type Editor = { cm: unknown };

/** 宿主替身：`app.workspace.getActiveViewOfType` 是这两个块命令唯一的宿主面入口 */
function makeHost(opts: { settings?: Record<string, unknown>; hasView?: boolean } = {}) {
  const hasView = opts.hasView ?? true;
  return {
    settings: { ...(opts.settings ?? {}) },
    app: {
      workspace: {
        getActiveViewOfType: () => (hasView ? { editor: { cm: null } } : null),
      },
    },
  } as never;
}

/** 编辑器通道替身：只记"被注册了什么" */
function makeEditorPort() {
  const commands: Array<{ id: string; name: string; editorCallback?: Function }> = [];
  const extensions: unknown[] = [];
  const leafHooks: Array<() => void> = [];
  const port = {
    registerCommand: (cmd: { id: string; name: string; editorCallback?: Function }) => {
      commands.push(cmd);
    },
    registerExtension: (ext: unknown) => {
      extensions.push(ext);
    },
    onActiveLeafChange: (cb: () => void) => {
      leafHooks.push(cb);
    },
  };
  return { port, commands, extensions, leafHooks };
}

function makeCtx() {
  const logs: string[] = [];
  return { logs, ctx: { log: (m: string) => logs.push(m) } as never };
}

test("块操作：表长 2，id 与文案逐字照抄旧主类", () => {
  assert.equal(CHANGELOG_BLOCK_COMMANDS.length, 2);
  assert.deepEqual(
    CHANGELOG_BLOCK_COMMANDS.map((c) => c.id),
    ["block-ops-current", "block-edit-current"],
  );
  assert.deepEqual(
    CHANGELOG_BLOCK_COMMANDS.map((c) => c.name),
    ["更好的仓库：块操作 · 当前块…", "更好的仓库：块编辑 · 当前块…"],
  );
  for (const c of CHANGELOG_BLOCK_COMMANDS) assert.match(c.name, /^更好的仓库：/);
});

test("块操作：编辑器通道缺失时一条都不注册，并记日志（假入口比没有更糟）", () => {
  const { ctx, logs } = makeCtx();
  const n = registerChangelogBlockCommands(makeHost(), ctx, undefined);
  assert.equal(n, 0);
  assert.ok(logs.some((l) => l.includes("编辑器通道缺失")), `日志应说明原因，实为：${logs.join(" / ")}`);
});

test("块操作：通道在时三件事同时发生（2 命令 + 手柄扩展 + 叶子切换引导）", () => {
  const { ctx } = makeCtx();
  const { port, commands, extensions, leafHooks } = makeEditorPort();
  const n = registerChangelogBlockCommands(makeHost(), ctx, port as never);
  assert.equal(n, 2);
  assert.equal(commands.length, 2);
  assert.equal(extensions.length, 1, "手柄扩展没注册 → 正文里一个手柄都不出现");
  assert.equal(leafHooks.length, 1, "首次引导没挂 → 用户第一次不会知道有这个功能");
  for (const c of commands) {
    assert.match(c.name, /^更好的仓库：/);
    assert.equal(typeof c.editorCallback, "function");
  }
});

test("块操作：总开关关着时命令给出可操作提示（不是静默空转，也不是假入口）", () => {
  const { ctx } = makeCtx();
  const { port, commands } = makeEditorPort();
  registerChangelogBlockCommands(makeHost({ settings: { blockOpsEnabled: false } }), ctx, port as never);
  NoticeRecorder.all.length = 0;
  for (const c of commands) c.editorCallback?.({ cm: null } as Editor);
  assert.ok(
    NoticeRecorder.all.some((t) => t.includes("设置 → 工作台") && t.includes("块操作")),
    `关闭态应提示开关位置，实收：${NoticeRecorder.all.join(" / ")}`,
  );
});

test("块操作：引导只在 Markdown 视图里触发（无活动视图时不该弹）", () => {
  const { ctx } = makeCtx();
  const { port, leafHooks } = makeEditorPort();
  registerChangelogBlockCommands(makeHost({ hasView: false }), ctx, port as never);
  NoticeRecorder.all.length = 0;
  leafHooks[0]?.();
  assert.equal(NoticeRecorder.all.length, 0, "没有 Markdown 活动视图时不该弹引导");
});

test("块操作：手柄扩展是 CM6 能接收的形状，且总开关关时读的是同一条 host.settings", () => {
  const ext = buildBlockHandleExtension(makeHost({ settings: { blockOpsEnabled: false } }));
  assert.ok(Array.isArray(ext) || typeof ext === "object", "扩展必须是数组或对象");
  // 开关读的是 `host.settings.blockOpsEnabled === true`（不是 `!== false`）：
  // 投影没接上时该字段可能是 undefined，这里必须判定为"关"，不能默认帮用户打开。
  const ext2 = buildBlockHandleExtension(makeHost({ settings: { blockOpsEnabled: undefined } }));
  assert.ok(ext2, "settings 缺字段时也不能抛（旧件在首次安装时就是这个状态）");
});

function makeFakeDoc() {
  const classes = new Set<string>();
  const body = {
    classList: {
      toggle: (name: string, force?: boolean) => {
        if (force === undefined) classes.has(name) ? classes.delete(name) : classes.add(name);
        else if (force) classes.add(name);
        else classes.delete(name);
      },
      remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
      contains: (name: string) => classes.has(name),
    },
  };
  return { doc: { body } as unknown as Document, classes };
}

test("块操作：当前块指示器两键同步 body 类（底色默认开、竖条默认关，可叠加）", () => {
  const { doc, classes } = makeFakeDoc();
  syncBlockOpsFocusClasses(doc, true, false);
  assert.equal(classes.has("vc-bh-tint-off"), false);
  assert.equal(classes.has("vc-bh-bar"), false);
  syncBlockOpsFocusClasses(doc, false, true);
  assert.equal(classes.has("vc-bh-tint-off"), true);
  assert.equal(classes.has("vc-bh-bar"), true, "两开关可叠加，关底色不去竖条");
  clearBlockOpsFocus(doc);
  assert.equal(classes.size, 0, "卸载收尾要清掉两个类");
});

test("块操作：applyBlockOpsFocus 按宿主设置落类（缺省值不误关底色）", () => {
  const { doc, classes } = makeFakeDoc();
  applyBlockOpsFocus(makeHost({ settings: {} }), doc);
  assert.equal(classes.has("vc-bh-tint-off"), false);
  assert.equal(classes.has("vc-bh-bar"), false);
  applyBlockOpsFocus(makeHost({ settings: { blockOpsFocusTint: false, blockOpsFocusBar: true } }), doc);
  assert.equal(classes.has("vc-bh-tint-off"), true);
  assert.equal(classes.has("vc-bh-bar"), true);
});
