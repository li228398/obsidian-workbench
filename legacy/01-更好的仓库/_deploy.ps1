# 部署脚本：仅复制本插件的 3 个文件到精确目标目录。
# 安全约束（防止误删兄弟插件）：
#   - 不使用 Get-ChildItem 遍历任何用户目录去寻找目标；
#   - 目标路径从同目录 deploy-targets.json 读取（UTF-8，含中文不乱码）；
#   - 只做 Copy-Item 三文件，绝不 Remove-Item / 递归删除；
#   - 目标目录不存在时仅创建该目录本身（mkdir），不触碰父目录其它内容。
# 构建门禁：部署前校验 main.js 是否比 src 新；若不是则拒绝部署，强制先 build。

$ErrorActionPreference = "Stop"

# 本工程根目录 = 脚本所在目录（运行期 Unicode 路径，不受脚本文本编码影响）
$base = $PSScriptRoot

# 目标路径从 JSON 读取（UTF-8），避免脚本内联中文被 GBK 误读
$targetsFile = Join-Path $base "deploy-targets.json"
$targets = @()
if (Test-Path $targetsFile) {
	$json = Get-Content -Path $targetsFile -Encoding UTF8 -Raw | ConvertFrom-Json
	$targets = $json.targets
}

# ── 构建门禁：main.js 必须存在且比 src 目录新 ──
$mainJs = Join-Path $base "main.js"
if (-not (Test-Path $mainJs)) {
	Write-Host "DEPLOY_ABORT: main.js 不存在，请先运行 npm run build"
	exit 1
}
$mainTime = (Get-Item $mainJs).LastWriteTime
$srcDir = Join-Path $base "src"
$newestSrc = Get-ChildItem -Path $srcDir -Recurse -File -Include *.ts,*.css |
	Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($newestSrc -and $newestSrc.LastWriteTime -gt $mainTime) {
	Write-Host "DEPLOY_ABORT: src 有更新但 main.js 未重建（最新源: $($newestSrc.Name) @ $($newestSrc.LastWriteTime)）。请先运行 npm run build"
	exit 1
}
Write-Host "BUILD_GATE_OK"

$files = @("main.js", "styles.css", "manifest.json")

foreach ($t in $targets) {
	if (-not (Test-Path $t)) {
		New-Item -ItemType Directory -Path $t -Force | Out-Null
		Write-Host "CREATED DIR: $t"
	}
	foreach ($f in $files) {
		$src = Join-Path $base $f
		if (-not (Test-Path $src)) {
			Write-Host "SKIP (源缺失): $src"
			continue
		}
		Copy-Item -Path $src -Destination $t -Force
	}
	Write-Host "DEPLOYED: $t"
}
Write-Host "ALL DONE"
