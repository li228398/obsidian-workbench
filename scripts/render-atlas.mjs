#!/usr/bin/env node
/**
 * render-atlas —— 用本机 Edge 无头模式把图集每个视图页截成 PNG
 *
 * 为什么不用 PowerShell：Windows PowerShell 5.1 把 UTF-8 无 BOM 脚本当 ANSI 读，
 * 含中文路径的引号会被吃掉（已踩两次）。Node 处理路径与参数最稳。
 *
 *   node scripts/render-atlas.mjs "设计图集/2026-12-15-全视图图集"
 */
import { readdirSync, mkdirSync, existsSync, statSync, readFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const dir = resolve(process.argv[2] || "设计图集/2026-12-15-全视图图集");
const views = join(dir, "views");
const png = join(dir, "png");
mkdirSync(png, { recursive: true });

const EDGE = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((p) => existsSync(p));

if (!EDGE) {
  console.error("没找到 Edge/Chrome，无法截图");
  process.exit(1);
}

const files = readdirSync(views).filter((f) => f.endsWith(".html")).sort();
let ok = 0;
const failed = [];

for (const f of files) {
  const out = join(png, basename(f, ".html") + ".png");
  const url = pathToFileURL(join(views, f)).href;
  const r = spawnSync(
    EDGE,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--window-size=1360,1000",
      `--screenshot=${out}`,
      url,
    ],
    { stdio: "ignore", timeout: 30000 }
  );
  if (r.status === 0 && existsSync(out) && statSync(out).size > 3000) ok++;
  else failed.push(f);
}

console.log(`rendered ${ok} / ${files.length}`);
if (failed.length) console.log("failed: " + failed.join(", "));

// 顺带生成索引页（把 PNG 拼成一页，供快速评审）
const metaPath = join(dir, "meta.json");
if (existsSync(metaPath)) {
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  const groups = { changelog: "01 更好的仓库（夏）", knowledge: "02 高亮块花园（秋）", outline: "03 超级大纲（冬）", daily: "模态（日报中性灰）" };
  const section = (mod) => {
    const list = meta.filter((v) => v.module === mod);
    if (!list.length) return "";
    return `<h2 class="sec">${groups[mod]} · ${list.length} 个</h2>
<div class="atlas">
${list
  .map(
    (v) => `<a class="atlas-item" href="views/${v.id}.html" target="_blank">
  <div class="atlas-shot">${existsSync(join(png, v.id + ".png")) ? `<img src="png/${v.id}.png" alt="${v.label}">` : ""}</div>
  <div class="atlas-meta"><div class="atlas-t">${v.label}</div><div class="atlas-s">${v.id}</div>
  <div class="atlas-s" style="font-family:inherit">参考 ${v.ref} · ${v.pat}</div></div>
</a>`
  )
  .join("\n")}
</div>`;
  };
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>全视图图集 · 54 个视图参考稿</title>
<link rel="stylesheet" href="atlas.css">
<style>
body{padding:32px 36px 60px}
.sec{font-family:var(--serif);font-size:17px;margin:26px 0 12px;color:var(--ink)}
a.atlas-item{text-decoration:none;color:inherit;display:block}
.lead{max-width:760px;color:var(--ink2);font-size:13px;margin:0 0 8px}
</style></head><body>
<div class="head"><div class="head-ico">◈</div><div class="head-txt">
<h1 class="head-title">全视图图集 · 54 个视图参考稿</h1>
<p class="head-sub">同一套令牌与结构件（卡头 / 数据带 / 分组标题 / 行三段式 / 底部动作带）→ 点任意一张看原尺寸页</p>
</div><div class="head-tools"><button class="btn">v1.0 · 2026-12-15</button></div></div>
<p class="lead">用途：评审"每个视图长什么样、信息层级怎么排"。图里数字是示意，不接真实取数；施工时按《视图质感施工标准》五道闸门落地，令牌只改 <code>--vh-*</code> 一处。</p>
${section("changelog")}${section("knowledge")}${section("outline")}${section("daily")}
</body></html>`;
  (await import("node:fs")).writeFileSync(join(dir, "index.html"), html, "utf8");
  console.log("index.html 已生成");
}