/* v1_4_ref.cjs —— 2026-12-31 App 引用模式（只存块号不复制原文）回归 */
const path = require('path')
const root = path.resolve(__dirname, '..', 'src')
const { JSDOM } = require('jsdom')
globalThis.window = globalThis
require(path.join(root, 'draft-tools.js'))
const dt = globalThis.HL.draftTools
void JSDOM
let pass = 0, fail = 0
const ok = (name, cond, extra) => { if (cond) { pass++ } else { fail++; console.error('FAIL', name, extra || '') } }

const b = { id: 'hl-1730000000-abcd', title: '目录树与高频工作台的张力', content: '这是一段非常长的原始正文，不应该被塞进草稿文本里。', theme: '思考' }
const token = dt.makeBlockRefToken(b)
ok('引用 token 只含块号与短标题，不含原文', token === '〔引:hl-1730000000-abcd|目录树与高频工作台的张力〕' && !token.includes('原始正文'), token)
ok('识别引用 token', dt.isBlockRefToken(token) === true && dt.isBlockRefToken('普通文字') === false)
const draftText = `开头自己的话\n\n${token}\n\n结尾`
ok('列出引用块号', dt.listBlockRefs(draftText).join(',') === b.id)
const map = new Map([[b.id, b]])
const out = dt.buildDraftExport({ text: draftText, src: [{ id: b.id, refOnly: true, chars: 0 }] }, map, 'plain')
ok('导出/复制时把块号展开为全文', out.includes('这是一段非常长的原始正文') && !out.includes('〔引:'), out)
const outSources = dt.buildDraftExport({ text: draftText, src: [{ id: b.id, refOnly: true, chars: 0 }] }, map, 'sources')
ok('含来源导出带标题和来源清单', outSources.includes('目录树与高频工作台的张力') && /参考来源/.test(outSources))
ok('缺失块导出有明确占位，不崩溃', dt.expandBlockRefs('〔引:hl-gone|x〕', map).includes('引用缺失'))
const fs = require('fs')
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8')
const store = fs.readFileSync(path.join(root, 'store.js'), 'utf8')
ok('卡片菜单有引用模式入口', app.includes('data-m="draftref"') && app.includes('只存块号（省存储）'))
ok('store 提供 draftInsertRef 且来源标记 refOnly', store.includes('function draftInsertRef') && store.includes('refOnly: true'))
console.log(`v1_4_ref: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
