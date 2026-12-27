# 高亮块 · 安卓原生壳（APK）工程

给「高亮块外部 App」套的**零依赖原生外壳**：WebView + 本地 http + SAF 目录授权。
目标只有一个——**选一次 Obsidian 仓库根目录，以后每次打开自动扫描 `高亮块镜像/snapshot.json`**，
不用再像 PWA 那样每次刷新重选文件。

## 为什么不直接用 Capacitor

Capacitor 需要 `node_modules`（@capacitor/android）+ 一堆 androidx 依赖，构建链更重；
本项目对原生的需求只有三件事：读 SAF 目录、起本地 http、染色状态栏。
所以用 framework API 直接写，**依赖为空**，断网也能出包，APK 也只有几 MB。

关键点：JS 侧仍然是 **Capacitor 契约**（`window.Capacitor.Plugins.Snapshot.*`），
由 `assets/public/src/native-bridge.js` 把 `__HLBNative` 包成 Promise API。
好处是 `app/src/app.js` 里早就为原生预留的 `isAndroid()/androidPick()/androidLoadAuthorized()`
**一行都不用改**；浏览器里 `__HLBNative` 不存在，桥接层直接 return，PWA 行为完全不变。

## 目录

```
apk-src/
├─ app/src/main/
│  ├─ java/com/highlightblock/reader/
│  │  ├─ MainActivity.java     WebView 容器、返回键、状态栏、本地服务启动
│  │  ├─ LocalServer.java      127.0.0.1:8971 静态服务 + /__hlb/snapshot.json
│  │  ├─ SnapshotBridge.java   __HLBNative 实现（getState/pickDirectory/loadSnapshot/bars）
│  │  └─ VaultScanner.java     SAF 目录递归找 snapshot.json（跳过 . 开头目录）
│  ├─ assets/public/           ← 由 ../app 同步而来，勿手改
│  ├─ res/                     图标（自适应）、主题、网络安全配置
│  └─ AndroidManifest.xml
├─ build-apk.bat               Windows 一键打包
├─ build.sh                    bash 版（等价）
└─ local.properties            sdk.dir（本机路径，不入库）
```

## 构建

```bat
build-apk.bat
```

产物：`../交付/apk/高亮块-android-debug.apk`（debug 签名，可直接侧载覆盖安装）。

环境（本机已就绪，路径写死在脚本里）：
- JDK 17：`D:\Android\android-dev\jdk17`
- Android SDK：`D:\Android\android-dev\android-sdk`（platform 34 / build-tools 34.0.0）
- Gradle 8.2.1：`gradle/wrapper` 指向 `D:\Android\android-dev\dl\gradle-8.2.1-all.zip`（离线）

## 三个必须知道的坑

1. **端口固定 8971**。`localStorage` 按 origin 隔离，端口一变「已读/喜欢/复制/养成」全丢。
   只有 8971 被占用时才退到随机端口（此时本机状态会看起来"清空"）。
2. **不能用 `file://` 加载**。`file://` 是不透明源：localStorage、service worker、fetch 都不可靠。
   所以宁可在 App 内起一个只监听 127.0.0.1 的 http 服务。
3. **中文路径**。AGP 默认拒绝含非 ASCII 的工程路径，已在 `gradle.properties` 里
   `android.overridePathCheck=true`；若某天 aapt2 报编码错误，把工程复制到纯 ASCII 路径构建后再拷回产物。

## 只读红线

- 只调用 `ContentResolver.openInputStream()`，**从不** `openOutputStream()`。
- 不申请任何存储权限（SAF 授权即可），不写 `高亮块镜像/`、不改 `snapshot.json`。
- 镜像仍是插件派生物，App 只读；本机状态（已读/喜欢/复制/养成）全部在 WebView localStorage。
