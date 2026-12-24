import { copyToClipboard } from "../core/ui/clipboard.ts";
import { isMobileSimActive, toggleMobileSim } from "./mobile-sim.ts";
/**
 * 布局自检（开发工具，不是功能）
 *
 * 解决的问题：侧栏 / 主视图出现「卡片区只占上半屏 / 头卡浮在列表上 / 内容被裁一刀」时，
 * 肉眼只能看出「不对」，看不出**断在第几层、哪一块间距塌了**。这个工具给出：
 *   ① 先量落点：默认以**发起视图**为准，判定它在主区 / 左侧栏 / 右侧栏哪一处，并量出该视图
 *      实际可用的空间范围（视图内容盒扣 padding/border，再裁到视口与祖先裁剪框的可见区）；
 *   ② 最外根框 + 各子区域（头卡 / 切换行 / 列表区 / 底栏）+ 条目级组件，逐层画线框，
 *      每个分区同时给出相对可用区的占宽 / 占高 / 面积占比，以及压扁 / 横向裁切 / 占比异常判定；
 *   ③ 视口里挂图例，颜色 ↔ 区域名 ↔ 尺寸 ↔ 占比 ↔ 压扁判定一一对应；图例含「复制数据」按钮，
 *      一键把当前实测值（含移动端安全区 / 原生栏占用 / 净可用区）复制到剪贴板；
 *   ④ 同时量出手机系统安全区（状态栏 / Home 条）与 Obsidian 原生工具栏 / 底部导航栏等非插件占用，
 *      算出扣除这些占用后的净可用区，便于定位遮挡与裁断；
 *   ⑤ 实测值 + 占位与每个视图往上 N 层容器写入 `configDir/vc-layout.json` / `.md`；
 *   ⑥ 与上一份快照比对几何差值，标出疑似塌陷 / 裁剪的容器层。
 *
 * 行为：开关态（再点关闭）；收起 / 展开 / 尺寸变化时实时重画线框；视图全部关闭后自动清层。
 * 红线：本模块独立存在、由命令 / ribbon / 头部菜单触发；业务视图不得内联临时自检代码。
 *
 * 迁入工作台时的适配（相对 legacy 03 的 `src/design/layout-probe.ts`）：
 *   1. 宿主选择器：legacy 靠视图基类打的 `.hd-owned-view`，工作台视图由 `WorkbenchView`
 *      打 `[data-wb-view]` + `.wb-view`。改成常量 HOST_SELECTOR，两代都能认。
 *   2. 不依赖 App：改为只吃 `ProbeEnv`（configDir + read + write），核心因此可单测，
 *      装配根（main.ts）负责把 `app.vault` 的读写面摘出来递进来。
 *   3. 其余测量 / 线框 / 报告 / 历史逻辑逐字节照搬，不改判定阈值。
 */

/** 往上追溯的容器层数 */
const CHAIN_DEPTH = 8;

/** 历史日志保留的最近条数（超出截断最旧，防止无限膨胀） */
const HISTORY_MAX = 50;

/** 视图宿主选择器：工作台视图（`data-wb-view` / `.wb-view`）+ legacy 基类（`.hd-owned-view`）
 *  返工补：卡片工作台 `.vc-cw`、首页 `.vc-home` 未挂旧外壳类名，一并兜底识别。
 *  02 高亮块的 15 个 React 视图根容器没有上述标记，但都带 `.hb-view-scroll`（每个视图根恰好一个、
 *  无嵌套），纳入后布局自检才能在「记忆森林 / 浏览 / 溪流」等 02 视图上正常发起。 */
const HOST_SELECTOR = "[data-wb-view], .wb-view, .hd-owned-view, .vc-cw, .vc-home, .hb-view-scroll";

/** 视图落点：主区 / 左侧栏 / 右侧栏（移动端左右栏是抽屉 .workspace-drawer.mod-left/right） */
export type SlotKey = "main" | "left" | "right";

/** 手机系统安全区（CSS env(safe-area-inset-*)，单位 px） */
export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** 一个 Obsidian 原生（非插件）栏位/工具栏的实测记录 */
export interface NativeBarRecord {
  label: string;
  sel: string;
  w: number;
  h: number;
  top: number;
  left: number;
  visible: boolean;
  /** 与宿主可用区的关系：重叠 / 上方占位 / 下方占位 / 左右占位 / 其他 / 隐藏 */
  relation: "overlap" | "above" | "below" | "left" | "right" | "other" | "hidden";
  overlapW: number;
  overlapH: number;
}

/** 移动端实际范围与原生占用记录 */
export interface NativeRecord {
  safeArea: SafeAreaInsets;
  visualViewport: { w: number; h: number; offsetTop: number; offsetLeft: number } | null;
  screen: { w: number; h: number } | null;
  bars: NativeBarRecord[];
  /** 宿主可用区再扣安全区与重叠原生栏后的净可用区 */
  effective: { left: number; top: number; w: number; h: number };
  occludedBySafeArea: boolean;
  occludedByBars: boolean;
}

/** 需要实测的 Obsidian 原生栏位（非插件 UI）；global 表示整窗级别、不看是否属于目标视图 */
const NATIVE_CHROME_SELECTORS: Array<{ selectors: string; label: string; global?: boolean }> = [
  { selectors: ".workspace-tab-header-container", label: "Obsidian 顶部工具栏/标签栏" },
  { selectors: ".view-header", label: "Obsidian 视图标题栏" },
  { selectors: ".mobile-navbar", label: "Obsidian 移动端底部导航栏", global: true },
  { selectors: ".status-bar", label: "Obsidian 状态栏", global: true },
  { selectors: ".workspace-ribbon, .side-dock-ribbon", label: "Obsidian 侧边功能区" },
  { selectors: ".workspace-drawer-header", label: "Obsidian 侧栏抽屉头" },
];

/** 原生栏与可用区的关系文案 */
export function nativeRelationLabel(relation: NativeBarRecord["relation"]): string {
  switch (relation) {
    case "overlap":
      return "与可用区重叠";
    case "above":
      return "位于可用区上方（占位）";
    case "below":
      return "位于可用区下方（占位）";
    case "left":
      return "位于可用区左侧";
    case "right":
      return "位于可用区右侧";
    case "hidden":
      return "隐藏";
    default:
      return "其他";
  }
}

/** 落点中文名 */
export const SLOT_LABELS: Record<SlotKey, string> = {
  main: "主区",
  left: "左侧栏",
  right: "右侧栏",
};

/** 落点容器的选择器（桌面 split 与移动端 drawer 都认） */
const SLOT_CONTAINER_SELECTOR: Record<SlotKey, string> = {
  left: ".workspace-drawer.mod-left, .workspace-split.mod-left-split, .mod-left-split",
  right: ".workspace-drawer.mod-right, .workspace-split.mod-right-split, .mod-right-split",
  main: ".workspace-split.mod-root, .workspace-drawer.mod-main",
};

/** 面板矩形（屏幕像素） */
interface Box {
  left: number;
  top: number;
  w: number;
  h: number;
}

/** 一个落点（主区 / 左侧栏 / 右侧栏）的实测记录 */
export interface SlotRecord {
  slot: SlotKey;
  label: string;
  present: boolean;
  isTarget: boolean;
  state: "ok" | "zero" | "hidden";
  containerW: number;
  containerH: number;
  containerTop: number;
  containerLeft: number;
  usableW: number;
  usableH: number;
  usableTop: number;
  usableLeft: number;
  leafW: number;
  leafH: number;
  hostCls: string;
  viewType: string;
  clipped: boolean;
  note: string;
}

/** 探针落盘所需的最小能力（由装配根从 app.vault 摘出来） */
export interface ProbeEnv {
  /** 配置目录，如 `.obsidian` */
  readonly configDir: string;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
}

/** 当前活动的探针覆盖层（开关态：再次调用即清除） */
let activeLayer: HTMLElement | null = null;
/** 观察器与定时器（关闭时一并断开，避免残留监听） */
let observers: Array<{ disconnect(): void }> = [];
let refreshTimer: number | null = null;
/** 本次自检锁定的目标视图宿主；只测这一个，避免把左右栏 / 后台 tab 的其他视图也采进来。 */
let probeScope: HTMLElement | null = null;
/** 最近一次绘制的复制文本（图例「复制数据」按钮直接取它，刷新时跟着重算） */
let lastCopyText = "";

