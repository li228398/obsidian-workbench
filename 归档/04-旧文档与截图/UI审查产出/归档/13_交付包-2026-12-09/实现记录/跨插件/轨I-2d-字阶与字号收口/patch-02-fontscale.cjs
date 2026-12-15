/**
 * I-2d 02 字号收口：低于 11px 的一律抬到 11，半档（11.5/12.5/13.5/14.5）并到整数档。
 * 依据：19 号口径「辅助字号下限 11px」「禁止 9/9.5/10.5/11.5/12.5 半档」；
 *       中文 11px 以下笔画粘连，9px 在高 DPI 上尚可、在 1x 屏上糊成一片。
 */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

const MAP = { "9px": "11px", "9.5px": "11px", "10px": "11px", "10.5px": "11px", "11.5px": "12px", "12.5px": "12px", "13.5px": "14px", "14.5px": "14px" };
let hits = 0;
const log = new Map();
css = css.replace(/((?:^|[;{])\s*font-size\s*:\s*)([0-9.]+px)(\s*(?:!important)?\s*;)/g, (whole, a, num, c) => {
	if (!MAP[num]) return whole;
	hits++;
	log.set(num, MAP[num]);
	return `${a}${MAP[num]}${c}`;
});
console.log("字号收口", hits, "处：", [...log.entries()].map(([x, y]) => `${x}→${y}`).join("  "));
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
