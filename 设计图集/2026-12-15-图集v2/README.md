# 图集 v3 · 53 页参考稿（单列流式 / 四季分皮 / 桌面 + 手机双端）

> 豆包工作

这一版推翻了 v2 的双栏：**双栏在窄容器里把中文压成竖排**（「快捷入口」四个字一字一行，就是固定两栏挤出来的）。v3 的规矩只有一条——**卡片纵向堆叠，宽屏也不并排硬塞**。

## 改了什么

1. **单列布局**：整页一条 `.stack`，卡片从上往下排；桌面最大宽度 940px 居中，手机上就是满屏。
2. **杀死竖排**：所有胶囊 / 按钮 / 计数 / 数字一律 `white-space: nowrap`；栅格全部 `repeat(auto-fit, minmax(最小可用宽度, 1fr))`（宫格最小 132px，数据带 118px），宽度不够就换行，不压字。
3. **行内三段式改弹性**：`勾选框 + 内容 + 动作` 用 flex，窄屏时「跳转」自动落到下一行，不再挤成一根竖条。
4. **表格横向滚动**：`.tbl-wrap` 里包表格（最小 560px），手机上左右滑，不缩字。
5. **双端出图**：`png/*.png` 桌面 1360 宽，`png/mobile/*.png` 手机 390 宽，均 2 倍像素，整页高度（不是首屏）——`scripts/render-v2.mjs` 用 CDP `captureBeyondViewport` 按内容真实高度截。
6. **四季分皮**：`<body data-season="summer|autumn|winter|neutral">`。01 变动 = 夏、02 知识 = 秋、03 大纲 = 冬、模态与日报 = 中性灰。组件只吃 `--accent / --tile / --band-*`，换季只改 `data-season` 一处。
7. **变动长卷**：新增概念页（卷首 / 四章 / 卷尾，一条竖线读完整月）。**该视图当前未在 `view-ids.ts` 注册**，页内已注明"规划视图"。
8. **样板间**：`views/_samples-header.html`（5 种头卡）与 `views/_samples-list.html`（7 种列表区），一页里同时铺夏 / 秋 / 冬 / 中性灰四套皮肤。
9. **去幻觉**：示例文件名不再编，改为从真实库 `scripts/extract-real.mjs` 抽的 617 篇里的真实路径（`_real.json`）；编造的 `项目/产品/需求文档.md` 一律替换。
10. **溢出诊断**：`scripts/diag-overflow.mjs` 在 390 宽下打印 `scrollWidth` 与越界元素。

## 目录

- `index.html`：53 张缩略图墙（桌面图 + 每张下挂「手机版」），按模块分组并标季节
- `v2.css`：唯一皮肤（四季令牌 + 结构件 + 窄屏兜底）；文件名沿用 v2 以免大面积改引用
- `views/*.html`：52 个视图 + 2 个样板间页，全部由 `scripts/gen-atlas-v2.mjs` 生成
- `png/`、`png/mobile/`：双端截图
- `_scan.json`：从 719 个源文件抽出的中文字面量，用来"卡头照代码"
- `_real.json`：从真实库抽的路径 / 书名 / 二级标题 / 待办 / 标签 / 字数

## 出图口径（回应"幻觉严重"）

- 视图名取 `src/core/views/view-ids.ts` 的真实 label，不自编；
- 卡头 / 分组 / 列名取源码里出现过的中文字面量（`scripts/scan-view-strings.mjs`）；
- **文件名取真实库真实路径**（`_real.json`），同一页内不重复；
- 数字、时间、进度仍是示意，页脚统一标"示意"，不假装是真实取数；
- 每页都是整页截图，不是首屏。

## 结构件（同一套，所有页共用）

左色轨分组卡 · 勾选行 + 右侧跳转 · 两行带图标 meta · 虚线内嵌详情 · 树线清单 · 数据带 / KPI 带 · 看板 · 时间轴 · 关系图 · 表格（横向滚动）· 分段胶囊 · 动作带 · 长卷章节。

## 已知限制

- 数字是示意值（条数 / 字数 / 百分比），结构（卡头 / 分组 / 列 / 行三段式 / 动作带）与代码一致；
- 关系图、热力图是 CSS/SVG 占位，真实实现要接数据层；
- 窄屏下「跳转」按钮落在标题下方一行，这是有意的（宁可多一行，也不竖排）；
- 真实路径比编造的长，容器允许任意断行（`overflow-wrap: anywhere`），极端长名会换行占两行。

## 重新出图

```powershell
node scripts/extract-real.mjs "D:/A总和插件开发仓库/obsidian 笔记和高亮块测试库"
node scripts/gen-atlas-v2.mjs
node scripts/render-v2.mjs "设计图集/2026-12-15-图集v2"
```

只补一页：

```powershell
$env:ONLY='long-scroll'; node scripts/render-v2.mjs "设计图集/2026-12-15-图集v2"; Remove-Item Env:\ONLY
```

诊断某页在手机上的溢出：

```powershell
node scripts/diag-overflow.mjs "设计图集/2026-12-15-图集v2/views/xxx.html" "out.png" 1500
```