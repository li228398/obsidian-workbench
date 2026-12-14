import fs from "node:fs";

const css = fs.readFileSync("styles.css", "utf8");
let depth = 0;
let inComment = false;
let quote = "";
let line = 1;
let buf = "";
const bad = [];

for (let i = 0; i < css.length; i += 1) {
  const c = css[i];
  const n = css[i + 1];
  if (c === "\n") line += 1;
  if (inComment) {
    if (c === "*" && n === "/") {
      inComment = false;
      i += 1;
    }
    continue;
  }
  if (quote) {
    if (c === "\\") i += 1;
    else if (c === quote) quote = "";
    continue;
  }
  if (c === "/" && n === "*") {
    inComment = true;
    i += 1;
    continue;
  }
  if (c === '"' || c === "'") {
    quote = c;
    continue;
  }
  if (c === "{") {
    depth += 1;
    buf = "";
    continue;
  }
  if (c === "}") {
    depth -= 1;
    buf = "";
    continue;
  }
  if (depth === 0) {
    if (c === "\n") {
      const text = buf.trim();
      if (text && /[\u3000-\u9fff\uff00-\uffef]/.test(text)) {
        bad.push({ line, text: text.slice(0, 80) });
      }
      buf = "";
    } else {
      buf += c;
    }
  }
}
const text = buf.trim();
if (text && /[\u3000-\u9fff\uff00-\uffef]/.test(text)) bad.push({ line, text: text.slice(0, 80) });

for (const item of bad) console.log(`line ${item.line}: ${item.text}`);
console.log(`bad lines ${bad.length}`);
