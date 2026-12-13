// 旧插件视图搬迁通道（M2-1 为 03 而建，M3-1 起通用化，支持 01 / 02）
//
// 干三件事，别无其他：
//   1. 算出入口视图的**本地依赖闭包**，按原目录结构逐字节复制到 `src/modules/<模块>/ports/<旧仓号>/`；
//      相对 import 原样可用（因为结构没变），业务代码一个字都不许动 —— 这就是"只换壳子"。
//   2. 从旧插件那份（或那几份）样式里，只切出被搬进来的文件真正用到的选择器，写到
//      `ports/<旧仓号>/<入口名>.css`；顺带把关联的 CSS 变量声明一起带上。
//   3. 打印报告：搬了哪些文件、切了多少条规则、有没有碰到不该碰的东西（比如 ./settings）。
//
// 用法（仓根）：
//   node scripts/port-legacy.mjs --repo 01 views/underline-view.ts
//   node scripts/port-legacy.mjs --repo 01 views/underline-view.ts --dry   # 只算不动盘
//   node scripts/port-legacy.mjs --repo 01|03 --renamespace                # 就地回填变量命名空间（M3-19）
//   node scripts/port-03.mjs link-health-view.ts                          # 03 的薄壳转发（历史命令不变）
//
// 故意做成"可重跑"：已存在的目标文件必须与源字节一致，否则直接报错，避免有人手改了搬迁件还以为在搬。

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * 三个旧仓的差异只有四处：源码根、目标模块、样式来源、类名前缀。
 * 其余流程一模一样 —— 所以只留一张表，不给每个仓抄一套脚本。
 */
const REPOS = {
  "01": {
    name: "更好的仓库",
    src: "legacy/01-更好的仓库/src",
    dest: "src/modules/changelog/ports/01",
    // 01 的样式是分片的（00-ds 令牌 + 各视图域），按文件名升序拼，与它自己的 esbuild 一致
    css: ["styles/00-ds.css", "styles/50-search.css", "styles/60-km.css", "styles/70-hub.css", "styles/75-dpr.css", "styles/76-cal.css", "styles/77-tl.css", "styles/80-cw.css", "styles/82-tag.css", "styles/84-pt.css", "styles/86-home.css", "styles/obd.css", "styles.css"],
    // 01 的类名一律 vc- 前缀；ds-* 是它自己的设计件，视图直接在用
    classPrefix: /^(?:vc|ds)-/,
    // 01 在 :root 上声明变量（含 7 个宿主同名、24 个与 03 撞名），搬进合一仓必须加命名空间
    varPrefix: "p01",
  },
  "03": {
    name: "超级大纲",
    src: "legacy/03-超级大纲/src",
    dest: "src/modules/outline/ports/03",
    css: ["styles.css"],
    classPrefix: /^(?:hd|hdd|hdbm|so|lh|lrow|vc|ol)-/,
    // 03 在 :root 上声明 106 个变量（53 个 --ds-* 与工作台核心 tokens 撞名、10 个宿主同名 --background-*/--text-* 会污染 Obsidian 皮肤）。
    // M2 期是 null（回填机制未建），M3-19 起改为 p03；已搬件用 `--renamespace` 就地回填，此后重跑也同口径。
    varPrefix: "p03",
  },
  "02": {
    name: "高亮块",
    src: "legacy/02-高亮块/src",
    dest: "src/modules/knowledge/ports/02",
    // 02 是 React 单片样式（17 个 LeafView 共用 src/views/index.tsx 一个入口）
    css: ["styles.css"],
    // 主前缀 hb-；theme-/highlight-/fm-/field-/animate-/reason-/category-/low- 是 02 自有件；is- 状态类先不纳入（避免误切宿主 is-*），首批搬运后用探针校准
    classPrefix: /^(?:hb|theme|highlight|fm|field|animate|reason|category|low)-/,
    // 02 在 :root 上声明 139 个变量（6 个宿主同名 --background-*、--forest-/--glacier-/--hb-* 等主题配色），搬进合一仓必须加命名空间
    varPrefix: "p02",
    // 02 是目录式 React 聚合：views/index.tsx re-export 全部 17 个视图壳类，而每个壳类又反向
    // import '../index' 拿 VIEW_TYPE 常量与类型 —— 双向耦合让任何单视图闭包都传染到 340 文件。
    // 合一仓的视图注册走 ViewRegistry + factory，不需要这层 re-export，故把 views/index.tsx 顶成 shim
    //（只留 17 个 *_VIEW_TYPE 常量 + 类型 + isMobile/registerViewType），切断传染。见 docs/45。
    shims: ["views/index.tsx", "registerCommands.ts"],
  },
};

