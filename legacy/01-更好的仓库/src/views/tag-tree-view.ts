// 标签树视图 v3（豆包工作 2027-01-01 重构）
//
// 旧版「独有/全部 + 净变动 + 历史字数」整体退役，本文件是新的干净实现：
//   · 模式一：增强文件夹式标签树（#层级 徽标、X/Z、字数 W、直属 N；文件其他标签渐进收进 i 图标）
//   · 模式二：局部关系（当前笔记的标签 → 各标签下的同标签笔记），同一注册视图内切换
//   · 口径、去重、字数格式全部在 core/tag-tree-model.ts 中，视图只做交互与 DOM
//
// 红线：不写 !important、不写内联 style、不拉 git 历史、字数快照只进视图时算一次。

import { ItemView, WorkspaceLeaf, setIcon, TFile, Menu, Notice } from "obsidian";
import type VaultChangelog from "../main";
import { getNoteTags } from "../reading-status";
import { promptText, runBulkAction } from "../ui/prop-bulk-actions";
import { openKeyBatchRenameModal } from "../ui/key-batch-rename-modal";
import { openBulkPropsFor } from "../ui/bulk-props-modal";
import { buildEmptyState } from "../ui/empty-state";
import {
  buildTagTreeModel,
  collectAncestors,
  countNoteChars,
  flattenSkipRoots,
  formatCount,
  formatRatio,
  formatWordCount,
  isIgnoredTag,
  normalizeIgnoreRule,
  normalizeTag,
  outsideTags,
  renameTagRules,
  sortTagNodes,
  tagRootOf,
  type TagFileInput,
  type TagTreeNode,
  type TagTreeModel,
  type TagTreeSortMode,
} from "../core/tag-tree-model";

export const TAG_TREE_VIEW_TYPE = "vault-changelog-tag-tree";

type ViewMode = "tree" | "local";

interface WordCacheEntry {
  mtime: number;
  size: number;
  words: number;
}

/** 字数快照缓存（模块级）：按 mtime/size 校验；停留期间不实时刷新，仅 onOpen / 手动刷新时更新。 */
const WORD_CACHE = new Map<string, WordCacheEntry>();
const PREFS_KEY = "wb-tag-tree-v3-ui";
const BRANCH_CAP = 50;
const DEFAULT_IGNORE_TAGS = ["高亮块*"];
const DND_FILE_MIME = "application/x-wb-tagtree-file";
const DND_TAG_MIME = "application/x-wb-tagtree-tag";

type DragPayload =
  | { type: "file"; path: string }
  | { type: "tag"; tag: string };

/** 放置目标接受哪类拖拽内容：文件夹两者都收，未分类只收文件，根汇总只收标签，直属文件组只收文件。 */
type DropAccept = "both" | "file" | "tag";

interface UiPrefs {
  mode?: ViewMode;
  sort?: TagTreeSortMode;
  expandedDeep?: string[];
  expandedBig?: string[];
  expandedDirect?: string[];
  collapsedDirect?: string[];
  untaggedOpen?: boolean;
  untaggedTouched?: boolean;
}

interface ViewAnchor {
  key: string;
  offset: number;
  fallbackKeys: string[];
  hadFocus: boolean;
}

function loadPrefs(): UiPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as UiPrefs;
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

function savePrefs(p: UiPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* 无 localStorage 时忽略，仅本次会话生效 */
  }
}

