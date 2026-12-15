/**
 * 轨 I-1 只读观感审查：源码侧统计（emoji 图标 / 内联尺寸 / 字重）
 * 用法：node scan-ui.cjs <src目录> [标签]
 */
const fs = require("fs");
const path = require("path");

const root = process.argv[2];
const tag = process.argv[3] || root;

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (["node_modules", "__tests__", "tests", ".git", "dist"].includes(e.name)) continue;
      walk(p);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.|\.d\.ts$/.test(e.name)) {
      files.push(p);
    }
  }
})(root);

// 常见 emoji 区间（不含 U+FE0F 变体选择符，避免把「️」单独计数）
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu;

let emojiHits = 0;
const emojiByChar = new Map();
let setIcon = 0;
let inlinePx = 0;
const inlinePxValues = new Map();
const fontWeight = new Map();

for (const f of files) {
  const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const line of src.split("\n")) {
    // 跳过注释行
    if (/^\s*(\/\/|\*)/.test(line)) continue;
    const em = line.match(EMOJI);
    if (em) {
      emojiHits += em.length;
      for (const c of em) emojiByChar.set(c, (emojiByChar.get(c) || 0) + 1);
    }
    setIcon += (line.match(/setIcon\(/g) || []).length;
    // 内联尺寸：style 里写死的 px（不是 CSS 变量）
    for (const mm of line.matchAll(/(?:width|height|minHeight|minWidth|maxHeight|maxWidth)\s*:\s*["']?(\d+(?:\.\d+)?)px/g)) {
      inlinePx++;
      const v = parseFloat(mm[1]);
      inlinePxValues.set(v, (inlinePxValues.get(v) || 0) + 1);
    }
    for (const mm of line.matchAll(/fontWeight\s*:\s*["']?(\d{3}|bold|normal)/g)) {
      fontWeight.set(mm[1], (fontWeight.get(mm[1]) || 0) + 1);
    }
  }
}

const top = (m, n = 12) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
console.log(`\n=== ${tag}（${files.length} 个源文件）===`);
console.log(`[规则7] emoji 出现 ${emojiHits} 次 / 去重 ${emojiByChar.size} 种：${top(emojiByChar, 16).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`[规则7] setIcon() 调用 ${setIcon} 次`);
console.log(`[硬编码尺寸] 内联 px ${inlinePx} 处：${top(inlinePxValues, 12).map(([k, n]) => `${k}px×${n}`).join(" ")}`);
console.log(`[字重] ${top(fontWeight, 8).map(([k, n]) => `${k}×${n}`).join(" ")}`);

