/**
 * locate.cjs —— 跳转定位回归（不依赖 jsdom，直接用真实样例验证算法）
 *
 * 验证 locateBlockLine 在「只读镜像」下能 100% 定位高亮块：
 *   ① 行号可信（区间 + 该行内容含块首行）→ 直接用
 *   ② 行号漂移/缺失 → 块正文首行内容查找
 *   ③ 块锚点 ^hl-<id>
 * 同时对比旧逻辑（只信 blockRanges 行号）下的「漂移未定位」数量，证明修复有效。
 *
 * 运行：node verify/locate.cjs
 */
'use strict'
const fs = require('fs')
const path = require('path')

const SAMPLE = path.resolve(__dirname, '../sample/snapshot.plugin.json')
const snap = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'))
const docs = Array.isArray(snap.docs) ? snap.docs : []

function blockRanges(doc, blocks) {
  const total = doc && typeof doc.text === 'string' ? doc.text.split('\n').length : 0
  const out = []
  if (!total) return out
  for (const b of blocks || []) {
    if (!b || !b.context) continue
    const s = b.context.lineStart, e = b.context.lineEnd
    if (!Number.isInteger(s) || !Number.isInteger(e)) continue
    if (s < 0 || e < s || e >= total) continue
    out.push({ id: b.id, start: s, end: e })
  }
  return out
}

function locateBlockLine(lines, block) {
  if (!block || !Array.isArray(lines)) return null
  const first = (block.content || '').split('\n').map((x) => x.trim()).find((x) => x.length > 0)
  const ctx = block.context
  if (ctx && Number.isInteger(ctx.lineStart) && ctx.lineStart >= 0 && ctx.lineStart < lines.length) {
    if (!first || lines[ctx.lineStart].includes(first)) return ctx.lineStart
  }
  if (first) {
    for (let i = 0; i < lines.length; i++) if (lines[i].includes(first)) return i
  }
  if (block.id) {
    const aid = '^' + block.id
    for (let i = 0; i < lines.length; i++) if (lines[i].includes(aid)) return i
  }
  return null
}

let total = 0, oldLocated = 0, oldDrift = 0, newLocated = 0, newLost = 0
let contentRecovered = 0, anchorRecovered = 0
for (const d of docs) {
  const blocks = snap.blocks.filter((b) => b.filePath === d.path)
  const ranges = blockRanges(d, blocks)
  const locatedIds = new Set(ranges.map((r) => r.id))
  const lines = d.text.split('\n')
  for (const b of blocks) {
    total++
    if (locatedIds.has(b.id)) oldLocated++; else oldDrift++
    const idx = locateBlockLine(lines, b)
    if (idx != null) {
      newLocated++
      // 漂移块里，是靠内容还是锚点找回的
      if (!locatedIds.has(b.id)) {
        const first = (b.content || '').split('\n').map((x) => x.trim()).find((x) => x.length > 0)
        if (first && lines[idx].includes(first)) contentRecovered++
        else anchorRecovered++
      }
    } else newLost++
  }
}

let fail = 0
function assert(cond, msg) { if (!cond) { console.error('✗ ' + msg); fail++ } else console.log('✓ ' + msg) }

console.log(`总块=${total}  旧逻辑定位=${oldLocated} 旧逻辑漂移未定位=${oldDrift}`)
console.log(`新逻辑定位=${newLocated} 新逻辑丢失=${newLost}（其中内容找回=${contentRecovered} 锚点找回=${anchorRecovered}）`)
assert(total === newLocated, '所有块都能定位（newLocated === total）')
assert(newLost === 0, '没有块丢失定位')
assert(newLocated > oldLocated, '修复后定位数严格多于旧逻辑（漂移块被救回）')
assert(contentRecovered === oldDrift, '所有漂移块都由内容首行找回')

console.log(fail ? `\n❌ ${fail} 项失败` : '\n✅ 全部通过')
process.exit(fail ? 1 : 0)
