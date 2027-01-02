# 工作台 App（原高亮块 App）· 开发与验证入口（豆包工作）

> **当前版本指针**：最新稳定交付 **1.5（2027-01-02）**。功能说明、快速入口、APK / zip 链接、验证结果与已知边界，一律以 [`交付/工作台App-1.5/README.md`](./交付/工作台App-1.5/README.md) 为准。
>
> 本 README 只保留「当前版本指针 + 怎么打开 + 怎么验证 + 目录约定」，不再复制各版本更新明细或历史指标（防止版本升级后这里变成过期口径）。历史版本说明见 `交付/工作台App-<版本>/README.md`。

## 一、怎么打开

- **网页 / 桌面（推荐）**：在 `apps/highlight-app` 目录运行 `node tools/serve.cjs 4188`，浏览器打开 `http://127.0.0.1:4188/`；也可把整个目录放进任意静态托管。
- **直接双击（file://）**：打开 `highlight-app.html` 即可（演示快照内嵌在 `sample/snapshot.demo.js`，不受本地 fetch 限制）。
- **入口页**：`index.html`（保留 query / hash 参数跳到 App 本体）；`highlight-app.html` 是 App 本体，APK 壳同样加载它。
- **安卓安装包 / 交付包**：见最新交付目录 [`交付/工作台App-1.5/`](./交付/工作台App-1.5/)（APK、zip、一键安装 bat、SHA-256 与回滚说明都以该目录 README 为准）。
- **数据只读**：App 只读取 `高亮块镜像/snapshot.json`（或演示快照），不修改、不删除、不写回镜像目录；本机草稿 / 草稿库 / 星图书签 / 云同步配置存本地。

## 二、怎么验证（App 回归）

在 `apps/highlight-app` 目录执行：

```bash
node verify/run-all.cjs                # 全量：自动发现 verify/*.cjs（排除 runner 自身）逐套执行
node verify/run-all.cjs v3_2 draft     # 只跑文件名包含关键词的脚本
node verify/run-all.cjs --list         # 先看会跑哪些脚本
node verify/run-all.cjs --bail         # 遇失败立即停止
node verify/run-all.cjs --verbose      # 实时透传每个脚本输出
node verify/run-all.cjs --timeout=240000
node verify/run-all.cjs --log=reports/my-run.log   # 默认写 reports/verify-last-run.log（*.log 已被 gitignore）
```

- **单套排查**：`node verify/<脚本名>.cjs`（例如 `node verify/version.cjs`）；失败时 runner 会打印该脚本输出尾部与退出码，兜底日志在 `reports/verify-last-run.log`。
- **新增回归**：直接把 `verify/<name>.cjs` 放进 `verify/`，runner 会自动收录，无需改清单；脚本失败请用非 0 退出码（`process.exit(fail ? 1 : 0)`）。
- **时间夹具 helper**：凡涉及「今天 / 凌晨 / 最近几小时 / ADB dumpsys 时间」的夹具，统一 `require('./helpers/time.cjs')`（`verify/helpers/time.cjs`）的 `pastWindow()` / `localStr()`，禁止写死 `dayStart + 8h` 这类未来时间（清晨或刚过零点跑会假失败）。参考 `verify/v3_2_usage_rhythm.cjs`，helper 自身由 `verify/time_fixture.cjs` 护栏。
- **README 防漂移**：`verify/readme_pointer.cjs` 会检查本 README 是否指向最新交付目录、是否仍给出 `verify/run-all.cjs`、是否保持精简，并核对 `SW_VER` 与最新交付目录同版本、交付目录内入口页面与 APK 齐全。
- **设计令牌护栏**：`verify/design_tokens.cjs` 检查五套主题在 `redesign.css` 的语义令牌键集完全一致（54 项，核心令牌齐全），并要求各样式表 `!important` 数量只减不增（新增页面样式表保持 0）。
- **版本口径**：`verify/version.cjs` 统一解析/比较 `SW_VER` 与 Service Worker 缓存版本，并断言当前版本不低于历史线；改版本时同步 `src/app.js` 的 `SW_VER` 与 `service-worker.js` 的 `CACHE`，再按交付流程更新 `交付/工作台App-<版本>/` 与本 README 的当前版本指针。

## 三、目录约定

| 路径 | 用途 |
|---|---|
| `src/` | App 源码（`app.js` 主体、`app-rhythm.js` 屏幕节律/插件使用页面胶水层、`app-pages.js` 数据页与文档/大纲页渲染层，以及 `contract.js` / `views.js` / `docview.js` / `export.js` / `jump.js`、`rhythm-store.js`、`screentime.js`、`native-bridge.js` 等） |
| `highlight-app.html` / `index.html` | App 本体与入口跳转页 |
| `styles.css` / `redesign.css` / `usage-pages.css` / `galaxy.css` / `library-hub.css` | 主题、组件与页面样式 |
| `service-worker.js` / `manifest.webmanifest` / `icons/` | PWA 离线缓存与图标 |
| `sample/` | 演示快照（`snapshot.json` + 内嵌 `snapshot.demo.js`） |
| `verify/` | 全量回归脚本、`helpers/time.cjs` 时间夹具 helper、`run-all.cjs` 统一 runner |
| `交付/` | 各版本交付目录（含 APK、zip、网页副本、交付说明与历史回滚包）；`交付/工作台App-<版本>/README.md` 是该版本口径真源 |
| `android-shell/` | 原生 APK 壳工程（离线 Gradle 构建见 `android-shell/build-apk.ps1`） |
| `tools/` | 本地静态服务等辅助脚本 |

## 四、开发约束

- 样式优先复用既有主题语义令牌（`--bg` / `--card` / `--text` / `--accent` 等），新增样式保持 0 `!important`、移动端触控目标 ≥ 40–44px（行内 ≥ 28px）、窄屏 390px 无横向溢出。
- 外部文本（块标题、摘要、主题名、标签等）拼进 `innerHTML` 前必须走 `esc()`；转义回归见 `verify/v1_4_polish_esc.cjs`。
- 每次改动 App 源码或回归脚本后，运行 `node verify/run-all.cjs` 全绿再提交；提交产物与日志遵守仓库 `.gitignore`（`*.log`、根目录 APK 副本、历史归档 zip 不进 Git）。
