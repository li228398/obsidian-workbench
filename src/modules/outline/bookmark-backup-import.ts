// 大纲收藏 JSON 一键回导（Obsidian 侧）：
//   收藏视图「⋯ 更多 → 从 JSON 备份回导…」 / 03 设置「收藏 · 从 JSON 备份回导」 / 命令面板
// 流程：选 JSON → 解析 → 在当前库里重新定位每条标题（不信旧行号）→ 预览统计 → 合并导入或确认后覆盖恢复。
import { App, Modal, Notice, TFile, normalizePath } from "obsidian";
import { applyModalLanguage } from "../../core/ui/modal-language.ts";
import {
  buildAncestorChain,
  buildContentFingerprint,
  type BookmarkImportEntry,
  type BookmarkStore,
  type ImportBookmarksResult,
} from "./ports/03/bookmark-store.ts";
import type { HeadingIndex } from "./ports/03/heading-index.ts";
import {
  matchBackupHeading,
  parseOutlineBackupJson,
  type BackupHeadingCandidate,
  type ImportedOutlineBookmark,
  type ParsedOutlineBackup,
} from "./bookmark-backup.ts";

type HeadingSource = Pick<
  HeadingIndex,
  "getFileHeadingsLiteUnfiltered" | "getFileHeadingsUnfiltered" | "computeCoreTitle"
>;

export interface BookmarkBackupImportHost {
  app: App;
  store: BookmarkStore;
  headingIndex: HeadingSource;
}

interface PreparedImportItem {
  bookmark: ImportedOutlineBookmark;
  entry: BookmarkImportEntry;
  existingId: string;
}

interface UnmatchedItem {
  bookmark: ImportedOutlineBookmark;
  reason: "missing-file" | "missing-heading";
}

interface BackupImportPlan {
  backup: ParsedOutlineBackup;
  matched: PreparedImportItem[];
  existing: number;
  unmatched: UnmatchedItem[];
  missingFile: number;
  missingHeading: number;
  ambiguous: number;
  skippedInvalid: number;
}

function resolveBackupFile(app: App, bm: ImportedOutlineBookmark): TFile | null {
  const vault = app.vault;
  const raw = bm.filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const tries: string[] = [];
  if (raw) {
    tries.push(normalizePath(raw));
    if (!/\.md$/i.test(raw)) tries.push(normalizePath(`${raw}.md`));
  }
  for (const p of tries) {
    const f = vault.getAbstractFileByPath(p);
    if (f instanceof TFile) return f;
  }
  const base = (bm.fileName || raw.split("/").pop() || "").replace(/\.md$/i, "");
  if (!base) return null;
  const matches = vault.getMarkdownFiles().filter((f) => f.basename === base);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const suffix = matches.filter((f) => raw.endsWith(f.path) || f.path.endsWith(raw));
    if (suffix.length === 1) return suffix[0];
  }
  return null;
}

/** 用与收藏时相同的口径，从正文和后续标题算一份指纹（只取直接子标题 + 正文前 8 行）。 */
function fingerprintAt(
  content: string,
  line: number,
  level: number,
  lite: Array<{ level: number; original: string; position: { startLine: number } }>,
): string {
  const lines = content.split(/\r?\n/);
  let bodyEnd = lines.length;
  const subHeadings: string[] = [];
  for (const h of lite) {
    const hl = h.position?.startLine;
    if (typeof hl !== "number" || hl <= line) continue;
    if (h.level <= level) {
      bodyEnd = hl;
      break;
    }
    subHeadings.push(h.original);
  }
  const bodyHead = lines.slice(line + 1, Math.min(bodyEnd, line + 1 + 8)).join("\n");
  return buildContentFingerprint(subHeadings, bodyHead);
}

