// M3-83 单测：01 的设置区（接进统一设置框架）+ 设置 → 宿主的单向直读。
//
// 这批要守的不是"表结构好看"，而是三件容易退化的性质：
//   ① 设置区的每个 key、每个 kind 都是 `core/settings` 真支持的那 8 种（多一个控件名等于渲染期炸）；
//   ② 键必须与 `store` 的声明一致 —— `store.set` 对未声明键直接抛错，拼错一个字母就是"改了不保存"；
//   ③ 投影是**读时现算**：改键之后立刻读宿主的 `settings.autoOrganize` 就得是新值，
//      中间不许有"要重启/要保存才生效"的第二份副本（M3-55 划线样式的坑不能再踩）。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { CHANGELOG_SETTINGS_SECTION, parseRoots, bindSettingsProjection, refreshPropertyPolicy } = await import(
  "../modules/changelog/settings-section.ts"
);
const { SettingsStore } = await import("../core/settings/store.ts");
const { DEFAULT_NUMBERING_CONFIG } = await import("../modules/changelog/ports/01/core/auto-number.ts");
const {
  DEFAULT_MANAGED_FIELDS,
  DEFAULT_WRITTEN_FIELDS,
  resetPropertyPolicy,
} = await import("../modules/changelog/property-policy.ts");
const { buildPropertyIndex } = await import("../modules/changelog/ports/01/core/property-index.ts");

const KINDS = ["toggle", "text", "textarea", "number", "slider", "dropdown", "multiselect", "color", "button"];

function makeStore(): InstanceType<typeof SettingsStore> {
  // `SettingsData` 要 schemaVersion + modules；空表就是"全走 schema 默认"，正是运行期首次安装的样子
  return new SettingsStore({ schemaVersion: 1, modules: {} } as never, [CHANGELOG_SETTINGS_SECTION], async () => {});
}

/** 真 store 包一层，默认值走 schema 回落 —— 与运行期 `ctx.settings` 的行为一致 */
function makeCtx(store: InstanceType<typeof SettingsStore>) {
  return {
    settings: {
      get: (key: string) => store.get("changelog", key),
      set: (key: string, value: unknown) => store.set("changelog", key, value),
    },
  } as never;
}

/** 宿主替身：`as never` 会让 `host.settings` 退化成 never，这里用 any 保真形状 */
function makeHost(overrides: Record<string, unknown> = {}): any {
  return {
    settings: {
      autoOrganize: {
        rules: [{ id: "r1" }],
        numbering: { ...DEFAULT_NUMBERING_CONFIG, roots: ["来自桶的根"] },
        maxMoves: 200,
      },
      ...overrides,
    },
  };
}

test("设置区：id 为 changelog，105 项（旧 52 + 标签与领域 3 + 扫描与排除 2 + 未完成笔记 4 + 属性治理 2 + 自动补全与词典 25 + 补全权重矩阵 17），key 唯一且全是小写连字符", () => {
  assert.equal(CHANGELOG_SETTINGS_SECTION.id, "changelog");
  assert.equal(CHANGELOG_SETTINGS_SECTION.items.length, 105);
  const keys = CHANGELOG_SETTINGS_SECTION.items.map((it) => it.key);
  assert.equal(new Set(keys).size, keys.length, "key 有重复");
  for (const key of keys) assert.match(key, /^[a-z0-9-]+$/, `key 不合规：${key}`);
});

test("设置区：kind 全在 core/settings 支持的 9 种之内，number 项带 min/max/step，multiselect 带选项与数组默认", () => {
  for (const item of CHANGELOG_SETTINGS_SECTION.items) {
    assert.ok(KINDS.includes(item.kind), `${item.key} 的 kind 不受支持：${item.kind}`);
    if (item.kind === "number") {
      assert.equal(typeof item.min, "number", `${item.key} 缺 min`);
      assert.equal(typeof item.max, "number", `${item.key} 缺 max`);
      assert.equal(typeof item.step, "number", `${item.key} 缺 step`);
    }
    if (item.kind === "multiselect") {
      assert.ok(Array.isArray(item.default) && item.options.length > 0, `${item.key} 多选定义不完整`);
    }
  }
});

