/**
 * 03 超级大纲 · 设计系统地图（唯一真相源）
 * ================================================
 *
 * 为什么要这个文件
 * ----------------
 * 2026-12-08 实测：`styles.css` 定义 73 个 `--ds-*` 令牌，其中 32 个（44%）
 * 全文零引用；923 个类里 104 个全仓 TS 零引用。
 * 「造出来了，但没有地方调用」和「用到了，但名字不属于通用层」是同一个病的两面：
 * **没有一张公开的地图**。这个文件就是那张地图。
 *
 * 四层令牌（2026-12-08 批 1 接线后重划）
 * --------------------------------------
 *   BASE      基础层：值是字面量或 Obsidian 原生变量。**只做值仓库，组件不直接引用。**
 *   SEMANTIC  语义层：组件应当引用这一层。名字跨插件统一，值各归本插件。
 *   CONTRACT  契约层：跨插件约定必须存在（21.15），**允许本插件零引用**——零引用不等于死。
 *   SPARE     备用档：当前零引用，要么近期用上，要么删。挂着不动就是负债。
 *
 * 三条硬规矩（配套 ds-guard.cjs 机器校验）
 * ----------------------------------------
 *   1. 组件只许在 COMPONENTS 登记的类名里选；新类名先登记再写。
 *   2. 组件引用令牌只许用 SEMANTIC / CONTRACT；用 BASE 等于绕过语义。
 *   3. 变体一律 `--` 后缀 + `data-*` 选择器，禁止 `is-xxx` 自造状态类。
 */

/** 基础层 · 值仓库（组件不该直接引用这些） */
export const TOKENS_BASE = [
  // 数字档字号 11/12/14/16/20/24
  "--ds-fs-1", "--ds-fs-2", "--ds-fs-3", "--ds-fs-4", "--ds-fs-5", "--ds-fs-6",
  // 数字档间距 4/8/12/16/20/24
  "--ds-sp-1", "--ds-sp-2", "--ds-sp-3", "--ds-sp-4", "--ds-sp-5", "--ds-sp-6",
  // 数字档圆角 4/6/8/12
  "--ds-r-1", "--ds-r-2", "--ds-r-3", "--ds-r-chip",
  // 基础色（03 的蓝灰主色 + 检测红绿）
  "--ds-c-accent", "--ds-c-accent-deep", "--ds-c-accent-tint", "--ds-c-danger", "--ds-c-ok",
  "--ds-c-ink", "--ds-c-ink-2", "--ds-c-ink-3", "--ds-c-page", "--ds-c-paper",
  "--ds-c-raise", "--ds-c-sunken", "--ds-c-surface",
  // 线 / 列表几何
  "--ds-c-line", "--ds-c-line-soft",
  "--ds-line-1", "--ds-line-soft", "--ds-list-line-inset",
  "--ds-list-row-h", "--ds-list-row-h-touch", "--ds-list-gap", "--ds-list-hover",
  // 行高 / 图标 / 阴影 / 动效
  "--ds-lh-title", "--ds-lh-body",
  "--ds-ico-1", "--ds-ico-2", "--ds-ico-3", "--ds-ico-4",
  "--ds-shadow-1", "--ds-shadow-2", "--ds-shadow-3",
  "--ds-dur-1", "--ds-dur-2", "--ds-ease",
  // 命中区与安全区 / 字体族
  "--ds-hit", "--ds-safe-bottom", "--ds-ff-strong", "--ds-ff-body", "--ds-ff-display",
] as const;

/**
 * 语义层 · 组件应引用这一层
 *
 * 2026-12-08 批 1 接线：284 处组件引用从数字档改到语义档，值完全等价
 * （语义档 = `var(数字档)`，最终解析值不变，视觉零变化）。
 * 此前这一层 17 个里 8 个零引用——契约建了但没接线，等于没有。
 */
export const TOKENS_SEMANTIC = [
  // 字号六档，全部有语义名（--ds-fs-display 为本批补上，此前 fs-6 没有名字）
  "--ds-fs-meta", "--ds-fs-small", "--ds-fs-body", "--ds-fs-title", "--ds-fs-h1", "--ds-fs-display",
  // 间距四档（三插件同值 4/8/12/16，是唯一可放心硬编码依赖的部分）
  "--ds-sp-xs", "--ds-sp-sm", "--ds-sp-md",
  // 颜色
  "--ds-color-accent", "--ds-color-accent-deep", "--ds-color-danger",
] as const;

