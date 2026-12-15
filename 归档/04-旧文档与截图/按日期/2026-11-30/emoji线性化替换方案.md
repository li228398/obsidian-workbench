# emoji 线性化替换方案（2026-11-30）

## 0. 一句话结论

三插件 UI 里的 emoji 约 500 处，全部属于历史包袱——三个插件都已有 Obsidian 内置 `setIcon`（Lucide 线性图标）通道，替换路径清晰。按「有通道直传 Lucide 名 → JSX 用图标组件 → 纯文本去掉前缀」三类分批处理，**保留四类语义 emoji 不动**。

## 1. 为什么要换（用户原话口径）

- emoji 不好看，且**跨平台字形不一致**（同一 emoji 在 Windows / iOS / Android 长得不一样）。
- 线性图标可继承 `currentColor`、统一 1.5px 描边、跟随主题，是优质 UI 的标准做法。
- 少数场景可用**彩色线性图标**（语义色 + Lucide 描边），但颜色必须走主题变量、一色一义。

## 2. 替换通道（三类）

| 通道 | 做法 | 例子 |
|---|---|---|
| **有 `setIcon` / `buildCard({icon})` / `subHead(icon)` 通道** | 直接把 emoji 换成 Lucide 图标名 | `buildCard({icon:"🔍"})` → `icon:"search"` |
| **JSX 按钮 / 标签 / 空态** | 改用图标组件（`MineIcon` / `setIcon` 封装） | `<span>🔖 计划引用</span>` → `<MineIcon name="bookmark"/>计划引用` |
| **纯文本 Notice / 标题 / 菜单项** | 去掉 emoji 前缀，靠文案本身表达；`Menu.addItem().setIcon()` 的单独设图标 | `new Notice("⚠️ 数据损坏")` → `new Notice("数据损坏，已抢救副本")` |

## 3. 保留清单（不替换，四类）

1. **写入笔记正文的协议标记**：📅 任务日期、📌 新增戳、🧭 可见前缀、📖 阅读到、📍 起点——被正则 / Obsidian Tasks 消费，替换会破坏数据兼容。
2. **用户高亮块正文里的 emoji**：用户内容，插件不生成，不碰。
3. **评分星级的数值表达**：★/⭐ 的 N 星是评分值；保留字符（改成 `1 星 + 数字` 需逐处评估，本批不动）。
4. **游戏化徽章 / 强颜色编码状态**：🌞🌈🚜🌟 成就徽章、🔴/🟠 严重度——多样性 / 颜色本身是语义；若替换须保留颜色类并继承 `currentColor`。

## 4. 统一映射表（emoji → Lucide 名，优先复用插件已有选择）

| emoji | Lucide | emoji | Lucide |
|---|---|---|---|
| 🔍 | search | 🧭 | compass |
| 🧩 | puzzle | 🏆 | trophy |
| 📆/🗓️/📅 | calendar-days | 📶 | activity |
| 🌡️ | thermometer | 📈 | trending-up |
| ✍️ | pen-line | 🔥 | flame |
| 🌞 | sun | 📊 | bar-chart-3 |
| 📤 | upload | 🚀 | rocket |
| 🎛️ | sliders-horizontal | 📂 | folder-open |
| 📁 | folder | 🏷️ | tag |
| 📚 | book-open | 📄/📋 | file-text / clipboard |
| ⚠️ | alert-triangle | ✅ | check-circle |
| ❌ | x-circle | ℹ️ | info |
| 🔁/🔄 | refresh-cw | 🗑️ | trash-2 |
| 🧹 | sparkles | 🔒 | lock |
| 🔖 | bookmark | 💡 | lightbulb |
| 🎉 | party-popper | 🌊 | waves |
| 🌱 | sprout | 📌 | pin |
| 🔗 | link | 💬 | message-circle |

> 注：Lucide 名必须是 Obsidian 内置图标名（如 `bar-chart-3` 而非 `chart-bar`）；设错会静默失败，已有 `components.ts:973-977` 的 fallback 兜底会显出灰色圆按钮。

## 5. 批次与状态看板

