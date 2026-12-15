/** 修正版：颜色归位，保留原有冒号后的空格（避免整篇空白噪音） */
const fs = require("fs");
const file = process.argv[2];
const write = process.argv.includes("--write");
let css = fs.readFileSync(file, "utf8");

const valueToTokens = new Map();
for (const m of css.matchAll(/(--hb-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
	const name = m[1];
	if (/^--hb-(chart|signal|grade)-/.test(name)) continue;
	if (!/^--hb-/.test(name)) continue;
	const val = m[2].toLowerCase();
	if (!valueToTokens.has(val)) valueToTokens.set(val, []);
	valueToTokens.get(val).push(name);
}
for (const [, names] of valueToTokens) {
	names.sort((a, b) => (a.includes("color") ? 0 : 1) * 10 + a.length - ((b.includes("color") ? 0 : 1) * 10 + b.length));
}

let replaced = 0;
const byToken = new Map();
const re = /(^|[;{])(\s*)([-a-z][-a-z0-9]*)([ \t]*:[ \t]*)([^;{}]+);/gm;
css = css.replace(re, (whole, lead, gap, prop, colon, value) => {
	if (prop.startsWith("--")) return whole;
	let hit = false;
	const next = value.replace(/#[0-9a-fA-F]{3,8}\b/g, (hex) => {
		const names = valueToTokens.get(hex.toLowerCase());
		if (!names || !names.length) return hex;
		hit = true;
		replaced++;
		byToken.set(names[0], (byToken.get(names[0]) || 0) + 1);
		return `var(${names[0]})`;
	});
	return hit ? `${lead}${prop}${colon}${next};` : whole;
});

console.log(`替换 ${replaced} 处 / ${byToken.size} 个 token`);
for (const [t, n] of [...byToken.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${t} ×${n}`);
if (write) { fs.writeFileSync(file, css, "utf8"); console.log("WRITTEN", fs.statSync(file).size); }
