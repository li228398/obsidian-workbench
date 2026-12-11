# 工作台仓一键推送（不重试、不改写历史）
# 用法：
#   .\scripts\push.ps1                                   # 已有 origin，直接推
#   .\scripts\push.ps1 -RemoteUrl "git@github.com:li228398/xxx.git"   # 首次接远端并推

param(
  [string]$RemoteUrl
)

$ErrorActionPreference = 'Stop'
$git = 'C:\Program Files\Git\cmd\git.exe'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

if (-not (Test-Path (Join-Path $repo '.git'))) {
  Write-Error "这里不是 git 仓库：$repo"
  exit 1
}

if ($RemoteUrl) {
  $existing = & $git remote get-url origin 2>$null
  if ($LASTEXITCODE -eq 0 -and $existing) {
    if ($existing -ne $RemoteUrl) { Write-Error "origin 已存在且不同：$existing；如确要改，请手动 git remote set-url origin <url>" ; exit 1 }
  } else {
    & $git remote add origin $RemoteUrl
    Write-Host "已接远端 origin = $RemoteUrl"
  }
}

$url = & $git remote get-url origin 2>$null
if ($LASTEXITCODE -ne 0 -or -not $url) {
  Write-Error "还没有 origin。先在 GitHub 建空仓，再跑：.\scripts\push.ps1 -RemoteUrl `"git@github.com:li228398/<repo>.git`""
  exit 1
}

& $git push -u origin main
if ($LASTEXITCODE -ne 0) { Write-Error "推送失败，上面是 git 的原始输出。未做任何重试或改写。"; exit $LASTEXITCODE }

$hash = & $git rev-parse --short HEAD
$branch = & $git rev-parse --abbrev-ref HEAD
$ahead = & $git rev-list --count "origin/main..HEAD"
Write-Host ""
Write-Host "分支 $branch / 远端 $url"
Write-Host "最新提交 $hash / 未推送 $ahead"
