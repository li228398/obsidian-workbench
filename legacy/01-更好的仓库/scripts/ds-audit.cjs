/**
 * 设计系统体检：通用件有没有人用、颜色/字号/间距/控件是否收敛
 * 用法：node scripts/ds-audit.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CSS_FILES = [
  path.join(ROOT, "src", "styles.css"),
  ...fs
    .readdirSync(path.join(ROOT, "src", "styles"))
    .filter((f) => f.endsWith(".css"))
    .map((f) => path.join(ROOT, "src", "styles", f)),
];

function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === "__tests__") continue;
      walk(p, acc);
    } else if (e.name.endsWith(".ts")) acc.push(p);
  }
  return acc;
}

const tsText = walk(path.join(ROOT, "src"), [])
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");
const cssText = CSS_FILES.map((f) => fs.readFileSync(f, "utf8")).join("\n");

const count = (re, text) => (text.match(re) || []).length;

// 1) 通用件 ds-*
const dsDefs = [...new Set((cssText.match(/\.ds-[a-z0-9-]+/g) || []))].sort();
const dsRows = dsDefs.map((cls) => {
  const key = cls.slice(1); // ds-group__head
  const used = count(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), tsText);
  const defs = count(new RegExp("\\." + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), cssText);
  return { key, used, defs };
});

// 2) 控件族
const btn = [...new Set((cssText.match(/\.(vc|ds)-[a-z0-9-]*btn[a-z0-9-]*/g) || []))];
const card = [...new Set((cssText.match(/\.(vc|ds)-[a-z0-9-]*card[a-z0-9-]*/g) || []))];
const input = [...new Set((cssText.match(/\.(vc|ds)-[a-z0-9-]*(input|field|search-box|kwinput)[a-z0-9-]*/g) || []))];

// 3) 字号
const fsVals = {};
for (const m of cssText.matchAll(/font-size:\s*([^;}]+)/g)) {
  const v = m[1].replace(/\s*!important/, "").trim();
  fsVals[v] = (fsVals[v] || 0) + 1;
}
const fsSorted = Object.entries(fsVals).sort((a, b) => b[1] - a[1]);
const fsVar = fsSorted.filter(([v]) => v.startsWith("var(")).reduce((s, [, n]) => s + n, 0);
const fsRaw = fsSorted.filter(([v]) => !v.startsWith("var("));

// 4) 间距
const spaceVals = {};
for (const m of cssText.matchAll(/(?:^|[;{]|\s)(padding|margin|gap|row-gap|column-gap)\s*:\s*([^;}]+)/g)) {
  for (const token of m[2].replace(/!important/g, "").trim().split(/\s+/)) {
    if (!/^-?\d/.test(token)) continue;
    spaceVals[token] = (spaceVals[token] || 0) + 1;
  }
}
const spaceSorted = Object.entries(spaceVals).sort((a, b) => b[1] - a[1]);

// 5) 颜色
const hex = count(/#[0-9a-fA-F]{3,8}\b/g, cssText);
const rgb = count(/rgba?\(/g, cssText);
const varRef = count(/var\(--/g, cssText);
const mixRef = count(/color-mix\(/g, cssText);
const hexSet = new Set((cssText.match(/#[0-9a-fA-F]{3,8}\b/g) || []).map((h) => h.toLowerCase()));

console.log("=== 1. 通用件 ds-* ===");
for (const r of dsRows) console.log(`${r.key.padEnd(26)} 定义 ${String(r.defs).padStart(3)} 处 | TS 引用 ${String(r.used).padStart(4)} 次`);

console.log("\n=== 2. 控件族数量 ===");
console.log("按钮类:", btn.length, "| 卡片类:", card.length, "| 输入类:", input.length);

console.log("\n=== 3. 字号 ===  var() 引用", fsVar, "| 裸值写法", fsRaw.length, "种");
fsRaw.slice(0, 14).forEach(([v, n]) => console.log("  ", String(n).padStart(4), v));

console.log("\n=== 4. 间距裸值 top14 ===");
spaceSorted.slice(0, 14).forEach(([v, n]) => console.log("  ", String(n).padStart(4), v));

console.log("\n=== 5. 颜色 ===");
console.log("hard hex:", hex, "（不同值", hexSet.size, "）| rgba():", rgb);
console.log("var(--) 引用:", varRef, "| color-mix():", mixRef);
