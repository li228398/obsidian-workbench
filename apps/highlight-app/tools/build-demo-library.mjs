#!/usr/bin/env node
/**
 * 为演示快照补齐 v2.3 的 library（全库概况 / 阅读状态 / 喜欢文档 / 大纲收藏），
 * 并刷新 file:// 兜底用的 snapshot.demo.js。仅用于示例数据，不改动真实快照发布逻辑。
 * 用法：node tools/build-demo-library.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DIR = path.join(HERE, '..', 'sample')
const FILES = ['snapshot.plugin.json', 'snapshot.json']

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim()
const clip = (s, n) => {
  const t = clean(s)
  return t.length > n ? t.slice(0, n) + '…' : t
}

function buildLibrary(snap) {
  const blocks = Array.isArray(snap.blocks) ? snap.blocks : []
  const byFile = new Map()
  for (const b of blocks) {
    if (!b || !b.filePath) continue
    if (!byFile.has(b.filePath)) byFile.set(b.filePath, [])
    byFile.get(b.filePath).push(b)
  }
  const docMeta = new Map((Array.isArray(snap.docs) ? snap.docs : []).map((d) => [d.path, d]))
  const files = (Array.isArray(snap.files) ? snap.files : []).slice()
    .sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0))
  const docs = files.map((f, idx) => {
    const bl = byFile.get(f.path) || []
    const hasHighlights = bl.length > 0 || Number(f.blockCount || 0) > 0
    // 演示分布：高亮文档约 1/3 已读、少量在读；无高亮文档也有少量已读
    const phase = idx % 7
    let readState = '未读'
    if (hasHighlights) readState = phase <= 1 ? '已读' : phase === 2 ? '在读' : '未读'
    else readState = phase === 0 ? '已读' : phase === 3 || phase === 6 ? '在读' : '未读'
    return {
      path: f.path,
      name: f.name || path.basename(f.path),
      ctime: Number(f.ctime || 0),
      mtime: Number(f.mtime || 0),
      blockCount: bl.length || Number(f.blockCount || 0),
      hasHighlights,
      readState,
    }
  })
  // 演示快照本身只带高亮文档；补几条全库扫描里常见的「暂无高亮块」文档，让阅读矩阵有对照
  const extra = [
    ['灵感收件箱/灵感.md', '灵感.md', 1792100000000],
    ['读书笔记/待整理-01.md', '待整理-01.md', 1791800000000],
    ['读书笔记/待整理-02.md', '待整理-02.md', 1790900000000],
    ['项目草稿/周会纪要.md', '周会纪要.md', 1790500000000],
    ['项目草稿/选题池.md', '选题池.md', 1789900000000],
    ['归档/旧版摘录规则.md', '旧版摘录规则.md', 1788800000000],
    ['归档/随手记 2026-09.md', '随手记 2026-09.md', 1788000000000],
    ['资料库/写作素材清单.md', '写作素材清单.md', 1787200000000],
    ['资料库/待读清单.md', '待读清单.md', 1786400000000],
    ['日记/2026-09-18.md', '2026-09-18.md', 1785600000000],
    ['日记/2026-09-11.md', '2026-09-11.md', 1784800000000],
    ['资料库/书单.md', '书单.md', 1784000000000],
  ]
  extra.forEach(([p, n, mtime], i) => {
    docs.push({
      path: p, name: n, ctime: mtime - 600000, mtime,
      blockCount: 0, hasHighlights: false,
      readState: i % 4 === 0 ? '已读' : i % 4 === 1 ? '在读' : '未读',
    })
  })
  docs.sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0))
  const withHighlights = docs.filter((d) => d.hasHighlights).length
  const readDocs = docs.filter((d) => d.readState === '已读')
  const reading = docs.filter((d) => d.readState === '在读').length
  const unread = docs.filter((d) => d.readState === '未读')

  // 喜欢文档：两篇高亮文档 + 一篇无高亮文档，覆盖 书签 + 收藏 / 收藏高亮 / 原生书签 三种来源
  const pickDoc = (needle) => docs.find((d) => d.path.includes(needle))
  const favPick = [
    { d: pickDoc('研究札记/札记-01.md'), source: 'both' },
    { d: pickDoc('读书笔记/读书-01.md'), source: 'favorite-block' },
    { d: pickDoc('灵感收件箱/灵感.md'), source: 'bookmark' },
  ].filter((x) => x.d)
  const favoriteDocs = favPick.map(({ d, source }) => {
    const bl = byFile.get(d.path) || []
    const first = bl[0] && clean(bl[0].title ? `${bl[0].title}：${bl[0].content || ''}` : (bl[0].content || bl[0].note || ''))
    const docText = docMeta.get(d.path) && clean(docMeta.get(d.path).text || '')
    const fallback = d.path.includes('灵感收件箱') ? '把零散念头先放进收件箱，等周末整理时再判断去留。' : ''
    const excerpt = clip(first || docText || fallback, 130)
    return {
      path: d.path,
      name: d.name,
      mtime: d.mtime,
      blockCount: d.blockCount,
      hasHighlights: d.hasHighlights,
      readState: d.readState,
      source,
      excerpt,
    }
  })

  // 大纲收藏：从种子数据里取 4 篇高亮文档，带上分组、阅读状态、进度与备注
  const folderGroup = { 研究札记: '待整理', 读书笔记: '待读', 闪念速记: '回看' }
  const notes = ['核心论点回看，补一条反例', '整理成可复用卡片后再归档', '与现有设计基线对齐', '下次复盘时读第二遍']
  const outlineBookmarks = docs.filter((d) => d.path.includes('高亮块种子数据/')).slice(0, 4).map((d, i) => {
    const bl = byFile.get(d.path) || []
    const parts = d.path.split('/')
    const folder = parts[1] || '种子数据'
    const blockTitle = bl.map((b) => clean(b.title || '')).find(Boolean)
    const fileStem = d.name.replace(/\.md$/i, '')
    const label = clip(blockTitle ? `${fileStem} · ${blockTitle}` : fileStem, 34)
    const words = d.blockCount * 32
    const progress = d.readState === '已读' ? 100 : d.readState === '在读' ? 60 : 0
    return {
      id: `demo-ol-${i + 1}`,
      filePath: d.path,
      fileName: fileStem,
      title: clip(blockTitle || fileStem, 24),
      displayName: label,
      groupPath: ['种子数据', folder, folderGroup[folder] || '收藏'],
      level: (i % 3) + 1,
      readState: d.readState === '已读' ? 'done' : d.readState === '在读' ? 'reading' : 'unread',
      progress,
      note: notes[i],
      status: 'ok',
      wordCount: words,
      updatedAt: d.mtime,
    }
  })

  return {
    totalDocs: docs.length,
    withHighlights,
    withoutHighlights: docs.length - withHighlights,
    readTotal: readDocs.length,
    readWithHighlights: readDocs.filter((d) => d.hasHighlights).length,
    readNoHighlights: readDocs.filter((d) => !d.hasHighlights).length,
    reading,
    unreadWithHighlights: unread.filter((d) => d.hasHighlights).length,
    unreadNoHighlights: unread.filter((d) => !d.hasHighlights).length,
    docs,
    favoriteDocs,
    outlineBookmarks,
    outlineBackup: { enabled: true, path: '大纲收藏备份.md', exists: true },
    truncated: false,
  }
}

for (const name of FILES) {
  const file = path.join(DIR, name)
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'))
  snap.library = buildLibrary(snap)
  fs.writeFileSync(file, JSON.stringify(snap))
  const lib = snap.library
  console.log(`${name}: 文档 ${lib.totalDocs}（有块 ${lib.withHighlights} / 已读 ${lib.readTotal} / 在读 ${lib.reading}）· 喜欢 ${lib.favoriteDocs.length} · 大纲 ${lib.outlineBookmarks.length}`)
}

// file:// 兜底：与 snapshot.json 保持同一份
const demoSnap = JSON.parse(fs.readFileSync(path.join(DIR, 'snapshot.json'), 'utf8'))
const demoOut = path.join(DIR, 'snapshot.demo.js')
fs.writeFileSync(demoOut,
  '/* 演示快照内嵌版：file:// 双击入口页时 fetch 读不到本地 JSON，由它兜底。源：snapshot.json（豆包工作） */\n' +
  'window.__HLB_DEMO_SNAPSHOT__ = ' + JSON.stringify(demoSnap) + ';\n')
console.log(`snapshot.demo.js 已刷新（${(fs.statSync(demoOut).size / 1024).toFixed(0)} KB）`)