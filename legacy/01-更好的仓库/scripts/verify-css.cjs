/**
 * CSS 迁移等价校验：拆分前后产物的「规则多重集」必须完全一致。
 * 用法：node scripts/verify-css.cjs <before.css> <after.css>
 */
const fs = require("fs");

function parse(text, ctx, out) {
  let i = 0;
  const n = text.length;
  let buf = "";
  let depth = 0;
  let start = 0;
  let inComment = false;
  for (; i < n; i++) {
    const c = text[i];
    const nx = text[i + 1];
    if (!inComment && c === "/" && nx === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (inComment) {
      if (c === "*" && nx === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (c === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        const head = text.slice(bufStart(text, start), start);
        const body = text.slice(start + 1, i);
        const h = head.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
        if (/^@(media|supports|layer)/i.test(h)) {
          parse(body, ctx.concat(h), out);
        } else if (h && !h.startsWith("@")) {
          const decls = body
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .split(";")
            .map((s) => s.replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .sort();
          out.push(ctx.join(" && ") + " || " + h + " || " + decls.join(";"));
        }
      }
    }
  }
}

/** 从上一个 } 之后开始算头部 */
function bufStart(text, bracePos) {
  let p = bracePos - 1;
  while (p >= 0 && text[p] !== "}") p--;
  return p + 1;
}

function load(p) {
  const rules = [];
  parse(fs.readFileSync(p, "utf8"), [], rules);
  return rules;
}

const [before, after] = process.argv.slice(2);
const A = load(before);
const B = load(after);
const ma = new Map();
for (const r of A) ma.set(r, (ma.get(r) || 0) + 1);
const mb = new Map();
for (const r of B) mb.set(r, (mb.get(r) || 0) + 1);

let missing = 0;
let extra = 0;
for (const [k, v] of ma) {
  const w = mb.get(k) || 0;
  if (w < v) {
    missing += v - w;
    if (missing <= 5) console.log("缺失:", k.slice(0, 110));
  }
}
for (const [k, v] of mb) {
  const w = ma.get(k) || 0;
  if (w < v) {
    extra += v - w;
    if (extra <= 5) console.log("多出:", k.slice(0, 110));
  }
}
console.log(`规则数 ${A.length} → ${B.length} | 缺失 ${missing} | 多出 ${extra}`);
process.exit(missing === 0 && extra === 0 ? 0 : 1);
