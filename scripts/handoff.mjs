#!/usr/bin/env node
/**
 * handoff —— 一条命令打印"现在什么状态"，替代让 agent 手敲 6 条命令
 *
 * 只读，不写任何文件。输出控制在 40 行以内，保证"看一眼就能接手"。
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const UP = resolve(ROOT, "..");

const gitBin = (() => {
  for (const c of ["git", "C:/Program Files/Git/cmd/git.exe", "C:/Program Files (x86)/Git/cmd/git.exe"]) {
    try {
      execFileSync(c, ["--version"], { stdio: "ignore" });
      return c;
    } catch {}
  }
  return null;
})();

const git = (...args) => {
  if (!gitBin) return "";
  try {
    return execFileSync(gitBin, ["-C", ROOT, ...args], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};

const md5 = (p) =>
  existsSync(p) ? createHash("md5").update(readFileSync(p)).digest("hex").slice(0, 12) : "MISSING";

const line = (s = "") => console.log(s);
line("─".repeat(64));
line("交接状态 · 一条命令版（npm run handoff）");
line("─".repeat(64));

// 1) 现在一行
const snap = join(UP, "交接快照.md");
if (existsSync(snap)) {
  const txt = readFileSync(snap, "utf8");
  const m = txt.match(/## 1\. 现在一行\s*\n+([\s\S]*?)(?:\n##|$)/);
  if (m) {
    line("【现在】");
    line(
      m[1]
        .trim()
        .split(/\r?\n/)
        .map((s) => "  " + s.replace(/^>\s*/, ""))
        .join("\n")
    );
  }
} else {
  line("【现在】没找到 ../交接快照.md");
}

// 2) git 事实
const head = git("rev-parse", "--short", "HEAD");
// 比 origin/main..HEAD 稳：不依赖本地是否还有该 ref
const ahead = git("rev-list", "--count", "HEAD", "--not", "--remotes=origin");
const dirty = git("status", "--porcelain");
line("");
line(`【git】HEAD ${head || "?"} · 领先远程 ${ahead || "?"} 个提交 · 未提交 ${dirty ? dirty.split("\n").length : 0} 项`);
if (dirty) line("  " + dirty.split("\n").slice(0, 3).join("\n  "));

// 3) 部署一致性
const targets = [
  "D:/A总和插件开发仓库/obsidian 笔记和高亮块测试库/.obsidian/plugins/obsidian-workbench",
  "D:/A总和插件开发仓库/移动端便捷复制插件包/obsidian-workbench",
];
const local = { js: md5(join(ROOT, "main.js")), css: md5(join(ROOT, "styles.css")) };
line("");
line(`【部署】仓根 main.js ${local.js} / styles.css ${local.css}`);
for (const t of targets) {
  const js = md5(join(t, "main.js"));
  const css = md5(join(t, "styles.css"));
  const ok = js === local.js && css === local.css;
  line(`  ${ok ? "✔" : "✘"} ${t.split("/").slice(-2, -1)[0]}  ${js} / ${css}`);
}

// 4) 白底存量
const baseFile = join(ROOT, ".css-white-baseline.json");
if (existsSync(baseFile)) {
  const base = JSON.parse(readFileSync(baseFile, "utf8"));
  const total = Object.values(base).reduce((s, v) => s + (v.count || 0), 0);
  const worst = Object.entries(base)
    .filter(([, v]) => (v.count || 0) > 0)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 3);
  line("");
  line(`【禁白】存量 ${total} 处（只许降）；最多：` + worst.map(([k, v]) => `${k.split("/").pop()} ${v.count}`).join(" · "));
}

// 5) 未决（从快照 §4 抓，最多 4 行）
if (existsSync(snap)) {
  const txt = readFileSync(snap, "utf8");
  const m = txt.match(/## 4\. 未决[^\n]*\n+([\s\S]*?)(?:\n##|$)/);
  if (m) {
    line("");
    line("【未决】");
    for (const l of m[1].trim().split(/\r?\n/).filter(Boolean).slice(0, 5)) line("  " + l);
  }
}

line("");
line("下一步：按 视图质感施工标准 §零 五道闸门走；动样式前 npm run csslint。");