async function buildImportPlan(host: BookmarkBackupImportHost, backup: ParsedOutlineBackup): Promise<BackupImportPlan> {
  const plan: BackupImportPlan = {
    backup,
    matched: [],
    existing: 0,
    unmatched: [],
    missingFile: 0,
    missingHeading: 0,
    ambiguous: 0,
    skippedInvalid: backup.skippedInvalid,
  };
  const fileCache = new Map<string, TFile | null>();
  const liteCache = new Map<string, ReturnType<HeadingSource["getFileHeadingsLiteUnfiltered"]>>();
  const candCache = new Map<string, BackupHeadingCandidate[]>();
  const contentCache = new Map<string, string>();

  for (const bm of backup.bookmarks) {
    let file: TFile | null;
    if (fileCache.has(bm.filePath)) {
      file = fileCache.get(bm.filePath) ?? null;
    } else {
      file = resolveBackupFile(host.app, bm);
      fileCache.set(bm.filePath, file);
    }
    if (!file) {
      plan.missingFile++;
      plan.unmatched.push({ bookmark: bm, reason: "missing-file" });
      continue;
    }

    let candidates = candCache.get(file.path);
    if (!candidates) {
      const lite = host.headingIndex.getFileHeadingsLiteUnfiltered(file.path);
      liteCache.set(file.path, lite);
      const seen = new Map<string, number>();
      candidates = lite.map((h) => {
        const occ = seen.get(h.coreTitle) ?? 0;
        seen.set(h.coreTitle, occ + 1);
        return {
          original: h.original,
          coreTitle: h.coreTitle,
          level: h.level,
          line: h.position.startLine,
          ancestors: buildAncestorChain(lite, h.position.startLine),
          occurrence: occ,
        };
      });
      candCache.set(file.path, candidates);
    }

    const match = matchBackupHeading(bm, candidates, (t) => host.headingIndex.computeCoreTitle(t));
    if (!match) {
      plan.missingHeading++;
      plan.unmatched.push({ bookmark: bm, reason: "missing-heading" });
      continue;
    }
    if (match.ambiguous) plan.ambiguous++;

    const h = match.heading;
    let content = contentCache.get(file.path);
    if (content === undefined) {
      try {
        content = await host.app.vault.cachedRead(file);
      } catch {
        content = "";
      }
      contentCache.set(file.path, content);
    }
    const lite = liteCache.get(file.path) ?? [];
    const existing = host.store.findByAnchor(file.path, h.coreTitle, h.occurrence);
    if (existing) plan.existing++;

    plan.matched.push({
      bookmark: bm,
      existingId: existing?.id ?? "",
      entry: {
        ...(bm.id ? { id: bm.id } : {}),
        filePath: file.path,
        title: h.original || bm.title,
        coreTitle: h.coreTitle,
        level: h.level,
        line: h.line,
        ancestorTitles: h.ancestors,
        contentFingerprint: content ? fingerprintAt(content, h.line, h.level, lite) : "",
        occurrence: h.occurrence,
        wordCount: bm.wordCount ?? 0,
        groupPath: bm.groupPath,
        ...(bm.displayName ? { displayName: bm.displayName } : {}),
        ...(bm.note !== undefined ? { note: bm.note } : {}),
        readState: bm.readState,
        ...(bm.progress !== undefined ? { progress: bm.progress } : {}),
        ...(bm.createdAt ? { createdAt: bm.createdAt } : {}),
        ...(bm.updatedAt ? { updatedAt: bm.updatedAt } : {}),
      },
    });
  }
  return plan;
}

class BackupImportPreviewModal extends Modal {
  private busy = false;

  constructor(
    app: App,
    private readonly host: BookmarkBackupImportHost,
    private readonly plan: BackupImportPlan,
    private readonly fileName: string,
  ) {
    super(app);
  }

