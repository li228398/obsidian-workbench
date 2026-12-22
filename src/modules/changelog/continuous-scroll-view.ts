// 仓库变动 · 变动长卷（v6 重做）
//
// 定位：按月份把全库改动铺成一条可扫读的竖流，不打开文件就能读到行级 diff。
// 结构：头部卡（月份/统计/翻月/刷新）+ 单行工具行（月份步进 + 搜索 + 筛选菜单）
//      + 左目录卡（独立滚动、滚动联动高亮）+ 右文件卡片流（首屏 20 张，续加载追加不重绘）。
// 纪律：不造新 diff 引擎（走 changeSource / diffLinesStructured）；不改缓存键语义；
//      颜色/尺寸只吃语义令牌，0 !important，状态一律 data-* 变体；不发假数据，没后端就给动作出口。

import { Notice, setIcon, type WorkspaceLeaf } from "obsidian";
import { WorkbenchView } from "../../core/views/base.ts";
import { headCollapseStore, mountHeadCard } from "../../core/ui/head-card.ts";
import { aggregateFileChanges } from "../changelog/ports/01/ui/components.ts";
import { diffLinesStructured, type DiffHunk } from "../changelog/ports/01/backends/diff.ts";
import type { ChangeStatus, FileChange, FileVersion } from "../changelog/ports/01/models.ts";
import type { LegacyChangelogHost } from "../changelog/host.ts";
import type { EventBus } from "../../core/events/bus.ts";
import { openMoreMenu, type MoreMenuItem } from "../changelog/ports/01/ui/more-menu.ts";

export const CONTINUOUS_SCROLL_VIEW_TYPE = "workbench-changelog-continuous-scroll";
const VIEW_TYPE = CONTINUOUS_SCROLL_VIEW_TYPE;
const PAGE_SIZE = 20;
const CONTENT_WORKERS = 3;
const MAX_CACHE = 240;

type PanelMode = "collapsed" | "compact" | "expanded";
type Order = "desc" | "asc";
type GroupKey = "added" | "modified" | "deleted";

/** 正文密度：摘要不预载正文；精简/展开给不同的单文件行数上限。 */
const DIFF_LIMIT: Readonly<Record<PanelMode, number>> = {
  collapsed: 0,
  compact: 32,
  expanded: 160,
};

const MODE_LABEL: Readonly<Record<PanelMode, string>> = {
  collapsed: "摘要（只列文件，点开看正文）",
  compact: "精简（每文件最多 32 行）",
  expanded: "展开（每文件最多 160 行）",
};

const MODE_ICON: Readonly<Record<PanelMode, string>> = {
  collapsed: "list",
  compact: "align-left",
  expanded: "rows-3",
};

interface PersistedState {
  panelMode: PanelMode;
  month: string;
  groups: GroupKey[];
  order: Order;
}

interface StatePort {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): Promise<void>;
}

interface ContentState {
  status: "loading" | "ready" | "error";
  hunks?: DiffHunk[];
  note?: string;
  error?: string;
}

export interface ContinuousScrollDeps {
  readonly host: LegacyChangelogHost;
  readonly state: StatePort;
  readonly events: EventBus;
}

const DEFAULT_STATE: PersistedState = {
  panelMode: "compact",
  month: currentMonth(),
  groups: ["added", "modified", "deleted"],
  order: "desc",
};

const GROUP_LABEL: Record<GroupKey, string> = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
};

