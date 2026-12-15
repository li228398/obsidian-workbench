#!/usr/bin/env node
/**
 * scan-view-strings —— 从源码里抽中文文案，给图集"按代码出图"供真标题
 * 输出：设计图集/2026-12-15-图集v2/_scan.json（每文件 top 16 条中文串）
 */
import { readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";

const root = "src";
const out = {};
const RE = /["'`]([\u4e00-\u9fa5][^"'`\n]{0,14})["'`]/g;

function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(f)) {
      const src = readFileSync(p, "utf8");
      const hits = new Map();
      let m;
      while ((m = RE.exec(src))) {
        const s = m[1].trim();
        if (s.length < 2) continue;
        if (/^(确定|取消|关闭|保存|删除|添加|编辑|刷新|复制|粘贴|打开|返回|全部|更多|搜索)$/.test(s)) continue;
        hits.set(s, (hits.get(s) || 0) + 1);
      }
      if (hits.size)
        out[p.replace(/\\/g, "/")] = [...hits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([s, n]) => `${s}·${n}`);
    }
  }
}
walk(root);
writeFileSync("设计图集/2026-12-15-图集v2/_scan.json", JSON.stringify(out, null, 1), "utf8");
console.log("files", Object.keys(out).length);