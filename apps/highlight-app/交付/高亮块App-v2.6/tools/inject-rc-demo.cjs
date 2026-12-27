/* v2.6 演示数据注入：给镜像样例补 library.reverseCreation（豆包工作）
 * 用法：node apps/highlight-app/tools/inject-rc-demo.cjs
 * 幂等：每次按当天日期重建近 90 天的创作活跃样例，覆盖旧 reverseCreation。
 */
const fs = require('fs')
const path = require('path')

const sampleDir = path.join(__dirname, '..', 'sample')
const jsonPath = path.join(sampleDir, 'snapshot.json')
const demoPath = path.join(sampleDir, 'snapshot.demo.js')

const snap = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
const dayKey = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const today = new Date(); today.setHours(9, 0, 0, 0)
const dayMs = (back, hour = 10) => {
  const d = new Date(today); d.setDate(today.getDate() - back); d.setHours(hour, 15, 0, 0)
  return d.getTime()
}

const clipDefs = [
  ['强省会如何吸走周边资源', '省会扩张期通过行政级别、财政转移与高铁枢纽三重吸力，把周边地市的人口与产业抽走；但越过门槛后会外溢。', ['区域', '城市', '虹吸'], 'web', 3, 12, 0],
  ['土地财政依赖度', '卖地收入占基金预算比重越高，地方对房价与地价的敏感度越强，也越难主动挤泡沫。', ['财政', '土地'], 'book', 2, 20, 3],
  ['欧盟区域政策的三个工具', '结构基金、凝聚基金与跨境合作项目分别对应落后地区、转型地区与边界协同。', ['欧盟', '方法论'], 'web', 3, 35, 8],
  ['县域城镇化的消费侧', '县城房价低、通勤短，但就业密度不足；消费升级往往先发生在教育与医疗支出。', ['县域', '消费'], 'note', 2, 28, 5],
  ['双层制大都市区政府', '都市区层负责交通、水务与规划统筹，基层市镇保留社区服务；关键在于税收分成与代表权。', ['大都市区', '治理'], 'web', 2, 40, 14],
  ['郑州规划的多中心叙事', '从单中心摊大饼转向主城—航空港—副城联动，真正的瓶颈是跨区通勤与产业分工。', ['郑州', '规划'], 'clip', 1, 55, 1],
  ['转移支付的横向公平', '一般性转移支付补财力缺口，专项转移支付绑定向任务；地方真正缺的是可自主支配的财力。', ['财政', '转移支付'], 'book', 2, 18, 2],
  ['高铁枢纽的虹吸与溢出', '枢纽建设前期强化中心城市集聚，后期在通勤半径内推动制造环节外迁。', ['交通', '城市'], 'web', 1, 60, 6],
  ['地方债的期限错配', '用短期融资支撑长周期基建，一旦土地出让金下滑，付息压力先于本金显现。', ['财政', '风险'], 'note', 2, 45, 9],
  ['欧洲现代地方分权', '法德路径不同：法国靠中央派出机构与契约，德国靠联邦州与市镇自治传统。', ['欧盟', '制度'], 'book', 1, 70, 16],
  ['诺斯替神话与空间想象', '把世界分成可知的中心与不可知的外围，常被借用来描述资本与信息的流向。', ['文化', '隐喻'], 'clip', 1, 80, 21],
  ['城市资源配置的取舍', '土地、学位与轨道线位一旦锁定，调整成本极高；规划的本质是提前暴露取舍。', ['规划', '取舍'], 'web', 1, 65, 11],
]
const artDefs = [
  ['从虹吸到溢出：大都市圈的第二阶段', '当中心城区地价与通勤成本越过临界点，制造与物流会沿轨道向外迁移；此时都市区层要做的是跨区协调而不是继续抢项目。', ['作品', '城市'], 3, false, false, 2, 0],
  ['县域财政三问提纲', '一问钱从哪来，二问事由谁定，三问人往哪去。', ['提纲', '县域'], 0, false, true, 6, null],
  ['地方债风险备忘', '把期限错配、土地依赖与隐性担保放在同一张表里看，风险排序会更清楚。', ['财政', '风险'], 2, false, false, 14, 4],
  ['区域政策工具箱', '结构基金 / 凝聚基金 / 跨境合作三件套，加一页适用条件对照表。', ['模板', '欧盟'], 1, true, false, 24, 7],
  ['城市取舍清单', '每条轨道、每个学位、每块产业用地，都写清「换来了什么、放弃了什么」。', ['模板', '规划'], 1, true, false, 30, 13],
  ['郑州多中心观察', '主城—航空港—副城之间，真正的黏合剂是跨区通勤与公共服务均等化。', ['郑州', '观察'], 0, false, false, 9, 1],
]
const items = []
let id = 0
const add = (it) => { items.push({ id: it.id, kind: it.kind, title: it.title, text: it.text, tags: it.tags, source: it.source, url: '', useCount: it.useCount, templateUseCount: it.templateUseCount, isDraft: it.isDraft, isTemplate: it.isTemplate, createdAt: new Date(it.createdAt).toISOString(), lastUsedAt: it.lastUsedAt ? new Date(it.lastUsedAt).toISOString() : '', renderPath: '' }) }
for (const [title, text, tags, source, useCount, createdBack, lastBack] of clipDefs) {
  add({ id: 'demo-clip-' + (++id), kind: 'clip', title, text, tags, source, useCount, templateUseCount: 0, isDraft: false, isTemplate: false, createdAt: dayMs(createdBack, 10 + (id % 6)), lastUsedAt: lastBack == null ? null : dayMs(lastBack, 15 + (id % 4)) })
}
let aid = 0
const templateUseOf = (title) => (/区域政策/.test(title) ? 5 : 4)
for (const [title, text, tags, useCount, isTemplate, isDraft, createdBack, lastBack] of artDefs) {
  const tpl = isTemplate ? templateUseOf(title) : 0
  add({ id: 'demo-art-' + (++aid), kind: 'artifact', title, text, tags, source: '', useCount, templateUseCount: tpl, isDraft, isTemplate, createdAt: dayMs(createdBack, 11 + (aid % 5)), lastUsedAt: lastBack == null ? null : dayMs(lastBack, 16) })
}
const clips = items.filter((x) => x.kind === 'clip').length
const artifacts = items.filter((x) => x.kind === 'artifact').length
const drafts = items.filter((x) => x.isDraft).length
const templates = items.filter((x) => x.isTemplate).length
const totalUses = items.reduce((n, x) => n + (x.useCount || 0), 0)
const templateUses = items.reduce((n, x) => n + (x.templateUseCount || 0), 0)
const dailyMap = new Map()
const bump = (ms, field) => {
  if (!ms) return
  const k = dayKey(ms)
  if (!dailyMap.has(k)) dailyMap.set(k, { date: k, clips: 0, artifacts: 0, used: 0 })
  dailyMap.get(k)[field]++
}
for (const it of items) {
  bump(Date.parse(it.createdAt), it.kind === 'artifact' ? 'artifacts' : 'clips')
  if (it.useCount > 0 && it.lastUsedAt) bump(Date.parse(it.lastUsedAt), 'used')
}
const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date))
const rc = { available: true, clips, artifacts, drafts, templates, totalUses, templateUses, updatedAt: dayMs(0, 8), daily, items }

if (!snap.library || typeof snap.library !== 'object') throw new Error('sample/snapshot.json 缺少 library')
snap.library.reverseCreation = rc
fs.writeFileSync(jsonPath, JSON.stringify(snap, null, 2) + '\n')
const demo = '/* 演示快照内嵌版：file:// 双击入口页时 fetch 读不到本地 JSON，由它兜底。源：snapshot.json（豆包工作） */\n' +
  'window.__HLB_DEMO_SNAPSHOT__ = ' + JSON.stringify(snap) + ';\n'
fs.writeFileSync(demoPath, demo)
console.log(JSON.stringify({ clips, artifacts, drafts, templates, totalUses, templateUses, dailyDays: daily.length, items: items.length }))