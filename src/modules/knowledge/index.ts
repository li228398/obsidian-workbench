// 知识花园模块 · 模块壳（M1-1 / M3-23 起接 02 的 React 搬迁件）
// 业务代码逐字节复制进 ports/02/，这里只做三件事：造假插件（host.ts）、注册视图、记账。
// React 根只在视图 onOpen 里创建（LighthouseSidebarViewWrapper.render），
// 别在 onload 里提前 createRoot —— 那是 02 原仓的纪律，照旧。

import type { WorkspaceLeaf } from "obsidian";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { createLegacyKnowledgeHost } from "./host.ts";
import type { KnowledgeServices } from "./public.ts";
import { LighthouseSidebarViewWrapper } from "./ports/02/views/LighthouseSidebarView/index.tsx";

let disposers: Array<() => void> = [];

export function createKnowledgeModule(services: KnowledgeServices): WorkbenchModule {
  return {
    id: "knowledge",
    label: MODULE_LABEL.knowledge,
    order: MODULE_ORDER.knowledge,
    async onload(ctx: ModuleContext): Promise<void> {
      disposers = [];

      // 02 搬迁件的宿主：`app` 是装配根造的白名单门面，`settings`/`blocks` 先只读（见 host.ts）
      const host = createLegacyKnowledgeHost(ctx, services);

      // 只订阅自己关心的。高亮块将来要响应文件变动重扫，本批先留空订阅占位。
      disposers.push(ctx.events.on("highlight-changed", () => {}));

      // M3-24：onload 阶段先把 blocks 载入（缓存优先，空则全量扫描），
      // 让灯塔检索这类只读视图一打开就有数据。缓存命中只读盘（快）；首开全量扫描会慢一次，
      // 但测试库体量小、可接受，大库的增量/后台扫描留后续批次。
      // 载入失败不拖垮整模块：记日志、视图仍以空态打开，比「模块都起不来」强。
      try {
        await host.loadBlocks();
      } catch (e) {
        ctx.log(`blocks 载入失败（视图以空态打开）：${e instanceof Error ? e.message : String(e)}`);
      }

      // M3-23：灯塔检索（02 第一个 React 视图，闭包 36 文件）。
      // 它只吃 `plugin.app`（传进 LighthouseModal，但模态内部没解引用）、`plugin.blocks`
      // 与 `plugin.sidebarView` / `plugin.openSidebar`（跳块联动）；跳块目标「高亮侧栏」未搬，
      // 所以 sidebarView 恒 null、openSidebar 只走 navigate.openView（未注册就记日志）。
      ctx.views.register(
        "lighthouse-sidebar-view",
        (leaf) => new LighthouseSidebarViewWrapper(leaf as WorkspaceLeaf, host as never),
        "灯塔检索",
      );

      ctx.log("模块壳就位 · 02 搬迁件 1/17（灯塔检索）");
    },
    onunload(): void {
      for (const off of disposers) off();
      disposers = [];
    },
  };
}
