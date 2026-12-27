/**
 * export.js —— 「导出这篇」：前端 Blob 生成自包含 html（规格 §4.4）
 * 不依赖插件，不产生额外文件（除用户主动下载的这一个）
 */
;(function (root, factory) {
  const api = factory(root)
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { exp: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict'

  const dv = (typeof module === 'object' && module.exports)
    ? require('./docview.js')
    : (root.HL || {}).docview

  const CSS = `
:root{--bg:#fff;--text:#1f2328;--dim:#6b7280;--border:#e5e7eb;--hl:#fff3bf;--hl-b:#f0d264;--code:#f6f8fa;
 --chip:#eef2ea;--chip-b:#9bc08a;--theme:#9a7b1f}
*{box-sizing:border-box}
body{margin:0;padding:max(32px,env(safe-area-inset-top)) 20px max(80px,env(safe-area-inset-bottom));background:var(--bg);color:var(--text);
 font:15px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
.wrap{max-width:780px;margin:0 auto}
h1.title{font-size:22px;margin:0 0 6px}
.meta{color:var(--dim);font-size:13px;margin-bottom:24px}
.doc{white-space:pre-wrap;word-break:break-word;border:1px solid var(--border);border-radius:10px;padding:14px 0}
.dl{display:flex;gap:10px;padding:0 14px}
.dl:hover{background:#fafbfc}
.ln{flex:0 0 42px;text-align:right;color:#c2c8d0;font-size:12px;user-select:none}
.lt{flex:1;min-width:0}
.dl-hl{background:var(--hl);box-shadow:inset 3px 0 0 var(--hl-b)}
.dl-gap{display:flex;flex-direction:column;align-items:center;gap:2px;margin:10px 14px;padding:7px 10px;
 border:1px dashed var(--border);border-radius:8px;background:var(--code);color:var(--dim);font-size:12px;text-align:center}
.dl-gap i{font-style:normal;font-size:11px;opacity:.78}
.dtrim{margin:0 0 16px;padding:8px 12px;border-radius:8px;background:var(--code);border:1px solid var(--border);
 font-size:12px;color:var(--dim);line-height:1.6}
.blocks{margin-top:28px}
.blocks h2{font-size:16px;margin:0 0 12px}
.bk{border:1px solid var(--border);border-left:3px solid var(--hl-b);border-radius:8px;
 padding:10px 14px;margin-bottom:10px;background:#fffdf5}
.bk .t{font-weight:600;margin-bottom:4px}
.bk .c{white-space:pre-wrap;word-break:break-word}
.bk .m{color:var(--dim);font-size:12px;margin-top:6px}
.bk .chips{margin-top:8px;display:flex;flex-wrap:wrap;gap:6px}
.chip{font-size:12px;color:var(--dim);background:var(--chip);border:1px solid var(--chip-b);border-radius:7px;padding:1px 8px}
.chip.theme{color:var(--theme);background:transparent;font-weight:600;border-color:var(--theme)}
footer{margin-top:32px;color:var(--dim);font-size:12px;border-top:1px solid var(--border);padding-top:12px}
@media (prefers-color-scheme: dark){
 :root{--bg:#1b1f17;--text:#e6eadf;--dim:#9ca592;--border:#37402f;--hl:rgba(201,162,63,.22);--hl-b:#c9a23f;
  --chip:#2c3a2c;--chip-b:#4f6a4c;--theme:#e2b56b}
 body{background:var(--bg);color:var(--text)}
 .doc,.bk{border-color:var(--border)}
 .dl:hover{background:var(--chip)}
}
`

  /**
   * @param {object} doc  docs[] 的一项
   * @param {object[]} blocks 属于该文档的块
   * @param {object} opts {vaultName}
   * @returns {string} 完整 html
   */
  function buildHtml(doc, blocks, opts) {
    const o = opts || {}
    // v4 精简文档：按 segments 渲染（段间「省略 N 行」），行号用原文绝对行号
    const view = dv.buildView(doc)
    const lines = view.lines
    const rb = dv.blockRangesView(view, blocks)
    const ranges = rb.ranges
    const body = dv.renderViewHtml(view, ranges)
    const esc = dv.escapeHtml

    const blocksHtml = blocks.map((b) => {
      const has = ranges.some((r) => r.id === b.id)
      const off = !has && rb.missed.indexOf(b.id) >= 0 && b.context
      const pos = has ? `第 ${(b.context.lineStart + 1)}–${b.context.lineEnd + 1} 行`
        : (off ? '（所在行被节选省略，块正文见下）' : '（锚点已漂移，未标亮）')
      const chips = []
      if (b.theme) chips.push(`<span class="chip theme">${esc(b.theme)}</span>`)
      for (const t of (b.tags || [])) chips.push(`<span class="chip">${esc(t)}</span>`)
      const chipsHtml = chips.length ? `<div class="chips">${chips.join('')}</div>` : ''
      return `<div class="bk">
  ${b.title ? `<div class="t">${esc(b.title)}</div>` : ''}
  <div class="c">${esc(b.content || '')}</div>
  <div class="m">${esc(pos)}</div>${chipsHtml}
</div>`
    }).join('\n')

    const st = (t) => (t ? new Date(t).toLocaleString('zh-CN') : '—')

    return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(doc.name)}</title><style>${CSS}</style></head>
<body><div class="wrap">
<h1 class="title">${esc(doc.name)}</h1>
<div class="meta">${o.vaultName ? esc(o.vaultName) + ' · ' : ''}${blocks.length} 个高亮块 · 创建 ${esc(st(doc.ctime))} · 修改 ${esc(st(doc.mtime))}</div>
${view.mode === 'segments' ? `<div class="dtrim">离线包只带<b>节选</b>：原文 ${view.totalLines} 行，保留 <b>${view.keptLines}</b> 行，省略 ${view.totalLines - view.keptLines} 行。</div>` : ''}
<div class="doc">${body}</div>
<div class="blocks"><h2>高亮块（${blocks.length}）</h2>${blocksHtml || '<div class="m">无</div>'}</div>
<footer>由「高亮块配套 App」导出 · ${esc(new Date().toLocaleString('zh-CN'))} · 原始 markdown 逐行呈现，未做渲染</footer>
</div></body></html>`
  }

  /** 触发浏览器下载（纯前端 Blob） */
  function downloadHtml(doc, blocks, opts) {
    const html = buildHtml(doc, blocks, opts)
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = (doc.name || 'doc').replace(/\.md$/i, '') + '.html'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return html.length
  }

  return { buildHtml, downloadHtml, CSS }
})
