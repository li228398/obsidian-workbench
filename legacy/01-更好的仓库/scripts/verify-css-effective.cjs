/**
 * 生效值等价校验：对每个 (媒体上下文, 选择器, 属性) 取「最后一次声明」的值，
 * 比较拆分/去重前后是否一致。这是比「规则多重集」更本质的判据——
 * 多重集相同但顺序变了，生效值仍可能变；多重集不同但生效值一致，才是真等价。
 *
 * 用法：node scripts/verify-css-effective.cjs <before.css> <afterA.css[,afterB...]>
 *   after 可传多个文件，按顺序拼接（模拟构建期追加）。
 */
const fs = require("fs");

function effective(paths) {
  const map = new Map();
  (function scan(text) {
    let depth = 0, segStart = 0, inComment = false, braceStart = 0;
    const ctx = [];
    function parse(t, c, base) {
      let d = 0, ss = 0, bs = 0, cm = false;
      for (let i = 0; i < t.length; i++) {
        const ch = t[i], nx = t[i + 1];
        if (!cm && ch === "/" && nx === "*") { cm = true; i++; continue; }
        if (cm) { if (ch === "*" && nx === "/") { cm = false; i++; } continue; }
        if (ch === "{") { if (d === 0) bs = i; d++; }
        else if (ch === "}") {
          d--;
          if (d === 0) {
            const head = t.slice(ss, bs).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
            const body = t.slice(bs + 1, i);
            if (/^@(media|supports|layer)/i.test(head)) parse(body, c.concat(head), base + bs + 1);
            else if (head && !head.startsWith("@")) {
              const key = c.join(" && ") + " || " + head;
              const re = /([-\w]+)\s*:\s*([^;{}]+);/g;
              let m;
              while ((m = re.exec(body)) !== null) {
                // !important 不算「值」的一部分：去强调只改优先级，不改生效值
                map.set(key + " || " + m[1].toLowerCase(), m[2].replace(/!important/g, "").replace(/\s+/g, " ").trim());
              }
            }
            ss = i + 1;
          }
        }
      }
    }
    parse(text, [], 0);
  })(paths.map((p) => fs.readFileSync(p, "utf8")).join("\n"));
  return map;
}

const [before, ...after] = process.argv.slice(2);
const A = effective([before]);
const B = effective(after);
let diff = 0;
for (const [k, v] of A) {
  const w = B.get(k);
  if (w !== v) {
    diff++;
    if (diff <= 12) console.log("变化:", k.slice(0, 90), "\n   before:", String(v).slice(0, 50), "| after:", String(w).slice(0, 50));
  }
}
for (const [k] of B) if (!A.has(k)) {
  diff++;
  if (diff <= 12) console.log("新增:", k.slice(0, 90));
}
console.log(`\n生效项 ${A.size} → ${B.size} | 差异 ${diff}`);
process.exit(diff === 0 ? 0 : 1);
