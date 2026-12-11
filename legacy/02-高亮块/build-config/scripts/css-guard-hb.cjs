#!/usr/bin/env node
/**
 * 02 高亮块 CSS 闸门（三指标 + 冻结区）
 * ------------------------------------------------------------------
 * 为什么单独一份、不完全照搬 01：
 *   1) 02 有大量「单行式规则」`.hb-x { font-size: 12px; color: ...; }`
 *      → 任何按「行首属性」统计的脚本只能看到一半（实测 323/578）
 *   2) 02 有两行压缩块（61KB），是不可定点编辑区
 *      → 必须单独计数并排除在基线之外，否则指标永远被它主导
 *   3) 02 判断变量引用必须匹配带 `--` 的完整名，并单独查前缀拼接
 *      → 否则 `hb-tag-clickable` 会被当成 `--hb-tag-*` 的引用
 *
 * 用法：
 *   node build-config/scripts/css-guard-hb.cjs            # 检查，超基线 exit 1
 *   node build-config/scripts/css-guard-hb.cjs --update   # 重设基线
 *   node build-config/scripts/css-guard-hb.cjs --report   # 打印明细排行
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const CSS = path.join(ROOT, "src/styles.css");
const BASELINE = path.join(ROOT, "build-config/.css-guard-hb-baseline.json");
const FROZEN_MIN = 2000; // 超过这个字符数的行视为冻结区

function analyze() {
  const raw = fs.readFileSync(CSS, "utf8");
  const noComment = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  const lines = noComment.split(/\r?\n/);

  let important = 0, hexActive = 0, hexFrozen = 0, varRefs = 0;
  const activeHexSet = new Set();
  const frozenLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const frozen = line.length > FROZEN_MIN;
    important += (line.match(/!important/g) || []).length;
    const hexes = line.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    if (frozen) {
      hexFrozen += hexes.length;
      if (hexes.length) frozenLines.push({ line: i + 1, chars: line.length, hex: hexes.length });
    } else {
      hexActive += hexes.length;
      hexes.forEach(h => activeHexSet.add(h.toLowerCase()));
    }
    varRefs += (line.match(/var\(--/g) || []).length;
  }

  // 变量覆盖情况：色值声明里有多少走了 var()
  const colorDecls = (noComment.match(/(?:^|[;{\s])(color|background|background-color|border|border-color|box-shadow|fill|stroke)\s*:/g) || []).length;
  const varInColor = (noComment.match(/(?:color|background|border|box-shadow|fill|stroke)[^;{}]*var\(--/g) || []).length;

  return {
    important, hexActive, hexFrozen, varRefs,
    uniqActive: activeHexSet.size,
    frozenLines,
    varCoverage: colorDecls ? Math.round(varInColor / colorDecls * 1000) / 10 : 0,
  };
}

const cur = analyze();

if (process.argv.includes("--update")) {
  fs.writeFileSync(BASELINE, JSON.stringify({ important: cur.important, hexActive: cur.hexActive }, null, 1), "utf8");
  console.log(`基线已更新：!important ${cur.important} / 正常区裸色 ${cur.hexActive}`);
  process.exit(0);
}

if (process.argv.includes("--report")) {
  console.log("冻结区（不可治理，仅报告）:");
  cur.frozenLines.forEach(f => console.log(`  行${f.line}  ${f.chars} 字符  含 ${f.hex} 个色值`));
  console.log(`正常区去重色值: ${cur.uniqActive}`);
  console.log(`var() 引用次数: ${cur.varRefs}   颜色声明走 var() 比例: ${cur.varCoverage}%`);
  process.exit(0);
}

let base = { important: cur.important, hexActive: cur.hexActive };
if (fs.existsSync(BASELINE)) base = JSON.parse(fs.readFileSync(BASELINE, "utf8"));

const fail = [];
if (cur.important > base.important) fail.push(`!important ${cur.important} > 基线 ${base.important}`);
if (cur.hexActive > base.hexActive) fail.push(`正常区裸色 ${cur.hexActive} > 基线 ${base.hexActive}`);

console.log(`总量：!important ${cur.important}（基线 ${base.important}） / 正常区裸色 ${cur.hexActive}（基线 ${base.hexActive}） / 冻结区裸色 ${cur.hexFrozen}（不设限） / var() 引用 ${cur.varRefs}`);
if (fail.length) { console.error("✗ 闸门未通过：\n  " + fail.join("\n  ")); process.exit(1); }
console.log("✓ 闸门通过");
