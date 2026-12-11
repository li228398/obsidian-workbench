// 设置页（M1-1）：把统一设置框架挂到 Obsidian 的 PluginSettingTab 上。
// 这里只做壳，渲染全部交给 core/settings/render.ts。
// 注意：不要用 TS 参数属性（构造器里写 private x），Node 的 strip-only 模式跑不了。

import { PluginSettingTab } from "obsidian";
import type { App, Plugin } from "obsidian";

import type { SettingsRegistry } from "./core/settings/registry.ts";
import type { SettingsStore } from "./core/settings/store.ts";
import { renderSettings } from "./core/settings/render.ts";

export class WorkbenchSettingTab extends PluginSettingTab {
  private readonly registry: SettingsRegistry;
  private readonly store: SettingsStore;

  constructor(app: App, plugin: Plugin, registry: SettingsRegistry, store: SettingsStore) {
    super(app, plugin);
    this.registry = registry;
    this.store = store;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("wb-settings-host");
    renderSettings(containerEl, {
      app: this.app,
      registry: this.registry,
      store: this.store,
      onChanged: (moduleId, key, value) => console.log(`[workbench] 设置变更 ${moduleId}.${key} = ${String(value)}`),
    });
  }
}
