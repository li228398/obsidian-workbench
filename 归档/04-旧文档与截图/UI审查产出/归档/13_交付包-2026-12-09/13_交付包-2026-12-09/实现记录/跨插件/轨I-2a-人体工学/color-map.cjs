/**
 * 02 颜色归位可做性测量：统计「硬编码 hex 能否直接换成同值的已有 token」
 * 用法：node color-map.cjs <styles.css> [前缀]
 */
const fs = require("fs");
const css = fs.readFileSync(process.argv[2], "utf8");
const prefix = process.argv[3] || "--hb-";
const body = css.replace(/\/\*[\s\S]*?\*\//g, "");

// 1) 收集变量定义：--name: #hex
const valueToNames = new Map();
for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*(?:!important)?\s*;/g)) {
  const name = m[1];
  const val = m[2].toLowerCase();
  if (!valueToNames.has(val)) valueToNames.set(val, []);
  valueToNames.get(val).push(name);
}

// 2) 统计所有 hex 使用（排除变量定义行本身）
let total = 0;
const usage = new Map();
for (const line of body.split("\n")) {
  if (/^\s*--[a-z0-9-]+\s*:\s*#[0-9a-fA-F]{3,8}\s*;?\s*$/.test(line)) continue;
  for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    const v = m[0].toLowerCase();
    total++;
    usage.set(v, (usage.get(v) || 0) + 1);
  }
}

let matched = 0;
const rows = [];
for (const [v, n] of [...usage.entries()].sort((a, b) => b[1] - a[1])) {
  const names = (valueToNames.get(v) || []).filter((x) => x.startsWith(prefix));
  if (names.length) matched += n;
  rows.push({ v, n, token: names[0] || "", all: names.length });
}

console.log(`hex 使用 ${total} 次 / 去重 ${usage.size} 种；其中「同值已有 ${prefix}* token」的可直接归位 ${matched} 次（${((matched / total) * 100).toFixed(1)}%）`);
console.log(`不同 hex 值：可归位 ${rows.filter((r) => r.token).length} 种 / 不可归位 ${rows.filter((r) => !r.token).length} 种`);
console.log("\n前 25 高频：");
for (const r of rows.slice(0, 25)) {
  console.log(`  ${r.v.padEnd(9)} ×${String(r.n).padStart(3)}  ${r.token || "—"}`);
}
console.log("\n不可归位但高频的前 20：");
for (const r of rows.filter((x) => !x.token).slice(0, 20)) {
  console.log(`  ${r.v.padEnd(9)} ×${String(r.n).padStart(3)}`);
}