test("设置区：默认值与 legacy 一致（重算开 / 手动重算关 / 上限 99 / 分隔符空 / 移动 200）", () => {
  const store = makeStore();
  assert.equal(store.get("changelog", "numbering-renumber-on-move"), true);
  assert.equal(store.get("changelog", "numbering-renumber-on-manual-move"), false);
  assert.equal(store.get("changelog", "numbering-max-segment"), 99);
  assert.equal(store.get("changelog", "numbering-separator"), "");
  assert.equal(store.get("changelog", "organize-max-moves"), 200);
  assert.equal(store.get("changelog", "numbering-roots"), "");
});

test("设置区：整理卡关键词上限默认 8、领域频道最低评分默认 0（不限）", () => {
  const store = makeStore();
  assert.equal(store.get("changelog", "note-flow-keyword-limit"), 8);
  assert.equal(store.get("changelog", "channel-min-rating"), "0");
});

test("投影：整理卡关键词上限与领域频道最低评分读时现算（改设置立刻生效）", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  assert.equal(host.settings.noteFlowKeywordLimit, 8);
  assert.equal(host.settings.channelMinRating, 0);
  await store.set("changelog", "note-flow-keyword-limit", 12);
  await store.set("changelog", "channel-min-rating", "4");
  assert.equal(host.settings.noteFlowKeywordLimit, 12);
  assert.equal(host.settings.channelMinRating, 4);
});

test("属性治理：设置区两个名单读时现算，空值可真正关闭受管保护，刷新后宿主同步", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  assert.deepEqual(host.settings.managedProperties, [...DEFAULT_MANAGED_FIELDS]);
  assert.deepEqual(host.settings.writtenProperties, [...DEFAULT_WRITTEN_FIELDS]);
  try {
    await store.set("changelog", "managed-properties", "评分\n自定义受管\n评分");
    await store.set("changelog", "written-properties", "自定义写入, 关键字");
    refreshPropertyPolicy();
    assert.deepEqual(host.settings.managedProperties, ["评分", "自定义受管"]);
    assert.deepEqual(host.settings.writtenProperties, ["自定义写入", "关键字"]);

    await store.set("changelog", "managed-properties", "");
    refreshPropertyPolicy();
    assert.deepEqual(host.settings.managedProperties, [], "显式留空应表示不启用受管保护，而不是回退默认");
  } finally {
    resetPropertyPolicy();
  }
});

test("属性索引：受管 / 写入名单进入 PropUsage，普通属性两者皆否", () => {
  const idx = buildPropertyIndex(
    [{ path: "a.md", frontmatter: { 评分: 5, 创建: "2026-01-01", 普通: "x" } }],
    { managedFields: ["评分"], writtenFields: ["评分", "创建"] },
  );
  assert.equal(idx.get("评分")?.isManaged, true);
  assert.equal(idx.get("评分")?.isWritten, true);
  assert.equal(idx.get("创建")?.isManaged, false);
  assert.equal(idx.get("创建")?.isWritten, true);
  assert.equal(idx.get("普通")?.isManaged, false);
  assert.equal(idx.get("普通")?.isWritten, false);
});

test("设置区：键都已在 store 声明，写入不抛错并回读一致", async () => {
  const store = makeStore();
  for (const item of CHANGELOG_SETTINGS_SECTION.items) {
    if (item.kind === "button") continue;
    await assert.doesNotReject(
      () => store.set("changelog", item.key, item.default),
      `${item.key} 写入被拒（说明未在 section 里声明）`,
    );
  }
  await store.set("changelog", "numbering-max-segment", 128);
  assert.equal(store.get("changelog", "numbering-max-segment"), 128);
});