/** 清除探针线框与图例（幂等）。 */
export function clearProbe(): void {
  observers.forEach((o) => o.disconnect());
  observers = [];
  if (refreshTimer) {
    window.clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  document.querySelectorAll("[data-vc-probe-layer]").forEach((n) => n.remove());
  activeLayer = null;
  probeScope = null;
  lastCopyText = "";
}

/** 探针当前是否处于开启态（供菜单勾选态读取）。 */
export function isProbeActive(): boolean {
  return !!activeLayer && activeLayer.isConnected;
}

/** 固定配色：按层级语义分配，同一位置永远同色，方便对照截图与 json */
const TIER_COLOR: Record<string, string> = {
  root: "#8e4ec6",
  head: "#0090ff",
  strip: "#e5484d",
  list: "#30a46c",
  footer: "#f76b15",
  item: "#d6409f",
  inner: "#12a594",
};

/** 兜底配色（超出已知层级时轮转） */
const PALETTE = [
  "#e5484d",
  "#0090ff",
  "#30a46c",
  "#f76b15",
  "#8e4ec6",
  "#d6409f",
  "#12a594",
  "#ab6400",
  "#6e56cf",
  "#2f6f3e",
];

/** 已知区域的中文名（类名命中时优先） */
const ZONE_NAME: Record<string, string> = {
  "vc-shell": "视图根",
  "vc-shell-head": "头卡区",
  "vc-shell-body": "列表卡",
  "vc-shell-zone": "附加卡",
  "vc-shell-scroll": "滚动层",
  "hd-hcard": "头卡",
  "so-root": "面板根",
  "so-body": "列表滚动层",
  "so-footer": "底栏",
  "lk-root": "体检外壳",
  "lk-panel": "页签面板",
  "lk-head": "头卡区(皮肤)",
  "wb-view": "视图根",
  "wb-view__head": "头卡区",
  "wb-view__body": "列表卡",
  "vc-cw": "视图根",
  "vc-home": "视图根",
  "vc-cw-hero": "头卡",
  "vc-cw-flow": "卡片流",
  "vc-home-card": "首页卡片",
};

/** 命名分区：从根向内；root 层直接用宿主元素 */
interface ZoneTier {
  key: string;
  label: string;
  selector: string | null;
}

const NAMED_TIERS: ZoneTier[] = [
  { key: "head", label: "头卡", selector: ".hd-hcard, .wb-view__head, .vc-cw-hero, .vc-home-top" },
  { key: "strip", label: "切换行", selector: ".hd-switch-strip" },
  {
    key: "list",
    label: "列表区",
    selector: ".vc-shell-body, .so-root, .lk-panel, .hdd-board, .hd-card, .hdd-board-list, .wb-view__body, .vc-cw-flow, .vc-home-card",
  },
  { key: "footer", label: "底栏", selector: ".so-footer" },
];

/** 条目级选择器（列表区内的行 / 卡片条目 / 分组容器） */
const ITEM_SELECTORS =
  ".hdd-board-card, .hdd-board-list-item, .so-item, .lk-item, .hd-row, .hd-empty, .so-group, .vc-cw-card, .vc-home-card";

/** 组件级选择器（头部按钮 / 搜索 / 分段 / 统计瓦片 / 下拉 / 行内控件 / 日历 / 图表等，便于查组件间距） */
const COMPONENT_SELECTORS = [
  ".hd-hcard-acts",
  ".hd-hbtn",
  ".hd-task-btn",
  ".hd-hcard-search",
  ".hdd-board-chip",
  ".hd-pill",
  ".hdd-board-grid",
  ".hdd-stat-strip",
  ".lh-status-row",
  ".lh-status-select",
  ".lh-check",
  ".lh-select",
  ".lh-manual",
  ".lrow-pick",
  ".lrow-why",
  ".so-group__head",
  ".so-group__bulk",
  ".hd-select",
  ".wb-stats",
  ".vc-cw-inspect-seg",
  ".vc-cw-inspect",
  ".vc-cw-act",
  ".vc-cw-hero-quick",
  ".vc-cw-hero-stat",
  ".vc-cw-nav-sum",
  ".vc-cw-toolbar",
  "[class*='calendar']",
  "[class*='heat']",
  "[class*='hbar']",
  "[class*='chart']",
  "[class*='cadence']",
].join(",");

interface ZoneRecord {
  view: number;
  zone: string;
  sel: string;
  tier: string;
  color: string;
  w: number;
  h: number;
  top: number;
  bottom: number;
  left: number;
  /** 相对目标视图可用区的占比（1 位小数，%）：width/height/area */
  pctW: number;
  pctH: number;
  pctArea: number;
  clientW: number;
  clientH: number;
  scrollW: number;
  scrollH: number;
  overflowX: string;
  overflowY: string;
  /** ok 正常 / zero 零尺寸 / hidden 不可见（display/visibility/opacity） */
  state: "ok" | "zero" | "hidden";
  /** 压扁 / 横向裁切 / 占比异常判定原因，空数组 = 正常 */
  squeeze: string[];
  /** 附加说明（被裁剪、空容器等），可空 */
  note?: string;
  /** 完整定位选择器（诊断问题转验收标记用） */
  fullSel?: string;
}

interface OverlapRecord {
  view: number;
  zone: string;
  selA: string;
  selB: string;
  fullA: string;
  fullB: string;
  w: number;
  h: number;
  ratio: number;
}

interface ChainRecord {
  view: number;
  i: number;
  cls: string;
  w: number;
  h: number;
  top: number;
  clientH: number;
  scrollH: number;
  clientW: number;
  scrollW: number;
  display: string;
  position: string;
  flex: string;
  height: string;
  minHeight: string;
  maxHeight: string;
  overflow: string;
  overflowX: string;
  overflowY: string;
  padding: string;
  margin: string;
  reasons: string[];
}

interface SnapshotZone {
  view: number;
  sel: string;
  h: number;
  w: number;
  top: number;
}

/** P7-3：截断溢出诊断记录（文本被 hidden/ellipsis 切掉、或 nowrap 内容超出盒宽） */
interface TruncRecord {
  view: number;
  zone: string;
  sel: string;
  w: number;
  clientW: number;
  scrollW: number;
  overflowX: string;
  ellipsis: boolean;
  text: string;
  fullSel?: string;
}

/** 质感探针：近白底诊断记录（computed background-color 近白且不在例外清单） */
interface NearWhiteRecord {
  view: number;
  zone: string;
  sel: string;
  w: number;
  h: number;
  bg: string;
}

/**
 * 解析 computed style 的 rgb()/rgba() 颜色串为通道值；其他格式（transparent、
 * color-mix 展开失败等）返回 null。纯函数，供单测。
 */
export function parseCssRgb(value: string): { r: number; g: number; b: number; a: number } | null {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i.exec(value ?? "");
  if (!m) return null;
  const raw = m[4];
  let a = 1;
  if (raw != null) a = raw.endsWith("%") ? parseFloat(raw) / 100 : parseFloat(raw);
  if (Number.isNaN(a)) a = 1;
  return { r: parseFloat(m[1]!), g: parseFloat(m[2]!), b: parseFloat(m[3]!), a };
}

/**
 * 近白判定：R/G/B 均 ≥ 250 且不透明度 ≥ 0.9（半透明白洒在纸底上不算纯白点）。
 * 质感探针的判据单一出处，脚本与单测都引用这里。
 */
export function isNearWhiteBg(value: string, threshold = 250): boolean {
  const c = parseCssRgb(value);
  if (!c) return false;
  if (c.a < 0.9) return false;
  return c.r >= threshold && c.g >= threshold && c.b >= threshold;
}

interface PreviousSnapshot {
  at: string;
  zones: SnapshotZone[];
}

interface EnvRecord {
  viewportW: number;
  viewportH: number;
  dpr: number;
  coarse: boolean;
  breakpoint: string;
  orientation: string;
  ua: string;
}

interface HostRecord {
  view: number;
  hostW: number;
  hostH: number;
  hostTop: number;
  hostLeft: number;
  leafW: number;
  leafH: number;
  state: "ok" | "zero" | "hidden";
}

function zoneName(el: HTMLElement): string {
  for (const cls of Array.from(el.classList)) {
    const hit = ZONE_NAME[cls];
    if (hit) return hit;
  }
  return el.classList[0] || el.tagName.toLowerCase();
}

function shortCls(el: HTMLElement): string {
  return Array.from(el.classList).slice(0, 3).join(".") || el.tagName.toLowerCase();
}

function cssEscProbe(v: string): string {
  const c = (globalThis as unknown as { CSS?: { escape?: (s: string) => string } }).CSS;
  return c?.escape ? c.escape(v) : v.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

/** 生成尽量稳定、能被 review-marker 重新 querySelector 拿到的完整选择器。 */
function fullSelector(el: HTMLElement): string {
  const parts: string[] = [];
  let cur: HTMLElement | null = el;
  let depth = 0;
  while (cur && cur !== document.body && depth < 12) {
    if (cur.dataset?.wbView) {
      parts.unshift(`[data-wb-view="${cssEscProbe(cur.dataset.wbView)}"]`);
      break;
    }
    let part = cur.tagName.toLowerCase();
    const cls = Array.from(cur.classList).slice(0, 2);
    if (cls.length) part += "." + cls.map(cssEscProbe).join(".");
    const parent: HTMLElement | null = cur.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    parts.unshift(part);
    cur = parent;
    depth++;
  }
  return parts.join(" > ");
}

/** 判定一块内容是否真的可见：display/visibility/opacity 隐藏，或矩形塌成 0。 */
function visState(el: HTMLElement, cs: CSSStyleDeclaration, r: DOMRect): "ok" | "zero" | "hidden" {
  if (cs.display === "none" || cs.visibility === "hidden") return "hidden";
  const opacity = parseFloat(cs.opacity);
  if (!Number.isNaN(opacity) && opacity < 0.1) return "hidden";
  if (r.width < 2 || r.height < 2) return "zero";
  return "ok";
}

/** 状态 → 报告文案 */
function stateLabel(state: "ok" | "zero" | "hidden"): string {
  return state === "ok" ? "正常" : state === "zero" ? "零尺寸" : "隐藏";
}

/** 占比（保留 1 位小数，基准 ≤ 0 时返回 0） */
export function pctOf(part: number, base: number): number {
  if (!(base > 0)) return 0;
  return Math.round((part / base) * 1000) / 10;
}

/** 判定元素落在哪一个落点（主区 / 左侧栏 / 右侧栏）。
 *  移动端左右栏是 `.workspace-drawer.mod-left/right`，桌面是 `.workspace-split.mod-left-split/right-split`。 */
export function classifySlot(el: Element | null): SlotKey {
  if (el) {
    if (el.closest(".workspace-drawer.mod-left, .workspace-split.mod-left-split, .mod-left-split")) return "left";
    if (el.closest(".workspace-drawer.mod-right, .workspace-split.mod-right-split, .mod-right-split")) return "right";
  }
  return "main";
}

/** 压扁 / 裁切 / 占比异常判定（纯函数，便于单测）。
 *  只做有证据的判断：零尺寸、内容被硬裁、可视高度过小、宽度过窄、模块占高异常。 */
export function detectZoneIssues(m: {
  w: number;
  h: number;
  clientW: number;
  clientH: number;
  scrollW: number;
  scrollH: number;
  overflowX: string;
  overflowY: string;
  state: "ok" | "zero" | "hidden";
  tier: string;
  pctW: number;
  pctH: number;
  hasContent: boolean;
  baseW: number;
  baseH: number;
}): string[] {
  if (m.state === "hidden") return ["不可见"];
  if (m.state === "zero" || m.h < 2 || m.w < 2) return ["被压扁（零尺寸）"];

  const out: string[] = [];
  const hiddenY = /hidden|clip/.test(m.overflowY);
  const hiddenX = /hidden|clip/.test(m.overflowX);
  const isModuleTier = m.tier === "root" || m.tier === "head" || m.tier === "strip" || m.tier === "list" || m.tier === "footer";

  // 过矮判定按层级给阈值：头卡 44（容纳标题+操作）、模块 24、条目 18、组件 12（避免热力图小格误判）
  const minHeight = m.tier === "head" ? 44 : isModuleTier ? 24 : m.tier === "item" ? 18 : 12;
  if (m.hasContent && m.h < minHeight) out.push(`被压扁（高 ${m.h}px）`);
  if (m.hasContent && m.clientH > 0 && m.scrollH > m.clientH + 4) {
    if (hiddenY) {
      out.push(`高度被硬裁（内容 ${m.scrollH}px / 可视 ${m.clientH}px）`);
    } else if (m.clientH < 120 && m.scrollH > m.clientH * 2.5) {
      out.push(`可视高度过小（内容 ${m.scrollH}px / 可视 ${m.clientH}px）`);
    }
  }
  if (m.clientW > 0 && m.scrollW > m.clientW + 4) {
    if (hiddenX) out.push(`横向被裁（内容 ${m.scrollW}px / 可视 ${m.clientW}px）`);
    else if (/auto|scroll/.test(m.overflowX)) out.push("横向溢出（需横向滚动）");
  }
  if (isModuleTier && m.hasContent && m.baseW > 0 && m.w < 120 && m.w / m.baseW < 0.4) {
    out.push(`宽度被压扁（${m.w}px，占可用宽 ${m.pctW}%）`);
  }
  // 命名模块的占比异常（条目 / 组件不参与，避免误报）
  if (m.tier === "list" && m.baseH > 200 && m.pctH > 0 && m.pctH < 25) {
    out.push(`列表区占比偏小（占高 ${m.pctH}%）`);
  }
  if (m.tier === "head" && m.pctH > 55) {
    out.push(`头卡占比过大（占高 ${m.pctH}%）`);
  }
  return out;
}

function px(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

/** 元素内容盒（扣掉 border 与 padding，clientWidth 已排除滚动条）：模块真正能用的范围 */
function contentBox(el: HTMLElement, win: Window): Box {
  const r = el.getBoundingClientRect();
  const cs = win.getComputedStyle(el);
  const padL = px(cs.paddingLeft);
  const padR = px(cs.paddingRight);
  const padT = px(cs.paddingTop);
  const padB = px(cs.paddingBottom);
  const borderL = px(cs.borderLeftWidth);
  const borderT = px(cs.borderTopWidth);
  const rawW = el.clientWidth > 0 ? el.clientWidth : r.width;
  const rawH = el.clientHeight > 0 ? el.clientHeight : r.height;
  return {
    left: r.left + borderL + padL,
    top: r.top + borderT + padT,
    w: Math.max(0, rawW - padL - padR),
    h: Math.max(0, rawH - padT - padB),
  };
}

/** 把内容盒裁到视口与所有会裁剪的祖先框内，得到"实际可见可用区"。
 *  移动端抽屉未展开 / 位于视口外时，交集会塌成 0，正好如实反映不可用。 */
function clipToVisible(el: HTMLElement, win: Window, box: Box): { box: Box; clipped: boolean } {
  let left = box.left;
  let top = box.top;
  let right = box.left + box.w;
  let bottom = box.top + box.h;
  let clipped = false;

  const vw = win.innerWidth || 0;
  const vh = win.innerHeight || 0;
  if (left < 0 || top < 0 || right > vw || bottom > vh) clipped = true;
  left = Math.max(left, 0);
  top = Math.max(top, 0);
  right = Math.min(right, vw);
  bottom = Math.min(bottom, vh);

  const docEl = el.ownerDocument.documentElement;
  let p = el.parentElement;
  while (p && p !== docEl && p !== el.ownerDocument.body) {
    const cs = win.getComputedStyle(p);
    const clipX = /hidden|clip|auto|scroll/.test(cs.overflowX);
    const clipY = /hidden|clip|auto|scroll/.test(cs.overflowY);
    if (clipX || clipY) {
      const pr = p.getBoundingClientRect();
      const pLeft = pr.left + p.clientLeft;
      const pTop = pr.top + p.clientTop;
      const pRight = pLeft + p.clientWidth;
      const pBottom = pTop + p.clientHeight;
      const nl = clipX ? Math.max(left, pLeft) : left;
      const nr = clipX ? Math.min(right, pRight) : right;
      const nt = clipY ? Math.max(top, pTop) : top;
      const nb = clipY ? Math.min(bottom, pBottom) : bottom;
      if (nl > left || nr < right || nt > top || nb < bottom) clipped = true;
      left = nl;
      top = nt;
      right = Math.max(left, nr);
      bottom = Math.max(top, nb);
    }
    p = p.parentElement;
  }

  return {
    box: { left, top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) },
    clipped,
  };
}

/** 找落点容器：优先包含目标视图的那个，其次优先有 workspace-leaf / 插件视图宿主的那个 */
function findSlotContainer(doc: Document, key: SlotKey, scope: HTMLElement | null): HTMLElement | null {
  if (scope && classifySlot(scope) === key) {
    const own = scope.closest<HTMLElement>(SLOT_CONTAINER_SELECTOR[key]);
    if (own) return own;
  }
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>(SLOT_CONTAINER_SELECTOR[key]));
  const withLeaf = candidates.find((c) => !!c.querySelector(`.workspace-leaf, ${HOST_SELECTOR}`));
  if (withLeaf) return withLeaf;
  if (candidates[0]) return candidates[0];
  if (key === "main" && scope && classifySlot(scope) === "main") {
    return scope.closest<HTMLElement>(".workspace-tabs, .workspace-leaf") ?? scope.parentElement;
  }
  return null;
}

/** 实测一个落点：容器框 + 当前视图内容盒 + 裁到视口/祖先后的实际可用范围 */
function measureSlot(doc: Document, win: Window, key: SlotKey, scope: HTMLElement | null): SlotRecord {
  const label = SLOT_LABELS[key];
  const empty: SlotRecord = {
    slot: key,
    label,
    present: false,
    isTarget: false,
    state: "hidden",
    containerW: 0,
    containerH: 0,
    containerTop: 0,
    containerLeft: 0,
    usableW: 0,
    usableH: 0,
    usableTop: 0,
    usableLeft: 0,
    leafW: 0,
    leafH: 0,
    hostCls: "—",
    viewType: "",
    clipped: false,
    note: "未找到容器（未打开或本版本无此落点）",
  };

  const container = findSlotContainer(doc, key, scope);
  if (!container) return empty;

  const cs = win.getComputedStyle(container);
  const cr = container.getBoundingClientRect();
  const isTarget = !!scope && container.contains(scope);

  let host: HTMLElement | null = null;
  let viewEl: HTMLElement | null = null;
  let leaf: HTMLElement | null = null;

  if (isTarget && scope) {
    host = scope;
    leaf = scope.closest<HTMLElement>(".workspace-leaf");
    viewEl = scope.closest<HTMLElement>(".view-content") ?? leaf ?? scope;
  }
  if (!leaf) {
    leaf =
      container.querySelector<HTMLElement>(".workspace-leaf.mod-active") ??
      container.querySelector<HTMLElement>(".workspace-leaf");
  }
  if (!viewEl) {
    if (leaf) {
      viewEl = leaf.querySelector<HTMLElement>(".view-content") ?? leaf;
      host = viewEl.matches(HOST_SELECTOR) ? viewEl : viewEl.querySelector<HTMLElement>(HOST_SELECTOR);
      if (!host && leaf !== viewEl) host = leaf.querySelector<HTMLElement>(HOST_SELECTOR);
    } else {
      viewEl = container.querySelector<HTMLElement>(".view-content") ?? container.querySelector<HTMLElement>(HOST_SELECTOR);
      host = viewEl ? (viewEl.matches(HOST_SELECTOR) ? viewEl : viewEl.querySelector<HTMLElement>(HOST_SELECTOR)) : null;
    }
  }

  const leafRect = leaf?.getBoundingClientRect();
  const base: SlotRecord = {
    ...empty,
    present: true,
    isTarget,
    containerW: Math.round(cr.width),
    containerH: Math.round(cr.height),
    containerTop: Math.round(cr.top),
    containerLeft: Math.round(cr.left),
    leafW: leafRect ? Math.round(leafRect.width) : 0,
    leafH: leafRect ? Math.round(leafRect.height) : 0,
    hostCls: host ? shortCls(host) : "—",
    viewType: host?.getAttribute("data-wb-view") ?? host?.getAttribute("data-hd-view-type") ?? "",
    note: "",
  };

  if (cs.display === "none" || cs.visibility === "hidden") {
    return { ...base, state: "hidden", note: "容器不可见（抽屉未展开或面板关闭）" };
  }
  if (cr.width < 2 || cr.height < 2) {
    return { ...base, state: "zero", note: "容器零尺寸" };
  }
  if (!viewEl) {
    return { ...base, state: "zero", note: "该落点没有打开视图" };
  }

  const raw = contentBox(viewEl, win);
  const visible = clipToVisible(viewEl, win, raw);
  const usable: Box = {
    left: visible.box.left,
    top: visible.box.top,
    w: visible.box.w,
    h: visible.box.h,
  };

  let state: SlotRecord["state"] = "ok";
  let note = "";
  if (raw.w < 2 || raw.h < 2) {
    state = "zero";
    note = "视图内容区零尺寸";
  } else if (usable.w < 2 || usable.h < 2) {
    state = "hidden";
    note = "在可视范围外（抽屉未展开 / 被遮挡 / 滚出视口）";
  } else if (visible.clipped) {
    note = "可用区被视口或祖先容器裁切";
  }
  if (!host && state === "ok") note = note ? `${note}；非工作台视图` : "非工作台视图";

  return {
    ...base,
    state,
    usableW: Math.round(usable.w),
    usableH: Math.round(usable.h),
    usableTop: Math.round(usable.top),
    usableLeft: Math.round(usable.left),
    clipped: visible.clipped,
    note,
  };
}

/** 量系统安全区（状态栏 / 刘海 / Home 条）：借一个隐藏探针元素读 env(safe-area-inset-*) 的计算值 */
function safeAreaInsets(doc: Document, win: Window): SafeAreaInsets {
  const el = doc.createElement("div");
  el.style.position = "fixed";
  el.style.left = "0";
  el.style.top = "0";
  el.style.width = "0";
  el.style.height = "0";
  el.style.visibility = "hidden";
  el.style.pointerEvents = "none";
  el.style.paddingTop = "env(safe-area-inset-top, 0px)";
  el.style.paddingRight = "env(safe-area-inset-right, 0px)";
  el.style.paddingBottom = "env(safe-area-inset-bottom, 0px)";
  el.style.paddingLeft = "env(safe-area-inset-left, 0px)";
  doc.body.appendChild(el);
  const cs = win.getComputedStyle(el);
  const out: SafeAreaInsets = {
    top: Math.round(px(cs.paddingTop)),
    right: Math.round(px(cs.paddingRight)),
    bottom: Math.round(px(cs.paddingBottom)),
    left: Math.round(px(cs.paddingLeft)),
  };
  el.remove();
  return out;
}

/** 只收与发起视图同一落点/同一窗口相关的原生栏；status-bar / mobile-navbar 为整窗级别 */
function isRelevantChrome(el: HTMLElement, scope: HTMLElement | null, isGlobal: boolean): boolean {
  if (isGlobal || !scope) return true;
  if (el.contains(scope) || scope.contains(el)) return true;
  const leaf = scope.closest(".workspace-leaf");
  if (leaf && (leaf.contains(el) || el.closest(".workspace-leaf") === leaf)) return true;
  const tabs = scope.closest(".workspace-tabs");
  if (tabs && (tabs.contains(el) || el.closest(".workspace-tabs") === tabs)) return true;
  const drawer = scope.closest(".workspace-drawer");
  if (drawer && drawer.contains(el)) return true;
  return false;
}

/** 实测手机系统安全区 + Obsidian 原生工具栏占用，并算「净可用区」 */
function measureNative(doc: Document, win: Window, scope: HTMLElement | null, slot: SlotRecord | null): NativeRecord {
  const safeArea = safeAreaInsets(doc, win);
  const vv = win.visualViewport;
  const visualViewport = vv
    ? {
        w: Math.round(vv.width),
        h: Math.round(vv.height),
        offsetTop: Math.round(vv.offsetTop),
        offsetLeft: Math.round(vv.offsetLeft),
      }
    : null;
  const scr = win.screen;
  const screen = scr ? { w: Math.round(scr.width), h: Math.round(scr.height) } : null;
  const usable: Box =
    slot && slot.state === "ok"
      ? { left: slot.usableLeft, top: slot.usableTop, w: slot.usableW, h: slot.usableH }
      : { left: 0, top: 0, w: 0, h: 0 };
  const vw = win.innerWidth || 0;
  const vh = win.innerHeight || 0;

  // 在宿主可用区上先扣系统安全区，再扣真正压在可用区边缘上的原生栏（不把本来就在上方占位的栏重复扣）
  let left = usable.left;
  let top = usable.top;
  let right = usable.left + usable.w;
  let bottom = usable.top + usable.h;
  let occludedBySafeArea = false;
  if (usable.w > 0 && usable.h > 0) {
    const sl = Math.max(left, safeArea.left);
    const st = Math.max(top, safeArea.top);
    const sr = Math.min(right, vw - safeArea.right);
    const sb = Math.min(bottom, vh - safeArea.bottom);
    if (sl > left || st > top || sr < right || sb < bottom) occludedBySafeArea = true;
    left = sl;
    top = st;
    right = Math.max(left, sr);
    bottom = Math.max(top, sb);
  }

  const seen = new Set<Element>();
  const bars: NativeBarRecord[] = [];
  let occludedByBars = false;

  for (const def of NATIVE_CHROME_SELECTORS) {
    doc.querySelectorAll<HTMLElement>(def.selectors).forEach((el) => {
      if (seen.has(el)) return;
      if (!isRelevantChrome(el, scope, !!def.global)) return;
      seen.add(el);
      const cs = win.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const opacity = parseFloat(cs.opacity);
      const hidden =
        cs.display === "none" ||
        cs.visibility === "hidden" ||
        (!Number.isNaN(opacity) && opacity < 0.1) ||
        r.width < 2 ||
        r.height < 2;
      const cLeft = Math.max(r.left, 0);
      const cTop = Math.max(r.top, 0);
      const cRight = Math.min(r.right, vw);
      const cBottom = Math.min(r.bottom, vh);
      const visW = Math.max(0, cRight - cLeft);
      const visH = Math.max(0, cBottom - cTop);

      let relation: NativeBarRecord["relation"] = "hidden";
      let overlapW = 0;
      let overlapH = 0;
      if (!hidden && visW >= 2 && visH >= 2 && usable.w > 0 && usable.h > 0) {
        const uRight = usable.left + usable.w;
        const uBottom = usable.top + usable.h;
        overlapW = Math.max(0, Math.min(cRight, uRight) - Math.max(cLeft, usable.left));
        overlapH = Math.max(0, Math.min(cBottom, uBottom) - Math.max(cTop, usable.top));
        const xTouch = Math.min(cRight, uRight) - Math.max(cLeft, usable.left) > 1;
        if (overlapW > 1 && overlapH > 1) relation = "overlap";
        else if (cBottom <= usable.top + 1 && xTouch) relation = "above";
        else if (cTop >= uBottom - 1 && xTouch) relation = "below";
        else if (cRight <= usable.left + 1) relation = "left";
        else if (cLeft >= uRight - 1) relation = "right";
        else relation = "other";

        if (overlapW > 1 && overlapH > 1 && left < right && top < bottom) {
          const effW = right - left;
          const effH = bottom - top;
          const overlapsNow =
            Math.min(cRight, right) - Math.max(cLeft, left) > 1 &&
            Math.min(cBottom, bottom) - Math.max(cTop, top) > 1;
          if (overlapsNow) {
            if (cTop <= top + 1 && cBottom > top && overlapW >= effW * 0.6) {
              top = Math.min(bottom, Math.max(top, cBottom));
              occludedByBars = true;
            } else if (cBottom >= bottom - 1 && cTop < bottom && overlapW >= effW * 0.6) {
              bottom = Math.max(top, Math.min(bottom, cTop));
              occludedByBars = true;
            } else if (cLeft <= left + 1 && cRight > left && overlapH >= effH * 0.6) {
              left = Math.min(right, Math.max(left, cRight));
              occludedByBars = true;
            } else if (cRight >= right - 1 && cLeft < right && overlapH >= effH * 0.6) {
              right = Math.max(left, Math.min(right, cLeft));
              occludedByBars = true;
            }
          }
        }
      }

      bars.push({
        label: def.label,
        sel: shortCls(el),
        w: Math.round(r.width),
        h: Math.round(r.height),
        top: Math.round(r.top),
        left: Math.round(r.left),
        visible: !hidden && visW >= 2 && visH >= 2,
        relation,
        overlapW: Math.round(overlapW),
        overlapH: Math.round(overlapH),
      });
    });
  }

  return {
    safeArea,
    visualViewport,
    screen,
    bars,
    effective: {
      left: Math.round(left),
      top: Math.round(top),
      w: Math.max(0, Math.round(right - left)),
      h: Math.max(0, Math.round(bottom - top)),
    },
    occludedBySafeArea,
    occludedByBars,
  };
}

/** 当前环境记录（图例复制文本与落盘报告共用同一份口径） */
function envRecordOf(win: Window): EnvRecord {
  return {
    viewportW: win.innerWidth,
    viewportH: win.innerHeight,
    dpr: win.devicePixelRatio || 1,
    coarse: win.matchMedia?.("(pointer: coarse)").matches ?? false,
    breakpoint: win.innerWidth <= 380 ? "窄(≤380)" : win.innerWidth <= 760 ? "中(381-760)" : "宽(>760)",
    orientation: win.innerWidth > win.innerHeight ? "横向" : "竖向",
    ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
  };
}

/** 解析本次自检目标视图：默认**发起视图**（视图菜单/切换条传进来的宿主），
 *  其次当前活动 leaf 内的宿主；活动页不是本插件视图时回退第一个可见宿主。 */
function resolveScope(doc: Document, preferred: HTMLElement | null = null): HTMLElement | null {
  // 发起视图只要还挂载着就锁定它；即使隐藏/零尺寸也如实测它，不偷偷改测别的视图
  if (preferred && preferred.isConnected) return preferred;
  const active = doc.querySelector<HTMLElement>(
    `.workspace-leaf.mod-active .view-content ${HOST_SELECTOR}, .workspace-leaf.mod-active ${HOST_SELECTOR}`,
  );
  if (active) return active;
  const win = doc.defaultView;
  for (const v of Array.from(doc.querySelectorAll<HTMLElement>(HOST_SELECTOR))) {
    const r = v.getBoundingClientRect();
    const cs = win?.getComputedStyle(v);
    if (r.width >= 2 && r.height >= 2 && cs && cs.display !== "none" && cs.visibility !== "hidden") {
      return v;
    }
  }
  return null;
}

/** 实测一层容器：几何 + 盒模型 + 疑似问题原因 */
function measureLayer(el: HTMLElement, win: Window, view: number, i: number): ChainRecord {
  const cs = win.getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const clientH = el.clientHeight;
  const scrollH = el.scrollHeight;
  const clientW = el.clientWidth;
  const scrollW = el.scrollWidth;
  const reasons: string[] = [];

  if (r.height < 6) reasons.push("高度≈0");
  if (r.width < 6) reasons.push("宽度≈0");
  if (cs.display === "none" || cs.visibility === "hidden") reasons.push("不可见");
  const opacity = parseFloat(cs.opacity);
  if (!Number.isNaN(opacity) && opacity < 0.1) reasons.push("透明近乎不可见");
  if (scrollH > clientH + 4 && /hidden|auto|scroll/.test(cs.overflowY)) reasons.push("内容被裁剪");
  if (scrollW > clientW + 4 && /hidden|auto|scroll/.test(cs.overflowX)) reasons.push("横向溢出");
  if (cs.height === "auto" && clientH < 6) reasons.push("未定高");
  if (!el.firstElementChild && !(el.textContent ?? "").trim()) reasons.push("空容器");

  return {
    view,
    i,
    cls: shortCls(el),
    w: Math.round(r.width),
    h: Math.round(r.height),
    top: Math.round(r.top),
    clientH,
    scrollH,
    clientW,
    scrollW,
    display: cs.display,
    position: cs.position,
    flex: cs.flex,
    height: cs.height,
    minHeight: cs.minHeight,
    maxHeight: cs.maxHeight,
    overflow: cs.overflow,
    overflowX: cs.overflowX,
    overflowY: cs.overflowY,
    padding: cs.padding,
    margin: cs.margin,
    reasons,
  };
}

/** 取视图根：优先外壳 / 面板根，回退到宿主元素 */
function viewRoot(hostEl: HTMLElement): HTMLElement | null {
  return (
    hostEl.querySelector<HTMLElement>(".vc-shell") ??
    hostEl.querySelector<HTMLElement>(".lk-root") ??
    hostEl.querySelector<HTMLElement>(".so-root") ??
    hostEl
  );
}

interface Collected {
  views: HTMLElement[];
  targetSlot: SlotRecord | null;
  native: NativeRecord;
  baseW: number;
  baseH: number;
  zones: ZoneRecord[];
  chain: ChainRecord[];
  hosts: HostRecord[];
  suspectChain: ChainRecord[];
  truncated: TruncRecord[];
  nearWhite: NearWhiteRecord[];
  overlaps: OverlapRecord[];
}

/** 收集目标视图的分区与容器链。
 *  只采 `scope` 锁定的那一个视图（避免全局多视图混入）；视图内部的压扁 / 隐藏 / 零尺寸元素
 *  不再按尺寸丢弃，全部保留入列并打 `state`，避免"问题元素被自检自己漏掉"。 */
function collect(doc: Document, win: Window, scope: HTMLElement | null): Collected {
  const all = Array.from(doc.querySelectorAll<HTMLElement>(HOST_SELECTOR));
  const views = scope ? all.filter((v) => v === scope) : all;

  // 只量发起视图所在的落点（主区 / 左侧栏 / 右侧栏之一），它实际可用的空间就是占比基准
  const slotHost = scope ?? views[0] ?? null;
  const targetSlot = slotHost ? measureSlot(doc, win, classifySlot(slotHost), slotHost) : null;
  const native = measureNative(doc, win, scope ?? slotHost, targetSlot);
  let baseW = targetSlot?.usableW ?? 0;
  let baseH = targetSlot?.usableH ?? 0;
  if (baseW < 2 || baseH < 2) {
    if (slotHost) {
      const fb = contentBox(slotHost, win);
      if (baseW < 2) baseW = Math.round(fb.w);
      if (baseH < 2) baseH = Math.round(fb.h);
    }
  }

  const zones: ZoneRecord[] = [];
  const chain: ChainRecord[] = [];
  const hosts: HostRecord[] = [];
  const truncated: TruncRecord[] = [];
  const nearWhite: NearWhiteRecord[] = [];
  const overlaps: OverlapRecord[] = [];

  views.forEach((hostEl, viewIdx) => {
    const root = viewRoot(hostEl);
    if (!root) return;

    const hostRect = hostEl.getBoundingClientRect();
    const hostCs = win.getComputedStyle(hostEl);
    const leafEl = hostEl.closest<HTMLElement>(".workspace-leaf");
    const leafRect = leafEl?.getBoundingClientRect();
    hosts.push({
      view: viewIdx,
      hostW: Math.round(hostRect.width),
      hostH: Math.round(hostRect.height),
      hostTop: Math.round(hostRect.top),
      hostLeft: Math.round(hostRect.left),
      leafW: leafRect ? Math.round(leafRect.width) : 0,
      leafH: leafRect ? Math.round(leafRect.height) : 0,
      state: visState(hostEl, hostCs, hostRect),
    });

    // 往上 N 层容器链（根塌成 0 也继续采，可疑原因由 measureLayer 标出）
    let el: HTMLElement | null = root;
    for (let i = 0; i < CHAIN_DEPTH && el; i++) {
      chain.push(measureLayer(el, win, viewIdx, i));
      el = el.parentElement;
    }

    const seen = new Set<Element>();
    const push = (target: HTMLElement, tier: string, label: string) => {
      if (seen.has(target)) return;
      const r = target.getBoundingClientRect();
      const cs = win.getComputedStyle(target);
      const state = visState(target, cs, r);
      seen.add(target);
      const color = TIER_COLOR[tier] ?? PALETTE[zones.length % PALETTE.length]!;
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      const isRoot = tier === "root" && state === "ok";
      const pctW = isRoot ? 100 : pctOf(w, baseW);
      const pctH = isRoot ? 100 : pctOf(h, baseH);
      const pctArea = isRoot ? 100 : pctOf(w * h, baseW * baseH);
      const clientW = target.clientWidth > 0 ? target.clientWidth : w;
      const clientH = target.clientHeight > 0 ? target.clientHeight : h;
      const scrollW = target.scrollWidth > 0 ? target.scrollWidth : clientW;
      const scrollH = target.scrollHeight > 0 ? target.scrollHeight : clientH;
      const hasContent = target.childElementCount > 0 || (target.textContent ?? "").trim().length > 0;
      const squeeze = detectZoneIssues({
        w,
        h,
        clientW,
        clientH,
        scrollW,
        scrollH,
        overflowX: cs.overflowX,
        overflowY: cs.overflowY,
        state,
        tier,
        pctW,
        pctH,
        hasContent,
        baseW,
        baseH,
      });
      const note = state === "zero" ? "零尺寸" : state === "hidden" ? "不可见" : undefined;
      zones.push({
        view: viewIdx,
        zone: label || zoneName(target),
        sel: shortCls(target),
        tier,
        color,
        w,
        h,
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        left: Math.round(r.left),
        pctW,
        pctH,
        pctArea,
        clientW,
        clientH,
        scrollW,
        scrollH,
        overflowX: cs.overflowX,
        overflowY: cs.overflowY,
        state,
        squeeze,
        note,
        fullSel: fullSelector(target),
      });
    };

    // ① 最外根框
    push(hostEl, "root", "视图根");
    // ② 命名分区（头卡 / 切换行 / 列表区 / 底栏）
    for (const tier of NAMED_TIERS) {
      if (!tier.selector) continue;
      root.querySelectorAll<HTMLElement>(tier.selector).forEach((t) => push(t, tier.key, tier.label));
    }
    // ③ 条目级（列表区内的行 / 卡片条目 / 分组）
    root.querySelectorAll<HTMLElement>(ITEM_SELECTORS).forEach((t) => push(t, "item", "条目"));
    // ④ 组件级（头部按钮 / 搜索 / 分段 / 日历 / 图表等）
    root.querySelectorAll<HTMLElement>(COMPONENT_SELECTORS).forEach((t) => push(t, "inner", "组件"));

    // ⑤ P7-3：截断溢出诊断——把「字被切了一半 / 文案超出盒宽被裁」的元素单独收出来（上限 2000 个防大库卡顿）
    let scanned = 0;
    root.querySelectorAll<HTMLElement>("*").forEach((el) => {
      if (scanned >= 2000 || truncated.length >= 60) return;
      scanned++;
      if (el.childElementCount > 3) return;
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text) return;
      const cs = win.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const cw = el.clientWidth;
      const sw = el.scrollWidth;
      if (cw < 4 || sw <= cw + 2) return;
      const clipX = /hidden|clip/.test(cs.overflowX);
      if (!clipX && cs.textOverflow !== "ellipsis") return;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      truncated.push({
        view: viewIdx,
        zone: zoneName(el),
        sel: shortCls(el),
        w: Math.round(r.width),
        clientW: cw,
        scrollW: sw,
        overflowX: cs.overflowX,
        ellipsis: cs.textOverflow === "ellipsis",
        text: text.length > 40 ? `${text.slice(0, 40)}…` : text,
        fullSel: fullSelector(el),
      });
    });

    // ⑤b 重叠诊断：同容器直接子元素 / 工具条按钮两两比较，明显互压记入 overlaps
    const overlapHosts = new Set<HTMLElement>();
    if (root.parentElement) overlapHosts.add(root);
    root.querySelectorAll<HTMLElement>(".vc-listbar-actions, .vc-hcard-acts, .vc-staging-listhead, .vc-listbar").forEach((h) => overlapHosts.add(h));
    let overlapCount = 0;
    for (const host of overlapHosts) {
      if (overlapCount >= 24) break;
      const kids = Array.from(host.children).filter((c): c is HTMLElement => c instanceof HTMLElement);
      if (kids.length < 2 || kids.length > 40) continue;
      const rects = kids.map((k) => {
        const r = k.getBoundingClientRect();
        const cs = win.getComputedStyle(k);
        const vis = visState(k, cs, r) === "ok" && cs.position !== "fixed" && cs.position !== "absolute";
        return { el: k, r, vis };
      });
      for (let i = 0; i < rects.length && overlapCount < 24; i++) {
        if (!rects[i]!.vis) continue;
        for (let j = i + 1; j < rects.length && overlapCount < 24; j++) {
          if (!rects[j]!.vis) continue;
          const a = rects[i]!.r;
          const b = rects[j]!.r;
          const iw = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const ih = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (iw < 6 || ih < 6) continue;
          const minArea = Math.min(a.width * a.height, b.width * b.height);
          if (minArea < 1) continue;
          const ratio = (iw * ih) / minArea;
          if (ratio < 0.35) continue;
          overlaps.push({
            view: viewIdx,
            zone: zoneName(host),
            selA: shortCls(rects[i]!.el),
            selB: shortCls(rects[j]!.el),
            fullA: fullSelector(rects[i]!.el),
            fullB: fullSelector(rects[j]!.el),
            w: Math.round(iw),
            h: Math.round(ih),
            ratio: Math.round(ratio * 100),
          });
          overlapCount++;
        }
      }
    }

    // ⑥ 质感探针：近白底诊断——computed background-color 近白（R/G/B ≥ 250、实底）
    // 且不在例外清单（原生滚动条、文本色用途）的元素收出来（上限 2000 节点 / 40 条）
    let nwScanned = 0;
    root.querySelectorAll<HTMLElement>("*").forEach((el) => {
      if (nwScanned >= 2000 || nearWhite.length >= 40) return;
      nwScanned++;
      const cs = win.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const bg = cs.backgroundColor;
      if (!isNearWhiteBg(bg)) return;
      // 例外：原生滚动条槽（亮色主题下 Obsidian 原生滚动条即近白，非插件所画）
      if (el.closest(".scrollbar, .native-scrollbar")) return;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      nearWhite.push({
        view: viewIdx,
        zone: zoneName(el),
        sel: shortCls(el),
        w: Math.round(r.width),
        h: Math.round(r.height),
        bg,
      });
    });
  });

  return {
    views,
    targetSlot,
    native,
    baseW,
    baseH,
    zones,
    chain,
    hosts,
    suspectChain: chain.filter((c) => c.reasons.length > 0),
    truncated,
    nearWhite,
    overlaps,
  };
}

