// 编年史视图聚合核心（纯函数，无 obsidian 依赖）
//
// 只读 ChronicleRecord[]：月度脉搏、活跃文件榜、节拍关联记录、写作高峰小时、最近事实。
// 所有函数确定、无随机、无 AI；视图层只负责渲染与交互。

import type { ChronicleRecord } from "./ports/01/core/chronicle.ts";
import { dayKeyOf, monthKeyOf, type Beat } from "./ports/01/core/chronicle-story.ts";

const DAY_MS = 86400000;

export interface MonthPulse {
  /** YYYY-MM */
  key: string;
  /** 去掉年份的短标签，如 "12月" */
  label: string;
  total: number;
  activeDays: number;
  files: number;
}

/** 月度脉搏：按月统计事实数、活跃天数、涉及文件数；按时间升序，仅取最近 limit 个月。 */
export function monthPulses(recs: ChronicleRecord[], limit = 12): MonthPulse[] {
  const map = new Map<string, { total: number; days: Set<string>; files: Set<string> }>();
  for (const r of recs) {
    const key = monthKeyOf(r.t);
    let cell = map.get(key);
    if (!cell) {
      cell = { total: 0, days: new Set(), files: new Set() };
      map.set(key, cell);
    }
    cell.total++;
    cell.days.add(dayKeyOf(r.t));
    if (r.p) cell.files.add(r.p);
  }
  return Array.from(map.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(-Math.max(1, limit))
    .map(([key, cell]) => ({
      key,
      label: `${Number(key.slice(5, 7))}月`,
      total: cell.total,
      activeDays: cell.days.size,
      files: cell.files.size,
    }));
}

export interface TopFile {
  path: string;
  count: number;
  /** 占同口径总改动量的比例 0–1。 */
  share: number;
}

/** 活跃文件榜：口径与 computeConcentration 一致（act.edit ≥20 用编辑，否则用全部带路径记录）。 */
export function topFiles(recs: ChronicleRecord[], limit = 6): TopFile[] {
  const edits = recs.filter((r) => r.k === "act.edit" && !!r.p);
  const source = edits.length >= 20 ? edits : recs.filter((r) => !!r.p);
  const counts = new Map<string, number>();
  for (const r of source) {
    const p = r.p as string;
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const total = Array.from(counts.values()).reduce((n, v) => n + v, 0);
  if (!total) return [];
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, limit))
    .map(([path, count]) => ({ path, count, share: count / total }));
}

/** 节拍对应的原始记录：爆发周取结束日前 7 天，日节拍取当天，月节拍取整月；按时间倒序。 */
export function beatRecords(beat: Beat, recs: ChronicleRecord[], limit = 8): ChronicleRecord[] {
  let from = 0;
  let to = 0;
  if (beat.kind === "burst" && beat.dayKey) {
    const end = Date.parse(`${beat.dayKey}T23:59:59.999`);
    to = end;
    from = Date.parse(`${beat.dayKey}T00:00:00.000`) - 6 * DAY_MS;
  } else if (beat.dayKey) {
    from = Date.parse(`${beat.dayKey}T00:00:00.000`);
    to = from + DAY_MS - 1;
  } else if (beat.monthKey) {
    from = Date.parse(`${beat.monthKey}-01T00:00:00.000`);
    const y = Number(beat.monthKey.slice(0, 4));
    const m = Number(beat.monthKey.slice(5, 7));
    to = Date.parse(`${m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`}-01T00:00:00.000`) - 1;
  } else {
    return [];
  }
  if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
  return recs
    .filter((r) => r.t >= from && r.t <= to)
    .sort((a, b) => b.t - a.t)
    .slice(0, Math.max(1, limit));
}

/** 写作高峰小时：只统计带 h 的 act.edit。 */
export function peakHour(recs: ChronicleRecord[]): { hour: number; count: number; share: number } | null {
  const buckets = new Array<number>(24).fill(0);
  let total = 0;
  for (const r of recs) {
    if (r.k !== "act.edit" || typeof r.h !== "number" || !Number.isFinite(r.h)) continue;
    const h = Math.max(0, Math.min(23, Math.floor(r.h)));
    buckets[h]++;
    total++;
  }
  if (!total) return null;
  let best = 0;
  for (let i = 1; i < 24; i++) if (buckets[i] > buckets[best]) best = i;
  return { hour: best, count: buckets[best], share: buckets[best] / total };
}

/** 最近事实：按时间倒序取前 limit 条。 */
export function recentRecords(recs: ChronicleRecord[], limit = 8): ChronicleRecord[] {
  return recs
    .slice()
    .sort((a, b) => b.t - a.t)
    .slice(0, Math.max(1, limit));
}

/** 节拍所属月份（用于月度脉搏联动筛选）。 */
export function beatMonth(beat: Beat): string {
  if (beat.monthKey) return beat.monthKey;
  if (beat.dayKey) return beat.dayKey.slice(0, 7);
  return monthKeyOf(beat.at);
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期。 */
export function relativeTime(t: number, now = Date.now()): string {
  const diff = Math.max(0, now - t);
  if (diff < 60 * 1000) return "刚刚";
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`;
  return dayKeyOf(t);
}

/** 记录的一句话描述（用于关联记录与最近事实）。 */
export function describeRecord(r: ChronicleRecord): string {
  switch (r.k) {
    case "file.new":
      return "新建笔记";
    case "file.del":
      return "删除笔记";
    case "file.ren":
      return "重命名 / 移动";
    case "act.edit":
      return typeof r.h === "number" ? `编辑 · ${String(r.h).padStart(2, "0")} 时` : "编辑";
    case "read.set":
      return "阅读状态变更";
    case "op.bulk":
      return `批量属性${typeof r.n === "number" ? ` · ${r.n} 篇` : ""}`;
    case "op.replace":
      return `批量替换${typeof r.n === "number" ? ` · ${r.n} 篇` : ""}`;
    case "op.reorg":
      return `重组${typeof r.n === "number" ? ` · ${r.n} 篇` : ""}`;
    case "op.organize":
      return `自动分类编号${typeof r.n === "number" ? ` · ${r.n} 项` : ""}`;
    case "op.recover":
      return "历史点恢复";
    default:
      return String(r.k);
  }
}

/** 记录图标（lucide 名）。 */
export function recordIcon(r: ChronicleRecord): string {
  switch (r.k) {
    case "file.new":
      return "file-plus";
    case "file.del":
      return "trash-2";
    case "file.ren":
      return "corner-up-right";
    case "act.edit":
      return "pencil";
    case "read.set":
      return "book-open";
    case "op.recover":
      return "history";
    default:
      return r.k.startsWith("op.") ? "layers" : "file-text";
  }
}

/** 文件路径取短名（保留父文件夹，便于区分同名笔记）。 */
export function shortPath(path: string): string {
  const clean = path.replace(/\.md$/i, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join(" / ");
  return `${parts[0]} / … / ${parts[parts.length - 1]}`;
}