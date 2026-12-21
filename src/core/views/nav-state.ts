// 视图导航的纯逻辑（P3-2）
// 搜索筛、最近、图钉都放这里，Modal 只负责画——这样这几条规则能在单测里钉住。
// 最近/图钉存 `state.core.nav-recent` / `nav-pins`（界面状态，不进 registry、不给默认值）。

import { NAV } from "./nav.ts";
import type { NavView } from "./nav.ts";
import type { ModuleId } from "../modules/contract.ts";
import { FUNCTION_CATALOG } from "./function-menu-catalog.ts";
import type { FunctionEntry } from "./function-menu-catalog.ts";

export interface NavHit {
  readonly moduleId: ModuleId;
  readonly moduleLabel: string;
  readonly groupLabel: string;
  readonly view: NavView;
}

export const NAV_RECENT_MAX = 6;
export const NAV_PINS_MAX = 8;
export const NAV_MODAL_FAVS_MAX = 8;

/** 日报日期栏（真实系统日期，非假数据）：`2026.12.14 星期一 · 共 52 条`；导航/功能菜单共用 */
export function datelineText(total: number, now = new Date()): string {
  const wd = "日一二三四五六"[now.getDay()] ?? "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())} 星期${wd} · 共 ${total} 条`;
}

/** 搜索即筛：在 51 个视图的 label/desc/分组名/模块名里找；空查询返回空（调用方显示常规分组） */
export function searchNav(query: string): NavHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: NavHit[] = [];
  for (const module of NAV) {
    for (const group of module.groups) {
      for (const view of group.views) {
        const hay = `${view.label} ${view.desc ?? ""} ${group.label} ${module.label}`.toLowerCase();
        if (hay.includes(q)) {
          hits.push({ moduleId: module.id, moduleLabel: module.label, groupLabel: group.label, view });
        }
      }
    }
  }
  return hits;
}

/** 只收已知 id，去重；坏值一律丢掉（state 没有 schema，不能信盘上的东西） */
export function normalizeViewIds(raw: unknown): string[] {
  const known = new Set(NAV.flatMap((m) => m.groups.flatMap((g) => g.views.map((v) => v.id))));
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !known.has(item) || out.includes(item)) continue;
    out.push(item);
  }
  return out;
}

/** 最近：新打的排最前，超上限截尾（不放图钉，两者互不顶替） */
export function pushRecent(raw: unknown, id: string, max = NAV_RECENT_MAX): string[] {
  const list = normalizeViewIds(raw).filter((x) => x !== id);
  return [id, ...list].slice(0, max);
}

/** 图钉：点一次加、再点去；满额时不挤掉已有的（提示交给调用方） */
export function togglePin(raw: unknown, id: string, max = NAV_PINS_MAX): { list: string[]; pinned: boolean } {
  const list = normalizeViewIds(raw);
  if (list.includes(id)) return { list: list.filter((x) => x !== id), pinned: false };
  if (list.length >= max) return { list, pinned: false };
  return { list: [id, ...list], pinned: true };
}

/** 把一个 id 还原成展示信息（最近/图钉区用；找不到就是脏数据，返回 null 由调用方跳过） */
export function navHitOf(id: string): NavHit | null {
  for (const module of NAV) {
    for (const group of module.groups) {
      const view = group.views.find((v) => v.id === id);
      if (view) return { moduleId: module.id, moduleLabel: module.label, groupLabel: group.label, view };
    }
  }
  return null;
}

/** 模态页面搜索：在功能目录的 name / desc / group 里找 */
export function searchFunctionModal(query: string): FunctionEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return FUNCTION_CATALOG.filter((entry) => {
    const hay = `${entry.name} ${entry.desc} ${entry.group}`.toLowerCase();
    return hay.includes(q);
  });
}

/** 收藏的模态页面 id：只收功能目录里存在的 id，去重；坏值丢掉 */
export function normalizeModalFavIds(raw: unknown): string[] {
  const known = new Set(FUNCTION_CATALOG.map((entry) => entry.id));
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !known.has(item) || out.includes(item)) continue;
    out.push(item);
  }
  return out.slice(0, NAV_MODAL_FAVS_MAX);
}

/** 收藏/取消收藏模态页面；满额时不挤掉已有的（提示交给调用方） */
export function toggleModalFav(
  raw: unknown,
  id: string,
  max = NAV_MODAL_FAVS_MAX,
): { list: string[]; fav: boolean } {
  const list = normalizeModalFavIds(raw);
  if (list.includes(id)) return { list: list.filter((x) => x !== id), fav: false };
  if (list.length >= max || !FUNCTION_CATALOG.some((entry) => entry.id === id)) return { list, fav: false };
  return { list: [id, ...list], fav: true };
}

/** 按 id 取模态入口（收藏区还原用；找不到返回 null） */
export function functionModalOf(id: string): FunctionEntry | null {
  return FUNCTION_CATALOG.find((entry) => entry.id === id) ?? null;
}

// ── 逐个审查（2026-12-21 用户要的验收走查档）────────────────────────
// 全部视图排成一轮队列，打开（或手动标记）一个销一个，全销完＝一轮结束；
// 进度存 `state.core.nav-review-done`，重启/换会话不丢。纯规则在这里，Modal 只画。

export const NAV_REVIEW_KEY = "nav-review-done";

/** 全部视图命中表（导航顺序）＝审查队列的完整牌堆 */
export function allNavHits(): NavHit[] {
  const out: NavHit[] = [];
  for (const module of NAV) {
    for (const group of module.groups) {
      for (const view of group.views) {
        out.push({ moduleId: module.id, moduleLabel: module.label, groupLabel: group.label, view });
      }
    }
  }
  return out;
}

/** 待审队列 = 全部视图 - 已审（坏值被 normalizeViewIds 丢掉），保持导航顺序 */
export function reviewQueue(raw: unknown): NavHit[] {
  const done = new Set(normalizeViewIds(raw));
  return allNavHits().filter((h) => !done.has(h.view.id));
}

/** 标记已审：追加去重（只收已知 id，坏 id 直接忽略），返回新列表 */
export function markReviewed(raw: unknown, id: string): string[] {
  const list = normalizeViewIds(raw);
  if (!normalizeViewIds([id]).length) return list;
  if (list.includes(id)) return list;
  return [...list, id];
}

/** 一轮是否走完（队列清空） */
export function reviewRoundDone(raw: unknown): boolean {
  return reviewQueue(raw).length === 0;
}
