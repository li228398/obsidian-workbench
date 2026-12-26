// 批量属性 / 标签模态（豆包工作 · 2026-12-25 产品化改版）
//
// 设计要点：
//  - 全程 class + CSS 变量（bulk-props-modal.css），不再写内联样式/!important；
//  - 三种主操作：添加 / 修改 / 删除，两种对象：属性 / 标签；
//  - 候选浏览区分「所选笔记已有」与「全库已有」：添加/修改可参考全库，
//    删除只允许从所选笔记里真实存在的属性/标签里挑（绝不出现幽灵候选）；
//  - 添加支持一次多项：多个标签（chips）、多行属性（属性名 + 值 + 单独移除）；
//  - 预览逐篇列出动作，多项合并成一行详情；确认框汇总全部待执行项；
//  - 写笔记一律走 App 门面（vault.process / fileManager.processFrontMatter）。
import { Modal, TFile, TFolder, Notice, setIcon } from "obsidian";
import type VaultChangelogPlugin from "../main";
import { ModalShell } from "./modal-shell";
import { applyModalLanguage } from "../../../../../core/ui/modal-language";
import { auditLog } from "../core/audit-log";
import { chronicle } from "../core/chronicle";
import {
  BulkApplyRequest,
  BulkMode,
  BulkOpKind,
  BulkPropDraft,
  BulkUndoRecord,
  ExistingPolicy,
  previewBulkApply,
  applyBulk,
  collectFilesInFolder,
  normalizeTag,
  isPrivateField,
  PRIVATE_FIELDS,
  splitTagInput,
  splitValueInput,
} from "../commands/bulk-props";

type UiMode = "add" | "set" | "delete";
type BrowseScope = "selected" | "vault";

function normalizeMode(mode: BulkMode | string): UiMode {
  return mode === "set" || mode === "delete" ? mode : "add";
}

interface PropDraftRow {
  name: string;
  /** 输入框中还没提交的值草稿 */
  value: string;
  /** 已选中的值（可多个；点已有值或自动补全加入） */
  values: string[];
}

interface AcCandidate {
  value: string;
  count?: number;
}

interface AutocompleteOptions {
  input: HTMLInputElement;
  candidates: () => AcCandidate[];
  allowCreate?: boolean;
  formatLabel?: (v: string) => string;
  normalizeValue?: (raw: string) => string;
  normalizeQuery?: (raw: string) => string;
  exclude?: (v: string) => boolean;
  clearOnCommit?: boolean;
  autoOpenOnFocus?: boolean;
  delimiterTest?: RegExp;
  delimiterSplit?: (raw: string) => string[];
  onCommit: (value: string, kind: "pick" | "create") => void;
  onCommitMany?: (values: string[]) => void;
  onRawInput?: (value: string) => void;
}

const INTERNAL_KEYS = new Set(["position", "tags", "aliases", "cssclasses"]);
const MAX_BROWSER_ITEMS = 80;

function actionBadge(action: "add" | "update" | "delete" | "skip"): string {
  return action === "delete" ? "删" : action === "update" ? "改" : action === "skip" ? "跳过" : "新";
}

/**
 * 批量属性 / 标签操作模态框。
 * 结构：范围摘要 + 操作/对象分段 + 编辑区（选择器 + 候选浏览 + 选项）+ 预览 + 底栏。
 */
export class BulkPropsModal extends ModalShell {
  private plugin: VaultChangelogPlugin;
  private files: TFile[];
  private scopeLabel: string;

  private kind: BulkOpKind = "property";
  private mode: UiMode = "add";
  private browseScope: BrowseScope = "selected";

  /** 添加-标签：待添加清单（可多个）。 */
  private tagAdds: string[] = [];
  /** 添加-标签：输入框未提交草稿（重绘时保留）。 */
  private tagDraft = "";
  /** 添加-属性：多行草稿（每行可多值）。 */
  private propRows: PropDraftRow[] = [{ name: "", value: "", values: [] }];
  /** 从「批量添加值」入口预填的属性名：未填任何值前不参与预览/执行，避免写入空属性。 */
  private initialPropNames = new Set<string>();
  private activePropRow = 0;

  /** 修改/删除共用：目标属性名 / 目标标签名。 */
  private propName = "";
  /** 删除模式多目标：一次删除多个属性名或标签名（豆包工作 2026-12-25）。 */
  private delTargets: string[] = [];
  /** 修改属性：新值；删除属性：可选值匹配。 */
  private propValue = "";
  private propMatchValue = "";
  /** 修改标签：新标签名；删除标签：目标标签名。 */
  private tag = "";
  private tagNewName = "";

  private policy: ExistingPolicy = "skip";
  private forceText = false;
  private includeDescendants = false;
  private inlineOnly = false;
  private removeElementOnly = false;

  // 候选缓存（打开时扫一遍，只读 metadataCache）
  private selectedProps = new Map<string, number>();
  private vaultProps = new Map<string, number>();
  private selectedTags = new Map<string, number>();
  private vaultTags = new Map<string, number>();

  private editorHost!: HTMLElement;
  private previewHost!: HTMLElement;
  private confirmBtn!: HTMLButtonElement;
  private progressEl!: HTMLElement;
  private stopBtn!: HTMLButtonElement;
  private statEl!: HTMLElement;
  private abortCtrl: AbortController | null = null;
  private previewSeq = 0;

  constructor(
    plugin: VaultChangelogPlugin,
    files: TFile[],
    scopeLabel: string,
    initialMode: BulkMode = "add",
    initialProp?: string,
    initialKind?: BulkOpKind,
    initialProps?: string[],
  ) {
    super(plugin.app);
    this.plugin = plugin;
    this.files = files;
    this.scopeLabel = scopeLabel;
    this.mode = normalizeMode(initialMode);
    if (initialKind) this.kind = initialKind;
    if (initialProps?.length) {
      const names = Array.from(new Set(initialProps.map((s) => String(s ?? "").trim()).filter(Boolean)));
      if (names.length) {
        this.initialPropNames = new Set(names);
        this.propRows = names.map((n) => ({ name: n, value: "", values: [] }));
      }
    }
    if (initialProp) {
      this.propName = initialProp;
      this.propRows = [{ name: initialProp, value: "", values: [] }];
      this.tag = initialProp;
      if (this.mode === "delete") this.delTargets = [normalizeTag(initialProp) || initialProp.trim()];
    }
  }

  onOpen() {
    const body = this.buildShell("工作台：批量属性/标签", "tags", { size: "lg" });
    this.collectCandidates();

    const root = body.createDiv({ cls: "bp" });

    // ── 范围摘要 ──
    const summary = root.createDiv({ cls: "bp-summary" });
    const summaryText = summary.createDiv({ cls: "bp-summary-text" });
    summaryText.createSpan({ cls: "bp-summary-kicker", text: "目标范围" });
    summaryText.createSpan({ cls: "bp-summary-scope", text: this.scopeLabel });
    summary.createSpan({ cls: "bp-summary-count", text: `共 ${this.files.length} 篇笔记` });

    // ── 操作 / 对象分段 ──
    const controls = root.createDiv({ cls: "bp-controls" });
    this.renderSegmented(controls, "怎么改", [
      { value: "add", label: "添加" },
      { value: "set", label: "修改" },
      { value: "delete", label: "删除" },
    ], () => this.mode, (v) => {
      this.mode = v as UiMode;
      this.onModeChange();
    });
    this.renderSegmented(controls, "改什么", [
      { value: "property", label: "属性" },
      { value: "tag", label: "标签" },
    ], () => this.kind, (v) => {
      this.kind = v as BulkOpKind;
      this.browseScope = "selected";
      this.delTargets = [];
      this.propMatchValue = "";
      this.renderEditor();
      void this.runPreview();
    });

    this.editorHost = root.createDiv({ cls: "bp-editor-host" });
    this.previewHost = root.createDiv({ cls: "bp-preview-host" });

    // ── 底栏 ──
    this.statEl = this.footEl.createSpan({ cls: "bp-foot-stat" });
    this.progressEl = this.footEl.createSpan({ cls: "bp-foot-progress", text: "" });
    this.progressEl.hidden = true;
    this.stopBtn = this.footEl.createEl("button", { cls: "bp-btn", text: "中止", attr: { type: "button" } });
    this.stopBtn.hidden = true;
    this.stopBtn.addEventListener("click", () => this.abortCtrl?.abort());
    this.confirmBtn = this.footEl.createEl("button", {
      cls: "bp-btn bp-btn-primary",
      text: "确认执行…",
      attr: { type: "button" },
    });
    this.confirmBtn.addEventListener("click", () => void this.onConfirm());

    this.renderEditor();
    void this.runPreview();
  }

