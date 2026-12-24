/**
 * 写作台 · 稿件分支状态与操作（V6.C）
 * 豆包工作 · 2026-12-24
 *
 * 语义：
 *  - 「正稿」不在分支 JSON 里另开记录：离开正稿时把当前正文存入 _分支/_正稿.json，切回正稿时原样写回。
 *  - 同一时刻只物化一个工作分支；切走前 flush 编辑器并把当前工作态写回所属分支 / 正稿备份。
 *  - 采用 / 设为新正稿 / 删除前一律自动备份正稿或分支（归档为「备份-…」记录，可恢复）。
 *  - 版本点只由用户手动「存一版」产生，不被自动保存淹没。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { App } from 'obsidian'
import {
  appendVersion,
  backupBranchName,
  groupBranches,
  makeBranchRecord,
  makeVersion,
  renameBranchRecord,
  restoreVersionInto,
  sanitizeBranchName,
  serializeBranch,
  setBranchNote,
  setBranchStatus,
  summarizeDiff,
  uniqueBranchName,
} from './branchModel.ts'
import type { BranchRecord, BranchScope } from './types.ts'
import {
  deleteBranchFile,
  flushEditors,
  loadBranchRecords,
  newBranchId,
  newVersionId,
  readMainBackup,
  readOneWorkFile,
  readProjectBody,
  renameBranchFile,
  saveMainBackup,
  writeBodyFiles,
  writeBranchRecord,
} from './branchStore.ts'

function nowIso(): string {
  return new Date().toISOString()
}

function activeKey(folder: string): string {
  return `wb:wd:branch:active:${folder}`
}

function readActiveId(folder: string): string | null {
  try { return localStorage.getItem(activeKey(folder)) || null } catch { return null }
}

function writeActiveId(folder: string, id: string | null): void {
  try {
    if (id) localStorage.setItem(activeKey(folder), id)
    else localStorage.removeItem(activeKey(folder))
  } catch { /* 隐私模式等忽略 */ }
}

export interface UseBranchesOptions {
  app: App
  folder: string
  /** 当前选中章节相对作品目录的路径（如「第一章.md」），单章分支用 */
  selectedFileRel: string
  onReload: () => Promise<unknown> | void
  onNotify?: (msg: string, tone?: 'ok' | 'error') => void
}

export interface BranchApi {
  records: BranchRecord[]
  grouped: ReturnType<typeof groupBranches>
  activeId: string | null
  activeRecord: BranchRecord | null
  busy: boolean
  refresh: () => Promise<void>
  createBranch: (input: { scope: BranchScope; name: string; note: string; switchNow: boolean }) => Promise<void>
  switchTo: (id: string | null) => Promise<void>
  saveVersion: (id: string, label: string) => Promise<void>
  restoreVersion: (id: string, versionId: string) => Promise<void>
  adoptFiles: (id: string, files: string[]) => Promise<void>
  setAsMain: (id: string) => Promise<void>
  markWaste: (id: string, reason: string) => Promise<void>
  activateBranch: (id: string) => Promise<void>
  archiveBranch: (id: string) => Promise<void>
  renameBranch: (id: string, name: string) => Promise<void>
  editNote: (id: string, note: string) => Promise<void>
  deleteBranch: (id: string) => Promise<void>
  getCompareData: (id: string) => Promise<{ main: Record<string, string>; branch: Record<string, string> }>
}

