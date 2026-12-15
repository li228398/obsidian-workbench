/**
 * I-2c 01 仓库变动插件：圆角 token 化 + 阴影并档
 * 用法：node patch-01-radius-shadow.cjs <styles.css> [--write]
 *
 * 圆角：裸 px → 既有 --vc-radius-* token（值相同则等价）
 *   4→xs  6→md  8→radius  10→lg  999→pill  9→radius(8)  1→0（1px 在 1x 屏等于直角）
 *
 * 阴影：只并「纯黑单层投影」，按模糊半径分三档：
 *   blur ≤ 4  → --vc-shadow-1（静止）
 *   blur ≤ 12 → --vc-shadow-2（浮起，复用已有 --vc-shadow-hover 同值主张）
 *   blur > 12 → --vc-shadow-3（弹层）
 *   带 inset / 多段组合 / 彩色光晕 / color-mix 一律不动——那些是功能环与语义光，不是高度。
 */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

const RADIUS = { "4px": "var(--vc-radius-xs)", "6px": "var(--vc-radius-md)", "8px": "var(--vc-radius)", "10px": "var(--vc-radius-lg)", "999px": "var(--vc-radius-pill)" };
const RADIUS_NUM = { "9px": "var(--vc-radius)", "1px": "0" };

let radiusHits = 0;
const radiusLog = new Map();
css = css.replace(/(^|[;{])(\s*)(border-radius)([ \t]*:[ \t]*)([^;{}]+)(;)/g, (whole, lead, gap, prop, colon, value, semi) => {
	const imp = /!important\s*$/.test(value) ? " !important" : "";
	const raw = value.replace(/!important\s*$/, "").trim();
	const corners = raw.split(/\s+/);
	let hit = false;
	const next = corners.map((c) => {
		let out = c;
		if (RADIUS[c]) out = RADIUS[c];
		else if (RADIUS_NUM[c]) out = RADIUS_NUM[c];
		if (out !== c) { hit = true; radiusLog.set(c, out); radiusHits++; }
		return out;
	});
	return hit ? `${lead}${gap}${prop}${colon}${next.join(" ")}${imp}${semi}` : whole;
});

// 纯黑单层投影：形如 "0 1px 3px rgba(0, 0, 0, 0.12)" 或 "0 6px 22px rgba(0,0,0,.3)"
const SHADOW_RE = /^(?:0 )?0 (-?[0-9]+)px ([0-9]+)px rgba\(0,\s*0,\s*0,\s*[0-9.]+\)$/;
const BUCKET = (y) => (y <= 1 ? "var(--vc-shadow-1)" : y <= 4 ? "var(--vc-shadow-2)" : "var(--vc-shadow-3)");

let shadowHits = 0;
const shadowLog = new Map();
css = css.replace(/(^|[;{])(\s*)(box-shadow)([ \t]*:[ \t]*)([^;{}]+)(;)/g, (whole, lead, gap, prop, colon, value, semi) => {
	const imp = /!important\s*$/.test(value) ? " !important" : "";
	const raw = value.replace(/!important\s*$/, "").trim();
	if (raw === "none" || raw.startsWith("var(") || raw.includes("inset")) return whole;
	const m = raw.match(SHADOW_RE);
	if (!m) return whole;
	const y = parseInt(m[1], 10);
	const token = BUCKET(y);
	shadowHits++;
	shadowLog.set(raw, token);
	return `${lead}${gap}${prop}${colon}${token}${imp}${semi}`;
});

// 补三个 token（放在 --vc-radius-pill 之后）
if (!css.includes("--vc-shadow-1:")) {
	css = css.replace(
		/(--vc-radius-pill\s*:\s*999px\s*;)/,
		`$1\n  --vc-shadow-1: 0 1px 3px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04);\n  --vc-shadow-2: 0 4px 14px -4px rgba(0, 0, 0, 0.22);\n  --vc-shadow-3: 0 10px 28px rgba(0, 0, 0, 0.18), 0 2px 8px rgba(0, 0, 0, 0.08);`
	);
}

console.log("圆角替换", radiusHits, "处：", [...radiusLog.entries()].map(([a, b]) => `${a}→${b}`).join("  "));
console.log("阴影并档", shadowHits, "处，共", shadowLog.size, "种写法：");
for (const [v, t] of [...shadowLog.entries()].sort((a, b) => b[1].localeCompare(a[1])).slice(0, 30)) console.log(`  ${t.padEnd(20)} ← ${v}`);
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