test("parseRoots：逐行去空、去重、去首尾斜杠、忽略纯空白行", () => {
  assert.deepEqual(parseRoots("01 工作区\n\n /02 资料库/ \r\n01 工作区\n   \n03/04 "), [
    "01 工作区",
    "02 资料库",
    "03/04",
  ]);
  assert.deepEqual(parseRoots(""), []);
  assert.deepEqual(parseRoots("  \n\t\n"), []);
});

test("投影：编号根留空时交回 core 自动发现（保留桶里的值），不写成空数组", () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  assert.deepEqual(host.settings.autoOrganize.numbering.roots, ["来自桶的根"]);
});

test("投影：设置区填了编号根就以设置区为准，且是解析后的数组", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  await store.set("changelog", "numbering-roots", "10 项目\n20 归档\n10 项目");
  assert.deepEqual(host.settings.autoOrganize.numbering.roots, ["10 项目", "20 归档"]);
});

test("投影：改键后立刻读到新值，不需要保存或重启（单向直读）", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));

  await store.set("changelog", "numbering-renumber-on-move", false);
  await store.set("changelog", "numbering-renumber-on-manual-move", true);
  await store.set("changelog", "numbering-max-segment", 999);
  await store.set("changelog", "numbering-separator", " ");
  await store.set("changelog", "organize-max-moves", 500);

  const s = host.settings.autoOrganize;
  assert.equal(s.numbering.renumberOnMove, false);
  assert.equal(s.numbering.renumberOnManualMove, true);
  assert.equal(s.numbering.maxSegment, 999);
  assert.equal(s.numbering.separator, " ");
  assert.equal(s.maxMoves, 500);
});

test("投影：搬迁件整份写回（capture-rules-modal）只换 base，设置区五项仍说了算", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));

  await store.set("changelog", "numbering-max-segment", 42);
  host.settings.autoOrganize = {
    rules: [{ id: "新规则" }, { id: "另一条" }],
    numbering: { ...DEFAULT_NUMBERING_CONFIG, roots: ["模态写进来的根"] },
    maxMoves: 999,
  };

  const s = host.settings.autoOrganize;
  assert.equal(s.rules.length, 2, "rules 应来自整份写回");
  assert.equal(s.maxMoves, 200, "maxMoves 由设置区决定，不被整份写回覆盖");
  assert.equal(s.numbering.maxSegment, 42, "maxSegment 由设置区决定");
  assert.deepEqual(s.numbering.roots, ["模态写进来的根"], "根留空时回落到整份写回值");
});

test("投影：读的是快照，改返回值不会污染 base（避免搬迁件误改内部状态）", () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  const first = host.settings.autoOrganize;
  first.numbering.maxSegment = 7;
  assert.equal(host.settings.autoOrganize.numbering.maxSegment, 99);
});

// ── M3-85：变更总览条十键的投影 ────────────────────────────────────────────────

test("投影（总览条）：默认值与旧 DEFAULT_SETTINGS 一致（关 / 左 / lastStable / 精确关 / 合并 1 / 小地图关 64 / auto / 搜索标记开）", () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  const s = host.settings;
  assert.equal(s.editorChangeRuler, false, "总览条默认关（旧 settings.ts:1185）");
  assert.equal(s.changeRulerSide, "left", "默认靠左；不是旧代码里那个 ?? \"right\" 的历史残留");
  assert.equal(s.changeRulerBaseline, "lastStable");
  assert.equal(s.changeRulerPrecise, false);
  assert.equal(s.changeRulerMergeGap, 1);
  assert.equal(s.changeRulerHideNativeScrollbar, false);
  assert.equal(s.changeRulerMinimap, false);
  assert.equal(s.changeRulerMinimapWidth, 64);
  assert.equal(s.changeRulerNavBar, "auto");
  // `change-ruler.ts:1755` 写的是 `!== false`：默认必须是 true，否则蓝点全灭
  assert.equal(s.changeRulerMarkSearch, true, "搜索命中标记默认开（!== false 语义）");
});

