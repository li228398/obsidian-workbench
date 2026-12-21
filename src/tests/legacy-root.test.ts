import test from "node:test";
import assert from "node:assert/strict";
import {
  archiveLegacyRoot,
  deleteLegacyRoot,
  legacyArchiveStamp,
  scanLegacyRoot,
  type LegacyRootFs,
} from "../core/cache/legacy-root.ts";

function memFs(): LegacyRootFs & { paths: Set<string> } {
  const paths = new Set<string>([".repo-dashboard", ".repo-dashboard/sub", ".repo-dashboard/a.json", ".repo-dashboard/sub/b.json"]);
  return {
    paths,
    async exists(p) { return paths.has(p); },
    async list(p) {
      const files: string[] = [];
      const folders: string[] = [];
      for (const x of paths) {
        if (x === p || !x.startsWith(`${p}/`)) continue;
        const rest = x.slice(p.length + 1);
        if (rest.includes("/")) folders.push(`${p}/${rest.split("/")[0]}`);
        else if ([...paths].some((y) => y.startsWith(`${x}/`))) folders.push(x);
        else files.push(x);
      }
      return { files, folders: [...new Set(folders)] };
    },
    async rename(oldPath, newPath) {
      const moved = [...paths].filter((x) => x === oldPath || x.startsWith(`${oldPath}/`));
      for (const x of moved) paths.delete(x);
      for (const x of moved) paths.add(newPath + x.slice(oldPath.length));
    },
    async rmdir(path) {
      for (const x of [...paths]) if (x === path || x.startsWith(`${path}/`)) paths.delete(x);
    },
  };
}

test("scanLegacyRoot 统计旧根文件与目录", async () => {
  const fs = memFs();
  const scan = await scanLegacyRoot(fs, ".repo-dashboard");
  assert.equal(scan.exists, true);
  assert.equal(scan.files, 2);
  assert.equal(scan.folders, 2);
  const missing = await scanLegacyRoot(fs, ".nope");
  assert.equal(missing.exists, false);
});

test("archiveLegacyRoot 整目录改名并在重名时加后缀", async () => {
  const fs = memFs();
  fs.paths.add("cache/legacy-archive/20261221-2130");
  const r = await archiveLegacyRoot(fs, ".repo-dashboard", "cache/legacy-archive", "20261221-2130");
  assert.equal(r.ok, true);
  assert.equal(r.to, "cache/legacy-archive/20261221-2130-2");
  assert.equal(fs.paths.has(".repo-dashboard"), false);
  assert.equal(fs.paths.has("cache/legacy-archive/20261221-2130-2/a.json"), true);
  const again = await archiveLegacyRoot(fs, ".repo-dashboard", "cache/legacy-archive", "20261221-2130");
  assert.equal(again.ok, false);
  assert.equal(again.reason, "missing");
});

test("deleteLegacyRoot 递归删除且不影响新缓存", async () => {
  const fs = memFs();
  fs.paths.add("cache/changelog/events.json");
  const r = await deleteLegacyRoot(fs, ".repo-dashboard");
  assert.equal(r.ok, true);
  assert.equal(fs.paths.has(".repo-dashboard/a.json"), false);
  assert.equal(fs.paths.has("cache/changelog/events.json"), true);
});

test("legacyArchiveStamp 输出本地时间戳", () => {
  assert.equal(legacyArchiveStamp(new Date(2026, 11, 21, 9, 5)), "repo-dashboard-20261221-0905");
});