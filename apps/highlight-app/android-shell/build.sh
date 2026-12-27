#!/usr/bin/env bash
# 高亮块 · 安卓 APK 构建（bash 版，和 build-apk.bat 等价）
set -e
export JAVA_HOME="/d/Android/android-dev/jdk17"
export ANDROID_SDK_ROOT="/d/Android/android-dev/android-sdk"
export ANDROID_HOME="$ANDROID_SDK_ROOT"
cd "$(dirname "$0")"

SRC="$(cd .. && pwd)/app"
DST="app/src/main/assets/public"
echo "[1/3] 同步 Web 资源 → $DST"
mkdir -p "$DST/src" "$DST/sample"
cp "$SRC/highlight-app.html" "$SRC/styles.css" "$SRC/service-worker.js" "$SRC/manifest.webmanifest" "$DST/"
cp "$SRC"/src/*.js "$DST/src/"
# 样例只打演示要用的两份：snapshot.full.json（老全文版兼容回归）与
# snapshot.plugin.nodocs.json（huge 档用例）是测试资产，不进包（省 ~1MB）
rm -f "$DST"/sample/*.json
cp "$SRC/sample/snapshot.json" "$SRC/sample/snapshot.plugin.json" "$DST/sample/"

echo "[2/3] 构建 debug APK"
./gradlew assembleDebug "$@"

echo "[3/3] 复制产物"
mkdir -p ../交付/apk
cp app/build/outputs/apk/debug/app-debug.apk "../交付/apk/高亮块-android-debug.apk"
echo "完成: $(cd ../交付/apk && pwd)/高亮块-android-debug.apk"
