// 大纲结构工作台（2026-12-18 · 侧边栏视图）
// 定位：跟随当前打开文档的大纲树 —— 虚拟编号 / 每节字数 / 完整标题；
// 原生拖拽排序 + 批量选择升降级 + 简易笔记重构（拆分为新笔记 / 移动到其他笔记）。
// 纯逻辑在 outline-structure-ops.ts（可单测）；本文件只做 Obsidian 壳与 DOM。

import { App, FuzzySuggestModal, ItemView, MarkdownView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import {
  duplicateTitleLines,
  moveSection,
  nudgeSection,
  outlineToMarkdown,
  parseOutline,
  setHeadingLevels,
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
  private selectMode = false;
  private selected = new Set<number>();
  private timer: number | null = null;
  private dragLine: number | null = null;
  private dropLine: number | null = null;
  private dropPos: "before" | "after" = "before";
  private metaEl: HTMLElement | null = null;
  private actionsEl: HTMLElement | null = null;
  private listEl: HTMLElement | null = null;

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
    const brand = head.createDiv({ cls: "os-brand" });
    const brandIcon = brand.createSpan({ cls: "os-brand-icon" });
    setIcon(brandIcon, "list-tree");
    brand.createSpan({ cls: "os-brand-label", text: "大纲结构工作台" });

    const tools = head.createDiv({ cls: "os-tools" });
    const selectBtn = tools.createEl("button", {
      cls: "os-tool",
      attr: { type: "button", "aria-label": "打开/关闭多选，用于批量调整等级与重构" },
    });
    setIcon(selectBtn, "check-square");
    selectBtn.createSpan({ text: "多选" });
    selectBtn.addEventListener("click", () => {
      this.selectMode = !this.selectMode;
      if (!this.selectMode) this.selected.clear();
      this.render();
    });

    const copyBtn = tools.createEl("button", {
      cls: "os-tool",
      attr: { type: "button", "aria-label": "把当前大纲复制为 Markdown 嵌套列表（含编号与字数）" },
    });
    setIcon(copyBtn, "copy");
    copyBtn.createSpan({ text: "复制" });
    copyBtn.addEventListener("click", () => void this.copyOutline());

    this.metaEl = head.createDiv({ cls: "os-meta", text: "跟随当前笔记" });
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

  private async reload(): Promise<void> {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.file) {
      this.text = "";
      this.nodes = [];
      this.dups = new Set();
      this.render();
      return;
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
    this.render();
  }

  private render(): void {
    if (!this.listEl || !this.metaEl || !this.actionsEl) return;
    this.metaEl.empty();
    if (!this.file) {
      this.metaEl.createSpan({ text: "打开一篇 Markdown 笔记后自动跟随" });
      this.renderActions();
      this.listEl.empty();
      return;
    }
    const total = this.nodes.reduce((sum, n) => sum + n.selfCount, 0);
    const name = this.file.basename;
    this.metaEl.createSpan({ cls: "os-file", text: name, attr: { "aria-label": `当前笔记：${this.file.path}` } });
    this.metaEl.createSpan({ cls: "os-stat", text: `${this.nodes.length} 个标题 · ${total.toLocaleString("en-US")} 字` });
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

    for (const n of this.nodes) {
      const row = this.listEl.createDiv({ cls: "os-row" });
      row.setAttribute("data-line", String(n.line));
      row.setAttribute("data-depth", String(n.depth));
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-label", `编号 ${n.number}，H${n.level}，${n.text || "空标题"}，本节 ${n.selfCount} 字`);
      row.toggleClass("is-selected", this.selected.has(n.line));
      row.toggleClass("is-dup", this.dups.has(n.line));
      row.draggable = true;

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
      const title = row.createSpan({
        cls: "os-title",
        text: n.text || "（空标题）",
      });
      if (!n.text) title.addClass("is-empty-title");
      title.setAttribute("aria-label", n.text || "空标题");
      if (n.depth >= 3) num.addClass("is-deep");

      const words = row.createSpan({
        cls: "os-words",
        text: n.selfCount.toLocaleString("en-US"),
        attr: { "aria-label": `本节 ${n.selfCount} 字（含子节 ${n.totalCount} 字）` },
      });

      row.addEventListener("click", () => {
        if (this.selectMode) {
          this.toggleSelect(n.line);
          return;
        }
        this.jumpTo(n.line);
      });
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (this.selectMode) this.toggleSelect(n.line);
          else this.jumpTo(n.line);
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
          void this.applyText(next);
        }
      });
    }
  }

  private clearDropHint(): void {
    this.dropLine = null;
    this.listEl?.querySelectorAll(".is-drop-before,.is-drop-after").forEach((el) => {
      el.removeClass("is-drop-before");
      el.removeClass("is-drop-after");
    });
  }

  private toggleSelect(line: number): void {
    if (this.selected.has(line)) this.selected.delete(line);
    else this.selected.add(line);
    this.render();
  }

  private renderActions(): void {
    const bar = this.actionsEl;
    if (!bar) return;
    bar.empty();
    const show = this.selectMode && this.nodes.length > 0;
    bar.toggleClass("is-visible", show);
    if (!show) return;
    const count = this.selected.size;
    bar.createSpan({ cls: "os-actions-count", text: `已选 ${count} 项` });

    const mk = (icon: string, label: string, aria: string, onClick: () => void, disabled = false): HTMLButtonElement => {
      const btn = bar.createEl("button", {
        cls: "os-btn",
        attr: { type: "button", "aria-label": aria, ...(disabled ? { disabled: "true" } : {}) },
      });
      setIcon(btn, icon);
      btn.createSpan({ text: label });
      if (disabled) btn.disabled = true;
      else btn.addEventListener("click", onClick);
      return btn;
    };

    const lines = [...this.selected];
    mk("chevrons-up", "上移", "把选中节上移一个同级位置", () => void this.nudge(lines, -1), lines.length !== 1);
    mk("chevrons-down", "下移", "把选中节下移一个同级位置", () => void this.nudge(lines, 1), lines.length !== 1);
    mk("arrow-up-to-line", "升级", "选中标题提升一级", () => void this.changeLevel(lines, -1), count === 0);
    mk("arrow-down-to-line", "降级", "选中标题降低一级", () => void this.changeLevel(lines, 1), count === 0);
    mk("scissors", "拆分", "把选中节拆分为独立新笔记", () => void this.splitSelected(lines), count === 0);
    mk("folder-input", "移动", "把选中节移动到其他笔记", () => void this.moveSelected(lines), count === 0);
    mk("x", "清除", "清除选择", () => {
      this.selected.clear();
      this.render();
    });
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

  private async nudge(lines: number[], dir: -1 | 1): Promise<void> {
    if (lines.length !== 1) return;
    const next = nudgeSection(this.text, lines[0]!, dir);
    if (next !== this.text) await this.applyText(next);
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
      await navigator.clipboard.writeText(md);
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
      await this.applyText(nextLines.join("\n"));
      new Notice(`已移动 ${nodes.length} 节到「${base}」`);
    } catch (e) {
      new Notice(`移动失败：${String(e)}`);
    }
  }
}