/** 压扁判定短标签（图例 / 线框标签用，详细原因在落盘报告里） */
export function squeezeShortLabel(squeeze: string[], state: "ok" | "zero" | "hidden"): string {
  if (!squeeze.length && state === "ok") return "";
  if (state !== "ok") return state === "zero" ? "零尺寸" : "隐藏";
  const text = squeeze.join(" ");
  if (/宽度被压扁/.test(text)) return "过窄";
  if (/横向/.test(text)) return "横向裁切";
  if (/占比/.test(text)) return "占比异常";
  if (/硬裁|过小|被压扁/.test(text)) return "压扁";
  return "异常";
}

/** 拼一段给人/给 AI 看的紧凑实测文本（图例「复制数据」直接复制它，不必截图） */
function buildCopyText(collected: Collected, win: Window): string {
  const env = envRecordOf(win);
  const t = collected.targetSlot;
  const n = collected.native;
  const lines: string[] = [];
  lines.push(`【布局自检】${new Date().toISOString().replace("T", " ").slice(0, 19)}`);
  lines.push(
    `落点: ${t ? `${t.label}${t.note ? `（${t.note}）` : ""}` : "未识别"} | 视图: ${t?.viewType || "—"} | 宿主: ${t?.hostCls || "—"}`,
  );
  lines.push(
    `视口: ${env.viewportW}×${env.viewportH} | 断点: ${env.breakpoint} | ${env.orientation} | DPR ${env.dpr} | ${env.coarse ? "触屏/粗指针" : "鼠标/细指针"}`,
  );
  if (n.visualViewport) {
    lines.push(
      `视觉视口: ${n.visualViewport.w}×${n.visualViewport.h} (offset ${n.visualViewport.offsetTop},${n.visualViewport.offsetLeft})`,
    );
  }
  if (n.screen) lines.push(`屏幕: ${n.screen.w}×${n.screen.h}`);
  lines.push(
    `安全区: top ${n.safeArea.top} / right ${n.safeArea.right} / bottom ${n.safeArea.bottom} / left ${n.safeArea.left}`,
  );
  lines.push(
    `宿主可用区: ${collected.baseW}×${collected.baseH} @top ${t?.usableTop ?? 0},left ${t?.usableLeft ?? 0}${t?.clipped ? "（被视口/祖先裁切）" : ""}`,
  );
  lines.push(
    `扣原生占用后净可用区: ${n.effective.w}×${n.effective.h} @top ${n.effective.top},left ${n.effective.left}${n.occludedBySafeArea ? " [被系统安全区压到]" : ""}${n.occludedByBars ? " [被原生栏重叠]" : ""}`,
  );
  if (n.bars.length) {
    lines.push("原生占用（非插件）:");
    for (const b of n.bars) {
      const rel = nativeRelationLabel(b.relation);
      lines.push(
        `  - ${b.label} [${b.sel}] ${b.w}×${b.h} @top ${b.top},left ${b.left} → ${rel}${b.overlapW ? `（重叠 ${b.overlapW}×${b.overlapH}）` : ""}`,
      );
    }
  } else {
    lines.push("原生占用（非插件）: 未检测到 Obsidian 原生栏元素");
  }
  const moduleTiers = new Set(["root", "head", "strip", "list", "footer"]);
  const modules = collected.zones.filter((z) => moduleTiers.has(z.tier));
  lines.push(`模块占比（基准 ${collected.baseW}×${collected.baseH}）:`);
  for (const z of modules) {
    const verdict =
      z.state !== "ok" ? stateLabel(z.state) : z.squeeze.length ? `异常: ${z.squeeze.join("；")}` : "正常";
    lines.push(
      `  - ${z.zone} [${z.sel}] ${z.w}×${z.h} | 占宽 ${z.pctW}% 占高 ${z.pctH}% 面积 ${z.pctArea}% | ${verdict}`,
    );
  }
  const bad = collected.zones.filter((z) => z.state !== "ok" || z.squeeze.length > 0);
  lines.push(`压扁/异常 (${bad.length}):`);
  const badTop = bad.slice(0, 16);
  for (const z of badTop) {
    lines.push(
      `  - [${z.tier}] ${z.zone} [${z.sel}] ${z.w}×${z.h} | 占宽 ${z.pctW}% 占高 ${z.pctH}% | ${z.squeeze.join("；") || stateLabel(z.state)}`,
    );
  }
  if (bad.length > badTop.length) lines.push(`  - …其余 ${bad.length - badTop.length} 个见 vc-layout.md`);
  lines.push(`可疑容器层 (${collected.suspectChain.length}):`);
  for (const c of collected.suspectChain.slice(0, 12)) {
    lines.push(`  - 层${c.i} [${c.cls}] ${c.w}×${c.h} → ${c.reasons.join("、")}`);
  }
  lines.push(`文本截断/横向溢出 (${collected.truncated.length}):`);
  for (const t of collected.truncated.slice(0, 12)) {
    lines.push(`  - [${t.sel}] 宽 ${t.w} 可视 ${t.clientW} / 内容 ${t.scrollW}${t.ellipsis ? "（省略号截断）" : "（被裁切）"}：${t.text}`);
  }
  lines.push(`近白底告警 (${collected.nearWhite.length}):`);
  for (const n of collected.nearWhite.slice(0, 12)) {
    lines.push(`  - [${n.sel}] ${n.zone} ${n.w}×${n.h} 背景 ${n.bg}`);
  }
  lines.push(`元素重叠 (${collected.overlaps.length}):`);
  for (const ov of collected.overlaps.slice(0, 12)) {
    lines.push(`  - ${ov.zone}: [${ov.selA}] 与 [${ov.selB}] 重叠 ${ov.w}×${ov.h}px（占较小元素 ${ov.ratio}%）`);
  }
  return lines.join("\n");
}

