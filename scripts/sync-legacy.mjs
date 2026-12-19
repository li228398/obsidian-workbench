// 双 TS 同步助手（P0-3 · 2026-12-17）
// 背景：src/modules/<模块>/ports/<旧仓编号>/ 下的搬迁件与 legacy/<旧仓名>/src/ 同名文件逐字节互锁
//       （由 src/tests/ports.test.ts 守门）。直接改其中一边容易漏同步另一边。
// 用法（仓根）：
//   node scripts/sync-legacy.mjs              只检查，列出不同步的搬迁件（有差异退出码 1）
//   node scripts/sync-legacy.mjs --to-legacy  把 ports 侧内容同步到 legacy（默认修复方向：ports 是新家）
//   node scripts/sync-legacy.mjs --to-ports   把 legacy 内容同步到 ports
// 说明：白名单（PATCHED/TYPE_ONLY/手术件等）从 ports.test.ts 解析，与单测保持同一份真源，不另抄清单。
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = process.cwd();
const TEST_FILE = path.join(ROOT, "src/tests/ports.test.ts");
const LEGACY_DIRS = {
  "01": "legacy/01-更好的仓库/src",
  "02": "legacy/02-高亮块/src",
  "03": "legacy/03-超级大纲/src",
};
/** 从 ports.test.ts 中提取 `const NAME = new Set([ ... ]);` 里的 "01/..." 条目 */
function parseExcluded() {
  const src = fs.readFileSync(TEST_FILE, "utf8");
  const names = [
    "SHIMS",
    "HANDWRITTEN",
    "NEW_WRITTEN",
    "PORT_SHIMS",
    "CONVERGED",
    "RELOCATED",
    "RELOCATED_M3_44",
    "ADAPTED",
    "TYPE_ONLY",
    "REWRITTEN",
    "PATCHED",
    "HUB_V2",
    "WORDCOUNT_SURGERY",
  ];
  const excluded = new Set();
  for (const name of names) {
    const start = src.indexOf(`const ${name} = new Set([`);
    if (start < 0) continue;
    const end = src.indexOf("]);", start);
    if (end < 0) continue;
    const block = src.slice(start, end);
    for (const s of block.matchAll(/"(\d\d\/[^"]+)"/g)) excluded.add(s[1]);
  }
  // 手术件允许差异区掩码：与 legacy 必然不同，同步助手跳过
  const masksStart = src.indexOf("const WORDCOUNT_MASKS");
  if (masksStart >= 0) {
    const masksEnd = src.indexOf("\n};", masksStart);
    const block = src.slice(masksStart, masksEnd < 0 ? masksStart + 2000 : masksEnd);
    for (const s of block.matchAll(/^\s*"(\d\d\/[^"]+)"/gm)) excluded.add(s[1]);
  }
  return excluded;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name.endsWith(".ts") || e.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const excluded = parseExcluded();
const args = process.argv.slice(2);
const dir = args.includes("--to-ports") ? "to-ports" : args.includes("--to-legacy") ? "to-legacy" : "check";
const only = args.filter((a) => !a.startsWith("--"));
const sha = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 12);

let checked = 0;
let skipped = 0;
let synced = 0;
const drift = [];
const orphan = [];

for (const [legacyId, legacyBase] of Object.entries(LEGACY_DIRS)) {
  const portsBase = path.join(ROOT, "src/modules");
  const mods = fs.existsSync(portsBase)
    ? fs.readdirSync(portsBase, { withFileTypes: true }).filter((e) => e.isDirectory())
    : [];
  for (const mod of mods) {
    const dirPath = path.join(portsBase, mod.name, "ports", legacyId);
    if (!fs.existsSync(dirPath)) continue;
    for (const file of walk(dirPath)) {
      const rel = path.relative(dirPath, file).split(path.sep).join("/");
      const key = `${legacyId}/${rel}`;
      if (excluded.has(key)) {
        skipped += 1;
        continue;
      }
      if (only.length && !only.some((p) => key.includes(p) || rel.includes(p))) continue;
      const legacyFile = path.join(ROOT, legacyBase, rel);
      if (!fs.existsSync(legacyFile)) {
        orphan.push(key);
        continue;
      }
      checked += 1;
      const a = fs.readFileSync(file);
      const b = fs.readFileSync(legacyFile);
      if (sha(a) === sha(b)) continue;
      drift.push({ key, ports: file, legacy: legacyFile });
    }
  }
}

if (orphan.length) {
  console.error("legacy 找不到对应源（手写件应放 views/ 或登记白名单）：\n  " + orphan.join("\n  "));
}
if (dir === "check") {
  console.log(`[sync-legacy] 逐字节核对 ${checked} 件 · 白名单跳过 ${skipped} 件 · 不同步 ${drift.length} 件`);
  for (const d of drift) console.log(`  ✗ ${d.key}`);
  if (drift.length || orphan.length) process.exit(1);
  console.log("[sync-legacy] 双 TS 一致 ✅");
} else {
  for (const d of drift) {
    const from = dir === "to-legacy" ? d.ports : d.legacy;
    const to = dir === "to-legacy" ? d.legacy : d.ports;
    fs.writeFileSync(to, fs.readFileSync(from));
    synced += 1;
    console.log(`  → 已同步 ${d.key}（${dir === "to-legacy" ? "ports → legacy" : "legacy → ports"}）`);
  }
  console.log(`[sync-legacy] 核对 ${checked} 件，修复 ${synced} 件`);
  if (!synced) console.log("[sync-legacy] 无需修复 ✅");
}