/**
 * v1_channel.cjs —— 「频道」视图防回归（v1.1）
 * 覆盖：QQ 频道式两级结构 / 三来源 / 三出口 / 本机存储 / 数据包分组 / 镜像零写入
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

let JSDOM
try { JSDOM = require('jsdom').JSDOM } catch (e) {
  console.error('需要 jsdom'); process.exit(2)
}

const html0 = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
let html = html0.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
const snapText = fs.readFileSync(SNAP, 'utf8')
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const chSrc = fs.readFileSync(path.join(HERE, 'src', 'channel.js'), 'utf8')
const storeSrc = fs.readFileSync(path.join(HERE, 'src', 'store.js'), 'utf8')
const packSrc = fs.readFileSync(path.join(HERE, 'src', 'pack.js'), 'utf8')
const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')

function makeDom() {
  return new JSDOM(html, {
    url: 'https://hlb.test/?nodemo=1',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.Element.prototype.scrollIntoView = function () { }
      window.scrollTo = function () { }   // jsdom 没实现，频道重渲染会保留滚动位置
      if (!window.URL.createObjectURL) window.URL.createObjectURL = () => 'blob:stub'
      if (!window.URL.revokeObjectURL) window.URL.revokeObjectURL = () => { }
      // 假原生桥：只在被调用时记账，任何写类方法都会让红线断言变红
      window.__nativeCalls = []
      window.__HLBNative = {
        call(method, payload, id) {
          window.__nativeCalls.push(method)
          try { window.__HLBBridge.resolve(id, true, method === 'getState' ? '{"authorized":false}' : '{}') } catch (e) { /* 忽略 */ }
        },
      }
    },
  })
}

