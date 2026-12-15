/** 生成 02 深色主题文本色兜底块：保持色相，提亮到对比 ≥4.5（#1f2937 背景） */
const fs = require("fs");
const css = fs.readFileSync(process.argv[2], "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const DARK = "#1f2937";

const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const L = (h) => { h = h.replace("#", ""); if (h.length === 3) h = h.split("").map((c) => c + c).join(""); return 0.2126 * lin(parseInt(h.slice(0, 2), 16)) + 0.7152 * lin(parseInt(h.slice(2, 4), 16)) + 0.0722 * lin(parseInt(h.slice(4, 6), 16)); };
const R = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

function hexToHsl(hex) {
	hex = hex.replace("#", "");
	if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
	const r = parseInt(hex.slice(0, 2), 16) / 255, g = parseInt(hex.slice(2, 4), 16) / 255, b = parseInt(hex.slice(4, 6), 16) / 255;
	const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
	let h = 0;
	if (d) {
		if (max === r) h = ((g - b) / d) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
	}
	h = Math.round(h * 60); if (h < 0) h += 360;
	const l = (max + min) / 2;
	const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
	return [h, s, l];
}
function hslToHex(h, s, l) {
	const c = (1 - Math.abs(2 * l - 1)) * s;
	const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
	const m = l - c / 2;
	let rgb;
	if (h < 60) rgb = [c, x, 0]; else if (h < 120) rgb = [x, c, 0]; else if (h < 180) rgb = [0, c, x];
	else if (h < 240) rgb = [0, x, c]; else if (h < 300) rgb = [x, 0, c]; else rgb = [c, 0, x];
	return "#" + rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}
function liftFor(hex, target) {
	const [h, s, l0] = hexToHsl(hex);
	// 深色下同时略降饱和，避免荧光感
	for (let l = l0; l <= 0.95; l += 0.01) {
		const cand = hslToHex(h, Math.max(0.2, s * 0.9), l);
		if (R(cand, DARK) >= target) return cand;
	}
	return "#e5e7eb";
}

const rules = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) rules.push({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] });
const dark = new Set(rules.filter((r) => /\.theme-dark/.test(r.sel)).flatMap((r) => r.sel.split(",").map((s) => s.replace(/\.theme-dark\s*/g, "").trim())));

const out = [];
for (const r of rules) {
	if (/\.theme-dark/.test(r.sel)) continue;
	const cm = r.body.match(/(?:^|;)\s*color\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/);
	if (!cm) continue;
	const hex = cm[1];
	if (R(hex, DARK) >= 3) continue;
	const base = r.sel.split(",")[0].replace(/\s+/g, " ").trim();
	if ([...dark].some((d) => d && (d === base || base.startsWith(d) || d.startsWith(base)))) continue;
	const isIcon = /\bsvg\b/.test(base);
	const target = isIcon ? 3 : 4.5;
	out.push({ base, from: hex, to: liftFor(hex, target), target });
}

console.log("生成 " + out.length + " 条");
out.forEach((o) => console.log(`${o.base}  ${o.from} → ${o.to}  (≥${o.target})`));
if (process.argv.includes("--write")) {
	const block = [
		"",
		"/* ── 深色主题可读性兜底（I-2c）────────────────────────────",
		"   下列规则把文本色写死成 hex，在深色底（#1f2937）上对比不足：",
		"   正文最低 1.56:1、图标最低 2.02:1，属缺陷而非审美。",
		"   这里只追加 .theme-dark 覆盖：保持原色相、略降饱和、提亮到 AA（正文 4.5 / 图标 3.0）。",
		"   浅色主题一个字未改。 */",
		...out.map((o) => `.theme-dark ${o.base} { color: ${o.to}; }`),
		"",
	].join("\n");
	fs.appendFileSync(process.argv[2], block, "utf8");
	console.log("APPENDED", block.length, "chars");
}
