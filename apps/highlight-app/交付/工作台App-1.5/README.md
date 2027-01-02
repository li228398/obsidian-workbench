# 工作台 App 1.5 · 交付说明（豆包工作 2027-01-02）

> 品牌「工作台」，包名 `com.highlightblock.reader` 不变；`versionCode 19 / versionName '1.5'`。1.0 / 1.1 / 1.2 / 1.3 / 1.4 的交付目录、zip、APK 全部原样保留作回滚备份。
> 只读配套 App：不开 Obsidian 也能看数据统计、全库概况、最近变化、喜欢文档与大纲收藏、高亮块、原文位置与文档，断网可用。

## 一、快速入口（链接相对可用）

- 网页入口：[index.html](./index.html)（保留 query/hash 参数自动跳转） / 主应用本体：[highlight-app.html](./highlight-app.html)
- 安卓安装包（本目录内）：[工作台App-1.5-android.apk](./工作台App-1.5-android.apk)
  - 手机直接安装：传到手机点击安装，覆盖安装保留本机草稿、草稿库、星图书签、来源清单与云同步配置。
  - 电脑一键安装：双击 [安装APK到手机.bat](./安装APK到手机.bat)（手机开 USB 调试并连线，`adb install -r` 覆盖安装）。
  - 规范命名归档副本：`../apk/工作台-android-1.5.apk`（与本目录 APK 字节一致）。
  - SHA-256：`2E27EE7A075E70E27D985D74567411844253959CE09A5C0056B11BDB30AC7FD4`（大小 **2,025,653** 字节）。
- 模拟测试数据集：[模拟文档与大纲](./模拟文档与大纲/)（根目录含 `snapshot.json` 副本，桌面浏览器「换文件夹」可直接选该文件夹；单文件入口选 `snapshot.doc-outline.json`；`大纲收藏模拟备份.json` 只给 Obsidian 插件回导）。
- 演示快照：`./sample/`；App 回归脚本在仓库 `verify/`（1.5 新增 `v1_5_polish.cjs`，并把拆分后的 `app-pages.js` 纳入 `design_tokens.cjs` 护栏）。

### 覆盖升级与回滚
- **1.4 → 1.5**：直接覆盖安装 APK（`versionCode` 18 → 19），数据完整保留；若打开后仍见旧页面，完全关闭 App 重开一次（Service Worker 缓存已升级为 `hlb-shell-v1.5`）。
- **1.5 → 1.4 回滚**：Android 不允许低 `versionCode` 直接覆盖，必须先卸载 1.5 再装旧版；卸载会清空本机数据，回滚前先在「数据健康 → GitHub 云同步」备份或导出数据包。旧包在 `../工作台App-1.4/` 与 `../工作台App-1.4.zip`。

## 二、1.5 更新内容

### 1. 设置页搜索与分区快速跳转
- 设置页顶部新增吸顶工具条：**搜索框 + 分区跳转胶囊**（外观 / 字体 / 卡片样式 / 可访问性 / 消息记录 / 启动页 / 镜像与创作 / GitHub 云同步 / 数据 / 关于，按实际分区生成）。
- 输入关键词实时过滤设置分区（支持空格分词、多词同时命中），被过滤分区的跳转胶囊同步隐藏；无结果时显示空态与「清空搜索」按钮。
- 搜索词在点击主题、字体、字号等设置引发重渲染后保留，不会刚点一下就把过滤清掉；从其他页面重新进入设置或点「返回」时自动清空。搜索框按 `Esc` 先清空、再失焦。
- 纯本页 DOM 过滤，不改任何设置值、不新增 `!important`；未搜索时设置页内容与交互与 1.4 完全一致。

### 2. GitHub 云同步令牌「仅本次会话记住」
- GitHub 云同步卡新增勾选项：**仅本次会话记住令牌（关闭 App / 浏览器后清除，需重新粘贴；适合公用设备）**。
- 勾选后 Token 改存 `sessionStorage`（键 `hlb:ghsync:token`），`localStorage` 里的持久配置（`hlb:ghsync:cfg`）只保留 `sessionOnly: true`，不再落 Token 字段；App/浏览器关闭后会话存储清空，下次打开需重新粘贴。
- 取消勾选后 Token 自动迁回 `localStorage` 并清理会话存储；「清除本机保存的 Token」同时清理两处。Token 仍不进「我的数据包」导出、也不会进入云端备份，帮助文案同步说明。

### 3. 继续拆分 `src/app.js` 巨石（P1 第二批）
- 新增 `src/app-pages.js`（约 1,180 行 / 79KB）：沿用 `app-rhythm.js` 的 ctx 注入范式，把**数据页**（`renderData`、仓库概况、范围筛选与页面渲染）和**文档/大纲页**（`renderLibrary`、阅读状态、收藏/大纲筛选与导出等）从 `app.js` 迁出，只导出 `renderLibrary / renderData` 两个入口。
- `app.js` 由 13,358 行 / 723,892 字节降到 **12,275 行 / 650,141 字节**（再减 1,083 行 / 74KB；相对 1.4 交付的 14,122 行累计减 1,847 行）。
- `highlight-app.html` 在 `app.js` 前加载 `src/app-pages.js`，`service-worker.js` SHELL 收录该文件；`design_tokens.cjs` 新增对 `app-pages.js` 的 `!important`/硬编码 hex 检查与脚本接线检查。

### 4. 版本同步
- `SW_VER=v1.5`、Service Worker 缓存 `hlb-shell-v1.5`、Gradle `versionCode 19 / versionName 1.5`；「我的」页关于卡与 APK 下载卡链接同步到 `工作台App-1.5-android.apk` / `交付/apk/工作台-android-1.5.apk`；打包脚本默认输出同步 1.5。

## 三、验证结果

- App 全量回归：`node verify/run-all.cjs --no-log` 共 **67 套全部通过**（0 失败）。
- 本轮新增/重点：`v1_5_polish.cjs` 25/0（设置搜索过滤、无结果空态、重渲染保留、Esc 清空、云同步 sessionOnly 存取/清除/迁回）、`design_tokens.cjs` 28/0（五主题 54 令牌一致、`!important` 不超基线、`app-pages.js` 接线与零硬编码色）、`smoke.cjs`、`v1_3_overview.cjs`、`v1_github_sync.cjs`、`v3_3_pool_calendar.cjs`、`w1_0_workbench.cjs`、`galaxy.cjs`、`version.cjs` 全部通过。
- 已知边界：本轮仍保持桌面 5 tab / 移动端 6 项底部导航不变；`app.js` 仍余设置页等大块待后续批次继续按 ctx 注入模式拆分；真实手机与 Obsidian 库的视觉/触感仍以你实际安装验收为准。设置搜索按分区可见文本匹配，极短关键词可能同时命中多个分区（属预期）。
