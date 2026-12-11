import { DEFAULT_SIMILARITY_THRESHOLD } from "./similarity-metrics";
import { resolveRelinkMode, type RelinkMode } from "./relink-mode";
import { App, PluginSettingTab, Setting, Notice, MarkdownView } from "obsidian";
import type { IgnoredHeading } from "./types";
import type { TaskManager } from "./task-manager";
import { ConfirmModal } from "./confirm-modal";
import { NOTICE_MS } from "./utils";
import { TIME_TAG_EXCLUSION } from "./floating-toc";
import { DEFAULT_MAX_ENTRIES_PER_TITLE } from "./index-limits";
import { listLegacyBackups, migrateLegacyBackups } from "./backup-store";
import { swallow } from './swallow'
import { renderEditorToolbarSettings, type ToolbarSettingsHost } from "./editor-toolbar-settings-ui";
import { emptyState } from "./design/kit";

export interface HeadingDuplicateSettings {
    /** 02 章节评分（2026-11-10）：悬浮大纲面板显示分数角标与文档加权分（主入口） */
    sectionScorePanel: boolean;
    /** 02 章节评分：编辑器内也显示档位徽标（默认关——编辑器内装饰已较多） */
    sectionScoreInline: boolean;
    // 排除规则
    excludePatterns: string[];
    excludeRegexPatterns: string[];
    minTitleLength: number;
    // 标题等级过滤（最小/最大等级共同决定哪些层级参与重复判定）
    minHeadingLevel: number;
    maxHeadingLevel: number;
    /** 排除同一文档内的重复/相似标题（如网页导出导致同文档 H1/H2 相同） */
    excludeSameFile: boolean;
    /** v2.0.51：检测同一文档内的重复标题（复制同文档多个相同标题时也标记为重复），与 excludeSameFile 解耦 */
    detectSameFileDuplicates: boolean;
    // 相似检测
    enableSimilarityDetection: boolean;
    similarityThreshold: number;
    // 标题清洗
    enableAutoClean: boolean;
    cleanSeparators: string;
    /**
     * v2.0.61：「插入/更新大纲目录（TOC）」收录的最深标题层级（1~6）。
     * 默认 3 = 只到 H3（###）；目录太长时调到 2，想连细碎小标题也收进目录则调到 4~6。
     * ⚠️ 与重复检测的 minHeadingLevel / maxHeadingLevel **完全独立**：目录要展示的是
     * 「这篇笔记的结构」，不该被重复检测的规则过滤掉。
     */
    tocMaxLevel: number;
    // ===== 悬浮大纲（Floating TOC）=====
    /** 悬浮大纲总开关。关掉后浮层完全移除，右栏视图与其它功能不受影响。 */
    floatingTocEnabled: boolean;
    /**
     * 悬浮大纲收录的最深标题层级（1~6）。
     * ⚠️ 与重复检测的 min/maxHeadingLevel 完全独立（与 tocMaxLevel 同理）：
     * 悬浮大纲要展示的是「这篇笔记的结构」，不该被重复检测的规则过滤掉。
     *
     * ⚠️ 默认 **6（全显示）**：两个参考插件默认都不截断层级
     * （floating-toc 没有层级上限；next-toc 的 skipHeadingLevels 默认为空）。
     * 我一度默认 3（只到 H3），结果用户笔记里的 H4~H6 全被吞掉 ——
     * 用户直接反馈"它会忽视我低等级的大纲标题"。导航类功能不该擅自丢弃信息。
     */
    floatingTocMaxLevel: number;
    /** 浮层停靠在哪一侧。 */
    floatingTocSide: "left" | "right";
    /** 展开态宽度（rem）。开启「按内容自适应」时由插件自动改写。 */
    floatingTocWidth: number;
    /** 宽度自适应：按本篇最长标题估算，避免窄条展开后文字被截断。 */
    floatingTocAutoWidth: boolean;
    /**
     * 浮层起点距编辑区顶部的距离（px），默认 48。
     *
     * 为什么要留这个：Obsidian 的「阅读/编辑模式切换」等浮动按钮悬在编辑区右上角，
     * 浮层从 0 起会把进度环压在那排按钮上（实测重叠）。
     * 另外本仓库还装着「仓库监管」插件，它的「变更总览条」也在右侧 ——
     * 两个浮层会撞在一起，调大这个值（或把停靠位置改到左侧）即可错开。
     */
    floatingTocOffsetTop: number;
    /**
     * 进度指示的形态。
     *
     * - `text`（**默认**）：一个小胶囊显示 `42%`。遮挡面积只有圆环的 ~28%，
     *   且能读出精确数值，是最均衡的选择。
     * - `ring`：32px 小圆环，只有弧、读不出数值（内径放不下 "100"），
     *   适合只要"位置感"的人。
     * - `bar`：细竖条，表示整体进度位置，位置感最强但不读数。
     * - `off`：完全不显示。
     *
     * 无论哪种形态，都遵循**滚动时才浮现**：静止时淡到几乎看不见
     * （不挡正文），滚动或悬停时清晰浮出。
     *
     * ⚠️ 背景：环浮在正文上、放在任何位置都是硬遮挡 ——
     * 用户行宽为全宽时右侧没有留白，为避开顶部提醒横幅把它下移后
     * 反而压在正文开头的文字上（越避让越糟）。所以默认不再是常驻的环。
     */
    floatingTocProgressMode: "text" | "ring" | "bar" | "off";
    /**
     * @deprecated 已被 `floatingTocProgressMode` 取代（"ring"≈开启，"off"≈关闭）。
     * 字段保留仅为兼容旧 data.json，代码不再读取它。
     */
    floatingTocShowRing: boolean;
    /** 是否允许拖右边缘调整宽度。 */
    floatingTocResizable: boolean;
    /**
     * 导轨条按**各节篇幅**决定疏密：正文长的节间距大（看起来稀疏），
     * 正文短的节间距小（但有下限，不会挤在一起）。
     * 关掉则所有横条等距。详见 floating-toc.ts 的 barGap 注释（A/B 两种做法取舍）。
     */
    floatingTocDensitySpacing: boolean;
    /**
     * 导轨条**厚度**映射五档（2026-10-06 三档可选，2026-10-11 扩到五档）：
     *   uniform  =【绝对值·等厚】所有横条一样厚（固定 3.9px），最安静
     *   subtle   =【相对值·细微】按**本文档最长节**平方根压缩（2~5px），差异细腻
     *   distinct =【相对值·明显】篇内五档分位阶梯（2.5~5.3px，级差 0.7px），扫一眼分主次
     *   absolute =【绝对值·三档】按绝对字数分超短/正常/超长（2 / 3.9 / 7.8px），跨文档可比【默认】
     *   mixed    =【混合】超短/超长按绝对推到两端，正常段内仍按篇内分位细分
     * 宽始终表示层级，与本项不冲突；绝对/混合档**不做**「全篇差不多长就压成中档」的降级。
     */
    floatingTocBarThickness: "uniform" | "subtle" | "distinct" | "absolute" | "mixed";
    /**
     * 【绝对值·三档 / 混合】超短阈值（字符数）：本节字数 < 该值即判「超短」→ 最细横条（2px）。
     * 2026-10-11 按用户库实测分布定默认 500（约最底层 36% 的节）。超长阈值复用 sectionWordLimit。
     */
    floatingTocShortChars: number;
    /**
     * 【占比提示】某一节（**含子节**）占全篇的百分比达到该值时，条目名称后显示「（31%）」。
     * 0 = 关闭。默认 20（用户 2026-11-01 指定）。
     * 只标「没有超标上层」的那一块，父子不会重复出现两个数字。
     */
    floatingTocShareThreshold: number;
    /** 默认常驻展开（否则鼠标悬停才展开，两家参考插件都是这个行为）。 */
    floatingTocPinned: boolean;
    /**
     * 移动端 / 窄窗形态（2026-10-05 用户拍板：「能不能变成电脑的同款，别的悬浮大纲插件移动端不会这样阉割」）：
     *   desktop = **与桌面一致**：显示同款侧边浮层（层级导轨 + 点按展开的毛玻璃卡片）【默认】
     *   drawer  = 顶部细横条 + 全屏抽屉（屏幕极窄时更省地方，但只能看见一条横条）
     */
    floatingTocMobileStyle: "desktop" | "drawer";
    /** 折叠状态按**文件路径**记忆（键为 `level::text`）：换笔记不串味，重启仍保持。 */
    floatingTocCollapsedByFile?: Record<string, string[]>;

    /**
     * 各视图「头部卡」的收起状态（2026-11-02 引入，键 = 视图短名，如 `taskBoard` / `dupBrowser`）。
     * 为什么用一张表而不是每个视图一个字段：十个视图十个字段 = 十处默认值 + 十处迁移，
     * 而它们其实是同一件事。老视图已有的专属字段（`docBannerCollapsed` / `floatingTocPinned` …）
     * 保持原样读取，不搬 —— 用户已经落盘的值不该因为重构丢。
     */
    headCollapsed?: Record<string, boolean>;

    /**
     * 大纲看板模块卡的顺序（2026-11-15 OD-14 ③）。
     * 存**完整 key 数组**而不是序号：以后增删卡片时，旧配置里缺的会被补到末尾、
     * 已删除的会被忽略，不会因为位移把顺序整体打乱。空 = 用注册表默认顺序。
     */
    boardCardOrder?: string[];

    /** 治理角标总开关（下面三个细项的父开关，关掉后不读任何额外数据源）。 */
    floatingTocShowFlags: boolean;
    /** 重复角标：本文档内同名标题 + 全库已收录。 */
    floatingTocMarkDup: boolean;
    /** 收藏角标：★ 已收藏、● 已读、◐ 在读。 */
    floatingTocMarkBookmark: boolean;
    /** 章节过长警示（⚠）：复用章节健康度的判定，不额外扫全文。 */
    floatingTocMarkLongSection: boolean;
    /** 工具栏按钮：固定 / 搜索 / 回顶 / 回底 / 复制大纲。 */
    floatingTocShowPin: boolean;
    floatingTocShowSearch: boolean;
    floatingTocShowTop: boolean;
    floatingTocShowBottom: boolean;
    floatingTocShowCopy: boolean;
    /**
     * v2.0.61：「书籍大纲」侧边栏是否包含子文件夹里的笔记（**未**收藏成书时的默认值）。
     * 收藏成书后，这个开关按每本书独立记忆（folder-books.json），不再受此处影响。
     * 默认 false = 只看当前笔记所在文件夹的直接子文件——拆分成子文件夹的场景下，
     * 直接子文件正是"同一篇笔记拆出来的几部分"，再往深处卷入会变成噪音。
     */
    folderOutlineRecursive: boolean;
    /**
     * v2.0.62：「书籍大纲」是否用**连续总纲**（所有篇的大纲拼成一条流，每篇一个分节头）。
     * 收藏成书后这个开关按每本书独立记忆（folder-books.json），此处只是未收藏时的默认值。
     */
    folderOutlineContinuous: boolean;
    // 字数统计
    wordCountMode: "chinese" | "english";
    /**
     * 「大纲字数」面板的搜索范围，跨会话记忆：
     * all = 标题 + 全文，title = 仅标题，content = 仅全文。
     */
    wordCountSearchScope: "all" | "title" | "content";
    /**
     * 书籍类别（书籍大纲 · 书籍总览 ·「按类别」分组）读哪个 frontmatter 属性。
     * 属性本身兼作「这是书」的标记：有该属性才收录，值即类别（如 联邦 / 欧盟）；
     * 有属性无值 → 「未分类」；没有该属性 → 不是书，不显示。
     */
    bookCategoryProperty: string;
    /**
     * 合集：把主题相同 / 内容重叠的几篇笔记收成一组，读哪个 frontmatter 属性。
     * 与「书籍类别」不同，它**不兼作"是书"的标记** —— 只给已有书标合集，没标的归「未归入合集」。
     * 留空 = 关闭「合集」维度（分组按钮不出现）。
     */
    bookCollectionProperty: string;
    /**
     * 作者汇总的排序键与两个筛选（v2.0.76 起跨会话记忆；搜索词与折叠态仍只记本次会话）。
     * 存在设置里而不是视图实例上，是因为侧栏视图关掉就销毁，实例字段必然丢。
     */
    authorSummarySort: "count" | "name";
    authorSummaryOnlyCo: boolean;
    authorSummaryOnlyFav: boolean;
    /** 作者汇总的分组维度（2026-11-15 OD-12 起跨会话记忆；原来只活在实例上，重开就回到「按作者」） */
    authorSummaryGroup: "author" | "domain" | "date";
    /** 书籍总览：是否停在总览、分组维度、组内排序（v2.0.76 起跨会话记忆） */
    folderOverviewMode: boolean;
    folderOverviewGroup: "date" | "category" | "collection";
    folderOverviewSort: "name" | "ctime" | "mtime";
    /** 书籍条目视图：分组方式 / 范围（2026-11-08 起跨会话记忆，侧栏关掉也不丢） */
    bookEntryGroupMode: "doc" | "date";
    bookEntryScope: "books" | "marked" | "everything";
    /** 2026-12-07 批次 01：书架条目的折叠组键（跨会话记忆；最多保留 30 个） */
    bookEntryCollapsedGroups: string[];
    /**
     * v2.0.65：章节健康度里「章节过长」的字数上限——某个章节的**自身正文**（不含子章节）
     * 超过它就在报告里提示该拆；也在「大纲收藏」面板里把该收藏的字数标成警示色。
     * <=0 表示关闭这项检查。
     *
     * ⚠️ 口径是 ownCount（自身正文）不是整节：一个挂了 20 个子章节的父节整节上万字，
     * 但它自己并没写多少——那种结构本来就健康，用整节判会全部误报。
     */
    sectionWordLimit: number;
    /**
     * v2.0.58：「大纲字数」面板中各标题层级（H1~H6）的字号，单位 px，下标 0 = H1。
     * 让面板像真正的大纲那样"字号随层级递减"，且由用户自行分配（默认值见
     * DEFAULT_WORD_COUNT_LEVEL_FONT_SIZES）。写入非法值时由
     * normalizeWordCountLevelFontSizes() 兜底。
     */
    wordCountLevelFontSizes: number[];
    /**
     * v2026.10.06：编辑器内「章节字数」行内小签（标题行末尾的 `X / Y`）。
     *
     * 口径与「大纲字数」面板**同源**（同一个 countChineseChars/countEnglishWords +
     * 同一套「自身止于首个子标题、整节由子树累加」算法），但只算**当前文档**、
     * 只在编辑器里显示，因此完全不依赖 Better Word Count 之类的第三方插件。
     * 默认关闭：行内装饰每次敲键都要重算，属于"性能敏感 + 视觉噪音"能力，交给用户主动开。
     */
    headingCountEnabled: boolean;
    /**
     * v2026.10.06：是否在**悬停标题行**时额外浮出「本节之后剩余字数」z。
     *
     * 默认**关**（2026-10-06 用户拍板）：小签里同时出现「等级徽标 + X / Y + z」三个数字太吵，
     * 而 z 的语义（本节之后、直到文末还剩多少）本身也最难一眼读懂 —— 想看的人自行打开。
     * 打开后 z 用更小更灰的次要数字（见 styles.css 的 .hdd-hc-z），不与 X / Y 抢注意力。
     */
    headingCountShowRemaining: boolean;
    /**
     * v2026.10.11：行首等级徽标（H1~H6）的显示时机。
     *
     * 三态：always = 常驻；hover = 悬停标题行才浮现；hidden = 完全不显示（只留行尾字数）。
     * 默认 **hidden**（2026-10-11 用户拍板「我的主题支持显示等级，这会重复」）：
     * 多数主题（Ink 等）自带标题等级徽章且默认开启，我们的灰色 `H1` 胶囊会与它并排
     * 出现、看起来像重复渲染 —— 默认直接不画，需要的用户可自行切回。
     */
    headingCountLevelBadge: "always" | "hover" | "hidden";
    // 跨文档重复提醒（M3 清理：已移除 highlightStyle / customExactPrefix / customSimilarPrefix /
    // highlightInEditor / showJumpButton，以及 highlightColorExact / highlightColorSimilar ——
    // 它们的唯一消费者是随 2.0.50 编辑器内高亮一起废弃的 CSS 规则，调了不会有任何视觉变化，
    // 留在面板里只会让人以为设置失效（P1 修复时已连同相关 CSS 一起删掉）。）
    // 合并选项
    commentStyle: "hidden" | "callout";
    autoIncludeSourceLabel: boolean;
    // 性能
    maxClusteringItems: number;
    /**
     * v2026.11.03：单个标题在索引缓存里最多保留多少条记录。
     * 超出部分会被裁掉（给缓存体积封顶），裁过会在重复浏览器标「已截断」。
     * 旧实现硬编码 50 → 真实库实测「摘要」出现 768 次，缓存只剩 50 条，
     * 重启后只显示 50 处，**漏报 718 处**且用户毫无察觉（误以为"已经查干净"）。
     * 默认 2000；调小要谨慎，调大只增加缓存体积。
     */
    maxEntriesPerTitle: number;
    // 忽略列表（coreTitle 字符串形式，向后兼容）
    ignoredTitles: string[];
    // 忽略标题详细记录（2.1+ 持久化格式，含原始标题/文件路径/时间戳）
    ignoredHeadings: IgnoredHeading[];
    // 忽略规则（按文件夹/文件名模式）
    ignoreFolderPatterns: string[];
    ignoreFilePatterns: string[];
    // 忽略标题正则：每行一条正则，匹配则该类标题不参与检测
    ignoreTitlePatterns: string[];
    /** 是否把"日期型标题"（如 `# 2026-09-05 星期六`、`2026年9月5日`、`09/05/2026`）自动排除出重复检测 */
    ignoreDateHeadings: boolean;
    /** 忽略标题前缀：标题以其中任一前缀开头则排除（如"文章"、"卡片"、"📌"），用于跳过按固定模板开头的标题 */
    ignoreTitlePrefixes: string[];
    // 显示选项
    defaultCollapsed: boolean;
    // 跨文档重复（M3 清理：已移除 highlightInEditor / showJumpButton ——
    // 二者自 2.0.50 起仅被 NoopHighlighter 吞掉，面板上的开关完全无效）
    highlightCrossDuplicates: boolean;
    // 缺口 E：主动提示
    /** 粘贴/输入时，若标题在库里已收录（跨文档重复）则弹持久 Notice */
    notifyOnPaste: boolean;
    /** 缺口 E2（v2.0.50）：手动输入（键入 # 标题）时，若标题库里已收录则弹警告 Notice */
    notifyOnInput: boolean;
    /** S1 粘贴前拦截：粘贴已收录标题时先弹三选（粘贴/仅插入链接/取消），取代事后通知 */
    pastePreCheck: boolean;
    /** 状态栏常驻显示"当前文档已收录 N 处"，不依赖编辑器可见性 */
    statusBarCollectedCount: boolean;
    /** 缺口 C 容错：启用别名桥接，把"人民网评：xxx"与"xxx"识别为同一主题 */
    aliasMatching: boolean;
    /** #1 frontmatter title 识别：把 YAML frontmatter 的 title 字段也纳入跨文档重复判定 */
    frontmatterTitle: boolean;
    /** #9 微信摘录预设模式：一键套用推荐的分隔符/忽略正则/别名等配置 */
    wechatPreset: boolean;
    // 待处理任务（重复标题提醒日志）
    /** 命中重复时自动记录为"待处理任务"，可在任务列表中追踪完成情况 */
    taskTracking: boolean;
    /** 状态栏显示待处理任务数（点击可打开任务列表） */
    statusBarTaskCount: boolean;
    /** 当前文档内常驻提醒横幅：打开文档时在编辑区顶部显示本文档相关待处理任务与同文档重复标题 */
    docBanner: boolean;
    /** 文档内提醒横幅默认折叠（只显示标题行） */
    docBannerCollapsed: boolean;
    // ===== 编辑工具栏（2026-11-21，仅笔记页）=====
    editorToolbarEnabled: boolean;
    editorToolbarCollapsed: boolean;
    editorToolbarMobileVisible: boolean;
    /** 语义见 2026-11-21 修正：有工具条时下移悬浮大纲，不再往工具条里塞进度胶囊。 */
    editorToolbarShowProgress: boolean;
    editorToolbarCommands: import("./editor-toolbar-core").ToolbarCommand[];
    // 待办提醒强化（高价值2）：待办数达到阈值时状态栏变红并每日汇总
    /** 待办阈值提醒：待处理任务数 ≥ 此值时状态栏变红（0 表示关闭） */
    taskAlertThreshold: number;
    /** 每日启动时弹出"昨日/近期新增待办"汇总 Notice */
    dailyTaskDigest: boolean;
    // 对比引擎（扁平化双向映射）
    flatIgnoreWhitespace: boolean;
    /** S9 合并回写源：合并后如何处理源文档段落（none=仅新建；link=替换为合并文件链接；delete=删除源段落并备份） */
    mergeWriteBack: "none" | "link" | "delete";
    /** S7 正文级查重：搜索/合并时分析"标题不同但正文相同"的摘录 */
    bodyDuplicateCheck: boolean;
    /** 合并落地方式：inplace=就地合并到主文档（默认）；newfile=新建合并审阅文件 */
    mergeLanding: "inplace" | "newfile";
    /** 段落级近似去重：开启后，近似重复（相似度≥阈值）的行视作重复并去重，仅保留更完整的一份 */
    mergeParagraphDedup: boolean;
    /** 段落级近似去重阈值（0~1），默认 0.9 */
    mergeParagraphDedupThreshold: number;