const argv = process.argv.slice(2);
const repoArgIdx = argv.indexOf("--repo");
const repoId = repoArgIdx >= 0 ? argv[repoArgIdx + 1] : "03";
const REPO = REPOS[repoId];
if (!REPO) {
  console.error(`未知的旧仓编号 ${repoId}（可选：${Object.keys(REPOS).join(" / ")}）`);
  process.exit(1);
}

const SRC_ROOT = path.resolve(REPO.src);
const DEST_ROOT = path.resolve(REPO.dest);
const LEGACY_CSS_FILES = REPO.css.map((f) => path.resolve(REPO.src, f)).filter((f) => fs.existsSync(f));
if (!LEGACY_CSS_FILES.length) {
  console.error(`找不到 ${REPO.name} 的样式文件，检查 REPOS 表`);
  process.exit(1);
}
const LEGACY_CSS = LEGACY_CSS_FILES.map((f) => `/* ===== ${path.basename(f)} ===== */\n${fs.readFileSync(f, "utf8")}`).join("\n");

const entries = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--repo");
const dry = argv.includes("--dry");
const renamespace = argv.includes("--renamespace");

// 绝对不许搬的东西：设置系统属于新内核，旧 settings.ts 194KB 一旦进来就等于把旧 regime 带进来
const FORBIDDEN = ["settings-migrations.ts", "main.ts"];

// 允许"被 import 但不复制"的模块：目标目录里有一份**手写 shim**替它。
// 目前只有 settings.ts —— 搬迁件只从它拿一个类型（HeadingDuplicateSettings），
// 运行期的设置值全走 bridge.settings，所以 shim 只声明类型，不带任何设置逻辑。
const SHIMMED = new Set(["settings.ts"]);

if (renamespace) {
  renamespaceDest();
  process.exit(0);
}

if (!entries.length) {
  console.error("用法：node scripts/port-legacy.mjs --repo 01|03 <相对 src 的入口文件...> [--dry]");
  console.error("回填：node scripts/port-legacy.mjs --repo 01|03 --renamespace");
  process.exit(1);
}

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 12);
const rel = (abs) => path.relative(SRC_ROOT, abs).split(path.sep).join("/");

/**
 * 已知的「就地适配件」（M3-52 起）：这些搬迁件被有意改过（合一适配），
 * 与 legacy 字节不一致是**预期**，通道不该判冲突、也不该覆盖。
 *
 * 清单与 `src/tests/ports.test.ts` 的 ADAPTED 保持同一份——
 * 那边有断言逐条核对「目标里确有该文件且确实与源不同」，
 * 这边只负责「重跑通道时不炸、不覆盖」。加新条目时两处都要加。
 */
