/**
 * I-2d 03 超级大纲：em 字阶吸附 5% 网格 + 圆角并档
 * 用法：node patch-03-type-radius.cjs <styles.css> [--write]
 *
 * 字阶：03 用 em 比例制（随父级缩放，这个机制本身是对的），但比例值是随手给的——
 *   24 种 em 值里挤在 0.66~1.15 之间。吸附到 {0.7,0.75,0.8,0.85,0.9,0.95,1,1.1,1.2} +
 *   显示级 {1.4,2.4}，单处视觉差 ≤0.7px（14px 父级下），比例值降到 11 个。
 * 圆角：档位 0/2/4/6/8/10/12/16/999/50%；1→2、3→4、5→6、7→6、9→8、11/13/14→12、15/18→16。
 */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

const EM = [0.66, 0.68, 0.7, 0.72, 0.75, 0.76, 0.78, 0.8, 0.82, 0.84, 0.85, 0.86, 0.88, 0.9, 0.92, 1.05, 1.08, 1.15];
const EM_TARGET = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.1, 1.2, 1.4, 2.4];

let emHits = 0;
const emLog = new Map();
css = css.replace(/((?:^|[;{])\s*font-size\s*:\s*)([0-9.]+)em(\s*;)/g, (whole, a, num, c) => {
	const v = parseFloat(num);
	if (!EM.includes(v)) return whole;
	let best = EM_TARGET[0];
	for (const t of EM_TARGET) if (Math.abs(t - v) < Math.abs(best - v)) best = t;
	if (best === v) return whole;
	emHits++;
	emLog.set(`${v}em`, `${best}em`);
	return `${a}${best}em${c}`;
});

const R_MAP = { "1px": "2px", "3px": "4px", "5px": "6px", "7px": "6px", "9px": "8px", "11px": "12px", "13px": "12px", "14px": "12px", "15px": "16px", "18px": "16px" };
let rHits = 0;
const rLog = new Map();
css = css.replace(/((?:^|[;{])\s*border-radius\s*:\s*)([^;{}]+?)(\s*;)/g, (whole, a, value, c) => {
	const corners = value.trim().split(/\s+/);
	let hit = false;
	const next = corners.map((x) => {
		if (R_MAP[x]) { hit = true; rLog.set(x, R_MAP[x]); return R_MAP[x]; }
		return x;
	});
	if (!hit) return whole;
	rHits++;
	return `${a}${next.join(" ")}${c}`;
});

console.log("em 吸附", emHits, "处：", [...emLog.entries()].map(([x, y]) => `${x}→${y}`).join("  "));
console.log("圆角并档", rHits, "处：", [...rLog.entries()].map(([x, y]) => `${x}→${y}`).join("  "));
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
