import { App, MarkdownView, Notice, TFile, normalizePath } from 'obsidian'
import { HIGHLIGHT_BLOCKS_VIEW_TYPE, VIEW_CATALOG } from './views/index.tsx'
import { appendDraft } from './views/WritingDeskView/WritingDeskView'
import { AddBlockModal } from './components/AddBlockModal'
import { markSelectionStart } from './multiSelect'
import type HighlightBlocksPlugin from './main'
import { withFileWriteLock } from './core/fileLock'
import { recordDiagnostic } from './services/diagnosticService'
import { promptTextModal } from './utils/promptModal'
import { publishSnapshot, exportCurrentDocFullText } from './cache/snapshotPublisher'
import { stripLegacyDynamicMetadata, type LegacyMetaHit } from './core/legacyMetadataCleaner'
import { openReplyDraftModal } from './components/ReplyDraftModal'
import { swallow } from './utils/swallow'
import { recordUsage, makeKey } from './services/usageLogService'
import { UsageLogModal } from './components/UsageLogModal'

/** 「导出这篇全文」：把当前文档原文写到 高亮块镜像/全文/，供细读。不动缓存、不改正文 */
async function runExportDocFull(p: HighlightBlocksPlugin): Promise<void> {
  const r = await exportCurrentDocFullText(p as any)
  if (!r.ok) {
    new Notice(`导出全文失败：${r.error || '未知原因'}`)
    return
  }
  new Notice(`已导出全文：${r.path}（${r.chars} 字）`)
}

/** 导出离线阅读包（高亮块镜像）。失败只提示，绝不打断其它操作 */
async function runExportSnapshot(p: HighlightBlocksPlugin): Promise<void> {
  const includeDocs = (p as any)?.settings?.snapshotIncludeDocs !== false
  const r = await publishSnapshot(p as any, { includeDocs })
  if (!r.ok) {
    new Notice(`离线包导出失败：${r.error || '未知原因'}`)
    return
  }
  if (r.noData) {
    new Notice('当前没有可用的高亮块数据（插件可能仍在扫描中），已保留上一份快照')
    return
  }
  const size = (r.bytes / 1048576).toFixed(2)
  new Notice(
    r.skipped
      ? `离线包无变化（${r.blockCount} 块 / ${r.docCount} 篇）`
      : `已导出离线包：${r.blockCount} 块 / ${r.docCount} 篇 / ${size}MB / ${r.ms}ms`
  )
}

/**
 * 从 main.tsx 抽取的命令注册逻辑。
 * 原 `HighlightBlocksPlugin.registerCommands()` 仅依赖 `this.addCommand` / `this.app`
 * 以及对其它插件方法的调用，故以 `plugin` 透传即可，无需访问私有字段。
 */

/**
 * 【降级为「分组字典」】仅提供 命令 id → 所属模块 的归类信息。
 *
 * 命令的 **id / name 不再写死在清单里**，而由下方 `reg()` 在注册时自动收集到 `COMMAND_CATALOG`。
 * 好处：本表即使漏登记，也只影响「归到哪个组」，**绝不会让命令从功能导航里消失**。
 * （旧版这里就是完整清单，新增命令忘记同步 → 导航里直接找不到，已废弃该用法。）
 */
/**
 * 命令的「动作分组」——与命令名「动作 · 对象」的第一个词**同源**（2026-12-07 · V1-D 尾巴）。
 *
 * 为什么要有它：V1-D 把所有命令名统一成「动作 · 对象」后，设置页「命令可见性」还在按
 * 旧的模块名分组（组织 / 采集 / 复习 / 检索 / 维护）。结果同一屏里命令叫「整理 · 标签治理」、
 * 分组却叫「组织」，用户按名字找不到；「打开 · 时光档案」还被塞在「检索」组里。
 *
 * 现在分组直接从名字里取：名字怎么写就怎么分组，**再也不会各说各的**。
 * 顺序即设置页里的显示顺序（打开/切换在最前，维护在最后）。
 */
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