const ADAPTED = new Set([
  "02/cache/fileUtils.ts", // M3-42 缓存收敛：新增 getCacheDirPath，缓存根唯一出口
  "02/services/date-range.ts", // M3-41 日志三合一顺手收编：改为 re-export core/util/date-range
  "02/services/diagnosticService.ts", // M3-41 日志三合一：recordDiagnostic 改薄壳转 runtime-log；M3-52 补 pushDiagnosticContext
  "03/bookmark-store.ts", // M3-42 缓存收敛：收藏库备份落 cache/outline，不再落插件根
  "03/error-log.ts", // M3-41 日志三合一：存储下沉 core，本文件只留兼容壳
  "01/core/audit-log.ts", // M3-44 缓存根迁出库根：audit.json 落 cache/changelog（新增 changelogCacheDir 引用）
  "01/core/chronicle.ts", // M3-44 缓存根迁出库根：编年史目录默认 cache/changelog/chronicle
  "01/core/log.ts", // M3-41 日志三合一：存储下沉 core/log，本文件只留 ErrorLogManager 兼容壳
  "01/ui/error-log-panel.ts", // M3-41 日志三合一：面板转开 core/log/log-panel.ts
  "01/core/date-range.ts", // M3-41 日志三合一顺手收编：改为 re-export core/util/date-range
  "01/core/reading-session.ts", // M3-44 缓存根迁出库根：reading-sessions 落 cache/changelog
  "01/ui/fragment-index.ts", // M3-44 缓存根迁出库根：fragment-index.json 落 cache/changelog
  "01/core/doc-dup-cache.ts", // M3-44 缓存根迁出库根：doc-dup-cache.json 落 cache/changelog
  "01/core/search-cache-store.ts", // M3-44 缓存根迁出库根：search-cache 落 cache/changelog
  "01/events.ts", // M3-44 缓存根迁出库根：事件台账默认落 cache/changelog
  "01/ui/block-ref-inline.ts", // M3-44 缓存根迁出库根：blockref-snapshots.json 落 cache/changelog
  "01/ui/completion-suggest.ts", // M3-54 缓存根迁出库根：vault-words.json 落 cache/changelog
]);

// 判定某文件是否被 shim 顶替：先查全局 SHIMMED（按 basename，如 settings.ts），
// 再查本仓 REPO.shims（按相对 src 的路径，如 02 的 views/index.tsx——按 basename 会误伤所有 index.tsx）。
const isShim = (file) => SHIMMED.has(path.basename(file)) || (REPO.shims ?? []).includes(rel(file));

