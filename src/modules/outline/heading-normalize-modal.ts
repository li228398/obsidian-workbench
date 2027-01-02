/**
 * 标题规范化弹窗（从 legacy 03 迁回，2027-01-02）。
 *
 * 只做高置信两类规则（trim / dedupe-suffix，规则在 ports/03/heading-normalize.ts 定义），
 * 改名前先用 active 的 rewriteLinksToHeading 修全库入链；再按行号 + 内容双白名单改标题，
 * 预览期间笔记被改动过的行跳过并在结束时提示，避免改错行。
 */
import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { applyModalLanguage } from "../../core/ui/modal-language.ts";
import { ConfirmModal } from "./ports/03/confirm-modal.ts";
import {
  headingLineMatches,
  NORMALIZE_RULES,
  replaceHeadingTextInLine,
  suggestNormalization,
  type NormalizeRuleId,
} from "./ports/03/heading-normalize.ts";
import { rewriteLinksToHeading } from "./ports/03/link-health-scan.ts";

export interface HeadingNormalizeItem {
  line: number;
  level: number;
  oldHeading: string;
  newHeading: string;
  rule: NormalizeRuleId;
  chosen: boolean;
}

/** 收集当前笔记里所有“不规范”标题的建议（默认全选，弹窗里可逐条取消） */
export function collectNormalizeItems(
  app: App,
  file: TFile,
  enabled: Set<NormalizeRuleId>,
): HeadingNormalizeItem[] {
  const headings = app.metadataCache.getFileCache(file)?.headings ?? [];
  const items: HeadingNormalizeItem[] = [];
  for (const h of headings) {
    const s = suggestNormalization(h.heading, enabled);
    if (!s) continue;
    items.push({
      line: h.position.start.line,
      level: h.level,
      oldHeading: s.oldHeading,
      newHeading: s.newHeading,
      rule: s.rule,
      chosen: true,
    });
  }
  return items;
}

/**
 * 应用改名：先按 (old → new) 去重修全库入链（此时旧标题仍在，唯一性守卫才成立），
 * 再重读源文件按行号 + 内容白名单改标题行。返回实际改动与修链计数。
 */
export async function applyNormalization(
  app: App,
  file: TFile,
  items: HeadingNormalizeItem[],
  relink: boolean,
): Promise<{ renamed: number; relinked: number; files: number; skippedStale: number }> {
  const picks = items.filter((i) => i.chosen && i.newHeading !== i.oldHeading);
  if (picks.length === 0) return { renamed: 0, relinked: 0, files: 0, skippedStale: 0 };

  let relinked = 0;
  const touchedFiles = new Set<string>();
  if (relink) {
    const pairs = new Map<string, string>();
    for (const p of picks) {
      if (p.oldHeading && p.newHeading && p.oldHeading !== p.newHeading) {
        pairs.set(p.oldHeading, p.newHeading);
      }
    }
    for (const [oldTitle, newTitle] of pairs) {
      try {
        const res = await rewriteLinksToHeading(app, file.path, oldTitle, newTitle);
        relinked += res.count;
        if (res.files > 0) touchedFiles.add(file.path);
      } catch (e) {
        console.error("[heading-normalize] 修复入链失败:", e);
      }
    }
  }

  // 修链可能改过本文件里的 [[#旧标题]]，必须重读后再按行号改标题
  const content = await app.vault.cachedRead(file);
  const lines = content.split("\n");
  let renamed = 0;
  let skippedStale = 0;
  for (const p of picks) {
    if (p.line < 0 || p.line >= lines.length) {
      skippedStale++;
      continue;
    }
    if (!headingLineMatches(lines[p.line], p.oldHeading)) {
      skippedStale++;
      continue;
    }
    const next = replaceHeadingTextInLine(lines[p.line], p.newHeading);
    if (next === null || next === lines[p.line]) continue;
    lines[p.line] = next;
    renamed++;
  }
  if (renamed > 0) {
    await app.vault.modify(file, lines.join("\n"));
  }
  return { renamed, relinked, files: touchedFiles.size, skippedStale };
}

export class HeadingNormalizeModal extends Modal {
  private relink = true;
  private ctaButton: HTMLButtonElement | null = null;

  constructor(
    app: App,
    private file: TFile,
    private items: HeadingNormalizeItem[],
  ) {
    super(app);
  }

