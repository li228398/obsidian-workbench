/**
 * 通用件调用纪律（棘轮）
 * ================================================
 *
 * 背景：03 曾经把通用件只做成「CSS 类 + 一张登记表」，结果视图照样手写
 * `cls: "hd-pill"` / `cls: "hd-empty"`，各写各的内距与 state 名 —— 这就是
 * 「改一个视图等于没改」的机制。现在通用件有了函数入口（`design/kit.ts`），
 * 这条测试负责**不让手写数量反弹**。
 *
 * 规则：视图里手写通用件基类的次数，不许超过本文件登记的上限。
 * 要新增一处手写，必须先来这里把上限 +1 —— 那一步会让人停下来想一下
 * 「为什么不直接用 kit」。上限只许降，不许涨。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

/** 基类 → 允许的手写次数上限（2026-12-09 批次11 实测值，只能往下走） */
const LIMITS: Record<string, number> = {
    // 胶囊：批次12 已全部走 pill()，一处手写都不许再有
    'cls: "hd-pill': 0,
    // 空态：批次11 已全部走 emptyState()，一处手写都不许再有
    'cls: "hd-empty"': 0,
    'cls: "hd-card': 0,
    // 徽标：批次18 起视图侧一律走 badge()，旧族名不许再出现在视图里
    'createSpan({ cls: "hdd-board-badge': 0,
    'createSpan({ cls: "hdd-similarity-badge': 0,
    'createSpan({ cls: "word-count-dup-badge': 0,
    'createSpan({ text: "合著"': 0,
    'createSpan({ cls: "lh-backup-badge"': 0,
    // 四格指标带：批 30 起只有 kit.statStrip() 一个入口，视图不许再手写
    'cls: "hdd-stat"': 0,
    'cls: `hdd-stat': 0,
    'cls: "hdd-stat-strip': 0,
    'cls: "hdd-stat-hero': 0,
    'cls: "so-row"': 0,
    'cls: "hdd-board-stats': 0,
    'cls: "hd-task-board-stats': 0,
    // 行骨架：批 30 起词数视图也走 kit.row()，视图里不许再手写
    'cls: "hd-row"': 0,
};

function srcFiles(): Array<{ name: string; text: string }> {
    const srcDir = path.resolve(process.cwd(), "src");
    return fs
        .readdirSync(srcDir)
        .filter((f: string) => f.endsWith(".ts") && !f.startsWith("_"))
        .map((name: string) => ({ name, text: fs.readFileSync(path.join(srcDir, name), "utf8") }))
        // kit.ts 自己就是通用件的产地，它的类名不算「手写」
        .filter((f: { name: string }) => f.name !== "kit.ts");
}

test("通用件不许被视图手写绕过（design/kit 棘轮）", () => {
    const files = srcFiles();
    const problems: string[] = [];
    for (const [needle, limit] of Object.entries(LIMITS)) {
        const hits: string[] = [];
        let total = 0;
        for (const f of files) {
            const n = f.text.split(needle).length - 1;
            if (n > 0) {
                hits.push(`${f.name}(${n})`);
                total += n;
            }
        }
        if (total > limit) {
            problems.push(`${needle} → 现在 ${total} 处，上限 ${limit}：${hits.join("、")}`);
        }
    }
    assert.equal(
        problems.length,
        0,
        "视图里手写通用件超上限，请改用 design/kit.ts 的 pill() / emptyState() / card()：\n" + problems.join("\n")
    );
});

test("design/kit.ts 是通用件的唯一入口，且提供了五个基础件", () => {
    const kitPath = path.resolve(process.cwd(), "src", "design", "kit.ts");
    assert.ok(fs.existsSync(kitPath), "design/kit.ts 不见了 —— 通用件的函数入口必须存在");
    const text = fs.readFileSync(kitPath, "utf8");
    for (const fn of ["export function pill", "export function badge", "export function emptyState", "export function card", "export function row"]) {
        assert.ok(text.includes(fn), `design/kit.ts 缺少 ${fn}（通用件入口被删了？）`);
    }
});
