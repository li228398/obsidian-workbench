// 大纲与质量模块 · 模块壳（M1-2）
// M1-2 先接一个真视图（heading-word-count，老 id 不变），其余 11 个随模块搬迁再接。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { HeadingWordCountView } from "./heading-word-count-view.ts";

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

      ctx.log("模块壳就位 · 已接视图 1（heading-word-count）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
