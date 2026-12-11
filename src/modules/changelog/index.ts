// 仓库变动模块 · 模块壳（M1-1）
// 现在只做三件事：按契约登记、发一次"就绪"日志、卸载时清干净自己的订阅。
// 视图注册、命令、ribbon 一律留给 M1-2 —— 不留空视图，空壳会污染"新建视图"菜单。

import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";

let disposers: Array<() => void> = [];

export function createChangelogModule(): WorkbenchModule {
  return {
    id: "changelog",
    label: MODULE_LABEL.changelog,
    order: MODULE_ORDER.changelog,
    onload(ctx: ModuleContext): void {
      disposers = [];
      // 只订阅自己关心的：文件变动。M1-2 起由这里驱动最近事件列表刷新
      disposers.push(ctx.events.on("file-changed", () => {}));
      ctx.log("模块壳就位（视图与命令留 M1-2）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
