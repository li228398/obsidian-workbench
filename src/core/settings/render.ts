// 设置界面渲染（M0-3）
// 只做「把注册表画出来」：左侧分区导航 + 右侧分区内容，控件全部走 Obsidian 的 Setting。
// 样式只在 styles 里用 data-* 变体，不在这里写内联样式。

import { Setting, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { SettingItem } from "./types.ts";
import type { SettingsRegistry } from "./registry.ts";
import type { SettingsStore } from "./store.ts";

export interface RenderDeps {
  readonly app: App;
  readonly registry: SettingsRegistry;
  readonly store: SettingsStore;
  /** 值变化后回调，让模块自己决定要不要局部刷新 */
  readonly onChanged?: (moduleId: string, key: string, value: unknown) => void;
}

/** 画出整页设置。重复调用会先清空容器，便于"从别的页签切回来时重画"。 */
export function renderSettings(containerEl: HTMLElement, deps: RenderDeps): void {
  containerEl.empty();
  const sections = deps.registry.list();
  if (!sections.length) {
    containerEl.createDiv({ cls: "wb-settings-empty", text: "还没有任何设置区注册。" });
    return;
  }

  const root = containerEl.createDiv({ cls: "wb-settings" });
  const nav = root.createDiv({ cls: "wb-settings-nav" });
  const body = root.createDiv({ cls: "wb-settings-body" });

  const MODULE_ICONS: Record<string, string> = { "01": "book-open", "02": "sparkles", "03": "list-tree" };
  const search = nav.createEl("input", {
    cls: "wb-settings-search",
    attr: { type: "search", placeholder: "搜索设置…", "aria-label": "搜索全部设置项" },
  });
  const navList = nav.createDiv({ cls: "wb-settings-nav-list" });

  const buttons = new Map<string, HTMLElement>();
  let activeId = sections[0]!.id;
  const show = (moduleId: string): void => {
    activeId = moduleId;
    body.empty();
    for (const [id, btn] of buttons) {
      btn.toggleClass("is-active", id === moduleId);
      btn.setAttribute("aria-current", id === moduleId ? "page" : "false");
    }
    const section = sections.find((s) => s.id === moduleId);
    if (!section) return;
    renderSection(body, section, deps);
  };
  const runSearch = (): void => {
    const q = search.value.trim().toLowerCase();
    if (!q) {
      show(activeId);
      return;
    }
    body.empty();
    for (const btn of buttons.values()) btn.removeClass("is-active");
    const hits: Array<{ section: SettingsSectionLike; item: SettingItem }> = [];
    for (const section of sections) {
      for (const item of section.items) {
        const hay = `${section.title} ${item.group ?? ""} ${item.label} ${item.desc ?? ""} ${item.key}`.toLowerCase();
        if (hay.includes(q)) hits.push({ section, item });
      }
    }
    const head = body.createDiv({ cls: "wb-settings-head" });
    const titles = head.createDiv({ cls: "wb-settings-head-text" });
    titles.createEl("h3", { text: "搜索结果" });
    titles.createEl("p", { cls: "wb-settings-desc", text: q ? `匹配「${search.value.trim()}」的 ${hits.length} 项设置` : "" });
    if (!hits.length) {
      body.createDiv({ cls: "wb-settings-empty", text: "没有找到匹配的设置项，换个关键词试试。" });
      return;
    }
    let lastSection = "";
    for (const { section, item } of hits) {
      if (section.id !== lastSection) {
        lastSection = section.id;
        const cap = body.createDiv({ cls: "wb-settings-group" });
        cap.setText(section.title);
        const ico = cap.createSpan({ cls: "wb-settings-group-ico" });
        setIcon(ico, MODULE_ICONS[section.id] ?? "settings");
      }
      renderItem(body, section.id, item, deps);
    }
  };
  search.addEventListener("input", runSearch);

  for (const section of sections) {
    const btn = navList.createEl("button", {
      cls: "wb-settings-nav-item",
      attr: { type: "button", "data-wb-module": section.id },
    });
    const ico = btn.createSpan({ cls: "wb-settings-nav-ico" });
    setIcon(ico, MODULE_ICONS[section.id] ?? "settings");
    btn.createSpan({ cls: "wb-settings-nav-label", text: section.title });
    btn.createSpan({ cls: "wb-settings-nav-count", text: String(section.items.length) });
    btn.addEventListener("click", () => {
      search.value = "";
      show(section.id);
    });
    buttons.set(section.id, btn);
  }

  show(sections[0]!.id);
}

function renderSection(containerEl: HTMLElement, section: SettingsSectionLike, deps: RenderDeps): void {
  const head = containerEl.createDiv({ cls: "wb-settings-head" });
  const titles = head.createDiv({ cls: "wb-settings-head-text" });
  titles.createEl("h3", { text: section.title });
  if (section.desc) titles.createEl("p", { cls: "wb-settings-desc", text: section.desc });
  // 2026-12-18：每区补「恢复默认」——只重置本区声明过的设置项，纯动作按钮不动
  if (section.items.some((it) => it.kind !== "button")) {
    const reset = head.createEl("button", {
      cls: "wb-settings-reset",
      attr: { type: "button", "aria-label": `把「${section.title}」的全部设置恢复为默认值` },
    });
    setIcon(reset, "rotate-ccw");
    reset.createSpan({ text: "恢复默认" });
    reset.addEventListener("click", () => {
      void (async () => {
        const changed = await deps.store.resetModule(section.id);
        for (const it of changed) deps.onChanged?.(section.id, it.key, it.value);
        renderSection(containerEl, section, deps);
        const btn = containerEl.querySelector<HTMLButtonElement>(".wb-settings-reset");
        btn?.focus();
      })();
    });
  }

  let currentGroup: string | undefined;
  for (const item of section.items) {
    if (item.group && item.group !== currentGroup) {
      currentGroup = item.group;
      containerEl.createDiv({ cls: "wb-settings-group", text: item.group });
    }
    renderItem(containerEl, section.id, item, deps);
  }
}

type SettingsSectionLike = {
  readonly id: string;
  readonly title: string;
  readonly desc?: string;
  readonly items: readonly SettingItem[];
};

function renderItem(row: HTMLElement, moduleId: string, item: SettingItem, deps: RenderDeps): void {
  const setting = new Setting(row)
    .setName(item.label)
    .setDesc(item.desc ?? "")
    .setClass("wb-setting")
    .setClass(`wb-setting--${item.kind}`);

  const commit = async (value: unknown): Promise<void> => {
    await deps.store.set(moduleId, item.key, value);
    deps.onChanged?.(moduleId, item.key, value);
  };

  switch (item.kind) {
    case "toggle":
      setting.addToggle((t) =>
        t.setValue(deps.store.get<boolean>(moduleId, item.key)).onChange((v) => void commit(v)),
      );
      break;
    case "text":
      setting.addText((t) =>
        t
          .setPlaceholder(item.placeholder ?? "")
          .setValue(deps.store.get<string>(moduleId, item.key))
          .onChange((v) => void commit(v)),
      );
      break;
    case "textarea":
      setting.addTextArea((t) =>
        t
          .setPlaceholder(item.placeholder ?? "")
          .setValue(deps.store.get<string>(moduleId, item.key))
          .onChange((v) => void commit(v)),
      );
      break;
    case "number":
      setting.addText((t) => {
        t.inputEl.type = "number";
        if (item.min !== undefined) t.inputEl.min = String(item.min);
        if (item.max !== undefined) t.inputEl.max = String(item.max);
        if (item.step !== undefined) t.inputEl.step = String(item.step);
        return t.setValue(String(deps.store.get<number>(moduleId, item.key))).onChange((v) => {
          const num = Number(v);
          if (Number.isFinite(num)) void commit(num);
        });
      });
      break;
    case "slider":
      setting.addSlider((s) =>
        s
          .setLimits(item.min, item.max, item.step)
          .setValue(deps.store.get<number>(moduleId, item.key))
          .setDynamicTooltip()
          .onChange((v) => void commit(v)),
      );
      break;
    case "dropdown":
      setting.addDropdown((d) => {
        for (const opt of item.options) d.addOption(opt.value, opt.label);
        return d.setValue(deps.store.get<string>(moduleId, item.key)).onChange((v) => void commit(v));
      });
      break;
    case "color":
      setting.addColorPicker((c) =>
        c.setValue(deps.store.get<string>(moduleId, item.key)).onChange((v) => void commit(v)),
      );
      break;
    case "button":
      setting.addButton((b) => {
        b.setButtonText(item.buttonText);
        if (item.warning) b.setWarning();
        b.onClick(() => void item.action());
        return b;
      });
      break;
  }
}
