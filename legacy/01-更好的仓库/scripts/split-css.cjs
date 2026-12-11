/**
 * CSS 按域迁移（保序 + 可校验）
 *
 * 背景：src/styles.css 是按「改动批次」纵向追加的历史文件，同域规则散落多处。
 * 本脚本把指定域（默认 search,km）的顶层规则整块搬到 src/styles/ 下，
 * 其余规则在主文件里保持原有相对顺序不动。
 *
 * 顺序风险：迁出的块在构建期追加到产物末尾，等于整体后移。
 * 若主文件里存在「同选择器但留在原位」的规则，覆盖关系可能反转 —— 脚本会先报出来。
 *
 * 用法：
 *   node scripts/split-css.cjs            # 只报告，不写文件
 *   node scripts/split-css.cjs --apply    # 真正迁移（会先备份 src/styles.css）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC_CSS = path.join(ROOT, "src", "styles.css");
const OUT_DIR = path.join(ROOT, "src", "styles");
const ARGS = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const TARGETS = ARGS.length ? ARGS : ["search", "km"];
const APPLY = process.argv.includes("--apply");
// 文件序号基数：50/60 已给 search/km，后续批次从 70 起，保证按名排序时追加在末尾
const BASE_IDX = 70;

const css = fs.readFileSync(SRC_CSS, "utf8");

function topLevelBlocks(text) {
  const out = [];
  let depth = 0;
  let segStart = 0;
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
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        out.push({ text: text.slice(segStart, i + 1), from: segStart, to: i + 1 });
        segStart = i + 1;
      }
    }
  }
  if (segStart < text.length) out.push({ text: text.slice(segStart), from: segStart, to: text.length });
  return out;
}

const STATE_RE = /^\.(is|has|can|should)-/;

/** 块归属的域（返回 null = 留主文件） */
function domainOf(blockText) {
  const head = blockText.split("{")[0];
  const classes = [];
  const re = /\.([a-z][a-z0-9_-]*)/gi;
  let m;
  while ((m = re.exec(head)) !== null) classes.push(m[1]);
  const norm = classes
    .filter((c) => !STATE_RE.test("." + c))
    .map((c) => {
      const s = c.startsWith("vc-") ? c.slice(3) : c;
      return s.split("-")[0];
    })
    .filter((s) => s && s.length >= 2);
  if (norm.length === 0) return null;
  const hit = norm.find((s) => TARGETS.includes(s));
  return hit || null;
}

function selectorKey(blockText) {
  const head = blockText.split("{")[0].replace(/\/\*[\s\S]*?\*\//g, "");
  return head.replace(/\s+/g, " ").trim();
}

const blocks = topLevelBlocks(css);
const stay = [];
const move = [];
const staySel = new Map();

for (const b of blocks) {
  const d = domainOf(b.text);
  if (d) move.push({ ...b, domain: d });
  else {
    stay.push(b);
    const k = selectorKey(b.text);
    if (!staySel.has(k)) staySel.set(k, []);
    staySel.get(k).push(b.from);
  }
}

// 顺序风险：迁出块的选择器，主文件里是否还有同名规则（会留在原位，顺序相对反转）
const risky = [];
for (const b of move) {
  const k = selectorKey(b.text);
  if (staySel.has(k)) risky.push({ sel: k, domain: b.domain, from: b.from });
}

const per = new Map();
for (const b of move) per.set(b.domain, (per.get(b.domain) || 0) + 1);

console.log("== 迁移域 ==", TARGETS.join(", "));
console.log("顶层块:", blocks.length, "| 迁出:", move.length, "| 留下:", stay.length);
for (const [d, n] of per) console.log("  ", d, n, "块");
console.log("\n== 顺序风险（迁出后会被主文件同名规则反超）==", risky.length, "条");
risky.slice(0, 15).forEach((r) => console.log("  -", r.domain, "|", r.sel.slice(0, 70), "| 原行", r.from));

if (!APPLY) {
  console.log("\n[dry-run] 加 --apply 才会真正写文件。");
  process.exit(0);
}

// ---- 写文件 ----
// 备份名带域后缀，避免后续批次覆盖前一批的回滚点
fs.copyFileSync(SRC_CSS, `${SRC_CSS}.bak-presplit-${TARGETS.join("-")}`);

const stayText = stay.map((b) => b.text).join("");
fs.writeFileSync(SRC_CSS, stayText, "utf8");

const HEAD = (d) =>
  `/* 域：${d}（2026-12-08 从 src/styles.css 迁出，块内顺序与原文件一致）\n */\n\n`;

const groups = new Map();
for (const b of move) {
  if (!groups.has(b.domain)) groups.set(b.domain, []);
  groups.get(b.domain).push(b.text);
}
const idx = TARGETS.map((t) => BASE_IDX + TARGETS.indexOf(t) * 10);
let i = 0;
for (const [d, texts] of groups) {
  const file = path.join(OUT_DIR, `${idx[i]}-${d}.css`);
  fs.writeFileSync(file, HEAD(d) + texts.join(""), "utf8");
  console.log("written:", path.relative(ROOT, file), (fs.statSync(file).size / 1024).toFixed(1) + "KB");
  i++;
}
console.log("\n主文件剩余:", (fs.statSync(SRC_CSS).size / 1024).toFixed(0) + "KB");
