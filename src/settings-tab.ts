// 设置页（M1-1）：把统一设置框架挂到 Obsidian 的 PluginSettingTab 上。
// 这里只做壳，渲染全部交给 core/settings/render.ts。
// 注意：不要用 TS 参数属性（构造器里写 private x），Node 的 strip-only 模式跑不了。

import { Notice, PluginSettingTab } from "obsidian";
import type { App, Plugin } from "obsidian";

import type { SettingsRegistry } from "./core/settings/registry.ts";
import type { SettingsStore } from "./core/settings/store.ts";
import type { ModuleHost } from "./core/modules/host.ts";
import { CORE_SECTION_ID } from "./core/modules/switches.ts";
import { renderSettings } from "./core/settings/render.ts";

export class WorkbenchSettingTab extends PluginSettingTab {
  private readonly registry: SettingsRegistry;
  private readonly store: SettingsStore;
  /** M3-88：设置页只负责画与落盘，落地动作（写镜像 / 重挂导出）交回模块 */
  private readonly modules: ModuleHost;

  constructor(app: App, plugin: Plugin, registry: SettingsRegistry, store: SettingsStore, modules: ModuleHost) {
    super(app, plugin);
    this.registry = registry;
    this.store = store;
    this.modules = modules;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("wb-settings-host");
    renderSettings(containerEl, {
      app: this.app,
      registry: this.registry,
      store: this.store,
      onChanged: (moduleId, key, value) => {
        // P2：模块开关不是某个模块自己的键，host 没有它的回调。这里如实说"要重载"，
        // 不放一个点了没反应的开关。
        if (moduleId === CORE_SECTION_ID) {
          new Notice("模块开关已保存：重载工作台插件后生效（关掉的模块收起视图、命令与设置区，数据不删）", 6000);
          return;
        }
        void this.modules.notifySettingsChanged(moduleId, key, value);
      },
    });
  }
}
