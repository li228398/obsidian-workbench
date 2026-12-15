/** I-2a 热区：把低于 WCAG 2.2 SC 2.5.8（24×24 CSS px）的三处真实可点元素补到 24。视觉改动仅 2–4px。 */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

/** 取某个选择器第一处规则体（花括号配平） */
function ruleBody(css, sel) {
	const at = css.indexOf(`${sel} {`);
	if (at < 0) return null;
	const open = css.indexOf("{", at);
	let depth = 0;
	for (let i = open; i < css.length; i++) {
		if (css[i] === "{") depth++;
		else if (css[i] === "}") {
			depth--;
			if (depth === 0) return { start: open + 1, end: i, body: css.slice(open + 1, i) };
		}
	}
	return null;
}

const edits = [
	// 灯塔「说明」20×20 → 24×24（原来只有 20，比 AA 线低 4px）
	{ sel: ".hb-lighthouse-explainBtn", from: ["width: 20px;", "height: 20px;"], to: ["width: 24px;", "height: 24px;"] },
	// 星图侧栏关闭 22×22 → 24×24
	{ sel: ".hb-starmap-side-close", from: ["width: 22px;", "height: 22px;"], to: ["width: 24px;", "height: 24px;"] },
	// 星图时间线胶囊高 20 → 24（宽度本就 26，够 24）
	{ sel: ".hb-starmap-tl-btn", from: ["height: 20px;"], to: ["height: 24px;"] },
];

let changed = 0;
for (const e of edits) {
	const r = ruleBody(css, e.sel);
	if (!r) { console.log("MISS", e.sel); continue; }
	let body = r.body;
	let hit = 0;
	e.from.forEach((f, i) => {
		if (body.includes(f)) { body = body.replace(f, e.to[i]); hit++; }
	});
	if (!hit) { console.log("NO-OP", e.sel); continue; }
	css = css.slice(0, r.start) + body + css.slice(r.end);
	changed++;
	console.log("PATCH", e.sel, JSON.stringify(e.from), "->", JSON.stringify(e.to));
}
console.log("changed rules:", changed);
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
