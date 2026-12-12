// 大纲与质量模块 · 模块壳（M1-2）
// M1-2 先接一个真视图（heading-word-count，老 id 不变），其余 11 个随模块搬迁再接。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import type { SettingsSection } from "../../core/settings/types.ts";
import { HeadingWordCountView } from "./heading-word-count-view.ts";
import { LinkHealthView } from "./ports/03/link-health-view.ts";
import { AuthorSummaryView } from "./ports/03/author-summary-view.ts";
import { MeaninglessLinkView } from "./ports/03/meaningless-link-view.ts";
import { createLegacyBridge, outlineSettingsItems } from "./legacy-bridge.ts";

let disposers: Array<() => void> = [];

export function createOutlineModule(): WorkbenchModule {
  return {
    id: "outline",
    label: MODULE_LABEL.outline,
    order: MODULE_ORDER.outline,
    settingsSection(): SettingsSection {
      return {
        id: "outline",
        title: "大纲与质量",
        desc: "搬迁视图的偏好；键名与旧插件一一对应。",
        order: MODULE_ORDER.outline,
        items: outlineSettingsItems(),
      };
    },
    onload(ctx: ModuleContext): void {
      disposers = [];
      disposers.push(ctx.events.on("file-changed", () => {}));

      ctx.views.register(
        "heading-word-count",
        (leaf) => new HeadingWordCountView(leaf as WorkspaceLeaf, { index: ctx.data.wordIndex, events: ctx.events }),
        "大纲字数",
      );

      // 搬迁件（M2-1）：业务代码与旧插件逐字节一致，只换宿主。
      // 第二个参数旧签名里是 plugin，实测这个视图一次都没读它，先给空对象占位；
      // 哪天有搬迁件真要用 plugin，必须在内核里开显式的桥，不许让它直接摸插件实例。
      ctx.views.register(
        "link-health-view",
        (leaf) => new LinkHealthView(leaf as WorkspaceLeaf, {}),
        "标题链接健康度",
      );

      // 搬迁件（M2-2）：作者汇总会读写自己的排序/筛选，还会跳转到具体行，
      // 所以它拿的是显式桥（设置映射 + 跳转能力），不是插件实例。
      const bridge = () =>
        createLegacyBridge({
          get: (key) => ctx.settings.get(key),
          set: (key, value) => ctx.settings.set(key, value),
          getState: (key, fallback) => ctx.settings.state.get(key, fallback),
          setState: (key, value) => ctx.settings.state.set(key, value),
          openAt: (path, line) => ctx.navigate.openAt(path, line),
        });

      ctx.views.register(
        "author-summary-view",
        (leaf) => new AuthorSummaryView(leaf as WorkspaceLeaf, bridge()),
        "作者汇总",
      );

      // 搬迁件（M2-3）：无意义链接体检。除设置外还问 plugin.manifest.id（备份目录按插件 id 分），
      // 桥里给的是新插件 id —— 备份会落到 `.obsidian/plugins/obsidian-workbench/`，
      // 与旧插件的历史备份不再同目录，这是合并的必然结果。
      ctx.views.register(
        "meaningless-link-view",
        (leaf) => new MeaninglessLinkView(leaf as WorkspaceLeaf, bridge()),
        "无意义链接体检",
      );

      ctx.log("模块壳就位 · 已接视图 4（heading-word-count, link-health-view, author-summary-view, meaningless-link-view）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
