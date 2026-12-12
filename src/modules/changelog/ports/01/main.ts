// 手写**类型** shim（M3-1 起）：01 的视图常带 `import type VaultChangelog from "../main"`，
// 用插件主类的类型来标注构造器参数。搬迁通道不复制 main.ts（132KB 的旧主类 + 它会拖进整棵树），
// 所以这里只声明"那个类型长什么样"：
//
//   · 纯类型：一个 `import type`（编译期擦掉，不进包）+ 接口声明，没有一行运行期代码；
//   · `app` 直接标成 Obsidian 的 `App`。这不是偷懒，是**保真**：旧代码里 `plugin.app` 本来就是 App，
//     写成 any 会让 `plugin.app.vault.process(file, (data) => …)` 的 `data` 失去上下文类型而掉 TS7006，
//     也会让 `warmBlockRefIndex(plugin, plugin.app)` 这种"要求 App"的签名对不上。
//     真值由主模块的 App 门面提供（结构足够用），类型的谎只有这一处、且范围明确。
//   · 其余成员用索引签名兜底。逐字段抄旧主类的 100+ 成员等于把旧契约复制一遍，与"一处定义"相违；
//     代价是这些件对 `plugin.settings.*` 不做成员级校验（记账，见 docs/25、docs/26）。
//
// 注意：视图如果在**运行期**真的碰 `this.plugin.xxx`，那不是类型问题，而是桥的问题 ——
// 通道会把它当新的硬依赖暴露在冒烟对账里，不许用 shim 蒙过去。

import type { App, MarkdownPostProcessorContext } from "obsidian";

export default interface VaultChangelog {
  app: App;
  /**
   * 设置对象：绝大多数键按索引签名兜底（any）。
   * 但 `channels` / `kmTagRoots` 必须写出数组形状 —— 旧代码是
   * `(plugin.settings.channels ?? []).filter((c) => …)`，`any ?? []` 得不到元素类型，直落 TS7006。
   */
  settings: {
    channels?: any[];
    kmTagRoots?: string[];
    headCollapsed?: Record<string, boolean>;
    [key: string]: any;
  };
  saveSettings(): void;
  registerMarkdownPostProcessor(
    callback: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => any,
  ): void;
  registerEvent(eventRef: any): void;
  [key: string]: any;
}
