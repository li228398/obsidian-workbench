# 04 · 首页 `homepage` 构想

> **这是构想，不是既有功能。** 清单里 `status=concept`，源码里没有注册任何首页视图，也没写代码。

## 本目录结构

```
图集/        P01-H01 桌面稿、P01-H02 移动端稿（2 张）
md文档合集/  首页视图(Homepage)方案构想.md
```

## 读之前先知道

- 定位：一个能用的 Obsidian 首页（最近文件 / 日记 / 书签 / 收藏 / 快速新建 / 搜索）+ 把插件 01 现有的「全局中枢」独立成三插件联动驾驶舱。
- 联动取数、跳转出口全部沿用 `hub-overview.ts` 现有实现，不从外部搬通用卡片组件。
- 职责拆分建议：现有「全局中枢」`vault-changelog-task-center` 降回纯任务中心，**视图 type 不变**（避免老用户热键、书签、工作区引用失效），显示名改回「任务中心」，中枢概览迁到新首页。
- 5 项待拍板（分组归属、丝带图标、是否启动自动打开、卡片是否可显隐排序、是否保留「全局中枢」别名命令）在方案文档 6.4 节，**未确认前不要开工**。

## 已核实的可复用资产

- 跨插件取数：03 的 `plugin.taskManager.getStats().pending`；02 遍历 `plugin.blocks`（收件箱 `cardStatus==='inbox'`、未解问题 `isQuestion && solveState==='open'`）、待复习读 `analytics-data.json` 的 `memoryMeta`。
- 纯函数：`core/hub-stats.ts` 的 `computePulse / countBlockers / buildActionItems / buildCrossMatrix / curationQuality` 等。
- 接入点：`views/registry.ts`、`views/catalog.ts`、`commands/register.ts`、`main.ts onload`。

## 图怎么用

两张图是**方向稿**：桌面 1600×1180 网格、移动 420×1700 单列。图内「晴 / 办公室」等天气与场景文字是点缀，终稿已要求去除；数字与文件名均为占位样例。
