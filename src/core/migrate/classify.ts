// 旧数据分类（M0-4）
// 旧插件 data.json 里混着三样东西，必须分开：
//   setting —— 真的设置项，进 `modules.<模块>.<key>`；
//   state   —— 界面状态（折叠、最近打开、计数），进 `state.<模块>.<key>`，不设默认值；
//   data    —— 用户数据/缓存（扫描记录、健康中心、日志），**不搬**，留在旧插件数据里。
// 判定顺序固定：点名 → 体量 → 名字模式 → 结构兜底。宁可多列进报告，也不默认搬。

export type KeyKind = "setting" | "state" | "data";
export type LegacyPlugin = "01" | "02" | "03";

export interface PlanEntry {
  readonly plugin: LegacyPlugin;
  /** 旧数据里的键路径，02 的嵌套设置用 `对象.子键` 形式 */
  readonly from: string;
  readonly kind: KeyKind;
  /** 目标路径；data 类没有目标 */
  readonly to?: string;
  readonly reason: string;
}

/** 点名归类：名字有歧义、规则判不准的，全部写死在这里，报告里标「点名归类」 */
const OVERRIDES: Readonly<Record<string, KeyKind>> = {
  // ── 01 ──
  settingsTab: "state",
  lastOpenAt: "state",
  roamSeen: "state",
  roamRound: "state",
  channelViewCounts: "state",
  channelPeekCounts: "state",
  channelLastId: "state",
  channelPrefs: "state",
  channelMuted: "state",
  channelViewState: "state",
  pinned: "state",
  pinnedGroups: "state",
  favoriteNotes: "state",
  searchHistory: "state",
  searchFeedback: "data",
  exportHistory: "state",
  readingPlans: "data",
  completion: "state",
  headCollapsed: "state",
  incompleteGroups: "state",
  cwCollapsed: "state",
  cwNavCollapsed: "state",
  cwHiddenSections: "state",
  cwSearchHistory: "state",
  cwFavorites: "state",
  cwBoxes: "state",
  cwPropertyTree: "setting",
  cwNavWidth: "setting",
  taskCenterExpandedKeys: "state",
  taskCenterCollapsedKeys: "state",
  tagTreeCollapsedKeys: "state",
  outlineCollapsedFiles: "state",
  outlineCalCollapsed: "state",
  blockOpsGuideSeen: "state",
  dismissedInbox: "state",
  changeRulerBookmarks: "state",
  crossDocBaselines: "data",
  crossDocIgnored: "setting",
  roam: "setting",
  bookshelf: "setting",
  propertyTreeScope: "setting",
  savedPhrases: "setting",
  savedSearches: "setting",
  channels: "setting",
  staging: "setting",
  readingCalendar: "setting",
  incompleteNotes: "setting",
  capture: "setting",
  autoOrganize: "setting",
  refactorRouting: "setting",
  linter: "setting",
  // 正文划线样式三档（M3-55）。归 state 而非 setting：01 在新仓**没有设置区**（不进注册表），
  // 宿主一律从 `state.changelog.*` 读；归 setting 会写进 `modules.changelog.*`，那边无人读。
  underlineStyle: "state",
  underlineFontSize: "state",
  underlineClampRows: "state",
  // ── 03 ──
  bookEntryCollapsedGroups: "state",
  defaultCollapsed: "setting",
  floatingTocCollapsedByFile: "state",
  launcherPinned: "state",
  boardCardOrder: "state",
  schemaVersion: "data",
  // ── 02 ──
  "highlight-blocks-scan-records": "data",
  "highlight-blocks-data": "data",
  "highlight-blocks-logs": "data",
  healthCenter: "data",
};

