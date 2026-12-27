#!/usr/bin/env node
/**
 * v2_6_grow_heat.cjs —— 高亮块 App v2.6 验收（jsdom）
 * 验证：镜像反向创作摘要 / 养成页围绕反向创作中心的创作树与 6 条里程碑 /
 *       侧栏热力精简 / 日历热力摘录+创作双数据源 / 无反向创作数据的降级 / 样式纪律 / 无运行时报错
 * 用法：node verify/v2_6_grow_heat.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) { console.error('需要 jsdom'); process.exit(2) }
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, {
  url: 'https://hlb.test/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const w = dom.window
const d = w.document
w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.URL.revokeObjectURL = () => { }
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => {
  if (d.readyState === 'complete') return r()
  w.addEventListener('load', r)
})
async function goHash(h) { w.location.hash = h; await tick(30) }
const numOf = (s) => Number(String(s || '').replace(/[^\d.]/g, '')) || 0
const text = (s) => ($(s) ? $(s).textContent.replace(/\s+/g, ' ').trim() : '')

;(async () => {
  await wait()
  await tick(30)
  const rawSnapText = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(rawSnapText, 'snapshot.json')
  await tick(60)
  const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
  const appText = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const jumpText = fs.readFileSync(path.join(HERE, 'src', 'jump.js'), 'utf8')

  head('一、镜像契约与深链入口')
  const raw = JSON.parse(rawSnapText)
  const rc = raw.library && raw.library.reverseCreation
  ok('样例快照带 library.reverseCreation', !!rc && rc.available === true)
  ok('反向创作五项计数齐全', rc && rc.clips === 12 && rc.artifacts === 6 && rc.drafts === 1 && rc.templates === 2 && rc.totalUses === 28 && rc.templateUses === 9,
    rc ? `${rc.clips}/${rc.artifacts}/${rc.drafts}/${rc.templates}/${rc.totalUses}/${rc.templateUses}` : '无')
  ok('按日活跃 daily 非空且字段完整', Array.isArray(rc.daily) && rc.daily.length >= 5 && rc.daily.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.date) && Number.isFinite(x.clips) && Number.isFinite(x.artifacts) && Number.isFinite(x.used)))
  ok('精选条目 items 带 kind/title/tags', Array.isArray(rc.items) && rc.items.length === 18 && rc.items.every((x) => x.kind && x.title && Array.isArray(x.tags)))
  ok('jump.js 导出 viewUrl 且产出 obsidian://workbench 深链', /viewUrl/.test(jumpText) && typeof w.HL.jump.viewUrl === 'function'
    && w.HL.jump.viewUrl('测试库', 'open-reverse-creation') === 'obsidian://workbench?action=open-reverse-creation&vault=' + encodeURIComponent('测试库'),
    w.HL.jump && typeof w.HL.jump.viewUrl === 'function' ? w.HL.jump.viewUrl('测试库', 'open-reverse-creation') : '无')
  ok('插件侧已注册 workbench 协议（源码核对；交付副本无插件源码时跳过）', (() => {
    const mainPath = path.join(HERE, '..', '..', 'src', 'main.ts')
    if (!fs.existsSync(mainPath)) return true
    const main = fs.readFileSync(mainPath, 'utf8')
    return /registerObsidianProtocolHandler\("workbench"/.test(main) && /open-reverse-creation/.test(main)
  })())

  head('二、养成页：围绕反向创作中心的创作树')
  await goHash('#/grow')
  ok('养成页渲染且树 SVG 保留', !!$('.grow') && $$('#gh-avatar .tree-svg').length === 1 && !$('#gh-avatar .pet-svg'))
  ok('树有叶簇（不是空壳）', $$('#gh-avatar .tree-leaf').length >= 2, `${$$('#gh-avatar .tree-leaf').length} 簇`)
  ok('标题为我的创作树 + 阶段眉标', /我的创作树/.test(text('.gh-main h2')) && /种子|初芽|嫩苗|小树|抽枝|茂叶|花苞|开花|结果|成荫/.test(text('.gh-eyebrow')))
  ok('旧浇水按钮与旧规则墙已收掉', !$('#gh-touch') && !$('#tree-note') && !$('.grow-rules') && !/function treeWater\(/.test(appText))
  ok('养分进度条与下一阶段文案', /养分/.test(text('.gh-prog')) && /(距「.+」还差 \d+ 养分|已满级)/.test(text('.gh-prog')), text('.gh-prog').slice(0, 60))
  ok('主按钮打开反向创作中心 + 次按钮翻阅', /打开反向创作中心/.test(text('.gz-actions')) && !!$('.gz-actions .gz-btn.primary'))
  const stats = $$('.gz-stats .gh-stat').map((e) => e.textContent.replace(/\s+/g, ' ').trim())
  ok('五格统计：素材/作品/模板/复用/已读', stats.length === 5 && ['素材', '作品', '模板', '复用', '已读'].every((k, i) => stats[i].includes(k)), stats.join(' | '))
  ok('统计数字来自镜像摘要', /素材\s*12/.test(stats[0]) && /作品\s*6/.test(stats[1]) && /模板\s*2/.test(stats[2]) && /复用\s*28/.test(stats[3]), stats.slice(0, 4).join(' | '))
  const stepTxt = $$('.gz-step').map((e) => e.textContent.replace(/\s+/g, ' ').trim())
  ok('创作链路四段齐全', stepTxt.length === 4 && ['素材入库', '草稿', '模板', '作品'].every((k, i) => stepTxt[i].includes(k)), stepTxt.join(' | '))
  ok('链路四段数值与镜像一致', $$('.gz-step-meta b').map((e) => e.textContent.trim()).join('/') === '12/1/2/6', $$('.gz-step-meta b').map((e) => e.textContent.trim()).join('/'))
  ok('双栏速览：值得再用的素材 + 最近作品', $$('.gz-duo .gz-panel').length === 2 && /值得再用的素材/.test(text('.gz-duo')) && /最近作品/.test(text('.gz-duo')))
  const clipPanel = $$('.gz-duo .gz-panel')[0] ? $$('.gz-duo .gz-panel')[0].textContent : ''
  const workPanel = $$('.gz-duo .gz-panel')[1] ? $$('.gz-duo .gz-panel')[1].textContent : ''
  ok('素材栏按复用热度给出高复用素材', /强省会如何吸走周边资源/.test(clipPanel) && /复用 3/.test(clipPanel), clipPanel.slice(0, 80))
  ok('作品栏给出最近作品与草稿', /从虹吸到溢出/.test(workPanel) && /县域财政三问提纲/.test(workPanel) && /草稿/.test(workPanel), workPanel.slice(0, 260))
  ok('条目带类型徽标（素材/作品/草稿）', ['素材', '草稿', '作品'].every((k) => $$('.gz-badge').some((b) => b.textContent.trim() === k)), $$('.gz-badge').map((b) => b.textContent.trim()).join(','))
  ok('快捷入口按钮挂在条目/底部（>=3）', $$('[data-grow-rc-open]').length >= 3, `${$$('[data-grow-rc-open]').length} 个`)
  ok('页脚说明只读同步口径', /只读同步/.test(text('.gz-rc-foot')) && /不会改动你的素材库/.test(text('.gz-foot-note')))
  ok('里程碑精简为 6 条且不再分组', $$('.ach-card').length === 6 && $$('.ach-grp').length === 0, `${$$('.ach-card').length} 条`)
  const doneIds = $$('.ach-card.done').map((e) => e.getAttribute('data-id'))
  ok('创作侧里程碑已按演示数据点亮', ['first-clip', 'first-use', 'first-work', 'first-template'].every((id) => doneIds.includes(id)), doneIds.join(','))
  ok('里程碑进度条有真实宽度', $$('.ach-bar i').length === 6 && $$('.ach-bar i').every((i) => /width:\d+%/.test(i.getAttribute('style') || '')))
  ok('养成页已无旧桌宠浮层', !$('#pet') && !$('#pet-body') && !$('#pet-bubble'))

  head('三、侧栏热力：摘要精简 + 空态说明')
  const tagsBtn = $('#btn-tags')
  if (tagsBtn) tagsBtn.click()
  await tick(80)
  ok('侧栏热力渲染', !!$('.rail-heat') && !!$('.rh-head'))
  ok('收掉旧长提示 rh-note 与拥挤小字', !$('.rh-note') && !$('.rh-sub'))
  ok('v2.7 四格指标：块数 / 活跃天 / 连续天 / 峰值', $$('.rh-metric').length === 4 && /块数/.test(text('.rh-metrics')) && /活跃天/.test(text('.rh-metrics')) && /连续天/.test(text('.rh-metrics')) && /峰值/.test(text('.rh-metrics')))
  ok('口径行保留「按块创建时间」', /按块创建时间/.test(text('.rh-sum')), text('.rh-sum').slice(0, 70))
  ok('本月为空时直接说明并引导近 12 周', !$('.rh-empty-tip') || /本月还没有新增/.test($('.rh-empty-tip').textContent), $('.rh-empty-tip') ? $('.rh-empty-tip').textContent : '本月有数据')
  ok('切换按钮仍在', !!$('[data-heatmode="12w"]'))
  $('[data-heatmode="12w"]').click()
  await tick(60)
  ok('近 12 周：12 列堆叠柱 + 块数/活跃指标', $$('.rh-wn').length === 12 && $$('.rh-wk .rh-seg').length === 84 && /\d+/.test(text('.rh-metrics')) && /按块创建时间/.test(text('.rh-sum')), text('.rh-metrics').replace(/\s+/g, ' ').slice(0, 70))
  ok('近 12 周口径单一（不再重复起止日期段）', !/\d{2}\/\d{2} – \d{2}\/\d{2}/.test(text('.rh-sum')))
  $('[data-heatmode="month"]').click()
  await tick(50)

  head('四、日历热力：摘录 / 创作双数据源')
  await goHash('#/calendar')
  const heatBtn = $('[data-mode="heat"]')
  if (heatBtn) { heatBtn.click(); await tick(60) }
  ok('切入热力模式', !!$('.heat'))
  ok('头部有两个数据源按钮且默认摘录', $$('.cal-src button').length === 2 && /摘录热力/.test(text('[data-heatsource="read"]'))
    && $('[data-heatsource="read"]').classList.contains('on'), text('.cal-src'))
  ok('摘录热力标题 + 一年足迹', /近一年热力/.test(text('.cal-title')) && /一年足迹/.test(text('.cm-eyebrow')))
  ok('摘录热力 365+ 格且有上色日期', $$('.hm-cell[data-day]').length >= 365 && $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4').length > 0,
    `${$$('.hm-cell[data-day]').length} 格 / ${$$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4').length} 上色`)
  ok('年度三指标仍在', $$('.cm-year .cm-metrics b').length === 3)
  const readCell = $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4')[0]
  readCell.click(); await tick(50)
  ok('摘录模式点格仍出当日高亮面板', $$('.cal-daybar').length === 1 && !$('.cm-day-rc'))
  $('[data-calclose]').click(); await tick(40)

  const createBtn = $('[data-heatsource="create"]')
  ok('存在创作热力切换按钮', !!createBtn)
  createBtn.click(); await tick(60)
  ok('切到创作热力：标题与按钮态', /近一年创作热力/.test(text('.cal-title')) && $('[data-heatsource="create"]').classList.contains('on')
    && /创作足迹/.test(text('.cm-eyebrow')))
  ok('创作热力口径写明次创作动作', /次创作动作/.test(text('.cm-big')) && /素材入库 \/ 作品 \/ 复用/.test(text('.cm-foot')), text('.cm-foot').slice(0, 80))
  ok('创作热力仍有 365+ 格且按创作活跃上色', $$('.hm-cell[data-day]').length >= 365 && $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4').length > 0,
    `${$$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4').length} 上色`)
  ok('创作热力有独立图例/提示口径', /素材入库、作品与复用/.test(text('.cal-tip')))
  const createCell = $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4')[0]
  createCell.click(); await tick(60)
  ok('创作模式点格出创作当日面板', $$('.cm-day-rc').length === 1 && $$('.rc-day-stats span').length === 3 && $$('.cal-daybar').length === 1)
  ok('创作当日面板列出素材/作品/复用三项', /素材入库/.test(text('.rc-day-stats')) && /作品/.test(text('.rc-day-stats')) && /复用/.test(text('.rc-day-stats')), text('.rc-day-stats'))
  ok('能匹配到当日创作条目（带类型徽标）', $$('.rc-day-item').length >= 1 && /素材|作品|草稿|模板/.test(text('.rc-day-items')), `${$$('.rc-day-item').length} 条`)
  ok('面板提供打开反向创作中心入口', /打开反向创作中心/.test(text('.cm-day-rc .cal-daybar')))
  $('[data-calclose]').click(); await tick(40)
  ok('关闭创作面板后仍在创作热力', /近一年创作热力/.test(text('.cal-title')))

  $('[data-heatsource="read"]').click(); await tick(60)
  ok('切回摘录热力恢复一年足迹', /近一年热力/.test(text('.cal-title')) && /块高亮/.test(text('.cm-big')))
  $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4')[0].click(); await tick(50)
  ok('切回后点格仍为摘录面板', $$('.cal-daybar').length === 1 && !$('.cm-day-rc'))
  $('[data-calclose]').click(); await tick(30)
  $('[data-mode="grid"]').click(); await tick(60)
  ok('可切回月历', !!$('.cal-grid'))

  head('五、降级：旧快照没有 reverseCreation 时不报错')
  const oldSnap = JSON.parse(rawSnapText)
  delete oldSnap.library.reverseCreation
  w.__HLB.ingestText(JSON.stringify(oldSnap), 'snapshot-old.json')
  await tick(60)
  await goHash('#/grow')
  ok('养成页渲染且提示未同步', !!$('.gz-rc-empty') && /反向创作中心还没同步到快照/.test(text('.gz-rc-empty')) && $$('.gz-steps.is-idle .gz-step').length === 4, text('.gz-rc-empty').slice(0, 70))
  ok('空态仍保留打开反向创作中心入口', /打开反向创作中心/.test(text('.gz-rc-empty')))
  ok('无数据时统计归零但仍渲染', $$('.gz-stats .gh-stat').length === 5 && /素材\s*0/.test(text('.gz-stats')))
  await goHash('#/calendar')
  if ($('[data-mode="heat"]')) { $('[data-mode="heat"]').click(); await tick(60) }
  $('[data-heatsource="create"]').click(); await tick(60)
  ok('创作热力缺数据时出说明条且网格仍在', !!$('.heat-rc-missing') && /反向创作数据/.test(text('.heat-rc-missing')) && $$('.hm-cell[data-day]').length >= 365, text('.heat-rc-missing').slice(0, 60))
  ok('缺数据时年度卡显示零值与空态文案', /0\s*次创作动作/.test(text('.cm-big')) && /还没有创作记录/.test(text('.cm-foot')))
  $('[data-heatsource-open]').click(); await tick(30)

  head('六、样式纪律与版本')
  const marker = css.indexOf('v2.6 · 创作养成')
  const v26 = css.slice(css.lastIndexOf('/*', marker)).replace(/\/\*[\s\S]*?\*\//g, '')
  ok('v2.6 样式块存在', !!v26 && v26.length > 2000, `${v26.length} 字符`)
  ok('v2.6 样式无 !important', !/!important/.test(v26))
  ok('v2.6 覆盖创作树 / 链路 / 双栏 / 里程碑 / 双源热力 / 移动端', ['.gz-hero', '.gz-steps', '.gz-duo', '.gz-miles', '.cal-src', '.rc-day-item', '.heat-rc-missing', '@media (max-width:720px)'].every((k) => v26.includes(k)))
  ok('版本已升 v2.8+ 且 SW 缓存同版本', /const SW_VER = 'v(?:2\.(?:8|9)|[3-9]\.\d+)/.test(appText) && /hlb-shell-v(?:2\.(?:8|9)|[3-9]\.\d+)/.test(fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')))
  ok('养成页说明不写回镜像（只读）', /只读同步/.test(appText) && !/reverse-creation\.json'/.test(appText.replace(/读取/g, '')))
  ok('运行期无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})