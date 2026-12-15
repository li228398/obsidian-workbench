# 超级大纲（heading-duplicate-detector）交接说明

- **交接日期**：2026-12-10
- **当前版本**：`2026.12.10`
- **当前提交**：`246e976`（私有仓 `git@github.com:li228398/heading-duplicate-detector.git`，main）
- **插件 id**：`heading-duplicate-detector`
- **测试现状**：`551` 例全绿；`npx tsc -p src/tsconfig.json --noEmit` 0 错

---

## 一、这个插件是做什么的

Obsidian 插件「超级大纲」，把一套围绕**标题（heading）**的能力做成一个包：

| 模块 | 作用 |
|---|---|
| 重复大纲浏览器 | 全库标题重复 / 相似检测、分组、批量合并、忽略、导出报告 |
| 书籍大纲 | 按文件夹/收藏成书展开大纲树，网盘式下钻、字数、阅读进度、结构编辑 |
| 大纲字数统计 | 当前文档逐标题字数（字符 / 词双口径）、正文命中统计 |
| 大纲收藏面板 | 标题收藏、文件夹树、备注、阅读路标 |
| 链接体检 | 全库 `[[笔记#标题]]` 锚点健康度 + 无意义链接（两个页签，一张头卡） |
| 作者汇总 / 短书籍 | 从「作者 \| 标题」格式里聚合作者、识别条目级短书籍 |
| 主区视图 | 任务视图（近 7 天）、大纲看板、体检中心（在**主编辑区**打开，非侧栏） |

## 二、目录结构

```
大纲重复检测/
  src/                 全部源码（TS + styles.css + tests）
    design/            设计组件层
      kit.ts           通用件：按钮 / 分段控件 / 指标带 / 空态 / 卡片 / 行
      shell.ts         ★ 侧栏通用骨架 mountShell + fitShellToLeaf（见第四节铁律）
      layout-probe.ts  布局自检：卡片区彩色线框 + 自动写 .obsidian/vc-layout.md
      catalog.ts       design 类名目录
      slots.ts         头部卡槽位定义
    header-card.ts     头部卡 buildHeaderCard（五行：主行 / 模式行 / 范围行 / 工具行 / 搜索行 / 数据行）
    styles.css         唯一样式文件（约 2 万行，末段是「末波」覆盖区）
    tests/             纯逻辑 + 源码文本断言（node:test）
    main.ts            插件入口（视图注册、命令、工作区事件）
  scripts/             verify-nav.cjs（导航闸门）、audit / check 脚本
  plugin/              历史安装包与源码备份（可忽略）
  生成的文档/          每批改动与真渲染取证（按日期）
  LICENSE
```

**注**：`src/node_modules`、`src/tests/.build` 是构建/测试产物，交接包 zip 里已剔除，接手后执行 `npm install`（在 `src/` 下）即可。

## 三、构建 / 测试 / 部署

```bash
# 在 src/ 下
npm install
node esbuild.config.mjs production      # 产出 main.js
node tests/run-tests.mjs                # 551 例（会先打包 tests）
npx tsc -p tsconfig.json --noEmit       # 类型检查
```

一键验证（在 `obsidian 大纲/` 下）会跑「测试 + 构建 + 部署到测试库」：

```powershell
& "D:\A总和插件开发仓库\插件源码整合\obsidian 大纲\_qa.ps1"
# 期望输出：QA_OK tests=551 build=ok deploy=2 targets
```

产物在 `obsidian 大纲/插件安装包/`：`main.js` / `manifest.json` / `styles.css` / `versions.json`。
**改了 `main.js` 必须完全重启 Obsidian**，CSS 可热载。

版本号策略：一律 `YYYY.MM.DD`，构建时自动写回 `src/manifest.json` 与 `versions.json`（`src/version-bump.mjs`）。

## 四、接手必守的四条铁律

1. **侧栏视图一律走通用骨架** —— `src/design/shell.ts` 的 `mountShell()`。
   结构：`.vc-shell`（根，定高 + 8px 内边距 + 8px 卡间距）→ `.vc-shell-head`（头卡，不 sticky）
   → `.vc-shell-body`（列表卡，圆角+描边+overflow hidden）→ `.vc-shell-scroll`（唯一滚动层）。
   额外卡片模块（日历 / 指标 / 提示）用 `shellZone(shell, key)` 建**独立一张卡**，不要塞进列表。
   **视图根不许再写 `height:100% / overflow`**——这是前几轮「头卡浮在列表上、列表被裁成一条、
   修一个视图漂另一个」的总病根。测试 `侧栏视图共用同一套骨架` 会守住这条线。
2. **头卡不 sticky、底栏不 sticky**：头卡放 `head`，列表只在自己的滚动层里滚；
   链接体检的底栏是列表卡的固定下沿（滚动在 `.so-body` 里），这样最后一行能滚到底栏之上。
