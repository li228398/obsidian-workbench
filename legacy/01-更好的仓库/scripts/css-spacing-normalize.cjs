#!/usr/bin/env node
/**
 * css-spacing-normalize.cjs · 间距归位（2026-12-08）
 *
 * 只处理 margin / gap —— **不碰 padding**。
 * 原因：padding 决定触摸区与文字起始位置，改一处全站位移，必须逐视图实机回归；
 * margin / gap 只影响块与块之间的距离，1px 级归位风险可控。
 *
 * 映射：3→4、5→4、7→8、9→8（就近落到 4/8 档）
 * 方向分组（重要）：
 *   shrink = 5→4、9→8（-1px，收紧，安全，可全量）
 *   expand = 3→4、7→8（+1px，控件变大，390 窄栏可能撑破，必须逐视图回归）
 *   默认只做 shrink；要碰 expand 需显式 --dir=expand 或 --dir=all
 * 带 `ds-allow-odd` 注释的行跳过（既有值豁免，见 24 号 20.2）
 *
 * 用法：
 *   node scripts/css-spacing-normalize.cjs                     # dry-run（shrink）
 *   node scripts/css-spacing-normalize.cjs --dir=all           # dry-run（全部）
 *   node scripts/css-spacing-normalize.cjs --apply             # 落盘（shrink）
 *   node scripts/css-spacing-normalize.cjs --apply --dir=expand --props=padding
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILES = [
    path.join(ROOT, "src", "styles.css"),
    ...fs
        .readdirSync(path.join(ROOT, "src", "styles"))
        .filter((f) => f.endsWith(".css") && !f.includes(".bak"))
        .map((f) => path.join(ROOT, "src", "styles", f)),
];

const SHRINK = { "5px": "4px", "9px": "8px" };
const EXPAND = { "3px": "4px", "7px": "8px" };

/** 参数 */
const argOf = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").split("=")[1];
const apply = process.argv.includes("--apply");
const dir = argOf("dir") || "shrink"; // shrink | expand | all
const props = (argOf("props") || "margin,gap").split(","); // 默认不动 padding
const MAP = dir === "shrink" ? SHRINK : dir === "expand" ? EXPAND : { ...SHRINK, ...EXPAND };

const PROP = new RegExp(
    `^(\\s*)(${props.map((p) => `${p}(?:-(?:top|right|bottom|left))?`).join("|")})(\\s*:\\s*)([^;]+)(;.*)$`
);

let changed = 0;
const detail = [];

for (const file of FILES) {
    const raw = fs.readFileSync(file, "utf8");
    const lines = raw.split(/\r?\n/);
    let touched = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes("ds-allow-odd")) continue;
        const m = line.match(PROP);
        if (!m) continue;
        const before = m[4];
        const after = before.replace(/\b(3|5|7|9)px\b/g, (v) => MAP[v] || v);
        if (after === before) continue;
        lines[i] = m[1] + m[2] + m[3] + after + m[5];
        touched = true;
        changed++;
        detail.push(`${path.relative(ROOT, file)}:${i + 1}  ${before.trim()}  →  ${after.trim()}`);
    }

    if (touched && apply) fs.writeFileSync(file, lines.join("\n"), "utf8");
}

console.log(`命中 ${changed} 处 margin/gap（padding 未动）${apply ? "，已落盘" : "（dry-run）"}`);
for (const d of detail.slice(0, 40)) console.log("  " + d);
if (detail.length > 40) console.log(`  … 其余 ${detail.length - 40} 处`);