  onOpen(): void {
    applyModalLanguage(this, { size: "md" });
    const { contentEl } = this;
    this.modalEl.addClass("hd-modal-root");
    contentEl.empty();
    contentEl.createEl("h3", { text: "标题规范化" });
    contentEl.createEl("p", {
      text: `${this.file.basename} · 发现 ${this.items.length} 条可规范化的标题（只改多余空白与副本后缀）`,
    });

    if (this.items.length === 0) {
      contentEl.createEl("p", { text: "没有发现需要规范化的标题。" });
      new Setting(contentEl).addButton((b) => b.setButtonText("关闭").onClick(() => this.close()));
      return;
    }

    const tools = new Setting(contentEl).setName("选择要改名的标题");
    tools.addButton((b) =>
      b.setButtonText("全选").onClick(() => {
        for (const it of this.items) it.chosen = true;
        this.rerender();
      }),
    );
    tools.addButton((b) =>
      b.setButtonText("全不选").onClick(() => {
        for (const it of this.items) it.chosen = false;
        this.rerender();
      }),
    );

    const list = contentEl.createDiv({ cls: "heading-normalize-list" });
    for (const item of this.items) {
      const ruleLabel = NORMALIZE_RULES.find((r) => r.id === item.rule)?.label ?? item.rule;
      new Setting(list)
        .setName(`${item.oldHeading} → ${item.newHeading}`)
        .setDesc(`H${item.level} · 第 ${item.line + 1} 行 · ${ruleLabel}`)
        .addToggle((t) =>
          t.setValue(item.chosen).onChange((v) => {
            item.chosen = v;
            this.updateCta();
          }),
        );
    }

    new Setting(contentEl)
      .setName("同时修复指向这些标题的链接")
      .setDesc("把全库中 [[笔记#旧标题]] 的锚点一并改成新标题（含本笔记内的 [[#标题]]）。")
      .addToggle((t) => t.setValue(this.relink).onChange((v) => (this.relink = v)));

    const footer = new Setting(contentEl);
    footer.addButton((b) => b.setButtonText("关闭").onClick(() => this.close()));
    footer.addButton((b) => {
      b.setButtonText(this.ctaLabel()).setCta().onClick(() => this.requestApply());
      this.ctaButton = b.buttonEl;
    });
    this.updateCta();
  }

  /** 全选 / 全不选后只重建列表：直接重开内容区会重置 relink 开关，这里保留状态 */
  private rerender(): void {
    const scroll = this.contentEl.scrollTop;
    this.contentEl.empty();
    this.renderListAndFooter();
    this.contentEl.scrollTop = scroll;
  }

  private renderListAndFooter(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "标题规范化" });
    contentEl.createEl("p", {
      text: `${this.file.basename} · 发现 ${this.items.length} 条可规范化的标题（只改多余空白与副本后缀）`,
    });
    const tools = new Setting(contentEl).setName("选择要改名的标题");
    tools.addButton((b) =>
      b.setButtonText("全选").onClick(() => {
        for (const it of this.items) it.chosen = true;
        this.rerender();
      }),
    );
    tools.addButton((b) =>
      b.setButtonText("全不选").onClick(() => {
        for (const it of this.items) it.chosen = false;
        this.rerender();
      }),
    );
    const list = contentEl.createDiv({ cls: "heading-normalize-list" });
    for (const item of this.items) {
      const ruleLabel = NORMALIZE_RULES.find((r) => r.id === item.rule)?.label ?? item.rule;
      new Setting(list)
        .setName(`${item.oldHeading} → ${item.newHeading}`)
        .setDesc(`H${item.level} · 第 ${item.line + 1} 行 · ${ruleLabel}`)
        .addToggle((t) =>
          t.setValue(item.chosen).onChange((v) => {
            item.chosen = v;
            this.updateCta();
          }),
        );
    }
    new Setting(contentEl)
      .setName("同时修复指向这些标题的链接")
      .setDesc("把全库中 [[笔记#旧标题]] 的锚点一并改成新标题（含本笔记内的 [[#标题]]）。")
      .addToggle((t) => t.setValue(this.relink).onChange((v) => (this.relink = v)));
    const footer = new Setting(contentEl);
    footer.addButton((b) => b.setButtonText("关闭").onClick(() => this.close()));
    footer.addButton((b) => {
      b.setButtonText(this.ctaLabel()).setCta().onClick(() => this.requestApply());
      this.ctaButton = b.buttonEl;
    });
    this.updateCta();
  }

  private chosenCount(): number {
    return this.items.filter((i) => i.chosen).length;
  }

  private ctaLabel(): string {
    return `应用改名（${this.chosenCount()} 条）`;
  }

  private updateCta(): void {
    if (!this.ctaButton) return;
    this.ctaButton.textContent = this.ctaLabel();
    this.ctaButton.disabled = this.chosenCount() === 0;
  }

  private requestApply(): void {
    const n = this.chosenCount();
    if (n === 0) {
      new Notice("没有勾选任何要改名的标题。");
      return;
    }
    new ConfirmModal(
      this.app,
      "应用标题规范化",
      `将修改《${this.file.basename}》的 ${n} 个标题。` +
        (this.relink
          ? "\n并同时修复全库中指向这些旧标题的链接。"
          : "\n（未勾选修链，改名后相关链接可能失效）"),
      `改名 ${n} 条`,
      false,
      () => void this.doApply(),
    ).open();
  }

  private async doApply(): Promise<void> {
    try {
      const { renamed, relinked, files, skippedStale } = await applyNormalization(
        this.app,
        this.file,
        this.items,
        this.relink,
      );
      if (skippedStale > 0) {
        new Notice(`有 ${skippedStale} 处标题在预览期间被改动过，已跳过未改；请重新打开弹窗再试。`, 8000);
      }
      new Notice(
        `已改 ${renamed} 个标题` +
          (relinked > 0 ? `，修复 ${relinked} 处链接（涉及 ${files} 篇笔记）。` : "。"),
      );
    } catch (e) {
      console.error("[heading-normalize] 应用失败:", e);
      new Notice("标题规范化失败，详情见控制台。");
    }
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
