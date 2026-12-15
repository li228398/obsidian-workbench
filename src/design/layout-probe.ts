/**
 * 布局自检（开发工具，不是功能）
 *
 * 解决的问题：侧栏 / 主视图出现「卡片区只占上半屏 / 头卡浮在列表上 / 内容被裁一刀」时，
 * 肉眼只能看出「不对」，看不出**断在第几层、哪一块间距塌了**。这个工具给出：
 *   ① 最外根框 + 各子区域（头卡 / 切换行 / 列表区 / 底栏）+ 条目级组件，逐层画线框；
 *   ② 视口里挂图例，颜色 ↔ 区域名 ↔ 尺寸一一对应；
 *   ③ 实测值 + 每个视图往上 N 层容器写入 `configDir/vc-layout.json` / `.md`；
 *   ④ 与上一份快照比对几何差值，标出疑似塌陷 / 裁剪的容器层。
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
 *  返工补：卡片工作台 `.vc-cw`、首页 `.vc-home` 未挂旧外壳类名，一并兜底识别。 */
const HOST_SELECTOR = "[data-wb-view], .wb-view, .hd-owned-view, .vc-cw, .vc-home";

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
  ".vc-cw-cross-seg",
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
  /** ok 正常 / zero 零尺寸 / hidden 不可见（display/visibility/opacity） */
  state: "ok" | "zero" | "hidden";
  /** 附加说明（被裁剪、空容器等），可空 */
  note?: string;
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
  zones: ZoneRecord[];
  chain: ChainRecord[];
  hosts: HostRecord[];
  suspectChain: ChainRecord[];
}

/** 解析本次自检目标视图：优先**发起视图**（视图头部菜单「布局自检」传进来的宿主），
 *  其次当前活动 leaf 内的宿主；活动页不是本插件视图时回退第一个可见宿主。
 *  只锁定一个，避免全局扫描把左右栏 / 后台 tab 的其他视图数据混进来。 */
