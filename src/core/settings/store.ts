// 设置读写（M0-3）
// 唯一入口：任何模块都不许自己读 data.json，一律经这里。
// 三个不变式：
//   1. 落盘键固定为 `modules.<moduleId>.<key>`，模块不能自造顶层键；
//   2. 只接受注册表里声明过的键（写错 key 立刻报错，不静默存垃圾）；
//   3. 旧插件 data.json 原样存进 `_legacy`，只读、永不参与读写。

import type { SettingItem, SettingsSection } from "./types.ts";
import { getByPath, setByPath } from "./registry.ts";

export const SETTINGS_SCHEMA_VERSION = 1;
export const SETTINGS_BACKUP_FORMAT = "workbench-settings-backup";
export const SETTINGS_BACKUP_VERSION = 1;

export interface SettingsBackup {
  format: typeof SETTINGS_BACKUP_FORMAT;
  version: typeof SETTINGS_BACKUP_VERSION;
  exportedAt: string;
  modules: Record<string, Record<string, unknown>>;
}

export interface SettingsBackupChange {
  moduleId: string;
  key: string;
  value: unknown;
}

export interface SettingsBackupPreview {
  /** 备份涉及/当前的声明设置项总数（不含按钮） */
  total: number;
  changed: SettingsBackupChange[];
  unchanged: number;
  /** 备份里存在、但当前版本未声明的键数量（导入时忽略） */
  ignored: number;
}

function parseSettingPath(path: string): { moduleId: string; key: string } | null {
  if (!path.startsWith("modules.")) return null;
  const rest = path.slice("modules.".length);
  const dot = rest.indexOf(".");
  if (dot <= 0 || dot === rest.length - 1) return null;
  return { moduleId: rest.slice(0, dot), key: rest.slice(dot + 1) };
}

/** 导入前校验备份壳结构；返回 modules 桶，不检查具体值（值由 schema 清洗）。 */
export function validateSettingsBackup(raw: unknown): Record<string, Record<string, unknown>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("设置备份格式不正确：文件内容不是对象");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== SETTINGS_BACKUP_FORMAT) {
    throw new Error("不是工作台设置备份文件（format 不匹配）");
  }
  if (obj.version !== SETTINGS_BACKUP_VERSION) {
    throw new Error(`设置备份版本不支持（需要 v${SETTINGS_BACKUP_VERSION}）`);
  }
  const mods = obj.modules;
  if (!mods || typeof mods !== "object" || Array.isArray(mods)) {
    throw new Error("设置备份格式不正确：缺少 modules 对象");
  }
  for (const [mid, bag] of Object.entries(mods as Record<string, unknown>)) {
    if (!bag || typeof bag !== "object" || Array.isArray(bag)) {
      throw new Error(`设置备份格式不正确：modules.${mid} 不是对象`);
    }
  }
  return mods as Record<string, Record<string, unknown>>;
}

function cloneDefault(value: unknown): unknown {
  return Array.isArray(value) ? [...value] : value;
}

function sameSettingValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return false;
}

function finiteNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * 按声明 schema 做基础类型清洗：读写旧数据 / 手改 data.json / 迁移共用同一口径。
 * 坏类型回退默认值；数字字符串归一为 number；不在这里做范围钳制（由设置页输入框与各模块投影各自兜底）。
 */
