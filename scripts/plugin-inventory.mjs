// 全插件模块清单生成器（豆包工作）
// 从 src 的真实注册点（视图/命令/编辑器扩展/PostProcessor/菜单/事件/设置/模态）生成审查范围。
// 用法：node scripts/plugin-inventory.mjs [--out-dir reports]
// 产物：reports/plugin-inventory.json 与 reports/plugin-inventory.md（可重复生成，按路径排序）

import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out-dir");
const outDir = path.resolve(root, outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : "reports");
const scanRoot = path.join(root, "src");

function walk(absDir, relBase = "") {
  const out = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", "__tests__"].includes(entry.name)) continue;
      if (rel === "tests") continue;
      out.push(...walk(abs, rel));
    } else if (/\.(ts|tsx|mjs|js|css)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const files = walk(scanRoot).sort();
const sourceFiles = files.filter((f) => /\.(ts|tsx|mjs|js)$/.test(f));
const contents = new Map(sourceFiles.map((f) => [f, fs.readFileSync(path.join(scanRoot, f), "utf8")]));
const linesOf = (text) => {
  const map = new Map();
  text.split(/\r?\n/).forEach((line, i) => map.set(i + 1, line));
  return map;
};
const linesCache = new Map(sourceFiles.map((f) => [f, linesOf(contents.get(f))]));

function moduleOf(file) {
  if (file === "main.ts") return "装配根";
  if (file.startsWith("modules/changelog/")) return "01 仓库变动 / 变更";
  if (file.startsWith("modules/knowledge/")) return "02 高亮块 / 知识";
  if (file.startsWith("modules/outline/")) return "03 超级大纲";
  if (file.startsWith("core/")) return "core 底座";
  if (file.startsWith("design/")) return "design 设计层";
  if (file === "settings-tab.ts") return "设置页";
  return "其他";
}

function isCommentLine(line) {
  const t = line.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
}

function lineOfIndex(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

// 常量字符串池：用于解析 X_VIEW_TYPE / 常量视图 id。
const constMap = new Map();
for (const file of sourceFiles) {
  const text = contents.get(file);
  const re = /(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*["'`]([^"'`]+)["'`]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!constMap.has(m[1])) constMap.set(m[1], m[2]);
  }
}

const views = [];
const navFile = "core/views/nav.ts";
const navViews = [];
if (contents.has(navFile)) {
  const navText = contents.get(navFile);
  const navRe = /\{\s*id:\s*["']([^"']+)["'],\s*label:\s*["']([^"']+)["'],\s*icon:\s*["'][^"']+["'],\s*side:\s*["'](main|left|right)["']/g;
  let nm;
  while ((nm = navRe.exec(navText)) !== null) {
    navViews.push({ id: nm[1], label: nm[2], side: nm[3], file: navFile, line: lineOfIndex(navText, nm.index) });
  }
}
for (const file of sourceFiles) {
  const text = contents.get(file);
  const re = /\.views\.register\(\s*(?:["'`]([^"'`]+)["'`]|([A-Za-z_$][\w$]*))/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const line = lineOfIndex(text, m.index);
    const rawId = m[1] ?? m[2];
    const id = m[1] ?? constMap.get(m[2]) ?? m[2];
    const tail = text.slice(m.index, m.index + 900);
    const labelMatch = tail.match(/\n\s*["'`]([^"'`\n]{1,40})["'`]\s*,?\s*\)\s*;/);
    views.push({ id, label: labelMatch ? labelMatch[1] : "", file, line, module: moduleOf(file) });
  }
}

function extractEnclosingBlock(text, index) {
  let start = text.lastIndexOf("{", index);
  if (start < 0 || index - start > 4000) return "";
  let depth = 0;
  let quote = "";
  let escape = false;
  for (let i = start; i < Math.min(text.length, start + 6000); i += 1) {
    const ch = text[i];
    if (quote) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") { quote = ch; continue; }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return "";
}

function extractCommandObjects(file) {
  const text = contents.get(file);
  const out = [];
  const seen = new Set();
  const re = /\bid:\s*["'`]([^"'`]+)["'`]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const line = lineOfIndex(text, m.index);
    if (isCommentLine(linesCache.get(file).get(line) ?? "")) continue;
    const block = extractEnclosingBlock(text, m.index);
    if (!block || block.length > 1600) continue;
    const name = block.match(/\bname:\s*["'`]([^"'`]+)["'`]/);
    const isCommand = /\b(?:callback|editorCallback|checkCallback|checkEditorCallback)\b/.test(block)
      || /registerCommand|addCommand/.test(block);
    if (!name || !isCommand) continue;
    const key = `${line}:${m[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: m[1], name: name[1], file, line, module: moduleOf(file), kind: /addCommand/.test(block) ? "addCommand" : "registerCommand" });
  }
  return out;
}

const commands = [];
for (const file of sourceFiles) commands.push(...extractCommandObjects(file));
commands.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id));

const dynamicCommands = [];
for (const file of sourceFiles) {
  const text = contents.get(file);
  for (const marker of ["buildNavCommandSpecs", "registerCommand(command)", "viewCommands"]) {
    const idx = text.indexOf(marker);
    if (idx >= 0) dynamicCommands.push({ marker, file, line: lineOfIndex(text, idx), module: moduleOf(file) });
  }
}

const editorPoints = [];
const postProcessors = [];
const suggests = [];
const settingsPoints = [];
const eventPoints = [];
const menus = [];
const modals = [];
const modalCounts = new Map();

for (const file of sourceFiles) {
  const text = contents.get(file);
  const lines = linesCache.get(file);
  for (const [lineNo, line] of lines) {
    if (isCommentLine(line)) continue;
    const t = line.trim();

    if (/registerEditorExtension\(|\.registerExtension\(|registerBlockRefReading\(|^\s*register\([^)]*(?:Extension|extension|Mark|flash)/.test(t)) {
      if (!/=>\s*\{?\s*$/.test(t) && !/function|interface|:\s*\(|declare|expect\(/.test(t) || /\.registerExtension\(|registerEditorExtension\(|^\s*register\(/.test(t)) {
        if (!/^\s*(?:const|let|function)\s+register\b/.test(t) && !/registerEditorExtension\(extension: unknown\)/.test(t)) {
          editorPoints.push({ file, line: lineNo, module: moduleOf(file), text: t.slice(0, 180) });
        }
      }
    }
    if (/registerMarkdownPostProcessor\(/.test(t) && !/:\s*\(|caller|interface|type |expect\(|callback:/.test(t)) {
      postProcessors.push({ file, line: lineNo, module: moduleOf(file), text: t.slice(0, 180) });
    }
    if (/registerEditorSuggest\(/.test(t) && !/:\s*\(|interface|type |callback|expect\(/.test(t)) {
      suggests.push({ file, line: lineNo, module: moduleOf(file), text: t.slice(0, 180) });
    }
    if (/addSettingTab\(|coreSettingsSection\(/.test(t) && !/function\s+coreSettingsSection|export\s+function/.test(t)) {
      settingsPoints.push({ file, line: lineNo, module: moduleOf(file), text: t.slice(0, 180) });
    }
    if (/registerEvent\(|registerDomEvent\(|registerInterval\(|\.workspace\.on\(|\.vault\.on\(|\.metadataCache\.on\(/.test(t) && !/function |interface |type |expect\(/.test(t)) {
      const evt = t.match(/\.on\(\s*["'`]([^"'`]+)["'`]/);
      eventPoints.push({ file, line: lineNo, module: moduleOf(file), event: evt ? evt[1] : "", text: t.slice(0, 160) });
    }
    if (/\.on\(\s*["'`](?:editor-menu|file-menu|files-menu)["'`]/.test(t) || /\bnew Menu\(/.test(t)) {
      const evt = t.match(/\.on\(\s*["'`]([^"'`]+)["'`]/);
      menus.push({ file, line: lineNo, module: moduleOf(file), kind: evt ? `menu-event:${evt[1]}` : "new Menu()" });
    }
    const modalRe = /\bnew\s+([A-Z][A-Za-z0-9_]*Modal)\s*\(/g;
    let mm;
    while ((mm = modalRe.exec(t)) !== null) {
      modals.push({ name: mm[1], file, line: lineNo, module: moduleOf(file) });
      modalCounts.set(mm[1], (modalCounts.get(mm[1]) ?? 0) + 1);
    }
  }
}

// 关键功能模块候选（按路径/文件名关键词归类；由真实源码文件生成，后续审查按表勾选）
const categoryRules = [
  ["原生增强", /(explorer|file-explorer|native)/i],
  ["编辑器装饰/扩展", /(decor|ruler|inline|completion|linter|editor-toolbar|heading-time-tag|floating-toc|block-command|change-ruler-command|suggest)/i],
  ["排版整理/笔记重构", /(linter|format|normalize|note-refactor|curation|refactor)/i],
  ["命令/菜单/模态", /(commands?|menu|modal|quick-capture|capture)/i],
  ["视图实现", /(views?\/|view\.tsx?$|index\.tsx$)/i],
  ["数据/索引/缓存/事件", /(store|storage|index|cache|bus|registry|migrat|schema|timeline|stats|search)/i],
];
const functionalModules = [];
for (const file of sourceFiles) {
  const base = file.split("/").pop();
  const cats = categoryRules.filter(([, re]) => re.test(file) || re.test(base)).map(([name]) => name);
  if (!cats.length) continue;
  functionalModules.push({ file, module: moduleOf(file), categories: cats, lines: contents.get(file).split(/\r?\n/).length });
}

const moduleStats = {};
for (const file of sourceFiles) {
  const mod = moduleOf(file);
  if (!moduleStats[mod]) moduleStats[mod] = { files: 0, lines: 0 };
  moduleStats[mod].files += 1;
  moduleStats[mod].lines += contents.get(file).split(/\r?\n/).length;
}

const eventNames = new Map();
for (const e of eventPoints) {
  if (!e.event) continue;
  eventNames.set(e.event, (eventNames.get(e.event) ?? 0) + 1);
}

const report = {
  generatedAt: new Date().toISOString(),
  sourceRoot: "src",
  summary: {
    sourceFiles: sourceFiles.length,
    modules: moduleStats,
    navViews: navViews.length,
    navSides: navViews.reduce((acc, v) => { acc[v.side] = (acc[v.side] ?? 0) + 1; return acc; }, {}),
    views: views.length,
    commands: commands.length,
    dynamicCommandMarkers: dynamicCommands.length,
    editorPoints: editorPoints.length,
    postProcessors: postProcessors.length,
    editorSuggests: suggests.length,
    settingsPoints: settingsPoints.length,
    eventPoints: eventPoints.length,
    menuPoints: menus.length,
    modalInstantiations: modals.length,
    distinctModals: modalCounts.size,
  },
  views,
  navViews,
  commands,
  dynamicCommands,
  editorPoints,
  postProcessors,
  editorSuggests: suggests,
  settingsPoints,
  eventNames: Object.fromEntries([...eventNames.entries()].sort((a, b) => b[1] - a[1])),
  eventPoints,
  menus,
  modals,
  modalCounts: Object.fromEntries([...modalCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
  functionalModules,
};

function mdEscape(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}
function table(headers, rows) {
  const out = [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`];
  for (const row of rows) out.push(`| ${row.map(mdEscape).join(" | ")} |`);
  return out.join("\n");
}

const md = [];
md.push("<!-- 豆包工作：全插件模块清单（由 scripts/plugin-inventory.mjs 自动生成） -->");
md.push("# 全插件模块清单（注册点扫描版）");
md.push("");
md.push(`> 生成时间：${report.generatedAt} · 扫描范围：\`src/\`（不含 \`src/tests/\`）`);
md.push("> 用途：审查不再只盯主区视图；下面每一类都应有走查项与结果记录。");
md.push("");
md.push("## 1. 总览");
md.push("");
md.push(table(["层", "源文件数", "行数"], Object.entries(moduleStats).sort((a, b) => b[1].files - a[1].files).map(([k, v]) => [k, v.files, v.lines])));
md.push("");
md.push(table(["注册点", "数量"], [
  ["导航表视图（nav.ts，用户可见入口）", navViews.length],
  ["视图注册（views.register，含融合页签保留的旧视图）", views.length],
  ["命令（addCommand / registerCommand 字面量）", commands.length],
  ["动态命令族", dynamicCommands.length],
  ["编辑器扩展注册点", editorPoints.length],
  ["MarkdownPostProcessor 注册点", postProcessors.length],
  ["EditorSuggest 注册点", suggests.length],
  ["设置注入点", settingsPoints.length],
  ["事件/定时器注册点", eventPoints.length],
  ["菜单增强点", menus.length],
  ["模态实例化", modals.length],
  ["去重后的模态类", modalCounts.size],
]));
md.push("");
md.push("## 2. 视图注册点");
md.push("");
md.push(`导航表共 ${navViews.length} 项（主区 ${report.summary.navSides.main ?? 0} / 左侧 ${report.summary.navSides.left ?? 0} / 右侧 ${report.summary.navSides.right ?? 0}）；注册表共 ${views.length} 个条目，融合页签的旧视图入口也在注册表中保留。`);
md.push("");
md.push(table(["模块", "视图 ID", "标签", "文件:行"], views.map((v) => [v.module, v.id, v.label, `${v.file}:${v.line}`])));
md.push("");
md.push("## 3. 命令注册点");
md.push("");
md.push(table(["模块", "命令 ID", "名称", "来源"], commands.map((c) => [c.module, c.id, c.name, `${c.file}:${c.line}`])));
md.push("");
md.push("动态命令族（在循环/数组里批量注册，实际条数由运行期决定）：");
md.push("");
md.push(table(["文件:行", "标记"], dynamicCommands.map((d) => [`${d.file}:${d.line}`, d.marker])));
md.push("");
md.push("## 4. 编辑器层（装饰 / 扩展 / 阅读模式 / 自动补全）");
md.push("");
md.push(table(["类型", "模块", "位置", "内容"], [
  ...editorPoints.map((p) => ["编辑器扩展", p.module, `${p.file}:${p.line}`, p.text]),
  ...postProcessors.map((p) => ["MarkdownPostProcessor", p.module, `${p.file}:${p.line}`, p.text]),
  ...suggests.map((p) => ["EditorSuggest", p.module, `${p.file}:${p.line}`, p.text]),
]));
md.push("");
md.push("## 5. 原生增强 / 菜单 / 模态");
md.push("");
md.push(`- 菜单增强点 ${menus.length} 个：`);
md.push(table(["模块", "类型", "文件:行"], menus.map((m) => [m.module, m.kind, `${m.file}:${m.line}`])));
md.push("");
md.push(`- 模态类 ${modalCounts.size} 个（按实例化次数排序）：`);
md.push(table(["模态", "实例化次数"], Object.entries(report.modalCounts)));
md.push("");
md.push("## 6. 事件、设置与生命周期");
md.push("");
md.push(table(["事件名", "出现次数"], Object.entries(report.eventNames)));
md.push("");
md.push(table(["类型", "模块", "位置", "内容"], [
  ...settingsPoints.map((p) => ["设置注入", p.module, `${p.file}:${p.line}`, p.text]),
  ...eventPoints.slice(0, 200).map((p) => ["事件/定时器", p.module, `${p.file}:${p.line}`, p.text]),
]));
if (eventPoints.length > 200) md.push(`\n> 事件注册点共 ${eventPoints.length} 条，此处只列前 200 条；完整明细见 JSON。`);
md.push("");
md.push("## 7. 关键功能模块候选（按源码路径关键词生成）");
md.push("");
md.push(table(["模块", "分类", "文件", "行数"], functionalModules.map((f) => [f.module, f.categories.join("、"), f.file, f.lines])));
md.push("");
md.push("## 8. 审查勾选口径");
md.push("");
md.push("- 视图类：按 `views` 清单逐个过前端五维 + 后端取数/缓存/事件/端口同步。");
md.push("- 编辑器层：检查装饰生命周期（刷新丢失/重现）、重复与空标题标记、阅读模式与编辑模式双通道、自动补全焦点与快捷键冲突。");
md.push("- 原生增强与模态：检查右键菜单来源、弹窗样式是否污染全局、移动端触控目标与暗色对比。");
md.push("- 功能模块：排版整理、块操作、笔记重构、索引/缓存/事件解绑按 `functionalModules` 清单逐个打勾。");
md.push("");

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "plugin-inventory.json"), JSON.stringify(report, null, 2), "utf8");
fs.writeFileSync(path.join(outDir, "plugin-inventory.md"), md.join("\n"), "utf8");
console.log(`[inventory] 导航视图 ${navViews.length} · 注册视图 ${views.length} · 命令 ${commands.length} · 编辑器点 ${editorPoints.length} · 后处理 ${postProcessors.length} · 模态类 ${modalCounts.size} · 事件 ${eventPoints.length}`);
console.log(`[inventory] 已写入 ${path.relative(root, path.join(outDir, "plugin-inventory.md"))} 与 plugin-inventory.json`);