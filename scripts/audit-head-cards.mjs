// 头部卡先量（P3-3b-0）：只读源码，统计三模块 51 个视图各自的头部形态。
//
// 为什么要有这支脚本：51 张头部卡不是同一物种 —— 01/03 有共享组件，02 是每个 React 视图
// 自己画的工具栏。要统一视觉语言，先得知道"能统一的有多少、统一不到的有多少"，
// 否则容易把 29 张自绘头部硬套成 22 张共享卡的样式，做出拼装感。
//
// 用法：node scripts/audit-head-cards.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(p, "utf8");
const has = (p, needle) => read(p).includes(needle);

function files(dir, filter) {
  return fs.readdirSync(dir).filter((n) => n.endsWith(filter));
}

const p01 = path.join(ROOT, "src/modules/changelog/ports/01/views");
const p03 = path.join(ROOT, "src/modules/outline/ports/03");
const p02 = path.join(ROOT, "src/modules/knowledge/ports/02/views");

const v01 = files(p01, "-view.ts");
const shared01 = v01.filter((n) => has(path.join(p01, n), "buildHeaderCard("));
const v03 = files(p03, "-view.ts");
const shared03 = v03.filter((n) => has(path.join(p03, n), "buildHeaderCard("));
const v02 = fs.readdirSync(p02, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const shared02 = v02.filter((d) => {
  const dir = path.join(p02, d);
  return fs.readdirSync(dir).some((n) => n.endsWith(".tsx") && has(path.join(dir, n), "buildHeaderCard("));
});

const total = v01.length + v03.length + v02.length;
const shared = shared01.length + shared03.length + shared02.length;

console.log("# 头部卡先量（源码静态统计）");
console.log("");
console.log(`| 模块 | 视图文件 | 共享头卡 | 自绘头部 |`);
console.log(`| --- | --- | --- | --- |`);
console.log(`| 01 仓库变动 | ${v01.length} | ${shared01.length} | ${v01.length - shared01.length} |`);
console.log(`| 02 知识花园 | ${v02.length} | ${shared02.length} | ${v02.length - shared02.length} |`);
console.log(`| 03 大纲与质量 | ${v03.length} | ${shared03.length} | ${v03.length - shared03.length} |`);
console.log(`| 合计 | ${total} | ${shared} | ${total - shared} |`);
console.log("");
console.log(`01 自绘：${v01.filter((n) => !shared01.includes(n)).join("、")}`);
console.log(`03 未共享：${v03.filter((n) => !shared03.includes(n)).join("、") || "无"}`);
