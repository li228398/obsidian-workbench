// 一次性体检脚本（豆包工作）：扫 styles.css 的注释/字符串/花括号全局状态，
// 找出可能把文件尾部整段"吞掉"的解析炸弹（未闭合字符串/注释）。
import fs from "node:fs";

const file = process.argv[2] ?? "styles.css";
const src = fs.readFileSync(file, "utf8");

let depth = 0;
let inComment = false;
let inString = null;
let strStart = -1;
let commentStart = -1;
const longStrings = [];
const longComments = [];
const depthEvents = [];
let line = 1;
let lineStart = 0;

for (let i = 0; i < src.length; i++) {
  const c = src[i];
  if (c === "\n") { line++; lineStart = i + 1; }
  if (inComment) {
    if (c === "*" && src[i + 1] === "/") {
      if (i - commentStart > 3000) longComments.push({ start: commentStart, end: i, line });
      inComment = false;
      i++;
    }
    continue;
  }
  if (inString) {
    if (c === "\\") { i++; continue; }
    if (c === inString) {
      if (i - strStart > 120) longStrings.push({ start: strStart, end: i, line, sample: src.slice(strStart, strStart + 60).replace(/\n/g, "\\n") });
      inString = null;
    }
    continue;
  }
  if (c === "/" && src[i + 1] === "*") { inComment = true; commentStart = i; i++; continue; }
  if (c === '"' || c === "'") { inString = c; strStart = i; continue; }
  if (c === "{") { depth++; continue; }
  if (c === "}") {
    depth--;
    if (depth < 0) depthEvents.push({ line, depth, msg: "多余的 }" });
    continue;
  }
}

console.log(JSON.stringify({
  file,
  chars: src.length,
  finalDepth: depth,
  finalInComment: inComment,
  commentStartLine: inComment ? src.slice(0, commentStart).split("\n").length : null,
  finalInString: inString,
  stringStartLine: inString ? src.slice(0, strStart).split("\n").length : null,
  longStrings: longStrings.slice(0, 20),
  longComments: longComments.slice(0, 20),
  negativeDepthEvents: depthEvents.slice(0, 20),
}, null, 2));