    // ===== 大纲收藏（Heading Bookmarks，2.0.57+）=====
    /** 是否启用大纲收藏（关闭后命令与右键菜单不再出现） */
    bookmarksEnabled: boolean;
    /**
     * 可收藏的最深标题层级（1~6）。
     * 刻意独立于重复检测的 maxHeadingLevel：后者是"哪些层级算重复项"，
     * 这里是"哪些层级可以被记住"，语义不同（收藏 H4 小节也完全合理）。
     */
    bookmarkMaxLevel: number;
    /**
     * 写入硬锚点：收藏时在标题行下方插入一行 `%%hd-bm:<id>%%` 注释。
     * 开启后标题无论被重命名还是剪切到别的文件，都能 100% 找回（不依赖指纹猜测）。
     * 代价是会改动笔记正文（%% 是 Obsidian 注释，阅读视图不可见），故默认关闭。
     */
    bookmarkWriteAnchor: boolean;
    /** 备注在收藏面板中的展示密度（P1 面板使用） */
    bookmarkNoteDisplay: "hidden" | "icon" | "first-line" | "full";
    /**
     * 阅读路标那一行的形态：
     * - visible（默认）：`> 🧭 10-10 14:32 我的话` —— 阅读视图里看得见，
     *   重读时能在正文里看到自己当时写的话；会改变文档外观。
     * - hidden：`%%hw:2026-10-10 14:32 我的话%%` —— Obsidian 注释，
     *   阅读视图不可见、不进任何索引，只有源码和侧边栏看得到。
     */
    waypointLineMode: "visible" | "hidden";
    /**
     * 文档内下划线的显示时机：
     * - always：常驻显示（默认）
     * - hover：只在鼠标悬停/触摸到该标题行时才显示下划线，
     *   收藏很多时可大幅减轻"满屏虚线"的视觉负担
     */
    bookmarkMarkMode: "always" | "hover";
    /**
     * 文档内下划线的样式：
     * - refined：精致虚线（默认）。自己画渐变，dash 更长、间隙更宽、线更细、颜色更柔，
     *   单位长度内"墨迹"更少，接近读书批注的下划线，长时间阅读不刺眼
     * - classic：经典虚线。浏览器原生 dashed，线略粗、划更密，存在感更强
     */
    /**
     * refined=精致虚线（默认）/ classic=原生细密虚线 / highlight=实线 + 淡背景高亮 /
     * double=双实线（2026-11-01 用户拍板：只有 H1/H2 是真双线，H3 及以下降为单线 ——
     * 浏览器 double 的两条线间距写死，小字号下会糊成一条粗线）
     */
    bookmarkMarkStyle: "refined" | "classic" | "highlight" | "double";
    /**
     * 文档内下划线的浓度（视觉重量）：
     * - subtle：极淡（1px、半透明），适合一个文档里收藏很多、只想留个痕迹
     * - normal：默认。2px 虚线、72% 不透明——清晰可辨但不抢正文注意力
     * - strong：几乎实色、更粗，适合高亮需求强或屏幕对比度低的环境
     */
    bookmarkMarkStrength: "subtle" | "normal" | "strong";
    /** 收藏主行标题显示格式：仅大纲标题 / 文档名 › 标题 */
    bookmarkTitleFormat: "heading" | "doc-heading";
    /** 半自动归档层级：off=顶层 / byDoc=按文档名建文件夹 / byAncestor=文档名 › 父标题链 */
    bookmarkAutoNest: "off" | "byDoc" | "byAncestor";
    /**
     * 文档内标记（P2）：已收藏的大纲在文档里用"下滑虚线"标出。
     * 实时预览/源码视图走 CodeMirror 行装饰（编辑模式、光标所在行也照常显示）；
     * 阅读视图走 post processor。统一为下滑虚线（无星标）。
     */
    bookmarkShowMarks: boolean;
    /**
     * 文档内**重复大纲**标记（v2.0.75）：重复的标题在正文里用「琥珀色双实线下划线 +
     * ×N 角标」标出（N = 该标题全库出现总次数，含本文档，N>=2 才显示）。
     * 与收藏的「直线虚线 + ⋯」刻意区分形态：一个标题既被收藏又重复时两层线不糊。
     * 实时预览/源码视图走 CodeMirror 行装饰；阅读视图走 post processor。
     */
    duplicateShowMarks: boolean;
    /** 重复标记的显示时机：always=常驻（默认）/ hover=悬停到标题行才浮现 */
    duplicateMarkMode: "always" | "hover";
    /** 重复标记的浓度：subtle / normal（默认）/ strong */
    duplicateMarkStrength: "subtle" | "normal" | "strong";
    /** 超过这个层级不标重复（默认 6；与收藏 bookmarkMaxLevel 同语义） */
    duplicateMarkMaxLevel: number;
    /**
     * 标题改名后如何同步全库 [[笔记#旧标题]]（2026-12-07 由布尔改成三档）。
     * ask＝弹窗询问（默认）；auto＝直接改、只弹结果；off＝不动（仍可用「标题链接健康度」手动修）。
     */
    relinkOnHeadingRename: RelinkMode;
    /**
     * @deprecated 旧布尔开关，只用于把存量 data.json 迁移成 relinkOnHeadingRename。
     * 当年弹窗「以后都不问」把它置 false，语义其实是**关闭监听**，不是自动改。
     */
    relinkAskOnHeadingRename?: boolean;
    /**
     * 收藏时弹出文件夹选择器（像 Obsidian 书签那样，收藏那一刻直接选归属文件夹）。
     * 关闭则按「自动归档层级」静默归档（off 时放顶层）。
     *
     * 默认开启：与 Obsidian 原生「添加书签」一致 —— 收藏那一刻直接选归属文件夹。
     * 注意：选择器按 Esc 只是"用默认位置继续收藏"，**不会**取消收藏（早期会取消整次收藏，已修复）。
     */
    bookmarkAskFolder: boolean;
    /**
     * v2.0.69：是否把收藏备份成仓库级的 `大纲收藏备份.md`（标准 `[[笔记#标题]]` 链接）。
     * 只做安全网、不参与核心逻辑；插件卸载 / Sync 冲突清掉插件目录时仍可据此恢复；
     * 备份文件不进重复标题索引、不参与标题链接健康度扫描（快照不该被报成重复/断链）。
     */
    bookmarkBackupEnabled: boolean;
    /** 备份 md 的仓库相对路径（默认仓库根）。不要放进 .obsidian 插件目录，否则和核心数据同生共死 */
    bookmarkBackupPath: string;
    // v2.0.60：「超级大纲：功能导航」弹窗里用户固定到「常用 · 快捷入口」的项
    // （视图 key=`view:<type>`，命令 key=`cmd:<commandId>`），持久化以便跨会话保留
    pinned: string[];
    launcherPinned: string[];
    /**
     * v2.0.61：文档内批量替换的默认排除（保护）项，持久化，避免每次手动添加。
     * 每行一条；以 "line:" 开头的项表示"命中所在行包含该文本则整行跳过"，用于保护整块内容（如高亮块）。
     */
    replaceExclusions: string;
}

// ===== v2.0.58：大纲字数面板的层级字号 =====
/** 层级字号允许范围（px）。下限 9 保证 H6 仍可读，上限 32 防止把侧边栏撑爆。 */
export const MIN_WORD_COUNT_LEVEL_FONT_SIZE = 9;
export const MAX_WORD_COUNT_LEVEL_FONT_SIZE = 32;

/**
 * 各标题层级的默认字号（px，下标 0 = H1）。
 * 设计目标：在窄侧边栏里"一眼看出层级"，同时保证最深的 H6 也不小于 11px。
 */
export const DEFAULT_WORD_COUNT_LEVEL_FONT_SIZES: readonly number[] = [16, 15, 14, 13, 12, 11];

/** 返回一份**全新**的默认字号数组：避免与 DEFAULT_SETTINGS 共享引用，被就地改写后再也回不到默认值。 */
export function defaultWordCountLevelFontSizes(): number[] {
    return [...DEFAULT_WORD_COUNT_LEVEL_FONT_SIZES];
}

/** 把任意数值夹紧到允许范围，并按 0.5px 取整（避免出现 14.237px 这种噪音）。 */
export function clampWordCountLevelFontSize(value: number): number {
    const rounded = Math.round(value * 2) / 2;
    return Math.min(MAX_WORD_COUNT_LEVEL_FONT_SIZE, Math.max(MIN_WORD_COUNT_LEVEL_FONT_SIZE, rounded));
}

/**
 * 归一化持久化的层级字号：始终返回长度 6 的数组；
 * 缺项 / 非法值回落默认值，越界值夹紧。data.json 被手工改坏也不会让面板变形。
 */
export function normalizeWordCountLevelFontSizes(raw: unknown): number[] {
    const result = defaultWordCountLevelFontSizes();
    if (!Array.isArray(raw)) return result;
    for (let i = 0; i < result.length; i++) {
        const v = Number(raw[i]);
        if (Number.isFinite(v)) result[i] = clampWordCountLevelFontSize(v);
    }
    return result;
}

/** 目录层级允许范围：1 = 只收 H1，6 = 收到 H6。 */
export const MIN_TOC_LEVEL = 1;
export const MAX_TOC_LEVEL = 6;

/**
 * 归一化目录层级：非法值（NaN / 越界 / 小数）回落到默认 3。
 * data.json 被手工改坏时也不会让目录生成出空块或收到失控的层级。
 */
export function normalizeTocMaxLevel(raw: unknown): number {
    const v = Number(raw);
    if (!Number.isFinite(v)) return DEFAULT_SETTINGS.tocMaxLevel;
    const rounded = Math.round(v);
    return Math.min(MAX_TOC_LEVEL, Math.max(MIN_TOC_LEVEL, rounded));
}

export const DEFAULT_SETTINGS: HeadingDuplicateSettings = {
    excludePatterns: [],
    excludeRegexPatterns: [],
    minTitleLength: 5,
    // v2.0.59：默认检测 H1~H3（# / ## / ###），H4+ 细碎小标题默认不参与重复判定。
    // 新增 minHeadingLevel（最小层级）+ maxHeadingLevel（最大层级）双边界，保留完全自定义能力：
    // 想更细把 max 调到 6，想只到二级把 max 调到 2；想跳过 H1/H2 把 min 调到 3。
    minHeadingLevel: 1,
    maxHeadingLevel: 3,
    excludeSameFile: false,
    detectSameFileDuplicates: true,
    enableSimilarityDetection: true,
    similarityThreshold: DEFAULT_SIMILARITY_THRESHOLD,
    enableAutoClean: false,
    cleanSeparators: "| - —— – ·",
    wordCountMode: "chinese",
    wordCountSearchScope: "all",
    bookCategoryProperty: "书籍",
    bookCollectionProperty: "合集",
    authorSummarySort: "count",
    authorSummaryOnlyCo: false,
    authorSummaryOnlyFav: false,
    authorSummaryGroup: "author",
    folderOverviewMode: false,
    folderOverviewGroup: "date",
    folderOverviewSort: "name",
    bookEntryGroupMode: "doc",
    bookEntryScope: "books",
    bookEntryCollapsedGroups: [],
    // v2.0.65：章节自身正文超过 3000 字提示该拆（0 = 不检查）
    // 2026-10-11：默认由 3000 上调到 7000 —— 既用于「章节过长上限」健康度提示，
    // 也是悬浮大纲「绝对档」的超长阈值（用户库实测 3000 命中 18% 太吵，7000 ≈ P95 命中 4.5%）。
    sectionWordLimit: 7000,
    // v2.0.61：大纲目录默认收录到 H3。目录是"笔记结构视图"，不受重复检测层级限制影响。
    tocMaxLevel: 3,
    // ===== 悬浮大纲（Floating TOC）默认配置 =====
    // ⚠️ 2026-10-03 起默认**关闭**（原为 true）。
    // 原因：三轮实测反馈表明这个形态在当前环境下副作用明显 ——
    // 窄条压在正文上会抢滚轮/挡点击、与「仓库监管」的变更总览条在右侧打架、
    // 长文档里视觉噪音大。它不再作为默认能力，改为用户主动开启。
    //
    // ⚠️ 注意：改默认值**不会**影响已显式存过该字段的库（data.json 优先于默认值），
    // 老用户需要在设置里手动关一次。这是本插件反复踩到的机制，不是 bug。
    floatingTocEnabled: false,
    // 6 = 全层级都显示（见接口注释：参考插件默认都不截断）
    floatingTocMaxLevel: 6,
    floatingTocSide: "right",
    floatingTocWidth: 20,
    floatingTocAutoWidth: true,
    // 48px：避开 Obsidian 编辑区右上角的「阅读/编辑模式切换」浮动按钮
    floatingTocOffsetTop: 48,
    // 默认"数字胶囊 + 滚动时才浮现"：面积最小且能读数值，静止时几乎不挡字
    floatingTocProgressMode: "text",
    // 已被 floatingTocProgressMode 取代，仅保留兼容
    floatingTocShowRing: false,
    floatingTocResizable: true,
    floatingTocDensitySpacing: true,
    // 厚度默认「绝对·三档」（2026-10-11 定）：用户目标是"很长/很短一眼看出"，绝对阈值跨文档可比；
    // 另四档（等厚 / 相对细微 / 相对明显 / 混合）供按偏好切换。
    floatingTocBarThickness: "absolute",
    // 【绝对档】超短阈值：用户库实测约 P36 ≈ 500 字符
    floatingTocShortChars: 500,
    // 本节占比提示阈值（%）：20% 起显示「（31%）」，0 = 关闭
    floatingTocShareThreshold: 20,
    floatingTocPinned: false,
    // 移动端默认「与桌面一致」：用户要的是同款侧边浮层，不是缩水版顶条
    floatingTocMobileStyle: "desktop",
    floatingTocShowFlags: true,
    // ⚠️ 重复角标默认**关闭**（用户实测反馈：整篇章节级大纲里几乎每条都命中
    // 「本文档内同名」或「全库已收录」，满屏 🔁📚 变成噪音，反而看不见标题）。
    // 需要时在设置里单独打开。
    floatingTocMarkDup: false,
    floatingTocMarkBookmark: true,
    floatingTocMarkLongSection: true,
    floatingTocShowPin: true,
    floatingTocShowSearch: true,
    floatingTocShowTop: true,
    floatingTocShowBottom: true,
    floatingTocShowCopy: true,
    // v2.0.61：同文件夹大纲默认不含子文件夹（见接口注释）。
    folderOutlineRecursive: false,
    // v2.0.62：默认按篇折叠（连续总纲是所有篇全部平铺，长书 DOM 量大，交给用户按需开）。
    folderOutlineContinuous: false,
    // v2.0.58：默认字号阶梯 = 16/15/14/13/12/11px。侧边栏很窄，H1 不能太大（否则
    // 长标题折行严重），但 H4 以下又不该小到看不清，所以整条阶梯收在 16~11px 之间，
    // 只靠"字号 + 字重 + 颜色"三层差异拉层级。
    wordCountLevelFontSizes: defaultWordCountLevelFontSizes(),
    // v2026.10.06：编辑器内章节字数默认关（行内装饰性能敏感 + 视觉噪音，需用户主动开）
    headingCountEnabled: true,
    headingCountShowRemaining: false,
    // v2026.10.11：行首等级徽标默认「隐藏」——主题（Ink 等）自带标题徽章，叠加会重复
    headingCountLevelBadge: "hidden",
    // v2026.11.10：章节评分主入口改到悬浮大纲面板；编辑器内默认不显示（装饰已较多）
    sectionScorePanel: true,
    sectionScoreInline: false,
    commentStyle: "hidden",
    autoIncludeSourceLabel: true,
    maxClusteringItems: 50000,
    // v2026.11.03：单标题缓存条数上限（原硬编码 50 → 漏报根因，现为可设置项）
    maxEntriesPerTitle: DEFAULT_MAX_ENTRIES_PER_TITLE,
    ignoredTitles: [],
    ignoredHeadings: [],
    ignoreFolderPatterns: [],
    ignoreFilePatterns: [],
    ignoreTitlePatterns: [],
    ignoreDateHeadings: false,
    ignoreTitlePrefixes: [],
    // v2.0.61：文档内替换默认排除（保护）项。! 保护所有 callout；line:> [!highlight 保护高亮块。
    replaceExclusions: "!\nline:> [!highlight",
    defaultCollapsed: true,
    highlightCrossDuplicates: true,
    notifyOnPaste: true,
    notifyOnInput: true,
    pastePreCheck: true,
    statusBarCollectedCount: true,
    aliasMatching: true,
    frontmatterTitle: false,
    wechatPreset: false,
    taskTracking: true,
    statusBarTaskCount: true,
    docBanner: true,
    docBannerCollapsed: false,
    editorToolbarEnabled: true,
    editorToolbarCollapsed: false,
    editorToolbarMobileVisible: true,
    editorToolbarShowProgress: true,
    editorToolbarCommands: [],
    headCollapsed: {},
    boardCardOrder: [],
    taskAlertThreshold: 5,
    dailyTaskDigest: true,
    flatIgnoreWhitespace: false,
    mergeWriteBack: "none",
    bodyDuplicateCheck: true,
    mergeLanding: "inplace",
    mergeParagraphDedup: false,
    mergeParagraphDedupThreshold: 0.9,
    // 大纲收藏
    bookmarksEnabled: true,
    bookmarkMaxLevel: 6,
    bookmarkWriteAnchor: false,
    bookmarkNoteDisplay: "icon",
    waypointLineMode: "visible",
    bookmarkMarkMode: "always",
    bookmarkMarkStyle: "refined",
    bookmarkMarkStrength: "normal",
    bookmarkTitleFormat: "heading",
    bookmarkAutoNest: "off",
    bookmarkShowMarks: true,
    duplicateShowMarks: true,
    duplicateMarkMode: "always",
    duplicateMarkStrength: "normal",
    duplicateMarkMaxLevel: 6,
    relinkOnHeadingRename: "ask",
    bookmarkAskFolder: true,
    bookmarkBackupEnabled: true,
    bookmarkBackupPath: "大纲收藏备份.md",
    pinned: [],
        launcherPinned: [],
};

