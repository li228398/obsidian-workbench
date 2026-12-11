/**
 * 悬浮大纲「顶部避让」回归护栏（2026-11-29）。
 *
 * 11-21 为了让查找栏打开时隐藏进度胶囊，把 `.cm-search` / `.cm-searchPanel` /
 * `.search-container` 加进了 measureTopOverlays() 并允许 document 全局兜底。
 * 结果：页面上任意角落的搜索框（设置面板 / 命令面板 / 其它侧栏）只要离编辑区顶部
 * <320px，就被当成"贴顶浮条"算进 --ftoc-top，浮层被推出去、滚动时变位
 * （用户截图：顶部胶囊压住原生按钮、右侧浮层盖住正文）。
 *
 * 本护栏从源码层锁死：宽泛类不得进入高度测量，document 兜底只许给 Editing Toolbar 的精确选择器。
 */
import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "node:url";

// 测试被 esbuild 打包成 ESM（tests/.build/tests.mjs），ESM 作用域无 __dirname。
// 用 import.meta.url 定位输出目录（tests/.build/），回两级到 src/ 读源码。
const SRC = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../floating-toc-view.ts"),
    "utf8"
);

function bodyOf(methodName: string): string {
    const at = SRC.indexOf(`private ${methodName}(`);
    if (at < 0) throw new Error(`${methodName} not found`);
    const next = SRC.indexOf("\n    private ", at + 10);
    return SRC.slice(at, next < 0 ? SRC.length : next);
}

// 方法体内解释回归的注释也写到了宽泛类名，断言前先剥掉注释，只看真实代码。
function codeOnly(body: string): string {
    return body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

describe("悬浮大纲顶部避让：宽泛选择器回归（2026-11-29）", () => {
    const measure = codeOnly(bodyOf("measureTopOverlays"));
    const searchOpen = codeOnly(bodyOf("isSearchBarOpen"));

    it("measureTopOverlays 不得量宽泛搜索类 .search-container / .cm-search", () => {
        assert.ok(!measure.includes(".search-container"), "不得测量 Obsidian 通用搜索框");
        assert.ok(!measure.includes(".cm-search"), "不得测量 CM6 查找输入框（含 .cm-searchPanel）");
    });

    it("measureTopOverlays 只量精确的顶部浮条容器", () => {
        assert.ok(measure.includes('".document-search-container"'));
        assert.ok(measure.includes('"#editingToolbarModalBar"'));
    });

    it("document 全局兜底只放行 Editing Toolbar，不放行搜索类", () => {
        // 兜底调用用的是变量 sel；真正的闸门是它旁边的精确选择器条件守卫。
        assert.ok(
            measure.includes('sel === "#editingToolbarModalBar" || sel === ".editingToolbar"'),
            "document 兜底必须由 Editing Toolbar 精确选择器守卫"
        );
    });

    it("isSearchBarOpen 只看当前编辑器的精确查找栏容器", () => {
        assert.ok(searchOpen.includes("this.view.contentEl"));
        assert.ok(searchOpen.includes(".document-search-container"));
        assert.ok(!searchOpen.includes(".search-container"));
        assert.ok(!searchOpen.includes('.cm-search"'));
        assert.ok(!searchOpen.includes(".cm-search,"));
    });
});

describe("悬浮大纲灰带回归：中性灰背景不得命中 .ftoc-root（2026-11-29）", () => {
    const CSS = fs.readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), "../../styles.css"),
        "utf8"
    );
    const bgRules = CSS.match(/body\.theme-light[^\n]*\{[^}]*background-color[^}]*\}/g) ?? [];

    it("不得存在无前缀的 [class*=\"-root\"] 背景通配", () => {
        for (const rule of bgRules) {
            assert.ok(
                !/\[class\*="-root"\]/.test(rule) || /\[class\^="(hd|hdbm|fov|lh|ml)-"\]/.test(rule),
                "灰底规则必须限定大纲自家前缀，否则命中 .ftoc-root 刷出灰带"
            );
        }
        assert.ok(bgRules.length > 0, "未找到中性灰背景规则，护栏需同步更新");
    });

    it(".ftoc-root 收起态不得铺背景板", () => {
        const rootBlock = CSS.match(/\.ftoc-root\s*\{[^}]*\}/)?.[0] ?? "";
        assert.ok(rootBlock.length > 0, "未找到 .ftoc-root 规则");
        assert.ok(!/background(-color)?\s*:/.test(rootBlock), ".ftoc-root 本身不得有背景");
    });
});
