// 视图基座（M1-2）
// 所有工作台视图都继承它，统一三件事：挂 contentEl、统一的头部/空态、统一的忙碌态。
// 样式只在 src/styles/views.css 里用 data-* 变体写，视图里不许写内联样式。

import { ItemView } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";

export abstract class WorkbenchView extends ItemView {
  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("wb-view");
    this.contentEl.setAttr("data-wb-view", this.getViewType());
    await this.renderView();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  /** 子类只实现这个：自己往 body() 里画东西 */
  protected abstract renderView(): Promise<void> | void;

  /** 头部：标题 + 一行副信息，右侧可挂操作按钮 */
  protected head(title: string, sub?: string): { root: HTMLElement; actions: HTMLElement } {
    const root = this.contentEl.createDiv({ cls: "wb-view__head" });
    const left = root.createDiv({ cls: "wb-view__head-main" });
    left.createEl("h3", { cls: "wb-view__title", text: title });
    if (sub) left.createDiv({ cls: "wb-view__sub", text: sub });
    const actions = root.createDiv({ cls: "wb-view__actions" });
    return { root, actions };
  }

  protected body(): HTMLElement {
    return this.contentEl.createDiv({ cls: "wb-view__body" });
  }

  protected empty(text: string): HTMLElement {
    const box = this.contentEl.createDiv({ cls: "wb-view__empty" });
    box.setAttr("data-wb-state", "empty");
    box.createDiv({ cls: "wb-view__empty-text", text });
    return box;
  }

  /** 一组数字格子（异质条目才用卡片，这里是同质指标，用裸条带） */
  protected stats(items: ReadonlyArray<{ label: string; value: string; hint?: string }>): HTMLElement {
    const strip = this.contentEl.createDiv({ cls: "wb-stats" });
    for (const item of items) {
      const cell = strip.createDiv({ cls: "wb-stats__cell" });
      cell.createDiv({ cls: "wb-stats__value", text: item.value });
      cell.createDiv({ cls: "wb-stats__label", text: item.label });
      if (item.hint) cell.createDiv({ cls: "wb-stats__hint", text: item.hint });
    }
    return strip;
  }

  /** 忙碌态：只切 data 变体，不造新类名 */
  protected busy(on: boolean): void {
    this.contentEl.setAttr("data-wb-busy", on ? "true" : "false");
  }
}