export interface IHeadingDuplicatePlugin {
    settings: HeadingDuplicateSettings;
    saveSettings(): Promise<void>;
    rebuildIndex(): Promise<void>;
    clearCacheAndRebuild(): Promise<void>;
    /** 相似度阈值/开关变更后的轻量刷新（只重算相似组，不重扫全库） */
    rescheduleSimilarityOnSettingsChange(): void;
    /** 取消忽略指定的标题 */
    unignoreHeading(coreTitle: string): Promise<void>;
    /** 清除所有忽略 */
    clearIgnored(): Promise<void>;
    /** 获取已忽略的标题列表（用于设置页管理 UI） */
    getIgnoredHeadings(): IgnoredHeading[];
    /** 刷新已打开的重复大纲浏览器视图（设置变更后即时生效） */
    refreshBrowserView(): void;
    /** 一键套用/撤销微信摘录预设配置（#9） */
    applyWechatPreset(enabled: boolean): void;
    /** 设置切换时即时刷新状态栏可见性（#3） */
    updateStatusBarVisibility(): void;
    /** 刷新已打开的大纲字数视图（设置变更后即时生效） */
    refreshWordCountView(): void;
    /** 打开待处理任务列表（重复标题提醒日志） */
    openTaskModal(): void;
    /** 打开「最近 7 天任务视图」（新标签页） */
    activateTaskBoard(): Promise<void>;
    /** 全库体检：扫描整库重复并弹出汇总报告 */
    showDuplicateScan(): Promise<void>;
    /** 生成 Markdown 格式的重复清单报告（写入剪贴板/新笔记） */
    generateMarkdownReport(): Promise<void>;
    /** 刷新任务状态栏显示（待处理任务数） */
    updateTaskStatusBar(): void;
    /** 刷新当前文档内提醒横幅 */
    refreshDocBanner(): void;
    /** 设置页改完编辑工具栏后立即重绘 */
    refreshEditorToolbar(): void;
    /** 刷新全部悬浮大纲（设置变更 / 索引变化后调用） */
    refreshFloatingToc(): void;
    /** 刷新文档内收藏标记（下划线浓度 / 显示时机变更后立即生效） */
    refreshBookmarkMarks(): void;
    /** 获取待处理任务管理器 */
    getTaskManager(): TaskManager;
    /** v2.0.69：从设置同步收藏 md 备份配置到 BookmarkStore */
    syncBookmarkBackupConfig(): void;
    /** v2.0.69：从备份 md 恢复收藏（核心数据丢失时的安全网） */
    restoreBookmarksFromBackup(): Promise<void>;
}

export class HeadingDuplicateSettingTab extends PluginSettingTab {
    plugin: IHeadingDuplicatePlugin;
    private pendingRebuild: boolean = false;
    private rebuildTimer: ReturnType<typeof setTimeout> | null = null;

    /** v2.0.58：层级字号落盘防抖定时器（连续输入/点击不必每键写盘 + 重绘视图） */
    private wcFontSaveTimer: ReturnType<typeof setTimeout> | null = null;
    /** 设置页分类分页：当前选中的分类 id（"all" = 全部） */
    private activeCategory: string = "all";
    /** 搜索过滤 */
    private searchTerm = "";
    /** 设置搜索防抖：display() 会重建整页，输入期逐字重建会打断中文输入法。 */
    private searchTimer: ReturnType<typeof setTimeout> | null = null;
    /** 各分组展开/折叠状态 */
    private expandedSections: Record<string, boolean> = {};
    /** 忽略列表排序方式 */
    private ignoredSortBy: "time" | "title" = "time";
    /** 忽略列表内部搜索 */
    private ignoredFilterText = "";

    constructor(app: App, plugin: IHeadingDuplicatePlugin) {
        super(app, plugin as any);
        this.plugin = plugin;
    }

    private scheduleRebuild(): void {
        this.pendingRebuild = true;
        if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
        this.rebuildTimer = setTimeout(() => {
            this.rebuildTimer = null;
            if (this.pendingRebuild) {
                this.pendingRebuild = false;
                // P1 修复：这里原本是个未接 .catch 的浮动 Promise，重建失败只会在控制台留
                // 一条未捕获异常，用户完全无感（以为改动已生效）。
                Promise.resolve(this.plugin.rebuildIndex()).catch((e) => {
                    console.error("[HDD] 重建索引失败:", e);
                    new Notice("大纲索引重建失败，详情见控制台。", NOTICE_MS.important);
                });
            }
        }, 1500);
    }

    /**
     * P1 修复：离开设置面板时**立即**执行待处理的重建，而不是任由定时器在后台再触发一次。
     * 注意不能简单地"取消"：scheduleRebuild 的调用方都是改了会影响索引口径的设置
     * （忽略规则、清洗分隔符、层级上限等），取消等于让用户改完不生效。
     */
    hide(): void {
        // v2.0.58：离开设置页时把层级字号的最后改动**立即落盘**。
        // 与下面的重建一样不能简单取消：用户改完就切走，取消等于"改了没生效"。
        if (this.wcFontSaveTimer) {
            clearTimeout(this.wcFontSaveTimer);
            this.wcFontSaveTimer = null;
            void this.persistWordCountFontSizes();
        }
        if (this.rebuildTimer) {
            clearTimeout(this.rebuildTimer);
            this.rebuildTimer = null;
        }
        if (this.pendingRebuild) {
            this.pendingRebuild = false;
            Promise.resolve(this.plugin.rebuildIndex()).catch((e) => {
                console.error("[HDD] 重建索引失败:", e);
                new Notice("大纲索引重建失败，详情见控制台。", NOTICE_MS.important);
            });
        }
    }

    // ----- 分组折叠辅助 -----
    private getSectionKey(label: string): string {
        return label.replace(/\s+/g, "_");
    }

    private isExpanded(section: string): boolean {
        const key = this.getSectionKey(section);
        return this.expandedSections[key] !== false;
    }

    private toggleSection(section: string): void {
        const key = this.getSectionKey(section);
        this.expandedSections[key] = !this.isExpanded(section);
        this.display();
    }

    private matchesSearch(text: string): boolean {
        if (!this.searchTerm) return true;
        return text.toLowerCase().includes(this.searchTerm.toLowerCase());
    }

    // ===== 设置分类分页（设置项过多，按类别分页展示） =====
    /** 分类定义：id → 显示名 */
    private static readonly CATEGORIES: Array<{ id: string; label: string }> = [
        { id: "all", label: "全部" },
        { id: "scope", label: "检测范围" },
        { id: "merge", label: "对比与合并" },
        { id: "remind", label: "提醒与任务" },
        { id: "view", label: "视图与收藏" },
        { id: "advanced", label: "高级" },
    ];

    /** 分组标题 → 分类 id（未列出的默认归入高级） */
    private categoryOfGroup(title: string): string {
        if (title.startsWith("已忽略标题")) return "scope";
        const map: Record<string, string> = {
            排除规则: "scope",
            相似检测: "scope",
            标题清洗: "scope",
            "对比引擎（扁平化双向映射）": "merge",
            合并选项: "merge",
            重复提醒: "remind",
            "待处理任务（重复标题提醒日志）": "remind",
            字数统计: "view",
            // 之前漏了这一项，被静默归入「高级」，而它实际属于视图类功能
            "大纲目录（TOC）": "view",
            "悬浮大纲（Floating TOC）": "view",
            编辑工具栏: "view",
            "大纲收藏": "view",
            性能: "advanced",
            缓存与数据管理: "advanced",
        };
        return map[title] ?? "advanced";
    }

    /** 渲染分类页签。搜索状态下不分页（跨分类展示全部命中） */
    private renderCategoryTabs(containerEl: HTMLElement): void {
        if (this.searchTerm) return;
        const nav = containerEl.createDiv({ cls: "hdd-settings-tabs" });
        for (const c of HeadingDuplicateSettingTab.CATEGORIES) {
            const btn = nav.createEl("button", {
                text: c.label,
                cls: `hdd-settings-tab${this.activeCategory === c.id ? " is-active" : ""}`,
            });
            btn.addEventListener("click", () => {
                this.activeCategory = c.id;
                this.display();
            });
        }
    }

    /** 创建可折叠分组容器，返回 body 容器 */
    private createGroup(containerEl: HTMLElement, title: string): HTMLElement {
        // 分类分页：非当前分类且无搜索词时，返回游离容器（内容照常构造但不挂载到页面，故不可见）
        if (
            !this.searchTerm &&
            this.activeCategory !== "all" &&
            this.categoryOfGroup(title) !== this.activeCategory
        ) {
            const detached = document.createElement("div");
            detached.className = "hdd-settings-group-body";
            return detached;
        }
        const expanded = this.isExpanded(title);
        const group = containerEl.createDiv({ cls: "hdd-settings-group" });

        const header = group.createDiv({ cls: "hdd-settings-group-header" });
        header.createSpan({ cls: "hdd-settings-group-arrow", text: expanded ? "▼" : "▶" });
        header.createSpan({ text: title, cls: "hdd-settings-group-title" });
        header.addEventListener("click", () => this.toggleSection(title));

        const body = group.createDiv({
            cls: `hdd-settings-group-body${expanded ? "" : " hdd-collapsed"}`,
        });
        return body;
    }

    private createSettingIfMatch(
        container: HTMLElement,
        name: string,
        desc: string,
        searchExtra: string = ""
    ): boolean {
        const searchText = name + " " + desc + " " + searchExtra;
        return this.matchesSearch(searchText);
    }

    /** 搜索态下：清除旧高亮后，把命中关键词包进 <mark class="hdd-set-hit">（名称/说明），避免「只过滤不提示」像摆设 */
    private highlightSearchHits(container: HTMLElement): void {
        const term = (this.searchTerm || "").trim();
        if (!term) return;
        const q = term.toLowerCase();
        const items = container.querySelectorAll<HTMLElement>(".setting-item:not(.hdd-settings-restore)");
        for (const el of Array.from(items)) {
            el.querySelectorAll("mark.hdd-set-hit").forEach((m) => {
                const p = m.parentNode;
                if (!p) return;
                p.replaceChild(document.createTextNode(m.textContent || ""), m);
                p.normalize();
            });
            for (const sel of [".setting-item-name", ".setting-item-description"]) {
                const t = el.querySelector(sel) as HTMLElement | null;
                if (!t) continue;
                const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
                const nodes: Text[] = [];
                let n: Node | null;
                while ((n = walker.nextNode())) nodes.push(n as Text);
                for (const node of nodes) {
                    const text = node.nodeValue || "";
                    const lower = text.toLowerCase();
                    if (!lower.includes(q)) continue;
                    const frag = document.createDocumentFragment();
                    let i = 0;
                    while (i < text.length) {
                        const j = lower.indexOf(q, i);
                        if (j < 0) {
                            frag.appendChild(document.createTextNode(text.slice(i)));
                            break;
                        }
                        frag.appendChild(document.createTextNode(text.slice(i, j)));
                        const mark = document.createElement("mark");
                        mark.className = "hdd-set-hit";
                        mark.textContent = text.slice(j, j + term.length);
                        frag.appendChild(mark);
                        i = j + term.length;
                    }
                    node.parentNode?.replaceChild(frag, node);
                }
            }
        }
    }

    // ===== 实时验证辅助 =====
    private renderRegexValidation(setting: Setting, rawValue: string): void {
        const lines = rawValue.split("\n").map(s => s.trim()).filter(s => s.length > 0);
        const invalid: string[] = [];
        for (const line of lines) {
            try {
                new RegExp(line, "i");
            } catch {
                invalid.push(line);
            }
        }
        if (invalid.length === 0) {
            setting.descEl.setText(
                "匹配这些正则的标题将被忽略。每行一个正则表达式（无需 / 包裹）。" +
                (lines.length ? " ✓ 当前规则均有效" : "")
            );
            setting.descEl.style.color = "";
        } else {
            setting.descEl.setText(
                "⚠ 以下正则无法解析、将被忽略：" + invalid.map(s => `"${s}"`).join("、")
            );
            setting.descEl.style.color = "var(--text-error)";
        }
    }

    // ====================================================================
    // 主渲染
    // ====================================================================
    /**
     * 数据健康条：索引条数 / 候选篇数 / 缓存体积 / 截断告警 + 「重建索引」。
     * 数据全部取自现有公开入口（`getStats` / `countCandidateFiles` / `getTruncatedTitles` /
     * `isBuilding`），不新增任何全库扫描——打开设置页不会因此变慢。
     */
    private renderDataHealthBar(containerEl: HTMLElement): void {
        const box = containerEl.createDiv({ cls: "hdd-data-health" });
        box.createSpan({ cls: "hdd-dh-label", text: "数据健康" });
        const flag = box.createSpan({ cls: "hdd-dh-flag is-busy", text: "读取中…" });
        const detail = box.createSpan({ cls: "hdd-dh-detail" });
        const rebuild = box.createEl("button", { cls: "hdd-dh-rebuild", text: "重建索引" });
        rebuild.addEventListener("click", () => {
            rebuild.disabled = true;
            flag.setText("正在重建索引…");
            void this.plugin
                .rebuildIndex()
                .catch((e) => {
                    swallow("settings:silent", e);
                })
                .finally(() => {
                    this.display();
                });
        });
        void this.fillDataHealth(flag, detail);
    }

    /** 填充健康条（失败一律当"未知"，绝不让设置页打不开）。 */
    private async fillDataHealth(flag: HTMLElement, detail: HTMLElement): Promise<void> {
        // IHeadingDuplicatePlugin 是设置页自己的最小接口，不含索引实例与 manifest；
        // 这里按需补两个**可选**字段，避免把各测试桩也逼着实现它们。
        const plugin = this.plugin as IHeadingDuplicatePlugin & {
            headingIndex?: {
                getStats(): { totalHeadings: number };
                countCandidateFiles(): number;
                getTruncatedTitles(): Map<string, number>;
                isBuilding(): boolean;
            };
            manifest?: { dir?: string };
        };
        const idx = plugin.headingIndex;
        let sizeKB = 0;
        try {
            const dir = plugin.manifest?.dir;
            if (dir) {
                const st = await this.app.vault.adapter.stat(`${dir}/heading-index-cache.json`);
                sizeKB = st && typeof st.size === "number" ? st.size / 1024 : 0;
            }
        } catch (e) {
            swallow("settings:silent", e);
        }
        const stats = idx?.getStats();
        const candidates = idx?.countCandidateFiles() ?? 0;
        const truncated = idx?.getTruncatedTitles().size ?? 0;
        const total = stats?.totalHeadings ?? 0;

        detail.setText(
            [
                `索引 ${total} 条标题`,
                `候选 ${candidates} 篇`,
                `缓存 ${sizeKB >= 1024 ? `${(sizeKB / 1024).toFixed(1)} MB` : `${Math.round(sizeKB)} KB`}`,
            ].join(" · ")
        );

        // 判定优先级：正在建 > 截断（静默漏报，最危险）> 空索引 > 正常
        let text = "✓ 正常";
        let cls = "is-ok";
        if (idx?.isBuilding()) {
            text = "索引重建中…";
            cls = "is-busy";
        } else if (truncated > 0) {
            text = `⚠ ${truncated} 个标题超出上限被截断，可能漏报`;
            cls = "is-warn";
        } else if (candidates > 0 && total === 0) {
            text = "⚠ 索引为空，建议重建";
            cls = "is-warn";
        }
        flag.setText(text);
        // 用 classList 而不是 removeClass：后者不拆空格（见 DOM 陷阱清单）
        flag.classList.remove("is-ok", "is-warn", "is-busy");
        flag.classList.add(cls);
    }

    /**
     * 三句话上手（2026-11-21 · 三插件统一格式）：① 它帮你做什么 ② 第一步点哪 ③ 三个词什么意思。
     * 刻意不做分步教程——教程用一次就烦；这里只放「读完就能动手」的三行。
     */
    private renderGettingStarted(containerEl: HTMLElement): void {
        const box = containerEl.createDiv({ cls: "hdd-gs" });
        box.createEl("div", { cls: "hdd-gs-title", text: "三句话上手" });
        const rows: Array<[string, string]> = [
            ["① 它帮你做什么", "扫描全库标题，查出重复与相似标题；也能用大纲看长文结构、做结构体检。"],
            ["② 第一步点哪", "命令面板搜「大纲」打开入口；想先看全貌就点「引导与自检」那一页。"],
            ["③ 三个词什么意思", "重复组 = 标题完全一样的几篇；相似组 = 措辞不同但讲同一件事；体检 = 空章节 / 跳级 / 层级过深。"],
        ];
        for (const [k, v] of rows) {
            const row = box.createDiv({ cls: "hdd-gs-row" });
            row.createEl("span", { cls: "hdd-gs-k", text: k });
            row.createEl("span", { cls: "hdd-gs-v", text: v });
        }
    }