export function useBranches(opts: UseBranchesOptions): BranchApi {
  const { app, folder, selectedFileRel, onReload, onNotify } = opts
  const [records, setRecords] = useState<BranchRecord[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const activeRef = useRef<string | null>(null)
  const busyRef = useRef(false)
  const notifyRef = useRef(onNotify)
  notifyRef.current = onNotify
  const reloadRef = useRef(onReload)
  reloadRef.current = onReload
  const folderRef = useRef(folder)
  folderRef.current = folder

  const notify = (msg: string, tone: 'ok' | 'error' = 'ok'): void => {
    notifyRef.current?.(msg, tone)
  }

  const refresh = useCallback(async (): Promise<void> => {
    const f = folderRef.current
    if (!f) {
      setRecords([])
      setActiveId(null)
      activeRef.current = null
      return
    }
    try {
      const recs = await loadBranchRecords(app, f)
      const saved = readActiveId(f)
      let active: string | null = saved && recs.some((r) => r.id === saved) ? saved : null
      // 废案 / 已归档的分支不自动物化：修正残留的激活记录
      if (active) {
        const cur = recs.find((r) => r.id === active)
        if (cur && (cur.status === 'waste' || cur.status === 'archived')) {
          active = null
          writeActiveId(f, null)
        }
      }
      setRecords(recs)
      setActiveId(active)
      activeRef.current = active
    } catch (e) {
      notify('读取分支记录失败：' + (e instanceof Error ? e.message : String(e)), 'error')
    }
  }, [app])

  useEffect(() => {
    void refresh()
  }, [refresh, folder])

  const groupBranchesMemo = groupBranches(records)

  /** 当前在正稿之外的激活分支：计算「正稿」真实内容（单章分支时用当前目录 + 备份里的目标章回填） */
  const computeMain = async (recs: BranchRecord[]): Promise<Record<string, string>> => {
    const f = folderRef.current
    const act = recs.find((r) => r.id === activeRef.current) ?? null
    if (!act) return readProjectBody(app, f)
    if (act.scope === 'project') return (await readMainBackup(app, f)) ?? {}
    const body = await readProjectBody(app, f)
    const mb = (await readMainBackup(app, f)) ?? {}
    if (act.targetFile) {
      if (act.targetFile in mb) body[act.targetFile] = mb[act.targetFile]
      else delete body[act.targetFile]
    }
    return body
  }

  /** 分支的实时工作态：激活中的分支以 vault 现读为准（未激活读记录） */
  const liveFiles = async (rec: BranchRecord): Promise<Record<string, string>> => {
    const f = folderRef.current
    if (activeRef.current !== rec.id) return rec.files
    if (rec.scope === 'project') return readProjectBody(app, f)
    const rel = rec.targetFile ?? ''
    const text = (await readOneWorkFile(app, f, rel)) ?? rec.files[rel] ?? ''
    return { [rel]: text }
  }

  /** 切分支核心：flush → 存旧态 → 写新态（任一步失败抛错，界面提示，不静默） */
  const doSwitch = async (recs: BranchRecord[], curId: string | null, targetId: string | null): Promise<BranchRecord[]> => {
    const f = folderRef.current
    if ((curId ?? null) === (targetId ?? null)) return recs
    await flushEditors(app)
    const cur = recs.find((r) => r.id === curId) ?? null
    const target = targetId ? recs.find((r) => r.id === targetId) ?? null : null
    if (targetId && !target) throw new Error('分支记录不存在')
    if (target && (target.status === 'waste' || target.status === 'archived')) {
      throw new Error(`「${target.name}」是${target.status === 'waste' ? '废案' : '已归档分支'}，先恢复为进行中再切换`)
    }
    let mb = (await readMainBackup(app, f)) ?? {}
    // 1) 保存离开的工作状态
    if (!cur) {
      const body = await readProjectBody(app, f)
      mb = body
      await saveMainBackup(app, f, body)
    } else if (cur.scope === 'project') {
      const body = await readProjectBody(app, f)
      await writeBranchRecord(app, f, { ...cur, files: body, updatedAt: nowIso() })
    } else if (cur.targetFile) {
      const rel = cur.targetFile
      const text = (await readOneWorkFile(app, f, rel)) ?? cur.files[rel] ?? ''
      await writeBranchRecord(app, f, { ...cur, files: { ...cur.files, [rel]: text }, updatedAt: nowIso() })
    }
    // 2) 物化目标
    if (!target) {
      if (cur) {
        if (cur.scope === 'project') {
          if (Object.keys(mb).length === 0) throw new Error('找不到正稿备份（_分支/_正稿.json），无法切回正稿')
          await writeBodyFiles(app, f, mb)
        } else if (cur.targetFile) {
          if (cur.targetFile in mb) await writeBodyFiles(app, f, { [cur.targetFile]: mb[cur.targetFile] })
        }
      }
      activeRef.current = null
      writeActiveId(f, null)
      setActiveId(null)
    } else {
      if (target.scope === 'project') {
        await writeBodyFiles(app, f, target.files)
      } else if (target.targetFile) {
        const text = target.files[target.targetFile]
        if (text == null) throw new Error(`分支「${target.name}」里没有目标章节正文`)
        await writeBodyFiles(app, f, { [target.targetFile]: text })
      }
      const now = nowIso()
      const updated: BranchRecord = { ...target, lastUsedAt: now, updatedAt: target.updatedAt || now }
      await writeBranchRecord(app, f, updated)
      activeRef.current = target.id
      writeActiveId(f, target.id)
      setActiveId(target.id)
      recs = recs.map((r) => (r.id === updated.id ? updated : r))
    }
    return recs
  }

  const run = async (fn: () => Promise<string | void>): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const msg = await fn()
      const recs = await loadBranchRecords(app, folderRef.current)
      setRecords(recs)
      await reloadRef.current?.()
      if (msg) notify(msg, 'ok')
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const createBranch: BranchApi['createBranch'] = (input) => run(async () => {
    const f = folderRef.current
    if (!input.name.trim()) throw new Error('先给分支起个名字')
    if (input.scope === 'chapter' && !selectedFileRel) throw new Error('先在章节列表里选一个已有正文文件的章节，再「另写一版」')
    await flushEditors(app)
    const recs = await loadBranchRecords(app, f)
    const name = uniqueBranchName(input.name, recs.map((r) => r.name))
    let files: Record<string, string>
    let targetFile: string | undefined
    if (input.scope === 'chapter') {
      targetFile = selectedFileRel
      const text = await readOneWorkFile(app, f, targetFile)
      if (text == null) throw new Error(`找不到章节正文：${targetFile}`)
      files = { [targetFile]: text }
    } else {
      // 从当前工作状态 fork（激活分支 / 正稿都以 vault 现读为准）
      files = await readProjectBody(app, f)
    }
    let rec = makeBranchRecord({
      id: newBranchId(),
      scope: input.scope,
      name,
      note: input.note,
      files,
      targetFile,
      baseBranch: activeRef.current ? (recs.find((r) => r.id === activeRef.current)?.name ?? '正稿') : '正稿',
      now: nowIso(),
    })
    await writeBranchRecord(app, f, rec)
    if (input.switchNow) {
      // 新建分支内容 = 当前工作态：保存正稿 / 旧分支后直接切 active，无需再写正文
      const curId = activeRef.current
      const cur = recs.find((r) => r.id === curId) ?? null
      if (!cur) {
        await saveMainBackup(app, f, await readProjectBody(app, f))
      } else if (cur.scope === 'project') {
        await writeBranchRecord(app, f, { ...cur, files: await readProjectBody(app, f), updatedAt: nowIso() })
      } else if (cur.targetFile) {
        const rel = cur.targetFile
        const text = (await readOneWorkFile(app, f, rel)) ?? cur.files[rel] ?? ''
        await writeBranchRecord(app, f, { ...cur, files: { ...cur.files, [rel]: text }, updatedAt: nowIso() })
      }
      rec = { ...rec, lastUsedAt: nowIso() }
      await writeBranchRecord(app, f, rec)
      activeRef.current = rec.id
      writeActiveId(f, rec.id)
      setActiveId(rec.id)
      return `已新建${input.scope === 'project' ? '整稿' : '单章'}分支「${rec.name}」并切过去`
    }
    return `已新建${input.scope === 'project' ? '整稿' : '单章'}分支「${rec.name}」`
  })

  const switchTo: BranchApi['switchTo'] = (id) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    await doSwitch(recs, activeRef.current, id)
    if (!id) return '已切回正稿'
    const rec = recs.find((r) => r.id === id)
    return `已切到分支「${rec?.name ?? ''}」`
  })

  const saveVersion: BranchApi['saveVersion'] = (id, label) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    await flushEditors(app)
    const files = await liveFiles(rec)
    const version = makeVersion({ id: newVersionId(), label, files, now: nowIso() })
    const updated = appendVersion({ ...rec, files }, version)
    await writeBranchRecord(app, f, updated)
    return `已存版本「${version.label}」· ${version.words} 字`
  })

  const restoreVersion: BranchApi['restoreVersion'] = (id, versionId) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    const next = restoreVersionInto(rec, versionId, nowIso())
    if (!next) throw new Error('版本点不存在')
    await flushEditors(app)
    if (activeRef.current === id) {
      if (next.scope === 'project') await writeBodyFiles(app, f, next.files)
      else if (next.targetFile && next.files[next.targetFile] != null) {
        await writeBodyFiles(app, f, { [next.targetFile]: next.files[next.targetFile] })
      }
    }
    await writeBranchRecord(app, f, { ...next, lastUsedAt: nowIso() })
    return `已把分支「${rec.name}」恢复到所选版本`
  })

  const adoptFiles: BranchApi['adoptFiles'] = (id, files) => run(async () => {
    const f = folderRef.current
    if (!files.length) throw new Error('先勾选要采用的章节')
    await flushEditors(app)
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    const live = await liveFiles(rec)
    const rec2: BranchRecord = { ...rec, files: { ...rec.files, ...live } }
    const main = await computeMain(recs)
    const backup = makeBranchRecord({
      id: newBranchId(),
      scope: 'project',
      name: backupBranchName('采用前备份', recs.map((r) => r.name)),
      note: `采用「${rec.name}」前自动备份正稿`,
      files: main,
      baseBranch: '正稿',
      now: nowIso(),
    })
    backup.status = 'archived'
    await writeBranchRecord(app, f, backup)
    const nextMain: Record<string, string> = { ...main }
    const adopted: string[] = []
    for (const file of files) {
      if (file in rec2.files) {
        nextMain[file] = rec2.files[file]
        adopted.push(file)
      }
    }
    if (!adopted.length) throw new Error('所选章节在分支里没有内容')
    await saveMainBackup(app, f, nextMain)
    if (activeRef.current === null) {
      const writeMap: Record<string, string> = {}
      for (const file of adopted) writeMap[file] = nextMain[file]
      await writeBodyFiles(app, f, writeMap)
    }
    let updated: BranchRecord = rec2
    if (rec2.scope === 'chapter') updated = setBranchStatus(rec2, 'adopted', { now: nowIso() })
    else {
      const diff = summarizeDiff(main, rec2.files)
      const changedChapters = diff.files.filter((x) => x.kind !== 'same' && x.file !== '_项目.md').map((x) => x.file)
      if (changedChapters.length > 0 && changedChapters.every((x) => adopted.includes(x))) {
        updated = setBranchStatus(rec2, 'adopted', { now: nowIso() })
      } else {
        updated = { ...rec2, updatedAt: nowIso() }
      }
    }
    await writeBranchRecord(app, f, updated)
    return `已采用 ${adopted.length} 个文件到正稿；正稿原状已备份为「${backup.name}」`
  })

  const setAsMain: BranchApi['setAsMain'] = (id) => run(async () => {
    const f = folderRef.current
    await flushEditors(app)
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    if (rec.scope !== 'project') throw new Error('单章分支请用「采用此版」')
    if (activeRef.current && activeRef.current !== id) throw new Error('先切回正稿或切到该分支，再设为新正稿')
    const main = await computeMain(recs)
    const backup = makeBranchRecord({
      id: newBranchId(),
      scope: 'project',
      name: backupBranchName('设为正稿前备份', recs.map((r) => r.name)),
      note: `把「${rec.name}」设为新正稿前自动备份`,
      files: main,
      baseBranch: '正稿',
      now: nowIso(),
    })
    backup.status = 'archived'
    await writeBranchRecord(app, f, backup)
    const live = await liveFiles(rec)
    await saveMainBackup(app, f, live)
    await writeBodyFiles(app, f, live)
    const updated: BranchRecord = { ...rec, files: live, status: 'adopted', updatedAt: nowIso(), lastUsedAt: nowIso() }
    await writeBranchRecord(app, f, updated)
    activeRef.current = null
    writeActiveId(f, null)
    setActiveId(null)
    return `「${rec.name}」已成为新正稿；原正稿备份为「${backup.name}」`
  })

  const markWaste: BranchApi['markWaste'] = (id, reason) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    let curActive = activeRef.current
    let list = recs
    if (curActive === id) {
      list = await doSwitch(recs, curActive, null)
      curActive = null
    }
    const updated = setBranchStatus(rec, 'waste', { wasteReason: reason, now: nowIso() })
    await writeBranchRecord(app, f, updated)
    return `已标为废案「${rec.name}」${reason.trim() ? `（${reason.trim()}）` : ''}，可随时恢复`
  })

  const activateBranch: BranchApi['activateBranch'] = (id) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    await writeBranchRecord(app, f, setBranchStatus(rec, 'active', { now: nowIso() }))
    return `「${rec.name}」已恢复为进行中`
  })

  const archiveBranch: BranchApi['archiveBranch'] = (id) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    if (activeRef.current === id) await doSwitch(recs, id, null)
    await writeBranchRecord(app, f, setBranchStatus(rec, 'archived', { now: nowIso() }))
    return `已归档「${rec.name}」`
  })

  const renameBranch: BranchApi['renameBranch'] = (id, name) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    const others = recs.filter((r) => r.id !== id).map((r) => r.name)
    const safe = uniqueBranchName(name, [...others, rec.name])
    if (safe === rec.name) return '名称未变'
    const updated = renameBranchRecord(rec, safe, nowIso())
    await renameBranchFile(app, f, rec.name, safe)
    await writeBranchRecord(app, f, updated)
    return `已改名为「${safe}」`
  })

  const editNote: BranchApi['editNote'] = (id, note) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    await writeBranchRecord(app, f, setBranchNote(rec, note, nowIso()))
    return '备注已保存'
  })

  const deleteBranch: BranchApi['deleteBranch'] = (id) => run(async () => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) throw new Error('分支记录不存在')
    if (activeRef.current === id) await doSwitch(recs, id, null)
    const backupName = backupBranchName(`备份-${sanitizeBranchName(rec.name).slice(0, 24)}`, recs.map((r) => r.name))
    const backup: BranchRecord = {
      ...rec,
      id: newBranchId(),
      name: backupName,
      status: 'archived',
      note: `删除「${rec.name}」前自动备份`,
      updatedAt: nowIso(),
      lastUsedAt: undefined,
    }
    await writeBranchRecord(app, f, backup)
    await deleteBranchFile(app, f, rec.name)
    return `已删除「${rec.name}」；原分支已自动备份为「${backupName}」`
  })

  const getCompareData: BranchApi['getCompareData'] = async (id) => {
    const f = folderRef.current
    const recs = await loadBranchRecords(app, f)
    const rec = recs.find((r) => r.id === id)
    if (!rec) return { main: {}, branch: {} }
    await flushEditors(app)
    const main = await computeMain(recs)
    const branch = await liveFiles(rec)
    return { main, branch }
  }

  return {
    records,
    grouped: groupBranchesMemo,
    activeId,
    activeRecord: records.find((r) => r.id === activeId) ?? null,
    busy,
    refresh,
    createBranch,
    switchTo,
    saveVersion,
    restoreVersion,
    adoptFiles,
    setAsMain,
    markWaste,
    activateBranch,
    archiveBranch,
    renameBranch,
    editNote,
    deleteBranch,
    getCompareData,
  }
}

/** 仅测试用：序列化再解析的往返校验入口不需要 hook；此导出供外部确认 storage 布局不变 */
export function branchSerializationRoundTrip(record: BranchRecord): string {
  return serializeBranch(record)
}