# 预览包构建脚本：生成 当前版/ 与 参考版/ 的三个插件 HTML
# 用法：pwsh -File build.ps1
$ErrorActionPreference = 'Stop'
$pkg = Split-Path -Parent $MyInvocation.MyCommand.Path

$plugins = @(
  @{ id = '03'; title = '03 超级大纲'; file = '03-超级大纲.html'; extra = @() },
  @{ id = '02'; title = '02 高亮块';   file = '02-高亮块.html';   extra = @('02-injected.css') },
  @{ id = '01'; title = '01 更好的仓库'; file = '01-更好的仓库.html'; extra = @() }
)

$tpl = @'
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>__TITLE__ · __VERLABEL__ · HTML 预览包</title>
<link rel="stylesheet" href="../assets/css/obsidian-shim.css">
__CSSLINKS__
</head>
<body class="theme-light">
<script src="../assets/js/icons.js"></script>
<script src="../assets/js/data.js"></script>
<script src="../assets/js/engine.js"></script>
<script src="../assets/js/parts-__ID__.js"></script>
<script src="../assets/js/views-__ID__.js"></script>
<script>
  PV.init({ plugin: "__ID__", version: "__VER__", title: "__TITLE__" });
</script>
</body>
</html>
'@

foreach ($ver in @('current', 'ref')) {
  $dir = Join-Path $pkg ($(if ($ver -eq 'ref') { '参考版' } else { '当前版' }))
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  foreach ($p in $plugins) {
    $links = @("<link rel=`"stylesheet`" href=`"../assets/css/$($p.id)-styles.css`">")
    foreach ($e in $p.extra) { $links += "<link rel=`"stylesheet`" href=`"../assets/css/$e`">" }
    if ($ver -eq 'ref') {
      $refFile = Join-Path $pkg "assets\css\ref-$($p.id).css"
      if (Test-Path -LiteralPath $refFile) {
        $links += "<link rel=`"stylesheet`" href=`"../assets/css/ref-$($p.id).css`">"
      }
    }
    $html = $tpl.Replace('__TITLE__', $p.title).Replace('__ID__', $p.id).Replace('__VER__', $ver).Replace('__VERLABEL__', $(if ($ver -eq 'ref') { '参考版' } else { '当前版' })).Replace('__CSSLINKS__', ($links -join "`n"))
    Set-Content -LiteralPath (Join-Path $dir $p.file) -Value $html -Encoding utf8
    Write-Output ("写出 {0}\{1}" -f (Split-Path $dir -Leaf), $p.file)
  }
}
Write-Output '完成'
