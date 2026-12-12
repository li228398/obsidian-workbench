// 大纲与质量模块 · 模块壳（M1-2）
// M1-2 先接一个真视图（heading-word-count，老 id 不变），其余 11 个随模块搬迁再接。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { HeadingWordCountView } from "./heading-word-count-view.ts";
import { LinkHealthView } from "./ports/03/link-health-view.ts";

let disposers: Array<() => void> = [];

export function createOutlineModule(): WorkbenchModule {
  return {
    id: "outline",
    label: MODULE_LABEL.outline,
    order: MODULE_ORDER.outline,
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

      ctx.log("模块壳就位 · 已接视图 2（heading-word-count, link-health-view）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
