/**
 * 作者分隔符规范化弹窗（从 legacy 03 AuthorNormalizeModal 迁回，2027-01-02）。
 *
 * 扫描全库标题，把「已是 | 但格式乱」的标题（双竖线、紧贴、作者居右）统一成「作者 | 标题」。
 * 只改标题文本（经 replaceHeadingTextInLine），不碰 [[ ]] 链接语法；每条可逐项勾选，
 * 默认只勾选 isConfidentName 判定为较有把握的人名。应用前按行号 + 原文双白名单校验，
 * 预览期间被改动过的行跳过并提示。
 */
import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { applyModalLanguage } from "../../core/ui/modal-language.ts";
import { detectAuthorNormalization, isConfidentName, parseAuthorHeading } from "./ports/03/author-utils.ts";
import { headingLineMatches, replaceHeadingTextInLine } from "./ports/03/heading-normalize.ts";
import { isPluginGeneratedCache } from "./ports/03/backup-md.ts";

export interface AuthorNormalizeItem {
  file: string;
  line: number;
  oldHeading: string;
  newHeading: string;
  prefix: string;
  checked: boolean;
}

/** 收集全库可规范化的作者分隔符候选（备份文件不碰） */
export function collectAuthorNormalizeItems(app: App): AuthorNormalizeItem[] {
  const items: AuthorNormalizeItem[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const cache = app.metadataCache.getFileCache(file);
    if (isPluginGeneratedCache(cache)) continue;
    const headings = cache?.headings ?? [];
    for (const h of headings) {
      const next = detectAuthorNormalization(h.heading);
      if (!next || next === h.heading) continue;
      const parsed = parseAuthorHeading(next);
      const prefix = parsed?.authors[0] ?? "";
      items.push({
        file: file.path,
        line: h.position.start.line,
        oldHeading: h.heading,
        newHeading: next,
        prefix,
        checked: !!parsed && isConfidentName(prefix),
      });
    }
  }
  return items;
}

/** 应用勾选项：按文件聚合读写；每行先校验仍是原标题，避免行号漂移改错行 */
export async function applyAuthorNormalization(
  app: App,
  chosen: AuthorNormalizeItem[],
): Promise<{ changed: number; skippedStale: number }> {
  if (chosen.length === 0) return { changed: 0, skippedStale: 0 };
  const byFile = new Map<string, AuthorNormalizeItem[]>();
  for (const it of chosen) {
    const arr = byFile.get(it.file) ?? [];
    arr.push(it);
    byFile.set(it.file, arr);
  }
  let changed = 0;
  let skippedStale = 0;
  for (const [filePath, its] of byFile) {
    const file = app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile)) {
      skippedStale += its.length;
      continue;
    }
    const content = await app.vault.read(file);
    const lines = content.split("\n");
    let touched = false;
    for (const it of its) {
      if (it.line < 0 || it.line >= lines.length) {
        skippedStale++;
        continue;
      }
      if (!headingLineMatches(lines[it.line], it.oldHeading)) {
        skippedStale++;
        continue;
      }
      const next = replaceHeadingTextInLine(lines[it.line], it.newHeading);
      if (next && next !== lines[it.line]) {
        lines[it.line] = next;
        touched = true;
        changed++;
      }
    }
    if (touched) await app.vault.modify(file, lines.join("\n"));
  }
  return { changed, skippedStale };
}

export class AuthorNormalizeModal extends Modal {
  private items: AuthorNormalizeItem[] = [];
  private ctaButton: HTMLButtonElement | null = null;

  constructor(app: App) {
    super(app);
  }

  onOpen(): void {
    applyModalLanguage(this, { size: "md" });
    this.modalEl.addClass("hd-modal-root");
    this.items = collectAuthorNormalizeItems(this.app);
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    const scroll = contentEl.scrollTop;
    contentEl.empty();
    contentEl.createEl("h3", { text: "规范化作者分隔符" });
    contentEl.createEl("p", {
      text:
        `全库发现 ${this.items.length} 条候选（把「作者｜标题」的变体统一成「 | 」；` +
        "默认只勾选较有把握的人名，请逐条确认）。",
    });

    if (this.items.length === 0) {
      new Setting(contentEl).addButton((b) => b.setButtonText("关闭").onClick(() => this.close()));
      return;
    }

    const tools = new Setting(contentEl).setName("选择要规范化的标题");
    tools.addButton((b) =>
      b.setButtonText("全选").onClick(() => {
        for (const it of this.items) it.checked = true;
        this.render();
      }),
    );
    tools.addButton((b) =>
      b.setButtonText("全不选").onClick(() => {
        for (const it of this.items) it.checked = false;
        this.render();
      }),
    );

    const list = contentEl.createDiv({ cls: "doc-replace-hits" });
    for (const item of this.items) {
      new Setting(list)
        .setName(`${item.oldHeading} → ${item.newHeading}`)
        .setDesc(`${item.file} · 第 ${item.line + 1} 行`)
        .addToggle((t) =>
          t.setValue(item.checked).onChange((v) => {
            item.checked = v;
            this.updateCta();
          }),
        );
    }

    const footer = new Setting(contentEl);
    footer.addButton((b) => b.setButtonText("关闭").onClick(() => this.close()));
    footer.addButton((b) => {
      b.setButtonText(this.ctaLabel()).setCta().onClick(() => void this.apply());
      this.ctaButton = b.buttonEl;
    });
    this.updateCta();
    contentEl.scrollTop = scroll;
  }

  private chosenCount(): number {
    return this.items.filter((i) => i.checked).length;
  }

  private ctaLabel(): string {
    return `应用选中（${this.chosenCount()} 条）`;
  }

  private updateCta(): void {
    if (!this.ctaButton) return;
    this.ctaButton.textContent = this.ctaLabel();
    this.ctaButton.disabled = this.chosenCount() === 0;
  }

  private async apply(): Promise<void> {
    const chosen = this.items.filter((i) => i.checked);
    if (chosen.length === 0) {
      new Notice("没有勾选任何项。");
      return;
    }
    try {
      const { changed, skippedStale } = await applyAuthorNormalization(this.app, chosen);
      if (skippedStale > 0) {
        new Notice(
          `有 ${skippedStale} 处标题在预览期间被改动过（行号已失效），已跳过未改；请重新打开弹窗再试。`,
          8000,
        );
      }
      new Notice(`已规范化 ${changed} 处标题。`);
    } catch (e) {
      console.error("[author-normalize] 应用失败:", e);
      new Notice("规范化作者分隔符失败，详情见控制台。");
    }
    this.close();
  }
}
