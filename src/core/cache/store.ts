// 统一缓存件（P1 缓存收敛）
// ------------------------------------------------------------------
// 三模块此前各有一套「原子写 + 防抖 + 备份」实现：
//   · 02 `ports/02/cache/fileUtils.ts`（AtomicFileWriter，~500 行）
//   · 01 `ports/01/core/atomic-write.ts`
//   · 03 当前无文件缓存（状态都在 SettingsStore 的 data.json 里）
//
// 搬迁件按字节冻结（ports.test.ts 逐字节比对），不能在它们身上改实现；
// 所以这里先给**新写入路径**（P0 的数据键落盘、清缓存命令）一个统一件，
// 老端口继续用各自那份 —— 这是明写的已知重复，不是漏收敛（见 docs/112 §五）。
//
// 只做三件事：按目录读写 JSON、原子写（tmp → rename，Windows 兜底）、串行化。
// 不做防抖：调用方都是「一次改动写一次」，落盘必须发生在 await 之后（关应用不丢数据）。

export interface CacheFs {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  stat?(path: string): Promise<{ size: number; mtime: number } | null>;
  /** Obsidian DataAdapter 有；测试替身可以不给（清目录时退化为「只删文件」）。 */
  rmdir?(path: string, recursive: boolean): Promise<void>;
}

export type CacheReadResult<T> =
  | { status: "ok"; data: T }
  | { status: "missing" }
  | { status: "corrupt"; error: unknown };

const RETRIES = 3;

function errCode(e: unknown): string {
  return String((e as { code?: unknown } | null)?.code ?? "");
}
function errMsg(e: unknown): string {
  return String((e as { message?: unknown } | null)?.message ?? "");
}
function isEnoent(e: unknown): boolean {
  return errCode(e) === "ENOENT" || /no such file/i.test(errMsg(e));
}
function isExistsErr(e: unknown): boolean {
  return (
    errCode(e) === "EEXIST" ||
    errCode(e) === "EISDIR" ||
    /already exists/i.test(errMsg(e))
  );
}

export class CacheStore {
  /** 同一路径的写入串行队列：并发写共用 `${path}.tmp` 会互相踩掉（last-write-wins 必须靠队列）。 */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly fs: CacheFs,
    /** 缓存根（vault 相对或绝对路径，按 adapter 的胃口传）。 */
    readonly dir: string,
  ) {}

  pathOf(name: string): string {
    return `${this.dir}/${name.replace(/^[\\/]+/, "")}`;
  }

  /** mkdir 失败但目录其实已存在时不算错；父目录缺失则用写占位文件兜底（adapter.write 会建中间目录）。 */
  async ensureDir(dir = this.dir): Promise<void> {
    try {
      await this.fs.mkdir(dir);
    } catch (e) {
      if (isExistsErr(e)) return;
      const keep = `${dir}/.keep`;
      try {
        await this.fs.write(keep, "");
        await this.fs.remove(keep);
      } catch {
        /* 目录可能已存在，忽略 */
      }
    }
  }

  private enqueue(path: string, task: () => Promise<void>): Promise<void> {
    const prev = this.queues.get(path) ?? Promise.resolve();
    const next = prev.then(task, task);
    // 队列里挂的是「永不 reject 的守门链」：一次写失败不能把该路径后面所有写永久堵死
    const guard = next.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(path, guard);
    void guard.then(() => {
      if (this.queues.get(path) === guard) this.queues.delete(path);
    });
    return next;
  }

  async readJson<T = unknown>(name: string): Promise<CacheReadResult<T>> {
    const path = this.pathOf(name);
    const attempt = async (): Promise<CacheReadResult<T>> => {
      try {
        if (!(await this.fs.exists(path))) {
          // 目标缺失但 .tmp 残留：先校验完整再接管（与 02 的读侧同策略），坏了就清掉
          const tmp = `${path}.tmp`;
          if (await this.fs.exists(tmp)) {
            try {
              const raw = await this.fs.read(tmp);
              JSON.parse(raw);
              await this.fs.rename(tmp, path).catch(() => undefined);
            } catch {
              await this.fs.remove(tmp).catch(() => undefined);
            }
          }
          if (!(await this.fs.exists(path))) return { status: "missing" };
        }
        const raw = await this.fs.read(path);
        // 空文件几乎只可能是写盘被中断留下的，按损坏处理，不能当「没有数据」
        if (!raw) return { status: "corrupt", error: new Error("文件内容为空（疑似写盘中断）") };
        return { status: "ok", data: JSON.parse(raw) as T };
      } catch (e) {
        if (isEnoent(e)) return { status: "missing" };
        return { status: "corrupt", error: e };
      }
    };

    const first = await attempt();
    if (first.status !== "corrupt") return first;
    // OneDrive / 杀软实时同步下会瞬时锁文件；等一下再读一次，避免误判成坏文件
    await new Promise((r) => setTimeout(r, 120));
    return await attempt();
  }

  /** 原子写：tmp → rename；Windows 上 rename 覆盖已存在目标会被拒，退化为 remove + rename / 直接覆盖。 */
  async writeJson(name: string, data: unknown): Promise<void> {
    const path = this.pathOf(name);
    const content = typeof data === "string" ? data : JSON.stringify(data, null, 2);
    return this.enqueue(path, () => this.atomicWrite(path, content));
  }

  private async atomicWrite(path: string, content: string): Promise<void> {
    const tmp = `${path}.tmp`;
    const writeDirect = async () => {
      const sep = path.lastIndexOf("/");
      if (sep >= 0) await this.ensureDir(path.slice(0, sep));
      await this.fs.write(path, content);
    };

    let retries = 0;
    while (true) {
      try {
        const sep = path.lastIndexOf("/");
        if (sep >= 0) await this.ensureDir(path.slice(0, sep));
        await this.fs.write(tmp, content);
        try {
          await this.fs.rename(tmp, path);
        } catch (renameErr) {
          const code = errCode(renameErr);
          const msg = errMsg(renameErr);
          if (isExistsErr(renameErr)) {
            await this.fs.remove(path).catch(() => undefined);
            try {
              await this.fs.rename(tmp, path);
            } catch (e2) {
              if (isEnoent(e2) || /already exists/i.test(errMsg(e2))) await writeDirect();
              else throw e2;
            }
          } else if (isEnoent(renameErr) || code === "ENOENT") {
            // tmp 被同步/杀软删了：不依赖临时文件，直接覆盖写目标
            await writeDirect();
          } else {
            throw renameErr;
          }
        }
        return;
      } catch (e) {
        retries += 1;
        if (retries >= RETRIES) throw e;
        await new Promise((r) => setTimeout(r, 80 * retries));
      }
    }
  }

  async remove(name: string): Promise<void> {
    const path = this.pathOf(name);
    return this.enqueue(path, async () => {
      await this.fs.remove(path).catch(() => undefined);
      await this.fs.remove(`${path}.tmp`).catch(() => undefined);
    });
  }
}