  onClose() {
    this.abortCtrl?.abort();
    this.abortCtrl = null;
  }

  // ───────────────────────── 候选项采集 ─────────────────────────

  private collectCandidates(): void {
    const mdFiles = this.plugin.app.vault.getMarkdownFiles();
    this.selectedProps = this.collectPropCounts(this.files);
    this.vaultProps = this.collectPropCounts(mdFiles);
    this.selectedTags = this.collectTagCounts(this.files);
    this.vaultTags = this.collectTagCounts(mdFiles);
  }

  private collectPropCounts(files: TFile[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const f of files) {
      const fm = this.plugin.app.metadataCache.getFileCache(f)?.frontmatter as
        | Record<string, unknown>
        | undefined;
      if (!fm) continue;
      const keys = new Set<string>();
      for (const k of Object.keys(fm)) {
        if (INTERNAL_KEYS.has(k) || isPrivateField(k)) continue;
        keys.add(k);
      }
      for (const k of keys) map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }

  private collectTagCounts(files: TFile[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const f of files) {
      const cache = this.plugin.app.metadataCache.getFileCache(f);
      if (!cache) continue;
      const seen = new Set<string>();
      for (const t of cache.tags ?? []) {
        const n = normalizeTag(t.tag);
        if (n) seen.add(n);
      }
      const fmTags = (cache.frontmatter as { tags?: unknown } | undefined)?.tags;
      if (Array.isArray(fmTags)) {
        for (const t of fmTags) {
          const n = normalizeTag(String(t));
          if (n) seen.add(n);
        }
      } else if (typeof fmTags === "string") {
        for (const t of splitTagInput(fmTags)) seen.add(t);
      }
      for (const n of seen) map.set(n, (map.get(n) ?? 0) + 1);
    }
    return map;
  }

  /** 某属性在给定文件里出现过的值（去重，按出现次数降序，最多 40 个）。 */
  private collectValues(name: string, files: TFile[]): string[] {
    if (!name) return [];
    const counts = new Map<string, number>();
    const push = (x: unknown) => {
      if (x === undefined || x === null || x === "") return;
      const s = x instanceof Date ? x.toISOString().slice(0, 10) : String(x);
      counts.set(s, (counts.get(s) ?? 0) + 1);
    };
    for (const f of files) {
      const fm = this.plugin.app.metadataCache.getFileCache(f)?.frontmatter as
        | Record<string, unknown>
        | undefined;
      if (!fm || !Object.prototype.hasOwnProperty.call(fm, name)) continue;
      const v = fm[name];
      if (Array.isArray(v)) v.forEach(push);
      else push(v);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh"))
      .slice(0, 40)
      .map(([v]) => v);
  }

  // ───────────────────────── 分段 & 编辑器 ─────────────────────────

  private renderSegmented(
    parent: HTMLElement,
    label: string,
    options: { value: string; label: string }[],
    getValue: () => string,
    onChange: (v: string) => void,
  ): void {
    const wrap = parent.createDiv({ cls: "bp-seg-group" });
    wrap.createSpan({ cls: "bp-seg-label", text: label });
    const seg = wrap.createDiv({ cls: "bp-seg", attr: { role: "tablist" } });
    const buttons: HTMLButtonElement[] = [];
    const sync = () => {
      const cur = getValue();
      for (const b of buttons) b.dataset.active = b.dataset.value === cur ? "true" : "false";
    };
    for (const opt of options) {
      const b = seg.createEl("button", {
        cls: "bp-seg-btn",
        text: opt.label,
        attr: { type: "button", role: "tab", "data-value": opt.value },
      });
      b.addEventListener("click", () => {
        onChange(opt.value);
        sync();
      });
      buttons.push(b);
    }
    sync();
  }

  private onModeChange(): void {
    // 删除只看所选笔记里真实存在的候选，避免幽灵项
    if (this.mode === "delete") this.browseScope = "selected";
    this.renderEditor();
    void this.runPreview();
  }

  private editorTitle(): { title: string; icon: string; badge?: string } {
    if (this.mode === "add" && this.kind === "tag") {
      return { title: "添加哪些标签", icon: "hash", badge: this.tagAdds.length ? `已选 ${this.tagAdds.length} 个` : undefined };
    }
    if (this.mode === "add") {
      const valid = this.propRows.filter((r) => r.name.trim()).length;
      return { title: "添加哪些属性", icon: "list-plus", badge: valid ? `已填 ${valid} 项` : undefined };
    }
    if (this.mode === "set" && this.kind === "property") {
      return { title: "把哪个属性改成什么值", icon: "pencil" };
    }
    if (this.mode === "set") {
      return { title: "把哪个标签改名为", icon: "pencil" };
    }
    return {
      title: this.kind === "property" ? "删除哪些属性" : "删除哪些标签",
      icon: "trash-2",
      badge: this.delTargets.length
        ? `已选 ${this.delTargets.length} 个 · 仅限所选笔记已有`
        : "仅限所选笔记已有",
    };
  }

  private renderEditor(focusKey?: string): void {
    if (!this.editorHost) return;
    this.editorHost.empty();
    const head = this.editorTitle();
    const box = this.editorHost.createDiv({ cls: "bp-section" });
    const boxHead = box.createDiv({ cls: "bp-section-head" });
    const ico = boxHead.createSpan({ cls: "bp-section-icon" });
    setIcon(ico, head.icon);
    boxHead.createSpan({ cls: "bp-section-title", text: head.title });
    if (head.badge) boxHead.createSpan({ cls: "bp-section-badge", text: head.badge });
    const body = box.createDiv({ cls: "bp-section-body" });

    if (this.mode === "add" && this.kind === "tag") this.renderAddTag(body);
    else if (this.mode === "add") this.renderAddProps(body);
    else if (this.mode === "set" && this.kind === "property") this.renderSetProp(body);
    else if (this.mode === "set") this.renderRenameTag(body);
    else if (this.kind === "property") this.renderDeleteProp(body);
    else this.renderDeleteTag(body);
    if (focusKey) this.focusEditor(focusKey);
  }

  /** 权限/校验错误提示槽（私有字段、未填充等）。 */
  private renderError(parent: HTMLElement, text: string): void {
    parent.createDiv({ cls: "bp-error", text });
  }

  private scopeFiles(): TFile[] {
    return this.browseScope === "vault" ? this.plugin.app.vault.getMarkdownFiles() : this.files;
  }

  private tagCandidateList(): AcCandidate[] {
    const map = this.browseScope === "vault" ? this.vaultTags : this.selectedTags;
    return [...map.entries()].map(([value, count]) => ({ value, count }));
  }

  private propCandidateList(): AcCandidate[] {
    const map = this.browseScope === "vault" ? this.vaultProps : this.selectedProps;
    return [...map.entries()].map(([value, count]) => ({ value, count }));
  }

  private focusEditor(key: string): void {
    if (!this.editorHost) return;
    const el = this.editorHost.querySelector(`[data-bp-focus="${key}"]`) as HTMLElement | null;
    if (!el) return;
    el.focus();
    if (el instanceof HTMLInputElement) {
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        /* 非文本输入忽略 */
      }
    }
  }

  /**
   * 自动补全输入框（豆包工作 2026-12-25）：
   *  - 输入即筛选已有候选，↑↓ 移动，回车/Tab 选中高亮项；
   *  - 保留「新建」行与 Ctrl+Enter 直接用输入内容创建；
   *  - 去掉 .bp-input 的直接 flex 依赖（包进 .bp-ac-wrap）。
   */
  private attachAutocomplete(opts: AutocompleteOptions): { close: () => void } {
    const input = opts.input;
    const parent = input.parentElement;
    if (!parent) return { close: () => {} };
    const wrap = document.createElement("div");
    wrap.className = "bp-ac-wrap";
    parent.insertBefore(wrap, input);
    wrap.appendChild(input);
    const dd = wrap.createDiv({ cls: "bp-ac", attr: { role: "listbox" } });
    dd.hidden = true;

    let items: { kind: "pick" | "create"; value: string; count?: number }[] = [];
    let active = 0;
    let composing = false;

    const normVal = opts.normalizeValue ?? ((s: string) => s.trim());
    const normQuery = opts.normalizeQuery ?? ((s: string) => s.trim().toLowerCase());
    const fmt = opts.formatLabel ?? ((s: string) => s);
    const canCreate = opts.allowCreate ?? true;

    const close = () => {
      dd.hidden = true;
      items = [];
      active = 0;
    };

    const compute = () => {
      const raw = input.value;
      const q = normQuery(raw);
      const pool: AcCandidate[] = [];
      const seen = new Set<string>();
      for (const c of opts.candidates?.() ?? []) {
        if (!c.value || seen.has(c.value)) continue;
        if (opts.exclude?.(c.value)) continue;
        seen.add(c.value);
        pool.push(c);
      }
      let hit = q ? pool.filter((c) => c.value.toLowerCase().includes(q)) : pool.slice();
      if (q) {
        hit = [...hit].sort((a, b) => {
          const al = a.value.toLowerCase();
          const bl = b.value.toLowerCase();
          const aExact = al === q ? 0 : 1;
          const bExact = bl === q ? 0 : 1;
          const ap = al.startsWith(q) ? 0 : 1;
          const bp = bl.startsWith(q) ? 0 : 1;
          return aExact - bExact || ap - bp || (b.count ?? 0) - (a.count ?? 0) || a.value.localeCompare(b.value, "zh");
        });
      }
      const out: { kind: "pick" | "create"; value: string; count?: number }[] = hit
        .slice(0, 8)
        .map((c) => ({ kind: "pick" as const, value: c.value, count: c.count }));
      const rawTrim = raw.trim();
      const created = normVal(rawTrim);
      if (canCreate && rawTrim && created) {
        const exact = pool.some((c) => c.value.toLowerCase() === created.toLowerCase());
        if (!exact) out.push({ kind: "create", value: created });
      }
      items = out;
      active = Math.max(0, Math.min(active, items.length - 1));
    };

    const commit = (it: { kind: "pick" | "create"; value: string }) => {
      if (opts.clearOnCommit !== false) input.value = "";
      close();
      opts.onCommit(it.value, it.kind);
    };

    const paint = () => {
      dd.empty();
      if (!items.length) {
        dd.hidden = true;
        return;
      }
      dd.hidden = false;
      items.forEach((it, idx) => {
        const row = dd.createEl("button", {
          cls: "bp-ac-item",
          attr: {
            type: "button",
            role: "option",
            tabindex: "-1",
            "data-role": it.kind,
            "data-active": idx === active ? "true" : "false",
            "aria-selected": idx === active ? "true" : "false",
          },
        });
        row.createSpan({
          cls: "bp-ac-item-label",
          text: it.kind === "create" ? `＋ 新建「${fmt(it.value)}」` : fmt(it.value),
        });
        if (it.kind === "pick" && it.count !== undefined) {
          row.createSpan({ cls: "bp-ac-item-count", text: `${it.count} 篇` });
        }
        row.addEventListener("mousedown", (e) => e.preventDefault());
        row.addEventListener("click", (e) => {
          e.preventDefault();
          commit(it);
        });
      });
    };

    const open = () => {
      active = 0;
      compute();
      paint();
    };

    const handleInput = () => {
      opts.onRawInput?.(input.value);
      if (opts.delimiterTest && opts.delimiterTest.test(input.value)) {
        const tokens = opts.delimiterSplit ? opts.delimiterSplit(input.value) : [];
        input.value = "";
        opts.onRawInput?.("");
        close();
        if (tokens.length) {
          if (opts.onCommitMany) opts.onCommitMany(tokens);
          else for (const t of tokens) opts.onCommit(t, "create");
        }
        return;
      }
      compute();
      active = 0;
      paint();
    };

    input.addEventListener("compositionstart", () => {
      composing = true;
    });
    input.addEventListener("compositionend", () => {
      composing = false;
      handleInput();
    });
    input.addEventListener("input", (e) => {
      if (composing || (e as InputEvent).isComposing) return;
      handleInput();
    });
    input.addEventListener("focus", () => {
      if (opts.autoOpenOnFocus === false) return;
      open();
    });
    input.addEventListener("blur", () => close());
    input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (dd.hidden) open();
        if (items.length) {
          e.preventDefault();
          active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          paint();
        }
        return;
      }
      if (e.key === "Escape") {
        if (!dd.hidden) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        return;
      }
      if (e.key === "Tab") {
        if (!dd.hidden && items[active] && items[active].kind === "pick") {
          e.preventDefault();
          commit(items[active]);
        }
        return;
      }
      if (e.key === "Enter") {
        if (e.ctrlKey || e.metaKey) {
          const created = normVal(input.value.trim());
          if (canCreate && created) {
            e.preventDefault();
            commit({ kind: "create", value: created });
          }
          return;
        }
        if (!dd.hidden && items[active]) {
          e.preventDefault();
          commit(items[active]);
          return;
        }
        const created = normVal(input.value.trim());
        if (canCreate && created) {
          e.preventDefault();
          commit({ kind: "create", value: created });
        }
      }
    });

    return { close };
  }

  // ── 添加标签 ──
  private renderAddTag(body: HTMLElement): void {
    const selectedBox = body.createDiv({ cls: "bp-picked" });
    selectedBox.createSpan({ cls: "bp-picked-label", text: "本次添加" });
    const pickedHost = selectedBox.createDiv({ cls: "bp-chips" });

    let refreshBrowser: () => void = () => {};

    const paintPicked = () => {
      pickedHost.empty();
      if (!this.tagAdds.length) {
        pickedHost.createSpan({
          cls: "bp-picked-empty",
          text: "还没有选标签；在下方点选、全选，或在输入框自动补全",
        });
        return;
      }
      for (const t of this.tagAdds) {
        const chip = pickedHost.createEl("button", {
          cls: "bp-chip",
          attr: {
            type: "button",
            "data-selected": "true",
            "data-tone": "accent",
            title: `移除 #${t}`,
            "aria-label": `移除 #${t}`,
          },
        });
        chip.createSpan({ cls: "bp-chip-label", text: `#${t}` });
        const x = chip.createSpan({ cls: "bp-chip-x" });
        setIcon(x, "x");
        chip.addEventListener("mousedown", (e) => e.preventDefault());
        chip.addEventListener("click", () => {
          this.tagAdds = this.tagAdds.filter((v) => v !== t);
          sync();
        });
      }
    };

    const sync = () => {
      paintPicked();
      refreshBrowser();
      void this.runPreview();
    };

    const addTags = (vals: string[]) => {
      let changed = false;
      for (const raw of vals) {
        const t = normalizeTag(raw);
        if (t && !this.tagAdds.includes(t)) {
          this.tagAdds.push(t);
          changed = true;
        }
      }
      this.tagDraft = "";
      if (changed) sync();
      else paintPicked();
    };

    const inputRow = body.createDiv({ cls: "bp-input-row" });
    const input = inputRow.createEl("input", {
      cls: "bp-input",
      attr: {
        type: "text",
        placeholder: "输入筛选已有标签，或直接输入新标签",
        "aria-label": "添加标签输入框",
        autocomplete: "off",
      },
    });
    input.value = this.tagDraft;
    const ac = this.attachAutocomplete({
      input,
      candidates: () => this.tagCandidateList(),
      allowCreate: true,
      formatLabel: (v) => `#${v}`,
      normalizeValue: (s) => normalizeTag(s),
      normalizeQuery: (s) => normalizeTag(s),
      exclude: (v) => this.tagAdds.includes(v),
      clearOnCommit: true,
      autoOpenOnFocus: true,
      delimiterTest: /[,，;；\s]/,
      delimiterSplit: splitTagInput,
      onRawInput: (v) => {
        this.tagDraft = v;
      },
      onCommit: (v) => addTags([v]),
      onCommitMany: (vals) => addTags(vals),
    });
    const addBtn = inputRow.createEl("button", {
      cls: "bp-btn",
      attr: { type: "button", "aria-label": "加入本次添加" },
    });
    const addIco = addBtn.createSpan({ cls: "bp-btn-icon" });
    setIcon(addIco, "plus");
    addBtn.createSpan({ text: "加入" });
    addBtn.addEventListener("click", () => {
      const tokens = splitTagInput(input.value);
      this.tagDraft = "";
      input.value = "";
      ac.close();
      if (tokens.length) addTags(tokens);
      input.focus();
    });

    body.createDiv({
      cls: "bp-options-hint",
      text: "输入即自动补全：回车选高亮项，Ctrl+Enter 用输入内容新建；中英文逗号、分号都可一次分隔多个。",
    });

    const br = this.renderBrowser(body, "tag", {
      scope: this.browseScope,
      locked: false,
      multi: true,
      selected: (v) => this.tagAdds.includes(v),
      selectedCount: () => this.tagAdds.length,
      onPick: (v) => {
        if (this.tagAdds.includes(v)) this.tagAdds = this.tagAdds.filter((x) => x !== v);
        else this.tagAdds.push(v);
        sync();
      },
      onPickMany: (names) => {
        for (const n of names) if (!this.tagAdds.includes(n)) this.tagAdds.push(n);
        sync();
      },
      onClear: () => {
        this.tagAdds = [];
        sync();
      },
    });
    refreshBrowser = br.refresh;
    paintPicked();
  }

  // ── 添加属性（多行，每行可多值） ──
  private renderAddProps(body: HTMLElement): void {
    const rows = body.createDiv({ cls: "bp-rows" });
    this.propRows.forEach((row, idx) => {
      const rowEl = rows.createDiv({ cls: "bp-prop-row" });
      const nameWrap = rowEl.createDiv({ cls: "bp-field bp-field-grow" });
      const nameInput = nameWrap.createEl("input", {
        cls: "bp-input",
        attr: {
          type: "text",
          placeholder: "属性名（输入或选择，回车下一步）",
          "aria-label": `第 ${idx + 1} 项属性名`,
          "data-bp-focus": `prop-name-${idx}`,
          autocomplete: "off",
        },
      });
      nameInput.value = row.name;
      nameInput.addEventListener("focus", () => {
        this.activePropRow = idx;
      });
      const valWrap = rowEl.createDiv({ cls: "bp-field bp-field-grow" });
      const valInput = valWrap.createEl("input", {
        cls: "bp-input",
        attr: {
          type: "text",
          placeholder: "值（输入或选择，支持多选）",
          "aria-label": `第 ${idx + 1} 项属性值`,
          "data-bp-focus": `prop-val-${idx}`,
          autocomplete: "off",
        },
      });
      valInput.value = row.value;
      valInput.addEventListener("focus", () => {
        this.activePropRow = idx;
      });

      const rm = rowEl.createEl("button", {
        cls: "bp-icon-btn",
        attr: { type: "button", "aria-label": `移除第 ${idx + 1} 项属性`, title: "移除这一项" },
      });
      setIcon(rm, "x");
      rm.disabled = this.propRows.length <= 1;
      rm.addEventListener("click", () => {
        this.propRows.splice(idx, 1);
        if (!this.propRows.length) this.propRows.push({ name: "", value: "", values: [] });
        this.activePropRow = Math.min(this.activePropRow, this.propRows.length - 1);
        this.renderEditor();
        void this.runPreview();
      });

      const assist = rowEl.createDiv({ cls: "bp-assist" });
      const pickedBox = assist.createDiv({ cls: "bp-suggest" });
      const suggestBox = assist.createDiv({ cls: "bp-suggest" });

      const paintPicked = () => {
        pickedBox.empty();
        if (!row.values.length) return;
        pickedBox.createSpan({ cls: "bp-suggest-label", text: "本次值" });
        for (const v of row.values) {
          const chip = pickedBox.createEl("button", {
            cls: "bp-chip bp-chip-sm",
            attr: {
              type: "button",
              "data-selected": "true",
              "data-tone": "accent",
              title: `移除「${v}」`,
              "aria-label": `移除值 ${v}`,
            },
          });
          chip.createSpan({ cls: "bp-chip-label", text: v });
          const x = chip.createSpan({ cls: "bp-chip-x" });
          setIcon(x, "x");
          chip.addEventListener("mousedown", (e) => e.preventDefault());
          chip.addEventListener("click", () => {
            row.values = row.values.filter((x2) => x2 !== v);
            paintPicked();
            paintSuggest();
            void this.runPreview();
          });
        }
      };

      const paintSuggest = () => {
        suggestBox.empty();
        const vals = row.name.trim() ? this.collectValues(row.name.trim(), this.scopeFiles()) : [];
        if (!vals.length) return;
        suggestBox.createSpan({ cls: "bp-suggest-label", text: "已有值（可多选）" });
        for (const v of vals.slice(0, 12)) {
          const on = row.values.includes(v);
          const c = suggestBox.createEl("button", {
            cls: "bp-chip bp-chip-sm",
            attr: {
              type: "button",
              title: on ? `取消「${v}」` : `加入「${v}」`,
              "data-selected": on ? "true" : "false",
              "aria-pressed": on ? "true" : "false",
            },
          });
          c.createSpan({ cls: "bp-chip-label", text: v });
          c.addEventListener("mousedown", (e) => e.preventDefault());
          c.addEventListener("click", () => {
            if (row.values.includes(v)) row.values = row.values.filter((x) => x !== v);
            else row.values.push(v);
            paintPicked();
            paintSuggest();
            void this.runPreview();
          });
        }
      };

      const addValue = (raw: string) => {
        const v = String(raw ?? "");
        if (v !== "" && !row.values.includes(v)) row.values.push(v);
        row.value = "";
        paintPicked();
        paintSuggest();
        void this.runPreview();
      };

      this.attachAutocomplete({
        input: nameInput,
        candidates: () => this.propCandidateList(),
        allowCreate: true,
        clearOnCommit: false,
        autoOpenOnFocus: true,
        onRawInput: (v) => {
          this.activePropRow = idx;
          row.name = v;
          if (isPrivateField(v.trim())) nameInput.dataset.invalid = "true";
          else delete nameInput.dataset.invalid;
          paintSuggest();
          this.refreshEditorBadge();
          void this.runPreview();
        },
        onCommit: (v) => {
          this.activePropRow = idx;
          row.name = v;
          nameInput.value = v;
          if (isPrivateField(v.trim())) nameInput.dataset.invalid = "true";
          else delete nameInput.dataset.invalid;
          paintSuggest();
          this.refreshEditorBadge();
          void this.runPreview();
          valInput.focus();
        },
      });

      this.attachAutocomplete({
        input: valInput,
        candidates: () =>
          row.name.trim()
            ? this.collectValues(row.name.trim(), this.scopeFiles()).map((value) => ({ value }))
            : [],
        allowCreate: true,
        exclude: (v) => row.values.includes(v),
        clearOnCommit: true,
        autoOpenOnFocus: true,
        delimiterTest: /[,，\r\n]/,
        delimiterSplit: splitValueInput,
        onRawInput: (v) => {
          this.activePropRow = idx;
          row.value = v;
          void this.runPreview();
        },
        onCommit: (v) => {
          this.activePropRow = idx;
          addValue(v);
        },
        onCommitMany: (vals) => {
          this.activePropRow = idx;
          for (const v of vals) addValue(v);
        },
      });

      paintPicked();
      paintSuggest();
    });

    const addRowBtn = body.createEl("button", { cls: "bp-btn bp-btn-ghost", attr: { type: "button" } });
    const plus = addRowBtn.createSpan({ cls: "bp-btn-icon" });
    setIcon(plus, "plus");
    addRowBtn.createSpan({ text: "再加一项属性" });
    addRowBtn.addEventListener("click", () => {
      this.propRows.push({ name: "", value: "", values: [] });
      this.activePropRow = this.propRows.length - 1;
      this.renderEditor(`prop-name-${this.activePropRow}`);
      void this.runPreview();
    });

    body.createDiv({
      cls: "bp-options-hint",
      text: "已有值可点选多选；输入时会自动补全，回车选高亮项，Ctrl+Enter 用输入内容新建；多值可用中英文逗号分隔。",
    });

    // 私有字段错误
    const bad = this.propRows.map((r) => r.name.trim()).filter((n) => n && isPrivateField(n));
    if (bad.length) {
      this.renderError(body, `「${bad.join("」「")}」是你的私有字段，不能批量修改，请换一个名字。`);
    }

    // 已存在策略
    const policyBlock = body.createDiv({ cls: "bp-options" });
    policyBlock.createDiv({ cls: "bp-options-title", text: "遇到已存在的属性时" });
    const policyRow = policyBlock.createDiv({ cls: "bp-seg bp-seg-policy" });
    const policies: [ExistingPolicy, string, string][] = [
      ["skip", "跳过", "保留原值，只给没有它的笔记补上"],
      ["append", "追加值", "并入已有值，自动去重"],
      ["overwrite", "覆盖", "用新值替换原值"],
    ];
    for (const [value, label, title] of policies) {
      const b = policyRow.createEl("button", {
        cls: "bp-seg-btn",
        text: label,
        attr: { type: "button", title, "data-value": value, "data-active": this.policy === value ? "true" : "false" },
      });
      b.addEventListener("click", () => {
        this.policy = value;
        this.renderEditor();
        void this.runPreview();
      });
    }
    policyBlock.createDiv({
      cls: "bp-options-hint",
      text: policies.find(([v]) => v === this.policy)?.[2] ?? "",
    });

    this.renderCheckbox(body, "按文本写入（260925 不被识别为数字，2026-09-25 不被识别为日期）", this.forceText, (on) => {
      this.forceText = on;
      void this.runPreview();
    });

    this.renderBrowser(body, "property", {
      scope: this.browseScope,
      locked: false,
      selected: () => false,
      pickedLabel: "点选后填入当前光标所在的属性行",
      onPick: (name) => {
        const row = this.propRows[this.activePropRow] ?? this.propRows[0];
        if (!row) return;
        row.name = name;
        this.renderEditor(`prop-val-${this.propRows.indexOf(row)}`);
        void this.runPreview();
      },
    });
  }

  // ── 修改属性值（set） ──
  private renderSetProp(body: HTMLElement): void {
    const picked = body.createDiv({ cls: "bp-picked" });
    picked.createSpan({ cls: "bp-picked-label", text: "目标属性" });
    if (!this.propName.trim()) picked.createSpan({ cls: "bp-picked-empty", text: "从下方选择一个属性，或直接输入" });
    else picked.createSpan({ cls: "bp-picked-value", text: this.propName.trim() });

    const nameRow = body.createDiv({ cls: "bp-input-row" });
    const nameInput = nameRow.createEl("input", {
      cls: "bp-input",
      attr: {
        type: "text",
        placeholder: "属性名（可输入自动补全，或点下方候选）",
        "data-bp-focus": "set-prop-name",
        autocomplete: "off",
      },
    });
    nameInput.value = this.propName;

    const valRow = body.createDiv({ cls: "bp-input-row" });
    const valInput = valRow.createEl("input", {
      cls: "bp-input",
      attr: {
        type: "text",
        placeholder: "新值（覆盖原值；输入可自动补全）",
        "data-bp-focus": "set-prop-value",
        autocomplete: "off",
      },
    });
    valInput.value = this.propValue;

    const suggestBox = body.createDiv({ cls: "bp-suggest" });
    const paintValueChips = () => {
      suggestBox.empty();
      const vals = this.propName.trim() ? this.collectValues(this.propName.trim(), this.scopeFiles()) : [];
      if (!vals.length) return;
      suggestBox.createSpan({ cls: "bp-suggest-label", text: "已有值（点击填入）" });
      for (const v of vals.slice(0, 12)) {
        const on = this.propValue === v;
        const c = suggestBox.createEl("button", {
          cls: "bp-chip bp-chip-sm",
          attr: {
            type: "button",
            title: on ? `取消「${v}」` : `使用「${v}」`,
            "data-selected": on ? "true" : "false",
            "aria-pressed": on ? "true" : "false",
          },
        });
        c.createSpan({ cls: "bp-chip-label", text: v });
        c.addEventListener("mousedown", (e) => e.preventDefault());
        c.addEventListener("click", () => {
          this.propValue = this.propValue === v ? "" : v;
          valInput.value = this.propValue;
          paintValueChips();
          void this.runPreview();
        });
      }
    };

    this.attachAutocomplete({
      input: nameInput,
      candidates: () => this.propCandidateList(),
      allowCreate: true,
      clearOnCommit: false,
      autoOpenOnFocus: true,
      onRawInput: (v) => {
        this.propName = v;
        if (isPrivateField(v.trim())) nameInput.dataset.invalid = "true";
        else delete nameInput.dataset.invalid;
        paintValueChips();
        void this.runPreview();
      },
      onCommit: (v) => {
        this.propName = v;
        nameInput.value = v;
        if (isPrivateField(v.trim())) nameInput.dataset.invalid = "true";
        else delete nameInput.dataset.invalid;
        paintValueChips();
        void this.runPreview();
        valInput.focus();
      },
    });

    this.attachAutocomplete({
      input: valInput,
      candidates: () =>
        this.propName.trim()
          ? this.collectValues(this.propName.trim(), this.scopeFiles()).map((value) => ({ value }))
          : [],
      allowCreate: true,
      clearOnCommit: false,
      autoOpenOnFocus: true,
      onRawInput: (v) => {
        this.propValue = v;
        paintValueChips();
        void this.runPreview();
      },
      onCommit: (v) => {
        this.propValue = v;
        valInput.value = v;
        paintValueChips();
        void this.runPreview();
      },
    });

    paintValueChips();

    if (isPrivateField(this.propName.trim())) {
      this.renderError(body, `「${this.propName.trim()}」是你的私有字段，不能批量修改。`);
    }
    body.createDiv({
      cls: "bp-options-hint",
      text: "修改会把所选笔记里该属性的值统一替换为新值；原本没有该属性的笔记也会写入。输入时会自动补全已有值。",
    });
    this.renderCheckbox(body, "按文本写入（保留原样，不被识别为数字/日期）", this.forceText, (on) => {
      this.forceText = on;
      void this.runPreview();
    });

    this.renderBrowser(body, "property", {
      scope: this.browseScope,
      locked: false,
      selected: (v) => v === this.propName.trim(),
      onPick: (v) => {
        this.propName = v;
        this.renderEditor("set-prop-value");
        void this.runPreview();
      },
    });
  }

  // ── 修改标签（重命名） ──
  private renderRenameTag(body: HTMLElement): void {
    const oldRow = body.createDiv({ cls: "bp-input-row" });
    const oldInput = oldRow.createEl("input", {
      cls: "bp-input",
      attr: {
        type: "text",
        placeholder: "原标签名（输入可自动补全，或点下方候选）",
        "data-bp-focus": "rename-tag-old",
        autocomplete: "off",
      },
    });
    oldInput.value = this.tag;

    const newRow = body.createDiv({ cls: "bp-input-row" });
    const newInput = newRow.createEl("input", {
      cls: "bp-input",
      attr: {
        type: "text",
        placeholder: "新标签名（无需输入 #，可输入新名称）",
        "data-bp-focus": "rename-tag-new",
        autocomplete: "off",
      },
    });
    newInput.value = this.tagNewName;

    this.attachAutocomplete({
      input: oldInput,
      candidates: () => this.tagCandidateList(),
      allowCreate: true,
      formatLabel: (v) => `#${v}`,
      normalizeValue: (s) => normalizeTag(s),
      normalizeQuery: (s) => normalizeTag(s),
      clearOnCommit: false,
      autoOpenOnFocus: true,
      onRawInput: (v) => {
        this.tag = normalizeTag(v);
        void this.runPreview();
      },
      onCommit: (v) => {
        this.tag = normalizeTag(v);
        oldInput.value = this.tag;
        void this.runPreview();
        newInput.focus();
      },
    });

    this.attachAutocomplete({
      input: newInput,
      candidates: () => this.tagCandidateList(),
      allowCreate: true,
      formatLabel: (v) => `#${v}`,
      normalizeValue: (s) => normalizeTag(s),
      normalizeQuery: (s) => normalizeTag(s),
      clearOnCommit: false,
      autoOpenOnFocus: true,
      onRawInput: (v) => {
        this.tagNewName = normalizeTag(v);
        void this.runPreview();
      },
      onCommit: (v) => {
        this.tagNewName = normalizeTag(v);
        newInput.value = this.tagNewName;
        void this.runPreview();
      },
    });

    this.renderCheckbox(body, "连子孙标签一起改（#a/b → #a/b/c）", this.includeDescendants, (on) => {
      this.includeDescendants = on;
      void this.runPreview();
    });

    this.renderBrowser(body, "tag", {
      scope: this.browseScope,
      locked: false,
      selected: (v) => v === normalizeTag(this.tag),
      onPick: (v) => {
        this.tag = v;
        this.renderEditor("rename-tag-new");
        void this.runPreview();
      },
    });
  }

  // ── 删除属性（候选仅来自所选笔记；支持一次删除多个属性） ──
  private renderDeleteProp(body: HTMLElement): void {
    const targets = this.delTargets;
    const picked = body.createDiv({ cls: "bp-picked" });
    picked.createSpan({ cls: "bp-picked-label", text: "本次删除" });
    const pickedHost = picked.createDiv({ cls: "bp-chips" });
    const optsHost = body.createDiv({ cls: "bp-options-host" });
    let refreshBrowser: () => void = () => {};

    const paintPicked = () => {
      pickedHost.empty();
      if (!targets.length) {
        pickedHost.createSpan({
          cls: "bp-picked-empty",
          text: "还没有选属性；在下方点选、全选，可一次删除多个",
        });
        return;
      }
      for (const name of targets) {
        const chip = pickedHost.createEl("button", {
          cls: "bp-chip",
          attr: {
            type: "button",
            "data-selected": "true",
            "data-tone": "accent",
            title: `移除 ${name}`,
            "aria-label": `移除 ${name}`,
          },
        });
        chip.createSpan({ cls: "bp-chip-label", text: name });
        const x = chip.createSpan({ cls: "bp-chip-x" });
        setIcon(x, "x");
        chip.addEventListener("mousedown", (e) => e.preventDefault());
        chip.addEventListener("click", () => {
          const idx = targets.indexOf(name);
          if (idx >= 0) targets.splice(idx, 1);
          if (targets.length !== 1) this.propMatchValue = "";
          paintPicked();
          paintOptions();
          refreshBrowser();
          void this.runPreview();
        });
      }
    };

    const paintOptions = () => {
      optsHost.empty();
      if (targets.length > 1) {
        optsHost.createDiv({
          cls: "bp-options-hint",
          text: `已选 ${targets.length} 个属性：将整属性删除（多选时不按值匹配）。`,
        });
        return;
      }
      const singleName = targets.length === 1 ? targets[0] : "";
      if (!singleName) return;
      const vals = this.collectValues(singleName, this.files);
      const valBlock = optsHost.createDiv({ cls: "bp-options" });
      valBlock.createDiv({ cls: "bp-options-title", text: "值匹配（可选）" });
      const vRow = valBlock.createDiv({ cls: "bp-chips" });
      const whole = vRow.createEl("button", {
        cls: "bp-chip",
        attr: { type: "button", "data-selected": !this.propMatchValue ? "true" : "false", "data-tone": "accent" },
      });
      whole.createSpan({ cls: "bp-chip-label", text: "整个属性删除" });
      whole.addEventListener("click", () => {
        this.propMatchValue = "";
        paintOptions();
        void this.runPreview();
      });
      for (const v of vals.slice(0, 20)) {
        const c = vRow.createEl("button", {
          cls: "bp-chip",
          attr: { type: "button", "data-selected": this.propMatchValue === v ? "true" : "false", title: `只删值为「${v}」的` },
        });
        c.createSpan({ cls: "bp-chip-label", text: v });
        c.addEventListener("click", () => {
          this.propMatchValue = this.propMatchValue === v ? "" : v;
          paintOptions();
          void this.runPreview();
        });
      }
      if (this.propMatchValue) {
        optsHost.createDiv({ cls: "bp-options-hint", text: `只删除值为「${this.propMatchValue}」的属性；其它值保持不动。` });
        this.renderCheckbox(optsHost, "列表型属性只删除匹配的元素，保留其它值", this.removeElementOnly, (on) => {
          this.removeElementOnly = on;
          void this.runPreview();
        });
      }
    };

    paintPicked();
    paintOptions();

    const browser = this.renderBrowser(body, "property", {
      scope: "selected",
      locked: true,
      multi: true,
      selected: (v) => targets.includes(v),
      selectedCount: () => targets.length,
      onPick: (v) => {
        const idx = targets.indexOf(v);
        if (idx >= 0) targets.splice(idx, 1);
        else targets.push(v);
        if (targets.length !== 1) this.propMatchValue = "";
        paintPicked();
        paintOptions();
        refreshBrowser();
        void this.runPreview();
      },
      onPickMany: (names) => {
        let changed = false;
        for (const n of names) {
          if (!targets.includes(n)) {
            targets.push(n);
            changed = true;
          }
        }
        if (targets.length !== 1) this.propMatchValue = "";
        if (changed) {
          paintPicked();
          paintOptions();
          void this.runPreview();
        }
        refreshBrowser();
      },
      onClear: () => {
        targets.length = 0;
        this.propMatchValue = "";
        paintPicked();
        paintOptions();
        void this.runPreview();
        refreshBrowser();
      },
    });
    refreshBrowser = browser.refresh;
  }

  // ── 删除标签（候选仅来自所选笔记；支持一次删除多个标签） ──
  private renderDeleteTag(body: HTMLElement): void {
    const targets = this.delTargets;
    const picked = body.createDiv({ cls: "bp-picked" });
    picked.createSpan({ cls: "bp-picked-label", text: "本次删除" });
    const pickedHost = picked.createDiv({ cls: "bp-chips" });
    const optsHost = body.createDiv({ cls: "bp-options-host" });
    let refreshBrowser: () => void = () => {};

    const paintPicked = () => {
      pickedHost.empty();
      if (!targets.length) {
        pickedHost.createSpan({
          cls: "bp-picked-empty",
          text: "还没有选标签；在下方点选、全选，可一次删除多个",
        });
        return;
      }
      for (const t of targets) {
        const chip = pickedHost.createEl("button", {
          cls: "bp-chip",
          attr: {
            type: "button",
            "data-selected": "true",
            "data-tone": "accent",
            title: `移除 #${t}`,
            "aria-label": `移除 #${t}`,
          },
        });
        chip.createSpan({ cls: "bp-chip-label", text: `#${t}` });
        const x = chip.createSpan({ cls: "bp-chip-x" });
        setIcon(x, "x");
        chip.addEventListener("mousedown", (e) => e.preventDefault());
        chip.addEventListener("click", () => {
          const idx = targets.indexOf(t);
          if (idx >= 0) targets.splice(idx, 1);
          paintPicked();
          refreshBrowser();
          void this.runPreview();
        });
      }
    };

    const paintOptions = () => {
      optsHost.empty();
      if (!targets.length) return;
      this.renderCheckbox(optsHost, "连子孙标签一起删（#a/b → #a/b/c）", this.includeDescendants, (on) => {
        this.includeDescendants = on;
        void this.runPreview();
      });
      this.renderCheckbox(optsHost, "只清正文里的 #标签，保留属性区 tags", this.inlineOnly, (on) => {
        this.inlineOnly = on;
        void this.runPreview();
      });
    };

    paintPicked();
    paintOptions();

    const browser = this.renderBrowser(body, "tag", {
      scope: "selected",
      locked: true,
      multi: true,
      selected: (v) => targets.includes(v),
      selectedCount: () => targets.length,
      onPick: (v) => {
        const idx = targets.indexOf(v);
        if (idx >= 0) targets.splice(idx, 1);
        else targets.push(v);
        paintPicked();
        paintOptions();
        refreshBrowser();
        void this.runPreview();
      },
      onPickMany: (names) => {
        let changed = false;
        for (const n of names) {
          if (!targets.includes(n)) {
            targets.push(n);
            changed = true;
          }
        }
        if (changed) {
          paintPicked();
          paintOptions();
          void this.runPreview();
        }
        refreshBrowser();
      },
      onClear: () => {
        targets.length = 0;
        paintPicked();
        paintOptions();
        void this.runPreview();
        refreshBrowser();
      },
    });
    refreshBrowser = browser.refresh;
  }

  // ───────────────────────── 公共控件 ─────────────────────────

  private renderCheckbox(parent: HTMLElement, label: string, checked: boolean, onChange: (on: boolean) => void): void {
    const row = parent.createEl("label", { cls: "bp-check" });
    const input = row.createEl("input", { attr: { type: "checkbox" } });
    input.checked = checked;
    input.addEventListener("change", () => onChange(input.checked));
    row.createSpan({ text: label });
  }

  /** 已有候选浏览器：来源切换（当前/全库）、搜索过滤、点击选择；多选模式带全选/清空与已选计数。 */
  private renderBrowser(
    body: HTMLElement,
    type: BulkOpKind,
    opts: {
      scope: BrowseScope;
      locked: boolean;
      selected: (name: string) => boolean;
      onPick: (name: string) => void;
      pickedLabel?: string;
      multi?: boolean;
      selectedCount?: () => number;
      onPickMany?: (names: string[]) => void;
      onClear?: () => void;
    },
  ): { refresh: () => void } {
    const box = body.createDiv({ cls: "bp-browser" });
    const head = box.createDiv({ cls: "bp-browser-head" });
    const map = type === "property"
      ? (opts.scope === "selected" ? this.selectedProps : this.vaultProps)
      : (opts.scope === "selected" ? this.selectedTags : this.vaultTags);
    const count = map.size;
    head.createSpan({
      cls: "bp-browser-title",
      text: type === "property"
        ? `${opts.scope === "selected" ? "所选笔记已有" : "全库已有"}属性（${count}）`
        : `${opts.scope === "selected" ? "所选笔记已有" : "全库已有"}标签（${count}）`,
    });
    if (opts.locked) {
      head.createSpan({ cls: "bp-browser-lock", text: "只用所选笔记里的候选" });
    } else {
      const seg = head.createDiv({ cls: "bp-seg bp-seg-sm" });
      const mk = (value: BrowseScope, label: string) => {
        const b = seg.createEl("button", {
          cls: "bp-seg-btn bp-seg-btn-sm",
          text: label,
          attr: { type: "button", "data-active": opts.scope === value ? "true" : "false" },
        });
        b.addEventListener("click", () => {
          this.browseScope = value;
          this.renderEditor();
        });
      };
      mk("selected", "所选笔记");
      mk("vault", "全库");
    }

    const search = box.createEl("input", {
      cls: "bp-input bp-browser-search",
      attr: {
        type: "search",
        placeholder: opts.multi
          ? `搜索${type === "property" ? "属性名" : "标签"}…（可先筛选再全选）`
          : `搜索${type === "property" ? "属性名" : "标签"}…`,
      },
    });

    let toolsStat: HTMLElement | null = null;
    let selectAllBtn: HTMLButtonElement | null = null;
    if (opts.multi) {
      const tools = box.createDiv({ cls: "bp-browser-tools" });
      toolsStat = tools.createSpan({ cls: "bp-browser-tools-stat" });
      if (opts.onPickMany) {
        selectAllBtn = tools.createEl("button", {
          cls: "bp-btn",
          attr: { type: "button", "data-size": "xs" },
        });
        selectAllBtn.createSpan({ text: "全选当前结果" });
        selectAllBtn.addEventListener("click", () => {
          opts.onPickMany?.(lastHit.slice());
        });
      }
      if (opts.onClear) {
        const clearBtn = tools.createEl("button", {
          cls: "bp-btn",
          attr: { type: "button", "data-size": "xs" },
        });
        clearBtn.createSpan({ text: "清空已选" });
        clearBtn.addEventListener("click", () => opts.onClear?.());
      }
    }

    const list = box.createDiv({ cls: "bp-browser-list" });
    const entries = [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh"));
    let lastHit: string[] = [];

    const paint = () => {
      list.empty();
      const q = search.value.trim().toLowerCase();
      const hit = entries.filter(([name]) => !q || name.toLowerCase().includes(q));
      lastHit = hit.map(([name]) => name);
      if (toolsStat) {
        const picked = opts.selectedCount
          ? opts.selectedCount()
          : entries.filter(([name]) => opts.selected(name)).length;
        toolsStat.textContent = `匹配 ${hit.length} 个 · 已选 ${picked} 个`;
      }
      if (selectAllBtn) {
        const allSelected = lastHit.length > 0 && lastHit.every((n) => opts.selected(n));
        selectAllBtn.disabled = !lastHit.length || allSelected;
      }
      if (!hit.length) {
        list.createDiv({
          cls: "bp-browser-empty",
          text: count === 0
            ? `所选笔记里还没有任何${type === "property" ? "属性" : "标签"}`
            : "没有匹配的候选，换个关键词试试",
        });
        return;
      }
      for (const [name, n] of hit.slice(0, MAX_BROWSER_ITEMS)) {
        const on = opts.selected(name);
        const c = list.createEl("button", {
          cls: "bp-chip bp-chip-candidate",
          attr: {
            type: "button",
            "data-selected": on ? "true" : "false",
            "aria-pressed": on ? "true" : "false",
            title: opts.multi
              ? `${on ? "取消" : "加入"} ${name} · 出现在 ${n} 篇笔记中`
              : `${name} · 出现在 ${n} 篇笔记中`,
          },
        });
        c.createSpan({ cls: "bp-chip-label", text: type === "tag" ? `#${name}` : name });
        c.createSpan({ cls: "bp-chip-count", text: String(n) });
        c.addEventListener("click", () => opts.onPick(name));
      }
      if (hit.length > MAX_BROWSER_ITEMS) {
        list.createDiv({ cls: "bp-browser-more", text: `只显示前 ${MAX_BROWSER_ITEMS} 个，可用搜索缩小范围` });
      }
    };
    search.value = "";
    search.addEventListener("input", paint);
    paint();

    if (opts.pickedLabel) {
      box.createDiv({ cls: "bp-browser-note", text: opts.pickedLabel });
    }
    return { refresh: () => paint() };
  }

  /** 仅刷新编辑区标题角标，避免输入时重绘整块导致光标丢失。 */
  private refreshEditorBadge(): void {
    const head = this.editorHost.querySelector(".bp-section-badge");
    if (!head) return;
    const valid = this.propRows.filter((r) => r.name.trim()).length;
    head.textContent = valid ? `已填 ${valid} 项` : "";
    (head as HTMLElement).hidden = !valid;
  }

  // ───────────────────────── 请求 & 预览 ─────────────────────────

  private cleanedPropRows(): BulkPropDraft[] {
    const byName = new Map<string, string[]>();
    for (const r of this.propRows) {
      const name = r.name.trim();
      if (!name) continue;
      const vals = byName.get(name) ?? [];
      for (const v of r.values) {
        if (v !== "" && !vals.includes(v)) vals.push(v);
      }
      const pending = r.value;
      if (pending !== "" && !vals.includes(pending)) vals.push(pending);
      if (!vals.length && this.initialPropNames.has(name)) continue;
      if (!vals.length) vals.push("");
      byName.set(name, vals);
    }
    return [...byName.entries()].map(([name, vals]) => ({
      name,
      value: vals[0] ?? "",
      values: vals,
    }));
  }

  private currentReq(): BulkApplyRequest | null {
    const base = { files: this.files };
    if (this.mode === "add") {
      if (this.kind === "tag") {
        if (!this.tagAdds.length) return null;
        return { ...base, kind: "tag", mode: "add", tags: [...this.tagAdds] };
      }
      const rows = this.cleanedPropRows();
      if (!rows.length) return null;
      return {
        ...base,
        kind: "property",
        mode: "add",
        props: rows,
        existing: this.policy,
        forceText: this.forceText,
      };
    }
    if (this.mode === "set") {
      if (this.kind === "property") {
        const name = this.propName.trim();
        if (!name) return null;
        return { ...base, kind: "property", mode: "set", propName: name, propValue: this.propValue, forceText: this.forceText };
      }
      const old = normalizeTag(this.tag);
      const next = normalizeTag(this.tagNewName);
      if (!old || !next || old === next) return null;
      return { ...base, kind: "tag", mode: "rename", tag: old, tagNewName: next, includeDescendants: this.includeDescendants };
    }
    if (this.kind === "property") {
      const names = this.delTargets.map((n) => n.trim()).filter(Boolean);
      if (!names.length) return null;
      const single = names.length === 1;
      return {
        ...base,
        kind: "property",
        mode: "delete",
        propName: names[0],
        propNames: names,
        propMatchValue: single ? this.propMatchValue || undefined : undefined,
        listOp: single && this.propMatchValue && this.removeElementOnly ? "remove-element" : "remove-key",
      };
    }
    const tags = this.delTargets.map((t) => normalizeTag(t)).filter(Boolean);
    if (!tags.length) return null;
    return {
      ...base,
      kind: "tag",
      mode: "delete",
      tag: tags[0],
      tags,
      includeDescendants: this.includeDescendants,
      inlineOnly: this.inlineOnly,
    };
  }

  private emptyHint(): string {
    if (this.mode === "add") {
      return this.kind === "tag" ? "先选或输入至少一个要添加的标签。" : "先填写至少一项属性名与值。";
    }
    if (this.mode === "set") {
      return this.kind === "property" ? "先选择属性并填写新值。" : "先选择原标签并填写新标签名（不能与原标签同名）。";
    }
    return this.kind === "property" ? "先选择至少一个要删除的属性。" : "先选择至少一个要删除的标签。";
  }

  private requestInvalidReason(req: BulkApplyRequest): string {
    if (req.kind === "property" && req.mode !== "delete") {
      const names = req.props?.map((p) => p.name) ?? (req.propName ? [req.propName] : []);
      const bad = names.filter((n) => isPrivateField(n));
      if (bad.length) return `「${bad.join("」「")}」是你的私有字段，已禁止批量写入，请换个名字。`;
    }
    if (req.kind === "property" && req.mode === "set" && !String(req.propValue ?? "").trim()) {
      return "新值不能为空。";
    }
    return "";
  }

  private async runPreview(): Promise<void> {
    if (!this.previewHost) return;
    const seq = ++this.previewSeq;
    const req = this.currentReq();
    if (!req) {
      this.previewHost.empty();
      this.statEl.textContent = "";
      this.setConfirmEnabled(false, "");
      const empty = this.previewHost.createDiv({ cls: "bp-preview-empty", text: this.emptyHint() });
      void empty;
      return;
    }
    const invalid = this.requestInvalidReason(req);
    if (invalid) {
      this.previewHost.empty();
      this.statEl.textContent = "";
      this.setConfirmEnabled(false, "");
      this.renderError(this.previewHost, invalid);
      return;
    }

    const pv = await previewBulkApply(this.app, req);
    if (seq !== this.previewSeq) return;
    this.previewHost.empty();
    const box = this.previewHost.createDiv({ cls: "bp-section bp-preview" });
    const head = box.createDiv({ cls: "bp-section-head" });
    const ico = head.createSpan({ cls: "bp-section-icon" });
    setIcon(ico, "eye");
    head.createSpan({ cls: "bp-section-title", text: "预览（执行前核对）" });
    head.createSpan({ cls: "bp-section-badge", text: `影响 ${pv.willAffect} · 跳过 ${pv.skipped}` });
    const body = box.createDiv({ cls: "bp-section-body" });

    if (pv.willAffect === 0) {
      body.createDiv({ cls: "bp-preview-empty", text: "没有需要改动的笔记（可能所选笔记里都已经有该属性/标签，或都不存在要删的目标）。" });
      this.statEl.textContent = `将影响 0 篇${pv.skipped > 0 ? ` · 跳过 ${pv.skipped} 篇` : ""}`;
      this.setConfirmEnabled(false, "");
      return;
    }

    const list = body.createDiv({ cls: "bp-preview-list" });
    for (const row of pv.rows.slice(0, 200)) {
      if (row.action === "skip") continue;
      const item = list.createDiv({ cls: "bp-preview-row" });
      const badge = item.createSpan({ cls: "bp-badge", text: actionBadge(row.action) });
      badge.dataset.action = row.action;
      const path = item.createSpan({ cls: "bp-preview-path", text: row.file.path });
      const detail = item.createSpan({ cls: "bp-preview-detail", text: row.detail });
      void path;
      void detail;
    }
    if (pv.rows.length > 200) {
      body.createDiv({ cls: "bp-browser-more", text: `…仅显示前 200 篇，实际将影响 ${pv.willAffect} 篇。` });
    }
    this.statEl.textContent = `将影响 ${pv.willAffect} 篇${pv.skipped > 0 ? ` · 跳过 ${pv.skipped} 篇` : ""}`;
    this.setConfirmEnabled(true, "");
  }

  private setConfirmEnabled(on: boolean, _hint: string): void {
    if (!this.confirmBtn) return;
    this.confirmBtn.disabled = !on;
  }

  /** 把当前请求描述成一句话（确认框、Notice 共用）。 */
  private describeAction(req: BulkApplyRequest): string {
    if (req.mode === "add") {
      if (req.kind === "tag") return `为笔记添加标签 ${(req.tags ?? []).map((t) => `#${t}`).join(" ")}`;
      // 多值属性：确认框要列出全部值，不能只显示第一个（豆包工作 2026-12-26 实机发现）
      const ps = (req.props ?? []).map((p) => {
        const vals = [...(p.values ?? [])];
        if (p.value && !vals.includes(p.value)) vals.push(p.value);
        const text = vals.length > 1 ? `[${vals.join("，")}]` : (vals[0] ?? "");
        return `${p.name}=${text}`;
      });
      const verb = req.existing === "append" ? "追加" : req.existing === "overwrite" ? "设置" : "补充";
      return `为笔记${verb}属性 ${ps.join("、")}`;
    }
    if (req.mode === "set") return `把属性「${req.propName}」的值改为 ${req.propValue}`;
    if (req.mode === "rename") return `把标签 #${req.tag} 改名为 #${req.tagNewName}${req.includeDescendants ? "（含子孙）" : ""}`;
    if (req.kind === "tag") {
      const tags = req.tags?.length ? req.tags : req.tag ? [req.tag] : [];
      return `删除标签 ${tags.map((t) => `#${t}`).join(" ")}${tags.length > 1 ? "（多选）" : ""}${req.includeDescendants ? "（含子孙）" : ""}${req.inlineOnly ? "（仅正文）" : ""}`;
    }
    const names = req.propNames?.length ? req.propNames : req.propName ? [req.propName] : [];
    const nameText = names.length > 1 ? names.map((n) => `「${n}」`).join("、") : `「${names[0] ?? ""}」`;
    return `删除属性${nameText}${names.length > 1 ? "（整属性）" : req.propMatchValue ? `（值=${req.propMatchValue}）` : "（整个属性）"}`;
  }

  // ───────────────────────── 执行 ─────────────────────────

  private async onConfirm(): Promise<void> {
    const req = this.currentReq();
    if (!req) return;
    const invalid = this.requestInvalidReason(req);
    if (invalid) {
      new Notice(`⚠ ${invalid}`);
      return;
    }
    const pv = await previewBulkApply(this.app, req);
    if (pv.willAffect === 0) {
      new Notice("没有需要改动的笔记。");
      return;
    }
    const confirmed = await this.confirmDialog(this.describeAction(req), pv.willAffect, pv.skipped);
    if (!confirmed) return;

    this.abortCtrl = new AbortController();
    this.setRunning(true);
    const { record, applied } = await applyBulk(this.app, {
      ...req,
      signal: this.abortCtrl.signal,
      onProgress: (done, total) => {
        if (this.progressEl) this.progressEl.textContent = `执行中 ${done}/${total}…`;
      },
    });
    const aborted = this.abortCtrl.signal.aborted;
    this.abortCtrl = null;
    this.setRunning(false);

    if (applied > 0) {
      this.plugin.pushBulkUndo(record, req);
      auditLog.record({
        op: "properties-apply",
        // 只记真正改动的文件（中止时未处理的文件不入账本）
        files: record.snapshots.map((s) => s.path),
        ok: true,
      });
      // 只记实际改动数，不记字段名/值内容（避免私有字段信息进账本）
      chronicle.opBulk(applied);
      // 通知各视图（书架 / 读书日历 / 阅读画像）刷新，及时反映属性变更
      this.plugin.app.workspace.trigger("vc:note-props-changed" as never);
    }

    new Notice(
      aborted
        ? `已中止：完成 ${applied} 篇（已入撤销栈，可在命令面板「撤销上次批量操作」回滚）。`
        : `✅ 已为 ${applied} 篇笔记完成操作。可在命令面板执行「工作台：撤销上次批量操作」回滚。`,
    );
    this.close();
  }

  private setRunning(on: boolean): void {
    this.confirmBtn.disabled = on;
    if (this.progressEl) {
      this.progressEl.hidden = !on;
      if (on) this.progressEl.textContent = "执行中 0/…";
    }
    if (this.stopBtn) this.stopBtn.hidden = !on;
    this.editorHost.toggleClass("is-running", on);
  }

  /** 二次确认小窗：统一模态语言（sm 档），无内联样式。 */
  private confirmDialog(action: string, willAffect: number, skipped: number): Promise<boolean> {
    return new Promise((resolve) => {
      const m = new Modal(this.app);
      applyModalLanguage(m, { size: "sm" });
      m.modalEl.addClass("bp-confirm-modal");
      const c = m.contentEl;
      const panel = c.createDiv({ cls: "bp-confirm" });
      const ico = panel.createDiv({ cls: "bp-confirm-icon" });
      setIcon(ico, "alert-triangle");
      const title = panel.createEl("div", { cls: "bp-confirm-title", text: "确认批量操作" });
      void title;
      panel.createDiv({
        cls: "bp-confirm-text",
        text: `即将对 ${willAffect} 篇笔记执行：${action}，跳过 ${skipped} 篇。操作后可一键撤销。`,
      });
      const bar = panel.createDiv({ cls: "bp-confirm-actions" });
      const cancel = bar.createEl("button", { cls: "bp-btn", text: "取消", attr: { type: "button" } });
      cancel.addEventListener("click", () => {
        m.close();
        resolve(false);
      });
      const ok = bar.createEl("button", { cls: "bp-btn bp-btn-primary", text: "确认执行", attr: { type: "button" } });
      ok.addEventListener("click", () => {
        m.close();
        resolve(true);
      });
      m.open();
    });
  }
}

