// M2 搬迁件的不变形测试
//
// 这里钉两条纪律，都是在"没人盯着"的时候最容易破的：
//   1. 搬迁件必须与 legacy 源**逐字节一致**（只换壳子 = 一行都不改）。谁在搬迁件里就地改逻辑，这条就红。
//   2. 搬迁件不许 import 旧设置系统（./settings、settings-migrations、main）。
//      设置只有一条通路：`modules.<模块>.<key>`，走内核的 SettingsStore；搬进来就等于开了第二条。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, sep } from "node:path";

const PORTS = "src/modules";
const LEGACY_03 = "legacy/03-超级大纲/src";

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 搬迁件根目录：src/modules/<模块>/ports/<旧仓编号>/ */
function portRoots(): Array<{ legacy: string; dir: string }> {
  const roots: Array<{ legacy: string; dir: string }> = [];
  for (const mod of readdirSync(PORTS, { withFileTypes: true })) {
    if (!mod.isDirectory()) continue;
    const ports = join(PORTS, mod.name, "ports");
    if (!existsSync(ports)) continue;
    for (const legacy of readdirSync(ports, { withFileTypes: true })) {
      if (legacy.isDirectory()) roots.push({ legacy: legacy.name, dir: join(ports, legacy.name) });
    }
  }
  return roots;
}

const sha = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

test("搬迁件与 legacy 源逐字节一致（只换壳子，不改业务逻辑）", () => {
  const roots = portRoots();
  assert.ok(roots.length > 0, "没有找到任何搬迁件目录");
  let checked = 0;
  for (const root of roots) {
    const base = root.legacy === "03" ? LEGACY_03 : null;
    assert.ok(base, `不知道 ${root.legacy} 的 legacy 源在哪，先补映射再搬`);
    for (const file of walk(root.dir)) {
      const relPath = relative(root.dir, file).split(sep).join("/");
      const source = join(base, relPath);
      assert.ok(existsSync(source), `搬迁件 ${relPath} 在 legacy 里找不到对应源（是手写的就该放进 views/，不该混进 ports/）`);
      assert.equal(sha(readFileSync(file)), sha(readFileSync(source)), `搬迁件被改动过：${relPath}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 17, `搬迁件只查到 ${checked} 个，比已搬的少，说明有文件丢了`);
});

test("搬迁件不许碰旧设置系统", () => {
  const banned = ["settings", "settings-migrations", "main"];
  for (const root of portRoots()) {
    for (const file of walk(root.dir)) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/from\s+['"](\.[^'"]*)['"]/g)) {
        const spec = m[1].split("/").pop() ?? "";
        assert.equal(
          banned.includes(spec),
          false,
          `${relative(process.cwd(), file)} 引用了旧设置系统 ${m[1]}，设置只能走内核 SettingsStore`,
        );
      }
    }
  }
});
