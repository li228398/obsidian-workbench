#!/usr/bin/env node
/**
 * 高亮块插件 · 缓存 / 扫描巡检脚本（机器验证用）
 * ------------------------------------------------------------------
 * 用途（对应测试清单「阶段 1 / 阶段 2」的 🤖机器 项）：
 *   - 遍历库内全部 .md，统计 callout / 锚点 id / 用到的主题
 *   - 读插件 data.json 的 `highlight-blocks-settings`.themes（兼容旧 `settings`），
 *     标出「孤儿主题」（文档用过但未登记）
 *   - 列出去重后的 id 集合、重复 id（幽灵块苗头）、主题分布
 *
 * 用法（在 高亮块插件仓库 目录下运行）：
 *   node scripts/highlight-audit.cjs
 *   node scripts/highlight-audit.cjs --vault "D:\路径\测试库" --data "D:\路径\测试库\.obsidian\plugins\obsidian-highlight-blocks\data.json"
 * 默认值指向开发用测试库（与 _deploy_all.cjs 的 DESKTOP 一致）。
 */
const fs = require("fs");
const path = require("path");

const DEFAULT_VAULT = "D:\\A总和插件开发仓库\\obsidian 笔记和高亮块测试库";
const DEFAULT_DATA = path.join(
  DEFAULT_VAULT,
  ".obsidian",
  "plugins",
  "obsidian-highlight-blocks",
  "data.json"
);

function parseArgs(argv) {
  const out = { vault: DEFAULT_VAULT, data: DEFAULT_DATA };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--vault") out.vault = argv[++i];
    else if (argv[i] === "--data") out.data = argv[++i];
  }
  return out;
}

// 递归收集 .md（排除 .obsidian / 隐藏目录）
function walkMd(dir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkMd(full, acc);
    else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) acc.push(full);
  }
  return acc;
}

function audit(vault, dataPath) {
  const mdFiles = walkMd(vault, []);
  // 2026-10-24 修：原先对整篇文本跑全局正则，会把**代码围栏里的测试素材**（清单文档里
  // 供用户复制的 `[!highlight-测试主题]` / `^hl-test-001` 等）也计成真实 callout/锚点/主题，
  // 制造假阳性（本次实测：2 个假孤儿主题 + 34 个假锚点）。现改为逐行扫描并跳过围栏区域，
  // 与 Obsidian 实际解析口径对齐（围栏内不是 callout）。
  const calloutRe = /^\s*> \[!highlight([^\]\|\n]*)/;
  // callout 内的锚点行带 `> ` 前缀；允许可选 `>` 与尾部标点
  const idRe = /^\s*>?\s*\^hl-([a-z0-9-]+)/;
  const inlineThemeRe = /\[theme::\s*([^\]\n]+)\]/g;
  const fenceRe = /^\s*(```|~~~)/;

  let calloutCount = 0;
  const ids = new Map(); // id -> 出现次数
  const themes = new Map(); // theme -> 出现次数
  const fileHits = [];

  for (const f of mdFiles) {
    const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
    let inFence = false;
    let fenceMark = "";
    let fileCallouts = 0;
    for (const line of lines) {
      const fm = line.match(fenceRe);
      if (fm) {
        const mark = fm[1];
        if (!inFence) {
          inFence = true;
          fenceMark = mark;
        } else if (fenceMark === mark) inFence = false;
        continue;
      }
      if (inFence) continue;
      const m = line.match(calloutRe);
      if (m) {
        fileCallouts++;
        // 主题名 = highlight 后、到 `|` 前的一段，去掉前导 `-`（与 helpers.themeNameToCalloutSuffix 归一化对齐）
        const suffix = (m[1] || "").replace(/^-/, "").split("|")[0].trim();
        if (suffix) themes.set(suffix, (themes.get(suffix) || 0) + 1);
      }
      // 内联 theme:: （先剥掉行内反引号代码段，否则清单文档里 `` `[theme:: X]` `` 这类
      // 测试素材会被当成真实用法——2026-10-24 实测的最后一个假阳性来源）
      let it;
      inlineThemeRe.lastIndex = 0;
      const lineNoCode = line.replace(/`[^`]*`/g, "");
      while ((it = inlineThemeRe.exec(lineNoCode))) {
        const tn = (it[1] || "").trim();
        if (tn) themes.set(tn, (themes.get(tn) || 0) + 1);
      }
      // 锚点 id
      const im = line.match(idRe);
      if (im) {
        const id = "hl-" + im[1];
        ids.set(id, (ids.get(id) || 0) + 1);
      }
    }
    if (fileCallouts > 0) {
      calloutCount += fileCallouts;
      fileHits.push({ f: path.relative(vault, f), n: fileCallouts });
    }
  }

  // 读主题登记
  // 2026-11-21 修正口径：设置实际存在 data.json 的 `highlight-blocks-settings` 键
  // （见 src/core/storage.ts 的 SETTINGS_KEY），旧脚本读 `dj.settings` 恒为 undefined，
  // 于是把所有用到的主题都报成「孤儿」——纯假阳性。两种键都兼容。
  let configured = [];
  try {
    const dj = JSON.parse(fs.readFileSync(dataPath, "utf8"));
    const s = dj["highlight-blocks-settings"] || dj.settings || {};
    configured = Array.isArray(s.themes) ? s.themes : [];
  } catch (e) {
    console.log(`  [warn] 无法读取 data.json（${dataPath}）：${e.message}`);
  }
  const cfgNames = new Set(configured.map((t) => t.name));

  const dupIds = [...ids.entries()].filter(([, c]) => c > 1);
  const orphanThemes = [...themes.keys()].filter((t) => !cfgNames.has(t));

  console.log("\n== 高亮块扫描巡检 ==");
  console.log(`  扫描库: ${vault}`);
  console.log(`  .md 文件数: ${mdFiles.length}`);
  console.log(`  callout 总数: ${calloutCount}`);
  console.log(`  锚点 id 总数（去重）: ${ids.size}；重复 id: ${dupIds.length}`);
  if (dupIds.length)
    console.log("    重复 id: " + dupIds.map(([id, c]) => `${id}×${c}`).join(", "));
  console.log(`  文档用到的主题数: ${themes.size}；已登记: ${cfgNames.size}`);
  console.log(`  孤儿主题（文档用过但未登记，应被 reconcile 并回）: ${orphanThemes.length}`);
  if (orphanThemes.length)
    console.log("    " + orphanThemes.join("、"));
  console.log("  含 callout 的文件数: " + fileHits.length);
  console.log("== 巡检结束 ==");
}

const { vault, data } = parseArgs(process.argv.slice(2));
audit(vault, data);
