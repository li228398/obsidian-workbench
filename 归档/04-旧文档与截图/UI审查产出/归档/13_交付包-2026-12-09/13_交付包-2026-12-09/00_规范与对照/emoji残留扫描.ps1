# 三插件 emoji / 字符图标残留扫描
#
# 用法：在 PowerShell 里直接跑本脚本（无需参数），或改成 -Roots 自行指定。
# 判定口径：只报「可能进 UI 的字符串」，跳过注释行；命中后人工确认是 UI 文案才改。
#   - emoji（含变体选择符）
#   - 字符图标：✕ ✂ ＋ ▸ ▾ ● ○ ★ ☆ ✓ ✗ ⇄ ← → ↕ ⋯ ⌄ ⌃ ✦
#
# 注意：`→` 在注释里大量出现，是数据流向说明，不属于残留；所以先剥注释再匹配。

param(
	[string[]]$Roots = @(
		'D:\A总和插件开发仓库\插件源码整合\腾讯开发新仓库变动插件\新仓库变动插件\src',
		'D:\A总和插件开发仓库\插件源码整合\腾讯开发高亮块插件\高亮块插件仓库\src',
		'D:\A总和插件开发仓库\插件源码整合\obsidian 大纲\大纲重复检测\plugin'
	),
	[string]$OutFile = ''
)

$emoji = '[\uD800-\uDBFF][\uDC00-\uDFFF]|[✕✂＋▸▾⋯★☆✓✗⇄⌄⌃✦➜➤]'
$results = @()

foreach ($root in $Roots) {
	if (-not (Test-Path $root)) { Write-Host "跳过（不存在）：$root" -ForegroundColor DarkGray; continue }
	$files = Get-ChildItem $root -Recurse -Include '*.ts','*.tsx','*.css' -File -ErrorAction SilentlyContinue |
		Where-Object { $_.FullName -notmatch 'node_modules|__tests__|\.d\.ts$|source-backup' }
	foreach ($f in $files) {
		$lines = [System.IO.File]::ReadAllLines($f.FullName)
		for ($i = 0; $i -lt $lines.Count; $i++) {
			$raw = $lines[$i]
			$t = $raw.Trim()
			# 跳过注释行（// /** * */ 单行注释）
			if ($t.StartsWith('//') -or $t.StartsWith('*') -or $t.StartsWith('/*')) { continue }
			# 去掉行尾注释后再判
			$code = $raw -replace '//.*$', ''
			if ($code -match $emoji) {
				$results += [pscustomobject]@{
					插件根 = Split-Path (Split-Path $root -Parent) -Leaf
					文件   = $f.FullName.Replace($root, '')
					行号   = $i + 1
					片段   = $t.Substring(0, [Math]::Min(120, $t.Length))
				}
			}
		}
	}
}

if ($results.Count -eq 0) {
	Write-Host "未发现 emoji / 字符图标残留。" -ForegroundColor Green
} else {
	$results | Format-List | Out-String -Width 200 | Write-Host
	Write-Host "合计 $($results.Count) 处，需逐条确认为 UI 文案后再改。" -ForegroundColor Yellow
}

if ($OutFile) {
	$results | ConvertTo-Json -Depth 3 | Set-Content -Path $OutFile -Encoding UTF8
	Write-Host "已写出：$OutFile"
}
