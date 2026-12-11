/**
 * A 档：删除「被后续同选择器规则原样覆盖」的声明（属性级，可证明安全）
 *
 * 判定：同一「媒体上下文 + 选择器」下，某条 (属性, 值) 若在严格更晚的位置
 * 再次原样出现，则这条声明对最终生效值零贡献 → 可删。
 * 只删声明、不合并块，保留原书写顺序与缩进。
 *
 * 用法：
 *   node scripts/css-dup-merge.cjs            # 只报告
 *   node scripts/css-dup-merge.cjs --apply    # 删除（先备份 .bak-declmerge）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILES = [
  path.join(ROOT, "src", "styles.css"),
  ...fs.readdirSync(path.join(ROOT, "src", "styles"))
    .filter((f) => f.endsWith(".css"))
    .map((f) => path.join(ROOT, "src", "styles", f)),
];
const APPLY = process.argv.includes("--apply");
const DECL_RE = /([-\w]+)\s*:\s*([^;{}]+);/g;

function collect(css) {
  const out = [];
  (function parse(text, ctx, base) {
    let depth = 0, segStart = 0, inComment = false, braceStart = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i], n = text[i + 1];
      if (!inComment && c === "/" && n === "*") { inComment = true; i++; continue; }
      if (inComment) { if (c === "*" && n === "/") { inComment = false; i++; } continue; }
      if (c === "{") { if (depth === 0) braceStart = i; depth++; }
      else if (c === "}") {
        depth--;
        if (depth === 0) {
          const head = text.slice(segStart, braceStart).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
          const bodyStart = base + braceStart + 1;
          const body = text.slice(braceStart + 1, i);
          if (/^@(media|supports|layer)/i.test(head)) parse(body, ctx.concat(head), bodyStart);
          else if (head && !head.startsWith("@")) {
            const decls = [];
            let m;
            DECL_RE.lastIndex = 0;
            while ((m = DECL_RE.exec(body)) !== null) {
              decls.push({
                prop: m[1].toLowerCase(),
                val: m[2].replace(/\s+/g, " ").trim(),
                start: bodyStart + m.index,
                end: bodyStart + m.index + m[0].length,
                order: out.length * 1000 + decls.length,
              });
            }
            out.push({ ctx: ctx.join(" && "), sel: head, decls, pos: base + segStart });
          }
          segStart = i + 1;
        }
      }
    }
  })(css, [], 0);
  return out;
}

let removed = 0, bytes = 0;
const samples = [];

for (const file of FILES) {
  const src = fs.readFileSync(file, "utf8");
  const blocks = collect(src);
  const groups = new Map();
  for (const b of blocks) {
    const k = b.ctx + " || " + b.sel;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  const cuts = [];
  for (const [k, list] of groups) {
    // 同一 key 下所有声明按出现顺序展开
    const all = [];
    for (const b of list) for (const d of b.decls) all.push(d);
    all.sort((a, b) => a.start - b.start);
    for (let i = 0; i < all.length; i++) {
      const d = all[i];
      const laterSame = all.slice(i + 1).some((x) => x.prop === d.prop && x.val === d.val);
      if (laterSame) {
        cuts.push({ d, key: k });
      }
    }
  }
  if (!cuts.length) continue;
  cuts.sort((a, b) => b.d.start - a.d.start);
  let next = src;
  for (const c of cuts) {
    const seg = next.slice(c.d.start, c.d.end);
    if (!seg.trim()) continue;
    if (!seg.includes(":")) continue;
    bytes += Buffer.byteLength(seg, "utf8");
    next = next.slice(0, c.d.start) + next.slice(c.d.end);
    removed++;
    if (samples.length < 8) samples.push(`${path.basename(file)} | ${c.key.slice(0, 52)} | ${c.d.prop}: ${c.d.val.slice(0, 26)}`);
  }
  if (APPLY) {
    fs.copyFileSync(file, file + ".bak-declmerge");
    fs.writeFileSync(file, next, "utf8");
  }
}

console.log("可删声明:", removed, "| 约", (bytes / 1024).toFixed(1) + "KB");
samples.forEach((s) => console.log("  -", s));
if (!APPLY) console.log("\n[dry-run] 加 --apply 才会写文件。");