/** 复制文本到剪贴板：统一走 copyToClipboard（现代 API 失败自动回退 textarea + execCommand） */
async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await copyToClipboard(text);
    return true;
  } catch {
    return false;
  }
}

function drawLayer(layer: HTMLElement, collected: Collected, win: Window): void {
  layer.querySelectorAll(".vc-probe-box, .vc-probe-slot, .vc-probe-legend").forEach((n) => n.remove());
  lastCopyText = buildCopyText(collected, win);

  // ① 发起视图所在落点的实际可用范围（虚线框）
  const targetSlot = collected.targetSlot;
  if (targetSlot && targetSlot.state === "ok" && targetSlot.usableW >= 2 && targetSlot.usableH >= 2) {
    const box = document.createElement("div");
    box.className = "vc-probe-slot is-target";
    box.style.left = `${targetSlot.usableLeft}px`;
    box.style.top = `${targetSlot.usableTop}px`;
    box.style.width = `${targetSlot.usableW}px`;
    box.style.height = `${targetSlot.usableH}px`;
    const tag = document.createElement("span");
    tag.className = "vc-probe-slot-tag";
    tag.textContent = `${targetSlot.label}可用 ${targetSlot.usableW}×${targetSlot.usableH} · 净 ${collected.native.effective.w}×${collected.native.effective.h}`;
    box.appendChild(tag);
    layer.appendChild(box);
  }

  // ② 分区线框：标签带占高与压扁短判定，压扁/异常用红色虚线框强调
  for (const z of collected.zones) {
    // 零尺寸 / 不可见的元素不在屏幕上画空框，避免满屏 0 高占位；状态在图例与落盘报告里看
    if (z.state !== "ok") continue;
    const box = document.createElement("div");
    box.className = "vc-probe-box";
    box.style.left = `${z.left}px`;
    box.style.top = `${z.top}px`;
    box.style.width = `${z.w}px`;
    box.style.height = `${z.h}px`;
    box.style.borderColor = z.color;
    const short = squeezeShortLabel(z.squeeze, z.state);
    if (short) box.style.borderStyle = "dashed";
    const tag = document.createElement("span");
    tag.className = "vc-probe-tag";
    tag.style.background = short ? "#e5484d" : z.color;
    const share = z.tier === "root" ? "" : ` · 占高 ${z.pctH}%`;
    tag.textContent = `${z.zone} ${z.w}×${z.h}${share}${short ? ` · ${short}` : ""}`;
    box.appendChild(tag);
    layer.appendChild(box);
  }

  const hiddenCount = collected.zones.filter((z) => z.state !== "ok").length;
  const squeezeCount = collected.zones.filter((z) => z.squeeze.length > 0).length;
  const targetLabel = collected.targetSlot?.label ?? "未知落点";
  const nativeEff = collected.native.effective;
  const legendEl = document.createElement("div");
  legendEl.className = "vc-probe-legend";
  const headRow = document.createElement("div");
  headRow.className = "vc-probe-head";
  const title = document.createElement("b");
  title.textContent = `布局自检 · 落点 ${targetLabel} · 可用 ${collected.baseW}×${collected.baseH} · 净 ${nativeEff.w}×${nativeEff.h} · 压扁/异常 ${squeezeCount} · 隐藏/零尺寸 ${hiddenCount} · 重叠 ${collected.overlaps.length} · 可疑层 ${collected.suspectChain.length} · 文本截断 ${collected.truncated.length} · 近白底 ${collected.nearWhite.length}`;
  const copyBtn = document.createElement("button");
  copyBtn.className = "vc-probe-copy";
  copyBtn.type = "button";
  copyBtn.textContent = "复制数据";
  copyBtn.addEventListener("pointerdown", (ev) => {
    ev.stopPropagation();
  });
  copyBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const target = ev.currentTarget as HTMLButtonElement;
    void copyTextToClipboard(lastCopyText).then((ok) => {
      target.textContent = ok ? "已复制" : "复制失败";
      window.setTimeout(() => {
        if (target.isConnected) target.textContent = "复制数据";
      }, 1600);
    });
  });
  const markBtn = document.createElement("button");
  markBtn.className = "vc-probe-copy";
  markBtn.type = "button";
  const issueCount =
    collected.zones.filter((z) => z.state !== "ok" || z.squeeze.length > 0).length +
    collected.truncated.length +
    collected.overlaps.length;
  markBtn.textContent = issueCount ? `问题转标记 (${issueCount})` : "问题转标记";
  markBtn.title = "把检测到的压扁 / 裁切 / 重叠 / 截断问题转成验收标记，并退出线框进入验收标记模式";
  markBtn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
  markBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const items: Array<{ selector: string; label: string; view: string; note: string }> = [];
    for (const z of collected.zones) {
      if (z.state === "ok" && z.squeeze.length === 0) continue;
      const sel = z.fullSel || `.${z.sel.split(".")[0]}`;
      items.push({
        selector: sel,
        label: `${z.zone}（${z.sel}）`,
        view: targetLabel,
        note: `${z.squeeze.join("；") || stateLabel(z.state)} · ${z.w}×${z.h}`,
      });
    }
    for (const tr of collected.truncated) {
      if (!tr.fullSel) continue;
      items.push({
        selector: tr.fullSel,
        label: `${tr.zone}（${tr.sel}）`,
        view: targetLabel,
        note: `文本截断：${tr.text}（宽 ${tr.w}，内容宽 ${tr.scrollW}）`,
      });
    }
    for (const ov of collected.overlaps) {
      items.push({
        selector: ov.fullA,
        label: `${ov.zone}（${ov.selA}）`,
        view: targetLabel,
        note: `与 ${ov.selB} 重叠 ${ov.w}×${ov.h}px（占较小元素 ${ov.ratio}%）`,
      });
    }
    markBtn.textContent = items.length ? `已转 ${items.length} 条` : "未发现可转问题";
    if (items.length) {
      window.dispatchEvent(new CustomEvent("wb-review-add-marks", { detail: items }));
      clearProbe();
    }
  });
  const cleanMarkBtn = document.createElement("button");
  cleanMarkBtn.className = "vc-probe-copy";
  cleanMarkBtn.type = "button";
  cleanMarkBtn.textContent = "验收标记";
  cleanMarkBtn.title = "退出布局线框，在干净页面上开启验收标记";
  cleanMarkBtn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
  cleanMarkBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    clearProbe();
    window.dispatchEvent(new CustomEvent("wb-review-toggle"));
  });
  const simBtn = document.createElement("button");
  simBtn.className = "vc-probe-copy";
  simBtn.type = "button";
  simBtn.textContent = isMobileSimActive() ? "退出模拟" : "模拟移动端";
  simBtn.title = "主区收窄到 390px 并启用移动端状态 + 底部工具栏占位；再点退出。真实媒体查询仍需窄窗口或真机。";
  simBtn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
  simBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    toggleMobileSim();
    rerunProbeAfterSim();
  });
  headRow.appendChild(title);
  headRow.appendChild(markBtn);
  headRow.appendChild(cleanMarkBtn);
  headRow.appendChild(simBtn);
  headRow.appendChild(copyBtn);
  legendEl.appendChild(headRow);

  const moduleTiers = new Set(["root", "head", "strip", "list", "footer"]);
  const moduleZones = collected.zones.filter((z) => moduleTiers.has(z.tier));
  const otherZones = collected.zones.filter((z) => !moduleTiers.has(z.tier));
  const ordered = [
    ...moduleZones,
    ...otherZones.filter((z) => z.squeeze.length > 0),
    ...otherZones.filter((z) => z.squeeze.length === 0),
  ].slice(0, 24);
  ordered.forEach((z) => {
    const row = document.createElement("div");
    const i = document.createElement("i");
    const short = squeezeShortLabel(z.squeeze, z.state);
    i.style.background = short ? "#e5484d" : z.state === "ok" ? z.color : "var(--text-faint)";
    row.appendChild(i);
    const share = z.tier === "root" && z.state === "ok" ? "" : ` · 占宽 ${z.pctW}% / 占高 ${z.pctH}%`;
    const mark = short ? `〔${short}〕` : "";
    row.appendChild(document.createTextNode(`#${z.view + 1} ${z.zone} ${z.w}×${z.h}${share} ${mark}`));
    legendEl.appendChild(row);
  });
  const omitted = collected.zones.length - ordered.length;
  if (omitted > 0) {
    const tail = document.createElement("div");
    tail.textContent = `…其余 ${omitted} 个分区（详见 vc-layout.md）`;
    legendEl.appendChild(tail);
  }
  layer.appendChild(legendEl);
}

