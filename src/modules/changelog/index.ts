// 仓库变动模块 · 模块壳（M1-1 / M3-1 起接 01 的搬迁件）
// M1-1 只登记契约与日志；M3-1 起逐个接 01 的 22 个视图（业务代码逐字节复制，只换宿主）。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { UnderlineView } from "./ports/01/views/underline-view.ts";
import { SyncRefsView } from "./ports/01/views/sync-refs-view.ts";
import type { ChangelogServices } from "./public.ts";

let disposers: Array<() => void> = [];

/** 头部卡收起态：01 的视图都读 `settings.headCollapsed[<短名>]` 这一张表 */
const STATE_HEAD_COLLAPSED = "changelog.head-collapsed";

export function createChangelogModule(services: ChangelogServices): WorkbenchModule {
  return {
    id: "changelog",
    label: MODULE_LABEL.changelog,
    order: MODULE_ORDER.changelog,
    onload(ctx: ModuleContext): void {
      disposers = [];

      /**
       * 01 搬迁件的"假插件"：形状与旧 `VaultChangelog` 对齐（`app` / `settings` / `saveSettings`），
       * 但成员全部来自新内核 —— App 只从装配根的门面来，设置只走 ctx.settings。
       *
       * `__blockRefRuntime` 由搬迁件自己挂上来（`getBlockRefRuntime` 会写这个字段），所以这里不预置。
       */
      const host = {
        app: services.appPort,
        settings: {
          // 收起态：state 桶读一次快照，之后由 saveSettings 整表写回（搬迁件是"换对象"而不是"改字段"）
          headCollapsed: ctx.settings.state.get<Record<string, boolean>>(STATE_HEAD_COLLAPSED, {}),
          // 块引用内联渲染开关：旧设置项 completion.blockRefRender，默认开（与旧默认一致）
          completion: { blockRefRender: true },
        },
        saveSettings: () => {
          void ctx.settings.state.set(STATE_HEAD_COLLAPSED, host.settings.headCollapsed);
        },
      };

      // 只订阅自己关心的：文件变动。M1-2 起由这里驱动最近事件列表刷新
      disposers.push(ctx.events.on("file-changed", () => {}));

      // 搬迁件（M3-1）：文档标记。01 里最干净的一个视图 —— 整个文件没有一处 `plugin.` 引用，
      // 全靠 `this.app`，所以直接给它宿主外壳即可。
      ctx.views.register(
        "vault-changelog-underlines",
        (leaf) => new UnderlineView(leaf as WorkspaceLeaf, host as never),
        "文档标记",
      );

      // 搬迁件（M3-2）：同步块管理。需要 `plugin.app`（vault 读面 + 写快照）、`plugin.settings.headCollapsed`、
      // 以及块引用 runtime（挂在宿主对象上），三者都由上面的 host 提供。
      ctx.views.register(
        "vault-changelog-sync-refs",
        (leaf) => new SyncRefsView(leaf as WorkspaceLeaf, host as never),
        "同步块管理",
      );

      ctx.log("模块壳就位 · 01 搬迁件 2/22（文档标记、同步块管理）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