/** 修改组吸收 renamed：界面仍只有三类，与方案 §3.2 一致。 */
function groupOf(status: ChangeStatus): GroupKey | null {
  if (status === "added") return "added";
  if (status === "deleted") return "deleted";
  return "modified";
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(year, (month || 1) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function fmtTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function fmtCount(n: number): string {
  return Math.trunc(n).toLocaleString("zh-CN");
}

function fileTitle(path: string): string {
  return path.split("/").pop() ?? path;
}

function dirnameOf(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

interface EmptyAction {
  label: string;
  icon?: string;
  onClick: () => void;
}

interface EmptySpec {
  icon: string;
  title: string;
  desc: string;
  actions?: EmptyAction[];
}

export class ContinuousScrollView extends WorkbenchView {
  private readonly deps: ContinuousScrollDeps;
  private readonly headCollapse = headCollapseStore("continuous-scroll");
  private state: PersistedState;
  private query = "";
  /** 左目录「只看此目录」的严格目录筛选；与关键词搜索可叠加（根目录用 "" 表示）。 */
  private dirFilter: string | null = null;
  private changes: FileChange[] = [];
  private filteredList: FileChange[] = [];
  private visible = PAGE_SIZE;
  private renderedCount = 0;
  private errorText = "";
  private timer: number | null = null;
  private searchTimer: number | null = null;
  private off: (() => void) | null = null;
  /** 每次重建 DOM 加一；异步取正文回来时如果代次已变，就不往旧 DOM 上写。 */
  private token = 0;
  private scrollRaf = 0;
  private readonly contents = new Map<string, ContentState>();
  /** 同一 path@ref 的在途取数去重；跨 DOM 重建也复用，避免旧代次中断后 loading 永久卡住。 */
  private readonly contentInflight = new Map<string, Promise<ContentState>>();
  /** 摘要模式下已手动展开正文的文件。 */
  private readonly detailOpen = new Set<string>();
  /** 已经点过「展开全部改动」的文件（不受行数上限约束）。 */
  private readonly fullDiff = new Set<string>();
  /** 已点开折叠上下文（隐藏的未改动行）的文件，仅放开上下文不放开行数上限。 */
  private readonly contextOpen = new Set<string>();
  /** 左目录里手动折叠的顶级目录（搜索时自动忽略折叠，保证命中可见）。 */
  private readonly collapsedDirs = new Set<string>();
  private rowByPath = new Map<string, HTMLElement>();
  private cardByPath = new Map<string, HTMLElement>();
  private flowEl: HTMLElement | null = null;
  private flowFootEl: HTMLElement | null = null;
  private treeListEl: HTMLElement | null = null;
  private activePath: string | null = null;
  private hasRendered = false;
  private readonly mobileMq = window.matchMedia("(max-width: 900px)");

  constructor(leaf: WorkspaceLeaf, deps: ContinuousScrollDeps) {
    super(leaf);
    this.deps = deps;
    const saved = deps.state.get<Partial<PersistedState>>("continuous-scroll", {});
    const month = typeof saved.month === "string" && /^\d{4}-\d{2}$/.test(saved.month) ? saved.month : DEFAULT_STATE.month;
    this.state = {
      panelMode: saved.panelMode === "collapsed" || saved.panelMode === "expanded" ? saved.panelMode : "compact",
      month: month > currentMonth() ? currentMonth() : month,
      groups:
        Array.isArray(saved.groups) && saved.groups.length > 0
          ? saved.groups.filter((g): g is GroupKey => g === "added" || g === "modified" || g === "deleted")
          : [...DEFAULT_STATE.groups],
      order: saved.order === "asc" ? "asc" : "desc",
    };
    if (this.state.groups.length === 0) this.state.groups = [...DEFAULT_STATE.groups];
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "变动长卷";
  }

  getIcon(): string {
    return "scroll-text";
  }

  async onOpen(): Promise<void> {
    // 先订阅再 renderView（super.onOpen）：避免「首屏取数完成 → 后端/事件刚好到达 → 还没订阅」漏刷新
    this.off = this.deps.events.on("file-changed", (event) => {
      if (event.path === "" || event.kind === "modify" || event.kind === "create" || event.kind === "delete") {
        this.scheduleLoad();
      }
    });
    await super.onOpen();
    this.registerDomEvent(this.contentEl, "scroll", () => this.scheduleActiveUpdate(), { passive: true });
    this.registerDomEvent(document, "keydown", (evt) => this.onWindowKeydown(evt));
    this.registerDomEvent(window, "resize", () => {
      if (!this.isMobile()) this.setTreeOpen(false);
    });
  }

  private isMobile(): boolean {
    return this.mobileMq.matches;
  }

  private onWindowKeydown(evt: KeyboardEvent): void {
    if (this.app.workspace.getActiveViewOfType(ContinuousScrollView) !== this) return;
    if (this.contentEl.getAttribute("data-wb-tree-open") === "true" && evt.key === "Escape") {
      evt.preventDefault();
      this.setTreeOpen(false, true);
      return;
    }
    const target = evt.target as HTMLElement | null;
    const editing = !!target && target.closest("input, textarea, select, [contenteditable='true']") !== null;
    // 搜索框里按 Esc：有内容先清空并重绘，没有内容再交回默认失焦
    if (evt.key === "Escape" && editing && target?.closest(".wb-cs__input") && this.query.trim()) {
      evt.preventDefault();
      this.query = "";
      this.visible = PAGE_SIZE;
      this.renderFromCache({ anchor: 0, focus: "search" });
      return;
    }
    if (editing) return;
    if (target?.closest(".menu")) return;
    if (evt.metaKey || evt.ctrlKey || evt.altKey) return;
    if (evt.key === "/") {
      evt.preventDefault();
      const input = this.contentEl.querySelector<HTMLInputElement>(".wb-cs__input");
      input?.focus();
      input?.select();
      return;
    }
    if (evt.key === "[") {
      evt.preventDefault();
      void this.shiftMonth(-1);
      return;
    }
    if (evt.key === "]") {
      evt.preventDefault();
      if (this.state.month < currentMonth()) void this.shiftMonth(1);
      return;
    }
    if (evt.key === "j" || evt.key === "k") {
      evt.preventDefault();
      this.moveActive(evt.key === "j" ? 1 : -1);
    }
  }

  /** 键盘 j / k：沿当前筛选后的流移到下一张 / 上一张卡片（必要时续加载）。 */
  private moveActive(delta: number): void {
    const list = this.filteredList;
    if (!list.length) return;
    const index = this.activePath ? list.findIndex((item) => item.path === this.activePath) : -1;
    const nextIndex = Math.max(0, Math.min(list.length - 1, index < 0 ? (delta > 0 ? 0 : list.length - 1) : index + delta));
    const change = list[nextIndex];
    if (change && change.path !== this.activePath) this.locate(change, true);
  }

  private setTreeOpen(open: boolean, restoreFocus = false): void {
    const value = open ? "true" : "false";
    this.contentEl.setAttr("data-wb-tree-open", value);
    const toggle = this.contentEl.querySelector<HTMLElement>(".wb-cs__tree-toggle");
    if (toggle) toggle.setAttr("aria-expanded", value);
    if (!open && restoreFocus) toggle?.focus({ preventScroll: true });
  }

  async onClose(): Promise<void> {
    this.off?.();
    this.off = null;
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    if (this.scrollRaf) window.cancelAnimationFrame(this.scrollRaf);
    this.contentInflight.clear();
    this.timer = null;
    this.searchTimer = null;
    this.scrollRaf = 0;
    await super.onClose();
  }

  private scheduleLoad(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.loadAndRender();
    }, 600);
  }

  private async persist(): Promise<void> {
    await this.deps.state.set("continuous-scroll", this.state);
  }

  protected renderView(): Promise<void> {
    return this.loadAndRender();
  }

  // ── 取数与重建 ───────────────────────────────────────────────

  private async loadAndRender(anchorOverride?: number): Promise<void> {
    const token = ++this.token;
    const anchor = anchorOverride ?? this.contentEl.scrollTop;
    const src = this.deps.host.changeSource;
    if (!src) {
      this.changes = [];
      this.errorText = "";
      this.renderFromCache({ token, anchor });
      return;
    }
    if (!this.hasRendered) this.renderLoading();
    this.busy(true);
    this.errorText = "";
    try {
      const raw = await src.getFileChanges({ month: this.state.month });
      if (token !== this.token) return;
      this.changes = this.sortChanges(aggregateFileChanges(raw));
    } catch (error) {
      this.changes = [];
      this.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy(false);
    }
    if (token !== this.token) return;
    this.renderFromCache({ token, anchor });
  }

  private sortChanges(list: FileChange[]): FileChange[] {
    const copy = [...list];
    copy.sort((a, b) =>
      this.state.order === "asc" ? a.timestamp.localeCompare(b.timestamp) : b.timestamp.localeCompare(a.timestamp),
    );
    return copy;
  }

  /** 基于已有 changes 重建 DOM（不重新向后端取数）：搜索/筛选/排序/密度/月份都由这里出。 */
  private renderFromCache(opts: { token?: number; anchor?: number; focus?: "search" | "filter" } = {}): void {
    const token = opts.token ?? ++this.token;
    this.token = token;
    const anchor = opts.anchor ?? this.contentEl.scrollTop;
    const root = this.contentEl;
    root.empty();
    root.addClass("wb-view");
    root.setAttr("data-wb-view", VIEW_TYPE);
    this.hasRendered = true;
    this.setTreeOpen(false);

    this.rowByPath = new Map();
    this.cardByPath = new Map();
    this.flowEl = null;
    this.flowFootEl = null;
    this.treeListEl = null;
    this.renderedCount = 0;
    this.activePath = null;
    this.filteredList = this.filtered();

    const finish = (): void => {
      window.requestAnimationFrame(() => {
        root.scrollTop = anchor;
        if (opts.focus === "search") {
          const input = root.querySelector<HTMLInputElement>(".wb-cs__input");
          if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          }
        } else if (opts.focus === "filter") {
          root.querySelector<HTMLElement>(".wb-cs__filter")?.focus();
        }
        this.syncActiveFromScroll();
      });
    };

    this.renderHead(root, this.filteredList);
    this.renderToolbar(root);
    this.renderActiveFilters(root);

    const emptySpec = this.emptySpec();
    if (emptySpec) {
      this.renderEmpty(root, emptySpec);
      finish();
      return;
    }

    const body = root.createDiv({ cls: "wb-view__body" });
    body.setAttr("data-wb-layout", "split");
    const tree = body.createDiv({ cls: "wb-cs__tree" });
    const flow = body.createDiv({ cls: "wb-cs__flow" });
    this.flowEl = flow;
    const backdrop = root.createDiv({ cls: "wb-cs__backdrop" });
    backdrop.setAttr("aria-hidden", "true");
    backdrop.addEventListener("click", () => this.setTreeOpen(false));

    this.visible = Math.min(Math.max(this.visible, PAGE_SIZE), this.filteredList.length);
    this.renderTree(tree, this.filteredList);
    this.renderFlow(flow, this.filteredList, token);
    finish();
  }

  private emptySpec(): EmptySpec | null {
    if (!this.deps.host.changeSource) {
      return {
        icon: "database",
        title: "变动后端还没就绪",
        desc: "先打开首页或日历视图，让快照索引完成初始化，再回到这里看长卷。",
        actions: [
          { label: "打开首页", icon: "house", onClick: () => this.openOther("vault-changelog-home") },
          { label: "打开日历视图", icon: "calendar-range", onClick: () => this.openOther("vault-changelog-calendar") },
        ],
      };
    }
    if (this.errorText) {
      return {
        icon: "triangle-alert",
        title: "读取变动失败",
        desc: this.errorText,
        actions: [{ label: "重试", icon: "refresh-cw", onClick: () => void this.loadAndRender() }],
      };
    }
    if (this.filteredList.length) return null;
    if (this.changes.length) {
      const actions: EmptyAction[] = [];
      if (this.query.trim()) {
        actions.push({
          label: "清空搜索",
          icon: "x",
          onClick: () => {
            this.query = "";
            this.visible = PAGE_SIZE;
            this.renderFromCache({ anchor: 0 });
          },
        });
      }
      if (this.dirFilter !== null) {
        actions.push({
          label: "取消目录筛选",
          icon: "folder-open",
          onClick: () => {
            this.dirFilter = null;
            this.visible = PAGE_SIZE;
            this.renderFromCache({ anchor: 0, focus: "filter" });
          },
        });
      }
      if (this.state.groups.length < 3) {
        actions.push({
          label: "显示全部类型",
          icon: "list-filter",
          onClick: () => {
            this.state = { ...this.state, groups: [...DEFAULT_STATE.groups] };
            this.visible = PAGE_SIZE;
            void this.persist();
            this.renderFromCache({ anchor: 0 });
          },
        });
      }
      const scopeBits: string[] = [];
      if (this.dirFilter !== null) scopeBits.push(`目录「${this.dirFilter || "根目录"}」`);
      if (this.query.trim()) scopeBits.push(`路径包含「${this.query.trim()}」`);
      return {
        icon: "search-x",
        title: "当前筛选下没有文件",
        desc: scopeBits.length
          ? `没有符合${scopeBits.join("、")}的文件。放宽范围或换个关键词试试。`
          : "把变更类型放宽一些就能看到文件。",
        actions,
      };
    }
    if (this.state.month === currentMonth()) {
      return {
        icon: "inbox",
        title: "本月还没有变动",
        desc: "去写点什么，或者切到上个月看看。",
        actions: [{ label: "看上个月", icon: "chevron-left", onClick: () => void this.shiftMonth(-1) }],
      };
    }
    return {
      icon: "calendar",
      title: `${this.state.month} 没有变动记录`,
      desc: "这个月的快照里没有可展示的文件改动。",
      actions: [{ label: "回到本月", icon: "corner-up-left", onClick: () => void this.shiftMonthTo(currentMonth()) }],
    };
  }

  private openOther(viewType: string): void {
    void this.app.workspace.getLeaf(false).setViewState({ type: viewType });
  }

  // ── 首次打开加载骨架（别让首屏空白像 demo） ─────────────────

  private renderLoading(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("wb-view");
    root.setAttr("data-wb-view", VIEW_TYPE);
    this.hasRendered = true;
    this.setTreeOpen(false);
    mountHeadCard(root, {
      title: "仓库变动 · 变动长卷",
      subtitle: `${this.state.month} · 正在读取变动快照…`,
      collapsed: this.headCollapse.get(),
      onToggleCollapsed: (c) => this.headCollapse.set(c),
      stats: [
        { label: "文件", value: "…" },
        { label: "新增行", value: "…", tone: "add" },
        { label: "删除行", value: "…", tone: "del" },
      ],
      withActions: (actions) => {
        const refresh = this.iconButton(actions, "refresh-cw", "刷新");
        refresh.disabled = true;
      },
    });
    const body = root.createDiv({ cls: "wb-cs__loading" });
    for (let i = 0; i < 3; i++) {
      const card = body.createDiv({ cls: "wb-cs__skeleton" });
      card.createDiv({ cls: "wb-cs__skeleton-title" });
      card.createDiv({ cls: "wb-cs__skeleton-line" });
      card.createDiv({ cls: "wb-cs__skeleton-line wb-cs__skeleton-line--short" });
    }
  }

  // ── 头部卡与工具行 ───────────────────────────────────────────

  private renderHead(root: HTMLElement, changes: FileChange[]): void {
    const added = changes.reduce((sum, item) => sum + item.addedLines, 0);
    const removed = changes.reduce((sum, item) => sum + item.removedLines, 0);
    const hasSource = !!this.deps.host.changeSource;
    const head = mountHeadCard(root, {
      title: "仓库变动 · 变动长卷",
      subtitle: `${this.state.month} · 只读快照${hasSource ? ` · 原始 ${fmtCount(this.changes.length)} 条` : ""}`,
      collapsed: this.headCollapse.get(),
      onToggleCollapsed: (c) => this.headCollapse.set(c),
      stats: [
        { label: "文件", value: fmtCount(changes.length) },
        { label: "新增行", value: `+${fmtCount(added)}`, tone: "add" },
        { label: "删除行", value: `−${fmtCount(removed)}`, tone: "del" },
      ],
      withActions: (actions) => {
        const refresh = this.iconButton(actions, "refresh-cw", "刷新");
        refresh.addEventListener("click", () => void this.loadAndRender());
      },
    });
    head.root.setAttr("data-wb-hcard", "continuous-scroll");
  }

  private iconButton(parent: HTMLElement, icon: string, label: string): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: "wb-cs__icon-btn",
      attr: { type: "button", "aria-label": label, title: label },
    });
    setIcon(btn, icon);
    return btn;
  }

  private renderToolbar(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "wb-cs__toolbar" });

    // 移动端目录抽屉入口：桌面隐藏，窄屏出现
    const treeToggle = this.iconButton(bar, "panel-left", "打开目录");
    treeToggle.addClass("wb-cs__tree-toggle");
    treeToggle.setAttr("aria-expanded", this.contentEl.getAttribute("data-wb-tree-open") === "true" ? "true" : "false");
    treeToggle.addEventListener("click", () => {
      this.setTreeOpen(this.contentEl.getAttribute("data-wb-tree-open") !== "true");
    });

    // 月份步进：与头部箭头的操作等价，放在内容上方方便连续翻月
    const monthBox = bar.createDiv({ cls: "wb-cs__month" });
    const prev = this.iconButton(monthBox, "chevron-left", "上个月（[）");
    prev.addEventListener("click", () => void this.shiftMonth(-1));
    monthBox.createSpan({ cls: "wb-cs__month-value", text: this.state.month });
    const next = this.iconButton(monthBox, "chevron-right", "下个月（]）");
    if (this.state.month >= currentMonth()) {
      next.disabled = true;
      next.setAttr("aria-disabled", "true");
      next.setAttr("title", "已经是本月");
    }
    next.addEventListener("click", () => {
      if (this.state.month < currentMonth()) void this.shiftMonth(1);
    });

    const search = bar.createDiv({ cls: "wb-cs__search" });
    const icon = search.createSpan({ cls: "wb-cs__search-icon" });
    setIcon(icon, "search");
    const input = search.createEl("input", {
      cls: "wb-cs__input",
      attr: { type: "text", placeholder: "搜文件名或路径…", "aria-label": "搜索变动文件（快捷键 /）", title: "搜索（快捷键 /）" },
    });
    input.value = this.query;
    input.addEventListener("input", () => {
      this.query = input.value;
      if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => {
        this.searchTimer = null;
        this.visible = PAGE_SIZE;
        this.renderFromCache({ anchor: this.contentEl.scrollTop, focus: "search" });
      }, 180);
    });

    const filter = this.iconButton(bar, "sliders-horizontal", "筛选与排序");
    filter.addClass("wb-cs__filter");
    filter.setAttr("aria-haspopup", "menu");
    if (this.filtersActive()) filter.setAttr("data-active", "true");
    filter.addEventListener("click", (e) => {
      e.stopPropagation();
      openMoreMenu(this.buildFilterMenu(), { evt: e, anchorEl: filter });
    });

    const digest = this.iconButton(bar, "notebook", "生成本月变动月报");
    digest.addClass("wb-cs__digest");
    digest.addEventListener("click", () => void this.writeMonthlyDigest());
  }

  /** 把当前筛选下的本月变动收成一篇可留存的月报（不夸大成新数据：只用已加载的 FileChange 汇总） */
  private async writeMonthlyDigest(): Promise<void> {
    const list = this.filteredList;
    if (list.length === 0) {
      new Notice("当前筛选下没有变动可汇总");
      return;
    }
    const month = this.state.month;
    const folder = "变动月报";
    const path = `${folder}/${month}.md`;
    const added = list.reduce((sum, item) => sum + item.addedLines, 0);
    const removed = list.reduce((sum, item) => sum + item.removedLines, 0);
    const tag = (s: ChangeStatus): string => (s === "added" ? "新增" : s === "deleted" ? "删除" : "修改");
    const md = `# 变动月报 · ${month}\n\n共 ${list.length} 个文件 · +${added} / -${removed} 行\n\n`
      + list.map((item) => `- [${tag(item.status)}] ${item.path}（+${item.addedLines} / -${item.removedLines}）`).join("\n")
      + "\n";
    try {
      if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder).catch(() => {});
      const exist = this.app.vault.getAbstractFileByPath(path);
      let file = exist;
      if (exist && "extension" in exist) await this.app.vault.modify(exist as any, md);
      else file = await this.app.vault.create(path, md);
      await this.app.workspace.getLeaf(false).openFile(file as any);
      new Notice(`已生成 ${month} 变动月报（${list.length} 个文件）`);
    } catch (e) {
      new Notice(`生成月报失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private filtersActive(): boolean {
    return (
      this.state.groups.length !== DEFAULT_STATE.groups.length ||
      this.state.order !== DEFAULT_STATE.order ||
      this.state.panelMode !== DEFAULT_STATE.panelMode ||
      this.query.trim().length > 0 ||
      this.dirFilter !== null
    );
  }

  private buildFilterMenu(): MoreMenuItem[] {
    const items: MoreMenuItem[] = [];
    (["added", "modified", "deleted"] as const).forEach((group) => {
      items.push({
        label: `${GROUP_LABEL[group]}文件`,
        icon: group === "added" ? "plus" : group === "deleted" ? "trash" : "pencil",
        group: "kind",
        checked: this.state.groups.includes(group),
        onClick: () => this.toggleGroup(group),
      });
    });
    items.push(
      {
        label: "时间：新 → 旧",
        icon: "arrow-down-wide-narrow",
        group: "order",
        checked: this.state.order === "desc",
        onClick: () => this.setOrder("desc"),
      },
      {
        label: "时间：旧 → 新",
        icon: "arrow-up-narrow-wide",
        group: "order",
        checked: this.state.order === "asc",
        onClick: () => this.setOrder("asc"),
      },
    );
    (["collapsed", "compact", "expanded"] as const).forEach((mode) => {
      items.push({
        label: MODE_LABEL[mode],
        icon: MODE_ICON[mode],
        group: "mode",
        checked: this.state.panelMode === mode,
        onClick: () => this.setMode(mode),
      });
    });
    if (this.state.month !== currentMonth()) {
      items.push({
        label: `回到本月（${currentMonth()}）`,
        icon: "calendar-clock",
        group: "month",
        onClick: () => void this.shiftMonthTo(currentMonth()),
      });
    }
    if (this.filtersActive()) {
      items.push({
        label: "重置筛选与排序",
        icon: "rotate-ccw",
        group: "reset",
        onClick: () => this.resetAllFilters(),
      });
    }
    return items;
  }

  private resetAllFilters(): void {
    this.query = "";
    this.dirFilter = null;
    this.state = {
      ...this.state,
      groups: [...DEFAULT_STATE.groups],
      order: DEFAULT_STATE.order,
      panelMode: DEFAULT_STATE.panelMode,
    };
    this.visible = PAGE_SIZE;
    void this.persist();
    this.renderFromCache({ anchor: 0, focus: "filter" });
  }

  /** 当前生效的筛选条件胶囊，一键可移除；移动端横向滚动不撑高页面。 */
  private renderActiveFilters(root: HTMLElement): void {
    if (!this.filtersActive()) return;
    const chips: Array<{ label: string; clear: () => void }> = [];
    const keyword = this.query.trim();
    if (this.dirFilter !== null) {
      chips.push({
        label: `目录：${this.dirFilter || "根目录"}`,
        clear: () => {
          this.dirFilter = null;
          this.visible = PAGE_SIZE;
          this.renderFromCache({ anchor: 0, focus: "filter" });
        },
      });
    }
    if (keyword) {
      chips.push({
        label: `关键词「${keyword}」`,
        clear: () => {
          this.query = "";
          this.visible = PAGE_SIZE;
          this.renderFromCache({ anchor: 0, focus: "search" });
        },
      });
    }
    if (this.state.groups.length < DEFAULT_STATE.groups.length) {
      const labels = this.state.groups.map((g) => GROUP_LABEL[g]).join("、");
      chips.push({
        label: `只显示：${labels}`,
        clear: () => {
          this.state = { ...this.state, groups: [...DEFAULT_STATE.groups] };
          this.visible = PAGE_SIZE;
          void this.persist();
          this.renderFromCache({ anchor: 0, focus: "filter" });
        },
      });
    }
    if (this.state.order !== DEFAULT_STATE.order) {
      chips.push({ label: "时间：旧 → 新", clear: () => this.setOrder("desc") });
    }
    if (this.state.panelMode !== DEFAULT_STATE.panelMode) {
      const label =
        this.state.panelMode === "collapsed"
          ? "正文密度：摘要"
          : this.state.panelMode === "expanded"
            ? "正文密度：展开"
            : "正文密度：精简";
      chips.push({ label, clear: () => this.setMode("compact") });
    }
    if (!chips.length) return;
    const bar = root.createDiv({ cls: "wb-cs__filter-bar" });
    bar.createSpan({ cls: "wb-cs__filter-bar-label", text: "当前筛选" });
    for (const chip of chips) {
      const btn = bar.createEl("button", {
        cls: "wb-cs__filter-chip",
        attr: { type: "button", title: "点击移除这条筛选" },
      });
      btn.createSpan({ cls: "wb-cs__filter-chip-text", text: chip.label });
      const x = btn.createSpan({ cls: "wb-cs__filter-chip-x" });
      setIcon(x, "x");
      btn.addEventListener("click", () => chip.clear());
    }
    const clear = bar.createEl("button", {
      cls: "wb-cs__filter-clear",
      attr: { type: "button" },
      text: "清空筛选",
    });
    clear.addEventListener("click", () => this.resetAllFilters());
  }

  private toggleGroup(group: GroupKey): void {
    const on = this.state.groups.includes(group);
    if (on && this.state.groups.length === 1) {
      new Notice("至少保留一类变更文件，列表才不会空。");
      return;
    }
    const groups = on ? this.state.groups.filter((g) => g !== group) : [...this.state.groups, group];
    this.state = { ...this.state, groups };
    this.visible = PAGE_SIZE;
    void this.persist();
    this.renderFromCache({ anchor: 0, focus: "filter" });
  }

  private setOrder(order: Order): void {
    this.state = { ...this.state, order };
    this.changes = this.sortChanges(this.changes);
    void this.persist();
    this.renderFromCache({ focus: "filter" });
  }

  private setMode(mode: PanelMode): void {
    this.state = { ...this.state, panelMode: mode };
    void this.persist();
    this.renderFromCache({ focus: "filter" });
  }

  private async shiftMonth(delta: number): Promise<void> {
    await this.shiftMonthTo(shiftMonth(this.state.month, delta));
  }

  private async shiftMonthTo(month: string): Promise<void> {
    if (month > currentMonth()) return;
    this.state = { ...this.state, month };
    this.visible = PAGE_SIZE;
    await this.persist();
    await this.loadAndRender(0);
  }

  private filtered(): FileChange[] {
    const q = this.query.trim().toLowerCase();
    return this.changes.filter((change) => {
      const group = groupOf(change.status);
      if (group === null || !this.state.groups.includes(group)) return false;
      if (this.dirFilter !== null && (dirnameOf(change.path) || "根目录") !== this.dirFilter) return false;
      if (!q) return true;
      return change.path.toLowerCase().includes(q);
    });
  }

  // ── 左目录 ───────────────────────────────────────────────────

  private renderTree(root: HTMLElement, changes: FileChange[]): void {
    const treeHead = root.createDiv({ cls: "wb-cs__tree-head" });
    const treeHeadMain = treeHead.createDiv({ cls: "wb-cs__tree-head-main" });
    treeHeadMain.createSpan({ cls: "wb-cs__tree-title", text: "目录" });
    treeHeadMain.createSpan({ cls: "wb-cs__meta", text: `${changes.length} 个文件` });
    const closeTree = this.iconButton(treeHead, "x", "关闭目录");
    closeTree.addClass("wb-cs__tree-close");
    closeTree.addEventListener("click", () => this.setTreeOpen(false, true));

    const list = root.createDiv({ cls: "wb-cs__tree-list" });
    this.treeListEl = list;

    const groups = new Map<string, FileChange[]>();
    for (const change of changes) {
      const dir = dirnameOf(change.path) || "根目录";
      const items = groups.get(dir) ?? [];
      items.push(change);
      groups.set(dir, items);
    }

    const dirs = [...groups.keys()].sort((a, b) => a.localeCompare(b, "zh"));
    const searching = this.query.trim().length > 0 || this.dirFilter !== null;
    for (const dir of dirs) {
      const files = groups.get(dir) ?? [];
      const collapsed = !searching && this.collapsedDirs.has(dir);
      const onlyActive = this.dirFilter === dir;
      const folderWrap = list.createDiv({ cls: "wb-cs__dir-wrap" });
      const folderRow = folderWrap.createDiv({ cls: "wb-cs__dir-row" });
      const folder = folderRow.createEl("button", {
        cls: "wb-cs__dir",
        attr: {
          type: "button",
          "aria-expanded": collapsed ? "false" : "true",
          title: collapsed ? "展开此目录" : "折叠此目录",
        },
      });
      const chev = folder.createSpan({ cls: "wb-cs__dir-chev" });
      setIcon(chev, collapsed ? "chevron-right" : "chevron-down");
      folder.createSpan({ cls: "wb-cs__dir-name", text: dir, attr: { title: dir } });
      folder.createSpan({ cls: "wb-cs__meta", text: String(files.length) });
      const only = folderRow.createEl("button", {
        cls: "wb-cs__dir-only",
        attr: {
          type: "button",
          "aria-label": onlyActive ? `取消只看目录 ${dir}` : `只看目录 ${dir}`,
          "aria-pressed": onlyActive ? "true" : "false",
          title: onlyActive ? "取消只看此目录" : "只看此目录",
        },
      });
      if (onlyActive) only.setAttr("data-active", "true");
      setIcon(only, "filter");
      only.addEventListener("click", () => {
        const next = this.dirFilter === dir ? null : dir;
        this.dirFilter = next;
        if (next !== null) this.query = "";
        this.visible = PAGE_SIZE;
        this.renderFromCache({ anchor: 0, focus: "filter" });
      });
      const filesBox = folderWrap.createDiv({ cls: "wb-cs__dir-files" });
      if (collapsed) filesBox.setAttr("data-collapsed", "true");
      folder.addEventListener("click", () => {
        const nextCollapsed = !this.collapsedDirs.has(dir);
        if (nextCollapsed) this.collapsedDirs.add(dir);
        else this.collapsedDirs.delete(dir);
        folder.setAttr("aria-expanded", nextCollapsed ? "false" : "true");
        folder.setAttr("title", nextCollapsed ? "展开此目录" : "折叠此目录");
        filesBox.setAttr("data-collapsed", nextCollapsed ? "true" : "false");
        setIcon(chev, nextCollapsed ? "chevron-right" : "chevron-down");
      });
      for (const file of files) {
        const row = filesBox.createEl("button", {
          cls: "wb-cs__file-row",
          attr: { type: "button", "data-path": file.path, title: file.path },
        });
        row.setAttr("data-status", file.status);
        const dot = row.createSpan({ cls: "wb-cs__file-row-dot" });
        dot.setAttr("data-status", groupOf(file.status) ?? "modified");
        row.createSpan({ cls: "wb-cs__file-row-main", text: fileTitle(file.path) });
        row.createSpan({ cls: "wb-cs__file-row-meta", text: `+${file.addedLines} −${file.removedLines}` });
        this.rowByPath.set(file.path, row);
        row.addEventListener("click", () => this.locate(file));
      }
    }
  }

  private locate(change: FileChange, instant = false): void {
    let card = this.cardByPath.get(change.path);
    const row = this.rowByPath.get(change.path);
    if (!card) {
      const index = this.filteredList.findIndex((item) => item.path === change.path);
      if (index < 0) return;
      row?.setAttr("data-pending", "true");
      const from = this.renderedCount;
      this.visible = Math.min(Math.max(this.visible, index + 1), this.filteredList.length);
      this.appendCards(this.filteredList, from, this.visible);
      this.renderFlowFoot(this.filteredList);
      void this.hydrateContent(this.filteredList.slice(from, this.visible), this.token);
      card = this.cardByPath.get(change.path);
      row?.removeAttribute("data-pending");
    }
    this.setActiveRow(change.path, true);
    if (this.isMobile()) this.setTreeOpen(false);
    card?.scrollIntoView({ behavior: instant ? "auto" : "smooth", block: "start" });
  }

  // ── 右文件流 ─────────────────────────────────────────────────

  private renderFlow(flow: HTMLElement, changes: FileChange[], token: number): void {
    const end = Math.min(this.visible, changes.length);
    this.appendCards(changes, 0, end);
    this.flowFootEl = flow.createDiv({ cls: "wb-cs__flow-foot" });
    this.renderFlowFoot(changes);
    void this.hydrateContent(changes.slice(0, end), token);
  }

  private appendCards(changes: FileChange[], from: number, to: number): void {
    const flow = this.flowEl;
    if (!flow) return;
    for (let i = from; i < to; i++) {
      const change = changes[i];
      if (!change) continue;
      const card = this.makeCard(change);
      this.cardByPath.set(change.path, card);
      if (this.flowFootEl) flow.insertBefore(card, this.flowFootEl);
      else flow.appendChild(card);
    }
    this.renderedCount = Math.max(this.renderedCount, to);
  }

  private makeCard(change: FileChange): HTMLElement {
    const section = createDiv({ cls: "wb-cs__file" });
    section.setAttr("data-status", change.status);
    section.setAttr("data-path", change.path);

    const head = section.createDiv({ cls: "wb-cs__file-head" });
    const main = head.createDiv({ cls: "wb-cs__file-head-main" });
    main.createDiv({ cls: "wb-cs__file-title", text: fileTitle(change.path) });
    const dir = dirnameOf(change.path);
    if (dir) main.createDiv({ cls: "wb-cs__file-dir", text: dir, attr: { title: change.path } });

    const meta = main.createDiv({ cls: "wb-cs__file-meta" });
    meta.createSpan({ cls: "wb-cs__meta", text: fmtTime(change.timestamp) });
    const group = groupOf(change.status);
    const status = meta.createSpan({ cls: "wb-cs__file-status", text: GROUP_LABEL[group ?? "modified"] });
    status.setAttr("data-status", group ?? "modified");
    meta.createSpan({ cls: "wb-cs__meta", text: `+${fmtCount(change.addedLines)} / −${fmtCount(change.removedLines)}` });
    if (change.netWords !== undefined) {
      meta.createSpan({
        cls: "wb-cs__meta",
        text: `字数 ${change.netWords > 0 ? "+" : ""}${fmtCount(change.netWords)}`,
      });
    }

    const actions = head.createDiv({ cls: "wb-cs__file-actions" });
    const open = actions.createEl("button", {
      cls: "wb-cs__link-btn",
      attr: { type: "button", "aria-label": `打开文件 ${fileTitle(change.path)}`, title: "打开文件" },
    });
    setIcon(open, "arrow-up-right");
    open.createSpan({ text: "打开" });
    if (change.status === "deleted") {
      open.disabled = true;
      open.setAttr("title", "文件已删除，无法打开");
    } else {
      open.addEventListener("click", () => void this.app.workspace.openLinkText(change.path, "", true));
    }
    const more = actions.createEl("button", {
      cls: "wb-cs__icon-btn wb-cs__card-more",
      attr: { type: "button", "aria-label": `更多操作 ${fileTitle(change.path)}`, title: "更多操作" },
    });
    setIcon(more, "more-horizontal");
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      openMoreMenu(this.buildCardMenu(change), { evt: e, anchorEl: more });
    });

    const body = section.createDiv({ cls: "wb-cs__body" });
    body.setAttr("data-cs-body", "true");
    if (this.state.panelMode === "collapsed" && !this.detailOpen.has(this.contentKey(change))) {
      this.paintCollapsedPrompt(change, body);
    } else {
      body.createDiv({ cls: "wb-cs__load", text: "正文加载中…" });
    }
    return section;
  }

  private buildCardMenu(change: FileChange): MoreMenuItem[] {
    const items: MoreMenuItem[] = [
      {
        label: "打开历史版本",
        icon: "history",
        onClick: () => this.openHistory(change),
      },
      {
        label: "复制双链",
        icon: "link",
        onClick: () => {
          const target = change.path.replace(/\.md$/i, "");
          this.copyText(`[[${target}]]`, "已复制双链");
        },
      },
      {
        label: "复制文件路径",
        icon: "copy",
        onClick: () => this.copyText(change.path, "已复制文件路径"),
      },
      {
        label: "复制改动摘要",
        icon: "clipboard-list",
        onClick: () => {
          const words =
            change.netWords === undefined
              ? ""
              : ` · 字数 ${change.netWords > 0 ? "+" : ""}${fmtCount(change.netWords)}`;
          this.copyText(
            `${fileTitle(change.path)}\n${change.path}\n改动：+${fmtCount(change.addedLines)} / −${fmtCount(change.removedLines)}${words}`,
            "已复制改动摘要",
          );
        },
      },
    ];
    const dir = dirnameOf(change.path);
    if (dir) {
      items.push({
        label: "只看此目录",
        icon: "folder-open",
        group: "scope",
        onClick: () => {
          this.query = "";
          this.dirFilter = dir;
          this.visible = PAGE_SIZE;
          this.renderFromCache({ anchor: 0, focus: "filter" });
        },
      });
    }
    return items;
  }

  private openHistory(change: FileChange): void {
    const src = this.deps.host.changeSource;
    const store = (this.deps.host as unknown as { store?: unknown }).store;
    if (!src || !store) {
      new Notice("历史版本暂不可用：快照存储还没就绪。");
      return;
    }
    void import("./ports/01/ui/file-history-modal.ts")
      .then(({ FileHistoryModal }) => {
        new FileHistoryModal(this.app as never, src, change.path, store as never, change.ref).open();
      })
      .catch((error: unknown) => {
        new Notice(`打开历史版本失败：${error instanceof Error ? error.message : String(error)}`);
      });
  }

  private copyText(text: string, okMessage: string): void {
    const clipboard = navigator.clipboard;
    if (!clipboard?.writeText) {
      new Notice("复制失败：当前环境不支持剪贴板。");
      return;
    }
    void clipboard
      .writeText(text)
      .then(() => new Notice(okMessage))
      .catch(() => new Notice("复制失败：剪贴板不可用。"));
  }

  private renderFlowFoot(changes: FileChange[]): void {
    const foot = this.flowFootEl;
    if (!foot) return;
    foot.empty();
    const remain = changes.length - this.renderedCount;
    if (remain > 0) {
      const more = foot.createEl("button", {
        cls: "wb-cs__more",
        attr: { type: "button" },
        text: `继续加载 · 还剩 ${remain} 个文件`,
      });
      more.addEventListener("click", () => this.loadMore());
    }
    const top = foot.createEl("button", { cls: "wb-cs__link-btn", attr: { type: "button" } });
    setIcon(top, "arrow-up");
    top.createSpan({ text: "回到顶部" });
    top.addEventListener("click", () => this.contentEl.scrollTo({ top: 0, behavior: "smooth" }));
    const home = foot.createEl("button", { cls: "wb-cs__link-btn", attr: { type: "button" } });
    setIcon(home, "house");
    home.createSpan({ text: "回首页" });
    home.addEventListener("click", () => this.openOther("vault-changelog-home"));
  }

  private loadMore(): void {
    if (this.visible >= this.filteredList.length) return;
    const from = this.renderedCount;
    const to = Math.min(this.visible + PAGE_SIZE, this.filteredList.length);
    this.visible = to;
    this.appendCards(this.filteredList, from, to);
    this.renderFlowFoot(this.filteredList);
    void this.hydrateContent(this.filteredList.slice(from, to), this.token);
  }

  // ── 目录高亮与滚动联动 ───────────────────────────────────────

  private scheduleActiveUpdate(): void {
    if (this.scrollRaf) return;
    this.scrollRaf = window.requestAnimationFrame(() => {
      this.scrollRaf = 0;
      this.syncActiveFromScroll();
    });
  }

  private syncActiveFromScroll(): void {
    if (!this.cardByPath.size) return;
    const rootTop = this.contentEl.getBoundingClientRect().top;
    const threshold = rootTop + 120;
    let active: string | null = null;
    for (const [path, card] of this.cardByPath) {
      const rect = card.getBoundingClientRect();
      if (rect.top <= threshold) active = path;
      else break;
    }
    if (!active) active = this.cardByPath.keys().next().value ?? null;
    if (active && (active !== this.activePath || !this.rowByPath.get(active)?.hasAttribute("data-active"))) {
      this.setActiveRow(active, true);
    }
  }

  private setActiveRow(path: string, ensureVisible: boolean): void {
    const prev = this.activePath ? this.rowByPath.get(this.activePath) : null;
    if (prev && prev !== this.rowByPath.get(path)) prev.removeAttribute("data-active");
    this.activePath = path;
    const row = this.rowByPath.get(path);
    if (!row) return;
    row.setAttribute("data-active", "true");
    if (ensureVisible && this.treeListEl) {
      const list = this.treeListEl;
      const r = row.getBoundingClientRect();
      const lr = list.getBoundingClientRect();
      if (r.top < lr.top) list.scrollTop -= lr.top - r.top + 8;
      else if (r.bottom > lr.bottom) list.scrollTop += r.bottom - lr.bottom + 8;
    }
  }

  // ── 正文取数与渲染 ───────────────────────────────────────────

  private contentKey(change: FileChange): string {
    return `${change.path}@${change.ref}`;
  }

  private async hydrateContent(items: FileChange[], token: number): Promise<void> {
    const queue = items.filter(
      (item) => this.state.panelMode !== "collapsed" || this.detailOpen.has(this.contentKey(item)),
    );
    let cursor = 0;
    const run = async (): Promise<void> => {
      while (cursor < queue.length) {
        const item = queue[cursor++];
        if (!item) return;
        if (token !== this.token) return;
        await this.hydrateOne(item, token);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONTENT_WORKERS, queue.length) }, () => run()));
  }

  private async hydrateOne(change: FileChange, token: number): Promise<void> {
    const key = this.contentKey(change);
    const cached = this.contents.get(key);
    if (cached?.status === "ready") {
      // LRU：命中后挪到队尾
      this.contents.delete(key);
      this.contents.set(key, cached);
      this.paintContent(change, cached);
      return;
    }
    // 同一版本已有在途取数：复用 Promise，不重复请求；旧 DOM 销毁不缓存 loading。
    let pending = this.contentInflight.get(key);
    if (!pending) {
      pending = this.computeContent(change).catch((error): ContentState => ({
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      }));
      this.contentInflight.set(key, pending);
      const settled = pending.finally(() => {
        if (this.contentInflight.get(key) === pending) this.contentInflight.delete(key);
      });
      void settled.then((state) => {
        this.contents.delete(key);
        this.contents.set(key, state);
        while (this.contents.size > MAX_CACHE) {
          const oldest = this.contents.keys().next().value;
          if (oldest === undefined) break;
          this.contents.delete(oldest);
        }
      });
    }
    this.paintContent(change, { status: "loading" });
    const state = await pending;
    if (token !== this.token) return;
    this.paintContent(change, state);
  }

  private async computeContent(change: FileChange): Promise<ContentState> {
    const src = this.deps.host.changeSource;
    if (!src) return { status: "error", error: "变动后端未就绪" };

    const history = await src.getFileHistory(change.path);
    const versions = history.versions ?? [];
    let index = versions.findIndex((version) => version.ref === change.ref);
    if (index < 0) index = 0;
    const current = versions[index];
    const previous = versions[index + 1];
    const read = async (version: FileVersion | undefined): Promise<string> => {
      if (!version || version.hasContent === false) return "";
      try {
        return await src.getFileContent(version.ref, change.path);
      } catch {
        return "";
      }
    };
    // 快照索引可能还没有该文件的基线（新库 / 基线被清过 / 文件是今天才入库）。
    // 没有历史版本时直接读当前正文，保证「不用打开文件也能看到内容」，而不是只剩统计。
    const readLive = async (): Promise<string> => {
      if (change.status === "deleted") return "";
      try {
        return await this.app.vault.adapter.read(change.path);
      } catch {
        return "";
      }
    };

    let oldText = "";
    let newText = "";
    let note = "";
    if (change.status === "added") {
      newText = (await read(current)) || (await readLive());
      if (!newText) note = "取不到正文：快照已回收，当前文件也不可读。";
    } else if (change.status === "deleted") {
      oldText = await read(current);
      if (!oldText) note = "删除前的正文快照已被回收，只保留统计。";
    } else {
      oldText = await read(previous);
      newText = (await read(current)) || (await readLive());
      if (!newText) note = "该版本的正文快照已被回收，只保留统计。";
      else if (!oldText) note = "没有上一版本可对比，以下按当前全文展示。";
    }

    const hunks = diffLinesStructured(oldText, newText);
    if (!oldText && !newText) {
      return { status: "ready", hunks: [], note: note || "取不到正文内容。" };
    }
    return { status: "ready", hunks, note };
  }

  private paintCollapsedPrompt(change: FileChange, body: HTMLElement): void {
    body.empty();
    const key = this.contentKey(change);
    const prompt = body.createDiv({ cls: "wb-cs__prompt" });
    prompt.createSpan({
      cls: "wb-cs__prompt-text",
      text: `+${fmtCount(change.addedLines)} / −${fmtCount(change.removedLines)} 行改动 · 摘要模式不预载正文`,
    });
    const btn = prompt.createEl("button", { cls: "wb-cs__action-btn", attr: { type: "button" } });
    setIcon(btn, "chevron-down");
    btn.createSpan({ text: "展开正文" });
    btn.addEventListener("click", () => {
      this.detailOpen.add(key);
      void this.hydrateOne(change, this.token);
    });
  }

  private paintContent(change: FileChange, state: ContentState): void {
    const card = this.cardByPath.get(change.path);
    const body = card?.querySelector<HTMLElement>("[data-cs-body]");
    if (!body) return;
    const key = this.contentKey(change);

    if (this.state.panelMode === "collapsed" && !this.detailOpen.has(key)) {
      this.paintCollapsedPrompt(change, body);
      return;
    }
    body.empty();

    if (state.status === "loading") {
      body.createDiv({ cls: "wb-cs__load", text: "正文加载中…" });
      return;
    }
    if (state.status === "error") {
      body.createDiv({ cls: "wb-cs__load", text: `正文读取失败：${state.error ?? "未知原因"}` });
      return;
    }
    if (state.note) body.createDiv({ cls: "wb-cs__note", text: state.note });
    if (!state.hunks?.length) {
      body.createDiv({ cls: "wb-cs__note", text: "这段时间没有可显示的行级改动。" });
      return;
    }

    const full = this.fullDiff.has(key);
    const showAllContext = full || this.contextOpen.has(key);
    const limit = full ? Number.POSITIVE_INFINITY : DIFF_LIMIT[this.state.panelMode];
    const diff = body.createDiv({ cls: "wb-cs__diff" });
    const truncated = this.renderHunks(diff, state.hunks, showAllContext, limit, () => {
      this.contextOpen.add(key);
      this.paintContent(change, state);
    });

    if (truncated) {
      const more = body.createEl("button", { cls: "wb-cs__diff-more", attr: { type: "button" } });
      setIcon(more, "chevrons-down");
      more.createSpan({ text: "展开本文件全部改动" });
      more.addEventListener("click", () => {
        this.fullDiff.add(key);
        this.paintContent(change, state);
      });
    } else if (full || this.contextOpen.has(key)) {
      const less = body.createEl("button", { cls: "wb-cs__diff-more", attr: { type: "button" } });
      setIcon(less, "chevrons-up");
      less.createSpan({ text: full ? "收起改动" : "收起未改动上下文" });
      less.addEventListener("click", () => {
        this.fullDiff.delete(key);
        this.contextOpen.delete(key);
        this.paintContent(change, state);
      });
    }
  }

  /** 画 diff 行；返回 true 表示被 maxLines 截断。 */
  private renderHunks(
    root: HTMLElement,
    hunks: DiffHunk[],
    expanded: boolean,
    maxLines: number,
    onExpandContext?: () => void,
  ): boolean {
    type Piece = { type: "equal"; lines: string[] } | { type: "change"; oldLines: string[]; newLines: string[] };
    const pieces: Piece[] = [];
    for (const hunk of hunks) {
      if (hunk.type === "equal") {
        const last = pieces[pieces.length - 1];
        if (last?.type === "equal") last.lines.push(hunk.new ?? "");
        else pieces.push({ type: "equal", lines: [hunk.new ?? ""] });
      } else {
        const oldLines = hunk.old ? hunk.old.split("\n") : [];
        const newLines = hunk.new ? hunk.new.split("\n") : [];
        pieces.push({ type: "change", oldLines, newLines });
      }
    }

    let oldNo = 1;
    let newNo = 1;
    let drawn = 0;
    const full = (): boolean => drawn >= maxLines;
    for (const piece of pieces) {
      if (piece.type === "equal") {
        const lines = piece.lines;
        if (!expanded && lines.length > 6) {
          for (let i = 0; i < 2; i++) {
            this.diffRow(root, "ctx", newNo, lines[i] ?? "");
            newNo++;
            oldNo++;
            drawn++;
            if (full()) return true;
          }
          const skipped = lines.length - 4;
          if (onExpandContext) {
            const expand = root.createEl("button", {
              cls: "wb-cs__diff-row wb-cs__diff-skip-btn",
              attr: { type: "button", title: "展开这段未改动的上下文" },
            });
            expand.setAttr("data-diff", "skip");
            expand.createSpan({ cls: "wb-cs__diff-skip", text: `⋯ 隐藏 ${skipped} 行未改动 · 点击展开 ⋯` });
            expand.addEventListener("click", onExpandContext);
          } else {
            const collapsed = root.createDiv({ cls: "wb-cs__diff-row" });
            collapsed.setAttr("data-diff", "skip");
            collapsed.createSpan({ cls: "wb-cs__diff-skip", text: `⋯ 隐藏 ${skipped} 行未改动 ⋯` });
          }
          newNo += skipped;
          oldNo += skipped;
          drawn++;
          if (full()) return true;
          for (let i = lines.length - 2; i < lines.length; i++) {
            this.diffRow(root, "ctx", newNo, lines[i] ?? "");
            newNo++;
            oldNo++;
            drawn++;
            if (full()) return true;
          }
        } else {
          for (const line of lines) {
            this.diffRow(root, "ctx", newNo, line);
            newNo++;
            oldNo++;
            drawn++;
            if (full()) return true;
          }
        }
      } else {
        for (const line of piece.oldLines) {
          this.diffRow(root, "del", oldNo, line);
          oldNo++;
          drawn++;
          if (full()) return true;
        }
        for (const line of piece.newLines) {
          this.diffRow(root, "add", newNo, line);
          newNo++;
          drawn++;
          if (full()) return true;
        }
      }
    }
    return false;
  }

  private diffRow(root: HTMLElement, kind: "ctx" | "add" | "del", lineNo: number, text: string): void {
    const row = root.createDiv({ cls: "wb-cs__diff-row" });
    row.setAttr("data-diff", kind);
    row.createSpan({ cls: "wb-cs__diff-no", text: String(lineNo) });
    row.createSpan({ cls: "wb-cs__diff-sign", text: kind === "add" ? "+" : kind === "del" ? "−" : "" });
    row.createSpan({ cls: "wb-cs__diff-text", text: text || "\u00a0" });
  }

  // ── 空态 ─────────────────────────────────────────────────────

  private renderEmpty(root: HTMLElement, spec: EmptySpec): void {
    const box = root.createDiv({ cls: "wb-cs__empty" });
    const icon = box.createSpan({ cls: "wb-cs__empty-icon" });
    setIcon(icon, spec.icon);
    box.createDiv({ cls: "wb-cs__empty-title", text: spec.title });
    box.createDiv({ cls: "wb-cs__empty-desc", text: spec.desc });
    if (spec.actions?.length) {
      const row = box.createDiv({ cls: "wb-cs__empty-actions" });
      for (const action of spec.actions) {
        const btn = row.createEl("button", { cls: "wb-cs__action-btn", attr: { type: "button" } });
        if (action.icon) setIcon(btn, action.icon);
        btn.createSpan({ text: action.label });
        btn.addEventListener("click", () => action.onClick());
      }
    }
  }
}