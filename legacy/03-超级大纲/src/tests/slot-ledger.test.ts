/**
 * 语义槽账本的机器闸（棘轮）
 * ==================================
 * 目的：让「同一语义位置长出第二套实现」从"事后靠人翻代码"变成"提交时红"。
 *
 * 四条：
 *   1. 账本里每个 active 类，styles.css 必须真有定义（防账本写幻觉）。
 *   2. 标了 builtBy 的，kit.ts 必须真导出，且该导出有调用点（防死通用件）。
 *   3. 每个槽至少一套 active 实现。
 *   4. 冲突槽只能减少，不能新增 —— CONFLICT_BASELINE 是冻结基线，
 *      收编一个就删一个 id；凭空多出一个，闸门红。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { SLOTS, slotConflicts } from "../design/slots";

const srcDir = path.resolve(process.cwd(), "src");
const kitPath = path.join(srcDir, "design", "kit.ts");
const cssPath = path.join(srcDir, "styles.css");

/** 2026-12-09 实测基线：card / row / tag 三个槽各有两套及以上活实现 */
const CONFLICT_BASELINE: string[] = [];

function readTs(): Array<{ name: string; text: string }> {
    return fs
        .readdirSync(srcDir)
        .filter((f: string) => f.endsWith(".ts"))
        .map((name: string) => ({ name, text: fs.readFileSync(path.join(srcDir, name), "utf8") }));
}

test("槽账本：每个类在 styles.css 真有定义", () => {
    const css = fs.readFileSync(cssPath, "utf8");
    const missing: string[] = [];
    for (const slot of SLOTS) {
        for (const impl of slot.impls) {
            const re = new RegExp(`\\.${impl.cls}(?=[\\s,{:>~+])`);
            if (!re.test(css)) missing.push(`${slot.id}/${impl.cls}`);
        }
    }
    assert.deepEqual(missing, [], `账本里这些类在 styles.css 找不到定义（账本与代码脱节）：${missing.join("、")}`);
});

test("槽账本：builtBy 必须是真导出且有调用点", () => {
    const kit = fs.readFileSync(kitPath, "utf8");
    const others = readTs().filter((f) => f.name !== "kit.ts");
    const bad: string[] = [];
    for (const slot of SLOTS) {
        for (const impl of slot.impls) {
            if (!impl.builtBy) continue;
            // 构造函数不一定住在 kit.ts：头部卡是 header-card.ts 的活（批36）
            const ownerPath = impl.module ? path.join(srcDir, `${impl.module}.ts`) : kitPath;
            const owner = impl.module ? fs.readFileSync(ownerPath, "utf8") : kit;
            const exported = new RegExp(`export\\s+(?:function|const)\\s+${impl.builtBy}\\b`).test(owner);
            const called = others.some((f) => new RegExp(`\\b${impl.builtBy}\\b`).test(f.text));
            if (!exported) bad.push(`${impl.cls} → ${impl.builtBy} 未从 ${impl.module ?? "kit"} 导出`);
            else if (!called) bad.push(`${impl.cls} → ${impl.builtBy} 无调用点（死通用件）`);
        }
    }
    assert.deepEqual(bad, [], bad.join("；"));
});

test("槽账本：每个槽至少一套 active 实现", () => {
    const empty = SLOTS.filter((s) => s.impls.every((i) => i.status !== "active")).map((s) => s.id);
    assert.deepEqual(empty, [], `这些槽没有任何 active 实现，视图只能自己拼：${empty.join("、")}`);
});

test("槽账本：冲突槽只许减少，不许新增", () => {
    const now = slotConflicts().map((c) => c.id);
    const fresh = now.filter((id) => !CONFLICT_BASELINE.includes(id));
    assert.deepEqual(
        fresh,
        [],
        `新出现了同槽多实现：${fresh.join("、")}。` +
            `按 30 号 §七 四问处理：差异小 → 扩展既有件的 data-* 变体；布局算法不同 → 只共享原子，两套容器各自保留但要在账本标 retire 说明。`
    );
});
