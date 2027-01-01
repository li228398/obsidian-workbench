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
import type { SettingsSection, SettingItem } from "../../core/settings/types.ts";
import type {
  AutoOrganizeSettings,
  BlockOpsSettingsFields,
  ChangeRulerSettingsFields,
} from "./ports/01/settings.ts";
import { DEFAULT_NUMBERING_CONFIG } from "./ports/01/core/auto-number.ts";
import {
  COMPLETION_SCOPES,
  DEFAULT_COMPLETION,
  DEFAULT_LINT_SETTINGS,
  DEFAULT_SETTINGS,
} from "./ports/01/settings.ts";
import type { LegacyChangelogHost } from "./host/types.ts";
import {
  applyPropertyPolicy,
  defaultManagedText,
  defaultWrittenText,
  getManagedFieldList,
  getWrittenFieldList,
} from "./property-policy.ts";

/** 设置区「属性治理」变更时由 bindSettingsProjection 注册；模块壳收到 onSettingsChanged 后调用。 */
let refreshPropertyPolicyImpl: (() => void) | null = null;

/** 按当前设置区重新计算受管/写入名单（读时现算，不缓存第二份副本）。 */
export function refreshPropertyPolicy(): void {
  refreshPropertyPolicyImpl?.();
}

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
/** 权重数值项统一形态：0~1、0.05 步长；0 等同于关闭该维度，数值不做自动归一（只影响排序相对高低）。 */
function completionWeight(
  key: string,
  label: string,
  desc: string,
  def: number,
  group: string,
): SettingItem {
  return { key, label, kind: "number", group, desc, default: def, min: 0, max: 1, step: 0.05 };
}

const COMPLETION_RANK_GROUP = "补全权重 · 评分公式";
const COMPLETION_SCOPE_GROUP = "补全权重 · 各范围";

