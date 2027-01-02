@echo off
setlocal EnableExtensions
title Workbench App APK Installer 1.6

set "ADB="
where adb >nul 2>&1 && set "ADB=adb"
if not defined ADB if exist "D:\Android\android-dev\android-sdk\platform-tools\adb.exe" set "ADB=D:\Android\android-dev\android-sdk\platform-tools\adb.exe"
if not defined ADB if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"

echo ============================================================
echo  Workbench App 1.6 (Workbench Companion) - APK Install
echo ============================================================

if not defined ADB (
  echo [ERROR] adb.exe not found. Install Android Platform Tools first,
  echo         or copy the .apk to your phone and tap to install directly.
  pause
  exit /b 1
)

set "APK="
for %%f in ("%~dp0*.apk") do if not defined APK set "APK=%%f"
if not defined APK (
  echo [ERROR] No .apk file found next to this script:
  echo         %~dp0
  pause
  exit /b 1
)
echo Found APK: %APK%

"%ADB%" devices -l
"%ADB%" get-state >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] No phone connected via ADB. Please:
  echo   1. Plug in your Xiaomi phone with a USB cable.
  echo   2. Settings -^> My device -^> Detailed info -^> tap OS/MIUI version 7 times to unlock Dev mode.
  echo   3. Settings -^> Additional settings -^> Developer options -^> enable USB debugging.
  echo   4. Tap "Allow" on the phone USB debugging prompt, then run this script again.
  echo.
  echo Tip: You can also copy the .apk file to your phone and tap it in File Manager to install.
  pause
  exit /b 1
)

echo Installing (keep app data via adb install -r)...
"%ADB%" install -r "%APK%"
if errorlevel 1 (
  echo [ERROR] Install failed. If signature conflict occurs, export backup or run cloud backup first,
  echo         uninstall old app, then run this script again.
  pause
  exit /b 1
)
echo [OK] Installed successfully! Version 1.6 (versionCode 20).
echo Desktop icon name: Workbench (Gong Zuo Tai). Bottom tabs: Data / Timeline / Docs and Outline / Health / Me (Calendar opens from Data or drawer).
pause
