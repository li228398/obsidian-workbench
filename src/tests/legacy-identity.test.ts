// legacy 插件身份兼容层（M3-60/M3-61）：只验两件事 —— 前缀重写/别名是否准确、装/卸是否干净。
// 不测"命令是否被 Obsidian 真的执行"：那属于实机，冒烟里用替身验到 executeCommandById 这一层。
import { test } from "node:test";
import assert from "node:assert/strict";
import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();
const { LEGACY_PLUGIN_IDS, rewriteLegacyCommandId, installLegacyCommandBridge, installLegacyPluginAliases } =
  await import("../core/legacy-identity.ts");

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

// ---------- M3-61：旧插件安装态别名 ----------

const KB_ID = "obsidian-highlight-blocks";
const MANIFEST = { id: SELF, dir: ".obsidian/plugins/obsidian-workbench" };

function makeApp() {
  return { plugins: { plugins: {} as Record<string, unknown>, manifests: {} as Record<string, unknown> } };
}

test("别名：点查命中 facade（isPluginEnabled / pluginOf 都靠这一句），in 也为 true", () => {
  const app = makeApp();
  const facade = { blocks: [{ id: "b1" }] };
  const dispose = installLegacyPluginAliases(app, [KB_ID], { facade: () => facade, manifest: MANIFEST });

  assert.equal(app.plugins.plugins[KB_ID], facade);
  assert.ok(KB_ID in app.plugins.plugins);
  // 01 的真实读法：数组才认
  assert.ok(Array.isArray((app.plugins.plugins[KB_ID] as typeof facade).blocks));
  dispose();
});

test("别名：枚举不暴露别名键（否则 Obsidian 遍历卸载会把同一实例卸两次）", () => {
  const app = makeApp();
  (app.plugins.plugins as Record<string, unknown>)[SELF] = { real: true };
  const dispose = installLegacyPluginAliases(app, [KB_ID], { facade: () => ({}), manifest: MANIFEST });

  assert.deepEqual(Object.keys(app.plugins.plugins), [SELF]);
  const seen: string[] = [];
  for (const k in app.plugins.plugins) seen.push(k);
  assert.deepEqual(seen, [SELF]);
  dispose();
});

test("别名：facade 还没就绪时返回 null —— 视为未安装，不假装成功", () => {
  const app = makeApp();
  const dispose = installLegacyPluginAliases(app, [KB_ID], { facade: () => null, manifest: MANIFEST });
  assert.equal(app.plugins.plugins[KB_ID], null);
  assert.equal(!!app.plugins.plugins[KB_ID], false);
  dispose();
});

test("别名：真的装了旧插件时不遮蔽（用户仍可并行装旧版）", () => {
  const app = makeApp();
  const real = { manifest: { id: KB_ID } };
  (app.plugins.plugins as Record<string, unknown>)[KB_ID] = real;
  const dispose = installLegacyPluginAliases(app, [KB_ID], { facade: () => ({ fake: true }), manifest: MANIFEST });
  assert.equal(app.plugins.plugins[KB_ID], real);
  dispose();
});

test("别名：manifests 里也指向本插件 manifest（pluginDir 能算对目录），卸载后恢复原对象", () => {
  const app = makeApp();
  const realPlugins = app.plugins.plugins;
  const realManifests = app.plugins.manifests;
  const dispose = installLegacyPluginAliases(app, [KB_ID], { facade: () => ({}), manifest: MANIFEST });

  assert.equal(app.plugins.manifests[KB_ID], MANIFEST);
  dispose();
  assert.equal(app.plugins.plugins, realPlugins);
  assert.equal(app.plugins.manifests, realManifests);
});

test("别名：没有 app.plugins（替身/极简环境）时安全返回空操作", () => {
  const dispose = installLegacyPluginAliases({}, [KB_ID], { facade: () => ({}), manifest: MANIFEST });
  assert.equal(typeof dispose, "function");
  dispose();
});
