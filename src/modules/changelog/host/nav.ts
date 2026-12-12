// 域：跨视图导航（打开别的视图 / 在书架里定位 / 联动刷新阅读画像）。
//
// 出处：旧主类 `activateView`、`focusBookshelfNote`、`readingProfileRefresh`。
// 三个方法的共同点：**装的是"视图之间的联络"**，不是数据也不是设置 ——
// 所以单独一个文件，不跟设置域、片段域混在一起。
//
// 两条纪律：
//   · 视图 id 只用字面量常量（`shared.ts`），不从视图文件引常量（避免把整份视图闭包拖进装配点、成环）；
//   · 判断"那个视图支不支持某能力"用**方法探测**，不用 `instanceof`（跨模块的类型耦合会让加载顺序影响行为）。

import type { ModuleContext } from "../../../core/modules/contract.ts";
import type { ChangelogAppPort } from "../public.ts";
import { BOOKSHELF_VIEW_TYPE, READING_PROFILE_VIEW_TYPE } from "./shared.ts";
import type { LegacyChangelogHost } from "./types.ts";

export interface NavDeps {
  ctx: ModuleContext;
  app: ChangelogAppPort;
}

export type NavApi = Pick<
  LegacyChangelogHost,
  "activateView" | "focusBookshelfNote" | "readingProfileRefresh"
>;

export function createNavApi({ ctx, app }: NavDeps): NavApi {
  return {
    /**
     * 旧名字 activateView：任务中心的"去看书架"等按钮用它。
     * 未注册的视图 `navigate.openView` 只记日志、不报错 —— 与旧插件"没装那个视图就静默"的手感一致。
     * **必须返回 Promise**：阅读日历写 `void this.plugin.activateView(X).catch(() => {})`。
     */
    activateView: async (viewId: string): Promise<void> => {
      await ctx.navigate.openView(viewId);
    },

    /**
     * 书架定位：照旧实现走 —— 先找已打开的书架，没有就拉起书架，再 `locateNote(path)`；
     * 只有"连书架视图都拿不到"这种不该发生的兜底，才退成打开笔记。
     * 注意旧实现 `activateView` 之后不等 onOpen 画完，这里照抄：等也等不到（openView 只保证 leaf 建好）。
     */
    focusBookshelfNote: async (path: string): Promise<void> => {
      const pick = (): { locateNote?: (p: string) => void } | null => {
        const [leaf] = app.workspace.getLeavesOfType(BOOKSHELF_VIEW_TYPE);
        return (leaf?.view as { locateNote?: (p: string) => void } | undefined) ?? null;
      };
      let view = pick();
      if (!view?.locateNote) {
        await ctx.navigate.openView(BOOKSHELF_VIEW_TYPE);
        view = pick();
      }
      if (view?.locateNote) {
        view.locateNote(path);
        return;
      }
      await app.workspace.openLinkText(path, "", false);
    },

    /** 书架改阅读状态后联动刷新阅读画像：找不到该视图就是没打开，静默（旧行为一致） */
    readingProfileRefresh: (): void => {
      for (const leaf of app.workspace.getLeavesOfType(READING_PROFILE_VIEW_TYPE)) {
        const view = leaf.view as { refresh?: () => void } | null;
        view?.refresh?.();
      }
    },
  };
}