function resolveImport(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  // 02 的 import 常带显式 .ts / .tsx 后缀（allowImportingTsExtensions），直接查本体；
  // 否则下面再追加 .ts 会变成 `earthquake.ts.ts` 永远解析失败（M3-26 实测漏搬
  // earthquake.ts / metricThresholds.ts / ModalBackdrop.tsx 三个真值依赖）。
  if (/\.(ts|tsx)$/.test(spec) && fs.existsSync(base)) return base;
  for (const cand of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

/**
 * 变量命名空间（M3-1，只对配了 `varPrefix` 的旧仓生效）。
 *
 * 为什么非要改名：01 把一整块变量声明在 `:root` 上，其中
 *   · 7 个是**宿主同名**的（--background-primary / --text-normal / --background-modifier-border ...）——
 *     旧插件就一个插件、改的是全局，无感；搬进合一仓就是在别人的皮肤上刷墙，02/03 与整个 Obsidian 都会跟着变；
 *   · 24 个 `--vc-*` 与 03 已搬件**同名不同值**（--vc-space-1/2/4/6/8/10/12/14/16/20、--vc-radius-*、--vc-fs-*、--vc-lh-reading），
 *     谁后加载谁赢，等于让两个旧插件在暗处抢变量。
 *
 * 做法：把**本仓自己声明过**的变量名统一加 `--p01-` 前缀，声明与 `var()` 引用一起改，
 * 语义与旧插件内部完全一致（自洽），对外零泄漏；宿主变量（没被旧仓声明的）一个不碰。
 */
/** 按 own 集合 + 前缀生成重命名函数（声明与 var() 引用一起改，own 之外的变量原样透传）。 */
function makeVarRenamer(own, ns) {
  return (text) =>
    text
      .replace(/(^|[;{\s])(--[\w-]+)(\s*:)/g, (w, lead, name, colon) =>
        own.has(name) ? `${lead}--${ns}-${name.slice(2)}${colon}` : w,
      )
      .replace(/var\(\s*(--[\w-]+)/g, (w, name) => (own.has(name) ? `var(--${ns}-${name.slice(2)}` : w));
}

function namespaceVars(text) {
  const ns = REPO.varPrefix;
  if (!ns) return text;
  // 只改"这批输出里真的声明了"的名字：没声明的名字是宿主提供，必须原样透传
  const own = new Set();
  for (const m of text.matchAll(/(^|[;{\s])(--[\w-]+)\s*:/g)) own.add(m[2]);
  return makeVarRenamer(own, ns)(text);
}

/**
 * 变量命名空间回填（M3-19）：对已搬进 dest 的 CSS 就地加 `--<prefix>-` 前缀。
 * 给 M2 期（varPrefix 机制引入前）搬完、却一直裸名的旧仓收尾用；own 集合取**整个 dest 目录**，
 * 因为分片搬运时变量声明与 var() 引用常不在同一个 CSS 文件里，只按单文件会漏掉跨文件引用。
 * 只改 CSS，不碰 .ts：已核对 03 的 .ts 仅一处字符串变量 `--vc-leaf-h`（动态属性、不在 own 集合，无需改）。
 */
function renamespaceDest() {
  const ns = REPO.varPrefix;
  if (!ns) {
    console.error(`${REPO.name} 未配 varPrefix，无需回填。`);
    process.exit(1);
  }
  if (!fs.existsSync(DEST_ROOT)) {
    console.error(`dest 不存在：${DEST_ROOT}`);
    process.exit(5);
  }
  const cssFiles = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".css")) cssFiles.push(p);
    }
  })(DEST_ROOT);
  const own = new Set();
  for (const f of cssFiles) {
    const t = fs.readFileSync(f, "utf8");
    for (const m of t.matchAll(/(^|[;{\s])(--[\w-]+)\s*:/g)) own.add(m[2]);
  }
  const rename = makeVarRenamer(own, ns);
  let changed = 0;
  for (const f of cssFiles) {
    const t = fs.readFileSync(f, "utf8");
    const out = rename(t);
    if (out !== t) {
      fs.writeFileSync(f, out);
      changed++;
    }
  }
  console.log(`[renamespace] ${REPO.name} · ${cssFiles.length} 个 CSS · 声明 ${own.size} 个变量 · 加 --${ns}- 前缀 · 改写 ${changed} 个文件`);
}

/**
 * 本地依赖，**只算会被打进包的**。
 *
 * 关键：01 的视图几乎全都 `import type { ... } from "../main"`，那是编译期就擦掉的类型引用，
 * 追进去会把 main.ts（132KB）连整棵依赖树一起拖进来（实测每个视图的闭包都会从 10 文件涨到 315 文件 / 5.2MB）。
 * 所以 `import type ... from` 与 `export type ... from` 一律不追；`import { type X, y }` 这种混合写法按真依赖算（安全侧）。
 */
function localImports(file) {
  const src = fs.readFileSync(file, "utf8");
  const out = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?[^;=]*?from\s+['"](\.[^'"]+)['"]/g)) {
    if (m[2]) continue; // 纯类型导入：擦掉，不进包
    const hit = resolveImport(file, m[3]);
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
    if (isShim(file)) continue;
    // 已适配件同样不追（M3-52）：它们的依赖早已被重定向到内核，
    // 追进去会把被内核接管掉的旧件（如 diagnosticStore）又拖回 ports。
    if (ADAPTED.has(`${repoId}/${rel(file)}`)) continue;
    for (const dep of localImports(file)) if (!seen.has(dep)) stack.push(dep);
  }
  for (const file of seen) {
    const base = path.basename(file);
    if (FORBIDDEN.includes(base)) missing.push(file);
  }
  return { files: [...seen].sort(), forbidden: missing };
}

