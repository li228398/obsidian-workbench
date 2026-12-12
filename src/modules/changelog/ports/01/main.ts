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
import type { ChangeSource } from "./models";
import type { ReadingPlan, NoteGroup, IncompleteNotesSettings } from "./settings";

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
    /**
     * `capture`：旧 `ensureCaptureSettings(plugin)` 的入参形状是「有 capture 字段的宿主」。
     * 不写出来就是 TS2559（索引签名不算"有该属性"）。真值由 host 的 STATE_FIELDS 给（引旧 DEFAULT_CAPTURE_SETTINGS）。
     */
    capture?: any;
    /**
     * 阅读计划：`plugin.settings.readingPlans.find((p) => p.id === id)` —— 索引签名给的是 any，
     * any 上的 `.find` 回调参数没有上下文类型（TS7006）。所以写出元素类型（类型来自 ./settings 的 shim）。
     */
    readingPlans: ReadingPlan[];
    /**
     * 未完成笔记的分组（标签树/未完成笔记/分组弹窗都读）。M3-8 加：
     * `settings.incompleteGroups.slice().sort((a, b) => …)` 落在索引签名上时 `a`/`b` 无上下文类型，
     * 两个文件共 15 处 TS7006。字段名是 `incompleteGroups`（不是 `noteGroups`），别按语义猜。
     */
    incompleteGroups?: NoteGroup[];
    /** 未完成笔记的配置（目标字数/排除表/头部卡收起） */
    incompleteNotes?: IncompleteNotesSettings;
    /** 置顶分组表（`groupOf(s, gAll, settings.pinnedGroups ?? {})`，值是分组 id） */
    pinnedGroups?: Record<string, string>;
    /** 标签树「忽略的标签」 */
    tagTreeIgnoreTags?: string[];
    [key: string]: any;
  };
  /**
   * `saveSettings` 是 **async**（旧主类 `async saveSettings()`）：搬迁件写
   * `void this.plugin.saveSettings().then(() => this.render())`。标成 `void` 会让 `.then` 直接报错，
   * 也会诱导后来者把 host 的实现写成同步；host 那边因此也返回 Promise。
   */
  saveSettings(): Promise<void>;
  /**
   * 变更数据源（git / 快照后端）。本仓**没有实例**（后端子系统未搬），**但类型不能省、也不能写成可选**：
   *   · 写成索引签名 any → `src?.getAllEntries()` 返回值退化成 any，下游 `.map((e) => e.path)` 一串 TS7006（书架 2186 行）；
   *   · 写成 `changeSource?: ChangeSource`（可选）→ 面板 `get src(): ChangeSource | null` 的返回类型对不上，
   *     `undefined` 不能赋给 `ChangeSource | null`（TS2322）。
   * 所以**照旧主类的声明写 `ChangeSource | null`**，真值由 host 明确给 `null`（见 host.ts）。
   */
  changeSource: ChangeSource | null;
  registerMarkdownPostProcessor(
    callback: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => any,
  ): void;
  registerEvent(eventRef: any): void;
  [key: string]: any;
}
