# Render each atlas view page to PNG with headless Edge (ASCII-only on purpose:
# Windows PowerShell 5.1 reads UTF-8-without-BOM as ANSI and breaks on CJK quotes)
$ErrorActionPreference = 'Stop'
$base = 'D:\A总和插件开发仓库\插件源码整合\工作台-三插件合一\设计图集\2026-12-15-全视图图集'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$views = Get-ChildItem -LiteralPath "$base\views" -Filter *.html | Sort-Object Name
$ok = 0
$fail = New-Object System.Collections.ArrayList
foreach ($f in $views) {
  $out = Join-Path "$base\png" ($f.BaseName + '.png')
  $url = ([System.Uri]("$base\views\" + $f.Name)).AbsoluteUri
  & $edge --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1360,1000 --screenshot="$out" $url 2>$null | Out-Null
  if (Test-Path -LiteralPath $out) { $ok++ } else { [void]$fail.Add($f.Name) }
  Start-Sleep -Milliseconds 100
}
Write-Output ("rendered {0} / {1}" -f $ok, $views.Count)
if ($fail.Count -gt 0) { Write-Output ("failed: " + ($fail -join ', ')) }