// M3-83 · 01（仓库变动）的设置区：接进统一设置框架 `core/settings`。
//
// 为什么单开一个文件而不是塞进 index.ts：index.ts 已经 700 行、还牵着 22 个视图类的 import，
// 单测只要想验设置区，就会被迫把整个 01 视图树拖进进程。这里只依赖
// `core/settings/types` / `core/modules/contract` / `ports/01/settings`（纯类型）与
// `ports/01/core/auto-number`（一个默认值常量），单测可以单独加载。
//
// **不搬旧设置页**：legacy `src/settings.ts` 是 255KB / 6,034 行 / 232 个 Setting，
// 绝大多数是旧插件自己的视图开关与装饰参数；合一里视图归视图注册表管，搬过来等于把旧壳重长一遍
// （`ports/01/settings.ts` 文件头那句"绝不搬进来"就是这条纪律，`ports.test.ts` 还有 40KB 红线）。
// 本区只收"不配就跑不起来"的几项。

import { MODULE_ORDER, type ModuleContext } from "../../core/modules/contract.ts";
import type { SettingsSection } from "../../core/settings/types.ts";
import type {
  AutoOrganizeSettings,
  BlockOpsSettingsFields,
  ChangeRulerSettingsFields,
} from "./ports/01/settings.ts";
import { DEFAULT_NUMBERING_CONFIG } from "./ports/01/core/auto-number.ts";
import { DEFAULT_LINT_SETTINGS } from "./ports/01/settings.ts";
import type { LegacyChangelogHost } from "./host/types.ts";

/**
 * 01 的设置区：编号五项 + 整理台一项。
 *
 * 每一项都对应一个**真实读取点**，不是摆设（不放假设置项是本项目红线）：
 *   · numbering-roots               → `resolveNumberingRoot`（M3-81 起只能自动发现，这里补手配入口）
 *   · numbering-renumber-on-move    → `planCascadeNumbering` / 整理后重算
 *   · numbering-renumber-on-manual-move → vault rename 监听侧的重算开关
 *   · numbering-max-segment         → `parseNumberedName` 的段值上限（防「2024 年度总结」被当编号）
 *   · numbering-separator           → `createNumberedChild` 拼名
 *   · organize-max-moves            → 整理台单次移动上限
 *
 * 分类规则（`ClassifyRule` 带 `match` 联合类型）与摘录分流档案装不进 8 种标量控件，
 * 仍在各自模态里编辑，desc 已如实写明，不在设置页造一个"点不动的入口"。
 */
