// 仓库变动模块 · 模块壳（M1-1 / M3 起逐个接 01 的搬迁件）
// 业务代码逐字节复制进 ports/01/，这里只做三件事：造假插件、注册视图、记账。
// "假插件"本身抽在 host.ts —— 它会长（每搬一个视图就可能多两三个字段），别把模块壳撑成杂物间。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { UnderlineView } from "./ports/01/views/underline-view.ts";
import { SyncRefsView } from "./ports/01/views/sync-refs-view.ts";
import { ChannelView } from "./ports/01/views/channel-view.ts";
import { TaskCenterView } from "./ports/01/views/task-center-view.ts";
import { ReadingCalendarView } from "./ports/01/views/reading-calendar-view.ts";
import { ReadingProfileView } from "./ports/01/views/reading-profile-view.ts";
import { HomeView } from "./ports/01/views/home/home-view.ts";
import { BookshelfView } from "./ports/01/views/bookshelf-view.ts";
import { createLegacyChangelogHost } from "./host.ts";
import type { ChangelogServices } from "./public.ts";

let disposers: Array<() => void> = [];

export function createChangelogModule(services: ChangelogServices): WorkbenchModule {
  return {
    id: "changelog",
    label: MODULE_LABEL.changelog,
    order: MODULE_ORDER.changelog,
    onload(ctx: ModuleContext): void {
      disposers = [];

      // 01 搬迁件的宿主：`app` 是装配根造的白名单门面，`settings`/`saveSettings` 映射到内核的桶
      const host = createLegacyChangelogHost(ctx, services.appPort);

      // 只订阅自己关心的：文件变动。M1-2 起由这里驱动最近事件列表刷新
      disposers.push(ctx.events.on("file-changed", () => {}));

      // M3-1：文档标记。01 里最干净的一个视图 —— 全文没有一处 `plugin.` 解引用，全靠 `this.app`。
      ctx.views.register(
        "vault-changelog-underlines",
        (leaf) => new UnderlineView(leaf as WorkspaceLeaf, host as never),
        "文档标记",
      );

      // M3-2：同步块管理。要 `plugin.app`（vault 读面 + 失链快照写）、`settings.headCollapsed`、
      // 以及块引用 runtime（由搬迁件自己挂在宿主上）。
      ctx.views.register(
        "vault-changelog-sync-refs",
        (leaf) => new SyncRefsView(leaf as WorkspaceLeaf, host as never),
        "同步块管理",
      );

      // M3-3：频道。要 7 个结构化字段（频道目录、静音表、访问/窥视计数、上次频道、标签根）
      // 与 `saveSettings`；这些字段暂落状态桶（设置控件装不下结构化对象，见 host.ts 的说明）。
      ctx.views.register(
        "vault-changelog-channel",
        (leaf) => new ChannelView(leaf as WorkspaceLeaf, host as never),
        "频道",
      );

      // M3-4：任务中心（全局中枢）。要 13 个设置字段 + `saveSettings` + `activateView`（映射 navigate.openView）。
      // 跨插件的 `plugin.blocks` / `getCrossStats` / `openCrossView` 旧代码都用 `?.` 与 typeof 判过，
      // 这里**故意不提供**：没有就按"未装 02/高亮块"处理，而不是假装有数据。
      ctx.views.register(
        "vault-changelog-task-center",
        (leaf) => new TaskCenterView(leaf as WorkspaceLeaf, host as never),
        "全局中枢",
      );

      // M3-5：阅读日历。要 `app`（getLeaf().openFile 打开笔记）、`activateView`（跳书架，返回 Promise）、
      // `focusBookshelfNote`（书架的定位能力，书架未搬 → 降级为直接打开笔记，见 host.ts）。
      // 顺带把 01 的共享组件件 `ui/components.ts`（92.8KB）搬进来 —— 后面的阅读画像/首页/书架都吃它，只落一次。
      ctx.views.register(
        "vault-changelog-reading-calendar",
        (leaf) => new ReadingCalendarView(leaf as WorkspaceLeaf, host as never),
        "阅读日历",
      );

      // M3-6：阅读画像。9 个统计模块卡，按钮几乎全是"去书架"（activateView + focusBookshelfNote），
      // 两样都在宿主机上；书架未搬时跳转只记日志、定位降级为打开笔记（见 host.ts）。
      ctx.views.register(
        "vault-changelog-reading-profile",
        (leaf) => new ReadingProfileView(leaf as WorkspaceLeaf, host as never),
        "阅读画像",
      );

      // M3-6：首页（开机落点）。读 `settings.capture`（ensureCaptureSettings）与 `activateView`；
      // 它本身是个目录页 —— 卡片指向的其它视图没搬时不会假跳（activateView 未注册只记日志）。
      ctx.views.register(
        "vault-changelog-home",
        (leaf) => new HomeView(leaf as WorkspaceLeaf, host as never),
        "首页",
      );

      // M3-7：书架（仓库书架）。01 里最大的一件（143.5KB / 闭包 48 文件）。
      // 它要 `plugin.store`（真 ChangelogStore 实例，onOpen 第一句就 subscribe）、
      // `readingProfileRefresh`（改状态后联动刷新阅读画像）、`changeSource`（**故意不给**：
      // 那是 git/快照后端，未搬；书架里所有取数点都写了 `src?.getAllEntries`，没后端就只显示无版本数据）。
      ctx.views.register(
        "vault-changelog-bookshelf",
        (leaf) => new BookshelfView(leaf as WorkspaceLeaf, host as never),
        "仓库书架",
      );

      ctx.log(
        "模块壳就位 · 01 搬迁件 8/22（文档标记、同步块管理、频道、全局中枢、阅读日历、阅读画像、首页、书架）",
      );    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
