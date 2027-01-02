/**
 * app-pages.js —— 数据页与文档/大纲页渲染层（App 1.5 拆分自 app.js）
 *
 * 沿用 app-rhythm.js 的 ctx 注入范式：不直接访问 app.js 闭包，所有共享状态与动作由 app.js 注入；
 * 只导出 renderLibrary / renderData 两个页面入口，事件绑定仍留在 app.js 的全局委托层。
 */
;(function () {
  'use strict'
  function create(ctx) {
    const { S, esc, ic, views, store, pinyin, dataLibrary, loadLibLocal, saveLibLocal, hasOfflineDoc, main, refresh, go, jump, openDocOrObsidian, openOutlineBookmark, downloadPrefsBackup, openDrawer, rerenderKeepScroll, toast, filteredBlocks, genStamp, vaultOverview, hasTagSel, render, rebuildOrder, setTagOnly, isAndroid, androidPick, hasDirPicker, pickDirSmart, pickFileSmart } = ctx

  function renderLibrary() {
    const LH = window.HL.libraryHub
    const now = Date.now()
    const libData = dataLibrary()
    const local = loadLibLocal()
    const nameLines = Number(local.nameLines) === 3 ? 3 : 2
    const libRaw = (S.snap && S.snap.library) || {}
    const stats = LH.computeDocStats(libRaw.docs, (S.snap && S.snap.files) || [], now)
    const fmtRel = (ts) => (ts ? views.relativeTime(Number(ts), now) : '时间未知')

    if (S.lbFavState == null) S.lbFavState = 'all'
    if (S.lbFavSource == null) S.lbFavSource = 'all'
    if (S.lbFavSort == null) S.lbFavSort = 'default'
    if (S.lbOlState == null) S.lbOlState = 'all'
    if (S.lbOlGroup == null) S.lbOlGroup = ''
    if (S.lbOlView == null) S.lbOlView = 'list'
    if (S.lbOlSort == null) S.lbOlSort = 'default'
    if (S.lbChgMode == null) S.lbChgMode = 'mod'

    const favSourceLabel = (s) => (s === 'both' ? '书签 + 收藏' : s === 'favorite-block' ? '收藏高亮' : '原生书签')
    const favStateOf = (d) => {
      const s = local.favRead[d.path] || (d.readState === '已读' ? '已读' : d.readState === '在读' ? '在读' : '未读')
      return s === '已读' || s === '在读' ? s : '未读'
    }
    const favStateCode = (d) => (favStateOf(d) === '已读' ? 'done' : favStateOf(d) === '在读' ? 'reading' : 'unread')
    const olKeyOf = (b) => String(b.id || b.filePath || '')
    const olStateCode = (b) => {
      const s = local.olRead[olKeyOf(b)] || b.readState
      return s === 'done' ? 'done' : s === 'reading' ? 'reading' : 'unread'
    }
    const olStateLabel = (s) => (s === 'done' ? '已读' : s === 'reading' ? '在读' : '未读')

    const filter = S.libFilter === 'unread' ? 'unread' : 'all'
    const favAll = libData.favoriteDocs
    const olAll = libData.outlineBookmarks

    const favList = favAll.filter((d) => {
      if (filter === 'unread' && favStateOf(d) === '已读') return false
      if (S.lbFavState !== 'all' && favStateCode(d) !== S.lbFavState) return false
      if (S.lbFavSource !== 'all') {
        const cat = d.source === 'both' ? 'both' : d.source === 'favorite-block' ? 'blk' : 'bmk'
        if (cat !== S.lbFavSource) return false
      }
      return true
    })
    const pins = local.pins
    const sortFav = (arr) => {
      const out = arr.slice()
      if (S.lbFavSort === 'name') out.sort((a, b) => String(a.name || a.path).localeCompare(String(b.name || b.path), 'zh'))
      else if (S.lbFavSort === 'unread') out.sort((a, b) => ((favStateOf(a) === '已读' ? 1 : 0) - (favStateOf(b) === '已读' ? 1 : 0)) || ((b.mtime || 0) - (a.mtime || 0)))
      else if (S.lbFavSort === 'recent') out.sort((a, b) => ((b.mtime || 0) - (a.mtime || 0)))
      out.sort((a, b) => (pins.indexOf(b.path) >= 0 ? 1 : 0) - (pins.indexOf(a.path) >= 0 ? 1 : 0))
      return out
    }
    const favSorted = sortFav(favList)
    // 排序只调整顺序，DOM 列表顺序与过滤后集合一致

    // 兼容插件真实根节点：bookmarkStore.getRoot() 根标题为「收藏夹」，导出的 groupPath 首元素常为「收藏夹」，
    // 不剥离会让「分组」下拉只剩一个「收藏夹」假分组、行内副标题也每行重复「收藏夹 / 」前缀。
    const cleanGp = (b) => {
      const g = Array.isArray(b && b.groupPath) ? b.groupPath.map(String).filter(Boolean) : []
      return g[0] === '收藏夹' ? g.slice(1) : g
    }
    const olGroups = []
    olAll.forEach((b) => { const g = cleanGp(b)[0] || ''; if (g && olGroups.indexOf(g) < 0) olGroups.push(g) })
    olGroups.sort((a, b) => a.localeCompare(b, 'zh'))
    const olList = olAll.filter((b) => {
      if (filter === 'unread' && olStateCode(b) === 'done') return false
      if (S.lbOlState !== 'all' && olStateCode(b) !== S.lbOlState) return false
      if (S.lbOlGroup && cleanGp(b)[0] !== S.lbOlGroup) return false
      return true
    })
    if (S.lbOlSort !== 'default') {
      olList.sort((a, b) => {
        if (S.lbOlSort === 'title') return String(a.displayName || a.title || '').localeCompare(String(b.displayName || b.title || ''), 'zh')
        if (S.lbOlSort === 'unread') return (olStateCode(a) === 'done' ? 1 : 0) - (olStateCode(b) === 'done' ? 1 : 0)
        if (S.lbOlSort === 'progress') return (Number(b.progress) || 0) - (Number(a.progress) || 0)
        return 0
      })
    }

    const favUnread = favAll.filter((d) => favStateOf(d) !== '已读').length
    const olUnread = olAll.filter((b) => olStateCode(b) !== 'done').length
    const outlineDone = olAll.filter((b) => olStateCode(b) === 'done').length
    const ob = libData.outlineBackup
    const backupState = ob ? (ob.enabled ? (ob.exists ? '就绪' : '待生成') : '已关闭') : '—'
    const qFav = String(S.libQueryFav || '').trim()
    const qFavL = qFav.toLowerCase()
    const qOl = String(S.libQueryOl || '').trim()
    const qOlL = qOl.toLowerCase()

    const pyInitials = (txt) => { try { return pinyin ? pinyin.initials(String(txt || '')) : '' } catch (e) { return '' } }
    const favNameOf = (d) => String(d.name || d.path || '').replace(/\.md$/i, '')
    const olNameOf = (b) => String(b.displayName || b.title || '未命名标题')
    const favHay = (d) => `${favNameOf(d)} ${d.path || ''} ${d.excerpt || ''} ${favSourceLabel(d.source)} ${favStateOf(d)} ${pyInitials(favNameOf(d))}`.toLowerCase()
    const olHay = (b) => `${olNameOf(b)} ${b.title || ''} ${b.fileName || ''} ${b.filePath || ''} ${cleanGp(b).join(' / ')} ${(b.groupPath || []).join(' ')} ${olStateLabel(olStateCode(b))} ${b.note || ''} ${pyInitials(olNameOf(b))}`.toLowerCase()

    const favItemHtml = (d) => {
      const st = favStateOf(d)
      const stCode = favStateCode(d)
      const pinned = pins.indexOf(d.path) >= 0
      const hay = favHay(d)
      const hide = qFavL && hay.indexOf(qFavL) < 0
      return `<article class="dt-fav${hide ? ' lib-hide' : ''}" data-dt-doc="${esc(d.path)}" data-search="${esc(hay)}" role="button" tabindex="0" title="打开 ${esc(d.name || d.path)}">
        <div class="dt-fav-top">
          <b>${esc(String(d.name || d.path).replace(/\.md$/i, ''))}</b>
          <span class="lb-fav-acts">
            <button type="button" class="lb-pin-btn${pinned ? ' on' : ''}" data-lb-pin="${esc(d.path)}" aria-pressed="${pinned ? 'true' : 'false'}" title="${pinned ? '取消本机置顶' : '本机置顶到前面'}" aria-label="${pinned ? '取消本机置顶' : '本机置顶'} ${esc(d.name || d.path)}">${ic('star')}</button>
            <i class="dt-src">${esc(favSourceLabel(d.source))}</i>
          </span>
        </div>
        <div class="dt-ol-top2">
          <span class="dt-ol-lv">${d.blockCount ? `${d.blockCount} 块` : (hasOfflineDoc(d.path) ? '全文可读' : '收藏文档')}</span>
          <button type="button" class="lb-read-pill st-${stCode}" data-lb-fav-cycle="${esc(d.path)}" title="点击切换本机阅读状态（不写回仓库）" aria-label="阅读状态 ${st}，点击切换">${st}</button>
        </div>
        <span class="dt-fav-path">${esc(d.path)}</span>
        ${d.excerpt ? `<span class="dt-fav-ex">${esc(d.excerpt)}</span>` : ''}
        ${d.mtime ? `<span class="dt-fav-time">最近修改 ${esc(fmtRel(d.mtime))}</span>` : ''}
      </article>`
    }
    const favHtml = favSorted.length
      ? favSorted.map(favItemHtml).join('')
      : `<div class="dt-quiet">${filter === 'unread' && favAll.length ? '喜欢的文档都读完了。' : (favAll.length ? '当前筛选条件下没有喜欢的文档，可清空筛选试试。' : '还没有喜欢的文档。给文件加 Obsidian 原生书签，或收藏 / 星标高亮块，重新导出后会出现在这里。')}</div>`

    const olItemHtml = (b) => {
      const cgp = cleanGp(b)
      const group = cgp.length ? ` · ${cgp.join(' / ')}` : ''
      const rawProg = Number(b.progress)
      const hasProg = b.progress !== null && b.progress !== undefined && b.progress !== '' && Number.isFinite(rawProg)
      const progVal = hasProg ? Math.max(0, Math.min(100, Math.round(rawProg))) : null
      const prog = hasProg ? `<em>${progVal}%</em>` : ''
      const stCode = olStateCode(b)
      const st = olStateLabel(stCode)
      const hay = olHay(b)
      const hide = qOlL && hay.indexOf(qOlL) < 0
      const renamed = b.displayName && b.title && b.displayName !== b.title
      const inApp = hasOfflineDoc(b.filePath)
      return `<article class="dt-ol${hide ? ' lib-hide' : ''}" data-dt-outline="${esc(b.filePath)}" data-dt-outline-key="${esc(olKeyOf(b))}" data-search="${esc(hay)}" role="button" tabindex="0" title="${inApp ? '在 App 内打开并跳到该标题' : '在 Obsidian 打开 ' + esc(b.filePath)}">
        <div class="dt-ol-main">
          <b>${esc(b.displayName || b.title || '未命名标题')}</b>
          ${renamed ? `<span class="dt-ol-orig">原标题：${esc(b.title)}</span>` : ''}
          <small>${esc(b.fileName || b.filePath || '')}${esc(group)}</small>
        </div>
        <div class="dt-ol-top2">
          <span class="dt-ol-lv"><i class="dt-hbadge">H${b.level || 1}</i>${b.wordCount ? ` ${b.wordCount} 字` : ''}</span>
          <span class="lb-fav-acts">
            <button type="button" class="lb-read-pill st-${stCode}" data-lb-ol-cycle="${esc(olKeyOf(b))}" title="点击切换本机阅读状态" aria-label="阅读状态 ${st}，点击切换">${st}</button>
            ${prog}
          </span>
        </div>
        ${hasProg ? `<span class="dt-ol-bar" aria-hidden="true"><i style="width:${progVal}%"></i></span>` : ''}
        ${b.note ? `<span class="dt-fav-ex">${esc(String(b.note).slice(0, 90))}</span>` : ''}
      </article>`
    }

    let outlineHtml = ''
    if (olList.length) {
      if (S.lbOlView === 'doc') {
        const byFile = new Map()
        olList.forEach((b) => {
          const k = b.filePath || ''
          if (!byFile.has(k)) byFile.set(k, [])
          byFile.get(k).push(b)
        })
        outlineHtml = Array.from(byFile.entries()).map(([fp, items]) => `<div class="lb-ol-docgroup">
          <button type="button" class="lb-ol-docg-h" data-lb-docjump="${esc(fp)}" title="打开 ${esc(items[0].fileName || fp)}"><b>${esc(String(items[0].fileName || fp).replace(/\.md$/i, ''))}</b><span>${items.length} 条 ›</span></button>
          ${items.map(olItemHtml).join('')}
        </div>`).join('')
      } else {
        outlineHtml = olList.map(olItemHtml).join('')
      }
    } else {
      outlineHtml = `<div class="dt-quiet">${filter === 'unread' && olAll.length ? '大纲收藏都读完了。' : (olAll.length ? '当前分组或状态筛选下没有大纲收藏，可切换全部。' : '还没有大纲收藏。在 Obsidian 收藏标题后重新导出镜像，这里会带分组、阅读状态与进度。')}</div>`
    }

    let favShownInit = 0, olShownInit = 0
    favSorted.forEach((d) => { const hay = favHay(d); if (!qFavL || hay.indexOf(qFavL) >= 0) favShownInit++ })
    olList.forEach((b) => { const hay = olHay(b); if (!qOlL || hay.indexOf(qOlL) >= 0) olShownInit++ })

    const selOpt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`
    const deltaTxt = stats.weekDeltaVsSame === 0 ? '持平' : `${stats.weekDeltaVsSame > 0 ? '+' : ''}${stats.weekDeltaVsSame} 篇`
    const chgMode = S.lbChgMode === 'new' ? 'new' : 'mod'
    const chgDocs = stats.docs.slice().filter((d) => (chgMode === 'new' ? d.ctime > 0 : d.mtime > 0))
      .sort((a, b) => (chgMode === 'new' ? (b.ctime - a.ctime) : (b.mtime - a.mtime))).slice(0, 8)

    const backupTxt = ob
      ? (ob.enabled
          ? (ob.exists ? `md 备份已就绪 · ${ob.path}` : `md 备份已开启，尚未生成 · ${ob.path}`)
          : `md 备份已关闭 · ${ob.path}`)
      : '尚未读取大纲备份状态'
    const localMarkCount = Object.keys(local.favRead).length + Object.keys(local.olRead).length + local.pins.length

    main().innerHTML = `<div class="dt lib-page" data-name-lines="${nameLines}">
      <header class="dt-head">
        <div><h2>文档与大纲</h2><p>${esc(S.snap.vaultName || '我的知识库')} · 文档变动、喜欢的文档与大纲收藏</p></div>
        <span class="dt-fresh ${libData.has ? 'fresh' : 'unknown'}"><i></i>${libData.has ? '随镜像只读同步' : '旧版快照未含收藏'}</span>
      </header>

      <section class="lb-card" aria-label="文档变动与新增趋势">
        <div class="lb-sec-h">
          <h3>${ic('stats')}文档变动与新增趋势</h3>
          <button type="button" class="lb-info-btn" data-lb-trend-help="1" title="查看统计口径说明" aria-label="查看统计口径说明">${ic('info')}</button>
        </div>
        <div class="lb-kpis">
          <div class="lb-kpi"><div class="lb-kpi-top"><span>全库文档</span>${ic('book')}</div><b>${stats.totalDocs}</b><em class="lb-kpi-em">含高亮 ${stats.hlDocs} 篇</em></div>
          <div class="lb-kpi hero"><div class="lb-kpi-top"><span>本周新增</span>${ic('grow')}</div><b>${stats.weekNew}</b><em class="lb-kpi-em">上周同期 ${stats.lastWeekSameDays} · <b class="up">${esc(deltaTxt)}</b></em></div>
          <div class="lb-kpi"><div class="lb-kpi-top"><span>本周有修改</span>${ic('refresh')}</div><b>${stats.weekMod}</b><em class="lb-kpi-em">按修改时间 mtime</em></div>
          <div class="lb-kpi"><div class="lb-kpi-top"><span>本月新增</span>${ic('calendar')}</div><b>${stats.monthNew}</b><em class="lb-kpi-em">日均 ${stats.monthAvg} 篇</em></div>
        </div>
        <div class="lb-trend-legend">
          <div class="lb-lg-items">
            <span class="lb-lg-item"><i class="lb-lg-mark cur"></i>本周新增<small>累计 ${stats.weekNew} 篇</small></span>
            <span class="lb-lg-item"><i class="lb-lg-mark last"></i>上周曲线<small>全周 ${stats.lastWeekTotal} · 同期 ${stats.lastWeekSameDays}</small></span>
          </div>
        </div>
        <div class="lb-chart-wrap">${LH.weekChartSvg(stats, { uid: 'libwk' })}</div>
      </section>

      <section class="lb-card" aria-label="最近文档变动">
        <div class="lb-sec-h">
          <h3>${ic('clock')}最近文档变动</h3>
          <div class="lb-seg" role="group" aria-label="文档变动方式">
            <button type="button" class="${chgMode === 'mod' ? 'on' : ''}" data-lb-chg-mode="mod" aria-pressed="${chgMode === 'mod'}">最近修改</button>
            <button type="button" class="${chgMode === 'new' ? 'on' : ''}" data-lb-chg-mode="new" aria-pressed="${chgMode === 'new'}">最近新建</button>
          </div>
        </div>
        <div class="lb-chg-list">
          ${chgDocs.length ? chgDocs.map((d) => {
            const isNewWeek = d.ctime && (now - d.ctime) < 7 * 86400000
            return `<button type="button" class="lb-chg-row" data-lb-chg-doc="${esc(d.path)}">
              <span class="lb-chg-badge">${ic(chgMode === 'new' ? 'grow' : 'note')}</span>
              <span class="lb-chg-txt"><b>${esc(String(d.name || d.path).replace(/\.md$/i, ''))}</b><small>${chgMode === 'new' ? '新建于' : '修改于'} ${esc(fmtRel(chgMode === 'new' ? d.ctime : d.mtime))}${d.blockCount ? ` · ${d.blockCount} 块` : ''}</small></span>
              <span class="lb-chg-meta">${isNewWeek && chgMode === 'mod' ? '<span class="lb-chg-new">本周新建</span>' : ''}<span>${esc(d.path.split('/').slice(-2, -1)[0] || '库根目录')}</span></span>
            </button>`
          }).join('') : '<div class="dt-quiet">暂无可统计的文档时间数据。</div>'}
        </div>
        <div class="lb-chg-foot"><button type="button" class="lb-link-btn" data-lb-go-files="1">${ic('files')}进入文件流看全部文档</button></div>
      </section>

      <section class="dt-sec dt-prefs" aria-label="喜欢与大纲收藏">
        <div class="lb-sec-h">
          <h3>${ic('book')}喜欢与大纲收藏</h3>
          <button type="button" class="lb-info-btn" data-lb-trend-help="1" title="查看收藏与本机标记说明" aria-label="查看收藏说明">${ic('info')}</button>
        </div>
        <div class="dt-prefs-chips">
          <span class="dt-prefchip"><b>${favAll.length}</b><small>喜欢文档</small>${favUnread ? `<em>${favUnread} 篇未读</em>` : '<em>全部已读</em>'}</span>
          <span class="dt-prefchip"><b>${olAll.length}</b><small>大纲收藏</small>${olUnread ? `<em>${olUnread} 条未读</em>` : '<em>全部已读</em>'}</span>
          <span class="dt-prefchip"><b>${outlineDone}</b><small>已读大纲</small>${olAll.length ? `<em>${Math.round(outlineDone / olAll.length * 100)}% 完成</em>` : ''}</span>
          <span class="dt-prefchip${ob && ob.enabled && !ob.exists ? ' is-warn' : ''}"><b>${backupState}</b><small>md 备份</small>${ob ? `<em>${esc(ob.path || '')}</em>` : ''}</span>
        </div>
        <div class="dt-prefs-foot lb-prefs-foot-tight">
          <div class="dt-prefs-note lb-note-tight">
            <b>只读收藏 + 本机标记（${localMarkCount}）</b>
            <button type="button" class="lb-info-btn" data-lb-backup-help="1" title="查看备份与导回说明" aria-label="查看备份与导回说明">${ic('info')}</button>
          </div>
          <button class="dt-btn ghost" data-dt-backup="1">${ic('download')} 导出备份（含本机标记）</button>
        </div>
        <div class="lb-view-bar">
          <div class="lb-jump-grp" role="group" aria-label="快速定位列表">
            <button type="button" class="lb-jump-btn" data-lb-jump="fav">${ic('book')}<span>喜欢 ${favAll.length}</span></button>
            <button type="button" class="lb-jump-btn" data-lb-jump="ol">${ic('docs')}<span>大纲 ${olAll.length}</span></button>
          </div>
          <div class="lb-lines-grp" role="group" aria-label="名称行数设置">
            <span class="lb-lines-lab">名称行数</span>
            <div class="lb-mini-seg">
              <button type="button" class="${nameLines === 2 ? 'on' : ''}" data-lb-lines="2" aria-pressed="${nameLines === 2 ? 'true' : 'false'}">2 行</button>
              <button type="button" class="${nameLines === 3 ? 'on' : ''}" data-lb-lines="3" aria-pressed="${nameLines === 3 ? 'true' : 'false'}">3 行</button>
            </div>
          </div>
        </div>
        <div class="lib-filter" role="group" aria-label="未读筛选">
          <button class="dt-chip${filter === 'all' ? ' on' : ''}" data-lib-filter="all" aria-pressed="${filter === 'all'}">全部 · ${favAll.length + olAll.length}</button>
          <button class="dt-chip${filter === 'unread' ? ' on' : ''}" data-lib-filter="unread" aria-pressed="${filter === 'unread'}">只看未读 · ${favUnread + olUnread}</button>
        </div>
        <div class="dt-prefs-cols">
          <div class="dt-prefcol" data-lb-col="fav">
            <div class="lb-col-head">
              <h4>喜欢的文档 <small data-lib-count="fav">${favShownInit}${qFav ? ' / ' + favSorted.length : ' / ' + favAll.length}</small></h4>
              <div class="lb-tools">
                <select class="lb-select" data-lb-sel="lbFavState" aria-label="喜欢文档阅读状态筛选">
                  ${selOpt('all', S.lbFavState, '全部状态')}${selOpt('unread', S.lbFavState, '未读')}${selOpt('reading', S.lbFavState, '在读')}${selOpt('done', S.lbFavState, '已读')}
                </select>
                <select class="lb-select" data-lb-sel="lbFavSource" aria-label="喜欢文档来源筛选">
                  ${selOpt('all', S.lbFavSource, '全部来源')}${selOpt('bmk', S.lbFavSource, '原生书签')}${selOpt('both', S.lbFavSource, '书签 + 收藏')}${selOpt('blk', S.lbFavSource, '收藏高亮')}
                </select>
                <select class="lb-select" data-lb-sel="lbFavSort" aria-label="喜欢文档排序">
                  ${selOpt('default', S.lbFavSort, '默认顺序')}${selOpt('recent', S.lbFavSort, '最近修改')}${selOpt('unread', S.lbFavSort, '未读优先')}${selOpt('name', S.lbFavSort, '按名称')}
                </select>
              </div>
            </div>
            <label class="lib-search">
              <span class="lib-search-ico">${ic('search')}</span>
              <input type="search" data-lib-search="fav" placeholder="搜喜欢文档：标题 / 路径 / 摘要" value="${esc(qFav)}" aria-label="搜索喜欢的文档" autocomplete="off" spellcheck="false">
              <button type="button" class="lib-search-x" data-lib-clear="fav" aria-label="清空喜欢文档搜索" ${qFav ? '' : 'hidden'}>×</button>
            </label>
            <div class="dt-list">${favHtml}</div>
            <div class="lib-search-empty" data-lib-empty="fav" ${qFav && !favShownInit ? '' : 'hidden'}>没有匹配“${esc(qFav)}”的喜欢文档</div>
          </div>
          <div class="dt-prefcol" data-lb-col="ol">
            <div class="lb-col-head">
              <h4>大纲收藏 <small data-lib-count="ol">${olShownInit}${qOl ? ' / ' + olList.length : ' / ' + olAll.length}</small></h4>
              <div class="lb-tools">
                <select class="lb-select" data-lb-sel="lbOlState" aria-label="大纲阅读状态筛选">
                  ${selOpt('all', S.lbOlState, '全部状态')}${selOpt('unread', S.lbOlState, '未读')}${selOpt('reading', S.lbOlState, '在读')}${selOpt('done', S.lbOlState, '已读')}
                </select>
                <select class="lb-select" data-lb-sel="lbOlGroup" aria-label="大纲分组筛选">
                  ${selOpt('', S.lbOlGroup, '全部分组')}${olGroups.map((g) => selOpt(g, S.lbOlGroup, g)).join('')}
                </select>
                <select class="lb-select" data-lb-sel="lbOlSort" aria-label="大纲排序">
                  ${selOpt('default', S.lbOlSort, '默认顺序')}${selOpt('unread', S.lbOlSort, '未读优先')}${selOpt('progress', S.lbOlSort, '进度从高到低')}${selOpt('title', S.lbOlSort, '按标题')}
                </select>
                <div class="lb-mini-seg" role="group" aria-label="大纲浏览方式">
                  <button type="button" class="${S.lbOlView === 'list' ? 'on' : ''}" data-lb-ol-view="list" aria-pressed="${S.lbOlView === 'list'}">列表</button>
                  <button type="button" class="${S.lbOlView === 'doc' ? 'on' : ''}" data-lb-ol-view="doc" aria-pressed="${S.lbOlView === 'doc'}">按文档</button>
                </div>
              </div>
            </div>
            <label class="lib-search">
              <span class="lib-search-ico">${ic('search')}</span>
              <input type="search" data-lib-search="ol" placeholder="搜大纲收藏：标题 / 文件名 / 分组" value="${esc(qOl)}" aria-label="搜索大纲收藏" autocomplete="off" spellcheck="false">
              <button type="button" class="lib-search-x" data-lib-clear="ol" aria-label="清空大纲收藏搜索" ${qOl ? '' : 'hidden'}>×</button>
            </label>
            <div class="dt-list${S.lbOlView === 'doc' ? ' lb-grouped' : ''}">${outlineHtml}</div>
            <div class="lib-search-empty" data-lib-empty="ol" ${qOl && !olShownInit ? '' : 'hidden'}>没有匹配“${esc(qOl)}”的大纲收藏</div>
          </div>
        </div>
      </section>
    </div>`

    const rootEl = main()
    const bindCardOpen = (sel, attr, openFn) => {
      rootEl.querySelectorAll(sel).forEach((el) => {
        const runOpen = () => {
          const p = el.getAttribute(attr)
          if (!p) return
          if (openFn) openFn(el); else openDocOrObsidian(p)
        }
        el.onclick = (e) => {
          if (e.target.closest && e.target.closest('button')) return
          runOpen()
        }
        el.onkeydown = (e) => {
          if (e.key === 'Enter' && e.target === el) { e.preventDefault(); runOpen() }
        }
      })
    }
    bindCardOpen('.dt-fav[data-dt-doc]', 'data-dt-doc')
    bindCardOpen('.dt-ol[data-dt-outline]', 'data-dt-outline', (el) => {
      const k = el.getAttribute('data-dt-outline-key') || ''
      const b = olAll.find((x) => olKeyOf(x) === k) || { filePath: el.getAttribute('data-dt-outline') }
      openOutlineBookmark(b)
    })
    rootEl.querySelectorAll('[data-lb-chg-doc]').forEach((b) => { b.onclick = () => openDocOrObsidian(b.getAttribute('data-lb-chg-doc')) })
    rootEl.querySelectorAll('[data-lb-docjump]').forEach((b) => { b.onclick = () => openDocOrObsidian(b.getAttribute('data-lb-docjump')) })
    const bk = main().querySelector('[data-dt-backup]'); if (bk) bk.onclick = () => downloadPrefsBackup()
    main().querySelectorAll('[data-lb-trend-help]').forEach((b) => { b.onclick = () => openDrawer('文档变动与收藏口径说明', LH.trendGuideHtml()) })
    const bkHelp = main().querySelector('[data-lb-backup-help]')
    if (bkHelp) bkHelp.onclick = () => openDrawer('备份与导回 Obsidian 说明', `<div class="rt-day-detail">
      <p class="rt-note"><b>当前备份状态</b>：${esc(backupTxt)}</p>
      <p class="rt-note">导回方法：在 Obsidian「设置 → 大纲与质量 → 收藏 · 从 JSON 备份回导」选择本页导出的 JSON 即可预览并合并或覆盖。</p>
      <p class="rt-note">喜欢文档来自原生文件书签与收藏高亮块，大纲收藏来自大纲视图；阅读状态、本机置顶与名称行数设置只存在这台设备（名称行数设置也会写入本机存储），导出 JSON 时本机标记会一并带上。</p>
    </div>`)

    main().querySelectorAll('[data-lb-lines]').forEach((b) => {
      b.onclick = () => {
        const v = Number(b.getAttribute('data-lb-lines')) === 3 ? 3 : 2
        const cur = loadLibLocal()
        cur.nameLines = v
        saveLibLocal(cur)
        S.lbNameLines = v
        rerenderKeepScroll()
      }
    })
    main().querySelectorAll('[data-lb-jump]').forEach((b) => {
      b.onclick = () => {
        const kind = b.getAttribute('data-lb-jump')
        const col = main().querySelector(`[data-lb-col="${kind}"]`)
        if (!col) return
        try { col.scrollIntoView({ behavior: 'smooth', block: 'start' }) } catch (e) { col.scrollIntoView() }
        col.classList.add('lb-col-flash')
        setTimeout(() => { col.classList.remove('lb-col-flash') }, 900)
      }
    })
    main().querySelectorAll('[data-lb-day-tip]').forEach((r) => { r.addEventListener('click', () => toast(r.getAttribute('data-lb-day-tip'))) })
    const goFiles = main().querySelector('[data-lb-go-files]'); if (goFiles) goFiles.onclick = () => go('#/files')

    main().querySelectorAll('[data-lib-filter]').forEach((b) => { b.onclick = () => { S.libFilter = b.getAttribute('data-lib-filter') || 'all'; rerenderKeepScroll() } })
    main().querySelectorAll('[data-lb-sel]').forEach((sel) => { sel.onchange = () => { S[sel.getAttribute('data-lb-sel')] = sel.value; rerenderKeepScroll() } })
    main().querySelectorAll('[data-lb-ol-view]').forEach((b) => { b.onclick = () => { S.lbOlView = b.getAttribute('data-lb-ol-view'); rerenderKeepScroll() } })
    main().querySelectorAll('[data-lb-chg-mode]').forEach((b) => { b.onclick = () => { S.lbChgMode = b.getAttribute('data-lb-chg-mode'); rerenderKeepScroll() } })

    main().querySelectorAll('[data-lb-pin]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        const p = b.getAttribute('data-lb-pin')
        const cur = loadLibLocal()
        const i = cur.pins.indexOf(p)
        if (i >= 0) cur.pins.splice(i, 1); else cur.pins.unshift(p)
        saveLibLocal(cur)
        toast(i >= 0 ? '已取消本机置顶' : '已在本机置顶到喜欢栏前部')
        rerenderKeepScroll()
      }
    })
    main().querySelectorAll('[data-lb-fav-cycle]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        const p = b.getAttribute('data-lb-fav-cycle')
        const item = favAll.find((x) => x.path === p)
        const base = item && item.readState === '已读' ? '已读' : item && item.readState === '在读' ? '在读' : '未读'
        const nextMap = { 未读: '在读', 在读: '已读', 已读: '未读' }
        const nowSt = (local.favRead[p] || base)
        const next = nextMap[nowSt] || '未读'
        const cur = loadLibLocal()
        if (next === base) delete cur.favRead[p]; else cur.favRead[p] = next
        saveLibLocal(cur)
        toast(`「${String(item && item.name || p).replace(/\.md$/i, '')}」本机标记为 ${next}`)
        rerenderKeepScroll()
      }
    })
    main().querySelectorAll('[data-lb-ol-cycle]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        const k = b.getAttribute('data-lb-ol-cycle')
        const item = olAll.find((x) => olKeyOf(x) === k)
        const base = item && item.readState === 'done' ? 'done' : item && item.readState === 'reading' ? 'reading' : 'unread'
        const nextMap = { unread: 'reading', reading: 'done', done: 'unread' }
        const nowSt = (local.olRead[k] || base)
        const next = nextMap[nowSt] || 'unread'
        const cur = loadLibLocal()
        if (next === base) delete cur.olRead[k]; else cur.olRead[k] = next
        saveLibLocal(cur)
        toast(`大纲「${String(item && (item.displayName || item.title) || '').slice(0, 18)}」本机标记为 ${olStateLabel(next)}`)
        rerenderKeepScroll()
      }
    })

    const applyLibSearch = (kind) => {
      const isFav = kind === 'fav'
      const key = isFav ? 'libQueryFav' : 'libQueryOl'
      const raw = String(S[key] || '').trim()
      const val = raw.toLowerCase()
      const rows = main().querySelectorAll(isFav ? '.dt-fav' : '.dt-ol')
      let n = 0
      rows.forEach((r) => {
        const hit = !val || String(r.getAttribute('data-search') || '').indexOf(val) >= 0
        r.classList.toggle('lib-hide', !hit)
        if (hit) n++
      })
      if (!isFav) {
        main().querySelectorAll('.lb-ol-docgroup').forEach((g) => {
          const anyVisible = Array.from(g.querySelectorAll('.dt-ol')).some((x) => !x.classList.contains('lib-hide'))
          g.classList.toggle('lib-hide', !anyVisible)
        })
      }
      const listLen = isFav ? favSorted.length : olList.length
      const totalLen = isFav ? favAll.length : olAll.length
      const cnt = main().querySelector(`[data-lib-count="${kind}"]`)
      if (cnt) cnt.textContent = `${n}${raw ? ' / ' + listLen : ' / ' + totalLen}`
      const emp = main().querySelector(`[data-lib-empty="${kind}"]`)
      if (emp) { emp.hidden = !raw || n > 0; emp.textContent = `没有匹配“${raw}”的${isFav ? '喜欢文档' : '大纲收藏'}` }
      const clr = main().querySelector(`[data-lib-clear="${kind}"]`)
      if (clr) clr.hidden = !raw
    }
    ;['fav', 'ol'].forEach((kind) => {
      const inp = main().querySelector(`[data-lib-search="${kind}"]`)
      if (!inp) return
      const key = kind === 'fav' ? 'libQueryFav' : 'libQueryOl'
      inp.addEventListener('input', () => { S[key] = inp.value; applyLibSearch(kind) })
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); if (S[key]) { S[key] = ''; inp.value = ''; applyLibSearch(kind); inp.focus() } }
      })
      const clr = main().querySelector(`[data-lib-clear="${kind}"]`)
      if (clr) clr.addEventListener('click', () => { S[key] = ''; inp.value = ''; inp.focus(); applyLibSearch(kind) })
    })
  }

  function renderData() {
    const now = Date.now()
    const base = filteredBlocks()
    const range = S.dataRange || 'all'
    const today0 = new Date(); today0.setHours(0, 0, 0, 0)
    const dayKeyOf = (ms) => views.dayKey(ms)
    const todayKey = dayKeyOf(today0.getTime())
    let fromKey = ''
    if (range === '7') fromKey = dayKeyOf(today0.getTime() - 6 * 86400000)
    else if (range === '30') fromKey = dayKeyOf(today0.getTime() - 29 * 86400000)
    else if (range === 'month') fromKey = todayKey.slice(0, 7) + '-01'
    const inRange = (b) => !fromKey || dayKeyOf(views.blockCreatedAt(b)) >= fromKey
    const list = base.filter(inRange)

    const chars = list.reduce((n, b) => n + String(b.content || '').replace(/\s/g, '').length, 0)
    const liked = list.filter((b) => store.likeLevel(b.id) > 0 || !!(b.meta && (b.meta.isFavorite || b.meta.isStar))).length
    const daySet = new Set()
    for (const b of list) { const k = dayKeyOf(views.blockCreatedAt(b)); if (k) daySet.add(k) }
    const sortedDays = [...daySet].sort()
    let best = 0, cur = 0, prevMs = null
    for (const k of sortedDays) {
      const ms = new Date(k + 'T00:00:00').getTime()
      if (prevMs != null && Math.round((ms - prevMs) / 86400000) === 1) cur++
      else cur = 1
      if (cur > best) best = cur
      prevMs = ms
    }

    const byDay = new Map()
    for (const b of base) { const k = dayKeyOf(views.blockCreatedAt(b)); byDay.set(k, (byDay.get(k) || 0) + 1) }
    // 如果快照里最近 30 天没有记录（例如很久没打开 Obsidian），
    // 就把节奏图锚到「最近一条记录」上，避免整块空图像坏了；同时如实标注截止日期。
    const last30Has = byDay.size && [...byDay.keys()].some((k) => k >= dayKeyOf(today0.getTime() - 29 * 86400000) && k <= todayKey)
    const latestKey = byDay.size ? [...byDay.keys()].sort().pop() : ''
    const anchorMs = (!last30Has && latestKey) ? new Date(latestKey + 'T00:00:00').getTime() : today0.getTime()
    const anchorKey = dayKeyOf(anchorMs)
    const bars = []
    for (let i = 29; i >= 0; i--) {
      const ms = anchorMs - i * 86400000
      const k = dayKeyOf(ms)
      const d = new Date(ms)
      bars.push({ k, n: byDay.get(k) || 0, label: `${d.getMonth() + 1}/${d.getDate()}` })
    }
    const barMax = Math.max(1, ...bars.map((x) => x.n))
    const active30 = bars.filter((x) => x.n > 0).length
    const rhythmTitle = last30Has || !latestKey ? '近 30 天节奏' : `最近记录 30 天（截至 ${anchorKey}）`
    const monthKey = todayKey.slice(0, 7)
    const monthN = base.filter((b) => dayKeyOf(views.blockCreatedAt(b)).slice(0, 7) === monthKey).length

    const themeCount = new Map()
    const tagCount = new Map()
    for (const b of list) {
      if (b.theme) themeCount.set(b.theme, (themeCount.get(b.theme) || 0) + 1)
      for (const t of views.splitTags(b.tags)) tagCount.set(t, (tagCount.get(t) || 0) + 1)
    }
    const topThemes = [...themeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
    const topTags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
    const tagMax = Math.max(1, ...topTags.map((x) => x[1]))

    // v2.4 统计视图补充：活跃时段 / 星期分布 / 高产文档 / 近六个月趋势（均只读当前快照与范围）
    const hourBuckets = Array(24).fill(0)
    const weekBuckets = Array(7).fill(0)
    for (const b of list) {
      const t = Number(views.blockCreatedAt(b)) || 0
      if (!t) continue
      const d = new Date(t)
      hourBuckets[d.getHours()] += 1
      weekBuckets[(d.getDay() + 6) % 7] += 1
    }
    const hourMax = Math.max(1, ...hourBuckets)
    const weekMax = Math.max(1, ...weekBuckets)
    const weekNames = ['一', '二', '三', '四', '五', '六', '日']
    const docBlockCount = new Map()
    for (const b of list) {
      const p = b && b.filePath
      if (p) docBlockCount.set(p, (docBlockCount.get(p) || 0) + 1)
    }
    const topDocs = [...docBlockCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6)
    const monthCountAll = new Map()
    for (const b of base) {
      const k = dayKeyOf(views.blockCreatedAt(b))
      if (k) { const mk = k.slice(0, 7); monthCountAll.set(mk, (monthCountAll.get(mk) || 0) + 1) }
    }
    const monthBars = []
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(today0.getFullYear(), today0.getMonth() - i, 1)
      const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
      monthBars.push({ k, label: `${dt.getMonth() + 1}月`, n: monthCountAll.get(k) || 0 })
    }
    const trendMax = Math.max(1, ...monthBars.map((m) => m.n))

    const gen = S.gen || (S.snap && S.snap.generatedAt) || 0
    const genRel = gen ? views.relativeTime(gen, now) : '未知'
    const genAbs = gen ? genStamp(gen) : '—'
    const srcLabel = S.demo ? '演示样例' : (S.srcName || 'snapshot.json')
    const freshTone = !gen ? 'unknown' : (now - gen > 14 * 86400000 ? 'stale' : 'fresh')
    const rangeLabel = { all: '全部', month: '本月', 30: '近 30 天', 7: '近 7 天' }[range] || '全部'
    const fmtN = (n) => (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n))
    const libData = dataLibrary()
    const pct = (n, d) => (d > 0 ? Math.round((n / d) * 100) : 0)
    const readPct = libData.has ? pct(libData.readTotal, libData.totalDocs) : 0

    // v1.3：数据页顶部「仓库概况」（全库总字数 / 文档数 / 高亮块 / 插件使用 + 本月变动）
    const vo = vaultOverview(libData, today0)
    const voDelta = (cur, prev) => {
      const d = cur - prev
      return d === 0 ? '与上月持平' : d > 0 ? `较上月 +${d}` : `较上月 ${d}`
    }
    const fmtMin = (sec) => {
      const m = Math.round((Number(sec) || 0) / 60)
      if (m < 60) return `${m} 分`
      const h = Math.floor(m / 60), r = m % 60
      return r ? `${h} 小时 ${r} 分` : `${h} 小时`
    }
    const vs = vo.vaultStats
    const pu = vo.pluginUsage
    const vaultBars = vo.daily.map((x) => {
      const tot = x.docs + x.blocks
      const h = tot ? Math.max(8, Math.round((tot / vo.maxTotal) * 100)) : 0
      return `<span class="dt-vm-bar${tot ? ' has' : ''}${x.d > vo.todayDate ? ' is-future' : ''}" title="${vo.monthLabel}${x.d} 日 · 改动文档 ${x.docs} 篇 · 新增高亮块 ${x.blocks} 块">${tot ? `<i style="height:${h}%"></i>` : '<i></i>'}</span>`
    }).join('')
    const vaultHtml = `<section class="dt-sec dt-vault" aria-label="仓库概况">
      <div class="dt-sec-h"><h3>仓库概况</h3><span>全库 · 截至快照 ${gen ? esc(genAbs) : '未知'}</span></div>
      <div class="dt-vault-tiles">
        <div class="dt-vault-tile">
          <span>总字数</span>
          <b>${vs ? fmtN(vs.totalWords) : '—'}</b>
          <small>${vs ? `${vs.wordDocs} 篇计入 · 插件口径` : '重新导出镜像后补齐'}</small>
        </div>
        <div class="dt-vault-tile">
          <span>文档数量</span>
          <b>${fmtN(vo.docTotal)}</b>
          <small>${libData.has ? `${vo.withHl} 篇有高亮 · ${Math.max(0, vo.docTotal - vo.withHl)} 篇无` : `快照含 ${vo.withHl} 篇有高亮文档`}</small>
        </div>
        <div class="dt-vault-tile">
          <span>高亮块</span>
          <b>${fmtN(vo.blockTotal)}</b>
          <small>${vo.withHl ? `篇均 ${(vo.blockTotal / Math.max(1, vo.withHl)).toFixed(1)} 块 · 覆盖 ${vo.withHl} 篇` : '全库快照块数'}</small>
        </div>
        <button type="button" class="dt-vault-tile dt-vault-usage" data-dt-go="#/plugin-usage" title="打开插件使用概况">
          <span>${ic('clock')} 插件使用</span>
          <i class="dt-vault-go">${ic('arrow-right')}</i>
          <b>${pu ? fmtMin(pu.todaySec) : '未同步'}</b>
          <small>${pu ? `今日停留 · 累计 ${fmtMin(pu.totalSec)}` : '点开查看停留与互动概况'}</small>
        </button>
      </div>
      <div class="dt-vm">
        <div class="dt-vm-h">
          <b>本月变动 <em>${vo.monthLabel}</em></b>
          <span>${vo.hasMonthData ? `对比上月：${voDelta(vo.modDocs, vo.prevModDocs)} 改动 · ${voDelta(vo.newBlocks, vo.prevNewBlocks)} 新增块` : (gen ? `快照生成于 ${esc(genAbs)}，本月暂无改动记录` : '本月暂无改动记录')}</span>
        </div>
        <div class="dt-vm-grid">
          <div class="dt-vm-stat"><span>新建文档</span><b>${vo.newDocs}</b><small>${voDelta(vo.newDocs, vo.prevNewDocs)}</small></div>
          <div class="dt-vm-stat"><span>改动文档</span><b>${vo.modDocs}</b><small>${voDelta(vo.modDocs, vo.prevModDocs)}</small></div>
          <div class="dt-vm-stat"><span>新增高亮块</span><b>${vo.newBlocks}</b><small>${voDelta(vo.newBlocks, vo.prevNewBlocks)}</small></div>
          <div class="dt-vm-stat"><span>活跃天数</span><b>${vo.activeDays}<i>/${vo.daysInMonth}</i></b><small>有改动的自然日</small></div>
        </div>
        ${vo.hasMonthData ? `<div class="dt-vm-bars" role="img" aria-label="${vo.monthLabel}每日变动：改动文档 ${vo.modDocs} 篇、新增高亮块 ${vo.newBlocks} 块、活跃 ${vo.activeDays} 天">${vaultBars}</div>
        <div class="dt-vm-x"><span>1 日</span><span>每日柱 = 改动文档 + 新增高亮块</span><span>${vo.daysInMonth} 日</span></div>` : ''}
      </div>
    </section>`

    // v2.8 增长图：双向蝶形图，只统计新增（高亮块按 createdAt、文档按 ctime 新建时间）
    const growthN = range === '7' ? 7 : 14
    const gBlockByDay = new Map()
    for (const b of (Array.isArray(S.snap.blocks) ? S.snap.blocks : [])) {
      const k = dayKeyOf(views.blockCreatedAt(b))
      if (k) gBlockByDay.set(k, (gBlockByDay.get(k) || 0) + 1)
    }
    const gRawDocs = Array.isArray(S.snap.docs) && S.snap.docs.length
      ? S.snap.docs
      : (Array.isArray(libData.docs) && libData.docs.length ? libData.docs : (Array.isArray(S.snap.files) ? S.snap.files : []))
    const gDocByDay = new Map()
    for (const d of gRawDocs) {
      const t = Number(d && d.ctime) || 0
      if (!t) continue
      const k = dayKeyOf(t)
      if (k) gDocByDay.set(k, (gDocByDay.get(k) || 0) + 1)
    }
    const gLatestKey = [...gBlockByDay.keys(), ...gDocByDay.keys()].sort().pop() || ''
    const gRecentFrom = dayKeyOf(today0.getTime() - (growthN - 1) * 86400000)
    const gIsRecent = !gLatestKey || gLatestKey >= gRecentFrom
    const gAnchorMs = gIsRecent ? today0.getTime() : new Date(gLatestKey + 'T00:00:00').getTime()
    const gAnchorKey = dayKeyOf(gAnchorMs)
    const growthRows = []
    for (let i = growthN - 1; i >= 0; i--) {
      const ms = gAnchorMs - i * 86400000
      const k = dayKeyOf(ms)
      const d = new Date(ms)
      growthRows.push({ k, label: `${d.getMonth() + 1}/${d.getDate()}`, b: gBlockByDay.get(k) || 0, d: gDocByDay.get(k) || 0 })
    }
    const growthBlockMax = Math.max(1, ...growthRows.map((x) => x.b))
    const growthDocMax = Math.max(1, ...growthRows.map((x) => x.d))
    const growthSumB = growthRows.reduce((s, x) => s + x.b, 0)
    const growthSumD = growthRows.reduce((s, x) => s + x.d, 0)
    const growthHtml = `<div class="dt-grow" role="img" aria-label="增长图：最近 ${growthN} 天新增高亮块 ${growthSumB} 块、新增文档 ${growthSumD} 篇">
      <div class="dt-grow-legend">
        <span><i class="dt-grow-dot b"></i>新增高亮块 <b>${growthSumB}</b></span>
        <span><i class="dt-grow-dot d"></i>新增文档 <b>${growthSumD}</b></span>
        <small>只统计新增 · 左右各自按本区间最大值缩放</small>
      </div>
      <div class="dt-grow-ticks" aria-hidden="true"><span>100%</span><span>50%</span><span>0</span><span>50%</span><span>100%</span></div>
      <div class="dt-grow-rows">
        ${growthRows.map((r) => `<div class="dt-grow-row" title="${esc(r.k)} · 新增 ${r.b} 块 / 新增 ${r.d} 篇">
          <span class="dt-grow-date">${esc(r.label)}</span>
          <span class="dt-grow-side l"><span class="dt-grow-bar b${r.b ? '' : ' is0'}" style="width:${r.b ? Math.max(6, Math.round((r.b / growthBlockMax) * 100)) : 0}%">${r.b ? `<b>${r.b}</b>` : ''}</span></span>
          <i class="dt-grow-axis" aria-hidden="true"></i>
          <span class="dt-grow-side r"><span class="dt-grow-bar d${r.d ? '' : ' is0'}" style="width:${r.d ? Math.max(6, Math.round((r.d / growthDocMax) * 100)) : 0}%">${r.d ? `<b>${r.d}</b>` : ''}</span></span>
        </div>`).join('')}
      </div>
      ${growthSumB || growthSumD ? '' : `<div class="dt-grow-empty">这段时间还没有新增记录（只统计新建，改旧文档不算）</div>`}
    </div>`
    const ringC = 2 * Math.PI * 40
    const ringReadC = 2 * Math.PI * 14
    const pReadRaw = libData.totalDocs ? libData.readTotal / libData.totalDocs : 0
    const pMidRaw = libData.totalDocs ? libData.reading / libData.totalDocs : 0
    const pNoRaw = Math.max(0, 1 - pReadRaw - pMidRaw)
    const unreadN = Math.max(0, libData.totalDocs - libData.readTotal - libData.reading)
    const readDistAria = `已读 ${libData.readTotal} · 在读 ${libData.reading} · 未读 ${unreadN}`
    const readRingSvg = `<svg class="dt-ring" viewBox="0 0 100 100" role="img" aria-label="阅读状态：${readDistAria}">
      <circle class="dt-ring-bg" cx="50" cy="50" r="40"/>
      <circle class="dt-ring-seg ok" cx="50" cy="50" r="40" transform="rotate(-90 50 50)" stroke-dasharray="${(ringC * pReadRaw).toFixed(2)} ${(ringC * (1 - pReadRaw)).toFixed(2)}" stroke-dashoffset="0"/>
      <circle class="dt-ring-seg mid" cx="50" cy="50" r="40" transform="rotate(-90 50 50)" stroke-dasharray="${(ringC * pMidRaw).toFixed(2)} ${(ringC * (1 - pMidRaw)).toFixed(2)}" stroke-dashoffset="${(-ringC * pReadRaw).toFixed(2)}"/>
      <circle class="dt-ring-seg no" cx="50" cy="50" r="40" transform="rotate(-90 50 50)" stroke-dasharray="${(ringC * pNoRaw).toFixed(2)} ${(ringC * (1 - pNoRaw)).toFixed(2)}" stroke-dashoffset="${(-ringC * (pReadRaw + pMidRaw)).toFixed(2)}"/>
      <text class="dt-ring-num" x="50" y="47" text-anchor="middle">${readPct}%</text>
      <text class="dt-ring-lab" x="50" y="60" text-anchor="middle">已读率</text>
    </svg>`
    const miniRing = libData.has
      ? `<span class="dt-gauge" aria-hidden="true"><svg viewBox="0 0 36 36"><circle class="dt-gauge-bg" cx="18" cy="18" r="14"/><circle class="dt-gauge-val" cx="18" cy="18" r="14" transform="rotate(-90 18 18)" stroke-dasharray="${ringReadC.toFixed(2)}" stroke-dashoffset="${(ringReadC * (1 - readPct / 100)).toFixed(2)}"/></svg><em>${readPct}%</em></span>`
      : ''
    const fmtRel = (ts) => (ts ? views.relativeTime(Number(ts), now) : '时间未知')
    const readPill = (state) => {
      const s = state === '已读' || state === '在读' ? state : '未读'
      const cls = s === '已读' ? 'ok' : s === '在读' ? 'mid' : 'no'
      return `<i class="dt-r ${cls}">${s}</i>`
    }
    const kpi = (label, val, sub) => `<div class="dt-kpi"><span>${label}</span><b>${val}</b><small>${sub || ''}</small></div>`
    const peakHourV = list.length ? hourBuckets.indexOf(Math.max(...hourBuckets)) : -1
    const weekPeakIdx = list.length ? weekBuckets.indexOf(Math.max(...weekBuckets)) : -1

    // v2.8：数据页下半区改为多样可视化（不再连续堆柱状图 / 进度条）
    // 1) 30 天摘录热力（日历格，等级 0~4）——替代 30 根竖柱
    const firstHeatDay = new Date(anchorMs - 29 * 86400000)
    const heatLead = (firstHeatDay.getDay() + 6) % 7
    const heatLv = (n) => (!n ? 0 : Math.min(4, Math.max(1, Math.ceil((n / barMax) * 4))))
    const heatHtml = Array.from({ length: heatLead }, () => '<span class="dt-heat-pad" aria-hidden="true"></span>').join('')
      + bars.map((b, i) => {
        const lv = heatLv(b.n)
        return `<button class="dt-heat-d dt-hc${lv}${b.n ? ' has' : ''}${b.k === anchorKey ? ' is-end' : ''}" data-dt-day="${esc(b.k)}" title="${esc(b.k)} · ${b.n} 块" aria-label="${esc(b.k)} ${b.n} 块" style="--i:${i}"><span>${Number(b.k.slice(8))}</span>${b.n ? `<em>${b.n}</em>` : ''}</button>`
      }).join('')

    // 2) 摘录钟：24 根径向刻度（极坐标）——替代 24 根竖柱
    const clockCx = 90, clockCy = 90, clockR0 = 19, clockR1 = 68
    const clockLines = hourBuckets.map((n, h) => {
      const a = ((h * 15 - 90) * Math.PI) / 180
      const r2 = n ? clockR0 + 5 + Math.sqrt(n / hourMax) * (clockR1 - clockR0 - 5) : clockR0 + 3
      const x1 = clockCx + Math.cos(a) * clockR0, y1 = clockCy + Math.sin(a) * clockR0
      const x2 = clockCx + Math.cos(a) * r2, y2 = clockCy + Math.sin(a) * r2
      const peak = h === peakHourV && n > 0
      return `<line class="dt-clock-line${n ? ' has' : ''}${peak ? ' is-peak' : ''}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"><title>${h} 点 · ${n} 块</title></line>`
    }).join('')
    const clockSvg = `<svg class="dt-clock" viewBox="0 0 180 180" role="img" aria-label="24 小时摘录时段，高峰 ${peakHourV >= 0 ? peakHourV + ' 点' : '暂无'}">
      <circle class="dt-clock-ring" cx="${clockCx}" cy="${clockCy}" r="${clockR1 + 9}"/>
      ${clockLines}
      <circle class="dt-clock-hub" cx="${clockCx}" cy="${clockCy}" r="22"/>
      <text class="dt-clock-tick" x="90" y="9" text-anchor="middle">0</text>
      <text class="dt-clock-tick" x="171" y="94" text-anchor="middle">6</text>
      <text class="dt-clock-tick" x="90" y="177" text-anchor="middle">12</text>
      <text class="dt-clock-tick" x="9" y="94" text-anchor="middle">18</text>
      <text class="dt-clock-peak" x="90" y="86" text-anchor="middle">${peakHourV >= 0 ? peakHourV + ' 点' : '—'}</text>
      <text class="dt-clock-lab" x="90" y="99" text-anchor="middle">${peakHourV >= 0 ? '落笔高峰' : '暂无记录'}</text>
    </svg>`
    const clockQuads = [0, 1, 2, 3].map((i) => hourBuckets.slice(i * 6, i * 6 + 6).reduce((a, b) => a + b, 0))
    const clockSumHtml = [['凌晨', 0], ['上午', 1], ['午后', 2], ['夜晚', 3]]
      .map(([l, i]) => `<span><i></i>${l} <b>${clockQuads[i]}</b></span>`).join('')

    // 3) 星期气泡（面积编码 + 基线）+ 工作日 / 周末小结，避免卡片内部留白
    const weekTotal = weekBuckets.reduce((a, b) => a + b, 0)
    const weekWork = weekBuckets.slice(0, 5).reduce((a, b) => a + b, 0)
    const weekEnd = weekBuckets[5] + weekBuckets[6]
    const weekBaseY = 126
    const weekSvg = `<svg class="dt-week-svg" viewBox="0 0 280 186" role="img" aria-label="星期分布，最常落笔 周${weekPeakIdx >= 0 ? weekNames[weekPeakIdx] : '—'}">
      <line class="dt-week-base" x1="12" y1="${weekBaseY}" x2="268" y2="${weekBaseY}"/>
      ${weekBuckets.map((n, i) => {
        const r = n ? Math.max(5.5, Math.sqrt(n / weekMax) * 25) : 3
        const x = 26 + i * 38
        const cy = weekBaseY - r
        const peak = n > 0 && n === weekMax
        return `<g class="dt-bubble-g${peak ? ' is-peak' : ''}"><circle class="dt-bubble${n ? ' has' : ''}" cx="${x}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}"><title>周${weekNames[i]} · ${n} 块</title></circle><text class="dt-bubble-n" x="${x}" y="${(cy - r - 5).toFixed(1)}" text-anchor="middle">${n || ''}</text><text class="dt-bubble-d" x="${x}" y="156" text-anchor="middle">${weekNames[i]}</text></g>`
      }).join('')}
    </svg>`
    const weekSumHtml = `<div class="dt-week-sum">
      <span><i></i>工作日 <b>${weekWork}</b><em>${pct(weekWork, weekTotal)}%</em></span>
      <span><i></i>周末 <b>${weekEnd}</b><em>${pct(weekEnd, weekTotal)}%</em></span>
    </div>`

    // 4) 高产文档：名次榜（去掉横向进度条）
    const docsRankHtml = topDocs.length
      ? topDocs.map(([path, n], i) => {
          const nm = String(path.split('/').pop() || path).replace(/\.md$/i, '')
          const dir = path.split('/').slice(0, -1).join('/') || '库根'
          return `<button class="dt-rank${i < 3 ? ' is-top' : ''}" data-dt-doc="${esc(path)}" title="打开 ${esc(path)}">
            <span class="dt-rank-no">${String(i + 1).padStart(2, '0')}</span>
            <span class="dt-rank-main"><b>${esc(nm)}</b><small>${esc(dir)}</small></span>
            <span class="dt-rank-n"><b>${n}</b><i>块</i></span>
          </button>`
        }).join('')
      : '<div class="dt-quiet">这个范围内还没有摘录。</div>'

    // 5) 近六个月趋势：平滑面积折线（viewBox 放大到接近实际显示尺寸，线宽用 non-scaling-stroke 保持精细）
    const trendX0 = 20, trendX1 = 358, trendTop = 26, trendBase = 126
    const trendPts = monthBars.map((m, i) => {
      const x = trendX0 + (i / Math.max(1, monthBars.length - 1)) * (trendX1 - trendX0)
      const y = trendBase - (m.n / trendMax) * (trendBase - trendTop)
      return { x, y, m }
    })
    // 单调三次插值（不过冲、不跌破基线），让折线有丝滑弧度而不是生硬折角
    const trendSlopes = (() => {
      const n = trendPts.length
      if (n < 2) return []
      const d = []
      for (let i = 0; i < n - 1; i++) d.push((trendPts[i + 1].y - trendPts[i].y) / (trendPts[i + 1].x - trendPts[i].x))
      const m = Array(n).fill(0)
      m[0] = d[0]; m[n - 1] = d[n - 2]
      for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])
      return m
    })()
    const trendLinePath = trendPts.map((p, i) => {
      if (!i) return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`
      const prev = trendPts[i - 1], dx = (p.x - prev.x) / 3
      const c1y = prev.y + trendSlopes[i - 1] * dx, c2y = p.y - trendSlopes[i] * dx
      return `C${(prev.x + dx).toFixed(1)} ${c1y.toFixed(1)} ${(p.x - dx).toFixed(1)} ${c2y.toFixed(1)} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`
    }).join(' ')
    const trendFirst = trendPts[0], trendLast = trendPts[trendPts.length - 1]
    const trendAreaPath = `${trendLinePath} L${trendLast.x.toFixed(1)} ${trendBase} L${trendFirst.x.toFixed(1)} ${trendBase} Z`
    const trendGridVals = [...new Set([trendMax, Math.round(trendMax / 2), 0])]
    // 无纵轴数字，保留 3 条细虚线做高度参考；数值直接标在节点上，避免“120”两处重复
    const trendGridHtml = trendGridVals.map((v) => {
      const y = trendBase - (v / trendMax) * (trendBase - trendTop)
      return `<line class="dt-line-grid" x1="${trendX0 - 4}" y1="${y.toFixed(1)}" x2="${trendX1 + 4}" y2="${y.toFixed(1)}"/>`
    }).join('')
    const trendSvg = `<svg class="dt-line-chart" viewBox="0 0 380 170" role="img" aria-label="近六个月每月新增块数趋势">
      <defs><linearGradient id="dtLineFill" x1="0" y1="0" x2="0" y2="1">
        <stop class="dt-line-stop-a" offset="0"/><stop class="dt-line-stop-b" offset="1"/>
      </linearGradient></defs>
      ${trendGridHtml}
      <line class="dt-line-base" x1="${trendX0}" y1="${trendBase}" x2="${trendX1}" y2="${trendBase}"/>
      <path class="dt-line-area" d="${trendAreaPath}" fill="url(#dtLineFill)"/>
      <path class="dt-line-path" d="${trendLinePath}"/>
      ${trendPts.map((p) => {
        const isNow = p.m.k === monthKey
        const isPeak = p.m.n > 0 && p.m.n === trendMax
        return `<g class="dt-line-pt${isNow ? ' is-now' : ''}${isPeak ? ' is-peak' : ''}">
          ${isNow ? `<circle class="dt-line-halo" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="9"/>` : ''}
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isNow ? 4.8 : 3.4}"><title>${esc(p.m.k)} · ${p.m.n} 块</title></circle>
          <text class="dt-line-val" x="${p.x.toFixed(1)}" y="${(p.y - (isNow ? 12 : 9)).toFixed(1)}" text-anchor="middle">${p.m.n || ''}</text>
          <text class="dt-line-mon" x="${p.x.toFixed(1)}" y="152" text-anchor="middle">${esc(p.m.label)}</text>
        </g>`
      }).join('')}
    </svg>`

    // 6) 主题版图：甜甜圈环 + 图例（替代横向条）
    const themeTotal = topThemes.reduce((s, x) => s + x[1], 0) || 1
    const themeMix = (i) => `color-mix(in srgb, var(--accent) ${Math.max(28, 92 - i * 13)}%, var(--panel-2))`
    const themeDonutHtml = topThemes.length
      ? (() => {
          let off = 0
          const segs = topThemes.map(([name, n], i) => {
            const len = (ringC * n) / themeTotal
            const s = `<circle class="dt-donut-seg" cx="50" cy="50" r="40" transform="rotate(-90 50 50)" style="stroke:${themeMix(i)};stroke-dasharray:${len.toFixed(2)} ${(ringC - len).toFixed(2)};stroke-dashoffset:${(-off).toFixed(2)}"><title>${esc(name)} · ${n} 块</title></circle>`
            off += len
            return s
          }).join('')
          return `<svg class="dt-donut" viewBox="0 0 100 100" role="img" aria-label="主题分布">
            <circle class="dt-donut-bg" cx="50" cy="50" r="40"/>
            ${segs}
            <text class="dt-donut-num" x="50" y="47" text-anchor="middle">${themeTotal}</text>
            <text class="dt-donut-lab" x="50" y="60" text-anchor="middle">${topThemes.length} 个主题</text>
          </svg>`
        })()
      : ''
    const themeLegendHtml = topThemes.length
      ? topThemes.map(([name, n], i) => `<button class="dt-theme-leg" data-dt-theme="${esc(name)}" title="去时间流看「${esc(name)}」主题高亮块"><i style="background:${themeMix(i)}"></i><span>${esc(name)}</span><b>${n}</b><small>${pct(n, list.length)}%</small></button>`).join('')
      : '<div class="dt-quiet">还没有主题数据</div>'

    // 7) 高频标签：字号权重词云（保留点标签去时间流）
    const tagHtml = topTags.length
      ? topTags.map(([name, n]) => {
          const ratio = n / tagMax
          const w = ratio > 0.75 ? 4 : ratio > 0.5 ? 3 : ratio > 0.28 ? 2 : 1
          return `<button class="dt-tag dt-cloud-tag dt-w${w}" data-dt-tag="${esc(name)}" style="font-size:${{ 1: 12.5, 2: 14.5, 3: 17.5, 4: 21 }[w]}px"><span>#${esc(name)}</span><b>${n}</b></button>`
        }).join('')
      : '<div class="dt-quiet">还没有标签数据</div>'

    // ---- 本库概况 / 最近变化 / 最近摘录 / 喜欢与大纲（v2.3） ----
    const docFullSet = new Set((Array.isArray(S.snap.docs) ? S.snap.docs : []).map((d) => d && d.path))
    const baseChangeDocs = libData.has && libData.docs.length
      ? libData.docs.slice()
      : libData.files.map((f) => ({ ...f, readState: '未读', hasHighlights: (f.blockCount || 0) > 0 }))
    baseChangeDocs.sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0))
    const recentChanges = baseChangeDocs.slice(0, 6)
    const changeHtml = recentChanges.length
      ? recentChanges.map((d) => {
          const dir = String(d.path || '').split('/').slice(0, -1).join('/') || '库根'
          const cnt = Number(d.blockCount || 0)
          return `<button class="dt-change" data-dt-doc="${esc(d.path)}" title="打开 ${esc(d.name || d.path)}">
            <span class="dt-change-main">
              <b>${esc(String(d.name || d.path).replace(/\.md$/i, ''))}</b>
              <small>${esc(fmtRel(d.mtime))} · ${esc(dir)}</small>
            </span>
            <span class="dt-change-meta">
              <em class="${cnt ? '' : 'dim'}">${cnt ? cnt + ' 块' : '无高亮'}</em>
              ${libData.has ? readPill(d.readState) : ''}
            </span>
          </button>`
        }).join('')
      : '<div class="dt-quiet">还没有文档记录。</div>'

    const artMap = new Map()
    for (const b of list) {
      const fp = b && b.filePath
      if (!fp) continue
      const t = Number(views.blockCreatedAt(b)) || 0
      const cur = artMap.get(fp) || { path: fp, count: 0, latest: 0, latestId: '' }
      cur.count += 1
      if (t >= cur.latest) { cur.latest = t; cur.latestId = b.id || '' }
      artMap.set(fp, cur)
    }
    const recentArts = [...artMap.values()].sort((a, b) => b.latest - a.latest).slice(0, 6)
    const artHtml = recentArts.length
      ? recentArts.map((a) => {
          const name = String(a.path.split('/').pop() || a.path).replace(/\.md$/i, '')
          return `<button class="dt-art" data-dt-art="${esc(a.path)}" data-dt-block="${esc(a.latestId || '')}" title="打开 ${esc(name)}">
            <span class="dt-art-main"><b>${esc(name)}</b><small>${esc(a.path)}</small></span>
            <span class="dt-art-meta"><em>+${a.count} 块</em><small>${esc(fmtRel(a.latest))}</small></span>
          </button>`
        }).join('')
      : `<div class="dt-quiet">${rangeLabel}没有新增高亮块。</div>`

    const favSourceLabel = (s) => (s === 'both' ? '书签 + 收藏' : s === 'favorite-block' ? '收藏高亮' : '原生书签')
    const favHtml = libData.favoriteDocs.length
      ? libData.favoriteDocs.slice(0, 8).map((d) => `<button class="dt-fav" data-dt-doc="${esc(d.path)}" title="打开 ${esc(d.name || d.path)}">
          <span class="dt-fav-top">
            <b>${esc(String(d.name || d.path).replace(/\.md$/i, ''))}</b>
            <i class="dt-src">${esc(favSourceLabel(d.source))}</i>
            ${readPill(d.readState)}
          </span>
          <span class="dt-fav-path">${esc(d.path)}</span>
          ${d.excerpt ? `<span class="dt-fav-ex">${esc(d.excerpt)}</span>` : ''}
        </button>`).join('')
      : '<div class="dt-quiet">还没有喜欢的文档。给文件加 Obsidian 原生书签，或收藏 / 星标高亮块，重新导出后会出现在这里。</div>'
    const outlineReadLabel = (s) => (s === 'done' ? '已读' : s === 'reading' ? '在读' : '未读')
    const outlineHtml = libData.outlineBookmarks.length
      ? libData.outlineBookmarks.slice(0, 8).map((b) => {
          const group = Array.isArray(b.groupPath) && b.groupPath.length ? ` · ${b.groupPath.join(' / ')}` : ''
          const prog = Number.isFinite(Number(b.progress)) ? `<em>${Number(b.progress)}%</em>` : ''
          const st = outlineReadLabel(b.readState)
          return `<button class="dt-ol" data-dt-outline="${esc(b.filePath)}" title="在 Obsidian 打开 ${esc(b.filePath)}">
            <span class="dt-ol-main">
              <b>${esc(b.displayName || b.title || '未命名标题')}</b>
              <small>${esc(b.fileName || b.filePath || '')}${esc(group)}</small>
            </span>
            <span class="dt-ol-meta">${readPill(st)}${prog}</span>
          </button>`
        }).join('')
      : '<div class="dt-quiet">还没有大纲收藏。在 Obsidian 收藏标题后重新导出镜像，这里会带分组、阅读状态与进度。</div>'
    const outlineDone = libData.outlineBookmarks.filter((b) => b.readState === 'done').length
    const ob = libData.outlineBackup
    const backupTxt = ob
      ? (ob.enabled
          ? (ob.exists ? `md 备份已就绪 · ${ob.path}` : `md 备份已开启，尚未生成 · ${ob.path}`)
          : `md 备份已关闭 · ${ob.path}`)
      : '尚未读取大纲备份状态'

    // v2.5 本期速览：把当前范围最值得先看的三件事拎到顶部（纯当前快照现算，不新增口径）
    const shortDoc = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '')
    const listDocN = new Set(list.map((b) => b.filePath).filter(Boolean)).size
    const avgPerDoc = listDocN ? (list.length / listDocN).toFixed(1) : '0'
    const peakHour = list.length ? hourBuckets.indexOf(Math.max(...hourBuckets)) : -1
    const topTheme = topThemes[0] || null
    const topDoc = topDocs[0] || null
    const readSub = libData.has
      ? `已读 ${libData.readTotal} · 在读 ${libData.reading} · 未读 ${Math.max(0, libData.totalDocs - libData.readTotal - libData.reading)}`
      : '旧快照未含全库文档，重新导出镜像后补齐'
    const rhythmMain = list.length ? `${daySet.size} 天有落笔` : '这段时间还没有落笔'
    const rhythmSub = list.length
      ? `最长连续 ${best} 天 · 篇均 ${avgPerDoc} 块${peakHour >= 0 ? ` · 高峰 ${peakHour} 点` : ''}`
      : '换一个时间范围，或回 Obsidian 重新导出最新镜像'
    const focusMain = topTheme ? `最爱主题「${esc(topTheme[0])}」` : '还没有主题分布'
    const focusSub = topTheme
      ? `${topTheme[1]} 块 · 占当前范围 ${pct(topTheme[1], list.length)}%${topDoc ? ` · 高产《${esc(shortDoc(topDoc[0]))}》${topDoc[1]} 块` : ''}`
      : '调整时间范围，或先摘录几条带主题的高亮块'
    const insightHtml = `<section class="dt-insights" aria-label="本期速览">
        <div class="dt-insight dt-has-gauge">
          <span class="dt-insight-lab">${ic('book')} 阅读进度</span>
          <b>${libData.has ? `全库已读率 ${readPct}%` : '阅读概况待补齐'}</b>
          <small>${readSub}</small>
          ${miniRing}
        </div>
        <div class="dt-insight">
          <span class="dt-insight-lab">${ic('clock')} 摘录节奏</span>
          <b>${rhythmMain}</b>
          <small>${rhythmSub}</small>
        </div>
        ${topTheme
          ? `<button class="dt-insight dt-insight-action" data-dt-theme="${esc(topTheme[0])}" title="按主题「${esc(topTheme[0])}」去时间流">
              <span class="dt-insight-lab">${ic('spark')} 偏好焦点</span>
              <b>${focusMain}</b>
              <small>${focusSub}</small>
              <span class="dt-insight-go">去时间流 ${ic('arrow-right')}</span>
            </button>`
          : `<div class="dt-insight">
              <span class="dt-insight-lab">${ic('spark')} 偏好焦点</span>
              <b>${focusMain}</b>
              <small>${focusSub}</small>
            </div>`}
      </section>`

    main().innerHTML = `<div class="dt">
      <header class="dt-head">
        <div><h2>数据</h2><p>${esc(S.snap.vaultName || '我的知识库')} · 只读快照，离线也能看</p></div>
        <span class="dt-fresh ${freshTone}"><i></i>${esc(genRel)}${gen ? ` · ${esc(genAbs)}` : ''}</span>
      </header>

      <section class="dt-sec dt-freshbar">
        <div class="dt-fresh-main">
          <span class="dt-fresh-lab">快照来源</span>
          <b>${esc(srcLabel)}</b>
          <small>${S.demo ? '演示数据；换成你自己的镜像后这里会显示你的快照' : '每次打开 App / 点刷新会重读最近一次导出的镜像'}</small>
        </div>
        <div class="dt-fresh-actions">
          <button class="dt-btn" data-dt-refresh="1">${ic('refresh')} 刷新</button>
          <button class="dt-btn ghost" data-dt-pick="1">${ic('folder')} 换镜像</button>
        </div>
      </section>

      ${vaultHtml}

      <div class="dt-range" role="group" aria-label="统计范围">
        <span class="dt-range-lab">区间统计</span>
        ${[['all', '全部'], ['month', '本月'], ['30', '近 30 天'], ['7', '近 7 天']].map(([k, l]) => `<button class="dt-chip${range === k ? ' on' : ''}" data-dt-range="${k}" aria-pressed="${range === k}">${l}</button>`).join('')}
        <span class="dt-range-note">${rangeLabel} · ${list.length} 块 · ${recentArts.length} 篇文章${hasTagSel() || S.themeFilter || S.dateRange ? '（已套用当前筛选）' : ''}</span>
      </div>

      <section class="dt-kpis">
        ${kpi('高亮块', fmtN(list.length), range === 'all' ? `全部 ${S.snap.blocks.length} 块` : `快照共 ${S.snap.blocks.length} 块`)}
        ${kpi('摘录文章', String(new Set(list.map((b) => b.filePath)).size), `区间内有新增 · 快照共 ${libData.has ? libData.withHighlights : (S.snap.files || []).length} 篇有块`)}
        ${kpi('主题 / 标签', `${themeCount.size} / ${tagCount.size}`, '去重后的主题与标签数')}
        ${kpi('总字数', fmtN(chars), '去空白后逐字计数')}
        ${kpi('本月新增', String(monthN), monthKey)}
        ${kpi('精华 / 收藏', String(liked), liked ? '带星标、精选或本机喜欢' : '还没有标记')}
      </section>

      ${insightHtml}

      <section class="dt-sec dt-overview" aria-label="本库概况">
        <div class="dt-sec-h"><h3>本库概况</h3><span>${libData.has ? `阅读状态来自属性「阅读状态」· 全库 ${libData.totalDocs} 篇` : '旧版快照未含全库文档 · 重新导出镜像后补齐'}</span></div>
        <div class="dt-ov-layout">
          <div class="dt-ov-main">
            <div class="dt-ov-grid">
              <div class="dt-ov-item"><span>全库文档</span><b>${fmtN(libData.totalDocs)}</b><small>${libData.has ? `已读率 ${readPct}% · 在读 ${libData.reading} 篇` : `仅含 ${libData.files.length} 篇有高亮文档`}</small></div>
              <div class="dt-ov-item"><span>有高亮块</span><b>${fmtN(libData.withHighlights)}</b><small>${libData.has ? `占全库 ${pct(libData.withHighlights, libData.totalDocs)}%` : '旧快照统计口径'}</small></div>
              <div class="dt-ov-item"><span>无高亮块</span><b>${fmtN(libData.withoutHighlights)}</b><small>${libData.has ? '等待摘录或整理' : '重新导出后可见'}</small></div>
              <div class="dt-ov-item"><span>已读</span><b>${libData.has ? fmtN(libData.readTotal) : '—'}</b><small>${libData.has ? `${libData.readTotal} / ${libData.totalDocs} 篇` : '重新导出后可见'}</small></div>
            </div>
            <div class="dt-matrix" role="table" aria-label="阅读与高亮块矩阵">
              <div class="dt-mx-row dt-mx-head" role="row"><span role="columnheader">整理概况</span><span role="columnheader">已读</span><span role="columnheader">未读</span><span role="columnheader">合计</span></div>
              <div class="dt-mx-row" role="row"><span role="rowheader">有高亮块</span><b>${libData.has ? libData.readWithHighlights : '—'}</b><b>${libData.has ? libData.unreadWithHighlights : '—'}</b><b>${fmtN(libData.withHighlights)}</b></div>
              <div class="dt-mx-row" role="row"><span role="rowheader">无高亮块</span><b>${libData.has ? libData.readNoHighlights : '—'}</b><b>${libData.has ? libData.unreadNoHighlights : '—'}</b><b>${fmtN(libData.withoutHighlights)}</b></div>
              <div class="dt-mx-row dt-mx-sum" role="row"><span role="rowheader">合计</span><b>${libData.has ? libData.readTotal : '—'}</b><b>${libData.has ? unreadN : '—'}</b><b>${fmtN(libData.totalDocs)}</b></div>
            </div>
            <div class="dt-ov-note">
              <span>在读 ${libData.has ? libData.reading : '—'} 篇（不计入已读率）</span>
              <span class="dt-ov-dot" aria-hidden="true">·</span>
              <span>已读率分母为全库 ${libData.has ? libData.totalDocs : '—'} 篇</span>
            </div>
          </div>
          <div class="dt-dist" aria-label="阅读状态分布">
            ${libData.has ? `<div class="dt-ring-wrap">${readRingSvg}</div>
              <div class="dt-dist-legend">
                <span><i class="ok"></i>已读 <b>${libData.readTotal}</b></span>
                <span><i class="mid"></i>在读 <b>${libData.reading}</b></span>
                <span><i class="no"></i>未读 <b>${unreadN}</b></span>
              </div>
              <div class="dt-dist-avg">区间篇均 <b>${list.length && new Set(list.map((b) => b.filePath)).size ? (list.length / new Set(list.map((b) => b.filePath)).size).toFixed(1) : '0'}</b> 块/篇</div>` : '<div class="dt-quiet">重新导出镜像后，这里会显示已读 / 在读 / 未读的总体分布。</div>'}
          </div>
        </div>
      </section>

      <div class="dt-two">
        <section class="dt-sec dt-panel" aria-label="最近变化">
          <div class="dt-sec-h"><h3>最近变化</h3><span>${libData.has ? '按文档修改时间 · 最近 ' + recentChanges.length + ' 篇' : (libData.files.length ? '旧快照 · 仅含高亮文档' : '')}</span></div>
          <div class="dt-list">${changeHtml}</div>
        </section>
        <section class="dt-sec dt-panel" aria-label="最近摘录">
          <div class="dt-sec-h"><h3>最近摘录</h3><span>${rangeLabel} · ${recentArts.length} 篇文章</span></div>
          <div class="dt-list">${artHtml}</div>
        </section>
      </div>

      <section class="dt-bento" aria-label="可视化洞察">
        <section class="dt-sec dt-panel dt-viz dt-span-12 dt-grow-card" aria-label="增长图">
          <div class="dt-sec-h"><h3>增长图</h3><span>只统计新增 · ${gIsRecent ? `最近 ${growthN} 天` : `截至 ${esc(gAnchorKey)} 的 ${growthN} 天`} · 高亮块按创建时间 / 文档按新建时间</span></div>
          ${growthHtml}
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-4 dt-clock-card" aria-label="摘录时段">
          <div class="dt-sec-h"><h3>摘录钟</h3><span>24 小时 · 径向着色</span></div>
          <div class="dt-clock-wrap">${clockSvg}</div>
          <div class="dt-clock-sum">${clockSumHtml}</div>
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-4 dt-week-card" aria-label="星期分布">
          <div class="dt-sec-h"><h3>星期分布</h3><span>${weekPeakIdx >= 0 ? `最常落笔 周${weekNames[weekPeakIdx]} · ${weekMax} 块` : '周一到周日'}</span></div>
          <div class="dt-week-wrap">${weekSvg}</div>
          ${weekSumHtml}
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-4 dt-docs-card" aria-label="高产文档">
          <div class="dt-sec-h"><h3>高产文档</h3><span>${rangeLabel} · 摘录块数 TOP ${topDocs.length}</span></div>
          <div class="dt-rank-list">${docsRankHtml}</div>
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-7 dt-line-card" aria-label="近六个月趋势">
          <div class="dt-sec-h"><h3>近六个月趋势</h3><span>每月新增高亮块 · 实心点为当月</span></div>
          <div class="dt-line-wrap">${trendSvg}</div>
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-5 dt-heat-card" aria-label="${rhythmTitle}">
          <div class="dt-sec-h"><h3>${rhythmTitle}</h3><span>${active30} 天有落笔 · 点任意一天去日历</span></div>
          <div class="dt-heat-head" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
          <div class="dt-heat" aria-label="30 天每日新增块数热力">${heatHtml}</div>
          <div class="dt-heat-foot">
            <span>${esc(bars[0].k)} → ${esc(anchorKey)}${last30Has || !latestKey ? '（今天）' : ''}</span>
            <span class="dt-heat-legend"><i class="dt-hc0"></i><i class="dt-hc1"></i><i class="dt-hc2"></i><i class="dt-hc3"></i><i class="dt-hc4"></i></span>
          </div>
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-6 dt-donut-card" aria-label="主题分布">
          <div class="dt-sec-h"><h3>主题版图</h3><span title="点击图例中的主题去时间流查看">${rangeLabel} · TOP ${topThemes.length}</span></div>
          ${topThemes.length
            ? `<div class="dt-donut-wrap">${themeDonutHtml}<div class="dt-theme-legend">${themeLegendHtml}</div></div>`
            : '<div class="dt-quiet">还没有主题数据</div>'}
        </section>

        <section class="dt-sec dt-panel dt-viz dt-span-6 dt-tag-card">
          <div class="dt-sec-h"><h3>高频标签</h3><span>字号 = 出现频次 · 点标签去时间流</span></div>
          <div class="dt-tags dt-tagcloud">${tagHtml}</div>
        </section>
      </section>

      <section class="dt-sec dt-quick">
        <div class="dt-quick-h">接下来</div>
        <div class="dt-quick-btns">
          <button class="dt-btn" data-dt-go="#/timeline">去时间流</button>
          <button class="dt-btn" data-dt-go="#/galaxy">星系星图</button>
          <button class="dt-btn ghost" data-dt-go="#/plugin-usage">插件使用</button>
          <button class="dt-btn ghost" data-dt-go="#/flip">翻几张</button>
          <button class="dt-btn ghost" data-dt-go="#/calendar">看日历</button>
          <button class="dt-btn ghost" data-dt-go="#/stats">详细统计</button>
        </div>
      </section>
      <p class="dt-foot">数字从当前快照现算，与日历 / 统计同一口径；不修改、不写回「高亮块镜像」目录。${libData.truncated ? '（全库文档超过 8000 篇，本页只保留最近修改的 8000 篇。）' : ''}</p>
    </div>`

    main().querySelectorAll('[data-dt-range]').forEach((b) => { b.onclick = () => { S.dataRange = b.getAttribute('data-dt-range'); render() } })
    main().querySelectorAll('[data-dt-day]').forEach((b) => { b.onclick = () => { const k = b.getAttribute('data-dt-day'); S.calYm = k.slice(0, 7); S.calDay = k; go('#/calendar') } })
    main().querySelectorAll('[data-dt-theme]').forEach((b) => { b.onclick = () => { S.themeFilter = b.getAttribute('data-dt-theme'); rebuildOrder(); go('#/timeline'); window.scrollTo(0, 0) } })
    main().querySelectorAll('[data-dt-tag]').forEach((b) => { b.onclick = () => { setTagOnly(b.getAttribute('data-dt-tag')); rebuildOrder(); go('#/timeline'); window.scrollTo(0, 0) } })
    main().querySelectorAll('[data-dt-doc]').forEach((b) => { b.onclick = () => openDocOrObsidian(b.getAttribute('data-dt-doc')) })
    main().querySelectorAll('[data-dt-outline]').forEach((b) => { b.onclick = () => openDocOrObsidian(b.getAttribute('data-dt-outline')) })
    main().querySelectorAll('[data-dt-art]').forEach((b) => {
      b.onclick = () => {
        const p = b.getAttribute('data-dt-art')
        if (docFullSet.has(p)) openDocOrObsidian(p)
        else {
          const bid = b.getAttribute('data-dt-block')
          if (bid) { go('#/block/' + encodeURIComponent(bid)); window.scrollTo(0, 0) }
          else openDocOrObsidian(p)
        }
      }
    })
    const bk = main().querySelector('[data-dt-backup]'); if (bk) bk.onclick = () => downloadPrefsBackup()
    main().querySelectorAll('[data-dt-go]').forEach((b) => { b.onclick = () => go(b.getAttribute('data-dt-go')) })
    const rb = main().querySelector('[data-dt-refresh]'); if (rb) rb.onclick = () => refresh()
    const pk = main().querySelector('[data-dt-pick]'); if (pk) pk.onclick = () => { if (isAndroid()) androidPick(); else if (hasDirPicker()) pickDirSmart(); else pickFileSmart() }
  }
    return { renderLibrary, renderData }
  }
  window.HL = window.HL || {}
  window.HL.appPages = { create }
})()
