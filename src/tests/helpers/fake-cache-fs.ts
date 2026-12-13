// 内存版缓存目录替身：给 P0/P1 的缓存件单测用。
// 行为对齐 Obsidian DataAdapter 的「vault 相对路径 + list 返回完整路径」语义，
// 并实现 rename 覆盖（真适配器在 Windows 上可能拒绝，由 CacheStore 兜底）。

export interface FakeCacheFsStat {
  size: number;
  mtime: number;
}

export class FakeCacheFs {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();
  readonly writeCount = new Map<string, number>();

  private norm(p: string): string {
    return p.replace(/\\/g, "/");
  }

  private ensureParents(p: string): void {
    const parts = this.norm(p).split("/");
    for (let i = 1; i < parts.length; i += 1) {
      this.dirs.add(parts.slice(0, i).join("/"));
    }
  }

  async exists(path: string): Promise<boolean> {
    const p = this.norm(path);
    if (this.files.has(p) || this.dirs.has(p)) return true;
    // 目录存在性：真文件系统里"有子项"就等于目录在，内存替身也照这个语义判
    const prefix = `${p}/`;
    for (const file of this.files.keys()) if (file.startsWith(prefix)) return true;
    for (const dir of this.dirs) if (dir.startsWith(prefix)) return true;
    return false;
  }

  async read(path: string): Promise<string> {
    const p = this.norm(path);
    const value = this.files.get(p);
    if (value === undefined) {
      const err = new Error(`no such file: ${p}`) as Error & { code?: string };
      err.code = "ENOENT";
      throw err;
    }
    return value;
  }

  async write(path: string, data: string): Promise<void> {
    const p = this.norm(path);
    this.ensureParents(p);
    this.files.set(p, data);
    this.writeCount.set(p, (this.writeCount.get(p) ?? 0) + 1);
  }

  async remove(path: string): Promise<void> {
    this.files.delete(this.norm(path));
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = this.norm(oldPath);
    const to = this.norm(newPath);
    const value = this.files.get(from);
    if (value === undefined) {
      const err = new Error(`no such file: ${from}`) as Error & { code?: string };
      err.code = "ENOENT";
      throw err;
    }
    this.files.delete(from);
    this.ensureParents(to);
    this.files.set(to, value);
  }

  async mkdir(path: string): Promise<void> {
    const p = this.norm(path);
    this.dirs.add(p);
    this.ensureParents(p);
  }

  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    const p = this.norm(path);
    const out = { files: [] as string[], folders: [] as string[] };
    const prefix = p.endsWith("/") ? p : `${p}/`;
    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      if (file.slice(prefix.length).includes("/")) continue;
      out.files.push(file);
    }
    for (const dir of this.dirs) {
      if (!dir.startsWith(prefix)) continue;
      if (dir.slice(prefix.length).includes("/")) continue;
      out.folders.push(dir);
    }
    return out;
  }

  async stat(path: string): Promise<FakeCacheFsStat | null> {
    const p = this.norm(path);
    const value = this.files.get(p);
    if (value === undefined) return null;
    return { size: value.length, mtime: 1 };
  }

  async rmdir(path: string, recursive: boolean): Promise<void> {
    const p = this.norm(path);
    const prefix = `${p}/`;
    for (const file of [...this.files.keys()]) {
      if (file === p || file.startsWith(prefix)) {
        if (!recursive && file.startsWith(prefix) && file.slice(prefix.length).includes("/")) continue;
        this.files.delete(file);
      }
    }
    for (const dir of [...this.dirs]) {
      if (dir === p || (recursive && dir.startsWith(prefix))) this.dirs.delete(dir);
    }
  }
}
