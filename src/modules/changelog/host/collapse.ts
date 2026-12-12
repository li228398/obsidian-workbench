// 域：导航折叠集合（卡片工作台的导航分区收起/展开）。
//
// 出处：旧 `main.ts:183`（缓存 Set）/ `192`（订阅）/ `200`（广播）。
// 关键在"**共享同一份 Set**"：视图 `onOpen` 拿它、点折叠时改它、再
// `settings.cwCollapsed = [...它]` 回写；如果每次 `sharedCollapsedSet()` 都新建一个 Set，
// 就会变成"回写了但下一个面板拿到的仍是旧集合" —— 表现是"A 面板折叠了，B 面板没反应"。
//
// 默认值 `["links"]` 不是 `[]`：旧代码原来就默认收起「双链」分区。

import type { LegacyChangelogHost } from "./types.ts";
import { swallowHostError } from "./shared.ts";

export interface CollapseDeps {
  settings: LegacyChangelogHost["settings"];
}

export type CollapseApi = Pick<
  LegacyChangelogHost,
  "sharedCollapsedSet" | "onCollapsedChanged" | "emitCollapsedChanged" | "lastOrganizeRecord"
>;

export function createCollapseApi({ settings }: CollapseDeps): CollapseApi {
  let set: Set<string> | null = null;
  const subs = new Set<() => void>();

  return {
    sharedCollapsedSet: (): Set<string> => {
      if (!set) {
        const saved = settings.cwCollapsed;
        set = new Set(Array.isArray(saved) && saved.length ? (saved as string[]) : ["links"]);
      }
      return set;
    },

    onCollapsedChanged: (cb: () => void): (() => void) => {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },

    emitCollapsedChanged: (): void => {
      // 复制一份再遍历：回调里退订自己（视图关闭）不能影响本轮广播
      for (const cb of [...subs]) {
        try {
          cb();
        } catch (e) {
          // 单个面板出错不该影响其它面板（旧代码同一个吞法）
          swallowHostError("changelog/card-workspace:collapsed", e);
        }
      }
    },

    /** 视图写它、"撤销整理"读它；初值 null（旧声明 `main.ts:296`） */
    lastOrganizeRecord: null,
  };
}
