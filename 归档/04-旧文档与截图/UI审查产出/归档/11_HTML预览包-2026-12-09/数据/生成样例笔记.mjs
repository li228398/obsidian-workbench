/* 把 assets/js/data.js 的覆盖型数据集落成真实 .md 样例笔记。
   用途：预览包用 data.js 灌假数据；这份脚本让同一批数据在 Obsidian 里也能被三插件真实读取，
   方便「预览稿 vs 真机」对照。
   运行：node 数据/生成样例笔记.mjs   （在包根目录执行） */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/* data.js 是浏览器脚本（挂 window），Node 里补一个 window 即可直接执行 */
globalThis.window = {};
require(path.join(here, "..", "assets", "js", "data.js"));
const D = globalThis.window.PVData;

const OUT = path.join(here, "样例笔记");

/* 确定性填充文本：同一个种子 → 每次生成的文件完全一致 */
let seed = 20261209;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
const SENT = [
  "这一节先交代问题的来源，再说明为什么既有研究不足以回答它。",
  "材料主要来自三处：档案汇编、当时的报刊，以及后来整理的回忆录。",
  "需要注意的是，这里的「地区」并非地理概念，而是制度与认同的复合体。",
  "如果把时间线拉长，会发现同一批论者在不同阶段的立场并不一致。",
  "数字人文方法在这里能提供的，只是把重复出现的主题标出来。",
  "真正的难点不在于材料多少，而在于如何给「影响」一个可检验的定义。",
  "下面先看两组对照，再回到整体判断。",
  "这一段的结论会在后面几节被反复引用，所以措辞需要谨慎。"
];
function filler(n) {
  if (n <= 0) return "";
  let s = "";
  while (s.length < n) s += SENT[Math.floor(rnd() * SENT.length) % SENT.length];
  return s.slice(0, n);
}

function fm(n) {
  const tags = (n.tags || []).map(function (t) { return '"' + t + '"'; }).join(", ");
  return [
    "---",
    "author: " + n.author,
    "domain: " + n.domain,
    "book: " + n.book,
    "tags: [" + tags + "]",
    "kind: " + n.kind,
    n.starred ? "starred: true" : "starred: false",
    "---",
    ""
  ].join("\n");
}

function body(n) {
  const out = [];
  if (!n.headings.length) return "";
  n.headings.forEach(function (h) {
    out.push("#".repeat(Math.max(1, Math.min(6, h.level))) + " " + h.text);
    out.push("");
    out.push(filler(h.words));
    out.push("");
  });
  /* 链接：status 不是 ok 的写成不存在的目标，真实插件会把它当死链 */
  (n.links || []).forEach(function (l, i) {
    const target = l.status === "ok"
      ? l.to.replace(/\.md$/, "")
      : "缺失目标-" + n.name.slice(0, 8) + "-" + (i + 1);
    out.push("参见 [[" + target + "]]。");
  });
  if (n.links && n.links.length) out.push("");
  return out.join("\n");
}

function write(rel, text) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, "utf8");
}

let count = 0, bytes = 0;
D.notes.forEach(function (n) {
  let text = fm(n) + body(n);
  /* 标题里带「含代码块与表格」的那篇，补上真的代码块 / 表格 / 任务列表 */
  if (n.name.indexOf("含代码块") >= 0) {
    text += [
      "## 代码块",
      "",
      "```js",
      "const 地区 = { 名称: \"区域一体化\", 成员: 12 };",
      "console.log(地区.成员);",
      "```",
      "",
      "## 表格",
      "",
      "| 年份 | 事件 | 备注 |",
      "| --- | --- | --- |",
      "| 1957 | 条约签署 | 初始六国 |",
      "| 1973 | 首次扩大 | 新增三国 |",
      "",
      "## 任务列表",
      "",
      "- [x] 核对条约文本",
      "- [ ] 补齐 1973 年后的材料",
      "- [ ] 复核引文页码",
      ""
    ].join("\n");
  }
  write(n.path, text);
  count++; bytes += Buffer.byteLength(text, "utf8");
});

/* 预览数据里没有、只给真实插件用的链接体检样本：
   死链 / 页码引用 / 空文字链接 三类「无意义链接」都要有样本，否则那个视图永远空着 */
write("04-边界/链接体检样本.md", [
  "---",
  'tags: ["#边界", "#链接体检"]',
  "kind: edge",
  "---",
  "",
  "# 链接体检样本",
  "",
  "这一篇专门给「链接健康度 / 链接体检 / 无意义链接」三个视图提供真实样本，预览包的数据集里没有它。",
  "",
  "## 正常链接",
  "",
  "正常内链：[[单字标题]]、[[深层嵌套]]。",
  "",
  "## 死链",
  "",
  "目标已不存在：[[已删除的笔记]]、[[旧版目录/迁移前的笔记]]。",
  "",
  "## 页码引用",
  "",
  "把页码当链接用：[[第 12 页]]、[[p.34]]、[[页 7]]。",
  "",
  "## 空文字链接",
  "",
  "括号里没有文字：[[]]、[[ ]]。",
  ""
].join("\n"));

/* 说明文件 */
const t = D.totals(D.notes);
write("00_说明.md", [
  "# 覆盖型样例笔记（" + D.notes.length + " 篇 / " + t.headings + " 个标题 / 约 " + t.words.toLocaleString("en-US") + " 字）",
  "",
  "由 `数据/生成样例笔记.mjs` 从 `assets/js/data.js` 生成，**内容确定性**（固定种子），每次生成完全一致。",
  "",
  "## 覆盖了什么",
  "",
  "| 目录 | 覆盖点 |",
  "| --- | --- |",
  "| `01-长大纲/` | 240 个标题、6 层嵌套、约 48 万字（测滚动 / 树 / 密度 / 折叠） |",
  "| `02-短大纲/` | 3 个标题（测稀疏行、组头与空隙） |",
  "| `03-长文档/` | 1 个标题、约 12 万字正文（测字数统计的极值） |",
  "| `04-边界/` | 0 字 0 标题、单字标题、超长标题、emoji 与特殊字符、同名重复标题、12 层深层嵌套、代码块 / 表格 / 任务列表、零值极值 |",
  "| `05-常规/` | 24 篇常规笔记（测密度、行高、徽标、筛选） |",
  "| `06-同名/` | 3 篇同名不同路径（测重复检测与同名徽标） |",
  "| `07-短书籍/` | 3 篇书籍笔记（测四种徽标齐全的短书籍分组） |",
  "",
  "另有一篇 **不在预览数据集里** 的 `04-边界/链接体检样本.md`：专门提供死链 / 页码引用 / 空文字链接三类样本，",
  "让「链接健康度 / 链接体检 / 无意义链接」三个视图在真实插件里也有东西可看。",
  "",
  "## 怎么用",
  "",
  "1. 把整个 `样例笔记/` 目录复制到一个测试仓库里（或直接把它当仓库打开）；",
  "2. 打开三插件各自的视图，对照 `当前版/` 与 `参考版/` 的 HTML 预览；",
  "3. 预览包里的字数、标题数与这里生成的真实文件**数量一致**，但每篇的正文是模板填充，",
  "   所以「字数统计」视图里的具体数值会与预览稿有出入——这是预期的。",
  ""
].join("\n"));

console.log("生成 " + count + " 篇笔记 + 1 篇链接体检样本 + 1 份说明，共 " +
  Math.round(bytes / 1024) + " KB → " + OUT);
