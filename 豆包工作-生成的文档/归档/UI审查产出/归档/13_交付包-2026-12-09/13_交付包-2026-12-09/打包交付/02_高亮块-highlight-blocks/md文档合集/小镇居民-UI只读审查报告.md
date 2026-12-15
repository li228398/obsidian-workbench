# 小镇居民（health-center · 健康巡检 / 体检）· UI 只读审查报告

> 边界：仅只读审查，未修改源码/样式/数据；占位数据仅用于静态样稿。
> 插件体系：插件02 高亮块为 React + TSX 视图。配色基底：**秋·暖赭系**（页面底 `#e6dfd1` / 卡片 `#fbf7f0` / 次级 `#f3ecdf`，描边 `#e8e0d2`；**复合双色**：赭橙 `#bd8550` 主导 + 深赭 `#a86a3e` 小面积点缀；避开绿主调、低饱和护眼，卡片底不用亮白）。
> 备注：菜单图标 `home`，视图图标 `users`；本视图是插件02 体量最大的游戏化面板（主组件 + 71 个文件），本报告覆盖主结构与分区，逐弹窗细化留待下批。

## 一、视图元信息

| 项 | 值 |
| --- | --- |
| view type | `HEALTH_CENTER_VIEW_TYPE`（`health-center-view`） |
| 壳类 / 组件 | `views/HealthCenterView/index.tsx` → `HealthReportView/index.tsx`；面板在 `components/`，弹窗在 `modals/`，工具在 `utils/ generators/ hooks/` |
| 展示名 | 小镇居民 · `users` |
| 挂载位置 | 新标签页主视图 |
| 数据口径 | 居民 = 高亮块；社区 = 主题分组；快乐指数 / 心情 / 健康分级由 `utils/calculations` 计算；小镇数据经 `hcLoad/hcSave/hcMigrate/hcLoadSync` 读写，`runExclusiveData` 数据锁防并发 |
| 多形态 | 顶部五页签；居民名册多 Tab；社区 / 居民各自筛选 + 搜索 + 分页；15+ 弹窗 / 抽屉 |

## 二、信息架构（现状，按页签）

1. **`plaza` 小镇广场**：`TownHeader`（签名 / 天气 / 问候 / 今日亮点 / 摘要项 / 镇讯 / 推荐任务）；活动动态流 `ActivityStream`；天气卡 `TownWeatherSection`（可在设置关闭）；小镇工作台（今天可照料的居民批次入口）。
2. **`help` 需要帮助**：求助队列 `HelpQueuePanel`（待照顾 / 重点关注居民，可照料、打开名册）；页签徽标挂待照顾人数。
3. **`community` 社区**：社区概览 `CommunityOverviewPanel`（排序 / 筛选 / 搜索 / 选社区）；社区档案 `CommunityArchivePanel`；版图 `PlazaMapPanel`；社区关系 `CommunityRelationsPanel`（内嵌互助区 `MutualAidSection`、邻里网络 `NeighborNetwork`、双胞胎居民 `TwinResidents`）。
4. **`academy` 学院**：居民兴趣方向与学习路径 `AcademyPanel`。
5. **`archive` 档案**：小镇总览 `statCards`（心情值 / 人口 / 社区 / 镇龄 / 幸福指数 / 今日搬离，可点开分布明细：年龄 / 字数 / 更新 / 评分 / 引用分布 + 平均数）；小镇档案 `TownArchivePanel`；`TownDataPanel`；小镇足迹；优秀居民榜；镇志 `ChroniclePanel`（内嵌节日日历 `FestivalCalendar`）。

**主要弹窗 / 抽屉**：设置 `SettingsModal`、收件箱 `TownInboxModal`、天气 `TownWeatherModal`、体检报告 `ExamReportModal`、评分统计 `RatingStatsModal`、图片报告 `ImageReportModal`、心情详情 `HappinessDetailModal`、成长日记 `GrowthDiaryModal`、事件详情 `EventDetailModal`、居民名册 `ResidentRosterModal`、社区详情 `CommunityDetailModal`、镇长搜索 `MayorSearchModal`、缓存校验 `CacheValidationModal`、救援队列 `RescueQueueModal`；确认对话框 `ConfirmDialog`。

**视觉体系**：居民卡 `ResidentCard`；马卡龙配色 `MACARON_COLORS`；洛可可装饰 `RococoCard`（奖章 / 绶带 / 花环）；概念提示 `ConceptTip` + 隐喻词典 `townMetaphors`。

## 三、现状做得好（保留项）

- **数据并发保护**：`runExclusiveData` 数据锁包裹写操作；小镇数据有迁移 `hcMigrate` 与同步读取 `hcLoadSync`。
- **计算与展示分离**：快乐指数、心情、健康分级、优秀居民判定都在 `utils/`（`calculations / residentClassify`），组件只消费结果。
- **引用计数异步加载**：引用块数 / 引用文件按异步缓存读取，带加载态 `isLoadingReferences`，不阻塞首屏。
- **日种子生成**：季节、天气、镇长事件按日种子 `daySeedRandom / getTodaySeed`，同一天内稳定，跨天变化。
- **hooks 隔离**：数据加载 `useHealthReportData`、居民动作 `useResidentActions` 独立成钩；卡片更多菜单复用 `CardMoreMenu`。
- **筛选维度齐全**：社区筛选含老龄化 / 字数偏多偏少 / 完整度低 / 更新少 / 未评分 / 有标签 / 无标签 / 正文字数 0 等派生维度。

