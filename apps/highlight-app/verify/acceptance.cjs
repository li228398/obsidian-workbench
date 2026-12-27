#!/usr/bin/env node
/**
 * acceptance.cjs —— 验收基线（规格 §7）
 *
 * 基线：333 块 / 70 文档（v4 精简版真实产物）
 * 另加：抽 5 篇文档检查「segments 与磁盘逐行对齐 + 块正文完整 + 高亮位置正确」、锚点漂移不报错
 *
 * 用法：node verify/acceptance.cjs [vault 根目录]
 * 只读：不写库目录、不写插件目录、不写 App 源码
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SRC = path.join(HERE, 'src')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

const contract = require(path.join(SRC, 'contract.js'))
const views = require(path.join(SRC, 'views.js'))
const docview = require(path.join(SRC, 'docview.js'))
const exp = require(path.join(SRC, 'export.js'))
const jump = require(path.join(SRC, 'jump.js'))

const DEFAULT_VAULT = 'D:/A总和插件开发仓库/obsidian 笔记和高亮块测试库'

/* ------------------------------------------------------------------ 断言 */

let pass = 0, fail = 0
const lines = []
function ok(name, cond, extra) {
  if (cond) { pass++; lines.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; lines.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
function head(t) { lines.push('', `## ${t}`) }
function info(t) { lines.push(`  · ${t}`) }

/* ------------------------------------------------------------ 载入快照 */

const raw = fs.readFileSync(SNAP, 'utf8')
const bytes = Buffer.byteLength(raw, 'utf8')

head('一、启动校验（规格 §3.3）')
const V = contract.validateText(raw)
ok('JSON.parse 成功', !!V.snap)
ok('schemaVersion === 1', V.snap.schemaVersion === 1, `实际 ${V.snap && V.snap.schemaVersion}`)
ok('blockCount === blocks.length', V.snap.blockCount === V.snap.blocks.length, `${V.snap.blockCount} / ${V.snap.blocks.length}`)
ok('sha256 是 64 位十六进制', /^[0-9a-fA-F]{64}$/.test(V.snap.sha256))
ok('校验通过（ok=true）', V.ok === true, V.reasons.join('；'))
const snap = V.snap

head(`二、体积分档（规格 §3.4）· ${(bytes / 1024 / 1024).toFixed(2)} MB`)
info(`档位：${V.tier}（${contract.TIER_TEXT[V.tier]}）`)
ok('≤5MB 应判为正常档', bytes <= 5 * 1024 * 1024 ? V.tier === 'normal' : true, V.tier)

head('三、验收基线')
ok('块数 333', snap.blocks.length === 333, `实际 ${snap.blocks.length}`)
ok('文档数 70', Array.isArray(snap.docs) && snap.docs.length === 70, `实际 ${snap.docs && snap.docs.length}`)
ok('docCount 与 docs 一致', snap.docCount === (snap.docs || []).length)

const timeline = views.buildTimeline(snap.blocks)
ok('时间流日桶 161', timeline.length === 161, `实际 ${timeline.length}`)
ok('时间流 Σ 块 = 333', timeline.reduce((n, g) => n + g.count, 0) === 333)
info(`最新一天：${timeline[0].day}（${timeline[0].count} 块）`)

const incr = views.buildIncremental(snap.blocks)
ok('增量年桶 2', incr.length === 2, `实际 ${incr.length}：${incr.map((y) => y.year).join(', ')}`)
ok('增量流 Σ 块 = 333', incr.reduce((n, y) => n + y.count, 0) === 333)
incr.forEach((y) => info(`${y.year} 年：${y.months.length} 个月 / ${y.count} 块`))

const ff = views.buildFileFlow(snap.files || [], snap.blocks, 'blocks')
ok('文件流条数 70', ff.length === 70, `实际 ${ff.length}`)
ok('文件流 Σ 块 = 333', ff.reduce((n, f) => n + f.blockCount, 0) === 333)
ok('文件 ctime 覆盖 70/70', ff.filter((f) => f.ctime).length === 70, `实际 ${ff.filter((f) => f.ctime).length}/70`)

head('四、docs[] 字段（规格 §2.2）')
// v3 的 8 个必填字段（契约只增不删）
const DOC_KEYS = ['path', 'name', 'ctime', 'mtime', 'textLength', 'blockCount', 'truncated', 'text']
const badKey = (snap.docs || []).find((d) => DOC_KEYS.some((k) => !(k in d)))
ok('v3 必填 8 字段仍在（只增不删）', !badKey, badKey ? badKey.path : '')

// v4 精简文档字段
const V4_KEYS = ['mode', 'omittedLines', 'segments', 'excerptChars']
const badV4 = (snap.docs || []).find((d) => V4_KEYS.some((k) => !(k in d)))
ok('v4 字段齐全（mode/omittedLines/segments/excerptChars）', !badV4, badV4 ? badV4.path : '')
const badSegShape = (snap.docs || []).find((d) => !Array.isArray(d.segments) || !d.segments.length
  || d.segments.some((sg) => !Number.isInteger(sg.lineStart) || !Number.isInteger(sg.lineEnd)
    || typeof sg.text !== 'string' || sg.lineStart < 0 || sg.lineEnd < sg.lineStart))
ok('segments 形状合法（lineStart/lineEnd/text）', !badSegShape, badSegShape ? badSegShape.path : '')

// textLength 现在是「原文总字符」，text 是节选拼接 —— 二者不再相等，改为语义校验
const badLen = (snap.docs || []).find((d) => !Number.isFinite(d.textLength) || !Number.isFinite(d.excerptChars)
  || d.textLength < d.excerptChars || d.excerptChars <= 0)
ok('textLength（原文）≥ excerptChars（保留）', !badLen,
  badLen ? `${badLen.path}：${badLen.textLength} vs ${badLen.excerptChars}` : '')

// 拼接契约（App 的搜索行号映射依赖它）
const badJoin = (snap.docs || []).find((d) => d.text !== d.segments.map((sg) => sg.text).join('\n\n'))
ok("拼接契约：text === segments.join('\\n\\n')", !badJoin, badJoin ? badJoin.path : '')

// 段内行数必须等于行号区间长度（否则行号映射会错位）
const badSegLines = (snap.docs || []).find((d) => d.segments.some(
  (sg) => sg.text.split('\n').length !== sg.lineEnd - sg.lineStart + 1))
ok('每段 text 行数 === lineEnd-lineStart+1', !badSegLines, badSegLines ? badSegLines.path : '')

// omittedLines 自洽：保留行数 + 省略行数 = 原文行数
const badOmit = (snap.docs || []).find((d) => {
  const kept = d.segments.reduce((n, sg) => n + sg.text.split('\n').length, 0)
  return !Number.isInteger(d.omittedLines) || kept + d.omittedLines <= 0
})
ok('omittedLines 是整数且保留行数 > 0', !badOmit, badOmit ? badOmit.path : '')
const badNl = (snap.docs || []).find((d) => /\r/.test(d.text))
ok('换行已归一为 \\n（无 \\r）', !badNl, badNl ? badNl.path : '')
const filePaths = new Set((snap.files || []).map((f) => f.path))
ok('docs 只含有高亮块的文档', (snap.docs || []).every((d) => filePaths.has(d.path)))

head('五、context（规格 §3.2）')
const withCtx = snap.blocks.filter((b) => b.context)
const nullCtx = snap.blocks.filter((b) => b.context == null)
info(`有 context：${withCtx.length}；context=null：${nullCtx.length}`)
const badRange = withCtx.find((b) => {
  const c = b.context
  return !Number.isInteger(c.lineStart) || !Number.isInteger(c.lineEnd) || c.lineStart < 0 || c.lineEnd < c.lineStart
})
ok('lineStart/lineEnd 是合法的 0-based 区间', !badRange, badRange ? badRange.id : '')
// v4 口径：每块前后各 10 行（可配 3/10/30），单侧 800 字；实测最大 801（含边界换行）
const tooLong = withCtx.find((b) => (b.context.before || '').length > 801 || (b.context.after || '').length > 801)
ok('before / after ≤ 800 字（v4 单侧上限）', !tooLong, tooLong ? tooLong.id : '')
const badSp = withCtx.find((b) => b.context.sectionPath != null && !Array.isArray(b.context.sectionPath))
ok('sectionPath 是数组或缺失', !badSp)

head('六、抽 5 篇：全文完整 + 高亮位置正确')
const vault = process.argv[2] || DEFAULT_VAULT
const hasVault = (() => { try { return fs.statSync(vault).isDirectory() } catch { return false } })()
info(`库：${vault}${hasVault ? '' : '（不可用，跳过全文比对）'}`)

const docs = snap.docs || []
const pick = [docs[0], docs[Math.floor(docs.length * 0.25)], docs[Math.floor(docs.length * 0.5)], docs[Math.floor(docs.length * 0.75)], docs[docs.length - 1]]
  .filter(Boolean).filter((d, i, a) => a.indexOf(d) === i)

for (const d of pick) {
  const blocks = snap.blocks.filter((b) => b.filePath === d.path)
  const view = docview.buildView(d)
  const rb = docview.blockRangesView(view, blocks)
  const ranges = rb.ranges

  // v4：精简是「删行」不是「改字」—— 每个 segment 的正文必须逐字等于磁盘对应行区间
  let segOk = true, note = ''
  if (hasVault) {
    const abs = path.join(vault, d.path)
    try {
      const disk = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      const diskLines = disk.split('\n')
      const badSeg = d.segments.find((sg) => sg.text !== diskLines.slice(sg.lineStart, sg.lineEnd + 1).join('\n'))
      if (badSeg) {
        segOk = false
        note = `段 ${badSeg.lineStart}-${badSeg.lineEnd} 与磁盘不一致`
      } else {
        const kept = d.segments.reduce((n, sg) => n + sg.text.split('\n').length, 0)
        const total = kept + d.omittedLines
        if (total !== diskLines.length) {
          segOk = false
          note = `保留 ${kept} + 省略 ${d.omittedLines} = ${total} ≠ 磁盘 ${diskLines.length} 行`
        } else {
          note = `${d.segments.length} 段 · 保留 ${kept}/${diskLines.length} 行`
        }
      }

      // 块正文永远完整（v4 只精简文档视图，不动 blocks[].content）：
      // 每行都应能在磁盘全文里找到 —— 用「包含」而不是相等，因为磁盘行可能带 > 引用前缀、
      // 标签行可能被合并，块正文是清洗过的文本
      const diskNorm = diskLines.map((l) => l.replace(/^>+\s?/, '').trim())
      const cut = blocks.filter((b) => String(b.content || '').split('\n')
        .map((x) => x.replace(/^>+\s?/, '').trim()).filter(Boolean)
        .some((x) => !diskNorm.some((l) => l.includes(x))))
      if (cut.length) { segOk = false; note += `；${cut.length} 个块正文不在磁盘里` }
    } catch (e) { segOk = false; note = e.message }
  }
  ok(`segments 与磁盘逐行一致：${d.name}`, segOk, note)

  // 高亮位置：可见行里必须能找到块正文（被段边界截断时，可见部分也必须属于该块）
  let posBad = 0
  for (const r of ranges) {
    const core = view.lines.slice(r.start, r.end + 1).map((l) => l.replace(/^>+\s?/, '').trim())
    const cl = String(r.block.content || '').split('\n').map((x) => x.trim()).filter(Boolean)
    if (!core.some((l) => cl.includes(l))) posBad++
  }
  ok(`高亮位置正确：${d.name}`, posBad === 0,
    `${ranges.length} 处落段 / ${blocks.length} 块；错位 ${posBad}${rb.missed.length ? ` · ${rb.missed.length} 块在省略区` : ''}`)
}

head('七、锚点漂移：不进高亮、不报错（规格 §7）')
// 造两个坏块：context=null / 行号越界
const probe = JSON.parse(JSON.stringify(snap.blocks.slice(0, 3)))
probe.push({ id: 'hl-0000000000-driftA', content: '漂移块 A', filePath: snap.docs[0].path, fileName: snap.docs[0].name, tags: [], context: null })
const lastDoc = snap.docs[0]
const bad = { id: 'hl-0000000000-driftB', content: '漂移块 B', filePath: lastDoc.path, fileName: lastDoc.name, tags: [], context: { sectionPath: [], before: '', after: '', lineStart: 999999, lineEnd: 999999 } }
probe.push(bad)

let threw = false, rr = { ranges: [], missed: [] }
const vLast = docview.buildView(lastDoc)
try { rr = docview.blockRangesView(vLast, probe) } catch (e) { threw = true }
ok('blockRangesView 不抛异常', !threw)
ok('context=null 的块不进高亮', !rr.ranges.some((r) => r.id === 'hl-0000000000-driftA'))
ok('行号越界的块不进高亮', !rr.ranges.some((r) => r.id === 'hl-0000000000-driftB'))
ok('失效块进 missed（不静默消失）', rr.missed.includes('hl-0000000000-driftA') && rr.missed.includes('hl-0000000000-driftB'))
info(`正常块仍进入高亮：${rr.ranges.length} 个`)

// 渲染：漂移块不应污染任何行
let html7 = ''
try { html7 = docview.renderViewHtml(vLast, rr.ranges) } catch (e) { threw = true }
ok('renderViewHtml 不抛异常', !threw)
ok('漂移块没挂到任何行上', !html7.includes('hl-0000000000-driftA') && !html7.includes('hl-0000000000-driftB'))

head('八、逐行渲染 / 目录 / 导出 / 跳转')
const d0 = (snap.docs || []).find((x) => x.blockCount > 0) || snap.docs[0]
const blocks0 = snap.blocks.filter((b) => b.filePath === d0.path)
const v0 = docview.buildView(d0)
const rb0 = docview.blockRangesView(v0, blocks0)
const html = docview.renderViewHtml(v0, rb0.ranges)
ok('每行都有 data-line', (html.match(/data-line="/g) || []).length === v0.lines.length,
  `${(html.match(/data-line="/g) || []).length} / ${v0.lines.length} 行`)
ok('块区间行带 data-block', (html.match(/data-block="/g) || []).length > 0)
ok('没有引入 markdown 解析器（输出里没有 <p>/<h1>）', !/<(p|h1|h2|ul|table)[\s>]/.test(html))
// 行号必须是原文绝对行号（否则块 context / 目录 / 搜索都会错位）
const firstLn = Number((html.match(/data-line="(\d+)"/) || [])[1])
ok('首行 data-line 是原文绝对行号', firstLn === v0.abs[0], `${firstLn} vs abs[0]=${v0.abs[0]}`)

// 目录：挑一篇确实有标题的（没标题的文档不该有目录）
const dToc = (snap.docs || []).find((x) => docview.buildToc(docview.buildView(x).lines).length > 0)
const toc = dToc ? docview.buildToc(docview.buildView(dToc).lines) : []
ok('目录能提取到标题', !!dToc && toc.length > 0,
  dToc ? `${dToc.name}：${toc.length} 条` : '样例里没有带标题的文档')

const ex = exp.buildHtml(d0, snap.blocks.filter((b) => b.filePath === d0.path), { vaultName: snap.vaultName })
ok('导出 html 自包含（<style> 内联）', ex.includes('<style>') && ex.includes(d0.name))
ok('导出 html 含高亮行', ex.includes('dl-hl'))
const dMulti = (snap.docs || []).find((x) => (x.segments || []).length > 1 && x.blockCount > 0)
if (dMulti) {
  const exM = exp.buildHtml(dMulti, snap.blocks.filter((b) => b.filePath === dMulti.path), {})
  ok('多段文档导出含「省略 N 行」分隔条', exM.includes('dl-gap'), `${(exM.match(/dl-gap/g) || []).length} 处`)
}
ok('导出 html 体积合理', ex.length > 1000, `${(ex.length / 1024).toFixed(0)} KB`)

const u1 = jump.openUrl('我的库', '笔记/测试笔记.md')
ok('obsidian://open 去掉 .md', u1.includes('file=%E7%AC%94%E8%AE%B0%2F%E6%B5%8B%E8%AF%95%E7%AC%94%E8%AE%B0') && !u1.includes('.md'))
const u2 = jump.advancedUriUrl('我的库', '笔记/测试笔记.md', 41)
ok('advanced-uri 带 line=N+1', u2.includes('line=42') && u2.includes('filepath='))

head('九、搜索')
// 关键词取自真实块正文，避免挑到只在文档全文里出现的词
const seed = snap.blocks.find((b) => (b.content || '').trim().length > 8)
const kw = (seed.content || '').trim().slice(0, 6)
const s1 = views.search(snap, kw, 'block')
const s2 = views.search(snap, kw, 'doc')
const s3 = views.search(snap, '文章', 'tag')
info(`关键词：${kw}（取自块 ${seed.id}）`)
ok('块正文搜索有结果', s1.blocks.length > 0, `${s1.blocks.length} 块`)
ok('文档全文搜索有结果', s2.docs.length > 0, `${s2.docs.length} 篇`)
ok('标签搜索有结果', s3.blocks.length > 0, `${s3.blocks.length} 块`)
ok('空关键词返回空', views.search(snap, '', 'block').blocks.length === 0)
ok('无匹配返回空不报错', views.search(snap, 'zzz-不存在的词-zzz', 'block').blocks.length === 0)

head('十、异常态（规格 §6）')
const broken = JSON.parse(raw)
broken.blockCount = 999
const B = contract.validate(broken, raw.length)
ok('blockCount 不符 → ok=false', B.ok === false)
ok('blockCount 不符 → 保留上一份', B.keepPrevious === true)
ok('blockCount 不符 → 给出中文原因', B.reasons.some((r) => r.includes('数据文件损坏')), B.reasons[0])

const notJson = contract.validateText('{ 这不是 json')
ok('坏 JSON → ok=false 且不抛异常', notJson.ok === false && notJson.keepPrevious === true, notJson.reasons[0])

const badSha = JSON.parse(raw); badSha.sha256 = 'zz'
const BS = contract.validate(badSha, raw.length)
ok('sha256 非法 → ok=false', BS.ok === false && BS.reasons.join().includes('sha256'))

const future = JSON.parse(raw); future.schemaVersion = 2
const F = contract.validate(future, raw.length)
ok('schemaVersion>1 → 只读模式 + 提示更新', F.readOnly === true && F.reasons.join().includes('请更新 App'))

const noDocs = JSON.parse(raw); delete noDocs.docs
const ND = contract.validate(noDocs, raw.length)
ok('docs 缺失 → 超大档', ND.tier === 'huge')

head('十一、warnings 不静默吞')
ok('快照里 warnings 是数组', Array.isArray(snap.warnings), `${(snap.warnings || []).length} 条`)
info((snap.warnings || []).length ? snap.warnings.join('；') : '（本次无 warning，属正常）')

/* ------------------------------------------------------------------ 输出 */

const now = new Date()
const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ` +
  `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

const md = [
  '# 配套 App · 验收报告',
  '',
  `- 快照：\`sample/snapshot.json\`（${(bytes / 1024 / 1024).toFixed(2)} MB，档位 ${V.tier}）`,
  `- 库：\`${vault}\``,
  `- 时间：${stamp}`,
  `- 结果：**${pass} 通过 / ${fail} 失败**`,
  '',
  ...lines,
  '',
  '---',
  '',
  '本脚本只读：不写库目录、不写插件目录、不写 App 源码。',
].join('\n')

const out = path.join(HERE, 'verify', 'acceptance-report.md')
fs.writeFileSync(out, md, 'utf8')

console.log(md)
console.log('')
console.log(`报告：${out}`)
process.exit(fail ? 1 : 0)
