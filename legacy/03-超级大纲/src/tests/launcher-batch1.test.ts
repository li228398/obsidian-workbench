/**
 * 3.0 批 1 护栏（2026-11-17）：概览数字可点 / 空态补动作 / 高频命令带热键。
 *
 * 为什么用源码断言而不是真渲染：`LauncherMenuModal` 依赖完整 Obsidian 运行时，
 * 这三条都是"接线有没有接上"的契约（点上去会不会有反应），真渲染留给实机验收。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// 打包产物在 src/tests/.build/tests.mjs，向上两级就是 src/
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string): string =>
    fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r\n/g, "\n");

const launcher = () => read("launcher-menu.ts");
const commands = () => read("commands.ts");

test("概览卡片：四项都给了落点与口径说明（缺一个就退回纯展示）", () => {
    const src = launcher();
    // 每个指标都必须带 onOpen 与 hint
    const onOpenCount = (src.match(/onOpen:/g) || []).length;
    assert.ok(onOpenCount >= 4, `概览指标应全部带 onOpen，实际 ${onOpenCount}`);
    const hintCount = (src.match(/hint:/g) || []).length;
    assert.ok(hintCount >= 4, `概览指标应全部带口径 hint，实际 ${hintCount}`);
    // 四个落点视图常量确实被引用（防止把数字指到不存在的视图）
    for (const v of ["WORD_COUNT_VIEW_TYPE", "DUP_BROWSER_VIEW_TYPE", "BOOKMARK_VIEW_TYPE", "FOLDER_OUTLINE_VIEW_TYPE"]) {
        assert.ok(src.includes(`open(${v})`), `概览卡缺少落点：${v}`);
    }
});

test("概览卡片：可点必须是真按钮语义（role + tabIndex + 键盘）", () => {
    const src = launcher();
    assert.ok(src.includes('card.setAttribute("role", "button")'));
    assert.ok(src.includes("card.tabIndex = 0"));
    assert.ok(src.includes('e.key === "Enter" || e.key === " "'));
    // 点完菜单要关掉，否则视图打开后被模态挡住
    assert.ok(src.includes("this.close();"));
});

test("空状态补下一步：搜索无结果给「清空搜索」，置顶为空给操作指引", () => {
    const src = launcher();
    assert.ok(src.includes("清空搜索"), "搜索空态缺少「清空搜索」按钮");
    // 只清 query 不清输入框 = 用户看着残留关键词却看不到结果
    assert.ok(src.includes("this.searchEl.value = \"\""));
    assert.ok(src.includes("还没有常用项"), "置顶为空时缺少操作指引");
});

test("高频命令带默认热键：条目数从 2 增至至少 5，且指定命令在列", () => {
    const src = commands();
    const hotkeyCount = (src.match(/hotkeys:\s*\[/g) || []).length;
    assert.ok(hotkeyCount >= 5, `默认热键条数应 ≥5，实际 ${hotkeyCount}`);
    for (const id of ["open-launcher-menu", "open-duplicate-tasks", "open-folder-outline"]) {
        const idx = src.indexOf(`id: "${id}"`);
        assert.ok(idx >= 0, `命令 ${id} 不存在`);
        // 命令块内（到下一个 reg 之前）应出现 hotkeys
        const block = src.slice(idx, src.indexOf("reg(plugin,", idx + 10));
        assert.ok(block.includes("hotkeys"), `命令 ${id} 未配默认热键`);
    }
});