export const CHANGELOG_SETTINGS_SECTION: SettingsSection = {
  id: "changelog",
  title: "仓库变动（01）",
  desc: "编号与整理的关键配置。分类规则、摘录分流档案仍在各自模态里编辑（整理台 / 摘录自动分流），这里只放不配就跑不起来的几项。",
  order: MODULE_ORDER.changelog,
  items: [
    {
      key: "numbering-roots",
      label: "编号根",
      kind: "textarea",
      group: "编号",
      desc: "每行一个文件夹路径（相对库根）。留空时按库根下「以数字开头的顶层文件夹」自动发现。",
      placeholder: "01 工作区\n02 资料库",
      default: "",
    },
    {
      key: "numbering-renumber-on-move",
      label: "整理后按新父目录重算编号",
      kind: "toggle",
      group: "编号",
      desc: "只作用于已编号项。关掉后，自动分类移动过的文件保留原编号。",
      default: true,
    },
    {
      key: "numbering-renumber-on-manual-move",
      label: "手动拖拽后重算编号",
      kind: "toggle",
      group: "编号",
      desc: "默认关。手动移动已编号文件时自动改名容易误伤，确认需要再打开。",
      default: false,
    },
    {
      key: "numbering-max-segment",
      label: "单段编号上限",
      kind: "number",
      group: "编号",
      desc: "超过该值不视为编号，避免「2024 年度总结」被当成编号 2024。",
      default: 99,
      min: 9,
      max: 9999,
      step: 1,
    },
    {
      key: "numbering-separator",
      label: "编号与标题的分隔符",
      kind: "text",
      group: "编号",
      desc: "仅「分配编号」时使用；重算时沿用文件原有分隔符。留空即无空格。",
      placeholder: "留空 = 无空格",
      default: "",
    },
    {
      key: "organize-max-moves",
      label: "单次整理最多移动",
      kind: "number",
      group: "整理台",
      desc: "一次动作的移动上限，超出会先停下让你确认，防止误操作扫全库。",
      default: 200,
      min: 10,
      max: 2000,
      step: 10,
    },

    // ── 变更总览条（M3-85）：旧设置页「编辑器 · 变更总览条」组 ──────────────────
    // 这一组是**总开关性质**：关着的时候九条 `change-ruler-*` 命令只会提示"请先在设置里开启"，
    // 所以设置区必须给出口，否则命令等于不可达（不放假入口是红线，反过来"有命令没开关"同样是断链）。
    {
      key: "editor-change-ruler",
      label: "编辑器变更总览条",
      kind: "toggle",
      group: "变更总览条",
      desc: "在编辑区边缘显示一条细长总览条：色块标出相对基线新增 / 修改的行，点击可跳转。仅在实时预览 / 源码模式有效。",
      default: false,
    },
    {
      key: "change-ruler-side",
      label: "总览条位置",
      kind: "dropdown",
      group: "变更总览条",
      desc: "默认靠左：右侧常被悬浮大纲 / 小地图占用。两侧都会自动避让原生滚动条与行号栏。",
      default: "left",
      options: [
        { value: "left", label: "靠左（默认，避让行号栏）" },
        { value: "right", label: "靠右（避让原生滚动条）" },
      ],
    },
    {
      key: "change-ruler-baseline",
      label: "总览条基线",
      kind: "dropdown",
      group: "变更总览条",
      desc: "色块 = 当前内容相对哪个版本改了什么。切换后文档内标记与总览条一起重算。",
      default: "lastStable",
      options: [
        { value: "lastStable", label: "最近稳定版本（默认）" },
        { value: "prevStable", label: "上一个稳定版本" },
        { value: "monthFirst", label: "本月第一个版本" },
      ],
    },
    {
      key: "change-ruler-precise",
      label: "精确模式（像素贴合滚动条）",
      kind: "toggle",
      group: "变更总览条",
      desc: "默认按行号比例定位、不随滚动跳动。仅在行高差异极大的文档（满屏大图 / 长代码块）下才需要打开。",
      default: false,
    },
    {
      key: "change-ruler-merge-gap",
      label: "改动块合并间距",
      kind: "dropdown",
      group: "变更总览条",
      desc: "两处改动之间只隔这么几行没变时并成一条色块。只影响条数，不改真实行范围。",
      default: "1",
      options: [
        { value: "0", label: "不合并（照实画）" },
        { value: "1", label: "隔 1 行以内合并（默认）" },
        { value: "2", label: "隔 2 行以内合并" },
      ],
    },
    {
      key: "change-ruler-hide-native-scrollbar",
      label: "隐藏原生滚动条",
      kind: "toggle",
      group: "变更总览条",
      desc: "由总览条接管滚动定位（拖动条子即可滚动文档）。默认关。",
      default: false,
    },
    {
      key: "change-ruler-minimap",
      label: "总览条旁的小地图",
      kind: "toggle",
      group: "变更总览条",
      desc: "在条子旁加一列缩略图，概览全文段落分布。默认关。",
      default: false,
    },
    {
      key: "change-ruler-minimap-width",
      label: "小地图宽度",
      kind: "number",
      group: "变更总览条",
      desc: "仅在开启小地图时生效。旧默认 64。",
      default: 64,
      min: 24,
      max: 200,
      step: 4,
    },
    {
      key: "change-ruler-nav-bar",
      label: "浮条导航提示",
      kind: "dropdown",
      group: "变更总览条",
      desc: "「第几处 / 共几处」浮条的显示时机。auto = 跳转时出现几秒后自动收。",
      default: "auto",
      options: [
        { value: "off", label: "不显示" },
        { value: "auto", label: "跳转时短暂显示（默认）" },
        { value: "always", label: "常显" },
      ],
    },
    {
      key: "change-ruler-mark-search",
      label: "搜索命中标记",
      kind: "toggle",
      group: "变更总览条",
      desc: "用命令「总览条 · 把选中内容标为搜索命中」后，全文命中处在条上标蓝点（可点击跳转）。",
      default: true,
    },
    // ── M3-86：块操作七项（旧设置页「🧩 块操作」组，`settings.ts:3254-3407`）──
    // 总开关**默认关**是旧件原意（"v1 默认关"）。这里必须留入口，否则用户没有任何办法打开它。
    {
      key: "block-ops-enabled",
      label: "块操作（行首手柄）",
      kind: "toggle",
      group: "块操作",
      desc: "鼠标悬停某行行首出现手柄，点它弹出动作条（复制 / 剪切 / 删除 / 缩进 / 编辑块内容…）。默认关。",
      default: false,
    },
    {
      key: "block-ops-desktop-style",
      label: "桌面手柄位置",
      kind: "dropdown",
      group: "块操作",
      desc: "row = 画在段落行首（借首行缩进的位置，正文零位移）；gutter = 左侧独立一带。移动端恒为行首。",
      default: "row",
      options: [
        { value: "row", label: "行首（默认）" },
        { value: "gutter", label: "左侧独立带" },
      ],
    },
    {
      key: "block-ops-mobile-handles",
      label: "移动端手柄显示",
      kind: "dropdown",
      group: "块操作",
      desc: "仅在触摸设备生效。all = 视口内每块都画（默认，始终可见更好点）；current = 只画当前块；off = 不画。",
      default: "all",
      options: [
        { value: "all", label: "每块都画（默认）" },
        { value: "current", label: "只画当前块" },
        { value: "off", label: "不画" },
      ],
    },
    {
      key: "block-ops-handle-trigger",
      label: "触摸触发时机",
      kind: "dropdown",
      group: "块操作",
      desc: "release = 抬手才开（默认，防手指划过就弹菜单）；press = 按下即开（响应最快但易误触）。",
      default: "release",
      options: [
        { value: "release", label: "抬手才开（默认）" },
        { value: "press", label: "按下即开" },
      ],
    },
    {
      key: "block-ops-handle-tap",
      label: "淡档手柄轻点行为",
      kind: "dropdown",
      group: "块操作",
      desc: "open = 轻点就弹动作条（默认）；cursor = 轻点只把光标放进这一块（把「轻点」还给正文，第二次轻点才开条）。",
      default: "open",
      options: [
        { value: "open", label: "弹动作条（默认）" },
        { value: "cursor", label: "只落光标" },
      ],
    },
    {
      key: "block-ops-select-limit",
      label: "多选块数上限",
      kind: "number",
      group: "块操作",
      desc: "连选（shift+点手柄 / 移动端长按）最多能选几块。旧默认 200，最小 20。",
      default: 200,
      min: 20,
      max: 1000,
      step: 10,
    },
    {
      key: "block-ops-confirm-delete",
      label: "删除块前二次确认",
      kind: "toggle",
      group: "块操作",
      desc: "多块删除与单块删除都会先问一次。默认开 —— 关掉后删错了只能靠 Ctrl/Cmd+Z。",
      default: true,
    },
    {
      key: "block-ops-focus-tint",
      label: "当前块 · 微高亮底色",
      kind: "toggle",
      group: "块操作",
      desc: "手柄指着 / 动作条正在操作的那一块铺一层琥珀底。默认开；关掉后只保留左侧细线，把编辑器背景让给重复片段色块。",
      default: true,
    },
    {
      key: "block-ops-focus-bar",
      label: "当前块 · 左侧竖条加粗",
      kind: "toggle",
      group: "块操作",
      desc: "把当前块左侧的 2px 细线加粗到 3px，可与微高亮底色叠加。默认关。",
      default: false,
    },
    // ── P3-3 走查补齐（2026-12-17）：排版整理规则组 —— 以前只藏在旧设置页，合一后无处可配 ──
    {
      key: "linter-enabled",
      label: "排版整理 · 自动运行",
      kind: "toggle",
      group: "排版整理",
      desc: "总开关：开启后按下方触发时机自动整理；关闭时仍可用命令「排版整理当前笔记」手动跑。默认关。",
      default: false,
    },
    {
      key: "linter-auto-mode",
      label: "自动整理触发时机",
      kind: "dropdown",
      group: "排版整理",
      desc: "save = 每次保存即整理；exit = 离开且这篇被编辑过时才整理（默认，少打断打字）。",
      default: "exit",
      options: [
        { value: "exit", label: "离开笔记时（默认）" },
        { value: "save", label: "每次保存时" },
      ],
    },
    {
      key: "linter-blank-after-frontmatter",
      label: "属性块后补空行",
      kind: "toggle",
      group: "排版整理",
      desc: "`---` 属性块与正文 / 第一个标题之间保留一个空行。",
      default: true,
    },
    {
      key: "linter-blank-before-heading",
      label: "标题前补空行",
      kind: "toggle",
      group: "排版整理",
      desc: "正文与下一个标题之间补一个空行。",
      default: true,
    },
    {
      key: "linter-blank-after-heading",
      label: "标题后补空行",
      kind: "toggle",
      group: "排版整理",
      desc: "标题与正文之间补一个空行。",
      default: true,
    },
    {
      key: "linter-collapse-blank-lines",
      label: "合并连续空行",
      kind: "toggle",
      group: "排版整理",
      desc: "两个及以上连续空行压成一个。",
      default: true,
    },
    {
      key: "linter-trailing-newline",
      label: "规整文末换行",
      kind: "toggle",
      group: "排版整理",
      desc: "文末保证有且仅有一个换行。",
      default: true,
    },
    {
      key: "linter-trim-trailing-spaces",
      label: "删除行尾空格",
      kind: "toggle",
      group: "排版整理",
      desc: "清掉每行末尾多余的空格与制表符。",
      default: true,
    },
    {
      key: "linter-collapse-spaces",
      label: "合并连续空格",
      kind: "toggle",
      group: "排版整理",
      desc: "把正文里连续的多个半角空格合并成一个。",
      default: true,
    },
    {
      key: "linter-write-modified",
      label: "写入修改时间属性",
      kind: "toggle",
      group: "排版整理",
      desc: "把文件修改时间写进 frontmatter 属性（仅缺失时写入，不覆盖已有值）。",
      default: true,
    },
    {
      key: "linter-prop-name",
      label: "修改时间属性名",
      kind: "text",
      group: "排版整理",
      desc: "默认「修改」。若同时装了官方 Linter，建议改成不同的属性名避免打架。",
      default: DEFAULT_LINT_SETTINGS.propName,
    },
    {
      key: "linter-write-created",
      label: "写入创建时间属性",
      kind: "toggle",
      group: "排版整理",
      desc: "把文件创建时间写进 frontmatter 属性（仅缺失时写入）。",
      default: true,
    },
    {
      key: "linter-created-prop-name",
      label: "创建时间属性名",
      kind: "text",
      group: "排版整理",
      desc: "默认「创建」。",
      default: DEFAULT_LINT_SETTINGS.createdPropName,
    },
    // ── M3-89：文件浏览器增强（旧设置页「📂 文件浏览器增强」组，`settings.ts:1998-2135`）──
    // 这一组之前**整组没有入口**：总开关默认 true 但 STATE_FIELDS 里没有，启动判空即不启用；
    // 现象是左侧文件树没有字数/链接/已读、没有 x/y 进度，也不报错。八项逐条对应真实读取点。
    {
      key: "explorer-enhance",
      label: "文件浏览器增强",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "在左侧原生文件树里追加第二行（字数 / 链接 / 已读）与文件夹 x/y 进度、顶部统计栏。关掉后整组装饰不再画。",
      default: true,
    },
    {
      key: "word-count-format",
      label: "字数格式",
      kind: "dropdown",
      group: "文件浏览器增强",
      desc: "full = 1,234 字；short = 1.2k。只影响文件树里的显示，不改任何笔记。",
      default: "short",
      options: [
        { value: "short", label: "简写 1.2k（默认）" },
        { value: "full", label: "全数字 1,234" },
      ],
    },
    {
      key: "explorer-all-read-highlight",
      label: "文件夹全部读完高亮",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "文件夹内所有笔记都读过后，整行标题变色（配合 x/y 进度一眼看到「这条线读完了」）。",
      default: true,
    },
    {
      key: "explorer-incomplete-mark",
      label: "未完成笔记标记",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "按「未完成笔记」的目标字数与排除表，在文件树里标出没写完的笔记。",
      default: true,
    },
    {
      key: "explorer-incomplete-badge",
      label: "文件夹未完成计数徽标",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "文件夹行额外显示「还有 n 篇未完成」（递归含子文件夹）。默认关 —— 树会变宽，需要时再开。",
      default: false,
    },
    {
      key: "usage-track",
      label: "记录打开次数与时间",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "纯本地记「哪篇打开过、打开几次」（落 .repo-dashboard/usage.json，90 天按日明细）。关掉后「今日读过」痕迹不再更新。",
      default: true,
    },
    {
      key: "explorer-usage-trace",
      label: "文件树显示打开痕迹",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "在文件行显示「今日读过 / 最近打开」。需要上面的记录开关同时开着才有数据。",
      default: true,
    },
    {
      key: "explorer-auto-expand",
      label: "启动时自动展开文件夹",
      kind: "toggle",
      group: "文件浏览器增强",
      desc: "启动后把「有内容」的文件夹展开一层；用户手动点过任一文件夹标题后即解除，不跟手动折叠抢。",
      default: true,
    },
    {
      key: "outline-capture-enabled",
      label: "启用大纲自动收录",
      kind: "toggle",
      group: "大纲收录",
      desc: "总开关。关掉后导入预览框与粘贴收录都不工作；视图里的「收录这天的导入」按钮与撤销命令仍可用。",
      default: true,
    },
    {
      key: "outline-capture-max-level",
      label: "收录的标题层级",
      kind: "dropdown",
      group: "大纲收录",
      desc: "默认 H1–H3（一篇/一章一级）。收 H4+ 会把文章内小节也拆成条目，一般太碎。",
      default: "3",
      options: [
        { value: "1", label: "H1–H1" },
        { value: "2", label: "H1–H2" },
        { value: "3", label: "H1–H3（默认）" },
        { value: "4", label: "H1–H4" },
        { value: "5", label: "H1–H5" },
        { value: "6", label: "H1–H6" },
      ],
    },
    {
      key: "outline-capture-rename-merge-sec",
      label: "改名合并窗口",
      kind: "dropdown",
      group: "大纲收录",
      desc: "刚收录一条后在这段时间内又改标题，就覆盖那一条而不是新增（打拼音没上屏、选错词、手滑都算）。",
      default: "120",
      options: [
        { value: "0", label: "关闭（每次改名都新增）" },
        { value: "60", label: "1 分钟" },
        { value: "120", label: "2 分钟（默认）" },
        { value: "300", label: "5 分钟" },
        { value: "600", label: "10 分钟" },
      ],
    },
    {
      key: "outline-capture-paste-mode",
      label: "粘贴收录方式",
      kind: "dropdown",
      group: "大纲收录",
      desc: "静默收录可撤销：粘含标题的文本直接收，Notice 提示，可用「撤销上次大纲收录」撤回；弹预览框最稳但最烦；关掉只收导入的文件。",
      default: "silent",
      options: [
        { value: "silent", label: "静默收录 + 可撤销（默认）" },
        { value: "confirm", label: "弹预览框" },
        { value: "off", label: "关掉（粘贴不收录）" },
      ],
    },

    // ── 文档整理卡 / 频道视图（2026-12-26）：两项都是视图内直接读取的约束设置 ──
    // note-flow-keyword-limit → NoteFlowModal 新增关键词时抢上限（打开时读取，超出上限的旧标签只能移除）
    // channel-min-rating → ChannelView 领域派生频道构建 feed 时按 DocMeta.rating 过滤（0=不限）
    {
      key: "note-flow-keyword-limit",
      label: "整理卡单篇关键词上限",
      kind: "number",
      group: "文档整理卡",
      desc: "一篇笔记最多保留多少个关键词；到达上限后只能先移除再加。打开时只限制新增，已有超出上限的关键词仍可逐个移除。",
      default: 8,
      min: 1,
      max: 30,
      step: 1,
    },
    {
      key: "channel-min-rating",
      label: "领域频道最低评分",
      kind: "dropdown",
      group: "频道视图",
      desc: "领域频道只收评分不低于该值的笔记；0 = 不限。只影响按关键词派生的领域频道，书签与自建频道不受影响；改完立刻刷新已打开的频道视图。",
      default: "0",
      options: [
        { value: "0", label: "不限（默认）" },
        { value: "1", label: "≥ 1 分（D 档起）" },
        { value: "2", label: "≥ 2 分（C 档起）" },
        { value: "3", label: "≥ 3 分（B 档起）" },
        { value: "4", label: "≥ 4 分（A 档起）" },
        { value: "5", label: "≥ 5 分（S 档起）" },
        { value: "6", label: "≥ 6 分（S·6）" },
      ],
    },
  ],
};

