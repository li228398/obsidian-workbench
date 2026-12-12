// 视图注册守卫（M1-2）
// 只管"这个 id 能不能注册"，不管视图怎么画。三条规矩：
//   1. 只允许 51 个旧 id（workspace.json 里已经写着，改了用户标签页就空白）；
//   2. 新的只许 `workbench-<模块>-<功能>`，模块必须是三个之一；
//   3. 同一个 id 不许注册两次（重复注册会让"新建视图"菜单出现两份）。

import { LEGACY_VIEW_ID_SET } from "./view-ids.ts";
import { isModuleId } from "../modules/contract.ts";

const NEW_ID_RE = /^workbench-([a-z]+)-([a-z][a-z0-9-]*)$/;

/** 视图 id 就是字符串（旧 id 或 workbench-<模块>-<功能>），合法性在 register 里判 */
export type ViewId = string;

export interface ViewRegistrar {
  /** factory 由插件层提供（要 leaf），这里只记账与校验 */
  register(id: ViewId, factory: (leaf: unknown) => unknown, label?: string): void;
  has(id: ViewId): boolean;
  ids(): string[];
}

export function isValidNewViewId(id: string): boolean {
  const m = NEW_ID_RE.exec(id);
  return !!m && isModuleId(m[1] as string);
}

export class ViewRegistry implements ViewRegistrar {
  private readonly factories = new Map<string, (leaf: unknown) => unknown>();
  private readonly labels = new Map<string, string>();

  register(id: ViewId, factory: (leaf: unknown) => unknown, label?: string): void {
    if (!LEGACY_VIEW_ID_SET.has(id) && !isValidNewViewId(id)) {
      throw new Error(`视图 id 不合规：${id}（要么是 51 个旧 id，要么是 workbench-<模块>-<功能>）`);
    }
    if (this.factories.has(id)) throw new Error(`视图 id 重复注册：${id}`);
    if (typeof factory !== "function") throw new Error(`视图 ${id} 的 factory 不是函数`);
    this.factories.set(id, factory);
    if (label) this.labels.set(id, label);
  }

  has(id: ViewId): boolean {
    return this.factories.has(id);
  }

  ids(): string[] {
    return [...this.factories.keys()].sort();
  }

  entries(): Array<{ id: string; label?: string; factory: (leaf: unknown) => unknown }> {
    return this.ids().map((id) => ({
      id,
      label: this.labels.get(id),
      factory: this.factories.get(id) as (leaf: unknown) => unknown,
    }));
  }

  /** 旧 id（=用户已有标签页）与新增 id 各多少，自检里报这个 */
  stats(): { legacy: number; added: number } {
    let legacy = 0;
    for (const id of this.factories.keys()) if (LEGACY_VIEW_ID_SET.has(id)) legacy += 1;
    return { legacy, added: this.factories.size - legacy };
  }
}
