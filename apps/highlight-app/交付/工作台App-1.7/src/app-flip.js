/**
 * app-flip.js —— 翻阅复习页渲染层（App 1.7 P2 拆分自 app.js，2027-01-02 · 豆包工作）
 *
 * 沿用 ctx 注入范式：卡片交互、复习进度与跳转动作均由 app.js 注入；
 * 只导出 renderFlip 一个入口，翻页 / 标记已读仍复用 app.js 的既有实现。
 */
;(function () {
  'use strict'
  function create(ctx) {
    const {
      S, store, $, main, esc, ic, render, go, views, docview, jump, tagPill, likeTip,
      likeIcon, splitTitleBody, wordCountOf, flipSeq, copyText, openDoc, openCardMenu,
      toast, markAndAdvance, goPrev, goNext,
    } = ctx

    function renderFlip() {
      const byId = new Map(S.snap.blocks.map((b) => [b.id, b]))
      const seq = flipSeq()
      const N = seq.length
  
      if (!N) {
        const allRead = S.flipUnreadOnly
        main().innerHTML = `<div class="reviewer"><div class="rev-empty">
          <div class="big">${allRead ? ic('check') : ic('spark')}</div>
          <div class="t1">${allRead ? '这一批都读完啦' : '没有可复习的卡片'}</div>
          <div class="t2">${allRead ? '关闭「只看未读」可以重看全部，或去别的视图逛逛。' : '先去时间流 / 文件流里挑点内容吧。'}</div>
          ${allRead ? '<button id="rev-all" class="rev-allbtn">查看全部</button>' : ''}
        </div></div>`
        const btn = $('rev-all')
        if (btn) btn.onclick = () => { S.flipUnreadOnly = false; S.flip = 0; S.flipFlipped = false; render() }
        return
      }
  
      if (S.flip >= N) S.flip = N - 1
      if (S.flip < 0) S.flip = 0
      store.saveFlipPos(S.flip)
      const id = seq[S.flip]
      const b = byId.get(id)
      if (!b) { S.flip = 0; return renderFlip() }
  
      const read = store.isRead(b.id)
      const readN = store.readCount(seq)
      const ctx = b.context
      const hasDocs = Array.isArray(S.snap.docs) && S.snap.docs.length > 0
      const tags = (b.tags || []).slice(0, 5).map((t) => tagPill(t)).join('')
      const theme = b.theme ? `<span class="c-theme">${esc(b.theme)}</span>` : ''
      const lv = store.likeLevel(b.id)
      const acts = `<div class="c-acts">
          <button class="act-btn act-like lk-${lv}" data-act="like" title="${esc(likeTip(lv))}">${likeIcon(lv)}</button>
          <button class="act-btn" data-act="copy" title="复制正文">${ic('copy')}</button>
          <button class="act-btn" data-act="jump" title="跳转到文档">${ic('arrow-up-right')}</button>
          <button class="act-btn" data-act="more" title="更多">${ic('more')}</button>
        </div>`
  
      let ctxHtml = ''
      if (ctx) {
        const sp = (ctx.sectionPath || []).length ? `<div class="rev-sp">${ic('compass')} ${esc((ctx.sectionPath || []).join(' › '))}</div>` : ''
        const before = ctx.before ? `<div class="rev-seg"><span class="rev-lbl">上文</span>${esc(ctx.before)}</div>` : ''
        const after = ctx.after ? `<div class="rev-seg"><span class="rev-lbl">下文</span>${esc(ctx.after)}</div>` : ''
        ctxHtml = (before || after || sp) ? `<div class="rev-ctx">${sp}${before}${after}</div>` : ''
      }
      const line = ctx && Number.isInteger(ctx.lineStart) ? ctx.lineStart + 1 : 0
  
      // v30 · P3-07：翻阅卡原来直接读 b.title，而镜像里 90% 的块 title 是空的
      // → 卡片永远没标题。这里改用跟知识卡片同一套推导（splitTitleBody：首行 ≤40 字
      // 且不以标点收尾 = 标题），正文只剩剩下的部分，字数口径也跟列表一致。
      const tbFlip = splitTitleBody(b)
      const flipTitle = tbFlip.title
      const flipBody = tbFlip.body || b.content || ''
      const flipWc = wordCountOf(b)
      const flipTitleHtml = flipTitle
        ? `<div class="rev-title">${esc(flipTitle)}</div>` : ''
      const flipWcHtml = flipWc ? `<span class="rev-wc">${flipWc} 字</span>` : ''
  
      const front = `<div class="rev-face rev-front">
          <div class="rev-top">${theme}${acts}</div>
          ${flipTitleHtml}
          <div class="rev-content">${docview.mdInline(esc(flipBody))}</div>
          <div class="rev-meta">${tags}${flipWcHtml}
            <span class="rev-src" data-src="${esc(b.filePath)}">${ic('doc')} ${esc(b.fileName || b.filePath)}</span>
            <span class="rev-time">${esc(views.relativeTime(views.blockCreatedAt(b)))}</span>
          </div>
        </div>`
  
      const back = `<div class="rev-face rev-back">
          <div class="rev-back-h">上下文 · 来源</div>
          ${ctxHtml || '<div class="rev-seg muted">这个块没有记录上下文</div>'}
          <div class="rev-seg"><span class="rev-lbl">来源文件</span>${esc(b.fileName || b.filePath)}</div>
          ${line ? `<div class="rev-seg"><span class="rev-lbl">位置</span>第 ${line} 行</div>` : ''}
          ${hasDocs ? `<button class="rev-link" data-act="doc">看全文并定位 ›</button>` : `<button class="rev-link" data-act="jump">在 Obsidian 打开 ›</button>`}
        </div>`
  
      main().innerHTML = `<div class="reviewer">
        <div class="rev-bar">
          <div class="rev-prog"><span class="rev-cur">${S.flip + 1}</span><span class="rev-tot">/ ${N}</span></div>
          <div class="rev-tools">
            <button class="rev-tool ${S.flipUnreadOnly ? 'on' : ''}" data-act="unread">只看未读</button>
            <button class="rev-tool ${S.flipShuffle ? 'on' : ''}" data-act="shuffle">打乱</button>
          </div>
          <div class="rev-read">已读 ${readN}/${N}</div>
        </div>
        <div class="rev-stage">
          <div class="rev-card ${S.flipFlipped ? 'flipped' : ''}" id="rev-card">
            ${front}${back}
          </div>
        </div>
        <div class="rev-hint">点卡片 / 空格 翻转 · 左右滑 / ← → 翻页 · R 标记已读</div>
        <div class="rev-actions">
          <button class="rev-btn rev-prev" data-act="prev">${ic('chev-left')} 上一张</button>
          <button class="rev-btn rev-flip" data-act="flip">翻面</button>
          <button class="rev-btn rev-mark ${read ? 'on' : ''}" data-act="read">${read ? `${ic('check')} 已读` : '标记已读'}</button>
          <button class="rev-btn rev-next" data-act="next">下一张 ${ic('chev-right')}</button>
        </div>
      </div>`
  
      const card = $('rev-card')
      card.onclick = (e) => {
        if (e.target.closest('[data-act],[data-src],.c-acts')) return
        S.flipFlipped = !S.flipFlipped
        card.classList.toggle('flipped', S.flipFlipped)
      }
      // 移动端：左右滑翻页（左滑下一张 / 右滑上一张），小幅点击仍用于翻转
      let tsx = 0, tsy = 0, tracking = false
      card.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) { tsx = e.touches[0].clientX; tsy = e.touches[0].clientY; tracking = true }
      }, { passive: true })
      card.addEventListener('touchend', (e) => {
        if (!tracking) return
        tracking = false
        const t = e.changedTouches[0]
        const dx = t.clientX - tsx, dy = t.clientY - tsy
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
          if (dx < 0) goNext(); else goPrev()
        }
      }, { passive: true })
      card.querySelectorAll('[data-src]').forEach((s) => {
        s.onclick = (e) => { e.stopPropagation(); go('#/doc/' + encodeURIComponent(s.getAttribute('data-src'))) }
      })
  
      main().querySelectorAll('.reviewer [data-act]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation()
          const a = btn.getAttribute('data-act')
          if (a === 'prev') goPrev()
          else if (a === 'next') goNext()
          else if (a === 'flip') { S.flipFlipped = !S.flipFlipped; card.classList.toggle('flipped', S.flipFlipped) }
          else if (a === 'read') markAndAdvance(b.id)
          else if (a === 'unread') { S.flipUnreadOnly = !S.flipUnreadOnly; S.flip = 0; S.flipFlipped = false; render() }
          else if (a === 'shuffle') { S.flipShuffle = !S.flipShuffle; S.flip = 0; S.flipFlipped = false; render() }
          else if (a === 'copy') copyText(b.content || '', b.id)
          else if (a === 'jump') { if (hasDocs) openDoc(b); else jump.open(jump.openUrl(S.snap.vaultName, b.filePath), toast) }
          else if (a === 'more') openCardMenu(b)
          else if (a === 'doc') openDoc(b)
        }
      })
    }
    return { renderFlip }
  }
  window.HL = window.HL || {}
  window.HL.appFlip = { create }
})()
