# 工作台 App 1.7 · 交付说明（豆包工作 2027-01-02）

> 品牌「工作台」，包名 `com.highlightblock.reader` 不变；`versionCode 21 / versionName '1.7'`。1.0 / 1.1 / 1.2 / 1.3 / 1.4 / 1.5 / 1.6 的交付目录、zip、APK 全部原样保留作回滚备份。
> 只读配套 App：不开 Obsidian 也能看数据统计、全库概况、最近变化、喜欢文档与大纲收藏、高亮块、原文位置与文档，断网可用。

## 一、快速入口（链接相对可用）

- 网页入口：[index.html](./index.html)（保留 query/hash 参数自动跳转） / 主应用本体：[highlight-app.html](./highlight-app.html)
- 安卓安装包（本目录内）：[工作台App-1.7-android.apk](./工作台App-1.7-android.apk)
  - 手机直接安装：传到手机点击安装，覆盖安装保留本机草稿、草稿库、星图书签、来源清单与云同步配置。
  - 电脑一键安装：双击 [安装APK到手机.bat](./安装APK到手机.bat)（手机开 USB 调试并连线，`adb install -r` 覆盖安装）。
  - 规范命名归档副本：`../apk/工作台-android-1.7.apk`（与本目录 APK 字节一致）。
  - SHA-256：`003864D60D954C5A24F164B3100A8ABA723CB6604D49BD9AEF350B3F265AECC0`（大小 **2,031,378** 字节）。
- 模拟测试数据集：[模拟文档与大纲](./模拟文档与大纲/)（根目录含 `snapshot.json` 副本，桌面浏览器「换文件夹」可直接选该文件夹；单文件入口选 `snapshot.doc-outline.json`；`大纲收藏模拟备份.json` 只给 Obsidian 插件回导）。
- 演示快照：`./sample/`；App 回归脚本在仓库 `verify/`（1.7 新增 `v1_7_p2.cjs`，并把拆分后的 `app-calendar.js` / `app-flip.js` 纳入 `design_tokens.cjs` 护栏与 SW 预缓存）。

### 覆盖升级与回滚
- **1.6 → 1.7**：直接覆盖安装 APK（`versionCode` 20 → 21），数据完整保留；若打开后仍见旧页面，完全关闭 App 重开一次（Service Worker 缓存已升级为 `hlb-shell-v1.7`）。
- **1.7 → 1.6 回滚**：Android 不允许低 `versionCode` 直接覆盖，必须先卸载 1.7 再装旧版；卸载会清空本机数据，回滚前先在「数据健康 → GitHub 云同步」备份或导出数据包。旧包在 `../工作台App-1.6/` 与 `../工作台App-1.6.zip`。

## 二、1.7 更新内容

### 1. 继续拆分 `src/app.js` 巨石（P2 第二批）
- 新增 `src/app-calendar.js`（247 行 / 13.9KB）：承接「日历 / 热力」页整块渲染与交互（月历网格、键盘导航、年份快跳、摘录 / 创作热力双数据源、当天面板挂载），年度热力滚动位置缓存 `calHeatScroll` 随视图一起迁入模块，切数据源 / 重渲染保持原滚动体验。
- 新增 `src/app-flip.js`（162 行 / 8.5KB）：承接「翻阅」复习页渲染与卡片交互（正反面、喜欢 / 复制 / 跳转 / 更多、只看未读、打乱、已读标记、左右滑翻页），翻页与已读推进仍复用 app.js 既有动作。
- `app.js` 由 11,660 行 / 602,772 字节降到 **11,336 行 / 584,336 字节**（本轮再减 324 行 / 18.4KB；相对 1.4 交付累计减少约 2,786 行）。
- 拆分沿用 `app-pages.js` / `app-stats.js` 的 ctx 注入范式，不直接访问 app.js 闭包；`highlight-app.html` 在 `app.js` 前加载，`service-worker.js` SHELL 收录，`design_tokens.cjs` 将两个新模块纳入 `!important` / 硬编码 hex 与脚本接线检查。

### 2. 「我的」关于卡文案校正
- 修正关于卡里残留的「底部 6 个主入口含日历」旧口径：改为 **数据 / 时间流 / 文档与大纲 / 健康管理 / 我的** 5 项，并注明日历与翻阅从「数据」页与侧栏进入；版本标签与 APK 下载卡链接同步到 1.7。

### 3. 版本同步与回归
- `SW_VER=v1.7`、Service Worker 缓存 `hlb-shell-v1.7`、Gradle `versionCode 21 / versionName 1.7`；「我的」页 APK 链接与打包脚本默认输出同步 1.7；安装批处理标题与版本提示同步 1.7 / versionCode 21；根 README 指向 1.7 交付目录。
- 新增 `verify/v1_7_p2.cjs`：覆盖拆分文件与接线、日历月历 / 选日 / 热力模式、翻阅卡片 / 翻面 / 翻页与全程无未捕获异常。

## 三、验证结果

- 重点用例：`v1_7_p2.cjs` **15/0**（拆分接线、日历与翻阅渲染交互）、`design_tokens.cjs` **40/0**（五主题令牌、`!important` 基线、6 个拆分模块零 `!important` / 零硬编码 hex 与脚本接线）、`readme_pointer.cjs` 13/0、`version.cjs` 8/0；`v1_6_p2.cjs` 16/0、`v3_3_pool_calendar.cjs` 52/0、`v1_github_sync.cjs` 33/0、`galaxy.cjs` 75/0、`w1_0_workbench.cjs` 38/0、`v1_3_overview.cjs` 25/0 均通过。
- App 全量回归：`node verify/run-all.cjs --no-log` **69/69 套全部通过（0 失败），耗时 380.9s**（首轮 68/69：`v30.cjs` 的翻阅卡静态断言仍读 `app.js` 源码；改为读取拆分后的 `app-flip.js` 后单跑 54/0、全量复跑 69/69 全绿）。
- 已知边界：真实手机与 Obsidian 库的视觉 / 触感仍以实际安装验收为准（1.5 / 1.6 / 1.7 真机走查待你安装确认）；`app.js` 仍余时间流 / 卡片渲染 / 写作区 / 养成 / 首页等大块待后续 P2 继续拆分；390×844 触控死区自动命中测试（当前环境未装 Playwright / Puppeteer）、Token fine-grained / 可选加密、历史交付目录减负仍留待后续批次。