/**
 * 契约层 · 跨插件约定必须存在，允许本插件零引用
 *
 * 依据 21.15：语义名共享、数字档不共享。共享组件里出现 `--ds-fs-N` / `--ds-sp-N` /
 * `--ds-r-N` 就是 bug。所以这些名字必须留在 :root 里，哪怕 03 自己暂时用不到——
 * 它们是为「01/02/03 共用同一个组件」准备的插口。
 */
export const TOKENS_CONTRACT = [
  "--ds-color-info", "--ds-color-success", "--ds-color-warning",
  "--ds-r-card", "--ds-r-control", "--ds-r-pill",
] as const;

/**
 * 备用档 · 当前零引用，要么用上要么删
 *
 * 这批不是契约（契约在 CONTRACT），是真的挂着没人用。
 * 每个都要能回答「什么时候会用」，答不上来就删——空转的抽象是负债不是资产。
 *
 * 2026-12-09 批34 实测更正：原列三条全是错的。
 *   --ds-sp-lg 在 styles.css 里**从未定义**（文档里写着的幽灵令牌），删；
 *   --ds-sp-5 / --ds-sp-6 被 `.hd-empty` 的内距真实使用（24×20），是活令牌，不属备用档。
 * 结论：本档清空。
 */
export const TOKENS_SPARE = [] as const;

/**
 * 通用件（31 个）· 全部 `so-*`
 *
 * 2026-12-08 批 1 从 `lh-*` / `ml-*` 正名而来。正名依据是**实际复用**：
 * 这些类被链接健康度与无意义链接两个视图同时使用，本就不是私有件。
 * 槽位用 `__`，变体用 `--`。每个类在 CSS 里必须有且只有一处定义（guard 校验）。
 */
export const COMPONENTS = {
  /** 视图根与骨架 */
  root: "so-root",
  headcard: "so-headcard",
  body: "so-body",
  footer: "so-footer",
  footerHint: "so-footer__hint",

  /** 分组（一类问题一组，组头即色块） */
  group: "so-group",
  groupHead: "so-group__head",
  groupTitle: "so-group__title",
  groupHint: "so-group__hint",
  groupCount: "so-group__count",
  groupBody: "so-group__body",
  groupBulk: "so-group__bulk",

  /** 条目卡（批33：.so-card 已并入 hd-card，内容卡只此一件） */
  card: "hd-card",

  /** 原子件 */
  hint: "so-hint",
  more: "so-more",

  /** 位置定位（文件 › 标题 › 行） */
  loc: "so-loc",
  locLine: "so-loc__line",
  locName: "so-loc__name",

  /** 新旧值对照 */
  old: "so-old",
  new: "so-new",

  /** 通用按钮族（批 19 登记：此前只在 CSS 里存在，地图上看不到） */
  button: "hd-btn",
  iconButton: "hd-hbtn",
  /** 组头容器图标（批21）：容器有容器形，叶子有叶形 */
  groupIcon: "hd-group-ico",
  /** 分段控件（批23）：二选一/三选一的模式切换，等分 + 选中实底 */
  segmented: "hd-seg",
  /** 下拉控件（批23）：原生 select 只留文字，箭头由容器画 */
  select: "hd-select",
  /** 通用件基类（批次18 登记）：kit.ts 一直在造，地图上却查不到这几个名字 */
  pill: "hd-pill",
  badge: "hd-badge",
  empty: "hd-empty",
  cardBase: "hd-card",

  /** 通用行族（行标题三档截断 + 副标题） */
  rowBase: "hd-row",
  rowTitle: "hd-row-title",
  rowSub: "hd-row-sub",
  rowTitleClamp: "hd-row-title--clamp",

  /** 无意义链接的预览区 */
  preview: "so-preview",
  previewRow: "so-preview__row",
  previewBefore: "so-preview__before",
  previewAfter: "so-preview__after",
  previewNote: "so-preview__note",
  previewMore: "so-preview__more",
  undo: "so-undo",
} as const;