let lastProbeArgs: { env: ProbeEnv; opts?: { preferredHost?: HTMLElement | null } } | null = null;

function rerunProbeAfterSim(): void {
  const args = lastProbeArgs;
  if (!args) return;
  clearProbe();
  window.setTimeout(() => {
    if (!isProbeActive()) void probeLayout(args.env, args.opts);
  }, 90);
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById("vc-probe-style")) return;
  const style = doc.createElement("style");
  style.id = "vc-probe-style";
  style.textContent = `
.vc-probe-slot{position:fixed;pointer-events:none;box-sizing:border-box;border:1px dashed rgba(255,255,255,.55);
  box-shadow:0 0 0 1px rgba(0,0,0,.45);border-radius:2px;z-index:99997}
.vc-probe-slot.is-target{border-color:#00c2ff;box-shadow:0 0 0 1px rgba(0,0,0,.6)}
.vc-probe-slot-tag{position:absolute;right:0;bottom:-16px;padding:0 4px;border-radius:2px;
  background:rgba(0,0,0,.72);color:#fff;font:10px/16px ui-monospace,SFMono-Regular,Consolas,monospace;white-space:nowrap}
.vc-probe-slot.is-target .vc-probe-slot-tag{background:#0077b6}
.vc-probe-box{position:fixed;pointer-events:none;box-sizing:border-box;border:2px solid;border-radius:3px;z-index:99998}
.vc-probe-tag{position:absolute;left:0;top:-16px;padding:0 4px;border-radius:2px;color:#fff;
  font:11px/16px ui-monospace,SFMono-Regular,Consolas,monospace;white-space:nowrap}
.vc-probe-legend{position:fixed;left:8px;bottom:8px;z-index:99999;pointer-events:none;
  background:rgba(0,0,0,.82);color:#fff;border-radius:6px;padding:6px 8px;
  font:11px/16px ui-monospace,SFMono-Regular,Consolas,monospace;max-width:min(600px,94vw);max-height:60vh;overflow:hidden}
.vc-probe-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:2px}
.vc-probe-legend b{font-weight:600;display:block;font-size:11px;flex:1 1 auto}
.vc-probe-copy{pointer-events:auto;cursor:pointer;flex:0 0 auto;border:1px solid rgba(255,255,255,.45);
  border-radius:3px;background:rgba(255,255,255,.16);color:#fff;font:inherit;line-height:16px;padding:2px 8px;white-space:nowrap}
.vc-probe-copy:active{background:rgba(255,255,255,.3)}
.vc-probe-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
`;
  doc.head.appendChild(style);
}