;(async () => {
  head('① 静态结构：两级路由 / 三来源 / 三出口 / 版本')
  ok('HTML 在 app.js 前加载 channel.js', html0.indexOf('src/channel.js') > 0 && html0.indexOf('src/channel.js') < html0.indexOf('src/app.js'))
  ok('SW 预缓存含 channel.js', /'\.\/src\/channel\.js'/.test(swSrc))
  ok('版本不低于 v1.1 且 SW 同版', (() => { const { readVersion, isAtLeast } = require('./version.cjs'); const r = readVersion(HERE); return r.ver === r.cache && isAtLeast(r.ver, 'v1.1') })())
  ok('TABS 含 channel', /const TABS = \[[\s\S]{0,400}'channel'[\s\S]{0,400}\]/.test(appSrc))
  ok('NAV_GROUPS 有频道入口', /key: 'channel', icon: 'channel', label: '频道'/.test(appSrc))
  ok('parseHash 解析两级 #/channel/<id>', /seg\[0\] === 'channel'[\s\S]{0,160}chId:/.test(appSrc))
  ok('renderTab 分发到频道页', /tab === 'channel'\) return renderChannelPage/.test(appSrc))
  ok('频道内返回先退到列表', /k\.kind === 'channel' && k\.id\) \{ go\('#\/channel'\)/.test(appSrc))
  ok('列表页有两级导航', /data-chnav=/.test(appSrc) && /data-chback=/.test(appSrc))
  ok('列表有稍后快捷入口', /data-chlaterlist=/.test(appSrc))
  ok('分区是 全部 / 未读 / 稍后', /\[\['all', '全部'\], \['unread', '未读'\], \['later', '稍后'\]\]/.test(appSrc))
  ok('三出口齐全：打开 / 稍后 / 不再推荐', /data-chopen=/.test(appSrc) && /data-chlater=/.test(appSrc) && /data-chmute=/.test(appSrc))
  ok('打开会标已读并从稍后移除', /store\.markRead\(bid, true\)[\s\S]{0,120}ch\.unmarkLater\(bid\)/.test(appSrc))
  ok('三种来源统一走 evaluate', /deriveAuto\(pool\)/.test(appSrc) && /ch\.evaluate\(def, pool/.test(appSrc))
  ok('基础池只排除归档，不叠全局筛选', /all\.filter\(\(b\) => !store\.isArchived/.test(appSrc))
  ok('今日工作台有稍后待读', /频道「稍后」待读/.test(appSrc))

  head('② 红线：只写本机 4 键，不碰镜像 / 插件侧')
  for (const [name, key] of [
    ['定义', 'hlb:channel:defs'], ['稍后', 'hlb:channel:later'],
    ['不再推荐', 'hlb:channel:mute'], ['UI 状态', 'hlb:channel:state'],
  ]) ok(`${name}键名固定：${key}`, chSrc.includes("'" + key + "'"))
  ok('频道模块不调用 saveSnapshot / clearAll 快照', !/saveSnapshot|loadSnapshot|clearAllSnapshot/.test(chSrc))
  ok('频道模块不出现快照键常量', !/hlb:snap:/.test(chSrc))
  ok('频道模块没有文件路径 / 插件字段写入', !/filePath|frontmatter|snapshot\.json/.test(chSrc))
  ok('pack 白名单自动收 hlb: 前缀', /PREFIXES = \[[^\]]*'hlb:'/.test(packSrc))
  ok('pack 有「频道」分组', /key: 'channel', name: '频道订阅与标记'/.test(packSrc) && /startsWith\('hlb:channel:'\)/.test(packSrc))
  ok('clearAll 会清频道数据', /globalThis\.HL\.channel/.test(storeSrc) && /\.clearAll\(\)/.test(storeSrc))
  const chStart = css.indexOf('频道视图 · v1.1')
  const chEnd = css.indexOf('/* ═══', chStart + 40)
  const cssSeg = css.slice(chStart, chEnd > chStart ? chEnd : undefined)
  ok('新增样式全走主题变量', /var\(--panel\)/.test(cssSeg) && /var\(--text\)/.test(cssSeg) && !/#[0-9a-fA-F]{6}/.test(cssSeg))
  // 注释里会写「无 position:fixed」，断言只看声明，不误伤说明文字
  ok('无浮层 / 无横向滚动', !/position\s*:\s*fixed\s*[;}]/.test(cssSeg) && !/overflow-x\s*:\s*auto/.test(cssSeg))
  ok('触摸目标 ≥44px', /\.ch-row\{[^}]*min-height:60px/.test(cssSeg) && /\.ch-act\{[^}]*min-height:44px/.test(cssSeg) && /\.ch-tab\{[^}]*min-height:44px/.test(cssSeg))
  ok('手机优先 + 宽屏自适应', /@media\(max-width:420px\)/.test(cssSeg) && /@media\(min-width:760px\)/.test(cssSeg))
  ok('彩色只做描边，不做写死底色', /border-left:3px solid hsl\(var\(--chh/.test(cssSeg))

  head('③ 数据层：派生 / 求值 / 过期 / 排序 / 清空')
  const mem = {}
  global.localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v) },
    removeItem: (k) => { delete mem[k] },
    key: (i) => Object.keys(mem)[i],
    get length() { return Object.keys(mem).length },
  }
  require(path.join(HERE, 'src', 'channel.js'))
  const ch = globalThis.HL.channel
  const blocks = [
    { id: 'a', theme: '联邦', tags: ['联邦/议会'], content: 'x'.repeat(300), createdAt: '2026-11-20T10:00:00Z' },
    { id: 'b', theme: '联邦', tags: ['联邦/法律'], content: 'y'.repeat(100), createdAt: '2026-11-19T10:00:00Z' },
    { id: 'c', theme: '联邦', tags: ['联邦/历史'], content: 'z'.repeat(900), createdAt: '2026-11-18T10:00:00Z' },
    { id: 'd', theme: '帝国', tags: ['帝国/史'], content: 'w'.repeat(200), createdAt: '2026-11-17T10:00:00Z' },
  ]
  const auto = ch.deriveAuto(blocks)
  ok('主题 / 标签自动派生', auto.some((d) => d.id === 'th:联邦') && auto.some((d) => d.id === 'tg:联邦'))
  ok('少于 3 块不生成自动频道', !auto.some((d) => d.id === 'th:帝国'), auto.map((d) => d.id).join(','))
  const fake = { isRead: (id) => id === 'b', likeLevel: (id) => (id === 'c' ? 2 : 0) }
  const def = { id: 'test', rules: [{ field: 'theme', op: 'eq', value: '联邦' }] }
  ok('规则求值按主题命中 3 条', ch.evaluate(def, blocks, { store: fake }).map((b) => b.id).join(',') === 'a,b,c')
  ok('未读分区只留未读', ch.evaluate(def, blocks, { store: fake, section: 'unread' }).map((b) => b.id).join(',') === 'a,c')
  ok('点选值候选来自真实数据', ch.valuesFor('theme', blocks, fake).some((v) => v.value === '联邦'))
  const seed = ch.todaySeed()
  ok('当天洗牌稳定', ch.sortBlocks(blocks, 'shuffle', seed).map((b) => b.id).join(',') === ch.sortBlocks(blocks, 'shuffle', seed).map((b) => b.id).join(','))
  ok('字数 / 时间字段按数字判定', ch.evaluate({ rules: [{ field: 'len', op: 'eq', value: '800' }] }, blocks, { store: fake }).map((b) => b.id).join(',') === 'c')
  const t = Date.now()
  mem[ch.LATER_KEY] = JSON.stringify({ old: t - 1000, fresh: t + 100000 })
  const later = ch.laterOf(t)
  ok('稍后 7 天过期会清掉', !later.old && !!later.fresh)
  mem[ch.MUTE_KEY] = JSON.stringify({ test: { old: t - 1000, fresh: t + 100000 } })
  const mutedNow = ch.muteOf('test', t)
  ok('不再推荐 30 天过期会清掉', !mutedNow.old && !!mutedNow.fresh)
  ch.mute('test', 'a', 30)
  ok('mute 后频道内不再出现这条', ch.evaluate(def, blocks, { store: fake, channelId: 'test' }).map((b) => b.id).join(',') === 'b,c')
  ok('mute 不写已读 / 喜欢', !('hl-read:a' in mem) && !('hl-like:a' in mem))
  ch.clearAll()
  ok('clearAll 清掉全部频道键', [ch.DEFS_KEY, ch.LATER_KEY, ch.MUTE_KEY, ch.STATE_KEY].every((k) => !(k in mem)))

  head('④ jsdom 集成：列表 → 频道内 → 三出口 → 自建 → 镜像零写入')
  const dom = makeDom()
  const w = dom.window, d = w.document
  const errors = []
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(60)
  w.__HLB.ingestText(snapText, 'snapshot.json')
  await tick(90)
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const snapBefore = Object.keys(w.localStorage).filter((k) => k.startsWith('hlb:snap')).sort().map((k) => k + '=' + w.localStorage.getItem(k)).join('|')
  const shaBefore = w.__HLB.S.sha
  w.__nativeCalls.length = 0

  w.location.hash = '#/channel'; await tick(60)
  ok('频道列表渲染', !!$('.ch') && !$('.ch-inner'))
  ok('自动频道按三组展示', $$('.ch-sec h3').length >= 4 && /主题 · 自动/.test($('.ch').textContent) && /标签 · 自动/.test($('.ch').textContent))
  ok('列表项有未读角标或条数', $$('.ch-row').length >= 7, `${$$('.ch-row').length} 个频道`)
  const row = $$('.ch-row')[0]
  const defId = row.getAttribute('data-chnav')
  row.click(); await tick(60)
  ok('点频道进两级内页', /#\/channel\//.test(w.location.hash) && !!$('.ch-inner'), w.location.hash)
  ok('帖子流卡片出现', $$('.ch-post').length > 0, `${$$('.ch-post').length} 条`)
  ok('每卡三个出口', !!$('[data-chopen]') && !!$('[data-chlater]') && !!$('[data-chmute]'))
  const innerHash = w.location.hash
  const laterBtn = $$('[data-chlater]')[0]
  const laterId = laterBtn.getAttribute('data-chlater')
  laterBtn.click(); await tick(40)
  const laterMap = JSON.parse(w.localStorage.getItem('hlb:channel:later') || '{}')
  ok('稍后写本机键', !!laterMap[laterId], laterId)
  w.location.hash = '#/home'; await tick(50)
  ok('稍后进今日工作台待办', /频道「稍后」待读/.test($('.home').textContent))
  w.location.hash = '#/channel'; await tick(50)
  ok('列表出现稍后快捷入口', !!$('[data-chlaterlist]'))
  w.location.hash = innerHash; await tick(60)
  ok('返回频道内仍看得到稍后标记', !!$('[data-chlater].on'))

  const muteBtn = $$('[data-chmute]').find((b) => b.getAttribute('data-chmute') !== laterId)
  const muteId = muteBtn && muteBtn.getAttribute('data-chmute')
  if (muteBtn) { muteBtn.click(); await tick(40) }
  const muteMap = JSON.parse(w.localStorage.getItem('hlb:channel:mute') || '{}')
  ok('不再推荐按频道分开记', !!(muteMap[decodeURIComponent(defId)] || {})[muteId], `${defId} / ${muteId}`)
  ok('不再推荐有撤销入口', !!$('[data-chunmuteall]'))

  const secLater = $('[data-chsec="later"]')
  secLater.click(); await tick(50)
  ok('稍后分区只留标过的卡', $$('.ch-post').length === 1 && $$('[data-chopen]')[0].getAttribute('data-chopen') === laterId)
  const openBtn = $('[data-chopen]')
  openBtn.click(); await tick(60)
  ok('打开细读进详情', /#\/block\//.test(w.location.hash))
  ok('打开后标记本机已读', w.HL.store.isRead(laterId))
  const afterOpen = JSON.parse(w.localStorage.getItem('hlb:channel:later') || '{}')
  ok('打开后从稍后销掉', !afterOpen[laterId])
  w.location.hash = innerHash; await tick(50)

  w.location.hash = '#/channel'; await tick(50)
  $$('[data-cheditor]')[0].click(); await tick(40)
  ok('自建分类面板能展开', !!$('#ch-editor'))
  const fieldBtn = $$('[data-chfield]').find((b) => b.getAttribute('data-chfield') === 'theme')
  fieldBtn.click(); await tick(30)
  const valBtn = $$('[data-chvalue]')[0]
  const chosen = valBtn && valBtn.getAttribute('data-chvalue')
  if (valBtn) valBtn.click()
  await tick(30)
  ok('点选条件变成规则 chip', !!$('.ch-rule'), chosen)
  $('#ch-name').value = '回归自建频道'
  $('[data-chsave]').click(); await tick(60)
  const defs = JSON.parse(w.localStorage.getItem('hlb:channel:defs') || '[]')
  ok('自建分类只落本机 defs 键', defs.some((x) => x.name === '回归自建频道'))
  ok('新建后进到自己的频道', /#\/channel\/cu(%3A|:)/.test(w.location.hash) && !!$('.ch-inner'), `${w.location.hash} inner:${!!$('.ch-inner')}`)
  const delBtn = $('[data-chdel]')
  delBtn.click(); await tick(30)
  ok('删除自建频道要二次确认', /确认删除/.test($('[data-chdel]').textContent))
  $('[data-chdel]').click(); await tick(50)
  ok('确认后只删本机分类', !JSON.parse(w.localStorage.getItem('hlb:channel:defs') || '[]').some((x) => x.name === '回归自建频道'))

  const snapAfter = Object.keys(w.localStorage).filter((k) => k.startsWith('hlb:snap')).sort().map((k) => k + '=' + w.localStorage.getItem(k)).join('|')
  ok('快照本机副本一字未动', snapBefore === snapAfter)
  ok('已载入快照指纹没变', w.__HLB.S.sha === shaBefore)
  const badNative = w.__nativeCalls.filter((m) => /^(write|save|set|put|archive|tag|update)/i.test(m))
  ok('原生桥零写入调用', badNative.length === 0, badNative.join(','))
  ok('集成层没有未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | '))
  dom.window.close()

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
