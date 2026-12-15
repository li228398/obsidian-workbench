#!/usr/bin/env node
/**
 * no-white-gate —— 禁白闸门（G3 的机器那一半）
 *
 * 背景：首页/卡片工作台连续三轮"改了没效果"，真因都是组件 CSS 直接用宿主原生背景
 * （亮色主题下 --background-primary 就是 #FFFFFF），季节令牌根本没流进组件。
 * 这条规则以前只写在设计文档里，没人拦得住；现在由脚本拦。
 *
 * 规则：视图/模态 CSS 里 background / background-color 不允许取值
 *   #fff / #ffffff / white / rgb(255,255,255) / transparent-white 变种
 *   var(--background-primary) / var(--background-secondary)
 * 例外：
 *   - 文件首 20 行内写 `/* no-white-allow: 原因 *\/` 的整份豁免（导出 HTML 之类）
 *   - 行尾写 `/* white-ok: 原因 *\/` 的单行豁免
 *
 * 存量处理：当前有 391 处历史白底，一次清零不现实，所以走"棘轮"——
 * 把每个文件现有处数记进 .css-white-baseline.json，之后**只许降不许升**。
 * 新增文件默认基线 0（一处白都不许有）。
 *
 *   node scripts/no-white-gate.mjs           检查（超出基线即失败）
 *   node scripts/no-white-gate.mjs --report  只打印明细，不判失败
 *   node scripts/no-white-gate.mjs --update  重写基线（清零后回填用）
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, extname, relative } from "node:path";

const ROOT = process.cwd();
const BASELINE_FILE = join(ROOT, ".css-white-baseline.json");
const ALLOW_MARK = /no-white-allow\s*:\s*(.+)/;
const LINE_OK = /white-ok\s*:\s*(.+)/;

/** 命中即算白：键为可读名，值为正则 */
const RULES = [
  { id: "hex-white", re: /^\s*#fff(?:fff)?\b/i },
  { id: "named-white", re: /^\s*white\b/i },
  { id: "rgb-white", re: /^\s*rgba?\(\s*255\s*,\s*255\s*,\s*255\b/i },
  { id: "host-primary", re: /^\s*var\(\s*--background-primary\s*\)/i },
  { id: "host-secondary", re: /^\s*var\(\s*--background-secondary\s*\)/i },
];

const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (extname(p) === ".css") files.push(p);
  }
}
walk(join(ROOT, "src"));
files.sort();

/** 从 "background: xxx;" / "background: a, b;" 里抽出所有以背景身份出现的取值 */
function scanFile(abs) {
  const raw = readFileSync(abs, "utf8");
  const head = raw.slice(0, 1200);
  const allow = ALLOW_MARK.exec(head);
  // 多行块注释先抹成空白（保留行数与行号），否则文档里"举例说明"的那句
  // `background: var(--background-primary)` 会被当成真声明（首页已踩过一次）
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const lines = text.split(/\r?\n/);
  const rawLines = raw.split(/\r?\n/);
  const hits = [];
  if (allow) return { hits, allowed: allow[1].trim() };

  let depth = 0;
  let selector = "";
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.replace(/\/\*.*?\*\//g, "");
    if (depth === 0 && line.includes("{")) selector = line.split("{")[0].trim();

    // 逐条声明检查：background / background-color
    const decls = line.match(/(?:^|[;{}])\s*background(?:-color)?\s*:\s*([^;{}]+)/gi) || [];
    for (const decl of decls) {
      const value = decl.slice(decl.indexOf(":") + 1).trim();
      for (const layer of value.split(",")) {
        const v = layer.trim();
        for (const rule of RULES) {
          if (rule.re.test(v)) {
            if (LINE_OK.test(rawLines[i] || "")) continue;
            hits.push({ line: i + 1, rule: rule.id, selector, value: v.slice(0, 60) });
          }
        }
      }
    }
    depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
  }
  return { hits, allowed: "" };
}

const report = {};
const details = [];
for (const abs of files) {
  const { hits, allowed } = scanFile(abs);
  const rel = relative(ROOT, abs).replace(/\\/g, "/");
  if (allowed) {
    report[rel] = { count: 0, allowed };
    continue;
  }
  report[rel] = { count: hits.length };
  if (hits.length) details.push({ rel, hits });
}

const args = process.argv.slice(2);
const update = args.includes("--update");
const reportOnly = args.includes("--report");

if (update) {
  const out = {};
  for (const key of Object.keys(report).sort()) out[key] = report[key];
  writeFileSync(BASELINE_FILE, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  const total = Object.values(out).reduce((sum, v) => sum + (v.count || 0), 0);
  console.log(`[no-white] 基线已写入 ${relative(ROOT, BASELINE_FILE)}：${Object.keys(out).length} 文件 / ${total} 处白底`);
  process.exit(0);
}

const baseline = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, "utf8")) : {};

const offenders = [];
const improvements = [];
for (const [rel, info] of Object.entries(report)) {
  const base = baseline[rel];
  const was = typeof base === "number" ? base : base?.count ?? 0;
  const now = info.count || 0;
  if (info.allowed) continue;
  if (now > was) offenders.push({ rel, was, now, hits: details.find((d) => d.rel === rel)?.hits || [] });
  else if (now < was) improvements.push({ rel, was, now });
}
for (const rel of Object.keys(baseline)) {
  if (!report[rel]) improvements.push({ rel, was: baseline[rel].count ?? baseline[rel], now: 0, gone: true });
}

if (reportOnly) {
  for (const { rel, hits } of details) {
    console.log(`  ${rel}: ${hits.length}`);
    for (const h of hits.slice(0, 3)) console.log(`    L${h.line} [${h.rule}] ${h.selector} → ${h.value}`);
  }
}

for (const imp of improvements) {
  console.log(`[no-white] ✔ 变好：${imp.rel} ${imp.was} → ${imp.now}${imp.gone ? "（文件已无白底）" : ""}`);
}

if (!offenders.length) {
  const total = Object.values(report).reduce((sum, v) => sum + (v.count || 0), 0);
  console.log(`[no-white] 通过：${files.length} 文件，白底 ${total} 处（未超出基线）`);
  const worst = Object.entries(report)
    .filter(([, v]) => (v.count || 0) > 0)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 10);
  if (worst.length) {
    console.log("[no-white] 存量最多的十个文件（下一批清理从这里挑，改完基线只许降）：");
    for (const [rel, v] of worst) console.log(`    ${String(v.count).padStart(3)}  ${rel}`);
  }
  process.exit(0);
}

console.error("[no-white] 失败：以下文件新增了纯白/宿主原生背景（亮色主题下等于白卡）");
for (const o of offenders) {
  console.error(`\n  ${o.rel}：基线 ${o.was}，现在 ${o.now}`);
  for (const h of o.hits.slice(0, 6)) {
    console.error(`    L${h.line} [${h.rule}] ${h.selector}`);
    console.error(`      background: ${h.value}`);
  }
  if (o.hits.length > 6) console.error(`    …另有 ${o.hits.length - 6} 处`);
}
console.error(`
  怎么修：底/浮起/墨/线一律走季节令牌（--vh-* / --wb-*），见《四季视觉方向.md》§二。
  确实需要白（导出 HTML、图表底色）就写行尾注释：/* white-ok: 原因 */
`);
process.exit(1);