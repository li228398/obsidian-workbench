import type {
  OrganizeBatch,
  OrganizeCounts,
  OrganizeEvent,
  Snapshot,
  SnapshotEntry,
  ZoneKey,
} from './types.ts'
import { EMPTY_COUNTS } from './types.ts'

const SIG_SIZE = 32

export function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
}

export function normalizeBody(raw: string): string {
  return stripFrontmatter(raw).replace(/\r\n/g, '\n').trim()
}

/** frontmatter 轻量解析：只读整理判断用到的几个字段，不引第三套 YAML 依赖 */
export function parseMeta(raw: string): { sourceFile?: string; suggested?: string; rationale?: string; review?: string; title?: string } {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return {}
  const out: { sourceFile?: string; suggested?: string; rationale?: string; review?: string; title?: string } = {}
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([^:#][^:]*):\s*(.*)$/)
    if (!kv) continue
    const key = kv[1].trim()
    let val = kv[2].trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (!val) continue
    if (key === '来源文件') out.sourceFile = val
    else if (key === '建议归属') out.suggested = val
    else if (key === '判定依据') out.rationale = val
    else if (key === '审查状态') out.review = val
    else if (key === '标题') out.title = val
  }
  return out
}

function h32(s: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

export function hashText(text: string): string {
  const a = h32(text, 2166136261).toString(16).padStart(8, '0')
  const b = h32(text, 374761393).toString(16).padStart(8, '0')
  return a + b
}

/** 分片 MinHash 采样：用于无「来源文件」时估算拆分/合并/复合的相似度 */
export function buildSignature(raw: string): number[] {
  const body = normalizeBody(raw).replace(/[#>*_~`|=[\]()]/g, ' ')
  let chunks = body
    .split(/[\n。！？!?；;]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 6)
  if (chunks.length < 3 && body.length > 100) {
    chunks = []
    for (let i = 0; i < body.length; i += 50) chunks.push(body.slice(i, i + 80))
  }
  if (chunks.length === 0) return []
  const hs = new Set<number>()
  for (const c of chunks) hs.add(h32(c, 2654435761))
  return [...hs].sort((a, b) => a - b).slice(0, SIG_SIZE)
}

export function signatureOverlap(a?: number[], b?: number[]): number {
  if (!a?.length || !b?.length) return 0
  const setB = new Set(b)
  let inter = 0
  for (const x of a) if (setB.has(x)) inter++
  const union = a.length + b.length - inter
  return union > 0 ? inter / union : 0
}

/** 包含度：小文件被大文件包含的比例（拆分/合并里新片段只是旧文的一部分，Jaccard 会偏低） */
export function signatureContainment(a?: number[], b?: number[]): number {
  if (!a?.length || !b?.length) return 0
  const setB = new Set(b)
  let inter = 0
  for (const x of a) if (setB.has(x)) inter++
  return inter / Math.min(a.length, b.length)
}

/** 旧样本被新样本覆盖的比例（拆分：旧文内容是否被多篇新文覆盖） */
export function signatureCoverage(oldSig?: number[], newSigs?: Array<number[] | undefined>): number {
  if (!oldSig?.length || !newSigs?.length) return 0
  const union = new Set<number>()
  for (const s of newSigs) for (const x of s ?? []) union.add(x)
  let hit = 0
  for (const x of oldSig) if (union.has(x)) hit++
  return hit / oldSig.length
}

function baseName(path: string): string {
  const p = path.replace(/\\/g, '/').split('/').pop() ?? path
  return p.replace(/\.md$/i, '')
}

function normPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '')
}

function sourceMatches(sourceFile: string | undefined, removedPath: string): boolean {
  if (!sourceFile) return false
  const sp = normPath(sourceFile)
  const rp = normPath(removedPath)
  if (sp === rp) return true
  return baseName(sp) === baseName(rp)
}

function commonPrefixDepth(a: string, b: string): number {
  const as = a.split('/')
  const bs = b.split('/')
  let n = 0
  while (n < as.length && n < bs.length && as[n] === bs[n]) n++
  return n
}

function pairScore(r: SnapshotEntry, a: SnapshotEntry): number {
  let score = 0
  if (baseName(r.path) === baseName(a.path)) score += 8
  if (r.sourceFile && a.sourceFile && r.sourceFile === a.sourceFile) score += 2
  if (sourceMatches(a.sourceFile, r.path)) score += 5
  if (r.zone === a.zone) score += 2
  score += commonPrefixDepth(r.path, a.path) * 0.2
  return score
}

function fileNameOf(path: string): string {
  return path.replace(/\\/g, '/').split('/').pop() ?? path
}

function isReorgKind(kind: OrganizeEvent['kind']): boolean {
  return kind === 'move' || kind === 'split' || kind === 'merge' || kind === 'composite' || kind === 'collect'
}

export interface CompareOptions {
  now?: number
  durationMs?: number
  /** 监控区之外的 md 文件名（去掉 .md），用于把删除区分为「移出整理区」 */
  outsideNames?: Set<string>
}

export function compareSnapshots(prev: Snapshot, curr: Snapshot, opts: CompareOptions = {}): OrganizeBatch {
  const now = opts.now ?? Date.now()
  const outsideNames = opts.outsideNames ?? new Set<string>()
  const events: OrganizeEvent[] = []

  // 1) 同路径：未变跳过，变则内容变动
  for (const path of Object.keys(curr)) {
    const c = curr[path]
    const p = prev[path]
    if (!p) continue
    if (p.hash === c.hash) continue
    events.push({
      id: '',
      kind: 'content',
      title: c.title || baseName(path),
      from: [path],
      to: [path],
      fromZone: p.zone,
      toZone: c.zone,
      netWords: c.words - p.words,
      words: c.words,
      note: '正文内容有改动',
    })
  }

  let removed = Object.keys(prev).filter((p) => !curr[p]).map((p) => prev[p])
  let added = Object.keys(curr).filter((p) => !prev[p]).map((p) => curr[p])

  // 2) 精确内容哈希：移动/改名（内容 100% 未改）
  const removedByHash = new Map<string, SnapshotEntry[]>()
  const addedByHash = new Map<string, SnapshotEntry[]>()
  for (const r of removed) (removedByHash.get(r.hash) ?? removedByHash.set(r.hash, []).get(r.hash)!).push(r)
  for (const a of added) (addedByHash.get(a.hash) ?? addedByHash.set(a.hash, []).get(a.hash)!).push(a)

  const matchedRemoved = new Set<string>()
  const matchedAdded = new Set<string>()
  for (const [hash, rs] of removedByHash) {
    const as = addedByHash.get(hash)
    if (!as?.length) continue
    const pairs: Array<{ r: SnapshotEntry; a: SnapshotEntry; s: number }> = []
    for (const r of rs) for (const a of as) pairs.push({ r, a, s: pairScore(r, a) })
    pairs.sort((x, y) => y.s - x.s || x.r.path.localeCompare(y.r.path))
    for (const { r, a } of pairs) {
      if (matchedRemoved.has(r.path) || matchedAdded.has(a.path)) continue
      matchedRemoved.add(r.path)
      matchedAdded.add(a.path)
      const renamed = baseName(r.path) !== baseName(a.path)
      events.push({
        id: '',
        kind: 'move',
        title: a.title || baseName(a.path),
        from: [r.path],
        to: [a.path],
        fromZone: r.zone,
        toZone: a.zone,
        words: a.words,
        note: `正文未改，仅${renamed ? '改名/移动' : '移动'}`,
        renamed,
      })
    }
  }

  removed = removed.filter((r) => !matchedRemoved.has(r.path))
  added = added.filter((a) => !matchedAdded.has(a.path))

  // 3) 强锚点：新文件 frontmatter 的「来源文件」指向被拆/被合并的旧文
  const bySource = new Map<string, SnapshotEntry[]>()
  for (const a of added) {
    if (!a.sourceFile) continue
    const target = removed.find((r) => sourceMatches(a.sourceFile, r.path))
    if (!target) continue
    const arr = bySource.get(target.path) ?? []
    arr.push(a)
    bySource.set(target.path, arr)
  }
  for (const [rpath, as] of bySource) {
    const r = removed.find((x) => x.path === rpath)
    if (!r) continue
    const candidates = as.filter((a) => !matchedAdded.has(a.path))
    if (candidates.length === 0) continue
    if (candidates.length >= 2) {
      matchedRemoved.add(r.path)
      for (const a of candidates) matchedAdded.add(a.path)
      events.push({
        id: '',
        kind: 'split',
        title: r.title || baseName(r.path),
        from: [r.path],
        to: candidates.map((a) => a.path),
        fromZone: r.zone,
        toZone: candidates[0].zone,
        note: `按来源文件识别：1 篇拆为 ${candidates.length} 篇`,
      })
    } else if (candidates.length === 1) {
      const a = candidates[0]
      matchedRemoved.add(r.path)
      matchedAdded.add(a.path)
      events.push({
        id: '',
        kind: 'composite',
        title: a.title || baseName(a.path),
        from: [r.path],
        to: [a.path],
        fromZone: r.zone,
        toZone: a.zone,
        netWords: a.words - r.words,
        words: a.words,
        note: '来源文件匹配，重组并含内容改动',
      })
    }
  }
  removed = removed.filter((r) => !matchedRemoved.has(r.path))
  added = added.filter((a) => !matchedAdded.has(a.path))

  // 4) 无来源字段：分片签名判断拆分 1→N
  const sigRemoved = removed.filter((r) => r.sig?.length)
  const sigAdded = added.filter((a) => a.sig?.length)
  for (const r of sigRemoved) {
    if (matchedRemoved.has(r.path)) continue
    const cands = sigAdded
      .filter((a) => !matchedAdded.has(a.path))
      .map((a) => ({ a, sim: signatureContainment(r.sig, a.sig) }))
      .filter((x) => x.sim >= 0.5)
    if (cands.length >= 2) {
      let best = cands.slice().sort((x, y) => y.sim - x.sim)
      while (best.length > 1 && signatureCoverage(r.sig, best.slice(0, -1).map((x) => x.a.sig)) >= signatureCoverage(r.sig, best.map((x) => x.a.sig))) {
        best = best.slice(0, -1)
      }
      if (best.length >= 2 && signatureCoverage(r.sig, best.map((x) => x.a.sig)) >= 0.4) {
        matchedRemoved.add(r.path)
        for (const { a } of best) matchedAdded.add(a.path)
        events.push({
          id: '',
          kind: 'split',
          title: r.title || baseName(r.path),
          from: [r.path],
          to: best.map((x) => x.a.path),
          fromZone: r.zone,
          toZone: best[0].a.zone,
          note: `按内容覆盖识别：1 篇拆为 ${best.length} 篇`,
        })
      }
    }
  }
  removed = removed.filter((r) => !matchedRemoved.has(r.path))
  added = added.filter((a) => !matchedAdded.has(a.path))

  // 5) 无来源字段：多篇旧文合成 1 篇
  for (const a of added) {
    if (matchedAdded.has(a.path) || !a.sig?.length) continue
    const cands = removed
      .filter((r) => !matchedRemoved.has(r.path) && r.sig?.length)
      .map((r) => ({ r, sim: signatureContainment(r.sig, a.sig) }))
      .filter((x) => x.sim >= 0.5)
    if (cands.length >= 2 && signatureCoverage(a.sig, cands.map((x) => x.r.sig)) >= 0.4) {
      matchedAdded.add(a.path)
      for (const { r } of cands) matchedRemoved.add(r.path)
      events.push({
        id: '',
        kind: 'merge',
        title: a.title || baseName(a.path),
        from: cands.map((x) => x.r.path),
        to: [a.path],
        fromZone: cands[0].r.zone,
        toZone: a.zone,
        note: `${cands.length} 篇合并为 1 篇（含去重）`,
      })
    }
  }
  removed = removed.filter((r) => !matchedRemoved.has(r.path))
  added = added.filter((a) => !matchedAdded.has(a.path))

  // 6) 剩余一一对应：高相似 → 重组并修改；中等相似 → 疑似重组
  for (const r of removed) {
    if (matchedRemoved.has(r.path)) continue
    let best: { a: SnapshotEntry; sim: number } | null = null
    for (const a of added) {
      if (matchedAdded.has(a.path)) continue
      const sim = signatureOverlap(r.sig, a.sig)
      if (!best || sim > best.sim) best = { a, sim }
    }
    if (!best || best.sim < 0.3) continue
    const a = best.a
    if (best.sim >= 0.55) {
      matchedRemoved.add(r.path)
      matchedAdded.add(a.path)
      events.push({
        id: '',
        kind: 'composite',
        title: a.title || baseName(a.path),
        from: [r.path],
        to: [a.path],
        fromZone: r.zone,
        toZone: a.zone,
        netWords: a.words - r.words,
        words: a.words,
        note: '路径变化且正文有改动（内容相似）',
      })
    } else {
      matchedRemoved.add(r.path)
      matchedAdded.add(a.path)
      events.push({
        id: '',
        kind: 'suspect',
        title: a.title || baseName(a.path),
        from: [r.path],
        to: [a.path],
        fromZone: r.zone,
        toZone: a.zone,
        note: '内容相似但不足以确认，请人工核对',
      })
    }
  }
  removed = removed.filter((r) => !matchedRemoved.has(r.path))
  added = added.filter((a) => !matchedAdded.has(a.path))

  // 7) 剩余：真正新增 / 删除 / 移出整理区
  for (const r of removed) {
    const name = baseName(r.path)
    const out = outsideNames.has(name) || outsideNames.has(fileNameOf(r.path))
    events.push({
      id: '',
      kind: out ? 'out' : 'delete',
      title: r.title || name,
      from: [r.path],
      to: [],
      fromZone: r.zone,
      words: r.words,
      note: out ? '在监控区外发现同名笔记，按移出整理区处理' : '监控区内无去向',
    })
  }
  for (const a of added) {
    events.push({
      id: '',
      kind: 'add',
      title: a.title || baseName(a.path),
      from: [],
      to: [a.path],
      toZone: a.zone,
      words: a.words,
      note: '无可匹配旧文的新增',
    })
  }

  // 排序：重组优先，其次内容变动、新增/删除，便于阅读
  const order: Record<OrganizeEvent['kind'], number> = {
    move: 0, split: 1, merge: 2, composite: 3, suspect: 4, collect: 5,
    content: 6, add: 7, delete: 8, out: 9,
  }
  events.sort((a, b) => order[a.kind] - order[b.kind] || (a.to[0] ?? a.from[0] ?? '').localeCompare(b.to[0] ?? b.from[0] ?? ''))
  const id = `b-${now}`
  events.forEach((e, i) => { e.id = `${id}-e${i + 1}` })

  const counts: OrganizeCounts = { ...EMPTY_COUNTS }
  for (const e of events) {
    if (isReorgKind(e.kind)) counts.reorg++
    else if (e.kind === 'content') counts.content++
    else if (e.kind === 'add') counts.add++
    else if (e.kind === 'delete') counts.delete++
    else if (e.kind === 'out') counts.out++
    else if (e.kind === 'suspect') counts.suspect++
  }

  return {
    id,
    at: new Date(now).toISOString(),
    durationMs: Math.max(0, Math.round(opts.durationMs ?? 0)),
    counts,
    events,
    zoneCounts: countZones(curr),
  }
}

export function countZones(snapshot: Snapshot): Record<ZoneKey, number> {
  const out: Record<ZoneKey, number> = { A: 0, B: 0, C: 0, D: 0 }
  for (const e of Object.values(snapshot)) out[e.zone] = (out[e.zone] ?? 0) + 1
  return out
}