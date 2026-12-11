/**
 * CSS 域拆分 · 可行性体检（只读，不改任何文件）
 *
 * 用途：src/styles.css 是纵向追加的历史补丁文件，同一域散落在几十个行区间。
 * 本脚本按「顶层规则」解析整份 CSS，给每条规则判定归属域，输出：
 *   - 顶层规则总数 / 可单域归属 / 混域（一条规则里出现多个域）/ 无域（全局）
 *   - 各域规则数排行
 *   - 混域样例（拆分时必须人工决定放哪）
 * 只有「混域比例足够低」，按域物理拆分才安全；否则需要重排而非搬迁。
 *
 * 用法：node scripts/split-css-dryrun.cjs
 */
const fs = require("fs");
const path = require("path");

const SRC = path.resolve(__dirname, "..", "src", "styles.css");
const css = fs.readFileSync(SRC, "utf8");

/** 按大括号深度切出顶层块（含选择器头部）：返回 [{ text, start }] */
function topLevelBlocks(text) {
  const out = [];
  let depth = 0;
  let segStart = 0; // 上一块结束后的位置 = 本块选择器头部的起点
  let inComment = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (!inComment && c === "/" && n === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (inComment) {
      if (c === "*" && n === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (c === "{") {
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        out.push({ text: text.slice(segStart, i + 1), start: segStart });
        segStart = i + 1;
      }
    }
  }
  return out;
}

/**
 * 从规则里抓出所有类名，再归一化为「前缀域」。
 * 绝大多数选择器并不以 .vc- 开头（body .vc-xx、.workspace .vc-xx、.fl-row 等），
 * 只认 .vc- 会得出「97% 无域」的假结论，故先抓全部 .class，再取首段。
 *   .vc-obd-item → obd     .fl-row → fl     .tag-pane → tag
 */
function domainsOf(block) {
  const set = new Set();
  const re = /\.([a-z][a-z0-9_-]*)/g;
  let m;
  while ((m = re.exec(block)) !== null) {
    let name = m[1];
    if (name.startsWith("vc-")) name = name.slice(3);
    const seg = name.split("-")[0];
    if (seg.length >= 2) set.add(seg);
  }
  return set;
}

const blocks = topLevelBlocks(css);
const counts = new Map();
let single = 0;
let mixed = 0;
let global = 0;
const mixedSamples = [];

for (const b of blocks) {
  const ds = domainsOf(b.text);
  if (ds.size === 0) {
    global++;
    continue;
  }
  if (ds.size === 1) single++;
  else {
    mixed++;
    if (mixedSamples.length < 12) {
      const head = b.text.slice(0, 96).replace(/\s+/g, " ").trim();
      mixedSamples.push(`[${[...ds].join(",")}] ${head}`);
    }
  }
  for (const d of ds) counts.set(d, (counts.get(d) || 0) + 1);
}

const total = blocks.length;
const pct = (x) => ((x / total) * 100).toFixed(1) + "%";

console.log("== 顶层规则总数 ==", total);
console.log("单域规则:", single, pct(single));
console.log("混域规则:", mixed, pct(mixed));
console.log("无域(全局):", global, pct(global));
console.log("\n== 域排行(前 20) ==");
[...counts.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20)
  .forEach(([d, n]) => console.log(String(n).padStart(5), d));

console.log("\n== 混域样例 ==");
mixedSamples.forEach((s) => console.log(" -", s));

console.log("\n== 结论 ==");
console.log(
  mixed / total > 0.15
    ? "混域占比偏高：按域直接剪切会改变层叠顺序，需先重排后拆分（或按块分批，逐批视觉回归）。"
    : "混域占比可控：可按域物理拆分，保持文件内原顺序，构建期追加内联。"
);
