// 02「高亮块」data.json 顶层数据键 → 独立文件（P0）
// ------------------------------------------------------------------
// 合一后 02 的 `loadData/saveData` 原本只接了一件事：把 `highlight-blocks-settings` 映射到
// 统一设置库的 state 桶，其余顶层键**全部丢弃**。后果不是"少个缓存"，而是真丢用户数据：
//   · `healthCenter`（小镇居民 settings/cache/snapshots/careHistory）读回 null、写完就没了
//   · `highlight-blocks-data`（评分/日记/人生事件/复制次数）写成空
//   · `highlight-blocks-pasture`（田野牧场旧位置）没有回退来源
//   · `highlight-blocks-index/scan-records/memory-eco` 每次重启都从零开始
//
// 本件把顶层键拆成「一文件一键」，落到 `<插件目录>/cache/knowledge/legacy-data/`：
//   · 与内核 SettingsStore 的整份 data.json 覆盖写彻底解耦（设置保存不再带走块数据）
//   · 仍走 02 的 read-modify-write 协议（`runExclusiveData` 读到的对象 → 改 → 回写整份），
//     因为搬迁件的调用方式不能改
//
// 为什么写在 cache 下而不是 data.json：02 legacy 本来就把大块动态数据往缓存目录挪
// （`dynamic-data.json` 的注释写的就是"与 data.json 分离，避免设置/缓存冲突"）。
// 代价是「清缓存」必须知道这些文件是用户数据 —— 见 `core/cache/clear.ts` 的保护清单。
//
// 不在本件做单键脏标记：`saveData` 收到的是整份对象，键是否变化用序列化结果比对，
// 没变就不落盘（否则每次点一次评分会把 5 个文件全重写一遍）。

import type { CacheStore } from "../../core/cache/store.ts";

const SETTINGS_KEY = "highlight-blocks-settings";

/**
 * 顶层键 → 文件名。settings 不在这里：它继续落统一设置库（state 桶），
 * 不走文件，避免出现「第二份设置」。
 */
export const KNOWLEDGE_DATA_FILES: Readonly<Record<string, string>> = {
  "highlight-blocks-index": "index.json",
  "highlight-blocks-scan-records": "scan-records.json",
  "highlight-blocks-data": "block-data.json",
  "highlight-blocks-memory-eco": "memory-eco.json",
  "highlight-blocks-pasture": "pasture.json",
  healthCenter: "health-center.json",
};

export interface KnowledgeDataOptions {
  store: CacheStore;
  /** 当前设置（设置页/宿主共享的同一份对象） */
  readSettings(): unknown;
  /** 写回统一设置库（`ctx.settings.state.set("pluginSettings", next)`） */
  writeSettings(next: unknown): Promise<void>;
}

function toJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export class KnowledgeLegacyDataStore {
  /** 上次落盘的序列化结果：用于"没变就不写" */
  private readonly written = new Map<string, string>();
  private settingsJson = "";

  constructor(private readonly opts: KnowledgeDataOptions) {}

  /**
   * 02 视角的完整顶层对象：settings + 各数据键。
   * 文件不存在就不放这个键（02 的读法都是 `data?.[key] ?? 默认`，缺键等于空）。
   */
  async loadData(): Promise<Record<string, unknown>> {
    const settings = this.opts.readSettings();
    this.settingsJson = toJson(settings);
    const out: Record<string, unknown> = { [SETTINGS_KEY]: settings };

    for (const [key, file] of Object.entries(KNOWLEDGE_DATA_FILES)) {
      const r = await this.opts.store.readJson(file);
      if (r.status === "ok") {
        out[key] = r.data;
        this.written.set(key, toJson(r.data));
      } else {
        // missing / corrupt 都不回填空值：坏文件留给下一次保存覆盖，读侧先按"没有"
        this.written.delete(key);
      }
    }

    return out;
  }

  /**
   * 整份回写。只写变化过的键；settings 走设置库，其余走独立文件。
   * 文件写入是串行 + 原子的（见 core/cache/store.ts），await 返回即已落盘。
   */
  async saveData(data: unknown): Promise<void> {
    const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : {};

    const settings = obj[SETTINGS_KEY];
    if (settings && typeof settings === "object") {
      const json = toJson(settings);
      if (json !== this.settingsJson) {
        await this.opts.writeSettings(settings);
        this.settingsJson = json;
      }
    }

    for (const [key, file] of Object.entries(KNOWLEDGE_DATA_FILES)) {
      if (!(key in obj)) continue;
      const value = obj[key];
      // undefined 对齐真 Plugin 的 JSON 省略语义 = 删除该键：物理删独立文件，不写入
      // （analytics 迁移后会用 savePluginDataKey(..., undefined) 清旧键，此前误写成 fs 报错）。
      if (value === undefined) {
        await this.opts.store.remove(file);
        this.written.delete(key);
        continue;
      }
      const json = toJson(value);
      if (this.written.get(key) === json) continue;
      await this.opts.store.writeJson(file, value);
      this.written.set(key, json);
    }
  }
}
