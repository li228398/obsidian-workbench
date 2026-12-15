param([string]$In, [string]$Out, [int]$Width, [string]$Bg = "243,246,248", [int]$Pad = 0)
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile($In)
$w = [Math]::Min($Width, $src.Width)
$h = $src.Height
$rect = New-Object System.Drawing.Rectangle 0, 0, $src.Width, $h
$data = $src.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$stride = $data.Stride
$bytes = New-Object byte[] ($stride * $h)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
$src.UnlockBits($data)

$bgParts = $Bg.Split(',') | ForEach-Object { [int]$_ }
$last = $h - 1
for ($y = $h - 1; $y -ge 0; $y--) {
    $rowStart = $y * $stride
    $found = $false
    for ($x = 0; $x -lt $w; $x++) {
        $i = $rowStart + $x * 4
        $b = $bytes[$i]; $g = $bytes[$i + 1]; $r = $bytes[$i + 2]
        if ([Math]::Abs($r - $bgParts[0]) -gt 3 -or [Math]::Abs($g - $bgParts[1]) -gt 3 -or [Math]::Abs($b - $bgParts[2]) -gt 3) { $found = $true; break }
    }
    if ($found) { $last = $y; break }
}
$cropH = [Math]::Min($h, $last + 1 + $Pad)
$dest = New-Object System.Drawing.Bitmap $w, $cropH
$g2 = [System.Drawing.Graphics]::FromImage($dest)
$g2.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $w, $cropH), (New-Object System.Drawing.Rectangle 0, 0, $w, $cropH), [System.Drawing.GraphicsUnit]::Pixel)
$g2.Dispose()
$dest.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$dest.Dispose(); $src.Dispose()
"$Out -> ${w}x${cropH}"
