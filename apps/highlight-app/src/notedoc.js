/**
 * 闪念 → 插件块格式（闭环导出）
 *
 * 这一层的存在理由：App 不能写镜像（契约红线），所以「写回 Obsidian」只能是
 * 「生成一段插件认得的文本 + 用户手动粘贴」。格式错一个字符，粘回去就是一段
 * 死文字，甚至会把正文吃掉——所以这里逐条照抄插件侧的 blockToCallout 实现，
 * 而不是按方案文档里那句概括写。
 *
 * 与插件实现对齐的三条硬约束（均在
 * 腾讯开发高亮块插件/高亮块插件仓库/src/utils/helpers.ts 中确证）：
 *   1. callout 类型 = `highlight-` + 主题名清洗后的结果；主题名为空时只写 `highlight`。
 *      清洗规则 themeNameToCalloutSuffix：去掉 " \ [ ] 与换行，再 trim。
 *   2. **标题不写进 markdown**。插件里三种写法都被证伪了：
 *      正文首行 → 回读时分不清标题和正文，标题必丢；
 *      挂 id 行尾 → Obsidian 不认该锚点，整块扫不到；
 *      独占一行 [title:: x] → Obsidian 把相邻 callout 行并进同一段，
 *      而渲染器见「含元数据字样」就隐藏，结果**整段正文一起消失**。
 *      所以这里也不写标题，标题留在 App 的 hlb:notes 里。
 *   3. ID 必须是 callout 内**最后一行**、行尾不许再跟任何文字：`> ^hl-<sec>-<5位>`。
 *      放在 callout 外面的话，Live Preview 会把外部锚点吞掉。
 *
 * 纯函数、零依赖，Node 下可直接 require 做回归。
 */