test("投影（总览条）：改设置后立刻读到新值，不需要保存或重启", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  await store.set("changelog", "editor-change-ruler", true);
  await store.set("changelog", "change-ruler-side", "right");
  await store.set("changelog", "change-ruler-merge-gap", "2");
  await store.set("changelog", "change-ruler-minimap", true);
  await store.set("changelog", "change-ruler-minimap-width", 96);
  await store.set("changelog", "change-ruler-nav-bar", "always");
  await store.set("changelog", "change-ruler-mark-search", false);
  const s = host.settings;
  assert.equal(s.editorChangeRuler, true);
  assert.equal(s.changeRulerSide, "right");
  assert.equal(s.changeRulerMergeGap, 2, "dropdown 回传的是字符串 \"2\"，投影要收窄成数字 2");
  assert.equal(s.changeRulerMinimap, true);
  assert.equal(s.changeRulerMinimapWidth, 96);
  assert.equal(s.changeRulerNavBar, "always");
  assert.equal(s.changeRulerMarkSearch, false);
});

test("投影（总览条）：迁移前的 state 桶开着总览条时，设置区没显式保存过也能读到 true", () => {
  const store = makeStore();
  const host = makeHost();
  const legacy: Record<string, unknown> = { "changelog.editor-change-ruler": true, "changelog.change-ruler-side": "left" };
  bindSettingsProjection(host, {
    settings: {
      get: (key: string) => store.get("changelog", key),
      has: (key: string) => store.has("changelog", key),
      state: { get: (key: string, fallback: unknown) => legacy[key] ?? fallback },
    },
  } as never);
  assert.equal(host.settings.editorChangeRuler, true, "旧状态桶里的开启不能被 schema 默认 false 吞掉");
});

test("投影（总览条）：设置区显式保存的新值优先于旧 state 桶", async () => {
  const store = makeStore();
  const host = makeHost();
  const legacy: Record<string, unknown> = { "changelog.editor-change-ruler": true };
  bindSettingsProjection(host, {
    settings: {
      get: (key: string) => store.get("changelog", key),
      has: (key: string) => store.has("changelog", key),
      state: { get: (key: string, fallback: unknown) => legacy[key] ?? fallback },
    },
  } as never);
  await store.set("changelog", "editor-change-ruler", false);
  assert.equal(host.settings.editorChangeRuler, false, "用户在设置区关掉后要盖过迁移值");
});

test("投影（总览条）：飘值一律回落默认，不留 undefined（旧件对这些键没有 ?. 兜底）", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  await store.set("changelog", "change-ruler-side", "up");
  await store.set("changelog", "change-ruler-merge-gap", "7");
  await store.set("changelog", "change-ruler-nav-bar", "sometimes");
  await store.set("changelog", "change-ruler-minimap-width", 9999);
  const s = host.settings;
  assert.equal(s.changeRulerSide, "left");
  assert.equal(s.changeRulerMergeGap, 1);
  assert.equal(s.changeRulerNavBar, "auto");
  assert.equal(s.changeRulerMinimapWidth, 64);
});

test("投影（总览条）：书签表不被投影接管，写入后仍读得到（它是数据不是设置）", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  host.settings.changeRulerBookmarks = { "a.md": [{ line: 3, text: "标题" }] };
  assert.deepEqual(host.settings.changeRulerBookmarks, { "a.md": [{ line: 3, text: "标题" }] });
});

// ───────────────── M3-86：块操作七项 ─────────────────