/**
 * 变体（首批为空）
 *
 * 批 1 删掉了 `so-tag--reason`（原 `lh-reason-tag`）：两个视图都没用它。
 * 变体必须**真有第二形态**才立，不许先造着备着——那正是「造了没人调」的起点。
 */
export const VARIANTS = {
  /** 按钮尺寸：`--` 类为遗留写法，新视图改 data-size；`--lg` 于批34 删除（全仓 0 引用） */
  "hd-btn--sm": "data-size=sm",
  /** 按钮色调：solid / soft / danger / ghost */
  "hd-btn--primary": "data-variant=primary",
  "hd-btn--secondary": "data-variant=secondary",
  "hd-btn--danger": "data-variant=danger",
  "hd-btn--ghost": "data-variant=ghost",
} as const;

/**
 * 视图私有前缀白名单
 *
 * 只有登记在这里的前缀才允许出现在视图文件里，且**不许跨视图借用**。
 * 借用一发生，就说明该件应该上提成 `so-*`。
 */
export const VIEW_PRIVATE_PREFIXES = [
  "lh-", // 链接健康度：状态筛选、单元格、检查流程等专属件
  "ml-", // 无意义链接：仅剩 3 个（其余已上提）
  "ftoc-", // 悬浮目录
  "wc-", // 字数统计
  "hd-", // 大纲看板 / 模态
  "hdd-", // 大纲看板内部
] as const;

/**
 * 类名备案 · 孤儿类里「不能删」的那批（批 17–18）
 *
 * 闸门 W2 只报「CSS 有定义、TS 零引用」，但零引用不等于死代码。批 17 把 76 个
 * 孤儿一刀分成三档删了 40 个，剩下 38 个每一个都能说清为什么留着——把它们登记
 * 在这里，W2 才算真正归零；没登记又零引用的，仍是负债。四条处置规矩：
 *   reserved  设计系统预留件：等视图接线时直接用，不许改样式再另造一个
 *   mixed     与活类混写：规则本体被活类共用，只能按规则拆，不能按类删
 *   doc       仅文档/JSON 提及：文档侧同步后删除，删前先改文档
 *   ancestor  祖先残件：主体类死、后代类活，规则不可达但不能盲删
 */
export const CLASSES_SPARE = [
  // reserved 系统预留 6：批20 起 `hd-btn` / `--sm` / `--secondary` / `--danger` / `--ghost`
  // 已被重复检测卡片动作行接线；批22 `--primary` 也被头部批量行用上（一键合并勾选），从备案退出。
  // 批34：`--lg` 已删（0 引用即删，不再挂"预留"）。`hd-row-title` 三件是行标题截断三档。
  "hd-row-title", "hd-row-title--clamp", "hd-row-sub",
  // mixed 与活类混写 16：主体类作为活类的兄弟成员或祖先被写在同一条选择器里
  "hd-task-board-tab",
  "hd-task-btn-danger", "hd-task-btn-done", "hd-task-btn-ignore", "hd-task-btn-merge",
  "hd-author-sort", "hd-book-row", "hd-bke-file", "hd-bke-words", "hd-total-n",
  "hdd-hc-row", "hdd-hc-row-meta", "hdd-hc-row-title", "hdd-hc-queue-head",
  "wc-unit-pill",
  // doc 仅文档 / JSON 提及 8：03 的 README 与视图清单里还写着的类名
  "hd-author-co", "hdd-batch-btn", "hdd-browser-actionsrow", "hdd-browser-header", "hdd-browser-title",
  "hdd-group-actions", "hdd-label-tag", "hdd-toolbar",
  // ancestor 祖先残件 2：主体类从未上 DOM，规则只为后代服务
  "hd-task-footer", "wc-total-lead",
] as const;

/** 汇总，供 guard 与文档脚本读取 */
export const CATALOG = {
  base: TOKENS_BASE,
  semantic: TOKENS_SEMANTIC,
  contract: TOKENS_CONTRACT,
  spare: TOKENS_SPARE,
  classesSpare: CLASSES_SPARE,
  components: Object.values(COMPONENTS),
  variants: Object.values(VARIANTS),
  privatePrefixes: VIEW_PRIVATE_PREFIXES,
} as const;
