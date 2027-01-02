/**
 * app-settings.js —— 「设置」页渲染层（App 1.6 P2 拆分自 app.js，2027-01-02 · 豆包工作）
 *
 * 沿用 app-pages.js / app-rhythm.js 的 ctx 注入范式：不直接访问 app.js 闭包，
 * 主题/字体常量、设置写入、数据导入导出与镜像动作全部由 app.js 注入；
 * 只导出 renderSettings 一个入口，含 1.5 设置搜索与分区跳转逻辑。
 */
;(function () {
  'use strict'
  function create(ctx) {
    const { S, store, THEMES, FONT_SCALES, FONTS, SW_VER, ic, esc, $, main, toast, go, applySettings, exportLikes, exportPrivateData, openPackFile, bindPackFile, loadDemo, isAndroid, androidPick, androidRescan, refresh, openMirrorDrawer, importAndroidAcks, importUsageAckText, syncBell, mirrorCardHtml, creationCardHtml, importLikes, clearLocalData } = ctx

  function renderSettings(fromRoute) {
    if (fromRoute && S.setQuery) S.setQuery = ''
    const setQ = String(S.setQuery || '')
    const liveIds = (S.snap && Array.isArray(S.snap.blocks) ? S.snap.blocks : []).map((b) => b.id)
    const orphanN = store.orphanLiked(liveIds).length
    const s = store.loadSettings()
    const seg = (arr, cur, attr) => arr.map((o) =>
      `<button class="seg${o.key === cur ? ' on' : ''}" data-${attr}="${o.key}">${o.name}</button>`).join('')
    main().innerHTML = `<div class="settings">
      <div class="set-head">
        <button id="set-back" class="mini">${ic('chev-left')} 返回</button>
        <b>设置</b>
        <span class="set-head-tip">改动即时生效</span>
      </div>
      <div class="set-tools" role="search">
        <div class="set-search">
          <span class="set-search-i" aria-hidden="true">${ic('search')}</span>
          <input id="set-search-q" type="search" value="${esc(setQ)}" placeholder="搜索设置项，如 主题 / 字体 / 云同步 / 数据" aria-label="搜索设置项" autocomplete="off" spellcheck="false">
          <button type="button" class="set-search-clear" id="set-search-clear" aria-label="清空搜索" ${setQ ? '' : 'hidden'}>${ic('close')}</button>
        </div>
        <div class="set-jump" data-set-jump aria-label="设置分区快速跳转"></div>
      </div>
      <div class="set-empty" data-set-empty hidden>
        <b>没有找到匹配的设置项</b>
        <span>换个关键词试试，或 <button type="button" class="set-link-btn" data-set-clear>清空搜索</button></span>
      </div>

      <section class="set-sec">
        <h3>主题</h3>
        <p class="set-note">五套完整气质：纸页（暖纸纤维 · 宋体）、日报（中性灰 · 报刊排版 · 墨黑标题与硬边投影）、墨夜（墨夜深底 · 暖金）、玻璃（Apple 风格清透流光 · 壳层磨砂）、奶油（森系奶油拟态 · 鼠尾草绿护眼）。侧栏顶部可随时一键切换；每套都含配套层次与对比度，不再需要单独切深浅。</p>
        <div class="theme-cards">
          ${THEMES.map((t) => `<button class="theme-card${t.key === s.theme ? ' on' : ''}" data-theme-pick="${t.key}" aria-pressed="${t.key === s.theme}">
            <span class="tc-prev tc-${t.key}" aria-hidden="true">
              <span class="tc-win">
                <span class="tc-side"><i></i><i></i><i></i></span>
                <span class="tc-body">
                  <span class="tc-top"><i></i><em></em></span>
                  <span class="tc-card"><b>字</b><i></i><i></i></span>
                  <span class="tc-tags"><em></em><em></em></span>
                </span>
              </span>
            </span>
            <span class="tc-meta"><b>${t.name}${t.key === s.theme ? `<span class="tc-check">${ic('check')}</span>` : ''}</b><small>${t.desc}</small></span>
          </button>`).join('')}
        </div>
      </section>

      <section class="set-sec">
        <h3>正文字号</h3>
        <div class="segbar">${seg(FONT_SCALES, s.fontScale, 'fs-pick')}</div>
        <div class="fs-prev">这是正文预览：高亮块卡片、文档全文、块详情都会用这个字号。</div>
        <h3>字体</h3>
        <div class="font-list">
          ${FONTS.map((f) => `<button class="font-row${f.key === s.font ? ' on' : ''}" data-font-pick="${f.key}">
            <span class="f-demo" style="font-family:${f.stack}">永</span>
            <span class="f-meta"><b>${f.name}</b><small>${f.desc}</small></span>
            <span class="f-check">${f.key === s.font ? ic('check') : ''}</span>
          </button>`).join('')}
        </div>
        <p class="set-note">字体均使用设备自带字形（离线可用），不下载远程字体文件。</p>
      </section>

      <section class="set-sec">
        <h3>卡片样式</h3>
        <p class="set-note">三档对应不同阅读场景：极简适合快速滚动，标准适合日常浏览，精美适合慢读。数据完全一致，随时可切（顶栏按钮也能切）。</p>
        <div class="cs-cards">
          ${store.CARD_STYLES.map((c) => `
            <button class="cs-card${c.key === s.cardStyle ? ' on' : ''}" data-cstyle-pick="${c.key}">
              <span class="cs-prev cs-prev-${c.key}" aria-hidden="true">
                ${c.key === 'list'
                  ? `<span class="p-theme">主题</span>
                     <span class="p-line"></span><span class="p-line short"></span><span class="p-line"></span>
                     <span class="p-meta"><i>#标签</i><i>#标签</i><em>128 字</em></span>`
                  : c.key === 'mag'
                    ? `<span class="p-band">标题</span>
                       <span class="p-paper"><i class="p-line"></i><i class="p-line short"></i><i class="p-line"></i></span>
                       <span class="p-kick"><span class="p-kicker">主题</span><em>128 字</em></span>`
                    : `<span class="p-head"><span class="p-theme">主题</span><em>2026-10-20</em></span>
                       <span class="p-title">标题</span>
                       <span class="p-line"></span><span class="p-line short"></span>
                       <span class="p-meta"><i>#标签</i><i>#标签</i><em>128 字</em></span>`}
              </span>
              <span class="cs-meta"><b>${c.name}</b><small>${c.desc}</small></span>
              <span class="cs-check">${c.key === s.cardStyle ? ic('check') : ''}</span>
            </button>`).join('')}
        </div>
      </section>

      <section class="set-sec">
        <h3>可访问性</h3>
        <div class="sw-list">
          <button class="sw-row" data-a11y-pick="a11yContrast" aria-pressed="${s.a11yContrast ? 'true' : 'false'}">
            <span class="sw-meta"><b>高对比</b><small>加深正文与分隔线、去掉毛玻璃和阴影。低视力、强光下看屏幕更省力；会让主题的「质感」变平，介意就别开。</small></span>
            <span class="sw-ind${s.a11yContrast ? ' on' : ''}"><i></i></span>
          </button>
          <button class="sw-row" data-a11y-pick="a11yMotion" aria-pressed="${s.a11yMotion ? 'true' : 'false'}">
            <span class="sw-meta"><b>减少动效</b><small>关掉过渡、淡入与平滑滚动。系统里已经关过动画的（prefers-reduced-motion）本来就会跟着关。</small></span>
            <span class="sw-ind${s.a11yMotion ? ' on' : ''}"><i></i></span>
          </button>
        </div>
        <p class="set-note">键盘操作：<b>Tab</b> 走动、<b>Enter / 空格</b> 触发；<b>/</b> 聚焦搜索、<b>Ctrl / ⌘ + K</b> 打开命令面板。焦点在哪个控件上会有明显的描边。</p>
      </section>

      <section class="set-sec">
        <h3>消息记录</h3>
        <p class="set-note">导入、刷新、归档、出错都会在顶栏 ${ic('bell')} 里留一条，方便你回头确认「刚才到底发生了什么」。只存本机，<b>不写镜像</b>；超出上限自动丢最老的。</p>
        <div class="segbar">${store.LOG_CAPS.map((n) =>
          `<button class="seg${Number(s.logCap) === n ? ' on' : ''}" data-logcap="${n}">${n ? n + ' 条' : '不记录'}</button>`).join('')}</div>
      </section>

      <section class="set-sec">
        <h3>启动页</h3>
        <p class="set-note">打开 App（网址不带参数）时先看到哪一页。默认进「数据」，不开 Obsidian 也能先看最近一次快照的总览。</p>
        <div class="segbar">${seg([
          { key: 'data', name: '数据' },
          { key: 'timeline', name: '时间流' },
          { key: 'home', name: '今日工作台' },
        ], s.startView || 'data', 'startview-pick')}</div>
      </section>

      ${mirrorCardHtml()}
      ${creationCardHtml()}

      <section class="set-sec">
        <h3>数据</h3>
        <div class="set-row" style="margin-bottom:10px">
          <div class="sr-text"><b>喜欢清单 · ${store.allLiked().size} 项${orphanN ? `（其中 ${orphanN} 项已失效）` : ''}</b>
            <small>只存在本机、<b>不写镜像</b>。换设备或换浏览器前导出一份 <b>我的喜欢.json</b>，到新设备导入即可（同 blockId 后来者覆盖）</small></div>
        </div>
        <button class="set-btn" id="set-private-export">导出我的数据包 v1（推荐备份）</button>
        <button class="set-btn" id="set-pack-import">导入我的数据包…</button>
        <button class="set-btn ghost" id="set-health">数据健康（用量 / 待办 / 差异预览）</button>
        <input type="file" id="pack-file" accept=".json,application/json" hidden>
        <button class="set-btn" id="set-like-export">仅导出喜欢清单</button>
        <button class="set-btn" id="set-like-import">导入喜欢清单…</button>
        <input type="file" id="set-like-file" accept=".json,application/json" hidden>
        ${orphanN ? `<button class="set-btn ghost" id="set-like-prune">清理已失效的喜欢（${orphanN}）</button>` : ''}
        <button class="set-btn" id="set-demo">重新载入演示样例</button>
        <button class="set-btn danger" id="set-clear">清除本机数据（喜欢 / 已读 / 复制计数 / 养成 / 快照副本）</button>
        <p class="set-note">只清 App 自己的 localStorage，<b>不碰</b>「高亮块镜像」目录与 Obsidian 仓库——镜像对 App 是只读的。</p>
      </section>

      <section class="set-sec">
        <h3>关于</h3>
        <div class="about-rows">
          <div><span>数据契约</span><b>schemaVersion 1</b></div>
          <div><span>App 形态</span><b>${isAndroid() ? 'Android APK · 原生壳' : 'Web / PWA'} · 工作台 ${SW_VER.replace(/^v/, '')}（SW ${SW_VER}）</b></div>
          <div><span>镜像权限</span><b>只读（不写回）</b></div>
        </div>
        <p class="set-note">工作台 1.0 配套 Obsidian「工作台」插件；喜欢、本机阅读标记、已读与设置只存在本机浏览器/壳存储。</p>
      </section>
    </div>`

    $('set-back').onclick = () => { S.setQuery = ''; location.hash = '#/' + S.tab }
    // v1.5 设置页搜索与分区跳转：只在本页 DOM 内过滤，不改设置值、不影响未搜索时的全部内容
    const setSecs = Array.from(main().querySelectorAll('.settings .set-sec'))
    const setJump = main().querySelector('[data-set-jump]')
    const setEmpty = main().querySelector('[data-set-empty]')
    const setSearchEl = $('set-search-q')
    const setClearEl = $('set-search-clear')
    const setTitleOf = (sec) => { const h = sec.querySelector('h3'); return h ? h.textContent.trim() : '' }
    if (setJump) {
      setJump.innerHTML = setSecs.map((sec, i) => `<button type="button" class="set-jump-chip" data-set-jump-to="${i}">${esc(setTitleOf(sec))}</button>`).join('')
    }
    const applySetFilter = () => {
      const raw = String(S.setQuery || '').trim()
      const terms = raw.toLowerCase().split(/\s+/).filter(Boolean)
      let shown = 0
      setSecs.forEach((sec, i) => {
        const hay = ((setTitleOf(sec) || '') + ' ' + (sec.textContent || '')).toLowerCase()
        const hit = !terms.length || terms.every((t) => hay.includes(t))
        sec.hidden = !hit
        if (hit) shown++
        const chip = setJump && setJump.querySelector(`[data-set-jump-to="${i}"]`)
        if (chip) chip.hidden = !hit
      })
      if (setJump) setJump.hidden = shown === 0
      if (setClearEl) setClearEl.hidden = !raw
      if (setEmpty) setEmpty.hidden = !(raw && shown === 0)
    }
    if (setSearchEl) {
      setSearchEl.addEventListener('input', () => { S.setQuery = setSearchEl.value; applySetFilter() })
      setSearchEl.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (setSearchEl.value) { S.setQuery = ''; setSearchEl.value = ''; applySetFilter() }
        else setSearchEl.blur()
      })
    }
    const clearSetSearch = () => { S.setQuery = ''; if (setSearchEl) { setSearchEl.value = ''; applySetFilter(); setSearchEl.focus() } }
    if (setClearEl) setClearEl.onclick = clearSetSearch
    const setEmptyClear = main().querySelector('[data-set-clear]')
    if (setEmptyClear) setEmptyClear.onclick = clearSetSearch
    if (setJump) {
      setJump.querySelectorAll('[data-set-jump-to]').forEach((b) => {
        b.onclick = () => {
          const sec = setSecs[Number(b.getAttribute('data-set-jump-to'))]
          if (sec && !sec.hidden) sec.scrollIntoView({ behavior: store.loadSettings().a11yMotion ? 'auto' : 'smooth', block: 'start' })
        }
      })
    }
    applySetFilter()
    main().querySelectorAll('[data-theme-pick]').forEach((b) => {
      b.onclick = () => {
        const key = b.getAttribute('data-theme-pick')
        store.saveSettings({ theme: key })
        applySettings()
        renderSettings()
        const t = THEMES.find((x) => x.key === key)
        if (t) toast('主题已切换为「' + t.name + '」')
      }
    })
    // v1.0 启动页：只写设置，下次打开才生效
    main().querySelectorAll('[data-startview-pick]').forEach((b) => {
      b.onclick = () => { store.saveSettings({ startView: b.getAttribute('data-startview-pick') }); renderSettings() }
    })
    main().querySelectorAll('[data-fs-pick]').forEach((b) => {
      b.onclick = () => { store.saveSettings({ fontScale: b.getAttribute('data-fs-pick') }); applySettings(); renderSettings() }
    })
    main().querySelectorAll('[data-font-pick]').forEach((b) => {
      b.onclick = () => { store.saveSettings({ font: b.getAttribute('data-font-pick') }); applySettings(); renderSettings() }
    })
    main().querySelectorAll('[data-cstyle-pick]').forEach((b) => {
      b.onclick = () => { store.saveSettings({ cardStyle: b.getAttribute('data-cstyle-pick') }); applySettings(); renderSettings() }
    })
    main().querySelectorAll('[data-a11y-pick]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-a11y-pick')
        const next = !store.loadSettings()[k]
        store.saveSettings({ [k]: next })
        applySettings()
        renderSettings()
        toast(next ? '已开启' : '已关闭')
      }
    })
    main().querySelectorAll('[data-logcap]').forEach((b) => {
      b.onclick = () => {
        const n = Number(b.getAttribute('data-logcap'))
        store.saveSettings({ logCap: n })
        // 上限调小要立刻生效：旧记录马上截断，而不是等下一次写入；选「不记录」就一并清掉
        if (n === 0) store.clearLog()
        else {
          const kept = store.loadLog().slice(0, n)
          try { localStorage.setItem('hlb:log', JSON.stringify(kept)) } catch { /* 配额满就跳过 */ }
        }
        syncBell()
        renderSettings()
      }
    })
    // v39：合并回执导入。SAF 只读扫不到 usage-ack/，只能让用户把回执文件选进来，
    // 和本机批次台账对上之后才把那批标成「已合并」。
    const ackBtn = $('set-ack-import'), ackFile = $('set-ack-file')
    if (ackBtn && ackFile) {
      ackBtn.onclick = async () => {
        if (isAndroid()) {
          const n = await importAndroidAcks()
          if (n) return
        }
        ackFile.click()
      }
      ackFile.onchange = async (e) => {
        const files = Array.from((e.target.files) || []).slice(0, 50)
        e.target.value = ''
        if (!files.length) return
        let ok = 0, verified = 0, failed = 0
        for (const f of files) {
          try {
            const text = await f.text()
            const r = importUsageAckText(text)
            if (r && r.ok) { ok++; if (r.verified) verified++ } else failed++
          } catch { failed++ }
        }
        if (files.length > 1) {
          toast(`回执批量导入：${ok} 份对上${verified ? `（${verified} 份 hash/条数已核对）` : ''}${failed ? ` · ${failed} 份没对上或读失败` : ''}`, { level: failed ? 'warn' : 'ok', ms: 5000 })
        }
      }
    }
    $('set-like-export').onclick = exportLikes
    const pv = $('set-private-export')
    if (pv) pv.onclick = () => exportPrivateData()
    // v1.0 我的数据包：设置页也能起导入，差异预览统一在「数据健康」页里做
    const pimp = $('set-pack-import')
    if (pimp) pimp.onclick = openPackFile
    const healthBtn = $('set-health')
    if (healthBtn) healthBtn.onclick = () => go('#/health')
    bindPackFile()
    $('set-like-import').onclick = () => $('set-like-file').click()
    $('set-like-file').onchange = (e) => {
      const f = e.target.files && e.target.files[0]
      if (!f) return
      const fr = new FileReader()
      fr.onload = () => importLikes(String(fr.result || ''))
      fr.onerror = () => toast('读取文件失败')
      fr.readAsText(f)
      e.target.value = ''
    }
    const pruneBtn = $('set-like-prune')
    if (pruneBtn) pruneBtn.onclick = () => {
      const n = store.forgetOrphans((S.snap && Array.isArray(S.snap.blocks) ? S.snap.blocks : []).map((b) => b.id))
      toast('已清理 ' + n + ' 项失效的喜欢')
      renderSettings()
    }
    $('set-demo').onclick = () => { loadDemo(false); toast('已重新载入演示样例') }
    // 镜像卡：两种形态都有「重新读取」，「诊断」永远可点（浏览器形态下同样有用）
    const rescanBtn = $('set-rescan')
    if (rescanBtn) rescanBtn.onclick = () => { if (isAndroid()) androidRescan(); else refresh() }
    const diagBtn = $('set-mirror-diag')
    if (diagBtn) diagBtn.onclick = openMirrorDrawer
    if (isAndroid()) {
      $('set-repick').onclick = () => androidPick()
      $('set-revoke').onclick = async () => {
        try {
          await Capacitor.Plugins.Snapshot.clearDirectory()
          S.nativeDir = ''
          S.mirrorDiag = { at: Date.now(), reason: 'no-permission', dirName: '', hits: 0, dirs: [] }
          toast('已取消目录授权（已载入的快照副本仍留在本机）')
          renderSettings()
        } catch (e) { toast('取消失败：' + ((e && e.message) || e)) }
      }
    }
    const clearBtn = $('set-clear')
    clearBtn.onclick = async () => {
      if (clearBtn.dataset.armed !== '1') {
        clearBtn.dataset.armed = '1'
        clearBtn.textContent = '再点一次确认清除（3 秒后取消）'
        setTimeout(() => { if (clearBtn.isConnected) { clearBtn.dataset.armed = '0'; clearBtn.textContent = '清除本机数据（喜欢 / 已读 / 复制计数 / 快照副本）' } }, 3000)
        return
      }
      await clearLocalData()
      toast('本机数据已清除，正在重新载入演示样例')
      loadDemo(true)
    }
    // 底部 tab 高亮同步：设置是独立页，核心 tab 全灭、⋯ 高亮
    document.querySelectorAll('.tab[data-tab]').forEach((t) => t.classList.remove('on'))
    const moreBtn = $('tab-more')
    if (moreBtn) moreBtn.classList.add('on')
  }

    return { renderSettings }
  }
  window.HL = window.HL || {}
  window.HL.appSettings = { create }
})()
