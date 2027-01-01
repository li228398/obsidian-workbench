// 计划引用管理弹窗（工作台插件专属类名，不写全局 .modal 背景）。
// 入口：文档内高亮块「更多」菜单 / 编辑器右键「计划引用管理…」/ 命令面板。
// 能力：本文档高亮块 + 已标记段落统一管理；标记日期、备注、引用目标；一键插入自然内联引用。
import { Modal, Notice, TFile, normalizePath, type App } from "obsidian";
import type { HighlightBlock } from "../types";
import {
  buildNaturalCitation,
  extractCitationTargets,
  extractMarkDate,
  extractMarkNote,
  stripCitationMarkup,
} from "../services/citationService";
import { findParagraphAtLine } from "../services/paragraphMarks";
import { insertNaturalCitationAtEditor } from "./writing-desk/insertRef";
import type {
  CitationManagerOpenOptions,
  CitationSaveInput,
} from "../../../host";

type PluginLike = {
  app: App;
  blocks?: HighlightBlock[];
  paragraphMarks?: HighlightBlock[];
  refreshFiles?: (paths: string[]) => Promise<void>;
  saveCitationItem?: (input: CitationSaveInput) => Promise<{ ok: boolean; id?: string; message?: string }>;
  updateViews?: () => Promise<void> | void;
};

type ManagerItem = {
  key: string;
  kind: "highlight" | "paragraph" | "paragraph-new";
  block: HighlightBlock;
  lineNumber?: number;
  raw?: string;
};

type EditorLike = {
  getCursor?: (which?: string) => { line: number; ch: number };
  getSelection?: () => string;
  replaceSelection?: (text: string) => void;
  replaceRange?: (text: string, from: { line: number; ch: number }, to?: { line: number; ch: number }) => void;
  getLine?: (n: number) => string;
  getValue?: () => string;
  lastLine?: () => number;
};

function todayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function cleanPreview(block: HighlightBlock): string {
  return stripCitationMarkup(block.content || block.paragraphText || "").trim();
}

function anchorIdOf(block: HighlightBlock): string {
  const id = String(block.id || "").replace(/^\^/, "");
  if (!id) return "";
  return id;
}

function insertAtEditor(editor: EditorLike | null | undefined, text: string): boolean {
  if (!editor || typeof editor.replaceSelection !== "function") return false;
  try {
    const sel = typeof editor.getSelection === "function" ? editor.getSelection() || "" : "";
    if (sel && typeof editor.getCursor === "function" && typeof editor.replaceRange === "function") {
      const to = editor.getCursor("to");
      editor.replaceRange(`${text} `, to);
    } else {
      editor.replaceSelection(`${text} `);
    }
    return true;
  } catch {
    return false;
  }
}

export class CitationManagerModal extends Modal {
  private plugin: PluginLike;
  private opts: CitationManagerOpenOptions;
  private editor: EditorLike | null;
  private filePath = "";
  private items: ManagerItem[] = [];
  private selectedKey = "";
  private root!: HTMLElement;
  private listEl!: HTMLElement;
  private detailEl!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private footerEl!: HTMLElement;
  private rootEl: HTMLElement | null = null;
  private query = "";

  constructor(plugin: PluginLike, opts: CitationManagerOpenOptions) {
    super(plugin.app);
    this.plugin = plugin;
    this.opts = opts || {};
    const activeEditor = (plugin.app.workspace as unknown as { activeEditor?: { editor?: EditorLike } })?.activeEditor;
    this.editor = (opts.editor as EditorLike | undefined) || activeEditor?.editor || null;
  }