## 四、关键保留设计（改动红线）

1. **映射口径不可改**：居民 ↔ 高亮块、社区 ↔ 主题分组的对应关系保留；不要把社区改成文件夹或标签维度。
2. **健康 / 心情真源**：快乐指数、心情等级、健康标签、优秀居民判定走计算层；视图不另算一套分级。
3. **数据锁与迁移**：写操作必须过数据锁；旧数据迁移 `hcMigrate` 逻辑保留，不能跳过版本兼容。
4. **高危 / 批量动作走确认**：归档、丢弃、批量照顾等动作经 `ConfirmDialog` 二次确认；确认话术保留。
5. **引用计数口径**：沿用真实存在锚点判定，不误判跨设备 / 缓存未落盘的块。
6. **弹窗状态机**：`activeModal` 单弹窗管理；名册 Tab、收件箱来源、社区筛选排序分页等状态与回退路径保留。

## 五、问题与打磨建议

### P1 · 图标与文本符号

| # | 现状 | 建议 |
| --- | --- | --- |
| 1 | 页签 emoji：🏠🤝🏘🎓📊；面板 / 按钮大量游戏化 emoji | 页签与按钮统一改 Lucide 线性图标（home / hand-heart / buildings / graduation-cap / archive），可按秋系上色 |
| 2 | 居民状态、心情、优秀标记用 emoji 表达 | 状态改线性图标 + 秋系色阶；优秀居民奖章保留图形但换深赭 / 麦黄，不用彩色 emoji 贴图 |
| 3 | 折叠 / 排序 / 展开用文本三角与箭头 | 换 chevron / arrow 线性图标，保留 title 与 aria-label |

### P1 · 配色收拢

| # | 现状 | 建议 |
| --- | --- | --- |
| 1 | 马卡龙多色 + 洛可可金装饰，色相分散 | 秋系收拢：主色赭橙 `#bd8550` / 深赭 `#a86a3e`，辅助枫红 `#b8624f` / 麦黄 `#c9a86a` / 橄榄褐 `#8a8a5c` / 暖灰 `#9a8f7d`；去掉与秋系无关的饱和蓝紫粉 |
| 2 | 心情 / 健康状态色散落内联 | 抽秋系状态令牌：良好橄榄褐、注意麦黄、告警枫红浅底；同状态跨面板同色 |
| 3 | 洛可可奖章 / 花环装饰 | 装饰造型保留（小镇隐喻），配色改秋金 / 深赭，避免高饱和描边 |

### P2 · 通用骨架复用与样式下沉

| # | 现状 | 建议 |
| --- | --- | --- |
| 1 | 居民卡 / 社区卡 / 面板标题样式各自内联 | 抽通用居民卡、社区卡、面板标题骨架，跨五页签对齐 |
| 2 | 弹窗 15+ 个，标题栏 / 内容区 / 底部操作重复 | 抽通用弹窗骨架（标题栏 + 滚动内容 + 操作底栏），移动端优先抽屉化 |
| 3 | 筛选 / 搜索 / 分页在社区与居民两处重复 | 复用通用筛选条 + 分页骨架；筛选项配置化 |

### P3 · 响应式与实用

| # | 现状 | 建议 |
| --- | --- | --- |
| 1 | 五页签 + 页内多分区 | 窄屏页签横滑或收进菜单；各分区单列堆叠 |
| 2 | 广场地图 / 邻里网络 / 双胞胎关系图 | 复核窄屏缩放与可点性；连线标签不溢出 |
| 3 | 名册 / 社区长列表 | 复核分页与虚拟滚动；搜索空结果态 |
| 4 | 天气 / 节日 / 镇志等时间分区 | 复核长文本省略、时间分组与跳转衔接 |

## 六、通用骨架复用核对

| 通用件 | 复用情况 |
| --- | --- |
| `ShellHeader` 导航壳（`withShell`） | ✅ 复用 |
| `ErrorBoundary` | ✅ 已用（兜底「小镇居民视图加载失败」） |
| 数据层 | ✅ `useHealthReportData / useResidentActions` hooks；文件引用 `fileRefs` |
| 共享组件 | ✅ `CardMoreMenu / ConceptTip / ModalBackdrop`；居民 / 社区卡片为本视图自绘 |

## 七、待补与风险

- 参考稿：一张整体稿（顶部五页签 + 广场概览 + 居民卡列表 + 社区分组）；居民详情、社区关系图、名册弹窗可下批补局部稿。
- 本视图文件多、状态密；本报告未逐弹窗展开。下批如需细化，建议按 help / community / academy / archive 分页只读梳理。
- 照顾 / 评分 / 归档 / 收件箱处理均为写操作；静态样稿占位，落地改码需另行确认并回归数据锁、迁移与引用计数。
- 未改动声明：均为建议，未在源码落地。
