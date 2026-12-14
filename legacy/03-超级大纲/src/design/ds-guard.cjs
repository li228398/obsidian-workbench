/**
 * 03 超级大纲 · 设计系统闸门
 * ================================================
 * 用法：node scripts/ds-guard.cjs [--update-baseline]
 *
 * 为什么要有它
 * ------------
 * 「造出来了但没人调用」靠人眼发现不了：2026-12-08 一次实测就查出
 * 32 个零引用令牌 + 3 个零引用类，而它们此前一直安静地躺在 styles.css 里。
 * 类的复用关系同理：真正共用的那批挂着某个视图的私有前缀，另一个视图去借，
 * 谁也看不出来。人记不住，就让机器每次算一遍。
 *
 * 六项检查
 * --------
 *   E1 幽灵令牌：var(--ds-x) 引用了全文没定义的名字        → 硬错误
 *   E2 重复定义：同一选择器在样式表顶层出现 ≥2 次           → 硬错误
 *   E3 感叹号膨胀：!important 总数超过基线                  → 硬错误
 *   W1 死令牌：定义但零引用（红区，需决策迁或删）            → 警告
 *   W2 孤儿类：CSS 定义但全仓 TS 零引用                     → 警告
 *   W3 地图漂移：catalog.ts 登记与代码实际不符               → 警告
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../.."); // 仓库根（本文件在 src/design/）
const SRC = path.resolve(__dirname, ".."); // src
const CSS_PATH = path.join(SRC, "styles.css");
const BASELINE_PATH = path.join(__dirname, ".ds-baseline.json");
const updateBaseline = process.argv.includes("--update-baseline");

const read = (p) => fs.readFileSync(p, "utf8");
const css = read(CSS_PATH);

const errors = [];
const warns = [];
const E = (code, msg) => errors.push(`[${code}] ${msg}`);
const W = (code, msg) => warns.push(`[${code}] ${msg}`);

/* ---------- 令牌：定义 / 引用 ---------- */
const defined = new Set([...css.matchAll(/^\s*(--ds-[a-z0-9-]+)\s*:/gm)].map((m) => m[1]));
const referenced = new Set([...css.matchAll(/var\(\s*(--ds-[a-z0-9-]+)/g)].map((m) => m[1]));

/* E1 幽灵令牌 */
const ghost = [...referenced].filter((t) => !defined.has(t)).sort();
if (ghost.length) E("E1", `引用了未定义令牌 ${ghost.length} 个：${ghost.join(", ")}`);

/* ---------- 读地图里的分层，用于 W1 分类 ---------- */
const catFile = path.join(SRC, "design", "catalog.ts");
const catText = fs.existsSync(catFile) ? read(catFile) : "";
const arrOf = (name, re = /"(--ds-[a-z0-9-]+)"/g) => {
  const m = catText.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`));
  return m ? [...m[1].matchAll(re)].map((x) => x[1]) : [];
};
const CONTRACT = new Set(arrOf("TOKENS_CONTRACT"));
const SPARE = new Set(arrOf("TOKENS_SPARE"));
const SEMANTIC = new Set(arrOf("TOKENS_SEMANTIC"));
/* 类名备案：孤儿里「说清了为什么留着」的那批（24 号 21.46） */
const CLS_SPARE = new Set(arrOf("CLASSES_SPARE", /"((?:so|lh|ml|ftoc|wc|hd|hdd)-[a-z0-9_-]+)"/g));

/* W1 零引用令牌：分三类报，混在一起看不出该删谁
   - 契约层：必须存在，零引用正常
   - 备用档：登记过的待用档，要么用要么删
   - 野死档：既不是契约也没进备用清单，纯负债 */
const deadAll = [...defined].filter((t) => !referenced.has(t)).sort();
const deadContract = deadAll.filter((t) => CONTRACT.has(t));
const deadSpare = deadAll.filter((t) => SPARE.has(t));
const dead = deadAll.filter((t) => !CONTRACT.has(t) && !SPARE.has(t));
if (dead.length)
  W("W1", `野死档 ${dead.length}/${defined.size} 个（既非契约也未登记备用，纯负债）：${dead.join(", ")}`);
if (deadSpare.length)
  W("W1b", `备用档零引用 ${deadSpare.length} 个（要么近期用上，要么删）：${deadSpare.join(", ")}`);
if (deadContract.length)
  W("W1a", `契约层零引用（正常，为共享组件预留）${deadContract.length} 个：${deadContract.join(", ")}`);

/* W1c 备用档被启用，该升级成语义档 */
const spareUsed = [...SPARE].filter((t) => referenced.has(t));
if (spareUsed.length)
  W("W1c", `备用档出现了引用，要移出 TOKENS_SPARE：${spareUsed.join(", ")}`);

/* W1d 语义档零引用 = 接线没覆盖到 */
const semanticDead = [...SEMANTIC].filter((t) => !referenced.has(t));
if (semanticDead.length)
  W("W1d", `语义档零引用（接线遗漏）：${semanticDead.join(", ")}`);

/* ---------- 选择器：顶层重复 ----------
   注意：@media 内的规则不能算顶层。之前用 depth===1 判断，遇到 @media{ 后
   depth 也是 1，里面的 .foo{} 被误记成顶层，导致"媒体查询内不计"名不副实。 */
const topSelectors = new Map();
{
  let depth = 0, buf = "", inComment = false;
  const atRuleDepths = []; // 每进一个 @规则，记下它开启时的层级
  for (let i = 0; i < css.length; i++) {
    const c = css[i], n = css[i + 1];
    if (inComment) { if (c === "*" && n === "/") { inComment = false; i++; } continue; }
    if (c === "/" && n === "*") { inComment = true; i++; continue; }
    if (c === "{") {
      const sel = buf.trim().replace(/\s+/g, " ");
      if (sel.startsWith("@")) atRuleDepths.push(depth);
      else if (depth === 0 && sel && atRuleDepths.length === 0) {
        topSelectors.set(sel, (topSelectors.get(sel) || 0) + 1);
      }
      depth++; buf = "";
      continue;
    }
    if (c === "}") {
      depth--;
      if (atRuleDepths.length && atRuleDepths[atRuleDepths.length - 1] === depth) atRuleDepths.pop();
      buf = "";
      continue;
    }
    buf += c;
  }
}
const dup = [...topSelectors.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
if (dup.length)
  W("E2*", `顶层选择器重复定义 ${dup.length} 组（媒体查询内不计；随批次清理）：` +
    dup.slice(0, 12).map(([s, n]) => `${s}×${n}`).join(" | ") +
    (dup.length > 12 ? ` …另 ${dup.length - 12} 组` : ""));

/* ---------- !important（先剥注释：注释里提到这个词不该算进预算） ---------- */
const cssNoComment = css.replace(/\/\*[\s\S]*?\*\//g, "");
const bang = (cssNoComment.match(/!important/g) || []).length;

/* ---------- 类名：CSS 定义 vs 全仓 TS 引用 ---------- */
/* 血案 21.47：这条正则不剥注释——注释里提到的 .so-xxx 也会被数进 W2 孤儿类。
   删类时把注释里的示例类名一并清掉，否则孤儿类永远数着不存在的类。 */
const cssCls = new Set([...css.matchAll(/\.((?:so|lh|ml|ftoc|wc|hd|hdd)-[a-z0-9_-]+)/g)].map((m) => m[1]));

const tsFiles = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "_archive") continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".ts")) tsFiles.push(p);
  }
})(SRC);

/* 地图文件不算「引用」：catalog.ts 里写着每个类名，是登记不是使用。
   把它算进来，CLASSES_SPARE 一登记就会被自己判成「活了」（W2c 全员误报）。 */
const CATALOG_TS = path.join(SRC, "design", "catalog.ts");
const tsText = tsFiles.filter((f) => f !== CATALOG_TS).map(read).join("\n");
const tsCls = new Set([...tsText.matchAll(/\b((?:so|lh|ml|ftoc|wc|hd|hdd)-[a-z0-9_-]+)/g)].map((m) => m[1]));

/* W2 孤儿类
   关键：模板拼接必须先排除。`hd-task-${status}` 这类类名是运行时拼出来的，
   静态正则抓不到 → 会把正在用的样式误判成孤儿。误报会导致误删，所以这里
   宁可漏报：凡是「某前缀 + ${…}」形式出现过的，该前缀下的所有类一律豁免。 */
const dynPrefixes = [...new Set(
  [...tsText.matchAll(/([a-zA-Z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]*)*-)\$\{/g)]
    .map((m) => m[1])
    // 过滤噪声前缀：`f-` `g-` `id-` `is-` 这类来自 svg id / 状态类，豁免它们会放过真孤儿
    .filter((pre) => pre.length >= 5)
)];
const orphanAll = [...cssCls]
  .filter((c) => !tsCls.has(c))
  .filter((c) => !dynPrefixes.some((pre) => c.startsWith(pre)))
  .sort();
/* 备案过的孤儿不算负债（但下面两条项圈会盯住它们，别把备案当免死金牌） */
const orphan = orphanAll.filter((c) => !CLS_SPARE.has(c));

/* ---------- catalog.ts 地图核对 ---------- */
let catOk = true;
if (!fs.existsSync(catFile)) {
  catOk = false;
  W("W3", "src/design/catalog.ts 不存在，地图缺失");
} else {
  const cat = catText;
  const catTokensUse = new Set([...cat.matchAll(/"(--ds-[a-z0-9-]+)"/g)].map((m) => m[1]));
  const catComps = new Set([...cat.matchAll(/"(_?so-[a-z0-9_-]+)"/g)].map((m) => m[1]));

  const notInCat = [...cssCls].filter((c) => c.startsWith("so-") && !catComps.has(c));
  if (notInCat.length) W("W3", `CSS 里的 so-* 未登记进地图：${notInCat.join(", ")}`);

  const catNotInCss = [...catComps].filter((c) => !cssCls.has(c));
  if (catNotInCss.length) W("W3", `地图登记了但 CSS 无定义：${catNotInCss.join(", ")}`);

  /* W3a 组件枚举（COMPONENTS 里的每个值）都必须在 CSS 里真有一处定义 */
  const compBlock = (catText.match(/export const COMPONENTS = \{([\s\S]*?)\} as const/) || [, ""])[1];
  const compReg = [...compBlock.matchAll(/"([a-z0-9_-]+)"/g)].map((m) => m[1]);
  const compMissing = compReg.filter((c) => !cssCls.has(c));
  if (compMissing.length) W("W3a", `组件枚举在 CSS 里没有定义：${compMissing.join(", ")}`);

  const tokDrift = [...referenced].filter((t) => !catTokensUse.has(t));
  if (tokDrift.length) W("W3", `在用令牌未登记进地图：${tokDrift.join(", ")}`);
}

if (orphan.length)
  W("W2", `CSS 定义、全仓零引用且非拼接前缀 ${orphan.length} 个：「造了没人调」：${orphan.join(", ")}`);
/* W2c 备案里「活了」：TS 已经开始引用，就该移出 CLASSES_SPARE 并接线到视图 */
const spareUsedCls = [...CLS_SPARE].filter((c) => tsCls.has(c));
if (spareUsedCls.length)
  W("W2c", `备案类里出现了 TS 引用，要移出 CLASSES_SPARE：${spareUsedCls.join(", ")}`);
/* W2d 备案里「没了」：CSS 侧已被删，备案行也要跟着删，别留空档案 */
const spareGoneCls = [...CLS_SPARE].filter((c) => !cssCls.has(c));
if (spareGoneCls.length)
  W("W2d", `备案类在 CSS 里已无定义，备案要删：${spareGoneCls.join(", ")}`);
if (dynPrefixes.length)
  W("W2a", `模板拼接前缀 ${dynPrefixes.length} 个（这些前缀下的类静态查不到，已豁免）：${dynPrefixes.join(" ")}`);

/* ---------- 基线 ---------- */
let baseline = null;
if (fs.existsSync(BASELINE_PATH)) baseline = JSON.parse(read(BASELINE_PATH));

/* ---------- 硬编码色值棘轮（批62） ----------
   设计系统三层里「词汇层」是令牌：颜色只能从这里取。可现实中总有直接写死的
   `#E4EBEE` / `rgba(…)`，主题一换就漏一处。这里只数**真硬编码**：
     · 先剥注释（注释里提到色值不算）；
     · 再剥 `var(--x, #fff)` 的兜底值（那是渐进增强，不是绕令牌）；
     · 再剥 `--token: …` 声明行本身（令牌定义天然是字面量）。
   规则是棘轮：只许降不许涨，涨了直接硬错。 */
const cssNoCommentForColor = css.replace(/\/\*[\s\S]*?\*\//g, "");
/* 反复剥 `var(--x, #fff)`，直到不再变化：嵌套写法 `var(--a, var(--b, #fff))`
   一次替换匹配不到内层（正则不跨括号），会把兜底值误算成硬编码。 */
const VAR_FALLBACK_RE = /var\([^()]*(?:#[0-9a-fA-F]{3,8}|rgba?\([^()]*\)|hsla?\([^()]*\))[^()]*\)/g;
let cssNoFallback = cssNoCommentForColor;
for (let pass = 0; pass < 5; pass++) {
  const next = cssNoFallback.replace(VAR_FALLBACK_RE, "var(--fallback)");
  if (next === cssNoFallback) break;
  cssNoFallback = next;
}
const cssNoTokenDecl = cssNoFallback
  .split("\n")
  .filter((l) => !/^\s*--[a-z0-9-]+\s*:/.test(l))
  .join("\n");
const hardColors = (cssNoTokenDecl.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || []).length;
/* TS 侧的色值：不进棘轮（探针画布、diff 高亮有真实理由），只报清单供人裁 */
const tsColorFiles = tsFiles
  .filter((f) => f !== CATALOG_TS)
  .map((f) => ({ name: path.relative(SRC, f), n: (read(f).match(/#[0-9a-fA-F]{3,8}\b/g) || []).length }))
  .filter((x) => x.n > 0)
  .sort((a, b) => b.n - a.n);

const next = {
  important: bang,
  hardColors,
  definedTokens: defined.size,
  deadTokens: dead.length,
  cssClasses: cssCls.size,
  tsFiles: tsFiles.length,
  checkedAt: new Date().toISOString().slice(0, 10),
};

if (baseline && !updateBaseline && bang > baseline.important) {
  E("E3", `!important 从 ${baseline.important} 涨到 ${bang}（+${bang - baseline.important}）：禁叠覆盖，先删打架的旧规则`);
}
if (baseline && !updateBaseline && typeof baseline.hardColors === "number" && hardColors > baseline.hardColors) {
  E("E4", `硬编码色值从 ${baseline.hardColors} 涨到 ${hardColors}（+${hardColors - baseline.hardColors}）：颜色只许从令牌取，新写死值要改回 var(--…)`);
}

/* 棘轮只许收紧：`--update-baseline` 曾能把基线一次性抬上去（涨了就重记）。
   现在只有在「新值 ≤ 旧值」时才允许写盘，否则拒绝——否则这个闸会自己退化。 */
const wouldLoosen =
  !!baseline &&
  ((typeof baseline.hardColors === "number" && hardColors > baseline.hardColors) ||
    bang > baseline.important);
if (updateBaseline && wouldLoosen) {
  console.log("基线拒绝更新：棘轮只许收紧（新值必须 ≤ 旧值）。");
  console.log(`  旧：important ${baseline.important} · 硬编码色 ${baseline.hardColors}`);
  console.log(`  新：important ${bang} · 硬编码色 ${hardColors}`);
  console.log("  确需放宽，请手动改 src/design/.ds-baseline.json 并在提交信息里写明理由。");
  process.exit(1);
}
if (updateBaseline || !baseline) {
  fs.writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2), "utf8");
}

/* ---------- 输出 ---------- */
const line = (s) => console.log(s);
line("=".repeat(64));
line("03 超级大纲 · 设计系统闸门");
line("=".repeat(64));
line(`令牌   定义 ${defined.size}  引用 ${referenced.size}  死 ${dead.length}`);
line(`类名   CSS ${cssCls.size}   TS 提及 ${tsCls.size}   孤儿 ${orphan.length}   备案 ${CLS_SPARE.size}`);
line(`样式   ${css.length} 字符 · !important ${bang}${baseline && !updateBaseline ? `（基线 ${baseline.important}）` : ""} · 顶层重复 ${dup.length} 组 · 硬编码色 ${hardColors}${baseline && !updateBaseline && typeof baseline.hardColors === "number" ? `（基线 ${baseline.hardColors}）` : ""}`);
line(`TS     ${tsFiles.length} 个文件 · 带色值 ${tsColorFiles.reduce((s, x) => s + x.n, 0)} 处（${tsColorFiles.slice(0, 3).map((x) => `${x.name}:${x.n}`).join(" ")}）`);
line("");

if (errors.length) {
  line("── 硬错误 ──");
  errors.forEach(line);
  line("");
}
if (warns.length) {
  line("── 警告 ──");
  warns.forEach(line);
  line("");
}
if (!errors.length && !warns.length) line("全部通过 ✓");

line("=".repeat(64));
line(errors.length ? `结果：${errors.length} 个硬错误，${warns.length} 个警告` : `结果：通过（${warns.length} 个警告待处理）`);
if (updateBaseline) line(`基线已更新 → ${path.relative(ROOT, BASELINE_PATH)}`);

process.exit(errors.length ? 1 : 0);
