import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const css = fs.readFileSync("styles.css", "utf8");
const failures = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (err) => failures.push(err.message));

// 顶层块切分：跟踪 {} 深度，忽略注释与字符串
const chunks = [];
let depth = 0;
let start = 0;
let inComment = false;
let quote = "";
for (let i = 0; i < css.length; i += 1) {
  const c = css[i];
  const n = css[i + 1];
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
  if (c === "{") depth += 1;
  else if (c === "}") {
    depth -= 1;
    if (depth === 0) {
      chunks.push({ start, end: i + 1, text: css.slice(start, i + 1) });
      start = i + 1;
    }
  }
}
if (css.slice(start).trim()) chunks.push({ start, end: css.length, text: css.slice(start) });

console.log(`chunks ${chunks.length}`);
const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { virtualConsole: vc });
const doc = dom.window.document;
let bad = 0;
for (const chunk of chunks) {
  failures.length = 0;
  const style = doc.createElement("style");
  style.textContent = chunk.text;
  doc.head.appendChild(style);
  const sheet = style.sheet;
  const rules = sheet ? sheet.cssRules.length : -1;
  if (rules === 0 && chunk.text.trim().length > 2) {
    bad += 1;
    const firstLine = chunk.text.slice(0, 120).replace(/\s+/g, " ");
    console.log(`BAD chunk at ${chunk.start}: rules=${rules} :: ${firstLine}`);
    console.log(`  errors: ${failures.slice(0, 2).join(" | ")}`);
  }
  style.remove();
}
console.log(`bad ${bad}`);
