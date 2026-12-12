// 03（超级大纲）视图搬迁通道（M2-1）
//
// 干三件事，别无其他：
//   1. 算出入口视图的**本地依赖闭包**，按原目录结构逐字节复制到 `src/modules/outline/ports/03/`；
//      相对 import 原样可用（因为结构没变），业务代码一个字都不许动 —— 这就是"只换壳子"。
//   2. 从 03 那份 660KB 的 styles.css 里，只切出被搬进来的文件真正用到的选择器，写到
//      `src/modules/outline/ports/03/port-03.css`；顺带把关联的 CSS 变量声明一起带上。
//   3. 打印报告：搬了哪些文件、切了多少条规则、有没有碰到不该碰的东西（比如 ./settings）。
//
// 用法（仓根）：
//   node scripts/port-03.mjs link-health-view.ts
//   node scripts/port-03.mjs link-health-view.ts --dry     # 只算不动盘
//
// 故意做成"可重跑"：已存在的目标文件必须与源字节一致，否则直接报错，避免有人手改了搬迁件还以为在搬。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const SRC_ROOT = path.resolve("legacy/03-超级大纲/src");
const DEST_ROOT = path.resolve("src/modules/outline/ports/03");
const LEGACY_CSS = path.resolve("legacy/03-超级大纲/src/styles.css");

const entries = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const dry = process.argv.includes("--dry");

// 绝对不许搬的东西：设置系统属于新内核，旧 settings.ts 194KB 一旦进来就等于把旧 regime 带进来
const FORBIDDEN = ["settings-migrations.ts", "main.ts"];

// 允许"被 import 但不复制"的模块：目标目录里有一份**手写 shim**替它。
// 目前只有 settings.ts —— 搬迁件只从它拿一个类型（HeadingDuplicateSettings），
// 运行期的设置值全走 bridge.settings，所以 shim 只声明类型，不带任何设置逻辑。
const SHIMMED = new Set(["settings.ts"]);

if (!entries.length) {
  console.error("用法：node scripts/port-03.mjs <相对 src 的入口文件...> [--dry]");
  process.exit(1);
}

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 12);
const rel = (abs) => path.relative(SRC_ROOT, abs).split(path.sep).join("/");

function resolveImport(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const cand of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function localImports(file) {
  const src = fs.readFileSync(file, "utf8");
  const out = [];
  for (const m of src.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
    const hit = resolveImport(file, m[1]);
    if (hit) out.push(hit);
  }
  return out;
}

function closure(entry) {
  const seen = new Set();
  const stack = [path.resolve(SRC_ROOT, entry)];
  const missing = [];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    // shim 的模块不往里追：旧 settings.ts 自己又 import 了悬浮大纲 / 编辑器工具栏 / 重链，
    // 追进去会把半个插件拖进来（实测 24 文件里 6 个是这么来的，白带 35KB CSS）。
    if (SHIMMED.has(path.basename(file))) continue;
    for (const dep of localImports(file)) if (!seen.has(dep)) stack.push(dep);
  }
  for (const file of seen) {
    const base = path.basename(file);
    if (FORBIDDEN.includes(base)) missing.push(file);
  }
  return { files: [...seen].sort(), forbidden: missing };
}

// ---------- 复制 ----------
const { files, forbidden } = closure(entries[0]);
if (forbidden.length) {
  console.error(`拒绝搬迁：闭包里出现设置系统文件 ${forbidden.map(rel).join(", ")}。`);
  console.error("这条通道只做换壳子，碰设置就得先在内核里给它开适配口子，不能直接搬。");
  process.exit(2);
}

const copied = [];
const skipped = [];
const shimmed = [];
for (const file of files) {
  if (SHIMMED.has(path.basename(file))) {
    shimmed.push(rel(file));
    const shimPath = path.join(DEST_ROOT, rel(file));
    if (!fs.existsSync(shimPath)) {
      console.error(`缺少手写 shim：${rel(file)}（应在 ${rel(shimPath)} 有一份）`);
      process.exit(4);
    }
    continue;
  }
  const target = path.join(DEST_ROOT, rel(file));
  const buf = fs.readFileSync(file);
  if (fs.existsSync(target)) {
    const old = fs.readFileSync(target);
    if (sha(old) !== sha(buf)) {
      console.error(`冲突：${rel(file)} 在目标里已存在且内容不同（源 ${sha(buf)} / 目标 ${sha(old)}）。`);
      console.error("搬迁件必须与源一致；要改行为请在视图层加适配，不要就地改搬迁件。");
      process.exit(3);
    }
    skipped.push(rel(file));
    continue;
  }
  if (!dry) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
  }
  copied.push({ file: rel(file), kb: (buf.length / 1024).toFixed(1), sha: sha(buf) });
}

