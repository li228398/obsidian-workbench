@echo off
chcp 65001 >nul
rem ============================================================
rem  高亮块 · 安卓 APK 一键打包
rem  做的事：把 Web App 整包同步进 assets/public → 构建 debug APK → 复制到 交付\apk\
rem  依赖：本机 D:\Android\android-dev\ 下的 jdk17 与 android-sdk（改路径即可）
rem ============================================================
set "JAVA_HOME=D:\Android\android-dev\jdk17"
set "ANDROID_SDK_ROOT=D:\Android\android-dev\android-sdk"
set "ANDROID_HOME=%ANDROID_SDK_ROOT%"
cd /d "%~dp0"

echo [1/3] Sync Web assets to assets\public ...
if not exist "app\src\main\assets\public\src" mkdir "app\src\main\assets\public\src"
if not exist "app\src\main\assets\public\sample" mkdir "app\src\main\assets\public\sample"
copy /Y "..\app\highlight-app.html"    "app\src\main\assets\public\" >nul
copy /Y "..\app\styles.css"            "app\src\main\assets\public\" >nul
copy /Y "..\app\service-worker.js"     "app\src\main\assets\public\" >nul
copy /Y "..\app\manifest.webmanifest"  "app\src\main\assets\public\" >nul
copy /Y "..\app\src\*.js"              "app\src\main\assets\public\src\" >nul
rem 样例只打演示要用的两份（*.full.json / *.nodocs.json 是测试资产，不进包）
if exist "app\src\main\assets\public\sample" del /Q "app\src\main\assets\public\sample\*.json"
copy /Y "..\app\sample\snapshot.json"        "app\src\main\assets\public\sample\" >nul
copy /Y "..\app\sample\snapshot.plugin.json" "app\src\main\assets\public\sample\" >nul

echo [2/3] Build debug APK ...
call gradlew.bat assembleDebug
if errorlevel 1 goto fail

echo [3/3] Copy artifact ...
if not exist "..\交付\apk" mkdir "..\交付\apk"
copy /Y "app\build\outputs\apk\debug\app-debug.apk" "..\交付\apk\高亮块-android-debug.apk" >nul
echo.
echo DONE: %~dp0..\交付\apk\高亮块-android-debug.apk
goto end
:fail
echo BUILD FAILED - see log above.
:end
pause
