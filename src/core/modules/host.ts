// 模块宿主（M1-1）
// 负责：注册校验、按序串行加载、失败回滚、收集设置区、卸载。
// 不碰磁盘、不碰 DOM、不 import obsidian —— 因此可以单测，也方便将来换运行时。

import type { SettingsSection } from "../settings/types.ts";
import { EventBus } from "../events/bus.ts";
import { isModuleId, MODULE_LABEL, MODULE_ORDER, type ModuleId, type WorkbenchModule } from "./contract.ts";

export interface SettingsReader {
  get<T>(moduleId: string, key: string): T;
  /** 是否显式保存过（旧 state 桶迁移兜底要有这个区分）。 */
  has?(moduleId: string, key: string): boolean;
  module(moduleId: string): Record<string, unknown>;
  set(moduleId: string, key: string, value: unknown): Promise<void>;
  getState<T>(moduleId: string, key: string, fallback: T): T;
  setState(moduleId: string, key: string, value: unknown): Promise<void>;
}

export interface HostOptions {
  readonly settings: SettingsReader;
  readonly events?: EventBus;
  readonly log?: (message: string) => void;
  readonly views: import("../views/registrar.ts").ViewRegistrar;
  readonly data: import("./contract.ts").ModuleContext["data"];
  readonly navigate?: import("./contract.ts").ModuleContext["navigate"];
}

export interface LoadReport {
  readonly id: ModuleId;
  readonly ms: number;
}

export class ModuleHost {
  private readonly modules = new Map<ModuleId, WorkbenchModule>();
  private readonly loaded: ModuleId[] = [];
  private readonly events: EventBus;
  private readonly log: (message: string) => void;
  private readonly options: HostOptions;

  constructor(options: HostOptions) {
    this.options = options;
    this.events = options.events ?? new EventBus();
    this.log = options.log ?? (() => {});
  }

  register(module: WorkbenchModule): void {
    if (!isModuleId(module.id)) throw new Error(`未知模块 id：${String(module.id)}`);
    if (!module.label.trim()) throw new Error(`模块 ${module.id} 缺 label`);
    if (this.modules.has(module.id)) throw new Error(`模块 id 重复：${module.id}`);
    const expectOrder = MODULE_ORDER[module.id];
    if (module.order !== expectOrder) {
      throw new Error(`模块 ${module.id} 的 order 应为 ${expectOrder}，实际 ${module.order}（顺序在 contract.ts 一处定义）`);
    }
    if (MODULE_LABEL[module.id] !== module.label) {
      throw new Error(`模块 ${module.id} 的 label 与契约不一致（契约：${MODULE_LABEL[module.id]}）`);
    }
    this.modules.set(module.id, module);
  }

  /** 串行加载，任一模失败就把已加载的按逆序卸掉，别留半条命 */
  async load(): Promise<LoadReport[]> {
    const list = [...this.modules.values()].sort((a, b) => (a.order === b.order ? a.id.localeCompare(b.id) : a.order - b.order));
    const report: LoadReport[] = [];
    for (const module of list) {
      const started = Date.now();
      try {
        await module.onload(this.contextOf(module.id));
      } catch (error) {
        // 半路失败的模块可能已经挂了一半东西，先让它自己收尾，再把已就绪的逆序卸掉
        try {
          await module.onunload();
        } catch {
          this.log(`模块 ${module.id} 失败回滚时报错，已忽略`);
        }
        await this.unload();
        throw new Error(`模块 ${module.id} 加载失败：${error instanceof Error ? error.message : String(error)}`);
      }
      this.loaded.push(module.id);
      report.push({ id: module.id, ms: Date.now() - started });
      this.log(`模块 ${module.id} 就绪 ${report[report.length - 1]!.ms}ms`);
    }
    return report;
  }

  async unload(): Promise<void> {
    for (const id of [...this.loaded].reverse()) {
      const module = this.modules.get(id);
      try {
        await module?.onunload();
      } catch (error) {
        this.log(`模块 ${id} 卸载报错：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.loaded.length = 0;
    this.events.clear();
  }

  /** 设置区：只有声明了 settingsSection 的模块才有 */
  sections(): SettingsSection[] {
    const out: SettingsSection[] = [];
    for (const module of this.modules.values()) {
      const section = module.settingsSection?.();
      if (section) out.push(section);
    }
    return out;
  }

  loadedIds(): ModuleId[] {
    return [...this.loaded];
  }

  /**
   * 设置项变化 → 找对应模块的 `onSettingsChanged`（M3-88）。
   *
   * `core/settings` 只管落盘（它不认识视图、缓存、镜像目录），
   * 真正"打开开关后要立刻干什么"归模块。回调失败只记日志：设置已经存下，
   * 不能让一次副作用异常把设置页搞崩。
   */
  async notifySettingsChanged(moduleId: string, key: string, value: unknown): Promise<void> {
    const module = this.modules.get(moduleId as ModuleId);
    if (!module?.onSettingsChanged) return;
    try {
      await module.onSettingsChanged(key, value);
    } catch (error) {
      this.log(`[${moduleId}] 设置 ${key} 的落地动作失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  registeredIds(): ModuleId[] {
    return [...this.modules.keys()].sort((a, b) => MODULE_ORDER[a] - MODULE_ORDER[b]);
  }

  /**
   * 一键清缓存后广播（P6-1）：逐个调已加载模块的 `onCacheCleared`，让它丢内存缓存并通知视图。
   * 单个模块报错不拖垮其余模块，只记日志——"清缓存"这个动作已经完成，不能因某个模块
   * 收尾出错就整体报失败。
   */
  async broadcastCacheCleared(): Promise<void> {
    for (const id of this.loaded) {
      const module = this.modules.get(id);
      if (!module?.onCacheCleared) continue;
      try {
        await module.onCacheCleared();
      } catch (error) {
        this.log(`[${id}] 清缓存后的内存刷新失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  bus(): EventBus {
    return this.events;
  }

  private contextOf(id: ModuleId) {
    const reader = this.options.settings;
    return {
      settings: {
        get: <T>(key: string): T => reader.get<T>(id, key),
        ...(reader.has ? { has: (key: string): boolean => reader.has!(id, key) } : {}),
        module: () => reader.module(id),
        set: (key: string, value: unknown) => this.options.settings.set(id, key, value),
        state: {
          get: <T>(key: string, fallback: T): T => this.options.settings.getState<T>(id, key, fallback),
          set: (key: string, value: unknown) => this.options.settings.setState(id, key, value),
        },
      },
      events: this.events,
      log: (message: string) => this.log(`[${id}] ${message}`),
      views: this.options.views,
      data: this.options.data,
      // 没配跳转能力时给一个会明说的替身，别让模块静默失效
      navigate: this.options.navigate ?? {
        openAt: async (path: string) => {
          this.log(`[${id}] 没有配置跳转能力，无法打开 ${path}`);
        },
        openView: async (viewId: string) => {
          this.log(`[${id}] 没有配置跳转能力，无法打开视图 ${viewId}`);
        },      },
    };
  }
}
