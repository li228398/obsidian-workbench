/**
 * 字数口径统一（2026-12-15）的等值机检。
 *
 * 口径四条（定义见 `core/util/word-count.ts` 文件头）：
 *   1. 计数算法唯一 = countTextWords（中文字符 + 英文单词，2026-11-16 定稿一字不动）；
 *   2. 笔记场景剥 YAML frontmatter 再数（代码块保留）；
 *   3. 数据源唯一 = ExplorerWordScanner 扫描缓存（经 registry 同步给同步调用面）；
 *   4. 显示格式：short = fmtWordCount（去尾零 k/w），full = toLocaleString。
 *
 * 这份测试咬三件事：
 *   - 三份 word-count-core 薄壳与唯一实现**行为等值**（同一输入同一输出）；
 *   - 显示格式的两份对外函数（core 的 fmtWordCount 与 01/ui/components 的 fmtCount）
 *     **实现体逐字一致**（防止哪天有人只改一处，同一个数在两个视图里长不一样）；
 *   - 全 src 不许再长出第二份 countWords 实现体。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  countTextWords,
  countChineseChars,
  countEnglishWords,
  formatWordCount,
  stripFrontmatter,
  fmtWordCount,
  setTrueWords,
  getTrueWords,
  removeTrueWords,
  syncTrueWords,
} from "../core/util/word-count.ts";

import * as shell01 from "../modules/changelog/ports/01/utils/word-count-core.ts";
import * as shell02 from "../modules/knowledge/ports/02/utils/wordCountCore.ts";
import * as shell03 from "../modules/outline/ports/03/word-count-core.ts";

import { countWords as headingsCountWords } from "../core/data/headings.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

test("计数算法口径：中文按字、英文按词、混排不重不漏", () => {
  assert.equal(countTextWords("你好世界"), 4);
  assert.equal(countTextWords("hello world"), 2);
  assert.equal(countTextWords("你好 hello 世界 world"), 6);
  assert.equal(countTextWords(""), 0);
  assert.equal(countTextWords("   \n\t  "), 0);
  assert.equal(countChineseChars("中文abc中文"), 4);
  assert.equal(countEnglishWords("foo bar-baz qux"), 4);
  // 中英紧贴：各记各的，不互相吞并
  assert.equal(countTextWords("中文abc"), 3);
});

test("三份 word-count-core 薄壳与唯一实现行为等值", () => {
  const samples = ["你好世界", "hello world", "你好 hello 世界", "2026-12-15 字数口径统一！", ""];
  for (const s of samples) {
    assert.equal(shell01.countTextWords(s), countTextWords(s), `01 薄壳行为分家：${s}`);
    assert.equal(shell02.countTextWords(s), countTextWords(s), `02 薄壳行为分家：${s}`);
    assert.equal(shell03.countTextWords(s), countTextWords(s), `03 薄壳行为分家：${s}`);
    assert.equal(shell01.countWords(s, "chinese"), countChineseChars(s), `01 countWords(chinese) 分家：${s}`);
    assert.equal(shell01.countWords(s, "english"), countEnglishWords(s), `01 countWords(english) 分家：${s}`);
    assert.equal(shell02.formatWordCount(countTextWords(s)), formatWordCount(countTextWords(s)), `02 格式分家：${s}`);
    assert.equal(shell03.formatWordCount(countTextWords(s)), formatWordCount(countTextWords(s)), `03 格式分家：${s}`);
  }
  // headings 的 countWords（大纲字数）委托同一实现
  assert.equal(headingsCountWords("你好世界 hello"), countTextWords("你好世界 hello"));
});

test("显示格式两份对外函数实现体逐字一致（fmtWordCount ↔ fmtCount）", () => {
  const grab = (file: string, name: string): string => {
    const src = readFileSync(here(file), "utf8");
    const m = src.match(new RegExp(`\\bfunction ${name}\\(n: number\\): string \\{([\\s\\S]*?)\\n\\}`));
    assert.ok(m, `${file} 里抠不出 ${name} 的实现体`);
    return (m as RegExpMatchArray)[1].replace(/\r\n/g, "\n").trim();
  };
  const coreBody = grab("../core/util/word-count.ts", "fmtWordCount");
  const uiBody = grab("../modules/changelog/ports/01/ui/components.ts", "fmtCount");
  assert.equal(coreBody, uiBody, "fmtWordCount 与 fmtCount 的实现体不一致——同一个数字在两个视图会长得不一样");
});

test("显示格式行为：short 档去尾零 k/w，full 档千分位", () => {
  assert.equal(fmtWordCount(999), "999");
  assert.equal(fmtWordCount(1000), "1k");
  assert.equal(fmtWordCount(2560), "2.56k");
  assert.equal(fmtWordCount(10000), "1w", "去尾档：1.00w 是旧 bug，必须落 1w");
  assert.equal(fmtWordCount(12345), "1.24w");
  assert.equal(fmtWordCount(10239500), "1023.95w");
  assert.equal(fmtWordCount(1523), "1.53k", "用户口径：1523 → 1.53k");
  assert.equal(fmtWordCount(1503500), "150.35w", "用户口径：150.35w");
  // formatWordCount 统一走同一实现（不再有万字/截断第二套口径）
  assert.equal(formatWordCount(12345), "1.24w");
  assert.equal(formatWordCount(0), "0");
  // full 档（toLocaleString 千分位）在 01 的 explorer-stats.formatWords 里承载，见 ports 手术件
  assert.equal((12345).toLocaleString("en-US"), "12,345");
});

test("stripFrontmatter 只剥 YAML 头，正文与代码块不误伤", () => {
  assert.equal(stripFrontmatter("---\ntitle: x\n---\n正文"), "正文");
  assert.equal(stripFrontmatter("正文"), "正文");
  assert.equal(stripFrontmatter("---\n只有一半"), "---\n只有一半");
  assert.equal(countTextWords(stripFrontmatter("---\nwords: 999\n---\n你好")), 2);
});

test("真字数 registry：同步/增删查行为", () => {
  setTrueWords("a.md", 42);
  assert.equal(getTrueWords("a.md"), 42);
  setTrueWords("a.md", 43);
  assert.equal(getTrueWords("a.md"), 43, "同一路径二次写入应覆盖");
  assert.equal(getTrueWords("missing.md"), null, "未命中必须返回 null（调用方降级估算），不许返回 0");
  removeTrueWords("a.md");
  assert.equal(getTrueWords("a.md"), null, "删除后必须查不到");
  syncTrueWords(new Map([["s1.md", 7], ["s2.md", 8]]));
  assert.equal(getTrueWords("s1.md"), 7);
  assert.equal(getTrueWords("s2.md"), 8);
});

test("全 src 不许再长出第二份 countWords 实现体（防口径再分裂）", () => {
  // 只许三处：core/util/word-count.ts（唯一实现）、core/data/headings.ts（委托薄函数）、
  // 01/backends/diff.ts（legacy 冻结件里保留的对外签名，体内也已委托 countTextWords）。
  // 薄壳 ports 件是 re-export，不算实现体；其它任何文件再写 countWords 实现都算分裂。
  const allow = new Set([
    "core/util/word-count.ts",
    "core/data/headings.ts",
    "modules/changelog/ports/01/backends/diff.ts",
  ]);
  const roots = [
    here("../core"),
    here("../modules"),
  ];
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
      const p = `${dir}/${name}`;
      const st = statSync(p);
      if (st.isDirectory()) out.push(...walk(p));
      else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) out.push(p);
    }
    return out;
  };
  const offenders: string[] = [];
  for (const root of roots) {
    for (const file of walk(root)) {
      const src = readFileSync(file, "utf8");
      if (!/\bfunction countWords\s*\(/.test(src)) continue;
      const rel = file.replace(/\\/g, "/").split("/src/").pop() ?? file;
      if (allow.has(rel)) continue;
      offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, [], `这些文件里又长出了 countWords 实现体，回 core/util/word-count.ts 归口`);
});
