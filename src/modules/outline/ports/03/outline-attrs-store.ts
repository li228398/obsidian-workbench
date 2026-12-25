/**
 * 大纲属性 · P1 sidecar 存储（2026-12-24 · 豆包工作）
 *
 * 文件：`<插件目录>/cache/outline/outline-attrs.json`，复用 book-entry-ignores 的
 * 原子写范式（写 tmp → 旧文件让位 .bak → rename）；损坏时另存 `.corrupted-*` 再回退空表。
 */
import type { App, PluginManifest } from "obsidian";
import {
  emptyOutlineAttrs,
  parseOutlineAttrs,
  setOutlineAttr,
  type OutlineAttrsFile,
  type OutlineAttrFields,
} from "./outline-attrs.ts";

export const OUTLINE_ATTRS_FILE = "outline-attrs.json";

export class OutlineAttrsStore {
  private readonly app: App;
  private readonly filePath: string;
  private data: OutlineAttrsFile = emptyOutlineAttrs();
  private loadPromise: Promise<void> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveChain: Promise<void> | null = null;

  constructor(app: App, manifest: PluginManifest) {
    const base = manifest?.dir ?? `${app.vault.configDir}/plugins/${manifest?.id ?? "obsidian-workbench"}`;
    this.filePath = `${base}/cache/outline/${OUTLINE_ATTRS_FILE}`;
    this.app = app;
  }

  getData(): OutlineAttrsFile {
    return this.data;
  }

  /** 并发安全：多次同时调用共用同一个加载 Promise，不会第二路提前返回空表 */
  load(): Promise<void> {
    if (!this.loadPromise) this.loadPromise = this.doLoad();
    return this.loadPromise;
  }

  private async doLoad(): Promise<void> {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(this.filePath))) {
        this.data = emptyOutlineAttrs();
        return;
      }
      const raw = await adapter.read(this.filePath);
      try {
        this.data = parseOutlineAttrs(raw);
      } catch (e) {
        await this.salvage(raw);
        console.error("[OutlineAttrsStore] 属性文件损坏，已回退为空表:", e);
        this.data = emptyOutlineAttrs();
      }
    } catch (e) {
      console.error("[OutlineAttrsStore] 加载大纲属性失败，使用空表:", e);
      this.data = emptyOutlineAttrs();
    }
  }

  private async salvage(raw: string): Promise<void> {
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, "-");
      const p = `${this.filePath}.corrupted-${ts}.json`;
      const adapter = this.app.vault.adapter;
      if (await adapter.exists(p)) return;
      await adapter.write(p, raw);
    } catch {
      /* 抢救失败不影响主流程 */
    }
  }

  /** 合并属性并异步落盘（600ms 防抖，串行化写） */
  set(input: { filePath: string; title: string; nth?: number } & OutlineAttrFields): void {
    this.data = setOutlineAttr(this.data, input);
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      // 后台防抖落盘失败不抛未处理拒绝；调用方需要感知时可显式 await flush()
      this.flush().catch(() => {});
    }, 600);
  }

  /** 立即落盘；多次调用串行化，不丢最后一次 */
  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const snapshot = JSON.stringify(this.data, null, 2);
    const run = async (): Promise<void> => {
      const adapter = this.app.vault.adapter;
      const dir = this.filePath.slice(0, this.filePath.lastIndexOf("/"));
      try {
        if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
        const tmp = `${this.filePath}.tmp`;
        if (await adapter.exists(tmp)) await adapter.remove(tmp);
        await adapter.write(tmp, snapshot);
        if (await adapter.exists(this.filePath)) {
          const bak = `${this.filePath}.bak`;
          if (await adapter.exists(bak)) await adapter.remove(bak);
          await adapter.rename(this.filePath, bak);
        }
        await adapter.rename(tmp, this.filePath);
      } catch (e) {
        console.error("[OutlineAttrsStore] 写入大纲属性失败:", e);
        throw e;
      }
    };
    const next = (this.saveChain ?? Promise.resolve()).then(run, run);
    this.saveChain = next.catch(() => {});
    return next;
  }
}

/** 视图侧缓存实例（按 app 复用） */
const stores = new WeakMap<App, OutlineAttrsStore>();
export function getOutlineAttrsStore(app: App, manifest: PluginManifest): OutlineAttrsStore {
  let s = stores.get(app);
  if (!s) {
    s = new OutlineAttrsStore(app, manifest);
    stores.set(app, s);
  }
  return s;
}