/**
 * 写作台 · 整理模式（重组判定）纯函数单测（2026-12-18）
 * 覆盖：内容变动 / 移动改名 / 拆分 / 合并去重 / 重组并修改 / 仅 mtime / 移出整理区 / 真正新增删除。
 * 不 import obsidian；输入是 prev/curr 两份快照。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSignature,
  compareSnapshots,
  hashText,
  normalizeBody,
  parseMeta,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/classify.ts'
import type { Snapshot, SnapshotEntry, ZoneKey } from '../modules/knowledge/ports/02/components/writing-desk/organize/types.ts'

function entry(path: string, raw: string, extra: Partial<SnapshotEntry> = {}): SnapshotEntry {
  const body = normalizeBody(raw)
  const meta = parseMeta(raw)
  const zone = (path.startsWith('A永久笔记') ? 'A' : path.startsWith('B日常笔记') ? 'B' : path.startsWith('C未完成笔记') ? 'C' : 'D') as ZoneKey
  return {
    path,
    zone,
    root: zone === 'A' ? 'A永久笔记' : zone === 'B' ? 'B日常笔记' : zone === 'C' ? 'C未完成笔记' : 'D待审查中转',
    size: raw.length,
    mtime: 1000,
    hash: hashText(body),
    words: Math.max(1, body.length),
    title: meta.title || path.split('/').pop()!.replace(/\.md$/i, ''),
    sourceFile: meta.sourceFile,
    sig: buildSignature(raw),
    ...extra,
  }
}

function snap(...items: SnapshotEntry[]): Snapshot {
  const s: Snapshot = {}
  for (const it of items) s[it.path] = it
  return s
}

test('同路径正文改动 → content，净字数为字数差', () => {
  const prev = snap(entry('C未完成笔记/a.md', '第一段内容。\n第二段内容。'))
  const curr = snap(entry('C未完成笔记/a.md', '第一段内容。\n第二段内容改了很多字。'))
  const batch = compareSnapshots(prev, curr, { now: 1 })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'content')
  assert.equal(batch.counts.content, 1)
  assert.equal(batch.counts.reorg, 0)
  assert.equal(batch.counts.add, 0)
  assert.equal(batch.counts.delete, 0)
  assert.notEqual(batch.events[0].netWords, 0)
})

test('同内容换路径 → move，不出现新增/删除', () => {
  const raw = '联邦制研究的一段摘录。\n第二段稳定内容。'
  const prev = snap(entry('C未完成笔记/联邦制.md', raw))
  const curr = snap(entry('B日常笔记/联邦制研究.md', raw))
  const batch = compareSnapshots(prev, curr, { now: 2 })
  assert.equal(batch.events.length, 1)
  const e = batch.events[0]
  assert.equal(e.kind, 'move')
  assert.equal(e.renamed, true)
  assert.deepEqual(e.from, ['C未完成笔记/联邦制.md'])
  assert.deepEqual(e.to, ['B日常笔记/联邦制研究.md'])
  assert.equal(batch.counts.reorg, 1)
  assert.equal(batch.counts.add, 0)
  assert.equal(batch.counts.delete, 0)
})

test('仅 mtime 变化、正文未改 → 无事件', () => {
  const raw = '正文完全没有变化。\n还是一样。'
  const prev = snap(entry('A永久笔记/稳定.md', raw, { mtime: 1000 }))
  const curr = snap(entry('A永久笔记/稳定.md', raw, { mtime: 9999 }))
  const batch = compareSnapshots(prev, curr, { now: 3 })
  assert.equal(batch.events.length, 0)
  assert.equal(batch.counts.reorg + batch.counts.content + batch.counts.add + batch.counts.delete, 0)
})

test('frontmatter 状态变化不算正文变动', () => {
  const prev = snap(entry('D待审查中转/条目.md', '---\n审查状态: 待审\n---\n正文相同。'))
  const curr = snap(entry('D待审查中转/条目.md', '---\n审查状态: 已审\n---\n正文相同。'))
  const batch = compareSnapshots(prev, curr, { now: 4 })
  assert.equal(batch.events.length, 0)
})

test('1 拆 N：新文 frontmatter 来源文件指向旧文 → split', () => {
  const raw = '原来的大摘录，包含很多段。\n第二段也很多。\n第三段。'
  const prev = snap(entry('C未完成笔记/大摘录.md', raw))
  const curr = snap(
    entry('B日常笔记/拆出一.md', '---\n来源文件: C未完成笔记/大摘录.md\n---\n第一段改写。'),
    entry('A永久笔记/拆出二.md', '---\n来源文件: C未完成笔记/大摘录.md\n---\n第二段改写。'),
  )
  const batch = compareSnapshots(prev, curr, { now: 5 })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'split')
  assert.equal(batch.events[0].to.length, 2)
  assert.equal(batch.counts.reorg, 1)
  assert.equal(batch.counts.add, 0)
  assert.equal(batch.counts.delete, 0)
})

test('1 拆 N：无来源字段时用正文签名覆盖识别 → split', () => {
  const s1 = '联邦制的定义来自多个邦联的联合。'
  const s2 = '美国联邦制的形成有历史背景与争论。'
  const s3 = '德国联邦制强调邦的参与与平衡。'
  const s4 = '比较研究需要看制度与历史路径。'
  const prev = snap(entry('C未完成笔记/比较.md', `${s1}\n${s2}\n${s3}\n${s4}`))
  const curr = snap(
    entry('B日常笔记/美国.md', s1),
    entry('B日常笔记/德国.md', `${s3}\n${s4}`),
  )
  const batch = compareSnapshots(prev, curr, { now: 6 })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'split')
})

test('N 合 1：多篇旧文合为新文 → merge（不是多条删除+新增）', () => {
  const a1 = '第一篇文章的第一段内容。'
  const a2 = '第一篇文章的第二段内容。'
  const b1 = '第二篇文章的第一段内容。'
  const b2 = '第二篇文章的第二段内容。'
  const prev = snap(
    entry('C未完成笔记/旧一.md', `${a1}\n${a2}`),
    entry('C未完成笔记/旧二.md', `${b1}\n${b2}`),
  )
  const curr = snap(entry('A永久笔记/合集.md', `${a1}\n${a2}\n${b1}\n${b2}`))
  const batch = compareSnapshots(prev, curr, { now: 7 })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'merge')
  assert.equal(batch.events[0].from.length, 2)
  assert.equal(batch.counts.reorg, 1)
  assert.equal(batch.counts.delete, 0)
})

test('移动并修改（内容高相似）→ composite', () => {
  const base = [
    '联邦制研究的第一段。',
    '联邦制研究的第二段。',
    '联邦制研究的第三段。',
    '联邦制研究的第四段。',
    '联邦制研究的第五段。',
  ].join('\n')
  const prev = snap(entry('C未完成笔记/草稿.md', base))
  const curr = snap(entry('A永久笔记/成稿.md', base + '\n补写了一段新的内容。'))
  const batch = compareSnapshots(prev, curr, { now: 8 })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'composite')
  assert.equal(batch.counts.reorg, 1)
})

test('来源文件匹配的单篇重命名+改写 → composite', () => {
  const prev = snap(entry('C未完成笔记/原.md', '旧内容第一段。\n旧内容第二段。'))
  const curr = snap(entry('B日常笔记/新.md', '---\n来源文件: C未完成笔记/原.md\n---\n完全改写后的内容，不太一样。'))
  const batch = compareSnapshots(prev, curr, { now: 9 })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'composite')
})

test('旧文消失且监控区外有同名文件 → out（移出整理区）', () => {
  const raw = '一篇被移出监控区的笔记。\n第二段。'
  const prev = snap(entry('C未完成笔记/搬走.md', raw))
  const curr = snap()
  const batch = compareSnapshots(prev, curr, { now: 10, outsideNames: new Set(['搬走']) })
  assert.equal(batch.events.length, 1)
  assert.equal(batch.events[0].kind, 'out')
  assert.equal(batch.counts.out, 1)
  assert.equal(batch.counts.delete, 0)
})

test('真正新增与真正删除各自记录', () => {
  const prev = snap(entry('A永久笔记/将被删.md', '很快会被删掉的内容。\n第二段。'))
  const curr = snap(entry('A永久笔记/新写的.md', '一段完全没有任何旧文匹配的新内容。\n另有第二段。'))
  const batch = compareSnapshots(prev, curr, { now: 11 })
  const kinds = batch.events.map((e) => e.kind).sort()
  assert.deepEqual(kinds, ['add', 'delete'])
  assert.equal(batch.counts.add, 1)
  assert.equal(batch.counts.delete, 1)
})

test('两份同内容旧文只留一份 → 一条 move + 一条 delete，不误报新增', () => {
  const raw = '完全一致的重复摘录内容。\n第二段也一样。'
  const prev = snap(
    entry('C未完成笔记/副本一.md', raw),
    entry('D待审查中转/副本二.md', raw),
  )
  const curr = snap(entry('B日常笔记/保留.md', raw))
  const batch = compareSnapshots(prev, curr, { now: 12 })
  assert.equal(batch.counts.add, 0)
  assert.equal(batch.counts.reorg, 1)
  assert.equal(batch.counts.delete, 1)
})

test('parseMeta 读取来源文件与标题，引号可剥离', () => {
  const meta = parseMeta('---\n来源文件: "C未完成笔记/原来.md"\n标题: \'关于联邦制\'\n审查状态: 待审\n---\n正文')
  assert.equal(meta.sourceFile, 'C未完成笔记/原来.md')
  assert.equal(meta.title, '关于联邦制')
  assert.equal(meta.review, '待审')
})