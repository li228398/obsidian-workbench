// 插件身份（M2-3）
//
// 只有一个事实：插件 id。它出现在 manifest.json、备份目录 `.obsidian/plugins/<id>/`、
// 以及搬迁件问 `plugin.manifest.id` 的地方。代码里要它时从这里取，别再各写一遍字面量。

export const PLUGIN_ID = "obsidian-workbench";
