// 检索台（v6 设计系统第二个新视图：统一搜索 + 可保存检索式）
//
// 定位：全库统一检索入口，也是「检索式视图配方」的宿主——
//   一条检索式 × 模式 × 排序 可保存为常用配方，下次一键复用。
// 结构：头部卡（笔记总数 / 命中文件 / 已存检索式 + 保存/刷新）
//      + 单行工具行（检索式库入口（窄屏）+ 搜索框 + 筛选菜单）
//      + 左检索式库/语法速查卡 + 右结果卡片流。
// 工程纪律：
//   - 解析/匹配/摘要/排序全是纯函数（search-console-core.ts），本文件只管渲染与取数；
//   - 样式统一 .wb-sc__* 命名空间 + [data-wb-view] 前缀，0 !important，0 内联颜色；
//   - 工具行窄屏保持单行：左库入口 + 搜索框 + 一个筛选图标；左卡在 ≤900px 变抽屉；
//   - 正文读取走 vault.cachedRead + 按 mtime 的内存缓存，只读一次；元数据检索不读正文。

import { copyToClipboard } from "../../core/ui/clipboard.ts";
import { ItemView, Notice, setIcon, type TFile, type WorkspaceLeaf } from "obsidian";
import { sharedSearchIndex } from "../../core/search/searchIndexService";
import { headCollapseStore, mountHeadCard, type HeadCardHandle } from "../../core/ui/head-card.ts";
import { markSeason } from "../../core/tokens/season";
import { openMoreMenu, type MoreMenuItem } from "./ports/01/ui/more-menu.ts";
import {
  collectSnippets,
  conditionChips,
  describeSearchQuery,
  evaluateSearchDoc,
  highlightTerms,
  needsSearchContent,
  parseSearchQuery,
  sortSearchHits,
  splitHighlight,
  type ParsedSearch,
  type RankedSearchHit,
  type SearchDoc,
  type SearchMode,
  type SearchOrder,
} from "./search-console-core.ts";
import {
  cloneFormula,
  describeFormula,
  evaluateFormula,
  FIELD_LABEL,
  FORMULA_TEMPLATES,
  GROUP_LABEL,
  groupKeyOf,
  normalizeFormula,
  OP_LABEL,
  type FormulaCondition,
  type FormulaDoc,
  type FormulaField,
  type FormulaGroup,
  type FormulaMatch,
  type FormulaOp,
  type SearchFormula,
} from "./search-console-formula.ts";

export const SEARCH_CONSOLE_VIEW_TYPE = "workbench-changelog-search-console";
const VIEW_TYPE = SEARCH_CONSOLE_VIEW_TYPE;
const PAGE_SIZE = 20;
const READ_CONCURRENCY = 12;

type SearchScope = "all" | "folder";

interface Recipe {
  id: string;
  name: string;
  query: string;
  scope: SearchScope;
  mode: SearchMode;
  order: SearchOrder;
  /** 公式配方：标签/属性条件 + 分组；普通关键词配方可没有。 */
  formula?: SearchFormula;
}

interface SearchConsolePersist {
  query: string;
  scope: SearchScope;
  mode: SearchMode;
  order: SearchOrder;
  recipes: Recipe[];
  history: SearchHistoryItem[];
  /** 当前生效的公式（未套公式时缺省）。 */
  formula?: SearchFormula | null;
}

interface SearchHistoryItem {
  query: string;
  scope: SearchScope;
  mode: SearchMode;
  order: SearchOrder;
  at: number;
}

const HISTORY_LIMIT = 12;

interface StatePort {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): Promise<void>;
}

export interface SearchConsoleDeps {
  readonly state: StatePort;
}

const MODE_LABEL: Readonly<Record<SearchMode, string>> = {
  full: "全文与大纲（慢）",
  outline: "仅标题/大纲/标签（快）",
};

const ORDER_LABEL: Readonly<Record<SearchOrder, string>> = {
  relevance: "按相关度",
  updated: "按最近修改",
  title: "按标题 A→Z",
};

