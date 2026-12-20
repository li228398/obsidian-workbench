import { formatPerfReport } from '../utils/perf'
import { inRange, rangeLabel, type DateRange } from './date-range'
import {
  installLogCapture,
  pushLogContext,
  recordLog,
  uninstallLogCapture,
} from '../../../../../core/log/capture'
import {
  flushRuntimeLog,
  getRuntimeLog,
  logError as coreLogError,
  type LogEntry,
} from '../../../../../core/log/runtime-log'

// 全局错误捕获 + 诊断报告。
//
// 合一前这里是「采集 + 半数存储」：console 包装、window.onerror、unhandledrejection 的采集面
// 是全仓最全的一套（外部签名过滤、Notice 去重、最近上下文），但存储是内存环形 200 + 独立
// `diagnostic-log.json`，与 01 / 03 各写各的。
//
// 现在采集面照旧（本文件是它的家），**存储统一交给 `core/log/runtime-log.ts`**：
//   - 所有采集结果写进唯一 store，与 01 的 logError、03 的 logError 落到同一份日志；
//   - 本文件只剩两件自己的事：`pushLogContext`（最近上下文环形，采集时的佐料）
//     和 `buildDiagnosticReport`（带扫描健康快照 / 性能计时 / DOM 健康的结构化报告）。
//
// 设计要点（沿原件结论，勿回退）：
// - 仅收集带已知插件前缀的 console.error/warn，不污染其他插件与 Obsidian 自身日志。
// - window error / unhandledrejection 捕获所有未捕获异常，但按已知外部签名（如 Dataview
//   索引被锁文件）与「明确属于其他插件」过滤，避免误报刷屏。
// - 生产构建是单一 main.js 压缩包，堆栈【不含】插件 id，故【不要求】错误必须带本插件前缀，
//   否则会把本插件自身的未捕获异常静默丢弃（黑屏 + 日志空白）。
// - 卸载时还原 console 包装与监听，避免副作用。

export interface DiagnosticEntry {
  t: number
  level: 'error' | 'warn' | 'info'
  context: string
  message: string
}

export interface ScanHealthSnapshot {
  ts: number
  totalBlocks: number
  activeFile: string
  domCallouts: number
  missingBlockIds: number
  mismatchedBlockIds: number
  cacheFiles: number
  note: string
}

export interface DiagnosticsHost {
  /** 已废弃：日志统一在 core store 里；保留字段只为兼容既有 host 对象构造。 */
  errorLog?: DiagnosticEntry[]
  manifest: { id?: string; version?: string }
  blocks?: any[]
  scanHealth: ScanHealthSnapshot[]
  app?: any
}

export { pushLogContext as pushDiagnosticContext }

/** 不经过 console 直接写入（有些路径必须留痕，但不想污染控制台）。 */
export function recordDiagnostic(level: 'error' | 'warn' | 'info', message: string): void {
  recordLog(level, message, 'recordDiagnostic')
}

/**
 * 历史回填：已废弃。统一 store 在 `initRuntimeLog` 时整份读盘并合并，
 * 不再需要把磁盘历史塞回某个模块的环形数组。保留空实现以免旧装配代码报错。
 */
export function hydrateDiagnosticLog(_host: DiagnosticsHost, _history: DiagnosticEntry[]): void {
  /* 由 core store 自持，无需回填 */
}

/** 记录扫描健康快照：DOM高亮块/缺失blockId/错位blockId/缓存文件数 */
export function pushScanHealth(host: DiagnosticsHost, snap: Omit<ScanHealthSnapshot, 'ts'>): void {
  if (!host.scanHealth) host.scanHealth = []
  host.scanHealth.push({ ...snap, ts: Date.now() })
  if (host.scanHealth.length > 50) host.scanHealth.shift()
}

function getObsidianVersion(): string {
  try {
    const v = (window as any).electron?.remote?.app?.getVersion?.()
    if (v) return v
  } catch (e) {
    recordDiagnostic('info', '取 Obsidian 版本失败，回落 unknown：' + (e instanceof Error ? e.message : String(e)))
  }
  return 'unknown'
}

/** 安装采集器（幂等）。`pluginId` 用于区分「其他插件」的错误。 */
export function installDiagnostics(host: DiagnosticsHost): void {
  installLogCapture(host.manifest?.id || 'obsidian-workbench')
}

export function uninstallDiagnostics(): void {
  uninstallLogCapture()
  // 卸载前把防抖窗口里尚未落盘的错误刷出去
  void flushRuntimeLog()
}

/** 统一 store 的条目 → 本报告的条目形状 */
function toDiagnosticEntries(entries: LogEntry[]): DiagnosticEntry[] {
  return entries.map((e) => ({
    t: e.ts,
    level: e.level,
    context: e.context || 'log',
    message: `${e.message}${e.detail ? `\n${e.detail}` : ''}`,
  }))
}

