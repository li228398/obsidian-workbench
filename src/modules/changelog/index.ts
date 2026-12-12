// 仓库变动模块 · 模块壳（M1-1 / M3-1 起接 01 的搬迁件）
// M1-1 只登记契约与日志；M3-1 起逐个接 01 的 22 个视图（业务代码逐字节复制，只换宿主）。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { UnderlineView } from "./ports/01/views/underline-view.ts";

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

      // 搬迁件（M3-1）：文档标记。01 里最干净的一个视图 —— 整个文件没有一处 `plugin.` 引用，
      // 全靠 `this.app`，所以第二个参数给空对象即可（它在构造器里只是存起来，从未读过）。
      ctx.views.register(
        "vault-changelog-underlines",
        (leaf) => new UnderlineView(leaf as WorkspaceLeaf, {} as never),
        "文档标记",
      );

      ctx.log("模块壳就位 · 01 搬迁件 1/22（文档标记）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
