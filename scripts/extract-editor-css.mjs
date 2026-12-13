// 从 legacy 的整份 styles.css 里，按「选择器含某个类名」切出**编辑器内装饰**需要的那几组规则。
//
// 为什么需要这个脚本：03 的正文装饰（书签标记 / 字数小签 / 重复标题波形 / 跳转闪烁）用的类
// 与视图类前缀重叠（都是 hdbm-/hdd-），通道按文件切 CSS 时切不到——装饰的样式散在 644KB 里，
// 而装饰代码本身是后来独立出来的模块，没有任何 CSS 文件与它一一对应。
//
// 规则只有一条：**顶层规则的选择器命中至少一个目标类，就整条搬过来**（含其中的 CSS 变量引用）。
// 嵌套在 @media / @supports 里的规则，命中则把整个外层块一并带上（否则响应式档位丢失）。
// 不做任何改写——切出来的字节即 legacy 字节，便于对照。

import fs from "node:fs";
import path from "node:path";

const [, , legacyCssPath, classListArg, outPath] = process.argv;
if (!legacyCssPath || !classListArg || !outPath) {
  console.error("用法：node scripts/extract-editor-css.mjs <legacy styles.css> <类名逗号分隔> <输出 css>");
  process.exit(1);
}

const WANT = new Set(
  classListArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const css = fs.readFileSync(legacyCssPath, "utf8");

/**
 * 变量前缀（可选，第 4 参）：这些自定义属性只定义在 legacy 的 `:root` / `body.theme-*` 里，
 * 而「切类规则」只切到消费方（`var(--hdbm-dash-color)`）——不把定义带上，装饰会静默回退成
 * 透明/继承色，看起来像"没生效"。凡是选择器是 `:root`/`body`/`body.theme-*` 且声明里出现
 * 这些前缀的块，整块保留。
 */
const VAR_PREFIXES = (process.argv[5] ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** 从 start（指向 `{`）起找到配对的 `}`，返回其下标（含）。跳过字符串与注释。 */
function matchBrace(src, start) {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** 选择器里是否含目标类（按 `.类名` 边界匹配，避免 hdd-wc 命中 hdd-wcx） */
function selectorHits(selector) {
  for (const cls of WANT) {
    const re = new RegExp(`\\.${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
    if (re.test(selector)) return true;
  }
  return false;
}

/** 是否为「变量定义块」：选择器是 :root / body / body.theme-*，且声明含目标变量前缀 */
function isVarBlock(head, body) {
  if (!VAR_PREFIXES.length) return false;
  const sel = head.trim();
  if (!/^(:root|body|body\.theme-(light|dark))\b/.test(sel)) return false;
  return VAR_PREFIXES.some((p) => body.includes(p));
}

const out = [];
const varOut = [];
let i = 0;
let kept = 0;
let scanned = 0;

while (i < css.length) {
  // 跳过注释与空白，捕获「选择器/at-rule 前导 + { 块」
  const braceAt = css.indexOf("{", i);
  if (braceAt < 0) break;
  const head = css.slice(i, braceAt);
  const end = matchBrace(css, braceAt);
  if (end < 0) break;
  scanned += 1;

  // @media / @supports：内部还有一层，需要递归判断
  if (/^\s*@(media|supports|container|layer)\b/.test(head)) {
    const inner = css.slice(braceAt + 1, end);
    if (selectorHits(inner)) {
      out.push(css.slice(i, end + 1).replace(/^\s+/, ""));
      kept += 1;
    }
    i = end + 1;
    continue;
  }

  // @keyframes / @font-face：装饰用不到，除非类名直接出现在名字里
  if (/^\s*@/.test(head)) {
    if (selectorHits(head)) {
      out.push(css.slice(i, end + 1).replace(/^\s+/, ""));
      kept += 1;
    }
    i = end + 1;
    continue;
  }

  if (selectorHits(head)) {
    out.push(css.slice(i, end + 1).replace(/^\s+/, ""));
    kept += 1;
  } else if (isVarBlock(head, css.slice(braceAt + 1, end))) {
    varOut.push(css.slice(i, end + 1).replace(/^\s+/, ""));
    kept += 1;
  }
  i = end + 1;
}

const header = [
  "/* 03 编辑器内装饰 · 从 legacy 03 styles.css 切出（M3-53） */",
  `/* 目标类：${[...WANT].join(" ")} */`,
  VAR_PREFIXES.length ? `/* 变量前缀：${VAR_PREFIXES.join(" ")}（定义块已前置） */` : "",
  `/* 规则数：${kept} / 全表顶层规则 ${scanned}——不做改写，字节与 legacy 一致 */`,
  "",
].filter(Boolean).join("\n");

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(
  outPath,
  header + [...varOut, ...out].join("\n\n") + "\n",
  "utf8",
);
console.log(
  `切出 ${kept} 条规则（变量块 ${varOut.length} + 类规则 ${out.length}）→ ${outPath}（${(fs.statSync(outPath).size / 1024).toFixed(1)}KB）`,
);