/** 名字模式：一条对不上就下一条，顺序即优先级 */
const PATTERNS: ReadonlyArray<{ re: RegExp; kind: KeyKind; reason: string }> = [
  { re: /^highlight-blocks-settings\./, kind: "setting", reason: "02 的设置包已展开" },
  { re: /(-records|-logs|-data|-cache|-index)$/, kind: "data", reason: "名字表明是数据/日志/缓存" },
  { re: /(Collapsed|Expanded)(Keys|Groups|ByFile)?$/, kind: "state", reason: "界面折叠/展开状态" },
  { re: /^last[A-Z]/, kind: "state", reason: "上次打开/上次选择" },
  { re: /(Seen|History|Feedback|Pinned|Prefs|Round|ViewCounts|PeekCounts)$/, kind: "state", reason: "最近状态或计数" },
];

/** 体量兜底：超过这个字符数一律按数据处理，不往设置里塞 */
const DATA_SIZE_LIMIT = 20_000;

export function classifyKey(plugin: LegacyPlugin, key: string, value: unknown): { kind: KeyKind; reason: string } {
  if (plugin === "02" && key === "highlight-blocks-settings") {
    return { kind: "setting", reason: "02 的设置包（展开后逐条判）" };
  }
  // 旧 02 顶层六个大块数据键：即使体量不大也明确只记账、不进设置，避免“伪迁移”成无用配置
  if (
    plugin === "02" &&
    (key === "index" || key === "scan-records" || key === "data" || key === "memory-eco" || key === "pasture" || key === "healthCenter")
  ) {
    return { kind: "data", reason: "02 旧数据键（不迁移，只留在旧插件）" };
  }
  const override = OVERRIDES[key];
  if (override) return { kind: override, reason: "点名归类" };

  const size = safeSize(value);
  if (size > DATA_SIZE_LIMIT) {
    return { kind: "data", reason: `体量 ${size} 字符 > ${DATA_SIZE_LIMIT}，按数据处理` };
  }

  for (const p of PATTERNS) {
    if (p.re.test(key)) return { kind: p.kind, reason: p.reason };
  }

  const t = typeof value;
  if (t === "boolean" || t === "number" || t === "string") {
    return { kind: "setting", reason: "标量值，默认按设置" };
  }
  // 数组/对象默认也是设置：旧插件里绝大多数数组是"用户可配的清单"（忽略目录、标签、阈值、工具栏命令…）。
  // 真属于界面状态的按名字模式或点名拦在上面，不靠类型猜。
  return { kind: "setting", reason: "数组/对象值，默认按设置（清单型配置）" };
}

function safeSize(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** 拍平后的一条：`path` 是旧数据里的完整路径（报告用），`key` 是新设置里的键名 */
export interface FlatEntry {
  readonly path: string;
  readonly key: string;
  readonly value: unknown;
  /** 02 设置包里的子项，天然就是设置，不再走猜测 */
  readonly forcedSetting: boolean;
}

/**
 * 旧键名是 camelCase（`bookmarkNoteDisplay`），新设置/状态键一律 kebab-case
 * （`bookmark-note-display`）。迁移时若照抄旧名，写进去的键谁都不认识 ——
 * 搬迁件读的是新键，只会拿到默认值，用户的偏好等于被静默清空。
 * 所以键名在这一处统一换算，桥和声明侧都按同一个形态对齐。
 */
export function toCanonicalKey(legacyKey: string): string {
  return legacyKey
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

/** 02 的设置整体塞在一个对象里，展开成扁平键；否则搬一条会带走整包默认值 */
export function expandLegacy(plugin: LegacyPlugin, data: Record<string, unknown>): FlatEntry[] {
  const out: FlatEntry[] = [];
  for (const [k, v] of Object.entries(data)) {
    const isSettingBag =
      plugin === "02" && k === "highlight-blocks-settings" && !!v && typeof v === "object" && !Array.isArray(v);
    if (isSettingBag) {
      for (const [sub, sv] of Object.entries(v as Record<string, unknown>)) {
        out.push({ path: `${k}.${sub}`, key: sub, value: sv, forcedSetting: true });
      }
      continue;
    }
    out.push({ path: k, key: k, value: v, forcedSetting: false });
  }
  return out;
}
