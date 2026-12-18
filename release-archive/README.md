<!-- 豆包工作：本地稳定版安装包统一归档目录；插件运行时不读取本目录。 -->
# 发布归档

稳定版插件包统一放在本目录，避免在仓库外层生成多个发布文件夹。

- 打包命令：`npm run release:snapshot -- --verified --note "版本说明"`
- 包内容：`manifest.json`、`main.js`、`styles.css`、`assets/`、`fonts/`
- 归档日志：`release-log.jsonl`，记录版本、提交哈希、分支、时间、包大小与备注。
- zip 与 jsonl 仅保留在本机，不提交 Git；目录说明纳入版本库。

安装时解压 zip，将其中文件放入测试库或目标库的 `.obsidian/plugins/obsidian-workbench/`，不要覆盖已有 `data.json`。