test("设置区（块操作）：九项全在，且总开关默认关（旧件 v1 默认关，改默认等于替用户开功能）", () => {
  const block = CHANGELOG_SETTINGS_SECTION.items.filter((it) => it.group === "块操作");
  assert.equal(block.length, 9);
  // `SettingItem` 是带 button 变体的联合，`default` 只存在于非 button 成员上 —— 收窄成 record 读
  const byKey = new Map(block.map((it) => [it.key, it as unknown as Record<string, unknown>]));
  assert.equal(byKey.get("block-ops-enabled")?.default, false, "总开关默认必须是 false");
  assert.equal(byKey.get("block-ops-desktop-style")?.default, "row");
  assert.equal(byKey.get("block-ops-mobile-handles")?.default, "all");
  assert.equal(byKey.get("block-ops-handle-trigger")?.default, "release");
  assert.equal(byKey.get("block-ops-handle-tap")?.default, "open");
  assert.equal(byKey.get("block-ops-select-limit")?.default, 200);
  assert.equal(byKey.get("block-ops-confirm-delete")?.default, true);
  assert.equal(byKey.get("block-ops-focus-tint")?.default, true);
  assert.equal(byKey.get("block-ops-focus-bar")?.default, false);
});

test("投影（块操作）：默认值与旧 DEFAULT_SETTINGS 逐条对齐", () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  const s = host.settings;
  assert.equal(s.blockOpsEnabled, false);
  assert.equal(s.blockOpsDesktopStyle, "row");
  assert.equal(s.blockOpsMobileHandles, "all");
  assert.equal(s.blockOpsHandleTrigger, "release");
  assert.equal(s.blockOpsHandleTap, "open");
  assert.equal(s.blockOpsSelectLimit, 200);
  assert.equal(s.blockOpsConfirmDelete, true);
});

test("投影（块操作）：总开关是最容易「开关是假的」的一条 —— 改设置后立刻读到 true", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  await store.set("changelog", "block-ops-enabled", true);
  await store.set("changelog", "block-ops-select-limit", 50);
  assert.equal(host.settings.blockOpsEnabled, true, "开关打开后 host 必须立刻是 true");
  assert.equal(host.settings.blockOpsSelectLimit, 50);
});

test("投影（块操作）：飘值回落默认；上限低于 20 也回落（旧件按 20 兜底）", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  await store.set("changelog", "block-ops-desktop-style", "side");
  await store.set("changelog", "block-ops-mobile-handles", "some");
  await store.set("changelog", "block-ops-handle-trigger", "double");
  await store.set("changelog", "block-ops-handle-tap", "peek");
  await store.set("changelog", "block-ops-select-limit", 3);
  const s = host.settings;
  assert.equal(s.blockOpsDesktopStyle, "row");
  assert.equal(s.blockOpsMobileHandles, "all");
  assert.equal(s.blockOpsHandleTrigger, "release");
  assert.equal(s.blockOpsHandleTap, "open");
  assert.equal(s.blockOpsSelectLimit, 200);
});

test("投影（块操作）：引导标记不投影 —— 投影成只读会吞掉 block-guide 的写入（每次都重弹）", () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  host.settings.blockOpsGuideSeen = true;
  assert.equal(host.settings.blockOpsGuideSeen, true, "blockOpsGuideSeen 必须是可写的普通字段");
});

test("M3-89 · 投影（文件浏览器增强）：默认值与 legacy 一致（总开关开 / 徽标关 / 字数 short）", () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  const s = host.settings;
  assert.equal(s.explorerEnhance, true, "总开关默认 true（漏投影就是增强静默不启用）");
  assert.equal(s.wordCountFormat, "short");
  assert.equal(s.explorerAllReadHighlight, true);
  assert.equal(s.explorerIncompleteMark, true);
  assert.equal(s.explorerIncompleteBadge, false, "徽标旧默认是关，别按「功能该开」改");
  assert.equal(s.usageTrack, true);
  assert.equal(s.explorerUsageTrace, true);
  assert.equal(s.explorerAutoExpand, true);
});