(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { notedoc: api })
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
  'use strict'

  /** 与插件 themeNameToCalloutSuffix 完全一致：只清掉会破坏 callout/CSS 语法的字符 */
  function calloutSuffix(theme) {
    return String(theme == null ? '' : theme).replace(/["\\\[\]\r\n]/g, '').trim()
  }

  /** 与插件 generateBlockId 同构：hl-<秒级时间戳>-<5 位 base36> */
  function mkBlockId(ts) {
    const sec = Math.floor((Number(ts) || Date.now()) / 1000)
    let rand = ''
    while (rand.length < 5) rand += Math.random().toString(36).slice(2)
    return 'hl-' + sec + '-' + rand.slice(0, 5)
  }

  const ID_RE = /^hl-[a-z0-9][a-z0-9-]*$/i

  /**
   * 单条闪念 → 一个完整 callout 块。
   * @param {{id?:string, ts?:number, theme?:string, tags?:string[], body:string}} note
   * @returns {string} 不含结尾换行
   */
  function toCallout(note) {
    const n = note || {}
    const body = String(n.body == null ? '' : n.body).replace(/\r\n/g, '\n').replace(/\s+$/, '')
    if (!body) return ''
    const id = ID_RE.test(String(n.id || '')) ? String(n.id) : mkBlockId(n.ts)
    const suffix = calloutSuffix(n.theme)

    const lines = ['> [!highlight' + (suffix ? '-' + suffix : '') + ']']
    // 正文逐行加 > 前缀；空行写成 `> ` 与插件一致（插件就是 `> ${l}`）
    for (const l of body.split('\n')) lines.push('> ' + l)

    // 标签：只补正文里还没内联出现过的，避免同一标签写两遍
    const tags = (Array.isArray(n.tags) ? n.tags : [])
      .map((t) => String(t || '').replace(/^#+/, '').trim())
      .filter(Boolean)
    if (tags.length) {
      const inline = new Set()
      const re = /#([^\s#]+)/g
      let m
      while ((m = re.exec(body)) !== null) inline.add(m[1])
      const missing = tags.filter((t, i) => !inline.has(t) && tags.indexOf(t) === i)
      if (missing.length) lines.push('> ' + missing.map((t) => '#' + t).join(' '))
    }

    lines.push('> ^' + id)
    return lines.join('\n')
  }

  /** 多条闪念 → 可直接粘贴的整段文本（块之间空一行，Obsidian 才当两个 callout） */
  function exportText(notes) {
    return (notes || [])
      .map(toCallout)
      .filter(Boolean)
      .join('\n\n') + '\n'
  }

  /**
   * 导出前自检：拿自己写出来的文本再解析一遍，确认插件认得出。
   * 校验四件事——首行 callout 闭合、正文每行都在 callout 内、ID 独占最后一行且形如 ^hl-、
   * 没有出现被明令禁止的 [title:: 行。
   * @returns {{ok:boolean, blocks:number, errors:string[]}}
   */
  function selfCheck(text) {
    const src = String(text || '')
    const errors = []
    const chunks = src.split(/\n[ \t]*\n/).filter((s) => s.trim())
    let blocks = 0
    for (let i = 0; i < chunks.length; i++) {
      const lines = chunks[i].replace(/\s+$/, '').split('\n')
      const head = lines[0]
      if (!/^> \[!highlight[^\]\r\n]*\]$/.test(head)) {
        errors.push(`第 ${i + 1} 块首行不是合法 callout：${head.slice(0, 40)}`)
        continue
      }
      if (!/^> \[!highlight[^\]\r\n]*\]$/.test(lines[0].replace(/\|.*$/, ']'))) {
        errors.push(`第 ${i + 1} 块 callout 类型含非法字符`)
      }
      const tail = lines[lines.length - 1]
      const idm = /^> \^(hl-[a-z0-9-]+)$/i.exec(tail)
      if (!idm) {
        errors.push(`第 ${i + 1} 块末行不是块 ID：${tail.slice(0, 40)}`)
        continue
      }
      let bodyLines = 0
      for (let j = 1; j < lines.length - 1; j++) {
        if (!/^>/.test(lines[j])) errors.push(`第 ${i + 1} 块第 ${j + 1} 行逃出了 callout`)
        else bodyLines++
      }
      if (!bodyLines) errors.push(`第 ${i + 1} 块没有正文`)
      if (lines.some((l) => /\[title::/i.test(l))) errors.push(`第 ${i + 1} 块含被禁用的 [title:: 行`)
      // ID 重复会让 Obsidian 认成同一个块
      for (let k = 0; k < i; k++) {
        const prev = chunks[k].trim().split('\n').pop()
        if (prev && prev === tail) errors.push(`第 ${i + 1} 块 ID 与第 ${k + 1} 块重复`)
      }
      blocks++
    }
    if (!blocks && !errors.length) errors.push('没有任何块')
    return { ok: errors.length === 0, blocks, errors }
  }

  /** 反向解析（自检 / 预览用）：把导出文本读回 [{id, theme, tags, body}] */
  function parseCallouts(text) {
    const out = []
    for (const chunk of String(text || '').split(/\n[ \t]*\n/)) {
      if (!chunk.trim()) continue
      const lines = chunk.replace(/\s+$/, '').split('\n')
      const hm = /^> \[!highlight(?:-([^\]\r\n]*))?\]$/.exec(lines[0])
      if (!hm) continue
      const tail = lines[lines.length - 1]
      const im = /^> \^([a-z0-9-]+)$/i.exec(tail)
      const bodyLines = lines.slice(1, im ? lines.length - 1 : lines.length)
        .map((l) => l.replace(/^> ?/, ''))
      const tags = []
      while (bodyLines.length) {
        const last = bodyLines[bodyLines.length - 1].trim()
        if (!/^#\S/.test(last)) break
        for (const t of last.split(/\s+/)) if (t.startsWith('#')) tags.push(t.slice(1))
        bodyLines.pop()
      }
      out.push({
        id: im ? im[1] : '',
        theme: hm[1] ? hm[1].trim() : '',
        tags,
        body: bodyLines.join('\n').replace(/\s+$/, ''),
      })
    }
    return out
  }

  return { calloutSuffix, mkBlockId, toCallout, exportText, selfCheck, parseCallouts }
})