export function buildDiagnosticReport(host: DiagnosticsHost, range?: DateRange): string {
  const lines: string[] = []
  const storeEntries = getRuntimeLog()?.getAll()
  const allEntries: DiagnosticEntry[] = storeEntries
    ? toDiagnosticEntries(storeEntries)
    : (host.errorLog ?? [])
  const scopedErrors = range ? allEntries.filter((e) => inRange(e.t, range)) : allEntries
  lines.push('=== 工作台 诊断报告 ===')
  lines.push('插件版本: ' + (host.manifest?.version || 'unknown'))
  lines.push('Obsidian 版本: ' + getObsidianVersion())
  lines.push('已缓存块数: ' + (host.blocks ? host.blocks.length : 'unknown'))
  lines.push('收集日志数: ' + scopedErrors.length + '（含跨重启历史，磁盘保留最近 300 条）')
  if (range) lines.push('日期筛选: ' + rangeLabel(range))
  lines.push('扫描健康快照数: ' + ((host.scanHealth && host.scanHealth.length) || 0))
  lines.push('生成时间: ' + new Date().toLocaleString())

  // ── 扫描健康快照（最近 10 条，新→旧）──
  const shSnap = host.scanHealth || []
  if (shSnap.length > 0) {
    lines.push('')
    lines.push('--- 最近扫描健康快照（新→旧，最多10条）---')
    const recentSh = shSnap.slice(-10).reverse()
    for (const s of recentSh) {
      lines.push(`[${new Date(s.ts).toLocaleString()}] 文件: ${s.activeFile || '(无)'}`)
      lines.push(`  DOM高亮块: ${s.domCallouts}  缺失blockId: ${s.missingBlockIds}  错位blockId: ${s.mismatchedBlockIds}`)
      lines.push(`  缓存块总数: ${s.totalBlocks}  缓存文件数: ${s.cacheFiles}`)
      if (s.note) lines.push(`  备注: ${s.note}`)
      lines.push('')
    }
  } else {
    lines.push('（暂无扫描健康快照 — 请运行「检查并修复当前文档高亮块」触发）')
  }

  // ── DOM渲染健康（当前活动文档）──
  try {
    if (host.app) {
      const af = host.app.workspace?.getActiveFile?.()
      if (af) {
        lines.push('')
        lines.push('--- 当前活动文档 DOM 渲染健康 ---')
        lines.push('文件: ' + (af.path || af.name || 'unknown'))
        // activeLeaf 已废弃，优先 getMostRecentLeaf
        const ws: any = host.app.workspace
        const el = (ws.getMostRecentLeaf?.() ?? ws.activeLeaf)?.view?.containerEl
        if (el) {
          // callout 类型实际是 `highlight-<主题>`，精确匹配 "highlight" 永远为 0，必须前缀匹配
          const domCallouts = el.querySelectorAll?.('.callout[data-callout^="highlight"]') || []
          lines.push('DOM 中 class="callout highlight-block" 元素数: ' + domCallouts.length)
          let missing = 0
          let mismatched = 0
          domCallouts.forEach((elDom: any) => {
            const bid = elDom.dataset?.blockId
            if (!bid) missing++
            else {
              const txt = elDom.querySelector?.('.callout-content')?.textContent || ''
              const m = txt.match(/\^hl-([a-z0-9\-]+)/)
              if (m && m[1] !== bid) mismatched++
            }
          })
          lines.push('缺少 data-block-id: ' + missing)
          lines.push('blockId 与锚点不匹配: ' + mismatched)
        } else {
          lines.push('（无法获取活动视图 DOM）')
        }
      } else {
        lines.push('')
        lines.push('--- 当前活动文档 DOM 渲染健康 ---')
        lines.push('（无活动文件）')
      }
    }
  } catch (e) {
    lines.push('--- DOM渲染健康 收集失败: ' + String(e))
  }

  // ── 性能计时（关键路径耗时聚合，用于判断大库瓶颈在哪）──
  try {
    lines.push('')
    lines.push(formatPerfReport())
  } catch (e) {
    lines.push('')
    lines.push('--- 性能计时 ---')
    lines.push('（收集失败: ' + String(e) + '）')
  }

  lines.push('')
  lines.push('--- 最近日志（最多 300 条，新→旧）---')
  const reversed = scopedErrors.slice().reverse()
  if (reversed.length === 0) {
    lines.push('（暂无日志记录）')
  } else {
    for (const e of reversed) {
      lines.push(`[${new Date(e.t).toLocaleString()}] ${e.level} @ ${e.context}`)
      lines.push(e.message)
      lines.push('')
    }
  }
  return lines.join('\n')
}

/** 便捷别名：02 内部原来直接写 `coreLogError` 的地方可继续用。 */
export function logDiagnosticError(message: string, detail?: string): void {
  coreLogError(message, detail, 'knowledge')
}
