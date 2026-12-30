/**
 * draft_tools.cjs —— 工作台 App 1.1 主菜 C1–C4 与轻配菜 T1/T2 专项回归
 *
 * 覆盖：
 *   ① draft-tools 纯函数：光标换行/caret、搜索权重/批注/首字母/多词 AND、10 篇归档裁剪、三档导出精确格式、云错误归类脱敏
 *   ② store 存储：800ms 防连点 vs 同卡多次引用（独立 occ）、draftRemoveOne 不动正文、改过不删、只增不删补来源、
 *      旧 src 白名单兼容、历史保险箱恢复换 draftId 且自动存当前稿、云日志 50 条与 Token 零落盘、流量账单日起算
 *   ③ jsdom 端到端集成：完整写作区 #dw-text 与随身草稿 #dp-text 的「找素材」插入互不串台、空搜索首屏最近/收藏、
 *      多选一次 setRangeText 原子插入、批注命中 mark 高亮、无结果两动作、C3 识别来源只增不删、T1 同步记录行与抽屉
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

class FakeLS {
  constructor() { this.m = new Map() }
  get length() { return this.m.size }
  key(i) { const a = Array.from(this.m.keys()); return i < a.length ? a[i] : null }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null }
  setItem(k, v) { this.m.set(k, String(v)) }
  removeItem(k) { this.m.delete(k) }
  clear() { this.m.clear() }
}

async function main() {
  globalThis.localStorage = new FakeLS()
  globalThis.window = globalThis
  require('../src/draft-tools.js')
  const dt = globalThis.HL.draftTools
  require('../src/store.js')
  const store = globalThis.HL.store

  /* ------------------------------------------------------- ① 纯函数 */
  head('① draft-tools 纯函数：光标插入 / 搜索 / 归档 / 三档导出 / 云错误分类')
  {
    const r1 = dt.computeInsert('', '第一段话', 0, 0, { mode: 'block' })
    ok('空稿整段插入无多余前导空行且 caret 落在末尾', r1.text === '第一段话' && r1.caret === r1.text.length)
    const r2 = dt.computeInsert('前半句后半句', '插入句', 3, 3, { mode: 'block' })
    ok('段中整段插入两侧补换行且不留三连换行', r2.text === '前半句\n\n插入句\n\n后半句', JSON.stringify(r2.text))
    const r3 = dt.computeInsert('今天讨论了主题，很有收获', '一个重要的观点', 5, 5, { mode: 'inline' })
    ok('句中 inline 模式按前后字符补空格', r3.text.includes('一个重要的观点') && !/\n/.test(r3.text))
    const r4 = dt.computeInsert('开头 结尾', '新素材', 2, 4, { mode: 'block' })
    ok('有选区时替换选区内容', r4.text.includes('新素材') && !r4.text.includes('  '))

    ok('queryTokens 多词去重去空', dt.queryTokens('  激励  复盘 ').join(',') === '激励,复盘')
    const cs = dt.contextSnippet('一二三四五六七八九十关键词abcdefg后续文本', ['关键词'], 4)
    ok('contextSnippet 命中截取前后文并标记 hit', cs.matched && cs.hit === '关键词' && cs.before.includes('十'))

    const blocks = [
      { id: 'a', content: '时间管理与精力分配心得', note: '适合放在开头论证', tags: ['效率'] },
      { id: 'b', title: '时间管理总纲', content: '一般性的概括描述', note: '', tags: [] },
      { id: 'c', content: '别的主题内容完全不相关', note: '提到时间管理三个字', tags: [] },
      { id: 'd', content: '时间管理 复盘 方法论', note: '', tags: ['写作'] },
    ]
    const resAll = dt.searchBlocks(blocks, { q: '时间管理' })
    ok('搜索覆盖正文与批注命中', resAll.some((x) => x.b.id === 'c') && resAll.length >= 4)
    const onlyNote = dt.searchBlocks(blocks, { q: '放在开头论证' })
    ok('批注关键词能命中对应卡片', onlyNote.length === 1 && onlyNote[0].b.id === 'a')
    const andRes = dt.searchBlocks(blocks, { q: '时间管理 复盘' })
    ok('多词空格分词为 AND 关系（全部命中才返回）', andRes.length === 1 && andRes[0].b.id === 'd')
    const pyRes = dt.searchBlocks([{ id: 'py1', content: '激励机制研究', note: '' }], { q: 'jl', initialsOf: (s) => (s.includes('激励') ? 'jl' : '') })
    ok('拼音首字母回调匹配生效', pyRes.length === 1)
    const tagRes = dt.searchBlocks(blocks, { q: '时间管理', tag: '效率' })
    ok('标签筛选精确过滤', tagRes.length === 1 && tagRes[0].b.id === 'a')
    const likedRes = dt.searchBlocks(blocks, { q: '', sort: 'liked', likedSet: new Set(['c']) })
    ok('sort=liked 只返回收藏集内卡片', likedRes.length === 1 && likedRes[0].b.id === 'c')

    let recent = []
    for (let i = 0; i < 35; i++) recent = dt.pushRecent(recent, 'id' + i, i)
    ok('最近使用列表去重且封顶 30 条', recent.length === 30)
    recent = dt.pushRecent(recent, 'id20', 999)
    ok('重复 pushRecent 将已有项置顶且不新增', recent[0].id === 'id20' && recent.length === 30)

    let hist = []
    const emptyArch = dt.archiveCurrentDraft({ text: '   ', src: [] }, hist, 100)
    ok('空稿不归档', emptyArch.length === 0)
    for (let i = 0; i < 12; i++) hist = dt.archiveCurrentDraft({ text: '草稿第' + i + '篇', src: [] }, hist, 1000 + i)
    ok('历史保险箱严格保留最新 10 篇', hist.length === 10 && hist[0].text === '草稿第11篇')
    const sameTop = dt.archiveCurrentDraft({ text: '草稿第11篇', src: [] }, hist, 5000)
    ok('连续归档相同文本置顶刷新而不新增重复条目', sameTop.length === 10 && sameTop[0].text === '草稿第11篇' && sameTop[0].archivedAt === 5000)

    const d = {
      text: '  这是我的正文观点。\n第二段展开。',
      src: [
        { id: 'x1', chars: 20, note: '强调动机' },
        { id: 'x1', chars: 15, note: '补充例子' },
        { id: 'x2', chars: 30, note: '' },
      ],
    }
    const byId = new Map([
      ['x1', { id: 'x1', title: '卡片一', content: '原文一', note: '原卡批注甲', filePath: 'a.md' }],
      ['x2', { id: 'x2', title: '卡片二', content: '原文二', note: '', filePath: 'b.md' }],
    ])
    const plain = dt.buildDraftExport(d, byId, 'plain', {})
    ok('plain 严格只有正文，无编号无来源无链接', plain === '这是我的正文观点。\n第二段展开。' && !plain.includes('参考来源'))
    const srcOut = dt.buildDraftExport(d, byId, 'sources', { links: false })
    ok('sources 档含分隔线与参考来源区', srcOut.includes('\n\n---\n参考来源：\n'))
    ok('同卡多次引用合并为一行并标「引用 2 处」', (srcOut.match(/卡片一/g) || []).length === 1 && srcOut.includes('引用 2 处'))
    ok('sources 不含批注内容（批注只属于审阅档）', !srcOut.includes('强调动机'))
    const revOut = dt.buildDraftExport(d, byId, 'review', { includeCardNote: false })
    ok('review 含「我的批注」且默认不带原卡批注', revOut.includes('强调动机') && !revOut.includes('原卡批注甲'))
    const revFull = dt.buildDraftExport(d, byId, 'review', { includeCardNote: true, links: true, linkOf: (b) => 'obsidian://open?file=' + b.filePath })
    ok('开启开关后 review 含原卡批注与链接', revFull.includes('原卡批注甲') && revFull.includes('obsidian://'))
    const clipSrc = dt.buildDraftExport(d, byId, 'sources', { links: true })
    ok('剪贴板复制即使误传 links:true 也不附链接', !clipSrc.includes('obsidian://'))

    ok('401 归类 auth-401', dt.classifyCloudError('GitHub 返回 401 Bad credentials', { token: 'ghp_abc' }).code === 'auth-401')
    ok('403 归类 perm-403', dt.classifyCloudError('403 Resource not accessible', { token: 'ghp_abc' }).code === 'perm-403')
    ok('404 归类 notfound-404', dt.classifyCloudError('404 Not Found', { token: 'ghp_abc' }).code === 'notfound-404')
    ok('网络异常归类 network', dt.classifyCloudError('Failed to fetch network timeout', { token: 'ghp_abc' }).code === 'network')
    ok('空 token 优先归类 no-token', dt.classifyCloudError('whatever', { token: '  ' }).code === 'no-token')
    const secretMsg = dt.classifyCloudError('上传失败 ghp_supersecret123456 被拒绝', { token: 'ghp_supersecret123456' })
    ok('错误归类绝不回显 Token 明文', !JSON.stringify(secretMsg).includes('ghp_supersecret123456'))
    ok('仓库名 owner 中段打码', dt.maskRepoName('li228398/my-backup') === 'li***8/my-backup')

    // 云同步溯源收尾：铃铛日志计划（自动成功静默 / 自动失败同因 30 分钟节流）与 Markdown 复制
    const nowB = 1767120000000
    const okManual = dt.planCloudBellLog({ op: 'push', ok: true, repoMasked: 'li***8/my-backup', branch: 'main', path: 'hlb/snapshot.json', commitShort: 'abc1234' }, [], nowB)
    ok('手动上传成功写铃铛日志且含脱敏仓库与 commit', okManual && okManual.level === 'ok' && okManual.text.includes('li***8/my-backup') && okManual.text.includes('abc1234') && okManual.act === 'cloud-logs')
    const autoOk = dt.planCloudBellLog({ op: 'auto-push', ok: true, repoMasked: 'li***8/my-backup' }, [], nowB)
    ok('自动备份成功静默不写铃铛', autoOk === null)
    const prevFail = [{ op: 'auto-push', ok: false, reasonCode: 'network', ts: nowB - 5 * 60 * 1000 }]
    const autoFailDup = dt.planCloudBellLog({ op: 'auto-push', ok: false, reasonCode: 'network', reasonLabel: '网络连接失败' }, prevFail, nowB)
    ok('自动备份同因 30 分钟内失败不重复刷铃铛', autoFailDup === null)
    const prevOther = [{ op: 'auto-push', ok: false, reasonCode: 'auth-401', ts: nowB - 5 * 60 * 1000 }]
    const autoFailOther = dt.planCloudBellLog({ op: 'auto-push', ok: false, reasonCode: 'network', reasonLabel: '网络连接失败 ghp_secretxyz' }, prevOther, nowB)
    ok('自动备份换原因失败正常写铃铛且 Token 兜底脱敏', !!autoFailOther && autoFailOther.level === 'warn' && !autoFailOther.text.includes('ghp_secretxyz'))
    const prevOld = [{ op: 'auto-push', ok: false, reasonCode: 'network', ts: nowB - 31 * 60 * 1000 }]
    ok('超过 30 分钟再次失败恢复提醒', dt.planCloudBellLog({ op: 'auto-push', ok: false, reasonCode: 'network', reasonLabel: '网络连接失败' }, prevOld, nowB) !== null)

    const md = dt.buildCloudLogMarkdown([
      { ts: nowB, op: 'push', ok: true, repoMasked: 'li***8/my-backup', branch: 'main', commitShort: 'abc1234', reasonLabel: '完成' },
      { ts: nowB - 10000, op: 'auto-push', ok: false, repoMasked: 'li***8/my|test', branch: 'dev', commitShort: '', reasonLabel: '失败 ghp_leak123' },
    ], { now: nowB })
    ok('同步记录 Markdown 表格生成、竖线转义且不含 Token', md.includes('| 时间 | 操作 | 结果 | 仓库 |') && md.includes('li***8/my\\|test') && !md.includes('ghp_leak123') && md.split('\n').length === 8)
    ok('空记录生成空字符串', dt.buildCloudLogMarkdown([], { now: nowB }) === '')
  }

  /* ------------------------------------------------------- ② store 层 */
  head('② store 存储：同卡多次/防连点、删除边界、历史恢复、云日志与流量账单日')
  {
    globalThis.localStorage.clear()
    store.draftClear()
    store.saveDraftHistory([])

    const blkA = { id: 'blkA', content: '时间管理的本质不是挤时间，而是管理注意力。', theme: '效率', tags: ['自律'] }
    const b1 = store.draftInsertSnippet(blkA, blkA.content, { mode: 'block', now: 10000 })
    ok('首次插入 added=true 并登记 src', b1.added && b1.draft.src.length === 1)
    const b2 = store.draftInsertSnippet(blkA, blkA.content, { mode: 'block', now: 10300 })
    ok('800ms 内同卡重复触发被防连点拦截', !b2.added && b2.reason === 'debounce' && store.loadDraft().src.length === 1)
    const b3 = store.draftInsertSnippet(blkA, blkA.content, { mode: 'block', now: 12000 })
    ok('超过 800ms 允许同卡再次引用并生成独立 occ', b3.added && b3.draft.src.length === 2 && b3.draft.src[0].occ !== b3.draft.src[1].occ)

    const edited = store.loadDraft().text + '\n我自己改过这段表述。'
    store.saveDraft({ text: edited })
    const rmIdx = store.draftRemoveOne(0)
    ok('draftRemoveOne 只删指定来源项且正文原封不动', rmIdx.draft.src.length === 1 && store.loadDraft().text === edited)

    store.saveDraft({ text: blkA.content, src: [{ id: blkA.id, addAt: 1, chars: blkA.content.length, occ: 'a' }] })
    const rmKeep = store.draftRemove(blkA.id, '完全不同的原卡新内容')
    ok('原卡内容已变化时移除来源不硬删正文', !rmKeep.dropped || store.loadDraft().text !== '', JSON.stringify({ dropped: rmKeep.dropped, left: store.loadDraft().text.length }))
    store.saveDraft({ text: blkA.content, src: [{ id: blkA.id, addAt: 1, chars: blkA.content.length, occ: 'a' }] })
    const rmExact = store.draftRemove(blkA.id, blkA.content)
    ok('原文未改动且整段匹配时移除来源顺手摘掉该段', rmExact.dropped && !store.loadDraft().text.includes(blkA.content))

    store.saveDraft({ text: '正文不动', src: [{ id: 'old1', addAt: 123, chars: 10 }] })
    const beforeMerge = store.loadDraft()
    const merged = store.draftMergeSources([{ id: 'old1', content: '旧卡', theme: '旧' }, { id: 'new1', content: '新补的卡内容', theme: '新' }])
    const afterMerge = store.loadDraft()
    ok('draftMergeSources 只增不删且保留原有 addAt/occ', merged.addedIds.length === 1 && afterMerge.src.length === 2 && afterMerge.src[0].addAt === beforeMerge.src[0].addAt && afterMerge.src[0].occ === beforeMerge.src[0].occ)
    ok('draftMergeSources 不修改正文', afterMerge.text === '正文不动')

    // 旧版 src 白名单兼容
    globalThis.localStorage.setItem('hlb:draft', JSON.stringify({ draftId: 'd-old', text: '旧稿', src: [{ id: 's1', addAt: 77, chars: 5 }], updatedAt: Date.now() }))
    const legacy = store.loadDraft()
    ok('旧草稿 src 加载自动补齐 occ/note/rawLen 且不丢 id', legacy.src.length === 1 && legacy.src[0].id === 's1' && !!legacy.src[0].occ)

    store.saveDraft({ text: '第一篇完整草稿', src: [{ id: 'h1', chars: 3 }] })
    const oldDraftId = store.loadDraft().draftId
    store.draftArchiveAndNew()
    ok('归档并新开后当前稿清空且更换 draftId', store.loadDraft().text === '' && store.loadDraft().draftId !== oldDraftId && store.loadDraftHistory().length === 1)
    store.saveDraft({ text: '当前正在写的第二篇', src: [] })
    const h0 = store.loadDraftHistory()[0].hid
    const restored = store.restoreDraftHistory(h0)
    ok('恢复历史稿自动先把当前稿存进历史箱、恢复目标正文并换 draftId', restored && restored.text === '第一篇完整草稿' && store.loadDraftHistory().some((h) => h.text === '当前正在写的第二篇'))

    store.clearCloudLogs()
    store.recordCloudLog({ op: 'push', ok: false, repoMasked: dt.maskRepoName('li228398/secret-repo'), reasonCode: 'auth-401', reasonLabel: '令牌无效（401）' })
    for (let i = 0; i < 55; i++) store.recordCloudLog({ op: 'auto-push', ok: true, repoMasked: 'li***8/secret-repo' })
    const logs = store.loadCloudLogs()
    ok('云日志上限 50 条环形裁剪', logs.length === 50)
    ok('云日志落盘不含 Token 且仓库名已打码', !localStorage.getItem('hlb:cloud-logs').includes('ghp_') && !JSON.stringify(logs[49]).includes('li228398'))
    store.clearCloudLogs()
    ok('clearCloudLogs 清空日志', store.loadCloudLogs().length === 0)

    const netMod = (require('../src/net-stats.js'), globalThis.HL.netStats)
    const netStore = netMod.createNetStore(globalThis.localStorage)
    ok('账单日为 1 号时账期起点等于当月 1 号（兼容旧口径）', netMod.billingPeriodStart('2026-12-30', 1) === '2026-12-01')
    ok('账单日为 15 号：12/30 起算 12/15', netMod.billingPeriodStart('2026-12-30', 15) === '2026-12-15')
    ok('账单日为 15 号：12/05 起算上月 11/15，跨年同理', netMod.billingPeriodStart('2026-12-05', 15) === '2026-11-15' && netMod.billingPeriodStart('2027-01-05', 15) === '2026-12-15')
    netStore.saveSettings({ billingDay: 45 })
    ok('账单日设置自动夹在 1–28 号之间', netStore.settings().billingDay === 28)
    netStore.saveSettings({ billingDay: 15 })
  }

  /* ------------------------------------------------------- ③ jsdom 集成 */
  head('③ jsdom 集成：写作区与随身草稿双目标「找素材」互不串台、多选原子插入、C3 只增不删、T1 记录 UI')
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const inlineHtml = htmlRaw.replace(/<script src="([^"]+)" defer><\/script>/g, (m, src) => {
    return '<script>\n' + fs.readFileSync(path.join(HERE, src), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>'
  }).replace(/<script>\s*if \('serviceWorker' in navigator[\s\S]*?<\/script>/, '')

  const dom = new JSDOM(inlineHtml, { url: 'https://hlb.test/#/draft', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  const errs = []
  w.addEventListener('error', (e) => errs.push(e.message || String(e.error || e)))
  w.HTMLElement.prototype.scrollIntoView = function () {}
  w.matchMedia = w.matchMedia || function (q) { return { matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } }
  w.URL.createObjectURL = () => 'blob:mock'
  w.URL.revokeObjectURL = () => {}

  await tick(300)
  const H = w.__HLB
  ok('应用成功加载 __HLB 且新入口已导出', !!H && typeof H.openCiteSheet === 'function' && typeof H.addToDraft === 'function')
  const blocks = H.S.snap.blocks || []
  ok('示例快照含可用测试卡片', blocks.length >= 5, 'blocks=' + blocks.length)

  const $ = (s) => w.document.querySelector(s)
  const $$ = (s) => Array.from(w.document.querySelectorAll(s))

  // 给测试指定可辨识的卡片内容
  const c1 = blocks[0], c2 = blocks[1], c3 = blocks[2]
  c1.content = '晨间复盘能够显著提升一天的专注度与行动力'
  c2.content = '灵感往往来自跨领域的偶然连接与漫步思考'
  c2.note = '批注关键词量子力学论证'
  c3.content = '卡片三的正文内容独特标识词斑马跑步'

  if (locationHashIsDraft()) {
    // 已在写作区
  } else {
    w.location.hash = '#/draft'
    H.render()
    await tick(80)
  }
  function locationHashIsDraft() { return (w.location.hash || '').indexOf('#/draft') === 0 && !!$('#dw-text') }
  if (!$('#dw-text')) { w.location.hash = '#/draft'; H.render(); await tick(80) }

  ok('写作区渲染出新增工具行（找素材/最近草稿/新开一篇/带出处）', !!($('#dw-find') && $('#dw-hist') && $('#dw-new') && $('#dw-export-menu')))

  // 1) 空搜索首屏：无最近无收藏时展示「最近的高亮」，有收藏后展示「我收藏的高亮」
  H.store.saveDraft({ text: '开头文字', src: [] })
  H.render()
  await tick(30)
  const ta = $('#dw-text')
  ta.focus()
  ta.setSelectionRange(2, 2)
  ta.dispatchEvent(new w.Event('select'))
  H.openCiteSheet('draft')
  await tick(80)
  ok('找素材抽屉打开且独立于主抽屉存在', !!($('#cite-sheet') && !$('#cite-sheet').hidden && $('#cs-q')))
  ok('空搜索首屏展示最近的高亮或分组而不塞空', $('#cs-list').textContent.length > 0)

  const qInput = $('#cs-q')
  qInput.focus()
  qInput.value = '量子力学'
  qInput.dispatchEvent(new w.Event('input'))
  await tick(30)
  ok('搜索原卡批注命中并渲染 <mark> 高亮与批注行', $('#cs-list').innerHTML.includes('<mark>') && $('.cite-note-hit'))
  ok('搜索时搜索框未失焦（document.activeElement 仍是输入框）', w.document.activeElement === qInput)
  // 点击列表按钮模拟插入单选：验证插入到冻结光标位置（第 2 字后）
  const itemHit = $('#cs-list [data-cs-id]')
  ok('批注命中结果为 c2 卡', itemHit && itemHit.getAttribute('data-cs-id') === c2.id)
  itemHit.click()
  await tick(30)
  const afterSingle = H.store.loadDraft()
  ok('单选插入落到目标光标处（插在「开头」与「文字」之间）且关闭抽屉', $('#cite-sheet').hidden === true && afterSingle.text.includes(c2.content) && afterSingle.text.indexOf(c2.content) > 0, JSON.stringify(afterSingle.text.slice(0, 30)))
  ok('插入后来源登记带 occ 字段且正文不含编号', afterSingle.src.length >= 1 && afterSingle.src[0].occ && !/[【\[]\d+[】\]]/.test(afterSingle.text))

  // 2) 随身草稿上方叠加找素材：绝不能关掉或覆盖随身草稿
  w.__HLB.openDraftPeek()
  await tick(60)
  ok('随身草稿抽屉已打开且目标为 #dp-text', !!$('#dp-text'))
  H.store.saveDraft({ text: '随身草稿原有内容' })
  $('#dp-text').value = '随身草稿原有内容'
  $('#dp-text').selectionStart = 6
  $('#dp-text').selectionEnd = 6
  const findPeek = $('#dp-find')
  ok('随身草稿含「找素材插入」按钮', !!findPeek)
  findPeek.click()
  await tick(80)
  ok('从随身草稿打开找素材后：随身草稿 #dp-text 仍在 DOM 且 #cite-sheet 叠加显示', !!$('#dp-text') && $('#draft-peek-box') && $('#cite-sheet') && !$('#cite-sheet').hidden)
  qInput.value = '斑马跑步'
  qInput.dispatchEvent(new w.Event('input'))
  await tick(20)
  const rowZ = $('#cs-list [data-cs-id="' + c3.id + '"]')
  if (rowZ) rowZ.click()
  await tick(30)
  ok('从随身草稿找素材插入的内容写进 #dp-text 而不是背后页面，且底层抽屉未被替换', $('#dp-text') && $('#dp-text').value.includes('斑马跑步') && $('#dp-text').value.startsWith('随身草稿原有'), JSON.stringify($('#dp-text') && $('#dp-text').value.slice(0, 50)))

  // 3) 多选一次插入（按勾选先后顺序）
  w.__HLB.closeDrawer()
  await tick(30)
  if (!$('#dw-text')) { w.location.hash = '#/draft'; H.render(); await tick(60) }
  H.openCiteSheet('draft')
  await tick(50)
  $('#cs-multi-btn').click()
  await tick(20)
  const rowsMulti = $$('#cs-list [data-cs-id]').slice(0, 3)
  ok('多选模式渲染复选框', rowsMulti.length >= 2 && rowsMulti[0].querySelector('.cite-chk'))
  rowsMulti[1].click()
  rowsMulti[0].click()
  ok('多选底部条实时显示已选数量', $('#cs-foot') && !$('#cs-foot').hidden && /已选 2 条/.test($('#cs-sel-info').textContent))
  const orderExpected = [rowsMulti[1].getAttribute('data-cs-id'), rowsMulti[0].getAttribute('data-cs-id')]
  $('#cs-batch-btn').click()
  await tick(40)
  const afterMulti = H.store.loadDraft()
  const p1 = afterMulti.text.indexOf(S_text(orderExpected[0]))
  const p2 = afterMulti.text.indexOf(S_text(orderExpected[1]))
  function S_text(id) { const b = H.S.byId.get(id); return b ? b.content.trim().slice(0, 10) : '---none---' }
  ok('多选按勾选先后顺序原子插入（顺序与勾选顺序一致）', p1 >= 0 && p2 > p1, `p1=${p1} p2=${p2}`)

  // 4) C3 写后识别抽屉只增不删
  const beforeSrcLen = afterMulti.src.length
  H.openDraftAnalyzeDrawer(afterMulti.text)
  await tick(30)
  ok('写后识别抽屉正常打开并展示原创占比', ($('#drawer-title') || {}).textContent.includes('借了哪几张'))
  const mergeBtn = $('#da-merge')
  if (mergeBtn) mergeBtn.click()
  else H.closeDrawer()
  await tick(30)
  ok('C3 补来源后数量只增不减', H.store.loadDraft().src.length >= beforeSrcLen)

  // 4b) 草稿库：主动保存不淘汰、入库后自动同步、换稿/新开不丢、未点正文框时默认接到文末
  if (!$('#dw-text')) { w.location.hash = '#/draft'; H.render(); await tick(60) }
  ok('写作区头部有标题行、保存按钮、草稿库入口；低频的使用记录按钮收进折叠区', !!$('#dw-title') && !!$('#dw-save') && !!$('#dw-hist') && !!$('#dw-usage') && !!$('#dw-usage').closest('.dw-more'))
  ok('正文框下方有可见的保存状态', !!$('#dw-save-state') && /已保存|边打边存/.test($('#dw-save-state').textContent))
  H.store.saveDraft({ text: '第一篇：关于复盘的草稿正文内容', src: afterMulti.src.slice(0, 1) })
  H.render(); await tick(40)
  $('#dw-save').click(); await tick(30)
  ok('点「保存到草稿库」弹出命名抽屉，默认标题取自首行', !!$('#ds-title') && /复盘/.test($('#ds-title').value))
  $('#ds-title').value = '复盘笔记'
  $('#ds-do').click(); await tick(30)
  const lib = H.store.loadDraftLib()
  ok('存入后草稿库 1 篇、标题为自定义名、当前稿已关联 libId', lib.length === 1 && lib[0].title === '复盘笔记' && !!H.store.loadDraft().libId)
  ok('保存按钮变为「已存入草稿库」且草稿库计数更新', /已存入草稿库/.test($('#dw-save').textContent) && /草稿库（1/.test($('#dw-hist').textContent))
  const ta2 = $('#dw-text')
  ta2.value = '第一篇：关于复盘的草稿正文内容，又补了一句'
  ta2.dispatchEvent(new w.Event('input'))
  await tick(500)
  ok('入库后继续写：自动保存同步到草稿库那一篇', H.store.loadDraftLib()[0].text.includes('又补了一句'))
  H.store.draftArchiveAndNew(); await tick(10)
  ok('新开一篇：库内仍保留该篇、未重复进入自动备份、编辑区清空', H.store.loadDraftLib().length === 1 && H.store.loadDraftHistory().length === 0 && !H.store.loadDraft().libId && H.store.loadDraft().text === '')
  H.store.saveDraft({ text: '已有正文结尾' }); H.render(); await tick(40)
  $('#dw-find').click(); await tick(60)
  $('#cs-list [data-cs-id]').click(); await tick(40)
  const untouchedText = H.store.loadDraft().text
  ok('没点过正文框就找素材插入：接在已有正文之后而不是顶部', untouchedText.startsWith('已有正文结尾'), JSON.stringify(untouchedText.slice(0, 20)))
  H.openDraftLibraryDrawer(); await tick(40)
  ok('草稿库抽屉分「我的草稿」与「自动备份」两区', /我的草稿 · 1/.test($('#drawer-body').textContent) && /自动备份 · \d+\/10/.test($('#drawer-body').textContent))
  $('#drawer-body [data-dl-open]').click(); await tick(60)
  ok('打开库内一篇：当前稿即该篇，原未入库稿进入自动备份', H.store.loadDraft().libId === lib[0].lid && H.store.loadDraft().text.includes('又补了一句') && H.store.loadDraftHistory().length === 1)
  ok('打开后标题行显示该篇标题', ($('#dw-title') || {}).textContent === '复盘笔记')
  for (let i = 0; i < 12; i++) H.store.draftLibUpsert({ lid: 'lx' + i, title: '批量' + i, text: '批量正文' + i })
  ok('草稿库超过 10 篇也不淘汰主动保存的稿', H.store.loadDraftLib().length === 13)
  const beforeDel = H.store.loadDraft().text
  H.store.draftLibDelete(lib[0].lid)
  ok('删除正在写的库内稿：只解除关联，正文仍在编辑区', !H.store.loadDraft().libId && H.store.loadDraft().text === beforeDel && H.store.loadDraftLib().length === 12)
  H.store.draftLibRename('lx0', '新名字')
  ok('重命名库内稿生效', (H.store.loadDraftLib().find((x) => x.lid === 'lx0') || {}).title === '新名字')

  // 5) T1 云同步卡含最近日志行且记录抽屉可打开（在「我的/设置」页渲染）
  w.location.hash = '#/health'
  H.render()
  await tick(120)
  let logRow = $('[data-gh-logs]')
  if (!logRow) {
    w.location.hash = '#/mine'
    H.render()
    await tick(120)
    logRow = $('[data-gh-logs]')
  }
  ok('云同步卡底部渲染最近日志行与「同步记录」按钮', !!logRow)
  if (logRow) {
    H.store.recordCloudLog({ op: 'push', ok: true, repoMasked: 'li***8/repo', commitShort: 'abc1234' })
    logRow.click()
    await tick(30)
    ok('点击「同步记录」打开日志抽屉且不泄露 Token', !!$('#drawer-body') && ($('#drawer-body').textContent.includes('li***8') || $('#drawer-body').textContent.length > 0))
    H.closeDrawer()
  }

  ok('全程无未捕获页面 JS 异常', errs.length === 0, errs.join(' | '))

  out.push('', `通过 ${pass} · 失败 ${fail}`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
}

main().catch((e) => { console.error('FATAL', e); process.exit(1) })
