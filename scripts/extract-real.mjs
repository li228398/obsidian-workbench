#!/usr/bin/env node
/**
 * extract-real —— 从真实库抽"可用素材"，给图集去幻觉
 *
 * 图集里的示例条目如果是编的（"工作/项目进展.md"），用户一眼就看出假。
 * 这里从测试库真实抽：相对路径、书名、二级标题、待办句、行内标签、字数。
 * 只抽结构信息，不抓正文段落（避免把私人内容铺进图）。
 *
 *   node scripts/extract-real.mjs "D:/A总和插件开发仓库/obsidian 笔记和高亮块测试库"
 *   → 设计图集/2026-12-15-图集v2/_real.json
 */
import { readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, extname, basename } from "node:path";

const vault = process.argv[2];
if (!vault) {
  console.error("用法: node scripts/extract-real.mjs <库根目录>");
  process.exit(1);
}
const OUT = "设计图集/2026-12-15-图集v2/_real.json";
const SKIP = /(^|[\\/])\.(obsidian|trash|git|hinote|repo-dashboard)([\\/]|$)/;

const files = [];
(function walk(d) {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (SKIP.test(p)) continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (extname(p).toLowerCase() === ".md") files.push({ p, size: st.size, mtime: st.mtimeMs });
  }
})(vault);

const rel = (p) => relative(vault, p).replace(/\\/g, "/");
const cjk = (s) => (s.match(/[\u4e00-\u9fa5]/g) || []).length;
const paths = files.map((f) => rel(f.p));

const books = [];
for (const p of paths) {
  const m = basename(p).match(/《([^》]{2,40})》/);
  if (m) books.push({ title: m[1], path: p });
}

const headings = [];
const todos = [];
const tags = new Set();
for (const f of files.slice(0, 400)) {
  const raw = readFileSync(f.p, "utf8");
  const lines = raw.split(/\r?\n/);
  for (const l of lines) {
    const h = l.match(/^#{2,3}\s+(.{2,40})$/);
    if (h && headings.length < 120) headings.push(h[1].trim());
    const t = l.match(/^\s*[-*]\s+\[ \]\s+(.{2,60})$/);
    if (t && todos.length < 80) todos.push(t[1].trim());
    for (const tg of l.match(/#[\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9/_-]{1,20}/g) || []) tags.add(tg.slice(1));
  }
}

const words = (p) => cjk(readFileSync(p, "utf8"));
const top = files.filter((f) => !/测试|人工测试清单/.test(rel(f.p)));

const out = {
  vaultName: basename(vault),
  totalNotes: files.length,
  paths: top.map((f) => rel(f.p)).slice(0, 200),
  books: books.slice(0, 60),
  headings: [...new Set(headings)].slice(0, 60),
  todos: [...new Set(todos)].slice(0, 40),
  tags: [...tags].slice(0, 40),
  wordSamples: Object.fromEntries(
    top.slice(0, 60).map((f) => [rel(f.p), Math.round(words(f.p) / 100) * 100])
  ),
};
writeFileSync(OUT, JSON.stringify(out, null, 1), "utf8");
console.log(`抽出 ${out.totalNotes} 篇 · 路径 ${out.paths.length} · 书名 ${out.books.length} · 标题 ${out.headings.length} · 待办 ${out.todos.length} · 标签 ${out.tags.length}`);
console.log("→ " + OUT);