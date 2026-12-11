// 大纲与质量模块 · 模块壳（M1-1）
// 只登记 + 订阅，不做大纲解析。视图/命令留 M1-2。

import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";

let disposers: Array<() => void> = [];

export function createOutlineModule(): WorkbenchModule {
  return {
    id: "outline",
    label: MODULE_LABEL.outline,
    order: MODULE_ORDER.outline,
    onload(ctx: ModuleContext): void {
      disposers = [];
      // 大纲关心文件变动（需要重算大纲）与自己的大纲事件（去重/联动）
      disposers.push(ctx.events.on("file-changed", () => {}));
      disposers.push(ctx.events.on("outline-changed", () => {}));
      ctx.log("模块壳就位（视图与命令留 M1-2）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
