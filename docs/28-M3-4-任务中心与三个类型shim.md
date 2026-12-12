# 28 · M3-4：任务中心 / 全局中枢（含 3 个类型 shim 与 4 个只有搬迁才暴露的坑）

> 阶段：M3。第四个 01 搬迁件，也是目前**闭包最杂**的一个（26 文件 / 288KB）。它把「01 的业务内核」也带进来了一半：任务抽取、进度存储、搜索缓存、投放箱。
> 闸门：tsc 0 / 单测 86 全绿 / 生产构建成功 / 冒烟 16 个视图 16 通过。

## 一、为什么这批判给任务中心，而不是阅读画像

按成本表，`reading-profile-view` 比它小（40.7KB / 18 文件），本该先搬。但它一开工就把 `ui/components.ts`（92.8KB 组件全集）拖进闭包 —— 单视图切 **109KB 样式 / 325 个类名**，等于顺手把 01 的整套设计系统搬进来。

那件事该和「01 共享组件样式合并」一起做（否则后面每搬一个用组件的视图都要再切一遍）。所以本轮跳过它，先做 `task-center-view`。

## 二、搬进来的东西

`views/task-center-view.ts`（id `vault-changelog-task-center`「全局中枢」）。

- 闭包 **26 文件**，新搬 **18 个**：
  - 业务：`capture-inbox.ts`(17.3KB) + `reading-plan.ts`(12.0KB) + `commands/mark-progress.ts`(16.8KB)
  - 内核：`core/{block-extract,hub-progress-store,hub-progress-trend,hub-stats,plugin-links,quick-task,search-cache-store,search-scan}.ts`
  - 组件：`ui/{change-trend,folder-suggest,hub-overview,hub-progress-chart,svg,task-quick-add}.ts`
  - 视图本体 46.2KB
- 样式 **271 条规则 / 200 个类名** → `task-center-view.css` **52.0KB**（头卡/视图头已落地，所以只新增了中枢相关的块）

产物体积：`main.js` 663.3 → **740.2KB**（+76.9），`styles.css` 439.5 → **491.6KB**（+52.1）。

> 归因说明：18 个文件源码合计约 288KB，压缩后 +77KB 属正常区间。`pako`（45KB 左右）**没有进包** —— 唯一用到它的 `hub-overview` 只引了 `searchCacheSizeBytes`，esbuild tree-shaking 顺手把 `gzip/ungzip` 与整个 pako 摘掉了，产物里 `pako` 字样 0 处。将来 `ai-search-view` 真用上缓存读写时它才会重新出现。

## 三、宿主面：13 个设置键 + 1 个动作，其余故意不给

扫 18 个新文件的 `plugin.*`，只有这些是真的：

| 域 | 成员 |
|---|---|
| `settings` | 13 个键（见下表） |
| `saveSettings` | 写回 |
| `activateView` | 跳转到别的视图（"去看书架"这类按钮） |
| `app` | 走 M3-2 的 App 门面 |

另有 `plugin.blocks` / `getCrossStats` / `openCrossView` / `readingProfileRefresh` / `bookshelfRefresh` —— 旧代码全部用 `?.` 或 `typeof … === "function"` 判过，所以**故意不提供**，按"没装别的插件"处理。给了反而是假功能。

13 个键与默认值（一律抄 01 的 `DEFAULT_SETTINGS`，不自己发明）：

| 字段 | 默认 | 落桶 |
|---|---|---|
| `taskCenterGroupMode` | `"date"` | `state.changelog.task-center-group-mode` |
| `taskCenterInlineDateProps` | `["due","scheduled","start","created"]` | `…-inline-date-props` |
| `taskCenterShowDone` | `true` | `…-show-done` |
| `taskCenterDonePerFile` | `20` | `…-done-per-file` |
| `taskCenterCollapsedKeys` | `[]` | `…-collapsed-keys` |
| `taskCenterExpandedKeys` | `[]` | `…-expanded-keys` |
| `hubOverviewExpanded` | `false` | `…hub-overview-expanded` |
| `readingPlans` | `[]` | `…reading-plans` |
| `activePlanId` | `undefined` | `…active-plan-id` |
| `readingMarkStyle` | `"callout"` | `…reading-mark-style` |
| `capture` | 引 `DEFAULT_CAPTURE_SETTINGS` | `…capture` |

`capture` 的默认值**直接引搬进来的常量**，不抄第二份 —— 一处定义。

## 四、三个类型 shim（本轮新增两个）

搬迁件里 `import type` 的旧文件，通道不复制（它只追真值 import），但没有类型 tsc 就炸。沿用 M3-1 的口径：只声明"被引用到的那几个类型"。

