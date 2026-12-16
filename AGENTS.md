# AGENTS.md · 这个仓库怎么接活（所有 agent 共读）

> 任何 agent（豆包 / CodeBuddy / WorkBuddy / Claude / 其他）进这个仓库，**先读完这 40 行再动手**。
> 这份文件故意做小：只放"必须知道的事实 + 去哪查"，不复述设计文档（一事实一出处）。
> 最后更新：2026-12-15 · 豆包

## 0. 一句话

Obsidian 三插件合一（01 更好的仓库 / 02 高亮块 / 03 超级大纲），TypeScript + esbuild，目标是"像 App 的知识工作台"。当前阶段：**只做视图质感与工作流，不加新功能**。

## 1. 开工三步（不跳步，跳了就会重复上一轮的坑）

```powershell
# ① 读现在：热启动卡 40 行，别读别的
Get-Content "..\交接快照.md"
# ② 一条命令拿到机器事实（git/部署/白底/未决），不必手敲
npm run handoff
# ③ 要动视图，再读这两份（唯一口径，别处只指路）
#   豆包工作-生成的文档\豆包工作产出\三插件融合\设计\四季视觉方向.md      （五套风格色值）
#   豆包工作-生成的文档\豆包工作产出\三插件融合\设计\视图质感施工标准.md   （五道闸门 + 禁白红线）
```

动态进度看 `..\进度同步卡.md`，某天做了什么看 `工作日志\YYYY-MM-DD.md`，历史全部在 `归档\`。

## 2. 五条红线（机器会拦或已被血案验证）

1. **禁纯白**：视图/模态 CSS 的 `background` 不许出现 `#fff` / `white` / `rgb(255,255,255)` / `var(--background-primary|secondary)`。`npm run csslint` 会失败（存量走 `.css-white-baseline.json` 棘轮，只许降）。
2. **令牌一处定义**：颜色只用 `--vh-*`（视图局部）或 `--wb-*`（全局语义）；禁临时碎值、禁临时 `!important`、class 不内联。
3. **只换壳不动骨**：可以改样式、装配、DOM 结构；**不许动**业务取数、缓存键、数据层、视图注册、命令入口。
4. **提交≠生效**：`npm run build` 只构建到仓根，必须再部署到两处：
   `obsidian 笔记和高亮块测试库\.obsidian\plugins\obsidian-workbench\` 与 `移动端便捷复制插件包\obsidian-workbench\`；`main.js` 变了要**完全重启 Obsidian**。
5. **产出只落本仓**：文档/图/脚本都放在 `工作台-三插件合一` 内；过期件进 `归档\` 四个分类，不往上一级根目录丢东西、不另建归档目录。

## 3. 常用命令

```powershell
npm run typecheck   # 类型
npm test            # 单测（当前 340 项）
npm run csslint     # CSS 语法 + 禁白闸门
npm run smoke       # 52 个视图冒烟
npm run verify      # 上面四件一次跑完（提交前必须全绿）
npm run build       # 生产构建 main.js / styles.css
npm run handoff     # 打印当前状态（git / 部署 md5 / 白底存量 / 未决）
npm run views       # 51 个视图 id 与中文名
```

> 本机 `git` 有时不在 PATH：脚本里回退 `C:\Program Files\Git\cmd\git.exe`；提交用 `-c user.name='doubao' -c user.email='doubao@local'`。

## 4. 文件排布（谁在哪）

| 位置 | 放什么 |
|---|---|
| `src\` | 源码；`core\tokens\tokens.css` 是全局令牌，`modules\{changelog,knowledge,outline}\` 是三个插件主体 |
| `main.js` / `styles.css` | 构建产物（不要手改） |
| `豆包工作-生成的文档\` | 现行文档：`豆包工作产出\三插件融合\`（索引 `00-索引.md` + `设计\`） |
| `豆包工作-长期记忆\` | 跨 Agent 共享记忆 SSOT：框架 / 台账 / 核心记忆 / 过程记忆 / 短期记忆 / 日志 |
| `工作日志\` | 每日流水（跨 agent 共用） |
| `设计图集\` | 视图参考稿图集（HTML + PNG） |
| `归档\` | 01 方案与废案 / 02 交接与日志 / 03 备份与快照 / 04 旧文档与截图 |
| `..\交接快照.md`、`..\进度同步卡.md`、`..\开工必读-START-HERE.md` | 跨 agent 交接三件套（唯一动态写入点） |

## 5. 关于"记忆"

- 会话上下文会被压缩成摘要，**摘要不含文件全文** —— 所以"我记得"不可靠，**读文件**才可靠。
- 记忆系统顶层口径与分层（L0 热启动 / L1 核心 / L2 过程 / L3 短期 / L4 日志）：`豆包工作-长期记忆\00-记忆系统框架.md`；条目台账与状态：`豆包工作-长期记忆\记忆台账.md`。
- SSOT = 本仓 `豆包工作-长期记忆\`；旧工具目录（`.codebuddy\memory\`、`.workbuddy\memory\`）是历史归档层，只读不回写；系统偏好另有一份自动注入（`核心记忆\偏好.md` 只是镜像）。
- 收工必须写三处：`..\交接快照.md` §1 → `..\进度同步卡.md` 当前状态 + 一条交接记录 → `工作日志\<今天>.md`。写完跑 `npm run handoff` 确认没漂移；新记忆条目先登记台账再召回。