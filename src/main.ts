// 插件入口（M1-1）
// 这一层是"接线"：读盘 → 建注册表/仓库 → 装三个模块壳 → 挂设置页与命令。
// 不放业务逻辑；逻辑在 core/* 与 modules/*，这样 core 能单测、main 只负责连起来。

import { Notice, Plugin } from "obsidian";
import type { App } from "obsidian";

import { SettingsRegistry } from "./core/settings/registry.ts";
import { SettingsStore, normalize } from "./core/settings/store.ts";
import { ModuleHost } from "./core/modules/host.ts";
import { MODULE_IDS } from "./core/modules/contract.ts";
import { createChangelogModule } from "./modules/changelog/index.ts";
import { createOutlineModule } from "./modules/outline/index.ts";
import { createKnowledgeModule } from "./modules/knowledge/index.ts";
import { WorkbenchSettingTab } from "./settings-tab.ts";

export default class WorkbenchPlugin extends Plugin {
  private registry!: SettingsRegistry;
  private store!: SettingsStore;
  private host!: ModuleHost;
  private loadMs: Array<{ id: string; ms: number }> = [];

  async onload(): Promise<void> {
    this.registry = new SettingsRegistry();
    this.host = new ModuleHost({
      settings: {
        get: (moduleId, key) => this.store.get(moduleId, key),
        module: (moduleId) => this.store.module(moduleId),
      },
      log: (message) => console.log(`[workbench] ${message}`),
    });

    this.host.register(createChangelogModule());
    this.host.register(createOutlineModule());
    this.host.register(createKnowledgeModule());

    // 主动发现漏注册：三个模块必须齐，缺一个说明接线断了
    const missing = MODULE_IDS.filter((id) => !this.host.registeredIds().includes(id));
    if (missing.length) throw new Error(`模块未注册：${missing.join(", ")}`);

    const sections = this.host.sections();
    for (const section of sections) this.registry.register(section);

    this.store = new SettingsStore(await this.loadData(), this.registry.list(), async (data) => {
      await this.saveData(data);
    });

    this.loadMs = (await this.host.load()).map((r) => ({ id: r.id, ms: r.ms }));

    this.addSettingTab(new WorkbenchSettingTab(this.app, this, this.registry, this.store));

    this.addCommand({
      id: "workbench-self-check",
      name: "状态自检（模块 / 设置区 / 事件订阅）",
      callback: () => this.showSelfCheck(),
    });
  }

  async onunload(): Promise<void> {
    await this.host?.unload();
  }

  /** 自检：只报告事实，不修任何东西 */
  private showSelfCheck(): void {
    const mods = this.host
      .registeredIds()
      .map((id) => {
        const hit = this.loadMs.find((m) => m.id === id);
        return `${id}${hit ? ` ${hit.ms}ms` : " 未加载"}`;
      })
      .join(" · ");
    const data = this.store.snapshot();
    const settingKeys = Object.values(data.modules).reduce((sum, bag) => sum + Object.keys(bag).length, 0);
    const stateKeys = Object.values(data.state ?? {}).reduce((sum, bag) => sum + Object.keys(bag).length, 0);
    const lines = [
      `模块：${mods}`,
      `设置区：${this.registry.list().length} · 已落盘设置键：${settingKeys}`,
      `界面状态键：${stateKeys} · 视图：0（M1-2 才注册）`,
      `旧数据留档：${data._legacy ? "有" : "无"}`,
    ];
    new Notice(lines.join("\n"), 8000);
    console.log("[workbench] 自检\n" + lines.join("\n"));
  }
}

// Obsidian 会在卸载时调 onunload；这里显式导出类型便于测试环境引用
export type { App };
