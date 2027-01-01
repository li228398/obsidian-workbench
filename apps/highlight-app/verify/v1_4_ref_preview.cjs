/* v1_4_ref_preview.cjs —— 2026-12-31 App 草稿引用条 / 只读预览回归（草稿仍只存块号） */
const path = require('path')
const fs = require('fs')
const root = path.resolve(__dirname, '..')
const src = path.join(root, 'src')
globalThis.window = globalThis
require(path.join(src, 'draft-tools.js'))
const dt = globalThis.HL.draftTools
let pass = 0, fail = 0
const ok = (name, cond, extra) => { if (cond) { pass++ } else { fail++; console.error('FAIL', name, extra || '') } }

const b = { id: 'hl-1730000000-abcd', title: '目录树与高频工作台的张力', content: '第一段原文，里面有很长的内容，用来做摘要和预览。\n第二行。', theme: '思考' }
const token = dt.makeBlockRefToken(b)
const map = new Map([[b.id, b]])
const text = `开头自己的话\n${token}\n结尾`
const parts = dt.blockRefPreviewParts(text, map)
ok('预览片段拆出普通文字 / 引用 / 普通文字', parts.length === 3 && parts[0].type === 'text' && parts[1].type === 'ref' && parts[2].type === 'text', JSON.stringify(parts))
ok('引用片段带标题与完整原文', parts[1].title === b.title && parts[1].content === b.content, JSON.stringify(parts[1]))
ok('缺失块显示为 gone 而不是崩溃', dt.blockRefPreviewParts('前缀〔引:hl-gone|x〕后缀', map).some((p) => p.type === 'gone' && p.id === 'hl-gone'))
ok('预览不改写草稿文本：草稿仍只含 token', text.includes(token) && !text.includes('第一段原文'))
const exported = dt.buildDraftExport({ text, src: [{ id: b.id, refOnly: true, chars: 0 }] }, map, 'plain')
ok('导出仍按块号展开全文', exported.includes('第一段原文') && !exported.includes('〔引:'))

const app = fs.readFileSync(path.join(src, 'app.js'), 'utf8')
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8')
ok('完整写作区有卡片视图 / 编辑原文切换与引用条', app.includes('id="dw-viewbar"') && app.includes('id="dw-rich"') && app.includes('预览草稿') && app.includes('data-ref-preview'))
ok('卡片视图把引用渲染为原文内联卡片与编号', app.includes('class="dw-ric"') && app.includes('class="dw-ric-n"') && app.includes('draftRefRichHtml'))
ok('随身草稿抽屉也有引用条', app.includes('id="dp-refbox"') && /afterExternalInsert\(\)[\s\S]{0,220}peekRef\.refresh\(\)/.test(app))
ok('输入与外部插入后都会刷新引用条与卡片视图', /draftRefView\.refresh\(\)/.test(app) && /refreshDraftSrcBox[\s\S]{0,160}(draftRefView\.refresh|syncDraftRich)/.test(app) && /ta\.oninput[\s\S]{0,200}syncDraftRich/.test(app))
ok('引用卡片点击跳到块详情，缺失块只读占位', app.includes('data-ref-goto="${esc(id)}"') && app.includes('dw-ref-card is-gone') && app.includes('data-rich-goto="${esc(p.id)}"'))
const seg = css.slice(css.indexOf('.dw-refbox'))
ok('引用条样式使用现有变量、无 !important', css.includes('.dw-refbox{') && css.includes('.dw-ref-card{') && css.includes('.dw-ric{') && !seg.includes('!important') && !seg.includes('! important'))

console.log(`v1_4_ref_preview: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