| 批 | 范围 | 数量 | 状态 |
|---|---|---|---|
| 1 | 新仓库 `buildCard`/`subHead`/洞察条通道 | 93 | ✅ `3067aa2`（3745 例绿、三处 md5 一致、已推） |
| 2 | 大纲插件 UI 文案去前缀（字数/查重/差异/书签/日志/启动器） | 38 | ✅ `14b4d46`（484 例绿、三处 md5 一致、已推） |
| 3 | 高亮块 Notice/按钮/弹窗文案去前缀 | 39 | ✅ `fe7d5c8a`（1405 例绿、三处 md5 一致、已推） |
| 4 | 纯图标位改 Lucide（空态 48px 📝、badge 单字、setIcon 参数） | 余下 | ❌ 核实排除（见下） |
| 5 | 矿脉视图装饰 emoji（标题/组头/分区头/按钮） | 10 | ✅ `b58326fe`（1405 例绿、已推） |

**第三批记录**：盘点报告 88 项中大量 emoji 在当前源码已不存在（报告基于旧版本 / 前序会话已处理），实际替换 39 处；保留数据协议标记（📍起点）、评分星级、隐喻徽章（矿脉/地质/时段）、强颜色编码状态。typecheck 0 错、1405 例绿、构建 `2026.11.30`、三处 md5 一致、已推 highlight 私有仓。

**第一批记录**：`buildCard` 51 处 + `subHead`/洞察条 42 处 = 93 处；映射表已统一；`ui-handoff-t5s3.test.ts` 的"📊 刻意保留"断言随新口径更新为 `bar-chart-3`；typecheck 0 错、3745 例绿、构建 `2026.11.30`、三处 md5 一致、已推 vault 私有仓。

**未纳入第一批（有意）**：`events.ts` / `core/milestones.ts` 的 `icon:` 是数据字段（变更类型 / 游戏化徽章），属保留清单；测试断言里的 emoji（除已同步的 t5s3）随对应源码改动时再同步。

每批固定流程：node 补丁脚本批量替换（命中数校验）→ typecheck + 术语门禁 → 测试 → 构建 → 三处部署 md5 → 显式文件 commit + push 私有仓 → 文档同步。

### 第 4 批核实排除（2026-11-30 收尾，用户授权"看情况改"后的专业判断）

用户说「看情况改」，逐类核实后决定**不再硬推全量**，理由如下：

| 剩余类别 | 确凿证据 | 结论 |
|---|---|---|
| 状态徽章 🧊🌱🍂🍋★●（`STATUS_CONFIG.icon`） | 12 处渲染点中 4 处把 icon **拼进字符串模板**（`stageHint`/`exploreHint`/状态提示），不全是纯图标位；且 `color` 字段本身就是语义（苔绿=健康/琥珀=松动/陶土=掉落） | 保留——颜色即语义，符合保留清单第4条 |
| 小镇/田野隐喻徽章 🌤️💖🌾🏡🛒🪴⏳ | `BaseModal` / `SectionTitle` / `DataCard` / `FieldEmptyState` / `FunctionHubModal` 全用通用 `icon: string` prop；与三视图隐喻体系（小镇居民/知识田野/记忆森林）绑定 | 保留——改了破坏隐喻一致性 |
| 空态大 emoji 64px 📭🔍📝（`EmptyState`） | 组件只有 1 处实调、`icon` 是 string；用户前一轮已明确"纯图标位可以不改" | 保留——不是用户点名的刺眼项 |
| 零散装饰前缀（TopographyModal 📚🏷️🔥、ViewLeftStatus 💡） | span 包裹、深色调下不刺眼，与已修的矿脉剪刀 ✂️ 性质不同 | 低价值，不为凑数而改 |

**已解决用户真正点名的问题**：矿脉「✂️ 摘成高亮块」剪刀 emoji（`f58afd85`）+ 矿脉其余装饰 emoji（`b58326fe`）。剩余均为"不刺眼且有语义/隐喻功能"，强推属于为通用而通用。若将来要推，需先把 `icon: string` 通道整体升级为 `icon: ReactNode`（影响 5+ 通用组件、几十处调用），是独立重构批次，不属于线性化收尾。

## 6. 刻意不做

- 不新建图标封装库——三插件已有 `setIcon` / `MineIcon` / `buildCard`，统一走现有通道。
- 不把 notice 纯文本强行塞图标——Notice 是纯文本，靠文案表达，图标交给 `Menu.setIcon()`。
- 不碰数据协议标记与用户正文 emoji——兼容优先。