  onOpen(): void {
    this.modalEl.addClass("vc-cite-modal");
    const { contentEl } = this;
    contentEl.empty();
    this.root = contentEl.createDiv({ cls: "vc-cite" });
    const head = this.root.createDiv({ cls: "vc-cite-head" });
    head.createDiv({ cls: "vc-cite-title", text: "计划引用管理" });
    head.createDiv({ cls: "vc-cite-sub", text: "标记好段落、备注与引用目标，同步汇总到大河田野与写作素材" });
    const body = this.root.createDiv({ cls: "vc-cite-body" });
    const left = body.createDiv({ cls: "vc-cite-side" });
    this.searchInput = left.createEl("input", {
      cls: "vc-cite-search",
      attr: { type: "search", placeholder: "搜索本文档块 / 段落 / 备注…" },
    });
    this.searchInput.addEventListener("input", () => {
      this.query = this.searchInput.value.trim().toLowerCase();
      this.renderList();
    });
    this.listEl = left.createDiv({ cls: "vc-cite-list" });
    this.detailEl = body.createDiv({ cls: "vc-cite-detail" });
    this.footerEl = this.root.createDiv({ cls: "vc-cite-foot" });
    void this.load();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async load(): Promise<void> {
    const app = this.plugin.app;
    const activeFile = app.workspace.getActiveFile?.() || null;
    const activeEditorFile = (app.workspace as unknown as { activeEditor?: { file?: TFile } })?.activeEditor?.file || null;
    const fallbackFile = activeFile || activeEditorFile;
    let path = normalizePath(String(this.opts.filePath || fallbackFile?.path || ""));
    if (!path && this.opts.blockId) {
      const b = this.findBlock(this.opts.blockId);
      if (b?.filePath) path = normalizePath(b.filePath);
    }
    this.filePath = path;
    const file = path ? app.vault.getAbstractFileByPath(path) : null;
    let text = "";
    if (file instanceof TFile) {
      try { text = await app.vault.cachedRead(file); } catch { text = ""; }
    }
    const items: ManagerItem[] = [];
    const seen = new Set<string>();
    const push = (item: ManagerItem) => {
      if (seen.has(item.key)) return;
      seen.add(item.key);
      items.push(item);
    };

    for (const b of this.plugin.blocks || []) {
      if (b.sourceKind === "paragraph") continue;
      if (path && normalizePath(b.filePath || "") !== path) continue;
      push({ key: `h:${b.id}`, kind: "highlight", block: b, lineNumber: b.lineNumber });
    }
    for (const b of this.plugin.paragraphMarks || []) {
      if (path && normalizePath(b.filePath || "") !== path) continue;
      push({ key: `p:${b.id}`, kind: "paragraph", block: b, lineNumber: b.lineNumber });
    }

    // 从编辑器右键进入：若光标所在段落尚未带 #计划引用，作为草稿项放进列表
    const cursorLine = this.editor?.getCursor ? this.editor.getCursor()?.line : undefined;
    const targetLine = typeof this.opts.lineNumber === "number" ? this.opts.lineNumber : cursorLine;
    if (text && typeof targetLine === "number") {
      const para = findParagraphAtLine(text, targetLine);
      if (para) {
        const covered = items.some((it) => it.kind !== "highlight" && typeof it.lineNumber === "number" && it.lineNumber >= para.start && it.lineNumber <= para.end);
        if (!covered) {
          const raw = para.raw;
          const clean = stripCitationMarkup(raw.replace(/\s*\^[A-Za-z0-9_-]+\s*$/, "")).trim();
          if (clean) {
            const now = Date.now();
            const draftBlock = {
              id: "",
              title: clean.split("\n")[0].slice(0, 28),
              content: clean,
              filePath: path,
              fileName: file instanceof TFile ? file.name : path.split("/").pop() || "",
              tags: [],
              createdAt: now,
              updatedAt: now,
              lastAccessedAt: null,
              fileModifiedAt: now,
              lastModifiedAt: now,
              copiedCount: 0,
              lastCopiedAt: null,
              referenceCount: 0,
              isFavorite: false,
              planToCite: false,
              sourceKind: "paragraph",
              markDate: extractMarkDate(raw),
              markNote: extractMarkNote(raw),
            } as unknown as HighlightBlock;
            push({ key: "draft:paragraph", kind: "paragraph-new", block: draftBlock, lineNumber: para.start, raw });
          }
        }
      }
    }

    this.items = items;
    const wantId = String(this.opts.blockId || "").replace(/^\^/, "");
    const hit = wantId
      ? items.find((it) => anchorIdOf(it.block) === wantId || it.block.id === wantId)
      : null;
    if (hit) this.selectedKey = hit.key;
    else if (this.opts.lineNumber !== undefined || typeof cursorLine === "number") {
      const draft = items.find((it) => it.kind === "paragraph-new");
      const near = items.find((it) => it.kind === "paragraph" && typeof it.lineNumber === "number" && typeof targetLine === "number" && it.lineNumber <= targetLine && targetLine - it.lineNumber <= 6);
      this.selectedKey = draft?.key || near?.key || items[0]?.key || "";
    } else {
      this.selectedKey = items.find((it) => it.kind === "highlight")?.key || items[0]?.key || "";
    }
    this.renderList();
    this.renderDetail();
  }

  private findBlock(idOrRaw: string): HighlightBlock | undefined {
    const want = String(idOrRaw || "").replace(/^\^/, "");
    const all = [...(this.plugin.blocks || []), ...(this.plugin.paragraphMarks || [])];
    return all.find((b) => b.id === want || b.id === `hl-${want}` || `hl-${b.id}` === want);
  }

  private filteredItems(): ManagerItem[] {
    if (!this.query) return this.items;
    const q = this.query;
    return this.items.filter((it) => {
      const b = it.block;
      const hay = [b.title || "", cleanPreview(b), b.markDate || "", b.markNote || "", (b.tags || []).join(" "), b.fileName || ""].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  private renderList(): void {
    if (!this.listEl) return;
    this.listEl.empty();
    const list = this.filteredItems();
    if (this.items.length === 0) {
      this.listEl.createDiv({ cls: "vc-cite-empty", text: "本文档还没有高亮块或已标记段落" });
      return;
    }
    if (list.length === 0) {
      this.listEl.createDiv({ cls: "vc-cite-empty", text: `共 ${this.items.length} 项，没有匹配「${this.query}」的内容` });
      return;
    }
    for (const it of list) {
      const b = it.block;
      const planned = it.kind === "paragraph-new" ? false : !!b.planToCite;
      const row = this.listEl.createEl("button", {
        cls: `vc-cite-row${it.key === this.selectedKey ? " is-active" : ""}`,
        attr: { type: "button", "data-cite-key": it.key },
      });
      const top = row.createDiv({ cls: "vc-cite-rowtop" });
      top.createSpan({ cls: "vc-cite-rowtitle", text: b.title || cleanPreview(b).slice(0, 22) || "未命名段落" });
      top.createSpan({
        cls: `vc-cite-badge${planned ? " is-plan" : ""}`,
        text: it.kind === "paragraph-new" ? "未标记" : planned ? "计划引用" : "未计划",
      });
      row.createDiv({ cls: "vc-cite-rowsnippet", text: cleanPreview(b).replace(/\s+/g, " ").slice(0, 58) });
      const meta: string[] = [];
      meta.push(it.kind === "highlight" ? "高亮块" : "段落");
      if (b.markDate) meta.push(b.markDate);
      if (b.markNote) meta.push("备注：" + b.markNote.slice(0, 18));
      if (meta.length > 1) row.createDiv({ cls: "vc-cite-rowmeta", text: meta.join(" · ") });
      row.addEventListener("click", () => {
        if (this.selectedKey === it.key) return;
        this.selectedKey = it.key;
        this.renderList();
        this.renderDetail();
      });
    }
  }

  private renderDetail(): void {
    if (!this.detailEl) return;
    this.detailEl.empty();
    const item = this.items.find((it) => it.key === this.selectedKey);
    if (!item) {
      this.detailEl.createDiv({ cls: "vc-cite-empty", text: "从左侧选择一个高亮块或段落开始管理" });
      this.renderFooter(null);
      return;
    }
    const b = item.block;
    const preview = cleanPreview(b);
    const title = b.title || preview.replace(/\s+/g, " ").slice(0, 24) || "未命名段落";
    const detailHead = this.detailEl.createDiv({ cls: "vc-cite-dhead" });
    detailHead.createDiv({ cls: "vc-cite-dtitle", text: title });
    const pathParts = String(b.filePath || "").split("/");
    detailHead.createDiv({
      cls: "vc-cite-dpath",
      text: pathParts.slice(0, -1).join(" / ") + (pathParts.length > 1 ? " · " : "") + (b.fileName || ""),
    });
    const quote = this.detailEl.createDiv({ cls: "vc-cite-preview" });
    quote.createDiv({ cls: "vc-cite-previewtext", text: preview });

    const form = this.detailEl.createDiv({ cls: "vc-cite-form" });
    const planRow = form.createEl("label", { cls: "vc-cite-toggle" });
    const planCheck = planRow.createEl("input", { attr: { type: "checkbox" } });
    planCheck.checked = item.kind === "paragraph-new" ? true : !!b.planToCite;
    planRow.createSpan({ text: "加入计划引用" });

    const dateRow = form.createDiv({ cls: "vc-cite-field" });
    dateRow.createEl("label", { text: "标记日期", cls: "vc-cite-label" });
    const dateInput = dateRow.createEl("input", { cls: "vc-cite-input", attr: { type: "date" } });
    dateInput.value = b.markDate || (planCheck.checked ? todayStr() : "");

    planCheck.addEventListener("change", () => {
      if (planCheck.checked && !dateInput.value) dateInput.value = todayStr();
    });

    const targetRow = form.createDiv({ cls: "vc-cite-field" });
    targetRow.createEl("label", { text: "引用目标", cls: "vc-cite-label" });
    const targetSel = targetRow.createEl("select", { cls: "vc-cite-input" });
    targetSel.createEl("option", { text: "暂不指定（待整理）", attr: { value: "" } });
    const currentTarget = b.targetDoc || extractCitationTargets(b.content || "")[0] || "";
    const files = this.plugin.app.vault.getMarkdownFiles().slice().sort((x, y) => (y.stat?.mtime || 0) - (x.stat?.mtime || 0));
    const optionValues = new Set<string>();
    for (const f of files.slice(0, 240)) {
      const name = f.basename;
      if (optionValues.has(name)) continue;
      optionValues.add(name);
      const opt = targetSel.createEl("option", { text: name + (f.parent?.path ? ` · ${f.parent.path}` : ""), attr: { value: name } });
      if (name === currentTarget) opt.selected = true;
    }
    if (currentTarget && !optionValues.has(currentTarget)) {
      const opt = targetSel.createEl("option", { text: currentTarget, attr: { value: currentTarget } });
      opt.selected = true;
    }

    const noteRow = form.createDiv({ cls: "vc-cite-field" });
    noteRow.createEl("label", { text: "标记备注", cls: "vc-cite-label" });
    const noteInput = noteRow.createEl("textarea", {
      cls: "vc-cite-input vc-cite-note",
      attr: { rows: "3", placeholder: "为什么觉得这段值得留？（可留空）" },
    });
    noteInput.value = b.markNote || "";

    const hint = this.detailEl.createDiv({ cls: "vc-cite-hint" });
    const anchor = anchorIdOf(b);
    hint.textContent = anchor
      ? "保存后会同步更新当前笔记里的 #计划引用 与可见内联属性（标记日期 / 标记备注 / 引用目标），并刷新大河田野与写作素材。"
      : "保存时会给这个段落补一个稳定块锚点，之后才能写进文章并被识别为「已引用」。";

    this.renderFooter(item);
  }

  private renderFooter(item: ManagerItem | null): void {
    if (!this.footerEl) return;
    this.footerEl.empty();
    const left = this.footerEl.createDiv({ cls: "vc-cite-footleft" });
    if (item) {
      const citeBtn = left.createEl("button", {
        cls: "vc-cite-btn is-ghost",
        text: "插入自然引用",
        attr: { type: "button", "data-cite-act": "cite" },
      });
      citeBtn.addEventListener("click", () => void this.insertNaturalCitation());
    }
    const right = this.footerEl.createDiv({ cls: "vc-cite-footright" });
    const cancel = right.createEl("button", { cls: "vc-cite-btn is-ghost", text: "取消", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const save = right.createEl("button", {
      cls: "vc-cite-btn is-primary",
      text: "保存",
      attr: { type: "button", "data-cite-act": "save" },
    });
    save.disabled = !item;
    save.addEventListener("click", () => void this.saveForm(false));
  }

  private readForm(item: ManagerItem): CitationSaveInput {
    const d = this.detailEl;
    const planned = !!d.querySelector<HTMLInputElement>(".vc-cite-toggle input")?.checked;
    const date = d.querySelector<HTMLInputElement>(".vc-cite-input[type='date']")?.value || "";
    const target = d.querySelector<HTMLSelectElement>("select.vc-cite-input")?.value || "";
    const note = d.querySelector<HTMLTextAreaElement>(".vc-cite-note")?.value || "";
    const kind = item.kind === "highlight" ? "highlight" : item.kind === "paragraph-new" ? "paragraph-new" : "paragraph";
    return {
      kind,
      id: item.kind === "paragraph-new" ? undefined : item.block.id,
      filePath: this.filePath || item.block.filePath,
      lineNumber: item.lineNumber ?? item.block.lineNumber,
      planned,
      date,
      note,
      target,
    };
  }

  private async saveForm(keepOpenForCite: boolean): Promise<HighlightBlock | null> {
    const item = this.items.find((it) => it.key === this.selectedKey);
    if (!item) return null;
    if (!this.plugin.saveCitationItem) {
      new Notice("当前环境不支持保存计划引用");
      return null;
    }
    if (!this.filePath) {
      new Notice("没有找到当前文档");
      return null;
    }
    const input = this.readForm(item);
    const res = await this.plugin.saveCitationItem(input);
    if (!res?.ok) {
      new Notice("保存失败：" + (res?.message || "未知错误"));
      return null;
    }
    new Notice(res.message || "已保存");
    const savedId = res.id || item.block.id;
    const path = this.filePath;
    const file = this.plugin.app.vault.getAbstractFileByPath(path);
    let refreshed: HighlightBlock | null = null;
    await this.load();
    const reopenedKey = this.items.find((it) => anchorIdOf(it.block) === savedId && it.kind !== "highlight")?.key
      || this.items.find((it) => anchorIdOf(it.block) === savedId)?.key
      || "";
    if (reopenedKey && reopenedKey !== this.selectedKey) {
      this.selectedKey = reopenedKey;
      this.renderList();
      this.renderDetail();
    }
    refreshed = this.items.find((it) => anchorIdOf(it.block) === savedId && it.kind !== "highlight")?.block
      || this.items.find((it) => anchorIdOf(it.block) === savedId)?.block
      || null;
    if (!refreshed && savedId) {
      const all = [...(this.plugin.blocks || []), ...(this.plugin.paragraphMarks || [])];
      refreshed = all.find((b) => anchorIdOf(b) === savedId) || null;
    }
    void file;
    if (!keepOpenForCite) void this.plugin.updateViews?.();
    return refreshed;
  }

  private async insertNaturalCitation(): Promise<void> {
    const item = this.items.find((it) => it.key === this.selectedKey);
    if (!item) return;
    const isPlanned = this.detailEl.querySelector<HTMLInputElement>(".vc-cite-toggle input")?.checked;
    let block: HighlightBlock | null = item.block;
    if (!anchorIdOf(block) || item.kind === "paragraph-new") {
      block = await this.saveForm(true);
    }
    if (!block || !anchorIdOf(block)) {
      new Notice("请先保存计划引用，生成块锚点后再插入");
      return;
    }
    const cite = buildNaturalCitation(block);
    if (!cite) {
      new Notice("缺少文档或块锚点，无法生成自然引用");
      return;
    }
    // 统一引用体系：自然引用挂同一套角标编号，文末自动补 / 复用来源条目
    const citationRes = this.editor && typeof this.editor.getValue === "function"
      ? insertNaturalCitationAtEditor(this.plugin.app, this.editor, block)
      : null;
    if (citationRes) {
      new Notice(`已插入自然引用并挂角标 ${citationRes.marker}${citationRes.added ? "，文末已补来源条目" : "（本文已有同源编号）"}${isPlanned ? "" : "（当前未加入计划引用）"}`);
      this.close();
      return;
    }
    const inserted = insertAtEditor(this.editor, cite);
    if (!inserted) {
      try {
        await navigator.clipboard.writeText(cite);
        new Notice("已复制自然引用：" + cite);
      } catch {
        new Notice("已生成自然引用：" + cite);
      }
      return;
    }
    new Notice("已插入自然引用" + (isPlanned ? "" : "（当前未加入计划引用）"));
    this.close();
  }
}

export function openCitationManagerModal(plugin: PluginLike, opts?: CitationManagerOpenOptions): void {
  const modal = new CitationManagerModal(plugin, opts || {});
  modal.open();
}
