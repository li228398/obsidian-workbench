> 豆包工作产出 · 2026-12-13

# 110 · M3-89 01 explorer 子系统：文件浏览器增强、字数与使用频次接回

**结论**：01 的「文件浏览器增强」不是一条命令，而是一整条常驻子系统 —— 它在文件树里画字数、标未读完、标未完成、记打开次数、启动自动展开。整条依赖链早已搬进 `ports/01`，只差三件源码、一段 CSS、八个设置键、一个控制器和门面的四个成员。本批把它们接上，`debug-explorer-decor` 成为 01 第 4 条杂项命令；01 命令名册 108 → **109/112**，总命令 163 → **164**。代码提交 `182f910`。

## 一、先量后改（缺的不是命令，是子系统）

| 原判 | 核实结果 | 处置 |
| --- | --- | --- |
| `debug-explorer-decor` 缺 `ExplorerEnhance` | 依赖链（incomplete-mark / card-source / reading-status / swallow / agg / date / components / backends-diff / explorer-stats / explorer-day-filter）**全部已搬** | 只补缺的三件 + CSS + 设置 + 生命周期 |
| `ui/file-explorer-enhance.ts` 未搬 | 31,516B，legacy 字节一致 | 字节复制，SHA12 `6A4D26530FB6` |
| `core/explorer-wordcount.ts` 未搬 | 2,976B | 字节复制，`C50258EBB87A` |
| `core/usage-tracker.ts` 未搬 | 6,401B | 字节复制，`5274EE88C4C4` |
| legacy `styles.css` 37–229 行 | 5,466B 的 `.vc-expl` 段（41 行命中） | 抽为 `ports/01/file-explorer-enhance.css`（7,528B，build 自动收集） |
| 设置键缺 8 个 | `state-fields` 无键 = 增强**静默不启用** | 新增 8 格，默认值照 legacy |
| 门面缺成员 | `getFiles` / `getAllFolders` / 三面 `offref` 全部**无判空** | 逐一补上，见下 |

## 二、落地设计

**默认值照 legacy（`settings.ts:1143-1151`）**：`explorerEnhance: true`、`wordCountFormat: "short"`、`explorerAllReadHighlight: true`、`explorerIncompleteMark: true`、`explorerIncompleteBadge: **false**`、`usageTrack: true`、`explorerUsageTrace: true`、`explorerAutoExpand: true`。

- **state-fields 8 格**：`changelog.explorer-enhance` / `word-count-format` / `explorer-all-read-highlight` / `explorer-incomplete-mark` / `explorer-incomplete-badge` / `usage-track` / `explorer-usage-trace` / `explorer-auto-expand`。注释写明「总开关漏进表 = 增强静默不启用」。
- **设置区**：`CHANGELOG_SETTINGS_SECTION` 在「块操作」后新增 group「文件浏览器增强」8 项（总开关 / 字数格式 short|full / 全部读完高亮 / 未完成标记 / 未完成徽标（默认关）/ 记录打开次数 / 树内痕迹 / 启动自动展开）。项数 23 → **31**。
- **读时现算投影**：`bindSettingsProjection` 末尾加 8 条 getter（setter no-op）。理由：增强每帧读 `settings`，若投影成装配快照，设置页改完必须重启才生效。
- **新增 `host/explorer.ts`**：`installExplorer(host, ctx, app) → { apply, dispose }`。
  - 造 `ExplorerWordScanner`（挂 `host.wordScanner`，先 `loadCache()`）与 `UsageTracker`（挂 `host.usage`，`setEnabled(host.settings.usageTrack !== false)` 后 `load()`）；
  - 订阅 `file-open`（workspace）、`rename` / `delete`（vault），每条都收 `offref`；
  - `apply()`：总开关关 → `disable()` + 置 `undefined`；开且首建 → `new ExplorerEnhance(host)` + `enable()` + `scanAll(...).then(refresh)`；已建 → `refresh()`；
  - `dispose()`：`disable()` + 逐条退订 + `usage.flush()`。
