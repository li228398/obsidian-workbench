// 01 缓存一次性搬迁：`.repo-dashboard/` → `<插件目录>/cache/changelog/`（M3-44）
// ------------------------------------------------------------------
// 口径：
//   · **只复制，不删除**。旧目录原样留作回滚；确认新版跑稳后由用户手工删。
//   · 目标目录已有内容 → 整次跳过（避免每次 onload 重复拷 11MB）。
//   · 单文件失败只记账、不中断：坏一个分片不该让整个搜索缓存搬不过去。
//   · 二进制优先（search-cache 的 .json.gz 必须原字节过去）；二进制失败退文本，文本也失败就记错。
//
// 只在 01 的 old → new 这一条路径上工作，所以函数签名只要一个 adapter 子集，不认 Obsidian 类型，可单测。

export interface CacheMoveAdapter {
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  readBinary?(path: string): Promise<ArrayBuffer>;
  writeBinary?(path: string, data: ArrayBuffer): Promise<void>;
  read?(path: string): Promise<string>;
  write?(path: string, data: string): Promise<void>;
  mkdir(path: string): Promise<void | unknown>;
}

export interface CacheMoveResult {
  status: "skipped" | "empty" | "migrated" | "failed";
  /** 复制成功的文件数 */
  files: number;
  /** 复制的总字节数（只统计拿得到字节的） */
  bytes: number;
  /** 失败项：`路径: 原因`，最多留 20 条 */
  errors: string[];
}

const ERROR_CAP = 20;

/** 迁移布局版本：写入 `_migration.json`，命中该版本后启动直接跳过探测（2026-12-21 · C-01）。 */
export const MIGRATION_LAYOUT_VERSION = 2;

/** 目标树指纹探测时排除的目录：快照/孤儿/日志不属于旧根搬迁范围，且可能有数万文件。 */
export const MIGRATION_TARGET_EXCLUDE = ["snapshots", "logs"] as const;

/** 取路径最后一段。`adapter.list()` 各端返回的可能是相对或绝对路径，只有末段稳定可用。 */
function baseName(p: string): string {
  return p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
}

function isExcluded(rel: string, exclude: readonly string[]): boolean {
  return exclude.some((x) => rel === x || rel.startsWith(`${x}/`));
}

/**
 * 递归列出一个目录下全部文件（返回调用方拼好的源路径，可直接喂 adapter）。
 * 不用 `list()` 返回的原始字符串往下递归 —— Obsidian 各端对 files/folders 给的是相对还是绝对
 * 并不一致（实测 Windows 上子目录拿不到，表现为「只搬了根文件」），所以一律用末段自己拼。
 * `exclude` 在递归时就剪枝，免得为了搬 1.5MB 先去遍历 729 个不搬的快照文件。
 */
async function listFilesDeep(
  adapter: CacheMoveAdapter,
  root: string,
  exclude: readonly string[] = [],
): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    let listed: { files: string[]; folders: string[] };
    try {
      listed = await adapter.list(dir);
    } catch {
      return;
    }
    for (const f of listed.files) {
      const relPath = rel ? `${rel}/${baseName(f)}` : baseName(f);
      if (!isExcluded(relPath, exclude)) out.push(`${dir}/${baseName(f)}`);
    }
    for (const sub of listed.folders) {
      const relPath = rel ? `${rel}/${baseName(sub)}` : baseName(sub);
      if (isExcluded(relPath, exclude)) continue;
      await walk(`${dir}/${baseName(sub)}`, relPath);
    }
  };
  await walk(root, "");
  return out;
}

/**
 * 逐级建父目录并记住已建过的。
 * 必须有这一步：`adapter.write()` **不会**自动建中间目录（实测写 `cache/changelog/chronicle/x.json`
 * 直接 ENOENT），只 mkdir 目标根是不够的 —— 子目录里一个文件都写不进去。
 */