// ---------- CSS 切块 ----------
// 用到的类名：只认"设计件真的会下发的类名"——带了插件自己的命名前缀，
// 或者由 createEl/addClass/toggleClass 明确写出来的。别把 ("label")/("input") 这种
// 泛词当成类名，否则会把主题样式成片拖进来（实测那种切法 422 条 117KB，切了等于没切）。
const CLASS_PREFIX = /^(?:hd|hdd|hdbm|so|lh|lrow|vc|ol)-/;
const classTokens = new Set();
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  for (const m of src.matchAll(/["'`]([a-z][a-z0-9]*(?:-[a-z0-9]+)+)["'`]/g)) {
    if (CLASS_PREFIX.test(m[1])) classTokens.add(m[1]);
  }
  for (const m of src.matchAll(/(?:cls:\s*|addClass\(\s*|toggleClass\(\s*|classList\.(?:add|toggle)\(\s*|class=")["'`]([^"'`]+)["'`]/g)) {
    for (const token of m[1].split(/\s+/)) if (token && CLASS_PREFIX.test(token)) classTokens.add(token);
  }
}

/** 把 CSS 拆成顶层片段：普通规则、@media（内含规则）、@keyframes、:root 变量块 */
function splitTopLevel(css) {
  const chunks = [];
  let i = 0;
  let depth = 0;
  let start = 0;
  let inComment = false;
  let inString = null;
  while (i < css.length) {
    const ch = css[i];
    const next = css[i + 1];
    if (inComment) {
      if (ch === "*" && next === "/") { inComment = false; i += 2; continue; }
      i += 1; continue;
    }
    if (inString) {
      if (ch === "\\") { i += 2; continue; }
      if (ch === inString) inString = null;
      i += 1; continue;
    }
    if (ch === "/" && next === "*") { inComment = true; i += 2; continue; }
    if (ch === '"' || ch === "'") { inString = ch; i += 1; continue; }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        chunks.push(css.slice(start, i + 1));
        start = i + 1;
      }
    }
    i += 1;
  }
  const tail = css.slice(start).trim();
  if (tail) chunks.push(tail);
  return chunks.map((c) => c.trim()).filter(Boolean);
}

function selectorOf(chunk) {
  const brace = chunk.indexOf("{");
  return brace < 0 ? "" : chunk.slice(0, brace).trim();
}

function classesIn(selector) {
  const out = [];
  for (const m of selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.push(m[1]);
  return out;
}

const legacyCss = fs.readFileSync(LEGACY_CSS, "utf8");
const chunks = splitTopLevel(legacyCss);

const keptRules = [];
const keptKeyframes = new Map();
const rootBlocks = [];
const keyframeRefs = new Set();

const classesInCss = new Set();
for (const chunk of chunks) for (const c of classesIn(chunk)) classesInCss.add(c);

function keepChunk(chunk) {
  const sel = selectorOf(chunk);
  if (/^@keyframes\s/.test(sel)) {
    keptKeyframes.set(sel, chunk);
    return;
  }
  if (/^@(-webkit-)?media|^@supports/.test(sel)) {
    const inner = splitTopLevel(chunk.slice(chunk.indexOf("{") + 1, chunk.lastIndexOf("}")));
    const kept = inner.filter((c) => {
      const s = selectorOf(c);
      if (/:root|^html|^body|^\.theme-/.test(s)) return false;
      const cls = classesIn(s);
      return cls.some((x) => classTokens.has(x) && classesInCss.has(x));
    });
    if (kept.length) {
      const head = chunk.slice(0, chunk.indexOf("{") + 1);
      const body = kept.join("\n");
      rootBlocks.push(`${head}\n${body}\n}`);
    }
    return;
  }
  const cls = classesIn(sel);
  if (cls.some((x) => classTokens.has(x) && classesInCss.has(x)) || /:root/.test(sel)) {
    if (/:root|^html|^body|^\.theme-/.test(sel)) {
      rootBlocks.push(chunk);
      return;
    }
    keptRules.push(chunk);
    for (const m of chunk.matchAll(/animation(?:-name)?\s*:\s*([\w-]+)/g)) keyframeRefs.add(m[1]);
  }
}

for (const chunk of chunks) keepChunk(chunk);

// 变量依赖闭包：被保留的规则里 var(--x) 用到的名字，如果 legacy 的 :root 里声明了，就得一起带上
const varDeclRe = /(--[\w-]+)\s*:/g;
const rootVarDecls = new Map();
for (const block of rootBlocks) {
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) rootVarDecls.set(m[1], m[2].trim());
}
const neededVars = new Set();
function collectVars(text) {
  for (const m of text.matchAll(/var\((--[\w-]+)/g)) neededVars.add(m[1]);
}
for (const rule of keptRules) collectVars(rule);
for (const rule of keptKeyframes.values()) collectVars(rule);
for (const rule of rootBlocks) collectVars(rule);
// 传递依赖：变量的值里也可能 var 别的变量
let grew = true;
while (grew) {
  grew = false;
  for (const name of [...neededVars]) {
    const value = rootVarDecls.get(name);
    if (!value) continue;
    for (const m of value.matchAll(/var\((--[\w-]+)/g)) {
      if (!neededVars.has(m[1])) { neededVars.add(m[1]); grew = true; }
    }
  }
}

const ownVars = [...neededVars].filter((v) => rootVarDecls.has(v));

// 只保留 :root 里真的用到的变量声明，别把整个主题搬进来
function filterRootVars(block) {
  return block.replace(/(^|[{;\s])(--[\w-]+)\s*:\s*([^;]+);/g, (whole, lead, name) =>
    ownVars.includes(name) ? whole : lead === "{" ? "{" : lead,
  ).replace(/\{\s*\}/g, "{}");
}

// 同一条规则只落一次：已经写在别的搬迁 CSS 里的规则（头卡、kit、shell 这类共享件）不再重复
const alreadyEmitted = new Set();
if (fs.existsSync(DEST_ROOT)) {
  for (const name of fs.readdirSync(DEST_ROOT)) {
    if (!name.endsWith(".css")) continue;
    for (const chunk of splitTopLevel(fs.readFileSync(path.join(DEST_ROOT, name), "utf8"))) {
      alreadyEmitted.add(chunk.replace(/\s+/g, " ").trim());
    }
  }
}
const isEmitted = (chunk) => alreadyEmitted.has(chunk.replace(/\s+/g, " ").trim());

const realRules = keptRules.filter((r) => !isEmitted(r));
const realKeyframes = [...keptKeyframes.values()].filter((c) => !isEmitted(c));
const realRoots = rootBlocks.filter((b) => /@media|@supports/.test(selectorOf(b)) && !isEmitted(b));

const cssOut = [];
cssOut.push("/* 03 搬迁件样式（由 scripts/port-03.mjs 从 legacy/03-超级大纲/src/styles.css 切出，不要手改） */");
cssOut.push(
  `/* 入口：${entries.join(", ")} · 命中类名 ${classTokens.size} 个 · 本轮新增规则 ${realRules.length} 条（族内共 ${keptRules.length} 条，其余已在别的搬迁件里） · 变量 ${ownVars.length} 个 */`,
);
if (realRules.length === 0 && realKeyframes.length === 0 && realRoots.length === 0) {
  console.log("CSS：本轮没有任何新增规则（这套样式已经搬过了），不写文件。");
}
if (ownVars.length) {
  cssOut.push(`/* 本文件自带变量：${ownVars.join(" ")} */`);
  cssOut.push(":root {");
  for (const name of ownVars) cssOut.push(`  ${name}: ${rootVarDecls.get(name)};`);
  cssOut.push("}");
}
cssOut.push(...realRules);
for (const chunk of realKeyframes) cssOut.push(chunk);
for (const block of realRoots) cssOut.push(block);

const cssText = cssOut.join("\n") + "\n";
const cssTarget = path.join(DEST_ROOT, `${path.basename(entries[0], ".ts")}.css`);
const nothingNew = realRules.length === 0 && realKeyframes.length === 0 && realRoots.length === 0;
if (!dry && !nothingNew) {
  fs.mkdirSync(path.dirname(cssTarget), { recursive: true });
  fs.writeFileSync(cssTarget, cssText, "utf8");
}

console.log(`入口 ${entries.join(", ")}`);
console.log(`闭包 ${files.length} 个文件 → 新搬 ${copied.length}，已存在且字节一致 ${skipped.length}`);
for (const c of copied) console.log(`  + ${c.file}  ${c.kb}KB  ${c.sha}`);
console.log(`CSS：类名命中 ${classTokens.size} 个，切出规则 ${keptRules.length} 条 / 关键帧 ${keptKeyframes.size} 个 / 变量 ${ownVars.length} 个 → ${(Buffer.byteLength(cssText) / 1024).toFixed(1)}KB`);
console.log(`样式落点 ${path.relative(process.cwd(), cssTarget)}${dry ? "（dry，未写盘）" : ""}`);