/** 挂观察器：尺寸 / 类名（收起展开）/ 子树变化时防抖重测；视图关闭后自动清层 */
function attachObservers(win: Window, scope: HTMLElement | null): void {
  const schedule = () => {
    if (refreshTimer) window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => refresh(win), 200);
  };

  const resize = new ResizeObserver(schedule);
  const views = scope ? [scope] : Array.from(document.querySelectorAll<HTMLElement>(HOST_SELECTOR));
  views.forEach((v) => resize.observe(v));
  observers.push(resize);

  const mut = new MutationObserver(schedule);
  views.forEach((v) =>
    mut.observe(v, { attributes: true, attributeFilter: ["class", "style"], subtree: true, childList: true }),
  );
  observers.push(mut);

  win.addEventListener("resize", schedule);
  observers.push({ disconnect: () => win.removeEventListener("resize", schedule) });
}

/** 刷新覆盖层：无可见视图时自动清层 */
function refresh(win: Window): void {
  if (!isProbeActive() || !activeLayer) return;
  const collected = collect(document, win, probeScope);
  if (!collected.views.length) {
    clearProbe();
    return;
  }
  drawLayer(activeLayer, collected, win);
}

/** 在给定元素里（或它本身）找本插件视图宿主；找不到返回 null。 */
export function hostFrom(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  if (el.matches(HOST_SELECTOR)) return el;
  return el.querySelector<HTMLElement>(HOST_SELECTOR);
}

