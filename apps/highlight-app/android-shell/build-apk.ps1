# 高亮块安卓壳一键构建（豆包工作）
# 纯 PowerShell 完成资源同步 + 离线 Gradle 编译（避开 Node 子进程/fs.cpSync 在本机运行时的崩溃）
# 用法：pwsh -ExecutionPolicy Bypass -File .\build-apk.ps1 [-Out <目标APK路径>]
param(
  [string]$Out = ''
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$webRoot = Split-Path $root -Parent
Set-Location $root

if (-not $Out) { $Out = Join-Path (Join-Path $webRoot '交付\apk') '工作台-android-1.7.apk' }

$javaHome = 'D:\Android\android-dev\jdk17'
$sdkHome = 'D:\Android\android-dev\android-sdk'
if (Test-Path $javaHome) { $env:JAVA_HOME = $javaHome }
$env:ANDROID_HOME = $sdkHome
$env:ANDROID_SDK_ROOT = $sdkHome

$sdkEsc = $sdkHome -replace '\\', '\\' -replace ':', '\:'
Set-Content -LiteralPath (Join-Path $root 'local.properties') -Value "sdk.dir=$sdkEsc`n" -Encoding ASCII -NoNewline

Write-Host '[1/3] 同步 Web 资源 → app/src/main/assets/public'
$dst = Join-Path $root 'app\src\main\assets\public'
if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dst | Out-Null

foreach ($f in @('highlight-app.html', 'styles.css', 'redesign.css', 'usage-pages.css', 'library-hub.css', 'galaxy.css', 'service-worker.js', 'manifest.webmanifest')) {
  $src = Join-Path $webRoot $f
  if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $dst -Force }
}
# src 平铺 JS
$dstSrc = Join-Path $dst 'src'
New-Item -ItemType Directory -Force -Path $dstSrc | Out-Null
Copy-Item -Path (Join-Path $webRoot 'src\*.js') -Destination $dstSrc -Force
# icons 全量复制（补齐旧构建脚本漏打包图标的问题）
$iconsSrc = Join-Path $webRoot 'icons'
if (Test-Path -LiteralPath $iconsSrc) {
  Copy-Item -LiteralPath $iconsSrc -Destination (Join-Path $dst 'icons') -Recurse -Force
}
# sample 只放演示样例（剔除超大测试夹具）
$dstSample = Join-Path $dst 'sample'
New-Item -ItemType Directory -Force -Path $dstSample | Out-Null
foreach ($sf in @('snapshot.json', 'snapshot.plugin.json', 'snapshot.demo.js')) {
  $p = Join-Path $webRoot ("sample\" + $sf)
  if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p -Destination $dstSample -Force }
}

Write-Host '[2/3] 编译 assembleDebug（离线模式）'
$javaExe = Join-Path $env:JAVA_HOME 'bin\java.exe'
if (-not (Test-Path -LiteralPath $javaExe)) { $javaExe = 'java' }
$wrapperJar = Join-Path $root 'gradle\wrapper\gradle-wrapper.jar'
& $javaExe -classpath $wrapperJar '-Dorg.gradle.appname=gradlew' org.gradle.wrapper.GradleWrapperMain assembleDebug --offline '--console=plain' '-Dorg.gradle.jvmargs=-Xmx2048m'
if ($LASTEXITCODE -ne 0) { throw "Gradle 编译失败（exit=$LASTEXITCODE）" }

Write-Host "[3/3] 复制 APK → $Out"
New-Item -ItemType Directory -Force -Path (Split-Path $Out -Parent) | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'app\build\outputs\apk\debug\app-debug.apk') -Destination $Out -Force
$size = (Get-Item -LiteralPath $Out).Length
Write-Host "APK 就绪：$Out（$size 字节）"
