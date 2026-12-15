/** 人体工学体检：对比度 + 可点热区 + 字阶/行高。用法：node audit-ergonomics.cjs <styles.css> [--json] */
const fs = require("fs");
const file = process.argv[2];
const css = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function hex2rgb(h) {
	h = h.replace("#", "");
	if (h.length === 3) h = h.split("").map((c) => c + c).join("");
	if (h.length === 8) h = h.slice(0, 6);
	return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const lin = (c) => {
	c /= 255;
	return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => {
	const l1 = L(a), l2 = L(b);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

// ---- token ----
const tokens = new Map();
for (const m of css.matchAll(/(--hb-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
	if (!tokens.has(m[1])) tokens.set(m[1], m[2]);
}
const pick = (name) => tokens.get(name);

console.log("== 1. 文字/背景对比度（WCAG 2.1，正文 4.5:1，大字/图形 3:1）==");
const bgNames = ["--hb-color-paper", "--hb-color-paper-light", "--hb-color-paper-dark", "--hb-rococo-paper-light"];
const fgNames = [
	"--hb-color-text", "--hb-color-text-light", "--hb-color-text-muted",
	"--hb-color-primary", "--hb-color-primary-light", "--hb-color-primary-dark",
	"--hb-sienna-text", "--hb-rococo-info", "--hb-rococo-ok", "--hb-rococo-warn", "--hb-rococo-danger",
	"--hb-color-danger", "--hb-color-warning", "--hb-color-success", "--hb-color-info", "--hb-color-honey-dark",
	"--hb-apricot", "--hb-apricot-strong", "--hb-rococo-matte-gold",
];
for (const bg of bgNames) {
	const b = pick(bg);
	if (!b) continue;
	console.log(`\n背景 ${bg} ${b}`);
	for (const fg of fgNames) {
		const f = pick(fg);
		if (!f) continue;
		const r = ratio(hex2rgb(f), hex2rgb(b));
		const flag = r >= 4.5 ? "AA正文✓" : r >= 3 ? "仅大字/图形" : "不合格✗";
		console.log(`  ${fg.padEnd(28)} ${f}  ${r.toFixed(2).padStart(5)}  ${flag}`);
	}
}

// ---- 可点热区 ----
console.log("\n== 2. 可点热区（选择器含 btn/button/tab/chip/icon/input 等）==");
const declBlocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
const sizeBuckets = new Map();
let tinyCount = 0;
const tinyList = [];
for (const [, sel, body] of declBlocks) {
	if (!/(btn|button|tab|chip|pill|icon|toggle|switch|input|checkbox|close|action)/i.test(sel)) continue;
	const h = body.match(/(?:^|;)\s*(?:min-)?height\s*:\s*([0-9.]+)px/);
	const w = body.match(/(?:^|;)\s*(?:min-)?width\s*:\s*([0-9.]+)px/);
	const pad = body.match(/(?:^|;)\s*padding\s*:\s*([^;]+);/);
	if (!h && !w) continue;
	const hv = h ? parseFloat(h[1]) : null;
	const wv = w ? parseFloat(w[1]) : null;
	const eff = Math.min(hv ?? 999, wv ?? 999);
	const key = `${hv ?? "-"}x${wv ?? "-"}`;
	sizeBuckets.set(key, (sizeBuckets.get(key) || 0) + 1);
	if (eff < 32) {
		tinyCount++;
		if (tinyList.length < 14) tinyList.push(`${sel.trim().replace(/\s+/g, " ").slice(0, 62)}  → ${key}${pad ? ` pad ${pad[1].trim()}` : ""}`);
	}
}
console.log("  尺寸分布（高x宽 出现次数）：");
for (const [k, n] of [...sizeBuckets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`    ${k.padEnd(12)} ×${n}`);
console.log(`  最小边 <32px 的规则：${tinyCount} 条`);
tinyList.forEach((t) => console.log(`    · ${t}`));

// ---- 字阶与行高 ----
console.log("\n== 3. 字号与行高分布 ==");
const fs1 = new Map(), lh = new Map();
for (const [, , body] of declBlocks) {
	for (const m of body.matchAll(/(?:^|;)\s*font-size\s*:\s*([0-9.]+)px/g)) fs1.set(m[1], (fs1.get(m[1]) || 0) + 1);
	for (const m of body.matchAll(/(?:^|;)\s*line-height\s*:\s*([0-9.]+)\s*(?:;|$)/g)) lh.set(m[1], (lh.get(m[1]) || 0) + 1);
}
console.log("  font-size(px)：", [...fs1.entries()].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}×${n}`).join("  "));
console.log("  line-height(无单位)：", [...lh.entries()].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}×${n}`).join("  "));
const lhSmall = [...lh.entries()].filter(([k]) => parseFloat(k) < 1.4);
console.log("  line-height < 1.4 的档：", lhSmall.map(([k, n]) => `${k}×${n}`).join("  ") || "无");