| shim | 替谁 | 为什么不能整份搬 |
|---|---|---|
| `ports/01/main.ts` | 旧主类（132KB） | 主类会拖进整棵树；只用 `import type` 标构造器参数 |
| `ports/01/settings.ts`（新） | 旧 `settings.ts`（255KB） | 那是整个设置系统；当前搬件只要 `ReadingPlan` 一个接口 |
| `ports/01/models.ts`（新） | 旧 `models.ts`（8.2KB / 210 行） | **它不是纯类型文件** —— 里面还引 `./utils/period`、`./backends/snapshot-index`、`./core/doc-neighborhood-build` 的类型，整份搬当场 TS2307×3；当前只要 `FileChange` |

`FileChange` / `ChangeStatus` 一律按旧定义逐字段抄（含注释语义），一个字不改。

> 顺带记一笔：`models.ts` 是**先被通道搬进来、再被我替换成 shim** 的。踩到的正是"类型文件不等于纯类型"—— 8.2KB 里有 0 个运行期 `export const/function/class`，但它的 `import` 仍指向未搬的子系统。判断一个文件能不能整搬，看的是**它的依赖**，不是它有没有运行期导出。

## 五、只有搬迁才暴露的 4 个坑

1. **`saveSettings` 的返回类型**：旧主类是 `async saveSettings()`，搬迁件写 `void this.plugin.saveSettings().then(() => this.render())`。shim 里标成 `void` → TS2339「Property 'then' does not exist on type 'void'」。
   → shim 改 `Promise<void>`，**host 的实现也真返回 Promise**（`Promise.all(state.set…)`）。只改类型不改实现等于骗编译器，运行期照样 `undefined.then` 崩。
2. **`settings` 里没有 `capture` 字段** → `ensureCaptureSettings(plugin)` 报 TS2559（索引签名不满足"有该属性"的结构要求）。→ 在 shim 的 `settings` 上补 `capture?: any`；真值由 host 的 `STATE_FIELDS` 给。
3. **数组字段拿不到元素类型**：`plugin.settings.readingPlans.find((p) => …)`，索引签名给 `any`，`any.find` 的回调没有上下文类型 → TS7006×3。→ 写成 `readingPlans: ReadingPlan[]`（**不加问号**：旧默认是 `[]`，写成可选反而招来 5 处 TS18048）。
4. **通道在"零类名命中"时仍写 CSS**：`models.ts` 这种纯类型入口没有类名，但它把全库的 `@keyframes` 与 `:root` 变量按"未被占用"过滤后吐了一个 6.0KB 的 `models.css` —— 全是别的视图的关键帧与变量，一旦 import 就是重复与串味。
   → 端口加一条闸：`classTokens.size === 0` 时不生成 CSS 文件（`nothingNew` 之外再加一道），并删掉误生成的 `models.css`。

## 六、测试口径的两处修订

这两处都是"测试本身跟着事实更新"，不是放松要求：

1. **shim 白名单**加 `01/settings.ts`、`01/models.ts`（现在 4 条）。
2. **「shim 里不许有赋值」的判定要放过两类 `=`**：
   - 块注释里的说明文字（`undefined = 无上一版本…`）—— 以前只剥 `//` 行注释，`/* */` 里的 `=` 会误判；
   - `type X = …` 类型别名 —— 它的 `=` 是类型定义。
   否则 `export type ChangeStatus = "added" | …` 这种纯类型 shim 会被判成"有运行期赋值"。
   同时「不许 import 真值」这条仍然照旧：shim 里只许 `import type`。

## 七、这一批没做的（记账）

- 块引用内联渲染（`installBlockRefInline` 要 `registerMarkdownPostProcessor`）仍没接 → 同步块/任务中心的 `@` 引用块在实机上不渲染；
- `ensureBlockId` 的 `vault.process`（写笔记正文）仍没开，须单独立项审；
- `settings.completion.blockRefRender` 只读不可改（默认开）；
- 任务中心的"去看书架/阅读画像"按钮点了会走 `activateView` → 目标视图未搬，只会记日志（不报错、不假跳）。
- 结构化设置（阅读计划、capture 配置）仍落状态桶，等数据桶立项。

## 八、闸门

| 项 | 结果 |
|---|---|
| `npx tsc --noEmit` | **0 错**（本批前 11 错 → 0） |
| 单测 | **86 / 86** |
| 生产构建 | `main.js` 740.2KB · `styles.css` 491.6KB |
| 冒烟 | **16 / 16**（含 `vault-changelog-task-center`，DOM 3.3KB，渲染出「按日期/按文件、折叠、新任务、全局中枢、快捷入口」） |
| 视图进度 | 03 **12/12**；01 **4/22**；02 **0/17** |