  onOpen(): void {
    applyModalLanguage(this, { size: "lg" });
    this.modalEl.addClass("hd-bm-import-modal");
    this.titleEl.setText("回导大纲收藏");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("hd-bm-import");

    const p = this.plan;
    const backup = p.backup;
    const total = backup.bookmarks.length + backup.skippedInvalid;
    const currentCount = this.host.store.listAllBookmarks().length;

    // ── 来源摘要 ──
    const head = contentEl.createDiv({ cls: "hd-bm-import-head" });
    head.createDiv({ cls: "hd-bm-import-file", text: this.fileName });
    const metaBits: string[] = [];
    if (backup.exportedAt) metaBits.push(`导出时间 ${formatStamp(backup.exportedAt)}`);
    if (backup.vaultName) metaBits.push(`备份来自「${backup.vaultName}」`);
    if (backup.favoriteDocsCount > 0) metaBits.push(`含喜欢文档 ${backup.favoriteDocsCount} 篇（不在此处回导）`);
    head.createDiv({ cls: "hd-bm-import-meta", text: metaBits.join(" · ") || "高亮块备份 JSON" });

    if (backup.vaultName && backup.vaultName !== this.app.vault.getName()) {
      head.createDiv({
        cls: "hd-bm-import-warn",
        text: `备份来自「${backup.vaultName}」，当前库是「${this.app.vault.getName()}」：会按当前库的路径 / 标题重新定位，找不到的条目会被跳过。`,
      });
    }

    // ── 统计胶囊 ──
    const stats = contentEl.createDiv({ cls: "hd-bm-import-stats" });
    statCell(stats, "备份收藏", String(total), "backup 里的大纲收藏条目");
    statCell(stats, "可恢复", String(p.matched.length), p.ambiguous ? `其中 ${p.ambiguous} 条按同分取首个` : "已在当前库找到对应标题");
    statCell(stats, "已存在", String(p.existing), "按文件 + 标题 + 序号判重");
    statCell(stats, "未找到", String(p.unmatched.length), `文件缺失 ${p.missingFile} · 标题不在 ${p.missingHeading}`);

    if (p.skippedInvalid > 0) {
      contentEl.createDiv({
        cls: "hd-bm-import-warn",
        text: `备份里有 ${p.skippedInvalid} 条字段残缺（缺文件路径或标题），已跳过。`,
      });
    }

    // ── 未找到明细（最多前 8 条） ──
    if (p.unmatched.length > 0) {
      const box = contentEl.createEl("details", { cls: "hd-bm-import-unmatched" });
      box.createEl("summary", { text: `未找到的条目（${p.unmatched.length}）` });
      const list = box.createDiv({ cls: "hd-bm-import-unmatched-list" });
      for (const u of p.unmatched.slice(0, 8)) {
        const row = list.createDiv({ cls: "hd-bm-import-unmatched-row" });
        row.createSpan({ cls: "hd-bm-import-unmatched-title", text: u.bookmark.title });
        row.createSpan({
          cls: "hd-bm-import-unmatched-path",
          text: `${u.reason === "missing-file" ? "文件不在库中" : "标题已改或删除"} · ${u.bookmark.filePath}`,
        });
      }
      if (p.unmatched.length > 8) {
        list.createDiv({ cls: "hd-bm-import-unmatched-more", text: `…另有 ${p.unmatched.length - 8} 条` });
      }
      box.createDiv({
        cls: "hd-bm-import-unmatched-tip",
        text: "标题被改过时，可先在 Obsidian 中把标题改回备份时的名字再回导；未找到的条目不会凭空创建。",
      });
    }

    // ── 模式选择 ──
    const modeBox = contentEl.createDiv({ cls: "hd-bm-import-mode" });
    const toggle = modeBox.createEl("label", { cls: "hd-bm-import-toggle" });
    const checkbox = toggle.createEl("input", { attr: { type: "checkbox" } });
    toggle.createSpan({ text: `覆盖恢复：先清空当前 ${currentCount} 条收藏，再只保留备份里可恢复的 ${p.matched.length} 条` });

    const modeHint = modeBox.createDiv({ cls: "hd-bm-import-hint" });
    const renderHint = () => {
      if (checkbox.checked) {
        modeHint.setText(
          `⚠ 覆盖模式会移除当前全部 ${currentCount} 条收藏与空分组（会记录删除墓碑）；只保留上面「可恢复」的 ${p.matched.length} 条，未找到的 ${p.unmatched.length} 条不会恢复。`,
        );
        modeHint.addClass("is-danger");
      } else {
        modeHint.setText("默认合并：保留现有收藏与分组；缺失的条目按备份分组补回，已存在的条目只按备份时间更新备注 / 别名 / 阅读状态 / 进度。");
        modeHint.removeClass("is-danger");
      }
    };
    checkbox.onchange = renderHint;
    renderHint();

    // ── 底栏 ──
    const footer = contentEl.createDiv({ cls: "hd-bm-import-footer" });
    const cancelBtn = footer.createEl("button", { text: "取消", attr: { type: "button" } });
    cancelBtn.onclick = () => this.close();
    const applyBtn = footer.createEl("button", {
      cls: "mod-cta",
      text: p.matched.length > 0 ? `开始回导（${p.matched.length} 条）` : "没有可恢复的条目",
      attr: { type: "button" },
    });
    applyBtn.disabled = p.matched.length === 0;
    applyBtn.onclick = () => {
      if (this.busy || p.matched.length === 0) return;
      if (checkbox.checked) {
        this.confirmReplace(p.matched.length, currentCount, p.unmatched.length);
        return;
      }
      void this.runImport(false, applyBtn, cancelBtn);
    };
  }

  private confirmReplace(matched: number, currentCount: number, unmatched: number): void {
    // 轻量二次确认，避免误清空
    const confirmModal = new Modal(this.app);
    applyModalLanguage(confirmModal, { size: "sm" });
    confirmModal.titleEl.setText("确认覆盖恢复？");
    const body = confirmModal.contentEl;
    body.empty();
    body.createEl("p", {
      text: `将先清空当前 ${currentCount} 条收藏，再用备份里可恢复的 ${matched} 条重建；备份中未找到的 ${unmatched} 条不会恢复。`,
    });
    body.createEl("p", { cls: "mod-warning", text: "此操作不可撤销（旧条目会记录删除墓碑，同步后其他设备也会按删除处理）。" });
    const row = body.createDiv({ cls: "hd-bm-import-footer" });
    const no = row.createEl("button", { text: "再想想", attr: { type: "button" } });
    no.onclick = () => confirmModal.close();
    const yes = row.createEl("button", { cls: "mod-warning", text: "确认清空并覆盖恢复", attr: { type: "button" } });
    yes.onclick = () => {
      confirmModal.close();
      const applyBtn = this.contentEl.querySelector<HTMLButtonElement>(".hd-bm-import-footer button.mod-cta");
      const cancelBtn = this.contentEl.querySelector<HTMLButtonElement>(".hd-bm-import-footer button:not(.mod-cta)");
      void this.runImport(true, applyBtn, cancelBtn);
    };
    confirmModal.open();
  }