/**
 * 命令异常统一收口：绝大多数命令回调是 async，裸抛会变成「未处理的 Promise 拒绝」，
 * 由 diagnosticService 的全局兜底接住后持续弹提示，体感很差。这里统一转成 Notice + 诊断日志。
 */
function reportCommandError(id: string, e: unknown): void {
  const msg = e instanceof Error ? (e.stack || e.message) : String(e)
  try { console.error('[command:' + id + ']', msg) } catch (e) {
    /* noop */
    swallow('registerCommands:silent', e)
  }
  try { recordDiagnostic('error', '[command:' + id + '] 执行失败（已隔离）: ' + msg) } catch (e) {
    /* noop */
    swallow('registerCommands:silent', e)
  }
  try { new Notice('命令执行失败（详情见诊断日志）: ' + id) } catch (e) {
    /* noop */
    swallow('registerCommands:silent', e)
  }
}

/** 包一层：同步异常直接 catch，异步异常挂 .catch，返回值原样透传。 */
function safeCallback(id: string, fn: () => unknown): () => unknown {
  return () => {
    try {
      const r = fn() as unknown
      if (r && typeof (r as Promise<unknown>).then === 'function') {
        return (r as Promise<unknown>).catch((e: unknown) => reportCommandError(id, e))
      }
      return r
    } catch (e) {
      return reportCommandError(id, e)
    }
  }
}

