// CSS 红线闸门（补 css-lint 只看语法的盲区）
//
// 检查项：
//   1. 视图 CSS 里的 !important（注释豁免）；
//   2. TS/TSX 内联样式中的硬编码色值（#hex）与奇数像素碎值（3/5/7/9/11px）；
//   3. 主题令牌文件里 data-season 挂载定义存在性。
//
// 历史存量用基线文件锁定：只拦「新增/变多」，存量按视图逐个清理时同步下调基线。
// 用法：node scripts/css-gate.mjs           校验
//       node scripts/css-gate.mjs --write-baseline  重新生成基线

import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from "node:fs";
import { join, extname, relative } from "node:path";

const ROOT = process.cwd();
const BASELINE = join(ROOT, "scripts", "css-gate-baseline.json");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const srcFiles = walk(join(ROOT, "src"));
const norm = (p) => relative(ROOT, p).replace(/\\/g, "/");

function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}

const result = { important: {}, inline: {} };

for (const file of srcFiles) {
  const ext = extname(file);
  const rel = norm(file);
  if (ext === ".css") {
    const text = stripCssComments(readFileSync(file, "utf8"));
    const count = (text.match(/!important\b/g) ?? []).length;
    if (count > 0) result.important[rel] = count;
  } else if (ext === ".ts" || ext === ".tsx") {
    const text = readFileSync(file, "utf8");
    let count = 0;
    const re = /style\s*=\s*\{\{([\s\S]*?)\}\}/g;
    let m;
    while ((m = re.exec(text))) {
      const body = m[1];
      if (/#[0-9a-fA-F]{3,8}\b/.test(body) || /\b[13579]px\b/.test(body)) count += 1;
    }
    if (count > 0) result.inline[rel] = count;
  }
}

let seasonHooks = 0;
for (const file of srcFiles) {
  if (extname(file) !== ".css") continue;
  seasonHooks += (readFileSync(file, "utf8").match(/\[data-season\s*=/g) ?? []).length;
}

const totalImportant = Object.values(result.important).reduce((a, b) => a + b, 0);
const totalInline = Object.values(result.inline).reduce((a, b) => a + b, 0);

if (process.argv.includes("--write-baseline")) {
  writeFileSync(
    BASELINE,
    JSON.stringify(
      { generatedAt: new Date().toISOString().slice(0, 10), important: result.important, inline: result.inline },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  console.log(`已写入基线：!important ${totalImportant} 处（${Object.keys(result.important).length} 文件） · 内联碎值 ${totalInline} 处（${Object.keys(result.inline).length} 文件）`);
  process.exit(0);
}

const baseline = existsSync(BASELINE)
  ? JSON.parse(readFileSync(BASELINE, "utf8"))
  : { important: {}, inline: {} };

const failures = [];

function compare(kind, current, base, label) {
  for (const [file, count] of Object.entries(current)) {
    const allowed = base[file] ?? 0;
    if (count > allowed) {
      failures.push(`${label} 新增：${file} ${allowed} → ${count}`);
    }
  }
}

compare("important", result.important, baseline.important ?? {}, "!important");
compare("inline", result.inline, baseline.inline ?? {}, "内联色值/奇数像素");

if (seasonHooks === 0) {
  failures.push("全仓 CSS 没有任何 [data-season=...] 主题挂载定义");
}

if (failures.length > 0) {
  console.log("CSS 闸门失败：");
  for (const line of failures) console.log(`  - ${line}`);
  process.exitCode = 1;
} else {
  console.log(
    `CSS 闸门通过：!important ${totalImportant} 处 · 内联碎值 ${totalInline} 处（均未超过基线） · 季节挂载 ${seasonHooks} 处 · 基线 ${baseline.generatedAt ?? "无"}`,
  );
}