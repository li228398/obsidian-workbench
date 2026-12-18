import { fmtWordCount } from '../../core/util/word-count'
// 大纲字数（legacy id: heading-word-count）——M1-2 首批真视图
// 用真实库数据：读所有 md、按标题切段算字数、按级别汇总、列出最长的十个标题。
// 老 id 一个字没改：用户 workspace.json 里已有的标签页能直接打开它。

import type { WorkspaceLeaf } from "obsidian";
import { WorkbenchView } from "../../core/views/base.ts";
import type { EventBus } from "../../core/events/bus.ts";
import type { WordIndex } from "../../core/data/word-index.ts";
import { longestHeadings } from "../../core/data/headings.ts";

export interface WordCountViewDeps {
  readonly index: WordIndex;
  readonly events: EventBus;
}

export class HeadingWordCountView extends WorkbenchView {
  private readonly deps: WordCountViewDeps;
  private off: (() => void) | null = null;
  private rerenderTimer: number | null = null;

  constructor(leaf: WorkspaceLeaf, deps: WordCountViewDeps) {
    super(leaf);
    this.deps = deps;
  }

  getViewType(): string {
    return "heading-word-count";
  }

  getDisplayText(): string {
    return "大纲字数";
  }

  getIcon(): string {
    return "list-tree";
  }

  async onOpen(): Promise<void> {
    await super.onOpen();
    // 文件变动只失效对应文件，再防抖重画，避免每敲一个字就重排整张表
    this.off = this.deps.events.on("file-changed", (event) => {
      if (event.kind === "create" || event.kind === "modify" || event.kind === "delete") {
        this.deps.index.invalidate(event.path);
      }
      this.scheduleRender();
    });
  }

  async onClose(): Promise<void> {
    this.off?.();
    this.off = null;
    if (this.rerenderTimer !== null) window.clearTimeout(this.rerenderTimer);
    await super.onClose();
  }

  private scheduleRender(): void {
    if (this.rerenderTimer !== null) window.clearTimeout(this.rerenderTimer);
    this.rerenderTimer = window.setTimeout(() => {
      this.rerenderTimer = null;
      void this.renderView();
    }, 400);
  }

  protected async renderView(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("wb-view");
    this.contentEl.setAttr("data-wb-view", this.getViewType());

    this.head("大纲字数", "全库按标题切段统计 · 只读");
    this.busy(true);

    const snapshot = await this.deps.index.get();
    this.busy(false);

    const { summary, rows, builtAt, reads } = snapshot;
    if (!rows.length) {
      this.empty("这个库里还没有可统计的标题。");
      return;
    }

    this.stats([
      { label: "文档", value: String(summary.files) },
      { label: "标题", value: String(summary.headings) },
      { label: "正文字数", value: fmtWordCount(summary.words) },
      {
        label: "平均每标题",
        value: `${Math.round(summary.words / Math.max(1, summary.headings))} 字`,
        hint: reads ? `本次读盘 ${reads} 个文件` : "全部命中缓存",
      },
    ]);

    const body = this.body();
    body.createDiv({ cls: "wb-section__title", text: "按级别" });
    const table = body.createEl("table", { cls: "wb-table" });
    const thead = table.createEl("thead").createEl("tr");
    for (const label of ["级别", "标题数", "合计字数", "平均字数"]) thead.createEl("th", { text: label });
    const tbody = table.createEl("tbody");
    for (const row of summary.byLevel) {
      const tr = tbody.createEl("tr");
      tr.createEl("td", { text: `H${row.level}` });
      tr.createEl("td", { text: row.count.toLocaleString() });
      tr.createEl("td", { text: row.words.toLocaleString() });
      tr.createEl("td", { text: row.avg.toLocaleString() });
    }

    body.createDiv({ cls: "wb-section__title", text: "字数最多的十个标题" });
    const list = body.createEl("ol", { cls: "wb-list" });
    for (const row of longestHeadings(rows, 10)) {
      const li = list.createEl("li", { cls: "wb-list__item" });
      li.setAttr("data-wb-href", `${row.file}#L${row.line}`);
      li.createSpan({ cls: "wb-list__main", text: row.text });
      li.createSpan({ cls: "wb-list__meta", text: `${row.words} 字 · H${row.level} · ${row.file}` });
    }

    const foot = this.contentEl.createDiv({ cls: "wb-view__foot" });
    foot.setText(`统计时间 ${new Date(builtAt).toLocaleTimeString()} · 口径：中文按字、英文按词，标题行不计字数`);
  }
}
