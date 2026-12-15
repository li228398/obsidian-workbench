/**
 * 轨 I-1 只读观感审查：CSS 硬规则统计（不改任何文件）
 * 用法：node scan-css.cjs <css路径> [标签]
 */
const fs = require("fs");

const file = process.argv[2];
const tag = process.argv[3] || file;
const css = fs.readFileSync(file, "utf8");

// 去掉注释，避免把注释里的数值统计进来
const body = css.replace(/\/\*[\s\S]*?\*\//g, "");

const decls = [];
const re = /([-a-z]+)\s*:\s*([^;{}]+);/gi;
let m;
while ((m = re.exec(body))) decls.push([m[1].toLowerCase().trim(), m[2].trim()]);

const pick = (props) => decls.filter(([p]) => props.includes(p));
const round = (n) => Math.round(n * 100) / 100;

function collect(entries, splitComma = false) {
  const map = new Map();
  for (const [, v] of entries) {
    const parts = splitComma ? v.split(/,/) : [v];
    for (const raw of parts) {
      const val = raw.trim();
      const nums = val.match(/-?\d*\.?\d+px/g);
      if (nums) nums.forEach((n) => map.set(n, (map.get(n) || 0) + 1));
      else map.set(val, (map.get(val) || 0) + 1);
    }
  }
  return map;
}

const spacing = collect(pick(["padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "gap", "row-gap", "column-gap"]));
const radii = collect(pick(["border-radius", "border-top-left-radius", "border-top-right-radius",
  "border-bottom-left-radius", "border-bottom-right-radius"]), true);
const fonts = collect(pick(["font-size", "line-height"]));
const shadows = new Map();
for (const [, v] of pick(["box-shadow"])) shadows.set(v, (shadows.get(v) || 0) + 1);
const transitions = new Map();
for (const [, v] of pick(["transition", "transition-duration"])) transitions.set(v, (transitions.get(v) || 0) + 1);

const px = (key) => key.endsWith("px") ? parseFloat(key) : null;
function gridOff(map) {
  const out = [];
  for (const [k, n] of map) {
    const v = px(k);
    if (v === null) continue;
    if (v === 0) continue;
    if (v % 4 !== 0) out.push([k, n]);
  }
  return out.sort((a, b) => b[1] - a[1]);
}

const hexColors = new Map();
for (const match of body.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
  const k = match[0].toLowerCase();
  hexColors.set(k, (hexColors.get(k) || 0) + 1);
}
const focusVisible = (body.match(/:focus-visible/g) || []).length;
const focusPlain = (body.match(/:focus(?!-visible)/g) || []).length;
const hover = (body.match(/:hover/g) || []).length;
const disabled = (body.match(/:disabled|\[disabled\]|\.is-disabled/g) || []).length;
const important = (body.match(/!important/g) || []).length;

const top = (map, n = 14) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

console.log(`\n=== ${tag} ===`);
console.log(`声明数 ${decls.length} ｜ 规则块 ${(body.match(/{/g) || []).length} ｜ !important ${important}`);
const off = gridOff(spacing);
console.log(`\n[规则1 8px 网格] 间距非档位值 ${off.length} 种（前 14）：${off.slice(0, 14).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`  间距档位分布：${top(spacing, 10).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`\n[规则2 圆角] 取值 ${radii.size} 种：${top(radii, 12).map(([k, n]) => `${k}×${n}`).join(" ")}`);
const shadowCount = shadows.size;
console.log(`\n[规则3 阴影] 去重 ${shadowCount} 种（前 8）：`);
for (const [k, n] of [...shadows.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ×${n}  ${k.length > 90 ? k.slice(0, 90) + "…" : k}`);
}
console.log(`\n[规则4 字阶/行高] ${top(fonts, 18).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`\n[规则9 过渡] ${top(transitions, 10).map(([k, n]) => `${k.slice(0, 60)}×${n}`).join("  ")}`);
console.log(`\n[规则5 硬编码色] hex 出现 ${[...hexColors.values()].reduce((a, b) => a + b, 0)} 次 / 去重 ${hexColors.size} 种：${top(hexColors, 12).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`\n[规则8 三态] :hover ${hover} ｜ :focus-visible ${focusVisible} ｜ :focus ${focusPlain} ｜ disabled ${disabled}`);