async function ensureParentDir(
  adapter: CacheMoveAdapter,
  filePath: string,
  made: Set<string>,
): Promise<void> {
  const idx = filePath.lastIndexOf("/");
  if (idx <= 0) return;
  const parts = filePath.slice(0, idx).split("/");
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join("/");
    if (made.has(p)) continue;
    await adapter.mkdir(p).catch(() => undefined);
    made.add(p);
  }
}

async function copyOne(adapter: CacheMoveAdapter, from: string, to: string, acc: { bytes: number }): Promise<void> {
  if (adapter.readBinary && adapter.writeBinary) {
    const buf = await adapter.readBinary(from);
    await adapter.writeBinary(to, buf);
    acc.bytes += buf.byteLength;
    return;
  }
  if (adapter.read && adapter.write) {
    const text = await adapter.read(from);
    await adapter.write(to, text);
    acc.bytes += text.length;
    return;
  }
  throw new Error("adapter 既无二进制也无文本读写面");
}

/**
 * 执行搬迁。`to` 由调用方给（通常是 `changelogCacheDir()`），保持本模块不认识全局状态。
 * `exclude` 是旧根下的顶层名黑名单（前缀匹配）：旧快照后端与用户导出产物不跟迁。
 * `dirs` 是显式要搬的子目录名；给了就只搬这些目录（不靠 list().folders 探测，见 paths 里的注释）。
 */
export async function migrateChangelogCache(
  adapter: CacheMoveAdapter,
  from: string,
  to: string,
  exclude: readonly string[] = [],
  dirs: readonly string[] = [],
  targetExclude: readonly string[] = MIGRATION_TARGET_EXCLUDE,
): Promise<CacheMoveResult> {
  const result: CacheMoveResult = { status: "empty", files: 0, bytes: 0, errors: [] };
  const acc = { bytes: 0 };

  try {
    if (!(await adapter.exists(from))) return result;
  } catch {
    return result;
  }

  // 根文件（单层，绝不按 list().folders 往下走）+ 显式列举的子目录
  const files: string[] = [];
  try {
    const rootList = await adapter.list(from);
    for (const f of rootList.files) {
      const name = baseName(f);
      if (isExcluded(name, exclude)) continue;
      files.push(`${from}/${name}`);
    }
  } catch {
    return result;
  }
  for (const d of dirs) {
    if (isExcluded(d, exclude)) continue;
    // 不先 exists 探目录：直接 list，列不动就自然拿到空（list 已被「列根」这一步证明可用，
    // 而 exists 对目录在各端行为不一致 —— 实测这里返回 false 导致三个子目录整批没搬）。
    files.push(...(await listFilesDeep(adapter, `${from}/${d}`)));
  }
  if (!files.length) return result;

  // 目标文件数 ≥ 源文件数 → 认定已迁过（老版本只搬了根文件，这里不会误判成「已迁完」）
  try {
    if (await adapter.exists(to)) {
      // 只比对真正会搬迁的目标（排除 snapshots/_orphans/logs，避免启动遍历 4.7 万文件）
      const existing = await listFilesDeep(adapter, to, targetExclude);
      if (existing.length >= files.length) {
        result.status = "skipped";
        return result;
      }
    }
  } catch {
    /* 探不动就按未迁处理 */
  }

  await adapter.mkdir(to).catch(() => undefined);
  const madeDirs = new Set<string>([to]);

  for (const src of files) {
    const rel = src.slice(from.length).replace(/^[\\/]+/, "");
    const dst = `${to}/${rel}`;
    try {
      // 增量补：已到位的单文件不再覆盖（老版本半迁状态下重跑时补齐缺的那些）
      if (await adapter.exists(dst).catch(() => false)) continue;
      await ensureParentDir(adapter, dst, madeDirs);
      await copyOne(adapter, src, dst, acc);
      result.files += 1;
    } catch (e) {
      if (result.errors.length < ERROR_CAP) {
        result.errors.push(`${rel}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  result.bytes = acc.bytes;
  // 一个没拷但有错 = 搬迁失败，别混进「已迁过」里静默过去
  result.status = result.files > 0 ? "migrated" : result.errors.length ? "failed" : "skipped";
  return result;
}
