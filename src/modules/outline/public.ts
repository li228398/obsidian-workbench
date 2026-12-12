// 大纲与质量模块 · 对外面（别的模块只许 import 这个文件；main 也从这里取服务工厂）
//
// 铁律：App 只在装配根手里。模块内部看不见 App，main 也只能从这里拿到"造好的服务"，
// 拿不到 App 本身 —— 这样搬迁件那句 `plugin.app.vault...` 才有唯一的收口处。

import type { App } from "obsidian";
import { HeadingIndex } from "./ports/03/heading-index.ts";
import { BookEntryIgnoreStore } from "./ports/03/book-entry-ignores.ts";
import type { LegacyVaultAdapter } from "./legacy-bridge.ts";
import { PLUGIN_ID } from "../../core/identity.ts";

export const OUTLINE_MODULE_ID = "outline" as const;

/** 别的模块可以问的事（M1-2 起实现） */
export interface OutlinePublicApi {
  /** 某文件的大纲是否已就绪；仓库变动列表点标题跳转前要问一句 */
  readonly hasOutline?: (path: string) => boolean;
}

/** 大纲模块需要的、由装配根造好再注入的服务 */
export interface OutlineServices {
  /** 标题索引：03 全部视图的共同底料（重复检测、短书籍、看板都从它取标题） */
  readonly headingIndex: HeadingIndex;
  /** 短书籍的忽略清单（落在插件目录里的旁路文件） */
  readonly bookEntryIgnores: BookEntryIgnoreStore;
  /** 只读的库外文件口子：短书籍要读 01 插件的 events.json 做"收录日期" */
  readonly adapter: LegacyVaultAdapter;
}

/** 装配根调用：把 App 收在这里，别漏进模块 */
export function createOutlineServices(app: App): OutlineServices {
  return {
    headingIndex: new HeadingIndex(app),
    bookEntryIgnores: new BookEntryIgnoreStore(app, { id: PLUGIN_ID } as never),
    adapter: {
      exists: (path) => app.vault.adapter.exists(path),
      read: (path) => app.vault.adapter.read(path),
    },
  };
}

export type { HeadingIndex, BookEntryIgnoreStore };
