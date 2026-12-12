// M3-52 / A2-1：02 文档内渲染域的**装配契约**单测。
//
// 为什么值得单独钉：这批的失败模式不是"算错"，而是"没挂上"——
// MarkdownProcessors 里写的是 `plugin:any` 的 18 个成员，少一个就是运行时
// `plugin.xxx is not a function`，而且只有在**文档里真有 callout 并触发那条分支**时才炸。
// 视图冒烟、tsc 都看不见它（01 的 A1 批已经吃过一次同样的亏）。
//
// 这里只钉两件事：
//   1. 18 个键一个不少（键名单即 MarkdownProcessors 的调用面）；
//   2. 没有 editorPort（单测/冒烟环境）时 registerMarkdownPostProcessor 不抛、只记日志，
//      并且有 port 时确实把回调交给了 port —— 不能"假装注册成功"。

import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { createRenderHostMembers } = await import("../modules/knowledge/host-render.ts");

const EXPECTED_KEYS = [
  "registerMarkdownPostProcessor",
  "registerEvent",
  "resolveCalloutBlockId",
  "resolveAnchorIdByReadingFile",
  "ensureCalloutMeta",
  "updateRefBadge",
  "resolveFileFromCalloutEl",
  "resolveBlockFromCalloutDom",
  "createFallbackBlockFromCallout",
  "findCalloutRangeInFile",
  "findBlockFileAnywhere",
  "unwrapCallout",
  "locateBlockToView",
  "openReferenceViewForBlock",
  "showEditModal",
  "showThemeTemplateModal",
  "setSafeTimeout",
  "scanBlocks",
  "pushPosDiagError",
];

function makeDeps(overrides: Record<string, unknown> = {}) {
  const logs: string[] = [];
  const opened: string[] = [];
  return {
    logs,
    opened,
    deps: {
      app: {
        vault: {},
        workspace: { getActiveFile: () => null, iterateAllLeaves: () => {} },
        metadataCache: {},
      },
      getBlocks: () => [],
      getSettings: () => ({}),
      log: (m: string) => logs.push(m),
      reloadBlocks: async () => {},
      openView: (id: string) => opened.push(id),
      editBlock: async () => {},
      getEditorPort: () => null,
      ...overrides,
    } as never,
  };
}

test("装配面：MarkdownProcessors 调到的 18 个成员一个不少", () => {
  const { deps } = makeDeps();
  const members = createRenderHostMembers(deps);
  for (const key of EXPECTED_KEYS) {
    assert.equal(
      typeof (members as unknown as Record<string, unknown>)[key],
      "function",
      `缺成员：${key}`,
    );
  }
});

test("无 editorPort：注册不抛、只记日志（不假装挂上）", () => {
  const { deps, logs } = makeDeps();
  const members = createRenderHostMembers(deps);
  assert.doesNotThrow(() => members.registerMarkdownPostProcessor(() => {}));
  assert.ok(
    logs.some((l) => l.includes("KnowledgeEditorPort 未注入")),
    "缺 port 时必须留一条明确日志，否则会被误判成'管线已挂'",
  );
});

test("有 editorPort：后处理器与事件都真的转交出去", () => {
  const seen: { post: Array<(el: HTMLElement, ctx: unknown) => void>; events: unknown[] } = {
    post: [],
    events: [],
  };
  const { deps } = makeDeps({
    getEditorPort: () => ({
      registerMarkdownPostProcessor: (cb: (el: HTMLElement, ctx: unknown) => void) =>
        seen.post.push(cb),
      registerEvent: (ref: unknown) => seen.events.push(ref),
    }),
  });
  const members = createRenderHostMembers(deps);
  const cb = () => {};
  members.registerMarkdownPostProcessor(cb);
  members.registerEvent({ name: "x" });
  assert.equal(seen.post.length, 1);
  assert.equal(seen.post[0], cb);
  assert.equal(seen.events.length, 1);
});

test("降级面：定位只开视图，主题模板弹窗只提示不抛", async () => {
  const { deps, opened } = makeDeps();
  const members = createRenderHostMembers(deps);
  assert.equal(await members.locateBlockToView("hl-1", "sidebar"), true);
  assert.deepEqual(opened, ["highlight-blocks-sidebar-view"]);
  assert.doesNotThrow(() => members.showThemeTemplateModal({ id: "hl-1" } as never));
});
