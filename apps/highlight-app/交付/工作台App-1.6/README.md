# 工作台 App 1.6 · 交付说明（豆包工作 2027-01-02）

> 品牌「工作台」，包名 `com.highlightblock.reader` 不变；`versionCode 20 / versionName '1.6'`。1.0 / 1.1 / 1.2 / 1.3 / 1.4 / 1.5 的交付目录、zip、APK 全部原样保留作回滚备份。
> 只读配套 App：不开 Obsidian 也能看数据统计、全库概况、最近变化、喜欢文档与大纲收藏、高亮块、原文位置与文档，断网可用。

## 一、快速入口（链接相对可用）

- 网页入口：[index.html](./index.html)（保留 query/hash 参数自动跳转） / 主应用本体：[highlight-app.html](./highlight-app.html)
- 安卓安装包（本目录内）：[工作台App-1.6-android.apk](./工作台App-1.6-android.apk)
  - 手机直接安装：传到手机点击安装，覆盖安装保留本机草稿、草稿库、星图书签、来源清单与云同步配置。
  - 电脑一键安装：双击 [安装APK到手机.bat](./安装APK到手机.bat)（手机开 USB 调试并连线，`adb install -r` 覆盖安装）。
  - 规范命名归档副本：`../apk/工作台-android-1.6.apk`（与本目录 APK 字节一致）。
  - SHA-256：`2798928D6C0B6D6F3A79C655A21D91585A42B8D0354AB0AFD2D8DA1F184563CE`（大小 **2,027,960** 字节）。
- 模拟测试数据集：[模拟文档与大纲](./模拟文档与大纲/)（根目录含 `snapshot.json` 副本，桌面浏览器「换文件夹」可直接选该文件夹；单文件入口选 `snapshot.doc-outline.json`；`大纲收藏模拟备份.json` 只给 Obsidian 插件回导）。
- 演示快照：`./sample/`；App 回归脚本在仓库 `verify/`（1.6 新增 `v1_6_p2.cjs`，并把拆分后的 `app-stats.js` / `app-settings.js` 纳入 `design_tokens.cjs` 护栏与 SW 预缓存）。

### 覆盖升级与回滚
- **1.5 → 1.6**：直接覆盖安装 APK（`versionCode` 19 → 20），数据完整保留；若打开后仍见旧页面，完全关闭 App 重开一次（Service Worker 缓存已升级为 `hlb-shell-v1.6`）。
- **1.6 → 1.5 回滚**：Android 不允许低 `versionCode` 直接覆盖，必须先卸载 1.6 再装旧版；卸载会清空本机数据，回滚前先在「数据健康 → GitHub 云同步」备份或导出数据包。旧包在 `../工作台App-1.5/` 与 `../工作台App-1.5.zip`。

## 二、1.6 更新内容

### 1. 继续拆分 `src/app.js` 巨石（P2）
- 新增 `src/app-stats.js`（336 行 / 18.8KB）：「详细统计」页渲染层，承接 KPI、周对比折线、活跃度、增长柱、字数分布、高频使用卡、写作区、今日节奏卡与全部统计事件绑定；今日节奏提示池通过 `getRhythmTipPool` 实时读取 app.js 里的 `rhythmCardHtml` 产物。
- 新增 `src/app-settings.js`（355 行 / 19.9KB）：「设置」页渲染层，承接主题卡、字号/字体、卡片样式、可访问性、消息记录、启动页、镜像/云同步卡、数据导出导入与关于卡，并原样保留 1.5 的设置页搜索与分区跳转逻辑。
- `app.js` 由 12,275 行 / 650,141 字节降到 **11,660 行 / 602,772 字节**（本轮再减 615 行 / 47KB；相对 1.4 交付累计减约 2,462 行 / 121KB）。
- 两个新模块沿用 `app-pages.js` / `app-rhythm.js` 的 ctx 注入范式，不直接访问 app.js 闭包；`highlight-app.html` 在 `app.js` 前加载，`service-worker.js` SHELL 收录，`design_tokens.cjs` 将其纳入 `!important`/硬编码 hex 检查与脚本接线检查。

### 2. 移动端底栏 6 → 5 项收敛
- 移动端底部主导航调整为 **数据 / 时间流 / 文档与大纲 / 健康管理 / 我的** 五项，去掉单列的「日历」，每项更宽、误触更少；桌面 5 tab 保持不变。
- 「日历」入口不删除：数据页「看日历」快捷按钮仍可进入，侧栏 / 移动抽屉「浏览」分组里仍保留日历入口；进入日历页时底栏高亮归入「数据」，不再与「我的」争高亮。
- 更新 `MOB_PRIMARY` / `MOB_PARENT_TAB`（新增 `calendar: 'data'`）与相关回归断言（`v3_1_mobile.cjs`、`v3_2_usage_rhythm.cjs`、`w1_0_workbench.cjs`）。

### 3. 版本同步与回归
- `SW_VER=v1.6`、Service Worker 缓存 `hlb-shell-v1.6`、Gradle `versionCode 20 / versionName 1.6`；「我的」页关于卡与 APK 下载卡链接同步到 `工作台App-1.6-android.apk` / `交付/apk/工作台-android-1.6.apk`；打包脚本默认输出同步 1.6。
- 新增 `verify/v1_6_p2.cjs`：覆盖拆分文件接线、拆分后统计页/设置页渲染、设置搜索、5 项底栏与日历入口/高亮归属。

## 三、验证结果

- App 全量回归：`node verify/run-all.cjs --no-log` **68/68 套全部通过（0 失败）**，耗时 **406.5s**（首轮出现 3 个旧测试按 app.js 源码文本断言设置页/脚本间距失败；已将断言改读 `app-settings.js` 与按 indexOf 判定后，全量复跑 68/68 全绿）。
- 重点用例：`v1_6_p2.cjs` **16/0**（拆分接线、统计页/设置页渲染、设置搜索、5 项底栏、日历入口与高亮归属）、`design_tokens.cjs` **34/0**（五主题 54 令牌一致、`!important` 不超基线、4 个拆分模块零 `!important`/零硬编码 hex 与脚本接线）、`readme_pointer.cjs` 13/0、`version.cjs` 8/0；`v1_5_polish.cjs`、`v3_1_mobile.cjs`、`v3_2_usage_rhythm.cjs`、`w1_0_workbench.cjs`、`v36_usage_display.cjs`、`v2_8_news_viz_search.cjs`、`galaxy.cjs`、`v1_3_overview.cjs`、`v3_3_pool_calendar.cjs`、`v1_github_sync.cjs` 全部通过。
- 已知边界：真实手机与 Obsidian 库的视觉/触感仍以实际安装验收为准（1.5 / 1.6 真机走查待你安装确认）；`app.js` 仍余时间流/卡片渲染等大块待后续 P2 继续拆分；历史交付目录与归档包暂原样保留，减负留待后续批次统一处理。
