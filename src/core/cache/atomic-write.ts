// 统一原子写门面（2026-12-21 · C-05）
// 目的：把散落在 search-cache / dynamic-data / blocks 分片等路径上的「tmp→rename」收敛到一处，
// 统一提供：同路径串行队列、父目录兜底、tmp 清理、bin/text 双通道、失败回退覆盖写。
// 只用于插件数据/缓存目录，不用于 vault 正文（.md 不能 tmp+rename，会打断 Obsidian 追踪）。
import { swallow } from "../cache/swallow.ts";

export interface AtomicFs {
  exists?(path: string): Promise<boolean> | boolean;
  mkdir?(path: string): Promise<void>;
  write?(path: string, data: string): Promise<void>;
  writeBinary?(path: string, data: ArrayBuffer): Promise<void>;
  remove?(path: string): Promise<void>;
  rename?(from: string, to: string): Promise<void>;
}

const queues = new Map<string, Promise<void>>();
const TMP_SUFFIX = ".tmp";

function enqueue(path: string, task: () => Promise<void>): Promise<void> {
  const prev = queues.get(path) ?? Promise.resolve();
  const next = prev.then(task, task);
  const guard = next.then(() => undefined, () => undefined);
  queues.set(path, guard);
  void guard.then(() => {
    if (queues.get(path) === guard) queues.delete(path);
  });
  return next;
}

function dirnameOf(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i > 0 ? path.slice(0, i) : "";
}

async function ensureParent(fs: AtomicFs, path: string): Promise<void> {
  const dir = dirnameOf(path);
  if (!dir || !fs.mkdir) return;
  try {
    if (fs.exists && (await fs.exists(dir))) return;
    await fs.mkdir(dir);
  } catch (e) {
    // 目录已存在或 mkdir 不可用：忽略，后续写失败会走回退
    swallow("core/atomic-write:mkdir", e);
  }
}

async function safeExists(fs: AtomicFs, path: string): Promise<boolean> {
  if (!fs.exists) return false;
  try {
    return await fs.exists(path);
  } catch (e) {
    swallow("core/atomic-write:exists", e);
    return false;
  }
}

async function cleanupTmp(fs: AtomicFs, tmp: string): Promise<void> {
  try {
    if (fs.remove && (await safeExists(fs, tmp))) await fs.remove(tmp);
  } catch (e) {
    swallow("core/atomic-write:cleanup", e);
  }
}

async function writeVia(
  fs: AtomicFs,
  path: string,
  payload: string | ArrayBuffer,
  binary: boolean,
): Promise<void> {
  const tmp = path + TMP_SUFFIX;
  const writeDirect = async (p: string): Promise<void> => {
    if (binary) {
      if (!fs.writeBinary) throw new Error("AtomicFs 缺少 writeBinary");
      await fs.writeBinary(p, payload as ArrayBuffer);
    } else {
      if (!fs.write) throw new Error("AtomicFs 缺少 write");
      await fs.write(p, payload as string);
    }
  };
  await ensureParent(fs, path);
  if (fs.rename && fs.remove) {
    try {
      await writeDirect(tmp);
      try {
        await fs.rename(tmp, path);
      } catch {
        // 某些平台 rename 不覆盖已存在目标：删旧后再 rename，仍失败则走直接覆盖写
        if (await safeExists(fs, path)) await fs.remove(path);
        await fs.rename(tmp, path);
      }
      return;
    } catch (e) {
      swallow("core/atomic-write:rename-fallback", e);
      await cleanupTmp(fs, tmp);
    }
  }
  // 回退：直接覆盖写，重试 3 次（移动端 / 同步盘 rename 不可用）
  let lastErr: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      await writeDirect(path);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 120 * (i + 1)));
    }
  }
  if (lastErr) throw lastErr;
}

/** 原子写文本（同路径串行；tmp→rename，失败自动回退覆盖写）。 */
export function writeTextAtomic(fs: AtomicFs, path: string, data: string): Promise<void> {
  return enqueue(path, () => writeVia(fs, path, data, false));
}

/** 原子写二进制（ArrayBuffer）；用于 gzip 缓存分片等。 */
export function writeBinaryAtomic(fs: AtomicFs, path: string, data: ArrayBuffer): Promise<void> {
  return enqueue(path, () => writeVia(fs, path, data, true));
}

/** 等待所有已排队的原子写收尾（onunload flushAll 用）。 */
export async function flushAtomicWrites(): Promise<void> {
  await Promise.allSettled([...queues.values()]);
}