export const CHANGELOG_SETTINGS_SECTION: SettingsSection = {
  id: "changelog",
  title: "仓库变动（01）",
  desc: "编号整理、编辑器增强、标签与领域、扫描范围、自动补全与自定义词典都在这里；改完即读即生效（数组类一项一行或逗号分隔）。",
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

    // ── 标签与领域（2026-12-27）：01 的频道 / 标签树 / 知识地图 / 整理卡共用的标签根设置 ──
    {
      key: "km-tag-roots",
      label: "领域标签根（知识地图 / 频道去掉的前缀）",
      kind: "textarea",
      group: "标签与领域",
      desc: "每行一个根名（或逗号分隔）。标签「关键词/领域/子项」在频道与知识地图里展示为「领域/子项」；留空则回退默认「关键词」。",
      placeholder: "关键词",
      default: "关键词",
    },
    {
      key: "tag-tree-skip-roots",
      label: "标签树跳过的命名空间根",
      kind: "textarea",
      group: "标签与领域",
      desc: "这些顶层根只作命名空间（无直属文件时），标签树直接展示它们的二级，避免整棵树塌缩成单一根。每行一个顶层标签根，默认「关键词」。",
      placeholder: "关键词",
      default: "关键词",
    },
    {
      key: "tag-tree-ignore-tags",
      label: "标签树完全忽略的根",
      kind: "textarea",
      group: "标签与领域",
      desc: "这些根及其全部子孙不进入标签树（例如把文档标签与插件专属的「高亮块/…」分开）。每行一个，默认「高亮块*」（末尾星号表示按前缀忽略，同时覆盖「高亮块摘录」等；不带星号只匹配该标签及子标签）；清空则不过滤。",
      placeholder: "高亮块*",
      default: "高亮块*",
    },

    // ── 扫描与排除（2026-12-27）：快照 / 快照后端与语义补全共用的忽略范围 ──
    {
      key: "ignore-folders",
      label: "忽略的文件夹",
      kind: "textarea",
      group: "扫描与排除",
      desc: "仓库快照、变动统计与语义补全不读取这些文件夹（相对库根）。每行一个，默认忽略 .obsidian / .trash / .repo-dashboard。",
      placeholder: ".obsidian\n.trash\n.repo-dashboard",
      default: ".obsidian\n.trash\n.repo-dashboard",
    },
    {
      key: "excluded-tags",
      label: "排除的标签",
      kind: "textarea",
      group: "扫描与排除",
      desc: "带这些标签（不含 #）的笔记不纳入快照与变动统计。每行一个或逗号分隔；留空表示不排除。",
      placeholder: "草稿\n模板",
      default: "",
    },

    // ── 未完成笔记（2026-12-27）：IncompleteNotesView 的达标线与排除范围 ──
    {
      key: "incomplete-target-words",
      label: "未完成笔记 · 目标字数",
      kind: "number",
      group: "未完成笔记",
      desc: "单篇低于该字数视为「未完成」。",
      default: DEFAULT_SETTINGS.incompleteNotes.targetWords,
      min: 500,
      max: 200000,
      step: 500,
    },
    {
      key: "incomplete-include-folders",
      label: "未完成笔记 · 仅监测文件夹（白名单）",
      kind: "textarea",
      group: "未完成笔记",
      desc: "留空 = 监测全库。每行一个相对路径；先按白名单限定范围，再扣除排除文件夹与标签。白名单外笔记不进统计、列表与文件树徽标，也不算「已排除」。",
      placeholder: "A永久笔记",
      default: "",
    },
    {
      key: "incomplete-exclude-folders",
      label: "未完成笔记 · 排除文件夹",
      kind: "textarea",
      group: "未完成笔记",
      desc: "这些文件夹下的笔记不计入未完成考核；每行一个相对路径。",
      placeholder: "模板\n归档",
      default: "",
    },
    {
      key: "incomplete-exclude-tags",
      label: "未完成笔记 · 排除标签",
      kind: "textarea",
      group: "未完成笔记",
      desc: "带这些标签（不含 #）的笔记不计入未完成考核；每行一个。",
      placeholder: "草稿",
      default: "",
    },

    // ── 属性治理（2026-12-27）：受管属性 / 写入属性名单从硬编码搬进设置区 ──
    {
      key: "managed-properties",
      label: "受管属性",
      kind: "textarea",
      group: "属性治理",
      desc: "每行一个属性名（或逗号分隔）。属性浏览器据此分入「受管属性」，批量改写 / 删除也会拦截；当前导出批次字段自动受管。留空即关闭受管保护。",
      placeholder: defaultManagedText(),
      default: defaultManagedText(),
    },
    {
      key: "written-properties",
      label: "写入属性",
      kind: "textarea",
      group: "属性治理",
      desc: "每行一个属性名。属性浏览器把未受管但命中的字段单列为「写入属性」，并在删除 / 改写时提醒风险。当前整理修改·创建时间、导出批次、整理补充属性与写作台项目字段会自动并入。",
      placeholder: defaultWrittenText(),
      default: defaultWrittenText(),
    },

    // ── 自动补全与自定义词典（2026-12-27）：把 01 完整 CompletionSettings 接进统一设置页 ──
    {
      key: "completion-enabled",
      label: "智能自动补全",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "编辑器内输入时弹出候选（当前文档 / 全库 / 自定义词典 / 语义实体 / 属性 / 标签 / @ 行内块引用）。",
      default: DEFAULT_COMPLETION.enabled,
    },
    {
      key: "completion-scopes",
      label: "启用的补全范围",
      kind: "multiselect",
      group: "自动补全与词典",
      desc: "关闭某范围后该来源不再参与候选与排序；未落地项（搜索词）不在选项里。",
      default: [...DEFAULT_COMPLETION.scopes],
      options: COMPLETION_SCOPES.filter((s) => s.ready && (DEFAULT_COMPLETION.scopes as string[]).includes(s.id)).map((s) => ({
        value: s.id,
        label: s.label,
      })),
    },
    {
      key: "completion-auto-trigger",
      label: "输入时自动触发",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "关掉后只有显式触发前缀（如 / 或 @）才弹候选。",
      default: DEFAULT_COMPLETION.autoTrigger,
    },
    {
      key: "completion-delay-ms",
      label: "触发延迟（毫秒）",
      kind: "number",
      group: "自动补全与词典",
      desc: "停止输入多久后弹候选；越大越省性能。",
      default: DEFAULT_COMPLETION.delayMs,
      min: 0,
      max: 1000,
      step: 20,
    },
    {
      key: "completion-min-chars",
      label: "最少输入字数",
      kind: "number",
      group: "自动补全与词典",
      desc: "中文输入几个字后开始补全（默认 1）。",
      default: DEFAULT_COMPLETION.minChars,
      min: 1,
      max: 6,
      step: 1,
    },
    {
      key: "completion-max-suggestions",
      label: "候选最多显示",
      kind: "number",
      group: "自动补全与词典",
      desc: "单次弹出的候选条数上限。",
      default: DEFAULT_COMPLETION.maxSuggestions,
      min: 3,
      max: 30,
      step: 1,
    },
    {
      key: "completion-fuzzy",
      label: "模糊匹配",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "允许跳字匹配（如「zs」匹配「知识管理」）；关掉后只做前缀 / 包含匹配。",
      default: DEFAULT_COMPLETION.fuzzy,
    },
    {
      key: "completion-min-score",
      label: "最低匹配分",
      kind: "slider",
      group: "自动补全与词典",
      desc: "候选得分低于该值不显示；越高越严格。",
      default: DEFAULT_COMPLETION.minScore,
      min: 0.1,
      max: 0.9,
      step: 0.05,
    },
    {
      key: "completion-suppress-line-prefixes",
      label: "行首抑制前缀",
      kind: "text",
      group: "自动补全与词典",
      desc: "行首命中这些字符开头时不弹（用 | 分隔），默认 > | + | #，避免在引用、列表、标题标记上乱弹。",
      placeholder: ">|-|+|#",
      default: DEFAULT_COMPLETION.suppressLinePrefixes,
    },
    {
      key: "completion-suppress-line-patterns",
      label: "整行抑制正则",
      kind: "textarea",
      group: "自动补全与词典",
      desc: "每行一条正则；整行命中则不弹候选（默认避开分隔线 --- 与表格行 |）。",
      placeholder: "^---$|^\\|",
      default: DEFAULT_COMPLETION.suppressLinePatterns,
    },
    {
      key: "completion-suppress-ime",
      label: "输入法组字期间不弹",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "中文拼音还在组字时不打断输入。",
      default: DEFAULT_COMPLETION.suppressDuringIme,
    },
    {
      key: "completion-suppress-code",
      label: "代码块内不弹",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "光标在 ``` 代码块里时禁用普通补全。",
      default: DEFAULT_COMPLETION.suppressInCodeBlock,
    },
    {
      key: "completion-suppress-math",
      label: "公式块内不弹",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "光标在 $$ 数学公式里时禁用普通补全。",
      default: DEFAULT_COMPLETION.suppressInMath,
    },
    {
      key: "completion-dictionary-paths",
      label: "自定义词典文件",
      kind: "textarea",
      group: "自动补全与词典",
      desc: "每行一个词典文件（相对库根，支持 .md / .txt / .json）。每行格式：显示文本|插入文本=>光标落点；例：高亮块=>高亮块$END$。",
      placeholder: "词典/我的词典.md\n词典/术语表.txt",
      default: DEFAULT_COMPLETION.dictionaryPaths,
    },
    {
      key: "completion-builtin-dictionary",
      label: "启用内置词典",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "保留开箱即用的 callout、frontmatter 模板等片段。",
      default: DEFAULT_COMPLETION.builtinDictionary,
    },
    {
      key: "completion-dictionary-col-delim",
      label: "词典列分隔符",
      kind: "text",
      group: "自动补全与词典",
      desc: "词典每行「显示|插入」里分隔显示与插入文本的符号。",
      placeholder: "|",
      default: DEFAULT_COMPLETION.dictionaryColDelim,
    },
    {
      key: "completion-dictionary-insert-delim",
      label: "显示 → 插入分隔符",
      kind: "text",
      group: "自动补全与词典",
      desc: "词典项内分隔显示文本与替换文本的符号，默认 =>。",
      placeholder: "=>",
      default: DEFAULT_COMPLETION.dictionaryInsertDelim,
    },
    {
      key: "completion-dictionary-caret",
      label: "插入后的光标占位符",
      kind: "text",
      group: "自动补全与词典",
      desc: "插入文本里该占位符会把光标落在这里（并移除占位符本身）。",
      placeholder: "$END$",
      default: DEFAULT_COMPLETION.dictionaryCaretSymbol,
    },
    {
      key: "completion-semantic-prefix",
      label: "语义补全触发前缀",
      kind: "text",
      group: "自动补全与词典",
      desc: "输入该前缀后只搜最近改动 / 在读 / 收藏 / 待查片段 / 重要日期；留空表示不用前缀触发。",
      placeholder: "/",
      default: DEFAULT_COMPLETION.semanticPrefix,
    },
    {
      key: "completion-semantic-auto",
      label: "语义实体参与普通输入补全",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "关掉时只在显式前缀后搜语义实体，避免无差别打扰。",
      default: DEFAULT_COMPLETION.semanticAutoTrigger,
    },
    {
      key: "completion-block-ref-prefix",
      label: "行内块引用触发前缀",
      kind: "text",
      group: "自动补全与词典",
      desc: "输入该前缀（默认 @）搜全库块并插入 [[文件#^锚点]]；留空表示不用前缀触发。",
      placeholder: "@",
      default: DEFAULT_COMPLETION.blockRefPrefix,
    },
    {
      key: "completion-block-ref-render",
      label: "行内块引用直接铺开正文",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "开启后 ![[文件#^锚点]] 在编辑器里直接渲染成引用正文，而不是原生块级嵌入。",
      default: DEFAULT_COMPLETION.blockRefRender,
    },
    {
      key: "completion-yield",
      label: "检测到 Various Complements 时让位",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "装了 Various Complements 时，通用词范围不抢它的触发。",
      default: DEFAULT_COMPLETION.yieldToVariousComplements,
    },
    {
      key: "completion-force-override",
      label: "强制覆盖原生补全",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "忽略宿主与其他补全插件的冲突判断，始终接管。",
      default: DEFAULT_COMPLETION.forceOverride,
    },
    {
      key: "completion-disable-mobile",
      label: "手机上禁用自动补全",
      kind: "toggle",
      group: "自动补全与词典",
      desc: "移动端编辑器不注册补全，避免软键盘遮挡。",
      default: DEFAULT_COMPLETION.disableOnMobile,
    },

    // ── 补全权重矩阵（2026-12-27）：把原先写死在 rank / matchScore 里的权重开放出来 ──
    completionWeight("completion-rank-match", "文本匹配权重", "候选与输入的字面匹配程度（前缀/覆盖/位置综合分）。默认 0.40。", DEFAULT_COMPLETION.rankWeights.match, COMPLETION_RANK_GROUP),
    completionWeight("completion-rank-semantic", "语义关联权重", "候选来自语义实体（最近改动、在读、收藏、待查片段、重要日期）时的加分。默认 0.20。", DEFAULT_COMPLETION.rankWeights.semantic, COMPLETION_RANK_GROUP),
    completionWeight("completion-rank-history", "使用历史权重", "你过去选中该候选的次数带来的加分。默认 0.20。", DEFAULT_COMPLETION.rankWeights.history, COMPLETION_RANK_GROUP),
    completionWeight("completion-rank-freshness", "新鲜度权重", "候选刚出现过 / 刚改过的新鲜程度加分。默认 0.10。", DEFAULT_COMPLETION.rankWeights.freshness, COMPLETION_RANK_GROUP),
    completionWeight("completion-rank-scope", "范围权重维度", "下面「各范围」权重的总开关系数；调成 0 则完全忽略来源差异。默认 0.10。", DEFAULT_COMPLETION.rankWeights.scope, COMPLETION_RANK_GROUP),
    completionWeight("completion-rank-prior", "提供方先验权重", "各来源给出的先验分（如全库词频、词典优先级）。默认 0.05，用来做细粒度的同分决胜。", DEFAULT_COMPLETION.rankWeights.prior, COMPLETION_RANK_GROUP),
    completionWeight("completion-match-prefix", "匹配 · 前缀命中权重", "候选以输入开头时拿满该项；不是前缀则为 0。默认 0.50。", DEFAULT_COMPLETION.matchWeights.prefix, COMPLETION_RANK_GROUP),
    completionWeight("completion-match-coverage", "匹配 · 片段覆盖权重", "输入拆词（中文 bigram / 英文整词）后被候选覆盖的比例。默认 0.30。", DEFAULT_COMPLETION.matchWeights.coverage, COMPLETION_RANK_GROUP),
    completionWeight("completion-match-position", "匹配 · 位置靠前权重", "命中位置越靠前得分越高（越靠后越低）。默认 0.20。", DEFAULT_COMPLETION.matchWeights.position, COMPLETION_RANK_GROUP),

    completionWeight("completion-weight-current-file", "当前文档范围权重", "当前正在编辑的笔记里的词与小节标题的优先级。默认 1.00。", DEFAULT_COMPLETION.scopeWeights.currentFile, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-vault", "全库范围权重", "全库笔记词的优先级。默认 0.50。", DEFAULT_COMPLETION.scopeWeights.vault, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-dictionary", "自定义词典范围权重", "自定义词典 / 内置词典片段的优先级。默认 0.70。", DEFAULT_COMPLETION.scopeWeights.dictionary, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-semantic", "语义实体范围权重", "最近改动 / 在读 / 收藏 / 待查片段 / 重要日期的优先级。默认 0.85。", DEFAULT_COMPLETION.scopeWeights.semantic, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-frontmatter-key", "frontmatter 键范围权重", "frontmatter 键名补全的优先级。默认 0.90。", DEFAULT_COMPLETION.scopeWeights.frontmatterKey, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-frontmatter-value", "frontmatter 值范围权重", "frontmatter 键对应高频取值补全的优先级。默认 0.90。", DEFAULT_COMPLETION.scopeWeights.frontmatterValue, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-tag", "标签范围权重", "全库标签（含子标签）补全的优先级。默认 0.60。", DEFAULT_COMPLETION.scopeWeights.tag, COMPLETION_SCOPE_GROUP),
    completionWeight("completion-weight-block-ref", "行内块引用范围权重", "@ 行内块引用候选的优先级。默认 0.90。", DEFAULT_COMPLETION.scopeWeights.blockRef, COMPLETION_SCOPE_GROUP),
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

/** 列表类设置：一项一行或逗号分隔，去空去重；tag 模式去掉前导 # */
export function parseSettingList(raw: unknown, opts?: { stripHash?: boolean; stripSlashes?: boolean }): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[\n,]/)) {
    let p = part.trim();
    if (opts?.stripHash) p = p.replace(/^#+/, "");
    if (opts?.stripSlashes) p = p.replace(/^\/+|\/+$/g, "");
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

/** 兼容数组或文本的列表解析：旧 state 桶里是数组，设置项里是文本 */
function coerceList(raw: unknown, fallback: string[], opts?: { stripHash?: boolean; stripSlashes?: boolean }): string[] {
  if (Array.isArray(raw)) {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      let p = String(item ?? "").trim();
      if (opts?.stripHash) p = p.replace(/^#+/, "");
      if (opts?.stripSlashes) p = p.replace(/^\/+|\/+$/g, "");
      if (!p || seen.has(p)) continue;
      seen.add(p);
      out.push(p);
    }
    return out;
  }
  if (typeof raw === "string") return parseSettingList(raw, opts);
  return [...fallback];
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
   * 属性治理（2026-12-27）：设置区名单是唯一真源，读时刷新运行期策略。
   * 设置页保存后由 01 模块 onSettingsChanged 调 refreshPropertyPolicy() 立即重算；
   * 这里同时挂两个宿主 getter，便于属性浏览器/测试直读。
   */
  const syncPropertyPolicy = (): void => {
    applyPropertyPolicy(
      readSetting("managed-properties", defaultManagedText()),
      readSetting("written-properties", defaultWrittenText()),
    );
  };
  refreshPropertyPolicyImpl = syncPropertyPolicy;
  syncPropertyPolicy();
  Object.defineProperty(host.settings, "managedProperties", {
    configurable: true,
    enumerable: true,
    get(): string[] {
      return [...getManagedFieldList()];
    },
    set() {
      /* no-op：设置区是唯一写入点 */
    },
  });
  Object.defineProperty(host.settings, "writtenProperties", {
    configurable: true,
    enumerable: true,
    get(): string[] {
      return [...getWrittenFieldList()];
    },
    set() {
      /* no-op：设置区是唯一写入点 */
    },
  });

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

  // ── 2026-12-27：标签根 / 扫描排除 / 未完成笔记 / 自动补全（全部读时现算）──
  // 这些字段在搬迁件里被直接按 `plugin.settings.xxx` 读取；不投影的话，
  // 设置页改完只落在 modules.changelog 桶里，运行时读到的还是旧 state 快照。
  const baseKmTagRoots = coerceList(host.settings.kmTagRoots, ["关键词"], { stripHash: true });
  const baseTagTreeSkipRoots = coerceList(host.settings.tagTreeSkipRoots, ["关键词"], { stripHash: true });
  const baseTagTreeIgnoreTags = coerceList(host.settings.tagTreeIgnoreTags, ["高亮块*"], { stripHash: true });
  const baseIgnoreFolders = coerceList(host.settings.ignoreFolders, [".obsidian", ".trash", ".repo-dashboard"], { stripSlashes: true });
  const baseExcludedTags = coerceList(host.settings.excludedTags, [], { stripHash: true });
  const baseIncomplete = { ...DEFAULT_SETTINGS.incompleteNotes, ...((host.settings.incompleteNotes as object | undefined) ?? {}) };
  const tagArrayProps: Array<[string, string, string[], { stripHash?: boolean; stripSlashes?: boolean }]> = [
    ["kmTagRoots", "km-tag-roots", baseKmTagRoots, { stripHash: true }],
    ["tagTreeSkipRoots", "tag-tree-skip-roots", baseTagTreeSkipRoots, { stripHash: true }],
    ["tagTreeIgnoreTags", "tag-tree-ignore-tags", baseTagTreeIgnoreTags, { stripHash: true }],
    ["ignoreFolders", "ignore-folders", baseIgnoreFolders, { stripSlashes: true }],
    ["excludedTags", "excluded-tags", baseExcludedTags, { stripHash: true }],
  ];
  for (const [prop, key, fallback, opts] of tagArrayProps) {
    Object.defineProperty(host.settings, prop, {
      configurable: true,
      enumerable: true,
      get(): string[] {
        return coerceList(readSetting(key, fallback), fallback, opts);
      },
      set() {
        /* no-op：设置区是唯一写入点 */
      },
    });
  }
  Object.defineProperty(host.settings, "incompleteNotes", {
    configurable: true,
    enumerable: true,
    get() {
      const targetRaw = Number(readSetting("incomplete-target-words", baseIncomplete.targetWords));
      const targetWords = Number.isFinite(targetRaw) ? Math.max(100, Math.round(targetRaw)) : baseIncomplete.targetWords;
      return {
        ...baseIncomplete,
        targetWords,
        includeFolders: coerceList(readSetting("incomplete-include-folders", baseIncomplete.includeFolders ?? []), baseIncomplete.includeFolders ?? [], { stripSlashes: true }),
        excludeFolders: coerceList(readSetting("incomplete-exclude-folders", baseIncomplete.excludeFolders ?? []), baseIncomplete.excludeFolders ?? [], { stripSlashes: true }),
        excludeTags: coerceList(readSetting("incomplete-exclude-tags", baseIncomplete.excludeTags ?? []), baseIncomplete.excludeTags ?? [], { stripHash: true }),
      };
    },
    set() {
      /* no-op：设置区是唯一写入点 */
    },
  });

  // 自动补全：旧 data.json 的 `changelog.completion` 是整份对象；新设置页把它拆成独立标量项。
  // 未显式保存过的项一律回落到旧对象（而不是 DEFAULT），迁移用户不会丢自定义词典与触发前缀。
  const baseCompletion = {
    ...DEFAULT_COMPLETION,
    ...((host.settings.completion as object | undefined) ?? {}),
    rankWeights: {
      ...DEFAULT_COMPLETION.rankWeights,
      ...(((host.settings.completion as { rankWeights?: Partial<typeof DEFAULT_COMPLETION.rankWeights> } | undefined)?.rankWeights) ?? {}),
    },
    matchWeights: {
      ...DEFAULT_COMPLETION.matchWeights,
      ...(((host.settings.completion as { matchWeights?: Partial<typeof DEFAULT_COMPLETION.matchWeights> } | undefined)?.matchWeights) ?? {}),
    },
    scopeWeights: {
      ...DEFAULT_COMPLETION.scopeWeights,
      ...(((host.settings.completion as { scopeWeights?: Partial<typeof DEFAULT_COMPLETION.scopeWeights> } | undefined)?.scopeWeights) ?? {}),
    },
  } as typeof DEFAULT_COMPLETION;
  const cBool = (key: string, fallback: boolean): boolean => readSetting(key, fallback) === true;
  const cBoolDefaultTrue = (key: string, fallback: boolean): boolean => readSetting(key, fallback) !== false;
  const cNum = (key: string, fallback: number, min: number, max: number): number => {
    const n = Number(readSetting(key, fallback));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const cStr = (key: string, fallback: string): string => String(readSetting(key, fallback) ?? "");
  const validScopeIds = new Set<string>(COMPLETION_SCOPES.filter((s) => s.ready).map((s) => s.id));
  Object.defineProperty(host.settings, "completion", {
    configurable: true,
    enumerable: true,
    get() {
      const rawScopes = readSetting("completion-scopes", baseCompletion.scopes);
      const scopes = Array.isArray(rawScopes)
        ? rawScopes.map((s) => String(s)).filter((s) => validScopeIds.has(s))
        : null;
      return {
        enabled: cBoolDefaultTrue("completion-enabled", baseCompletion.enabled),
        scopes: (scopes ?? [...baseCompletion.scopes]) as typeof baseCompletion.scopes,
        autoTrigger: cBoolDefaultTrue("completion-auto-trigger", baseCompletion.autoTrigger),
        delayMs: cNum("completion-delay-ms", baseCompletion.delayMs, 0, 2000),
        minChars: cNum("completion-min-chars", baseCompletion.minChars, 1, 10),
        suppressDuringIme: cBoolDefaultTrue("completion-suppress-ime", baseCompletion.suppressDuringIme),
        suppressInCodeBlock: cBoolDefaultTrue("completion-suppress-code", baseCompletion.suppressInCodeBlock),
        suppressInMath: cBoolDefaultTrue("completion-suppress-math", baseCompletion.suppressInMath),
        suppressLinePrefixes: cStr("completion-suppress-line-prefixes", baseCompletion.suppressLinePrefixes),
        suppressLinePatterns: cStr("completion-suppress-line-patterns", baseCompletion.suppressLinePatterns),
        maxSuggestions: cNum("completion-max-suggestions", baseCompletion.maxSuggestions, 1, 50),
        fuzzy: cBoolDefaultTrue("completion-fuzzy", baseCompletion.fuzzy),
        minScore: cNum("completion-min-score", baseCompletion.minScore, 0, 1),
        scopeWeights: {
          ...baseCompletion.scopeWeights,
          currentFile: cNum("completion-weight-current-file", baseCompletion.scopeWeights.currentFile, 0, 1),
          vault: cNum("completion-weight-vault", baseCompletion.scopeWeights.vault, 0, 1),
          dictionary: cNum("completion-weight-dictionary", baseCompletion.scopeWeights.dictionary, 0, 1),
          semantic: cNum("completion-weight-semantic", baseCompletion.scopeWeights.semantic, 0, 1),
          frontmatterKey: cNum("completion-weight-frontmatter-key", baseCompletion.scopeWeights.frontmatterKey, 0, 1),
          frontmatterValue: cNum("completion-weight-frontmatter-value", baseCompletion.scopeWeights.frontmatterValue, 0, 1),
          tag: cNum("completion-weight-tag", baseCompletion.scopeWeights.tag, 0, 1),
          blockRef: cNum("completion-weight-block-ref", baseCompletion.scopeWeights.blockRef, 0, 1),
        },
        rankWeights: {
          match: cNum("completion-rank-match", baseCompletion.rankWeights.match, 0, 1),
          semantic: cNum("completion-rank-semantic", baseCompletion.rankWeights.semantic, 0, 1),
          history: cNum("completion-rank-history", baseCompletion.rankWeights.history, 0, 1),
          freshness: cNum("completion-rank-freshness", baseCompletion.rankWeights.freshness, 0, 1),
          scope: cNum("completion-rank-scope", baseCompletion.rankWeights.scope, 0, 1),
          prior: cNum("completion-rank-prior", baseCompletion.rankWeights.prior, 0, 1),
        },
        matchWeights: {
          prefix: cNum("completion-match-prefix", baseCompletion.matchWeights.prefix, 0, 1),
          coverage: cNum("completion-match-coverage", baseCompletion.matchWeights.coverage, 0, 1),
          position: cNum("completion-match-position", baseCompletion.matchWeights.position, 0, 1),
        },
        semanticPrefix: cStr("completion-semantic-prefix", baseCompletion.semanticPrefix),
        semanticAutoTrigger: cBool("completion-semantic-auto", baseCompletion.semanticAutoTrigger),
        dictionaryPaths: cStr("completion-dictionary-paths", baseCompletion.dictionaryPaths),
        builtinDictionary: cBoolDefaultTrue("completion-builtin-dictionary", baseCompletion.builtinDictionary),
        dictionaryColDelim: cStr("completion-dictionary-col-delim", baseCompletion.dictionaryColDelim) || "|",
        dictionaryInsertDelim: cStr("completion-dictionary-insert-delim", baseCompletion.dictionaryInsertDelim) || "=>",
        dictionaryCaretSymbol: cStr("completion-dictionary-caret", baseCompletion.dictionaryCaretSymbol) || "$END$",
        blockRefPrefix: cStr("completion-block-ref-prefix", baseCompletion.blockRefPrefix),
        blockRefRender: cBoolDefaultTrue("completion-block-ref-render", baseCompletion.blockRefRender),
        yieldToVariousComplements: cBoolDefaultTrue("completion-yield", baseCompletion.yieldToVariousComplements),
        forceOverride: cBool("completion-force-override", baseCompletion.forceOverride),
        disableOnMobile: cBool("completion-disable-mobile", baseCompletion.disableOnMobile),
      };
    },
    set() {
      /* no-op：设置区是唯一写入点 */
    },
  });
}
