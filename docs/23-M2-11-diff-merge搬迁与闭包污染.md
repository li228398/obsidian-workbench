# M2-11 diff/merge 子系统搬迁：闭包污染事故与 shim 口径

日期：2026-12-12 ｜ 范围：`scripts/port-03.mjs`、`src/modules/outline/ports/03/*`、`src/tests/ports.test.ts`、`tsconfig.json`

## 一、这批要解决什么

03 剩下两个没注册的视图 `heading-dup-browser`（重复大纲）与 `duplicate-task-board`（任务板），背后是一整套 diff/merge 子系统：合并导出、内容 diff、diff 弹窗、diff 缓存、任务管理、陈旧守卫、备份。文件量：11 个 ts，约 285KB。

搬迁通道 M2-1 立下的规矩是「闭包里出现旧设置系统 `settings.ts` 就直接拒搬」。`merge-exporter.ts`、`task-view.ts` 因此一直被挡在门外。

## 二、通道改造：把 settings.ts 从「拒搬」改成「shim」

查实后这两个文件的引用是良性的：

- `task-view.ts` 是 `import type { HeadingDuplicateSettings }`，纯类型，运行期不存在。
- `merge-exporter.ts` 是普通 import，但该类型只用于 `settings: HeadingDuplicateSettings` 一处声明；运行期读设置全走 `this.plugin.settings.<键>`（plugin 即搬迁桥）。

于是 `port-03.mjs` 改成三档口径：

1. `FORBIDDEN` 只留 `settings-migrations.ts` / `main.ts`（这两个是真·禁止）。
2. 新增 `SHIMMED = new Set(["settings.ts"])`：被 import 但不复制、不拒搬，由目标目录手写 shim 顶上；shim 缺失则 `exit 4`，不静默放过。
3. shim 自身**不再往下钻依赖**（见下节，这是本批最关键的一行修复）。

手写 shim `src/modules/outline/ports/03/settings.ts` 只有一行有效声明：

```ts
export interface HeadingDuplicateSettings { [key: string]: any }
```

**代价（记账，不粉饰）**：这 90+ 个旧设置键没逐字段抄过来，所以这几个搬迁件的 `plugin.settings.*` 不做类型校验，拼错键名编译期抓不到。逐字段抄等于把旧设置系统复制一份，与「一处定义」相违，故选择放开类型。

## 三、闭包污染事故：settings.ts 被跳过复制，却仍被下钻

第一次搬 `merge-exporter` 的结果很不对劲：闭包 24 个文件，除本批该搬的 11 个，还凭空多出 6 个与视图无关的模块——`editor-toolbar-core.ts`、`editor-toolbar-settings-ui.ts`、`editor-toolbar.ts`、`emoji-icon-map.ts`、`floating-toc.ts`、`relink-mode.ts`（合计约 83KB），并据此切出两份含无关规则的样式：`merge-exporter.css` 19.3KB、`task-view.css` 15.5KB。

根因（`.build/probe-reverse-import.mjs` 反向依赖实查）：

```
editor-toolbar-settings-ui.ts ← settings.ts
floating-toc.ts               ← settings.ts
relink-mode.ts                ← settings.ts
editor-toolbar.ts             ← editor-toolbar-settings-ui.ts, main.ts
```

即：旧 `settings.ts` 自己 import 了悬浮大纲、编辑器工具栏、重链模式。我们是「不复制 settings.ts」，但闭包遍历仍照旧读它的 import 列表——把它的整棵依赖树都拖了进来。

修法就一行（`closure()` 内）：

```js
if (SHIMMED.has(path.basename(file))) continue;
```

修完复测：`merge-exporter` 闭包 24 → **15 文件**，样式 19.3 → **12.4KB**；`task-view` 闭包 40 → **31 文件**，样式 15.5 → **15.9KB**（略升是因为去重基线变了，不是又胖了）。两次都是「新搬 0、已存在且字节一致」，说明删干净了。

## 四、配套改动

**tsconfig**：新增 `"strictPropertyInitialization": false`。03 原仓的 tsconfig 只开了 `strictNullChecks`，没开完整 `strict`；`diff-modal.ts` 的 `leftContainer/rightContainer/unifiedContainer` 三个字段靠 `onOpen` 里赋值，在完整 strict 下必报 TS2564。改字节不如放口径——**代价：我们自己的代码这一项也一并失去检查**，靠 review 与冒烟兜。