function cssEscape(v: string): string {
  const w = window as unknown as { CSS?: { escape?: (s: string) => string } };
  return w.CSS?.escape ? w.CSS.escape(v) : v.replace(/["\\]/g, "\\$&");
}

export class TagTreeView extends ItemView {
  plugin: VaultChangelog;
  private rootEl: HTMLElement | null = null;
  private unsub: (() => void) | null = null;
  private closed = false;
  private renderTimer: number | null = null;
  private rendering = false;
  private pendingRefresh = false;
  private forceNext = true;
  private dataDirty = true;
  private lastStoreSignal = 0;
  private lastSig = "";
  private wordsRevision = 0;
  private pendingWordForce = false;

  // 视图状态
  private mode: ViewMode = "tree";
  private sortMode: TagTreeSortMode = "name";
  private filterText = "";
  private searchEl: HTMLInputElement | null = null;
  private searchComposing = false;
  private pinnedPath: string | null = null;
  private highlightTag: string | null = null;

  // 折叠 / 展开状态
  private collapsed = new Set<string>();
  private expandedDeep = new Set<string>();
  private expandedBig = new Set<string>();
  private expandedDirect = new Set<string>();
  private collapsedDirect = new Set<string>();
  private untaggedOpen = false;
  private untaggedTouched = false;
  private specialPanelOpen = false;
  private lastDragEndAt = 0;

  // 多选批量
  private batchMode = false;
  private selectedTags = new Set<string>();

  // 数据
  private wordsReady = false;
  private wordsLoading = false;
  private model: TagTreeModel | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: VaultChangelog) {
    super(leaf);
    this.plugin = plugin;
    this.collapsed = new Set(plugin.settings.tagTreeCollapsedKeys ?? []);
    const prefs = loadPrefs();
    if (prefs.mode === "tree" || prefs.mode === "local") this.mode = prefs.mode;
    if (prefs.sort === "name" || prefs.sort === "files" || prefs.sort === "words") {
      this.sortMode = prefs.sort;
    }
    this.expandedDeep = new Set(prefs.expandedDeep ?? []);
    this.expandedBig = new Set(prefs.expandedBig ?? []);
    this.expandedDirect = new Set(prefs.expandedDirect ?? []);
    this.collapsedDirect = new Set(prefs.collapsedDirect ?? []);
    this.untaggedOpen = !!prefs.untaggedOpen;
    this.untaggedTouched = prefs.untaggedTouched === true;
  }

  getViewType(): string {
    return TAG_TREE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "标签树浏览器";
  }

  getIcon(): string {
    return "list-tree";
  }

  private get skipRoots(): Set<string> {
    const list = this.plugin.settings.tagTreeSkipRoots;
    return new Set(Array.isArray(list) ? list.map((s) => String(s).trim()).filter(Boolean) : []);
  }

  private get ignoreRoots(): string[] {
    const list = this.plugin.settings.tagTreeIgnoreTags;
    // 默认高亮块*（前缀忽略：高亮块/xx、高亮块摘录都命中）；设置里明确清空成 [] 时尊重用户。
    const arr = Array.isArray(list) ? list : DEFAULT_IGNORE_TAGS;
    return arr.map((s) => normalizeTag(String(s))).filter(Boolean);
  }

  private get branchCap(): number {
    const v = this.plugin.settings.tagTreeBranchCap;
    return typeof v === "number" && v > 0 ? v : BRANCH_CAP;
  }

  private persistCollapsed(): void {
    this.plugin.settings.tagTreeCollapsedKeys = [...this.collapsed];
    void this.plugin.saveSettings();
  }

  private persistUi(): void {
    savePrefs({
      mode: this.mode,
      sort: this.sortMode,
      expandedDeep: [...this.expandedDeep].slice(-500),
      expandedBig: [...this.expandedBig].slice(-500),
      expandedDirect: [...this.expandedDirect].slice(-500),
      collapsedDirect: [...this.collapsedDirect].slice(-500),
      untaggedOpen: this.untaggedOpen,
      untaggedTouched: this.untaggedTouched,
    });
  }

  async onOpen(): Promise<void> {
    this.closed = false;
    const host = this.contentEl;
    host.addClass("wtt-host");
    this.rootEl = host.createDiv({ cls: "wtt-root" });
    this.rootEl.createDiv({ cls: "wtt-skeleton" });
    this.wordsReady = false;
    this.dataDirty = true;
    this.forceNext = true;
    this.lastStoreSignal = this.plugin.store.getState().refreshSignal;
    this.unsub = this.plugin.store.subscribe((state: { refreshSignal: number }) => {
      if (state.refreshSignal === this.lastStoreSignal) return;
      this.lastStoreSignal = state.refreshSignal;
      this.markDirty();
    });
    const markDirty = (): void => this.markDirty();
    this.registerEvent(this.app.vault.on("rename", markDirty));
    this.registerEvent(this.app.vault.on("create", markDirty));
    this.registerEvent(this.app.vault.on("delete", markDirty));
    let mcTimer: number | null = null;
    this.registerEvent(
      this.app.metadataCache.on("changed", () => {
        if (mcTimer !== null) return;
        mcTimer = window.setTimeout(() => {
          mcTimer = null;
          this.dataDirty = true;
          this.plugin.store.refresh();
          this.refresh();
        }, 1000);
      }),
    );
    const onActiveFile = (): void => {
      if (this.mode === "local" && !this.pinnedPath) {
        this.forceNext = true;
        this.refresh();
      }
    };
    this.registerEvent(this.app.workspace.on("active-leaf-change", onActiveFile));
    this.registerEvent(this.app.workspace.on("file-open", onActiveFile));
    this.refresh(0);
    void this.refreshWords(false);
  }

  /** 库里文件 / 标签变化时只标脏并重算，不在每次渲染前全库扫标签。 */
  private markDirty(delay = 180): void {
    this.dataDirty = true;
    this.refresh(delay);
  }

  async onClose(): Promise<void> {
    this.closed = true;
    this.unsub?.();
    this.unsub = null;
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.rootEl = null;
    this.contentEl.removeClass("wtt-host");
  }

  /** 进入视图 / 手动刷新时重算字数：仅重读缺失或 mtime/size 变化的文件；手动刷新重读全部。 */
  private async refreshWords(forceAll: boolean): Promise<void> {
    if (this.wordsLoading) {
      if (forceAll) this.pendingWordForce = true;
      return;
    }
    this.wordsLoading = true;
    this.pendingWordForce = false;
    try {
      const files = this.app.vault.getMarkdownFiles();
      const live = new Set(files.map((f) => f.path));
      for (const p of Array.from(WORD_CACHE.keys())) {
        if (!live.has(p)) WORD_CACHE.delete(p);
      }
      const todo = files.filter((f) => {
        const c = WORD_CACHE.get(f.path);
        return forceAll || !c || c.mtime !== f.stat.mtime || c.size !== f.stat.size;
      });
      const CHUNK = 24;
      for (let i = 0; i < todo.length; i += CHUNK) {
        if (this.closed) break;
        const part = todo.slice(i, i + CHUNK);
        await Promise.all(
          part.map(async (f) => {
            try {
              const text = await this.app.vault.cachedRead(f);
              WORD_CACHE.set(f.path, {
                mtime: f.stat.mtime,
                size: f.stat.size,
                words: countNoteChars(text),
              });
            } catch {
              WORD_CACHE.set(f.path, {
                mtime: f.stat.mtime,
                size: f.stat.size,
                words: 0,
              });
            }
          }),
        );
      }
    } finally {
      this.wordsLoading = false;
    }
    if (this.closed) return;
    if (this.pendingWordForce) {
      this.pendingWordForce = false;
      void this.refreshWords(true);
      return;
    }
    this.wordsReady = true;
    this.wordsRevision += 1;
    this.forceNext = true;
    this.refresh(0);
  }

  private refresh(delay = 180): void {
    const root = this.rootEl;
    if (!root) return;
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this.renderTimer = window.setTimeout(() => {
      this.renderTimer = null;
      if (this.rendering) {
        this.pendingRefresh = true;
        return;
      }
      void this.doRender(root);
    }, delay);
  }

  /** 只拼 UI / 设置等轻量状态；文件与标签数据变化靠 dataDirty 标脏，避免每次渲染全库扫一遍标签。 */
  private inputSignature(): string {
    return [
      this.mode,
      this.sortMode,
      this.pinnedPath ?? "",
      this.filterText,
      this.batchMode ? "b1" : "b0",
      [...this.selectedTags].sort().join(","),
      [...this.collapsed].sort().join(","),
      [...this.expandedDeep].sort().join(","),
      [...this.expandedBig].sort().join(","),
      [...this.expandedDirect].sort().join(","),
      [...this.collapsedDirect].sort().join(","),
      this.untaggedOpen ? "u1" : "u0",
      this.specialPanelOpen ? "s1" : "s0",
      this.ignoreRoots.join(","),
      [...this.skipRoots].sort().join(","),
      this.wordsReady ? `w${this.wordsRevision}` : "w0",
    ].join("~");
  }

  private async doRender(root: HTMLElement): Promise<void> {
    if (this.closed || !this.rootEl) return;
    try {
      const mc = this.app.metadataCache as unknown as { isIndexing?: () => boolean };
      if (mc.isIndexing && mc.isIndexing()) {
        if (this.renderTimer === null) {
          this.renderTimer = window.setTimeout(() => {
            this.renderTimer = null;
            if (!this.closed && this.rootEl) void this.doRender(root);
          }, 500);
        }
        return;
      }
    } catch {
      /* noop */
    }
    const sig = this.inputSignature();
    if (!this.forceNext && !this.dataDirty && sig === this.lastSig) return;
    this.forceNext = false;
    this.dataDirty = false;
    this.lastSig = sig;
    this.rendering = true;
    const scrollTop = root.scrollTop;
    const anchor = this.captureAnchor(root);
    const activeEl = document.activeElement as HTMLElement | null;
    const activeAction = activeEl?.dataset?.action || "";
    try {
      this.model = this.buildModel();
      const host = root.ownerDocument.createElement("div");
      host.className = "wtt-render-host";
      this.render(host);
      if (this.closed || !this.rootEl) return;
      if (this.searchComposing) {
        this.forceNext = true;
        return;
      }
      const activeNow = document.activeElement as HTMLInputElement | null;
      const hadSearchFocus = !!activeNow && activeNow.classList?.contains("wtt-search");
      const caretPos = hadSearchFocus ? activeNow!.selectionStart : null;
      root.replaceChildren(...Array.from(host.children));
      root.scrollTop = scrollTop;
      this.restoreAnchor(root, anchor, scrollTop);
      if (activeAction) {
        root.querySelector<HTMLElement>(`[data-action="${cssEscape(activeAction)}"]`)?.focus({ preventScroll: true });
      }
      if (this.searchEl && hadSearchFocus) {
        this.searchEl.focus();
        const pos = caretPos ?? this.searchEl.value.length;
        try {
          this.searchEl.setSelectionRange(pos, pos);
        } catch {
          /* noop */
        }
      }
      if (this.highlightTag && this.wordsReady) {
        const target = this.highlightTag;
        this.highlightTag = null;
        window.setTimeout(() => {
          const el = this.rootEl?.querySelector<HTMLElement>(
            `[data-tag="${cssEscape(target)}"]`,
          );
          el?.scrollIntoView({ block: "center" });
        }, 30);
      }
    } finally {
      this.rendering = false;
      if (this.pendingRefresh) {
        this.pendingRefresh = false;
        this.refresh();
      }
    }
  }

  /**
   * 展开 / 折叠会改变 DOM 与列表高度：先记住当前焦点行（没有焦点则取视口顶部第一行）在视口中的位置，
   * 重建后把同一行放回原位置，避免「全部展开」或折叠上方分支后突然跳走找不到当前位置。
   */
  private captureAnchor(root: HTMLElement): ViewAnchor | null {
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".wtt-render-host [data-key], [data-key]"));
    if (!rows.length) return null;
    const rootRect = root.getBoundingClientRect();
    const active = document.activeElement as HTMLElement | null;
    let chosen: HTMLElement | null = null;
    if (active && root.contains(active)) {
      chosen = active.closest<HTMLElement>("[data-key]");
    }
    if (!chosen) {
      chosen = rows.find((el) => el.getBoundingClientRect().bottom > rootRect.top + 1) ?? rows[rows.length - 1];
    }
    if (!chosen) return null;
    const key = chosen.dataset.key ?? "";
    if (!key) return null;
    const fallbackKeys: string[] = [];
    const tagKey = chosen.dataset.tagKey ?? chosen.dataset.tag ?? "";
    if (tagKey && !tagKey.startsWith("direct:") && tagKey !== "__root__") {
      const parts = tagKey.split("/");
      for (let i = parts.length - 1; i >= 1; i--) fallbackKeys.push(`tag:${parts.slice(0, i).join("/")}`);
    }
    if (tagKey.startsWith("direct:")) fallbackKeys.push(`tag:${tagKey.slice("direct:".length)}`);
    if (chosen.dataset.branch) {
      const branch = chosen.dataset.branch;
      if (branch === "__untagged__") {
        fallbackKeys.push("untagged");
      } else {
        const parts = branch.split("/");
        for (let i = parts.length; i >= 1; i--) fallbackKeys.push(`tag:${parts.slice(0, i).join("/")}`);
      }
    }
    const offset = chosen.getBoundingClientRect().top - rootRect.top;
    const hadFocus = !!active && chosen.contains(active);
    return { key, offset, fallbackKeys, hadFocus };
  }

  private restoreAnchor(root: HTMLElement, anchor: ViewAnchor | null, oldScrollTop: number): void {
    if (!anchor) return;
    const keys = [anchor.key, ...anchor.fallbackKeys, "root-summary"];
    let el: HTMLElement | null = null;
    for (const key of keys) {
      if (!key) continue;
      el = root.querySelector<HTMLElement>(`[data-key="${cssEscape(key)}"]`);
      if (el) break;
    }
    if (!el) return;
    const newOffset = el.getBoundingClientRect().top - root.getBoundingClientRect().top;
    root.scrollTop = oldScrollTop + (newOffset - anchor.offset);
    if (anchor.hadFocus && !el.contains(document.activeElement)) {
      el.focus({ preventScroll: true });
    }
  }

  private buildModel(): TagTreeModel {
    const inputs: TagFileInput[] = this.app.vault.getMarkdownFiles().map((f) => ({
      path: f.path,
      basename: f.basename,
      tags: getNoteTags(this.app, f),
      words: WORD_CACHE.get(f.path)?.words ?? 0,
    }));
    return buildTagTreeModel(inputs, { ignoreRoots: this.ignoreRoots });
  }

  // ───────────────────────────── 渲染入口 ─────────────────────────────

  private render(host: HTMLElement): void {
    this.renderToolbar(host);
    if (this.specialPanelOpen) this.renderSpecialPanel(host);
    const body = host.createDiv({ cls: "wtt-body" });
    if (!this.wordsReady) {
      this.renderSkeleton(body);
      return;
    }
    if (this.mode === "local") this.renderLocalMode(body);
    else this.renderTreeMode(body);
  }

  private renderSkeleton(parent: HTMLElement): void {
    const wrap = parent.createDiv({ cls: "wtt-skeleton", attr: { "aria-busy": "true" } });
    wrap.createDiv({ cls: "wtt-skel-line wtt-skel-title" });
    for (let i = 0; i < 7; i++) {
      wrap.createDiv({ cls: "wtt-skel-line" });
    }
  }

  private renderToolbar(host: HTMLElement): void {
    const top = host.createDiv({ cls: "wtt-top" });
    const row1 = top.createDiv({ cls: "wtt-top-row" });
    const searchWrap = row1.createDiv({ cls: "wtt-search-wrap" });
    const searchIco = searchWrap.createSpan({ cls: "wtt-search-ico" });
    setIcon(searchIco, "search");
    const search = searchWrap.createEl("input", {
      cls: "wtt-search",
      attr: {
        type: "search",
        placeholder: this.mode === "tree" ? "搜索标签或文件名…" : "筛选当前笔记的标签或同标签笔记…",
        "aria-label": "搜索标签或文件名",
      },
    });
    search.value = this.filterText;
    this.searchEl = search;
    search.addEventListener("compositionstart", () => {
      this.searchComposing = true;
    });
    search.addEventListener("compositionend", () => {
      this.searchComposing = false;
      this.filterText = search.value;
      this.forceNext = true;
      this.refresh(120);
    });
    search.addEventListener("input", () => {
      if (this.searchComposing) return;
      this.filterText = search.value;
      this.refresh(140);
    });
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && search.value) {
        e.preventDefault();
        search.value = "";
        this.filterText = "";
        this.forceNext = true;
        this.refresh(0);
      }
    });
    const more = row1.createEl("button", {
      cls: "wtt-iconbtn",
      attr: { type: "button", title: "排序、刷新与多选", "aria-label": "更多操作" },
    });
    setIcon(more, "ellipsis");
    more.addEventListener("click", (e) => this.openMoreMenu(e));

    const row2 = top.createDiv({ cls: "wtt-top-row wtt-top-sub" });
    const seg = row2.createDiv({ cls: "wtt-seg", attr: { role: "tablist", "aria-label": "视图模式" } });
    const mkMode = (mode: ViewMode, label: string, icon: string) => {
      const b = seg.createEl("button", {
        cls: "wtt-seg-btn",
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": String(this.mode === mode),
          title: mode === "tree" ? "增强文件夹式标签树" : "当前笔记的标签与各标签下的同标签笔记",
        },
      });
      b.dataset.on = this.mode === mode ? "1" : "0";
      const ico = b.createSpan({ cls: "wtt-seg-ico" });
      setIcon(ico, icon);
      b.createSpan({ text: label });
      b.addEventListener("click", () => {
        if (this.mode === mode) return;
        this.mode = mode;
        this.forceNext = true;
        this.persistUi();
        this.refresh(0);
      });
    };
    mkMode("tree", "标签树", "list-tree");
    mkMode("local", "局部关系", "waypoints");

    const summary = row2.createSpan({ cls: "wtt-summary" });
    if (!this.wordsReady || !this.model) {
      summary.setText("正在统计…");
    } else if (this.mode === "tree") {
      summary.setText(
        `已标 ${formatCount(this.model.taggedX)} 篇 · ${formatCount(this.model.taggedZ)} 次归属`,
      );
      summary.setAttribute(
        "title",
        "已标：至少有一个可见标签的去重文件数（X）\n归属：文件—标签挂接次数（Z，跨标签多次计）\n字数：正文（含标题行）非空白字符数，进入视图时快照",
      );
      this.renderTreeActions(row2);
    } else {
      summary.setText(this.localSummaryText());
    }
  }

  /** 列表区常驻的全局展开 / 折叠图标（仅标签树模式；搜索时树自动全开，此时禁用并说明）。 */
  private renderTreeActions(parent: HTMLElement): void {
    const actions = parent.createDiv({
      cls: "wtt-tree-actions",
      attr: { role: "group", "aria-label": "全局展开与折叠" },
    });
    const filtering = !!this.filterText.trim();
    const mk = (action: string, icon: string, title: string, fn: () => void) => {
      const b = actions.createEl("button", {
        cls: "wtt-iconbtn wtt-actbtn",
        attr: {
          type: "button",
          "data-action": action,
          title: filtering ? "搜索时分支自动展开，清空搜索后可用" : title,
          "aria-label": title,
        },
      });
      b.disabled = filtering;
      setIcon(b, icon);
      b.addEventListener("click", () => {
        if (filtering) return;
        fn();
      });
    };
    mk("expand-all", "chevrons-down", "全部展开", () => this.expandAllNodes());
    mk("collapse-all", "chevrons-up", "全部折叠", () => this.collapseAllNodes());
  }

  private expandAllNodes(): void {
    const m = this.model;
    if (!m) return;
    this.collapsed.clear();
    this.collapsedDirect.clear();
    for (const n of m.allNodes.values()) {
      this.expandedDeep.add(n.full);
      this.expandedBig.add(n.full);
      if (n.direct > 0) this.expandedDirect.add(n.full);
    }
    this.untaggedTouched = true;
    this.untaggedOpen = true;
    this.forceNext = true;
    this.persistCollapsed();
    this.persistUi();
    this.refresh(0);
  }

  private collapseAllNodes(): void {
    const m = this.model;
    if (m) {
      for (const n of m.allNodes.values()) this.collapsed.add(n.full);
    }
    this.expandedDeep.clear();
    this.expandedBig.clear();
    this.expandedDirect.clear();
    this.collapsedDirect.clear();
    this.untaggedTouched = true;
    this.untaggedOpen = false;
    this.forceNext = true;
    this.persistCollapsed();
    this.persistUi();
    this.refresh(0);
  }

  private localSummaryText(): string {
    const f = this.activeTargetFile();
    if (!f) return "当前笔记";
    const tags = Array.from(
      new Set(
        getNoteTags(this.app, f)
          .map(normalizeTag)
          .filter((t) => t && !isIgnoredTag(t, this.ignoreRoots)),
      ),
    );
    return tags.length ? `${f.basename} · ${tags.length} 个标签` : f.basename;
  }

  private openMoreMenu(evt: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("排序").setIcon("arrow-down-wide-narrow").setDisabled(true));
    const sortItems: Array<[TagTreeSortMode, string]> = [
      ["name", "名称"],
      ["files", "文件数（X）"],
      ["words", "字数（W）"],
    ];
    for (const [mode, label] of sortItems) {
      menu.addItem((i) =>
        i
          .setTitle(`${this.sortMode === mode ? "✓ " : "　"}${label}`)
          .onClick(() => {
            this.sortMode = mode;
            this.forceNext = true;
            this.persistUi();
            this.refresh(0);
          }),
      );
    }
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("特殊标签管理（忽略 / 去一级）")
        .setIcon("settings-2")
        .onClick(() => {
          this.specialPanelOpen = !this.specialPanelOpen;
          this.forceNext = true;
          this.refresh(0);
        }),
    );
    menu.addItem((i) =>
      i
        .setTitle("刷新字数（重新快照）")
        .setIcon("refresh-cw")
        .onClick(() => {
          new Notice("正在重新统计字数…");
          void this.refreshWords(true);
        }),
    );
    if (this.mode === "tree") {
      menu.addItem((i) =>
        i
          .setTitle("展开可见两层")
          .setIcon("chevrons-down")
          .onClick(() => {
            this.collapsed.clear();
            this.expandedDeep.clear();
            this.expandedBig.clear();
            this.forceNext = true;
            this.persistCollapsed();
            this.persistUi();
            this.refresh(0);
          }),
      );
      menu.addItem((i) =>
        i
          .setTitle("全部展开")
          .setIcon("chevrons-down")
          .onClick(() => this.expandAllNodes()),
      );
      menu.addItem((i) =>
        i
          .setTitle("全部折叠")
          .setIcon("chevrons-up")
          .onClick(() => this.collapseAllNodes()),
      );
      menu.addSeparator();
      menu.addItem((i) =>
        i
          .setTitle(this.batchMode ? "退出多选" : "多选标签（批量改名 / 删除 / 新增）")
          .setIcon("square-check-big")
          .onClick(() => {
            this.batchMode = !this.batchMode;
            if (!this.batchMode) this.selectedTags.clear();
            this.forceNext = true;
            this.refresh(0);
          }),
      );
    }
    if (this.mode === "local") {
      menu.addItem((i) =>
        i
          .setTitle("回到标签树")
          .setIcon("arrow-left")
          .onClick(() => {
            this.mode = "tree";
            this.forceNext = true;
            this.persistUi();
            this.refresh(0);
          }),
      );
    }
    menu.showAtMouseEvent(evt);
  }

  // ───────────────────────────── 标签树模式 ─────────────────────────────

  private renderTreeMode(body: HTMLElement): void {
    const m = this.model;
    if (!m) return;
    if (this.batchMode) this.renderBatchBar(body);
    if (this.wordsReady && m.taggedX === 0 && m.untaggedX === 0) {
      body.appendChild(
        buildEmptyState({
          icon: "tags",
          text: "还没有任何标签。可在笔记 frontmatter 的 tags，或正文写 #标签 后回到这里查看。",
        }),
      );
      return;
    }
    this.renderRootSummary(body, m);
    const roots = flattenSkipRoots(m.roots, this.skipRoots);
    const filter = this.filterText.trim().toLowerCase();
    let shownRoots = 0;
    for (const root of sortTagNodes(roots, this.sortMode)) {
      if (filter && !this.branchMatches(root, filter)) continue;
      shownRoots += 1;
      this.renderFolder(body, root, 1, filter);
    }
    const showUntagged = this.untaggedMatchesFilter(m, filter);
    if (showUntagged) this.renderUntagged(body, m, filter);
    if (filter && shownRoots === 0 && !showUntagged) {
      body.createDiv({
        cls: "wtt-hint wtt-empty-filter",
        text: `没有匹配「${this.filterText.trim()}」的标签或文件。`,
      });
    }
    this.bindTreeNav(body);
  }

  private untaggedMatchesFilter(m: TagTreeModel, filter: string): boolean {
    if (!filter) return true;
    if ("未分类".includes(filter)) return true;
    return m.untaggedFiles.some((f) => f.basename.toLowerCase().includes(filter));
  }

  /** 树模式键盘漫游：上下移动行，左右折叠/展开文件夹，减少鼠标依赖。 */
  private bindTreeNav(body: HTMLElement): void {
    body.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const target = e.target as HTMLElement | null;
      if (!target || target.closest("input, textarea, select")) return;
      const row = target.closest<HTMLElement>(".wtt-folder, .wtt-file");
      if (!row || !body.contains(row)) return;
      const rows = Array.from(body.querySelectorAll<HTMLElement>(".wtt-folder, .wtt-file"));
      const idx = rows.indexOf(row);
      if (idx < 0) return;
      const next = rows[idx + (e.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      e.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest" });
    });
  }

  /**
   * 标签用 `#层级` 徽标代替文件夹图标：一眼区分「这是标签、不是文件」，同时直接读出当前可见层级。
   * 根汇总显示 `#`，未分类显示 `#0`；普通标签显示 `#1`、`#2`…（超过 9 级用 `#9+`，完整层级写进 title）。
   */
  private addTagBadge(parent: HTMLElement, depth: number, kind: "tag" | "root" | "untagged"): HTMLElement {
    const badge = parent.createSpan({ cls: "wtt-tag-badge" });
    badge.setAttribute("aria-hidden", "true");
    if (kind === "root") {
      badge.dataset.level = "0";
      badge.textContent = "#";
      badge.title = "全部可见标签";
    } else if (kind === "untagged") {
      badge.dataset.level = "0";
      badge.textContent = "#0";
      badge.title = "未分类：没有任何可见标签";
    } else {
      const d = Math.max(1, depth);
      badge.dataset.level = String(Math.min(4, d));
      badge.dataset.depth = String(Math.min(9, d));
      badge.textContent = d <= 9 ? `#${d}` : "#9+";
      badge.title = `第 ${d} 级标签`;
    }
    return badge;
  }

  private renderRootSummary(body: HTMLElement, m: TagTreeModel): void {
    const row = body.createDiv({
      cls: "wtt-rootsum",
      attr: { title: "全部可见标签汇总；把标签拖到这里会提升回顶层" },
    });
    row.dataset.key = "root-summary";
    row.dataset.tagKey = "__root__";
    this.bindDropTarget(row, "__root__", "tag");
    const line1 = row.createDiv({ cls: "wtt-line1" });
    this.addTagBadge(line1, 0, "root");
    line1.createSpan({ cls: "wtt-name wtt-rootsum-name", text: "全部标签" });
    line1.createSpan({
      cls: "wtt-ratio",
      text: formatRatio(m.taggedX, m.taggedZ),
      attr: {
        title: `X 文件数 ${m.taggedX}（去重） / Z 归属数 ${m.taggedZ}（文件—标签挂接次数）`,
      },
    });
    const info = row.createDiv({ cls: "wtt-info" });
    info.createSpan({
      cls: "wtt-words",
      text: formatWordCount(m.taggedWords),
      attr: { title: "已标文件字数合计（正文含标题行，非空白字符数，去重）" },
    });
  }

  private isRawCollapsed(node: TagTreeNode, depth: number): boolean {
    if (this.collapsed.has(node.full)) return true;
    if (depth >= 2 && !this.expandedDeep.has(node.full)) return true;
    if (
      node.children.size > this.branchCap &&
      !this.expandedDeep.has(node.full) &&
      !this.expandedBig.has(node.full)
    ) {
      return true;
    }
    return false;
  }

  private toggleFolder(node: TagTreeNode, depth: number): void {
    const wasCollapsed = this.isRawCollapsed(node, depth);
    if (wasCollapsed) {
      this.collapsed.delete(node.full);
      this.expandedDeep.add(node.full);
      this.expandedBig.add(node.full);
    } else {
      this.collapsed.add(node.full);
      this.expandedDeep.delete(node.full);
      this.expandedBig.delete(node.full);
    }
    this.forceNext = true;
    this.persistCollapsed();
    this.persistUi();
    this.refresh(0);
  }

  private branchMatches(node: TagTreeNode, filter: string): boolean {
    if (!filter) return true;
    if (node.full.toLowerCase().includes(filter) || node.name.toLowerCase().includes(filter)) return true;
    if (node.directFiles.some((f) => f.basename.toLowerCase().includes(filter))) return true;
    for (const child of node.children.values()) {
      if (this.branchMatches(child, filter)) return true;
    }
    return false;
  }

  /** 单链压缩：联邦制(无直属) › 德国(无直属) › 普鲁士 压成一行展示，分叉处才真正缩进。 */
  private compressChain(node: TagTreeNode, filter: string): { target: TagTreeNode; label: string } {
    let target = node;
    const names = [node.name];
    if (!filter) {
      while (target.children.size === 1 && target.direct === 0) {
        const only = Array.from(target.children.values())[0];
        if (!only) break;
        names.push(only.name);
        target = only;
      }
    }
    return { target, label: names.join(" › ") };
  }

  private renderFolder(
    parent: HTMLElement,
    node: TagTreeNode,
    depth: number,
    filter: string,
  ): void {
    if (filter && !this.branchMatches(node, filter)) return;
    const { target, label } = this.compressChain(node, filter);
    const selfMatch =
      !filter ||
      target.full.toLowerCase().includes(filter) ||
      target.name.toLowerCase().includes(filter) ||
      node.full.toLowerCase().includes(filter) ||
      node.name.toLowerCase().includes(filter);
    const hasChildren = target.children.size > 0;
    const hasDirect = target.direct > 0;
    const hasSub = hasChildren || hasDirect;
    const isCollapsed = !!filter ? false : this.isRawCollapsed(target, depth);
    const dAttr = String(Math.min(3, depth));

    const row = parent.createDiv({ cls: "wtt-folder" });
    row.dataset.tag = target.full;
    row.dataset.tagKey = target.full;
    row.dataset.key = `tag:${target.full}`;
    row.dataset.branch = node.full;
    row.dataset.depth = dAttr;
    row.dataset.collapsed = isCollapsed ? "1" : "0";
    if (this.batchMode) row.addClass("is-batch");
    row.dataset.selected = this.batchMode && this.selectedTags.has(target.full) ? "1" : "0";
    row.setAttribute("tabindex", "0");
    if (hasSub) row.setAttribute("aria-expanded", String(!isCollapsed));
    else row.removeAttribute("aria-expanded");

    const line1 = row.createDiv({ cls: "wtt-line1" });
    if (this.batchMode) {
      const check = line1.createSpan({
        cls: "wtt-check",
        attr: { role: "checkbox", "aria-checked": String(this.selectedTags.has(target.full)) },
      });
      setIcon(check, this.selectedTags.has(target.full) ? "square-check-big" : "square");
    }
    if (hasSub) {
      const toggle = line1.createEl("button", {
        cls: "wtt-toggle",
        attr: {
          type: "button",
          "aria-label": isCollapsed ? `展开 ${target.full}` : `折叠 ${target.full}`,
          title: isCollapsed ? "展开" : "折叠",
        },
      });
      setIcon(toggle, isCollapsed ? "chevron-right" : "chevron-down");
      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleFolder(target, depth);
      });
    } else {
      // 叶子标签保留占位，避免图标与名称错位；不再画一个点了没反应的箭头。
      line1.createSpan({ cls: "wtt-toggle wtt-toggle-spacer", attr: { "aria-hidden": "true" } });
    }

    this.addTagBadge(line1, depth, "tag");

    line1.createSpan({
      cls: "wtt-name" + (this.highlightTag === target.full ? " is-hit" : ""),
      text: label,
      attr: { title: target.full },
    });

    line1.createSpan({
      cls: "wtt-ratio",
      text: formatRatio(target.x, target.z),
      attr: {
        title:
          `X 文件数 ${target.x}（子树去重） / Z 归属数 ${target.z}（文件—标签挂接次数）` +
          (target.x === target.z ? "（X=Z，只显示一个数）" : ""),
      },
    });

    const info = row.createDiv({ cls: "wtt-info" });
    info.createSpan({
      cls: "wtt-words",
      text: formatWordCount(target.words),
      attr: { title: `字数 W ${target.words}（子树去重；正文含标题行非空白字符数）` },
    });
    if (target.direct > 0) {
      info.createSpan({ cls: "wtt-info-dot", text: "·" });
      info.createSpan({
        cls: "wtt-direct-n",
        text: `直属 ${formatCount(target.direct)}`,
        attr: { title: "直属 = 文件标签里明确写了本标签的文件数，不含子孙" },
      });
    }

    const activate = (): void => {
      if (Date.now() - this.lastDragEndAt < 250) return;
      if (this.batchMode) {
        this.toggleSelect(target.full);
        return;
      }
      if (!hasSub) return;
      this.toggleFolder(target, depth);
    };
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      if (e.key === "ArrowRight" && hasSub) {
        e.preventDefault();
        if (isCollapsed) this.toggleFolder(target, depth);
        return;
      }
      if (e.key === "ArrowLeft" && hasSub) {
        e.preventDefault();
        if (!isCollapsed) this.toggleFolder(target, depth);
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      activate();
    });
    row.addEventListener("contextmenu", (e) => {
      if (this.batchMode) return;
      e.preventDefault();
      e.stopPropagation();
      this.openTagMenu(e, target);
    });
    if (!this.batchMode) {
      // 压缩链 `A › B` 整行代表从 A 起的链，拖动时移动链头 A（整棵子树一起走），避免只剩后半截。
      this.bindDragTag(row, node.full);
      this.bindDropTarget(row, target.full, "both");
    }

    if (isCollapsed) return;

    const childNodes = sortTagNodes(Array.from(target.children.values()), this.sortMode);
    for (const child of childNodes) {
      this.renderFolder(parent, child, depth + 1, filter);
    }
    if (hasDirect) {
      const directFiles =
        !filter || selfMatch
          ? target.directFiles
          : target.directFiles.filter((f) => f.basename.toLowerCase().includes(filter));
      if (directFiles.length) {
        this.renderDirectGroup(parent, target, directFiles, depth + 1, filter);
      }
    }
  }

  private isDirectExpanded(node: TagTreeNode, depth: number): boolean {
    if (this.filterText.trim()) return true;
    if (this.collapsedDirect.has(node.full)) return false;
    if (this.expandedDirect.has(node.full)) return true;
    // 直属文件组不占标签层级：≤12 篇时跟随所在标签展开（根 / 一级 / 二级文件夹点开后能直接看到文件）。
    return depth <= 3 && node.directFiles.length <= 12;
  }

  private toggleDirect(node: TagTreeNode, depth: number): void {
    const expanded = this.isDirectExpanded(node, depth);
    if (expanded) {
      this.collapsedDirect.add(node.full);
      this.expandedDirect.delete(node.full);
    } else {
      this.collapsedDirect.delete(node.full);
      this.expandedDirect.add(node.full);
    }
    this.forceNext = true;
    this.persistUi();
    this.refresh(0);
  }

  private renderDirectGroup(
    parent: HTMLElement,
    node: TagTreeNode,
    files: TagFileInput[],
    depth: number,
    filter: string,
  ): void {
    const expanded = this.isDirectExpanded(node, depth);
    const row = parent.createDiv({ cls: "wtt-folder wtt-direct" });
    row.dataset.tag = `direct:${node.full}`;
    row.dataset.tagKey = `direct:${node.full}`;
    row.dataset.key = `direct:${node.full}`;
    row.dataset.branch = node.full;
    row.dataset.depth = String(Math.min(3, depth));
    row.dataset.collapsed = expanded ? "0" : "1";
    row.setAttribute("tabindex", "0");
    row.setAttribute("aria-expanded", String(expanded));
    if (!this.batchMode) this.bindDropTarget(row, node.full, "file");

    const line1 = row.createDiv({ cls: "wtt-line1" });
    const toggle = line1.createEl("button", {
      cls: "wtt-toggle",
      attr: { type: "button", "aria-label": expanded ? "折叠直属文件" : "展开直属文件" },
    });
    setIcon(toggle, expanded ? "chevron-down" : "chevron-right");
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleDirect(node, depth);
    });
    const ico = line1.createSpan({ cls: "wtt-folder-ico wtt-direct-ico" });
    setIcon(ico, "files");
    line1.createSpan({ cls: "wtt-name wtt-direct-name", text: "直属文件" });
    line1.createSpan({
      cls: "wtt-ratio",
      text: formatCount(files.length),
      attr: { title: `直属 #${node.full} 的文件数；点开是文件，不是标签分类` },
    });
    const info = row.createDiv({ cls: "wtt-info" });
    info.createSpan({
      cls: "wtt-words",
      text: formatWordCount(node.directWords),
      attr: { title: `直属文件字数 ${node.directWords}` },
    });
    const activate = (): void => this.toggleDirect(node, depth);
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (!expanded) this.toggleDirect(node, depth);
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (expanded) this.toggleDirect(node, depth);
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      activate();
    });
    if (!expanded) return;
    for (const file of [...files].sort((a, b) => a.basename.localeCompare(b.basename, "zh-CN"))) {
      this.renderFileRow(parent, file, node.full, depth + 1, filter);
    }
  }

  private renderFileRow(
    parent: HTMLElement,
    file: TagFileInput,
    branchFull: string,
    depth: number,
    filter: string,
  ): void {
    if (filter && !file.basename.toLowerCase().includes(filter) && !branchFull.toLowerCase().includes(filter)) {
      return;
    }
    const row = parent.createDiv({ cls: "wtt-file" });
    row.dataset.depth = String(Math.min(3, depth));
    row.dataset.path = file.path;
    row.dataset.branch = branchFull || "__untagged__";
    row.dataset.tagKey = branchFull;
    row.dataset.key = `file:${branchFull}:${file.path}`;
    row.setAttribute("tabindex", "0");
    row.setAttribute("role", "link");
    row.setAttribute("title", file.path);
    this.bindDragFile(row, file);

    const l1 = row.createDiv({ cls: "wtt-file-line1" });
    l1.createSpan({ cls: "wtt-file-title", text: file.basename });

    const others = outsideTags(file, branchFull, this.ignoreRoots);
    if (others.length > 0) {
      const infoBtn = l1.createEl("button", {
        cls: "wtt-file-info-btn",
        attr: {
          type: "button",
          "aria-expanded": "false",
          "aria-label": `查看其他 ${others.length} 个标签`,
          title: `还属于其他 ${others.length} 个标签；点击查看`,
        },
      });
      const ico = infoBtn.createSpan({ cls: "wtt-file-info-ico" });
      setIcon(ico, "info");
      infoBtn.createSpan({ cls: "wtt-file-info-n", text: String(others.length) });
      const chipsRow = row.createDiv({ cls: "wtt-file-tags" });
      chipsRow.hidden = true;
      for (const t of others) this.mkTagChip(chipsRow, t);
      infoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = chipsRow.hidden;
        chipsRow.hidden = !open;
        infoBtn.setAttribute("aria-expanded", String(open));
        infoBtn.dataset.on = open ? "1" : "0";
      });
    }

    const info = row.createDiv({ cls: "wtt-info wtt-file-info" });
    info.createSpan({
      cls: "wtt-words",
      text: formatWordCount(file.words),
      attr: { title: `字数 ${file.words}（正文含标题行，非空白字符数）` },
    });

    const open = (): void => {
      if (Date.now() - this.lastDragEndAt < 250) return;
      const tf = this.app.vault.getAbstractFileByPath(file.path);
      if (tf instanceof TFile) {
        void this.app.workspace.getLeaf(false).openFile(tf);
      } else {
        new Notice("文件已不存在，标签将在下次刷新后更新。");
      }
    };
    row.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      open();
    });
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openFileMenu(e, file, branchFull);
    });
    row.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if ((e.target as HTMLElement).closest("button")) return;
      e.preventDefault();
      open();
    });
  }

  private mkTagChip(parent: HTMLElement, tag: string): HTMLElement {
    const chip = parent.createEl("button", {
      cls: "wtt-chip",
      attr: {
        type: "button",
        title: `跳到标签 #${tag}`,
        "aria-label": `跳到标签 ${tag}`,
      },
    });
    chip.createSpan({ cls: "wtt-chip-hash", text: "#" });
    chip.createSpan({ cls: "wtt-chip-text", text: tag });
    chip.addEventListener("click", (e) => {
      e.stopPropagation();
      this.revealTag(tag);
    });
    return chip;
  }

  private isUntaggedExpanded(): boolean {
    if (this.filterText.trim()) return true;
    if (this.untaggedTouched) return this.untaggedOpen;
    // 默认：未分类 <= 12 篇时展开，直接能看到这些零散文件；更多时折叠但行始终可见。
    return (this.model?.untaggedX ?? 0) <= 12;
  }

  private toggleUntagged(): void {
    const was = this.isUntaggedExpanded();
    this.untaggedTouched = true;
    this.untaggedOpen = !was;
    this.forceNext = true;
    this.persistUi();
    this.refresh(0);
  }

  private renderUntagged(body: HTMLElement, m: TagTreeModel, filter: string): void {
    const expanded = this.isUntaggedExpanded();
    if (!this.untaggedMatchesFilter(m, filter)) return;
    const row = body.createDiv({
      cls: "wtt-folder wtt-untagged",
      attr: { title: "没有任何可见标签的笔记（含只带被忽略标签的笔记）；把文件拖到这里会清除它的全部标签" },
    });
    row.dataset.tag = "__untagged__";
    row.dataset.tagKey = "__untagged__";
    row.dataset.key = "untagged";
    row.dataset.depth = "1";
    row.dataset.collapsed = expanded ? "0" : "1";
    row.setAttribute("tabindex", "0");
    row.setAttribute("aria-expanded", String(expanded));
    const line1 = row.createDiv({ cls: "wtt-line1" });
    const toggle = line1.createEl("button", {
      cls: "wtt-toggle",
      attr: { type: "button", "aria-label": expanded ? "折叠未分类" : "展开未分类" },
    });
    setIcon(toggle, expanded ? "chevron-down" : "chevron-right");
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleUntagged();
    });
    this.addTagBadge(line1, 0, "untagged");
    line1.createSpan({ cls: "wtt-name wtt-untagged-name", text: "未分类" });
    line1.createSpan({
      cls: "wtt-ratio",
      text: formatCount(m.untaggedX),
      attr: { title: `没有任何可见标签的文件数 ${m.untaggedX}（含只有被忽略标签的文件）` },
    });
    const info = row.createDiv({ cls: "wtt-info" });
    info.createSpan({
      cls: "wtt-words",
      text: formatWordCount(m.untaggedWords),
      attr: { title: "未分类文件字数合计（正文含标题行，非空白字符数）" },
    });
    const activate = (): void => this.toggleUntagged();
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (!expanded) this.toggleUntagged();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (expanded) this.toggleUntagged();
        return;
      }
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      activate();
    });
    if (!this.batchMode) this.bindDropTarget(row, "__untagged__", "file");
    if (!expanded) return;
    const files = filter
      ? m.untaggedFiles.filter((f) => f.basename.toLowerCase().includes(filter))
      : m.untaggedFiles;
    for (const f of [...files].sort((a, b) => a.basename.localeCompare(b.basename, "zh-CN"))) {
      this.renderFileRow(body, f, "", 2, "");
    }
  }

  // ───────────────────────────── 局部关系模式 ─────────────────────────────

  private activeTargetFile(): TFile | null {
    if (this.pinnedPath) {
      const f = this.app.vault.getAbstractFileByPath(this.pinnedPath);
      return f instanceof TFile ? f : null;
    }
    const af = this.app.workspace.getActiveFile();
    return af instanceof TFile && af.extension === "md" ? af : null;
  }

  private renderLocalMode(body: HTMLElement): void {
    const m = this.model;
    if (!m) return;
    const file = this.activeTargetFile();
    if (!file) {
      body.appendChild(
        buildEmptyState({
          icon: "waypoints",
          text: "打开一篇笔记后，这里会按它的标签分组，列出每个标签下的同标签笔记。",
        }),
      );
      return;
    }
    const head = body.createDiv({ cls: "wtt-local-title" });
    const ico = head.createSpan({ cls: "wtt-folder-ico" });
    setIcon(ico, "file-text");
    head.createSpan({ cls: "wtt-local-name", text: file.basename, attr: { title: file.path } });
    const pin = head.createEl("button", {
      cls: "wtt-pinbtn wtt-pinbtn--inline",
      attr: {
        type: "button",
        title: this.pinnedPath ? "已锁定：切换笔记不跟随" : "跟随当前打开的笔记",
      },
      text: this.pinnedPath ? "已锁定" : "跟随",
    });
    pin.addEventListener("click", () => {
      this.pinnedPath = this.pinnedPath ? null : file.path;
      this.forceNext = true;
      this.refresh(0);
    });

    const rawTags = Array.from(
      new Set(getNoteTags(this.app, file).map((t) => normalizeTag(t)).filter(Boolean)),
    );
    const tags = rawTags.filter((t) => !isIgnoredTag(t, this.ignoreRoots));
    const filter = this.filterText.trim().toLowerCase();
    if (!tags.length) {
      body.createDiv({
        cls: "wtt-hint",
        text:
          rawTags.length > 0
            ? "「" + file.basename + "」的标签都在忽略列表里；可在 ⋯ → 特殊标签管理里调整忽略规则。"
            : "「" + file.basename + "」还没有标签：可在 frontmatter 加 tags，或在正文写 #标签。",
      });
      return;
    }

    const chips = body.createDiv({ cls: "wtt-local-chips" });
    for (const t of tags) {
      const chip = this.mkTagChip(chips, t);
      chip.title = `在标签树中查看 #${t}`;
      chip.setAttribute("aria-label", `在标签树中查看 ${t}`);
    }

    let shown = 0;
    let matchedFiles = 0;
    for (const t of tags) {
      const node = m.allNodes.get(t);
      const tagHit = !filter || t.toLowerCase().includes(filter);
      const all = node
        ? [...node.subtreeFiles.values()].filter((f) => f.path !== file.path)
        : [];
      const files = filter && !tagHit
        ? all.filter((f) => f.basename.toLowerCase().includes(filter))
        : all;
      if (filter && !tagHit && !files.length) continue;
      shown += 1;
      matchedFiles += files.length;
      files.sort((a, b) => a.basename.localeCompare(b.basename, "zh-CN"));
      this.renderSection(body, `#${t}`, files.length, (list) => {
        if (!node) {
          list.createDiv({ cls: "wtt-hint", text: "当前标签树里暂未找到这个标签（可能被忽略或尚未统计）。" });
          return;
        }
        if (!files.length) {
          list.createDiv({ cls: "wtt-hint", text: "这个标签下暂时没有其他笔记。" });
          return;
        }
        const limit = 60;
        for (const f of files.slice(0, limit)) {
          this.renderLocalLink(list, f.path, f.basename, formatWordCount(f.words));
        }
        if (files.length > limit) {
          list.createDiv({ cls: "wtt-hint", text: `这个标签下还有 ${files.length - limit} 篇未显示。` });
        }
      });
    }
    if (!shown || (filter && matchedFiles === 0 && !tags.some((t) => t.toLowerCase().includes(filter)))) {
      body.createDiv({
        cls: "wtt-hint wtt-empty-filter",
        text: `没有匹配「${this.filterText.trim()}」的标签或同标签笔记。`,
      });
    }
  }

  private renderSection(
    parent: HTMLElement,
    title: string,
    count: number,
    build: (list: HTMLElement) => void,
  ): void {
    const sec = parent.createDiv({ cls: "wtt-section" });
    const h = sec.createDiv({ cls: "wtt-sec-head" });
    h.createSpan({ cls: "wtt-sec-title", text: title });
    h.createSpan({ cls: "wtt-sec-count", text: String(count) });
    const list = sec.createDiv({ cls: "wtt-sec-body" });
    build(list);
  }

  private renderLocalLink(parent: HTMLElement, path: string, label: string, words: string): void {
    const row = parent.createDiv({ cls: "wtt-local-link" });
    row.setAttribute("tabindex", "0");
    row.setAttribute("role", "link");
    const ico = row.createSpan({ cls: "wtt-local-link-ico" });
    setIcon(ico, "file-text");
    row.createSpan({ cls: "wtt-local-link-name", text: label });
    if (words) row.createSpan({ cls: "wtt-local-link-words", text: words });
    const open = (): void => {
      const tf = this.app.vault.getAbstractFileByPath(path);
      if (tf instanceof TFile) void this.app.workspace.getLeaf(false).openFile(tf);
    };
    row.addEventListener("click", open);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  }

  // ───────────────────────────── 拖拽：文件 / 标签 ─────────────────────────────

  private setDragPayload(evt: DragEvent, payload: DragPayload, row: HTMLElement): void {
    const dt = evt.dataTransfer;
    if (!dt) return;
    const mime = payload.type === "file" ? DND_FILE_MIME : DND_TAG_MIME;
    dt.setData(mime, JSON.stringify(payload));
    dt.setData("text/plain", payload.type === "file" ? payload.path : `#${payload.tag}`);
    dt.effectAllowed = payload.type === "file" ? "copyMove" : "move";
    row.addClass("is-dragging");
  }

  private readDragPayload(evt: DragEvent): DragPayload | null {
    const dt = evt.dataTransfer;
    if (!dt) return null;
    for (const [mime, kind] of [
      [DND_FILE_MIME, "file"],
      [DND_TAG_MIME, "tag"],
    ] as const) {
      const raw = dt.getData(mime);
      if (!raw) continue;
      try {
        const p = JSON.parse(raw) as Partial<DragPayload>;
        if (kind === "file" && p.type === "file" && typeof p.path === "string") {
          return { type: "file", path: p.path };
        }
        if (kind === "tag" && p.type === "tag" && typeof p.tag === "string") {
          return { type: "tag", tag: p.tag };
        }
      } catch {
        /* noop */
      }
    }
    return null;
  }

  private dragKind(evt: DragEvent): "file" | "tag" | null {
    const types = Array.from(evt.dataTransfer?.types ?? []);
    if (types.includes(DND_FILE_MIME)) return "file";
    if (types.includes(DND_TAG_MIME)) return "tag";
    return null;
  }

  private dragAllowed(evt: DragEvent, accept: DropAccept): boolean {
    const kind = this.dragKind(evt);
    if (!kind) return false;
    return accept === "both" || accept === kind;
  }

  private endDrag(row: HTMLElement): void {
    row.removeClass("is-dragging");
    this.rootEl?.querySelectorAll(".is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
    this.lastDragEndAt = Date.now();
  }

  private bindDragFile(row: HTMLElement, file: TagFileInput): void {
    if (this.batchMode) return;
    row.setAttribute("draggable", "true");
    row.addEventListener("dragstart", (evt) => {
      this.setDragPayload(evt, { type: "file", path: file.path }, row);
    });
    row.addEventListener("dragend", () => this.endDrag(row));
  }

  private bindDragTag(row: HTMLElement, tag: string): void {
    row.setAttribute("draggable", "true");
    row.addEventListener("dragstart", (evt) => {
      this.setDragPayload(evt, { type: "tag", tag }, row);
    });
    row.addEventListener("dragend", () => this.endDrag(row));
  }

  /** 文件夹行两者都收；直属文件组与未分类只收文件；根汇总只收标签。非法组合不给放置高亮与落点。 */
  private bindDropTarget(row: HTMLElement, target: string, accept: DropAccept = "both"): void {
    let enterDepth = 0;
    const clear = (): void => {
      enterDepth = 0;
      row.removeClass("is-drop-target");
    };
    row.addEventListener("dragenter", (evt) => {
      if (!this.dragAllowed(evt, accept)) return;
      evt.preventDefault();
      enterDepth += 1;
      row.addClass("is-drop-target");
    });
    row.addEventListener("dragover", (evt) => {
      if (!this.dragAllowed(evt, accept)) return;
      evt.preventDefault();
      if (evt.dataTransfer) {
        const kind = this.dragKind(evt);
        evt.dataTransfer.dropEffect = kind === "file" && target !== "__untagged__" ? "copy" : "move";
      }
      row.addClass("is-drop-target");
    });
    row.addEventListener("dragleave", (evt) => {
      enterDepth = Math.max(0, enterDepth - 1);
      const rt = evt.relatedTarget;
      if (enterDepth === 0 && !(rt instanceof Node && row.contains(rt))) {
        row.removeClass("is-drop-target");
      }
    });
    row.addEventListener("drop", (evt) => {
      clear();
      if (!this.dragAllowed(evt, accept)) return;
      evt.preventDefault();
      evt.stopPropagation();
      this.lastDragEndAt = Date.now();
      const payload = this.readDragPayload(evt);
      if (!payload) return;
      if (payload.type === "file") {
        if (target === "__untagged__") this.dropFileToUntagged(payload.path);
        else this.dropFileToTag(payload.path, target);
        return;
      }
      if (target === "__root__") this.dropTagToRoot(payload.tag);
      else this.dropTagIntoTag(payload.tag, target);
    });
  }

  /** 展开标签所在分支并打开直属文件组，让拖放 / 定位后的落点立即可见。 */
  private expandTagPath(tag: string): void {
    const norm = normalizeTag(tag);
    if (!norm) return;
    for (const anc of collectAncestors(norm)) {
      this.collapsed.delete(anc);
      this.expandedDeep.add(anc);
      this.expandedBig.add(anc);
    }
    this.expandedDirect.add(norm);
    this.collapsedDirect.delete(norm);
    this.persistCollapsed();
    this.persistUi();
  }

  /** 拖文件到标签：添加该标签（不删旧标签；标签本就是多归属）。 */
  private dropFileToTag(filePath: string, tag: string): void {
    const tf = this.app.vault.getAbstractFileByPath(filePath);
    if (!(tf instanceof TFile)) return;
    const want = normalizeTag(tag);
    if (!want) return;
    const cur = getNoteTags(this.app, tf).map((t) => normalizeTag(t));
    if (cur.includes(want)) {
      new Notice(`「${tf.basename}」已经有 #${want}。`);
      return;
    }
    runBulkAction(this.plugin, {
      title: `添加标签 #${want}`,
      detail: `把 #${want} 添加到「${tf.basename}」（原有标签保留；标签是多归属，不是剪切移动）。`,
      req: { files: [tf], kind: "tag", mode: "add", tags: [want], existing: "skip" },
      onDone: () => {
        this.expandTagPath(want);
        this.forceNext = true;
        this.refresh(0);
      },
    });
  }

  /** 拖文件到未分类：清空该文件的全部标签（含子孙/内联），执行前有确认弹窗。 */
  private dropFileToUntagged(filePath: string): void {
    const tf = this.app.vault.getAbstractFileByPath(filePath);
    if (!(tf instanceof TFile)) return;
    const tags = getNoteTags(this.app, tf);
    if (!tags.length) {
      new Notice("这篇笔记本来就没有标签。");
      return;
    }
    runBulkAction(this.plugin, {
      title: `移到未分类：清除「${tf.basename}」的全部标签`,
      detail: `将清除 ${tags.map((t) => `#${t}`).join(" ")}（frontmatter 与正文内联一起清理），文件本身保留。`,
      req: { files: [tf], kind: "tag", mode: "delete", tags, includeDescendants: false },
      onDone: () => {
        this.untaggedTouched = true;
        this.untaggedOpen = true;
        this.persistUi();
        this.forceNext = true;
        this.refresh(0);
      },
    });
  }

  private dropTagToRoot(fromTag: string): void {
    const from = normalizeTag(fromTag);
    if (!from.includes("/")) {
      new Notice(`#${from} 已经在顶层。`);
      return;
    }
    const leaf = from.split("/").pop() ?? from;
    this.dropTagTo(from, leaf);
  }

  /** 拖标签到另一标签：整棵子树改挂到目标标签下（如 德国 → 联邦制：德国 → 联邦制/德国）。 */
  private dropTagIntoTag(fromTag: string, targetTag: string): void {
    const from = normalizeTag(fromTag);
    const target = normalizeTag(targetTag);
    if (!from || !target) return;
    if (from === target) return;
    if (target === from || target.startsWith(`${from}/`)) {
      new Notice("不能把标签拖进它自己或它的子标签里。");
      return;
    }
    const leaf = from.split("/").pop() ?? from;
    const newTag = `${target}/${leaf}`;
    if (newTag === from) {
      new Notice(`#${from} 已经在 #${target} 下，无需移动。`);
      return;
    }
    this.dropTagTo(from, newTag);
  }

  private dropTagTo(from: string, newTag: string): void {
    if (from === newTag) return;
    const node = this.model?.allNodes.get(from);
    if (!node) return;
    const files = this.collectSubtreeFiles(node, true);
    if (!files.length) {
      new Notice(`#${from} 下没有笔记可改挂。`);
      return;
    }
    const merge = !!this.model?.allNodes.has(newTag);
    runBulkAction(this.plugin, {
      title: `移动标签 #${from} → #${newTag}`,
      detail: `把 #${from}（含子标签，${files.length} 篇）整体改挂到 #${newTag}${merge ? "（目标已存在，将合并过去）" : ""}（标签重命名，frontmatter + 正文内联）。`,
      req: {
        files,
        kind: "tag",
        mode: "rename",
        tag: from,
        tagNewName: newTag,
        includeDescendants: true,
      },
      onDone: () => {
        this.syncRulesAfterTagRename(from, newTag);
        this.expandTagPath(newTag);
        this.forceNext = true;
        this.refresh(0);
      },
    });
  }

  /** 标签改名 / 移动后同步忽略与去一级规则，避免设置里留下悬空旧名。 */
  private syncRulesAfterTagRename(fromRaw: string, toRaw: string): void {
    const from = normalizeTag(fromRaw);
    const to = normalizeTag(toRaw);
    if (!from || !to || from === to) return;
    const ig = this.ignoreRoots;
    const ni = renameTagRules(ig, from, to);
    if (ni.some((r, i) => r !== ig[i])) {
      this.plugin.settings.tagTreeIgnoreTags = ni;
      void this.plugin.saveSettings();
    }
    const sk = [...this.skipRoots];
    const ns = renameTagRules(sk, from, to);
    if (ns.some((r, i) => r !== sk[i])) {
      this.plugin.settings.tagTreeSkipRoots = ns;
      void this.plugin.saveSettings();
    }
  }

  // ───────────────────────────── 特殊标签管理 ─────────────────────────────

  private renderSpecialPanel(parent: HTMLElement): void {
    const box = parent.createDiv({ cls: "wtt-special" });
    const head = box.createDiv({ cls: "wtt-special-head" });
    head.createSpan({ cls: "wtt-special-title", text: "特殊标签" });
    const close = head.createEl("button", {
      cls: "wtt-special-close",
      attr: { type: "button", title: "关闭特殊标签面板", "aria-label": "关闭特殊标签面板" },
    });
    setIcon(close, "x");
    close.addEventListener("click", () => {
      this.specialPanelOpen = false;
      this.forceNext = true;
      this.refresh(0);
    });

    const mkBlock = (
      title: string,
      hint: string,
      items: string[],
      placeholder: string,
      onAdd: (v: string) => void,
      onRemove: (v: string) => void,
    ): void => {
      const block = box.createDiv({ cls: "wtt-special-block" });
      const label = block.createDiv({ cls: "wtt-special-label" });
      label.createSpan({ cls: "wtt-special-label-text", text: title });
      label.createSpan({ cls: "wtt-special-hint", text: hint });
      const chips = block.createDiv({ cls: "wtt-special-chips" });
      if (!items.length) {
        chips.createSpan({ cls: "wtt-special-empty", text: "未设置" });
      } else {
        for (const item of items) {
          const chip = chips.createSpan({ cls: "wtt-special-chip" });
          chip.createSpan({ text: item });
          const x = chip.createEl("button", {
            cls: "wtt-special-x",
            attr: { type: "button", title: `移除 ${item}`, "aria-label": `移除 ${item}` },
          });
          setIcon(x, "x");
          x.addEventListener("click", (e) => {
            e.stopPropagation();
            onRemove(item);
          });
        }
      }
      const form = block.createDiv({ cls: "wtt-special-form" });
      const input = form.createEl("input", {
        cls: "wtt-special-input",
        attr: { type: "text", placeholder, "aria-label": placeholder },
      });
      const add = form.createEl("button", {
        cls: "wtt-special-add",
        attr: { type: "button", title: "添加" },
        text: "添加",
      });
      const commit = (): void => {
        const v = normalizeTag(input.value);
        if (!v) return;
        input.value = "";
        onAdd(v);
      };
      add.addEventListener("click", commit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      });
    };

    mkBlock(
      "忽略（整根隐藏 / 前缀）",
      "不带 * 只隐藏该标签及其子标签（如 日常 不会误伤 日常记录）；末尾加 * 按字符串前缀忽略。默认 高亮块* 覆盖文档内高亮块标签；命中的文件仍留在未分类。",
      this.ignoreRoots,
      "标签 / 根，末尾 * 表示前缀，如 高亮块*",
      (v) => this.addIgnoreRoot(v),
      (v) => this.removeIgnoreRoot(v),
    );
    mkBlock(
      "去一级（只作命名空间根）",
      "仅支持顶层标签根（不含 /），且该根没有直属文件时生效：跳过它，把二级标签提升到顶层。",
      [...this.skipRoots],
      "顶层标签根，如 关键词",
      (v) => this.addSkipRoot(v),
      (v) => this.removeSkipRoot(v),
    );
  }

  private addIgnoreRoot(value: string): void {
    const v = normalizeIgnoreRule(value);
    if (!v) {
      new Notice("忽略规则格式不对：星号只能放在末尾，如 高亮块*");
      return;
    }
    const list = this.ignoreRoots;
    if (list.some((x) => x === v)) return;
    this.plugin.settings.tagTreeIgnoreTags = [...list, v];
    void this.plugin.saveSettings();
    this.forceNext = true;
    this.refresh(0);
  }

  private removeIgnoreRoot(value: string): void {
    const v = normalizeTag(value);
    this.plugin.settings.tagTreeIgnoreTags = this.ignoreRoots.filter((x) => x !== v);
    void this.plugin.saveSettings();
    this.forceNext = true;
    this.refresh(0);
  }

  private addSkipRoot(value: string): void {
    const v = normalizeTag(value);
    if (!v) return;
    if (v.includes("/")) {
      new Notice("去一级只支持顶层标签根（不含 /）");
      return;
    }
    const list = [...this.skipRoots];
    if (list.includes(v)) return;
    this.plugin.settings.tagTreeSkipRoots = [...list, v];
    void this.plugin.saveSettings();
    const node = this.model?.allNodes.get(v);
    if (node && node.direct > 0) {
      new Notice(`已记录去一级 #${v}；它当前有 ${node.direct} 篇直属文件，暂不生效（移走直属文件后才会提升）。`);
    }
    this.forceNext = true;
    this.refresh(0);
  }

  private removeSkipRoot(value: string): void {
    const v = normalizeTag(value);
    this.plugin.settings.tagTreeSkipRoots = [...this.skipRoots].filter((x) => x !== v);
    void this.plugin.saveSettings();
    this.forceNext = true;
    this.refresh(0);
  }

  /** 供其它视图调用：跳到标签树并定位 / 展开该标签。 */
  revealTag(full: string): void {
    const tag = String(full ?? "").trim().replace(/^#+/, "");
    if (!tag) return;
    this.mode = "tree";
    this.filterText = "";
    if (this.searchEl) this.searchEl.value = "";
    this.expandTagPath(tag);
    this.highlightTag = tag;
    this.forceNext = true;
    this.refresh(0);
  }

  // ───────────────────────────── 右键菜单 / 批量 ─────────────────────────────

  private collectSubtreeFiles(node: TagTreeNode, includeDescendants: boolean): TFile[] {
    const out: TFile[] = [];
    const seen = new Set<string>();
    const push = (arr: Iterable<TagFileInput>): void => {
      for (const f of arr) {
        if (seen.has(f.path)) continue;
        seen.add(f.path);
        const tf = this.app.vault.getAbstractFileByPath(f.path);
        if (tf instanceof TFile) out.push(tf);
      }
    };
    if (includeDescendants) push(node.subtreeFiles.values());
    else push(node.directFiles);
    return out;
  }

  /** 文件行右键：像文件浏览器一样提供打开 / 新标签页 / 标签管理与清除 / 复制路径。 */
  private openFileMenu(evt: MouseEvent, file: TagFileInput, branchFull: string): void {
    const tf = this.app.vault.getAbstractFileByPath(file.path);
    if (!(tf instanceof TFile)) {
      new Notice("文件已不存在，标签将在下次刷新后更新。");
      return;
    }
    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle("打开")
        .setIcon("file-text")
        .onClick(() => void this.app.workspace.getLeaf(false).openFile(tf)),
    );
    menu.addItem((i) =>
      i
        .setTitle("在新标签页打开")
        .setIcon("file-plus")
        .onClick(() => void this.app.workspace.getLeaf("tab").openFile(tf)),
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("添加标签…")
        .setIcon("tags")
        .onClick(() => openBulkPropsFor(this.plugin, [tf], "add", undefined, "tag")),
    );
    const directTags = new Set(file.tags.map((t) => normalizeTag(t)));
    const branch = normalizeTag(branchFull);
    if (branch && directTags.has(branch)) {
      menu.addItem((i) =>
        i
          .setTitle(`移除当前标签 #${branch}`)
          .setIcon("tag")
          .onClick(() =>
            runBulkAction(this.plugin, {
              title: `移除标签 #${branch}`,
              detail: `从「${tf.basename}」移除标签 #${branch}（frontmatter 与正文内联一起清理，其它标签保留）。`,
              req: { files: [tf], kind: "tag", mode: "delete", tag: branch, includeDescendants: false },
              onDone: () => {
                this.forceNext = true;
                this.refresh(0);
              },
            }),
          ),
      );
    }
    menu.addItem((i) =>
      i
        .setTitle("清除全部标签（移到未分类）")
        .setIcon("circle-slash")
        .onClick(() => this.dropFileToUntagged(file.path)),
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("复制路径")
        .setIcon("copy")
        .onClick(() => {
          const task = navigator.clipboard?.writeText?.(file.path);
          if (!task) {
            new Notice("当前环境不支持自动复制路径。");
            return;
          }
          void task.then(
            () => new Notice("已复制路径"),
            () => new Notice("复制路径失败。"),
          );
        }),
    );
    menu.showAtMouseEvent(evt);
  }

  private openTagMenu(evt: MouseEvent, node: TagTreeNode): void {
    const menu = new Menu();
    const allFiles = this.collectSubtreeFiles(node, true);
    const exactFiles = this.collectSubtreeFiles(node, false);
    menu.addItem((i) => i.setTitle(`标签 #${node.full} · ${node.x} 篇 / ${node.z} 次归属`).setIcon("tag").setDisabled(true));
    const root = tagRootOf(node.full);
    const rootNode = this.model?.allNodes.get(root);
    const skipped = this.skipRoots.has(root);
    const canSkip = skipped || !rootNode || rootNode.direct === 0;
    menu.addItem((i) =>
      i
        .setTitle(`忽略 #${node.full}（含子标签）`)
        .setIcon("eye-off")
        .onClick(() => this.addIgnoreRoot(node.full)),
    );
    if (node.full !== root) {
      menu.addItem((i) =>
        i
          .setTitle(`忽略整个根 #${root}`)
          .setIcon("eye-off")
          .onClick(() => this.addIgnoreRoot(root)),
      );
    }
    menu.addItem((i) => {
      i.setTitle(
        skipped
          ? `取消去一级 #${root}`
          : canSkip
            ? `去一级 #${root}（只作命名空间根）`
            : `去一级不可用：#${root} 有直属文件`,
      ).setIcon("folders");
      if (!canSkip) {
        i.setDisabled(true);
      } else {
        i.onClick(() => {
          if (skipped) this.removeSkipRoot(root);
          else this.addSkipRoot(root);
        });
      }
    });
    menu.addItem((i) =>
      i
        .setTitle("重命名标签…（含子标签）")
        .setIcon("pencil")
        .setDisabled(allFiles.length === 0)
        .onClick(() => void this.renameTagPrompt(node, allFiles)),
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(`删除此标签（仅精确，${exactFiles.length} 篇）`)
        .setIcon("trash")
        .setDisabled(exactFiles.length === 0)
        .onClick(() => this.deleteTag(node.full, exactFiles, false)),
    );
    menu.addItem((i) =>
      i
        .setTitle(`删除标签及子标签（${allFiles.length} 篇）`)
        .setIcon("trash-2")
        .setDisabled(allFiles.length === 0)
        .onClick(() => this.deleteTag(node.full, allFiles, true)),
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("清除正文内联 #标签（保留 frontmatter）")
        .setIcon("eraser")
        .setDisabled(allFiles.length === 0)
        .onClick(() =>
          runBulkAction(this.plugin, {
            title: `清除正文内联 #${node.full}`,
            detail: `将从 ${allFiles.length} 篇笔记的正文里移除内联 #${node.full}（含子标签）；frontmatter 的 tags 保留不动。`,
            req: {
              files: allFiles,
              kind: "tag",
              mode: "delete",
              tag: node.full,
              includeDescendants: true,
              inlineOnly: true,
            },
            onDone: () => {
              this.forceNext = true;
              this.refresh(0);
            },
          }),
        ),
    );
    menu.showAtMouseEvent(evt);
  }

  private deleteTag(tag: string, files: TFile[], desc: boolean): void {
    runBulkAction(this.plugin, {
      title: `删除标签 #${tag}`,
      detail: `将从 ${files.length} 篇笔记里删除标签 #${tag}${desc ? "（含子标签）" : "（仅精确）"}：frontmatter 与正文内联一起清理。`,
      req: { files, kind: "tag", mode: "delete", tag, includeDescendants: desc },
      onDone: () => {
        this.forceNext = true;
        this.refresh(0);
      },
    });
  }

  private async renameTagPrompt(node: TagTreeNode, files: TFile[]): Promise<void> {
    const raw = await promptText(this.plugin, {
      title: `重命名标签 #${node.full}`,
      label: `把 ${files.length} 篇笔记里的 #${node.full}（含子标签）重命名为：`,
      placeholder: "新标签名（可用 / 分层）",
      initial: node.full,
      validate: (v) => {
        const n = normalizeTag(v);
        if (!n) return "标签名不能为空";
        if (n === node.full) return "与新名相同";
        if (/[\s#*]/.test(n)) return "标签名不能含空格、# 或 *";
        return null;
      },
    });
    const nn = raw ? normalizeTag(raw) : "";
    if (!nn || nn === node.full) return;
    runBulkAction(this.plugin, {
      title: `重命名 #${node.full} → #${nn}`,
      detail: `将把 ${files.length} 篇笔记里的 #${node.full}（含子标签）重命名为 #${nn}（frontmatter + 正文内联）。`,
      req: {
        files,
        kind: "tag",
        mode: "rename",
        tag: node.full,
        tagNewName: nn,
        includeDescendants: true,
      },
      onDone: () => {
        this.syncRulesAfterTagRename(node.full, nn);
        this.expandTagPath(nn);
        this.forceNext = true;
        this.refresh(0);
      },
    });
  }

  private toggleSelect(tag: string): void {
    if (this.selectedTags.has(tag)) this.selectedTags.delete(tag);
    else this.selectedTags.add(tag);
    this.forceNext = true;
    this.refresh(0);
  }

  private renderBatchBar(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "wtt-batchbar" });
    bar.createSpan({ cls: "wtt-batch-stat", text: this.batchStatText() });
    const acts = bar.createDiv({ cls: "wtt-batch-actions" });
    const mk = (icon: string, label: string, title: string, onClick: () => void): void => {
      const b = acts.createEl("button", {
        cls: "wtt-batch-btn",
        attr: { type: "button", title, "aria-label": title },
      });
      setIcon(b.createSpan({ cls: "wtt-batch-ico" }), icon);
      b.createSpan({ text: label });
      b.disabled = this.selectedTags.size === 0;
      b.addEventListener("click", onClick);
    };
    mk("tag", "新增", "给所选标签下的笔记批量添加标签", () => this.batchAddTagsToSelected());
    mk("pencil", "改名", "批量重命名所选标签（仅精确匹配所选标签）", () => this.batchRenameSelectedTags());
    mk("trash-2", "删除", "批量删除所选标签本身（子标签保留）", () => this.batchDeleteSelectedTags());
    const exit = acts.createEl("button", {
      cls: "wtt-batch-btn is-ghost",
      attr: { type: "button", title: "退出多选", "aria-label": "退出多选" },
      text: "退出",
    });
    exit.addEventListener("click", () => {
      this.batchMode = false;
      this.selectedTags.clear();
      this.forceNext = true;
      this.refresh(0);
    });
  }

  private batchStatText(): string {
    const n = this.selectedTags.size;
    return n ? `已选 ${n} 个标签` : "多选：点标签行勾选";
  }

  private filesUnderSelectedTags(includeDescendants: boolean): TFile[] {
    const m = this.model;
    if (!m) return [];
    const out: TFile[] = [];
    const seen = new Set<string>();
    for (const tag of this.selectedTags) {
      const node = m.allNodes.get(tag);
      if (!node) continue;
      for (const f of this.collectSubtreeFiles(node, includeDescendants)) {
        if (seen.has(f.path)) continue;
        seen.add(f.path);
        out.push(f);
      }
    }
    return out;
  }

  private batchAddTagsToSelected(): void {
    const files = this.filesUnderSelectedTags(true);
    if (!files.length) {
      new Notice("所选标签下没有笔记可添加。");
      return;
    }
    openBulkPropsFor(this.plugin, files, "add", undefined, "tag");
  }

  private batchRenameSelectedTags(): void {
    const names = Array.from(this.selectedTags);
    if (!names.length) return;
    const files = this.filesUnderSelectedTags(false);
    if (!files.length) {
      new Notice("所选标签下没有笔记可改写。");
      return;
    }
    openKeyBatchRenameModal(this.plugin.app, {
      kind: "tag",
      names,
      onSubmit: (pairs) => {
        runBulkAction(this.plugin, {
          title: `批量重命名标签（${pairs.length} 个）`,
          detail: `将把 ${files.length} 篇笔记里的 ${pairs.length} 个所选标签分别改名（仅精确匹配；子标签保留原样，需要改子标签请一并选中）：${pairs.map((p) => `#${p.from} → #${p.to}`).join("、")}。`,
          req: {
            files,
            kind: "tag",
            mode: "rename",
            tagRenames: pairs,
            includeDescendants: false,
          },
          onDone: () => {
            for (const p of pairs) this.syncRulesAfterTagRename(p.from, p.to);
            this.selectedTags.clear();
            this.forceNext = true;
            this.refresh(0);
          },
        });
      },
    });
  }

  private batchDeleteSelectedTags(): void {
    const tags = Array.from(this.selectedTags);
    if (!tags.length) return;
    const files = this.filesUnderSelectedTags(false);
    if (!files.length) {
      new Notice("所选标签下没有笔记可删除。");
      return;
    }
    runBulkAction(this.plugin, {
      title: `批量删除标签（${tags.length} 个）`,
      detail: `将从 ${files.length} 篇笔记里删除所选标签 ${tags.map((t) => `#${t}`).join(" ")}（仅精确匹配，子标签保留）。`,
      req: { files, kind: "tag", mode: "delete", tags, includeDescendants: false },
      onDone: () => {
        this.selectedTags.clear();
        this.forceNext = true;
        this.refresh(0);
      },
    });
  }
}
