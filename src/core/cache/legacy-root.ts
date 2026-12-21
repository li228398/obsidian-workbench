// C-04：旧版 `.repo-dashboard/` 退场工具（只负责扫描 / 归档 / 删除，不碰新缓存目录）。
// 口径：归档是默认安全选项，整目录改名移到插件目录 `legacy-archive/`，用户可随时手工删；
// 删除是危险操作，需调用方先二次确认；导出文件（exports/）也随整目录保留在归档里。

export interface LegacyRootFs {
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  rename?(oldPath: string, newPath: string): Promise<void>;
  rmdir?(path: string, recursive: boolean): Promise<void>;
}

export interface LegacyRootScan {
  exists: boolean;
  files: number;
  folders: number;
}

function baseName(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/** 轻量扫描旧根（只数文件/目录，不读正文），目录名统一用完整路径递归。 */
export async function scanLegacyRoot(fs: LegacyRootFs, root: string): Promise<LegacyRootScan> {
  if (!(await fs.exists(root))) return { exists: false, files: 0, folders: 0 };
  let files = 0;
  let folders = 0;
  const walk = async (path: string): Promise<void> => {
    folders += 1;
    let listing: { files: string[]; folders: string[] };
    try {
      listing = await fs.list(path);
    } catch {
      return;
    }
    for (const f of listing.files ?? []) {
      // 不同端 adapter.list 可能返回全路径或裸名；统一折算成计数，递归只走 folders。
      if (typeof f === "string" && f) files += 1;
    }
    for (const folder of listing.folders ?? []) {
      const full = typeof folder === "string" && folder.includes("/") ? folder : `${path}/${baseName(String(folder))}`;
      await walk(full);
    }
  };
  await walk(root);
  return { exists: true, files, folders };
}

/** 归档：整目录 rename 到插件目录 `legacy-archive/<name>`（同名已存在时加后缀）。 */
export async function archiveLegacyRoot(
  fs: LegacyRootFs,
  root: string,
  archiveBase: string,
  stamp: string,
): Promise<{ ok: boolean; to?: string; reason?: string }> {
  if (!(await fs.exists(root))) return { ok: false, reason: "missing" };
  if (typeof fs.rename !== "function") return { ok: false, reason: "rename-unsupported" };
  let to = `${archiveBase}/${stamp}`;
  let n = 1;
  while (await fs.exists(to)) to = `${archiveBase}/${stamp}-${++n}`;
  try {
    await fs.rename(root, to);
    return { ok: true, to };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** 删除：整目录递归删除（危险，调用方必须二次确认）。 */
export async function deleteLegacyRoot(
  fs: LegacyRootFs,
  root: string,
): Promise<{ ok: boolean; reason?: string }> {
  if (!(await fs.exists(root))) return { ok: false, reason: "missing" };
  if (typeof fs.rmdir !== "function") return { ok: false, reason: "rmdir-unsupported" };
  try {
    await fs.rmdir(root, true);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** 归档目录名：`repo-dashboard-20261221-2130`（本地时间，确定性由调用方 stamp 传入）。 */
export function legacyArchiveStamp(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `repo-dashboard-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
}