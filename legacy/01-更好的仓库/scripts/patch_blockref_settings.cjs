const fs = require('fs')
const F = 'src/settings.ts'
let s = fs.readFileSync(F, 'utf8')
const NL = s.includes('\r\n') ? '\r\n' : '\n'
const log = []
function rep(n, f, r) {
	f = f.split('\n').join(NL); r = r.split('\n').join(NL)
	const p = s.split(f)
	if (p.length - 1 !== 1) { log.push('MISS ' + n); return }
	s = p.join(r); log.push('ok   ' + n)
}

rep('scopeUnion', '| "tag"\n\t| "searchTerm";', '| "tag"\n\t| "searchTerm"\n\t| "blockRef";')

rep('scopeCatalog',
'\t{ id: "searchTerm", label: "搜索词", desc: "搜索历史与保存的检索式（仅搜索框内）", ready: false },\n];',
'\t{ id: "searchTerm", label: "搜索词", desc: "搜索历史与保存的检索式（仅搜索框内）", ready: false },\n\t{\n\t\tid: "blockRef",\n\t\tlabel: "行内块引用",\n\t\tdesc: "全库高亮块，打 @ 弹出候选并插入 ![[文件#^锚点]]，正文里直接铺开引用内容",\n\t\tready: true,\n\t},\n];')

rep('fields', '\t/** 检测到 Various Complements 时自动让位（通用词范围不抢它的触发） */',
'\t/** 块引用的显式触发前缀（默认 @）；留空表示不用前缀触发 */\n\tblockRefPrefix: string;\n\t/** 是否把 ![[文件#^锚点]] 在编辑器里渲染成引用正文（关掉则保持原生链接样式） */\n\tblockRefRender: boolean;\n\t/** 检测到 Various Complements 时自动让位（通用词范围不抢它的触发） */')

rep('defaults', '\tsemanticPrefix: "/",\n\tsemanticAutoTrigger: false,',
'\tsemanticPrefix: "/",\n\tsemanticAutoTrigger: false,\n\tblockRefPrefix: "@",\n\tblockRefRender: true,')

rep('defaultScopes', '\tscopes: ["currentFile", "semantic", "frontmatterKey", "frontmatterValue", "dictionary"],',
'\tscopes: ["currentFile", "semantic", "frontmatterKey", "frontmatterValue", "dictionary", "blockRef"],')

rep('weights', '\t\tdictionary: 0.7,\n\t\ttag: 0.6,\n\t\tvault: 0.5,',
'\t\tdictionary: 0.7,\n\t\ttag: 0.6,\n\t\tvault: 0.5,\n\t\tblockRef: 0.9,')

fs.writeFileSync(F, s)
console.log(log.join('\n'))
