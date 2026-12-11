/**
 * 死样式 / 强调滥用体检（只读）
 *
 * 1) 疑似死类：CSS 里定义了、但 src 下所有 .ts 源码里从未出现过的类名
 *    （已排除 Obsidian 原生类与状态类，仍可能有个别动态拼接，需人工过一眼）
 * 2) !important 分布：按域统计，找出靠强调硬压的地方
 * 3) 同名选择器重复定义：同一选择器在多处出现（潜在覆盖混乱）
 *
 * 用法：node scripts/css-deadcode.cjs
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

const tsFiles = walk(path.join(ROOT, "src"), []);
const tsText = tsFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

// Obsidian 原生 / 状态 / 主题类：不参与死样式判定
const NATIVE = /^(is|has|can|theme|markdown|cm|nav|workspace|mod|view|markdown|callout|internal|external|tag|search|status|menu|prompt|modal|suggestion|popover|tooltip|dropdown|checkbox|slider|setting|empty|clickable|tree|document|side|titlebar|statusbar)-/;

const clsCount = new Map();
const impByDomain = new Map();
const selCount = new Map();

for (const f of CSS_FILES) {
  const text = fs.readFileSync(f, "utf8");
  const re = /\.([a-z][a-z0-9_-]{2,})/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const c = m[1];
    clsCount.set(c, (clsCount.get(c) || 0) + 1);
  }
  // !important 归域
  const impRe = /!important/g;
  let k;
  while ((k = impRe.exec(text)) !== null) {
    // 往前找最近的选择器
    const before = text.slice(Math.max(0, k.index - 400), k.index);
    const sel = before.split("}").pop().split("{")[0] || "";
    const dom = (sel.match(/\.vc-([a-z0-9]+)/) || [, "base"])[1];
    impByDomain.set(dom, (impByDomain.get(dom) || 0) + 1);
  }
  // 同名选择器
  const headRe = /(^|\})\s*([^{}@\/]+)\{/g;
  let h;
  while ((h = headRe.exec(text)) !== null) {
    const sel = h[2].replace(/\s+/g, " ").trim();
    if (sel && !sel.includes(":")) selCount.set(sel, (selCount.get(sel) || 0) + 1);
  }
}

const dead = [];
for (const [c, n] of clsCount) {
  if (NATIVE.test(c)) continue;
  if (tsText.includes(c)) continue;
  dead.push({ c, n });
}
dead.sort((a, b) => b.n - a.n);

console.log("TS 文件:", tsFiles.length, "| CSS 中不同类名:", clsCount.size);
console.log("疑似死类:", dead.length);
dead.slice(0, 40).forEach((d) => console.log("  -", d.c, "(" + d.n + " 次)"));

console.log("\n== !important 按域 ==");
[...impByDomain.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 12)
  .forEach(([d, n]) => console.log(String(n).padStart(5), d));

console.log("\n== 同名选择器重复定义 ==");
const dupSel = [...selCount.entries()].filter(([, n]) => n > 2).sort((a, b) => b[1] - a[1]);
console.log("重复 >2 次的选择器:", dupSel.length);
dupSel.slice(0, 12).forEach(([s, n]) => console.log("  ", n, "次 |", s.slice(0, 70)));
