#!/usr/bin/env node
/**
 * css-hex-tokenize.cjs · 高频裸色并入令牌（2026-12-08）
 *
 * 只处理「同一色值被重复书写」的高频色（≥5 次），低频独特色保留：
 * 把 1 次性的渐变/图标色也令牌化，只会让令牌表膨胀，维护成本大于收益。
 *
 * 用法：
 *   node scripts/css-hex-tokenize.cjs            # dry-run
 *   node scripts/css-hex-tokenize.cjs --apply    # 落盘
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const TARGET = [
    path.join(ROOT, "src", "styles.css"),
    ...fs
        .readdirSync(path.join(ROOT, "src", "styles"))
        .filter((f) => f.endsWith(".css") && !f.includes(".bak"))
        .map((f) => path.join(ROOT, "src", "styles", f)),
];

// hex → 令牌
const MAP = {
    "#6a8f5a": "--ds-color-moss-alt",
    "#e0a93b": "--ds-color-amber",
    "#e5534b": "--ds-color-danger",
    "#b4543c": "--ds-color-brown",
    "#b07d56": "--ds-color-tan",
    "#ffffff": "--ds-color-white",
    "#fff": "--ds-color-white",
    "#000000": "--ds-color-black",
    "#000": "--ds-color-black",
};

const apply = process.argv.includes("--apply");
let total = 0;
const per = {};

for (const file of TARGET) {
    if (file.endsWith("00-ds.css")) continue; // 令牌定义处不动
    let src = fs.readFileSync(file, "utf8");
    const before = src;
    for (const [hex, token] of Object.entries(MAP)) {
        // 只替换独立的 hex（排除 #fff 命中 #ffffff 的情况：按长度优先，用 \b 兜住）
        const re = new RegExp(hex.replace("#", "#") + "\\b", "gi");
        src = src.replace(re, (m) => {
            total++;
            per[hex] = (per[hex] || 0) + 1;
            return `var(${token})`;
        });
    }
    if (src !== before && apply) fs.writeFileSync(file, src, "utf8");
    if (src !== before) console.log(`  ${path.relative(ROOT, file)}`);
}

console.log(`共替换 ${total} 处${apply ? "，已落盘" : "（dry-run）"}`);
for (const [k, v] of Object.entries(per)) console.log(`  ${k} → ${MAP[k]}  ×${v}`);
