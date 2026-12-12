// 快照 / 缓存域（M3-18）：仪表盘要的四个"后端相关"宿主成员。
//
// 这四个成员在旧主类里都围绕**快照后端**（SnapshotBackend / SnapshotStore）转：
//   · `dayKey`      —— 纯函数，不依赖后端，真实现；
//   · `recordCheckpoint` —— 旧 `if (this.snapshot) return this.snapshot.recordCheckpoint(); return 0`；
//   · `pruneCache`  —— 旧 `if (this.snapshot) ... else snapStore...`；
//   · `getCacheStats` —— 旧 `snapStore.getCacheStats()` + events.sizeBytes() + searchCacheSizeBytes()。
//
// `changeSource`（git / 快照后端整条链）未搬，所以 `snapshot` 恒为 null。三个降级行为因此**照抄
// 旧代码在 `snapshot === null` 时的语义**，而不是自己发明一套"假成功"：
//   · `recordCheckpoint` 返回 0 —— 与旧 snapshot=null 时的 `return 0` 一字不差；
//   · `pruneCache` 返回 0 —— 旧 snapshot=null 时会转走 `snapStore`（快照存储）真清理，本仓连
//     `snapStore` 也没搬，所以无可清理，返回 0 并在这里记账；
//   · `getCacheStats` 只把 `events`（EventsStore，已搬、真实）的字节数并入 totalBytes，
//     其余 index/blob/searchCache 恒 0 —— 不是"缓存很小"，是这三块后端未搬、没有可统计对象。
//
// 为什么不干脆不提供、让仪表盘 catch 成 null：`recordCheckpoint` / `pruneCache` 在视图里是
// **无 `?.` 的硬调用**（点按钮即触发），不提供就是 `this.plugin.xxx is not a function`，比
// "点下去返回 0"更糟。给明确的 0 降级，并在注释写明来源，接手者一眼就知道这是后端缺口。

import type { ChangelogAppPort } from "../public.ts";
import { dateKey } from "../ports/01/utils/date.ts";
import type { LegacyChangelogHost } from "./types.ts";

export interface SnapshotApi {
  dayKey(d: Date): string;
  getCacheStats(): Promise<{
    totalBytes: number;
    indexBytes: number;
    blobBytes: number;
    blobCount: number;
    eventsBytes: number;
    searchCacheBytes?: number;
  }>;
  pruneCache(): Promise<number>;
  recordCheckpoint(): Promise<number>;
}

export function createSnapshotApi(host: LegacyChangelogHost, _app: ChangelogAppPort): SnapshotApi {
  /** 旧 `main.ts:2340`：`dayKey(d) { return dateKey(d); }` —— 纯函数，无降级可言。 */
  function dayKey(d: Date): string {
    return dateKey(d);
  }

  /**
   * 旧 `main.ts:1277` `getCacheStats()`：快照存储 + 事件台账 + 搜索缓存三块合计。
   * 三块里只有事件台账（`host.events`）已搬，其余两块后端未搬 → 只并事件字节，其余 0。
   */
  async function getCacheStats(): Promise<{
    totalBytes: number;
    indexBytes: number;
    blobBytes: number;
    blobCount: number;
    eventsBytes: number;
    searchCacheBytes?: number;
  }> {
    const stats = {
      totalBytes: 0,
      indexBytes: 0,
      blobBytes: 0,
      blobCount: 0,
      eventsBytes: 0,
      searchCacheBytes: 0,
    };
    if (host.events?.sizeBytes) {
      const evBytes = await host.events.sizeBytes();
      stats.eventsBytes = evBytes;
      stats.totalBytes += evBytes;
    }
    return stats;
  }

  /**
   * 旧 `main.ts:1298` `pruneCache()`：清理孤立快照 blob。
   * snapshot 与 snapStore 均未搬 → 无可清理，返回 0。真实清理要等快照后端链搬进来。
   */
  async function pruneCache(): Promise<number> {
    return 0;
  }

  /**
   * 旧 `main.ts:1316` `recordCheckpoint()`：`if (this.snapshot) return this.snapshot.recordCheckpoint(); return 0;`
   * snapshot=null → 返回 0，照抄。
   */
  async function recordCheckpoint(): Promise<number> {
    return 0;
  }

  return { dayKey, getCacheStats, pruneCache, recordCheckpoint };
}
