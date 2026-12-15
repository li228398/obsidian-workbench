/**
 * I-2e 03 收口：阴影两套色系统一 + 焦点环兜底
 * 用法：node patch-03-shadow-focus.cjs <styles.css> [--write]
 *
 * 现状：卡片阴影用 rgba(38,62,80)（冷灰蓝），徽章类用 rgba(79,116,144)（更亮的蓝）。
 * 同一界面里两套投影色 = 两种光源，正是 I-1 说的「03 病在层级」。
 * 做法：保留 38,62,80 这一套（用得最多），把 79,116,144 的 3 处拉进同一色相，并提为 token。
 */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

const CARD = "0 1px 2px rgba(38, 62, 80, .05), 0 8px 20px -14px rgba(38, 62, 80, .35)";
const BADGE = "inset 0 1px 0 rgba(255, 255, 255, .45), 0 6px 14px -8px rgba(79, 116, 144, .9)";
const BADGE_NEW = "inset 0 1px 0 rgba(255, 255, 255, .45), 0 6px 14px -8px rgba(38, 62, 80, .55)";

let n1 = 0, n2 = 0;
css = css.replace(new RegExp(CARD.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), () => { n1++; return "var(--hd-shadow-1)"; });
css = css.replace(new RegExp(BADGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), () => { n2++; return "var(--hd-shadow-badge)"; });

if (!css.includes("--hd-shadow-1:")) {
	const anchor = ":root {";
	const at = css.indexOf(anchor);
	if (at >= 0) {
		const insert = `:root {\n  --hd-shadow-1: ${CARD};\n  --hd-shadow-badge: ${BADGE_NEW};\n`;
		css = css.slice(0, at) + insert + css.slice(at + anchor.length);
	} else {
		css = `:root {\n  --hd-shadow-1: ${CARD};\n  --hd-shadow-badge: ${BADGE_NEW};\n}\n` + css;
	}
}

const focusBlock = `

/* ── 焦点环兜底（I-2e）：hd-* 可点件未写 :focus-visible 的，统一 2px accent + 2px offset ── */
[class^="hd-"]:is(button, [role="button"], a[href], input, select, textarea, summary):focus-visible,
[class*=" hd-"]:is(button, [role="button"], a[href], input, select, textarea, summary):focus-visible {
  outline: 2px solid var(--interactive-accent);
  outline-offset: 2px;
}
`;
if (!css.includes("焦点环兜底（I-2e）")) css = css + focusBlock;

console.log(`卡片阴影 → token ${n1} 处；徽章投影 → token ${n2} 处（色相统一到 38,62,80）`);
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
