#!/usr/bin/env node
/**
 * 数值字面量 lint（只读，不改样式）
 *
 * 目的：把"不同地方随意设计和使用数值"从口头纪律变成一个可复现的数字。
 * 规则：CSS 里的长度只应来自 --ds-* 令牌；字面量只允许出现在极小的一类地方
 *      （0、1px 发丝线、2px 树线/描边）。
 *
 * 用法：
 *   node src/tests/style-tokens.mjs               打印总览
 *   node src/tests/style-tokens.mjs --strict      打印全部违规行
 *   node src/tests/style-tokens.mjs --md <path>   写 markdown 报告
 *
 * 退出码：0 = 未超基线；1 = 超过基线（字面量或取值种类变多）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const cssPath = path.join(repo, "src", "styles.css");

// 基线：只准变小，不准变大。收敛后手动调低。
const BASELINE = {
  total: 2376,
  distinct: 109,
  fontSizeDistinct: 10,
  paddingDistinct: 26,
};

// 已登记豁免：历史遗留、非字面量随手写的游离值。
// 规则：豁免必须带「出处 + 理由 + 去向」，且只许删不许加；不许把新值塞进来换绿灯。
const EXEMPT = new Map([
  ["-9px", { where: ".fov-group-body 树线锚点 left（folder-outline-view）", why: "1px 发丝线对准父级竖线的几何偏移，不是间距档", todo: "实机探针确认后定 -8 或收进令牌" }],
  ["84px", { where: ".hdd-group-side 右列定宽（重复浏览器分组）", why: "装三枚胶囊的定宽列，宽度由胶囊实测决定，非间距档", todo: "实机测量胶囊最大宽后再收 80" }],
  ["58px", { where: ".hdd-file-item .hdd-file-count 计数列", why: "tabular-nums 计数列定宽，防数字跳动", todo: "实测最宽计数后收 56" }],
]);


// 唯一真源（与 24 号文档、:root 的 --ds-* 保持同值）
const SCALE = {
  "font-size": [11, 12, 14, 16, 20, 24],
  padding: [0, 4, 8, 12, 16, 20, 24, 32],
  margin: [0, 4, 8, 12, 16, 20, 24, 32],
  gap: [0, 4, 8, 12, 16, 20, 24],
  "border-radius": [0, 4, 8, 12, 999],
};
const WHITELIST = new Set(["0", "1", "2"]);

const raw = fs.readFileSync(cssPath, "utf8");
const lines = raw.split("\n");

const entries = []; // { line, prop, value }
const breakpoints = []; // @media / @container 里的 min-width，属断点词汇，不是间距词汇
let inComment = false;
lines.forEach((text, i) => {
  let line = text;
  // 粗略剥离块注释（跨行状态机）
  let out = "";
  for (let k = 0; k < line.length; k++) {
    if (!inComment && line[k] === "/" && line[k + 1] === "*") { inComment = true; k++; continue; }
    if (inComment && line[k] === "*" && line[k + 1] === "/") { inComment = false; k++; continue; }
    if (!inComment) out += line[k];
  }
  line = out;
  // 断点查询单独记账：700px 这类是布局断点，不该被当成"魔法间距"逼着改
  if (/^\s*@(media|container)\b/.test(line)) {
    for (const mm of line.matchAll(/(-?\d+(?:\.\d+)?)px/g)) breakpoints.push(mm[1]);
    return;
  }
  const re = /([a-z-]+)\s*:\s*([^;{}]+)/g;
  for (const m of line.matchAll(re)) {
    entries.push({ line: i + 1, prop: m[1], value: m[2] });
  }
});

const byProp = new Map();
const valueCount = new Map();
let total = 0;

for (const e of entries) {
  for (const mm of e.value.matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
    const v = mm[1];
    total++;
    valueCount.set(v, (valueCount.get(v) || 0) + 1);
    if (!byProp.has(e.prop)) byProp.set(e.prop, new Map());
    const m = byProp.get(e.prop);
    m.set(v, (m.get(v) || 0) + 1);
  }
}

const distinct = [...valueCount.keys()].filter((v) => !EXEMPT.has(v)).length;
const propStats = [...byProp.entries()]
  .map(([prop, m]) => ({ prop, distinct: m.size, total: [...m.values()].reduce((a, b) => a + b, 0) }))
  .sort((a, b) => b.total - a.total);

function nearest(prop, v) {
  const scale = SCALE[prop];
  if (!scale) return null;
  const n = Number(v);
  let best = scale[0];
  for (const s of scale) if (Math.abs(s - n) < Math.abs(best - n)) best = s;
  return best;
}

// 违规：不在白名单、也无令牌化的字面量
const violations = [];
for (const e of entries) {
  for (const mm of e.value.matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
    const v = mm[1];
    if (WHITELIST.has(v)) continue;
    if (EXEMPT.has(v)) continue;
    violations.push({ line: e.line, prop: e.prop, value: v, suggest: nearest(e.prop, v) });
  }
}

function coverage(prop) {
  const scale = new Set((SCALE[prop] || []).map(String));
  const m = byProp.get(prop);
  if (!m) return null;
  let all = 0, ok = 0;
  for (const [v, n] of m) { all += n; if (scale.has(v)) ok += n; }
  return { all, ok, pct: all ? Math.round((ok / all) * 100) : 0, distinct: m.size };
}

const fsCov = coverage("font-size");
const padCov = coverage("padding");
const radCov = coverage("border-radius");
const gapCov = coverage("gap");

const overBaseline =
  total > BASELINE.total ||
  distinct > BASELINE.distinct ||
  (fsCov && fsCov.distinct > BASELINE.fontSizeDistinct) ||
  (padCov && padCov.distinct > BASELINE.paddingDistinct);

const argv = process.argv.slice(2);
const mdIdx = argv.indexOf("--md");
const mdPath = mdIdx >= 0 ? argv[mdIdx + 1] : null;
const strict = argv.includes("--strict");

const L = [];
const line = (s = "") => L.push(s);
line("# 数值字面量基线");
line();
line(`生成时间：${new Date().toISOString().slice(0, 19).replace("T", " ")}`);
line(`源文件：\`src/styles.css\``);
line();
line("## 总览");
line();
line("| 指标 | 当前 | 基线 | 状态 |");
line("| --- | --- | --- | --- |");
line(`| px 字面量总数 | ${total} | ${BASELINE.total} | ${total > BASELINE.total ? "❌ 超出" : "✅"} |`);
line(`| 不同取值数 | ${distinct} | ${BASELINE.distinct} | ${distinct > BASELINE.distinct ? "❌ 超出" : "✅"} |`);
line(`| 字号种类 | ${fsCov.distinct} | ${BASELINE.fontSizeDistinct} | ${fsCov.distinct > BASELINE.fontSizeDistinct ? "❌ 超出" : "✅"} |`);
line(`| padding 种类 | ${padCov.distinct} | ${BASELINE.paddingDistinct} | ${padCov.distinct > BASELINE.paddingDistinct ? "❌ 超出" : "✅"} |`);
line();
line("## 令牌覆盖率（落在标准档内的声明占比）");
line();
line("| 属性 | 标准档 | 当前种类 | 覆盖率 |");
line("| --- | --- | --- | --- |");
for (const [prop, cov] of [["font-size", fsCov], ["padding", padCov], ["gap", gapCov], ["border-radius", radCov]]) {
  if (!cov) continue;
  line(`| ${prop} | ${SCALE[prop].join(" / ")} | ${cov.distinct} | ${cov.pct}% |`);
}
line();
line("## 按属性统计（按出现次数排序，前 15）");
line();
line("| 属性 | 字面量数 | 不同取值 |");
line("| --- | --- | --- |");
for (const s of propStats.slice(0, 15)) line(`| ${s.prop} | ${s.total} | ${s.distinct} |`);
line();
line("## 高频取值（前 24）");
line();
line("| 值 | 次数 |");
line("| --- | --- |");
for (const [v, n] of [...valueCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24)) {
  line(`| ${v}px | ${n} |`);
}
line();
line("## 建议收紧的离散值（有标准档可归的，按次数排序）");
line();
const fixable = new Map();
for (const v of violations) {
  if (v.suggest === null) continue;
  if (String(v.suggest) === v.value) continue;
  const key = `${v.prop} ${v.value}px → ${v.suggest}px`;
  fixable.set(key, (fixable.get(key) || 0) + 1);
}
line("| 现状 | 建议 | 出现次数 |");
line("| --- | --- | --- |");
for (const [k, n] of [...fixable.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
  const [cur, sug] = k.split(" → ");
  line(`| ${cur} | ${sug} | ${n} |`);
}
line();
line(`## 已登记豁免（${EXEMPT.size} 个取值，不计入基线）`);
line();
line("| 取值 | 出处 | 为什么不归令牌 | 去向 |");
line("| --- | --- | --- | --- |");
for (const [v, info] of EXEMPT) line(`| ${v} | ${info.where} | ${info.why} | ${info.todo} |`);
line();
const bp = [...new Set(breakpoints)].sort((a, b) => Number(a) - Number(b));
line(`## 断点（${bp.length} 档，单独记账不算违规）`);
line();
line(bp.length ? bp.map((v) => `${v}px`).join(" / ") : "（无）");
line();

const report = L.join("\n");
if (mdPath) {
  fs.mkdirSync(path.dirname(mdPath), { recursive: true });
  fs.writeFileSync(mdPath, report, "utf8");
  console.log("md written:", mdPath);
} else {
  console.log(report);
}

if (strict) {
  console.log("\n--- 违规明细（前 80）---");
  for (const v of violations.slice(0, 80)) {
    console.log(`${String(v.line).padStart(5)}  ${v.prop}: ${v.value}px${v.suggest !== null && String(v.suggest) !== v.value ? `  → ${v.suggest}px` : ""}`);
  }
  console.log(`… 共 ${violations.length} 条`);
}

console.log(
  `\n${overBaseline ? "❌" : "✅"} 基线检查：字面量 ${total}/${BASELINE.total}，取值 ${distinct}/${BASELINE.distinct}（另豁免 ${EXEMPT.size} 个），字号 ${fsCov.distinct}/${BASELINE.fontSizeDistinct}，padding ${padCov.distinct}/${BASELINE.paddingDistinct}`
);
process.exit(overBaseline ? 1 : 0);
