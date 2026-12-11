/**
 * D 档（安全子集）：去掉「结构性属性」上的多余 !important
 *
 * 只处理同时满足以下条件的声明：
 *   1. 选择器属于指定域（默认 .vc-bs）
 *   2. 选择器不含原生交互元素（button/input/a/select/textarea）—— 这类确实会被主题覆盖
 *   3. 属性属于「布局内部属性」白名单（gap/padding/border-radius/font-size/...）
 *      —— 主题一般只覆盖 color/background/border，不会动这些
 * color / background / display / border 一律不动（那些是真的在跟主题打架）。
 *
 * 用法：
 *   node scripts/css-important-trim.cjs            # 只报告
 *   node scripts/css-important-trim.cjs --apply    # 写回（先备份 .bak-imp）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILE = path.join(ROOT, "src", "styles.css");
const APPLY = process.argv.includes("--apply");
const DOMAIN = ".vc-bs";
const SAFE_PROPS = new Set([
  "gap", "row-gap", "column-gap", "padding", "padding-top", "padding-bottom", "padding-left", "padding-right",
  "margin", "margin-top", "margin-bottom", "margin-left", "margin-right",
  "border-radius", "font-size", "font-weight", "line-height", "letter-spacing",
  "text-align", "flex", "flex-direction", "align-items", "justify-content", "box-shadow",
  "overflow", "white-space", "text-overflow",
]);
// 故意不处理 width / height / min-max / aspect-ratio：这几条被主题压会影响布局塌陷，代价太大，留着
const NATIVE_ELEM = /(^|[\s>+~,])(button|input|a|select|textarea)\b/i;

let css = fs.readFileSync(FILE, "utf8");
const re = /([^{}]+)\{([^{}]*)\}/g;
let changed = 0;
const touched = new Map();

const out = css.replace(re, (whole, head, body) => {
  const sel = head.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
  if (!sel.includes(DOMAIN)) return whole;
  if (NATIVE_ELEM.test(sel)) return whole;
  if (!body.includes("!important")) return whole;
  const newBody = body.replace(/([-\w]+)\s*:\s*([^;{}]*?)\s*!important/g, (m, prop) => {
    const p = prop.toLowerCase();
    if (!SAFE_PROPS.has(p)) return m;
    changed++;
    touched.set(sel, (touched.get(sel) || 0) + 1);
    return m.replace(/\s*!important/, "");
  });
  if (newBody === body) return whole;
  return head + "{" + newBody + "}";
});

console.log("可去 !important:", changed, "条 | 涉及选择器:", touched.size);
[...touched.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([s, n]) => console.log("  ", n, "|", s.slice(0, 64)));

if (APPLY && changed > 0) {
  fs.copyFileSync(FILE, FILE + ".bak-imp");
  fs.writeFileSync(FILE, out, "utf8");
  console.log("written:", path.relative(ROOT, FILE));
} else if (!APPLY) {
  console.log("\n[dry-run] 加 --apply 才会写文件。");
}