test("M3-89 · 投影（文件浏览器增强）：改设置立刻读到新值（设置页关总开关要能马上停）", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  await store.set("changelog", "explorer-enhance", false);
  await store.set("changelog", "word-count-format", "full");
  await store.set("changelog", "explorer-incomplete-badge", true);
  await store.set("changelog", "explorer-auto-expand", false);
  assert.equal(host.settings.explorerEnhance, false);
  assert.equal(host.settings.wordCountFormat, "full");
  assert.equal(host.settings.explorerIncompleteBadge, true);
  assert.equal(host.settings.explorerAutoExpand, false);
});

test("M3-89 · STATE_FIELDS 里这八格都在，且键就是设置区键加 changelog. 前缀", async () => {
  const { STATE_FIELDS } = await import("../modules/changelog/host/state-fields.ts");
  const pairs: Array<[string, string]> = [
    ["explorerEnhance", "explorer-enhance"],
    ["wordCountFormat", "word-count-format"],
    ["explorerAllReadHighlight", "explorer-all-read-highlight"],
    ["explorerIncompleteMark", "explorer-incomplete-mark"],
    ["explorerIncompleteBadge", "explorer-incomplete-badge"],
    ["usageTrack", "usage-track"],
    ["explorerUsageTrace", "explorer-usage-trace"],
    ["explorerAutoExpand", "explorer-auto-expand"],
  ];
  for (const [field, key] of pairs) {
    assert.ok(STATE_FIELDS[field], `${field} 不在 STATE_FIELDS（saveSettings 整表覆盖会丢）`);
    assert.equal(STATE_FIELDS[field].key, `changelog.${key}`, `${field} 的桶键与设置区键不一致`);
  }
});
test("M3-90 · 大纲收录四项的默认值与 legacy 一致（开 / H1-H3 / 合并 120 秒 / 粘贴静默）", () => {
  const store = makeStore();
  assert.equal(store.get("changelog", "outline-capture-enabled"), true);
  assert.equal(store.get("changelog", "outline-capture-max-level"), "3");
  assert.equal(store.get("changelog", "outline-capture-rename-merge-sec"), "120");
  assert.equal(store.get("changelog", "outline-capture-paste-mode"), "silent");
});

test("M3-90 · STATE_FIELDS 里大纲收录四格都在（键 = 设置区键 + changelog. 前缀）", async () => {
  const { STATE_FIELDS } = await import("../modules/changelog/host/state-fields.ts");
  const pairs: Array<[string, string]> = [
    ["outlineCaptureEnabled", "outline-capture-enabled"],
    ["outlineCaptureMaxLevel", "outline-capture-max-level"],
    ["outlineCapturePasteMode", "outline-capture-paste-mode"],
    ["outlineCaptureRenameMergeSec", "outline-capture-rename-merge-sec"],
  ];
  for (const [field, key] of pairs) {
    assert.ok(STATE_FIELDS[field], `${field} 不在 STATE_FIELDS（saveSettings 整表覆盖会丢）`);
    assert.equal(STATE_FIELDS[field].key, `changelog.${key}`, `${field} 的桶键与设置区键不一致`);
  }
  // 语义要点：改名合并窗口的 0 是有效值（关闭合并），fallback 必须是 120 而不是 0
  assert.equal(STATE_FIELDS.outlineCaptureRenameMergeSec.fallback, 120);
});