/** 把 textarea 里的多行路径切成去空、去重、去首尾斜杠的数组 */
export function parseRoots(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    const p = line.trim().replace(/^\/+|\/+$/g, "");
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

/**
 * 设置区 → 宿主内存的**单向直读**（M3-83 的核心，别改成"保存时同步"）。
 *
 * 为什么用 getter 而不是监听变更回调：设置页写完 `SettingsStore` 就到头了，
 * 模块内存里的 `settings.autoOrganize` 不会自己更新 —— 用户改完编号根立刻点「分配编号」，
 * 读到的还是旧根，属于"设置改了不生效"那类血案（M3-55 划线样式就是这么丢的）。
 * 用 getter 把"读的那一刻"作为唯一时点，链路上不存在第二份要同步的副本。
 *
 * 写回仍走 `saveSettings`：`STATE_FIELDS.autoOrganize` 在表里，整表覆盖时读到的就是现算结果，
 * 桶与设置区天然一致，不会出现"重启后编号根变回空"。
 */
export function bindSettingsProjection(host: LegacyChangelogHost, ctx: ModuleContext): void {
  // 装配期一定写过（M3-81 起 `autoOrganize` 在 STATE_FIELDS 里），这里的兜底只为类型收口
  let base: AutoOrganizeSettings = host.settings.autoOrganize ?? {
    rules: [],
    numbering: { ...DEFAULT_NUMBERING_CONFIG },
    maxMoves: 200,
  };
  Object.defineProperty(host.settings, "autoOrganize", {
    configurable: true,
    enumerable: true,
    get(): AutoOrganizeSettings {
      const numbering = { ...base.numbering };
      const roots = parseRoots(ctx.settings.get<string>("numbering-roots"));
      // 留空 = 把决定权交回 core 的 `resolveNumberingRoot`（它会自动发现数字开头的顶层文件夹）
      numbering.roots = roots.length ? roots : base.numbering.roots;
      numbering.renumberOnMove = ctx.settings.get<boolean>("numbering-renumber-on-move");
      numbering.renumberOnManualMove = ctx.settings.get<boolean>("numbering-renumber-on-manual-move");
      numbering.maxSegment = ctx.settings.get<number>("numbering-max-segment");
      numbering.separator = ctx.settings.get<string>("numbering-separator");
      return { ...base, numbering, maxMoves: ctx.settings.get<number>("organize-max-moves") };
    },
    /** 搬迁件里唯一会写整份的是 `capture-rules-modal`（换对象，不是改字段），setter 接住即可 */
    set(value: AutoOrganizeSettings) {
      base = value;
    },
  });

  /**
   * 变更总览条十键（M3-85）：**同样的读时现算**，理由与 autoOrganize 一致 ——
   * `ChangeRulerManager` 每个渲染帧都读 `plugin.settings.changeRulerXxx`，
   * 若这里留的是装配时的快照，用户在设置页把条子从「关」打开后，
   * 得重启插件才出现（旧插件是直接读 settings 对象，改完 `scheduleAll()` 立刻生效）。
   *
   * 旧件对这几个键的读取方式不统一，投影必须**逐个按旧语义给类型**：
   *   · `changeRulerSide` 旧代码 `?? "right"`，但默认档是 left → 这里永远给真值，让 `??` 不触发；
   *   · `changeRulerMarkSearch` 旧代码 `!== false` → 未落盘时必须给 true；
   *   · `changeRulerMergeGap` 旧设置页只允许 0/1/2，飘值一律回 1。
   *
   * `changeRulerBookmarks` 不在这里：它是**数据**（书签表），由总览条自己写 + `saveSettings` 回状态桶，
   * 设置页没有它的入口，投影只会把它变成只读，反而挡住写入。
   */
  /**
   * 设置区优先、旧 state 桶兜底（2026-12-25）：
   * 老用户从 01 迁过来的偏好只存在 `state.changelog["changelog.*"]`，设置区里没有显式保存；
   * 若直接读 `ctx.settings.get` 会拿到 schema 默认值，导致「开关明明开着却不生效」。
   * 显式保存过的模块设置永远优先，之后用旧值兜底，最后才落回 schema 默认。
   */
  const readSetting = (key: string, fallback: unknown): unknown => {
    if (ctx.settings.has) {
      if (ctx.settings.has(key)) return ctx.settings.get<unknown>(key);
      const legacy = ctx.settings.state.get<unknown>(`changelog.${key}`, undefined);
      return legacy === undefined ? fallback : legacy;
    }
    const v = ctx.settings.get<unknown>(key);
    return v === undefined ? fallback : v;
  };

  /**
   * 文档整理卡关键词上限 + 领域频道最低评分（2026-12-26）：同样是读时现算 getter。
   * 两个设置项都会直接影响下一次渲染/打开，不落第二份内存副本，避免设置改了不生效。
   */
  Object.defineProperty(host.settings, "noteFlowKeywordLimit", {
    configurable: true,
    enumerable: true,
    get(): number {
      const n = Number(readSetting("note-flow-keyword-limit", 8));
      return Number.isFinite(n) ? Math.min(30, Math.max(1, Math.floor(n))) : 8;
    },
  });
  Object.defineProperty(host.settings, "channelMinRating", {
    configurable: true,
    enumerable: true,
    get(): number {
      const n = Number(readSetting("channel-min-rating", 0));
      return Number.isFinite(n) ? Math.min(6, Math.max(0, Math.floor(n))) : 0;
    },
  });

  const rulerRead = (key: string, fallback: unknown): unknown => {
    return readSetting(key, fallback);
  };
  const rulerProps: Array<[keyof ChangeRulerSettingsFields, string, () => unknown]> = [
    ["editorChangeRuler", "editor-change-ruler", () => rulerRead("editor-change-ruler", false) === true],
    [
      "changeRulerSide",
      "change-ruler-side",
      () => (rulerRead("change-ruler-side", "left") === "right" ? "right" : "left"),
    ],
    ["changeRulerBaseline", "change-ruler-baseline", () => {
      const v = rulerRead("change-ruler-baseline", "lastStable");
      return v === "prevStable" || v === "monthFirst" ? v : "lastStable";
    }],
    ["changeRulerPrecise", "change-ruler-precise", () => rulerRead("change-ruler-precise", false) === true],
    ["changeRulerMergeGap", "change-ruler-merge-gap", () => {
      const n = Number(rulerRead("change-ruler-merge-gap", 1));
      return n === 0 ? 0 : n === 2 ? 2 : 1;
    }],
    [
      "changeRulerHideNativeScrollbar",
      "change-ruler-hide-native-scrollbar",
      () => rulerRead("change-ruler-hide-native-scrollbar", false) === true,
    ],
    ["changeRulerMinimap", "change-ruler-minimap", () => rulerRead("change-ruler-minimap", false) === true],
    ["changeRulerMinimapWidth", "change-ruler-minimap-width", () => {
      const n = Number(rulerRead("change-ruler-minimap-width", 64));
      return Number.isFinite(n) && n >= 24 && n <= 200 ? Math.round(n) : 64;
    }],
    ["changeRulerNavBar", "change-ruler-nav-bar", () => {
      const v = rulerRead("change-ruler-nav-bar", "auto");
      return v === "off" || v === "always" ? v : "auto";
    }],
    ["changeRulerMarkSearch", "change-ruler-mark-search", () => rulerRead("change-ruler-mark-search", true) !== false],
  ];
  for (const [prop, , read] of rulerProps) {
    Object.defineProperty(host.settings, prop, {
      configurable: true,
      enumerable: true,
      get: read,
      /** 旧设置页写的是这个对象本身；写进来就丢弃（真值在设置区，写回是为了不让旧件报错） */
      set() {
        /* no-op：设置区是唯一写入点 */
      },
    });
  }

  /**
   * 块操作（M3-86）：八个键的读时现算投影。
   *
   * 要紧的是 `blockOpsEnabled` —— 它**默认关**（旧件"v1 默认关"），不投影的话 host 上永远是
   * STATE_FIELDS 的 fallback false，用户在设置页打开开关也读不到 → 手柄永远不出现，
   * 表现为"开关是假的"。
   *
   * `blockOpsGuideSeen` 不投影：它是"引导看过"的**标记**，由 block-guide 自己写 + saveSettings，
   * 投影成只读会把那次写入吞掉（下次进编辑器又弹一遍）。
   */
  const blockRead = (key: string, fallback: unknown): unknown => {
    return readSetting(key, fallback);
  };
  const blockProps: Array<[keyof BlockOpsSettingsFields, string, () => unknown]> = [
    ["blockOpsEnabled", "block-ops-enabled", () => blockRead("block-ops-enabled", false) === true],
    [
      "blockOpsDesktopStyle",
      "block-ops-desktop-style",
      () => (blockRead("block-ops-desktop-style", "row") === "gutter" ? "gutter" : "row"),
    ],
    ["blockOpsMobileHandles", "block-ops-mobile-handles", () => {
      const v = blockRead("block-ops-mobile-handles", "all");
      return v === "current" || v === "off" ? v : "all";
    }],
    [
      "blockOpsHandleTrigger",
      "block-ops-handle-trigger",
      () => (blockRead("block-ops-handle-trigger", "release") === "press" ? "press" : "release"),
    ],
    [
      "blockOpsHandleTap",
      "block-ops-handle-tap",
      () => (blockRead("block-ops-handle-tap", "open") === "cursor" ? "cursor" : "open"),
    ],
    ["blockOpsSelectLimit", "block-ops-select-limit", () => {
      const n = Number(blockRead("block-ops-select-limit", 200));
      return Number.isFinite(n) && n >= 20 ? Math.round(n) : 200;
    }],
    ["blockOpsConfirmDelete", "block-ops-confirm-delete", () => blockRead("block-ops-confirm-delete", true) !== false],
    // 2026-12-18 补：当前块指示器两键（旧 `applyBlockOpsFocus` 语义；默认底色开、竖条关）
    ["blockOpsFocusTint", "block-ops-focus-tint", () => blockRead("block-ops-focus-tint", true) !== false],
    ["blockOpsFocusBar", "block-ops-focus-bar", () => blockRead("block-ops-focus-bar", false) === true],
  ];
  for (const [prop, , read] of blockProps) {
    Object.defineProperty(host.settings, prop, {
      configurable: true,
      enumerable: true,
      get: read,
      set() {
        /* no-op：设置区是唯一写入点 */
      },
    });
  }

  /**
   * 排版整理（P3-3 走查补齐）：`LinterManager` 每轮调度都读整份 `plugin.settings.linter`，
   * 原先只有旧设置页能改，合一后没有入口 —— 这里把设置区的 13 个键读时现算合成同一对象，
   * 其余字段（dateFormat/extraProps/ignoreFolders 等）沿用状态桶里的原值，不丢老配置。
   */
  const linterBase = host.settings.linter ?? { ...DEFAULT_LINT_SETTINGS };
  const linterBool = (key: string, fallback: boolean): boolean => blockRead(key, fallback) !== false;
  Object.defineProperty(host.settings, "linter", {
    configurable: true,
    enumerable: true,
    get() {
      const propName = String(blockRead("linter-prop-name", linterBase.propName || "修改")).trim();
      const createdPropName = String(blockRead("linter-created-prop-name", linterBase.createdPropName || "创建")).trim();
      const autoMode = blockRead("linter-auto-mode", linterBase.autoMode === "save" ? "save" : "exit");
      return {
        ...linterBase,
        enabled: blockRead("linter-enabled", linterBase.enabled === true) === true,
        autoMode: autoMode === "save" ? "save" : "exit",
        writeModified: linterBool("linter-write-modified", linterBase.writeModified),
        writeCreated: linterBool("linter-write-created", linterBase.writeCreated),
        propName: propName || linterBase.propName || "修改",
        createdPropName: createdPropName || linterBase.createdPropName || "创建",
        blankAfterFrontmatter: linterBool("linter-blank-after-frontmatter", linterBase.blankAfterFrontmatter),
        blankBeforeHeading: linterBool("linter-blank-before-heading", linterBase.blankBeforeHeading),
        blankAfterHeading: linterBool("linter-blank-after-heading", linterBase.blankAfterHeading),
        collapseBlankLines: linterBool("linter-collapse-blank-lines", linterBase.collapseBlankLines),
        trailingNewline: linterBool("linter-trailing-newline", linterBase.trailingNewline),
        trimTrailingSpaces: linterBool("linter-trim-trailing-spaces", linterBase.trimTrailingSpaces),
        collapseSpaces: linterBool("linter-collapse-spaces", linterBase.collapseSpaces),
      };
    },
    set() {
      /* no-op：设置区是唯一写入点 */
    },
  });

  /**
   * 文件浏览器增强（M3-89）：八个键读时现算。
   *
   * `ExplorerEnhance` 每个渲染帧都读 `plugin.settings.explorerXxx` / `wordCountFormat`，
   * 装配时的快照会让"设置页改了字数格式"要重启才生效（旧插件是改完 `applyExplorerEnhance()` 立刻刷）。
   * 这里全部投影成 getter，模块那边只需要在变更回调里调一次 refresh / 启停。
   */
  const explRead = (key: string, fallback: unknown): unknown => {
    return readSetting(key, fallback);
  };
  const explorerProps: Array<[string, string, () => unknown]> = [
    ["explorerEnhance", "explorer-enhance", () => explRead("explorer-enhance", true) !== false],
    ["wordCountFormat", "word-count-format", () => (explRead("word-count-format", "short") === "full" ? "full" : "short")],
    [
      "explorerAllReadHighlight",
      "explorer-all-read-highlight",
      () => explRead("explorer-all-read-highlight", true) !== false,
    ],
    ["explorerIncompleteMark", "explorer-incomplete-mark", () => explRead("explorer-incomplete-mark", true) !== false],
    ["explorerIncompleteBadge", "explorer-incomplete-badge", () => explRead("explorer-incomplete-badge", false) === true],
    ["usageTrack", "usage-track", () => explRead("usage-track", true) !== false],
    ["explorerUsageTrace", "explorer-usage-trace", () => explRead("explorer-usage-trace", true) !== false],
    ["explorerAutoExpand", "explorer-auto-expand", () => explRead("explorer-auto-expand", true) !== false],
  ];
  for (const [prop, , read] of explorerProps) {
    Object.defineProperty(host.settings, prop, {
      configurable: true,
      enumerable: true,
      get: read,
      set() {
        /* no-op：设置区是唯一写入点 */
      },
    });
  }
}