export function sanitizeSettingValue(item: SettingItem, raw: unknown): unknown {
  switch (item.kind) {
    case "toggle":
      return typeof raw === "boolean" ? raw : item.default;
    case "text":
    case "textarea":
      return typeof raw === "string" ? raw : item.default;
    case "number":
    case "slider": {
      const n = finiteNumber(raw);
      // 只收类型与数值字符串归一，不在这里改范围：各模块投影有自己的范围兜底语义（夹紧 / 回默认），
      // 用户在设置页输入越界值时由 render.ts 失焦按 min/max/step 钳制后再调用 set。
      return n === null ? item.default : n;
    }
    case "dropdown":
      return typeof raw === "string" && item.options.some((o) => o.value === raw) ? raw : item.default;
    case "multiselect": {
      if (!Array.isArray(raw)) return [...item.default];
      const allowed = new Set(item.options.map((o) => o.value));
      const out: string[] = [];
      for (const value of raw) {
        if (typeof value === "string" && allowed.has(value) && !out.includes(value)) out.push(value);
      }
      return out;
    }
    case "color":
      return typeof raw === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)
        ? raw
        : item.default;
    case "button":
      return raw;
  }
}

export interface SettingsData {
  schemaVersion: number;
  modules: Record<string, Record<string, unknown>>;
  /**
   * 界面状态：折叠、最近打开、计数。与设置分开存，不进 registry、不给默认值。
   * M0-4 迁移器写的就是这里（`state.<模块>.<key>`）。
   */
  state?: Record<string, Record<string, unknown>>;
  /** 旧三插件 data.json 的原始副本，供回滚与对账；不参与读写 */
  _legacy?: Record<string, unknown>;
}

/** 旧键 → 新键的映射。from 为旧 data.json 里的顶层键名。 */
export interface LegacyMapping {
  /** 旧数据来源插件，仅用于报告 */
  readonly plugin: "01" | "02" | "03";
  readonly from: string;
  readonly to: string;
}

export function emptySettings(): SettingsData {
  return { schemaVersion: SETTINGS_SCHEMA_VERSION, modules: {} };
}

export class SettingsStore {
  private data: SettingsData;
  private readonly defaultsByPath: Map<string, unknown>;
  private readonly itemsByPath: Map<string, SettingItem>;
  private readonly knownKeys: Set<string>;
  private readonly persist: (data: SettingsData) => Promise<void>;
  /** 串行落盘队列：避免连续输入 / 快速切换时多个异步写交叉，旧快照后落盘覆盖新值。 */
  private persistTail: Promise<void> = Promise.resolve();

  constructor(
    initial: SettingsData | undefined,
    sections: readonly SettingsSection[],
    persist: (data: SettingsData) => Promise<void>,
  ) {
    this.data = normalize(initial);
    this.persist = persist;
    this.defaultsByPath = new Map();
    this.itemsByPath = new Map();
    this.knownKeys = new Set();
    for (const section of sections) {
      for (const item of section.items) {
        if (item.kind === "button") continue;
        const path = `modules.${section.id}.${item.key}`;
        this.defaultsByPath.set(path, item.default);
        this.itemsByPath.set(path, item);
        this.knownKeys.add(path);
      }
    }
  }