// ---------- 复制 ----------
/**
 * 闭包要算**所有入口**的并集。
 *
 * 这里原来是 `closure(entries[0])` —— 多入口时只有第一个真的算闭包，后面的入口全靠
 * "碰巧在第一个的依赖里"才被搬。首个撞上的反例（M3-17B）：`ui/export-preview.ts` 只被
 * `import type`（擦掉、不追）和 `await import("./export-preview")`（动态导入、正则不匹配）引用，
 * 于是它既不在 staging-view 的闭包里，也没人替它算 —— **13 个入口只搬了 12 个，日志还照样打 13 个**。
 * 这类"静默漏文件"最伤：视图能编译、能开，点开导出预览才炸。
 */
const closures = entries.map((e) => closure(e));
const forbidden = closures.flatMap((c) => c.forbidden);
const files = [...new Set(closures.flatMap((c) => c.files))].sort();
if (forbidden.length) {
  console.error(`拒绝搬迁：闭包里出现设置系统文件 ${[...new Set(forbidden.map(rel))].join(", ")}。`);
  console.error("这条通道只做换壳子，碰设置就得先在内核里给它开适配口子，不能直接搬。");
  process.exit(2);
}

const copied = [];
const skipped = [];
const shimmed = [];
const adapted = [];
for (const file of files) {
  if (isShim(file)) {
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
    // 已知适配件：字节不同是预期的，跳过（不覆盖、不判冲突）
    if (ADAPTED.has(`${repoId}/${rel(file)}`)) {
      adapted.push(rel(file));
      continue;
    }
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
const CLASS_PREFIX = REPO.classPrefix;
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
  // 选择器前面常挂一段说明性注释（`/* G5 外壳两档… */ body { … }`），不剥掉的话
  // `^body` / `:root` 这类判定全部落空 —— 01 的 --vc-danger 就是这么漏掉的。
  return brace < 0 ? "" : chunk.slice(0, brace).replace(/\/\*[\s\S]*?\*\//g, "").trim();
}

function classesIn(selector) {
  const out = [];
  for (const m of selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.push(m[1]);
  return out;
}

const legacyCss = LEGACY_CSS;
const chunks = splitTopLevel(legacyCss);

const keptRules = [];
const keptKeyframes = new Map();
const rootBlocks = [];
// `body` / `html` / `.theme-*` 这类"全局宿主选择器"块：只收它的**自定义属性声明**，
// 别的一律丢掉。01 的整套主题（字体、纸纹、图标色）就写在 `body{...}` 里，
// 不带它进来视图会静默掉样式（var() 无兜底 → 该条声明整条失效）；带整块进来又会改掉整个 Obsidian 的皮肤。
const themeBlocks = [];
const keyframeRefs = new Set();

/** 只留块里的 --var: value; 声明，其余属性一概丢掉；一条都没有就返回 null */
function varOnlyChunk(chunk) {
  const open = chunk.indexOf("{");
  const head = chunk.slice(0, open).trim();
  const body = chunk.slice(open + 1, chunk.lastIndexOf("}"));
  const decls = [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => `  ${m[1]}: ${m[2].trim()};`);
  return decls.length ? `${head} {\n${decls.join("\n")}\n}` : null;
}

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
  const isHostScoped = /^(?:html|body)\b|^\.theme-/.test(sel.trim());
  if (cls.some((x) => classTokens.has(x) && classesInCss.has(x)) || /:root/.test(sel) || isHostScoped) {
    if (/:root/.test(sel)) {
      rootBlocks.push(chunk);
      return;
    }
    if (/^(?:html|body)\b|^\.theme-/.test(sel.trim())) {
      const narrowed = varOnlyChunk(chunk);
      if (narrowed) themeBlocks.push(narrowed);
      return;
    }
    keptRules.push(chunk);
    for (const m of chunk.matchAll(/animation(?:-name)?\s*:\s*([\w-]+)/g)) keyframeRefs.add(m[1]);
  }
}

for (const chunk of chunks) keepChunk(chunk);

// 变量依赖闭包：被保留的规则里 var(--x) 用到的名字，如果 legacy 的 :root / body 主题层里声明了，就得一起带上
const rootVarDecls = new Map();
const themeVarDecls = new Map();
for (const block of rootBlocks) {
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) rootVarDecls.set(m[1], m[2].trim());
}
for (const block of themeBlocks) {
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) themeVarDecls.set(m[1], m[2].trim());
}
// 一个变量可能只在 body 主题层里声明（值随主题变），查值时要两个池子一起看
const declPool = new Map([...themeVarDecls, ...rootVarDecls]);
const neededVars = new Set();
function collectVars(text) {
  for (const m of text.matchAll(/var\((--[\w-]+)/g)) neededVars.add(m[1]);
}
for (const rule of keptRules) collectVars(rule);
for (const rule of keptKeyframes.values()) collectVars(rule);
for (const rule of rootBlocks) collectVars(rule);
for (const rule of themeBlocks) collectVars(rule);
// 传递依赖：变量的值里也可能 var 别的变量
let grew = true;
while (grew) {
  grew = false;
  for (const name of [...neededVars]) {
    const value = declPool.get(name);
    if (!value) continue;
    for (const m of value.matchAll(/var\((--[\w-]+)/g)) {
      if (!neededVars.has(m[1])) { neededVars.add(m[1]); grew = true; }
    }
  }
}

const ownVars = [...neededVars].filter((v) => rootVarDecls.has(v));
// body / .theme-* 主题层里真正被用到的变量：单独成块输出，保留原来的选择器，主题切换才不会串
const ownThemeVars = new Set([...neededVars].filter((v) => themeVarDecls.has(v)));
const realThemeBlocks = themeBlocks
  .map((block) => {
    const open = block.indexOf("{");
    const kept = [...block.slice(open + 1, block.lastIndexOf("}")).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
      .filter((m) => ownThemeVars.has(m[1]))
      .map((m) => `  ${m[1]}: ${m[2].trim()};`);
    return kept.length ? `${block.slice(0, open).trim()} {\n${kept.join("\n")}\n}` : null;
  })
  .filter(Boolean);

// 只保留 :root 里真的用到的变量声明，别把整个主题搬进来
function filterRootVars(block) {
  return block.replace(/(^|[{;\s])(--[\w-]+)\s*:\s*([^;]+);/g, (whole, lead, name) =>
    ownVars.includes(name) ? whole : lead === "{" ? "{" : lead,
  ).replace(/\{\s*\}/g, "{}");
}

// 同一条规则只落一次：已经写在别的搬迁 CSS 里的规则（头卡、kit、shell 这类共享件）不再重复
//
// **比较前必须先抹掉变量命名空间前缀**（M3-5 修）：老文件里的规则长这样
// `color: var(--p01-vc-fs-md)`，而本次跑出来的候选块还是 `var(--vc-fs-md)`
// —— 只要规则里带 var()，两边就永远对不上，去重静默失效。
// 实测：01 的 6 个搬迁件 CSS 里曾有 **334 个重复规则块**（最多重复 6 次，都是空状态/头卡这类共享件）。
// 所以 both sides 都归一到"无前缀"再比。
const canonChunk = (chunk) => {
  let t = chunk.replace(/\s+/g, " ").trim();
  if (REPO.varPrefix) t = t.replace(new RegExp(`--${REPO.varPrefix}-`, "g"), "--");
  return t;
};
const alreadyEmitted = new Set();
if (fs.existsSync(DEST_ROOT)) {
  for (const name of fs.readdirSync(DEST_ROOT)) {
    if (!name.endsWith(".css")) continue;
    for (const chunk of splitTopLevel(fs.readFileSync(path.join(DEST_ROOT, name), "utf8"))) {
      alreadyEmitted.add(canonChunk(chunk));
    }
  }
}
const isEmitted = (chunk) => alreadyEmitted.has(canonChunk(chunk));

const realRules = keptRules.filter((r) => !isEmitted(r));
const realKeyframes = [...keptKeyframes.values()].filter((c) => !isEmitted(c));
const realRoots = rootBlocks.filter((b) => /@media|@supports/.test(selectorOf(b)) && !isEmitted(b));
const realThemes = realThemeBlocks.filter((b) => !isEmitted(b));

const cssOut = [];
cssOut.push(`/* ${repoId} ${REPO.name}搬迁件样式（由 scripts/port-legacy.mjs 从 ${REPO.src} 的样式切出，不要手改） */`);
cssOut.push(
  `/* 入口：${entries.join(", ")} · 命中类名 ${classTokens.size} 个 · 本轮新增规则 ${realRules.length} 条（族内共 ${keptRules.length} 条，其余已在别的搬迁件里） · 变量 ${ownVars.length} + ${ownThemeVars.size} 个 */`,
);
if (realRules.length === 0 && realKeyframes.length === 0 && realRoots.length === 0) {
  console.log("CSS：本轮没有任何新增规则（这套样式已经搬过了），不写文件。");
}
if (ownVars.length) {
  const label = ownVars.map((v) => (REPO.varPrefix ? `--${REPO.varPrefix}-${v.slice(2)}` : v));
  const note = REPO.varPrefix ? `（已加 --${REPO.varPrefix} 命名空间，防与宿主/别的旧仓撞名）` : "";
  cssOut.push(`/* 本文件自带变量${note}：${label.join(" ")} */`);
  cssOut.push(":root {");
  for (const name of ownVars) cssOut.push(`  ${name}: ${rootVarDecls.get(name)};`);
  cssOut.push("}");
}
// 主题层变量：选择器原样保留（.theme-dark body 之类），只留被用到的变量声明，绝不带别的属性
cssOut.push(...realThemes);
cssOut.push(...realRules);
for (const chunk of realKeyframes) cssOut.push(chunk);
for (const block of realRoots) cssOut.push(block);

const cssText = namespaceVars(cssOut.join("\n") + "\n");
// 目录式入口（02 的 views/XxxView/index.tsx）的 basename 都是 index.tsx，若照 basename 命名
// 会全部撞成 index.tsx.css、后搬的覆盖先搬的（M3-25 实测：FriendView 覆盖了灯塔检索的 CSS）。
// 目录式入口用**父目录名**（视图名），文件式入口照旧用 basename —— 和 01/03 每视图一个 CSS 对齐。
const rawBase = path.basename(entries[0]);
const cssBase = /^index\.(ts|tsx)$/.test(rawBase)
  ? path.basename(path.dirname(entries[0]))
  : rawBase.replace(/\.(ts|tsx)$/, "");
const cssTarget = path.join(DEST_ROOT, `${cssBase}.css`);
const nothingNew = realRules.length === 0 && realKeyframes.length === 0 && realRoots.length === 0;
if (!dry && !nothingNew && classTokens.size > 0) {
  fs.mkdirSync(path.dirname(cssTarget), { recursive: true });
  fs.writeFileSync(cssTarget, cssText, "utf8");
}

console.log(`入口 ${entries.join(", ")}`);
console.log(`闭包 ${files.length} 个文件 → 新搬 ${copied.length}，已存在且字节一致 ${skipped.length}${adapted.length ? `，已知适配件跳过 ${adapted.length}（${adapted.join(", ")}）` : ""}`);
for (const c of copied) console.log(`  + ${c.file}  ${c.kb}KB  ${c.sha}`);
console.log(`CSS：类名命中 ${classTokens.size} 个，切出规则 ${keptRules.length} 条 / 关键帧 ${keptKeyframes.size} 个 / 变量 ${ownVars.length} 个 → ${(Buffer.byteLength(cssText) / 1024).toFixed(1)}KB`);
console.log(`样式落点 ${path.relative(process.cwd(), cssTarget)}${dry ? "（dry，未写盘）" : ""}${!dry && nothingNew && classTokens.size > 0 ? "（**未写盘**：这套规则已在别的搬迁件里，见上一行）" : ""}`);