export async function probeLayout(env: ProbeEnv, opts?: { preferredHost?: HTMLElement | null }): Promise<string> {
  const doc = document;
  const win = doc.defaultView;
  if (!win) return "布局自检：拿不到窗口，已跳过";

  // 开关态：探针已开启 → 再次调用即关闭，线框全部清除
  if (isProbeActive()) {
    clearProbe();
    return "布局自检：已关闭，线框已清除";
  }
  lastProbeArgs = { env, opts };

  ensureStyle(doc);

  doc.querySelectorAll(".vc-probe-box, .vc-probe-legend, [data-vc-probe-layer]").forEach((n) => n.remove());
  const layer = doc.createElement("div");
  layer.setAttribute("data-vc-probe-layer", "1");
  doc.body.appendChild(layer);
  activeLayer = layer;

  const scope = resolveScope(doc, opts?.preferredHost ?? null);
  probeScope = scope;
  const collected = collect(doc, win, scope);
  if (!collected.views.length) {
    clearProbe();
    return "布局自检：没找到本插件视图（先打开 / 聚焦要检查的视图再试）";
  }

  drawLayer(layer, collected, win);
  attachObservers(win, scope);

  // ④ 与上一份快照比对几何差值（先读旧 json，读不到就算首次快照）
  const { zones, chain, hosts, views, suspectChain, targetSlot, native, baseW, baseH } = collected;
  const scopeType =
    scope?.getAttribute("data-wb-view") ?? scope?.getAttribute("data-hd-view-type") ?? "";
  const targetLabel = targetSlot?.label ?? "未识别落点";
  const squeezeZones = zones.filter((z) => z.squeeze.length > 0);
  const moduleTiers = new Set(["root", "head", "strip", "list", "footer"]);
  const moduleZones = zones.filter((z) => moduleTiers.has(z.tier));
  const dir = env.configDir;
  let prevAt: string | null = null;
  let changed: Array<{ view: number; sel: string; zone: string; dh: number; dw: number; dt: number }> = [];
  try {
    const raw = await env.read(`${dir}/vc-layout.json`);
    const prev = JSON.parse(raw) as PreviousSnapshot;
    prevAt = prev.at ?? null;
    const prevZone = new Map((prev.zones ?? []).map((z) => [`${z.view}:${z.sel}`, z]));
    changed = zones
      .map((z) => {
        const p = prevZone.get(`${z.view}:${z.sel}`);
        if (!p) return null;
        const dh = z.h - p.h;
        const dw = z.w - p.w;
        const dt = z.top - p.top;
        if (Math.abs(dh) > 4 || Math.abs(dw) > 4 || Math.abs(dt) > 2) {
          return { view: z.view, sel: z.sel, zone: z.zone, dh, dw, dt };
        }
        return null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  } catch {
    prevAt = null;
    changed = [];
  }

  const envRecord: EnvRecord = envRecordOf(win);

  const payload = {
    at: new Date().toISOString(),
    env: envRecord,
    target: {
      viewType: scopeType,
      slot: targetSlot?.slot ?? null,
      slotLabel: targetLabel,
      usableW: baseW,
      usableH: baseH,
    },
    native,
    hosts,
    views: views.length,
    prevAt,
    changed,
    zones,
    chain,
    truncated: collected.truncated,
    nearWhite: collected.nearWhite,
    overlaps: collected.overlaps,
  };

  const diffBlock: string[] = changed.length
    ? [
        "| 视图 | 区域 | 类名 | Δ高 | Δ宽 | Δ顶 |",
        "| --- | --- | --- | --- | --- | --- |",
        ...changed.map(
          (c) => `| #${c.view + 1} | ${c.zone} | \`${c.sel}\` | ${c.dh} | ${c.dw} | ${c.dt} |`,
        ),
      ]
    : ["与上一份快照相比，卡片区几何无显著变化。"];

  const slotRow = targetSlot
    ? (() => {
        const s = targetSlot;
        const viewHost = `${s.hostCls}${s.viewType ? `（${s.viewType}）` : ""}`;
        return `| ${s.label} | ${s.containerW}×${s.containerH} | ${s.usableW}×${s.usableH} | ${s.usableTop}/${s.usableLeft} | ${s.leafW}×${s.leafH} | \`${viewHost}\` | ${s.present ? stateLabel(s.state) : "无容器"} | ${s.note || "—"} |`;
      })()
    : "| — | — | — | — | — | — | — | 未识别到发起视图落点 |";

  const safe = native.safeArea;
  const vv = native.visualViewport;
  const scr = native.screen;
  const nativeSummaryRows = [
    `| 视口 | ${envRecord.viewportW}×${envRecord.viewportH} |`,
    `| 视觉视口 | ${vv ? `${vv.w}×${vv.h}（offset ${vv.offsetTop},${vv.offsetLeft}）` : "—"} |`,
    `| 屏幕 | ${scr ? `${scr.w}×${scr.h}` : "—"} |`,
    `| 系统安全区 inset | top ${safe.top} / right ${safe.right} / bottom ${safe.bottom} / left ${safe.left} |`,
    `| 宿主可用区 | ${baseW}×${baseH} @top ${targetSlot?.usableTop ?? 0},left ${targetSlot?.usableLeft ?? 0} |`,
    `| 扣原生占用后净可用区 | ${native.effective.w}×${native.effective.h} @top ${native.effective.top},left ${native.effective.left}${native.occludedBySafeArea ? "（被安全区压到）" : ""}${native.occludedByBars ? "（被原生栏重叠）" : ""} |`,
  ];
  const nativeBarRows = native.bars.map(
    (b) =>
      `| ${b.label} | \`${b.sel}\` | ${b.w}×${b.h} | ${b.top}/${b.left} | ${b.visible ? nativeRelationLabel(b.relation) : "隐藏"} | ${b.overlapW ? `${b.overlapW}×${b.overlapH}` : "—"} |`,
  );

  const mdLines: string[] = [
    `# 布局自检 ${payload.at.replace("T", " ").slice(0, 19)}`,
    "",
    `发起视图落点：${targetLabel}${targetSlot?.note ? `（${targetSlot.note}）` : ""}；实际可用区 ${baseW}×${baseH}；扣安全区/原生栏后净可用区 ${native.effective.w}×${native.effective.h}。`,
    `视口 ${envRecord.viewportW}×${envRecord.viewportH}（${envRecord.breakpoint} · ${envRecord.orientation} · DPR ${envRecord.dpr} · ${envRecord.coarse ? "粗指针/触屏" : "细指针"}），可见本插件视图 ${views.length} 个，分区 ${zones.length} 个，压扁/占比异常 ${squeezeZones.length} 个，元素重叠 ${collected.overlaps.length} 对，可疑容器层 ${suspectChain.length} 个。`,
    prevAt ? `上一份快照：${prevAt.replace("T", " ").slice(0, 19)}。` : "首次快照，无上一份可比。",
    "",
    "## 发起视图落点与实际可用空间",
    "",
    "> 只测发起视图所在的那一个落点（主区 / 左侧栏 / 右侧栏）；左右栏在移动端为抽屉，未展开时记为隐藏。占比以该落点可用区为基准。",
    "",
    "| 落点 | 容器宽×高 | 可用宽×高 | 可用距顶/左 | leaf 宽×高 | 宿主 | 状态 | 备注 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    slotRow,
    "",
    "## 移动端实际范围与原生占用（系统状态栏 / Obsidian 工具栏）",
    "",
    "> 系统安全区取自 CSS `env(safe-area-inset-*)`；原生栏位只统计非插件 UI。净可用区 = 宿主可用区先扣安全区，再扣真正压在可用区边缘上的原生栏（原本在上方占位的不重复扣）。",
    "",
    "| 项 | 读数 |",
    "| --- | --- |",
    ...nativeSummaryRows,
    "",
    ...(nativeBarRows.length
      ? [
          "### 原生栏位实测",
          "",
          "| 栏位 | 类名 | 宽×高 | 距顶/左 | 与可用区关系 | 重叠 |",
          "| --- | --- | --- | --- | --- | --- |",
          ...nativeBarRows,
        ]
      : ["未检测到 Obsidian 原生工具栏 / 底部导航栏元素。"]),
    "",
    "## 模块区域占比与压扁判定",
    "",
    `基准可用区：${baseW}×${baseH}。`,
    "",
    "| 视图 | 区域 | 层级 | 类名 | 宽×高 | 占宽 | 占高 | 面积占比 | 状态 | 压扁判定 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...moduleZones.map(
      (z) =>
        `| #${z.view + 1} | ${z.zone} | ${z.tier} | \`${z.sel}\` | ${z.w}×${z.h} | ${z.pctW}% | ${z.pctH}% | ${z.pctArea}% | ${stateLabel(z.state)} | ${z.squeeze.join("；") || "—"} |`,
    ),
    "",
    "## 宿主可用区域（宿主自身矩形）",
    "",
    "| 视图 | 宿主宽×高 | 距顶 | 距左 | leaf 宽×高 | 状态 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...hosts.map(
      (h) =>
        `| #${h.view + 1} | ${h.hostW}×${h.hostH} | ${h.hostTop} | ${h.hostLeft} | ${h.leafW}×${h.leafH} | ${stateLabel(h.state)} |`,
    ),
    "",
    "## 分区实测",
    "",
    "| 视图 | 区域 | 层级 | 类名 | 宽×高 | 占宽 | 占高 | 顶 → 底 | 状态 | 压扁判定 | 颜色 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...zones.map(
      (z) =>
        `| #${z.view + 1} | ${z.zone} | ${z.tier} | \`${z.sel}\` | ${z.w}×${z.h} | ${z.pctW}% | ${z.pctH}% | ${z.top} → ${z.bottom} | ${stateLabel(z.state)} | ${z.squeeze.join("；") || "—"} | ${z.color} |`,
    ),
    "",
    "## 压扁 / 隐藏 / 零尺寸 / 占比异常",
    "",
    ...(zones.some((z) => z.state !== "ok" || z.squeeze.length > 0)
      ? [
          "| 视图 | 区域 | 类名 | 宽×高 | 占宽 | 占高 | 状态 | 判定原因 |",
          "| --- | --- | --- | --- | --- | --- | --- | --- |",
          ...zones
            .filter((z) => z.state !== "ok" || z.squeeze.length > 0)
            .map(
              (z) =>
                `| #${z.view + 1} | ${z.zone} | \`${z.sel}\` | ${z.w}×${z.h} | ${z.pctW}% | ${z.pctH}% | ${stateLabel(z.state)} | ${z.squeeze.join("；") || z.note || "—"} |`,
            ),
        ]
      : ["当前未采集到压扁 / 隐藏 / 零尺寸 / 占比异常的分区或条目。"]),
    "",
    "## 元素重叠诊断",
    "",
    ...(collected.overlaps.length
      ? [
          "| 视图 | 容器 | 元素 A | 元素 B | 重叠宽×高 | 占较小元素 |",
          "| --- | --- | --- | --- | --- | --- |",
          ...collected.overlaps.map(
            (ov) =>
              `| #${ov.view + 1} | ${ov.zone} | \`${ov.selA}\` | \`${ov.selB}\` | ${ov.w}×${ov.h} | ${ov.ratio}% |`,
          ),
        ]
      : ["未检测到同容器内明显互压的元素。"]),
    "",
    "## 容器链（从视图根往上 N 层）",
    "",
    "| 视图 | 层 | 类名 | 宽×高 | clientH/scrollH | display | flex | height | overflow | 可疑原因 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...chain.map(
      (c) =>
        `| #${c.view + 1} | ${c.i} | \`${c.cls}\` | ${c.w}×${c.h} | ${c.clientH}/${c.scrollH} | ${c.display} | ${c.flex} | ${c.height} | ${c.overflow} | ${c.reasons.join("、") || "—"} |`,
    ),
    "",
    "## 文本截断 / 横向溢出诊断（P7-3）",
    "",
    ...(collected.truncated.length
      ? [
          "| 视图 | 类名 | 节点宽 | 可视宽 | 内容宽 | 溢出处理 | 文本片段 |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          ...collected.truncated.map(
            (t) =>
              `| #${t.view + 1} | \`${t.sel}\` | ${t.w} | ${t.clientW} | ${t.scrollW} | ${t.ellipsis ? "ellipsis 省略号" : `${t.overflowX} 裁切`} | ${t.text.replace(/\|/g, "\\|")} |`,
          ),
        ]
      : ["未发现文本被省略号截断或横向裁切的元素。"]),
    "",
    "## 近白底告警（质感探针）",
    "",
    ...(collected.nearWhite.length
      ? [
          "| 视图 | 分区 | 类名 | 宽×高 | computed 背景 |",
          "| --- | --- | --- | --- | --- |",
          ...collected.nearWhite.map(
            (n) => `| #${n.view + 1} | ${n.zone} | \`${n.sel}\` | ${n.w}×${n.h} | ${n.bg} |`,
          ),
        ]
      : ["未发现近白底元素（R/G/B 均 ≥ 250 的实底背景）。"]),
    "",
    "## 与上一份快照差值",
    "",
    ...diffBlock,
    "",
  ];
  const md = mdLines.join("\n").replace(/\r?\n/g, "\r\n");

  try {
    await env.write(`${dir}/vc-layout.json`, JSON.stringify(payload, null, 2));
    await env.write(`${dir}/vc-layout.md`, md);
  } catch (e) {
    console.warn("[layout-probe] 记录失败", e);
  }

  // ⑤ 历史日志：每次开启自检追加一条（latest 快照仍单独覆盖），事后回看实测数据，不必靠截图
  try {
    let history: Array<Record<string, unknown>> = [];
    try {
      const rawHist = await env.read(`${dir}/vc-layout-history.json`);
      const parsed = JSON.parse(rawHist);
      if (Array.isArray(parsed)) history = parsed;
    } catch {
      history = [];
    }
    history.push({
      at: payload.at,
      env: envRecord,
      target: payload.target,
      native,
      hosts,
      views: views.length,
      zoneCount: zones.length,
      squeezeCount: squeezeZones.length,
      zones: zones.map(({ view, zone, sel, tier, w, h, top, state, pctW, pctH, pctArea, squeeze }) => ({
        view,
        zone,
        sel,
        tier,
        w,
        h,
        top,
        state,
        pctW,
        pctH,
        pctArea,
        squeeze,
      })),
      truncCount: collected.truncated.length,
      truncated: collected.truncated.slice(0, 20),
      nearWhiteCount: collected.nearWhite.length,
      nearWhite: collected.nearWhite.slice(0, 20),
      suspects: suspectChain.map(({ view, i, cls, w, h, reasons }) => ({ view, i, cls, w, h, reasons })),
      changed,
    });
    if (history.length > HISTORY_MAX) history = history.slice(history.length - HISTORY_MAX);
    await env.write(`${dir}/vc-layout-history.json`, JSON.stringify(history, null, 2));
  } catch (e) {
    console.warn("[layout-probe] 历史日志写入失败", e);
  }

  return `布局自检（${scopeType || "本插件视图"} · ${targetLabel}）：可用 ${baseW}×${baseH} · 净可用 ${native.effective.w}×${native.effective.h}，${zones.length} 个分区 / 压扁或占比异常 ${squeezeZones.length} 个 / 元素重叠 ${collected.overlaps.length} 对 / 可疑层 ${suspectChain.length} 个 / 文本截断 ${collected.truncated.length} 个；图例右上「问题转标记」可把问题转成验收标记，图例右上「复制数据」可一键复制，已写入 ${dir}/vc-layout.json（最新快照）与 ${dir}/vc-layout.md（可读报告，另含 vc-layout-history.json 历史），再次调用自检即关闭线框`;
}
