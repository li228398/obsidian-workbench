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

import { ItemView, Notice, setIcon, type TFile, type WorkspaceLeaf } from "obsidian";
import { mountHeadCard, type HeadCardHandle } from "../../core/ui/head-card.ts";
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
}

interface SearchConsolePersist {
  query: string;
  scope: SearchScope;
  mode: SearchMode;
  order: SearchOrder;
  recipes: Recipe[];
  history: SearchHistoryItem[];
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
  full: "全文与大纲",
  outline: "仅标题与大纲",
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
  if (!name || !query.trim()) return null;
  const scope: SearchScope = raw.scope === "folder" ? "folder" : "all";
  const mode: SearchMode = raw.mode === "outline" ? "outline" : "full";
  const order: SearchOrder = raw.order === "updated" || raw.order === "title" ? raw.order : "relevance";
  const id = typeof raw.id === "string" && raw.id ? raw.id : `recipe-${Math.random().toString(36).slice(2, 10)}`;
  return { id, name, query, scope, mode, order };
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
  if (!clean) return "未命名检索式";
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
  private query = "";
  private searchScope: SearchScope = "all";
  private mode: SearchMode = "full";
  private order: SearchOrder = "relevance";
  private recipes: Recipe[] = [];
  private history: SearchHistoryItem[] = [];
  private activeRecipeId: string | null = null;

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
    this.setSideOpen(false);
    this.loadPersisted();

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        this.contentCache.delete(file.path);
        this.scheduleRefresh();
      }),
    );
    this.registerEvent(this.app.vault.on("create", () => this.scheduleRefresh()));
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.contentCache.delete(file.path);
        this.scheduleRefresh();
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.contentCache.delete(oldPath);
        this.contentCache.delete(file.path);
        this.scheduleRefresh();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.searchScope === "folder" && this.query.trim()) this.scheduleSearch(160);
      }),
    );
    this.registerDomEvent(document, "keydown", (evt) => this.onWindowKeydown(evt));
    this.registerDomEvent(window, "resize", () => {
      if (!this.isMobile() && this.sideOpen) this.setSideOpen(false);
    });

    this.renderShell();
    this.inputEl!.value = this.query;
    this.updateAll();
    if (this.query.trim()) void this.runSearch();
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
  }

  private async persist(): Promise<void> {
    const payload: SearchConsolePersist = {
      query: this.query,
      scope: this.searchScope,
      mode: this.mode,
      order: this.order,
      recipes: this.recipes,
      history: this.history,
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
    this.setSideOpen(false);

    const head = mountHeadCard(root, {
      title: "检索台",
      subtitle: "统一检索正文、标题、大纲与标签；常用检索式可保存为视图配方，一键复用",
      stats: [
        { label: "笔记总数", value: "…" },
        { label: "命中文件", value: "—" },
        { label: "已存检索式", value: "0" },
      ],
      withActions: (actions) => {
        const save = actions.createEl("button", {
          cls: "wb-sc__save-btn",
          attr: { type: "button", "aria-label": "保存当前检索式为常用检索式" },
        });
        const saveIco = save.createSpan({ cls: "wb-sc__btn-ico" });
        setIcon(saveIco, "bookmark-plus");
        save.createSpan({ cls: "wb-sc__btn-label", text: "保存检索式" });
        save.addEventListener("click", () => this.openSaveBar());

        const refresh = actions.createEl("button", {
          cls: "wb-sc__icon-btn",
          attr: { type: "button", "aria-label": "刷新检索结果", title: "刷新检索结果" },
        });
        setIcon(refresh, "refresh-cw");
        refresh.addEventListener("click", () => {
          this.contentCache.clear();
          if (this.query.trim()) void this.runSearch();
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
        "aria-label": "打开检索式库",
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
        placeholder: "检索全库…  支持 tag: path: heading: h2: 与 -排除",
        "aria-label": "检索全库",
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
      if (evt.key === "Enter") {
        evt.preventDefault();
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = null;
        void this.persist();
        void this.runSearch().then(() => this.recordHistoryNow());
      } else if (evt.key === "Escape" && input.value) {
        evt.preventDefault();
        evt.stopPropagation();
        this.clearQuery();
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

    this.saveBarHost = root.createDiv({ cls: "wb-sc__savebar-host" });
    this.saveBarHost.setAttr("hidden", "true");

    const body = root.createDiv({ cls: "wb-sc__body" });
    this.backdropEl = root.createDiv({ cls: "wb-sc__backdrop" });
    this.backdropEl.addEventListener("click", () => this.setSideOpen(false));

    this.sideEl = body.createEl("aside", { cls: "wb-sc__side" });

    const main = body.createDiv({ cls: "wb-sc__main" });
    this.summaryEl = main.createDiv({ cls: "wb-sc__summary" });
    this.resultsEl = main.createDiv({ cls: "wb-sc__results", attr: { role: "list" } });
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
  }

  // ── 左卡：检索式库 + 语法速查 ────────────────────────────────

  private matchingRecipe(): Recipe | null {
    const query = this.query.trim();
    if (!query) return null;
    return (
      this.recipes.find(
        (r) =>
          r.query.trim() === query &&
          r.scope === this.searchScope &&
          r.mode === this.mode &&
          r.order === this.order,
      ) ?? null
    );
  }

  private renderSide(): void {
    const side = this.sideEl;
    if (!side) return;
    side.empty();
    const activeId = this.matchingRecipe()?.id ?? this.activeRecipeId;

    const head = side.createDiv({ cls: "wb-sc__side-head" });
    const titleWrap = head.createDiv({ cls: "wb-sc__side-titlewrap" });
    titleWrap.createDiv({ cls: "wb-sc__side-title", text: "检索式库" });
    titleWrap.createDiv({
      cls: "wb-sc__side-sub",
      text: this.recipes.length ? `${this.recipes.length} 条已保存配方` : "保存常用检索，下次一键复用",
    });
    const close = head.createEl("button", {
      cls: "wb-sc__icon-btn wb-sc__side-close",
      attr: { type: "button", "aria-label": "关闭检索式库" },
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.setSideOpen(false));

    const list = side.createDiv({ cls: "wb-sc__recipes" });
    if (this.recipes.length === 0) {
      list.createDiv({
        cls: "wb-sc__side-empty",
        text: "还没有保存的检索式。输入检索式后点右上角「保存检索式」，即可沉淀为常用视图配方。",
      });
    } else {
      for (const recipe of this.recipes) {
        const row = list.createDiv({ cls: "wb-sc__recipe" });
        const isActive = recipe.id === activeId;
        row.setAttr("data-active", isActive ? "true" : "false");

        const mainBtn = row.createEl("button", {
          cls: "wb-sc__recipe-main",
          attr: {
            type: "button",
            "aria-label": `应用检索式 ${recipe.name}`,
            title: `${recipe.name}\n${recipe.query}`,
          },
        });
        const ico = mainBtn.createSpan({ cls: "wb-sc__recipe-ico" });
        setIcon(ico, isActive ? "bookmark-check" : "bookmark");
        const text = mainBtn.createSpan({ cls: "wb-sc__recipe-text" });
        text.createSpan({ cls: "wb-sc__recipe-name", text: recipe.name });
        const meta = `${MODE_LABEL[recipe.mode]} · ${ORDER_LABEL[recipe.order]}`;
        text.createSpan({ cls: "wb-sc__recipe-query", text: `${recipe.query}  ·  ${meta}` });
        mainBtn.addEventListener("click", () => this.applyRecipe(recipe));

        const del = row.createEl("button", {
          cls: "wb-sc__recipe-del",
          attr: { type: "button", "aria-label": `删除检索式 ${recipe.name}`, title: "删除检索式" },
        });
        setIcon(del, "x");
        del.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.removeRecipe(recipe);
        });
      }
    }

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
            "aria-label": `将「${item.query}」保存为检索式`,
            title: "保存为检索式",
          },
        });
        setIcon(saveBtn, "bookmark-plus");
        saveBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.saveHistoryAsRecipe(item);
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
    this.searchScope = recipe.scope;
    this.mode = recipe.mode;
    this.order = recipe.order;
    this.activeRecipeId = recipe.id;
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

  private removeRecipe(recipe: Recipe): void {
    this.recipes = this.recipes.filter((r) => r.id !== recipe.id);
    if (this.activeRecipeId === recipe.id) this.activeRecipeId = null;
    void this.persist();
    this.updateHeadStats();
    this.renderSide();
    new Notice(`已删除检索式「${recipe.name}」`);
  }

  // ── 保存条（不弹模态，移动端也顺手）─────────────────────────

  private openSaveBar(): void {
    if (!this.query.trim()) {
      new Notice("先输入检索式，再保存为常用配方");
      this.focusInput();
      return;
    }
    this.saveOpen = true;
    this.saveDraft = this.matchingRecipe()?.name ?? defaultRecipeName(this.query, this.mode);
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
        placeholder: "给这条检索式起个名字",
        "aria-label": "检索式名称",
        maxlength: "40",
      },
    });
    input.value = this.saveDraft;
    input.addEventListener("input", () => {
      this.saveDraft = input.value;
    });
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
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
    if (!query) {
      new Notice("先输入检索式，再保存为常用配方");
      this.closeSaveBar();
      this.focusInput();
      return;
    }
    const name = (this.saveDraft || defaultRecipeName(query, this.mode)).trim().slice(0, 40);
    const existing = this.recipes.find((r) => r.name === name);
    if (existing) {
      existing.query = query;
      existing.scope = this.searchScope;
      existing.mode = this.mode;
      existing.order = this.order;
      this.activeRecipeId = existing.id;
      new Notice(`已更新检索式「${name}」`);
    } else {
      const recipe: Recipe = {
        id: `recipe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        query,
        scope: this.searchScope,
        mode: this.mode,
        order: this.order,
      };
      this.recipes = [...this.recipes, recipe];
      this.activeRecipeId = recipe.id;
      new Notice(`已保存检索式「${name}」`);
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

  // ── 检索执行 ────────────────────────────────────────────────

  private async runSearch(): Promise<void> {
    const seq = ++this.seq;
    const raw = this.query.trim();
    this.parsed = parseSearchQuery(this.query);
    this.errorText = "";
    this.readFailures = 0;

    if (!raw) {
      this.loading = false;
      this.results = [];
      this.totalScanned = 0;
      this.durationMs = 0;
      this.updateAll();
      return;
    }

    if (this.parsed.empty) {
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
    const needContent = needsSearchContent(this.parsed, this.mode);
    this.loadingText = needContent ? "正在读取正文并检索…" : "正在检索大纲与标签…";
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
        const doc: SearchDoc = {
          path: file.path,
          basename: file.basename || file.name.replace(/\.md$/i, ""),
          mtime: file.stat?.mtime ?? 0,
          tags,
          headings,
          content,
        };
        const evaluated = evaluateSearchDoc(doc, this.parsed, this.mode);
        if (!evaluated.matched) continue;
        const snippets =
          needContent && this.mode === "full" ? collectSnippets(doc, this.parsed, 2) : [];
        hits.push({
          doc,
          score: evaluated.score,
          headingHits: evaluated.headingHits,
          snippets,
        });
      }
      if (seq !== this.seq) return;
      this.results = sortSearchHits(hits, this.order);
      this.totalScanned = scoped.length;
      this.durationMs = Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started));
      this.loading = false;
      this.updateAll();
      this.scheduleHistoryRecord(seq);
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
    if (!raw) {
      el.setAttr("hidden", "true");
      return;
    }
    el.removeAttribute("hidden");
    el.setAttr("data-loading", this.loading ? "true" : "false");
    const parsed = this.parsed;
    const queryWrap = el.createDiv({ cls: "wb-sc__summary-query" });
    const qIco = queryWrap.createSpan({ cls: "wb-sc__summary-ico" });
    setIcon(qIco, "search");
    const emptySummary = parsed.empty
      ? parsed.incomplete
        ? "继续输入字段值…"
        : "检索式不完整"
      : `检索：${describeSearchQuery(parsed)}`;
    queryWrap.createSpan({
      cls: "wb-sc__summary-text",
      text: emptySummary,
    });
    if (parsed.errors.length > 0) {
      const errEl = el.createDiv({ cls: "wb-sc__summary-errors", text: parsed.errors.join("；") });
      errEl.setAttr("role", "status");
    }
    const meta = el.createDiv({ cls: "wb-sc__summary-meta" });
    meta.setAttr("aria-live", "polite");
    if (this.loading) {
      meta.textContent = "正在检索…";
    } else if (this.errorText) {
      meta.textContent = "检索失败";
    } else if (parsed.empty) {
      meta.textContent = parsed.incomplete ? "等待补全" : "请修正检索式";
    } else {
      const parts: string[] = [];
      parts.push(`命中 ${this.results.length} 篇`);
      parts.push(`检索 ${this.totalScanned} 篇`);
      parts.push(`${this.durationMs} ms`);
      if (this.mode !== "full") parts.push(MODE_LABEL[this.mode]);
      if (this.order !== "relevance") parts.push(ORDER_LABEL[this.order]);
      if (this.searchScope === "folder") {
        const folder = this.currentFolder();
        parts.push(folder ? `目录 ${folder}` : "当前目录不可用（按全库）");
      }
      if (this.readFailures > 0) parts.push(`${this.readFailures} 篇读取失败`);
      meta.textContent = parts.join(" · ");
    }
    // 条件胶囊在摘要底部给出可读拆解（多条件时帮助校验 OR/排除）
    if (!parsed.empty && parsed.terms.length > 1) {
      const chips = el.createDiv({ cls: "wb-sc__summary-chips" });
      for (const label of conditionChips(parsed)) {
        chips.createSpan({ cls: "wb-sc__chip", text: label });
      }
    }
  }

  private renderResults(): void {
    const el = this.resultsEl;
    if (!el) return;
    el.empty();
    const raw = this.query.trim();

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
    if (!raw) {
      this.renderIntro(el);
      return;
    }
    if (this.parsed.empty && this.parsed.incomplete) {
      this.renderEmpty(
        el,
        "search",
        "继续输入字段值",
        "现在是字段前缀，补全后就会开始检索。例如 tag:项目、h2:方法、title:关键词；也可以直接清空后输入关键词。",
        [{ label: "清空搜索", icon: "x", onClick: () => this.clearQuery() }],
      );
      return;
    }
    if (this.parsed.empty) {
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
      const needsBody = this.parsed.terms.some((term) => term.field === "any" || term.field === "body");
      if (this.mode === "outline" && needsBody) {
        actions.push({ label: "改为全文检索", icon: "search", onClick: () => this.setMode("full") });
      }
      actions.push({ label: "清空搜索", icon: "x", onClick: () => this.clearQuery() });
      this.renderEmpty(
        el,
        "search",
        "没有找到匹配的文件",
        `检索：${describeSearchQuery(this.parsed)}；共检查 ${this.totalScanned} 篇。可尝试减少条件、去掉排除词，或切换为全文检索。`,
        actions,
      );
      return;
    }

    const shown = this.results.slice(0, this.visible);
    for (const hit of shown) {
      el.appendChild(this.buildHitCard(hit, el));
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
        this.visible += PAGE_SIZE;
        this.renderResults();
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
    setIcon(ico, "search");
    card.createDiv({ cls: "wb-sc__intro-title", text: "开始检索你的知识库" });
    card.createDiv({
      cls: "wb-sc__intro-sub",
      text: "输入关键词即可同时检索正文、标题、大纲与标签；空格表示同时满足，OR 表示任一，- 前缀表示排除。左侧「语法速查」可点选插入字段。",
    });
    const actions = card.createDiv({ cls: "wb-sc__intro-actions" });
    const starters = [
      { label: "按标签检索", icon: "tags", token: "tag:" },
      { label: "按大纲检索", icon: "list-tree", token: "h2:" },
      { label: "精确短语", icon: "quote", token: '""' },
    ];
    for (const starter of starters) {
      const btn = actions.createEl("button", {
        cls: "wb-sc__secondary-btn",
        attr: { type: "button" },
      });
      const bIco = btn.createSpan({ cls: "wb-sc__btn-ico" });
      setIcon(bIco, starter.icon);
      btn.createSpan({ text: starter.label });
      btn.addEventListener("click", () => this.insertIntoQuery(starter.token));
    }
    const example = card.createDiv({ cls: "wb-sc__intro-example" });
    example.createSpan({ cls: "wb-sc__hint-token", text: "h2:方法 path:笔记 -草稿" });
    example.createSpan({ cls: "wb-sc__hint-desc", text: "字段组合示例" });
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
    const firstLine = hit.snippets.length
      ? hit.snippets[0].line - 1
      : hit.headingHits.length
        ? hit.headingHits[0].line
        : null;
    titleBtn.addEventListener("click", () => this.openHit(hit, firstLine));
    titleWrap.createDiv({ cls: "wb-sc__hit-path", text: doc.path });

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