**依赖**：新增 `diff@^5.1.0` + `@types/diff@^5.0.9`（旧仓声明即此，实装 5.2.2）。

**单测口径修订**（`src/tests/ports.test.ts`，82 → **83 单测**）：

- 逐字节一致测试加 `SHIMS` 白名单 `03/settings.ts`，不再把 shim 当「被改过的搬迁件」。
- 新增一条「shim 只许是纯类型」：shim 里出现 `import` 或赋值即红——防止有人拿 shim 当后门把旧设置系统搬回来。
- 「不许碰旧设置系统」改为条件放行：同目录**存在** `settings.ts` shim 时才允许 `./settings`，`settings-migrations` / `main` 永远禁。

## 五、实测账

| 项 | 值 |
| --- | --- |
| tsc | 0 错 |
| 单测 | 83 全绿 |
| 冒烟 | 10 个已注册视图全 ok，体检真跑完（2 条待处理 · 15ms） |
| main.js | 399.3KB（未变——新模块还没被任何入口 import，被 tree-shake 掉） |
| styles.css | 274.2 → **302.6KB**（+28.4KB，来自 merge-exporter 12.4 + task-view 15.9，差额为变量块） |

`diff-modal.css` 没有落盘是**正常**：它命中 1 条规则且该规则已在别的搬迁件里，脚本的「无新增不写文件」闸门按预期跳过。

本批**未部署**测试库：新增文件没有入口引用，产物行为与 M2-10 完全一致，先把 +28.4KB 无用样式灌进活跃库没有意义，等注册后一起部署。

## 六、还差什么才能注册（三条硬阻塞）

两个视图对宿主是**无 `?.` 的硬调用**，缺一样就在打开瞬间抛错，所以不能先注册后补。它们要的东西里，有 5 个活在旧 `main.ts` 里、搬不过来：

1. `mergeExporter`（新 `MergeExporter(host)`）、`taskManager` —— 由搬迁件自身 new，只需给宿主。
2. `openDirectContentDiff(infos)` —— 旧 `main.ts:4066`，内部 new `DiffModal` 并 `open`。
3. `ignoreHeading` / `unignoreHeading` —— 旧 `main.ts:4605/4640`，读写 `settings.ignoredTitles` + `settings.ignoredHeadings` 两组数组，再 `headingIndex.setIgnoredTitlesFromHeadings()` + `highlighter.invalidate()`。
4. `showAllDuplicates`（旧 `main.ts:4670`）/ `exportHtmlReport`（旧 `main.ts:4728`）—— 组装 Markdown / HTML 报告，`app.vault.create()` 写库、`workspace.getLeaf("tab").openFile()` 打开。

也就是说：**剩下的是宿主层重写，不是搬运**。要么在装配根新写一个 `diff-merge-host`（约 200 行，逐条对着旧 `main.ts` 抄语义），要么承认这两个视图本轮无法注册。

## 七、待拍的两件事（阻塞上面的宿主层）

- **`ignoredTitles` / `ignoredHeadings` 放哪**：设置桶（`modules.outline.*`，需给设置框架加数组控件）／状态桶（`state.outline.*`，框架只净化 `string[]`，对象数组要另立格式）／插件目录旁路 JSON（最省事，但设置页看不到、迁移器管不到）。旧实现是放设置里的，倾向**状态桶**，但对象数组要定格式。
- **要不要给写能力**：`showAllDuplicates` 与 `exportHtmlReport` 都要写库（`vault.create`）。当前 `appPort` 是白名单只读门面，写能力一个没给。要么开一个只允许写「重复大纲报告/体检报告」窄目录的写口子，要么把这两个动作改成「不写库、只复制到剪贴板」。

## 八、下一步

先落宿主层骨架（`diff-merge-host.ts`：只做 6 个动作的转发与组装，逻辑照抄旧 `main.ts` 对应方法，不做任何"优化"），再注册 `heading-dup-browser` 与 `duplicate-task-board`，跑 `npm run verify`，实测打开、点一次「显示全部重复」与「导出报告」，最后部署 + 提交。
