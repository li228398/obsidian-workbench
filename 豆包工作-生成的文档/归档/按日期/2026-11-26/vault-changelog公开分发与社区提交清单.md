# 三插件公开分发与社区提交清单

日期：2026-11-26

## 结论

- 三个私有仓保持不动；三个独立公开分发仓作为社区分发源，版本统一 `1.0.0`，标签统一 `1.0.0`。
- `li228398/vault-changelog-public` 已建好并推送：`main` = `e3f16d5c`，标签 `1.0.0` 已在远端。
- 高亮块 `li228398/obsidian-highlight-blocks-public` 已推送：`main` = `6a85ee9b`，标签 `1.0.0` 已在远端。

- 超级大纲 `li228398/heading-super-detector-public` 已推送：`main` = `c337849d`，标签 `1.0.0` 已在远端（用户把仓库名从原计划的 `heading-duplicate-detector-public` 改成了这个）。

## 三个仓的当前状态

- `li228398/vault-changelog-public`：`main` = `e3f16d5c`，标签 `1.0.0`。
- `li228398/obsidian-highlight-blocks-public`：`main` = `6a85ee9b`，标签 `1.0.0`。
- `li228398/heading-super-detector-public`：`main` = `c337849d`，标签 `1.0.0`。

## 下一步

- 三个分发仓代码与标签均已就绪；社区 PR 暂不提交，等用户确认。
- 用户确认后，按下面各节的 Release 内容与 PR 条目分别操作。

## Release 内容（标签 `1.0.0`）

标题：`1.0.0`

正文：

```text
首个公开发布版本。包含本地变动追踪、更好的仓库看板、阅读画像、读书日历、版本历史与 diff、时间旅行、导出与增量暂存区等能力。
```

附件：`main.js`、`manifest.json`、`styles.css`

## 社区 PR 条目

在 `obsidianmd/obsidian-releases` 的 `community-plugins.json` 新增：

```json
{
  "id": "vault-changelog",
  "name": "更好的仓库",
  "author": "li228398",
  "description": "类 git 的本地变动追踪 + 类图书馆的笔记整理：仓库变动、借阅、阅读画像一体。",
  "repo": "li228398/vault-changelog-public"
}
```

## 高亮块 Release 与 PR 条目

Release 标题：`1.0.0`

正文：

```text
首个公开发布版本。支持语义高亮块、主题、标签、双向链接与全文搜索，并包含记忆森林、矿脉候选与复习等增强。
```

附件：`main.js`、`manifest.json`、`styles.css`

PR 条目：

```json
{
  "id": "obsidian-highlight-blocks",
  "name": "高亮块",
  "author": "LLL",
  "description": "一款受 flomo 和 Sidebar Highlights 启发的强大笔记插件。创建美观的语义高亮块，支持自定义主题、标签、双向链接和全文搜索。非常适合知识管理和研究使用。",
  "repo": "li228398/obsidian-highlight-blocks-public"
}
```

## 超级大纲 Release 与 PR 条目

Release 标题：`1.0.0`

正文：

```text
首个公开发布版本。支持重复/相似大纲标题检测、正文差异对比与智能合并去重，并包含书籍条目、公共导航卡等增强。
```

附件：`main.js`、`manifest.json`、`styles.css`

PR 条目：

```json
{
  "id": "heading-duplicate-detector",
  "name": "超级大纲",
  "author": "li228398",
  "description": "检测库中的重复/相似大纲标题，对比正文差异，智能合并去重。",
  "repo": "li228398/heading-super-detector-public"
}
```

## 注意

- 插件 id `vault-changelog` 未被社区列表占用；`obsidian-vault-changelog` 是另一个已存在的插件，未使用。
- manifest 版本 `1.0.0` 与标签一致，符合 semver 要求。
- 三个私有仓仍为 private；公开仓只含选定文件，不含内部文档、`deploy-targets.json`、`SAFETY.md`、`.codebuddy` 与旧提交历史。
