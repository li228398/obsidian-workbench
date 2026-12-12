// 构建（M1-1）
// 用法（仓根）：
//   node esbuild.config.mjs            # 开发：生成 main.js + styles.css（带 inline sourcemap）
//   node esbuild.config.mjs production # 生产：压缩、去 sourcemap
// 输出：仓根 main.js / styles.css —— 与 Obsidian 插件目录结构一致，可直接复制。
// 样式顺序固定：tokens.css 先，模块样式后；模块之间按路径字典序，保证多次构建字节一致。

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

function writeStyles() {
  const banner = "/* 由 esbuild.config.mjs 生成，不要手改；改 src/**/ *.css 后重新构建 */\n";
  const css = cssParts.map((p) => `/* ${p.replace(/\\/g, "/")} */\n` + fs.readFileSync(p, "utf8")).join("\n");
  fs.writeFileSync(path.join(root, "styles.css"), banner + css, "utf8");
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
