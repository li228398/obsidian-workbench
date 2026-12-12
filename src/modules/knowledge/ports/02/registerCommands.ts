// 02 宿主层 shim：原 registerCommands.ts 是「命令注册」宿主层（main.tsx 调
// registerHighlightBlockCommands），且 import './main'（FORBIDDEN）+ multiSelect +
// formatAudit + AddBlockModal + WritingDeskView 等大量写面服务。
// 视图侧（FunctionHubModal 功能中心）只吃纯数据「命令目录元数据」，故手写 shim 只保留
// 纯数据导出，去掉全部宿主层 import 与 registerHighlightBlockCommands 函数。
// 口径同 settings.ts shim：零 import、只 export const/function/type。

/** 顺序即设置页里的显示顺序（打开/切换在最前，维护在最后）。 */
export const COMMAND_ACTION_GROUPS = ['打开', '切换', '采集', '整理', '复习', '导出', '维护'] as const
export type CommandActionGroup = (typeof COMMAND_ACTION_GROUPS)[number]

/** 从「动作 · 对象」里取动作；取不到返回 ''（旧名 / 无分隔符） */
export function actionGroupOfName(name: string): string {
  const cut = name.indexOf(' · ')
  if (cut <= 0) return ''
  const head = name.slice(0, cut).trim()
  return (COMMAND_ACTION_GROUPS as readonly string[]).includes(head) ? head : ''
}

/** 命令分组字典：**每一条都必须在下方真正注册**（测试 commandCatalog.test.ts 会对账） */
export const COMMAND_GROUP_DICT: { id: string; group: string }[] = [
  { id: 'highlight-blocks-open', group: '组织' },
  { id: 'highlight-blocks-open-view-switcher', group: '组织' },
  { id: 'highlight-blocks-add', group: '采集' },
  { id: 'highlight-blocks-mark-start', group: '采集' },
  { id: 'highlight-blocks-refresh', group: '组织' },
  { id: 'highlight-blocks-rescan-all', group: '组织' },
  { id: 'highlight-blocks-open-writing-desk', group: '组织' },
  { id: 'highlight-blocks-check-and-fix-current', group: '组织' },
  { id: 'highlight-blocks-toggle-sidebar', group: '检索' },
  { id: 'memory-eco-open', group: '复习' },
  { id: 'field-manor-open', group: '复习' },
  { id: 'highlight-blocks-focus-search', group: '检索' },
  { id: 'highlight-blocks-open-memoria', group: '采集' },
  { id: 'highlight-blocks-open-review', group: '检索' },
  { id: 'highlight-blocks-quick-capture', group: '采集' },
  { id: 'highlight-blocks-quick-note', group: '采集' },
  { id: 'highlight-blocks-open-stream-strata', group: '检索' },
  { id: 'highlight-blocks-open-topography', group: '检索' },
  { id: 'highlight-blocks-open-mine', group: '检索' },
  { id: 'highlight-blocks-open-friend', group: '组织' },
  { id: 'highlight-blocks-open-recycle-bin', group: '组织' },
  { id: 'highlight-blocks-toggle-lighthouse', group: '检索' },
  { id: 'highlight-blocks-open-starmap', group: '复习' },
  { id: 'highlight-blocks-open-growth-trajectory', group: '检索' },
  { id: 'highlight-blocks-open-browse', group: '检索' },
  { id: 'highlight-blocks-open-inbox', group: '组织' },
  { id: 'highlight-blocks-open-frontline', group: '复习' },
  { id: 'highlight-blocks-collect-inbox', group: '组织' },
  { id: 'highlight-blocks-open-reference', group: '检索' },
  { id: 'highlight-blocks-open-health-center', group: '复习' },
  { id: 'highlight-blocks-open-stats', group: '检索' },
  { id: 'highlight-blocks-export', group: '维护' },
  { id: 'highlight-blocks-export-snapshot', group: '维护' },
  { id: 'highlight-blocks-export-doc-full', group: '维护' },
  { id: 'highlight-blocks-data-maintenance', group: '维护' },
  { id: 'highlight-blocks-tag-management', group: '组织' },
  { id: 'highlight-blocks-cleanup-ghosts', group: '维护' },
  { id: 'highlight-blocks-clean-metadata', group: '维护' },
  { id: 'highlight-blocks-diagnostics', group: '维护' },
  { id: 'highlight-blocks-selfcheck', group: '维护' },
  { id: 'highlight-blocks-format-audit', group: '维护' },
  { id: 'highlight-blocks-fix-anchor-spacing', group: '维护' },
  { id: 'highlight-blocks-clean-dirty', group: '维护' },
  { id: 'highlight-blocks-fix-defective', group: '维护' },
  { id: 'highlight-blocks-pos-diag', group: '维护' },
  { id: 'highlight-blocks-migrate-tags', group: '组织' },
  { id: 'highlight-blocks-insert-draft-idea', group: '采集' },
  { id: 'highlight-blocks-open-reply-draft', group: '组织' },
  { id: 'highlight-blocks-merge-app-usage', group: '组织' },
  { id: 'highlight-blocks-show-usage', group: '组织' },
]

/**
 * 运行时命令目录：由下方 reg() 在注册时自动填充 —— **取代手写清单，永不过时**。
 * 设置页「命令可见性」与「功能自测台」共用同一份：以后新增命令自动出现、删除命令自动消失。
 */
export const COMMAND_CATALOG: { id: string; name: string; group: string; modal?: boolean }[] = []

/**
 * 模态命令集合：非采集类的「打开浮层 / 窗口」命令标为 modal，
 * 供功能导航单独成「模态窗口」分区（排除创建 / 编辑高亮块等采集类模态）。
 * 与 COMMAND_GROUP_DICT 一样是「字典式」元数据：漏登记只影响归类、不会让命令从导航里消失。
 */
export const MODAL_COMMAND_IDS = new Set<string>([
  'highlight-blocks-open-inbox',           // 📥 收件箱
  'highlight-blocks-open-stream-strata',   // 🌊 溪流与地层
  'highlight-blocks-open-topography',      // 🧬 我的用户画像
  // 注意：矿脉是左栏视图，不进这个模态集合
  'highlight-blocks-open-frontline',       // 🛡️ 今日战线
  'highlight-blocks-export',               // 导出
  'highlight-blocks-data-maintenance',     // 数据维护面板
  'highlight-blocks-tag-management',       // 标签治理面板
  'highlight-blocks-diagnostics',          // 查看诊断
  'highlight-blocks-selfcheck',            // 全面自检
  'highlight-blocks-pos-diag',             // 定位诊断统计
])