/**
 * 入口：文件夹或文件列表 → 打开批量模态框。
 */
export function openBulkPropsFor(
  plugin: VaultChangelogPlugin,
  targets: (TFolder | TFile)[],
  initialMode: BulkMode = "add",
  initialProp?: string,
  initialKind?: BulkOpKind,
  initialProps?: string[],
): void {
  const files: TFile[] = [];
  let scopeLabel = "";
  const folders = targets.filter((t) => t instanceof TFolder) as TFolder[];
  const directFiles = targets.filter((t) => t instanceof TFile) as TFile[];

  for (const f of folders) {
    for (const ff of collectFilesInFolder(f)) if (!files.includes(ff)) files.push(ff);
  }
  for (const f of directFiles) if (!files.includes(f)) files.push(f);

  if (folders.length && directFiles.length) scopeLabel = `文件夹(${folders.length}) + 文件(${directFiles.length})`;
  else if (folders.length) scopeLabel = folders.map((f) => f.path || "/").join("、");
  else scopeLabel = `${directFiles.length} 个选中文档`;

  if (files.length === 0) {
    new Notice("所选范围没有 Markdown 笔记。");
    return;
  }
  new BulkPropsModal(plugin, files, scopeLabel, initialMode, initialProp, initialKind, initialProps).open();
}