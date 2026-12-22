// 大纲结构工作台（2026-12-18 · 侧边栏视图）
// 定位：跟随当前打开文档的大纲树 —— 虚拟编号 / 每节字数 / 完整标题；
// 折叠（默认折叠 H3 以下）+ 原生拖拽排序 + 主动多选（Ctrl/Shift 点选）
// + 统一等级/统一升降级 + 简易笔记重构（拆分为新笔记 / 移动到其他笔记）。
// 纯逻辑在 outline-structure-ops.ts（可单测）；本文件只做 Obsidian 壳与 DOM。

import { copyToClipboard } from "../ui/clipboard";
import { headCollapseStore } from "../ui/head-card.ts";
import { App, FuzzySuggestModal, ItemView, MarkdownView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import { applyModalLanguage } from "../ui/modal-language.ts";
import {
  defaultCollapsedLines,
  descendantCount,
  duplicateTitleLines,
  hasChildNodes,
  moveSection,
  nudgeSection,
  outlineToMarkdown,
  parseOutline,
  setHeadingLevels,
  setHeadingLevelsTo,
  visibleOutlineLines,
  type OutlineNode,
} from "./outline-structure-ops.ts";

export const OUTLINE_STRUCTURE_VIEW_TYPE = "workbench-outline-structure";

const REFRESH_DEBOUNCE_MS = 260;

/** 移动到其他笔记时的选择器：直接搜索 Markdown 文件，选中即移动 */
class NotePickModal extends FuzzySuggestModal<TFile> {
  private readonly items: TFile[];
  private readonly onPick: (file: TFile) => void;
  constructor(app: App, items: TFile[], onPick: (file: TFile) => void) {
    super(app);
    this.items = items;
    this.onPick = onPick;
    this.setPlaceholder("搜索要移动到的笔记…");
  }
  onOpen(): void {
    super.onOpen();
    applyModalLanguage(this, { size: "sm" });
  }
  getItems(): TFile[] {
    return this.items;
  }
  getItemText(item: TFile): string {
    return item.path;
  }
  onChooseItem(item: TFile): void {
    this.onPick(item);
  }
}

export class OutlineStructureView extends ItemView {
  private file: TFile | null = null;
  private text = "";
  private nodes: OutlineNode[] = [];
  private dups = new Set<number>();
  /** 折叠偏好：heading 身份（level|text#同标题序号）→ 是否折叠；未记录走默认（H3 以下折叠） */
  private collapsePrefs = new Map<string, boolean>();
  private collapsed = new Set<number>();
  private visible = new Set<number>();
  private lastPath = "";
  private selectMode = false;
  private selected = new Set<number>();
  private anchorLine: number | null = null;
  private timer: number | null = null;
  private dragLine: number | null = null;
  private dropLine: number | null = null;
  private dropPos: "before" | "after" = "before";
  private metaEl: HTMLElement | null = null;
  private actionsEl: HTMLElement | null = null;
  private listEl: HTMLElement | null = null;
  private selectBtnEl: HTMLButtonElement | null = null;
  private selectLabelEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  getViewType(): string {
    return OUTLINE_STRUCTURE_VIEW_TYPE;
  }
  getDisplayText(): string {
    return "大纲结构工作台";
  }
  getIcon(): string {
    return "list-tree";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("os-root");

    const head = root.createDiv({ cls: "os-head" });

    // Obsidian 侧栏已有原生视图标题；插件内不再重复品牌行，第一行直接放高频工具。
    const tools = head.createDiv({ cls: "os-tools" });
    const foldBtn = tools.createEl("button", {
      cls: "os-tool",
      attr: { type: "button", "aria-label": "重新按默认折叠（折叠 H3 以下）" },
    });
    setIcon(foldBtn, "chevrons-down-up");
    foldBtn.createSpan({ text: "折叠" });
    foldBtn.addEventListener("click", () => this.setAllFolded("default"));

    const unfoldBtn = tools.createEl("button", {
      cls: "os-tool",
      attr: { type: "button", "aria-label": "展开全部标题" },
    });
    setIcon(unfoldBtn, "chevrons-up-down");
    unfoldBtn.createSpan({ text: "展开" });
    unfoldBtn.addEventListener("click", () => this.setAllFolded("expand"));

    const copyBtn = tools.createEl("button", {
      cls: "os-tool",
      attr: { type: "button", "aria-label": "把当前大纲复制为 Markdown 嵌套列表（含编号与字数）" },
    });
    setIcon(copyBtn, "copy");
    copyBtn.createSpan({ text: "复制" });
    copyBtn.addEventListener("click", () => void this.copyOutline());

    // 多选是主动模式切换，放在工具行右侧；Ctrl/⌘ 点行仍可临时进入多选。
    const selectBtn = tools.createEl("button", {
      cls: "os-tool os-multi-toggle",
      attr: { type: "button", "aria-label": "开启多选：也可 Ctrl/⌘ 点击行、Shift 连选" },
    });
    setIcon(selectBtn, "check-square");
    const selectLabel = selectBtn.createSpan({ text: "多选" });
    this.selectBtnEl = selectBtn;
    this.selectLabelEl = selectLabel;
    selectBtn.addEventListener("click", () => {
      this.setSelectMode(!this.selectMode);
      if (!this.selectMode) {
        this.selected.clear();
        this.anchorLine = null;
      }
      this.render();
    });

    // P1-5b（2026-12-22）：头部可收起 —— 收起后隐藏工具行与批量动作行，只留状态行，给大纲列表让高度。
    const statusRow = head.createDiv({ cls: "os-status-row" });
    this.metaEl = statusRow.createDiv({ cls: "os-meta", text: "跟随当前笔记" });
    const headStore = headCollapseStore("outline-structure");
    const headToggle = statusRow.createEl("button", {
      cls: "os-head-toggle",
      attr: { type: "button" },
    });
    const paintHeadCollapsed = (): void => {
      const collapsed = headStore.get();
      root.toggleClass("is-head-collapsed", collapsed);
      const label = collapsed ? "展开头部卡片" : "收起头部卡片";
      headToggle.setAttr("aria-expanded", collapsed ? "false" : "true");
      headToggle.setAttr("aria-label", label);
      headToggle.setAttr("title", label);
      setIcon(headToggle, collapsed ? "chevron-down" : "chevron-up");
    };
    headToggle.addEventListener("click", () => {
      headStore.set(!headStore.get());
      paintHeadCollapsed();
    });
    paintHeadCollapsed();
    this.actionsEl = root.createDiv({ cls: "os-actions" });
    this.listEl = root.createDiv({ cls: "os-list" });

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (mv?.file) this.file = mv.file;
        this.scheduleReload();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file && file.extension === "md") {
          this.file = file;
          this.scheduleReload();
        }
      }),
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (this.file && file.path === this.file.path) this.scheduleReload();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("editor-change", () => {
        const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (mv?.file && this.file && mv.file.path === this.file.path) this.scheduleReload();
      }),
    );

    const active = this.app.workspace.getActiveViewOfType(MarkdownView)?.file ?? this.app.workspace.getActiveFile();
    if (active && active.extension === "md") this.file = active;
    await this.reload();
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleReload(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.reload();
    }, REFRESH_DEBOUNCE_MS);
  }

  private findMarkdownView(file: TFile): MarkdownView | null {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file?.path === file.path) return view;
    }
    return null;
  }

  /** 无活动 Markdown 时，允许手动选择一篇笔记作为当前大纲来源。 */
  private pickFileToFollow(): void {
    const files = this.app.vault.getMarkdownFiles();
    new NotePickModal(this.app, files, (file) => {
      this.file = file;
      this.lastPath = "";
      void this.reload();
    }).open();
  }

  /** 标题身份：层级 + 标题文字 + 同名序号，尽量在正文编辑后仍能认出同一标题 */
  private identities(): Map<number, string> {
    const occ = new Map<string, number>();
    const out = new Map<number, string>();
    for (const n of this.nodes) {
      const base = `${n.level}|${n.text.trim().toLowerCase()}`;
      const k = (occ.get(base) ?? 0) + 1;
      occ.set(base, k);
      out.set(n.line, `${base}#${k}`);
    }
    return out;
  }

  private applyCollapsedState(): void {
    const ids = this.identities();
    const defaults = defaultCollapsedLines(this.nodes);
    this.collapsed = new Set<number>();
    for (const n of this.nodes) {
      const pref = this.collapsePrefs.get(ids.get(n.line) ?? "");
      const isCollapsed = pref ?? defaults.has(n.line);
      if (isCollapsed) this.collapsed.add(n.line);
    }
    this.visible = visibleOutlineLines(this.nodes, this.collapsed);
    this.selected = new Set([...this.selected].filter((ln) => this.visible.has(ln)));
    if (this.anchorLine !== null && !this.visible.has(this.anchorLine)) this.anchorLine = null;
  }

  private async reload(): Promise<void> {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.file) {
      this.text = "";
      this.nodes = [];
      this.dups = new Set();
      this.collapsed = new Set();
      this.visible = new Set();
      this.selected.clear();
      this.anchorLine = null;
      this.lastPath = "";
      this.render();
      return;
    }
    const path = this.file.path;
    if (path !== this.lastPath) {
      this.lastPath = path;
      this.collapsePrefs.clear();
      this.selected.clear();
      this.anchorLine = null;
    }
    const mv = this.findMarkdownView(this.file);
    try {
      this.text = mv ? mv.editor.getValue() : await this.app.vault.cachedRead(this.file);
    } catch {
      this.text = "";
    }
    this.nodes = parseOutline(this.text.split("\n"), "chinese");
    this.dups = duplicateTitleLines(this.nodes);
    const alive = new Set(this.nodes.map((n) => n.line));
    this.selected = new Set([...this.selected].filter((ln) => alive.has(ln)));
    this.applyCollapsedState();
    this.render();
  }

  private render(): void {
    if (!this.listEl || !this.metaEl || !this.actionsEl) return;
    this.selectBtnEl?.toggleClass("is-active", this.selectMode);
    this.selectBtnEl?.setAttribute("aria-pressed", String(this.selectMode));
    if (this.selectLabelEl) this.selectLabelEl.textContent = this.selectMode ? "完成" : "多选";

    const scrollTop = this.listEl.scrollTop;
    this.metaEl.empty();
    if (!this.file) {
      this.metaEl.createSpan({ text: "未跟随笔记" });
      this.renderActions();
      this.listEl.empty();
      const empty = this.listEl.createDiv({ cls: "os-empty is-guide" });
      const icon = empty.createDiv({ cls: "os-empty-icon", attr: { "aria-hidden": "true" } });
      setIcon(icon, "file-text");
      empty.createDiv({ cls: "os-empty-title", text: "选择一篇笔记开始整理大纲" });
      empty.createDiv({ cls: "os-empty-text", text: "在编辑器打开 Markdown 后会自动跟随，也可以直接从文件列表选择。" });
      const pick = empty.createEl("button", { cls: "os-tool os-empty-add", attr: { type: "button" } });
      setIcon(pick, "search");
      pick.createSpan({ text: "选择笔记" });
      pick.addEventListener("click", () => this.pickFileToFollow());
      return;
    }
    const total = this.nodes.reduce((sum, n) => sum + n.selfCount, 0);
    const hidden = this.nodes.length - this.visible.size;
    const name = this.file.basename;
    this.metaEl.createSpan({ cls: "os-file", text: name, attr: { "aria-label": `当前笔记：${this.file.path}` } });
    this.metaEl.createSpan({
      cls: "os-stat",
      text: `${this.nodes.length} 个标题 · ${total.toLocaleString("en-US")} 字${hidden > 0 ? ` · 已折叠 ${hidden}` : ""}`,
    });
    this.renderActions();
    this.listEl.empty();

    if (this.nodes.length === 0) {
      const empty = this.listEl.createDiv({ cls: "os-empty" });
      empty.createDiv({ cls: "os-empty-text", text: "这篇笔记还没有标题。" });
      const add = empty.createEl("button", { cls: "os-tool os-empty-add", attr: { type: "button" } });
      setIcon(add, "plus");
      add.createSpan({ text: "插入第一个标题" });
      add.addEventListener("click", () => void this.applyText(`${this.text.trimEnd()}\n\n# 新标题\n`));
      return;
    }

    for (let idx = 0; idx < this.nodes.length; idx++) {
      const n = this.nodes[idx]!;
      if (!this.visible.has(n.line)) continue;
      const hasChild = hasChildNodes(this.nodes, idx);
      const isCollapsed = this.collapsed.has(n.line);
      const row = this.listEl.createDiv({ cls: "os-row" });
      row.setAttribute("data-line", String(n.line));
      row.setAttribute("data-depth", String(n.depth));
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-label", `编号 ${n.number}，H${n.level}，${n.text || "空标题"}，本节 ${n.selfCount} 字`);
      row.toggleClass("is-selected", this.selected.has(n.line));
      row.toggleClass("is-dup", this.dups.has(n.line));
      row.toggleClass("is-empty", !n.text);
      row.draggable = true;

      if (hasChild) {
        const fold = row.createEl("button", {
          cls: "os-fold",
          attr: {
            type: "button",
            "aria-expanded": String(!isCollapsed),
            "aria-label": isCollapsed ? `展开「${n.text || "空标题"}」的子节` : `折叠「${n.text || "空标题"}」的子节`,
            title: isCollapsed ? "展开子节" : "折叠子节",
          },
        });
        setIcon(fold, isCollapsed ? "chevron-right" : "chevron-down");
        fold.addEventListener("click", (e) => {
          e.stopPropagation();
          this.toggleFold(n.line);
        });
      } else {
        row.createSpan({ cls: "os-fold is-spacer", attr: { "aria-hidden": "true" } });
      }

      if (this.selectMode) {
        const check = row.createEl("input", { cls: "os-check", attr: { type: "checkbox" } });
        check.checked = this.selected.has(n.line);
        check.addEventListener("click", (e) => {
          e.stopPropagation();
          this.toggleSelect(n.line);
        });
      }

      const handle = row.createSpan({ cls: "os-handle", attr: { "aria-hidden": "true" } });
      setIcon(handle, "grip-vertical");

      const num = row.createSpan({ cls: "os-num", text: n.number, attr: { "aria-label": `编号 ${n.number}（H${n.level}）` } });
      if (n.depth >= 3) num.addClass("is-deep");
      const title = row.createSpan({ cls: "os-title", text: n.text || "（空标题）" });
      if (!n.text) title.addClass("is-empty-title");
      title.setAttribute("aria-label", n.text || "空标题");

      if (isCollapsed && hasChild) {
        const kids = descendantCount(this.nodes, idx);
        if (kids > 0) {
          row.createSpan({
            cls: "os-kids",
            text: `+${kids}`,
            attr: { "aria-label": `已折叠 ${kids} 个子标题`, title: `已折叠 ${kids} 个子标题` },
          });
        }
      }

      row.createSpan({
        cls: "os-words",
        text: n.selfCount.toLocaleString("en-US"),
        attr: { "aria-label": `本节 ${n.selfCount} 字（含子节 ${n.totalCount} 字）` },
      });

      row.addEventListener("click", (e) => {
        if (this.selectMode || e.ctrlKey || e.metaKey || e.shiftKey) {
          if (e.shiftKey) {
            e.preventDefault();
            if (!this.selectMode) this.setSelectMode(true);
            this.selectRangeTo(n.line);
            this.render();
            return;
          }
          if (!this.selectMode) this.setSelectMode(true);
          this.toggleSelect(n.line);
          return;
        }
        this.jumpTo(n.line);
      });
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (this.selectMode) this.toggleSelect(n.line);
          else this.jumpTo(n.line);
        } else if (e.key === " ") {
          e.preventDefault();
          if (!this.selectMode) this.setSelectMode(true);
          this.toggleSelect(n.line);
        }
      });

      row.addEventListener("dragstart", (e) => {
        this.dragLine = n.line;
        row.addClass("is-dragging");
        e.dataTransfer?.setData("text/plain", String(n.line));
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });
      row.addEventListener("dragend", () => {
        this.dragLine = null;
        this.clearDropHint();
        this.listEl?.querySelectorAll(".is-dragging").forEach((el) => el.removeClass("is-dragging"));
      });
      row.addEventListener("dragover", (e) => {
        if (this.dragLine === null || this.dragLine === n.line) return;
        const src = this.nodes.find((x) => x.line === this.dragLine);
        if (src && n.line > src.line && n.line < src.endLine) return; // 不能拖进自己子树
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        const pos: "before" | "after" = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
        if (this.dropLine !== n.line || this.dropPos !== pos) {
          this.clearDropHint();
          this.dropLine = n.line;
          this.dropPos = pos;
          row.addClass(pos === "before" ? "is-drop-before" : "is-drop-after");
        }
      });
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        const from = this.dragLine;
        const line = this.dropLine;
        const pos = this.dropPos;
        this.dragLine = null;
        this.clearDropHint();
        if (from === null || line === null) return;
        const next = moveSection(this.text, from, line, pos);
        if (next !== this.text) {
          this.selected.clear();
          this.anchorLine = null;
          void this.applyText(next);
        }
      });
    }
    this.listEl.scrollTop = scrollTop;
  }

  private setSelectMode(on: boolean): void {
    this.selectMode = on;
    this.selectBtnEl?.toggleClass("is-active", on);
    this.selectBtnEl?.setAttribute("aria-pressed", String(on));
    if (this.selectLabelEl) this.selectLabelEl.textContent = on ? "完成" : "多选";
  }

  private clearDropHint(): void {
    this.dropLine = null;
    this.listEl?.querySelectorAll(".is-drop-before,.is-drop-after").forEach((el) => {
      el.removeClass("is-drop-before");
      el.removeClass("is-drop-after");
    });
  }

  private toggleFold(line: number): void {
    const id = this.identities().get(line);
    if (!id) return;
    const next = !this.collapsed.has(line);
    this.collapsePrefs.set(id, next);
    this.applyCollapsedState();
    this.render();
  }

  private setAllFolded(mode: "default" | "expand"): void {
    if (this.nodes.length === 0) return;
    if (mode === "default") {
      this.collapsePrefs.clear();
    } else {
      const ids = this.identities();
      this.collapsePrefs.clear();
      for (const n of this.nodes) {
        const id = ids.get(n.line);
        if (id) this.collapsePrefs.set(id, false);
      }
    }
    this.applyCollapsedState();
    this.render();
  }

  private toggleSelect(line: number): void {
    if (this.selected.has(line)) {
      this.selected.delete(line);
    } else {
      this.selected.add(line);
      this.anchorLine = line;
    }
    this.render();
  }

  private selectRangeTo(line: number): void {
    const visLines = this.nodes.filter((n) => this.visible.has(n.line)).map((n) => n.line);
    const anchor = this.anchorLine ?? line;
    const a = visLines.indexOf(anchor);
    const b = visLines.indexOf(line);
    if (a < 0 || b < 0) {
      this.selected.add(line);
      this.anchorLine = line;
      return;
    }
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    for (let i = lo; i <= hi; i++) this.selected.add(visLines[i]!);
    if (this.anchorLine === null) this.anchorLine = line;
  }

  private renderActions(): void {
    const bar = this.actionsEl;
    if (!bar) return;
    bar.empty();
    const show = this.selectMode && this.nodes.length > 0;
    bar.toggleClass("is-visible", show);
    if (!show) return;
    const lines = [...this.selected];
    const count = lines.length;
    bar.createSpan({ cls: "os-actions-count", text: `已选 ${count} 项` });

    const mk = (icon: string, label: string, aria: string, onClick: () => void, disabled = false): HTMLButtonElement => {
      const btn = bar.createEl("button", {
        cls: "os-btn",
        attr: { type: "button", "aria-label": aria },
      });
      setIcon(btn, icon);
      btn.createSpan({ text: label });
      if (disabled) btn.disabled = true;
      else btn.addEventListener("click", onClick);
      return btn;
    };

    mk("check-square", "全选", "选中当前可见的全部标题", () => {
      for (const n of this.nodes) if (this.visible.has(n.line)) this.selected.add(n.line);
      this.render();
    }, this.selected.size === this.visible.size);

    const levelSel = bar.createEl("select", {
      cls: "os-level-select",
      attr: { "aria-label": "把选中标题统一设为指定等级" },
    });
    levelSel.disabled = count === 0;
    const ph = levelSel.createEl("option", { text: "统一为…", value: "" });
    ph.selected = true;
    for (let lv = 1; lv <= 6; lv++) levelSel.createEl("option", { text: `H${lv}`, value: String(lv) });
    levelSel.addEventListener("change", () => {
      if (!levelSel.value) return;
      void this.changeLevelTo([...this.selected], Number(levelSel.value));
    });

    mk("arrow-up", "升一级", "把选中标题都提升一级", () => void this.changeLevel(lines, -1), count === 0);
    mk("arrow-down", "降一级", "把选中标题都降低一级", () => void this.changeLevel(lines, 1), count === 0);
    mk("chevrons-up", "上移", "把选中节上移一个同级位置（仅单选）", () => void this.nudge(lines, -1), count !== 1);
    mk("chevrons-down", "下移", "把选中节下移一个同级位置（仅单选）", () => void this.nudge(lines, 1), count !== 1);
    mk("scissors", "拆分", "把选中节拆分为独立新笔记", () => void this.splitSelected(lines), count === 0);
    mk("folder-input", "移动", "把选中节移动到其他笔记", () => void this.moveSelected(lines), count === 0);
    mk("x", "清除", "清除选择", () => {
      this.selected.clear();
      this.anchorLine = null;
      this.render();
    }, count === 0);
  }

  private jumpTo(line: number): void {
    if (!this.file) return;
    const mv = this.findMarkdownView(this.file);
    if (!mv) {
      void this.app.workspace.openLinkText(this.file.path, "", false);
      return;
    }
    try {
      mv.editor.setCursor({ line, ch: 0 });
      mv.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
      mv.editor.focus();
    } catch {
      /* 忽略视图状态差异 */
    }
  }

  private async applyText(next: string): Promise<void> {
    if (!this.file) return;
    const mv = this.findMarkdownView(this.file);
    if (mv) {
      const ed = mv.editor;
      const last = ed.lastLine();
      ed.replaceRange(next, { line: 0, ch: 0 }, { line: last, ch: ed.getLine(last).length });
    } else {
      await this.app.vault.modify(this.file, next);
    }
    this.text = next;
    await this.reload();
  }

  private async changeLevel(lines: number[], delta: number): Promise<void> {
    const next = setHeadingLevels(this.text, lines, delta);
    if (next !== this.text) await this.applyText(next);
  }

  private async changeLevelTo(lines: number[], level: number): Promise<void> {
    const next = setHeadingLevelsTo(this.text, lines, level);
    if (next !== this.text) await this.applyText(next);
    else this.render();
  }

  private async nudge(lines: number[], dir: -1 | 1): Promise<void> {
    if (lines.length !== 1) return;
    const next = nudgeSection(this.text, lines[0]!, dir);
    if (next !== this.text) {
      this.selected.clear();
      this.anchorLine = null;
      await this.applyText(next);
    }
  }

  /** 顶层选中节点：若父子同时选中，只保留父节，避免重复处理子区间 */
  private topSelected(lines: number[]): OutlineNode[] {
    const picked = this.nodes.filter((n) => lines.includes(n.line));
    return picked.filter((n) => !picked.some((p) => p.line < n.line && n.line < p.endLine));
  }

  private async copyOutline(): Promise<void> {
    if (this.nodes.length === 0) {
      new Notice("当前笔记没有标题可复制");
      return;
    }
    const md = outlineToMarkdown(this.nodes, true);
    try {
      await copyToClipboard(md);
      new Notice(`已复制 ${this.nodes.length} 条大纲`);
    } catch {
      new Notice("复制失败：剪贴板不可用");
    }
  }

  private uniqueNotePath(title: string): string {
    const base = (title || "未命名大纲").replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim() || "未命名大纲";
    const folder = this.file?.parent?.path && this.file.parent.path !== "/" ? `${this.file.parent.path}/` : "";
    let path = `${folder}${base}.md`;
    let i = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = `${folder}${base} ${i}.md`;
      i += 1;
    }
    return path;
  }

  private async splitSelected(lines: number[]): Promise<void> {
    if (!this.file) return;
    const nodes = this.topSelected(lines);
    if (nodes.length === 0) return;
    const arr = this.text.split("\n");
    const created: string[] = [];
    const replacements: Array<{ start: number; end: number; text: string }> = [];
    try {
      for (const n of nodes) {
        const body = arr.slice(n.line, n.endLine).join("\n").trimEnd();
        if (!body.trim()) continue;
        const path = this.uniqueNotePath(n.text);
        await this.app.vault.create(path, body + "\n");
        const base = path.split("/").pop()?.replace(/\.md$/, "") ?? n.text;
        created.push(path);
        replacements.push({ start: n.line, end: n.endLine, text: `> 已拆分至 [[${base}]]\n` });
      }
    } catch (e) {
      new Notice(`拆分失败：${String(e)}`);
      return;
    }
    if (created.length === 0) {
      new Notice("选中的节没有内容可拆分");
      return;
    }
    const nextLines = [...arr];
    for (const r of replacements.sort((a, b) => b.start - a.start)) {
      nextLines.splice(r.start, r.end - r.start, ...r.text.split("\n").slice(0, -1));
    }
    this.selected.clear();
    this.anchorLine = null;
    await this.applyText(nextLines.join("\n"));
    new Notice(`已拆分为 ${created.length} 篇新笔记（原位置保留链接）`);
  }

  private moveSelected(lines: number[]): void {
    if (!this.file) return;
    const nodes = this.topSelected(lines);
    if (nodes.length === 0) return;
    const files = this.app.vault.getMarkdownFiles().filter((f) => f.path !== this.file?.path);
    if (files.length === 0) {
      new Notice("没有其他 Markdown 笔记可移动");
      return;
    }
    new NotePickModal(this.app, files, (target) => {
      void this.doMoveTo(nodes, target);
    }).open();
  }

  private async doMoveTo(nodes: OutlineNode[], target: TFile): Promise<void> {
    if (!this.file) return;
    const arr = this.text.split("\n");
    const blocks = nodes.map((n) => arr.slice(n.line, n.endLine).join("\n").trimEnd()).filter((s) => s.trim());
    if (blocks.length === 0) {
      new Notice("选中的节没有内容可移动");
      return;
    }
    try {
      const existing = await this.app.vault.read(target);
      const merged = `${existing.trimEnd()}\n\n${blocks.join("\n\n")}\n`;
      await this.app.vault.modify(target, merged);
      const base = target.basename;
      const replacements = nodes.map((n) => ({ start: n.line, end: n.endLine, text: `> 已移动至 [[${base}]]\n` }));
      const nextLines = [...arr];
      for (const r of replacements.sort((a, b) => b.start - a.start)) {
        nextLines.splice(r.start, r.end - r.start, ...r.text.split("\n").slice(0, -1));
      }
      this.selected.clear();
      this.anchorLine = null;
      await this.applyText(nextLines.join("\n"));
      new Notice(`已移动 ${nodes.length} 节到「${base}」`);
    } catch (e) {
      new Notice(`移动失败：${String(e)}`);
    }
  }
}