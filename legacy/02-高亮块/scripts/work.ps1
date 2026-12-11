# Complete Workflow Script v4 (ASCII-safe for PowerShell 5)
# Usage: .\scripts\work.ps1 -Message "commit message"

param([string]$Message = "", [switch]$SkipBackup = $false)
$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$gitExe = "C:\Program Files\Git\bin\git.exe"

function C($color, $msg) { Write-Host $msg -ForegroundColor $color }
function S($title) { Write-Host ""; C Cyan "=========================================="; C Cyan ("  " + $title); C Cyan "==========================================" }

S "Workflow Automation v4.0"

# 1. Git Status
S "[1/5] Check Git Status"
$gitChanges = & $gitExe status --porcelain
if ($gitChanges) { C Yellow "  ! Found changes:"; Write-Host $gitChanges } else { C Green "  OK Working tree clean" }
Write-Host ""
C Gray "  Recent 5 commits:"
$recentLog = & $gitExe log --oneline -5
foreach ($line in $recentLog) { Write-Host ("    " + $line) -ForegroundColor Gray }

# 2. Backup
S "[2/5] Backup Plugin"
if (-not $SkipBackup) {
    $sourceDir = Join-Path $repoRoot "Obsidian插件包"
    if (Test-Path $sourceDir) {
        & (Join-Path $PSScriptRoot "backup-plugin.ps1")
        if ($LASTEXITCODE -ne 0) { C Red "  X Backup failed" }
    } else { C Yellow "  ! Skip (package not found)" }
} else { C Yellow "  ! Skipped" }

# 3. Commit
S "[3/5] Commit to Git"
$commitMessage = if ($Message) { $Message } else { "chore(workflow): auto commit" }
& $gitExe add -A
$commitResult = & $gitExe commit -m "$commitMessage" --no-verify 2>&1
if ($LASTEXITCODE -eq 0) { C Green "  OK Commit success"; Write-Host ("    " + $commitMessage) -ForegroundColor Gray }
elseif ($commitResult -match "nothing to commit") { C Yellow "  ! Nothing to commit" }
else { C Red "  X Commit failed"; Write-Host $commitResult }

# 4. Memory
S "[4/5] Update Memory"
$today = Get-Date -Format "yyyy-MM-dd"
$todayLog = Join-Path $repoRoot ("memory\" + $today + ".md")
$memoryFile = Join-Path $repoRoot "memory\MEMORY.md"
if (Test-Path $todayLog) { $logSize = (Get-Item $todayLog).Length; C Green ("  OK Today log exists (" + $logSize + " bytes)") }
else { C Yellow "  ! Today log not found, creating..."; New-Item -ItemType File -Path $todayLog -Force | Out-Null; ("## " + $today + " Working Log") | Out-File $todayLog -Encoding utf8; C Green "  > Empty log created" }
C Green ("  OK Memory: " + $memoryFile)
C Green ("  OK Today: " + $todayLog)

# 5. Summary
S "[5/5] Summary"
$gitHash = & $gitExe rev-parse --short HEAD 2>$null
$gitLog = & $gitExe log -1 --format="%s" 2>$null
Write-Host ("  Commit: " + $gitHash) -ForegroundColor Gray
Write-Host ("  Message: " + $gitLog) -ForegroundColor Gray
$historyRoot = Join-Path (Split-Path -Parent $repoRoot) "plugin-history-backup"
Write-Host ""
C Yellow "Locations:"
Write-Host ("  Backup: " + $historyRoot + "\" + $today + "\") -ForegroundColor Gray
Write-Host ("  Daily Source: " + $historyRoot + "\" + $today + "\daily-source\latest.zip") -ForegroundColor Gray
Write-Host ("  CHANGELOG: " + $historyRoot + "\CHANGELOG.md") -ForegroundColor Gray
S "OK Workflow Complete"
