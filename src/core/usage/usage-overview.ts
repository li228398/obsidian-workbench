// 豆包工作 · 使用概况纯函数核心（2026-12-17 深度融合）
//
// 定位：变动日历「使用概况」模式的数据内核——把「停留时长（data/view-dwell）」与
// 「实质互动事件（data/memory-logs）」两份逐日聚合文件，折成一眼能看懂的热/冷功能画像。
// 纪律：
//   · 只读、不写、不缓存整库：每次打开现读磁盘上的逐日 JSON（≤180 个极小文件），不建第二份缓存；
//   · 纯函数 buildUsageOverview 与读盘 readUsageOverview 分离，单测直接喂假数据；
//   · 视图中文名/所属模块直接取导航表（core/views/nav）唯一真源，不手抄名单。

import { NAV } from "../views/nav.ts";

export interface UsageDayTable {
  /** YYYY-MM-DD */
  date: string;
  /** viewType -> 当天累计秒数 */
  table: Record<string, number>;
}

export interface UsageViewMeta {
  id: string;
  label: string;
  moduleId: string;
  moduleLabel: string;
}

export type UsageTemperature = "hot" | "warm" | "cold";

export interface UsageViewRow extends UsageViewMeta {
  seconds: number;
  todaySeconds: number;
  /** 占总停留的比例 0–1 */
  share: number;
  temperature: UsageTemperature;
}

export interface UsageDailyPoint {
  date: string;
  sec: number;
}

export interface UsageKindStat {
  kind: string;
  label: string;
  count: number;
}

export interface UsageOverview {
  totalSec: number;
  todaySec: number;
  weekSec: number;
  activeDays: number;
  /** 有停留记录的视图，按时长降序 */
  rows: UsageViewRow[];
  hot: UsageViewRow[];
  cold: UsageViewRow[];
  /** 有记录但从未停留的视图（按导航表顺序，已收编的旧视图不算「冷功能」） */
  unused: UsageViewMeta[];
  /** 最近 14 天每天的总停留秒数（缺的天补 0） */
  daily: UsageDailyPoint[];
  eventTotal: number;
  eventKinds: UsageKindStat[];
}

/** 使用概况的读取窗口：与 dwell / memoryService 的默认保留窗口一致。 */
export const USAGE_WINDOW_DAYS = 180;
export const USAGE_SPARK_DAYS = 14;

const KIND_LABELS: Record<string, string> = {
  collect: "采集",
  edit: "修订",
  merge: "合并",
  favorite: "收藏",
  star: "星标",
  rate: "评分",
  tag: "标签",
  cite: "计划引用",
  reference: "引用",
  export: "导出",
  roam: "漫游重逢",
  review: "复习",
  delete: "删除",
  theme: "主题",
  structure: "引用结构",
  workshop: "工坊合成",
  mood: "居民日记",
  health: "健康自检",
  dwell: "停留阅读",
};

/** 导航表拍平后的全部视图元信息（顺序 = 导航顺序）。 */
export function listUsageViews(): UsageViewMeta[] {
  const out: UsageViewMeta[] = [];
  for (const mod of NAV) {
    for (const group of mod.groups) {
      for (const view of group.views) {
        out.push({ id: view.id, label: view.label, moduleId: mod.id, moduleLabel: mod.label });
      }
    }
  }
  return out;
}

export function usageViewLabelMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const v of listUsageViews()) map.set(v.id, v.label);
  return map;
}

/** 本地日期键 YYYY-MM-DD（不用 toISOString，避免时区把一天算歪）。 */
export function usageDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 以 todayKey 为终点往前推 n 天（含今天），返回升序日期键。 */
export function recentDateKeys(todayKey: string, n: number): string[] {
  const [y, m, d] = todayKey.split("-").map(Number);
  const base = new Date(y, (m || 1) - 1, d || 1);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
    out.push(usageDateKey(dt));
  }
  return out;
}

