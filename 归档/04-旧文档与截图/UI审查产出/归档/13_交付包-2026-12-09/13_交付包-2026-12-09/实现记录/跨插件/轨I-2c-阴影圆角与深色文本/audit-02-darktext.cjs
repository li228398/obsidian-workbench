/** 02 深色主题文本色风险：找出「写了固定 hex 的 color」且「没有 .theme-dark 兜底」的规则 */
const fs = require("fs");
const css = fs.readFileSync(process.argv[2], "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const tokens = new Map();
for (const m of css.matchAll(/(--hb-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) if (!tokens.has(m[1])) tokens.set(m[1], m[2]);

const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const L = (h) => { h = h.replace("#", ""); if (h.length === 3) h = h.split("").map((c) => c + c).join(""); if (h.length === 8) h = h.slice(0, 6); return 0.2126 * lin(parseInt(h.slice(0, 2), 16)) + 0.7152 * lin(parseInt(h.slice(2, 4), 16)) + 0.0722 * lin(parseInt(h.slice(4, 6), 16)); };
const R = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const DARK_BG = "#1f2937";

// 收集选择器
const rules = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
	rules.push({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] });
}

const darkSelectors = new Set(
	rules.filter((r) => /\.theme-dark/.test(r.sel)).flatMap((r) => r.sel.split(",").map((s) => s.replace(/\.theme-dark\s*/g, "").trim()))
);

let risky = 0, covered = 0;
const samples = [];
for (const r of rules) {
	if (/\.theme-dark/.test(r.sel)) continue;
	const cm = r.body.match(/(?:^|;)\s*color\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/);
	if (!cm) continue;
	const hex = cm[1];
	const onDark = R(hex, DARK_BG);
	if (onDark >= 3) continue; // 深色底下还能看（图形级）
	const base = r.sel.split(",")[0].replace(/\s+/g, " ").trim();
	const isCovered = [...darkSelectors].some((d) => d && (d === base || base.startsWith(d) || d.startsWith(base)));
	if (isCovered) covered++;
	else { risky++; if (samples.length < 10) samples.push(`${onDark.toFixed(2)}  ${base.slice(0, 56)}  ${hex}`); }
}

console.log(`写了固定色、且在深色底（#1f2937）低于 3:1 的规则：${risky + covered} 条`);
console.log(`  已有 .theme-dark 兜底：${covered}`);
console.log(`  无兜底（真风险）：${risky}`);
samples.forEach((s) => console.log("   " + s));
