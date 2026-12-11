// 知识花园模块 · 模块壳（M1-1）
// 只登记 + 订阅，不挂 React。React 根只在 M1-2 装视图时创建，别在 onload 里提前建。

import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";

let disposers: Array<() => void> = [];

export function createKnowledgeModule(): WorkbenchModule {
  return {
    id: "knowledge",
    label: MODULE_LABEL.knowledge,
    order: MODULE_ORDER.knowledge,
    onload(ctx: ModuleContext): void {
      disposers = [];
      disposers.push(ctx.events.on("highlight-changed", () => {}));
      ctx.log("模块壳就位（React 视图留 M1-2）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
