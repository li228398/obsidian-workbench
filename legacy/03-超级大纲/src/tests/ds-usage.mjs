/**
 * 设计系统 · 使用方清单（关联检查用）
 *
 * 为什么要有这个脚本：改一个共用组件（比如 .hd-card 的圆角）时，人工记不全
 * 有多少视图在用它。这里把「组件 → 使用它的源文件」列出来，改动共享组件后
 * 按清单逐屏回归，避免「改好字数统计、压坏看板」。
 *
 * 用法：
 *   node src/tests/ds-usage.mjs              # 打印
 *   node src/tests/ds-usage.mjs --md out.md  # 写成 markdown 表
 *
 * 只扫 src/*.ts 的字符串字面量里出现的 class 名。CSS 里的定义不在统计内。
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..");
const srcDir = path.join(root, "src");

/** 组件 → 该组件的可识别 class 片段（任一命中即算使用） */
const COMPONENTS = {
    "按钮 · 卡头(.hd-hbtn)": ["hd-hbtn"],
    "按钮 · 固定图标(.hd-ghost)": ["hd-ghost"],
    "按钮 · v1 四变体(.ds-btn)": ["ds-btn"],
    "胶囊(.hd-pill / .ds-pill)": ["hd-pill", "ds-pill"],
    "卡片(.hd-card)": ["hd-card"],
    "卡片 · v1 皮肤(.ds-card)": ["ds-card"],
    "分段切换(.ds-seg)": ["ds-seg"],
    "列表 · 树(--tree)": ["hd-row", "word-count-item"],
    "列表 · 组卡(--group)": ["hd-bke-group"],
    "头卡构建器(buildHeaderCard)": ["buildHeaderCard"],
    "安全区(--hd-safe-bottom)": ["hd-safe-bottom", "installHdSafeArea"],
};

const files = fs
    .readdirSync(srcDir)
    .filter((f) => f.endsWith(".ts") && !f.startsWith("_"))
    .map((f) => ({ name: f, text: fs.readFileSync(path.join(srcDir, f), "utf8") }));

const rows = [];
for (const [label, keys] of Object.entries(COMPONENTS)) {
    const hits = [];
    for (const f of files) {
        const n = keys.reduce((acc, k) => acc + (f.text.split(k).length - 1), 0);
        if (n > 0) hits.push(`${f.name}(${n})`);
    }
    rows.push({ label, hits });
}

const mdArgIdx = process.argv.indexOf("--md");
if (mdArgIdx > 0 && process.argv[mdArgIdx + 1]) {
    const out = path.resolve(process.argv[mdArgIdx + 1]);
    const lines = [
        "# 设计系统 · 使用方清单",
        "",
        `> 由 \`scripts/ds-usage.mjs\` 生成于 ${new Date().toISOString().slice(0, 10)}。`,
        "> 改共用组件前先看这张表；改完按「使用方」逐屏回归。",
        "",
        "| 组件 | 使用方（命中次数） |",
        "| --- | --- |",
    ];
    for (const r of rows) {
        lines.push(`| ${r.label} | ${r.hits.length ? r.hits.join("、") : "—"} |`);
    }
    fs.writeFileSync(out, lines.join("\n") + "\n", "utf8");
    console.log(`written: ${out}`);
} else {
    for (const r of rows) {
        console.log(`\n${r.label}`);
        console.log(r.hits.length ? "  " + r.hits.join(", ") : "  (none)");
    }
}