  private schedulePersist(): Promise<void> {
    const snapshot = structuredClone(this.data);
    const run = this.persistTail.then(() => this.persist(snapshot));
    this.persistTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** 读：未落盘时回落到 schema 默认值；已落盘但坏类型 / 越界时按 schema 清洗回退。 */
  get<T>(moduleId: string, key: string): T {
    const path = this.path(moduleId, key, true);
    const item = this.itemsByPath.get(path);
    if (!item || item.kind === "button") return this.defaultsByPath.get(path) as T;
    const value = getByPath(this.data as unknown as Record<string, unknown>, path);
    if (value === undefined) return cloneDefault(item.default) as T;
    return sanitizeSettingValue(item, value) as T;
  }

  /** 是否显式落盘过（不是 schema 默认值）：旧 state 桶里的迁移值 fallback 时用。 */
  has(moduleId: string, key: string): boolean {
    const path = this.path(moduleId, key, true);
    return getByPath(this.data as unknown as Record<string, unknown>, path) !== undefined;
  }

  async set(moduleId: string, key: string, value: unknown): Promise<void> {
    const path = this.path(moduleId, key, false);
    const item = this.itemsByPath.get(path);
    const clean = item ? sanitizeSettingValue(item, value) : value;
    setByPath(this.data as unknown as Record<string, unknown>, path, clean);
    await this.schedulePersist();
  }

  /** 把某模块已声明的设置项恢复为 schema 默认值并落盘（2026-12-18，设置页「重置本区默认值」）。
   *  只动该模块声明过的键（button 类纯动作项跳过）；只返回**实际发生变化的**键与默认值，供调用方通知模块刷新。
   *  已经是默认值的项不重复写盘、不触发模块回调（避免一次重置把几十项副作用全跑一遍）。 */
  async resetModule(moduleId: string): Promise<Array<{ key: string; value: unknown }>> {
    const prefix = `modules.${moduleId}.`;
    const changed: Array<{ key: string; value: unknown }> = [];
    for (const [path, value] of this.defaultsByPath) {
      if (!path.startsWith(prefix)) continue;
      const key = path.slice(prefix.length);
      const before = getByPath(this.data as unknown as Record<string, unknown>, path);
      if (before === undefined) continue;
      const item = this.itemsByPath.get(path);
      const effective = item ? sanitizeSettingValue(item, before) : before;
      if (sameSettingValue(effective, value)) continue;
      const next = cloneDefault(value);
      setByPath(this.data as unknown as Record<string, unknown>, path, next);
      changed.push({ key, value: next });
    }
    if (changed.length > 0) await this.schedulePersist();
    return changed;
  }

  /** 某模块当前偏离默认值的单个键（与重置同口径：未落盘按默认、按 schema 清洗后比较）。 */
  isModified(moduleId: string, key: string): boolean {
    return this.isPathModified(this.path(moduleId, key, true));
  }

  private isPathModified(path: string): boolean {
    const raw = getByPath(this.data as unknown as Record<string, unknown>, path);
    if (raw === undefined) return false;
    const item = this.itemsByPath.get(path);
    const effective = item ? sanitizeSettingValue(item, raw) : raw;
    const value = this.defaultsByPath.get(path);
    return !sameSettingValue(effective, value);
  }

  /** 某模块当前偏离默认值的键（与重置同口径：未落盘按默认、按 schema 清洗后比较）。 */
  modifiedKeys(moduleId: string): string[] {
    const prefix = `modules.${moduleId}.`;
    const out: string[] = [];
    for (const path of this.defaultsByPath.keys()) {
      if (!path.startsWith(prefix)) continue;
      if (this.isPathModified(path)) out.push(path.slice(prefix.length));
    }
    return out;
  }

  /** 单条设置恢复默认（2027-01-01 设置页「只看已修改 + 单项恢复」）。
   *  已经是默认 / 未落盘时返回 null；只写这一项并落盘一次，其他设置不动。 */
  async resetKey(moduleId: string, key: string): Promise<{ key: string; value: unknown } | null> {
    const path = this.path(moduleId, key, false);
    if (!this.isPathModified(path)) return null;
    const value = this.defaultsByPath.get(path);
    const next = cloneDefault(value);
    setByPath(this.data as unknown as Record<string, unknown>, path, next);
    await this.schedulePersist();
    return { key, value: cloneDefault(next) };
  }

  /** 导出完整设置备份（所有声明设置项的有效值，不带界面状态 / _legacy）。 */
  exportBackup(now = new Date()): SettingsBackup {
    const modules: Record<string, Record<string, unknown>> = {};
    for (const path of this.defaultsByPath.keys()) {
      const parsed = parseSettingPath(path);
      if (!parsed) continue;
      const value = this.get(parsed.moduleId, parsed.key);
      (modules[parsed.moduleId] ??= {})[parsed.key] = cloneDefault(value);
    }
    return {
      format: SETTINGS_BACKUP_FORMAT,
      version: SETTINGS_BACKUP_VERSION,
      exportedAt: now.toISOString(),
      modules,
    };
  }

  /** 预演导入：只算不写，供确认弹窗显示会改多少项、忽略多少未知项。
   *  口径：备份里缺失的新版本声明项按默认值处理（整套覆盖恢复）。 */
  previewBackup(raw: unknown): SettingsBackupPreview {
    const modules = validateSettingsBackup(raw);
    let ignored = 0;
    for (const [mid, bag] of Object.entries(modules)) {
      for (const key of Object.keys(bag)) {
        if (!this.itemsByPath.has(`modules.${mid}.${key}`)) ignored += 1;
      }
    }
    const changed: SettingsBackupChange[] = [];
    let unchanged = 0;
    for (const [path, item] of this.itemsByPath) {
      const parsed = parseSettingPath(path);
      if (!parsed) continue;
      const bag = modules[parsed.moduleId];
      const has = !!bag && Object.prototype.hasOwnProperty.call(bag, parsed.key);
      const def = this.defaultsByPath.get(path);
      const next = has ? sanitizeSettingValue(item, bag[parsed.key]) : cloneDefault(def);
      const current = this.get(parsed.moduleId, parsed.key);
      if (sameSettingValue(current, next)) unchanged += 1;
      else changed.push({ moduleId: parsed.moduleId, key: parsed.key, value: cloneDefault(next) });
    }
    return { total: this.itemsByPath.size, changed, unchanged, ignored };
  }

  /** 按备份整套覆盖恢复设置：备份里的声明项写入（按 schema 清洗），缺失的声明项恢复默认；
   *  未知键 / 按钮忽略；只落盘一次，只返回真正发生变化的项供模块回调。 */
  async importBackup(raw: unknown): Promise<SettingsBackupPreview> {
    const modules = validateSettingsBackup(raw);
    const preview = this.previewBackup(raw);
    if (preview.changed.length === 0) return preview;
    for (const change of preview.changed) {
      const path = `modules.${change.moduleId}.${change.key}`;
      const item = this.itemsByPath.get(path);
      if (!item) continue;
      const bag = modules[change.moduleId];
      const has = !!bag && Object.prototype.hasOwnProperty.call(bag, change.key);
      const def = this.defaultsByPath.get(path);
      const next = has ? sanitizeSettingValue(item, bag[change.key]) : cloneDefault(def);
      setByPath(this.data as unknown as Record<string, unknown>, path, cloneDefault(next));
    }
    await this.schedulePersist();
    return preview;
  }

  /** 整模块取一份快照（渲染一屏时用，避免逐项 get）。 */
  module(moduleId: string): Record<string, unknown> {
    const raw = this.data.modules[moduleId] ?? {};
    const out: Record<string, unknown> = { ...raw };
    for (const [path, value] of this.defaultsByPath) {
      const prefix = `modules.${moduleId}.`;
      if (!path.startsWith(prefix)) continue;
      const key = path.slice(prefix.length);
      if (!(key in out)) out[key] = value;
    }
    return out;
  }

  snapshot(): SettingsData {
    return structuredClone(this.data);
  }

  /** 读界面状态：不校验声明（状态没有 schema），取不到返回 fallback */
  getState<T>(moduleId: string, key: string, fallback: T): T {
    const bag = this.data.state?.[moduleId];
    const value = bag && typeof bag === "object" ? bag[key] : undefined;
    return value === undefined ? fallback : (value as T);
  }

  async setState(moduleId: string, key: string, value: unknown): Promise<void> {
    const state = (this.data.state ??= {});
    (state[moduleId] ??= {})[key] = value;
    await this.schedulePersist();
  }

  /**
   * 导入旧插件数据：先整份存进 `_legacy`（只读留档），再按映射搬值。
   * 幂等：目标键已有值就不覆盖；重复调用不会改变结果。
   */
  importLegacy(
    legacy: Record<string, Record<string, unknown>>,
    mappings: readonly LegacyMapping[],
  ): { imported: string[]; skipped: string[]; missing: string[] } {
    const imported: string[] = [];
    const skipped: string[] = [];
    const missing: string[] = [];

    this.data._legacy = structuredClone(legacy);

    for (const map of mappings) {
      const raw = legacy[map.plugin];
      if (!raw) {
        missing.push(`${map.plugin}:${map.from}`);
        continue;
      }
      if (!(map.from in raw)) {
        missing.push(`${map.plugin}:${map.from}`);
        continue;
      }
      const current = getByPath(this.data as unknown as Record<string, unknown>, map.to);
      if (current !== undefined) {
        skipped.push(map.to);
        continue;
      }
      setByPath(this.data as unknown as Record<string, unknown>, map.to, raw[map.from]);
      imported.push(map.to);
    }
    return { imported, skipped, missing };
  }

  /**
   * 并入一份迁移产物（P6-4，来自 `core/migrate/plan.ts` 的 compose）。
   * 幂等且**不覆盖已有值**：目标键当前有值就跳过，保护用户在合一里已改过的配置；
   * 界面状态同理。`_legacy` 整份留档。写盘由本方法自己完成（与 set 口径一致）。
   */
  async importMigration(imported: SettingsData): Promise<{ imported: string[]; skipped: string[] }> {
    const importedKeys: string[] = [];
    const skipped: string[] = [];

    for (const [mod, bag] of Object.entries(imported.modules ?? {})) {
      const target = (this.data.modules[mod] ??= {});
      for (const [k, v] of Object.entries(bag ?? {})) {
        const path = `modules.${mod}.${k}`;
        if (target[k] !== undefined) {
          skipped.push(path);
          continue;
        }
        target[k] = v;
        importedKeys.push(path);
      }
    }

    const state = (this.data.state ??= {});
    for (const [mod, bag] of Object.entries(imported.state ?? {})) {
      const target = (state[mod] ??= {});
      for (const [k, v] of Object.entries(bag ?? {})) {
        const path = `state.${mod}.${k}`;
        if (target[k] !== undefined) {
          skipped.push(path);
          continue;
        }
        target[k] = v;
        importedKeys.push(path);
      }
    }

    if (imported._legacy) this.data._legacy = structuredClone(imported._legacy);
    await this.schedulePersist();
    return { imported: importedKeys, skipped };
  }

  private path(moduleId: string, key: string, reading: boolean): string {
    const path = `modules.${moduleId}.${key}`;
    if (reading) {
      if (!this.knownKeys.has(path)) {
        throw new Error(`未声明的设置项：${path}（先在模块的 settingsSection 里声明）`);
      }
    } else if (!this.knownKeys.has(path)) {
      throw new Error(`不能写入未声明的设置项：${path}`);
    }
    return path;
  }
}

/** 把任意来源的旧数据整形为合法 SettingsData，坏字段直接丢弃并升版本号。 */
export function normalize(raw: unknown): SettingsData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptySettings();
  const src = raw as Partial<SettingsData>;
  const modules: Record<string, Record<string, unknown>> = {};
  const rawModules = src.modules;
  if (rawModules && typeof rawModules === "object" && !Array.isArray(rawModules)) {
    for (const [id, value] of Object.entries(rawModules)) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        modules[id] = { ...(value as Record<string, unknown>) };
      }
    }
  }
  const out: SettingsData = { schemaVersion: SETTINGS_SCHEMA_VERSION, modules };
  const rawState = src.state;
  if (rawState && typeof rawState === "object" && !Array.isArray(rawState)) {
    const state: Record<string, Record<string, unknown>> = {};
    for (const [id, value] of Object.entries(rawState)) {
      if (value && typeof value === "object" && !Array.isArray(value)) state[id] = { ...(value as Record<string, unknown>) };
    }
    if (Object.keys(state).length) out.state = state;
  }
  if (src._legacy && typeof src._legacy === "object") out._legacy = src._legacy;
  return out;
}
