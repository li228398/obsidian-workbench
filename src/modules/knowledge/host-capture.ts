// 豆包工作 · V6.B 整理台「收件箱 · 待分流」宿主桥（knowledge 模块读 changelog 的状态桶 + 复用 01 规则引擎）
// 只做胶水：规则 / 根目录 / 排除标签都读 changelog.* 状态键；建议与执行走 01 capture-triage 的同一套 pipeline
// （不重写分类逻辑，不改 captureRules 语义；目标不存在时由 applyOrganize 创建、写审计日志、可整批撤销）。
import type { ModuleContext } from "../../core/modules/contract.ts";
import {
  archiveFiles,
  collectExistingIndex,
  misconfiguredBoxRules,
  suggestForFiles,
  type CaptureSuggestion,
} from "../changelog/ports/01/capture-triage.ts";
import { collectCaptureItems, ensureCaptureSettings, normCaptureRoot } from "../changelog/ports/01/capture-inbox.ts";

export interface CaptureInboxItem {
  path: string
  name: string
  mtime: number
  /** 预览落点（没有建议 = 未命中任何启用规则，留在箱里） */
  suggestion?: { to: string; ruleName: string }
}

export interface CaptureInboxSnapshot {
  root: string
  items: CaptureInboxItem[]
  /** 启用规则数（0 → UI 提示去「分流规则」配） */
  ruleCount: number
  /** 作用域落箱内但没勾「含子文件夹」的规则名（永远判不了，需要提示） */
  badRuleNames: string[]
  excludedTags: string[]
}

export interface CaptureBridge {
  getSnapshot(): CaptureInboxSnapshot
  archivePaths(paths: string[]): Promise<{ ok: boolean; detail: string }>
  /** 打开 01 的「分流规则」弹窗（复用 CaptureRulesModal；保存写回 changelog.auto-organize 状态键） */
  openRulesModal(onChanged?: () => void): void
}

interface AutoOrganizeState {
  rules?: unknown[]
  numbering?: Record<string, unknown>
  maxMoves?: number
}

export function createCaptureBridge(ctx: ModuleContext, app: any): CaptureBridge {
  const readCaptureCfg = () => {
    const raw = ctx.settings.state.get<Record<string, unknown>>("changelog.capture", {})
    return ensureCaptureSettings({ capture: raw as never })
  }
  const readAutoOrganize = (): AutoOrganizeState => {
    const raw = ctx.settings.state.get<AutoOrganizeState>("changelog.auto-organize", {})
    return raw && typeof raw === "object" ? raw : {}
  }
  const readExcludedTags = (): string[] => {
    const raw = ctx.settings.state.get<unknown>("changelog.excluded-tags", [])
    return Array.isArray(raw) ? raw.map((x) => String(x)) : []
  }
  const enabledRules = (ao: AutoOrganizeState): any[] => {
    const rules = Array.isArray(ao.rules) ? (ao.rules as any[]) : []
    return rules.filter((r) => r && r.enabled === true)
  }

  return {
    getSnapshot(): CaptureInboxSnapshot {
      const cfg = readCaptureCfg()
      const root = normCaptureRoot(cfg.root)
      const ao = readAutoOrganize()
      const rules = enabledRules(ao)
      const excludedTags = readExcludedTags()
      const badRuleNames = misconfiguredBoxRules(rules, root).map((r: any) => String(r?.name ?? r?.id ?? "未命名规则"))
      let items: CaptureInboxItem[] = []
      try {
        const all = collectCaptureItems(app, root, cfg.waystation) as any[]
        const pending = all.filter((i) => !i?.processed && i?.file)
        const files = pending.map((i) => i.file)
        const idx = collectExistingIndex(app)
        const suggests = files.length > 0 && rules.length > 0
          ? suggestForFiles(app, files, rules, excludedTags, idx)
          : new Map<string, CaptureSuggestion>()
        items = pending
          .map((i) => {
            const s = suggests.get(i.file.path)
            return {
              path: i.file.path as string,
              name: (i.file.basename ?? i.file.name ?? i.file.path) as string,
              mtime: Number(i.mtime ?? i.file.stat?.mtime ?? 0),
              suggestion: s ? { to: s.to, ruleName: s.ruleName } : undefined,
            }
          })
          .sort((a, b) => b.mtime - a.mtime)
      } catch (err) {
        ctx.log(`[organize-desk] 收件箱扫描失败：${String(err)}`)
      }
      return { root, items, ruleCount: rules.length, badRuleNames, excludedTags }
    },

    async archivePaths(paths: string[]): Promise<{ ok: boolean; detail: string }> {
      if (paths.length === 0) return { ok: false, detail: "没有选中的条目" }
      const cfg = readCaptureCfg()
      const ao = readAutoOrganize()
      const rules = enabledRules(ao)
      const excludedTags = readExcludedTags()
      const files = paths
        .map((p) => app.vault.getAbstractFileByPath(p))
        .filter((f: any) => f && typeof f.extension !== "undefined")
      if (files.length === 0) return { ok: false, detail: "选中的文件已不在收件箱" }
      try {
        const idx = collectExistingIndex(app)
        const res = await archiveFiles(app, files, {
          rules,
          excludedTags,
          maxMoves: Math.max(1, files.length),
          numberingConfig: (ao.numbering ?? undefined) as never,
        }, idx)
        return { ok: res.ok, detail: res.detail }
      } catch (err) {
        return { ok: false, detail: `分流失败：${String(err)}` }
      }
    },

    openRulesModal(onChanged?: () => void): void {
      const ao = readAutoOrganize()
      const shim: any = {
        settings: {
          autoOrganize: {
            rules: Array.isArray(ao.rules) ? ao.rules : [],
            numbering: ao.numbering ?? {},
            maxMoves: ao.maxMoves ?? 200,
          },
          excludedTags: readExcludedTags(),
          capture: readCaptureCfg(),
        },
        saveSettings: async () => {
          try {
            await ctx.settings.state.set("changelog.auto-organize", shim.settings.autoOrganize)
          } catch (err) {
            ctx.log(`[organize-desk] 保存分流规则失败：${String(err)}`)
          }
        },
      }
      void import("../changelog/ports/01/ui/capture-rules-modal.ts")
        .then((m: any) => {
          const Modal = m.CaptureRulesModal
          if (!Modal) return
          new Modal(app, shim, () => onChanged?.()).open()
        })
        .catch((err: unknown) => {
          ctx.log(`[organize-desk] 打开分流规则弹窗失败：${String(err)}`)
        })
    },
  }
}