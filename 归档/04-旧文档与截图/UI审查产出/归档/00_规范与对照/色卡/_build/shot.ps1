$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$dir = "D:\A总和插件开发仓库\插件源码整合\豆包_UI审查产出-三插件视图\00_规范与对照\色卡"
$html = Join-Path $dir "_build\colorcard-v2.html"
$raw  = Join-Path $env:TEMP "colorcard_v2_raw.png"
$out  = Join-Path $dir "10-三插件双复合色-四季色卡-v2.png"
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

if (Test-Path -LiteralPath $raw) { Remove-Item -LiteralPath $raw -Force }

$uri = ([System.Uri]$html).AbsoluteUri
$ErrorActionPreference = "Continue"
& $edge --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 `
    --window-size=1240,2400 "--screenshot=$raw" $uri 2>&1 | Out-Null
$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $raw)) { throw "screenshot failed" }

# 裁掉底部空白（背景 #F4F2ED）
$bmp = [System.Drawing.Bitmap]::FromFile($raw)
$bgR = 244; $bgG = 242; $bgB = 237; $tol = 8
$lastRow = 0
for ($y = $bmp.Height - 1; $y -ge 0; $y--) {
    $hit = $false
    for ($x = 0; $x -lt $bmp.Width; $x += 3) {
        $c = $bmp.GetPixel($x, $y)
        if ([math]::Abs($c.R - $bgR) -gt $tol -or [math]::Abs($c.G - $bgG) -gt $tol -or [math]::Abs($c.B - $bgB) -gt $tol) {
            $hit = $true; break
        }
    }
    if ($hit) { $lastRow = $y; break }
}
$keepH = [math]::Min($bmp.Height, $lastRow + 26)
$rect = New-Object System.Drawing.Rectangle 0, 0, $bmp.Width, $keepH
$crop = $bmp.Clone($rect, $bmp.PixelFormat)
$crop.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$crop.Dispose(); $bmp.Dispose()
Write-Output "SAVED $out  ($($keepH)px)"