    display(): void {
        const { containerEl } = this;
        if (this.searchTimer !== null) {
            clearTimeout(this.searchTimer);
            this.searchTimer = null;
        }
        containerEl.empty();
        containerEl.addClass("hdd-settings");

        // ----- 标题 -----
        containerEl.createEl("h2", { text: "超级大纲 — 设置" });

        // 三句话上手（2026-11-21 · 三插件统一）：位置固定在设置页最顶部。
        this.renderGettingStarted(containerEl);

        // 数据健康条（2026-11-17，阶段 0 收口）：索引体量 / 缓存体积 / 截断风险 + 一键重建。
        // 为什么放这里而不是某个视图首屏：这是「出问题才想起来」的低频维护信息，
        // 塞进视图会跟正文抢地方；但一旦索引残缺（2026-10-24 那次 62/605 事故）用户毫无察觉，
        // 所以必须有一个一眼能看到的位置，而设置页是唯一每个用户都会打开的地方。
        this.renderDataHealthBar(containerEl);

        // 全局「恢复默认设置」：一键回到出厂配置（你的笔记不受影响），二次确认防误触
        new Setting(containerEl)
            .setName("恢复默认设置")
            .setDesc("把所有设置项恢复为出厂默认。做什么：清空你改过的所有选项，回到初始状态。何时用：配置乱了、想从头开始时。注意：你的笔记内容不会被删除，但忽略列表等偏好会一并重置。")
            .addButton((button) =>
                button
                    .setButtonText("恢复默认")
                    .setWarning()
                    .onClick(() => {
                        new ConfirmModal(
                            this.app,
                            "恢复默认设置",
                            "将把所有设置项重置为出厂默认，此操作不可撤销。\n你的笔记内容不受影响。",
                            "恢复默认",
                            true,
                            async () => {
                                this.plugin.settings = structuredClone(DEFAULT_SETTINGS);
                                await this.plugin.saveSettings();
                                this.display();
                            }
                        ).open();
                    })
            )
            .settingEl.addClass("hdd-settings-restore");

        // ----- 搜索框 -----
        const searchRow = containerEl.createDiv({ cls: "hdd-settings-search" });
        const searchInput = searchRow.createEl("input", {
            type: "search",
            placeholder: "搜索设置项...",
            cls: "hdd-settings-search-input",
        }) as HTMLInputElement;
        searchInput.value = this.searchTerm;
        // 2026-11-24：输入中文时逐字 display() 会把输入法合成中的文本框整个换掉，
        // 拼音首个字母（如 g）被直接上屏、后面打不出来。合成期完全不重建，
        // 合成结束/英文输入也走 140ms 防抖，避免每敲一键重排整页。
        let composing = false;
        const applySearch = (value: string, caret: number | null): void => {
            if (this.searchTimer !== null) clearTimeout(this.searchTimer);
            this.searchTimer = setTimeout(() => {
                this.searchTimer = null;
                this.searchTerm = value;
                this.display();
                // 重绘会重建搜索框导致失焦 → 把焦点与光标位置还回去。
                const next = this.containerEl.querySelector<HTMLInputElement>(
                    ".hdd-settings-search-input"
                );
                if (next) {
                    next.focus();
                    try {
                        const pos = caret ?? next.value.length;
                        next.setSelectionRange(pos, pos);
                    } catch (e) {
                        swallow("settings:silent", e);
                    }
                }
            }, 140);
        };
        searchInput.addEventListener("compositionstart", () => {
            composing = true;
        });
        searchInput.addEventListener("compositionend", () => {
            composing = false;
            applySearch(searchInput.value, searchInput.selectionStart);
        });
        searchInput.addEventListener("input", (e) => {
            if (composing || (e as InputEvent).isComposing) return;
            applySearch(searchInput.value, (e.target as HTMLInputElement).selectionStart);
        });
        if (this.searchTerm) {
            searchRow.createDiv({
                cls: "hdd-settings-search-info",
                text: `搜索 "${this.searchTerm}"（跨全部分类）`,
            });
        }

        // ----- 分类页签（设置项较多，按类别分页） -----
        this.renderCategoryTabs(containerEl);

        // ========================================
        // 分组 1：排除规则
        // ========================================
        {
            const body = this.createGroup(containerEl, "排除规则");
            body.createEl("p", {
                text: "符合这些模式的大纲标题不会参与重复检测。每行一个模式，支持通配符 * 或 /正则表达式/。",
                cls: "setting-item-description",
            });

            if (this.createSettingIfMatch(body, "排除模式", "匹配任一模式的标题将被忽略，不会被标记为重复", "通配符 正则")) {
                new Setting(body)
                    .setName("排除模式")
                    .setDesc("匹配任一模式的标题将被忽略，不会被标记为重复。")
                    .addTextArea(text => {
                        text
                            .setPlaceholder("第一章 *\n/第.*章/\n/^\\d+\\./")
                            .setValue(this.plugin.settings.excludePatterns.join("\n"))
                            .onChange(async (value) => {
                                this.plugin.settings.excludePatterns = value
                                    .split("\n")
                                    .map(s => s.trim())
                                    .filter(s => s.length > 0);
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                        text.inputEl.rows = 4;
                    });
            }

            if (this.createSettingIfMatch(body, "正则排除规则", "匹配这些正则的标题将被忽略")) {
                const regexSetting = new Setting(body)
                    .setName("正则排除规则")
                    .setDesc("匹配这些正则的标题将被忽略。每行一个正则表达式（无需 / 包裹），如：^卡片\\|、^\\d+\\、TODO.*。")
                    .addTextArea(text => {
                        text
                            .setPlaceholder("^卡片\\|\n^\\d+\\.\nTODO.*")
                            .setValue(this.plugin.settings.excludeRegexPatterns.join("\n"))
                            .onChange(async (value) => {
                                this.plugin.settings.excludeRegexPatterns = value
                                    .split("\n")
                                    .map(s => s.trim())
                                    .filter(s => s.length > 0);
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                                this.renderRegexValidation(regexSetting, value);
                            });
                        text.inputEl.rows = 3;
                    });

                const regexTextarea = regexSetting.controlEl.querySelector("textarea");
                if (regexTextarea) {
                    this.renderRegexValidation(regexSetting, (regexTextarea as HTMLTextAreaElement).value);
                }
            }

            if (this.createSettingIfMatch(body, "忽略文件夹", "这些文件夹下的文件不参与重复检测")) {
                new Setting(body)
                    .setName("忽略文件夹")
                    .setDesc("这些文件夹下的文件不参与重复检测。每行一个模式，支持通配符 *。如 Daily/、_templates/。")
                    .addTextArea(text => {
                        text
                            .setPlaceholder("Daily/\n_templates/\nArchive/*")
                            .setValue(this.plugin.settings.ignoreFolderPatterns.join("\n"))
                            .onChange(async (value) => {
                                this.plugin.settings.ignoreFolderPatterns = value
                                    .split("\n")
                                    .map(s => s.trim())
                                    .filter(s => s.length > 0);
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                        text.inputEl.rows = 3;
                    });
            }

            if (this.createSettingIfMatch(body, "忽略文件", "匹配这些模式的文件不参与重复检测")) {
                new Setting(body)
                    .setName("忽略文件")
                    .setDesc("匹配这些模式的文件不参与重复检测。每行一个模式，支持通配符 *。如 *.template.md。")
                    .addTextArea(text => {
                        text
                            .setPlaceholder("*.template.md\nUntitled*.md")
                            .setValue(this.plugin.settings.ignoreFilePatterns.join("\n"))
                            .onChange(async (value) => {
                                this.plugin.settings.ignoreFilePatterns = value
                                    .split("\n")
                                    .map(s => s.trim())
                                    .filter(s => s.length > 0);
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                        text.inputEl.rows = 3;
                    });
            }

            if (this.createSettingIfMatch(body, "忽略标题（正则）", "每行一条正则，匹配的标题不参与重复检测")) {
                new Setting(body)
                    .setName("忽略标题（正则）")
                    .setDesc("每行一条 JavaScript 正则表达式，匹配的标题不参与重复检测（与手动「忽略」等效）。例如 ^第.*章$ 忽略所有「第X章」；TODO.* 忽略以 TODO 开头的标题。修改后需要重建索引。")
                    .addTextArea(text => {
                        text
                            .setPlaceholder("^第.*章$\n^TODO.*\n^草稿")
                            .setValue(this.plugin.settings.ignoreTitlePatterns.join("\n"))
                            .onChange(async (value) => {
                                this.plugin.settings.ignoreTitlePatterns = value
                                    .split("\n")
                                    .map(s => s.trim())
                                    .filter(s => s.length > 0);
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                        text.inputEl.rows = 3;
                    });
            }

            if (this.createSettingIfMatch(body, "忽略日期标题", "把日期型一级标题排除出重复检测")) {
                new Setting(body)
                    .setName("忽略日期型标题")
                    .setDesc("开启后，形如「2026-09-05 星期六」「2026年9月5日」等日期型标题不再参与重复检测。适用于把「日期 = 一级标题、文章 = 二级标题」当作文件系统层级使用的情况。修改后需要重建索引。")
                    .addToggle(t => t
                        .setValue(this.plugin.settings.ignoreDateHeadings)
                        .onChange(async (v) => {
                            this.plugin.settings.ignoreDateHeadings = v;
                            await this.plugin.saveSettings();
                            this.scheduleRebuild();
                        }));
            }

            if (this.createSettingIfMatch(body, "忽略标题前缀", "以这些前缀开头的标题不参与重复检测")) {
                new Setting(body)
                    .setName("忽略标题前缀")
                    .setDesc("每行一个前缀，标题以其中任一开头则不参与重复检测。用于跳过按固定模板/卡片开头的标题，例如「文章」「卡片」「📌」。修改后需要重建索引。")
                    .addTextArea(text => {
                        text
                            .setPlaceholder("文章\n卡片\n📌")
                            .setValue(this.plugin.settings.ignoreTitlePrefixes.join("\n"))
                            .onChange(async (value) => {
                                this.plugin.settings.ignoreTitlePrefixes = value
                                    .split("\n")
                                    .map(s => s.trim())
                                    .filter(s => s.length > 0);
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                        text.inputEl.rows = 3;
                    });
            }

            if (this.createSettingIfMatch(body, "忽略短标题", "字符数少于此值的标题不参与重复检测")) {
                new Setting(body)
                    .setName("忽略短标题（少于 X 字符不检测）")
                    .setDesc("字符数少于此值的标题不参与重复检测。设为 0 表示不限制；建议 3-5。例如设为 3 可忽略「第一章」这类短标题。")
                    .addText(text => {
                        text
                            .setPlaceholder("5")
                            .setValue(String(this.plugin.settings.minTitleLength))
                            .onChange(async (value) => {
                                const num = parseInt(value);
                                if (!isNaN(num) && num >= 0) {
                                    this.plugin.settings.minTitleLength = num;
                                    await this.plugin.saveSettings();
                                    this.scheduleRebuild();
                                }
                            });
                        text.inputEl.type = "number";
                        text.inputEl.style.width = "80px";
                    });
            }

            if (this.createSettingIfMatch(body, "文档内替换排除", "文档内批量替换默认保护（排除）项，每行一条")) {
                new Setting(body)
                    .setName("文档内替换默认排除（保护）项")
                    .setDesc(
                        "「文档内批量替换」弹窗打开时预填的排除项（持久保存，无需每次手动添加）。" +
                        "每行一条：命中后「紧接」这些字符时跳过（如 ! 保护所有 callout [!...]）；" +
                        "以 line: 开头的表示「命中所在行包含该文本则整行跳过」，用于保护整块内容，例如 " +
                        "line:> [!highlight 会保护 > [!highlight-笔记] 等全部高亮块，任何查找都不会破坏它们。"
                    )
                    .addTextArea(text => {
                        text
                            .setPlaceholder("!\nline:> [!highlight")
                            .setValue(this.plugin.settings.replaceExclusions)
                            .onChange(async (value) => {
                                this.plugin.settings.replaceExclusions = value;
                                await this.plugin.saveSettings();
                            });
                        text.inputEl.rows = 3;
                    });
            }

            if (this.createSettingIfMatch(body, "标题等级范围", "限制检测的标题等级范围，可分别设置最小/最大层级")) {
                new Setting(body)
                    .setName("最低参与等级（最小层级）")
                    .setDesc(
                        "参与重复判定的标题，其层级必须 ≥ 该值。" +
                        "默认「1」= 从 H1（文档标题）开始全部纳入；" +
                        "设为「3」则只从 H3 起（跳过 H1/H2 文档标题与一级分节）。"
                    )
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("1", "一级标题 (#)（默认）")
                            .addOption("2", "二级标题 (##)")
                            .addOption("3", "三级标题 (###)")
                            .addOption("4", "四级标题 (####)")
                            .addOption("5", "五级标题 (#####)")
                            .addOption("6", "六级标题 (######)");
                        dropdown.setValue(String(this.plugin.settings.minHeadingLevel));
                        dropdown.onChange(async (value) => {
                            const level = parseInt(value);
                            if (!isNaN(level) && level >= 1 && level <= 6) {
                                this.plugin.settings.minHeadingLevel = level;
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            }
                        });
                    });

                new Setting(body)
                    .setName("最高参与等级（最大层级）")
                    .setDesc(
                        "参与重复判定的标题，其层级必须 ≤ 该值。" +
                        "默认「3」= 只到 H3（###），忽略 H4~H6 这类细碎小标题；" +
                        "设为「6」则检测全部等级（含命名内容块的小标题）。"
                    )
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("1", "仅一级标题 (#)")
                            .addOption("2", "一级和二级标题 (##)")
                            .addOption("3", "最高到三级标题 (###)（默认）")
                            .addOption("4", "最高到四级标题 (####)")
                            .addOption("5", "最高到五级标题 (#####)")
                            .addOption("6", "全部等级");
                        dropdown.setValue(String(this.plugin.settings.maxHeadingLevel));
                        dropdown.onChange(async (value) => {
                            const level = parseInt(value);
                            if (!isNaN(level) && level >= 1 && level <= 6) {
                                this.plugin.settings.maxHeadingLevel = level;
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            }
                        });
                    });

                new Setting(body)
                    .setName("恢复推荐等级范围（H1~H3）")
                    .setDesc(
                        "⚠ 若你的库里存过旧的等级设置（例如 maxHeadingLevel=6），重建索引并不会把它改回默认值——" +
                        "重建只重扫文件、不修改设置，而持久化的旧值优先级高于代码默认。点此恢复为推荐的 H1~H3 并立即重建索引。"
                    )
                    .addButton(btn => btn
                        .setButtonText("恢复默认")
                        .setCta()
                        .onClick(async () => {
                            this.plugin.settings.minHeadingLevel = DEFAULT_SETTINGS.minHeadingLevel;
                            this.plugin.settings.maxHeadingLevel = DEFAULT_SETTINGS.maxHeadingLevel;
                            await this.plugin.saveSettings();
                            this.scheduleRebuild();
                            new Notice(
                                `已恢复默认等级范围：H${DEFAULT_SETTINGS.minHeadingLevel}~H${DEFAULT_SETTINGS.maxHeadingLevel}，正在重建索引…`
                            );
                            this.display();
                        }));
            }

            if (this.createSettingIfMatch(body, "缓存管理", "手动控制索引缓存：重新扫描全库，或清除缓存文件后从零重建")) {
                new Setting(body)
                    .setName("重新扫描全库索引")
                    .setDesc(
                        "立即按当前设置重新扫描所有文档的标题并重建索引。" +
                        "等价于你在设置里改动任意索引口径后插件自动执行的重建，仅在你想手动触发时使用。"
                    )
                    .addButton(btn => {
                        btn.setButtonText("重新扫描").onClick(() => {
                            new Notice("正在重新扫描全库索引…");
                            Promise.resolve(this.plugin.rebuildIndex()).catch((e) => {
                                console.error("[HDD] 重建索引失败:", e);
                                new Notice("索引重建失败，详情见控制台。", NOTICE_MS.important);
                            });
                        });
                    });

                new Setting(body)
                    .setName("清除缓存文件并重建")
                    .setDesc(
                        "删除插件目录下的 heading-index-cache.json，再从零全量重建。" +
                        "用于怀疑缓存损坏或口径错乱（例如改了层级后仍看到旧结果）时强制刷新，不读取任何旧缓存。"
                    )
                    .addButton(btn => {
                        btn.setButtonText("清除并重建").setWarning().onClick(() => {
                            if (!confirm("确定清除索引缓存文件并从零重建？此操作会临时清空已收录的重复统计，随后自动重新扫描全库。")) {
                                return;
                            }
                            new Notice("正在清除缓存并重建索引…");
                            Promise.resolve(this.plugin.clearCacheAndRebuild()).catch((e) => {
                                console.error("[HDD] 清除缓存重建失败:", e);
                                new Notice("清除缓存重建失败，详情见控制台。", NOTICE_MS.important);
                            });
                        });
                    });
            }

            if (this.createSettingIfMatch(body, "排除同一文档内的重复/相似", "忽略仅出现在同一篇笔记内的重复或相似标题")) {
                new Setting(body)
                    .setName("排除同一文档内的重复/相似标题")
                    .setDesc(
                        "开启后，仅出现在同一篇笔记内的重复或相似标题将被忽略——" +
                        "例如网页导出时同一文本被同时记为一级标题和二级标题的情况。" +
                        "跨文档的重复/相似不受影响。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.excludeSameFile)
                            .onChange(async (value) => {
                                this.plugin.settings.excludeSameFile = value;
                                await this.plugin.saveSettings();
                                this.plugin.refreshBrowserView();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "检测同一文档内重复标题", "复制同一文档多个相同标题时也标记为重复")) {
                new Setting(body)
                    .setName("检测同一文档内重复标题")
                    .setDesc(
                        "开启后，即使重复标题都出现在同一篇笔记内（例如你复制了同一文档里的几个相同大纲标题做测试），" +
                        "也会被标记为重复。与上方\u201C排除同一文档内的重复/相似标题\u201D相互独立：" +
                        "后者控制跨文档重复是否排除自身文件，本项控制本文件内重复是否也算重复。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.detectSameFileDuplicates)
                            .onChange(async (value) => {
                                this.plugin.settings.detectSameFileDuplicates = value;
                                await this.plugin.saveSettings();
                                this.plugin.refreshWordCountView();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "默认折叠重复组", "开启后重复大纲浏览器中的各组默认折叠收起")) {
                new Setting(body)
                    .setName("默认折叠重复组")
                    .setDesc("开启后，重复大纲浏览器中的各组默认折叠收起，避免列表过长。可点击展开查看详情。")
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.defaultCollapsed)
                            .onChange(async (value) => {
                                this.plugin.settings.defaultCollapsed = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }
        }

        // ========================================
        // 分组 2：相似检测
        // ========================================
        {
            const body = this.createGroup(containerEl, "相似检测");

            if (this.createSettingIfMatch(body, "启用相似检测", "不仅检测完全相同的标题也检测高度相似的标题")) {
                new Setting(body)
                    .setName("启用相似检测")
                    .setDesc("不仅检测完全相同的标题，也检测高度相似的标题（如大小写、标点差异）。")
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.enableSimilarityDetection)
                            .onChange(async (value) => {
                                this.plugin.settings.enableSimilarityDetection = value;
                                await this.plugin.saveSettings();
                                this.plugin.rescheduleSimilarityOnSettingsChange();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "相似度阈值", "Dice 系数阈值高于此值视为相似标题")) {
                new Setting(body)
                    .setName("相似度阈值")
                    .setDesc("Dice 系数阈值，高于此值视为相似标题。1.0=完全相同，0.85=高度相似，0.5=部分相似。")
                    .addSlider(slider => {
                        slider
                            .setLimits(0.5, 1.0, 0.01)
                            .setValue(this.plugin.settings.similarityThreshold)
                            .setDynamicTooltip()
                            .onChange(async (value) => {
                                this.plugin.settings.similarityThreshold = value;
                                await this.plugin.saveSettings();
                                this.plugin.rescheduleSimilarityOnSettingsChange();
                            });
                    });
            }
        }

        // ========================================
        // 分组 3：标题清洗
        // ========================================
        {
            const body = this.createGroup(containerEl, "标题清洗");

            if (this.createSettingIfMatch(body, "自动清洗标题", "按分隔符拆分标题取最长片段")) {
                new Setting(body)
                    .setName("自动清洗标题")
                    .setDesc("按分隔符拆分标题，取最长片段作为核心标题。可用于剥离作者、来源等附加信息。")
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.enableAutoClean)
                            .onChange(async (value) => {
                                this.plugin.settings.enableAutoClean = value;
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "清洗分隔符", "用于拆分标题的字符")) {
                new Setting(body)
                    .setName("清洗分隔符")
                    .setDesc("用于拆分标题的字符，最长的片段将作为核心标题参与匹配。")
                    .addText(text => {
                        text
                            .setPlaceholder("| - —— – ·")
                            .setValue(this.plugin.settings.cleanSeparators)
                            .onChange(async (value) => {
                                this.plugin.settings.cleanSeparators = value;
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "别名桥接匹配", "把人民网评：xxx与xxx识别为同一主题")) {
                new Setting(body)
                    .setName("别名桥接匹配（缺口 C）")
                    .setDesc(
                        "开启后，对标题做「去修饰前缀/尾缀、emoji 归一、清洗片段」等别名处理，" +
                        "把「人民网评：xxx」与「xxx」、或带 emoji/空格差异的同一文章名识别为同一主题，" +
                        "避免归一化/清洗差异导致的漏报（你以为没收录，其实已收录）。仅增强跨文档精确匹配，不影响相似聚类。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.aliasMatching)
                            .onChange(async (value) => {
                                this.plugin.settings.aliasMatching = value;
                                await this.plugin.saveSettings();
                                this.scheduleRebuild();
                            });
                    });

                if (this.createSettingIfMatch(body, "frontmatter标题识别", "把frontmatter的title也纳入跨文档重复判定")) {
                    new Setting(body)
                        .setName("frontmatter 标题识别（#1）")
                        .setDesc(
                            "开启后，除文档内 # 标题外，还会读取每个文件 YAML frontmatter 的 title 字段，" +
                            "将其作为文章名纳入跨文档重复判定（粘贴提示/状态栏/搜索/字数视图都会命中）。" +
                            "frontmatter 标题仅参与判定，不会在编辑器内高亮。"
                        )
                        .addToggle(toggle => {
                            toggle
                                .setValue(this.plugin.settings.frontmatterTitle)
                                .onChange(async (value) => {
                                    this.plugin.settings.frontmatterTitle = value;
                                    await this.plugin.saveSettings();
                                    this.scheduleRebuild();
                                });
                        });
                }

                if (this.createSettingIfMatch(body, "微信摘录预设", "一键套用微信摘录推荐配置")) {
                    new Setting(body)
                        .setName("微信摘录预设模式（#9）")
                        .setDesc(
                            "开启后一键套用微信摘录推荐配置：分隔符含「：/｜/·」、启用别名桥接、frontmatter 标题识别、" +
                            "忽略「目录/参考/参考资料」等常见非文章标题。套用后如需微调，可在对应分组单独修改。"
                        )
                        .addToggle(toggle => {
                            toggle
                                .setValue(this.plugin.settings.wechatPreset)
                                .onChange(async (value) => {
                                    this.plugin.settings.wechatPreset = value;
                                    await this.plugin.applyWechatPreset(value);
                                    await this.plugin.saveSettings();
                                    this.scheduleRebuild();
                                });
                        });
                }
            }
        }

        // ========================================
        // 分组 4：字数统计
        // ========================================
        {
            const body = this.createGroup(containerEl, "字数统计");

            if (this.createSettingIfMatch(body, "统计模式", "选择按中文字符数或英文单词数统计")) {
                new Setting(body)
                    .setName("统计模式")
                    .setDesc("选择按中文字符数或英文单词数统计。")
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("chinese", "中文字符")
                            .addOption("english", "英文单词")
                            .setValue(this.plugin.settings.wordCountMode)
                            .onChange(async (value: "chinese" | "english") => {
                                this.plugin.settings.wordCountMode = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "书籍类别属性名", "书籍大纲「书籍总览 → 按类别」读取的 frontmatter 属性")) {
                new Setting(body)
                    .setName("书籍类别属性名")
                    .setDesc(
                        "「书籍大纲 → 书籍总览 → 按类别」读取的 frontmatter 属性名（默认「书籍」）。该属性兼作「这是书」的标记：写了它才被收录，值就是类别（如 联邦 / 欧盟）；写了但值为空归入「未分类」；没写的笔记视为不是书，不显示。",
                    )
                    .addText(text => {
                        text
                            .setPlaceholder("书籍")
                            .setValue(this.plugin.settings.bookCategoryProperty ?? "书籍")
                            .onChange(async (value: string) => {
                                const v = value.trim();
                                this.plugin.settings.bookCategoryProperty = v || "书籍";
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "合集属性名", "书籍总览 按合集 分组 内容重叠 收成一组")) {
                new Setting(body)
                    .setName("合集属性名")
                    .setDesc(
                        "「书籍大纲 → 书籍总览 → 按合集」读取的 frontmatter 属性名（默认「合集」）。" +
                            "给主题相同 / 内容重叠的几篇笔记写同一个值（如 `合集: 欧盟法`，也可写数组），" +
                            "它们就会收成一组；没写该属性的书归入「未归入合集」。留空 = 关闭这个维度。",
                    )
                    .addText(text => {
                        text
                            .setPlaceholder("合集")
                            .setValue(this.plugin.settings.bookCollectionProperty ?? "合集")
                            .onChange(async (value: string) => {
                                // 允许留空：等于关掉「合集」维度（与类别不同，类别留空会回退默认值）
                                this.plugin.settings.bookCollectionProperty = value.trim();
                                await this.plugin.saveSettings();
                            });
                    });
            }



            // v2.0.65：章节过长上限（健康报告 + 收藏面板共用同一个阈值）
            if (this.createSettingIfMatch(
                body,
                "章节过长上限",
                "章节健康度提示该拆 字数上限 章节太长 拆开 收藏标红 警示色"
            )) {
                new Setting(body)
                    .setName("章节过长上限")
                    .setDesc(
                        "单个章节的自身正文（不含子章节）超过该字数时：章节健康度报告提示该拆，" +
                            "「大纲收藏」面板里该收藏的字数显示为警示色。设为 0 关闭这项检查。"
                    )
                    .addText((text) => {
                        text
                            .setPlaceholder("3000")
                            .setValue(String(this.plugin.settings.sectionWordLimit))
                            .onChange(async (value) => {
                                const n = Number(value.trim());
                                this.plugin.settings.sectionWordLimit =
                                    Number.isFinite(n) && n >= 0 ? Math.floor(n) : 3000;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            // v2026.11.10：章节评分（02 章节评分机制）——面板为主入口，编辑器内默认关
            if (this.createSettingIfMatch(
                body,
                "章节评分",
                "在悬浮大纲面板给章节打 1–6 分，并按加权算出文档分（5/6 分权重更高，不让好文档被埋没）；编辑器内徽标默认关闭，因为那里已有较多装饰",
                "章节 评分 1-6 人工 加权 文档分 悬浮大纲 面板 不相关 section score"
            )) {
                new Setting(body)
                    .setName("悬浮大纲面板显示章节评分")
                    .setDesc(
                        "每个大纲条目右侧显示分数（人工分实心、自动建议分弱化），面板顶部显示文档加权分。" +
                            "在条目的「⋯」菜单里给 1–6 分：5 / 6 分只由你手动给，算法建议分上限 4。" +
                            "文档分 = 章节加权均值 + 五六分章节的尖峰提成，只算当前文档、不做全库排名。"
                    )
                    .addToggle((t) =>
                        t.setValue(this.plugin.settings.sectionScorePanel !== false).onChange(
                            async (v) => {
                                this.plugin.settings.sectionScorePanel = v;
                                await this.plugin.saveSettings();
                            }
                        )
                    );
                new Setting(body)
                    .setName("编辑器内也显示章节档位徽标")
                    .setDesc(
                        "默认关闭：编辑器里已有字数、H 等级、重复标记、变更角标等装饰，再叠一枚容易挤。" +
                            "开启后在标题行尾常驻「优 / 良 / 待整」，右键标题仍可标为不相关。"
                    )
                    .addToggle((t) =>
                        t.setValue(this.plugin.settings.sectionScoreInline === true).onChange(
                            async (v) => {
                                this.plugin.settings.sectionScoreInline = v;
                                await this.plugin.saveSettings();
                            }
                        )
                    );
            }

            // v2026.10.06：编辑器内章节字数（行内小签，纯本插件实现，不依赖 Better Word Count）
            if (this.createSettingIfMatch(
                body,
                "编辑器内显示章节字数",
                "在每个标题行末尾显示等级徽标（H1~H6）与该章节字数（自身 / 含子章节），鼠标移到该行再浮出「本节之后剩余字数」",
                "行内 标题 字数 章节 编辑器 剩余 悬浮 小签 inline Better Word Count 替代"
            )) {
                new Setting(body)
                    .setName("编辑器内显示章节字数")
                    .setDesc(
                        "在每个标题行末尾常驻显示「自身 / 含子章节」字数（没有子章节时只显示一个数）；" +
                            "统计口径与「大纲字数」面板一致（跟随上面的「统计模式」）。" +
                            "每个标题行末尾显示「等级徽标 + 自身 / 含子章节」字数（没有子章节时只显示一个数）；" +
                            "统计口径与「大纲字数」面板一致（跟随上面的「统计模式」）。" +
                            "纯插件实现，不依赖 Better Word Count。默认开启 —— 每次敲键都要重算，" +
                            "超长文档（>40 万字符）会自动停用；嫌吵可在此关闭。"
                    )
                    .addToggle((toggle) =>
                        toggle
                            .setValue(this.plugin.settings.headingCountEnabled)
                            .onChange(async (value) => {
                                this.plugin.settings.headingCountEnabled = value;
                                await this.plugin.saveSettings();
                            })
                    );
            }

            // v2026.10.11：行首等级徽标的显示时机（主题徽章撞车修复）
            if (this.createSettingIfMatch(
                body,
                "行首等级徽标显示时机",
                "行首 H1~H6 徽标的显示方式：常驻 / 悬停浮现 / 隐藏（主题自带标题徽章时选后两者避免重复）",
                "等级 徽标 H1 H2 级别 badge 重复 主题 Ink 撞车 隐藏 悬停 常驻"
            )) {
                new Setting(body)
                    .setName("行首等级徽标显示时机")
                    .setDesc(
                        "标题文字前那枚 `H1~H6` 小胶囊的显示方式。" +
                            "很多主题（如 Ink）自带标题等级徽章且默认开启，与本徽标并排会出现" +
                            "两个等级标记（一个描边大胶囊 + 一个灰色小胶囊）；**默认「隐藏」**，" +
                            "即行首不再画等级，只留行尾的字数小签。想恢复可选「悬停显示」（鼠标移到" +
                            "该行才浮现）或「总是显示」。"
                    )
                    .addDropdown((dd) => {
                        dd.addOption("always", "总是显示");
                        dd.addOption("hover", "悬停显示");
                        dd.addOption("hidden", "隐藏（默认）");
                        dd.setValue(this.plugin.settings.headingCountLevelBadge ?? "hover");
                        dd.onChange(async (value) => {
                            this.plugin.settings.headingCountLevelBadge =
                                value === "always" || value === "hidden" ? value : "hover";
                            await this.plugin.saveSettings();
                        });
                    });
            }

            if (this.createSettingIfMatch(
                body,
                "悬停显示剩余字数 z",
                "鼠标移到标题行上时，在行内字数后浮出「本节之后剩余字数 z」。默认关闭 —— 三个数字同时出现偏吵",
                "剩余 悬停 hover remaining 本节之后 后面还剩多少"
            )) {
                new Setting(body)
                    .setName("悬停显示剩余字数")
                    .setDesc(
                        "开启后，鼠标移到标题行上时会在字数后浮出一枚极淡的小字 = 本节写完之后、文档后面还剩多少字。" +
                            "不悬停就不显示，避免行内太吵。需先开启「编辑器内显示章节字数」。"
                    )
                    .addToggle((toggle) =>
                        toggle
                            .setValue(this.plugin.settings.headingCountShowRemaining)
                            .onChange(async (value) => {
                                this.plugin.settings.headingCountShowRemaining = value;
                                await this.plugin.saveSettings();
                            })
                    );

                // 2026-10-06：与 Better Word Count 的冲突提醒。
                // 本插件的行内字数是**自绘**的（不依赖 BWC），但 BWC 自带
                // 「Display word count for sections」会在**同一个标题行**也画一套数字
                // → 一个标题两套数字，用户会以为是 bug 或以为自己设错了。
                // BWC 是别的插件、开关在它自己那边，本插件无法代关，只能明确告知路径。
                const bwcTip = new Setting(body);
                bwcTip.setName("与 Better Word Count 同用时");
                bwcTip.setDesc(
                    "本插件的行内章节字数是自绘的，不依赖 Better Word Count。" +
                        "若你同时装了 BWC，请到它的设置里**关掉**「Display word count for sections」" +
                        "（Display word count for sections）—— 否则同一个标题行会出现两套数字，看起来像 bug。" +
                        "BWC 的其他功能（总字数、日进度等）不受影响，可以继续用。"
                );
                bwcTip.settingEl.addClass("hdd-bwc-tip");
            }

            // v2.0.58：层级字号分配（H1~H6）+ 实时预览
            if (this.createSettingIfMatch(
                body,
                "大纲层级字号",
                "「大纲字数」面板中各级标题的字号，可按层级自行分配",
                "字体大小 H1 H2 H3 H4 H5 H6 文本大小"
            )) {
                this.renderWordCountLevelFontSizes(body);
            }
        }

        // ========================================
        // 分组 4.5：大纲目录（TOC）（v2.0.61）
        // ========================================
        {
            const body = this.createGroup(containerEl, "大纲目录（TOC）");

            if (this.createSettingIfMatch(
                body,
                "目录收录层级",
                "生成大纲目录时收录到几级标题",
                "目录 TOC 层级 H1 H2 H3 H4 H5 H6"
            )) {
                new Setting(body)
                    .setName("目录收录层级")
                    .setDesc(
                        "执行「插入/更新大纲目录」时，收录到几级标题。默认最高到 H3（###）：" +
                        "再往下通常是细碎小标题，放进目录反而不好扫读。\n" +
                        "标题改名后再执行一次该命令即可刷新目录，无需先手动删除。"
                    )
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("1", "仅一级标题 (#)")
                            .addOption("2", "最高到二级标题 (##)")
                            .addOption("3", "最高到三级标题 (###)（默认）")
                            .addOption("4", "最高到四级标题 (####)")
                            .addOption("5", "最高到五级标题 (#####)")
                            .addOption("6", "全部等级（含 H6）")
                            .setValue(String(this.plugin.settings.tocMaxLevel))
                            .onChange(async (value) => {
                                this.plugin.settings.tocMaxLevel = normalizeTocMaxLevel(value);
                                await this.plugin.saveSettings();
                            });
                    });
            }
        }

        // ========================================
        // 分组 4.6：悬浮大纲（Floating TOC）
        // ========================================
        this.renderFloatingTocSection(containerEl);

        // ========================================
        // 分组 4.7：编辑工具栏（只在笔记页显示）
        // ========================================
        {
            const body = this.createGroup(containerEl, "编辑工具栏");
            renderEditorToolbarSettings(body, this.plugin as unknown as ToolbarSettingsHost);
        }

        // ========================================
        // 分组 5：重复提醒
        // ========================================
        {
            // P1 修复：原先这里叫"高亮标记样式"，放着「完全重复颜色 / 相似标题颜色」两个输入框。
            // 编辑器内高亮自 2.0.50 起已废弃，这两个颜色的唯一消费者（.cm-line.hdd-dup-line.* 等
            // CSS 规则）随之失效 —— 用户改了颜色却看不到任何变化，只能以为是插件坏了。
            // 与其留着误导，不如删掉选项和配套 CSS 变量写入，名字也改成与实际作用相符的"重复提醒"。
            const body = this.createGroup(containerEl, "重复提醒");

            if (this.createSettingIfMatch(body, "跨文档重复提醒", "跨文档重复时弹出新增重复通知")) {
                new Setting(body)
                    .setName("跨文档重复提醒")
                    .setDesc(
                        "标题在其它文件中也出现（跨库重复）时，保存/切换文件后弹出「新增重复」通知。" +
                        "关闭后仍会在面板与状态栏统计重复，只是不再主动弹通知。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.highlightCrossDuplicates)
                            .onChange(async (value) => {
                                this.plugin.settings.highlightCrossDuplicates = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "粘贴时主动提示已收录", "粘贴含标题内容时若库里已收录则弹持久通知")) {
                new Setting(body)
                    .setName("粘贴时主动提示已收录（缺口 E）")
                    .setDesc(
                        "粘贴内容时，若其中包含的标题在库里已存在（跨文档重复），立即弹出一条持久通知（8 秒、每次粘贴独立判断、不防抖合并），" +
                        "避免高亮滚出视野而错过。\n" +
                        "提示示例：\n" +
                        "• 单条：「📚《人民网评：xxx》你之前已收录过（在《文档A》）。这次粘贴不会重复创建，可直接跳原文档查看。」\n" +
                        "• 多条：「📚 这 3 个标题你之前都收录过：《A》、《B》、《C》 等。」"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.notifyOnPaste)
                            .onChange(async (value) => {
                                this.plugin.settings.notifyOnPaste = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "粘贴前拦截已收录标题", "粘贴已收录标题前先弹三选而非事后通知")) {
                new Setting(body)
                    .setName("粘贴前拦截已收录标题（S1）")
                    .setDesc(
                        "粘贴内容包含已收录标题时，在落盘前弹出三选：仍要粘贴 / 仅插入链接 / 取消，并拦截默认粘贴行为，" +
                        "取代「粘贴后」才弹出的通知，避免误把整篇重复内容贴进文档。\n" +
                        "若关闭，则退化为原「粘贴后提示」行为。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.pastePreCheck)
                            .onChange(async (value) => {
                                this.plugin.settings.pastePreCheck = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "手动输入时提示已收录", "手动键入标题时若库里已收录也弹警告")) {
                new Setting(body)
                    .setName("手动输入时提示已收录（缺口 E2）")
                    .setDesc(
                        "手动在编辑器键入 # 标题时，若标题在库里已收录（跨文档重复）则弹警告 Notice（8 秒、3 秒内同标题不重复提示）。" +
                        "与「粘贴时提示」互补：覆盖从微信直接复制标题到正文、或手打标题的场景。\n" +
                        "注意：编辑器内不再给标题加背景高亮（v2.0.50 起该路线废弃，相关代码移入 src/_archive/ 作技术储备）。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.notifyOnInput)
                            .onChange(async (value) => {
                                this.plugin.settings.notifyOnInput = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "状态栏显示已收录数", "状态栏常驻显示当前文档已收录处数")) {
                new Setting(body)
                    .setName("状态栏显示已收录数（缺口 E）")
                    .setDesc(
                        "在状态栏常驻显示当前笔记的已收录情况，随文件切换/编辑实时更新，" +
                        "即使不打开重复大纲浏览器也能一眼看到本篇里有哪些标题已收录过。\n" +
                        "显示示例：\n" +
                        "• 「📚 本文 3 处已收录过」\n" +
                        "• 「📚 本文暂无已收录标题」"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.statusBarCollectedCount)
                            .onChange(async (value) => {
                                this.plugin.settings.statusBarCollectedCount = value;
                                await this.plugin.saveSettings();
                                this.plugin.updateStatusBarVisibility();
                            });
                    });
            }
        }

        // ========================================
        // 分组 6：对比引擎
        // ========================================
        {
            const body = this.createGroup(containerEl, "对比引擎（扁平化双向映射）");
            body.createEl("p", {
                text: '对比两段正文时，先剥离换行符再做字符级 Diff（\\n 只是排版噪音而非语义边界），从而能识别\u201C同一段文字被不同方式拆成多段\u201D的跨段落重复，并保留原始排版。',
                cls: "setting-item-description",
            });

            if (this.createSettingIfMatch(body, "忽略空白字符", "额外剥离空格全角空格后再比较")) {
                new Setting(body)
                    .setName("忽略空白字符")
                    .setDesc('额外剥离空格/全角空格后再比较，可识别 "A B" 与 "AB" 相同；代价是无法区分 "第 一章" 与 "第一章"。默认关闭。')
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.flatIgnoreWhitespace)
                            .onChange(async (value) => {
                                this.plugin.settings.flatIgnoreWhitespace = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }
        }

        // ========================================
        // 分组 7：合并选项
        // ========================================
        {
            const body = this.createGroup(containerEl, "合并选项");

            if (this.createSettingIfMatch(body, "来源标注风格", "合并文件中标注各来源的方式")) {
                new Setting(body)
                    .setName("来源标注风格")
                    .setDesc("合并文件中标注各来源的方式。")
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("hidden", "%% 隐藏注释 %%")
                            .addOption("callout", "> [!source] 折叠块")
                            .setValue(this.plugin.settings.commentStyle)
                            .onChange(async (value: "hidden" | "callout") => {
                                this.plugin.settings.commentStyle = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "自动添加来源标注", "合并时自动为各来源独有内容添加标注")) {
                new Setting(body)
                    .setName("自动添加来源标注")
                    .setDesc("合并时自动为各来源独有内容添加【以下内容来自文件】标注。")
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.autoIncludeSourceLabel)
                            .onChange(async (value) => {
                                this.plugin.settings.autoIncludeSourceLabel = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "合并后处理源文档", "合并创建文件后如何处理源文档中的原段落（S9）")) {
                new Setting(body)
                    .setName("合并后处理源文档（S9）")
                    .setDesc(
                        "合并创建审阅文件后，如何处理各源文档里的原段落：\n" +
                        "• 仅新建：不动源文档（默认）。\n" +
                        "• 替换为链接：把源段落换成 [[合并审核-xxx]] 链接，避免重复正文残留。\n" +
                        "• 删除源段落：删除源段落，并在修改前对源文件做时间戳备份（存到库内 .hdd-backups/ 目录）。"
                    )
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("none", "仅新建（不改源文档）")
                            .addOption("link", "替换为合并文件链接")
                            .addOption("delete", "删除源段落（带备份）")
                            .setValue(this.plugin.settings.mergeWriteBack)
                            .onChange(async (value: "none" | "link" | "delete") => {
                                this.plugin.settings.mergeWriteBack = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            // M8：把旧版「与笔记同目录」的 .hdd-bak 备份收进集中备份目录（清理笔记目录污染）。
            if (this.createSettingIfMatch(body, "整理旧版备份", "把旧版合并备份迁移到 .hdd-backups/ 目录")) {
                new Setting(body)
                    .setName("整理旧版合并备份")
                    .setDesc(
                        "旧版备份生成在笔记同目录（xx.md.hdd-bak-<时间戳>），会污染笔记目录。\n" +
                        "点此把它们迁到库内 .hdd-backups/ 目录（每份文件保留最近 10 份）。"
                    )
                    .addButton(btn => {
                        btn.setButtonText("整理旧备份");
                        btn.onClick(async () => {
                            const legacy = await listLegacyBackups(this.app);
                            if (legacy.length === 0) {
                                new Notice("没有需要整理的旧版备份（笔记目录里没有 .hdd-bak 文件）。");
                                return;
                            }
                            const moved = await migrateLegacyBackups(this.app);
                            new Notice(`已整理 ${moved} 份旧备份到 .hdd-backups/ 目录。`);
                        });
                    });
            }

            // —— 合并落地方式（本轮新增）——
            if (this.createSettingIfMatch(body, "合并落地方式", "合并结果存放位置")) {
                new Setting(body)
                    .setName("合并落地方式")
                    .setDesc("就地合并：把并集写回主文档该标题下，其余重复处替换为指向主文档的链接（默认）。新建文件：保持原有「合并审核-xxx.md」流程。")
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("inplace", "就地合并到主文档（默认）")
                            .addOption("newfile", "新建合并审阅文件")
                            .setValue(this.plugin.settings.mergeLanding)
                            .onChange(async (value: "inplace" | "newfile") => {
                                this.plugin.settings.mergeLanding = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "段落级近似去重", "近似重复去重")) {
                new Setting(body)
                    .setName("段落级近似去重")
                    .setDesc("开启后，内容近似（相似度≥阈值）但不完全一致的行视作重复，仅保留更完整的一份；近似行会在合并预览中以新颜色标出供你核对。")
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.mergeParagraphDedup)
                            .onChange(async (value) => {
                                this.plugin.settings.mergeParagraphDedup = value;
                                await this.plugin.saveSettings();
                            });
                    });
                new Setting(body)
                    .setName("近似去重阈值")
                    .setDesc("相似度 ≥ 此值（0~1）的两行视为近似重复，默认 0.9。阈值越低越激进，有误删风险。")
                    .addSlider(slider => {
                        slider
                            .setLimits(0.5, 1, 0.01)
                            .setValue(this.plugin.settings.mergeParagraphDedupThreshold)
                            .setDynamicTooltip()
                            .onChange(async (value) => {
                                this.plugin.settings.mergeParagraphDedupThreshold = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }
        }

        // ========================================
        // 分组 8：性能
        // ========================================
        {
            const body = this.createGroup(containerEl, "性能");

            if (this.createSettingIfMatch(body, "最大聚类条目数", "相似标题聚类处理的最大数量")) {
                new Setting(body)
                    .setName("最大聚类条目数")
                    .setDesc("相似标题聚类处理的最大数量。超过此值将跳过相似检测。如果仓库很大且性能不佳，可适当降低。")
                    .addText(text => {
                        text
                            .setPlaceholder("50000")
                            .setValue(String(this.plugin.settings.maxClusteringItems))
                            .onChange(async (value) => {
                                const num = parseInt(value);
                                if (!isNaN(num) && num > 0) {
                                    this.plugin.settings.maxClusteringItems = num;
                                    await this.plugin.saveSettings();
                                }
                            });
                    });
            }

            // v2026.11.03：单标题缓存条数上限（原先硬编码 50 → 真实库漏报 718 处的根因）
            if (this.createSettingIfMatch(body, "单标题缓存条数上限", "索引缓存中同一个标题最多保留多少条记录")) {
                new Setting(body)
                    .setName("单标题缓存条数上限")
                    .setDesc(
                        "索引缓存里同一个标题最多保留多少条记录。超出部分会被裁掉，被裁的组会在重复浏览器上标「已截断」。" +
                        "⚠️ 调太小会漏报（历史上固定 50，导致出现 768 次的标题只显示 50 处，看着像已经查干净）；" +
                        "只在缓存体积过大时才需要调低。改动后会自动重建索引。"
                    )
                    .addText(text => {
                        text
                            .setPlaceholder(String(DEFAULT_MAX_ENTRIES_PER_TITLE))
                            .setValue(String(this.plugin.settings.maxEntriesPerTitle))
                            .onChange(async (value) => {
                                const num = parseInt(value);
                                if (!isNaN(num) && num > 0) {
                                    this.plugin.settings.maxEntriesPerTitle = num;
                                    await this.plugin.saveSettings();
                                    this.scheduleRebuild();
                                }
                            });
                    });
            }
        }

        // ========================================
        // 分组 9：大纲收藏（Heading Bookmarks）
        // ========================================
        {
            const body = this.createGroup(containerEl, "大纲收藏");
            body.createEl("p", {
                text:
                    "像 Obsidian 书签一样收藏大纲标题，支持多层文件夹、备注、收藏时间与字数。" +
                    "收藏数据单独存于 heading-bookmarks.json，不写入你的笔记（开启硬锚点除外）。",
                cls: "setting-item-description",
            });

            if (this.createSettingIfMatch(body, "启用大纲收藏", "关闭后命令与右键菜单不再出现")) {
                new Setting(body)
                    .setName("启用大纲收藏")
                    .setDesc("关闭后「收藏/取消收藏此大纲」命令与右键菜单不再出现（已收藏的数据保留）。")
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.bookmarksEnabled)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarksEnabled = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "可收藏的最深层级", "收藏允许到 H 几")) {
                new Setting(body)
                    .setName("可收藏的最深层级")
                    .setDesc(
                        "允许收藏到 H 几。此项独立于「重复检测的最深层級」——收藏是「我想记住这个」，" +
                        "重复检测是「哪些算重复项」，两者语义不同。"
                    )
                    .addDropdown(dropdown => {
                        for (let i = 1; i <= 6; i++) dropdown.addOption(String(i), `H${i}`);
                        dropdown
                            .setValue(String(this.plugin.settings.bookmarkMaxLevel))
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkMaxLevel = parseInt(value, 10) || 6;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "写入硬锚点", "收藏时在标题下方插入注释以 100% 抗重命名")) {
                new Setting(body)
                    .setName("写入硬锚点（实验性）")
                    .setDesc(
                        "收藏时在标题行下方插入一行 %%hd-bm:<id>%% 注释。开启后，标题无论被重命名还是剪切到别处，" +
                        "都能 100% 找回，不再依赖指纹猜测。代价是会改动笔记正文（该注释在阅读视图不可见）。" +
                        "仅对开启之后的新收藏生效。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.bookmarkWriteAnchor)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkWriteAnchor = value;
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "文档内星标", "在阅读视图标题上显示收藏星标")) {
                new Setting(body)
                    .setName("文档内星标（可视标记）")
                    .setDesc(
                        "开启后，阅读视图里的大纲标题旁会出现星标：已收藏是实心星加淡色底纹（常驻），" +
                        "未收藏是空心星（鼠标悬停才浮现），点击即可快速收藏/取消。" +
                        "受 Live Preview 渲染机制限制，正在编辑的那一行不显示星标，此时请用右键菜单或命令。"
                    )
                    .addToggle(toggle => {
                        toggle
                            .setValue(this.plugin.settings.bookmarkShowMarks)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkShowMarks = value;
                                await this.plugin.saveSettings();
                                this.plugin.refreshBookmarkMarks?.();
                            });
                    });
                    }

                    if (this.createSettingIfMatch(body, "下划线显示时机", "收藏标记虚线的显示方式")) {
                        new Setting(body)
                            .setName("下划线显示时机")
                            .setDesc(
                                "默认常驻显示。若一个文档里收藏很多、满屏虚线显得杂乱，可改为" +
                                "「悬停到标题行时才显示」，需要时把鼠标移上去即可看到。"
                            )
                            .addDropdown((d) => {
                                d.addOption("always", "常驻显示")
                                 .addOption("hover", "悬停到标题行时才显示")
                                 .setValue(this.plugin.settings.bookmarkMarkMode ?? "always")
                                 .onChange(async (value) => {
                                     this.plugin.settings.bookmarkMarkMode =
                                         value === "hover" ? "hover" : "always";
                                     await this.plugin.saveSettings();
                                     this.plugin.refreshBookmarkMarks?.();
                                 });
                            });
                    }

                    if (this.createSettingIfMatch(
                        body,
                        "下划线样式",
                        "虚线的疏密与画法，或改为实线加背景高亮",
                        "双实线 双线 双下划线"
                    )) {
                        new Setting(body)
                            .setName("下划线样式")
                            .setDesc(
                                "「精致」为默认：虚线自己绘制，划更长、间隙更宽、线更细更柔，" +
                                "接近读书批注的手感，长时间阅读不刺眼。" +
                                "「经典」用浏览器原生虚线，划更密、存在感更强，适合想要一眼锁定收藏位的场景。" +
                                "「实线 + 背景高亮」改为实线下划线，并给标题铺一层极淡底色（透明度随下方「浓度」缩放），" +
                                "滚动扫读时最容易发现，同时不抢正文注意力。" +
                                "「双实线」为双线下划线：H1/H2 用双线，H3 及以下自动降为单线（字号小、双线会糊）；" +
                                "与重复标题的琥珀双实线撞在同一行时，收藏线让位不画，避免两层线互相干扰。"
                            )
                            .addDropdown((d) => {
                                d.addOption("refined", "精致（疏朗，推荐）")
                                 .addOption("classic", "经典（细密）")
                                 .addOption("highlight", "实线 + 背景高亮（淡）")
                                 .addOption("double", "双实线（H1/H2 双线）")
                                 .setValue(this.plugin.settings.bookmarkMarkStyle ?? "refined")
                                 .onChange(async (value) => {
                                     this.plugin.settings.bookmarkMarkStyle =
                                         value === "classic" ? "classic"
                                         : value === "highlight" ? "highlight"
                                         : value === "double" ? "double"
                                         : "refined";
                                     await this.plugin.saveSettings();
                                     this.plugin.refreshBookmarkMarks?.();
                                 });
                            });
                    }

                    if (this.createSettingIfMatch(body, "下划线浓度", "收藏虚线的粗细与深浅")) {
                        new Setting(body)
                            .setName("下划线浓度")
                            .setDesc(
                                "默认「标准」：2px 线、约 72% 不透明，正常阅读距离一眼可辨又不抢戏。" +
                                "嫌太淡选「清晰」；一个文档里收藏很多、觉得满屏线吵，选「淡」。" +
                                "选「实线 + 背景高亮」时，这一档还决定底色深浅（淡 8% / 标准 12% / 清晰 18%）。"
                            )
                            .addDropdown((d) => {
                                d.addOption("subtle", "淡")
                                 .addOption("normal", "标准（推荐）")
                                 .addOption("strong", "清晰")
                                 .setValue(this.plugin.settings.bookmarkMarkStrength ?? "normal")
                                 .onChange(async (value) => {
                                     this.plugin.settings.bookmarkMarkStrength =
                                         value === "subtle" || value === "strong" ? value : "normal";
                                     await this.plugin.saveSettings();
                                     this.plugin.refreshBookmarkMarks?.();
                                 });
                            });
                    }

                    // ===== 文档内重复大纲标记（v2.0.75）=====
                    if (this.createSettingIfMatch(body, "重复标记", "重复 双实线 角标 文档内")) {
                        new Setting(body)
                            .setName("文档内显示重复大纲标记")
                            .setDesc(
                                "开启后，重复的标题在正文里用「琥珀色双实线下划线 + ×N 角标」标出" +
                                "（N = 该标题在全库的出现总次数，含本文档，N≥2 才显示）。" +
                                "与收藏的「直线虚线 + ⋯」形态刻意不同：既被收藏又重复的标题，两层线叠加也不会糊。" +
                                "点角标可查看全部出现处并跳转 / 复制 / 忽略 / 收藏。"
                            )
                            .addToggle(toggle => {
                                toggle
                                    .setValue(this.plugin.settings.duplicateShowMarks !== false)
                                    .onChange(async (value) => {
                                        this.plugin.settings.duplicateShowMarks = value;
                                        await this.plugin.saveSettings();
                                        this.plugin.refreshBookmarkMarks?.();
                                    });
                            });
                    }

                    // ===== 标题改名后同步锚点链接（v2.0.76）=====
                    if (this.createSettingIfMatch(body, "标题改名同步链接", "改名 锚点 链接 更新")) {
                        new Setting(body)
                            .setName("标题改名后同步链接")
                            .setDesc(
                                "改完标题停手约 1.5 秒后，若全库仍有 [[笔记#旧标题]] 指向它：" +
                                "询问＝弹窗问一次；自动改＝直接改掉，只弹一行结果；关闭＝不动。" +
                                "只改链接里的标题文字，路径与别名不受影响；关掉后仍可用「标题链接健康度」手动修。"
                            )
                            .addDropdown(d => {
                                d.addOption("ask", "询问（默认）")
                                    .addOption("auto", "自动改，不弹窗")
                                    .addOption("off", "关闭")
                                    .setValue(resolveRelinkMode(this.plugin.settings))
                                    .onChange(async (v) => {
                                        this.plugin.settings.relinkOnHeadingRename = v as RelinkMode;
                                        await this.plugin.saveSettings();
                                    });
                            });
                    }

                    if (this.createSettingIfMatch(body, "重复标记显示时机", "常驻 悬停 重复标记")) {
                        new Setting(body)
                            .setName("重复标记显示时机")
                            .setDesc(
                                "常驻显示（默认）：一进文档就能看到哪些标题重复；" +
                                "悬停显示：鼠标移到标题行才浮现双实线与角标，重复很多时可减轻视觉负担。"
                            )
                            .addDropdown(d => {
                                d.addOption("always", "常驻显示")
                                 .addOption("hover", "悬停到标题行时才显示")
                                 .setValue(this.plugin.settings.duplicateMarkMode ?? "always")
                                 .onChange(async (value) => {
                                     this.plugin.settings.duplicateMarkMode =
                                         value === "hover" ? "hover" : "always";
                                     await this.plugin.saveSettings();
                                     this.plugin.refreshBookmarkMarks?.();
                                 });
                            });
                    }

                    if (this.createSettingIfMatch(body, "重复标记浓度", "淡 标准 清晰 双实线")) {
                        new Setting(body)
                            .setName("重复标记浓度")
                            .setDesc("双实线与角标的不透明度/粗细。默认「标准」。")
                            .addDropdown(d => {
                                d.addOption("subtle", "淡")
                                 .addOption("normal", "标准（推荐）")
                                 .addOption("strong", "清晰")
                                 .setValue(this.plugin.settings.duplicateMarkStrength ?? "normal")
                                 .onChange(async (value) => {
                                     this.plugin.settings.duplicateMarkStrength =
                                         value === "subtle" || value === "strong" ? value : "normal";
                                     await this.plugin.saveSettings();
                                     this.plugin.refreshBookmarkMarks?.();
                                 });
                            });
                    }

                    if (this.createSettingIfMatch(body, "选择文件夹", "收藏时直接选择归属文件夹")) {
                    new Setting(body)
                    .setName("收藏时选择文件夹")
                    .setDesc(
                    "开启后，每次收藏会像 Obsidian 原生书签那样弹出文件夹选择器，收藏那一刻直接分配归属，" +
                    "不用先收进顶层再手动拖拽。会记住上次用过的文件夹并预选，连按回车即可快速收藏；" +
                    "按 Esc 则用默认位置（自动归档层级 / 顶层）继续收藏，不会取消本次收藏。" +
                    "默认开启；关闭后不再弹窗，直接按「自动归档层级」静默归档（off 时放顶层）。"
                    )
                    .addToggle(toggle => {
                    toggle
                    .setValue(this.plugin.settings.bookmarkAskFolder)
                    .onChange(async (value) => {
                        this.plugin.settings.bookmarkAskFolder = value;
                        await this.plugin.saveSettings();
                    });
                    });
                    }


            if (this.createSettingIfMatch(body, "备注显示方式", "收藏面板中备注的展示密度")) {
                new Setting(body)
                    .setName("备注显示方式")
                    .setDesc("备注是辅助信息，常驻会明显降低列表密度。「图标」为默认：仅显示 💬，悬停看全文，点击展开。")
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("hidden", "隐藏（仅悬停）")
                            .addOption("icon", "图标（默认）")
                            .addOption("first-line", "首行")
                            .addOption("full", "全文")
                            .setValue(this.plugin.settings.bookmarkNoteDisplay)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkNoteDisplay =
                                    value as "hidden" | "icon" | "first-line" | "full";
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "阅读路标形态", "路标那一行在阅读视图里是否可见")) {
                new Setting(body)
                    .setName("阅读路标形态")
                    .setDesc(
                        "「插入阅读路标」写进正文的那一行长什么样。可见：`> 🧭 10-10 14:32 我的话`（重读时能在正文里看到自己当时写的话，但会改变文档外观）；隐藏：`%%hw:2026-10-10 14:32 我的话%%`（Obsidian 注释，阅读视图不可见、不进任何索引）。切换只影响**新插入**的路标，已有路标两种形态都会被识别。",
                    )
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("visible", "可见（默认）")
                            .addOption("hidden", "隐藏（%% 注释）")
                            .setValue(this.plugin.settings.waypointLineMode ?? "visible")
                            .onChange(async (value) => {
                                this.plugin.settings.waypointLineMode =
                                    value as "visible" | "hidden";
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "收藏标题显示", "收藏主行显示文档名还是仅大纲标题")) {
                new Setting(body)
                    .setName("收藏标题显示")
                    .setDesc("主行显示内容。默认仅大纲标题；选「文档名 › 标题」可一眼看出它属于哪个文件。")
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("heading", "仅大纲标题")
                            .addOption("doc-heading", "文档名 › 标题")
                            .setValue(this.plugin.settings.bookmarkTitleFormat)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkTitleFormat =
                                    value as "heading" | "doc-heading";
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (this.createSettingIfMatch(body, "自动归档层级", "收藏时自动按文档/父标题建文件夹")) {
                new Setting(body)
                    .setName("自动归档层级")
                    .setDesc(
                        "半自动整理：收藏时自动把大纲放进文件夹，免去手动建文件夹+拖拽。" +
                        "「按文档名」= 一个文件一个文件夹；「文档名›父标题」= 再按大纲的父标题层层嵌套。"
                    )
                    .addDropdown(dropdown => {
                        dropdown
                            .addOption("off", "不归档（顶层）")
                            .addOption("byDoc", "按文档名归档")
                            .addOption("byAncestor", "按文档名 › 父标题")
                            .setValue(this.plugin.settings.bookmarkAutoNest)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkAutoNest =
                                    value as "off" | "byDoc" | "byAncestor";
                                await this.plugin.saveSettings();
                            });
                    });
            }

            if (
                this.createSettingIfMatch(
                    body,
                    "收藏备份",
                    "仓库级 md 备份 防丢失 恢复 失效链接 大纲收藏备份"
                )
            ) {
                new Setting(body)
                    .setName("收藏备份到 Markdown")
                    .setDesc(
                        "把收藏写成仓库根 `大纲收藏备份.md` 的 [[笔记#标题]] 链接，作为安全网——" +
                            "仅用于收藏丢失时恢复，不参与收藏逻辑。备份文件（含复制出来的副本，" +
                            "frontmatter 带 outline-bookmark-backup 标记）不会进重复标题索引、" +
                            "也不参与标题链接健康度扫描，避免快照内容被当成重复/失效链接刷屏。" +
                            "关闭后不再自动更新备份。"
                    )
                    .addToggle((toggle) => {
                        toggle
                            .setValue(this.plugin.settings.bookmarkBackupEnabled)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkBackupEnabled = value;
                                await this.plugin.saveSettings();
                                this.plugin.syncBookmarkBackupConfig();
                            });
                    });
            }

            if (
                this.createSettingIfMatch(
                    body,
                    "备份路径",
                    "收藏备份文件 位置 文件名 大纲收藏备份.md"
                )
            ) {
                new Setting(body)
                    .setName("备份文件路径")
                    .setDesc(
                        "仓库相对路径。建议留在仓库根（不要放进 .obsidian 插件目录），" +
                            "否则和核心数据同生共死，备份失去意义。"
                    )
                    .addText((text) => {
                        text
                            .setPlaceholder("大纲收藏备份.md")
                            .setValue(this.plugin.settings.bookmarkBackupPath)
                            .onChange(async (value) => {
                                this.plugin.settings.bookmarkBackupPath =
                                    value.trim() || "大纲收藏备份.md";
                                await this.plugin.saveSettings();
                                this.plugin.syncBookmarkBackupConfig();
                            });
                    });
            }
        }

        // ========================================
        // 分组 10：已忽略标题管理（新增）
        // ========================================
        this.renderIgnoredHeadingsSection(containerEl);

        // ========================================
        // 分组 11：缓存与数据管理
        // ========================================
        {
            const body = this.createGroup(containerEl, "缓存与数据管理");
            body.createEl("p", {
                text: "管理本插件的本地缓存与索引数据。排查结果会随文档编辑而变动，必要时可重建。",
                cls: "setting-item-description",
            });

            if (this.createSettingIfMatch(body, "重建标题索引", "强制重新扫描全库所有标题")) {
                new Setting(body)
                    .setName("重建标题索引")
                    .setDesc("强制重新扫描全库所有标题（重建缓存）。如果你修改了排除规则或相似度设置，建议重建。")
                    .addButton(button => {
                        button
                            .setButtonText("立即重建")
                            .setCta()
                            .onClick(() => {
                                this.plugin.rebuildIndex();
                            });
                    });
            }
        }

        // ========================================
        // 分组 12：待处理任务（重复标题提醒日志）
        // ========================================
        this.renderTaskTrackingSection(containerEl);
    }

    // ----- 待处理任务（重复标题提醒日志）面板 -----
    private renderTaskTrackingSection(containerEl: HTMLElement): void {
        const body = this.createGroup(containerEl, "待处理任务（重复标题提醒日志）");
        body.createEl("p", {
            text: "检测到重复标题时自动记录为「待处理任务」，可追踪每条的完成情况；同一标题不会重复记录，完成后再次出现会自动重新打开。",
            cls: "setting-item-description",
        });

        new Setting(body)
            .setName("自动记录待处理任务")
            .setDesc("粘贴/输入/跨文档命中重复标题时，自动写入待办日志（写入插件目录 duplicate-tasks.json）。")
            .addToggle((toggle) => {
                toggle
                    .setValue(this.plugin.settings.taskTracking)
                    .onChange(async (value) => {
                        this.plugin.settings.taskTracking = value;
                        await this.plugin.saveSettings();
                        this.plugin.updateTaskStatusBar();
                    });
            });

        new Setting(body)
            .setName("状态栏显示待处理数")
            .setDesc("在 Obsidian 左下角状态栏显示待处理任务数，点击可打开任务列表。")
            .addToggle((toggle) => {
                toggle
                    .setValue(this.plugin.settings.statusBarTaskCount)
                    .onChange(async (value) => {
                        this.plugin.settings.statusBarTaskCount = value;
                        await this.plugin.saveSettings();
                        this.plugin.updateTaskStatusBar();
                    });
            });

        new Setting(body)
            .setName("打开任务视图 / 任务列表")
            .setDesc("任务视图以新标签页常驻显示最近 7 天的全部任务（可切换全部时间）；任务列表为弹窗。均支持标记完成、忽略、重新打开、跳转原文档。")
            .addButton((button) => {
                button
                    .setButtonText("打开最近 7 天任务视图")
                    .setCta()
                    .onClick(() => {
                        void this.plugin.activateTaskBoard();
                    });
            })
            .addButton((button) => {
                button
                    .setButtonText("打开任务列表")
                    .onClick(() => {
                        this.plugin.openTaskModal();
                    });
            });

        new Setting(body)
            .setName("当前文档内提醒横幅")
            .setDesc("在编辑区顶部常驻显示本文档相关的待处理任务与本文档内重复标题。即使弹窗提醒消失，也能在文档内持续看到，点×可本次隐藏（重启插件恢复）。")
            .addToggle((toggle) => {
                toggle
                    .setValue(this.plugin.settings.docBanner)
                    .onChange(async (value) => {
                        this.plugin.settings.docBanner = value;
                        await this.plugin.saveSettings();
                        this.plugin.refreshDocBanner();
                    });
            });

        new Setting(body)
            .setName("横幅默认折叠")
            .setDesc("开启后横幅只显示「本文档重复标题 N 处待处理」标题行，点击「展开」查看具体条目。")
            .addToggle((toggle) => {
                toggle
                    .setValue(this.plugin.settings.docBannerCollapsed)
                    .onChange(async (value) => {
                        this.plugin.settings.docBannerCollapsed = value;
                        await this.plugin.saveSettings();
                        this.plugin.refreshDocBanner();
                    });
            });

        new Setting(body)
            .setName("待办阈值提醒")
            .setDesc("待处理任务数达到该值时，左下角待办状态栏变红以引起注意（设为 0 关闭该功能）。")
            .addText((text) => {
                text
                    .setPlaceholder("5")
                    .setValue(String(this.plugin.settings.taskAlertThreshold))
                    .onChange(async (value) => {
                        const n = parseInt(value.trim(), 10);
                        this.plugin.settings.taskAlertThreshold = Number.isFinite(n) && n >= 0 ? n : 0;
                        await this.plugin.saveSettings();
                        this.plugin.updateTaskStatusBar();
                    });
            });

        new Setting(body)
            .setName("每日待办汇总")
            .setDesc("每次启动 Obsidian 时，若有待处理任务则弹出近期新增汇总（含最近 7 天新增数），帮助你及时回顾遗漏。")
            .addToggle((toggle) => {
                toggle
                    .setValue(this.plugin.settings.dailyTaskDigest)
                    .onChange(async (value) => {
                        this.plugin.settings.dailyTaskDigest = value;
                        await this.plugin.saveSettings();
                    });
            });

        new Setting(body)
            .setName("全库体检 / 导出清单")
            .setDesc("全库体检：扫描整库重复标题并弹出分组汇总报告；导出清单：把全部重复标题生成 Markdown 报告（写入新笔记）。")
            .addButton((button) => {
                button
                    .setButtonText("全库体检")
                    .setCta()
                    .onClick(() => {
                        void this.plugin.showDuplicateScan();
                    });
            })
            .addButton((button) => {
                button
                    .setButtonText("导出 Markdown 清单")
                    .onClick(() => {
                        void this.plugin.generateMarkdownReport();
                    });
            });

        // 搜索态：高亮命中词 + 更新命中计数（之前只过滤、无高亮，像摆设）
        if (this.searchTerm) {
            this.highlightSearchHits(containerEl);
            const info = containerEl.querySelector<HTMLElement>(".hdd-settings-search-info");
            const n = containerEl.querySelectorAll(".setting-item:not(.hdd-settings-restore)").length;
            if (info) info.setText(`搜索 "${this.searchTerm}"：匹配 ${n} 项（跨全部分类）`);
        }
    }

    // ----- 悬浮大纲（Floating TOC）面板 -----
    /**
     * 悬浮大纲设置。
     *
     * 面板按「长什么样 / 显示什么信息 / 工具栏有哪些键 / 时间标记配套保护」四段组织，
     * 避免二十多个开关平铺成一堵墙（UI 规范：每段顶层不超过 4 条）。
     */
    private renderFloatingTocSection(containerEl: HTMLElement): void {
        const body = this.createGroup(containerEl, "悬浮大纲（Floating TOC）");
        const s = this.plugin.settings;
        const on = async (): Promise<void> => {
            await this.plugin.saveSettings();
            this.plugin.refreshFloatingToc();
        };

        body.createEl("p", {
            text:
                "贴在编辑器旁的浮动大纲：鼠标移上去展开，顶部是阅读进度环。" +
                "每条除标题外还带本插件独有的信息——时间徽标、重复/收藏/已读角标、章节过长警示。" +
                "移动端改为顶部细横条 + 全屏抽屉。",
            cls: "setting-item-description",
        });

        // ===== 1. 形态 =====
        if (this.createSettingIfMatch(body, "启用悬浮大纲", "浮动大纲 总开关 打开 关闭")) {
            new Setting(body)
                .setName("启用悬浮大纲")
                .setDesc(
                    "关掉后浮层完全移除，不会再出现在编辑器旁边。" +
                    "其余功能（正文目录 TOC、字数视图、收藏面板等）不受影响。"
                )
                .addToggle((t) =>
                    t.setValue(s.floatingTocEnabled).onChange(async (v) => {
                        s.floatingTocEnabled = v;
                        await on();
                    })
                );
        }

        if (this.createSettingIfMatch(body, "目录收录层级", "悬浮大纲 收录 H 几级 层级 低等级 不显示")) {
            const cur = normalizeTocMaxLevel(s.floatingTocMaxLevel);
            const stateText =
                cur >= 6
                    ? "当前：显示全部层级（H1~H6）✓"
                    : `⚠️ 当前只到 H${cur} —— H${cur + 1}~H6 的标题不会出现在浮层里。`;
            new Setting(body)
                .setName("悬浮大纲收录层级")
                .setDesc(
                    stateText +
                        "\n\n⚠️ 本项「只影响悬浮大纲」，和设置里的「重复检测标题等级范围」" +
                        "（默认 H1~H3，那是判断哪些标题算重复项的口径）是两个独立设置，不要混淆。\n" +
                        "悬浮大纲的数据直接来自 Obsidian 的标题缓存（未过滤口径），" +
                        "与「大纲字数面板」「大纲收藏」「目录 TOC」同源 —— 跟重复检测的等级过滤无关，" +
                        "所以只要把这里设成 6，H4~H6 一定会显示。\n\n" +
                        "两个参考插件默认都不截断层级，本项默认也是全显示；" +
                        "若你的库里存过旧值（例如 3），需要在这里改回 6 —— " +
                        "改代码默认值不会覆盖已保存的设置。"
                )
                .addDropdown((d) => {
                    for (let i = 1; i <= 6; i++) {
                        d.addOption(String(i), i === 6 ? "全部层级（H1~H6）" : `最高到 H${i}`);
                    }
                    d.setValue(String(cur)).onChange(async (v) => {
                        s.floatingTocMaxLevel = normalizeTocMaxLevel(v);
                        await on();
                        this.display();
                    });
                })
                .addButton((b) =>
                    b
                        .setButtonText(cur >= 6 ? "已是全显示" : "改为全部显示")
                        .setDisabled(cur >= 6)
                        .onClick(async () => {
                            s.floatingTocMaxLevel = 6;
                            await this.plugin.saveSettings();
                            this.plugin.refreshFloatingToc();
                            new Notice("已改为显示全部层级（H1~H6）", NOTICE_MS.normal);
                            this.display();
                        })
                );
        }

        if (this.createSettingIfMatch(body, "停靠位置", "悬浮大纲 靠左 靠右")) {
            new Setting(body)
                .setName("停靠位置")
                .setDesc(
                    "浮层贴在编辑器的左侧还是右侧。分屏时也会各自贴自己的边。\n" +
                    "⚠️ 如果右侧已经被别的悬浮条占用（例如「仓库监管」的变更总览条），" +
                    "改到左侧是最干净的错开方式。"
                )
                .addDropdown((d) => {
                    d.addOption("right", "右侧")
                        .addOption("left", "左侧")
                        .setValue(s.floatingTocSide)
                        .onChange(async (v) => {
                            s.floatingTocSide = v === "left" ? "left" : "right";
                            await on();
                        });
                });
        }

        if (
            this.createSettingIfMatch(
                body,
                "顶部起点距离",
                "避开模式切换按钮 变更总览条 错开 偏移 重叠"
            )
        ) {
            new Setting(body)
                .setName("顶部起点距离（px）")
                .setDesc(
                    "浮层从编辑区顶部往下多少像素开始。默认 48 用于避开右上角的" +
                    "「阅读/编辑模式切换」等浮动按钮（从 0 起会和它们重叠）。\n" +
                    "若右侧同时有别的悬浮条（如「仓库监管」的变更总览条），" +
                    "调大这个值可以把两者在纵向上错开；配合「停靠位置」改到左侧效果更彻底。"
                )
                .addSlider((sl) => {
                    sl.setLimits(0, 300, 4)
                        .setValue(s.floatingTocOffsetTop)
                        .setDynamicTooltip()
                        .onChange(async (v) => {
                            s.floatingTocOffsetTop = v;
                            await on();
                        });
                });
        }

        if (
            this.createSettingIfMatch(body, "展开方式", "常驻展开 悬停展开 宽度 自适应 拖动调宽")
        ) {
            if (this.createSettingIfMatch(body, "移动端形态", "悬浮大纲 手机 移动端 顶条 抽屉 同桌面")) {
                new Setting(body)
                    .setName("移动端形态")
                    .setDesc(
                        "与桌面一致：手机 / 窄窗也用桌面同款侧边浮层（层级导轨 + 点按展开的卡片），触屏下首次自动展开，" +
                            "点右侧进度指示即可收起。\n\n" +
                            "顶部横条 + 全屏抽屉：只在编辑区顶部留一条细横条，" +
                            "点它展开全屏抽屉 —— 屏幕特别窄时更省地方，但功能入口不显眼。"
                    )
                    .addDropdown((d) =>
                        d.addOption("desktop", "与桌面一致（推荐）")
                            .addOption("drawer", "顶部横条 + 全屏抽屉")
                            .setValue(s.floatingTocMobileStyle ?? "desktop")
                            // 不在切换形态时替用户改「默认常驻展开」：
                            // 形态归形态，展开与否是用户自己的偏好（要常驻展开自己打开那一项）
                            .onChange(async (v) => {
                                s.floatingTocMobileStyle = v as "desktop" | "drawer";
                                await on();
                            })
                    );
            }

            new Setting(body)
                .setName("默认常驻展开")
                .setDesc(
                    "关闭时浮层平时只显示一条窄边（含进度环与层级导轨），" +
                    "鼠标移上去才展开 —— 两个参考插件都是这个行为，不占阅读空间。"
                )
                .addToggle((t) =>
                    t.setValue(s.floatingTocPinned).onChange(async (v) => {
                        s.floatingTocPinned = v;
                        await on();
                    })
                );
            new Setting(body)
                .setName("宽度按内容自适应")
                .setDesc(
                    "按本篇最长标题自动收窄或放宽浮层（中文按 1 个单位、英文按 0.6 加权），" +
                    "避免短标题占一大块、长标题被截断。关闭后固定使用下面的宽度。"
                )
                .addToggle((t) =>
                    t.setValue(s.floatingTocAutoWidth).onChange(async (v) => {
                        s.floatingTocAutoWidth = v;
                        await on();
                    })
                );
            new Setting(body)
                .setName("默认宽度（rem）")
                .setDesc("关闭自适应时使用的展开宽度。拖动浮层边缘调整后也会写回这里。")
                .addText((t) =>
                    t.setPlaceholder("20")
                        .setValue(String(s.floatingTocWidth))
                        .onChange(async (v) => {
                            const n = Number(v);
                            s.floatingTocWidth = Number.isFinite(n)
                                ? Math.min(30, Math.max(10, n))
                                : 20;
                            await on();
                        })
                );
            new Setting(body)
                .setName("进度指示形态")
                .setDesc(
                    "浮层顶部怎么显示阅读进度。四种形态**都遵循同样的时机**：\n" +
                    "静止时淡到几乎看不见（不压正文），滚动或把鼠标移上去才清晰浮出 ——\n" +
                    "这样「读到超长章节内部想知道进度」时正好能看到，停下来它又让位。\n\n" +
                    "· 数字胶囊（推荐）：显示 42%，遮挡面积只有圆环的约 28%，且能读精确值。\n" +
                    "· 小圆环：32px，只有弧、读不出数值（内径放不下 100）。\n" +
                    "· 细竖条：位置感最强，但不读数值。\n" +
                    "· 不显示：收起态只剩一列导轨横条，最不打扰。"
                )
                .addDropdown((d) => {
                    d.addOption("text", "数字胶囊（推荐）")
                        .addOption("ring", "小圆环")
                        .addOption("bar", "细竖条")
                        .addOption("off", "不显示");
                    const v = s.floatingTocProgressMode;
                    d.setValue(v === "ring" || v === "bar" || v === "off" ? v : "text")
                        .onChange(async (val) => {
                            s.floatingTocProgressMode =
                                val === "ring" || val === "bar" || val === "off" ? val : "text";
                            await on();
                        });
                });
            new Setting(body)
                .setName("导轨条按篇幅定疏密")
                .setDesc(
                    "开启后，正文长的节在导轨上间距大（看起来稀疏），正文短的节间距小" +
                    "（有下限，不会挤在一起）—— 一眼看出文档哪里厚、哪里薄。\n" +
                    "关掉则所有横条等距。"
                )
                .addToggle((t) =>
                    t.setValue(s.floatingTocDensitySpacing).onChange(async (v) => {
                        s.floatingTocDensitySpacing = v;
                        // 无需重置结构签名：reload() 里 renderBars 是无条件重跑的
                        await on();
                    })
                );
            new Setting(body)
                .setName("导轨条厚度映射")
                .setDesc(
                    "横条「厚薄」怎么体现篇幅（「宽度」始终表示层级，两者不冲突）：\n" +
                        "· 绝对·等厚 —— 所有横条一样厚（固定 3.9px），最安静；\n" +
                        "· 相对·细微 —— 按**本文档最长节**压缩，长节略厚、短节略薄，能看趋势但不抢眼；\n" +
                        "· 相对·明显 —— 篇内五档阶梯（2.5/3.2/3.9/4.6/5.3px），扫一眼分出重头戏；\n" +
                        "· 绝对·三档 —— 按绝对字数分超短/正常/超长（2 / 3.9 / 7.8px），跨文档可比（默认）；\n" +
                        "· 混合 —— 超短/超长按绝对推到两端，正常段内仍按篇内分位细分。\n" +
                        "「相对」＝看本文档内排名（篇内可比、跨篇不一定）；「绝对」＝看固定字数阈值（跨篇可比）。\n" +
                        "绝对/混合档不会因为「各节长度差不多」就全部退成同一厚度。"
                )
                .addDropdown((d) =>
                    d
                        .addOption("absolute", "绝对·三档（默认）")
                        .addOption("distinct", "相对·明显")
                        .addOption("subtle", "相对·细微")
                        .addOption("mixed", "混合（三档+分位）")
                        .addOption("uniform", "绝对·等厚")
                        .setValue(s.floatingTocBarThickness ?? "absolute")
                        .onChange(async (v) => {
                            s.floatingTocBarThickness =
                                v === "uniform" ||
                                v === "subtle" ||
                                v === "distinct" ||
                                v === "mixed"
                                    ? v
                                    : "absolute";
                            await on();
                        })
                );
            new Setting(body)
                .setName("绝对档 · 超短阈值")
                .setDesc(
                    "【绝对·三档 / 混合】本节字数小于该值即判「超短」→ 最细横条（2px）。" +
                        "超长阈值复用上面的「章节过长上限」。"
                )
                .addText((text) => {
                    text.setPlaceholder("500")
                        .setValue(String(s.floatingTocShortChars ?? 500))
                        .onChange(async (value) => {
                            const n = Number(value.trim());
                            s.floatingTocShortChars =
                                Number.isFinite(n) && n > 0 ? Math.floor(n) : 500;
                            await on();
                        });
                });
            if (this.createSettingIfMatch(body, "本节占比提示", "百分比 占比 20% 大章节")) {
                new Setting(body)
                    .setName("本节占比提示（%）")
                    .setDesc(
                        "某一节（含其子节）占全篇的百分比达到该值时，条目名称后显示「（31%）」，" +
                            "用来一眼看出哪一大块吃掉了最多篇幅。\n" +
                            "0 = 关闭。只标「上层都没超标」的那一层，父子不会各挂一个数字；" +
                            "不足 200 字符的小节不标（短文档里三行就可能占 25%）。"
                    )
                    .addText((text) => {
                        text.setPlaceholder("20")
                            .setValue(String(s.floatingTocShareThreshold ?? 20))
                            .onChange(async (value) => {
                                const n = Number(value.trim());
                                s.floatingTocShareThreshold =
                                    Number.isFinite(n) && n >= 0 ? Math.min(100, Math.floor(n)) : 20;
                                await on();
                            });
                    });
            }
            new Setting(body)
                .setName("允许拖动边缘调宽")
                .setDesc("拖浮层的边缘可临时调整宽度，松手后写回设置。")
                .addToggle((t) =>
                    t.setValue(s.floatingTocResizable).onChange(async (v) => {
                        s.floatingTocResizable = v;
                        await on();
                    })
                );
        }

        // ===== 2. 显示哪些信息 =====
        if (this.createSettingIfMatch(body, "治理角标", "重复 收藏 已读 警示 角标")) {
            new Setting(body)
                .setName("显示治理角标")
                .setDesc(
                    "总开关。每条标题右侧会显示本插件独有的信息：" +
                    "🔁 本文档内同名标题、📚 全库已收录、★ 已收藏、● 已读、◐ 在读、⚠ 本节过长。"
                )
                .addToggle((t) =>
                    t.setValue(s.floatingTocShowFlags).onChange(async (v) => {
                        s.floatingTocShowFlags = v;
                        await on();
                    })
                );
            if (s.floatingTocShowFlags) {
                new Setting(body)
                    .setName("重复角标（🔁 / 📚）")
                    .setDesc("🔁 = 本文档内还有同名标题；📚 = 这个标题全库已收录过。")
                    .addToggle((t) =>
                        t.setValue(s.floatingTocMarkDup).onChange(async (v) => {
                            s.floatingTocMarkDup = v;
                            await on();
                        })
                    );
                new Setting(body)
                    .setName("收藏与阅读角标（★ / ● / ◐）")
                    .setDesc("★ 已收藏、● 已读、◐ 在读。数据来自「大纲收藏」面板。")
                    .addToggle((t) =>
                        t.setValue(s.floatingTocMarkBookmark).onChange(async (v) => {
                            s.floatingTocMarkBookmark = v;
                            await on();
                        })
                    );
                new Setting(body)
                    .setName("章节过长警示（⚠）")
                    .setDesc(
                        "本节自身正文超过「章节过长上限」（当前 " +
                        (s.sectionWordLimit || 3000) +
                        " 字）时标 ⚠。复用章节健康度的判定，不额外扫描全文。"
                    )
                    .addToggle((t) =>
                        t.setValue(s.floatingTocMarkLongSection).onChange(async (v) => {
                            s.floatingTocMarkLongSection = v;
                            await on();
                        })
                    );
            }
        }

        // ===== 3. 工具栏 =====
        if (this.createSettingIfMatch(body, "工具栏按钮", "固定 搜索 回顶 回底 复制大纲")) {
            const keys = [
                ["floatingTocShowPin", "固定"],
                ["floatingTocShowSearch", "搜索"],
                ["floatingTocShowTop", "回顶"],
                ["floatingTocShowBottom", "回底"],
                ["floatingTocShowCopy", "复制大纲"],
            ] as const;
            const enabled = keys.filter(([k]) => (s as any)[k]).map(([, l]) => l);
            new Setting(body)
                .setName("工具栏按钮")
                .setDesc(
                    "选择浮层顶部显示哪些按钮。「全部展开/折叠」始终保留。\n" +
                    "当前：" +
                    (enabled.length ? enabled.join("、") : "仅「全部展开/折叠」")
                )
                .addDropdown((d) =>
                    d
                        .addOption("all", "全部显示")
                        .addOption("none", "全部隐藏")
                        .addOption(
                            "essential",
                            "精简（固定 / 回顶 / 回底）"
                        )
                        .setValue("")
                        .onChange(async (v) => {
                            for (const [k] of keys) {
                                (s as any)[k] = v === "all";
                            }
                            if (v === "essential") {
                                s.floatingTocShowPin = true;
                                s.floatingTocShowTop = true;
                                s.floatingTocShowBottom = true;
                            }
                            await on();
                            this.display();
                        })
                );
        }

        // ===== 4. 时间标记的配套保护 =====
        if (this.createSettingIfMatch(body, "时间标记保护", "%%ht: 排除 保护 替换 时间")) {
            const has = (s.replaceExclusions ?? "")
                .split("\n")
                .some((l) => l.trim() === TIME_TAG_EXCLUSION);
            new Setting(body)
                .setName("把时间标记加入替换保护项")
                .setDesc(
                    "时间标记写在标题下一行（形如 " +
                    TIME_TAG_EXCLUSION +
                    "1368-1420 清初%%）。「文档内/跨文件批量替换」若命中这一行会破坏时间数据，" +
                    "因此需要一条排除规则 " +
                    TIME_TAG_EXCLUSION +
                    "。" +
                    (has ? " ✓ 当前已包含。" : " ⚠ 当前未包含，点右侧按钮补上。")
                )
                .addButton((b) =>
                    b
                        .setButtonText(has ? "已包含" : "一键补上")
                        .setDisabled(has)
                        .onClick(async () => {
                            const lines = (s.replaceExclusions ?? "").split("\n");
                            if (!lines.some((l) => l.trim() === TIME_TAG_EXCLUSION)) {
                                lines.push(TIME_TAG_EXCLUSION);
                            }
                            s.replaceExclusions = lines.join("\n");
                            await this.plugin.saveSettings();
                            new Notice("已把时间标记加入替换保护项", NOTICE_MS.normal);
                            this.display();
                        })
                );
            new Setting(body)
                .setName("清理残留的时间标记")
                .setDesc(
                    "标题被删除后，它下面的时间标记行会留在原地。" +
                    "点此扫描当前文档并清理所有找不到标题的标记行。"
                )
                .addButton((b) =>
                    b.setButtonText("清理当前文档").onClick(async () => {
                        const plugin = this.plugin as any;
                        const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
                        if (!view?.file || !plugin.timeTags) {
                            new Notice("请先打开一篇 markdown 文档", NOTICE_MS.normal);
                            return;
                        }
                        const n = await plugin.timeTags.cleanupOrphans(view.file);
                        new Notice(
                            n > 0 ? `已清理 ${n} 行残留标记` : "没有需要清理的残留标记",
                            NOTICE_MS.normal
                        );
                        plugin.refreshFloatingToc();
                    })
                );
        }
    }

    // ----- 大纲字数：层级字号分配 -----

    /** 延迟落盘：连续输入/连点"恢复默认"时不必每一下都写 data.json + 重绘字数面板 */
    private scheduleWordCountFontSave(): void {
        if (this.wcFontSaveTimer) clearTimeout(this.wcFontSaveTimer);
        this.wcFontSaveTimer = setTimeout(() => {
            this.wcFontSaveTimer = null;
            void this.persistWordCountFontSizes();
        }, 400);
    }

    private async persistWordCountFontSizes(): Promise<void> {
        try {
            // saveSettings() 内部已会把设置同步给所有已打开的字数视图（updateMode → refresh），
            // 视图重绘时重新读 --wclv-*，所以这里不必再手动 refreshWordCountView（否则白跑一次读盘+渲染）。
            await this.plugin.saveSettings();
        } catch (e) {
            console.error("[HDD] 保存大纲层级字号失败:", e);
            new Notice("大纲层级字号保存失败，详情见控制台。", NOTICE_MS.important);
        }
    }

    /**
     * 「大纲字数」面板的层级字号分配：6 个数字输入 + 实时预览。
     * 预览直接复用字数面板的真实样式类（.word-count-item.level-N 等），
     * 并把 --wclv-1..6 写在预览容器上，因此"所见即所得"，不会出现设置页与面板不一致。
     */
    private renderWordCountLevelFontSizes(body: HTMLElement): void {
        const sizes = normalizeWordCountLevelFontSizes(this.plugin.settings.wordCountLevelFontSizes);

        body.createEl("p", {
            text:
                "「大纲字数」面板按标题层级分配字号：H1 最醒目，逐级递减到 H6。" +
                `可填 ${MIN_WORD_COUNT_LEVEL_FONT_SIZE}~${MAX_WORD_COUNT_LEVEL_FONT_SIZE}px（支持 0.5 步进），改完立即生效。` +
                "默认 16/15/14/13/12/11px 是为窄侧边栏调过的舒适配置——层级差异靠字号+字重+颜色三层拉开，而非一味放大。",
            cls: "setting-item-description",
        });

        const block = body.createDiv({ cls: "hdd-wc-font-block" });

        // ---- 实时预览 ----
        const previewWrap = block.createDiv({ cls: "hdd-wc-font-preview" });
        previewWrap.createDiv({ cls: "hdd-wc-font-preview-label", text: "实时预览" });
        const previewList = previewWrap.createDiv({ cls: "word-count-list hdd-wc-font-preview-list" });
        const tree = previewList.createEl("ul", { cls: "heading-word-count-tree" });
        const samples: { level: number; num: string; title: string; count: string }[] = [
            { level: 1, num: "1", title: "2026", count: "10904字" },
            { level: 2, num: "2", title: "2026-05", count: "5458/10904字" },
            { level: 3, num: "2.1", title: "2026-05-05 周一", count: "2453字" },
            { level: 4, num: "2.1.1", title: "周会记录", count: "812字" },
            { level: 5, num: "2.1.1.1", title: "议题一：排期", count: "305字" },
            { level: 6, num: "2.1.1.1.1", title: "备注", count: "96字" },
        ];
        for (const s of samples) {
            const li = tree.createEl("li", { cls: `word-count-item level-${s.level}` });
            const row = li.createDiv({ cls: "word-count-row" });
            row.createSpan({ text: s.num, cls: "word-count-number" });
            const headingWrap = row.createDiv({ cls: "word-count-heading-wrap" });
            headingWrap.createSpan({ text: s.title, cls: "word-count-heading" });
            headingWrap.createSpan({ text: s.count, cls: "word-count-value" });
        }

        const applyPreview = () => {
            for (let i = 0; i < sizes.length; i++) {
                previewWrap.style.setProperty(`--wclv-${i + 1}`, `${sizes[i]}px`);
            }
        };
        applyPreview();

        // ---- 六个层级的输入框 ----
        const grid = block.createDiv({ cls: "hdd-wc-font-grid" });
        const inputs: HTMLInputElement[] = [];
        for (let i = 0; i < sizes.length; i++) {
            const cell = grid.createDiv({ cls: "hdd-wc-font-cell" });
            cell.createSpan({ text: `H${i + 1}`, cls: "hdd-wc-font-cell-label" });
            const input = cell.createEl("input", {
                cls: "hdd-wc-font-input",
                type: "number",
            }) as HTMLInputElement;
            input.min = String(MIN_WORD_COUNT_LEVEL_FONT_SIZE);
            input.max = String(MAX_WORD_COUNT_LEVEL_FONT_SIZE);
            input.step = "0.5";
            input.value = String(sizes[i]);
            input.setAttribute("aria-label", `H${i + 1} 字号`);
            // input：即时夹紧 + 刷新预览（输入过程中的空串/非法值直接忽略，不打断用户）
            input.addEventListener("input", () => {
                const raw = parseFloat(input.value);
                if (!Number.isFinite(raw)) return;
                sizes[i] = clampWordCountLevelFontSize(raw);
                this.plugin.settings.wordCountLevelFontSizes = [...sizes];
                applyPreview();
                this.scheduleWordCountFontSave();
            });
            // change（失焦/回车）：把越界输入回写成夹紧后的真实值，避免输入框和实际字号不一致
            input.addEventListener("change", () => {
                input.value = String(sizes[i]);
            });
            inputs.push(input);
        }

        // ---- 恢复默认 ----
        const resetBtn = block.createEl("button", {
            cls: "hdd-wc-font-reset",
            text: "恢复默认字号",
        });
        resetBtn.addEventListener("click", () => {
            const defaults = defaultWordCountLevelFontSizes();
            for (let i = 0; i < sizes.length; i++) {
                sizes[i] = defaults[i];
                inputs[i].value = String(defaults[i]);
            }
            this.plugin.settings.wordCountLevelFontSizes = [...sizes];
            applyPreview();
            this.scheduleWordCountFontSave();
        });
    }

    // ----- 已忽略标题管理面板 -----
    private renderIgnoredHeadingsSection(containerEl: HTMLElement): void {
        const headings = this.plugin.getIgnoredHeadings();
        const count = headings.length;
        const title = `已忽略标题${count > 0 ? ` (${count})` : ""}`;
        const body = this.createGroup(containerEl, title);

        if (count === 0) {
            emptyState(body, { layout: "inline", title: "暂无已忽略的标题。在编辑器中对重复标题右键选择「忽略」即可添加。" });
        } else {
            // 排序和筛选工具栏
            const toolbar = body.createDiv({ cls: "hdd-ignored-toolbar" });

            // 筛选输入
            const filterInput = toolbar.createEl("input", {
                type: "search",
                placeholder: "搜索已忽略标题...",
                cls: "hdd-ignored-filter",
            }) as HTMLInputElement;
            filterInput.value = this.ignoredFilterText;
            filterInput.addEventListener("input", (e) => {
                this.ignoredFilterText = (e.target as HTMLInputElement).value;
                this.display();
            });

            // 排序按钮
            const sortBtn = toolbar.createEl("button", {
                text: this.ignoredSortBy === "time" ? "按时间排序 ✓" : "按标题排序",
                cls: "hdd-ignored-sort-btn",
            });
            sortBtn.addEventListener("click", () => {
                this.ignoredSortBy = this.ignoredSortBy === "time" ? "title" : "time";
                this.display();
            });

            // 清除全部
            const clearBtn = toolbar.createEl("button", {
                text: "清除全部",
                cls: "hdd-ignored-clear-btn",
            });
            clearBtn.addEventListener("click", () => {
                const total = this.plugin.getIgnoredHeadings().length;
                if (total === 0) return;
                // M8 修复：忽略列表是长期积累的资产，原先无二次确认，误点即全部丢失且不可撤销
                new ConfirmModal(
                    this.app,
                    "清除所有忽略的标题",
                    `将清除全部 ${total} 条忽略记录。清除后这些标题会重新参与重复检测。`,
                    "确认清除",
                    true,
                    async () => {
                        await this.plugin.clearIgnored();
                        this.display();
                    }
                ).open();
            });

            // 排序
            let sorted = [...headings];
            if (this.ignoredSortBy === "time") {
                sorted.sort((a, b) => b.ignoredAt - a.ignoredAt);
            } else {
                sorted.sort((a, b) => a.original.localeCompare(b.original));
            }

            // 过滤
            if (this.ignoredFilterText) {
                const q = this.ignoredFilterText.toLowerCase();
                sorted = sorted.filter(
                    h =>
                        h.original.toLowerCase().includes(q) ||
                        h.filePath.toLowerCase().includes(q)
                );
            }

            // 列表渲染
            const list = body.createDiv({ cls: "hdd-ignored-list" });
            for (const h of sorted) {
                const item = list.createDiv({ cls: "hdd-ignored-item" });
                const info = item.createDiv({ cls: "hdd-ignored-item-info" });
                info.createSpan({ cls: "hdd-ignored-item-title", text: h.original });
                info.createSpan({
                    cls: "hdd-ignored-item-file",
                    text: h.filePath || "(未知文件)",
                });
                const timeStr = new Date(h.ignoredAt).toLocaleDateString();
                info.createSpan({
                    cls: "hdd-ignored-item-time",
                    text: timeStr,
                });

                const unignoreBtn = item.createEl("button", {
                    text: "取消忽略",
                    cls: "hdd-ignored-unignore-btn",
                });
                unignoreBtn.addEventListener("click", async () => {
                    await this.plugin.unignoreHeading(h.coreTitle || h.target);
                    this.display();
                });
            }

            if (sorted.length === 0 && headings.length > 0) {
                emptyState(list, { layout: "inline", title: `没有匹配 "${this.ignoredFilterText}" 的已忽略标题` });
            }
        }
    }
}
