// 构建（M1-1）
// 用法（仓根）：
//   node esbuild.config.mjs            # 开发：生成 main.js + styles.css（带 inline sourcemap）
//   node esbuild.config.mjs production # 生产：压缩、去 sourcemap
// 输出：仓根 main.js / styles.css —— 与 Obsidian 插件目录结构一致，可直接复制。
// 样式顺序固定：tokens.css 先，模块样式后；模块之间按路径字典序，保证多次构建字节一致。
// ⚠ 血案（21.22）：entry 是相对 cwd 解析的——必须在插件根跑本脚本；从 src/ 里跑会报
//   Could not resolve src/main.ts（文件没丢，是 cwd 不对）。npm run verify 整链同理在插件根跑。

import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const production = process.argv[2] === "production";
const root = process.cwd();

const cssParts = [
  "src/core/tokens/tokens.css",
  ...collectCss("src/modules"),
  ...collectCss("src/styles"),
].filter((p) => fs.existsSync(p));

function collectCss(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectCss(full));
    else if (entry.name.endsWith(".css")) out.push(full);
  }
  return out.sort();
}

/**
 * CSS 结构性修补（2026-12-13）：搬迁件按类名切片后常出现「孤立右括号」或「@media 少一个收尾」。
 * 一个未闭合的 `{` 会把 styles.css 后面所有文件都吞进同一条规则里——表现为整片视图无样式。
 * 这里逐文件修补：深度 0 的 `}` 丢弃；文件末尾按剩余深度补 `}`。跨文件绝不允许欠账。
 * 另一条同源血案（21.18）：CSS 注释必须成对——注释开头的斜杠星号丢了，结尾的星号斜杠会把
 * 中间整条规则当注释吞掉，同样表现为「样式凭空消失」。改注释先确认成对再保存。
 */
function sanitizeCss(src) {
  let out = "";
  let depth = 0;
  let inComment = false;
  let inString = null;
  let dropped = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inComment) {
      out += c;
      if (c === "*" && src[i + 1] === "/") { inComment = false; out += "/"; i++; }
      continue;
    }
    if (inString) {
      out += c;
      if (c === "\\" && i + 1 < src.length) { out += src[++i]; continue; }
      if (c === inString) inString = null;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") { inComment = true; out += "/*"; i++; continue; }
    if (c === '"' || c === "'") { inString = c; out += c; continue; }
    if (c === "{") { depth++; out += c; continue; }
    if (c === "}") {
      if (depth === 0) { dropped++; continue; }
      depth--; out += c; continue;
    }
    out += c;
  }
  const added = depth;
  if (added > 0) out += "\n" + "}".repeat(added) + "\n";
  return { css: out, dropped, added };
}

function writeStyles() {
  // 注意：注释内禁止出现 `*/` 序列（如 glob `src/**/` 里的 `*/` 会被 CSS 解析器当作注释提前闭合，
  // 曾导致文件头后第一个 :root 主令牌块被整体吞掉、所有 --wb-* 令牌在运行时失效）。用中文描述规避。
  const banner = "/* 由 esbuild.config.mjs 生成，不要手改；修改 src 目录内的 .css 后重新构建 */\n";
  const issues = [];
  let css = cssParts
    .map((p) => {
      const raw = fs.readFileSync(p, "utf8");
      const fixed = sanitizeCss(raw);
      if (fixed.dropped || fixed.added) {
        issues.push(`${p.replace(/\\/g, "/")}：丢弃孤立 } ×${fixed.dropped}，补收尾 } ×${fixed.added}`);
      }
      return `/* ${p.replace(/\\/g, "/")} */\n` + fixed.css;
    })
    .join("\n");
  if (production) {
    // P0-4 瘦身（2026-12-17）：生产态压缩 styles.css（去注释 + 空白折叠），开发态保持可读带源文件注释。
    // 源映射不保留：真机排查仍以 src 目录为准，构建产物只求加载体积小。
    css = esbuild.transformSync(css, { loader: "css", minify: true, legalComments: "none", target: "es2018" }).code;
  }
  fs.writeFileSync(path.join(root, "styles.css"), banner + css, "utf8");
  if (issues.length) console.warn("[build] CSS 修补：\n  " + issues.join("\n  "));
  return cssParts;
}

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  // 02 高亮块是 React 栈：.tsx 走 JSX 自动运行时（react-jsx），react/react-dom 打进 bundle（照 02 原仓）。
  jsx: "automatic",
  // `fs` / `path` / `os`：01 的导出件在"导出目录是库外绝对路径"时走 Node 原生写盘
  // （`ui/export.ts` / `ui/export-zip.ts` 里是真 `require("fs")`，不是我们的写法）。
  // 桌面端由 Electron 提供，运行期能解析；移动端没有 Node，那条分支会抛 —— 与旧插件同口径，
  // 属"桌面专用"能力，别在这里改成 browser 垫片假装能跑。
  external: ["obsidian", "electron", "fs", "path", "os", "@codemirror/*", "@lezer/*"],
  format: "cjs",
  platform: "browser",
  target: "es2018",
  logLevel: "info",
  define: { "process.env.WB_DEV_STYLES": JSON.stringify(production ? "0" : "1") },
  sourcemap: production ? false : "inline",
  treeShaking: true,
  minify: production,
  outfile: "main.js",
});

const parts = writeStyles();
await ctx.rebuild();
await ctx.dispose();

const kb = (p) => (fs.statSync(p).size / 1024).toFixed(1) + "KB";
console.log(`[build] ${production ? "production" : "dev"} → main.js ${kb("main.js")} · styles.css ${kb("styles.css")}`);
console.log(`[build] 样式来源：${parts.join(" → ")}`);