test("P3-3 · 排版整理设置区 13 项齐全，改设置后 host.settings.linter 立刻读到新值", async () => {
  const lintItems = CHANGELOG_SETTINGS_SECTION.items.filter((it) => it.group === "排版整理");
  assert.equal(lintItems.length, 13);
  const store = makeStore();
  const host = makeHost({ linter: { enabled: false, autoMode: "exit", writeModified: true, writeCreated: true, propName: "修改", createdPropName: "创建", blankAfterFrontmatter: true, blankBeforeHeading: true, blankAfterHeading: true, collapseBlankLines: true, trailingNewline: true, trimTrailingSpaces: true, collapseSpaces: true } });
  bindSettingsProjection(host, makeCtx(store));
  assert.equal(host.settings.linter.enabled, false, "总开关默认关");
  await store.set("changelog", "linter-enabled", true);
  await store.set("changelog", "linter-auto-mode", "save");
  await store.set("changelog", "linter-prop-name", "updated");
  await store.set("changelog", "linter-collapse-blank-lines", false);
  assert.equal(host.settings.linter.enabled, true);
  assert.equal(host.settings.linter.autoMode, "save");
  assert.equal(host.settings.linter.propName, "updated");
  assert.equal(host.settings.linter.collapseBlankLines, false);
  // 空属性名回落到默认，避免把属性写进空键
  await store.set("changelog", "linter-prop-name", "   ");
  assert.equal(host.settings.linter.propName, "修改");
});

// ───────────────── 补全权重矩阵（2026-12-27） ─────────────────

test("补全权重矩阵：17 项齐全、默认值与核心公式一致（0.40/0.20/0.20/0.10/0.10/0.05 + 匹配 0.5/0.3/0.2 + 八范围权重）", () => {
  const rankGroup = CHANGELOG_SETTINGS_SECTION.items.filter((it) => it.group === "补全权重 · 评分公式");
  const scopeGroup = CHANGELOG_SETTINGS_SECTION.items.filter((it) => it.group === "补全权重 · 各范围");
  assert.equal(rankGroup.length, 9);
  assert.equal(scopeGroup.length, 8);
  const byKey = new Map(CHANGELOG_SETTINGS_SECTION.items.map((it) => [it.key, it as unknown as Record<string, unknown>]));
  assert.equal(byKey.get("completion-rank-match")?.default, 0.4);
  assert.equal(byKey.get("completion-rank-semantic")?.default, 0.2);
  assert.equal(byKey.get("completion-rank-history")?.default, 0.2);
  assert.equal(byKey.get("completion-rank-freshness")?.default, 0.1);
  assert.equal(byKey.get("completion-rank-scope")?.default, 0.1);
  assert.equal(byKey.get("completion-rank-prior")?.default, 0.05);
  assert.equal(byKey.get("completion-match-prefix")?.default, 0.5);
  assert.equal(byKey.get("completion-match-coverage")?.default, 0.3);
  assert.equal(byKey.get("completion-match-position")?.default, 0.2);
  assert.equal(byKey.get("completion-weight-current-file")?.default, 1);
  assert.equal(byKey.get("completion-weight-vault")?.default, 0.5);
  assert.equal(byKey.get("completion-weight-dictionary")?.default, 0.7);
  assert.equal(byKey.get("completion-weight-semantic")?.default, 0.85);
  assert.equal(byKey.get("completion-weight-frontmatter-key")?.default, 0.9);
  assert.equal(byKey.get("completion-weight-frontmatter-value")?.default, 0.9);
  assert.equal(byKey.get("completion-weight-tag")?.default, 0.6);
  assert.equal(byKey.get("completion-weight-block-ref")?.default, 0.9);
});

test("补全权重投影：默认全部走默认值，改键立刻读到新值，越界夹紧到 0~1", async () => {
  const store = makeStore();
  const host = makeHost();
  bindSettingsProjection(host, makeCtx(store));
  assert.equal(host.settings.completion.rankWeights.match, 0.4);
  assert.equal(host.settings.completion.matchWeights.prefix, 0.5);
  assert.equal(host.settings.completion.scopeWeights.vault, 0.5);

  await store.set("changelog", "completion-rank-match", 0.7);
  await store.set("changelog", "completion-rank-semantic", 0.05);
  await store.set("changelog", "completion-match-prefix", 0.2);
  await store.set("changelog", "completion-match-coverage", 0.65);
  await store.set("changelog", "completion-weight-vault", 0.15);
  await store.set("changelog", "completion-weight-current-file", 0.8);
  const c = host.settings.completion;
  assert.equal(c.rankWeights.match, 0.7);
  assert.equal(c.rankWeights.semantic, 0.05);
  assert.equal(c.matchWeights.prefix, 0.2);
  assert.equal(c.matchWeights.coverage, 0.65);
  assert.equal(c.scopeWeights.vault, 0.15);
  assert.equal(c.scopeWeights.currentFile, 0.8);

  await store.set("changelog", "completion-rank-match", 9);
  await store.set("changelog", "completion-weight-vault", -3);
  assert.equal(host.settings.completion.rankWeights.match, 1, "权重上限夹到 1");
  assert.equal(host.settings.completion.scopeWeights.vault, 0, "权重下限夹到 0");
});

