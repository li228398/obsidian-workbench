# Plugin Backup Script
# 用途：备份插件包和源代码快照到 plugin-history-backup
# 目录结构：
#   plugin-history-backup/
#   ├── CHANGELOG.md
#   └── 2026-06-22/                          # 日期文件夹
#       ├── b4dc5b2-175100/                  # 插件包（按 hash-时间）
#       ├── source-snapshot/                 # 源代码快照（按日期）
#       │   ├── b4dc5b2.zip                  # Git 归档
#       │   └── modified-files.txt           # 未提交修改
#       └── daily-source/                    # 当天最后一次源代码
#           └── source-20260622-175100.zip

param(
    [switch]$SkipSnapshot = $false,
    [switch]$DailyOnly = $false
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$sourceDir = Join-Path $repoRoot "Obsidian插件包"
$historyRoot = Join-Path (Split-Path -Parent $repoRoot) "plugin-history-backup"
$gitExe = "C:\Program Files\Git\bin\git.exe"

# 颜色输出
function Write-ColorOutput($color, $msg) { Write-Host $msg -ForegroundColor $color }

# 检查
if (-not (Test-Path $sourceDir)) {
    Write-ColorOutput Red "Error: Obsidian插件包 not found"
    exit 1
}

if (-not (Test-Path $historyRoot)) {
    New-Item -ItemType Directory -Path $historyRoot -Force | Out-Null
}

# 获取 Git 信息
$gitHash = & $gitExe rev-parse --short HEAD 2>$null
if ($LASTEXITCODE -ne 0) { $gitHash = "unknown" }

$gitLog = & $gitExe log -1 --format="%s" 2>$null
if ($LASTEXITCODE -ne 0) { $gitLog = "no commit" }

# 识别提交类型
if ($gitLog -match "^(feat|fix|refactor|style|perf|test|docs|chore|ci|revert|rules|config|workflow)") {
    $commitType = $matches[1]
} else {
    $commitType = "other"
}

# 业务分类
if ($gitLog -match "^(rules|config)") {
    $businessCategory = "规则更新"
} elseif ($gitLog -match "^(feat|fix|refactor|style|perf)") {
    $businessCategory = "插件修改"
} else {
    $businessCategory = "其它"
}

# 准备目录
$now = Get-Date
$dateStr = $now.ToString("yyyy-MM-dd")
$timestamp = $now.ToString("HHmmss")
$dateDir = Join-Path $historyRoot $dateStr

if (-not (Test-Path $dateDir)) {
    New-Item -ItemType Directory -Path $dateDir -Force | Out-Null
}

# ========== 1. 备份插件包 ==========
if (-not $DailyOnly) {
    Write-ColorOutput Cyan "[1/4] 备份插件包..."
    $backupDir = Join-Path $dateDir "${gitHash}-${timestamp}"
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
    Copy-Item -Path (Join-Path $sourceDir "*") -Destination $backupDir -Force

    # 读取版本
    $manifestPath = Join-Path $backupDir "manifest.json"
    $version = "unknown"
    if (Test-Path $manifestPath) {
        try {
            $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json -ErrorAction SilentlyContinue
            $version = $manifest.version
        } catch {}
    }

    # 写入 README
    $readmeContent = @"
Plugin Package Backup
========================
Version: $version
Git Commit: $gitHash
Commit Type: $commitType
Business Category: $businessCategory
Commit Message: $gitLog
Backup Time: $($now.ToString("yyyy-MM-dd HH:mm:ss"))
"@
    $readmeContent | Out-File (Join-Path $backupDir "README.txt") -Encoding utf8
    Write-ColorOutput Green "  ✓ 插件包: $backupDir"
}

# ========== 2. 源代码快照（按 hash） ==========
$snapshotDir = Join-Path $dateDir "source-snapshot"
if (-not (Test-Path $snapshotDir)) {
    New-Item -ItemType Directory -Path $snapshotDir -Force | Out-Null
}

$gitExportFile = Join-Path $snapshotDir "${gitHash}.zip"
$gitCmd = "& `"$gitExe`" archive --format=zip --output `"$gitExportFile`" HEAD 2>`$null"
Invoke-Expression $gitCmd

if (Test-Path $gitExportFile) {
    Write-ColorOutput Green "  ✓ 源代码快照: $gitExportFile"
}

# 记录未提交的修改
$gitStatus = & $gitExe status --porcelain 2>$null
if ($gitStatus) {
    $modifiedFile = Join-Path $snapshotDir "modified-files.txt"
    $gitStatus | Out-File $modifiedFile -Encoding utf8
    Write-ColorOutput Yellow "  ! 警告：有未提交修改，已记录到 modified-files.txt"
}

# ========== 3. 当天最后一次源代码（独立目录） ==========
$dailySourceDir = Join-Path $dateDir "daily-source"
if (-not (Test-Path $dailySourceDir)) {
    New-Item -ItemType Directory -Path $dailySourceDir -Force | Out-Null
}

# 覆盖当天的最新源代码（每次备份都更新）
$dailyFile = Join-Path $dailySourceDir "source-${dateStr}-${timestamp}.zip"
$gitCmdDaily = "& `"$gitExe`" archive --format=zip --output `"$dailyFile`" HEAD 2>`$null"
Invoke-Expression $gitCmdDaily

# 同时保存"最新"软链接（复制最新版本）
$latestFile = Join-Path $dailySourceDir "latest.zip"
if (Test-Path $dailyFile) {
    Copy-Item $dailyFile $latestFile -Force
}

# 记录当天的最新源代码信息
$dailyInfoFile = Join-Path $dailySourceDir "latest-info.txt"
$dailyInfo = @"
Latest Source Code Snapshot
============================
Date: $dateStr
Time: $timestamp
Git Commit: $gitHash
Commit Type: $commitType
Business Category: $businessCategory
Commit Message: $gitLog
Version: $version
File: source-${dateStr}-${timestamp}.zip
"@
$dailyInfo | Out-File $dailyInfoFile -Encoding utf8 -Force

# 清理当天旧的 latest.zip 之外的历史 daily source（只保留最新 3 个）
$dailyFiles = Get-ChildItem $dailySourceDir -Filter "source-${dateStr}-*.zip" | Sort-Object LastWriteTime -Descending
if ($dailyFiles.Count -gt 3) {
    $dailyFiles | Select-Object -Skip 3 | Remove-Item -Force
    Write-ColorOutput Yellow "  ! 已清理当天过期快照（保留最新 3 个）"
}

Write-ColorOutput Green "  ✓ 当天最新源代码: $dailyFile"

# ========== 4. 更新 CHANGELOG ==========
$changelogPath = Join-Path $historyRoot "CHANGELOG.md"
$entry = @"
## $dateStr [$businessCategory]

### ${timestamp} - $gitHash [$commitType]
- Version: $version
- Commit: $gitHash
- Type: $commitType
- Category: $businessCategory
- Message: $gitLog
- Plugin Package: $dateStr\${gitHash}-${timestamp}\
- Source Snapshot: $dateStr\source-snapshot\${gitHash}.zip
- Daily Latest: $dateStr\daily-source\latest.zip
"@

if (Test-Path $changelogPath) {
    $existingContent = Get-Content $changelogPath -Raw -Encoding utf8
    $newContent = $entry + "`n`n" + $existingContent
} else {
    $newContent = "# Plugin History Changelog`n`n" + $entry
}

$newContent | Out-File $changelogPath -Encoding utf8
Write-ColorOutput Green "  ✓ CHANGELOG.md 已更新"

# 总结
Write-Host ""
Write-ColorOutput Cyan "========== 备份完成 =========="
Write-Host "  日期: $dateStr"
Write-Host "  提交: $gitHash [$commitType]"
Write-Host "  分类: $businessCategory"
Write-Host "  版本: $version"
Write-Host ""
Write-ColorOutput Yellow "📁 备份位置:"
Write-Host "  - 插件包: $dateStr\${gitHash}-${timestamp}\"
Write-Host "  - 源代码快照: $dateStr\source-snapshot\${gitHash}.zip"
Write-Host "  - 当天最新: $dateStr\daily-source\latest.zip"