3. **不要用「根滚动 + 头卡 sticky」**：侧栏里根高度链常算不出来，实机表现就是头卡压在列表上。
4. **CSS 改完查注释闭合**：本仓库踩过一次——一行注释丢了开头 `/*`，解析器把紧跟的下一条规则
   整条吃掉，表现为「分段计数徽标撑破方框」。改完 `styles.css` 请 grep `*/` 自查。

## 五、当前状态与未完成项

**已交付、待验收（批次 07 / 提交 `246e976`）**

- 七个右侧栏视图统一走 `vc-shell` 骨架；头卡与列表各成一张卡；列表卡内自滚。
- 链接体检：一张头卡 + 两个页签（分段切换），计数徽标不再溢出。
- 骨架高度**不靠 CSS 百分比猜**：`fitShellToLeaf()` 在挂载时把 `leaf.clientHeight` 写进外层 `.workspace-leaf-content` 的 `--vc-leaf-h`（带 ResizeObserver，跟侧栏拖拽更新），CSS 用 `height: var(--vc-leaf-h, 100%)` 定高。
  原因值得记下来：实机量到 `.workspace-leaf` 776 高、`.workspace-leaf-content` 只有 259（平台的 `height:100%` 在带 `contain: strict` 的 leaf 里没算出父高），于是卡片区缩在上半截；头卡一收起，裁剪线还会再往上跑——同一个根因的两个症状。
- 内边距用 (0,3,0) 的 `.workspace-leaf-content .view-content.vc-shell` 收回平台的 `12px 12px 32px`。
- 布局自检命令（开发工具）：命令面板 →「超级大纲：布局自检（线框标注卡片区并记录实测值）」。每个卡片区一种颜色线框 + 图例，并自动写 `.obsidian/vc-layout.json` / `vc-layout.md`（卡片区实测表 + 每个视图往上 8 层的 display/flex/height/overflow）。改布局前先跑一次，比看截图快。
- 验收单：`设计文档/02-验收报告/2026-12-10-批次07-侧栏通用骨架.md`（7 + 3 + 3 条判据待勾）。

**刻意保留 / 未做**

- 主区三个视图（任务视图、大纲看板、体检中心）**没有**迁到 `vc-shell`：它们开在主编辑区，
  宽度与滚动约束不同。要统一需另做一批（用 `mountShell`，并把它们各自的滚动容器标 `flex:1`）。
- 书籍大纲的头卡随内容滚动（卡里有范围/工具行，固定会吃掉侧栏高度）。
- 多层级列表的「网盘式下钻」是否保留：用户曾判「没人用」，但代码未删，等明确指示。
- 另外两个插件（更好的仓库 / 高亮块）**不在本包内**，各自独立仓库。

**已知待观察**

- 侧栏宽度 < 340 时，头卡五行（模式/范围/工具/搜索/数据）会比较高；若用户反馈「一屏只看得到头」，
  可把「数据行」默认收起或改成一行摘要。
- 真渲染脚本未入库：本仓库的历史出图在 `生成的文档/日期/`，脚本用的是
  `.codebuddy/skills/obsidian-visual-check`（挂官方 app.css + 插件真实 styles.css 出图并量高度）。

## 六、接手第一步（建议顺序）

1. 读 `设计文档/00-设计总纲.md`（五条铁律、两型列表、颜色/令牌、平台坑）与 `01-工作流.md`（批次与验收闸门）。
2. `npm install`（`src/`）→ `node tests/run-tests.mjs`，确认 551 全绿。
3. 改任何侧栏布局之前，先在 Obsidian 里跑一次「超级大纲：布局自检」，读 `.obsidian/vc-layout.md` 的容器链——哪一层 flex/height 失效会直接写在表里。
3. 打开 Obsidian 测试库，逐个点开七个右侧栏视图，确认：头卡不浮、列表可滚到底、底栏不压行。
4. 再动样式前，先用 `obsidian-visual-check` 出图量高度，不要靠推理定布局（本仓库的血案都在这）。

单视图量高度一条命令（示例：链接体检）：

```powershell
$S = "C:\Users\22839\.codebuddy\skills\obsidian-visual-check\scripts\visual_check.cjs"
node $S render "生成的文档\2026-12-10\批次07\骨架-真实外壳.html" --plugin outline --theme light `
  --select ".vc-shell,.vc-shell-head,.vc-shell-body,.lk-panel,.so-body,.so-footer" `
  --out "D:\...\out.png"
```

`骨架-真实外壳.html` 里已按真实结构套了 `.workspace-leaf-content > .view-content.vc-shell`，
改视图时复制它、换掉内层 DOM 即可，不必每个视图从头搭外壳。
