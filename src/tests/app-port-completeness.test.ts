// 门面完整性守卫（豆包工作）：01 搬迁件只能看见 ChangelogAppPort 白名单。
// 白名单漏成员时 tsc 不会报（搬迁件里 app 被断言成 App），真机点击才炸
// `processFrontMatter is not a function`；这里静态扫调用点 + 查门面键，提前拦住同类漏项。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createChangelogAppPort } from "../modules/changelog/public.ts";

const PORTS_DIR = join(import.meta.dirname, "..", "modules", "changelog", "ports");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** 从 01 搬迁件里收集 `app.<组>.<成员>` / `plugin.app.<组>.<成员>` 的真实调用。 */
function collectMembers(): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const re = /\b(?:app|plugin\.app)\.(vault|fileManager|workspace|metadataCache)\.([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const file of walk(PORTS_DIR)) {
    const src = readFileSync(file, "utf8");
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const [, group, member] = m;
      if (!found.has(group)) found.set(group, new Set());
      found.get(group)!.add(member);
    }
  }
  return found;
}

test("门面完整性：01 搬迁件调用的 app 子对象成员都在 ChangelogAppPort 白名单里", () => {
  const port = createChangelogAppPort({} as never) as unknown as Record<string, object>;
  const missing: string[] = [];
  for (const [group, members] of collectMembers()) {
    const target = port[group];
    for (const member of [...members].sort()) {
      if (!Object.getOwnPropertyDescriptor(target, member)) missing.push(`${group}.${member}`);
    }
  }
  assert.deepEqual(missing, [], `门面缺少被 01 搬迁件调用的成员：${missing.join(", ")}`);
});

test("门面完整性：写笔记/删文件/通知刷新关键成员都能透传到真 App", async () => {
  const calls: string[] = [];
  const file = { path: "a.md" };
  const fake = {
    vault: {
      process: async (_f: unknown, fn: (d: string) => string) => {
        calls.push("vault.process");
        return fn("old");
      },
      copy: async () => {
        calls.push("vault.copy");
        return file;
      },
      trash: async () => void calls.push("vault.trash"),
      getFileByPath: (p: string) => {
        calls.push(`vault.getFileByPath:${p}`);
        return file;
      },
      configDir: ".obsidian",
    },
    fileManager: {
      processFrontMatter: async (_f: unknown, fn: (fm: Record<string, unknown>) => void) => {
        calls.push("fileManager.processFrontMatter");
        const fm = { tag: 1 };
        fn(fm);
      },
      trashFile: async () => {
        calls.push("fileManager.trashFile");
        return true;
      },
      promptForDeletion: async () => {
        calls.push("fileManager.promptForDeletion");
        return false;
      },
    },
    metadataCache: {
      getFirstLinkpathDest: (l: string) => {
        calls.push(`metadataCache.getFirstLinkpathDest:${l}`);
        return file;
      },
    },
    workspace: {
      trigger: (name: string) => void calls.push(`workspace.trigger:${name}`),
      getLeftLeaf: () => ({ id: "left" }),
      revealLeaf: async () => void calls.push("workspace.revealLeaf"),
    },
  };
  const port = createChangelogAppPort(fake as never);
  assert.equal(port.vault.configDir, ".obsidian");
  assert.equal(await port.vault.process(file as never, (d) => `${d}+new`), "old+new");
  await port.fileManager.processFrontMatter(file as never, (fm) => {
    fm.done = true;
  });
  await port.fileManager.trashFile(file as never);
  await port.fileManager.promptForDeletion(file as never);
  port.workspace.trigger("workbench:changed", 1);
  await port.workspace.revealLeaf({});
  assert.equal(port.metadataCache.getFirstLinkpathDest("a", "b.md"), file);
  assert.deepEqual(calls, [
    "vault.process",
    "fileManager.processFrontMatter",
    "fileManager.trashFile",
    "fileManager.promptForDeletion",
    "workspace.trigger:workbench:changed",
    "workspace.revealLeaf",
    "metadataCache.getFirstLinkpathDest:a",
  ]);
});