test("补全权重投影：旧 completion 对象里已有 rankWeights / matchWeights / scopeWeights 时，未显式保存的键回落到旧值", () => {
  const store = makeStore();
  const host = makeHost({
    completion: {
      rankWeights: { match: 0.33, semantic: 0.11 },
      matchWeights: { prefix: 0.21 },
      scopeWeights: { vault: 0.12 },
    },
  });
  // 与 settings-exposure 同形：带 has 的 ctx 才会走「显式落盘 → 旧对象兜底」分支
  bindSettingsProjection(host, {
    settings: {
      has: (key: string) => store.has("changelog", key),
      get: (key: string) => store.get("changelog", key),
      set: (key: string, value: unknown) => store.set("changelog", key, value),
      state: {
        get: <T,>(path: string, fallback: T): T =>
          path.startsWith("changelog.")
            ? store.getState("changelog", path.slice("changelog.".length), fallback)
            : fallback,
      },
    },
  } as never);
  const c = host.settings.completion;
  assert.equal(c.rankWeights.match, 0.33);
  assert.equal(c.rankWeights.semantic, 0.11);
  assert.equal(c.rankWeights.history, 0.2, "旧对象没写的维度仍取默认");
  assert.equal(c.matchWeights.prefix, 0.21);
  assert.equal(c.matchWeights.coverage, 0.3);
  assert.equal(c.scopeWeights.vault, 0.12);
  assert.equal(c.scopeWeights.currentFile, 1);
});

test("补全排序：rank / matchScore 真正使用传入的权重（默认值同旧公式）", async () => {
  const { rank, matchScore, DEFAULT_MATCH_WEIGHTS, DEFAULT_RANK_WEIGHTS } = await import(
    "../modules/changelog/ports/01/core/completion.ts"
  );
  assert.equal(matchScore("abc", "abc"), 0.5 * 1 + 0.3 * 1 + 0.2 * 1);
  assert.equal(matchScore("abc", "abc", { prefix: 1, coverage: 0, position: 0 }), 1);
  assert.equal(matchScore("abc", "xabc", { prefix: 1, coverage: 0, position: 0 }), 0);
  assert.equal(DEFAULT_MATCH_WEIGHTS.prefix, 0.5);
  assert.equal(DEFAULT_RANK_WEIGHTS.match, 0.4);

  const cands = [
    { text: "ab", scope: "vault" as const, semantic: 0, history: 1 },
    { text: "ab2", scope: "vault" as const, semantic: 1, history: 0 },
  ];
  const base = { scopeWeights: { vault: 0.5 }, minScore: 0.1, maxSuggestions: 8, fuzzy: true };
  const byDefault = rank(cands, "ab", base);
  assert.equal(byDefault[0].text, "ab", "默认公式下匹配与历史让 ab 领先");
  const bySemantic = rank(cands, "ab", {
    ...base,
    weights: { match: 0, semantic: 1, history: 0, freshness: 0, scope: 0, prior: 0 },
  });
  assert.equal(bySemantic[0].text, "ab2", "把语义权重拉满、匹配与历史归零后，语义候选应反超");
});