- **`changelog/index.ts`**：模块级 `explorerCtl` + `EXPLORER_SETTING_KEYS`（8 键 Set）；`bindSettingsProjection` 之后安装并入 disposer 栈；模块对象加 `onSettingsChanged(key)`，命中 8 键即 `explorerCtl?.apply()` —— **与 legacy 的一处有意差异**：旧实现启动时判一次就定死，这里可随设置页随时启停。
- **门面 `public.ts`**：`vault` 增 `getFiles()` / `getAllFolders()`；`vault` / `metadataCache` / `workspace` 三面各增 `offref(ref)`；`ChangelogServices.manifest` 与 host 类型加 `dir?`，`main.ts:126` 传 `dir: this.manifest.dir`（诊断文件落在插件目录）。
- **命令**：`misc-commands.ts` 第 4 条 `debug-explorer-decor`（文案照抄）。未启用 → Notice「文件浏览器增强未启用（设置 → 文件浏览器增强）」；启用 → `dumpDiagnostics()` 两行；异常 → 「诊断失败：…」。

## 三、坑

1. **`ports.test.ts` 的「真值 import main」护栏**：该搬迁件按 legacy 原样写的是 `import VaultChangelogPlugin from "../main"`，只在构造器参数的类型位置用。护栏只放行 `import type`，而改一个字节就撞「逐字节一致」。处置：在护栏里加**唯一一条例外** `MAIN_VALUE_IMPORT_TYPE_ONLY = {"01/ui/file-explorer-enhance.ts"}`，注释写明「TS 会整条擦除，运行期不 require；若将来出现真值用法必须回来收紧」。**注意**：中途一次 Edit 是空改动（old/new 只差行尾），护栏仍红，误判成"改了没用"。
2. **冒烟替身两处缺口，都会被真代码判成"功能坏了"**：
   - `app.vault.getFiles` 缺失 → 增强首次 `scanAll` 抛 `TypeError`，冒烟记成「过程错误 1 条」；门面补 `getFiles` 后才真跑。同类还有 `getAllFolders`（原代码包了 swallow，**不报错但静默退化**：自动展开永远不生效，是最典型的假功能形态）。
   - `app.workspace.offref` / `metadataCache.offref` 缺失 → 模块卸载时 `n.workspace.offref is not a function`，`disable()` 里先抛会跳过后面的 cleanup。已在替身补 `offref(){}` / `trigger(){}`。
3. **缓存文件落在库根 `.repo-dashboard/`（legacy 常量），不是插件 `cache/`**：冒烟首跑出现两条 `ENOENT …explorer-wordcount.json / usage.json`，都是"首次读缓存文件还不存在"的 `swallow` 路径，属预期；账上记一笔，不为此改搬迁件。

## 四、五关

| 关 | 结果 |
| --- | --- |
| tsc | 0 错误 |
| 单测 | **301 通过**（+5：命令 4 条化 + `debug-explorer-decor` 两条 / 设置区 31 项 + 8 键默认值 + 读时投影 + STATE_FIELDS 一致性） |
| 构建 | `main.js` **6,135,267B** `45C7DA037E36`；`styles.css` **1,731,836B** `CA16B0C08B4C`；`manifest.json` 294B `7C5D5E65EF90` |
| 冒烟 | 视图 51/51 · 总命令 **164** · 01 今天与杂项 **4 条** · 设置区 31 项断言通过 · 过程错误 0 |
| audit | 真缺 **0**（自有类 4,592 / 无类 1,015，豁免 8） |

双端已同步：测试库插件目录、移动端便捷复制插件包（`main.js` 同为 `45C7DA037E36`）。

## 五、没做 / 剩项

- 01 剩 **3 条**命令：`undo-last-outline-capture`（待 M3-90 `OutlineCaptureRuntime`）、`open-function-menu` / `diagnose-view-switcher`（P3 头部外壳）。
- 增强的实机表现（字数徽标、已读高亮、自动展开、诊断文件写盘）**未在真机验**；实机验证整体仍挂起。
- `.repo-dashboard/` 两枚缓存文件仍是 legacy 路径（未挪到插件目录），属搬迁件常量。
- 02 其余设置项（`enableSharding`、`snapshotIncludeDocs`、阈值）仍未接出。