function resolveScope(doc: Document, preferred: HTMLElement | null = null): HTMLElement | null {
  if (preferred && preferred.isConnected) {
    const r = preferred.getBoundingClientRect();
    if (r.width >= 2 && r.height >= 2) return preferred;
  }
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

/** 收集目标视图的分区与容器链。
 *  只采 `scope` 锁定的那一个视图（避免全局多视图混入）；视图内部的压扁 / 隐藏 / 零尺寸元素
 *  不再按尺寸丢弃，全部保留入列并打 `state`，避免"问题元素被自检自己漏掉"。 */
function collect(doc: Document, win: Window, scope: HTMLElement | null): Collected {
  const all = Array.from(doc.querySelectorAll<HTMLElement>(HOST_SELECTOR));
  const views = scope ? all.filter((v) => v === scope) : all;

  const zones: ZoneRecord[] = [];
  const chain: ChainRecord[] = [];
  const hosts: HostRecord[] = [];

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
      const note = state === "zero" ? "零尺寸" : state === "hidden" ? "不可见" : undefined;
      const color = TIER_COLOR[tier] ?? PALETTE[zones.length % PALETTE.length]!;
      zones.push({
        view: viewIdx,
        zone: label || zoneName(target),
        sel: shortCls(target),
        tier,
        color,
        w: Math.round(r.width),
        h: Math.round(r.height),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        left: Math.round(r.left),
        state,
        note,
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
  });

  return { views, zones, chain, hosts, suspectChain: chain.filter((c) => c.reasons.length > 0) };
}

/** 重画线框与图例（只动覆盖层，不写盘） */
function drawLayer(layer: HTMLElement, collected: Collected, win: Window): void {
  layer.querySelectorAll(".vc-probe-box, .vc-probe-legend").forEach((n) => n.remove());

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
    const tag = document.createElement("span");
    tag.className = "vc-probe-tag";
    tag.style.background = z.color;
    tag.textContent = `${z.zone} ${z.w}×${z.h}`;
    box.appendChild(tag);
    layer.appendChild(box);
  }

  const hiddenCount = collected.zones.filter((z) => z.state !== "ok").length;
  const legendEl = document.createElement("div");
  legendEl.className = "vc-probe-legend";
  const title = document.createElement("b");
  title.textContent = `布局自检 · 视口 ${win.innerWidth}×${win.innerHeight} · 可疑层 ${collected.suspectChain.length} · 压扁/隐藏 ${hiddenCount}`;
  legendEl.appendChild(title);
  collected.zones.slice(0, 24).forEach((z) => {
    const row = document.createElement("div");
    const i = document.createElement("i");
    i.style.background = z.state === "ok" ? z.color : "var(--text-faint)";
    row.appendChild(i);
    const mark = z.state === "ok" ? "" : `〔${z.state === "zero" ? "零尺寸" : "隐藏"}〕`;
    row.appendChild(document.createTextNode(`#${z.view + 1} ${z.zone} ${z.w}×${z.h} ${mark}`));
    legendEl.appendChild(row);
  });
  layer.appendChild(legendEl);
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById("vc-probe-style")) return;
  const style = doc.createElement("style");
  style.id = "vc-probe-style";
  style.textContent = `
.vc-probe-box{position:fixed;pointer-events:none;box-sizing:border-box;border:2px solid;border-radius:3px;z-index:99998}
.vc-probe-tag{position:absolute;left:0;top:-16px;padding:0 4px;border-radius:2px;color:#fff;
  font:11px/16px ui-monospace,SFMono-Regular,Consolas,monospace;white-space:nowrap}
.vc-probe-legend{position:fixed;left:8px;bottom:8px;z-index:99999;pointer-events:none;
  background:rgba(0,0,0,.82);color:#fff;border-radius:6px;padding:6px 8px;
  font:11px/16px ui-monospace,SFMono-Regular,Consolas,monospace;max-width:min(460px,90vw)}
.vc-probe-legend b{font-weight:600;display:block;margin-bottom:2px;font-size:11px}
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
  const { zones, chain, hosts, views, suspectChain } = collected;
  const scopeType =
    scope?.getAttribute("data-wb-view") ?? scope?.getAttribute("data-hd-view-type") ?? "";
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

  const envRecord: EnvRecord = {
    viewportW: win.innerWidth,
    viewportH: win.innerHeight,
    dpr: win.devicePixelRatio || 1,
    coarse: win.matchMedia?.("(pointer: coarse)").matches ?? false,
    breakpoint: win.innerWidth <= 380 ? "窄(≤380)" : win.innerWidth <= 760 ? "中(381-760)" : "宽(>760)",
    orientation: win.innerWidth > win.innerHeight ? "横向" : "竖向",
    ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
  };

  const payload = {
    at: new Date().toISOString(),
    env: envRecord,
    hosts,
    views: views.length,
    prevAt,
    changed,
    zones,
    chain,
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

  const mdLines: string[] = [
    `# 布局自检 ${payload.at.replace("T", " ").slice(0, 19)}`,
    "",
    `视口 ${envRecord.viewportW}×${envRecord.viewportH}（${envRecord.breakpoint} · ${envRecord.orientation} · DPR ${envRecord.dpr} · ${envRecord.coarse ? "粗指针/触屏" : "细指针"}），可见本插件视图 ${views.length} 个，分区 ${zones.length} 个，可疑容器层 ${suspectChain.length} 个。`,
    prevAt ? `上一份快照：${prevAt.replace("T", " ").slice(0, 19)}。` : "首次快照，无上一份可比。",
    "",
    "## 宿主可用区域（移动端侧栏实际宽高）",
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
    "| 视图 | 区域 | 层级 | 类名 | 宽×高 | 顶 → 底 | 状态 | 颜色 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...zones.map(
      (z) =>
        `| #${z.view + 1} | ${z.zone} | ${z.tier} | \`${z.sel}\` | ${z.w}×${z.h} | ${z.top} → ${z.bottom} | ${stateLabel(z.state)} | ${z.color} |`,
    ),
    "",
    "## 压扁 / 隐藏 / 零尺寸元素",
    "",
    ...(zones.some((z) => z.state !== "ok")
      ? [
          "| 视图 | 区域 | 类名 | 宽×高 | 状态 | 备注 |",
          "| --- | --- | --- | --- | --- | --- |",
          ...zones
            .filter((z) => z.state !== "ok")
            .map(
              (z) =>
                `| #${z.view + 1} | ${z.zone} | \`${z.sel}\` | ${z.w}×${z.h} | ${stateLabel(z.state)} | ${z.note ?? "—"} |`,
            ),
        ]
      : ["当前未采集到压扁 / 隐藏 / 零尺寸的分区或条目。"]),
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
      hosts,
      views: views.length,
      zoneCount: zones.length,
      zones: zones.map(({ view, zone, sel, w, h, top, state }) => ({ view, zone, sel, w, h, top, state })),
      suspects: suspectChain.map(({ view, i, cls, w, h, reasons }) => ({ view, i, cls, w, h, reasons })),
      changed,
    });
    if (history.length > HISTORY_MAX) history = history.slice(history.length - HISTORY_MAX);
    await env.write(`${dir}/vc-layout-history.json`, JSON.stringify(history, null, 2));
  } catch (e) {
    console.warn("[layout-probe] 历史日志写入失败", e);
  }

  return `布局自检（${scopeType || "本插件视图"}）：${zones.length} 个分区 / ${suspectChain.length} 个可疑层，已写入 ${dir}/vc-layout.md（再次调用自检即关闭线框）`;
}
