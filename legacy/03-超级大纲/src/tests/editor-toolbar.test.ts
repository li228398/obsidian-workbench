/** 编辑工具栏：默认命令、配置净化与排序护栏 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
    DEFAULT_TOOLBAR_COMMANDS,
    flattenToolbarCommands,
    MAX_TOOLBAR_ITEMS,
    moveToolbarItem,
    nextToolbarVisibility,
    sanitizeToolbarCommands,
} from "../editor-toolbar-core";

test("默认命令含日期/时间/查找替换与标题等级合集，首两位仍是撤销/重做", () => {
    assert.equal(DEFAULT_TOOLBAR_COMMANDS[0].id, "editor:undo");
    assert.equal(DEFAULT_TOOLBAR_COMMANDS[1].id, "editor:redo");
    const ids = DEFAULT_TOOLBAR_COMMANDS.map((c) => c.id);
    assert.ok(ids.includes("templates:insert-current-date"));
    assert.ok(ids.includes("templates:insert-current-time"));
    assert.ok(ids.includes("editor:open-search-replace"));
    const group = DEFAULT_TOOLBAR_COMMANDS.find((c) => c.id === "group:heading-levels");
    assert.deepEqual(group?.children?.map((c) => c.id), [
        "editor:set-heading-3",
        "editor:set-heading-4",
        "editor:set-heading-5",
        "editor:set-heading-6",
        "editor:set-heading-0",
    ]);
});

test("坏配置与空配置回退默认值，不做半吊子列表", () => {
    assert.deepEqual(sanitizeToolbarCommands(null), DEFAULT_TOOLBAR_COMMANDS);
    assert.deepEqual(sanitizeToolbarCommands([]), DEFAULT_TOOLBAR_COMMANDS);
    assert.deepEqual(sanitizeToolbarCommands("not-an-array"), DEFAULT_TOOLBAR_COMMANDS);
});

test("净化：丢掉无 id / 重复 id，保留一层子菜单，子菜单重复也丢", () => {
    const out = sanitizeToolbarCommands([
        { id: "a", name: "A" },
        { id: "  " },
        { id: "a", name: "重复" },
        { id: "b", children: [{ id: "c" }, { id: "c" }, { id: "" }] },
    ]);
    assert.deepEqual(out.map((x) => x.id), ["a", "b"]);
    assert.deepEqual(out[1].children?.map((x) => x.id), ["c"]);
});

test("上限 40，防止设置页/工具栏被长列表拖垮", () => {
    const many = Array.from({ length: MAX_TOOLBAR_ITEMS + 10 }, (_, i) => ({ id: `cmd:${i}` }));
    assert.equal(sanitizeToolbarCommands(many).length, MAX_TOOLBAR_ITEMS);
});

test("命令唤回：任何隐藏状态（总开关关 / 收起 / 移动端默认显示关）都整体恢复并展开", () => {
    const visible = { enabled: true, collapsed: false, mobileVisible: true };

    // 正常可见 → 收起
    assert.deepEqual(nextToolbarVisibility(visible, false), {
        state: { ...visible, collapsed: true },
        restored: false,
    });
    // 已收起 → 展开（旧行为）
    assert.deepEqual(nextToolbarVisibility({ ...visible, collapsed: true }, false), {
        state: visible,
        restored: true,
    });
    // 总开关被关：旧实现只翻 collapsed，仍然看不到 → 现在整体恢复
    assert.deepEqual(nextToolbarVisibility({ ...visible, enabled: false }, false), {
        state: visible,
        restored: true,
    });
    // 移动端"默认显示"关：同样恢复，不再只弹提示后静默失败
    assert.deepEqual(nextToolbarVisibility({ ...visible, mobileVisible: false }, true), {
        state: visible,
        restored: true,
    });
});

test("平铺用于 ⋯ 去重；上移/下移越界原样返回新数组", () => {
    const flat = flattenToolbarCommands([
        { id: "a" },
        { id: "b", children: [{ id: "c" }, { id: "a" }] },
    ]);
    assert.deepEqual(flat.map((x) => x.id), ["a", "b", "c"]);

    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    assert.deepEqual(moveToolbarItem(items, 1, -1).map((x) => x.id), ["b", "a", "c"]);
    assert.deepEqual(moveToolbarItem(items, 0, -1).map((x) => x.id), ["a", "b", "c"]);
    assert.deepEqual(items.map((x) => x.id), ["a", "b", "c"], "原数组不可被就地改动");
});

// ───────────────── 挂载护栏（2026-11-24：工具条一直不出现的真凶） ─────────────────
// 打包产物在 src/tests/.build/tests.mjs，向上两级就是 src/
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string): string => readFileSync(join(SRC, f), "utf8").replace(/\r\n/g, "\n");
/** 去掉注释再断言：本文件注释里正举着旧写法的反例 */
const code = (f: string): string =>
    read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

test("挂载不再因 contentEl 缺失而静默跳过（延迟加载的标签页也算笔记页）", () => {
    const src = code("editor-toolbar.ts");
    assert.ok(!/if \(!content \|\| !container\) continue/.test(src), "旧的 contentEl 双重门槛必须删掉");
    assert.match(src, /this\.attach\(container, content \?\? null, view\)/, "只有 containerEl 是硬门槛");
    assert.match(src, /scheduleRetry\(/, "标签页晚建出编辑区时要补试");
});

test("挂载锚点走 mountPoint：不假定 .hd-doc-banner / contentEl 是 containerEl 的直接子节点", () => {
    const src = code("editor-toolbar.ts");
    assert.match(src, /mountPoint\(container, content\)/, "锚点必须由 mountPoint 选择");
    assert.match(src, /parent\.insertBefore\(strip, anchor\)/, "插到锚点自己的父节点里，不会 NotFoundError");
    assert.ok(!/container\.insertBefore\(strip,/.test(src), "禁止再直接插到 containerEl");
});

test("DOM 真源兜底：API 类型判定不命中时，仍按 markdown 编辑区挂载（自家视图排除）", () => {
    const src = code("editor-toolbar.ts");
    assert.match(src, /sweepDom\(seen\)/, "API 路径之后必须再扫一遍 DOM");
    assert.match(src, /markdown-source-view, \.markdown-preview-view/, "判定看 DOM 里有没有编辑区");
    assert.match(src, /viewFor\(container\)/, "View 对象按 containerEl 身份反查，不依赖 getViewType");
    assert.match(src, /hd-owned-view/, "本插件自己的视图必须排除");
});

test("挂载失败要留痕：写进 error-log（用户不必抄 Notice）", () => {
    const src = read("editor-toolbar.ts");
    assert.match(src, /logWarn\("编辑工具栏未挂载（诊断）"/);
    assert.match(src, /container\?\.children\.length/, "诊断要记子节点数，区分「还没建」与「建了但挂错」");
});

test("Quick Switcher / 站内链接切文件（file-open 不触发 active-leaf-change）也要刷新工具条", () => {
    const main = read("main.ts");
    const block = main.slice(main.indexOf('workspace.on("file-open"')).slice(0, 900);
    assert.match(block, /this\.editorToolbar\?\.scheduleRefresh\(\)/);
});
