# 探测脚本：检查各目标 main.js / styles.css 是否含关键符号。
# 所有路径写死为精确 D 盘路径，不遍历用户目录。

$src  = 'D:\A总和插件开发仓库\插件源码整合\腾讯开发新仓库变动插件\新仓库变动插件'
$test = 'D:\A总和插件开发仓库\obsidian 笔记和高亮块测试库\.obsidian\plugins\vault-changelog'
$mobi = 'D:\A总和插件开发仓库\移动端便捷复制插件包\vault-changelog'

function Check-Symbol($dir, $label) {
    Write-Host "== $label =="
    if (-not (Test-Path $dir)) { Write-Host "NO_DIR: $dir"; return }
    $mj = Join-Path $dir 'main.js'
    $sc = Join-Path $dir 'styles.css'
    if (Test-Path $mj) { (Select-String -Path $mj -Pattern 'vc-bs-folder-body').Count } else { Write-Host 'NO main.js' }
    if (Test-Path $sc) { (Select-String -Path $sc -Pattern 'vc-bookshelf-root').Count } else { Write-Host 'NO styles.css' }
}

Check-Symbol $test '测试库 (目标1)'
Check-Symbol $mobi '移动端包 (目标2)'
Check-Symbol $src  '新建产物 (源)'
Write-Host 'PROBE DONE'
