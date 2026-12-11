/**
 * 样式冲突探查：某个选择器片段在全部 CSS 里被写过几次、谁最后生效
 * 用法：node scripts/css-probe.cjs "vc-obd-scroll"
 *
 * 输出按「加载顺序 + 特异性」排序，标出最终赢家。
 * 注意：这里只算特异性，不算 !important（!important 一律压过普通声明，单独标注）。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILES = [
  path.join(ROOT, "src", "styles.css"),
  ...fs.readdirSync(path.join(ROOT, "src", "styles"))
    .filter((f) => f.endsWith(".css"))
    .sort()
    .map((f) => path.join(ROOT, "src", "styles", f)),
];

const needle = process.argv[2];
if (!needle) {
  console.log("用法: node scripts/css-probe.cjs <选择器片段>");
  process.exit(1);
}

const PROPS = /^(padding|margin|width|max-width|min-width|display|flex|gap|border|border-radius|height)/;

function specificity(sel) {
  const ids = (sel.match(/#[\w-]+/g) || []).length;
  const cls = (sel.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) || []).length;
  const tag = (sel.match(/(^|[\s>+~,])([a-z][\w-]*)/gi) || []).length;
  return ids * 10000 + cls * 100 + tag;
}

let order = 0;
const rows = [];

for (const file of FILES) {
  const text = fs.readFileSync(file, "utf8");
  let depth = 0, segStart = 0, braceStart = 0, inComment = false;
  let media = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (!inComment && c === "/" && n === "*") { inComment = true; i++; continue; }
    if (inComment) { if (c === "*" && n === "/") { inComment = false; i++; } continue; }
    if (c === "{") { if (depth === 0) braceStart = i; depth++; }
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        const head = text.slice(segStart, braceStart).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
        const body = text.slice(braceStart + 1, i);
        if (/^@media/i.test(head)) {
          media = head;
        } else if (head && !head.startsWith("@") && head.includes(needle)) {
          const decls = [];
          for (const d of body.split(";")) {
            const t = d.replace(/\s+/g, " ").trim();
            if (!t) continue;
            const prop = t.split(":")[0].trim().toLowerCase();
            if (PROPS.test(prop)) decls.push(t);
          }
          const line = text.slice(0, segStart).split("\n").length;
          rows.push({
            file: path.relative(ROOT, file),
            line,
            sel: head,
            media,
            decls,
            spec: specificity(head),
            order: order++,
            imp: /!important/.test(body),
          });
        }
        segStart = i + 1;
        media = "";
      }
    }
  }
}

rows.sort((a, b) => a.order - b.order);
console.log(`命中 ${rows.length} 条规则（含选择器片段 "${needle}"）\n`);
for (const r of rows) {
  console.log(`${r.file}:${r.line}${r.media ? "  [" + r.media + "]" : ""}${r.imp ? "  !important" : ""}`);
  console.log(`   ${r.sel.slice(0, 96)}   (特异性 ${r.spec})`);
  if (r.decls.length) console.log(`   → ${r.decls.join("; ")}`);
  console.log("");
}
