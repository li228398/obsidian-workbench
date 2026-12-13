// legacy 插件身份兼容层（M3-60 配套）：只验两件事 —— 前缀重写是否准确、桥装/卸是否干净。
// 不测"命令是否被 Obsidian 真的执行"：那属于实机，冒烟里用替身验到 executeCommandById 这一层。
import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();
const { LEGACY_PLUGIN_IDS, rewriteLegacyCommandId, installLegacyCommandBridge } = await import(
  "../core/legacy-identity.ts"
);

const SELF = "obsidian-workbench";

test("前缀重写：三个 legacy 插件 id 都换成本插件，命令段原样保留", () => {
  for (const legacy of LEGACY_PLUGIN_IDS) {
    assert.equal(rewriteLegacyCommandId(`${legacy}:memory-eco-open`, SELF), `${SELF}:memory-eco-open`);
    assert.equal(
      rewriteLegacyCommandId(`${legacy}:highlight-blocks-add`, SELF),
      `${SELF}:highlight-blocks-add`,
    );
  }
});

test("前缀重写：已是本插件 / 未知前缀 / 裸 id / 空串，一律原样返回", () => {
  assert.equal(rewriteLegacyCommandId(`${SELF}:memory-eco-open`, SELF), `${SELF}:memory-eco-open`);
  assert.equal(rewriteLegacyCommandId("app:open-settings", SELF), "app:open-settings");
  assert.equal(rewriteLegacyCommandId("memory-eco-open", SELF), "memory-eco-open");
  assert.equal(rewriteLegacyCommandId("", SELF), "");
  assert.equal(rewriteLegacyCommandId(":x", SELF), ":x");
});

test("桥：装好后 legacy 前缀落到本插件 id，返回值透传", () => {
  const seen: string[] = [];
  const app = { commands: { executeCommandById: (id: string) => (seen.push(id), id === `${SELF}:memory-eco-open`) } };
  const dispose = installLegacyCommandBridge(app, SELF);

  assert.equal(app.commands.executeCommandById("obsidian-highlight-blocks:memory-eco-open"), true);
  assert.equal(app.commands.executeCommandById("obsidian-super-outline:whatever"), false);
  assert.equal(app.commands.executeCommandById("memory-eco-open"), false);
  // 落点：前两次被改写，第三次裸 id 原样过去
  assert.deepEqual(seen, [`${SELF}:memory-eco-open`, `${SELF}:whatever`, "memory-eco-open"]);

  dispose();
});

test("桥：重复安装不套娃（只包一层），同 id 第二次 install 返回空操作", () => {
  let depth = 0;
  const app = {
    commands: {
      executeCommandById(id: string) {
        depth += 1;
        return id === `${SELF}:x`;
      },
    },
  };
  const d1 = installLegacyCommandBridge(app, SELF);
  const d2 = installLegacyCommandBridge(app, SELF);
  const ok = app.commands.executeCommandById("obsidian-highlight-blocks:x");
  d1();
  d2();

  assert.equal(ok, true);
  assert.equal(depth, 1, "原函数只该被调用一次：第二次 install 不该再包一层");
});

test("桥：卸载后恢复原函数（legacy 前缀原样传下去，不再改写）", () => {
  const seen: string[] = [];
  const original = (id: string) => (seen.push(id), false);
  const app = { commands: { executeCommandById: original } };
  const dispose = installLegacyCommandBridge(app, SELF);
  dispose();

  assert.equal(app.commands.executeCommandById, original);
  app.commands.executeCommandById("obsidian-highlight-blocks:x");
  assert.deepEqual(seen, ["obsidian-highlight-blocks:x"]);
});

test("桥：没有 commands.executeCommandById（移动端/替身缺失）时安全返回空操作", () => {
  const app = { commands: {} as { executeCommandById?: (id: string) => boolean } };
  const dispose = installLegacyCommandBridge(app, SELF);
  assert.equal(typeof dispose, "function");
  dispose();
  assert.equal(app.commands.executeCommandById, undefined);
});