  private async runImport(replace: boolean, applyBtn: HTMLButtonElement | null, cancelBtn: HTMLButtonElement | null): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.setText("正在回导…");
    }
    if (cancelBtn) cancelBtn.disabled = true;
    let result: ImportBookmarksResult;
    try {
      result = this.host.store.importBookmarkEntries(
        this.plan.matched.map((m) => m.entry),
        { replace },
      );
      await this.host.store.saveNow();
    } catch (e) {
      this.busy = false;
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.setText(`开始回导（${this.plan.matched.length} 条）`);
      }
      if (cancelBtn) cancelBtn.disabled = false;
      new Notice(`回导失败：${e instanceof Error ? e.message : "写入收藏失败"}`, 8000);
      return;
    }
    const bits = [`新增 ${result.added} 条`, `更新 ${result.updated} 条`];
    if (result.skipped) bits.push(`跳过 ${result.skipped} 条`);
    if (result.groupsCreated) bits.push(`新建分组 ${result.groupsCreated} 个`);
    if (replace) bits.push(`清空旧收藏 ${result.removed} 条`);
    new Notice(`大纲收藏回导完成：${bits.join("，")}。`, 7000);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function statCell(parent: HTMLElement, label: string, value: string, hint: string): void {
  const cell = parent.createDiv({ cls: "hd-bm-import-stat" });
  cell.createDiv({ cls: "hd-bm-import-stat-value", text: value });
  cell.createDiv({ cls: "hd-bm-import-stat-label", text: label });
  cell.createDiv({ cls: "hd-bm-import-stat-hint", text: hint });
}

function formatStamp(value: string): string {
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return value;
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function handlePickedFile(host: BookmarkBackupImportHost, file: File): Promise<void> {
  let raw: string;
  try {
    raw = await file.text();
  } catch (e) {
    new Notice(`读取备份文件失败：${e instanceof Error ? e.message : "无法读取"}`, 7000);
    return;
  }
  const parsed = parseOutlineBackupJson(raw);
  if (!parsed.ok) {
    new Notice(`无法回导：${parsed.error}`, 9000);
    return;
  }
  if (parsed.value.bookmarks.length === 0) {
    new Notice(
      parsed.value.skippedInvalid > 0
        ? `备份里没有可用的大纲收藏（${parsed.value.skippedInvalid} 条字段残缺）。`
        : "备份里没有大纲收藏（outlineBookmarks 为空）。",
      7000,
    );
    return;
  }
  const notice = new Notice("正在当前库定位大纲标题…", 0);
  let plan: BackupImportPlan;
  try {
    plan = await buildImportPlan(host, parsed.value);
  } catch (e) {
    notice.hide();
    new Notice(`准备回导失败：${e instanceof Error ? e.message : "定位标题出错"}`, 8000);
    return;
  }
  notice.hide();
  new BackupImportPreviewModal(host.app, host, plan, file.name).open();
}

let activePickerCleanup: (() => void) | null = null;

/** 打开系统文件选择器，选一份 JSON 备份后进入预览与回导。 */
export function openBookmarkBackupImport(host: BookmarkBackupImportHost): void {
  if (!host?.app || !host?.store || !host?.headingIndex) {
    new Notice("当前环境无法回导：缺少收藏库或标题索引。", 7000);
    return;
  }
  if (typeof document === "undefined") return;
  if (activePickerCleanup) {
    try {
      activePickerCleanup();
    } catch {
      /* ignore */
    }
    activePickerCleanup = null;
  }
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.style.position = "fixed";
  input.style.left = "-9999px";
  input.style.top = "0";
  input.style.width = "1px";
  input.style.height = "1px";
  input.style.opacity = "0";
  const cleanup = () => {
    try {
      input.remove();
    } catch {
      /* ignore */
    }
    if (activePickerCleanup === cleanup) activePickerCleanup = null;
  };
  activePickerCleanup = cleanup;
  input.addEventListener(
    "change",
    () => {
      const file = input.files?.[0];
      cleanup();
      if (file) void handlePickedFile(host, file);
    },
    { once: true },
  );
  input.addEventListener("cancel", cleanup, { once: true });
  document.body.appendChild(input);
  input.click();
}