export function registerHighlightBlockCommands(plugin: HighlightBlocksPlugin) {
  // 抽取边界：本函数对插件实例只读其公开/内部方法，用 p 透传避免私有可见性约束。
  const p = plugin as any
  const app: App = plugin.app
  // 命令可见性：隐藏列表中的命令不注册到命令面板（设置页切换，重启后生效）
  const hidden = new Set<string>((p.settings?.hiddenCommands as string[] | undefined) || [])
  // 热重载 / 重复调用时避免目录累积重复项
  COMMAND_CATALOG.length = 0
  const reg = (def: { id: string; name?: string; [k: string]: unknown }) => {
    // ① 先无条件登记进运行时目录（**早于 hidden 判断**）：
    //    设置页「命令可见性」必须看到「全量」命令（含当前被隐藏的），
    //    否则被隐藏的命令将永远无法重新启用。
    COMMAND_CATALOG.push({
      id: def.id,
      name: String(def.name ?? def.id),
      // 分组以命令名的动作前缀为准；名字没有前缀时退回历史字典，仍然不属于任何动作 → 「其它」
      group:
        actionGroupOfName(String(def.name ?? '')) ||
        (() => {
          const legacy = COMMAND_GROUP_DICT.find((c) => c.id === def.id)?.group
          return legacy && (COMMAND_ACTION_GROUPS as readonly string[]).includes(legacy) ? legacy : '其它'
        })(),
      modal: MODAL_COMMAND_IDS.has(def.id),
    })
    if (hidden.has(def.id)) return
    // 统一错误隔离：45 条命令不必逐个写 try/catch，注册处包一层即可
    const wrapped: { id: string; [k: string]: unknown } = { ...def }
    if (typeof def.callback === 'function') {
      const rawCallback = def.callback as () => unknown
      wrapped.callback = safeCallback(def.id, () => {
        // 使用频次（3.0 批 0）：命令执行处统一埋点一次，fire-and-forget 不影响命令本身。
        void recordUsage(p, 'cmd', def.id)
        return rawCallback()
      })
    }
    plugin.addCommand(wrapped as any)
  }

  reg({
    id: 'highlight-blocks-open',
    name: '打开 · 今日工作台',
    callback: () => p.activateView(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'h' }]
  })

  // 主视图快速切换：弹出菜单列出所有「占新标签页」的视图（不含写作台/侧边栏等侧栏视图）。
  // 不预置快捷键，避免与用户现有绑定冲突；可在 Obsidian 快捷键设置里自行指定。
  reg({
    id: 'highlight-blocks-open-view-switcher',
    name: '切换 · 主视图',
    callback: () => p.showViewSwitcher()
  })

  reg({
    id: 'highlight-blocks-add',
    name: '采集 · 新建高亮块',
    callback: () => {
      const activeView = app.workspace.getActiveViewOfType(MarkdownView)
      const editor = activeView?.editor
      if (editor) {
        new AddBlockModal(plugin, editor).open()
      } else {
        new Notice('请先打开一个Markdown 文件')
      }
    },
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'b' }]
  })

  reg({
    id: 'highlight-blocks-refresh',
    name: '维护 · 刷新当前缓存',
    callback: () => p.refreshViews(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'r' }]
  })

  reg({
    id: 'highlight-blocks-rescan-all',
    name: '维护 · 重新扫描全库',
    callback: () => p.rescanAllFiles()
  })

  reg({
    id: 'highlight-blocks-open-writing-desk',
    name: '打开 · 写作台',
    callback: () => p.activateWritingDeskView()
  })

  // 回复草稿：素材篮 → 纯文本草稿 → 复制去论坛。测试桩没有 vault.create，入口内部会自行跳过
  reg({
    id: 'highlight-blocks-open-reply-draft',
    name: '整理 · 回复草稿',
    callback: () => openReplyDraftModal(app, p, Array.isArray(p.blocks) ? p.blocks : [])
  })

  // P4：把 App 导出的 hlb-usage-*.json 放回 高亮块镜像/usage/ 后，可立即合并，不必等重启
  reg({
    id: 'highlight-blocks-merge-app-usage',
    name: '整理 · 合并 App 使用记录',
    callback: () => { void (p as any).mergeAppUsageFromCommand?.() }
  })


  reg({
    id: 'highlight-blocks-check-and-fix-current',
    name: '整理 · 检查并修复当前文档',
    callback: async () => {
      await p.checkAndFixCurrentDocument()
    }
  })

  reg({
    id: 'highlight-blocks-toggle-sidebar',
    name: '切换 · 侧边栏',
    callback: () => p.toggleSidebar(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 's' }]
  })



  reg({
    id: 'memory-eco-open',
    name: '复习 · 记忆生态（FSRS）',
    callback: () => p.activateMemoryEcoView()
  })

  reg({
    id: 'field-manor-open',
    name: '打开 · 大河田野',
    callback: () => p.activateFieldManorView(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'f' }]
  })

  reg({
    id: 'highlight-blocks-focus-search',
    name: '采集 · 聚焦搜索',
    callback: () => {
      const leaf = app.workspace.getLeavesOfType(HIGHLIGHT_BLOCKS_VIEW_TYPE).first()
      if (leaf) {
        app.workspace.revealLeaf(leaf)
      }
    }
  })

  reg({
    id: 'highlight-blocks-open-memoria',
    name: '打开 · 闪念灵感',
    callback: () => p.activateMemoriaView(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'm' }]
  })

  reg({
    id: 'highlight-blocks-open-review',
    name: '复习 · 今日回顾（Flomo）',
    callback: () => p.activateFlomoView()
  })

  reg({
    id: 'highlight-blocks-quick-capture',
    name: '采集 · 快速采集到收件箱',
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'C' }],
    callback: () => p.openQuickCapture('inbox')
  })

  reg({
    id: 'highlight-blocks-quick-note',
    name: '采集 · 快速记闪念',
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'N' }],
    callback: () => p.openQuickCapture('memoria')
  })

  reg({
    id: 'highlight-blocks-open-stream-strata',
    name: '复习 · 溪流与地层',
    callback: () => p.showStreamStrataModal()
  })

  // 阶段 5：原「highlight-blocks-open-time-archive / 📖 打开时光轨迹（日记）」与下方
  // 「highlight-blocks-open-growth-trajectory」最终都指向 GROWTH_TRAJECTORY_VIEW_TYPE 同一视图，
  // 属重复命令（且命名与清单名不一致），已合并为后者；此处仅保留一条。
  reg({
    id: 'highlight-blocks-open-topography',
      name: '打开 · 我的用户画像',
      callback: () => p.showTopographyModal()
    })

    reg({
      id: 'highlight-blocks-open-mine',
      name: '复习 · 矿脉（值得摘的段落）',
      callback: () => p.activateMineView()
    })

  reg({
    id: 'highlight-blocks-open-friend',
    name: '打开 · 笔记管家',
    callback: () => p.activateFriendView?.()
  })

  reg({
    id: 'highlight-blocks-open-recycle-bin',
    name: '打开 · 回收站',
    callback: () => (p as any).activateRecycleBinView?.()
  })


  reg({
    id: 'highlight-blocks-toggle-lighthouse',
    name: '切换 · 灯塔侧栏',
    callback: () => p.toggleLighthouseSidebar?.()
  })


  reg({
    id: 'highlight-blocks-open-starmap',
    name: '复习 · 星图',
    callback: () => p.activateStarMapView(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'k' }]
  })

  reg({
    id: 'highlight-blocks-open-growth-trajectory',
    name: '打开 · 时光档案',
    callback: () => p.activateGrowthTrajectoryView()
  })

  reg({
    id: 'highlight-blocks-open-browse',
    name: '打开 · 浏览视图',
    callback: () => p.activateBrowseView()
  })

  reg({
    id: 'highlight-blocks-open-inbox',
    name: '采集 · 收件箱',
    callback: () => p.showInboxModal()
  })

  reg({
    id: 'highlight-blocks-open-frontline',
    name: '复习 · 今日战线',
    callback: () => p.showFrontlineModal()
  })

  reg({
    id: 'highlight-blocks-collect-inbox',
    name: '整理 · 未分配归入收件箱',
    callback: () => void p.collectInboxBlocks()
  })

  reg({
    id: 'highlight-blocks-open-reference',
    name: '打开 · 引用管理',
    callback: () => p.activateReferenceManagerView()
  })

  reg({
    id: 'highlight-blocks-open-health-center',
    name: '打开 · 小镇居民',
    callback: () => p.activateHealthCenterView(),
    hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'g' }]
  })

  reg({
    id: 'highlight-blocks-open-stats',
    name: '打开 · 统计报告',
    callback: () => p.activateStatsView()
  })

  reg({
    id: 'highlight-blocks-export',
    name: '导出 · 高亮块',
    callback: () => p.showExportModal()
  })

  reg({
    id: 'highlight-blocks-export-snapshot',
    name: '导出 · 离线阅读包',
    callback: () => void runExportSnapshot(p)
  })

  reg({
    id: 'highlight-blocks-export-doc-full',
    name: '导出 · 当前全文',
    callback: () => void runExportDocFull(p)
  })

  reg({
    id: 'highlight-blocks-data-maintenance',
    name: '整理 · 数据维护',
    callback: () => p.showDataMaintenancePanel()
  })

  reg({
    id: 'highlight-blocks-tag-management',
    name: '整理 · 标签治理',
    callback: () => p.showTagManagementPanel()
  })

  reg({
    id: 'highlight-blocks-cleanup-ghosts',
    name: '维护 · 清理幽灵块',
    callback: async () => {
      const n = await p.pruneGhostBlocks()
      new Notice(n > 0 ? `已清理 ${n} 个幽灵块` : '未发现幽灵块，缓存健康')
    }
  })

  reg({
    id: 'highlight-blocks-clean-metadata',
    name: '维护 · 清理旧动态元数据',
    callback: async () => {
      // M13 修复：原实现直接全库整篇覆盖（无二次确认），且正则只认 `> [key:: value]`——
      // 那是插件**从未写过**的形式（历史写入的是普通行 `[copied:: 3]`），
      // 于是真实残留一条都清不掉，反而会删掉用户手写的 Dataview 行内字段。
      // 现在：先扫描 → 展示将被删的行并二次确认 → 再逐文件精确删除。
      const files = app.vault.getMarkdownFiles()
      // 2026-12-06 · P6-g（02-3）：带上 original 作为基线，写回前重读比对
  const targets: { file: TFile; hits: LegacyMetaHit[]; cleaned: string; original: string }[] = []
      let totalHits = 0
      for (const file of files) {
        if (!(file instanceof TFile)) continue
        let content: string
        try {
          content = await app.vault.read(file)
        } catch {
          continue
        }
        const { cleaned, hits } = stripLegacyDynamicMetadata(content)
        if (hits.length === 0) continue
        // 清理后整篇为空 → 不写（绝不能把用户的笔记清成空文件）
        if (cleaned.trim() === '') continue
        targets.push({ file, hits, cleaned, original: content })
        totalHits += hits.length
      }
      if (targets.length === 0) {
        new Notice('未发现旧版动态元数据，无需清理')
        return
      }
      const preview = targets
        .slice(0, 8)
        .map(t => `${t.file.path}：${t.hits[0].line.trim()}`)
        .join('\n')
      const ok = window.confirm(
        `将清理 ${targets.length} 个文件中的 ${totalHits} 行旧版动态元数据。\n\n` +
          '只删除形如 [copied:: 3] 的整行（插件旧版写入的机器值），' +
          '不会动你手写的其它行，也不会碰引用块里的 [xxx:: ...]。\n\n' +
          `将被删除的行（最多列 8 条）：\n${preview}\n\n确认继续？`
      )
      if (!ok) {
        new Notice('已取消清理')
        return
      }
      let cleaned = 0
      let skipped = 0
      for (const t of targets) {
        try {
          await withFileWriteLock(t.file.path, async () => {
            // 确认框期间用户可能正在编辑：基线变了就不写，避免覆盖新输入
            const now = await app.vault.read(t.file)
            if (now !== t.original) {
              skipped++
              return
            }
            await app.vault.modify(t.file, t.cleaned)
            cleaned++
          })
        } catch (e) {
          /* 单个文件失败不影响其余 */
          swallow('registerCommands:silent', e)
        }
      }
      new Notice(
        `已清理 ${cleaned} 个文件中的旧动态元数据（共 ${totalHits} 行）` +
        (skipped ? ` · ${skipped} 个文件在确认期间被修改，已跳过` : '')
      )
    }
  })

  reg({
    id: 'highlight-blocks-diagnostics',
    name: '维护 · 诊断与错误日志',
    callback: () => p.showDiagnosticModal()
  })

  reg({
    id: 'highlight-blocks-selfcheck',
    name: '维护 · 全面自检',
    callback: () => p.showSelfCheckModal()
  })

  reg({
    id: 'highlight-blocks-format-audit',
    name: '维护 · 格式体检（只读）',
    callback: async () => {
      const { auditAllFormatIssues, summarizeFormatAudit } = await import('./services/formatAudit')
      const results = await auditAllFormatIssues(app)
      new Notice(summarizeFormatAudit(results), 12000)
    }
  })

  reg({
    id: 'highlight-blocks-fix-anchor-spacing',
    name: '维护 · 补锚点后的空行',
    callback: async () => {
      const { fixAnchorSpacing } = await import('./services/formatAudit')
      let filesFixed = 0
      let total = 0
      for (const file of app.vault.getMarkdownFiles()) {
        let before = ''
        try { before = await app.vault.read(file) } catch { continue }
        if (!before.includes('^hl-')) continue
        if (fixAnchorSpacing(before).fixed === 0) continue
        await withFileWriteLock(file.path, async () => {
          await app.vault.process(file, (data: string) => {
            const res = fixAnchorSpacing(data)
            return res.fixed > 0 ? res.content : data
          })
        })
        filesFixed++
        total++
      }
      new Notice(total > 0
        ? `已在 ${filesFixed} 篇文档补了 ${total} 处锚点后空行`
        : '未发现「锚点后紧跟内容」的文档')
    }
  })

  reg({
    id: 'highlight-blocks-clean-dirty',
    name: '维护 · 修复脏数据',
    callback: async () => {
      const n = await p.cleanDirtyBlocks()
      new Notice(n > 0 ? `已修复 ${n} 个脏数据块` : '未发现需要修复的脏数据')
    }
  })

  reg({
    id: 'highlight-blocks-fix-defective',
    name: '维护 · 补缺陷块锚点',
    callback: async () => {
      try {
        const { fixDefectiveCallouts } = await import('./core/storage')
        const res = await fixDefectiveCallouts(p.app)
        new Notice(res.fixed > 0 ? `已修复 ${res.fixed} 个缺陷高亮块${res.errors.length ? `（${res.errors.length} 处失败）` : ''}` : '未发现缺陷高亮块')
      } catch (e) {
        new Notice('修复缺陷高亮块失败：' + String((e as any)?.message || e))
      }
    }
  })

  reg({
    id: 'highlight-blocks-pos-diag',
    name: '维护 · 定位诊断统计',
    callback: () => p.showPosDiagStats()
  })

  reg({
    id: 'highlight-blocks-migrate-tags',
    name: '整理 · 迁移旧标签到文档',
    callback: async () => {
      await p.migrateLegacyTagsToDocuments()
    }
  })

  // 在当前活动文档的写作草稿区追加一条想法（自动带时间戳）
  reg({
    id: 'highlight-blocks-insert-draft-idea',
    name: '采集 · 追加写作草稿',
    callback: async () => {
      const file = app.workspace.getActiveFile()
      if (!(file instanceof TFile)) { new Notice('请先打开一个 Markdown 文档'); return }
      // window.prompt 在 Obsidian(Electron) 下被禁用（返回 null），必须走模态输入
      const text = await promptTextModal(app, {
        title: '追加写作草稿想法',
        hint: '将自动带时间戳追加到当前文档的「写作构想与草稿」区。',
        placeholder: '写一条想法…',
        okLabel: '追加',
      })
      if (text === null || !text.trim()) { new Notice('已取消'); return }
      await appendDraft(app, file, text.trim())
      new Notice('已追加到写作草稿区')
    }
  })

  // 跨段落「标记起点 → 完成选择」创建高亮块（移动端跨段精准选择）
  // 智能切换：无起点时标记起点；已有起点时视为「完成选择」
  reg({
    id: 'highlight-blocks-mark-start',
    name: '采集 · 多段选择（标记 / 完成）',
    callback: () => { markSelectionStart(p) },
    // V1-D 合并：原「完成多段选择并创建」(Mod+Shift+Enter) 已并入本命令（markSelectionStart 本来
    // 就有「已有起点 → 走完成流程」的智能切换）。把它的快捷键挂过来，老肌肉记忆不用重学。
    hotkeys: [
      { modifiers: ['Mod', 'Shift'], key: 'm' },
      { modifiers: ['Mod', 'Shift'], key: 'Enter' }
    ]
  })

  // 使用频次（3.0 批 0）：按跨插件约定不新增设置分区，命令打开 Modal。
  reg({
    id: 'highlight-blocks-show-usage',
    name: '维护 · 使用频次',
    callback: () => {
      const allKeys = [
        ...VIEW_CATALOG.map((v) => makeKey('view', v)),
        ...COMMAND_CATALOG.map((c) => makeKey('cmd', c.id)),
      ]
      new UsageLogModal(app, p, allKeys).open()
    },
  })
}