const SYNTAX_HINTS: readonly { display: string; insert: string; desc: string }[] = [
  { display: "tag:项目", insert: "tag:", desc: "标签（含子标签）" },
  { display: "path:文件夹", insert: "path:", desc: "路径包含" },
  { display: "title:关键词", insert: "title:", desc: "文件名包含" },
  { display: "heading:关键词", insert: "heading:", desc: "任意大纲标题" },
  { display: "h2:关键词", insert: "h2:", desc: "指定层级大纲" },
  { display: '""', insert: '""', desc: "精确短语" },
  { display: "-词", insert: "-", desc: "排除包含该词" },
  { display: "A OR B", insert: "OR", desc: "满足任一" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeRecipe(raw: unknown): Recipe | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const query = typeof raw.query === "string" ? raw.query : "";
  const formula = normalizeFormula(raw.formula) ?? undefined;
  if (!name || (!query.trim() && !formula)) return null;
  const scope: SearchScope = raw.scope === "folder" ? "folder" : "all";
  const mode: SearchMode = raw.mode === "outline" ? "outline" : "full";
  const order: SearchOrder = raw.order === "updated" || raw.order === "title" ? raw.order : "relevance";
  const id = typeof raw.id === "string" && raw.id ? raw.id : `recipe-${Math.random().toString(36).slice(2, 10)}`;
  return formula ? { id, name, query, scope, mode, order, formula } : { id, name, query, scope, mode, order };
}

function normalizeHistory(raw: unknown): SearchHistoryItem | null {
  if (!isRecord(raw)) return null;
  const query = typeof raw.query === "string" ? raw.query.trim() : "";
  if (!query) return null;
  const scope: SearchScope = raw.scope === "folder" ? "folder" : "all";
  const mode: SearchMode = raw.mode === "outline" ? "outline" : "full";
  const order: SearchOrder = raw.order === "updated" || raw.order === "title" ? raw.order : "relevance";
  const at = typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0;
  return { query, scope, mode, order, at };
}

function formatRelativeTime(ts: number, now = Date.now()): string {
  if (!ts) return "较早";
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${m}-${day}`;
}

function defaultRecipeName(query: string, mode: SearchMode): string {
  const clean = query.replace(/\s+/g, " ").trim();
  if (!clean) return "未命名视图";
  const short = clean.length > 18 ? `${clean.slice(0, 18)}…` : clean;
  return mode === "outline" ? `${short} · 仅大纲` : short;
}

function formatDate(ms: number): string {
  if (!ms || Number.isNaN(ms)) return "未知时间";
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export default class SearchConsoleView extends ItemView {
  private deps: SearchConsoleDeps;
  private readonly headCollapse = headCollapseStore("search-console");
  private query = "";
  private searchScope: SearchScope = "all";
  private mode: SearchMode = "outline";
  private order: SearchOrder = "relevance";
  private recipes: Recipe[] = [];
  private history: SearchHistoryItem[] = [];
  private activeRecipeId: string | null = null;
  /** 正在原地重命名的检索式。 */
  private editingRecipeId: string | null = null;
  private editingRecipeName = "";
  /** 当前生效的公式（标签/属性筛查 + 分组）；null = 普通检索。 */
  private activeFormula: SearchFormula | null = null;
  /** 侧栏公式编辑器状态。 */
  private editorOpen = false;
  private editorConds: FormulaCondition[] = [{ field: "tag", op: "contains", value: "" }];
  private editorGroup: FormulaGroup = "folder";
  private editorGroupProp = "";
  private editorMatch: FormulaMatch = "all";
  private editorName = "";

  private parsed: ParsedSearch = parseSearchQuery("");
  private results: RankedSearchHit[] = [];
  private visible = PAGE_SIZE;
  private totalScanned = 0;
  private durationMs = 0;
  private readFailures = 0;
  private loading = false;
  private loadingText = "正在检索…";
  private errorText = "";

  private saveOpen = false;
  private saveDraft = "";
  private sideOpen = false;

  private searchTimer: number | null = null;
  private refreshTimer: number | null = null;
  private historyTimer: number | null = null;
  private seq = 0;

  private contentCache = new Map<string, { mtime: number; content: string }>();
  private mobileMq: MediaQueryList =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 900px)")
      : ({ matches: false } as MediaQueryList);

  private headHandle: HeadCardHandle | null = null;
  private totalStatEl: HTMLElement | null = null;
  private hitStatEl: HTMLElement | null = null;
  private recipeStatEl: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private clearBtn: HTMLButtonElement | null = null;
  private saveBarHost: HTMLElement | null = null;
  private sideEl: HTMLElement | null = null;
  private summaryEl: HTMLElement | null = null;
  private resultsEl: HTMLElement | null = null;
  private filterBtn: HTMLElement | null = null;
  private sideToggleBtn: HTMLElement | null = null;
  private backdropEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, deps: SearchConsoleDeps) {
    super(leaf);
    this.deps = deps;
  }

  getViewType(): string {
    return SEARCH_CONSOLE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "检索台";
  }

  getIcon(): string {
    return "search";
  }

  async onOpen(): Promise<void> {
    await super.onOpen();
    this.contentEl.addClass("wb-view");
    this.contentEl.setAttr("data-wb-view", VIEW_TYPE);
    markSeason(this.contentEl);
    this.setSideOpen(false);
    this.loadPersisted();
    // S-02：先复用共享检索缓存（ai-search / 检索台共用），避免切视图重复读盘
    try {
      const snap = await sharedSearchIndex.load(this.app.vault.adapter);
      for (const [path, entry] of Object.entries(snap.records)) {
        if (!this.contentCache.has(path)) this.contentCache.set(path, { mtime: entry[0], content: entry[1] });
      }
    } catch { /* 非关键：失败退回按需读盘 */ }

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        this.contentCache.delete(file.path);
        sharedSearchIndex.remove(this.app.vault.adapter, file.path);
        this.scheduleRefresh();
      }),
    );
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.contentCache.delete(file.path);
        sharedSearchIndex.remove(this.app.vault.adapter, file.path);
        this.scheduleRefresh();
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.contentCache.delete(oldPath);
        this.contentCache.delete(file.path);
        sharedSearchIndex.remove(this.app.vault.adapter, oldPath);
        sharedSearchIndex.remove(this.app.vault.adapter, file.path);
        this.scheduleRefresh();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.searchScope === "folder" && (this.query.trim() || this.activeFormula)) this.scheduleSearch(160);
      }),
    );
    this.registerDomEvent(document, "keydown", (evt) => this.onWindowKeydown(evt));
    this.registerDomEvent(window, "resize", () => {
      if (!this.isMobile() && this.sideOpen) this.setSideOpen(false);
    });

    this.renderShell();
    this.inputEl!.value = this.query;
    this.updateAll();
    if (this.query.trim() || this.activeFormula) void this.runSearch();
  }

  async onClose(): Promise<void> {
    this.seq++;
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    if (this.historyTimer !== null) window.clearTimeout(this.historyTimer);
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.searchTimer = null;
    this.refreshTimer = null;
    this.historyTimer = null;
    void this.persist();
    void sharedSearchIndex.flush();
    this.contentCache.clear();
    await super.onClose();
  }

  private loadPersisted(): void {
    const saved = this.deps.state.get<Partial<SearchConsolePersist>>("search-console", {});
    if (!isRecord(saved)) return;
    if (typeof saved.query === "string") this.query = saved.query;
    if (saved.scope === "folder" || saved.scope === "all") this.searchScope = saved.scope;
    if (saved.mode === "outline" || saved.mode === "full") this.mode = saved.mode;
    if (saved.order === "updated" || saved.order === "title" || saved.order === "relevance") {
      this.order = saved.order;
    }
    if (Array.isArray(saved.recipes)) {
      this.recipes = saved.recipes.map((raw) => normalizeRecipe(raw)).filter((r): r is Recipe => r !== null);
    }
    if (Array.isArray(saved.history)) {
      this.history = saved.history
        .map((raw) => normalizeHistory(raw))
        .filter((h): h is SearchHistoryItem => h !== null)
        .slice(0, HISTORY_LIMIT);
    }
    this.activeFormula = normalizeFormula(saved.formula);
  }

  private async persist(): Promise<void> {
    const payload: SearchConsolePersist = {
      query: this.query,
      scope: this.searchScope,
      mode: this.mode,
      order: this.order,
      recipes: this.recipes,
      history: this.history,
      formula: this.activeFormula,
    };
    await this.deps.state.set("search-console", payload);
  }

  private historyKey(item: Pick<SearchHistoryItem, "query" | "scope" | "mode" | "order">): string {
    return `${item.query.trim().toLowerCase()}::${item.scope}::${item.mode}::${item.order}`;
  }

  private recordHistoryNow(): void {
    if (this.historyTimer !== null) {
      window.clearTimeout(this.historyTimer);
      this.historyTimer = null;
    }
    const query = this.query.trim();
    if (!query || parseSearchQuery(query).empty) return;
    const item: SearchHistoryItem = {
      query,
      scope: this.searchScope,
      mode: this.mode,
      order: this.order,
      at: Date.now(),
    };
    const key = this.historyKey(item);
    this.history = [item, ...this.history.filter((h) => this.historyKey(h) !== key)].slice(0, HISTORY_LIMIT);
    void this.persist();
    this.renderSide();
  }

  private scheduleHistoryRecord(seq: number): void {
    if (this.historyTimer !== null) window.clearTimeout(this.historyTimer);
    this.historyTimer = window.setTimeout(() => {
      this.historyTimer = null;
      if (seq === this.seq && this.query.trim()) this.recordHistoryNow();
    }, 900);
  }

  private isMobile(): boolean {
    return this.mobileMq.matches;
  }

  private setSideOpen(open: boolean): void {
    this.sideOpen = open;
    const value = open ? "true" : "false";
    this.contentEl.setAttr("data-wb-side-open", value);
    this.sideToggleBtn?.setAttr("aria-expanded", value);
  }

  private onWindowKeydown(evt: KeyboardEvent): void {
    if (evt.key === "Escape" && this.sideOpen) {
      evt.preventDefault();
      this.setSideOpen(false);
      return;
    }
    if (evt.key === "Escape" && this.saveOpen) {
      evt.preventDefault();
      this.closeSaveBar();
      return;
    }
    const target = evt.target as HTMLElement | null;
    const editing = !!target && target.closest("input, textarea, select, [contenteditable='true']") !== null;
    if (
      evt.key === "/" &&
      !editing &&
      !evt.ctrlKey &&
      !evt.metaKey &&
      !evt.altKey &&
      this.app.workspace.getActiveViewOfType(SearchConsoleView) === this
    ) {
      evt.preventDefault();
      this.focusInput();
    }
  }

  private focusInput(): void {
    const input = this.inputEl;
    if (!input) return;
    input.focus();
    input.select();
  }

  private scheduleSearch(delay = 280): void {
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    this.searchTimer = window.setTimeout(() => {
      this.searchTimer = null;
      void this.persist();
      void this.runSearch();
    }, delay);
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      if (this.query.trim()) void this.runSearch();
      else this.updateAll();
    }, 350);
  }

  private currentFolder(): string | null {
    const active = this.app.workspace.getActiveFile?.();
    const parent = active?.parent?.path;
    if (!parent || parent === "/") return null;
    return parent;
  }

  // ── 壳层：头部卡 + 工具行 + 保存条 + 主体两栏 ──────────────────

  private renderShell(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("wb-view");
    root.setAttr("data-wb-view", VIEW_TYPE);
    markSeason(root);
    this.setSideOpen(false);

    const head = mountHeadCard(root, {
      title: "检索台",
      collapsed: this.headCollapse.get(),
      onToggleCollapsed: (c) => this.headCollapse.set(c),
      subtitle: "用标签、属性、字数、时间这些规则拼出自己的视图，再按文件夹/标签/属性分组；规则存下来就是一个可复用视图。临时找正文句子或高亮块请用「高级搜索」",
      stats: [
        { label: "笔记总数", value: "…" },
        { label: "当前命中", value: "—" },
        { label: "我的视图", value: "0" },
      ],
      withActions: (actions) => {
        const save = actions.createEl("button", {
          cls: "wb-sc__save-btn",
          attr: { type: "button", "aria-label": "把当前规则保存为自定义视图" },
        });
        const saveIco = save.createSpan({ cls: "wb-sc__btn-ico" });
        setIcon(saveIco, "bookmark-plus");
        save.createSpan({ cls: "wb-sc__btn-label", text: "保存为视图" });
        save.addEventListener("click", () => this.openSaveBar());

        const refresh = actions.createEl("button", {
          cls: "wb-sc__icon-btn",
          attr: { type: "button", "aria-label": "刷新检索结果", title: "刷新检索结果" },
        });
        setIcon(refresh, "refresh-cw");
        refresh.addEventListener("click", () => {
          this.contentCache.clear();
          if (this.query.trim() || this.activeFormula) void this.runSearch();
          else this.updateAll();
        });
      },
    });
    head.root.setAttr("data-wb-hcard", "search-console");
    this.headHandle = head;
    this.totalStatEl =
      (head.stats?.children[0]?.querySelector<HTMLElement>(".wb-hcard__stat-value") as HTMLElement | null) ??
      null;
    this.hitStatEl =
      (head.stats?.children[1]?.querySelector<HTMLElement>(".wb-hcard__stat-value") as HTMLElement | null) ??
      null;
    this.recipeStatEl =
      (head.stats?.children[2]?.querySelector<HTMLElement>(".wb-hcard__stat-value") as HTMLElement | null) ??
      null;

    // 工具行：窄屏 [库入口] + 搜索框 + 筛选；桌面只有搜索框 + 筛选
    const toolbar = root.createDiv({ cls: "wb-sc__toolbar" });
    const sideToggle = toolbar.createEl("button", {
      cls: "wb-sc__icon-btn wb-sc__side-toggle",
      attr: {
        type: "button",
        "aria-label": "打开自定义视图",
        "aria-expanded": "false",
      },
    });
    setIcon(sideToggle, "book-open");
    sideToggle.addEventListener("click", () => this.setSideOpen(!this.sideOpen));
    this.sideToggleBtn = sideToggle;

    const search = toolbar.createDiv({ cls: "wb-sc__search", attr: { role: "search" } });
    const searchIcon = search.createSpan({ cls: "wb-sc__search-icon" });
    setIcon(searchIcon, "search");
    const input = search.createEl("input", {
      cls: "wb-sc__input",
      attr: {
        type: "text",
        placeholder: "标题 / 大纲 / 标签；或 tag:项目、path:文件夹…",
        "aria-label": "按标题、大纲、标签筛选（Enter 检索，Ctrl/Cmd+Enter 打开首条结果）",
        title: "Enter 立即检索 · Ctrl/Cmd+Enter 打开首条结果",
        spellcheck: "false",
        autocomplete: "off",
      },
    });
    this.inputEl = input;
    const clear = search.createEl("button", {
      cls: "wb-sc__clear",
      attr: { type: "button", "aria-label": "清空搜索", title: "清空搜索" },
    });
    setIcon(clear, "x");
    clear.hidden = true;
    clear.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      this.clearQuery();
    });
    this.clearBtn = clear;
    input.addEventListener("input", () => {
      this.query = input.value;
      this.activeRecipeId = null;
      this.visible = PAGE_SIZE;
      this.updateClearButton();
      this.scheduleSearch(280);
    });
    input.addEventListener("blur", () => {
      void this.persist();
      if (this.query.trim()) this.recordHistoryNow();
    });
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" && !evt.isComposing) {
        evt.preventDefault();
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = null;
        const openFirst = evt.ctrlKey || evt.metaKey;
        void this.persist();
        void this.runSearch().then(() => {
          this.recordHistoryNow();
          if (openFirst) {
            const first = this.results[0];
            if (first) this.openHit(first, this.hitFirstLine(first));
          }
        });
      } else if (evt.key === "Escape" && input.value) {
        evt.preventDefault();
        evt.stopPropagation();
        this.clearQuery();
      } else if (evt.key === "ArrowDown") {
        const firstTitle = this.resultsEl?.querySelector<HTMLButtonElement>(".wb-sc__hit-title");
        if (firstTitle) {
          evt.preventDefault();
          firstTitle.focus();
        }
      }
    });

    const filter = toolbar.createEl("button", {
      cls: "wb-sc__icon-btn wb-sc__filter",
      attr: { type: "button", "aria-label": "筛选与排序", "aria-haspopup": "menu", title: "筛选与排序" },
    });
    setIcon(filter, "sliders-horizontal");
    filter.addEventListener("click", (evt) => {
      evt.stopPropagation();
      this.openFilterMenu(filter);
    });
    this.filterBtn = filter;
    this.updateFilterButton();

    this.saveBarHost = root.createDiv({ cls: "wb-sc__savebar-host" });
    this.saveBarHost.setAttr("hidden", "true");

    const body = root.createDiv({ cls: "wb-sc__body" });
    this.backdropEl = root.createDiv({ cls: "wb-sc__backdrop" });
    this.backdropEl.addEventListener("click", () => this.setSideOpen(false));

    this.sideEl = body.createEl("aside", { cls: "wb-sc__side" });

    const main = body.createDiv({ cls: "wb-sc__main" });
    this.summaryEl = main.createDiv({ cls: "wb-sc__summary" });
    this.resultsEl = main.createDiv({ cls: "wb-sc__results", attr: { role: "list" } });
    this.resultsEl.addEventListener("keydown", (evt) => {
      if (evt.key !== "ArrowDown" && evt.key !== "ArrowUp") return;
      const titles = Array.from(this.resultsEl?.querySelectorAll<HTMLButtonElement>(".wb-sc__hit-title") ?? []);
      if (titles.length === 0) return;
      const current = document.activeElement as HTMLElement | null;
      const index = current ? titles.indexOf(current as HTMLButtonElement) : -1;
      if (evt.key === "ArrowDown") {
        if (index < 0) return;
        evt.preventDefault();
        if (index >= titles.length - 1 && this.results.length > this.visible) {
          const previousCount = titles.length;
          this.visible += PAGE_SIZE;
          this.renderResults({ focusIndex: previousCount });
          return;
        }
        titles[Math.min(titles.length - 1, index + 1)]?.focus();
      } else {
        evt.preventDefault();
        if (index <= 0) this.focusInput();
        else titles[index - 1]?.focus();
      }
    });
  }

  private updateAll(): void {
    this.updateClearButton();
    this.updateHeadStats();
    this.updateFilterButton();
    this.renderSide();
    this.renderSaveBar();
    this.renderSummary();
    this.renderResults();
  }

  private updateClearButton(): void {
    if (this.clearBtn) this.clearBtn.hidden = this.query.length === 0;
  }

  private updateHeadStats(): void {
    const total = this.app.vault.getMarkdownFiles().length;
    if (this.totalStatEl) this.totalStatEl.textContent = String(total);
    if (this.hitStatEl) {
      this.hitStatEl.textContent =
        this.query.trim() && !this.loading && !this.parsed.empty ? String(this.results.length) : "—";
    }
    if (this.recipeStatEl) this.recipeStatEl.textContent = String(this.recipes.length);
  }

  private updateFilterButton(): void {
    const active = this.searchScope !== "all" || this.mode !== "full" || this.order !== "relevance";
    this.filterBtn?.setAttr("data-active", active ? "true" : "false");
    // 默认已切到「仅标题/大纲/标签」：把当前模式写进悬浮/无障碍文案，否则 ⚙ 只有一个图标看不出在哪种检索下
    const scopeLabel = this.searchScope === "folder" ? "当前目录" : "全库";
    const tip = `筛选与排序：${MODE_LABEL[this.mode]} · ${scopeLabel} · ${ORDER_LABEL[this.order]}`;
    this.filterBtn?.setAttr("title", tip);
    this.filterBtn?.setAttr("aria-label", tip);
  }

  // ── 左卡：检索式库 + 语法速查 ────────────────────────────────

  private matchingRecipe(): Recipe | null {
    const query = this.query.trim();
    if (!query && !this.activeFormula) return null;
    const currentFormula = this.activeFormula ? JSON.stringify(this.activeFormula) : "";
    return (
      this.recipes.find(
        (r) =>
          r.query.trim() === query &&
          (r.formula ? JSON.stringify(r.formula) : "") === currentFormula &&
          r.scope === this.searchScope &&
          r.mode === this.mode &&
          r.order === this.order,
      ) ?? null
    );
  }

  /** 「我的视图」列表：每条是用规则拼出来的可复用视图，点击应用、可重命名/删除。 */
  private renderMyViews(side: HTMLElement, activeId: string | null): void {
    const myHead = side.createDiv({ cls: "wb-sc__subhead wb-sc__recipes-head" });
    myHead.createDiv({ cls: "wb-sc__subhead-title", text: "我的视图" });
    const list = side.createDiv({ cls: "wb-sc__recipes" });
    if (this.recipes.length === 0) {
      list.createDiv({
        cls: "wb-sc__side-empty",
        text: "还没有自定义视图。点「＋ 新建视图」拼规则，或套用下方模板后保存，就能一键打开。",
      });
      return;
    }
    for (const recipe of this.recipes) {
      const row = list.createDiv({ cls: "wb-sc__recipe" });
      const isActive = recipe.id === activeId;
      row.setAttr("data-active", isActive ? "true" : "false");

      if (this.editingRecipeId === recipe.id) {
        row.setAttr("data-editing", "true");
        const input = row.createEl("input", {
          cls: "wb-sc__save-input",
          attr: {
            type: "text",
            "aria-label": `重命名视图 ${recipe.name}`,
            placeholder: "视图名称",
            maxlength: "40",
          },
        });
        input.value = this.editingRecipeName;
        input.addEventListener("input", () => {
          this.editingRecipeName = input.value;
        });
        input.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" && !evt.isComposing) {
            evt.preventDefault();
            this.commitRenameRecipe(recipe);
          } else if (evt.key === "Escape") {
            evt.preventDefault();
            evt.stopPropagation();
            this.cancelRenameRecipe();
          }
        });
        const ok = row.createEl("button", {
          cls: "wb-sc__recipe-del",
          attr: { type: "button", "aria-label": "确认重命名", title: "确认重命名", "data-action": "confirm" },
        });
        setIcon(ok, "check");
        ok.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.commitRenameRecipe(recipe);
        });
        const cancel = row.createEl("button", {
          cls: "wb-sc__recipe-del",
          attr: { type: "button", "aria-label": "取消重命名", title: "取消", "data-action": "cancel" },
        });
        setIcon(cancel, "x");
        cancel.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.cancelRenameRecipe();
        });
        queueMicrotask(() => {
          input.focus();
          input.select();
        });
        continue;
      }

      const mainBtn = row.createEl("button", {
        cls: "wb-sc__recipe-main",
        attr: {
          type: "button",
          "aria-label": `打开视图 ${recipe.name}`,
          title: `${recipe.name}\n${recipe.formula ? describeFormula(recipe.formula) : recipe.query}`,
        },
      });
      const ico = mainBtn.createSpan({ cls: "wb-sc__recipe-ico" });
      setIcon(ico, isActive ? "bookmark-check" : "layout-grid");
      const text = mainBtn.createSpan({ cls: "wb-sc__recipe-text" });
      text.createSpan({ cls: "wb-sc__recipe-name", text: recipe.name });
      const meta = `${MODE_LABEL[recipe.mode]} · ${ORDER_LABEL[recipe.order]}`;
      const summary = recipe.formula
        ? `${recipe.query.trim() ? `${recipe.query.trim()} ｜ ` : ""}${describeFormula(recipe.formula)}`
        : recipe.query;
      text.createSpan({ cls: "wb-sc__recipe-query", text: `${summary}  ·  ${meta}` });
      mainBtn.addEventListener("click", () => this.applyRecipe(recipe));

      const rename = row.createEl("button", {
        cls: "wb-sc__recipe-del",
        attr: { type: "button", "aria-label": `重命名视图 ${recipe.name}`, title: "重命名", "data-action": "rename" },
      });
      setIcon(rename, "pencil");
      rename.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.startRenameRecipe(recipe);
      });

      const del = row.createEl("button", {
        cls: "wb-sc__recipe-del",
        attr: { type: "button", "aria-label": `删除视图 ${recipe.name}`, title: "删除视图", "data-action": "delete" },
      });
      setIcon(del, "x");
      del.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.removeRecipe(recipe);
      });
    }
  }

  private renderSide(): void {
    const side = this.sideEl;
    if (!side) return;
    side.empty();
    const activeId = this.matchingRecipe()?.id ?? this.activeRecipeId;

    const head = side.createDiv({ cls: "wb-sc__side-head" });
    const titleWrap = head.createDiv({ cls: "wb-sc__side-titlewrap" });
    titleWrap.createDiv({ cls: "wb-sc__side-title", text: "自定义视图" });
    titleWrap.createDiv({
      cls: "wb-sc__side-sub",
      text: this.recipes.length
        ? `${this.recipes.length} 个我的视图 · ${FORMULA_TEMPLATES.length} 个模板`
        : "用规则拼一个自己的视图，或从模板改起",
    });
    const close = head.createEl("button", {
      cls: "wb-sc__icon-btn wb-sc__side-close",
      attr: { type: "button", "aria-label": "关闭自定义视图" },
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.setSideOpen(false));

    // 我的自定义视图放最前：规则拼出的视图才是检索台的主体，模板只是起点
    this.renderMyViews(side, activeId);

    // 内置模板：一键套用，可改后再另存
    const tplSection = side.createDiv({ cls: "wb-sc__tpls" });
    const tplHead = tplSection.createDiv({ cls: "wb-sc__subhead" });
    tplHead.createDiv({ cls: "wb-sc__subhead-title", text: "视图模板" });
    const newBtn = tplHead.createEl("button", {
      cls: "wb-sc__link-btn",
      attr: { type: "button", "aria-label": "新建视图", title: "新建自定义视图（条件 + 分组）" },
    });
    newBtn.createSpan({ text: "＋ 新建视图" });
    newBtn.addEventListener("click", () => {
      this.editorOpen = !this.editorOpen;
      this.renderSide();
    });
    const tplList = tplSection.createDiv({ cls: "wb-sc__tpl-list" });
    for (const tpl of FORMULA_TEMPLATES) {
      const btn = tplList.createEl("button", {
        cls: "wb-sc__tpl",
        attr: { type: "button", title: tpl.desc, "aria-label": `套用模板 ${tpl.name}：${tpl.desc}` },
      });
      const ico = btn.createSpan({ cls: "wb-sc__tpl-ico" });
      setIcon(ico, tpl.icon);
      const text = btn.createSpan({ cls: "wb-sc__tpl-text" });
      text.createSpan({ cls: "wb-sc__tpl-name", text: tpl.name });
      text.createSpan({ cls: "wb-sc__tpl-desc", text: tpl.desc });
      btn.addEventListener("click", () => this.applyTemplate(tpl.formula, tpl.name));
    }
    if (this.editorOpen) this.renderFormulaEditor(tplSection);

    if (this.history.length > 0) {
      const historyEl = side.createDiv({ cls: "wb-sc__history" });
      const histHead = historyEl.createDiv({ cls: "wb-sc__subhead" });
      histHead.createDiv({ cls: "wb-sc__subhead-title", text: "最近检索" });
      const clearBtn = histHead.createEl("button", {
        cls: "wb-sc__link-btn",
        attr: { type: "button", "aria-label": "清空最近检索", title: "清空最近检索" },
      });
      clearBtn.textContent = "清空";
      clearBtn.addEventListener("click", () => this.clearHistory());

      const histList = historyEl.createDiv({ cls: "wb-sc__history-list" });
      for (const item of this.history) {
        const row = histList.createDiv({ cls: "wb-sc__history-row" });
        const isCurrent =
          item.query.trim() === this.query.trim() &&
          item.scope === this.searchScope &&
          item.mode === this.mode &&
          item.order === this.order;
        row.setAttr("data-active", isCurrent ? "true" : "false");
        const metaParts = [formatRelativeTime(item.at), MODE_LABEL[item.mode]];
        if (item.order !== "relevance") metaParts.push(ORDER_LABEL[item.order]);
        if (item.scope === "folder") metaParts.push("当前目录");
        const main = row.createEl("button", {
          cls: "wb-sc__history-main",
          attr: {
            type: "button",
            "aria-label": `再次检索 ${item.query}`,
            title: `${item.query}\n${metaParts.join(" · ")}`,
          },
        });
        const hIco = main.createSpan({ cls: "wb-sc__history-ico" });
        setIcon(hIco, "clock");
        const hText = main.createSpan({ cls: "wb-sc__history-text" });
        hText.createSpan({ cls: "wb-sc__history-query", text: item.query });
        hText.createSpan({ cls: "wb-sc__history-meta", text: metaParts.join(" · ") });
        main.addEventListener("click", () => this.applyHistory(item));

        const saveBtn = row.createEl("button", {
          cls: "wb-sc__history-save",
          attr: {
            type: "button",
            "aria-label": `将「${item.query}」保存为自定义视图`,
            title: "保存为自定义视图",
          },
        });
        setIcon(saveBtn, "bookmark-plus");
        saveBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.saveHistoryAsRecipe(item);
        });

        const removeBtn = row.createEl("button", {
          cls: "wb-sc__history-save",
          attr: {
            type: "button",
            "aria-label": `删除最近检索「${item.query}」`,
            title: "删除这条记录",
            "data-action": "remove",
          },
        });
        setIcon(removeBtn, "x");
        removeBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.removeHistoryItem(item);
        });
      }
    }

    const syntax = side.createDiv({ cls: "wb-sc__syntax" });
    const syntaxHead = syntax.createDiv({ cls: "wb-sc__syntax-head" });
    syntaxHead.createDiv({ cls: "wb-sc__syntax-title", text: "语法速查" });
    syntaxHead.createDiv({ cls: "wb-sc__syntax-sub", text: "点一下插入到搜索框" });
    for (const hint of SYNTAX_HINTS) {
      const btn = syntax.createEl("button", {
        cls: "wb-sc__hint",
        attr: { type: "button", "aria-label": `插入 ${hint.display}：${hint.desc}` },
      });
      btn.createSpan({ cls: "wb-sc__hint-token", text: hint.display });
      btn.createSpan({ cls: "wb-sc__hint-desc", text: hint.desc });
      btn.addEventListener("click", () => this.insertIntoQuery(hint.insert));
    }

    const foot = side.createDiv({ cls: "wb-sc__side-foot" });
    foot.createSpan({ cls: "wb-sc__side-foot-text", text: "需要正文表达式 / 打分反馈 / 高级筛选？" });
    const adv = foot.createEl("button", {
      cls: "wb-sc__link-btn",
      attr: { type: "button", "aria-label": "打开高级搜索" },
    });
    adv.textContent = "打开高级搜索 →";
    adv.addEventListener("click", () => {
      if (this.isMobile()) this.setSideOpen(false);
      void this.app.workspace.getLeaf(false).setViewState({ type: "workbench-changelog-advanced-search" });
    });
  }

  /** 一键把示例检索式填进搜索框并立即检索（检索台首屏引导用）。 */
  private applyQuickQuery(query: string): void {
    this.activeFormula = null;
    this.activeRecipeId = null;
    this.query = query;
    this.visible = PAGE_SIZE;
    if (this.inputEl) this.inputEl.value = query;
    this.updateClearButton();
    void this.persist();
    void this.runSearch().then(() => this.recordHistoryNow());
  }

  private applyTemplate(formula: SearchFormula, name: string): void {
    this.activeFormula = cloneFormula(formula);
    this.editorMatch = formula.match === "any" ? "any" : "all";
    this.activeRecipeId = null;
    this.editorName = name;
    this.query = "";
    if (this.inputEl) this.inputEl.value = "";
    this.updateClearButton();
    if (this.isMobile()) this.setSideOpen(false);
    this.visible = PAGE_SIZE;
    void this.persist();
    void this.runSearch();
  }

  private renderFormulaEditor(parent: HTMLElement): void {
    const box = parent.createDiv({ cls: "wb-sc__editor" });
    box.createDiv({ cls: "wb-sc__editor-title", text: "新建自定义视图 · 条件与分组" });
    const matchRow = box.createDiv({ cls: "wb-sc__editor-row" });
    const matchSel = matchRow.createEl("select", {
      cls: "wb-sc__editor-select",
      attr: { "aria-label": "条件组合方式" },
    });
    ([["all", "全部满足（且）"], ["any", "任一满足（或）"]] as const).forEach(([val, label]) => {
      const opt = matchSel.createEl("option", { text: label, value: val });
      opt.selected = this.editorMatch === val;
    });
    matchSel.addEventListener("change", () => {
      this.editorMatch = matchSel.value as FormulaMatch;
    });
    for (let i = 0; i < this.editorConds.length; i++) {
      const cond = this.editorConds[i];
      const row = box.createDiv({ cls: "wb-sc__editor-row" });
      const field = row.createEl("select", {
        cls: "wb-sc__editor-select",
        attr: { "aria-label": "条件字段" },
      });
      ([ "tag", "prop", "words", "mtime", "path", "title"] as FormulaField[]).forEach((f) => {
        const opt = field.createEl("option", { text: FIELD_LABEL[f], value: f });
        opt.selected = cond.field === f;
      });
      field.addEventListener("change", () => {
        cond.field = field.value as FormulaField;
        if (cond.field === "prop" && !cond.propKey) cond.propKey = "";
        this.renderSide();
      });
      if (cond.field === "prop") {
        const key = row.createEl("input", {
          cls: "wb-sc__editor-input wb-sc__editor-key",
          attr: { type: "text", placeholder: "属性名，如 words", "aria-label": "属性名" },
        });
        key.value = cond.propKey ?? "";
        key.addEventListener("input", () => {
          cond.propKey = key.value;
        });
      }
      const op = row.createEl("select", {
        cls: "wb-sc__editor-select",
        attr: { "aria-label": "比较方式" },
      });
      const ops: FormulaOp[] =
        cond.field === "tag" ? ["contains", "not-contains", "exists"]
          : cond.field === "prop" ? ["eq", "neq", "contains", "gt", "gte", "lt", "lte", "exists"]
            : cond.field === "words" ? ["lt", "lte", "gt", "gte", "eq", "exists"]
              : cond.field === "mtime" ? ["gte", "gt", "lte", "lt", "eq", "exists"]
                : ["contains", "not-contains", "eq", "exists"];
      ops.forEach((o) => {
        const opt = op.createEl("option", { text: OP_LABEL[o], value: o });
        opt.selected = cond.op === o;
      });
      op.addEventListener("change", () => {
        cond.op = op.value as FormulaOp;
        this.renderSide();
      });
      if (cond.op !== "exists") {
        const placeholder =
          cond.field === "words" ? "字数，如 3000"
            : cond.field === "mtime" ? "日期如 2026-01-01，或 7d 表示最近 7 天"
              : cond.field === "tag" ? "标签，如 稍后整理"
                : "值";
        const value = row.createEl("input", {
          cls: "wb-sc__editor-input",
          attr: { type: "text", placeholder, "aria-label": "条件值" },
        });
        value.value = cond.value;
        value.addEventListener("input", () => {
          cond.value = value.value;
        });
      }
      if (this.editorConds.length > 1) {
        const rm = row.createEl("button", {
          cls: "wb-sc__editor-rm",
          attr: { type: "button", "aria-label": "移除条件", title: "移除条件" },
        });
        setIcon(rm, "x");
        rm.addEventListener("click", () => {
          this.editorConds.splice(i, 1);
          this.renderSide();
        });
      }
    }
    const add = box.createEl("button", {
      cls: "wb-sc__link-btn wb-sc__editor-add",
      attr: { type: "button" },
    });
    add.textContent = "＋ 添加条件";
    add.addEventListener("click", () => {
      this.editorConds.push({ field: "tag", op: "exists", value: "" });
      this.renderSide();
    });

    const groupRow = box.createDiv({ cls: "wb-sc__editor-row" });
    const group = groupRow.createEl("select", {
      cls: "wb-sc__editor-select",
      attr: { "aria-label": "分组方式" },
    });
    (["folder", "tag", "prop", "none"] as FormulaGroup[]).forEach((g) => {
      const opt = group.createEl("option", { text: GROUP_LABEL[g], value: g });
      opt.selected = this.editorGroup === g;
    });
    group.addEventListener("change", () => {
      this.editorGroup = group.value as FormulaGroup;
      this.renderSide();
    });
    if (this.editorGroup === "prop") {
      const gp = groupRow.createEl("input", {
        cls: "wb-sc__editor-input",
        attr: { type: "text", placeholder: "分组属性名，如 status", "aria-label": "分组属性名" },
      });
      gp.value = this.editorGroupProp;
      gp.addEventListener("input", () => {
        this.editorGroupProp = gp.value;
      });
    }
    const name = box.createEl("input", {
      cls: "wb-sc__editor-input wb-sc__editor-name",
      attr: { type: "text", placeholder: "视图名称，如 稍后整理", "aria-label": "视图名称" },
    });
    name.value = this.editorName;
    name.addEventListener("input", () => {
      this.editorName = name.value;
    });

    const actions = box.createDiv({ cls: "wb-sc__editor-actions" });
    const apply = actions.createEl("button", {
      cls: "wb-sc__secondary-btn",
      attr: { type: "button" },
    });
    apply.createSpan({ text: "预览视图" });
    apply.addEventListener("click", () => {
      const formula = this.buildEditorFormula();
      if (!formula) return;
      this.applyTemplate(formula, this.editorName.trim() || "未命名视图");
    });
    const save = actions.createEl("button", {
      cls: "wb-sc__secondary-btn",
      attr: { type: "button" },
    });
    save.createSpan({ text: "保存视图" });
    save.addEventListener("click", () => {
      const formula = this.buildEditorFormula();
      if (!formula) return;
      this.applyTemplate(formula, this.editorName.trim() || this.defaultFormulaName(formula));
      this.openSaveBar();
    });
  }

  private buildEditorFormula(): SearchFormula | null {
    const conds = this.editorConds
      .map((c) => ({ ...c }))
      .filter((c) => c.op === "exists" || c.value.trim().length > 0);
    if (conds.length === 0) {
      new Notice("至少填写一个条件值，或选「存在」条件");
      return null;
    }
    if (conds.some((c) => c.field === "prop" && !(c.propKey ?? "").trim())) {
      new Notice("属性条件需要填写属性名");
      return null;
    }
    const groupBy = this.editorGroup;
    if (groupBy === "prop" && !this.editorGroupProp.trim()) {
      new Notice("按属性分组需要填写分组属性名");
      return null;
    }
    return {
      conditions: conds,
      groupBy,
      ...(this.editorMatch === "any" ? { match: "any" as const } : {}),
      ...(groupBy === "prop" ? { groupProp: this.editorGroupProp.trim() } : {}),
    };
  }

  private defaultFormulaName(formula: SearchFormula): string {
    const first = formula.conditions[0];
    if (!first) return GROUP_LABEL[formula.groupBy];
    if (first.field === "tag") return first.value.trim() || "标签筛选";
    if (first.field === "prop") return `${first.propKey || "属性"}筛选`;
    return `${FIELD_LABEL[first.field]}筛选`;
  }

  private insertIntoQuery(token: string): void {
    const input = this.inputEl;
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    const lead = before.length > 0 && !/\s$/.test(before) ? " " : "";
    const tail = after.length > 0 && !/^\s/.test(after) ? " " : "";
    const insert = `${lead}${token}${tail}`;
    input.value = `${before}${insert}${after}`;
    this.query = input.value;
    this.activeRecipeId = null;
    this.visible = PAGE_SIZE;
    this.updateClearButton();
    const caret = start + lead.length + (token === '""' ? 1 : token.length);
    input.focus();
    input.setSelectionRange?.(caret, caret);
    if (this.isMobile()) this.setSideOpen(false);
    this.scheduleSearch(0);
  }

  private applyRecipe(recipe: Recipe): void {
    this.query = recipe.query;
    this.activeFormula = recipe.formula ? cloneFormula(recipe.formula) : null;
    this.searchScope = recipe.scope;
    this.mode = recipe.mode;
    this.order = recipe.order;
    this.activeRecipeId = recipe.id;
    this.editorName = recipe.name;
    this.editorMatch = recipe.formula?.match === "any" ? "any" : "all";
    this.visible = PAGE_SIZE;
    if (this.inputEl) this.inputEl.value = recipe.query;
    this.updateClearButton();
    if (this.isMobile()) this.setSideOpen(false);
    this.updateFilterButton();
    this.renderSide();
    void this.persist();
    this.recordHistoryNow();
    void this.runSearch();
  }

  private applyHistory(item: SearchHistoryItem): void {
    this.query = item.query;
    this.searchScope = item.scope;
    this.mode = item.mode;
    this.order = item.order;
    this.activeRecipeId = null;
    this.visible = PAGE_SIZE;
    if (this.inputEl) this.inputEl.value = item.query;
    this.updateClearButton();
    if (this.isMobile()) this.setSideOpen(false);
    this.updateFilterButton();
    this.recordHistoryNow();
    void this.persist();
    void this.runSearch();
  }

  private saveHistoryAsRecipe(item: SearchHistoryItem): void {
    this.query = item.query;
    this.searchScope = item.scope;
    this.mode = item.mode;
    this.order = item.order;
    this.activeRecipeId = null;
    this.visible = PAGE_SIZE;
    if (this.inputEl) this.inputEl.value = item.query;
    this.updateClearButton();
    if (this.isMobile()) this.setSideOpen(false);
    this.updateFilterButton();
    this.recordHistoryNow();
    void this.persist();
    void this.runSearch();
    this.openSaveBar();
  }

  private clearHistory(): void {
    if (this.history.length === 0) return;
    this.history = [];
    void this.persist();
    this.renderSide();
  }

  private removeHistoryItem(item: SearchHistoryItem): void {
    const key = this.historyKey(item);
    this.history = this.history.filter((h) => this.historyKey(h) !== key);
    void this.persist();
    this.renderSide();
  }

  private startRenameRecipe(recipe: Recipe): void {
    this.editingRecipeId = recipe.id;
    this.editingRecipeName = recipe.name;
    this.renderSide();
  }

  private cancelRenameRecipe(): void {
    this.editingRecipeId = null;
    this.editingRecipeName = "";
    this.renderSide();
  }

  private commitRenameRecipe(recipe: Recipe): void {
    const name = (this.editingRecipeName || "").trim().slice(0, 40);
    if (!name) {
      new Notice("视图名称不能为空");
      return;
    }
    const duplicate = this.recipes.find((r) => r.id !== recipe.id && r.name === name);
    if (duplicate) {
      new Notice(`已存在同名视图「${name}」，请换个名字`);
      return;
    }
    const oldName = recipe.name;
    recipe.name = name;
    this.editingRecipeId = null;
    this.editingRecipeName = "";
    void this.persist();
    this.updateHeadStats();
    this.renderSide();
    if (oldName !== name) new Notice(`已重命名为「${name}」`);
  }

  private removeRecipe(recipe: Recipe): void {
    if (this.editingRecipeId === recipe.id) {
      this.editingRecipeId = null;
      this.editingRecipeName = "";
    }
    this.recipes = this.recipes.filter((r) => r.id !== recipe.id);
    if (this.activeRecipeId === recipe.id) this.activeRecipeId = null;
    void this.persist();
    this.updateHeadStats();
    this.renderSide();
    new Notice(`已删除视图「${recipe.name}」`);
  }

  // ── 保存条（不弹模态，移动端也顺手）─────────────────────────

  private openSaveBar(): void {
    if (!this.query.trim() && !this.activeFormula) {
      new Notice("先输入关键词、套用模板或新建视图，再保存");
      this.focusInput();
      return;
    }
    this.saveOpen = true;
    const suggested = this.activeFormula
      ? this.editorName.trim() || this.defaultFormulaName(this.activeFormula)
      : defaultRecipeName(this.query, this.mode);
    this.saveDraft = this.matchingRecipe()?.name ?? suggested;
    this.renderSaveBar();
    const input = this.saveBarHost?.querySelector<HTMLInputElement>(".wb-sc__save-input");
    if (input) {
      input.focus();
      input.select();
    }
  }

  private closeSaveBar(): void {
    this.saveOpen = false;
    this.saveDraft = "";
    this.renderSaveBar();
  }

  private renderSaveBar(): void {
    const host = this.saveBarHost;
    if (!host) return;
    host.empty();
    if (!this.saveOpen) {
      host.setAttr("hidden", "true");
      return;
    }
    host.removeAttribute("hidden");
    const bar = host.createDiv({ cls: "wb-sc__savebar" });
    const input = bar.createEl("input", {
      cls: "wb-sc__save-input",
      attr: {
        type: "text",
        placeholder: "给这个视图起个名字",
        "aria-label": "视图名称",
        maxlength: "40",
      },
    });
    input.value = this.saveDraft;
    input.addEventListener("input", () => {
      this.saveDraft = input.value;
    });
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" && !evt.isComposing) {
        evt.preventDefault();
        this.saveCurrentRecipe();
      } else if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        this.closeSaveBar();
      }
    });
    const save = bar.createEl("button", {
      cls: "wb-sc__save-confirm",
      attr: { type: "button" },
    });
    const saveIco = save.createSpan({ cls: "wb-sc__btn-ico" });
    setIcon(saveIco, "check");
    save.createSpan({ text: "保存" });
    save.addEventListener("click", () => this.saveCurrentRecipe());

    const cancel = bar.createEl("button", {
      cls: "wb-sc__save-cancel",
      attr: { type: "button" },
    });
    cancel.createSpan({ text: "取消" });
    cancel.addEventListener("click", () => this.closeSaveBar());
  }

  private saveCurrentRecipe(): void {
    const query = this.query.trim();
    const formula = this.activeFormula ? cloneFormula(this.activeFormula) : undefined;
    if (!query && !formula) {
      new Notice("先输入关键词、套用模板或新建视图，再保存");
      this.closeSaveBar();
      this.focusInput();
      return;
    }
    const defaultName = formula ? (this.editorName.trim() || this.defaultFormulaName(formula)) : defaultRecipeName(query, this.mode);
    const name = (this.saveDraft || defaultName).trim().slice(0, 40);
    const existing = this.recipes.find((r) => r.name === name);
    if (existing) {
      existing.query = query;
      existing.formula = formula;
      existing.scope = this.searchScope;
      existing.mode = this.mode;
      existing.order = this.order;
      this.activeRecipeId = existing.id;
      new Notice(`已更新视图「${name}」`);
    } else {
      const recipe: Recipe = {
        id: `recipe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        query,
        scope: this.searchScope,
        mode: this.mode,
        order: this.order,
        ...(formula ? { formula } : {}),
      };
      this.recipes = [...this.recipes, recipe];
      this.activeRecipeId = recipe.id;
      new Notice(`已保存视图「${name}」`);
    }
    this.closeSaveBar();
    void this.persist();
    this.updateHeadStats();
    this.renderSide();
  }

  // ── 筛选与排序菜单 ───────────────────────────────────────────

  private openFilterMenu(anchor: HTMLElement): void {
    const folder = this.currentFolder();
    const items: MoreMenuItem[] = [
      {
        label: MODE_LABEL.full,
        icon: "search",
        group: "mode",
        checked: this.mode === "full",
        onClick: () => this.setMode("full"),
      },
      {
        label: MODE_LABEL.outline,
        icon: "list-tree",
        group: "mode",
        checked: this.mode === "outline",
        onClick: () => this.setMode("outline"),
      },
      {
        label: "全库",
        icon: "library",
        group: "scope",
        checked: this.searchScope === "all",
        onClick: () => this.setScope("all"),
      },
      {
        label: folder ? `当前目录：${folder}` : "当前笔记所在文件夹",
        icon: "folder",
        group: "scope",
        checked: this.searchScope === "folder",
        disabled: !folder,
        reason: "当前没有打开的笔记",
        onClick: () => this.setScope("folder"),
      },
      {
        label: ORDER_LABEL.relevance,
        icon: "sparkles",
        group: "order",
        checked: this.order === "relevance",
        onClick: () => this.setOrder("relevance"),
      },
      {
        label: ORDER_LABEL.updated,
        icon: "clock",
        group: "order",
        checked: this.order === "updated",
        onClick: () => this.setOrder("updated"),
      },
      {
        label: ORDER_LABEL.title,
        icon: "arrow-down-a-z",
        group: "order",
        checked: this.order === "title",
        onClick: () => this.setOrder("title"),
      },
    ];
    if (this.query.trim()) {
      items.push({
        label: "清空检索",
        icon: "x",
        group: "reset",
        onClick: () => this.clearQuery(),
      });
    }
    openMoreMenu(items, { anchorEl: anchor });
  }

  private setMode(mode: SearchMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.activeRecipeId = null;
    this.visible = PAGE_SIZE;
    this.updateFilterButton();
    this.renderSide();
    void this.persist();
    if (this.query.trim()) void this.runSearch();
    else this.updateSummaryAndResults();
  }

  private setScope(scope: SearchScope): void {
    if (scope === "folder" && !this.currentFolder()) {
      new Notice("当前没有打开的笔记，无法限定到当前目录");
      return;
    }
    if (this.searchScope === scope) return;
    this.searchScope = scope;
    this.activeRecipeId = null;
    this.visible = PAGE_SIZE;
    this.updateFilterButton();
    this.renderSide();
    void this.persist();
    if (this.query.trim()) void this.runSearch();
    else this.updateSummaryAndResults();
  }

  private setOrder(order: SearchOrder): void {
    if (this.order === order) return;
    this.order = order;
    this.activeRecipeId = null;
    this.updateFilterButton();
    this.renderSide();
    void this.persist();
    if (!this.loading && this.results.length > 0) {
      this.results = sortSearchHits(this.results, this.order);
      this.updateSummaryAndResults();
    }
  }

  private clearQuery(): void {
    this.query = "";
    this.activeFormula = null;
    this.activeRecipeId = null;
    this.visible = PAGE_SIZE;
    if (this.inputEl) this.inputEl.value = "";
    this.updateClearButton();
    this.results = [];
    this.loading = false;
    this.errorText = "";
    this.seq++;
    if (this.historyTimer !== null) {
      window.clearTimeout(this.historyTimer);
      this.historyTimer = null;
    }
    void this.persist();
    this.focusInput();
    this.updateAll();
  }

  private updateSummaryAndResults(): void {
    this.renderSummary();
    this.renderResults();
    this.updateHeadStats();
  }

  private formulaDocOf(doc: SearchDoc): FormulaDoc {
    const props = doc.props ?? {};
    const rawWords = props.words ?? props.word_count ?? props["字数"];
    let words: number | undefined;
    if (typeof rawWords === "number" && Number.isFinite(rawWords)) words = rawWords;
    else if (typeof rawWords === "string" && rawWords.trim() !== "" && Number.isFinite(Number(rawWords))) words = Number(rawWords);
    return {
      path: doc.path,
      basename: doc.basename,
      tags: doc.tags,
      props,
      mtime: doc.mtime,
      ...(words !== undefined ? { words } : {}),
    };
  }

  // ── 检索执行 ────────────────────────────────────────────────

  private async runSearch(): Promise<void> {
    const seq = ++this.seq;
    const raw = this.query.trim();
    const formula = this.activeFormula;
    this.parsed = parseSearchQuery(this.query);
    this.errorText = "";
    this.readFailures = 0;

    if (!raw && !formula) {
      this.loading = false;
      this.results = [];
      this.totalScanned = 0;
      this.durationMs = 0;
      this.updateAll();
      return;
    }

    if (raw && this.parsed.empty) {
      // 输入中的字段前缀 / 空短语 / 只写了错误条件：不读盘、不扫全库
      this.loading = false;
      this.results = [];
      this.totalScanned = 0;
      this.durationMs = 0;
      this.updateAll();
      return;
    }

    this.loading = true;
    this.visible = PAGE_SIZE;
    this.results = [];
    const hasQuery = raw.length > 0;
    const needContent = hasQuery ? needsSearchContent(this.parsed, this.mode) : false;
    this.loadingText = needContent ? "正在读取正文并检索…" : formula ? "正在按视图规则整理文件…" : "正在检索大纲与标签…";
    this.renderSummary();
    this.renderResults();
    this.updateHeadStats();

    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const allFiles = this.app.vault.getMarkdownFiles();
      const folder = this.searchScope === "folder" ? this.currentFolder() : null;
      const scoped = folder ? allFiles.filter((f) => f.path.startsWith(`${folder}/`)) : allFiles;

      if (needContent) {
        const toRead = scoped.filter((file) => {
          const cached = this.contentCache.get(file.path);
          return !cached || cached.mtime !== (file.stat?.mtime ?? 0);
        });
        for (let i = 0; i < toRead.length; i += READ_CONCURRENCY) {
          const batch = toRead.slice(i, i + READ_CONCURRENCY);
          await Promise.all(
            batch.map(async (file) => {
              const mtime = file.stat?.mtime ?? 0;
              try {
                const content = await this.app.vault.cachedRead(file);
                this.contentCache.set(file.path, { mtime, content });
                sharedSearchIndex.put(this.app.vault.adapter, file.path, mtime, content);
              } catch {
                this.readFailures++;
                this.contentCache.set(file.path, { mtime, content: "" });
              }
            }),
          );
          if (seq !== this.seq) return;
          if (toRead.length > 40 && i + READ_CONCURRENCY < toRead.length) {
            this.updateLoadingText(
              `正在读取正文 ${Math.min(toRead.length, i + READ_CONCURRENCY)} / ${toRead.length}…`,
            );
          }
        }
      }

      const hits: RankedSearchHit[] = [];
      for (const file of scoped) {
        const cache = this.app.metadataCache.getFileCache(file);
        const tags = (cache?.tags ?? [])
          .map((tag) => (typeof tag.tag === "string" ? tag.tag : ""))
          .filter((tag) => tag.length > 0);
        const headings = (cache?.headings ?? []).map((h) => ({
          level: typeof h.level === "number" ? h.level : 1,
          heading: typeof h.heading === "string" ? h.heading : "",
          line: typeof h.position?.start?.line === "number" ? h.position.start.line : 0,
        }));
        const content = needContent ? (this.contentCache.get(file.path)?.content ?? "") : "";
        const props = (cache?.frontmatter as Record<string, unknown> | undefined) ?? {};
        const doc: SearchDoc = {
          path: file.path,
          basename: file.basename || file.name.replace(/\.md$/i, ""),
          mtime: file.stat?.mtime ?? 0,
          tags,
          headings,
          content,
          props,
        };
        if (formula) {
          const ok = evaluateFormula(this.formulaDocOf(doc), formula);
          if (!ok) continue;
        }
        let score = 0;
        let headingHits: RankedSearchHit["headingHits"] = [];
        if (hasQuery) {
          const evaluated = evaluateSearchDoc(doc, this.parsed, this.mode);
          if (!evaluated.matched) continue;
          score = evaluated.score;
          headingHits = evaluated.headingHits;
        }
        const snippets =
          hasQuery && needContent && this.mode === "full" ? collectSnippets(doc, this.parsed, 2) : [];
        hits.push({ doc, score, headingHits, snippets });
      }
      if (seq !== this.seq) return;
      this.results = sortSearchHits(hits, this.order);
      this.totalScanned = scoped.length;
      this.durationMs = Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started));
      this.loading = false;
      this.updateAll();
      if (hasQuery) this.scheduleHistoryRecord(seq);
    } catch (error) {
      if (seq !== this.seq) return;
      this.loading = false;
      this.results = [];
      this.errorText = error instanceof Error ? error.message : String(error);
      this.updateAll();
    }
  }

  private updateLoadingText(text: string): void {
    this.loadingText = text;
    const el = this.resultsEl?.querySelector<HTMLElement>(".wb-sc__loading-text");
    if (el) el.textContent = text;
  }

  // ── 结果区渲染 ──────────────────────────────────────────────

  private renderSummary(): void {
    const el = this.summaryEl;
    if (!el) return;
    el.empty();
    const raw = this.query.trim();
    const formula = this.activeFormula;
    if (!raw && !formula) {
      el.setAttr("hidden", "true");
      return;
    }
    el.removeAttribute("hidden");
    el.setAttr("data-loading", this.loading ? "true" : "false");

    if (formula) {
      const banner = el.createDiv({ cls: "wb-sc__formula" });
      const ico = banner.createSpan({ cls: "wb-sc__formula-ico" });
      setIcon(ico, "filter");
      const text = banner.createSpan({ cls: "wb-sc__formula-text" });
      const activeRecipeName = this.recipes.find((r) => r.id === this.activeRecipeId)?.name;
      text.createSpan({
        cls: "wb-sc__formula-label",
        text: activeRecipeName ? `当前视图「${activeRecipeName}」：` : "当前视图：",
      });
      text.createSpan({ cls: "wb-sc__formula-desc", text: describeFormula(formula) });
      const clear = banner.createEl("button", {
        cls: "wb-sc__link-btn",
        attr: { type: "button", "aria-label": "清除当前视图", title: "清除当前视图" },
      });
      clear.textContent = "清除视图";
      clear.addEventListener("click", () => this.clearFormula());
    }

    const parsed = this.parsed;
    const queryWrap = el.createDiv({ cls: "wb-sc__summary-query" });
    const qIco = queryWrap.createSpan({ cls: "wb-sc__summary-ico" });
    setIcon(qIco, raw ? "search" : "filter");
    const summaryText = raw
      ? parsed.empty
        ? parsed.incomplete
          ? "继续输入字段值…"
          : "检索式不完整"
        : `关键词：${describeSearchQuery(parsed)}`
      : "按视图规则列出文件";
    queryWrap.createSpan({ cls: "wb-sc__summary-text", text: summaryText });
    if (raw && parsed.errors.length > 0) {
      const errEl = el.createDiv({ cls: "wb-sc__summary-errors", text: parsed.errors.join("；") });
      errEl.setAttr("role", "status");
    }
    const meta = el.createDiv({ cls: "wb-sc__summary-meta" });
    meta.setAttr("aria-live", "polite");
    if (this.loading) {
      meta.textContent = "正在检索…";
    } else if (this.errorText) {
      meta.textContent = "检索失败";
    } else if (raw && parsed.empty) {
      meta.textContent = parsed.incomplete ? "等待补全" : "请修正检索式";
    } else {
      const parts: string[] = [];
      parts.push(`命中 ${this.results.length} 篇`);
      parts.push(`检查 ${this.totalScanned} 篇`);
      if (formula) {
        const groups = new Set(this.results.map((hit) => groupKeyOf(this.formulaDocOf(hit.doc), formula)));
        parts.push(formula.groupBy === "none" ? "不分组" : `${groups.size} 组`);
        if (raw) parts.push("关键词 + 视图规则");
      }
      parts.push(`${this.durationMs} ms`);
      if (this.mode !== "full" && raw) parts.push(MODE_LABEL[this.mode]);
      if (this.order !== "relevance") parts.push(ORDER_LABEL[this.order]);
      if (this.searchScope === "folder") {
        const folder = this.currentFolder();
        parts.push(folder ? `目录 ${folder}` : "当前目录不可用（按全库）");
      }
      if (this.readFailures > 0) parts.push(`${this.readFailures} 篇读取失败`);
      meta.textContent = parts.join(" · ");
      if (this.results.length > 0) {
        const exportBtn = el.createEl("button", {
          cls: "wb-sc__link-btn",
          attr: { type: "button", "aria-label": "复制全部命中结果清单", title: "复制 Markdown 结果清单（当前全部命中）" },
        });
        exportBtn.textContent = `复制结果清单（${this.results.length}）`;
        exportBtn.addEventListener("click", () => {
          const lines = this.results.map((hit) => `- [${hit.doc.basename}](${hit.doc.path})`);
          void this.copyResultText(lines.join("\n"), `已复制 ${lines.length} 条命中结果`);
        });
      }
    }
    if (raw && !parsed.empty && parsed.terms.length > 1) {
      const chips = el.createDiv({ cls: "wb-sc__summary-chips" });
      for (const label of conditionChips(parsed)) {
        chips.createSpan({ cls: "wb-sc__chip", text: label });
      }
    }
  }

  private clearFormula(): void {
    this.activeFormula = null;
    this.activeRecipeId = null;
    void this.persist();
    this.updateAll();
    if (this.query.trim()) void this.runSearch();
  }

  private renderResults(opts: { focusIndex?: number } = {}): void {
    const el = this.resultsEl;
    if (!el) return;
    const previousScrollTop = this.contentEl.scrollTop;
    el.empty();
    const raw = this.query.trim();
    const formula = this.activeFormula;

    if (this.loading) {
      this.renderLoading(el);
      return;
    }
    if (this.errorText) {
      this.renderEmpty(
        el,
        "info",
        "检索失败",
        `读取或解析检索结果时出错：${this.errorText}`,
        [{ label: "重试", icon: "refresh-cw", onClick: () => void this.runSearch() }],
      );
      return;
    }
    if (!raw && !formula) {
      this.renderIntro(el);
      return;
    }
    if (raw && this.parsed.empty && this.parsed.incomplete) {
      this.renderEmpty(
        el,
        "search",
        "继续输入字段值",
        "现在是字段前缀，补全后就会开始检索。例如 tag:项目、h2:方法、title:关键词；也可以直接清空后输入关键词。",
        [{ label: "清空搜索", icon: "x", onClick: () => this.clearQuery() }],
      );
      return;
    }
    if (raw && this.parsed.empty) {
      this.renderEmpty(
        el,
        "search",
        "检索式不完整",
        this.parsed.errors.join("；") || "没有可用的检索条件，请补充关键词后重试。",
        [{ label: "清空搜索", icon: "x", onClick: () => this.clearQuery() }],
      );
      return;
    }
    if (this.results.length === 0) {
      const actions: { label: string; icon: string; onClick: () => void }[] = [];
      const needsBody = raw && this.parsed.terms.some((term) => term.field === "any" || term.field === "body");
      if (raw && this.mode === "outline" && needsBody) {
        actions.push({ label: "改为全文检索", icon: "search", onClick: () => this.setMode("full") });
      }
      if (formula) actions.push({ label: "清除视图", icon: "x", onClick: () => this.clearFormula() });
      actions.push({ label: "清空搜索", icon: "x", onClick: () => this.clearQuery() });
      this.renderEmpty(
        el,
        formula ? "filter" : "search",
        formula && !raw ? "这个视图没有筛出文件" : "没有找到匹配的文件",
        formula
          ? `当前视图规则：${describeFormula(formula)}${raw ? `；关键词：${describeSearchQuery(this.parsed)}` : ""}；共检查 ${this.totalScanned} 篇。可清除视图、换一个标签值，或放宽属性条件。`
          : `检索：${describeSearchQuery(this.parsed)}；共检查 ${this.totalScanned} 篇。可尝试减少条件、去掉排除词，或切换为全文检索。`,
        actions,
      );
      return;
    }

    const shown = this.results.slice(0, this.visible);
    if (formula) {
      let lastGroup: string | null = null;
      const groupCounts = new Map<string, number>();
      for (const hit of this.results.slice(0, this.visible)) {
        const key = groupKeyOf(this.formulaDocOf(hit.doc), formula);
        groupCounts.set(key, (groupCounts.get(key) ?? 0) + 1);
      }
      for (const hit of shown) {
        const key = groupKeyOf(this.formulaDocOf(hit.doc), formula);
        if (formula.groupBy !== "none" && key !== lastGroup) {
          lastGroup = key;
          const gh = el.createDiv({ cls: "wb-sc__group-head", attr: { role: "presentation" } });
          const gIco = gh.createSpan({ cls: "wb-sc__group-ico" });
          setIcon(gIco, formula.groupBy === "folder" ? "folder" : formula.groupBy === "tag" ? "tag" : "list");
          gh.createSpan({ cls: "wb-sc__group-name", text: key });
          gh.createSpan({ cls: "wb-sc__group-count", text: `${groupCounts.get(key) ?? 0} 篇` });
        }
        el.appendChild(this.buildHitCard(hit, el));
      }
    } else {
      for (const hit of shown) {
        el.appendChild(this.buildHitCard(hit, el));
      }
    }
    if (this.results.length > this.visible) {
      const foot = el.createDiv({ cls: "wb-sc__more-wrap" });
      const more = foot.createEl("button", {
        cls: "wb-sc__more-btn",
        attr: { type: "button" },
      });
      const ico = more.createSpan({ cls: "wb-sc__btn-ico" });
      setIcon(ico, "list-plus");
      more.createSpan({ text: `显示更多（还有 ${this.results.length - this.visible} 篇）` });
      more.addEventListener("click", () => {
        const previousCount = shown.length;
        this.visible += PAGE_SIZE;
        this.renderResults({ focusIndex: previousCount });
      });
    }
    if (opts.focusIndex !== undefined) {
      const focusIndex = opts.focusIndex;
      window.requestAnimationFrame(() => {
        this.contentEl.scrollTop = previousScrollTop;
        const titles = this.resultsEl?.querySelectorAll<HTMLButtonElement>(".wb-sc__hit-title") ?? [];
        const target = titles[focusIndex];
        if (!target) return;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      });
    }
  }

  private renderLoading(el: HTMLElement): void {
    const wrap = el.createDiv({ cls: "wb-sc__loading" });
    const line = wrap.createDiv({ cls: "wb-sc__loading-line" });
    const ico = line.createSpan({ cls: "wb-sc__loading-ico" });
    setIcon(ico, "loader-circle");
    line.createSpan({ cls: "wb-sc__loading-text", text: this.loadingText });
    for (let i = 0; i < 3; i++) {
      const sk = wrap.createDiv({ cls: "wb-sc__skeleton" });
      sk.createDiv({ cls: "wb-sc__skeleton-title" });
      sk.createDiv({ cls: "wb-sc__skeleton-line" });
      sk.createDiv({ cls: "wb-sc__skeleton-line wb-sc__skeleton-line--short" });
    }
  }

  private renderEmpty(
    el: HTMLElement,
    icon: string,
    title: string,
    sub: string,
    actions: { label: string; icon: string; onClick: () => void }[],
  ): void {
    const card = el.createDiv({ cls: "wb-sc__empty" });
    const ico = card.createSpan({ cls: "wb-sc__empty-ico" });
    setIcon(ico, icon);
    card.createDiv({ cls: "wb-sc__empty-title", text: title });
    card.createDiv({ cls: "wb-sc__empty-sub", text: sub });
    if (actions.length) {
      const acts = card.createDiv({ cls: "wb-sc__empty-actions" });
      for (const action of actions) {
        const btn = acts.createEl("button", {
          cls: "wb-sc__secondary-btn",
          attr: { type: "button" },
        });
        const bIco = btn.createSpan({ cls: "wb-sc__btn-ico" });
        setIcon(bIco, action.icon);
        btn.createSpan({ text: action.label });
        btn.addEventListener("click", action.onClick);
      }
    }
  }

  private renderIntro(el: HTMLElement): void {
    const card = el.createDiv({ cls: "wb-sc__intro" });
    const ico = card.createSpan({ cls: "wb-sc__intro-ico" });
    setIcon(ico, "list-tree");
    card.createDiv({ cls: "wb-sc__intro-title", text: "用规则拼出自己的视图" });
    card.createDiv({
      cls: "wb-sc__intro-sub",
      text: "检索台最初的想法：把标签、属性、字数、时间这些条件组合成一个视图，再按文件夹/标签/属性分组，像一页会自己更新的整理台。选模板或新建视图，保存后下次一键打开；找正文里的句子请用「高级搜索」。",
    });

    // ① 先试一个条件：点一下就能看到结果，降低第一次上手的门槛
    card.createDiv({ cls: "wb-sc__intro-label", text: "先试一个条件" });
    const samples = card.createDiv({ cls: "wb-sc__intro-samples" });
    const quickQueries: { query: string; hint: string }[] = [
      { query: "tag:项目", hint: "只看带 #项目 标签的文件" },
      { query: "title:计划", hint: "只搜标题里含「计划」的文件" },
      { query: "h2:方法", hint: "只搜二级大纲里含「方法」的文件" },
    ];
    for (const sample of quickQueries) {
      const btn = samples.createEl("button", {
        cls: "wb-sc__chip wb-sc__intro-sample",
        attr: { type: "button", title: sample.hint, "aria-label": `${sample.hint}：${sample.query}` },
      });
      const sIco = btn.createSpan({ cls: "wb-sc__btn-ico" });
      setIcon(sIco, "search");
      btn.createSpan({ text: sample.query });
      btn.addEventListener("click", () => this.applyQuickQuery(sample.query));
    }

    // ② 视图模板：按标签/属性筛查并分组，改一改就能另存成自己的视图
    card.createDiv({ cls: "wb-sc__intro-label", text: "或从视图模板开始（可保存为自己的视图）" });
    const actions = card.createDiv({ cls: "wb-sc__intro-actions" });
    for (const tpl of FORMULA_TEMPLATES) {
      const btn = actions.createEl("button", {
        cls: "wb-sc__secondary-btn",
        attr: { type: "button", title: tpl.desc },
      });
      const bIco = btn.createSpan({ cls: "wb-sc__btn-ico" });
      setIcon(bIco, tpl.icon);
      btn.createSpan({ text: tpl.name });
      btn.addEventListener("click", () => this.applyTemplate(tpl.formula, tpl.name));
    }
    const steps = card.createDiv({ cls: "wb-sc__steps" });
    ["选模板或新建视图", "改条件与分组", "保存后一键打开"].forEach((step, i) => {
      const item = steps.createSpan({ cls: "wb-sc__step" });
      item.createSpan({ cls: "wb-sc__step-no", text: String(i + 1) });
      item.createSpan({ text: step });
    });
  }

  private hitFirstLine(hit: RankedSearchHit): number | null {
    if (hit.snippets.length) return hit.snippets[0].line - 1;
    if (hit.headingHits.length) return hit.headingHits[0].line;
    return null;
  }

  /** 统一复制行为：走统一助手（异步剪贴板失败自动回退 textarea）；成功/失败都明确提示，不假装已复制。 */
  private async copyResultText(text: string, okMsg: string): Promise<void> {
    let copied = false;
    try {
      await copyToClipboard(text);
      copied = true;
    } catch {
      copied = false;
    }
    new Notice(copied ? okMsg : "复制失败：请检查剪贴板权限后重试");
  }

  private buildHitCard(hit: RankedSearchHit, parent: HTMLElement): HTMLElement {
    const doc = hit.doc;
    const card = parent.createDiv({ cls: "wb-sc__hit", attr: { role: "listitem" } });

    const head = card.createDiv({ cls: "wb-sc__hit-head" });
    const titleWrap = head.createDiv({ cls: "wb-sc__hit-titlewrap" });
    const titleBtn = titleWrap.createEl("button", {
      cls: "wb-sc__hit-title",
      attr: { type: "button", "aria-label": `打开 ${doc.basename}` },
    });
    const titleTerms = this.parsed.terms
      .filter((term) => !term.negated && (term.field === "any" || term.field === "title"))
      .map((term) => term.value);
    if (titleTerms.length > 0) {
      for (const seg of splitHighlight(doc.basename, titleTerms)) {
        if (seg.hit) titleBtn.createEl("mark", { cls: "wb-sc__mark", text: seg.text });
        else titleBtn.createSpan({ text: seg.text });
      }
    } else {
      titleBtn.textContent = doc.basename;
    }
    const firstLine = this.hitFirstLine(hit);
    titleBtn.addEventListener("click", () => this.openHit(hit, firstLine));
    titleWrap.createDiv({ cls: "wb-sc__hit-path", text: doc.path });

    const copyBtn = head.createEl("button", {
      cls: "wb-sc__open-btn",
      attr: { type: "button", "aria-label": `复制引用 ${doc.basename}`, title: "复制为双链引用" },
    });
    const copyIco = copyBtn.createSpan({ cls: "wb-sc__btn-ico" });
    setIcon(copyIco, "copy");
    copyBtn.createSpan({ text: "复制" });
    copyBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      void this.copyResultText(`[[${doc.path.replace(/\.md$/i, "")}]]`, `已复制引用：${doc.basename}`);
    });

    const openBtn = head.createEl("button", {
      cls: "wb-sc__open-btn",
      attr: { type: "button", "aria-label": `打开文件 ${doc.basename}` },
    });
    const openIco = openBtn.createSpan({ cls: "wb-sc__btn-ico" });
    setIcon(openIco, "arrow-up-right");
    openBtn.createSpan({ text: "打开" });
    openBtn.addEventListener("click", () => this.openHit(hit, firstLine));

    const meta = card.createDiv({ cls: "wb-sc__hit-meta" });
    meta.createSpan({ cls: "wb-sc__meta-item", text: formatDate(doc.mtime) });
    if (doc.headings.length > 0) {
      meta.createSpan({ cls: "wb-sc__meta-item", text: `${doc.headings.length} 个大纲` });
    }
    if (doc.content.length > 0) {
      meta.createSpan({ cls: "wb-sc__meta-item", text: `${doc.content.length} 字符` });
    }

    if (doc.tags.length > 0) {
      const tagWrap = card.createDiv({ cls: "wb-sc__tags" });
      for (const tag of doc.tags.slice(0, 4)) {
        tagWrap.createSpan({ cls: "wb-sc__tag", text: tag.startsWith("#") ? tag : `#${tag}` });
      }
      if (doc.tags.length > 4) {
        tagWrap.createSpan({ cls: "wb-sc__tag-more", text: `+${doc.tags.length - 4}` });
      }
    }

    if (hit.headingHits.length > 0) {
      const hWrap = card.createDiv({ cls: "wb-sc__headings" });
      const label = hWrap.createDiv({ cls: "wb-sc__headings-label" });
      const lIco = label.createSpan({ cls: "wb-sc__btn-ico" });
      setIcon(lIco, "list-tree");
      label.createSpan({ text: "命中大纲" });
      const list = hWrap.createDiv({ cls: "wb-sc__heading-list" });
      for (const h of hit.headingHits.slice(0, 3)) {
        const btn = list.createEl("button", {
          cls: "wb-sc__heading-hit",
          attr: { type: "button", title: `打开到第 ${h.line + 1} 行` },
        });
        btn.createSpan({ cls: "wb-sc__heading-level", text: `H${h.level}` });
        btn.createSpan({ cls: "wb-sc__heading-text", text: h.heading });
        btn.createSpan({ cls: "wb-sc__heading-line", text: `L${h.line + 1}` });
        btn.addEventListener("click", () => this.openHit(hit, h.line));
      }
    }

    if (hit.snippets.length > 0) {
      const snips = card.createDiv({ cls: "wb-sc__snippets" });
      const terms = highlightTerms(this.parsed);
      for (const snippet of hit.snippets) {
        const btn = snips.createEl("button", {
          cls: "wb-sc__snippet",
          attr: { type: "button", title: `打开到第 ${snippet.line} 行` },
        });
        btn.createSpan({ cls: "wb-sc__snippet-line", text: `L${snippet.line}` });
        const textEl = btn.createSpan({ cls: "wb-sc__snippet-text" });
        for (const seg of splitHighlight(snippet.text, terms)) {
          if (seg.hit) {
            textEl.createEl("mark", { cls: "wb-sc__mark", text: seg.text });
          } else {
            textEl.createSpan({ text: seg.text });
          }
        }
        btn.addEventListener("click", () => this.openHit(hit, snippet.line - 1));
      }
    }

    return card;
  }

  private openHit(hit: RankedSearchHit, zeroBasedLine: number | null): void {
    const file = this.app.vault.getAbstractFileByPath(hit.doc.path) as TFile | null;
    if (!file) {
      new Notice(`找不到文件：${hit.doc.path}`);
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    const openState =
      zeroBasedLine !== null && zeroBasedLine >= 0
        ? ({ eState: { line: zeroBasedLine, ch: 0 } } as never)
        : undefined;
    void leaf.openFile(file, openState);
  }
}