/** 秒 → 人话时长（使用概况里统一口径的最小展示单元）。 */
export function formatUsageDuration(sec: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  if (s < 60) return s > 0 ? `${s} 秒` : "0 分";
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export interface BuildUsageInput {
  days: UsageDayTable[];
  /** 事件计数：kind -> 条数（缺省视为未采集） */
  eventCounts?: Record<string, number>;
  /** 以哪一天为「今天」（YYYY-MM-DD），缺省取系统本地日期 */
  today?: string;
  /** 参与「冷功能」统计的视图清单，缺省 = 导航表全部视图 */
  allViews?: UsageViewMeta[];
}

/**
 * 纯聚合：停留时长排序 + 热/温/冷分档 + 近 14 天趋势 + 互动事件摘要。
 *
 * 分档口径（可解释、稳定，不随视图总数变化太多）：
 *   · hot  = 占累计停留 ≥ 15%，或并列第一且累计 ≥ 10 分钟；
 *   · warm = 有停留但未达 hot；
 *   · cold = 有停留但累计 < 60 秒（点开就走，几乎没用起来）；
 *   · unused = 导航里有、180 天内 0 停留 —— 才是真正该考虑收敛的「冷功能」。
 */
export function buildUsageOverview(input: BuildUsageInput): UsageOverview {
  const today = input.today ?? usageDateKey(new Date());
  const allViews = input.allViews ?? listUsageViews();
  const metaById = new Map<string, UsageViewMeta>();
  for (const v of allViews) metaById.set(v.id, v);

  const validKeys = new Set(recentDateKeys(today, USAGE_WINDOW_DAYS));
  const weekKeys = new Set(recentDateKeys(today, 7));
  const sortedDays = [...input.days]
    .filter((d) => validKeys.has(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const totals = new Map<string, number>();
  const todayTotals = new Map<string, number>();
  const byDate = new Map<string, number>();
  let activeDays = 0;

  for (const day of sortedDays) {
    let daySum = 0;
    for (const [id, raw] of Object.entries(day.table ?? {})) {
      const sec = Number(raw);
      if (!Number.isFinite(sec) || sec <= 0) continue;
      totals.set(id, (totals.get(id) ?? 0) + sec);
      daySum += sec;
      if (day.date === today) todayTotals.set(id, (todayTotals.get(id) ?? 0) + sec);
    }
    if (daySum > 0) activeDays += 1;
    byDate.set(day.date, (byDate.get(day.date) ?? 0) + daySum);
  }

  let totalSec = 0;
  let todaySec = 0;
  let weekSec = 0;
  for (const [id, sec] of totals) {
    totalSec += sec;
    todaySec += todayTotals.get(id) ?? 0;
    void id;
  }
  for (const day of sortedDays) {
    if (weekKeys.has(day.date)) weekSec += byDate.get(day.date) ?? 0;
  }

  const rows: UsageViewRow[] = [];
  for (const [id, seconds] of totals) {
    const meta = metaById.get(id) ?? {
      id,
      label: usageViewLabelMap().get(id) ?? id,
      moduleId: "legacy",
      moduleLabel: "已收编旧视图",
    };
    rows.push({
      ...meta,
      seconds,
      todaySeconds: todayTotals.get(id) ?? 0,
      share: totalSec > 0 ? seconds / totalSec : 0,
      temperature: "warm",
    });
  }
  rows.sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label, "zh-Hans-CN"));

  const topSec = rows[0]?.seconds ?? 0;
  for (const row of rows) {
    if (row.share >= 0.15 || (topSec >= 600 && row.seconds === topSec)) row.temperature = "hot";
    else if (row.seconds < 60) row.temperature = "cold";
    else row.temperature = "warm";
  }

  const usedIds = new Set(totals.keys());
  const unused = allViews.filter((v) => !usedIds.has(v.id));

  const sparkKeys = recentDateKeys(today, USAGE_SPARK_DAYS);
  const daily: UsageDailyPoint[] = sparkKeys.map((date) => ({ date, sec: byDate.get(date) ?? 0 }));

  const eventCounts = input.eventCounts ?? {};
  const eventKinds: UsageKindStat[] = Object.entries(eventCounts)
    .filter(([, c]) => Number.isFinite(c) && c > 0)
    .map(([kind, count]) => ({ kind, label: KIND_LABELS[kind] ?? kind, count }))
    .sort((a, b) => b.count - a.count);
  const eventTotal = eventKinds.reduce((s, e) => s + e.count, 0);

  return {
    totalSec,
    todaySec,
    weekSec,
    activeDays,
    rows,
    hot: rows.filter((r) => r.temperature === "hot"),
    cold: rows.filter((r) => r.temperature === "cold"),
    unused,
    daily,
    eventTotal,
    eventKinds,
  };
}

/** 读盘所需的最小 adapter 面（Obsidian DataAdapter 天然满足）。 */
export interface UsageReadAdapter {
  exists(path: string): Promise<boolean>;
  list(path: string): Promise<{ files: string[] }>;
  read(path: string): Promise<string>;
}

function baseName(p: string): string {
  return p.split("/").pop()?.split("\\").pop() ?? p;
}

function isDayJson(name: string): boolean {
  return /^\d{4}-\d{2}-\d{2}\.json$/.test(baseName(name));
}

/**
 * 现读磁盘：遍历 data/view-dwell 与 data/memory-logs 的逐日文件，直接折成使用概况。
 * 目录不存在 / 单文件损坏都静默跳过（首次使用前本来就没有数据）。
 */
export async function readUsageOverview(
  adapter: UsageReadAdapter,
  pluginDir: string,
  opts: { today?: string; allViews?: UsageViewMeta[] } = {},
): Promise<UsageOverview> {
  const today = opts.today ?? usageDateKey(new Date());
  const validKeys = new Set(recentDateKeys(today, USAGE_WINDOW_DAYS));
  const root = pluginDir.replace(/\\/g, "/").replace(/\/+$/, "");

  const days: UsageDayTable[] = [];
  const dwellDir = `${root}/data/view-dwell`;
  try {
    if (await adapter.exists(dwellDir)) {
      const listed = await adapter.list(dwellDir);
      for (const file of listed.files ?? []) {
        if (!isDayJson(file)) continue;
        const date = baseName(file).replace(/\.json$/, "");
        if (!validKeys.has(date)) continue;
        try {
          const parsed = JSON.parse(await adapter.read(file)) as Record<string, unknown>;
          const table: Record<string, number> = {};
          for (const [id, raw] of Object.entries(parsed ?? {})) {
            const sec = Number(raw);
            if (Number.isFinite(sec) && sec > 0) table[id] = sec;
          }
          days.push({ date, table });
        } catch {
          /* 单日文件坏了跳过 */
        }
      }
    }
  } catch {
    /* 目录列不出来按无数据处理 */
  }

  const eventCounts: Record<string, number> = {};
  const logDir = `${root}/data/memory-logs`;
  try {
    if (await adapter.exists(logDir)) {
      const listed = await adapter.list(logDir);
      for (const file of listed.files ?? []) {
        if (!isDayJson(file)) continue;
        const date = baseName(file).replace(/\.json$/, "");
        if (!validKeys.has(date)) continue;
        try {
          const arr = JSON.parse(await adapter.read(file)) as Array<{ kind?: unknown; ts?: unknown }>;
          if (!Array.isArray(arr)) continue;
          for (const entry of arr) {
            const kind = typeof entry?.kind === "string" ? entry.kind : "";
            if (!kind) continue;
            eventCounts[kind] = (eventCounts[kind] ?? 0) + 1;
          }
        } catch {
          /* 单日事件文件坏了跳过 */
        }
      }
    }
  } catch {
    /* 同上 */
  }

  return buildUsageOverview({ days, eventCounts, today, allViews: opts.allViews });
}