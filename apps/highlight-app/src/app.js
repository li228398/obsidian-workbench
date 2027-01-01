/**
 * app.js —— 高亮块配套 App 主程序
 *
 * 规格来源：《给WorkBuddy-配套App实现规格-v2-全文版.md》
 * 三条不可越界：
 *   1. 只改自己的 App 工程
 *   2. 只认 snapshot.json
 *   3. 契约以文档为准，不自己推断字段
 *
 * 本版新增（相对 v2 交付）：
 *   - 标签树导航（左抽屉）+ 全局标签筛选，联动所有视图
 *   - 文件流（按文档 / 按增量）逐文件（逐日文件）展开折叠 + 全局展开折叠
 *   - 第 5 个分页「文档」：文档库 + 渲染预览，进入后逐行渲染（不显源码）
 *   - 翻阅改为批量：自定义每页数量 + 上一页/下一页 + 跳页
 *   - 新拟态森系奶油风格
 */
;(function () {
  'use strict'

  const { contract, store, views, docview, exp, jump, similar, query, notedoc, pinyin, linechart, review } = window.HL

  /**
   * 只在「关于」里显示，但必须和 service-worker.js 的 CACHE 对齐。
   * 以前这里硬编码 'SW v22'，一路发到 v26 都没人改 —— 用户看到的版本号是假的。
   * verify/v27.cjs 会断言这两处一致，改一处忘了另一处会红。
   */
  // v1.0：第一个正式大版本（语义化版本号）；v1.1：频道视图。
  // 改这里必须同步改 service-worker.js 的 CACHE，两处一致性由 verify/version.cjs 断言；
  // 历史脚本的版本断言统一走它，不要写 parseInt(v.slice(1))。
  const SW_VER = 'v1.4'
  const esc = docview.escapeHtml
  /* 图标统一入口：ic(key) 吐内联 SVG，查不到就原样显示。
     历史数据里的 Emoji / 字符 icon 字段由字典内部做别名，不用逐条改数据。 */
  const ic = window.HL.icons.ic
  let lastTopbarH = 0       // 见 syncTopbarVar()：只在高度真的变了才写 CSS 变量
  const matchTag = views.matchTag

  /** 标签胶囊：统一带 # 前缀，与主题胶囊（无 #、实心 accent）一眼区分 */
  const tagPill = (t, hl) => `<span class="tag"><i>#</i>${hlText(esc(t), hl)}</span>`
  /** 卡片内的主题/标签芯片（v2.2）：真的 <button>，点一下直接按它筛选时间流 */
  const cardTagPill = (t, hl) => `<button type="button" class="tag tag-btn" data-cardtag="${esc(t)}" title="按 #${esc(t)} 筛选"><i>#</i>${hlText(esc(t), hl)}</button>`
  const cardThemeChip = (t, hl, cls) => `<button type="button" class="${cls} chip-btn" data-cardtheme="${esc(t)}" title="按主题「${esc(t)}」筛选">${hlText(esc(t), hl)}</button>`

  /** 喜欢三态（localStorage hl-like:<id>，与插件侧无对应功能、不写快照）：
   *  0 = 空心未喜欢；1 = 实心喜欢（主题色）；2 = 实心特别喜欢（金色，靠 .lk-2 上色） */
  const likeIcon = (lv) => ic('like', lv ? 'i-on' : '')
  const likeTip = (lv) => (lv === 2 ? '特别喜欢（再点一次取消）' : lv === 1 ? '喜欢（再点一次变特别喜欢）' : '标记喜欢')
  /** 喜欢摘要：块被删/换新 id 之后，清单里仍看得到「我喜欢过什么」（v5 §1.2-3） */
  const likeMetaOf = (b) => (b ? {
    t: String(b.title || b.content || '').replace(/\s+/g, ' ').trim().slice(0, 20),
    f: b.fileName || String(b.filePath || '').split('/').pop() || '',
  } : null)

  /**
   * 命中高亮：在「已 escape 的文本」里把 q 的每次出现包进 <mark class="q">。
   * 注意调用顺序——必须先 hlText 再 mdInline（mark 标签里不含 markdown 元字符，
   * 且 URL 里的 mark 残留已在 docview.mdInline 内部清除）。
   */
  const hlText = docview.hlText

  /** 统计一个块里 q 的出现次数（命中反馈用；口径与卡片可见高亮一致：正文+标题+备注+标签+文件名） */
  function countHits(b, q, scope) {
    const keys = (Array.isArray(q) ? q : [q])
      .map((x) => (typeof x === 'string' ? x.trim().toLowerCase() : '')).filter(Boolean)
    if (!keys.length) return 0
    const countIn = (s) => {
      let n = 0
      for (const key of keys) {
        let i = 0
        while ((i = s.indexOf(key, i)) >= 0) { n++; i += key.length }
      }
      return n
    }
    let n = countIn(`${b.content || ''}\n${b.title || ''}\n${b.note || ''}`.toLowerCase())
    for (const t of (b.tags || [])) n += countIn(String(t).toLowerCase())
    n += countIn(String(b.fileName || b.filePath || '').toLowerCase())
    return n
  }

  /* ------------------------------------------------------------ 状态 */

  const S = {
    raw: '', bytes: 0, snap: null,
    sha: '',                         // 已载入快照的 sha256（契约口径：只算块 id + 正文）
    gen: 0,                          // 已载入快照的 generatedAt：插件每次真正写盘它必变
    tier: contract.TIER.NORMAL,
    from: 'none', reasons: [], readOnly: false,
    persisted: true, persistNote: '',
    // v1.0 数据包：导入前先把解析结果与差异预览放在这里，用户确认后才 apply
    packPreview: null, packConfirmReplace: false,
    // GitHub 云同步：操作进行中按钮锁定、状态消息内联可见
    ghSyncBusy: '', ghSyncMsg: null,
    // v3.0：文件流合并「按文档 / 按增量」；兼容旧 tab=incr 启动记录
    tab: (() => {
      const sv = store.loadSettings().startView
      if (typeof location !== 'undefined' && !location.hash && (sv === 'data' || sv === 'home')) return sv
      const t = store.loadTab()
      return t === 'incr' ? 'files' : t
    })(),
    dataRange: 'all',                // 数据页时间范围：all / month / 30 / 7
    q: '', scope: store.loadScope(),
    fileSort: store.loadFileSort(),
    flowMode: store.loadTab() === 'incr' ? 'incr' : store.loadFlowMode(), // v3.0 文件流：doc 按文档 / incr 按增量
    incrYear: '', incrMonth: '', incrDay: '', // v3.0 增量流：年 / 月切换 + 日选择（不再面包屑逐层下钻）
    order: [],                       // 翻阅用：按时间线排序的块 id
    byId: new Map(),                 // id → 块 索引（rebuildOrder 重建；事件委托里 O(1) 取块）
    flip: store.loadFlipPos(),       // 翻阅：当前卡片在复习序列里的索引
    flipFlipped: false,              // 当前卡片是否翻到背面
    flipUnreadOnly: false,           // 只看未读
    flipShuffle: false,              // 打乱顺序
    likeMode: 'all',                 // 喜欢视图：全部喜欢 / 只看特别喜欢
    calYm: '',                       // 日历视图当前月 'YYYY-MM'（空 = 当月，boot 时填）
    calDay: '',                      // 日历视图选中的日期 'YYYY-MM-DD'（空 = 未选中）
    calMode: 'grid',                 // 日历视图展示模式：'grid' 月历 / 'heat' flomo 风热力图
    heatSource: 'read',              // v2.6 日历热力数据源：'read' 摘录 / 'create' 创作（反向创作中心）
    calYearPick: false,              // 月历标题的年份快跳面板是否展开（v30 · P3-05）
    heatRange: 'month',              // v39 侧栏热力图：'month' 本月 / '12w' 近 12 周
    dateRange: null,                 // 日期范围筛选 {from:'YYYY-MM-DD', to:'YYYY-MM-DD'}（与标签筛选叠加）
    tagFilter: '',                   // 旧口径：单选标签（= tagsSel 的第一项，供只认单选的旧路径使用）
    tagsSel: new Set(),              // 标签多选（v24）：空 = 全部
    tagMode: 'any',                  // 多选语义：any = 命中任一 / all = 同时命中
    searchTag: '',                   // 搜索页专用：按标签过滤（'' = 全部）
    searchTheme: '',                 // 搜索页专用：按主题过滤（'' = 全部）
    expandedFiles: new Set(),         // 文件流（按文档）已展开的文件 path
    expandedIncr: new Set(),          // 文件流（按增量）已展开的文件 key = 日 'YYYY-MM-DD' + '|' + filePath
    expandedCards: new Set(),         // 卡片已展开全文的块 id（内存态，刷新页面重置）
    showArchived: false,              // 是否把「已归档」的块也显示出来（默认藏起来）
    srcName: '', pickMode: 'none',
    permLost: false,
    authPending: false,               // 浏览器目录句柄 queryPermission=prompt：需要用户点一次「刷新」重新授权
    snapBroken: false,               // 主快照与上一版都解析失败 → 进「离线包待重新导出」空态
    nativeDir: '',                   // 安卓原生壳：已授权仓库目录的名字（仅显示用）
    readAt: 0,                       // 本机最近一次「成功读进快照」的时间（镜像状态卡用）
    mirrorDiag: null,                // 原生壳扫描诊断 {at,reason,dirName,hits,dirs,scanned}
    demo: false,                      // 当前数据是否为演示样例（状态条会标注）
    lastUpdate: null,                 // 本次读取镜像产生的那条更新记录（null = 没有变化）
    updLatest: null,                  // 最新一条更新记录的**内存缓存**：状态条每次渲染都读，不重复 parse
    trendN: 30,                       // 统计页趋势图区间（30 / 90 天）
    trendGran: 'month',               // 主题趋势粒度：month = 近 12 月 / quarter = 近 8 季
    trendMode: 'count',               // 主题趋势口径：count = 块数 / ratio = 占比
    trendFocus: '',                   // 主题趋势聚焦：'' = 全部；否则只画这一条（再点一次还原）
    themeFilter: '',                  // 全局主题筛选（v28：从统计折线的气泡下钻进来；'' = 不过滤）
    docPos: 0,                        // 文档页「高亮块位置切换器」当前序号（0-based，仅内存）
    docQuery: '',                     // v2.8 文档页本地搜索词（标题 / 路径 / 正文 / 标签）
    libQueryFav: '',                  // v2.8 喜欢与大纲：喜欢的文档搜索词
    libQueryOl: '',                   // v2.8 喜欢与大纲：大纲收藏搜索词
    // v1.1 频道：列表 / 频道内 / 点选式自建编辑器都只写本机 hlb:channel:* 键
    chOffset: 0,                      // 频道内「再看一批」游标（换频道 / 换分区时清零）
    chEditor: false,                  // 自建分类面板是否展开
    chDraft: { field: '', rules: [], match: 'all', name: '' },
    chDelConfirm: '',                 // 自建频道删除二次确认（避免一个误触丢掉分类）
  }

  let lastHandle = null   // FileSystemFileHandle（仅内存，刷新页面后需重选）
  let searchFocusWanted = false  // 用户主动进入搜索页时才抢焦点（避免开机弹键盘）
  let lastScrolledQ = ''  // 上次「滚到命中处」用的查询词，同一个词不重复滚（免得打字时页面乱跳）

  /* -------------------------------------------------------- DOM 工具 */

  const $ = (id) => document.getElementById(id)
  const main = () => $('main')

  function toast(msg, ms) {
    const t = $('toast')
    t.textContent = msg
    t.hidden = false
    clearTimeout(t._t)
    t._t = setTimeout(() => { t.hidden = true }, ms || 2200)
  }

  /* 轻量动作提示条（带「打开看看 / 撤销」等可点动作，不挤占普通 toast 与铃铛日志） */
  let draftActTimer = null
  function showDraftActBar(msg, actions) {
    let bar = $('dw-act-bar')
    if (!bar) {
      bar = document.createElement('div')
      bar.id = 'dw-act-bar'
      bar.className = 'dw-act-bar'
      bar.hidden = true
      document.body.appendChild(bar)
    }
    clearTimeout(draftActTimer)
    bar.innerHTML = ''
    const span = document.createElement('span')
    span.className = 'dw-act-bar-msg'
    span.textContent = String(msg || '')
    bar.appendChild(span)
    ;(Array.isArray(actions) ? actions : []).forEach((a) => {
      if (!a || !a.label) return
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = a.label
      b.onclick = () => {
        bar.hidden = true
        clearTimeout(draftActTimer)
        if (typeof a.fn === 'function') a.fn()
      }
      bar.appendChild(b)
    })
    bar.hidden = false
    draftActTimer = setTimeout(() => { bar.hidden = true }, 5600)
  }

  /**
   * 消息（v23 · 2026-11-03）：弹一下 + 落一条日志。
   *
   * 为什么要两个动作而不是只弹 toast：toast 两秒半就没了，用户切个后台回来
   * 根本不知道刚才导入成功还是失败。落库之后顶栏铃铛能回看最近 N 条，
   * 上限由设置里的 logCap 控制（0 = 不留，避免 localStorage 被消息撑爆）。
   *
   * 只给「值得回看」的事件用：导入结果、刷新、归档、失败。
   * 复制/喜欢这种点一下就发生的高频动作不落库，否则日志立刻变噪音。
   */
  function notify(text, opts) {
    const o = opts || {}
    toast(text, o.ms)
    if (o.log !== false) {
      store.pushLog({ level: o.level || 'info', text, act: o.act, actLabel: o.actLabel })
      syncBell()
    }
  }

  /** 铃铛未读点：有未读才亮，避免常驻红点变成装饰（桌面顶栏 + v3.1 移动顶栏同步） */
  function syncBell() {
    const n = store.unreadLog()
    const b = $('btn-bell')
    if (b) {
      const dot = b.querySelector('.bell-dot')
      b.classList.toggle('has-unread', n > 0)
      if (dot) { dot.hidden = n === 0; dot.textContent = n > 9 ? '9+' : String(n) }
    }
    const mb = $('mh-bell')
    if (mb) {
      const mdot = mb.querySelector('.mh-dot')
      mb.classList.toggle('has-unread', n > 0)
      mb.setAttribute('aria-label', n > 0 ? `消息（${n} 条未读）` : '消息')
      if (mdot) mdot.hidden = n === 0
    }
  }

  /** 跳转；hash 没变时 hashchange 不会触发，必须手动重渲染 */
  function go(hash) {
    if (location.hash === hash) render()
    else location.hash = hash
  }

  /** 受标签筛选 + 日期范围筛选影响的块集合 */
  /**
   * 当前筛选下的块（标签筛选 + 日期区间）。
   *
   * 2026-10-25 性能：加结果缓存。render() 一次里会被调用 3~4 次
   * （状态条的筛选计数、时间流分组、统计、搜索页），每次都是全量 filter；
   * 2000 块时等于同一次渲染里白跑三遍。现在按「快照序号 + 标签 + 日期区间」做签名，
   * 参数不变就直接返回上次数组（数组是只读消费，不返回可变引用给外部改）。
   * 换快照时 rebuildOrder() 会递增 fbSeq，缓存自动失效。
   */
  let fbCache = null
  let fbSeq = 0

  /**
   * 标签多选（v24）：为什么从单选改多选 —— 用户原话「标签不好选，不能多选」。
   * S.tagsSel 是唯一真相，S.tagFilter 只是它的第一项（旧路径按单选读，不用全改）。
   * 语义两档：any「命中任一」（找东西时用）、all「同时命中」（交叉定位时用）。
   */
  function tagSelKey() {
    const arr = Array.from(S.tagsSel).sort()
    return (arr.length ? arr.join('|') : S.tagFilter || '') + '#' + S.tagMode
  }
  function hasTagSel() {
    return S.tagsSel.size > 0 || !!S.tagFilter
  }
  /** 旧单选路径写 tagFilter 时，同步进多选集合，避免两套状态打架 */
  function syncTagPrimary() {
    S.tagFilter = S.tagsSel.size ? Array.from(S.tagsSel)[0] : ''
  }
  function setTagOnly(tag) {
    S.tagsSel.clear()
    if (tag) S.tagsSel.add(tag)
    syncTagPrimary()
  }
  function matchTagSel(b) {
    if (!S.tagsSel.size) return matchTag(b, S.tagFilter)
    if (S.tagsSel.size === 1) return matchTag(b, Array.from(S.tagsSel)[0])
    let n = 0
    for (const t of S.tagsSel) if (matchTag(b, t)) n++
    return S.tagMode === 'all' ? n === S.tagsSel.size : n > 0
  }

  function filteredBlocks() {
    if (!S.snap) return []
    const dr = S.dateRange
    // 归档数进签名：归档/恢复之后缓存必须立刻失效，否则列表看起来"没反应"
    const sig = `${fbSeq}|${tagSelKey()}|${dr ? dr.from + '~' + dr.to : ''}|${S.showArchived ? 'A' : 'a'}${store.archiveCount()}|T${S.themeFilter}`
    if (fbCache && fbCache.sig === sig) return fbCache.res
    const res = S.snap.blocks.filter((b) => {
      // 归档 = 本机软删除：默认不出现在任何列表里，但块本身还在快照里，随时能恢复
      if (!S.showArchived && store.isArchived(b.id)) return false
      if (S.themeFilter && String(b.theme || '').trim() !== S.themeFilter) return false
      if (!matchTagSel(b)) return false
      if (!dr) return true
      const k = views.dayKey(views.blockCreatedAt(b))
      return k >= dr.from && k <= dr.to
    })
    fbCache = { sig, res }
    return res
  }

  /**
   * 标签树专用底池：归档 + 日期范围都算，**唯独不套当前标签选择**。
   *
   * 以前直接把 filteredBlocks() 喂给 buildTagTree，于是勾上一个标签之后，
   * 侧栏里每个标签的数字都变成"与已选标签的交集"，最上面那行「全部标签」
   * 也跟着从 333 掉成 75 —— 用户会以为库里只剩 75 块，也没法判断
   * "再加一个标签还能剩下多少"。计数必须稳定，选择才不会瞎猜。
   */
  let tagPoolCache = null
  function tagPool() {
    if (!S.snap) return []
    const dr = S.dateRange
    // v2.7：标签池按 快照 / 日期范围 / 归档计数 缓存——每次 render 都扫全库两次是白开销
    const key = `${dr ? dr.from + '~' + dr.to : ''}|${S.showArchived ? 1 : 0}|${store.archiveCount()}`
    if (tagPoolCache && tagPoolCache.snap === S.snap && tagPoolCache.key === key) return tagPoolCache.list
    const list = S.snap.blocks.filter((b) => {
      if (!S.showArchived && store.isArchived(b.id)) return false
      if (!dr) return true
      const k = views.dayKey(views.blockCreatedAt(b))
      return k >= dr.from && k <= dr.to
    })
    tagPoolCache = { snap: S.snap, key, list }
    return list
  }

  /** 当前是否处于「搜索上下文」：从搜索页点进详情时，用关键词高亮正文 */
  const searchCtxQ = () => (S.tab === 'search' && S.q.trim()) ? S.q.trim() : ''
  /** 受筛选影响的「有高亮块的文档」path 集合 */
  function filteredDocPaths() {
    const set = new Set()
    for (const b of filteredBlocks()) set.add(b.filePath)
    return set
  }

  /* ------------------------------------------------------ 导入 & 校验 */

  /**
   * 主快照与上一版都解析失败（CodeBuddy 建议，2026-10-18 定）：
   * 不崩、不猜、绝不写镜像 —— 直接进「离线包待重新导出」空态。
   */
  function markBroken(reasons) {
    S.snapBroken = true
    S.snap = null
    S.raw = ''
    S.reasons = (Array.isArray(reasons) && reasons.length) ? reasons : ['快照无法解析']
    render()
  }

  /** 主快照 + 上一版：主快照损坏时自动回退 prev，两份都坏才进空态 */
  /**
   * 只扫开头 4KB 抽 {sha, gen}，用于「内容没变就跳过整份解析」。
   *
   * ⚠️ 判据必须是 generatedAt，不能只用 sha256（2026-10-19 CodeBuddy 指出）：
   * 插件改用「发布指纹」判幂等（指纹含结构版本 / includeDocs / contextLines 等），
   * 而契约里的 sha256 只算块 id + 正文 —— 于是「改一条备注」会让插件重写文件、generatedAt 变，
   * 但 sha256 也可能不变。只比 sha256 就会跳过解析，用户在 App 里看不到新备注。
   * 所以：sha256 与 generatedAt **任一不同**都要重新解析。
   */
  function peekSnapMeta(text) {
    if (typeof text !== 'string' || !text) return { sha: null, gen: 0 }
    const head = text.slice(0, 4096)
    const mSha = /"sha256"\s*:\s*"([0-9a-fA-F]{64})"/.exec(head)
    const mGen = /"generatedAt"\s*:\s*(\d{10,})/.exec(head)
    return { sha: mSha ? mSha[1] : null, gen: mGen ? Number(mGen[1]) : 0 }
  }

  /**
   * 主快照 + 上一版快照一起判定（v5 §3.5 / 容错口径）：
   *   ① 主快照指纹跟已载入的一样 → 直接跳过整份 JSON.parse 与重建索引
   *   ② 主快照坏了 / 缺失（插件原子写：旧文件改名 prev、新文件还没顶上的窗口）→ 回退 prev
   *   ③ 两份都没有 → 「离线包待重新导出」空态
   * @param {string|null} text 主快照正文；null 表示主快照根本没找到
   */
  function ingestWithPrev(text, prevText, name) {
    // ① 内容没变：省掉一次 2MB 的解析（刷新/自动扫描的高频路径）
    if (text && S.snap) {
      const meta = peekSnapMeta(text)
      // sha256 与 generatedAt 都相同才跳过 —— 只信 sha256 会漏掉「插件重写了但块内容没变」的情况
      if (meta.sha && meta.sha === S.sha && meta.gen && meta.gen === S.gen) {
        S.raw = text
        S.bytes = textBytes(text)
        S.reasons = []
        S.snapBroken = false
        S.readAt = Date.now()
        S.mirrorDiag = null
        S.permLost = false
        if (name) S.srcName = name
        // v39：内容没变只刷状态条。整页 render 既费时又会让切前台「闪一下」，
        // 而这次读入时间只有镜像状态卡需要，不必惊动卡片列表。
        renderStatus()
        return true
      }
    }

    // ② 主快照缺失：直接用上一版（不报「没找到」，因为原子改名期间本来就会短暂缺失）
    if (text == null) {
      if (prevText) {
        const pv0 = contract.validateText(prevText)
        if (pv0.ok) {
          ingestText(prevText, 'snapshot.prev.json')
          toast('主快照正在被插件替换，已用上一版（snapshot.prev.json）')
          return true
        }
      }
      markBroken(['镜像里没有 snapshot.json（先在 Obsidian 跑一次「导出离线阅读包」）'])
      return false
    }

    const v = contract.validateText(text)
    if (v.ok) { ingestText(text, name); return true }
    if (prevText) {
      const pv = contract.validateText(prevText)
      if (pv.ok) {
        ingestText(prevText, 'snapshot.prev.json')
        toast('主快照无法解析，已回退到上一版（snapshot.prev.json）')
        return true
      }
    }
    markBroken(v.reasons)
    return false
  }

  /* -------------------------------------------------- 镜像更新记录 */

  /**
   * 对比「上一份快照」与「这一份快照」，得出新增 / 修改 / 删除。
   * 判修改用 contentHash（插件给）为准，hash 缺失时退回正文逐字比较。
   * 标题 / 备注也进判据：contentHash 只覆盖正文（插件 contentFingerprint 口径），
   * 只改标题时 hash 与正文都不变，不纳进来的话「改了标题」会显示成「块内容无变化」。
   * 文件变动用 files[].mtime：插件每次增量导出都会带最新的 mtime。
   */
  function diffSnaps(prev, next) {
    const oldM = new Map()
    if (prev && Array.isArray(prev.blocks)) for (const b of prev.blocks) if (b && b.id) oldM.set(b.id, b)
    const newM = new Map()
    for (const b of (next && Array.isArray(next.blocks) ? next.blocks : [])) if (b && b.id) newM.set(b.id, b)

    const add = [], mod = [], del = []
    for (const [id, b] of newM) {
      const o = oldM.get(id)
      if (!o) { add.push(b); continue }
      const sameHash = o.contentHash && b.contentHash ? o.contentHash === b.contentHash : true
      // 标题 / 备注变更不进 contentHash，但都是用户可见字段 —— 任一变了就算「修改」
      const sameText = String(o.title || '') === String(b.title || '') &&
                       String(o.note || '') === String(b.note || '')
      if (!sameHash || !sameText || String(o.content || '') !== String(b.content || '')) mod.push(b)
    }
    for (const [id, o] of oldM) if (!newM.has(id)) del.push(o)

    // 文件级：只在有上一份可比时才算（首次载入不该把 70 个文件全列成「变动」）
    let files = []
    if (prev && Array.isArray(prev.files) && prev.files.length && Array.isArray(next.files)) {
      const oldF = new Map(prev.files.map((f) => [f.path, String(f.mtime || '')]))
      files = next.files
        .filter((f) => oldF.has(f.path) && oldF.get(f.path) !== String(f.mtime || ''))
        .map((f) => f.name || f.path)
    }
    return { add, mod, del, files }
  }

  /** 记录里只留「够看懂」的摘要，不存整块正文（localStorage 兜不住 50 条 × 全量） */
  function capBlocks(arr, n) {
    return arr.slice(0, n).map((b) => ({
      id: b.id,
      t: String(b.title || b.content || '').replace(/\s+/g, ' ').trim().slice(0, 28) || '（无标题）',
      f: b.fileName || String(b.filePath || '').split('/').pop() || '',
    }))
  }

  /**
   * 真的换了一份快照才记一笔：
   *   - sha256 与 generatedAt 都相同 → 同一份，不记（对应插件「内容没变就不写盘」的幂等口径）
   *   - 演示样例不参与对比（拿样例当「上一份」会算出满屏假变动）
   * @returns {object|null} 写进去的那条记录
   */
  function recordUpdate(prev, next) {
    if (!next || !Array.isArray(next.blocks)) return null
    const gen = next.generatedAt || 0
    const sha = next.sha256 || ''
    if (prev && sha && sha === prev.sha256 && (!gen || gen === prev.generatedAt)) return null

    const d = diffSnaps(prev, next)
    // 纯格式 / 时间戳重写：指纹变了、generatedAt 也变了，但块内容、文件 mtime 都没动。
    // 这种在插件升级 / 重导出时极常见（工作记忆里记过：两次真实导出之间块内容往往零变化）。
    // 不记成更新卡片，否则「镜像更新」视图会被一排「块内容无变化」刷屏，真变化反而被淹没；
    // 用户那边「读好了 … 和上次一样」的回执已经覆盖了「没变」这件事，流水里留一条空的没意义。
    if (prev && !d.add.length && !d.mod.length && !d.del.length && !d.files.length) return null
    const entry = {
      at: Date.now(),                 // App 读到这一份的时间
      gen,                            // 插件导出这一份的时间
      sha: sha.slice(0, 10),
      prevGen: prev ? (prev.generatedAt || 0) : 0,
      prevSha: prev ? String(prev.sha256 || '').slice(0, 10) : '',
      first: !prev,                   // 首次载入：没有可比对象，只记基线
      addN: d.add.length, modN: d.mod.length, delN: d.del.length,
      add: capBlocks(d.add, 8), mod: capBlocks(d.mod, 8), del: capBlocks(d.del, 8),
      blocks: next.blocks.length,
      prevBlocks: prev && Array.isArray(prev.blocks) ? prev.blocks.length : 0,
      fileN: d.files.length,
      files: d.files.slice(0, 6),
      vault: next.vaultName || '',
    }
    store.pushUpdate(entry)
    S.updLatest = entry
    return entry
  }

  /** 读到新东西时给一句提示（只在真的有增减时；首次载入不打扰） */
  function announceUpdate(u) {
    // v23：机器话改口语（"镜像更新：+12 新增" → "镜像换新了：多了 12 张"），并落一条消息
    const bits = []
    if (u.addN) bits.push(`多了 ${u.addN} 张`)
    if (u.modN) bits.push(`${u.modN} 处改过`)
    if (u.delN) bits.push(`${u.delN} 张没了`)
    if (!bits.length) return
    notify(`镜像换新了：${bits.join('，')}。`, { level: 'ok', act: 'updates', actLabel: '看明细' })
  }

  // v39 性能：1.5MB 文本转 Blob 量字节实测 ~6ms，同一份文本别反复算
  let bytesText = null, bytesVal = 0
  function textBytes(t) {
    if (t === bytesText) return bytesVal
    bytesText = t
    try { bytesVal = new Blob([String(t)]).size } catch { bytesVal = String(t).length }
    return bytesVal
  }

  function ingestText(text, srcName, isDemo) {
    // v39 性能短路：文本一字未变就不重复劳动。
    // 命中的高频路径：冷启动读本机副本后又读镜像、切回前台、点刷新、
    // 重新选了同一个文件。以前每条都要把 1.5MB 重新 parse + 校验 + 写两份
    // localStorage + 重建索引 + 整页重绘（实测 ~130ms），而内容其实完全没变。
    // 功能一个不少：读入时间、来源名、权限状态、首次引导、成功回执照常更新。
    if (!isDemo && !S.demo && S.snap && S.raw === text && !S.snapBroken) {
      S.readAt = Date.now()
      S.srcName = srcName || S.srcName
      S.permLost = false
      S.mirrorDiag = null
      S.reasons = []
      store.saveMeta({ name: S.srcName, at: Date.now() })
      renderStatus()
      maybeGuide(500)
      const bn = S.snap.blocks ? S.snap.blocks.length : 0
      const dn = Array.isArray(S.snap.docs) ? S.snap.docs.length : 0
      notify(`读好了：${bn} 块 / ${dn} 篇文档，和上次一样。`, { level: 'ok' })
      return true
    }
    S.bytes = textBytes(text)
    // 拿旧快照做对比：演示样例不当「上一份」（否则换真实数据时会算出满屏假变动）
    const prevSnap = S.demo ? null : S.snap
    const r = contract.validateText(text)

    if (r.keepPrevious && !r.ok) {
      const prev = store.loadSnapshot()
      if (prev.text && prev.text !== text) {
        const pr = contract.validateText(prev.text)
        if (pr.ok) {
          S.raw = prev.text; S.bytes = textBytes(prev.text)
          S.snap = pr.snap; S.tier = pr.tier; S.readOnly = pr.readOnly
          S.from = prev.from
          S.snapBroken = false
          pruneLikes(pr.snap)
          S.reasons = r.reasons
          S.draftWarnings = []
          render()
          notify('这份数据读不懂，我先接着用上一份完好的。你那边重新导出一次就好。', { level: 'warn' })
          return
        }
      }
      // 主快照坏、本机也没有可用副本 → 明确的空态（不崩）
      markBroken(r.reasons)
      return
    }

    S.raw = text
    const pm = peekSnapMeta(text)
    S.sha = (r.snap && r.snap.sha256) || pm.sha || ''
    S.gen = (r.snap && r.snap.generatedAt) || pm.gen || 0
    S.snap = r.snap
    S.tier = r.tier
    S.readOnly = r.readOnly
    S.reasons = r.reasons
    S.draftWarnings = r.warnings || []
    S.from = 'picked'
    S.snapBroken = false
    S.srcName = srcName || ''
    S.permLost = false
    S.authPending = false
    S.demo = !!isDemo
    S.readAt = Date.now()
    S.mirrorDiag = null
    pruneLikes(r.snap)

    const sv = isDemo
      // P1-1：演示样例只在本机会话里用，绝不写成本机副本 —— 否则下次冷启会把样例
      // 当成「用户的镜像」，来源、更新时间、统计全部失真。
      ? { persisted: false, note: '演示样例只在本机会话里，不写入副本', backup: 'none' }
      : store.saveSnapshot(text, (r) => {
        if (S.raw !== text) return           // 期间又换了别的快照，这条回执作废
        S.persisted = r.persisted
        S.persistNote = r.note
        renderStatus()
        if (!r.persisted) notify(r.note, { level: 'warn', ms: 6000 })
      })
    S.persisted = sv.persisted
    S.persistNote = sv.note
    // v1.0：把「上一版备份是否保住」记进来源信息，数据健康页据此给可见提示
    if (!isDemo) store.saveMeta({ name: srcName, at: Date.now(), backup: sv.backup || 'ok' })

    // 换了一份新快照才记（演示样例不记，避免污染真实镜像的更新流水）
    S.lastUpdate = isDemo ? null : recordUpdate(prevSnap, r.snap)
    if (S.lastUpdate && !S.lastUpdate.first) announceUpdate(S.lastUpdate)

    rebuildOrder()
    render()
    androidPushWidget()
    // 空态 → 刚读到数据：这正是最需要说明「数据从哪来」的时刻
    maybeGuide(500)

    // 用户主动读的那次给个回执；有变化的情况上面 announceUpdate 已经说过，别重复播报
    if (!isDemo && !(S.lastUpdate && !S.lastUpdate.first)) {
      const bn = S.snap && S.snap.blocks ? S.snap.blocks.length : 0
      const dn = S.snap && Array.isArray(S.snap.docs) ? S.snap.docs.length : 0
      notify(`读好了：${bn} 块 / ${dn} 篇文档，和上次一样。`, { level: 'ok' })
    }
  }

  function rebuildOrder() {
    // 换了快照：筛选缓存必须当场失效（序号一变，签名就不同了）
    fbSeq++
    fbCache = null
    S.order = filteredBlocks().map((b) => b.id)
    // id → 块 的索引：卡片事件委托里每次点击都要按 id 找块，
    // 从前是 S.snap.blocks.find（O(n)）；现在 O(1)
    S.byId = new Map()
    if (S.snap && Array.isArray(S.snap.blocks)) for (const b of S.snap.blocks) if (b && b.id) S.byId.set(b.id, b)
  }

  /** 按 id 取块（委托事件 / 菜单共用） */
  function blockById(id) {
    return (S.byId && S.byId.get(id)) || null
  }

  /**
   * P1-3：换快照后只做孤儿上限淘汰，不再把「这次快照里没有的喜欢」全删掉。
   * 以前这里按本轮 blocks 逐个 setLike(id,0)，换到一份裁剪过 / 旧的镜像就把用户
   * 喜欢过的卡片清空了，和 store.pruneLikes（只淘汰到 300 条）两套口径打架。
   */
  function pruneLikes(snap) {
    try {
      store.pruneLikes(snap)
      store.pruneCopyCounts(snap)
    } catch { /* localStorage 异常不影响主流程 */ }
  }

  function readFile(f) {
    return f.text ? f.text() : new Promise((res, rej) => {
      const fr = new FileReader()
      fr.onload = () => res(String(fr.result))
      fr.onerror = () => rej(fr.error || new Error('读取失败'))
      fr.readAsText(f, 'utf-8')
    })
  }

  /** 同目录里的上一版快照（浏览器目录句柄路径可用；单文件路径拿不到同目录） */
  async function readPrevSibling(parent) {
    if (!parent || typeof parent.getFileHandle !== 'function') return null
    try {
      const fh = await parent.getFileHandle('snapshot.prev.json')
      return await readFile(await fh.getFile())
    } catch (e) {
      return null
    }
  }

  async function ingestFile(f) {
    if (!f) return
    if (f.size > 80 * 1024 * 1024) { toast('文件超过 80MB，可能不是快照'); return }
    try {
      const text = await readFile(f)
      ingestWithPrev(text, null, f.name)
    } catch (e) {
      S.reasons = [`读取失败：${e.message}`]
      render()
    }
  }

  /** 读目录里的文件句柄：主快照坏时自动试同目录 snapshot.prev.json */
  async function ingestHandle(fileHandle, parentDir) {
    if (!fileHandle) return
    try {
      const f = await fileHandle.getFile()
      if (f.size > 80 * 1024 * 1024) { toast('文件超过 80MB，可能不是快照'); return }
      const text = await readFile(f)
      let prevText = null
      if (!contract.validateText(text).ok) prevText = await readPrevSibling(parentDir)
      ingestWithPrev(text, prevText, f.name)
    } catch (e) {
      S.reasons = ['读取失败：' + e.message]
      render()
    }
  }

  function pickFile() { const i = $('pick-file'); i.value = ''; i.click() }
  function pickDir() { const i = $('pick-dir'); i.value = ''; i.click() }

  /* ------------------------- 目录授权 / 自动扫描镜像（桌面 File System Access） */

  /**
   * 能力边界（重要）：
   * - 桌面 Chrome/Edge：支持 showDirectoryPicker，选一次「Obsidian 仓库根」，
   *   我们自动在「高亮块镜像/」里找 snapshot.json，并把目录句柄存 IndexedDB；
   *   同一次授权内再打开/刷新可零操作重读。这是浏览器能做到的上限。
   * - 手机浏览器（PWA）：**没有**目录选择器（安全模型限制），只能选单个文件；
   *   选过之后内容存在本机，打开即可看，只有「想看最新」才需重选。
   *   真·自动扫描需要原生壳（Capacitor + SAF）。
   */
  const hasDirPicker = () => typeof window.showDirectoryPicker === 'function'
  const IDB_NAME = 'hlb-handles'
  let dirHandle = null    // FileSystemDirectoryHandle（内存态）
  let fileHandle = null   // 命中的 snapshot.json 句柄

  function idbOpen() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no-idb'))
      const rq = indexedDB.open(IDB_NAME, 1)
      rq.onupgradeneeded = () => { try { rq.result.createObjectStore('kv') } catch { /* 已存在 */ } }
      rq.onsuccess = () => res(rq.result)
      rq.onerror = () => rej(rq.error || new Error('idb-error'))
    })
  }
  async function idbSet(k, v) {
    try {
      const db = await idbOpen()
      await new Promise((res, rej) => {
        const tx = db.transaction('kv', 'readwrite')
        tx.objectStore('kv').put(v, k)
        tx.oncomplete = () => res()
        tx.onerror = () => rej(tx.error)
      })
      db.close()
      return true
    } catch { return false }
  }
  async function idbGet(k) {
    try {
      const db = await idbOpen()
      const v = await new Promise((res, rej) => {
        const tx = db.transaction('kv', 'readonly')
        const rq = tx.objectStore('kv').get(k)
        rq.onsuccess = () => res(rq.result)
        rq.onerror = () => rej(rq.error)
      })
      db.close()
      return v
    } catch { return null }
  }
  async function idbDel(k) {
    try {
      const db = await idbOpen()
      await new Promise((res) => {
        const tx = db.transaction('kv', 'readwrite')
        tx.objectStore('kv').delete(k)
        tx.oncomplete = () => res()
        tx.onerror = () => res()
      })
      db.close()
    } catch { /* 忽略 */ }
  }

  /**
   * 在目录里找镜像：先「高亮块镜像/snapshot.json」→ 根下 snapshot.json →
   * 再向下最多 depth 层（跳过 . 开头的隐藏目录，绝不进 .obsidian）
   */
  async function findSnapshotJson(dir, depth) {
    if (!dir) return null
    try {
      const sub = await dir.getDirectoryHandle('高亮块镜像')
      try {
        const f = await sub.getFileHandle('snapshot.json')
        return { dir, parent: sub, file: f, path: `${dir.name}/高亮块镜像/snapshot.json` }
      } catch { /* 该目录里没本体 */ }
    } catch { /* 没有镜像目录 */ }
    try {
      const f = await dir.getFileHandle('snapshot.json')
      return { dir, parent: dir, file: f, path: `${dir.name}/snapshot.json` }
    } catch { /* 根下没有 */ }
    if (!depth || depth <= 0 || typeof dir.entries !== 'function') return null
    try {
      for await (const [name, h] of dir.entries()) {
        if (!h || h.kind !== 'directory' || name.startsWith('.')) continue
        const r = await findSnapshotJson(h, depth - 1)
        if (r) return r
      }
    } catch { /* 遍历失败就放弃 */ }
    return null
  }

  /** 选目录 → 自动扫镜像 → 读入；不支持目录选择器时退回单文件选择 */
  async function pickDirSmart() {
    if (!hasDirPicker()) { pickDir(); return }
    let dir = null
    try {
      dir = await window.showDirectoryPicker({ id: 'hlb-vault', mode: 'read' })
    } catch (e) {
      if (e && e.name === 'AbortError') return
      pickDir()   // 权限 API 被禁/跨域 iframe 等 → 退回传统选择
      return
    }
    const hit = await findSnapshotJson(dir, 2)
    if (!hit) {
      S.permLost = false
      S.reasons = ['这个目录里没找到「高亮块镜像/snapshot.json」。请选 Obsidian 的仓库根目录（不是 .obsidian）。']
      render()
      return
    }
    dirHandle = hit.dir
    fileHandle = hit.file
    await idbSet('dir', dirHandle)
    try {
      toast('已自动定位：' + hit.path)
      await ingestHandle(fileHandle, hit.parent)
    } catch (e) {
      S.reasons = ['读取失败：' + e.message]
      render()
    }
  }

  /** 单文件选择：桌面优先用 showOpenFilePicker（拿得到句柄 → 「刷新」免重选） */
  async function pickFileSmart() {
    if (typeof window.showOpenFilePicker !== 'function') { pickFile(); return }
    try {
      const [h] = await window.showOpenFilePicker({
        id: 'hlb-snap',
        multiple: false,
        types: [{ description: '高亮块快照', accept: { 'application/json': ['.json'] } }],
      })
      if (!h) return
      lastHandle = h
      fileHandle = h
      await idbSet('file', h)
      const f = await h.getFile()
      await ingestFile(f)
    } catch (e) {
      if (e && e.name === 'AbortError') return
      pickFile()
    }
  }

  /** 启动 / 回前台时静默复用上次授权的目录（权限仍在 granted 才自动读，不打扰） */
  async function autoResumeDir(quiet) {
    if (!hasDirPicker()) return
    S.authPending = false
    try {
      const h = await idbGet('dir')
      if (h) {
        let perm = 'granted'
        if (h.queryPermission) perm = await h.queryPermission({ mode: 'read' })
        if (perm === 'granted') {
          const hit = await findSnapshotJson(h, 2)
          if (hit) {
            dirHandle = h
            fileHandle = hit.file
            const f = await hit.file.getFile()
            const text = await readFile(f)
            const prevText = contract.validateText(text).ok ? null : await readPrevSibling(hit.parent)
            ingestWithPrev(text, prevText, 'snapshot.json')
            if (!quiet) toast('已读取仓库里的最新快照')
            return
          }
        } else if (perm === 'prompt') {
          // 不能自动弹窗（会变成静默失败）；把状态写出来，让「已连接」徽标别再骗人（P2-6）
          S.authPending = true
        }
      }
    } catch { /* 目录句柄失效：继续尝试文件句柄 */ }
    try {
      const fh = await idbGet('file')
      if (!fh) { if (S.authPending && !quiet) renderStatus(); return }
      let perm = 'granted'
      if (fh.queryPermission) perm = await fh.queryPermission({ mode: 'read' })
      if (perm !== 'granted') { if (perm === 'prompt') S.authPending = true; return }
      lastHandle = fh
      fileHandle = fh
      const text = await (await fh.getFile()).text()
      ingestText(text, 'snapshot.json', false)
    } catch { /* 静默：用户可手动重选 */ }
    if (S.authPending && !quiet) renderStatus()
  }


  /* 样例数据：优先插件发布器真实产物（2.02MB / 333 块），回退旧原型样例 */
  const DEMO_SAMPLES = ['./sample/snapshot.plugin.json', './sample/snapshot.json']

  async function loadDemo(auto) {
    let embeddedTried = false
    for (const p of DEMO_SAMPLES) {
      try {
        const r = await fetch(p)
        if (!r.ok) continue
        const t = await r.text()
        ingestText(t, p.split('/').pop(), true)
        if (auto) toast('已载入演示样例，点「换文件」导入你自己的快照')
        return
      } catch (e) { /* 换下一份 */ }
    }
    // file:// 直接双击入口页时 fetch 本地 JSON 会被浏览器拦下：
    // 用 sample/snapshot.demo.js 挂在 window 上的同一份样例兜底（豆包工作 v2.1）。
    if (!embeddedTried && typeof window !== 'undefined' && window.__HLB_DEMO_SNAPSHOT__) {
      embeddedTried = true
      try {
        const t = JSON.stringify(window.__HLB_DEMO_SNAPSHOT__)
        ingestText(t, 'snapshot.json', true)
        if (auto) toast('已载入演示样例（本地文件模式），点「换文件」导入你自己的快照')
        return
      } catch (e) { /* 落到下面提示 */ }
    }
    if (!auto) toast('目录里没有样例数据（sample/*.json）')
  }

  async function refresh() {
    if (S.readOnly) { toast('快照版本过高，已切只读模式，请更新 App'); return }
    // 0) 安卓原生壳：重新扫描已授权的仓库目录（无需再选）
    if (isAndroid()) { await androidRescan(); return }
    // 1) 记住的目录句柄：先要权限（点击=用户手势，可弹授权），再重扫镜像
    //    dirHandle 只在「本次已成功读到」时才有值；权限被收回后要回 IDB 取保存的句柄，
    //    否则「点刷新重新授权」会掉到「重新选文件」分支（P2-6）
    const dh = dirHandle || (hasDirPicker() ? await idbGet('dir') : null)
    if (dh) {
      try {
        if (dh.requestPermission) {
          const perm = await dh.requestPermission({ mode: 'read' })
          if (perm !== 'granted') throw Object.assign(new Error('no-perm'), { name: 'NotAllowedError' })
        }
        const hit = await findSnapshotJson(dh, 2)
        if (hit) {
          dirHandle = dh
          fileHandle = hit.file
          lastHandle = hit.file
          S.authPending = false
          await ingestHandle(hit.file, hit.parent)
          toast('已刷新（重新扫描镜像）')
          return
        }
      } catch (e) {
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
          S.permLost = true; render(); return
        }
      }
    }
    // 2) 记住的文件句柄（桌面 showOpenFilePicker 才有）
    if (fileHandle || lastHandle) {
      try {
        const f = await (fileHandle || lastHandle).getFile()
        await ingestFile(f)
        toast('已刷新')
        return
      } catch (e) {
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
          S.permLost = true; render(); return
        }
      }
    }
    toast(isMobileBrowser() ? '手机浏览器只能重选一次 snapshot.json（选完会存本机）' : '请重新选择快照文件或仓库目录')
    pickFileSmart()
  }

  /* ---------------------------------------------------------- 渲染入口 */

  // 视图签名：只有「切换视图」才回到顶部。
  // 直接原因：详情内容通常比列表短得多，不显式回顶时浏览器会把 scrollY
  // clamp 到「页高-视口高」的最大值，观感就是每次进入详情都滚到底部；
  // 但不能无脑每次 render 都回顶——文件流展开/折叠、标签筛选都走全量
  // render，那些场景回顶会把用户正在看的内容弹走。
  let lastViewKey = ''
  function viewKey(r) {
    if (r.kind === 'doc') return 'doc:' + r.path
    if (r.kind === 'block') return 'block:' + r.id
    if (r.kind === 'tab' && r.tab === 'settings') return 'settings'
    const tab = (r.kind === 'tab' && r.tab && TABS.includes(r.tab)) ? r.tab : S.tab
    if (tab === 'search') return 'search:' + S.scope
    // v3.0：文件流两种模式算不同视图签名，切换模式回到顶部；同一模式内切日 / 展开保持滚动
    if (tab === 'files') return 'files:' + (S.flowMode === 'incr' ? 'incr' : 'doc')
    return 'tab:' + tab
  }

  function parseHash() {
    const h = (location.hash || '').replace(/^#\/?/, '')
    if (!h) return { kind: 'tab' }
    const qi = h.indexOf('?')
    const p = qi >= 0 ? h.slice(0, qi) : h
    const qs = qi >= 0 ? h.slice(qi + 1) : ''
    const seg = p.split('/').filter(Boolean)
    const param = (k) => {
      const m = new URLSearchParams(qs).get(k)
      return m == null ? null : decodeURIComponent(m)
    }
    if (seg[0] === 'doc') return { kind: 'doc', path: decodeURIComponent(seg.slice(1).join('/')), at: param('at'), line: param('line'), habs: param('habs'), from: param('from') }
    if (seg[0] === 'block') return { kind: 'block', id: decodeURIComponent(seg[1] || ''), from: param('from') }
    // v1.1 频道是两级：#/channel = 订阅列表，#/channel/<id> = 频道内帖子流。
    // 仍归到 kind:'tab'，让侧栏高亮 / viewKey / 路由栈沿用既有 tab 机制。
    if (seg[0] === 'channel') return { kind: 'tab', tab: 'channel', chId: decodeURIComponent(seg[1] || '') }
    // v3.0：旧 #/incr 深链收敛到统一「文件流」的按增量模式；#/files?mode=doc|incr 直达对应模式
    if (seg[0] === 'incr') return { kind: 'tab', tab: 'files', flowMode: 'incr' }
    if (seg[0] === 'files') {
      const m = param('mode')
      return { kind: 'tab', tab: 'files', flowMode: (m === 'incr' || m === 'doc') ? m : null }
    }
    return { kind: 'tab', tab: seg[0] }
  }

  /**
   * 把顶栏高度写进 --tb。
   * 起因：文档页的 .dochead 是 sticky top:0，而顶栏也是 sticky，两者抢同一个
   * 位置 —— 一滚动，文档标题就被顶栏整块盖住，只剩半截露在下面。
   * 顶栏高度会随安全区、是否换行变，所以由 JS 量一次写进变量，CSS 用 calc 让位。
   */
  function syncTopbarVar() {
    const tb = $('topbar')
    if (!tb) return
    const h = Math.round(tb.getBoundingClientRect().height)
    if (h && h !== lastTopbarH) {
      lastTopbarH = h
      document.documentElement.style.setProperty('--tb', h + 'px')
    }
  }

  function render() {
    // 先卸掉上一个列表的窗口化状态：否则切到统计/设置等非列表视图后，
    // 哨兵引用和 scroll 监听还挂着，下一批卡片会被插进当前视图里。
    teardownWin()
    // 文档页的「位置切换器」同理：window 级 scroll / keydown 必须随视图一起卸，
    // 否则在时间流按 ↑↓ 会去改一个已经不在页面上的 docnav。
    teardownDocNav()
    syncMobileShell()
    syncTopbarVar()
    const r = parseHash()
    // 离开星系星图路由（含去块/文档详情）立即停掉 rAF、计时器与 window 监听
    if (!(r.kind === 'tab' && r.tab === 'galaxy') && window.HL && HL.galaxyView && HL.galaxyView.isMounted()) HL.galaxyView.unmount()
    // v3.1：搜索覆盖层只在搜索视图/结果里保留；点结果或切到别的视图后自动收起。
    // 从别的页面进入搜索（「更多 → 搜索」或深链 #/search）时自动唤起覆盖层并聚焦，
    // 避免移动端落在搜索页却看不见输入框；用户显式关闭后同一路由内重渲染不再强行弹回。
    const isSearchRoute = r.kind === 'tab' && r.tab === 'search'
    if (isMobileShell() && isSearchRoute && !lastSearchRoute) {
      document.body.classList.add('msearch-open')
      searchFocusWanted = true
    }
    if (document.body.classList.contains('msearch-open') && !isSearchRoute) {
      document.body.classList.remove('msearch-open')
    }
    lastSearchRoute = isSearchRoute
    // 大屏双栏（v24）：≥1100px 且是"一张张卡片堆下来"的视图才分两列。
    // 日历 / 统计 / 文档有自己的版式，硬分栏只会更难读。
    // 注意：tab 必须以 hash 为准 —— S.tab 要到下面才同步，先取就会用成"上一个视图"的分栏判定。
    const tabNow = (r.kind === 'tab' && r.tab) ? r.tab : S.tab
    const twoOk = r.kind === 'tab' && (tabNow === 'timeline' || tabNow === 'like' || tabNow === 'search')
    const wideScr = typeof matchMedia === 'function' && matchMedia('(min-width:1100px)').matches
    main().classList.toggle('two-col', !!(twoOk && wideScr))
    renderStatus()
    renderArcBar()
    // v39：养成是一棵只长在「养成」页里的树，全局不挂任何 fixed / 可拖动浮层。
    renderFilterChip()
    syncDraftPeekUI(r)

    // 先把 hash 里的目标视图同步进 S.tab，再画侧栏/抽屉高亮。
    // 曾经的 bug：侧栏渲染在 S.tab 更新之前执行 → 宽屏侧栏永远高亮「上一个」视图。
    if (r.kind === 'tab' && r.tab && TABS.includes(r.tab) && S.tab !== r.tab) {
      S.tab = r.tab
      store.saveTab(r.tab)
    }
    // v3.0：路由里的 flowMode（#/files?mode=incr）同步进状态并持久化，保证模式切换后不被旧 hash 覆盖
    if (r.kind === 'tab' && r.tab === 'files' && r.flowMode && S.flowMode !== r.flowMode) {
      S.flowMode = r.flowMode
      store.saveFlowMode(r.flowMode)
    }
    renderTagDrawerIfOpen()
    syncMobileNav()

    // 设置页：无数据也能进（放在 S.snap 检查之前）
    if (r.kind === 'tab' && r.tab === 'settings') return renderSettings()
    // 工作台 1.0：「我的」个人中心不依赖快照，未导入镜像也能切主题与进设置
    if (r.kind === 'tab' && r.tab === 'me') { S.tab = 'me'; syncMobileNav(); return renderMePage() }
    // v3.2：屏幕节律完全独立本机存储，不依赖快照；插件使用概况无快照时给镜像导出引导
    if (r.kind === 'tab' && r.tab === 'rhythm') { S.tab = 'rhythm'; syncMobileNav(); return renderRhythmPage() }
    if (r.kind === 'tab' && r.tab === 'plugin-usage') { S.tab = 'plugin-usage'; syncMobileNav(); return renderPluginUsagePage() }
    // 数据健康（GitHub 云同步 / 数据包导入恢复）面向本机数据，不依赖镜像快照，未导入数据也能进入
    if (r.kind === 'tab' && r.tab === 'health') { S.tab = 'health'; syncMobileNav(); return renderHealth() }

    if (!S.snap) { renderEmpty(); return }

    // 切换视图才回顶（同视图内的展开/筛选/翻页等重渲染保持滚动位置）
    const vk = viewKey(r)
    if (vk !== lastViewKey) { window.scrollTo(0, 0); lastViewKey = vk }

    if (r.kind === 'doc') return renderDoc(r)
    if (r.kind === 'block') return renderBlock(r)
    // 只有「搜索 tab」走搜索视图；其它 tab 不再被残留关键词劫持
    if (S.tab === 'search') return renderSearch()
    return renderTab()
  }

  const TABS = ['data', 'library', 'timeline', 'files', 'docs', 'flip', 'like', 'calendar', 'review', 'stats', 'search', 'grow', 'updates', 'archive', 'reply', 'note', 'draft', 'health', 'home', 'channel', 'galaxy', 'rhythm', 'plugin-usage', 'me']

  /**
   * 视图导航的**唯一真源**（v27）。
   *
   * 之前的问题：抽屉里一份 MORE_TABS、侧栏里一份 NAV_MAIN/NAV_MORE、命令面板又一份，
   * 三处各写各的，加一个视图要改三遍，漏一处就「抽屉里有、侧栏里没有」。
   * 而且 15 个视图平铺是个长列表，找功能只能靠记位置。
   *
   * 现在按「你要干什么」分四组：浏览（看已有的）→ 检索（找东西）→ 产出（写出去）→ 我的（自己的数据）。
   * 抽屉、侧栏、命令面板全部从这一份数据生成。
   */
  const NAV_GROUPS = [
    {
      key: 'browse', name: '浏览', hint: '看已有的内容',
      items: [
        { key: 'data', icon: 'stats', label: '数据', desc: '不开 Obsidian 也能看的总览：新鲜度 / 数量 / 节奏 / 分布' },
        { key: 'timeline', icon: 'timeline', label: '时间流', desc: '按时间倒序，全部高亮块' },
        { key: 'flip', icon: 'flip', label: '翻阅', desc: '一次几张，像翻卡牌' },
        { key: 'calendar', icon: 'calendar', label: '日历', desc: '月历 / 热力，点某天看当天' },
        { key: 'channel', icon: 'channel', label: '频道', desc: '订阅主题 / 标签，像刷频道一样翻卡片' },
        { key: 'galaxy', icon: 'compass', label: '星系星图', desc: '文档为恒星、高亮为行星：2D 星系星图与主题星域探索' },
        { key: 'review', icon: 'review', label: '每日回顾', desc: '每天 3 张旧卡，把忘了的捞回来' },
        { key: 'docs', icon: 'docs', label: '文档', desc: '文档库 + 逐行渲染' },
        { key: 'files', icon: 'files', label: '文件流', desc: '按文档或按增量时间浏览，年 / 月切换 + 日 → 文档' },
      ],
    },
    {
      key: 'find', name: '检索', hint: '找东西',
      items: [
        { key: 'search', icon: 'search', label: '搜索', desc: '块正文 / 文档全文 / 标签 / 逻辑查询' },
        { key: 'like', icon: 'like', label: '喜欢', desc: '标过喜欢的块' },
        { key: 'archive', icon: 'archive', label: '归档箱', desc: '你藏起来的块，随时放回来' },
      ],
    },
    {
      key: 'make', name: '产出', hint: '写出去',
      items: [
        { key: 'draft', icon: 'draft', label: '写作区', desc: '把几张卡的正文汇成一份草稿，复制即记账' },
        { key: 'note', icon: 'note', label: '闪念', desc: '在这儿写，导出成插件认得的高亮块' },
        { key: 'reply', icon: 'reply', label: '回复', desc: '这段回复借了哪几张卡 · 写前找卡' },
      ],
    },
    {
      key: 'mine', name: '我的', hint: '个人中心与自己的数据',
      items: [
        { key: 'me', icon: 'user', label: '我的', desc: '个人中心：主题外观、常用功能、本地备份与关于' },
        { key: 'home', icon: 'home', label: '今日工作台', desc: '一屏看今天 / 本月 / 待办 / 回顾 / 最近搜索' },
        { key: 'library', icon: 'book', label: '文档与大纲', desc: '文档变动数据与新增趋势 + 喜欢文档 + 大纲收藏（原喜欢与大纲）' },
        { key: 'stats', icon: 'stats', label: '详细统计', desc: '字数 / 趋势 / 活跃度 / 高频使用卡' },
        { key: 'grow', icon: 'grow', label: '养成', desc: '每天记录，攒出习惯' },
        { key: 'updates', icon: 'updates', label: '镜像更新', desc: '每次读取比上一份多了 / 改了 / 没了什么' },
        { key: 'plugin-usage', icon: 'clock', label: '插件使用', desc: '插件内视图停留时长与互动概况（插件「使用概况」模块镜像）' },
        { key: 'rhythm', icon: 'moon', label: '健康管理', desc: '屏幕时长与健康打卡、云雨生态参考（原屏幕节律，独立于插件）' },
        { key: 'health', icon: 'health', label: '数据健康', desc: '本机数据备份 / 恢复 / 存储用量与待办' },
        { key: 'settings', icon: 'settings', label: '设置', desc: '主题 / 字号 / 字体 / 无障碍' },
      ],
    },
  ]
  /** 摊平表：命令面板、当前项判定、按 key 取 label 都用它 */
  const NAV_ALL = NAV_GROUPS.reduce((a, g) => a.concat(g.items.map((it) => Object.assign({ group: g.name }, it))), [])
  const NAV_BY_KEY = NAV_ALL.reduce((m, it) => { m[it.key] = it; return m }, {})
  // 「⋯」按钮什么时候高亮：当前视图不在常驻 tab 栏里
  const TAB_KEYS = ['data', 'timeline', 'flip', 'calendar', 'draft']
  const MORE_KEYS = NAV_ALL.map((t) => t.key).filter((k) => TAB_KEYS.indexOf(k) < 0)

  /** 当前视图 key：设置页不在 TABS 里，S.tab 永远不会是 'settings'，得按 hash 判 */
  function curViewKey() {
    const h = (location.hash || '').replace(/^#\/?/, '').split('?')[0]
    return h === 'settings' ? 'settings' : S.tab
  }

  /* ------------------------------------------------ v3.1 移动端 App 壳层 */

  // 与 highlight-app.html 头部内联脚本保持同一断点；横屏手机（触控 + 矮视口）也走移动壳层
  const MOB_Q = '(max-width:760px), (pointer:coarse) and (max-height:500px)'
  // 工作台 1.0：底部 6 个主入口（与常见 App 一致，末位固定「我的」）
  const MOB_PRIMARY = ['data', 'timeline', 'calendar', 'library', 'rhythm', 'me']
  // 从「我的」进入的次级页面底部保持高亮「我的」；阅读详情/搜索覆盖层不高亮任何主项
  const MOB_PARENT_TAB = {
    files: 'me', docs: 'me', doc: 'me', settings: 'me', health: 'me', 'plugin-usage': 'me',
    stats: 'me', grow: 'me', updates: 'me', like: 'me', home: 'me', archive: 'me', note: 'me',
    draft: 'me', reply: 'me', flip: 'me', review: 'me', channel: 'me', search: '',
  }
  // 移动抽屉分页：'nav' 视图导航 / 'tags' 标签筛选（仅本机内存态，不写存储）
  let msegMode = 'nav'
  // 上一次 render 是否停在搜索路由：用于「刚进入搜索页」时自动弹出搜索输入层
  let lastSearchRoute = false

  function isMobileShell() {
    return document.documentElement.classList.contains('mob-shell')
  }

  /** 同步 html.mob-shell：移动浏览器窄屏走 App 壳层；?frame=1 手机框预览强制启用 */
  function syncMobileShell() {
    const root = document.documentElement
    if (/[?&]frame=1/.test(location.search || '')) { root.classList.add('mob-shell'); return true }
    if (typeof matchMedia !== 'function') return root.classList.contains('mob-shell')
    let on = false
    try { on = !!matchMedia(MOB_Q).matches } catch (e) { on = false }
    root.classList.toggle('mob-shell', on)
    return on
  }

  /** 底部 6 项导航高亮：直接命中 6 主项，次级页归到所属主项（默认「我的」），今日未回顾在「我的」点提示点 */
  function syncMobileNav() {
    const nav = $('mobnav')
    if (!nav) return
    const cur = curViewKey()
    const active = MOB_PRIMARY.indexOf(cur) >= 0 ? cur : (Object.prototype.hasOwnProperty.call(MOB_PARENT_TAB, cur) ? MOB_PARENT_TAB[cur] : '')
    nav.querySelectorAll('[data-mtab]').forEach((b) => {
      const on = !!active && b.getAttribute('data-mtab') === active
      b.classList.toggle('on', on)
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current')
    })
    const dot = $('mn-dot')
    if (dot) dot.hidden = !reviewPending()
  }

  /** 移动端打开搜索覆盖层：落到搜索页并聚焦输入框；桌面退回原来的顶栏输入框 */
  function openMobileSearch() {
    const q = $('q')
    if (!q) return
    if (!isMobileShell()) { q.focus(); try { q.select() } catch (e) { } return }
    document.body.classList.add('msearch-open')
    searchFocusWanted = true
    const r0 = parseHash()
    const onSearch = r0.kind === 'tab' && r0.tab === 'search'
    if (!onSearch) go('#/search')
    // 已在搜索页且有结果时不会走搜索落地页的聚焦分支，这里补一次
    setTimeout(() => {
      if (!document.body.classList.contains('msearch-open')) return
      const el = $('q')
      if (el) { el.focus(); try { el.select() } catch (e) { } }
    }, 40)
  }

  function closeMobileSearch() {
    document.body.classList.remove('msearch-open')
    const q = $('q')
    if (q) q.blur()
  }

  /** 移动抽屉顶部「视图导航 / 标签筛选」分页切换 */
  function applyMobileDrawerSeg() {
    const td = $('tagdrawer')
    if (td) td.setAttribute('data-seg', msegMode)
    document.querySelectorAll('[data-mseg]').forEach((b) => {
      const on = b.getAttribute('data-mseg') === msegMode
      b.classList.toggle('on', on)
      b.setAttribute('aria-selected', String(on))
    })
  }

  /**
   * 「⋯ 全部视图」抽屉：四组分组列表。
   * 不再是「次级视图的收容所」——它就是完整导航，只是换了个入口。
   */
  function openMoreTabs() {
    const cur = curViewKey()
    const sec = (g) => `<div class="mv-grp">
        <div class="mv-grp-h">${g.name}<span>${g.hint}</span></div>
        ${g.items.map((t) => {
          const on = cur === t.key
          return `<button class="menu-item more-item${on ? ' on' : ''}" data-mtab="${t.key}">
            <span class="mi-icon">${ic(t.icon)}</span>
            <span class="mi-text"><b>${t.label}</b><small>${esc(t.desc)}</small></span>
            ${on ? '<span class="mi-cur">当前</span>' : ''}
          </button>`
        }).join('')}
      </div>`
    openDrawer('全部视图', NAV_GROUPS.map(sec).join(''))
    $('drawer-body').querySelectorAll('[data-mtab]').forEach((b) => {
      b.onclick = () => {
        closeDrawer()
        go('#/' + b.getAttribute('data-mtab'))
      }
    })
  }

  /** 消息抽屉（v23）：最近发生过什么，口语化、可回看、可设上限 */
  function openLogDrawer() {
    const cap = store.logCap()
    const list = store.loadLog()
    const ico = (lv) => ic(lv === 'err' || lv === 'warn' ? 'warn' : lv === 'ok' ? 'check' : 'dot')
    const rows = list.length ? list.map((e) => `<div class="log-row lv-${esc(e.level || 'info')}">
        <span class="lg-ic">${ico(e.level)}</span>
        <span class="lg-main"><span class="lg-t">${esc(e.text)}</span><small>${esc(views.relativeTime(e.ts))}</small></span>
        ${e.act && e.actLabel ? `<button class="lg-act" data-lact="${esc(e.act)}">${esc(e.actLabel)}</button>` : ''}
      </div>`).join('')
      : '<div class="log-empty">还没有消息。<br>导入数据、刷新镜像、归档块，这里都会留一条。</div>'
    openDrawer('消息', `<div class="log-rows">${rows}</div>
      <div class="log-foot"><span>保留最近 ${cap ? cap + ' 条' : '（已关闭记录）'}</span>
        <button class="mini" id="log-clear">清空</button></div>`)
    store.markLogSeen()
    syncBell()
    const cl = $('log-clear')
    if (cl) cl.onclick = () => { store.clearLog(); closeDrawer(); syncBell() }
    $('drawer-body').querySelectorAll('[data-lact]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-lact')
        closeDrawer()
        if (k === 'archive') go('#/archive')
        else if (k === 'search') go('#/search')
        else if (k === 'draft') go('#/draft')
        else if (k === 'updates') go('#/updates')
        else if (k === 'cloud-logs') go('#/health')
      }
    })
  }

  /** 两份快照都坏 → 「离线包待重新导出」空态（不崩、不写镜像，CodeBuddy 建议） */
  function renderBroken() {
    const native = isAndroid()
    let cached = ''
    try {
      const prev = store.loadSnapshot()
      if (prev.text && contract.validateText(prev.text).ok) cached = prev.text
    } catch (e) { /* 没有本机副本就算了 */ }
    const why = S.reasons.length ? esc(S.reasons.join('；')) : '无法解析'
    main().innerHTML = `<div class="empty">
      <div class="big">${ic('layers')}</div>
      <div class="t1">离线包待重新导出</div>
      <div class="t2">镜像里的 <b>snapshot.json</b> 与 <b>snapshot.prev.json</b> 都读不出来。<br>可能导出被中断，或文件正被占用 —— 回 Obsidian 重跑一次「<b>导出离线阅读包</b>」。<br>App 只读镜像，<b>不会</b>修改或删除任何文件。</div>
      <div class="t3">${ic('warn')} ${why}</div>
      <div class="e-btns">
        ${native
          ? '<button id="e-scan">重新扫描镜像</button>'
          : (hasDirPicker() ? '<button id="e-pick">重新选择仓库目录</button>' : '<button id="e-pick">重新选择快照文件</button>')}
        ${cached ? '<button class="ghost" id="e-local">用本机上一份打开</button>' : ''}
        <button class="ghost" id="e-demo">载入样例看看</button>
      </div>
    </div>`
    if (native) $('e-scan').onclick = () => androidRescan()
    else if (hasDirPicker()) $('e-pick').onclick = pickDirSmart
    else $('e-pick').onclick = pickFileSmart
    if (cached) $('e-local').onclick = () => { const p = store.loadSnapshot(); if (p.text) ingestText(p.text, '本机副本') }
    $('e-demo').onclick = loadDemo
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('on'))
  }

  function renderEmpty() {
    const permLost = S.permLost
    if (S.snapBroken) return renderBroken()
    const why = S.reasons.length
      ? `<div class="t3">${ic('warn')} ${esc(S.reasons.join('；'))}</div>` : ''
    const native = isAndroid()
    const mobile = !native && isMobileBrowser()
    const deskAuto = !native && !mobile && hasDirPicker()
    const t2 = native
      ? '点下方按钮授权读取 Obsidian 仓库目录，App 会自动定位里面的 <b>snapshot.json</b>。<br>只读快照，不碰插件内部缓存。'
      : mobile
        ? '点「选择快照文件」，在系统文件选择器里进入你的 Obsidian <b>仓库根目录</b> → <b>高亮块镜像</b> → <b>snapshot.json</b>。<br>注意：镜像是仓库根下的<b>可见</b>文件夹，<b>不要进 .obsidian</b>（那是隐藏目录，手机文件选择器看不到）。<br>选一次即存到本机，之后离线也能翻。'
        : deskAuto
          ? '直接选 Obsidian 的<b>仓库根目录</b>，App 会自动扫描里面的 <b>高亮块镜像/snapshot.json</b>（不会进 .obsidian）。<br>授权一次后，下次打开会读取最新快照，平时点「刷新」即可。<b>只读，不写回</b>。'
          : '把 Obsidian 仓库根的「<b>高亮块镜像</b>」文件夹同步/拷贝到本机（<b>不是</b> .obsidian 隐藏目录），<br>选其中的 <b>snapshot.json</b>（或整个文件夹）。<br>只读快照，不碰插件内部缓存。'
    const steps = native
      ? ['授权 Obsidian 仓库目录', '自动定位 snapshot.json', '离线翻阅，「刷新」即同步最新']
      : mobile
        ? ['在 Obsidian 跑插件命令「导出离线阅读包」（生成 高亮块镜像/snapshot.json）', '文件选择器进仓库根 → 高亮块镜像 → 选 snapshot.json', '存到本机，之后打开即看']
        : deskAuto
          ? ['在 Obsidian 跑一次「导出离线阅读包」（生成 高亮块镜像/snapshot.json）', '选 Obsidian 仓库根目录，自动扫描镜像', '之后打开 / 刷新，自动读最新一份']
          : ['拷贝仓库根的「高亮块镜像」文件夹到本机', '选择 snapshot.json 或整个文件夹', '桌面端「刷新」可免重选']
    main().innerHTML = `<div class="empty">
      <div class="big">${permLost ? ic('lock') : (native ? ic('folder') : ic('inbox'))}</div>
      <div class="t1">${permLost ? '文件夹权限失效，请重新选择' : (native ? '授权读取你的高亮仓库' : '还没有导入数据')}</div>
      <div class="t2">${t2}</div>
      <ol class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      ${why}
      <div class="e-btns">
        <button id="e-pick">${native ? '选择仓库目录' : (hasDirPicker() ? '选择仓库目录（自动扫描镜像）' : '选择快照文件')}</button>
        ${native || mobile || hasDirPicker() ? '' : '<button class="ghost" id="e-dir">选择镜像文件夹</button>'}
        ${S.reasons.length ? '<button class="ghost" id="e-diag">诊断 / 同步说明</button>' : ''}
        <button class="ghost" id="e-demo">载入样例看看</button>
      </div>
    </div>`
    if (native) {
      $('e-pick').onclick = androidPick
    } else if (hasDirPicker()) {
      $('e-pick').onclick = pickDirSmart
    } else {
      $('e-pick').onclick = pickFileSmart
      if (!mobile) $('e-dir').onclick = pickDir
    }
    $('e-demo').onclick = loadDemo
    if ($('e-diag')) $('e-diag').onclick = openMirrorDrawer
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('on'))
  }

  /* -------------------------------------------------------- 状态条 */

  function fmtSize(bytes) {
    if (!bytes) return '0KB'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + 'KB'
    return (bytes / 1024 / 1024).toFixed(2) + 'MB'
  }

  function renderStatus() {
    const info = $('sb-info')
    if (!S.snap) {
      info.textContent = '还没有导入数据'
    } else {
      const g = new Date(S.snap.generatedAt || 0)
      const t = S.snap.generatedAt ? `${g.getFullYear()}-${String(g.getMonth() + 1).padStart(2, '0')}-${String(g.getDate()).padStart(2, '0')} ${String(g.getHours()).padStart(2, '0')}:${String(g.getMinutes()).padStart(2, '0')}` : '—'
      const docsN = Array.isArray(S.snap.docs) ? S.snap.docs.length : 0
      const blocksN = S.snap.blocks.length
      const filtN = (S.tagFilter || S.themeFilter) ? filteredBlocks().length : blocksN
      const trim = S.snap ? contract.trimRatio(S.snap) : 0
      // v2.5：状态条改成「分段 + CSS 媒体查询」响应式，不再靠 JS 读一次 matchMedia。
      // 之前首次渲染若视口判断滞后，手机端会保留完整长句，把块数/篇数挤成「333 …」。
      // 现在桌面按 日期 → 新鲜度 → 块数 → 篇数 → 体积 → 精简/来源/演示/更新/筛选 展开；
      // 窄屏（≤520px）由 CSS 隐藏次要段，只留 块数/篇数 → 相对时间 → 演示/筛选。
      const relTxt = S.snap.generatedAt ? views.relativeTime(S.snap.generatedAt) : ''
      const lu = S.updLatest
      const updTxt = lu && (lu.addN || lu.modN || lu.delN)
        ? `<b>更新</b> +${lu.addN || 0} ~${lu.modN || 0} -${lu.delN || 0}` : ''
      const seg = (cls, html) => `<span class="sb-seg sb-${cls}">${html}</span>`
      const parts = [seg('time', esc(t))]
      if (relTxt) parts.push(seg('rel', esc(relTxt)))
      parts.push(seg('count', `<b>${blocksN}</b> 块 / <b>${docsN}</b> 篇`))
      parts.push(seg('size', esc(fmtSize(S.bytes))))
      if (trim >= 0.02) parts.push(seg('trim', `精简 <b>${Math.round(trim * 100)}%</b>`))
      if (S.srcName) parts.push(seg('src', esc(S.srcName)))
      if (S.demo) parts.push(seg('demo', '<b>演示数据</b>'))
      if (updTxt) parts.push(seg('upd', updTxt))
      if (S.tagFilter || S.themeFilter) parts.push(seg('filter', `筛选 <b>${filtN}</b>`))
      info.innerHTML = parts.join(' ')
      info.title = `${t}${relTxt ? ' · ' + relTxt : ''} · ${blocksN} 块 / ${docsN} 篇 · ${fmtSize(S.bytes)}` +
        ((S.tagFilter || S.themeFilter) ? ` · 筛选 ${filtN}` : '') + '（点一下看镜像状态）'
    }

    // v3.1 移动端 App 顶栏：两行紧凑状态（块数 / 篇数 / 新鲜度），演示与筛选各给一枚轻徽章
    const mhSub = $('mh-sub')
    if (mhSub) {
      if (!S.snap) {
        mhSub.textContent = '还没有导入数据'
        mhSub.title = '还没有导入数据'
      } else {
        const docsN = Array.isArray(S.snap.docs) ? S.snap.docs.length : 0
        const filtN = (S.tagFilter || S.themeFilter) ? filteredBlocks().length : S.snap.blocks.length
        const relTxt = S.snap.generatedAt ? views.relativeTime(S.snap.generatedAt) : ''
        const onFilter = !!(S.tagFilter || S.themeFilter)
        mhSub.textContent = `${filtN} 块 · ${docsN} 篇` + (onFilter ? ' · 筛选中' : (relTxt ? ` · ${relTxt}` : ''))
        mhSub.title = info.title
      }
    }
    const mhDemo = $('mh-demo')
    if (mhDemo) mhDemo.hidden = !S.demo

    const w = []
    if (S.snap && Array.isArray(S.snap.blocks) && S.snap.blocks.length === 0) {
      w.push({ err: false, text: '这份快照里 0 个高亮块：回 Obsidian 跑一次「导出离线阅读包」即可' })
    }
    if (S.reasons.length) w.push(...S.reasons.map((x) => ({ err: true, text: x })))
    if (S.persistNote) w.push({ err: false, text: S.persistNote })
    if (S.snap) {
      const ws = Array.isArray(S.snap.warnings) ? S.snap.warnings : []
      ws.forEach((x) => w.push({ err: false, text: String(x) }))
      if (S.tier === contract.TIER.HUGE) w.push({ err: false, text: contract.TIER_TEXT.huge })
      else if (S.tier === contract.TIER.LARGE) w.push({ err: false, text: contract.TIER_TEXT.large })
      if (S.from === 'prev') w.push({ err: true, text: '当前展示的是上一份可用副本' })
    }

    const bar = $('warnbar')
    if (!w.length) { bar.hidden = true; bar.innerHTML = ''; return }
    bar.hidden = false
    bar.className = 'warnbar' + (w.some((x) => x.err) ? ' err' : '')
    bar.innerHTML = w.map((x) => `<span class="w">${x.err ? ic('warn') : ic('dot')}${esc(x.text)}</span>`).join('')
  }

  /* -------------------------------------------------------- 筛选条 / 标签抽屉 */

  /**
   * 归档条（v23）：有归档才出现，一行两个入口——
   * 左边「已归档 N 张」是开关（点了就把归档的块一起显示），右边直接进归档箱。
   * 为什么不塞状态条：状态条在 412px 上已经被 4 个按钮挤到只剩日期，塞进去等于没有。
   */
  function renderArcBar() {
    const bar = $('arcbar')
    if (!bar) return
    const n = S.snap ? store.archiveCount() : 0
    if (!n) { bar.hidden = true; bar.innerHTML = ''; return }
    bar.hidden = false
    bar.innerHTML = `<button class="arc-chip${S.showArchived ? ' on' : ''}" id="arc-toggle"
        title="${S.showArchived ? '点一下：重新把归档的块藏起来' : '点一下：连归档的块一起显示'}">
        ${ic('package')} 已归档 ${n} 张${S.showArchived ? ' · 正在显示' : ''}</button>
      <button class="arc-go" id="arc-open">去归档箱 ${ic('chev-right')}</button>`
    $('arc-toggle').onclick = () => { S.showArchived = !S.showArchived; render() }
    $('arc-open').onclick = () => go('#/archive')
  }

  function renderFilterChip() {
    const bar = $('filterbar')
    const dr = S.dateRange
    if (!hasTagSel() && !dr && !S.themeFilter) { bar.hidden = true; bar.innerHTML = ''; return }
    const parts = []
    // 主题筛选（v28）：从统计折线的数据点气泡下钻而来，与标签/日期三者可叠加
    if (S.themeFilter) {
      parts.push(`<span class="fc-label">主题</span><span class="fc-tag fc-theme">${esc(S.themeFilter)}</span>`)
    }
    const sel = Array.from(S.tagsSel)
    if (sel.length) {
      const lab = (t) => (t === views.UNTAGGED ? '未打标签' : '#' + t)
      const chips = sel.slice(0, 2).map((t) => `<span class="fc-tag">${esc(lab(t))}</span>`).join('')
      const more = sel.length > 2 ? `<span class="fc-tag fc-more">+${sel.length - 2}</span>` : ''
      parts.push(`<span class="fc-label">标签</span>${chips}${more}`)
      if (sel.length > 1) {
        parts.push(`<button class="fc-mode" id="fc-mode" title="切换「任一 / 全部」">${S.tagMode === 'all' ? '全部满足' : '任一满足'}</button>`)
      }
    } else if (S.tagFilter) {
      const label = S.tagFilter === views.UNTAGGED ? '未打标签' : '#' + S.tagFilter
      parts.push(`<span class="fc-label">标签</span><span class="fc-tag">${esc(label)}</span>`)
    }
    if (dr) {
      const md = (k) => k.slice(5).replace('-', '/')
      const same = dr.from === dr.to
      parts.push(`<span class="fc-label">日期</span><span class="fc-range">${esc(same ? md(dr.from) : `${md(dr.from)} – ${md(dr.to)}`)}${same ? ' <i>当天</i>' : ''}</span>`)
    }
    bar.hidden = false
    bar.innerHTML = `${parts.join('')}<span class="fc-n">${filteredBlocks().length} 块</span><button id="fc-clear" class="fc-x" aria-label="清除筛选">${ic('close')}</button>`
    $('fc-clear').onclick = () => { S.tagsSel.clear(); S.tagFilter = ''; S.dateRange = null; S.themeFilter = ''; rebuildOrder(); render() }
    const fm = $('fc-mode')
    if (fm) fm.onclick = () => { S.tagMode = S.tagMode === 'all' ? 'any' : 'all'; rebuildOrder(); render() }
  }

  // 宽屏（≥921px 且非手机框预览）= 侧栏常驻；窄屏 = 滑出抽屉
  function isWideNav() {
    // v3.1：移动壳层（含横屏手机与 ?frame=1 手机框）永远用滑出抽屉，不启用常驻侧栏
    if (isMobileShell()) return false
    if (typeof matchMedia !== 'function') return false
    return matchMedia('(min-width:921px)').matches && !document.documentElement.classList.contains('fx')
  }
  function syncNavButton() {
    const btn = $('btn-tags')
    const mbtn = $('mob-nav-btn')
    const wide = isWideNav()
    const expanded = wide ? !document.body.classList.contains('nav-off') : !!($('tagdrawer') && !$('tagdrawer').hidden)
    if (btn) {
      btn.setAttribute('aria-expanded', String(expanded))
      btn.setAttribute('aria-pressed', String(expanded))
      btn.title = wide ? (expanded ? '收起导航栏' : '展开导航栏') : '导航栏（视图 / 标签筛选）'
    }
    if (mbtn) {
      mbtn.setAttribute('aria-expanded', String(expanded))
      mbtn.setAttribute('aria-pressed', String(expanded))
    }
  }
  function renderTagDrawerIfOpen() {
    const wide = isWideNav()
    // 宽屏常驻侧栏 → 隐藏底部 tab 栏（避免导航重复）；折叠态再显示
    document.body.classList.toggle('wide-nav', wide && !document.body.classList.contains('nav-off'))
    if (wide) { buildSidebarNav(); syncNavButton(); return }
    if ($('tagdrawer') && !$('tagdrawer').hidden) buildSidebarNav()
    syncNavButton()
  }
  // 宽屏折叠 / 窄屏打开；按钮语义随模式变
  function toggleTagNav() {
    if (isWideNav()) {
      document.body.classList.toggle('nav-off')
      const off = document.body.classList.contains('nav-off')
      document.body.classList.toggle('wide-nav', !off)
      syncNavButton()
    } else {
      if ($('tagdrawer') && !$('tagdrawer').hidden) closeTagDrawer()
      else openTagDrawer()
    }
  }

  // 标签树展开态：必须持久保存——buildTagTree 每次重建，_open 挂在临时树上会丢
  const tagOpen = new Set()

  // 侧栏：标签树 → 导航栏（顶部数据卡 + 视图导航 + 可折叠标签段 + 底部设置）
  let tagCollapsed = false

  /* ── 标签树（v38）：就地展开，不再「点一下就把整块侧栏重画一遍」 ──────────
   *
   * 老做法：点父节点 → buildSidebarNav() → body.innerHTML 整块重写
   * （概览卡 + 12 周热力 + 全部导航 + 整棵树）。移动端一帧画不完，
   * 用户看到的就是「点展开闪一下」。
   *
   * 现在：每个节点包在 .tagnode 里，展开只在父节点尾部插一个 .tagkids，
   * 收起就 remove 掉。点击统一委托到 #tagtree-body（只绑一次），
   * DOM 是否重写都不影响事件。
   */
  let tagRootCache = null
  let tagRootPool = null
  function tagTreeRoot() {
    const pool = tagPool()
    if (tagRootCache && tagRootPool === pool) return tagRootCache
    tagRootPool = pool
    tagRootCache = views.buildTagTree(pool)
    return tagRootCache
  }

  function tagNodeByFull(node, full) {
    if (!node) return null
    for (const c of node.children.values()) {
      if (c.full === full) return c
      const hit = tagNodeByFull(c, full)
      if (hit) return hit
    }
    return null
  }

  /** 子节点（去掉伪标签 UNDTAGGED）+ 按块数降序，与旧 http 口径一致 */
  const tagKidsOf = (node) => Array.from(node.children.values())
    .filter((c) => c.full !== views.UNTAGGED)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  /** 顶层：**不过滤** UNDTAGGED —— 「未分类」本身就是一个可筛的入口（v37 行为） */
  const tagTopKidsOf = (node) => Array.from(node.children.values())
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  function tagNodesHtml(kids, depth) {
    return kids.map((k) => {
      const realKids = tagKidsOf(k)
      const active = S.tagsSel.size ? S.tagsSel.has(k.full) : S.tagFilter === k.full
      const open = tagOpen.has(k.full)
      const tri = realKids.length ? ic(open ? 'chev-down' : 'chev-right') : ''
      const row = `<div class="tagnode-row${active ? ' on' : ''}" data-tag="${esc(k.full)}" data-depth="${depth}" style="padding-left:${8 + depth * 13}px"${realKids.length ? ` role="treeitem" aria-expanded="${open ? 'true' : 'false'}"` : ''}>
            <span class="tagtri" data-tri="1">${tri}</span>
            <span class="tagchk" aria-hidden="true">${active ? ic('check') : ''}</span>
            <span class="tagn">#${esc(k.name)}</span>
            <span class="tagc">${k.count}</span>
          </div>`
      const kidsHtml = (open && realKids.length) ? `<div class="tagkids">${tagNodesHtml(realKids, depth + 1)}</div>` : ''
      return `<div class="tagnode" data-node="${esc(k.full)}">${row}${kidsHtml}</div>`
    }).join('')
  }

  function tagModeRowHtml() {
    return S.tagsSel.size > 1
      ? `<div class="tagmode-row"><button class="tagmode${S.tagMode === 'any' ? ' on' : ''}" data-tmode="any">任一</button><button class="tagmode${S.tagMode === 'all' ? ' on' : ''}" data-tmode="all">全部</button><span class="tagmode-n">已选 ${S.tagsSel.size} 个标签</span></div>`
      : ''
  }

  // 仅生成标签树内部行，供侧栏内嵌（数据卡/导航另算）
  function tagTreeInnerHtml() {
    const root = tagTreeRoot()
    const empty = !root.count ? '<div class="tagempty">还没有可筛选的标签<br>先导入一份快照吧</div>' : ''
    return `<div class="tagmode-slot">${tagModeRowHtml()}</div>`
      + `<div class="tagnode-row all${!hasTagSel() ? ' on' : ''}" data-tag="">全部标签 <span class="tagc">${root.count}</span></div>`
      + tagNodesHtml(tagTopKidsOf(root), 0) + empty
  }

  const childByClass = (el, cls) => {
    if (!el) return null
    for (let i = 0; i < el.children.length; i++) if (el.children[i].classList.contains(cls)) return el.children[i]
    return null
  }

  function setTri(row, open) {
    const tri = row.querySelector('.tagtri')
    if (tri) tri.innerHTML = ic(open ? 'chev-down' : 'chev-right')
    row.setAttribute('aria-expanded', open ? 'true' : 'false')
  }

  /** 展开 / 收起一个父标签：只动它自己那一小段 DOM */
  function toggleTagNode(row) {
    const tag = row.getAttribute('data-tag')
    const node = row.parentElement && row.parentElement.classList.contains('tagnode') ? row.parentElement : null
    if (!node || !tag) return
    const existed = childByClass(node, 'tagkids')
    if (existed) {
      existed.remove()
      tagOpen.delete(tag)
      setTri(row, false)
    } else {
      const t = tagNodeByFull(tagRootCache || tagTreeRoot(), tag)
      if (!t) return
      const kids = tagKidsOf(t)
      if (!kids.length) return
      const depth = Number(row.getAttribute('data-depth') || 0)
      node.insertAdjacentHTML('beforeend', `<div class="tagkids">${tagNodesHtml(kids, depth + 1)}</div>`)
      tagOpen.add(tag)
      setTri(row, true)
    }
    refreshRailSig()
  }

  /** 折叠「标签」整段：就地改 hidden / 箭头，不重画 */
  function applyTagCollapsed() {
    const wrap = $('tagtree-body') && $('tagtree-body').querySelector('.rail-tags')
    const chev = $('tagtree-body') && $('tagtree-body').querySelector('.rail-sec-tag .rt-chev')
    if (wrap) wrap.hidden = tagCollapsed
    if (chev) chev.innerHTML = ic(tagCollapsed ? 'chev-right' : 'chev-down')
    refreshRailSig()
  }

  /** 勾选态就地刷新：行高亮 / ✓ / 「任一·全部」行 */
  function syncTagRows() {
    const body = $('tagtree-body')
    if (!body) return
    body.querySelectorAll('.tagnode-row').forEach((row) => {
      const tag = row.getAttribute('data-tag')
      const active = tag ? (S.tagsSel.size ? S.tagsSel.has(tag) : S.tagFilter === tag) : !hasTagSel()
      row.classList.toggle('on', active)
      const chk = row.querySelector('.tagchk')
      if (chk) chk.innerHTML = (active && tag) ? ic('check') : ''
    })
    const slot = body.querySelector('.tagmode-slot')
    if (slot) slot.innerHTML = tagModeRowHtml()
  }

  function onTagRowClick(row, e) {
    const tag = row.getAttribute('data-tag')
    const tri = row.querySelector('.tagtri')
    const isParent = !!(tri && tri.querySelector('svg'))   // 带箭头的就是可展开节点
    const onChk = !!e.target.closest('.tagchk')   // 勾选框 = 选择 / 取消筛选
    // 父节点：整行（除勾选框）都是「展开 / 收起」，绝不退出导航栏
    if (isParent && !onChk) { toggleTagNode(row); return }
    // 叶子，或父节点的勾选框：选择 / 取消筛选
    if (!tag) { S.tagsSel.clear(); syncTagPrimary() }
    else if (S.tagsSel.has(tag)) S.tagsSel.delete(tag)
    else S.tagsSel.add(tag)
    syncTagPrimary()
    rebuildOrder()
    syncTagRows()
    renderTagFoot()
    refreshRailSig()
    // v2.7：窄屏抽屉交互后保持打开——方便连续勾标签 / 切视图 / 切主题；显式点关闭或遮罩再收起
    render()
  }

  let tagDelegated = false
  function bindTagTreeDelegation() {
    if (tagDelegated) return
    const body = $('tagtree-body')
    if (!body) return
    tagDelegated = true
    body.addEventListener('click', (e) => {
      // 热力图切「本月 / 近 12 周」：只换这一块 DOM，不整棵侧栏重画（不闪）。
      // 换完同步 HTML 签名，否则下一帧 render 会认为侧栏变了又重写一次。
      const hm = e.target.closest('[data-heatmode]')
      if (hm) {
        S.heatRange = hm.getAttribute('data-heatmode') === '12w' ? '12w' : 'month'
        const old = body.querySelector('.rail-heat')
        const tmp = document.createElement('div')
        tmp.innerHTML = renderRailHeat(S.snap ? (S.snap.blocks || []) : [])
        if (old && tmp.firstElementChild) old.replaceWith(tmp.firstElementChild)
        refreshRailSig()
        return
      }
      const tm = e.target.closest('[data-tmode]')
      if (tm) { S.tagMode = tm.getAttribute('data-tmode'); rebuildOrder(); syncTagRows(); refreshRailSig(); render(); return }
      // v3.1 移动抽屉快捷操作：复用桌面顶栏按钮同一套动作
      const ma = e.target.closest('[data-mact]')
      if (ma) {
        const k = ma.getAttribute('data-mact')
        if (k === 'style') toggleCardStyle()
        else if (k === 'refresh') refresh()
        else if (k === 'pick') { const pb = $('btn-pick'); if (pb) pb.click() }
        return
      }
      const nav = e.target.closest('[data-nav]')
      if (nav) {
        go('#/' + nav.getAttribute('data-nav'))
        // 移动端选完视图就收起抽屉（桌面/宽屏保持打开；v2.7 验收口径不变）
        if (isMobileShell()) closeTagDrawer()
        return
      }
      const day = e.target.closest('.rh-cell[data-day]')
      if (day) { const k = day.getAttribute('data-day'); setDateRange(k, k); return }
      const wk = e.target.closest('.rh-wk[data-wfrom]')
      if (wk) { setDateRange(wk.getAttribute('data-wfrom'), wk.getAttribute('data-wto')); return }
      const tog = e.target.closest('[data-tagtoggle]')
      if (tog) { tagCollapsed = !tagCollapsed; applyTagCollapsed(); return }
      const rv = e.target.closest('[data-goreview]')
      if (rv) { go('#/review'); return }
      const row = e.target.closest('.tagnode-row')
      if (row) onTagRowClick(row, e)
    })
  }

  /**
   * 侧栏 HTML 签名比对：内容一模一样就不写 DOM。
   * 每次 render 都会走到 buildSidebarNav（切视图、勾标签、点卡片都会），
   * 无条件 innerHTML = ... 等于每次都重画侧栏 —— 这也是「闪」的另一半来源。
   */
  let railSig = null
  function refreshRailSig() {
    try { railSig = railHtml() } catch (e) { railSig = null }
  }

  /**
   * v39 性能：概览卡与热力图都要对全库做「逐块正则去空白 + 建日期索引」，
   * 以前每次 render（切视图 / 点卡片 / 勾标签）都重来一遍。
   * 这些数据只跟 S.snap 走，按快照引用缓存即可，换快照自动失效。
   */
  let railStatCache = null
  function railStats(blocks) {
    if (railStatCache && railStatCache.snap === S.snap && railStatCache.blocks === blocks) return railStatCache
    const byDay = new Map()
    let chars = 0
    for (const b of blocks) {
      chars += (b.content || '').replace(/\s/g, '').length
      const k = views.dayKey(views.blockCreatedAt(b))
      byDay.set(k, (byDay.get(k) || 0) + 1)
    }
    railStatCache = {
      snap: S.snap, blocks, total: blocks.length, chars,
      docsN: (S.snap && S.snap.files) ? S.snap.files.length : 0,
      days: byDay.size, byDay,
    }
    return railStatCache
  }

  function railHtml() {
    const blocks = S.snap ? (S.snap.blocks || []) : []
    const rs = railStats(blocks)
    const { total, chars, docsN, days } = rs
    const fmtBig = (n) => (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n))
    const avgChars = total ? Math.round(chars / total) : 0
    const avgDocs = docsN ? (total / docsN).toFixed(1).replace(/\.0$/, '') : '0'
    const card = `<div class="rail-card">
        <div class="rc-title">高亮块 · 概览</div>
        <div class="rc-grid">
          <div class="rc-cell"><b>${fmtBig(chars)}</b><span>总字数</span></div>
          <div class="rc-cell"><b>${total}</b><span>块数</span></div>
        </div>
        <div class="rc-sub">${docsN} 篇文档 · ${days} 天有内容</div>
        <div class="rc-sub rc-sub2">均 ${avgChars} 字/块 · 均 ${avgDocs} 块/篇</div>
        <button class="rc-review${reviewPending() ? '' : ' done'}" data-goreview="1">
          <span class="rc-rv"><span class="rc-rv-ico">${ic('review')}</span>今日回顾</span><b>${reviewPending() ? `3 张旧卡 ${ic('chev-right')}` : `已完成 ${ic('check')}`}</b>
        </button>
      </div>`

    const railHeat = renderRailHeat(blocks, rs.byDay)
    // 侧栏与抽屉共用 NAV_GROUPS：以前这里另有一份 NAV_MAIN/NAV_MORE，
    // 加视图要改两处，漏了就「抽屉里有、侧栏没有」。现在只有一份数据，group 决定分段。
    const navRow = (it) => `<div class="rail-item${S.tab === it.key ? ' on' : ''}" data-nav="${it.key}">
        <span class="ri-ico">${ic(it.icon)}</span><span>${it.label}</span>
        ${it.key === 'review' ? (reviewPending() ? '<i class="ri-dot" title="今天还没回顾"></i>' : '') : ''}
      </div>`
    // v3.1 移动端抽屉快捷操作：卡片样式 / 刷新 / 换文件（桌面隐藏；布局顺序在导航之前）
    const macts = `<div class="rail-macts" aria-label="快捷操作">
        <button type="button" class="rm-act" data-mact="style"><span class="rm-ico">${ic('list')}</span><span>卡片样式</span></button>
        <button type="button" class="rm-act" data-mact="refresh"><span class="rm-ico">${ic('refresh')}</span><span>刷新</span></button>
        <button type="button" class="rm-act" data-mact="pick"><span class="rm-ico">${ic('folder')}</span><span>换文件</span></button>
      </div>`
    const rail = `<div class="rail">
        ${card}
        ${railHeat}
        ${macts}
        <div class="rail-nav">${NAV_GROUPS.map((g) => `<div class="rail-sec">${g.name}</div>${g.items.map(navRow).join('')}`).join('')}</div>
        <div class="rail-sec rail-sec-tag" data-tagtoggle="1">标签 <span class="rt-chev">${ic(tagCollapsed ? 'chev-right' : 'chev-down')}</span></div>
        <div class="rail-tags" ${tagCollapsed ? 'hidden' : ''}>${tagTreeInnerHtml()}</div>
      </div>`
    return rail
  }

  function buildSidebarNav() {
    const body = $('tagtree-body')
    if (!body) return
    bindTagTreeDelegation()
    const html = railHtml()
    // 只有内容真的变了才写 DOM：避免「切个视图 / 点个卡片」就把侧栏整块重绘
    if (html !== railSig) {
      railSig = html
      body.innerHTML = html
    }
    renderTagFoot()
  }

  // 侧栏底部固定区：清除筛选（有筛选时）+ 设置入口
  let footSig = null
  function renderTagFoot() {
    const foot = $('tagtree-foot')
    if (!foot) return
    const clear = hasTagSel()
      ? `<button id="tf-clear" title="清除当前标签筛选"><span class="tf-ico">${ic('close')}</span><span>清除标签筛选${S.tagsSel.size > 1 ? '（' + S.tagsSel.size + ' 个）' : ''}</span></button>` : ''
    const html = clear + `<button id="tf-settings" title="外观 / 字号 / 字体等设置"><span class="tf-ico">${ic('settings')}</span><span>设置</span></button>`
    if (html === footSig) return
    footSig = html
    foot.innerHTML = html
    const c = $('tf-clear')
    if (c) c.onclick = () => { S.tagsSel.clear(); S.tagFilter = ''; rebuildOrder(); syncTagRows(); buildSidebarNav(); render() }
    $('tf-settings').onclick = () => { go('#/settings') }
  }

  /**
   * 热力色深分档（v30 · P3-05）：一份口径，全站四处共用。
   *
   * 之前侧栏紧凑热力（renderRailHeat）、日历年度热力（renderHeatBody）各写了一份
   * `bucket()`，同一个数字在两个地方可能落在不同档 —— 同一份数据两种视觉语言。
   * 现在收成 dayBucket()，月历格子的色深也走这一份。
   */
  const dayBucket = (n) => n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 10 ? 3 : 4

  /** 设置 / 取消日期范围筛选；与标签筛选叠加，落地在时间流 */
  function setDateRange(from, to) {
    const dr = S.dateRange
    if (dr && dr.from === from && dr.to === to) S.dateRange = null
    else S.dateRange = { from, to }
    rebuildOrder()
    if (S.tab !== 'timeline') { S.tab = 'timeline'; store.saveTab('timeline') }
    go('#/timeline')
    window.scrollTo(0, 0)   // 范围变了，从头看
  }

  /**
   * 侧栏「活跃节律」（v2.7 重做）：默认当月，可切近 12 周。
   * 旧版是 12px 小方格堆成一张密集热力表，在 228px 侧栏里既挤又像噪点。
   * 现在改成读起来像「脉搏」的节奏卡：
   *   - 顶部四格指标：块数 / 活跃天 / 连续天 / 峰值（一眼知道这阵子状态）
   *   - 当月 = 每天一根圆角脉冲柱；近 12 周 = 每周一列 7 格堆叠电池柱
   *   - 点柱看当天 / 点整周看一周，落到时间流日期筛选；抽屉不再自动关闭
   * 数据源仍是 S.snap.blocks（全库），不受当前标签 / 日期筛选影响。
   */
  function activeStreak(byDay, today) {
    const d = new Date(today)
    const at = (x) => byDay.get(views.dayKey(x.getTime())) || 0
    if (!at(d)) d.setDate(d.getDate() - 1)   // 今天还没记，不急着把连续天数清零
    let n = 0
    while (n < 3660 && at(d) > 0) { n++; d.setDate(d.getDate() - 1) }
    return n
  }

  function renderRailHeat(blocks, byDayCached) {
    const byDay = byDayCached || railStats(blocks).byDay
    const dr = S.dateRange
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const todayKey = views.dayKey(today.getTime())
    const mode = S.heatRange === '12w' ? '12w' : 'month'
    const bucket = dayBucket
    const Y = today.getFullYear(), M = today.getMonth()
    const rangeLabel = mode === 'month' ? `${Y} 年 ${M + 1} 月` : '近 12 周'
    const streak = activeStreak(byDay, today)

    let rangeN = 0, activeN = 0, peak = 0
    let barsHtml = '', axisHtml = '', classes = 'rh-bars'

    if (mode === 'month') {
      const daysInMonth = new Date(Y, M + 1, 0).getDate()
      const max = (() => {
        let mx = 0
        for (let d = 1; d <= daysInMonth; d++) {
          const k = views.dayKey(new Date(Y, M, d).getTime())
          const n = byDay.get(k) || 0
          if (n > mx) mx = n
        }
        return mx || 1
      })()
      for (let d = 1; d <= daysInMonth; d++) {
        const date = new Date(Y, M, d)
        const key = views.dayKey(date.getTime())
        const future = date > today
        const n = byDay.get(key) || 0
        if (!future) { rangeN += n; if (n > 0) activeN++; if (n > peak) peak = n }
        if (future) {
          barsHtml += '<span class="rh-cell rh-bar rh-future" aria-hidden="true"><i></i></span>'
        } else {
          const cls = ['rh-cell', 'rh-bar', 'rh-c' + bucket(n)]
          if (key === todayKey) cls.push('rh-today')
          if (dr && dr.to === dr.from && dr.from === key) cls.push('rh-sel')
          const h = n ? Math.max(12, Math.round(n / max * 100)) : 4
          barsHtml += `<button type="button" class="${cls.join(' ')}" data-day="${key}" style="--h:${h}%" title="${key} · ${n} 块 · 点击只看当天" aria-label="${key}，${n} 块"><i></i></button>`
        }
        const showLab = d === 1 || d === 10 || d === 20 || d === daysInMonth
        axisHtml += `<span>${showLab ? d : ''}</span>`
      }
    } else {
      const WEEKS = 12
      const dow = (today.getDay() + 6) % 7
      const curMon = new Date(today); curMon.setDate(today.getDate() - dow)
      const firstMon = new Date(curMon); firstMon.setDate(curMon.getDate() - (WEEKS - 1) * 7)
      classes += ' rh-bars-w'
      let lastMonth = -1
      for (let w = 0; w < WEEKS; w++) {
        const mon = new Date(firstMon); mon.setDate(firstMon.getDate() + w * 7)
        const days = []
        for (let i = 0; i < 7; i++) { const x = new Date(mon); x.setDate(mon.getDate() + i); days.push(x) }
        const monKey = views.dayKey(days[0].getTime())
        const endKey = views.dayKey(days[6].getTime())
        const weekOn = !!(dr && dr.from <= endKey && dr.to >= monKey)
        let total = 0, segs = ''
        for (const day of days) {
          const k = views.dayKey(day.getTime())
          const future = day > today
          const n = future ? 0 : (byDay.get(k) || 0)
          if (!future) { total += n; rangeN += n; if (n > 0) activeN++; if (n > peak) peak = n }
          segs += `<i class="rh-seg rh-c${future ? 0 : bucket(n)}${future ? ' rh-future' : ''}"></i>`
        }
        const m = mon.getMonth()
        const label = (w === 0 || m !== lastMonth) ? `${m + 1}月` : ''
        lastMonth = m
        barsHtml += `<button type="button" class="rh-wk${weekOn ? ' sel' : ''}" data-wfrom="${monKey}" data-wto="${endKey}" title="${monKey} ~ ${endKey} · ${total} 块 · 点击只看这一周" aria-label="${monKey} 至 ${endKey}，${total} 块">
          <span class="rh-stack">${segs}</span><span class="rh-wn">${label || '&nbsp;'}</span>
        </button>`
      }
    }

    const legend = [0, 1, 2, 3, 4].map((i) => `<i class="rh-dot rh-c${i}"></i>`).join('')
    const toggle = `<button type="button" class="rh-mode" data-heatmode="${mode === 'month' ? '12w' : 'month'}">${mode === 'month' ? '近 12 周 ›' : '‹ 本月'}</button>`
    const filterHint = dr
      ? `<span class="rh-hint">筛选 ${esc(dr.from === dr.to ? dr.from.slice(5).replace('-', '/') : dr.from.slice(5).replace('-', '/') + ' – ' + dr.to.slice(5).replace('-', '/'))}</span>`
      : ''
    const emptyTip = rangeN === 0
      ? `<span class="rh-empty-tip">${mode === 'month' ? '本月还没有新增，试试近 12 周' : '近 12 周没有新增'}</span>`
      : ''
    return `<div class="rail-heat" data-heatrange="${mode}">
      <div class="rh-head"><span class="rh-title">活跃节律 <em>${rangeLabel}</em></span>${toggle}</div>
      <div class="rh-metrics">
        <div class="rh-metric"><b>${rangeN}</b><span>块数</span></div>
        <div class="rh-metric"><b>${activeN}</b><span>活跃天</span></div>
        <div class="rh-metric"><b>${streak}</b><span>连续天</span></div>
        <div class="rh-metric"><b>${peak}</b><span>峰值</span></div>
      </div>
      <div class="rh-chart${rangeN === 0 ? ' rh-is-empty' : ''}">
        <div class="${classes}">${barsHtml}</div>
        <div class="rh-axis">${axisHtml}</div>
      </div>
      <div class="rh-foot"><span class="rh-sum">按块创建时间${filterHint}${emptyTip}</span><span class="rh-legend">少${legend}多</span></div>
    </div>`
  }

  function openTagDrawer() {
    buildSidebarNav()
    applyMobileDrawerSeg()
    $('tagdrawer').hidden = false
    syncNavButton()
  }
  function closeTagDrawer() {
    const td = $('tagdrawer')
    if (td) td.hidden = true
    syncNavButton()
  }

  /* ------------------------------------------------------------ 卡片 */

  /**
   * 卡片样式：'list' 紧凑列表（既有）/ 'card' 知识卡片。
   * 在 applySettings() 里刷新一次，渲染时直接读内存变量，避免每块都去解一遍设置 JSON。
   */
  let CARD_STYLE = 'list'

  /**
   * 知识卡片专用的「标题 / 正文」拆分。
   *
   * 优先级：`b.title` 非空 → 直接用它，正文原样输出、不拆首行。
   * 2026-10-22 起插件侧保证写入这条链路：UI 设标题 → data.json → 重扫按 id 合并 →
   * `snapshot.blocks[].title`，且 content 不含标题行（实测测试库 hl-1754248517-w6p8e
   * title=「测试」，content 首行是「暂存的想法」）。所以外部 App 只认 blocks[].title，
   * 不解析正文拿标题。
   *
   * 为什么还要兜底拆分：旧镜像与演示样例的 title 全是空的——callout 里那个可选的
   * 独立标题行被并进了 content 的首行（样例 333 块 title 非空 0 个，276 块是多行，
   * 首行中位数 10 字）。所以这里按「首行短、且不像一句完整的话」来判定标题。
   *
   * 只在知识卡片样式里生效；列表样式仍原样输出 content，既有行为不变。
   */
  /**
   * 正文末尾的「标签行」要去掉（v23）。
   *
   * 插件的块格式把标签写在 callout 末尾（`> #种子数据/读书 #摘录`），导出到快照时
   * 这一行**也留在 content 里**——实测 333 块里有 228 块如此（68%）。
   * 折叠态三行截断看不到，一展开就变成「正文里一行 #标签 + 下面一排胶囊」的重复。
   * 搜索命中强制展开之后，这个重复变得刺眼，所以在这里统一剥掉。
   *
   * 判据收紧到「整行只由 #词 组成」：
   *   · 不是标题（`# 标题` 的 # 后面跟空格，不匹配）
   *   · 不是正文里带井号的句子（只要行内还有别的字就不匹配）
   */
  function stripTrailingTagLine(text) {
    const t = String(text || '')
    const m = t.match(/(?:\r?\n)+\s*((?:#[^\s#]+\s*)+)$/)
    if (!m) return t
    const rest = t.slice(0, t.length - m[0].length)
    return rest.trim() ? rest : t      // 整块就只有标签 → 别剥成空
  }

  function splitTitleBodyRaw(b) {
    const raw = String(b.content || '')
    const t = String(b.title || '').trim()
    if (t) return { title: t, body: raw, split: false }
    const nl = raw.indexOf('\n')
    if (nl <= 0) return { title: '', body: raw, split: false }   // 单行：整段就是正文
    const first = raw.slice(0, nl).trim()
    const rest = raw.slice(nl + 1).replace(/^\s*\n+/, '')
    if (!rest.trim()) return { title: '', body: raw, split: false }
    if (first.length > 40) return { title: '', body: raw, split: false }        // 太长了，是正文不是标题
    if (/[。！？；，、.!?,;:：]$/.test(first)) return { title: '', body: raw, split: false }  // 以标点收尾 = 一句话
    return { title: first, body: rest, split: true }
  }

  /** 对外只暴露这一层：标题/正文拆完，顺手把末尾那行「#标签」剥掉（胶囊已经展示过） */
  function splitTitleBody(b) {
    const r = splitTitleBodyRaw(b)
    return { title: r.title, body: stripTrailingTagLine(r.body), split: r.split }
  }

  /** 字数口径：与列表卡片一致（正文去掉空白后的字符数），保证两处数字对得上 */
  const wordCountOf = (b) => String(b.content || '').replace(/\s/g, '').length

  /**
   * 展开按钮文案（v23）：从「展开全文」改成「展开 1,234 字」。
   *
   * 用**总字数**而不是「剩余字数」：剩余量要等排版后逐字测量（Range 二分），
   * 2000 块下每批 24 张卡就要多几百次 rect 测量，等于把 v22 刚压下去的
   * 首屏成本又加回来。总字数零测量、口径与页脚完全一致，且同样能回答
   * 「这张值不值得展开」——长文一眼看得出来。
   */
  const expLabel = (n) => (n > 0 ? `展开 ${n.toLocaleString('en-US')} 字` : '展开全文')

  /**
   * 知识卡片：主题 / 标题 / 正文 / 标签 四段分区，底部给时间与字数。
   * 复用 .card 基类（圆角 / 投影 / 展开逻辑 / 事件绑定全靠它），
   * 正文仍用 .c（三行截断 + 展开全文），所以 bindCardExpand 不用改。
   */
  /**
   * 主题名 → 稳定色相。
   *
   * ⚠ v2.6 起这张 12 色相表**已下架**。它只在「主题本身就是彩色」的年代成立：
   * 322 是玫红、344 是紫红，撞上冰透的冷蓝玻璃 / 日报的中性灰纸就是异物。
   * 现在所有彩色都走「--accent-h（主题家族基色）+ 稳定小偏移」：
   * 卡片 ±14°（cardSpread），频道 ±42°（channelSpread）。
   */
  function hashName(s) {
    const t = String(s || '').trim()
    if (!t) return 0
    let h = 0
    for (let i = 0; i < t.length; i++) h = (h * 131 + t.charCodeAt(i)) >>> 0
    return h
  }

  /**
   * 卡片壳的色相偏移（v2.5）。
   * 以前卡片直接吃 themeHue()——12 个哈希色相里 322 是玫红、344 是紫红，
   * 落到冰透/日报这种冷灰主题上就是「玻璃里一颗玫红圆点」「报纸上一道紫红封条」。
   * 现在只输出 ±14° 的小偏移，真正的基色由 CSS 的 --accent-h 给（跟着主题/自定义强调色走），
   * 卡片之间还留一点色差可以扫视，但整屏都在同一个色家族里。
   */
  const CARD_SPREAD = [-14, -7, 0, 7, 14]
  function cardSpread(name) {
    return CARD_SPREAD[hashName(name) % CARD_SPREAD.length]
  }

  /**
   * 频道色相偏移（v2.6）。
   * 频道比卡片更需要「彼此分得开」（左侧色条是主要识别手段），
   * 所以在同一个主题家族里给足 ±42°：冰透落在青→蓝紫，泛黄落在赭→橄榄，
   * 仍然不会跑出该主题的色温；具体饱和度/明度由 CSS 的 --chh-s / --chh-l 按主题给。
   */
  const CH_SPREAD = [-42, -28, -14, 0, 14, 28, 42]
  function channelSpread(name) {
    return CH_SPREAD[hashName(name) % CH_SPREAD.length]
  }

  const DOC_ICO = '<svg class="kc-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.6h4.9L13 5.7v8.7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.6a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M8.7 1.8v4h4.1" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>'

  function knowledgeCardHtml(b, o) {
    const hl = o.hl || ''
    const tb = splitTitleBody(b)
    const ms = views.blockCreatedAt(b)

    // 头部：主题（带色点，颜色由主题名决定） · 日期 · 动作
    // 没有主题就不出胶囊——「未分类」是噪音，不是信息。
    const theme = b.theme ? cardThemeChip(b.theme, hl, 'kc-theme') : ''
    const time = `<span class="kc-time" title="${esc(views.fmtDate(ms))}">${esc(views.fmtDate(ms))}</span>`
    const lv = store.likeLevel(b.id)
    const acts = `<div class="c-acts">
        <button class="act-btn act-like lk-${lv}" data-act="like" title="${esc(likeTip(lv))}">${likeIcon(lv)}</button>
        <button class="act-btn" data-act="copy" title="复制正文">${ic('copy')}</button>
        <button class="act-btn" data-act="jump" title="跳转到文档">${ic('arrow-up-right')}</button>
        <button class="act-btn" data-act="more" title="更多">${ic('more')}</button>
      </div>`

    // 没有标题就不渲染标题行——「（无标题）」占一行位置却零信息，是旧版最大的廉价感来源
    const titleHtml = tb.title ? `<h4 class="kc-title">${hlText(esc(tb.title), hl)}</h4>` : ''

    const tags = (b.tags || []).slice(0, 4)
    const moreN = (b.tags || []).length - tags.length
    // 没有标签就整行不出现。
    // 旧版渲染 `<div class="kc-tags empty">无标签</div>`，`empty` 撞上全局空态样式
    // `.empty{padding:56px 20px}`，一条 16px 的文字被撑成 131px 的大白块——用户截图里的空白就是它。
    const tagsHtml = tags.length
      ? `<div class="kc-tags">${tags.map((t) => cardTagPill(t, hl)).join('')}${moreN > 0 ? `<span class="kc-tmore">+${moreN}</span>` : ''}</div>`
      : ''

    const st = (b.meta && b.meta.cardStatus) ? `<span class="badge">${STATUS[b.meta.cardStatus] || b.meta.cardStatus}</span>` : ''
    const cpN = store.copyCount(b.id)
    const cpHtml = cpN ? `<span class="cp" title="已在 App 内复制 ${cpN} 次">${ic('copy')} ${cpN}</span>` : ''
    // 引用数：你在「回复」里用过它几次（自动识别出来的，不是手动打标）
    const citeN = store.citeCount(b.id)
    const citeHtml = citeN ? `<span class="kc-cite" title="你在回复里用过它 ${citeN} 次">${ic('undo')} ${citeN}</span>` : ''
    const wc = wordCountOf(b)
    const src = o.hideSrc ? '' : `<span class="kc-file" data-src="${esc(b.filePath)}" title="${esc(b.filePath)}">${DOC_ICO}<span>${hlText(esc(b.fileName || b.filePath), hl)}</span></span>`

    const open = S.expandedCards.has(b.id) || !!o.forceOpen
    return `<div class="card kcard${open ? ' open' : ''}${b.theme ? '' : ' kcard-plain'}" data-block="${esc(b.id)}" style="--sp:${cardSpread(b.theme)}">
      <div class="kc-head">${theme}${time}${acts}</div>
      ${titleHtml}
      <div class="kc-wrap"><div class="c kc-body">${hlText(esc(tb.body || tb.title || ''), hl)}</div></div>
      <button class="c-exp" data-cexp="${esc(b.id)}" hidden>${open ? '收起' : expLabel(wc)}</button>
      ${tagsHtml}
      <div class="kc-foot">
        ${src}${st}${cpHtml}${citeHtml}
        <span class="kc-wc">${wc} 字</span>
        <i class="kc-sep">·</i>
        <span class="kc-rel">${esc(views.relativeTime(ms))}</span>
      </div>
    </div>`
  }


  /**
   * 图鉴资料卡（v29 首版 · v31 信纸重排）
   * 三套的分工：list 求**密度** / card 求**分区** / mag 求**档案感**。
   *
   * v31 版式（用户 2026-11-04：「加信纸的感觉，信息展示合理清晰主次合理」）：
   *   ① 深色封条（.mc-head）：标题 + 动作。栏头不许空 —— 没标题就用主题顶上。
   *   ② 信纸正文区（.kc-wrap）：**紧贴封条下方**，这是全卡最重的内容。
   *      稿纸横格线（背景渐变，格距 = 正文行高，字落在格子里）+ 左侧装订竖线。
   *   ③ 标签行（.mc-tags）：真的把标签 chip 摆出来（v29 只给数字，信息缺失）。
   *   ④ 元信息行（.mc-meta）：主题 · 第 N 行 · 字数 · 喜欢，一条走完。
   *   ⑤ 页脚（.mc-foot）：源文件 + 日期戳（相对时间做成印章样式）。
   *
   * v29 的三格字段表 + 「正文」小节标题被拆掉了 —— 它们把卡片切成四段，
   * 每一段都在跟正文抢注意力，结果主次全平。v31 只留一道分隔（页脚上沿）。
   * 结构上仍是 .card 基类 + .c 截断，所以展开、喜欢、复制、跳转全都不用改。
   */
  function magazineCardHtml(b, o) {
    const hl = o.hl || ''
    const tb = splitTitleBody(b)
    const ms = views.blockCreatedAt(b)
    const open = S.expandedCards.has(b.id) || !!o.forceOpen
    const wc = wordCountOf(b)
    const lv = store.likeLevel(b.id)
    const acts = `<div class="c-acts">
        <button class="act-btn act-like lk-${lv}" data-act="like" title="${esc(likeTip(lv))}">${likeIcon(lv)}</button>
        <button class="act-btn" data-act="copy" title="复制正文">${ic('copy')}</button>
        <button class="act-btn" data-act="jump" title="跳转到文档">${ic('arrow-up-right')}</button>
        <button class="act-btn" data-act="more" title="更多">${ic('more')}</button>
      </div>`
    const raw = stripTrailingTagLine(tb.body || tb.title || '')
    const bodyHtml = hlText(esc(raw), hl)
    // 栏头标题：没有标题就用主题顶上去（样例镜像里 90% 的块没有独立标题）
    const band = tb.title
      ? hlText(esc(tb.title), hl)
      : (b.theme ? hlText(esc(b.theme), hl) : '未命名')
    /* 标签：真 chip，最多 3 个，超出记「+N」（v29 只给数量，用户看不到是哪些标签） */
    const allTags = b.tags || []
    const tagsHtml = allTags.length
      ? `<div class="mc-tags">${allTags.slice(0, 3).map((t) => cardTagPill(t, hl)).join('')}${allTags.length > 3 ? `<span class="mc-tmore">+${allTags.length - 3}</span>` : ''}</div>`
      : ''
    /* 元信息行：主题 · 行号 · 字数 · 喜欢，一条走完，不再拆三格 */
    const metaBits = []
    if (tb.title && b.theme) metaBits.push(cardThemeChip(b.theme, hl, 'mc-kicker'))
    metaBits.push(`<span class="mc-issue">${b.lineNumber ? `第 ${esc(String(b.lineNumber))} 行` : '行号未知'}</span>`)
    metaBits.push(`<span class="mc-stat">${wc} 字</span>`)
    if (lv) metaBits.push(`<span class="mc-stat mc-like">${ic('star', 'i-on').repeat(lv)}</span>`)
    const st = (b.meta && b.meta.cardStatus) ? `<span class="badge">${STATUS[b.meta.cardStatus] || b.meta.cardStatus}</span>` : ''
    const src = o.hideSrc ? '' : `<span class="mc-src" data-src="${esc(b.filePath)}" title="${esc(b.filePath)}">${DOC_ICO}<span>${esc(b.fileName || b.filePath)}</span></span>`
    return `<div class="card mcard${open ? ' open' : ''}" data-block="${esc(b.id)}" style="--sp:${cardSpread(b.theme)}">
      <div class="mc-head"><span class="mc-band-t" title="${esc(String(b.title || b.theme || '未命名'))}">${band}</span>${acts}</div>
      <div class="kc-wrap"><div class="c mc-body">${bodyHtml}</div></div>
      ${tagsHtml}
      <div class="mc-meta">${metaBits.join('<i class="mc-dot">·</i>')}</div>
      <button class="c-exp" data-cexp="${esc(b.id)}" hidden>${open ? '收起' : expLabel(wc)}</button>
      <div class="mc-foot">${st}${src}<span class="mc-num">${esc(views.relativeTime(ms))}</span></div>
    </div>`
  }

  function cardHtml(b, opts) {
    const o = opts || {}
    if (CARD_STYLE === 'mag' && !o.plain) return magazineCardHtml(b, o)
    if (CARD_STYLE === 'card' && !o.plain) return knowledgeCardHtml(b, o)
    const hl = o.hl || ''
    const tags = (b.tags || []).slice(0, 4).map((t) => cardTagPill(t, hl)).join('')
    const st = (b.meta && b.meta.cardStatus) ? `<span class="badge">${STATUS[b.meta.cardStatus] || b.meta.cardStatus}</span>` : ''
    const t = b.title ? `<div class="t">${hlText(esc(b.title), hl)}</div>` : ''
    const theme = b.theme ? cardThemeChip(b.theme, hl, 'c-theme') : ''
    const lv = store.likeLevel(b.id)
    const acts = `<div class="c-acts">
        <button class="act-btn act-like lk-${lv}" data-act="like" title="${esc(likeTip(lv))}">${likeIcon(lv)}</button>
        <button class="act-btn" data-act="copy" title="复制正文">${ic('copy')}</button>
        <button class="act-btn" data-act="jump" title="跳转到文档">${ic('arrow-up-right')}</button>
        <button class="act-btn" data-act="more" title="更多">${ic('more')}</button>
      </div>`
    const wc = (b.content || '').replace(/\s/g, '').length
    const wcHtml = wc ? `<span class="wc">${wc} 字</span>` : ''
    // 复制次数角标（纯本机统计，不写镜像）
    const cpN = store.copyCount(b.id)
    const cpHtml = cpN ? `<span class="cp" title="已在 App 内复制 ${cpN} 次">${ic('copy')} ${cpN}</span>` : ''
    const citeN = store.citeCount(b.id)
    const citeHtml = citeN ? `<span class="cp kc-cite" title="你在回复里用过它 ${citeN} 次">${ic('undo')} ${citeN}</span>` : ''
    const src = o.hideSrc ? '' : `<div class="src" data-src="${esc(b.filePath)}" title="${esc(b.filePath)}">${DOC_ICO}<span>${hlText(esc(b.fileName || b.filePath), hl)}</span></div>`
    const open = S.expandedCards.has(b.id) || !!o.forceOpen
    return `<div class="card${open ? ' open' : ''}" data-block="${esc(b.id)}">
      <div class="c-top">${theme}${acts}</div>
      ${t}<div class="c">${hlText(esc(stripTrailingTagLine(b.content || '')), hl)}</div>
      <div class="row">${tags}${st}${citeHtml}${wcHtml}${cpHtml}<span class="time">${esc(views.relativeTime(views.blockCreatedAt(b)))}</span></div>
      <button class="c-exp" data-cexp="${esc(b.id)}" hidden>${open ? '收起' : expLabel(wc)}</button>
      ${src}
    </div>`
  }

  const STATUS = { inbox: '待消化', digested: '已消化', evergreen: '常青', archived: '归档' }

  /* ------------------------------------------------ 列表窗口化渲染 */

  /**
   * 长列表只渲染视口附近的两三屏，滚到底部哨兵时增量补齐。
   *
   * 为什么需要：全量渲染是 O(总块数) —— 实测 1998 块时「切卡片样式」要 3.8 秒、
   * 切回时间流 5.3 秒，主线程被独占，期间点哪都没反应。窗口化后成本与库大小脱钩。
   *
   * 为什么用 scroll + rAF 而不是 IntersectionObserver：
   *   ① jsdom 没有 IO，回归脚本就跑不到这条路径；
   *   ② scroll 监听在真机上同样便宜（每帧一次 getBoundingClientRect）。
   *
   * 已渲染的 DOM 不销毁 → 「展开全文」状态、滚动位置都天然保留。
   * 短列表（≤ 首批）一次渲染完，与从前行为完全一致。
   */
  // 首批 14 张（v39 性能）：手机视口约 3~4 张卡，加 800px 哨兵预取足够覆盖首屏 + 下一屏。
  // 旧值 24 会让首屏一次布局 24 张带渐变/描边/网点的复杂卡片，
  // 其中「逐卡读 scrollHeight 判截断」实测占首次导入 43% 的 JS 时间。
  // 少挂一半 = 少一半强制布局；后面的 HTML 仍由 prefetchAhead 在空闲帧预拼，
  // 滚动到时直接 innerHTML，功能与可见数量都不变。
  const WIN = { batch: 14, margin: 800 }
  const win = { host: null, units: [], shown: 0, sentinel: null, raf: 0, onScroll: null, pf: 0 }

  /**
   * 空闲预取：把「还没挂载」的单元提前拼成 HTML。
   *
   * 为什么需要：惰性单元让首屏变快了（只拼真正要挂的 24 张），
   * 但代价是「生成」被挪到了滚动路径上 —— 快速下滑时每一批都要现场拼卡片，
   * 反而在滚动最需要流畅的时候占主线程。
   * 这里用 requestIdleCallback 把后面几屏的 HTML 摊到空闲帧里分批生成，
   * 滑到那里时通常已经是字符串，直接 innerHTML 即可。
   *
   * 退化策略：没有 requestIdleCallback 的浏览器（老 Safari / jsdom）走 setTimeout，
   * 行为一致，只是不那么「让路」。
   */
  const idle = (cb) => (typeof requestIdleCallback === 'function'
    ? requestIdleCallback(cb, { timeout: 400 })
    : setTimeout(cb, 60))
  const WIN_PREFETCH = 60   // 预取几屏的量（每屏约 4~6 张卡）

  function prefetchAhead() {
    const units = win.units
    if (!units || !units.length || win.pf) return
    const from = win.shown
    const end = Math.min(units.length, from + WIN_PREFETCH)
    if (from >= end) return
    win.pf = 1
    let i = from
    const step = () => {
      if (win.units !== units) { win.pf = 0; return }   // 已被 teardown / 换了列表，别再往旧数组里写
      const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now())
      let n = 0
      while (i < end) {
        if (typeof units[i] !== 'string') { units[i] = unitHtml(units[i]); n++ }
        i++
        if (n >= 8) break                      // 每次空闲只做 8 张，别把一帧吃光
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now())
        if (now - t0 > 6) break
      }
      if (i < end) idle(step)
      else win.pf = 0
    }
    idle(step)
  }

  function teardownWin() {
    if (win.onScroll) {
      window.removeEventListener('scroll', win.onScroll)
      window.removeEventListener('resize', win.onScroll)
      win.onScroll = null
    }
    if (win.raf) { cancelAnimationFrame(win.raf); win.raf = 0 }
    if (win.sentinel && win.sentinel.parentNode) win.sentinel.parentNode.removeChild(win.sentinel)
    win.sentinel = null
    win.host = null
    win.units = []
    win.shown = 0
    win.pf = 0
  }

  /** 把 HTML 单元数组挂到 host；返回本批实际渲染出的单元数 */
  function mountUnits(host, units) {
    if (!host) return 0
    teardownWin()
    win.host = host
    win.units = units || []
    win.shown = 0
    // 首次挂载（含下面 fillIfNeeded 的立刻补批）共用一份同步测量预算：
    // 只量 4 张，其余排进空闲帧。放在这里而不是 fillIfNeeded，
    // 因为首批是在调用 fillIfNeeded 之前就 appendUnits 挂上去的。
    overflowInitialFill = true
    overflowSyncLeft = 4
    overflowQueue = []
    appendUnits(win.units.slice(0, WIN.batch))
    if (win.shown < win.units.length) {
      const s = document.createElement('div')
      s.className = 'wl-sentinel'
      s.setAttribute('aria-hidden', 'true')
      host.appendChild(s)
      win.sentinel = s
      win.onScroll = () => {
        if (win.raf) return
        win.raf = requestAnimationFrame(() => { win.raf = 0; fillIfNeeded() })
      }
      window.addEventListener('scroll', win.onScroll, { passive: true })
      window.addEventListener('resize', win.onScroll, { passive: true })
      // 立刻补一次：首批不足一屏时（或测试环境量不到高度时）当场填满，
      // 不然用户会看到「滚一下才出现内容」的闪烁。
      fillIfNeeded()
    }
    return win.shown
  }

  function appendUnits(list) {
    if (!list.length || !win.host) return
    const wrap = document.createElement('div')
    // 惰性单元在这里才变成 HTML：只有真要进 DOM 的卡片才会被拼出来
    const html = new Array(list.length)
    for (let i = 0; i < list.length; i++) html[i] = unitHtml(list[i])
    wrap.innerHTML = html.join('')
    const cards = Array.prototype.slice.call(wrap.querySelectorAll('.card[data-block]'))
    const frag = document.createDocumentFragment()
    while (wrap.firstChild) frag.appendChild(wrap.firstChild)
    // 哨兵必须始终排在最后，否则补批会插到它前面、永远滚不到
    if (win.sentinel && win.sentinel.parentNode === win.host) win.host.insertBefore(frag, win.sentinel)
    else win.host.appendChild(frag)
    win.shown += list.length
    // 展开按钮的显隐要等元素进 DOM 才能测（scrollHeight）；
    // 首次填充只同步量 4 张，其余排进空闲帧 —— 见 markOverflowCards。
    markOverflowCards(cards, overflowInitialFill)
    // 滚动到这批之后：趁空闲把后面几屏的 HTML 先拼好，滑过去时不现拼
    prefetchAhead()
  }

  /**
   * 「展开全文」按钮只在正文真的被截断时才显示。
   * 抽出来是因为文件流就地展开也要用同一套判定——
   * 两处各写一遍，迟早一处松一处紧（短卡片尾部多块灰影）。
   */
  /** 单张卡的截断判定：读 scrollHeight 会强制同步布局，调用越少越好 */
  function probeOverflow(c) {
    const body = c.querySelector('.c')
    const btn = c.querySelector('[data-cexp]')
    if (!body || !btn) return null
    const opened = c.classList.contains('open')
    // 正文最多显示 5 行（移动端每行约 25 字，≈120 字），60 字以内一定不会截断。
    // 这类短卡直接跳过，连 scrollHeight 都不读 —— 读它就会触发同步布局。
    if (!opened && (body.textContent || '').length < 60) return null
    const ovf = opened || body.scrollHeight > body.clientHeight + 2
    return ovf ? { btn, wrap: c.querySelector('.kc-wrap') } : null
  }

  function applyOverflowHits(hits) {
    // 读写分两趟：旧写法「读一张 → 立刻改一张」会让下一张的 scrollHeight
    // 重新触发同步布局；这里量完再统一写，浏览器只需布局一次。
    for (const h of hits) {
      h.btn.hidden = false
      // 知识卡片：真的被截断时才铺底部渐隐，否则短卡片尾部会多一块灰影
      if (h.wrap) h.wrap.classList.add('ovf')
    }
  }

  // v39 性能：首屏只同步量前 4 张（就是视口里看得见的那几张），
  // 其余排进空闲帧分批量。实测逐卡 scrollHeight 占首次导入 42% 的 JS 时间，
  // 而视口外的卡此刻根本没被看见，晚几百毫秒补上「展开全文」按钮完全无感。
  // jsdom 没有 requestIdleCallback → 仍走原同步路径，回归断言的行为不变。
  let overflowQueue = []
  let overflowScheduled = false
  let overflowSyncLeft = 4        // 首次填充总共只同步量 4 张（不是每批 4 张）
  let overflowInitialFill = false // 由 fillIfNeeded 设定，appendUnits 读取

  function scheduleOverflowIdle() {
    if (overflowScheduled) return
    overflowScheduled = true
    idle(() => {
      overflowScheduled = false
      // 换页 / 重渲染后旧卡已卸载，直接丢弃
      overflowQueue = overflowQueue.filter((c) => c.isConnected)
      const batch = overflowQueue.splice(0, 6)
      const hits = []
      for (const c of batch) {
        const h = probeOverflow(c)
        if (h) hits.push(h)
      }
      applyOverflowHits(hits)
      if (overflowQueue.length) scheduleOverflowIdle()
    })
  }

  function markOverflowCards(cards, deferRest) {
    const hits = []
    const canDefer = deferRest && typeof requestIdleCallback === 'function'
    for (let i = 0; i < cards.length; i++) {
      // 首次填充可能一次补好几批（哨兵还在一屏内），预算按「整次填充」算，
      // 否则每批都同步量前 4 张，等于没省。
      if (canDefer && overflowSyncLeft <= 0) { overflowQueue.push(cards[i]); continue }
      if (canDefer) overflowSyncLeft--
      const h = probeOverflow(cards[i])
      if (h) hits.push(h)
    }
    applyOverflowHits(hits)
    if (canDefer && overflowQueue.length) scheduleOverflowIdle()
  }

  /** 对任意新插入的片段补一次按钮显隐 */
  function markOverflowIn(root) {
    if (!root) return
    const cards = root.classList && root.classList.contains('card')
      ? [root]
      : Array.prototype.slice.call(root.querySelectorAll('.card[data-block]'))
    markOverflowCards(cards)
  }

  function fillIfNeeded() {
    // 循环补到「哨兵已在一屏开外」为止：首批不足一屏、或测试环境量不到高度时，
    // 一次调用就把视口填满（jsdom 里 getBoundingClientRect 恒为 0，等价于全量渲染，
    // 这样回归脚本跑的还是同一条代码路径）。
    let guard = 0
    while (win.sentinel && win.host && guard++ < 500) {
      const r = win.sentinel.getBoundingClientRect()
      const vh = window.innerHeight || 0
      if (r.top >= vh + WIN.margin) break
      appendUnits(win.units.slice(win.shown, win.shown + WIN.batch))
      if (win.shown >= win.units.length) { teardownWin(); break }
    }
    // 首屏挂载结束；之后用户主动滚动补的批次要同步量（他正看着，按钮不能晚到）
    overflowInitialFill = false
  }

  /**
   * 窗口化单元：字符串 = 直接可挂的 HTML（分组头）；
   * `{ b, opts }` = 还没生成的卡片（惰性）。
   *
   * 2026-10-25 性能：以前 flattenGroups 会对**每一块**调 cardHtml 拼字符串，
   * 但窗口化只挂前 24 个 —— 2000 块时 1976 张卡片的 HTML 白拼了。
   * 那一步是纯 CPU + 大量临时字符串，真机上就是「切视图卡半秒」。
   * 现在只在 appendUnits 真正挂载时生成，成本与「已挂载数量」挂钩，与库大小脱钩。
   */
  const unitHtml = (u) => (typeof u === 'string' ? u : cardHtml(u.b, u.opts))

  /** 把日分组 + 卡片摊平成单元序列（窗口化的输入） */
  function flattenGroups(groups) {
    const units = []
    for (const g of groups) {
      units.push(`<div class="dayhead"><span class="d">${esc(views.prettyDay(g.day))}</span><span class="n">${g.count} 块</span></div>`)
      for (const b of g.blocks) units.push({ b })
    }
    return units
  }

  /**
   * 卡片事件委托：整个会话只在 main() 上绑一次。
   * 从前是每张卡 4 个 onclick（333 张 = 1332 个闭包，窗口化后每补一批就要重绑一遍）；
   * 委托之后补批只是加 DOM，事件一个都不多绑。
   */
  let cardDelegationBound = false
  function bindCards() {
    if (cardDelegationBound) return
    cardDelegationBound = true
    main().addEventListener('click', (e) => {
      // 顺序即优先级：芯片筛选 > 动作按钮 > 展开 > 源文件 > 卡片本体
      const chipTheme = e.target.closest('[data-cardtheme]')
      if (chipTheme) {
        e.stopPropagation()
        const theme = chipTheme.getAttribute('data-cardtheme')
        S.themeFilter = theme
        rebuildOrder()
        go('#/timeline')
        window.scrollTo(0, 0)
        toast('只看主题「' + theme + '」')
        return
      }
      const chipTag = e.target.closest('[data-cardtag]')
      if (chipTag) {
        e.stopPropagation()
        const tag = chipTag.getAttribute('data-cardtag')
        setTagOnly(tag)
        rebuildOrder()
        go('#/timeline')
        window.scrollTo(0, 0)
        toast('只看 #' + tag)
        return
      }
      const act = e.target.closest('[data-act]')
      if (act) { cardAct(act, e); return }
      const cexp = e.target.closest('[data-cexp]')
      if (cexp) { cardExpand(cexp, e); return }
      const src = e.target.closest('[data-src]')
      if (src) { e.stopPropagation(); go('#/doc/' + encodeURIComponent(src.getAttribute('data-src'))); return }
      const card = e.target.closest('.card[data-block]')
      if (card) {
        e.stopPropagation() // 阻断冒泡到外层分组头，避免既跳块详情又触发分组收起
        go('#/block/' + encodeURIComponent(card.getAttribute('data-block')))
      }
    })
  }

  /** 卡片右上角的动作按钮：复制 / 跳转到文档 / 更多 / 标记已读 / 喜欢 */
  function cardAct(btn, e) {
    e.stopPropagation()
    const card = btn.closest('[data-block]')
    const id = card ? card.getAttribute('data-block') : null
    const b = id ? blockById(id) : null
    const a = btn.getAttribute('data-act')
    if (a === 'copy' && b) copyText(b.content || '', b.id)
    else if (a === 'jump' && b) {
      if (Array.isArray(S.snap.docs) && S.snap.docs.length) openDoc(b)
      else jump.open(jump.openUrl(S.snap.vaultName, b.filePath), toast)
    } else if (a === 'more' && b) openCardMenu(b)
    else if (a === 'read' && id) { store.toggleRead(id); render() }
    else if (a === 'like' && id) {
      const lv = store.cycleLike(id, likeMetaOf(b))
      if (S.tab === 'like') {
        render()   // 喜欢视图里点爱心要即时反映到列表
      } else {
        // 其它视图：就地更新按钮外观，避免整页重渲染把用户正在看的列表弹回去
        btn.className = 'act-btn act-like lk-' + lv
        btn.innerHTML = likeIcon(lv)
        btn.title = likeTip(lv)
      }
      toast(lv === 2 ? '已特别喜欢' : lv === 1 ? '已喜欢' : '已取消喜欢')
    }
  }

  /**
   * 卡片「展开全文 / 收起」：
   *   - 默认 CSS 三行截断；按钮默认隐藏，只有正文真的被截断时才显示
   *     （scrollHeight > clientHeight 实测，宁缺毋滥）
   *   - 展开态记在 S.expandedCards（内存），重渲染后保持
   */
  function cardExpand(btn, e) {
    e.stopPropagation()
    const card = btn.closest('.card')
    if (!card) return
    const id = card.getAttribute('data-block')
    const open = card.classList.toggle('open')
    if (open) S.expandedCards.add(id); else S.expandedCards.delete(id)
    const b = id ? blockById(id) : null
    btn.textContent = open ? '收起' : expLabel(b ? wordCountOf(b) : 0)
  }

  /** 「更多」底部动作面板 */
  function openCardMenu(b) {
    const hasDocs = Array.isArray(S.snap.docs) && S.snap.docs.length > 0
    const read = store.isRead(b.id)
    const lv = store.likeLevel(b.id)
    const rows = []
    rows.push(`<button class="menu-item" data-m="view">看全文并定位</button>`)
    if (hasDocs) rows.push(`<button class="menu-item" data-m="obs">在 Obsidian 打开原文</button>`)
    rows.push(`<button class="menu-item" data-m="copy">复制正文</button>`)
    // 写作区：编号只记账不进正文；支持同卡多次引用写入
    const inDraft = store.draftHas(b.id)
    rows.push(`<button class="menu-item" data-m="draft">${ic('draft')} ${inDraft ? '写入草稿 · 再引一次' : '写入草稿 · 不带编号'}</button>`)
    rows.push(`<button class="menu-item" data-m="draftref">${ic('draft')} 引用到草稿 · 只存块号（省存储）</button>`)
    rows.push(`<button class="menu-item" data-m="draftpeek">${ic('note')} 随身草稿 · 留在本页预览快编</button>`)
    // 引用到闪念（v24）：复制只留一个剪贴板，这里把正文 + 来源一起带进本机可写层
    rows.push(`<button class="menu-item" data-m="note">${ic('note')} 引用到闪念 · 带着来源写</button>`)
    rows.push(`<button class="menu-item" data-m="like">${ic('like', lv ? 'i-on' : '')} ${lv === 1 ? '喜欢 · 点此取消' : lv === 2 ? '已特别喜欢' : '喜欢'}</button>`)
    rows.push(`<button class="menu-item" data-m="love">${ic('like', lv === 2 ? 'i-on' : '')} ${lv === 2 ? '特别喜欢 · 点此取消' : '特别喜欢'}</button>`)
    rows.push(`<button class="menu-item" data-m="read">${read ? '取消已读' : '标记已读'}</button>`)
    // 归档（v23）：镜像只读，删不掉块；但「不想再看到」是真实需求 → 本机软删除
    const arch = store.isArchived(b.id)
    rows.push(`<button class="menu-item" data-m="arch">${arch ? ic('upload') + ' 取消归档（放回列表）' : ic('package') + ' 归档 · 从列表里藏起来'}</button>`)
    openDrawer('更多操作', rows.join(''))
    $('drawer-body').querySelectorAll('[data-m]').forEach((m) => {
      m.onclick = () => {
        closeDrawer()
        const k = m.getAttribute('data-m')
        if (k === 'view') openDoc(b)
        else if (k === 'obs') jump.open(jump.openUrl(S.snap.vaultName, b.filePath), toast)
        else if (k === 'copy') copyText(b.content || '', b.id)
        else if (k === 'draft') addToDraft(b)
        else if (k === 'draftref') addToDraftRef(b)
        else if (k === 'draftpeek') openDraftPeek()
        else if (k === 'note') quoteBlockToNote(b)
        else if (k === 'arch') {
          if (arch) {
            store.unarchive(b.id)
            notify('已放回列表', { level: 'ok' })
          } else {
            store.setArchive(b.id, likeMetaOf(b))
            notify('已藏进「归档箱」。想看的时候点上面那条「已归档」就行，块本身还在 Obsidian 里', {
              level: 'ok', act: 'archive', actLabel: '去看来',
            })
          }
          render()
        }
        else if (k === 'like') {
          const cur = store.likeLevel(b.id)
          store.setLike(b.id, cur === 1 ? 0 : 1, likeMetaOf(b))
          toast(store.likeLevel(b.id) ? '已喜欢' : '已取消喜欢')
          render()
        } else if (k === 'love') {
          const cur = store.likeLevel(b.id)
          store.setLike(b.id, cur === 2 ? 0 : 2, likeMetaOf(b))
          toast(store.likeLevel(b.id) === 2 ? '已特别喜欢' : '已取消喜欢')
          render()
        }
        else if (k === 'read') { store.toggleRead(b.id); render() }
      }
    })
  }

  /* ---------------------------------------------------------- 时间流 */

  function renderTimeline() {
    const units = flattenGroups(views.buildTimeline(filteredBlocks()))
    if (!units.length) { main().innerHTML = emptyBlock(); return }
    main().innerHTML = ''
    mountUnits(main(), units)
    bindCards()
  }

  function emptyBlock() {
    return `<div class="empty"><div class="big">${ic('spark')}</div><div class="t1">没有高亮块</div><div class="t2">${(S.tagFilter || S.themeFilter) ? '当前筛选下没有块，清掉筛选或换个条件试试。' : '这份快照里还没有块。'}</div></div>`
  }

  /* ---------------------------------------------------------- 喜欢视图 */

  function emptyLike() {
    return `<div class="empty"><div class="big e-like">${ic('like')}</div><div class="t1">还没有喜欢的块</div>
      <div class="t2">在卡片右上角点一次爱心 = 喜欢，再点一次 = 特别喜欢（金色），第三次取消。<br>喜欢的块会按时间排在这里。</div></div>`
  }

  /**
   * 已喜欢、但当前快照里找不到的块（在插件里被删了 / 换了新 id）。
   * v5 §1.2-3：靠摘要兜底，用户仍看得到「我喜欢过什么」，不至于凭空消失。
   */
  function orphanSection(items) {
    if (!items.length) return ''
    const rows = items.map((o) => {
      const m = o.meta || {}
      return `<div class="orphan-row">
        <span class="or-ic${o.level === 2 ? ' love' : ''}">${ic('like', o.level === 2 ? 'i-on' : '')}</span>
        <span class="or-main"><b>${esc(m.t || '（无摘要）')}</b><small>${esc(m.f || '未知文件')}${m.at ? ' · ' + esc(views.fmtDate(m.at)) : ''}</small></span>
        <button class="or-x" data-oid="${esc(o.id)}" title="从清单里移除">${ic('close')}</button>
      </div>`
    }).join('')
    return `<div class="dayhead"><span class="d">已不在本次快照里</span><span class="n">${items.length} 项</span></div>
      <div class="orphan-box">${rows}
        <div class="or-note">这些块在插件里已被删除或拿到新 id。清单里留着，是为了让你还看得到「喜欢过什么」；块正文已经找不回来了。</div>
      </div>`
  }

  function renderLikes() {
    const liked = store.allLiked()                    // Map id → 1|2
    const pool = filteredBlocks().filter((b) => (liked.get(b.id) || 0) >= 1)
    const loveN = pool.filter((b) => liked.get(b.id) === 2).length
    const list = S.likeMode === 'love' ? pool.filter((b) => liked.get(b.id) === 2) : pool

    const liveIds = (S.snap && Array.isArray(S.snap.blocks) ? S.snap.blocks : []).map((b) => b.id)
    const orphansAll = store.orphanLiked(liveIds)
    const orphans = S.likeMode === 'love' ? orphansAll.filter((o) => o.level === 2) : orphansAll

    const chips = `<div class="sortbar">
      <button data-lmode="all" class="${S.likeMode === 'love' ? '' : 'on'}">全部喜欢 ${pool.length}</button>
      <button data-lmode="love" class="${S.likeMode === 'love' ? 'on' : ''}">特别喜欢 ${loveN}</button>
      ${orphansAll.length ? `<button class="ghost" id="lk-export">导出清单${orphansAll.length ? '' : ''}</button>` : ''}
    </div>`

    const units = flattenGroups(views.buildTimeline(list))

    main().innerHTML = chips
    if (units.length) mountUnits(main(), units)
    // 失效项固定在卡片之后（长列表滚到底才看到它，语义上就是「附加说明」）
    main().insertAdjacentHTML('beforeend', orphanSection(orphans) + (!units.length && !orphans.length ? emptyLike() : ''))
    main().querySelectorAll('[data-lmode]').forEach((c) => {
      c.onclick = () => { S.likeMode = c.getAttribute('data-lmode'); render() }
    })
    const ex = $('lk-export')
    if (ex) ex.onclick = exportLikes
    main().querySelectorAll('[data-oid]').forEach((btn) => {
      btn.onclick = () => { store.setLike(btn.getAttribute('data-oid'), 0); render(); toast('已从喜欢清单移除') }
    })
    bindCards()
  }

  /** 导出喜欢清单 → 我的喜欢.json（v5 §1.2-1：用户可自行存档） */
  function exportLikes() {
    try {
      const text = store.exportLikes(S.snap)
      const n = JSON.parse(text).count
      if (!n) { toast('还没有喜欢的块，没有可导出的清单'); return }
      downloadText('我的喜欢.json', text)
      toast('已导出 ' + n + ' 项喜欢清单')
    } catch (e) {
      toast('导出失败：' + ((e && e.message) || e))
    }
  }

  /** 导入喜欢清单：同 blockId 后来者覆盖（v5 §1.2-2） */
  function importLikes(text) {
    try {
      const r = store.importLikes(text)
      render()
      toast(`导入完成：新增 ${r.added} · 覆盖 ${r.updated}${r.skipped ? ` · 跳过 ${r.skipped}` : ''}`)
    } catch (e) {
      toast('导入失败：' + ((e && e.message) || e))
    }
  }

  function downloadText(name, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  /* ---------------------------------------------------------- 日历视图 */

  const pad2 = (n) => String(n).padStart(2, '0')
  const ymOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}` }
  const ymLabel = (ym) => { const [y, m] = ym.split('-'); return `${y} 年 ${Number(m)} 月` }

  /** 月历前后翻（跨年自动进位）；换月清掉选中的日期 */
  function calShift(delta) {
    const [y, m] = S.calYm.split('-').map(Number)
    const d = new Date(y, m - 1 + delta, 1)
    S.calYm = ymOf(d.getTime())
    S.calDay = ''
    render()
  }

  /* ------------------------------------------------ v40 · 日历视图升级
     原来日历只有「7×N 个色块 + 一个数字角标」：看得见密度，看不见故事。
     这次不碰数据口径（仍是 filteredBlocks() 按块创建时间按日聚合），只加四层信息：
       1) 月度手帐：本月块数 / 活跃天占比圆环 / 每天一根的节奏条 / 连续天数 / 一句判断
       2) 当日速写：点某天先给「那天的形状」（星期、24 小时分布、标签、第一句），再列卡片
       3) 空月 / 空日引导：一键跳到最近有记录的一个月 / 一天，不用盲翻
       4) 热力模式的「一年足迹」：让两种模式的信息密度对齐
     所有新增数字都从 byDay 现算，不落盘、不写回镜像、不额外读 localStorage；
     新增 DOM 全是静态字符串，不引入逐帧计算（性能口径延续 v39）。
     ------------------------------------------------------------------ */

  function calMonthStats(byDay, ym) {
    const [y, m] = ym.split('-').map(Number)
    const days = new Date(y, m, 0).getDate()
    const series = new Array(days + 1).fill(0)
    const monthBlocks = []
    let total = 0, active = 0, maxN = 0, peakDay = 0
    for (let d = 1; d <= days; d++) {
      const list = byDay.get(`${ym}-${pad2(d)}`)
      if (!list || !list.length) continue
      series[d] = list.length
      total += list.length
      active++
      for (const b of list) monthBlocks.push(b)
      if (list.length > maxN) { maxN = list.length; peakDay = d }
    }
    let run = 0, streak = 0
    for (let d = 1; d <= days; d++) {
      if (series[d]) { run++; if (run > streak) streak = run } else run = 0
    }
    const prevYm = ymOf(new Date(y, m - 2, 1).getTime())
    let prevTotal = 0
    for (const [k, list] of byDay) if (k.slice(0, 7) === prevYm) prevTotal += list.length
    const tags = new Map(), docs = new Set()
    for (const b of monthBlocks) {
      const src = b.filePath || b.fileName
      if (src) docs.add(String(src))
      for (const t of (b.tags || [])) {
        const s = String(t).trim()
        if (s) tags.set(s, (tags.get(s) || 0) + 1)
      }
    }
    const topTags = [...tags.entries()]
      .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, 3)
    return {
      ym, y, m, days, series, total, active, maxN, peakDay, streak,
      prevTotal, diff: total - prevTotal, docs: docs.size, topTags,
      pct: days ? Math.round(active / days * 100) : 0,
      perActiveDay: active ? Math.round(total / active * 10) / 10 : 0,
    }
  }

  function calVerdict(st) {
    if (!st.total) return '这个月还没有高亮块；点下面的按钮，去最近有记录的一个月看看。'
    const delta = st.diff > 0 ? `比上月多 ${st.diff} 块` : st.diff < 0 ? `比上月少 ${-st.diff} 块` : '和上月持平'
    const shape = st.active >= 15 ? '落笔很密' : st.active >= 6 ? '节奏稳稳的' : '刚开了个头'
    return `${st.m} 月有 ${st.active} 天落笔，覆盖 ${st.pct}% 的日子，最长连着 ${st.streak} 天；${shape}，${delta}。`
  }

  /** 空月：给一个有形状的安静状态 + 一键回最近有数据的月份（原来只有一句灰字） */
  function calEmptyHeroHtml(byDay, ym) {
    const keys = [...byDay.keys()].filter((k) => byDay.get(k) && byDay.get(k).length).sort()
    let target = ''
    for (const k of keys) if (k.slice(0, 7) <= ym) target = k.slice(0, 7)
    if (!target && keys.length) target = keys[0].slice(0, 7)
    const btn = target
      ? `<button class="cm-empty-btn" data-calrecent="${target}">去 ${esc(ymLabel(target))} 看看${ic('chev-right')}</button>`
      : '<span class="cm-empty-hint">导入镜像后，这里会亮起来</span>'
    return `<section class="cm-hero cm-empty">
      <svg class="cm-moon" viewBox="0 0 120 66" aria-hidden="true">
        <path d="M78 7a27 27 0 1 0 19 47A30 30 0 0 1 78 7Z" fill="currentColor" opacity=".42"/>
        <circle cx="27" cy="13" r="2" fill="currentColor" opacity=".65"/>
        <circle cx="45" cy="27" r="1.4" fill="currentColor" opacity=".5"/>
        <circle cx="15" cy="35" r="1.6" fill="currentColor" opacity=".5"/>
        <circle cx="61" cy="9" r="1.2" fill="currentColor" opacity=".5"/>
        <path d="M0 58 Q30 51 60 58 T120 58" fill="none" stroke="currentColor" stroke-width="1.4" opacity=".38"/>
        <path d="M0 63 Q30 56 60 63 T120 63" fill="none" stroke="currentColor" stroke-width="1" opacity=".22"/>
      </svg>
      <b>这个月还很安静</b>
      <p>没有高亮块也没关系，留白也是记录的一部分。</p>
      ${btn}
    </section>`
  }

  function calHeroHtml(st, ym, byDay) {
    if (!st.total) return calEmptyHeroHtml(byDay, ym)
    const R = 30, C = 2 * Math.PI * R
    const dash = (C * st.pct / 100).toFixed(1)
    const max = Math.max(1, ...st.series.slice(1))
    const bars = []
    for (let d = 1; d <= st.days; d++) {
      const n = st.series[d]
      const h = n ? Math.max(16, Math.round(n / max * 100)) : 0
      bars.push(`<button class="cm-bar${n ? ' on' : ''}" data-caldaypick="${ym}-${pad2(d)}" title="${d} 日 · ${n} 块" aria-label="${d} 日 ${n} 块"><i style="height:${h}%"></i></button>`)
    }
    const tags = st.topTags.length
      ? `<div class="cm-tags">${st.topTags.map(([t, n]) =>
          `<button class="cm-tag" data-caltag="${esc(t)}" title="本月只看 #${esc(t)}">#${esc(t)} <b>${n}</b></button>`).join('')}</div>`
      : ''
    return `<section class="cm-hero">
      <div class="cm-top">
        <div class="cm-main">
          <span class="cm-eyebrow">本月手帐 · 记录地图</span>
          <div class="cm-big"><b>${st.total}</b><span>块高亮</span></div>
          <div class="cm-diff ${st.diff > 0 ? 'up' : st.diff < 0 ? 'down' : 'flat'}">${st.diff > 0 ? `↑ 比上月多 ${st.diff} 块` : st.diff < 0 ? `↓ 比上月少 ${-st.diff} 块` : '— 和上月持平'}</div>
        </div>
        <div class="cm-ring" title="本月有 ${st.active} 天落笔">
          <svg viewBox="0 0 76 76" aria-hidden="true">
            <circle class="cm-ring-bg" cx="38" cy="38" r="${R}"/>
            <circle class="cm-ring-fg" cx="38" cy="38" r="${R}" stroke-dasharray="${dash} ${C.toFixed(1)}"/>
          </svg>
          <div class="cm-ring-t"><b>${st.pct}%</b><span>落笔天</span></div>
        </div>
      </div>
      <div class="cm-sec-t">本月节奏 <span>点一根，看那天</span></div>
      <div class="cm-bars">${bars.join('')}</div>
      <div class="cm-axis"><span>1 日</span><span>10 日</span><span>20 日</span><span>${st.days} 日</span></div>
      <div class="cm-metrics">
        <div><b>${st.active}</b><span>活跃天</span></div>
        <div><b>${st.streak}</b><span>最长连续</span></div>
        <div><b>${st.perActiveDay || 0}</b><span>落笔日均</span></div>
      </div>
      ${tags}
      <div class="cm-foot">${esc(calVerdict(st))}${st.docs ? ` · 覆盖 ${st.docs} 篇文档` : ''}</div>
    </section>`
  }

  /** 热力模式的年度概览：跟 renderHeatBody 用同一段「近 365 天」窗口，口径才对得上 */
  function calYearStats(byDay) {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const cur = new Date(today); cur.setDate(cur.getDate() - 364)
    const months = new Map()
    let total = 0, active = 0, run = 0, streak = 0, maxDayN = 0
    while (cur <= today) {
      const k = views.dayKey(cur.getTime())
      const n = byDay.has(k) ? byDay.get(k).length : 0
      if (n) {
        total += n; active++; run++
        if (run > streak) streak = run
        if (n > maxDayN) maxDayN = n
        const ym = k.slice(0, 7)
        months.set(ym, (months.get(ym) || 0) + n)
      } else run = 0
      cur.setDate(cur.getDate() + 1)
    }
    let topMonth = '', topMonthN = 0
    for (const [ym, n] of months) if (n > topMonthN) { topMonthN = n; topMonth = ym }
    return { total, active, streak, maxDayN, topMonth, topMonthN, pct: Math.round(active / 365 * 100) }
  }

  function calYearHeroHtml(st, source) {
    const isCreate = source === 'create'
    const unit = isCreate ? '次创作动作' : '块高亮'
    const verdict = st.total
      ? (isCreate
        ? `近一年创作 ${st.total} 次（素材入库 / 作品 / 复用），活跃 ${st.active} 天（占 ${st.pct}%），最长连着 ${st.streak} 天；${st.topMonth ? `${ymLabel(st.topMonth)} 最活跃，共 ${st.topMonthN} 次。` : ''}`
        : `近一年落笔 ${st.active} 天（占 ${st.pct}%），最长连着 ${st.streak} 天，单日最多 ${st.maxDayN} 块；${st.topMonth ? `${ymLabel(st.topMonth)} 最高产，收了 ${st.topMonthN} 块。` : ''}`)
      : (isCreate
        ? '近一年还没有创作记录；在反向创作中心收一条素材或拼一件作品，这里就会亮起来。'
        : '近一年还没有高亮块；导入镜像后，这里会亮起来。')
    return `<section class="cm-hero cm-year">
      <div class="cm-year-top">
        <span class="cm-eyebrow">${isCreate ? '创作足迹 · 近 365 天' : '一年足迹 · 近 365 天'}</span>
        <div class="cm-big"><b>${st.total}</b><span>${unit}</span></div>
      </div>
      <div class="cm-metrics">
        <div><b>${st.active}</b><span>活跃天数</span></div>
        <div><b>${st.streak}</b><span>最长连续</span></div>
        <div><b>${st.maxDayN}</b><span>单日最多</span></div>
      </div>
      <div class="cm-foot">${esc(verdict)}</div>
    </section>`
  }

  /** 选中某天后的「当日速写」：先给那天的形状，再列卡片（卡片仍走窗口化） */
  function calDaySketchHtml(blocks, key, byDay) {
    const [y, m, d] = key.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    const wk = '日一二三四五六'[dt.getDay()]
    const t0 = new Date(); t0.setHours(0, 0, 0, 0)
    const diff = Math.round((dt - t0) / 86400000)
    const rel = diff === 0 ? '今天' : diff === -1 ? '昨天' : diff === 1 ? '明天'
      : diff < 0 ? `${-diff} 天前` : `${diff} 天后`
    const head = `<div class="cm-day-top">
        <div><b>${m} 月 ${d} 日</b><span>周${wk} · ${esc(rel)}</span></div>
        <span class="cm-day-n">${blocks.length} 块</span>
      </div>`
    if (!blocks.length) {
      const keys = [...byDay.keys()].filter((k) => byDay.get(k) && byDay.get(k).length).sort()
      let near = ''
      for (const k of keys) if (k < key) near = k
      if (!near && keys.length) near = keys.find((k) => k > key) || ''
      const btn = near
        ? `<button class="cm-near" data-calnearest="${near}">最近一次落笔在 ${Number(near.slice(5, 7))} 月 ${Number(near.slice(8, 10))} 日 ›</button>` : ''
      return `<section class="cm-day cm-day-empty">${head}
        <p class="cm-day-msg">这一天没有高亮块，留白也是记录的一部分。</p>${btn}</section>`
    }
    const hours = new Array(24).fill(0)
    for (const b of blocks) {
      const ms = views.blockCreatedAt(b)
      if (ms) hours[new Date(ms).getHours()]++
    }
    const maxH = Math.max(1, ...hours)
    const hb = hours.map((n, i) =>
      `<i class="cm-h${n ? ' on' : ''}" style="height:${n ? Math.max(18, Math.round(n / maxH * 100)) : 0}%" title="${i}:00 · ${n} 块"></i>`).join('')
    const tagCnt = new Map()
    for (const b of blocks) for (const t of (b.tags || [])) {
      const s = String(t).trim()
      if (s) tagCnt.set(s, (tagCnt.get(s) || 0) + 1)
    }
    const tags = [...tagCnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([t, n]) => `<button class="cm-tag" data-caltag="${esc(t)}" title="只看 #${esc(t)}">#${esc(t)} <b>${n}</b></button>`).join('')
    let quote = ''
    for (const b of blocks) {
      const s = String(b.content || b.title || '').replace(/\s+/g, ' ').trim()
      if (s) { quote = s.slice(0, 54); break }
    }
    const peakH = hours.indexOf(maxH)
    const usedHours = hours.filter(Boolean).length
    const note = blocks.length <= 2
      ? `这天只落了 ${blocks.length} 笔，在 ${peakH}:00 前后；零散的一笔也算数。`
      : maxH > 1
        ? `这天集中在 ${peakH}:00 前后，${hours[peakH]} 块落在同一小时。`
        : `${blocks.length} 块分散在 ${usedHours} 个时段，是一点点攒起来的一天。`
    return `<section class="cm-day">${head}
      <div class="cm-sec-t">那天的时段 <span>按块创建时间</span></div>
      <div class="cm-hours">${hb}</div>
      <div class="cm-hour-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>23 时</span></div>
      ${tags ? `<div class="cm-tags">${tags}</div>` : ''}
      ${quote ? `<div class="cm-quote">「${esc(quote)}${quote.length >= 54 ? '…' : ''}」</div>` : ''}
      <div class="cm-day-note">${esc(note)}</div>
    </section>`
  }

  /** 新增交互统一在这里绑；月历 / 热力两个分支都调用（日面板是共用的） */
  function bindCalExtras() {
    const root = main()
    root.querySelectorAll('[data-caldaypick]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-caldaypick')
        S.calDay = (S.calDay === k) ? '' : k
        S.calYm = k.slice(0, 7)
        render()
      }
    })
    root.querySelectorAll('[data-calrecent]').forEach((b) => {
      b.onclick = () => { S.calYm = b.getAttribute('data-calrecent'); S.calDay = ''; render() }
    })
    root.querySelectorAll('[data-calnearest]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-calnearest')
        S.calDay = k; S.calYm = k.slice(0, 7); render()
      }
    })
    root.querySelectorAll('[data-caltag]').forEach((b) => {
      b.onclick = () => {
        setTagOnly(b.getAttribute('data-caltag'))
        rebuildOrder()
        go('#/timeline')
        window.scrollTo(0, 0)
      }
    })
  }

  function renderCalendar() {
    // 按日聚合（尊重标签筛选）
    const byDay = new Map()
    for (const b of filteredBlocks()) {
      const k = views.dayKey(views.blockCreatedAt(b))
      if (!byDay.has(k)) byDay.set(k, [])
      byDay.get(k).push(b)
    }

    const [y, m] = S.calYm.split('-').map(Number)
    const first = new Date(y, m - 1, 1)
    const daysInMonth = new Date(y, m, 0).getDate()
    const offset = (first.getDay() + 6) % 7          // 周一开始：周日(0) → 6
    const cells = []
    const prevDays = new Date(y, m - 1, 0).getDate()
    for (let i = offset - 1; i >= 0; i--) cells.push({ d: prevDays - i, out: true })
    for (let d = 1; d <= daysInMonth; d++) cells.push({ d })
    let nd = 1
    while (cells.length % 7 !== 0) cells.push({ d: nd++, out: true })

    const todayKey = views.dayKey(Date.now())
    const monthN = Array.from(byDay.keys()).filter((k) => k.startsWith(S.calYm + '-'))
      .reduce((n, k) => n + byDay.get(k).length, 0)

    const modeSeg = `<span class="cal-mode">
        <button data-mode="grid" class="${S.calMode === 'grid' ? 'on' : ''}">月历</button>
        <button data-mode="heat" class="${S.calMode === 'heat' ? 'on' : ''}">热力</button>
      </span>`
    const y0 = Number(S.calYm.split('-')[0])

    // flomo 风格年度热力图（v2.6：可切换摘录热力 / 创作热力，双数据源共用同一窗口）
    if (S.calMode === 'heat') {
      const heatSource = S.heatSource === 'create' ? 'create' : 'read'
      const rcData = dataLibrary().reverseCreation
      let heatByDay = byDay
      if (heatSource === 'create') {
        const createMap = new Map()
        if (rcData) {
          for (const d of rcData.daily) {
            const n = Math.max(0, Number(d.clips) || 0) + Math.max(0, Number(d.artifacts) || 0) + Math.max(0, Number(d.used) || 0)
            if (n > 0) createMap.set(d.date, new Array(n))
          }
        }
        heatByDay = createMap
      }
      const heat = renderHeatBody(heatByDay, heatSource, rcData)
      const srcSeg = `<span class="cal-src" role="group" aria-label="热力数据源">
          <button data-heatsource="read" class="${heatSource === 'read' ? 'on' : ''}" aria-pressed="${heatSource === 'read'}">摘录热力</button>
          <button data-heatsource="create" class="${heatSource === 'create' ? 'on' : ''}" aria-pressed="${heatSource === 'create'}">创作热力</button>
        </span>`
      const rcMissing = heatSource === 'create' && !rcData
        ? `<div class="heat-rc-missing">${ic('spark')}<span>镜像里还没有反向创作数据；在 Obsidian 打开一次反向创作中心并导出镜像后，这里会出现创作热力。</span><button data-heatsource-open="1">打开反向创作中心</button></div>`
        : ''
      // v40：热力图原来只有一片小方格，补一张同窗口口径的「一年足迹」
      main().innerHTML = `<div class="cal-head cal-head-heat">
          <span class="cal-title">${heatSource === 'create' ? '近一年创作热力' : '近一年热力'}</span>
          <span class="cal-head-tools">${srcSeg}${modeSeg}</span>
        </div>` + calYearHeroHtml(calYearStats(heatByDay), heatSource) + rcMissing + heat.grid + (heat.panel ? heat.panel.bar : heat.tip)
      main().querySelectorAll('[data-mode]').forEach((b) => {
        b.onclick = () => { S.calMode = b.getAttribute('data-mode'); render() }
      })
      main().querySelectorAll('[data-heatsource]').forEach((b) => {
        b.onclick = () => { S.heatSource = b.getAttribute('data-heatsource') === 'create' ? 'create' : 'read'; S.calDay = ''; calHeatScroll = null; render() }
      })
      const hsOpen = main().querySelector('[data-heatsource-open]')
      if (hsOpen) hsOpen.onclick = openReverseCenter
      // v2.6：年度热力默认停在最右（最近一周），否则窄屏/小宽度下先看到去年的空白，
      // 会误以为没有数据；点日期重渲染时保持用户当前滚动位置。切数据源时回到最右。
      const heatScroller = main().querySelector('.heat')
      if (heatScroller) {
        heatScroller.scrollLeft = calHeatScroll == null ? heatScroller.scrollWidth : calHeatScroll
        heatScroller.addEventListener('scroll', () => { calHeatScroll = heatScroller.scrollLeft }, { passive: true })
      }
      bindCalDayPanel(heatByDay)
      bindCalExtras()
      if (heat.panel && heat.panel.units.length) mountUnits(main(), heat.panel.units)
      bindCards()
      return
    }

    // v30 · P3-05：年份快跳 —— 原来回到 6 月要连点 4 次 ‹，
    // 现在标题本身可点，列出「有数据的年份 + 当前年」，一步到位。
    const yearList = calYearList(byDay)
    const stats = calMonthStats(byDay, S.calYm)
    const allDayKeys = [...byDay.keys()].filter((k) => byDay.get(k) && byDay.get(k).length).sort()
    const latestKey = allDayKeys.length ? allDayKeys[allDayKeys.length - 1] : ''
    const latestBtn = latestKey
      ? `<button class="cal-latest" data-callatest="${latestKey}" title="跳到最近一次落笔：${latestKey}">最近落笔 ${latestKey.slice(5).replace('-', '/')}</button>`
      : ''
    const diffTxt = stats.diff > 0 ? ` · 比上月 <b class="up">+${stats.diff}</b> 块`
      : stats.diff < 0 ? ` · 比上月 <b class="down">-${-stats.diff}</b> 块` : ' · 与上月持平'
    const head = `<div class="cal-head">
        <button class="cal-nav" data-cal="-1" aria-label="上个月">${ic('chev-left')}</button>
        <button class="cal-title cal-title-btn" data-calpick="1" aria-haspopup="true" aria-expanded="${S.calYearPick ? 'true' : 'false'}">${ymLabel(S.calYm)}${ic('chev-down', 'cal-chev')}</button>
        <button class="cal-nav" data-cal="1" aria-label="下个月">${ic('chev-right')}</button>
        <span class="cal-head-sp"></span>
        <button class="cal-today" data-cal="0">今天</button>
        ${modeSeg}
      </div>
      ${S.calYearPick ? `<div class="cal-years">${yearList.map((y) =>
        `<button class="cal-year${y.y === y0 ? ' on' : ''}${y.n ? '' : ' empty'}" data-calyear="${y.y}" title="${y.y} 年${y.n ? ` · ${y.n} 块` : ' · 无数据'}">${y.y}${y.n ? `<i>${y.n}</i>` : ''}</button>`).join('')}</div>` : ''}
      <div class="cal-sum"><span>本月 <b>${monthN}</b> 块 · 活跃 <b>${stats.active}</b> 天${monthN ? diffTxt : ' · 点「今天」或翻月看看'}</span>${latestBtn}</div>`

    const wd = ['一', '二', '三', '四', '五', '六', '日']
      .map((w) => `<div class="cal-wd">${w}</div>`).join('')
    // v30 · P3-05：月历格子走跟热力图同一套 5 档色深（dayBucket），
    // 数字保留（角标形式），但底色跟着档位加深，密度一眼可读。
    const grid = cells.map((c, ci) => {
      if (c.out) return `<div class="cal-cell out" aria-hidden="true"><span class="d">${c.d}</span></div>`
      const key = `${S.calYm}-${pad2(c.d)}`
      const n = byDay.has(key) ? byDay.get(key).length : 0
      const cls = ['cal-cell']
      if (ci % 7 >= 5) cls.push('wknd')
      if (n) cls.push('has', 'cal-lv' + dayBucket(n))
      if (n && c.d === stats.peakDay) cls.push('peak')
      if (key === todayKey) cls.push('today')
      if (key === S.calDay) cls.push('sel')
      const barW = n ? Math.max(18, Math.round(n / Math.max(1, stats.maxN) * 100)) : 0
      return `<div class="${cls.join(' ')}" data-day="${key}" role="gridcell" aria-selected="${key === S.calDay}" aria-label="${c.d} 日，${n} 块${n && c.d === stats.peakDay ? '，本月最多' : ''}" title="${key} · ${n} 块">
          <span class="d">${c.d}</span>${n ? `<span class="n">${n}</span>` : ''}${n ? `<i class="cal-bar" style="width:${barW}%"></i>` : ''}
        </div>`
    }).join('')

    const panel = calDayPanel(byDay)   // { bar, units } | null
    const board = `<section class="cal-board" aria-label="${esc(ymLabel(S.calYm))}日期表">
        <div class="cal-grid" role="grid" tabindex="0" aria-label="${esc(ymLabel(S.calYm))}月历，方向键移动，回车查看当天">${wd}${grid}</div>
        <div class="cal-board-foot">
          <div class="cal-legend"><span>少</span>${[1, 2, 3, 4].map((i) => `<i class="cal-lg cal-lv${i}"></i>`).join('')}<span>多</span></div>
          <span class="cal-kbd-hint">方向键选日 · 回车展开</span>
        </div>
      </section>`

    main().innerHTML = head +
      `<div class="cal-layout">${board}<div class="cal-side">${calHeroHtml(stats, S.calYm, byDay)}</div></div>` +
      (panel ? panel.bar : `<div class="muted cal-tip">点一个日期，看那天的高亮块；${monthN ? '底色越深 = 当天块数越多' : '翻个月看看'}</div>`)

    // 月历/热力 切换（必须在 main().innerHTML 之后绑定，否则按钮被替换后绑定丢失）
    main().querySelectorAll('[data-mode]').forEach((b) => {
      b.onclick = () => { S.calMode = b.getAttribute('data-mode'); render() }
    })

    main().querySelectorAll('[data-cal]').forEach((b) => {
      b.onclick = () => {
        const v = parseInt(b.getAttribute('data-cal'), 10)
        if (v === 0) { S.calYm = ymOf(Date.now()); S.calDay = views.dayKey(Date.now()); render() }
        else calShift(v)
      }
    })
    // v2.1 · 日历键盘导航：方向键逐日 / 上下周，Home/End 月初月末，PageUp/PageDown 翻月
    const calGridEl = main().querySelector('.cal-grid')
    if (calGridEl) {
      calGridEl.onkeydown = (e) => {
        const k = e.key
        const navKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']
        if (!navKeys.includes(k)) return
        e.preventDefault()
        let cur = (S.calDay && S.calDay.startsWith(S.calYm + '-')) ? S.calDay
          : (todayKey.startsWith(S.calYm + '-') ? todayKey : `${S.calYm}-01`)
        let next = cur
        if (k === 'ArrowLeft') next = calShiftDay(cur, -1)
        else if (k === 'ArrowRight') next = calShiftDay(cur, 1)
        else if (k === 'ArrowUp') next = calShiftDay(cur, -7)
        else if (k === 'ArrowDown') next = calShiftDay(cur, 7)
        else if (k === 'Home') next = `${S.calYm}-01`
        else if (k === 'End') next = `${S.calYm}-${pad2(daysInMonth)}`
        else if (k === 'PageUp' || k === 'PageDown') {
          const [cy, cm] = cur.split('-').map(Number)
          const nd = new Date(cy, cm - 1 + (k === 'PageUp' ? -1 : 1), 1)
          const last = new Date(nd.getFullYear(), nd.getMonth() + 1, 0).getDate()
          next = `${ymOf(nd.getTime())}-${pad2(Math.min(Number(cur.slice(8)), last))}`
        } else if (k === 'Enter' || k === ' ') {
          if (S.calDay === cur) { S.calDay = ''; render(); return }
          next = cur
        }
        S.calDay = next
        S.calYm = next.slice(0, 7)
        render()
        const g = main().querySelector('.cal-grid')
        if (g) g.focus()
      }
    }
    // 一键跳到最近一次落笔
    main().querySelectorAll('[data-callatest]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-callatest')
        S.calYm = k.slice(0, 7)
        S.calDay = k
        render()
        window.scrollTo(0, 0)
      }
    })
    // v30 · P3-05：年份快跳
    main().querySelectorAll('[data-calpick]').forEach((b) => {
      b.onclick = () => { S.calYearPick = !S.calYearPick; render() }
    })
    main().querySelectorAll('[data-calyear]').forEach((b) => {
      b.onclick = () => {
        const y = parseInt(b.getAttribute('data-calyear'), 10)
        if (!y) return
        // 跳到该年：保留当前月；该年该月没数据就落在该年第一个有数据的月
        const want = S.calYm.split('-')[1]
        const has = byDay.has(`${y}-${want}`)
        if (!has) {
          const months = [...byDay.keys()].filter((k) => k.startsWith(String(y) + '-')).map((k) => k.slice(5)).sort()
          S.calYm = months.length ? `${y}-${months[0]}` : `${y}-${want}`
        } else {
          S.calYm = `${y}-${want}`
        }
        S.calDay = ''
        S.calYearPick = false
        render()
      }
    })
    main().querySelectorAll('[data-calclose]').forEach((b) => {
      b.onclick = () => { S.calDay = ''; render() }
    })
    bindCalDayPanel(byDay)
    bindCalExtras()
    // 某天的块也可能很多（比如一天标了 200 条）→ 走窗口化
    if (panel && panel.units.length) mountUnits(main(), panel.units)
    bindCards()
  }

  /**
   * 年份快跳列表（v30 · P3-05）：
   * 只列「真的有块」的年份 + 当前年，最多 8 个（再早就用 ‹ 翻）。
   * 带上每年块数，用户不用先跳进去看才知道那一年有没有东西。
   */
  function calYearList(byDay) {
    const cnt = new Map()
    for (const [k, list] of byDay) {
      const y = k.slice(0, 4)
      cnt.set(y, (cnt.get(y) || 0) + list.length)
    }
    const cur = new Date().getFullYear()
    const ys = [...cnt.keys()].map(Number).sort((a, b) => b - a)
    if (!ys.includes(cur)) ys.push(cur)
    ys.sort((a, b) => b - a)
    const list = ys.slice(0, 8).map((y) => ({ y, n: cnt.get(String(y)) || 0 }))
    // 当前年若被 8 个上限挤掉了，补回去（当前年永远要在列表里）
    if (!list.some((x) => x.y === cur)) list.unshift({ y: cur, n: cnt.get(String(cur)) || 0 })
    return list
  }

  /** 日期加减一天（跨月跨年都走这里，避免各处自己拼 Date 踩时区坑） */
  function calShiftDay(key, delta) {
    const [y, m, d] = key.split('-').map(Number)
    const dt = new Date(y, m - 1, d + delta)
    return views.dayKey(dt.getTime())
  }

  // 选中某天后的「日面板」（月历 / 热力共用）：bar 固定，units 交给窗口化
  function calDayPanel(byDay) {
    if (!S.calDay) return null
    const blocks = (byDay.get(S.calDay) || [])
      .slice().sort((a, b) => views.blockCreatedAt(b) - views.blockCreatedAt(a))
    const [dy, dm, dd] = S.calDay.split('-').map(Number)
    // v30 · P3-06：加前后日导航 + 「在时间流看这天」
    // 原来面板只能通过再点一次同一个格子关闭，也不能翻到相邻两天，
    // 移动端想看「前一天」得回到月历重新找格子。
    // v40：日栏前面先给一张「当日速写」，空日也有形状，不再是一行干巴巴的灰字
    const bar = calDaySketchHtml(blocks, S.calDay, byDay) + `<div class="cal-daybar">
        <button class="cal-daynav" data-calday="-1" aria-label="前一天">${ic('chev-left')}</button>
        <span>${dm} 月 ${dd} 日 · <b>${blocks.length}</b> 块</span>
        <button class="cal-daynav" data-calday="1" aria-label="后一天">${ic('chev-right')}</button>
        <button class="cal-tolink" data-caljump="1">时间流看这天</button>
        <button class="cal-close" data-calclose="1" aria-label="收起">${ic('close')}</button>
      </div>`
    if (!blocks.length) return { bar, units: [] }
    return { bar, units: blocks.map((b) => cardHtml(b, { hideSrc: true })) }
  }

  // 日面板的关闭 / 选中当天格子的绑定（月历 .cal-cell 与热力 .hm-cell 共用）
  function bindCalDayPanel(byDay) {
    main().querySelectorAll('[data-calclose]').forEach((b) => {
      b.onclick = () => { S.calDay = ''; render() }
    })
    // v30 · P3-06：前后日 + 跳时间流 —— 放这里因为月历与热力共用同一个日面板，
    // 放月历分支里热力模式就点不到（那分支会提前 return）。
    main().querySelectorAll('[data-calday]').forEach((b) => {
      b.onclick = () => {
        const d = parseInt(b.getAttribute('data-calday'), 10)
        const next = calShiftDay(S.calDay, d)
        S.calDay = next
        // 跨月要把月历翻过去，否则面板换了日期但格子高亮还在旧月
        S.calYm = next.slice(0, 7)
        render()
      }
    })
    main().querySelectorAll('[data-caljump]').forEach((b) => {
      b.onclick = () => {
        const key = S.calDay
        if (!key) return
        S.dateRange = { from: key, to: key }
        rebuildOrder()
        go('#/timeline')
        window.scrollTo(0, 0)
      }
    })
    main().querySelectorAll('.cal-cell[data-day], .hm-cell[data-day]').forEach((c) => {
      c.onclick = () => {
        const key = c.getAttribute('data-day')
        S.calDay = (S.calDay === key) ? '' : key
        render()
      }
    })
    main().querySelectorAll('[data-calrc]').forEach((b) => { b.onclick = openReverseCenter })
    main().querySelectorAll('[data-rc-day-open]').forEach((b) => { b.onclick = openReverseCenter })
  }

  /** v2.6 创作热力的当日面板：只读展示当天的素材/作品/复用 + 匹配条目，不写回反向创作数据 */
  function calCreatePanel(rc, key) {
    if (!S.calDay || !key) return null
    const [dy, dm, dd] = key.split('-').map(Number)
    const dt = new Date(dy, dm - 1, dd)
    const wk = '日一二三四五六'[dt.getDay()]
    const day = rc ? (rc.daily || []).find((d) => d.date === key) : null
    const clips = day ? day.clips : 0, artifacts = day ? day.artifacts : 0, used = day ? day.used : 0
    const n = clips + artifacts + used
    const touchedToday = (ms) => ms && views.dayKey(ms) === key
    const items = rc ? (rc.items || []).filter((it) => touchedToday(it.createdAt) || touchedToday(it.lastUsedAt)).slice(0, 6) : []
    const rows = items.map((it) => `<li><button class="rc-day-item" data-rc-day-open="1">
        <b>${esc(growItemTitle(it))}</b><i>${esc(growBadgeOf(it))}</i>
        <span>${esc(String(it.text || '').replace(/\s+/g, ' ').trim().slice(0, 64))}</span>
      </button></li>`).join('')
    const body = n
      ? `<div class="rc-day-stats">
          <span><b>${clips}</b> 素材入库</span><span><b>${artifacts}</b> 作品</span><span><b>${used}</b> 复用</span>
        </div>${rows ? `<ul class="rc-day-items">${rows}</ul>` : '<p class="cm-day-msg">这些动作的正文摘要不在最新快照里，去反向创作中心看完整内容。</p>'}`
      : (rc ? '<p class="cm-day-msg">这一天没有创作动作，留白也是在攒素材。</p>'
        : '<p class="cm-day-msg">镜像里还没有反向创作数据。</p>')
    const bar = `<section class="cm-day cm-day-rc">
        <div class="cm-day-top">
          <div><b>${dm} 月 ${dd} 日</b><span>周${wk} · 创作记录</span></div>
          <span class="cm-day-n">${n} 次</span>
        </div>
        ${body}
        <div class="cal-daybar">
          <button class="cal-daynav" data-calday="-1" aria-label="前一天">${ic('chev-left')}</button>
          <span>${dm} 月 ${dd} 日 · <b>${n}</b> 次创作动作</span>
          <button class="cal-daynav" data-calday="1" aria-label="后一天">${ic('chev-right')}</button>
          <button class="cal-tolink" data-calrc="1">打开反向创作中心</button>
          <button class="cal-close" data-calclose="1" aria-label="收起">${ic('close')}</button>
        </div>
      </section>`
    return { bar, units: [] }
  }

  // flomo / GitHub 风格年度热力图：周一起始，按日深浅上色，可点某天看当日块
  // v2.6：source='create' 时读创作计数（素材+作品+复用），面板改为创作当日摘要
  function renderHeatBody(byDay, source, rcData) {
    const isCreate = source === 'create'
    const unit = isCreate ? '次' : '块'
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const start = new Date(today); start.setDate(start.getDate() - 364)
    const dow = (start.getDay() + 6) % 7          // 周一开始：周日(0) → 6
    start.setDate(start.getDate() - dow)
    const weeks = []
    const cur = new Date(start)
    while (cur <= today) {
      const week = []
      for (let i = 0; i < 7; i++) { week.push(new Date(cur)); cur.setDate(cur.getDate() + 1) }
      weeks.push(week)
    }
    const bucket = dayBucket
    const cell = (d) => {
      if (d > today) return '<div class="hm-cell hm-empty"></div>'
      const key = views.dayKey(d)
      const n = byDay.has(key) ? byDay.get(key).length : 0
      const cls = ['hm-cell', 'hm-c' + bucket(n)]
      if (key === views.dayKey(today)) cls.push('hm-today')
      if (key === S.calDay) cls.push('hm-sel')
      return `<div class="${cls.join(' ')}" data-day="${key}" title="${key} · ${n} ${unit}">${n ? `<span class="hm-n">${n}</span>` : ''}</div>`
    }
    let lastM = -1
    const monthLabels = weeks.map((w) => {
      const m = w[0].getMonth()
      const lbl = m !== lastM ? (m + 1) + '月' : ''
      lastM = m
      return `<div class="hm-ml">${lbl}</div>`
    }).join('')
    const wdLabels = ['一', '', '三', '', '五', '', '日']
      .map((t) => `<div class="hm-wd">${t}</div>`).join('')
    const weeksHtml = weeks.map((w) => `<div class="hm-week">${w.map(cell).join('')}</div>`).join('')
    return {
      grid: `<div class="heat">
        <div class="hm-ml-row">${monthLabels}</div>
        <div class="hm-body">
          <div class="hm-wds">${wdLabels}</div>
          <div class="hm-weeks">${weeksHtml}</div>
        </div>
        <div class="hm-legend">少${[0, 1, 2, 3, 4].map((i) => `<span class="hm-cell hm-c${i}"></span>`).join('')}多</div>
      </div>`,
      tip: S.calDay ? '' : (isCreate
        ? '<div class="muted cal-tip">色越深 = 当天素材入库、作品与复用越多；点一格看那天的创作记录。窄屏可左右滑动看全年。</div>'
        : '<div class="muted cal-tip">色越深 = 当天高亮块越多；点一格看那天的内容。窄屏可左右滑动看全年。</div>'),
      panel: isCreate ? calCreatePanel(rcData, S.calDay) : calDayPanel(byDay),
    }
  }

/* ---------------------------------------------------------- 文件流（v3.0） */

  /**
   * v3.0：把旧「文件流（按文档）」与「增量流（年 → 月 → 日 → 文档）」合并为一个页面：
   *   - 顶部 segmented：按文档 / 按增量（模式持久化，支持 #/files?mode=incr 深链，旧 #/incr 自动收敛）；
   *   - 按文档：排序 + 逐文档展开（沿用 v38 就地插删，不重建整个列表）；
   *   - 按增量：年 / 月两级切换 + 左侧日列表 + 右侧当日文档，不再面包屑逐层下钻；
   *     切日只重绘右侧文件面板，展开文档同样就地插删。
   * 同时修复两处旧逻辑：
   *   1) 旧增量树用全量 S.snap.blocks 构建，标签 / 主题 / 日期筛选后数字和展开内容对不上——现在统一从 filteredBlocks() 构建；
   *   2) 「全部展开 / 全部收起」旧逻辑比较 Set.size 与列表长度，筛选后残留的旧展开项会让文案和点击都错位——现在只按当前列表逐项判断。
   */
  let filesListCache = []
  let incrBlocksCache = new Map()     // v3.0：日 + 文件 → 当日块列表（渲染时一次归组，展开复用）
  let incrDayMap = new Map()          // v3.0：当前月的日节点索引（切日只重绘右栏）
  let incrDayKeysCache = []           // v3.0：当前所选日全部文档展开 key
  let incrTreeCache = null
  let calHeatScroll = null            // v2.6 年度热力滚动位置（null = 停在最右/最近）

  const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const flowModeNow = () => (S.flowMode === 'incr' ? 'incr' : 'doc')

  function dayInfo(day) {
    const [y, m, d] = String(day || '').split('-').map(Number)
    const dt = new Date(y, (m || 1) - 1, d || 1)
    const tk = views.dayKey(Date.now())
    const yk = views.dayKey(Date.now() - 86400000)
    return {
      y, m, d,
      week: WEEK_CN[dt.getDay()] || '',
      rel: day === tk ? '今天' : day === yk ? '昨天' : '',
    }
  }

  function refocusFlow(sel) {
    const root = main()
    const el = root && root.querySelector(sel)
    if (el) { try { el.focus({ preventScroll: true }) } catch (e) { el.focus() } }
  }

  function flowHeadHtml(mode, meta, docN, blockN) {
    return `<div class="flow-head">
      <div class="flow-seg" role="tablist" aria-label="文件流浏览方式">
        <button type="button" class="flow-segb${mode === 'doc' ? ' on' : ''}" data-flow-mode="doc" role="tab" aria-selected="${mode === 'doc'}">${ic('files')}<span>按文档</span><small>${docN}</small></button>
        <button type="button" class="flow-segb${mode === 'incr' ? ' on' : ''}" data-flow-mode="incr" role="tab" aria-selected="${mode === 'incr'}">${ic('incr')}<span>按增量</span><small>${blockN}</small></button>
      </div>
      <div class="flow-meta">${meta}</div>
    </div>`
  }

  function bindFlowHead() {
    main().querySelectorAll('[data-flow-mode]').forEach((b) => {
      b.onclick = () => {
        const m = b.getAttribute('data-flow-mode') === 'incr' ? 'incr' : 'doc'
        if (m === flowModeNow()) return
        go('#/files?mode=' + m)
      }
    })
  }

  /* -------- 按文档：单个文件展开 / 折叠就地插删（v38 保留，v3.0 修全局态判定） -------- */

  function toggleFileItem(path) {
    const root = main()
    if (!root) return
    let it = null
    const items = root.querySelectorAll('.fileitem')
    for (let i = 0; i < items.length; i++) {
      if (items[i].getAttribute('data-path') === path) { it = items[i]; break }
    }
    if (!it) return
    const btn = it.querySelector('.fi-toggle')
    const next = it.nextElementSibling
    const box = next && next.classList && next.classList.contains('fileblocks') ? next : null
    if (box) {
      box.remove()
      S.expandedFiles.delete(path)
      if (btn) { btn.innerHTML = ic('chev-right'); btn.classList.remove('open'); btn.setAttribute('aria-expanded', 'false') }
    } else {
      const f = filesListCache.filter((x) => x.path === path)[0]
      if (!f) return
      it.insertAdjacentHTML('afterend',
        `<div class="fileblocks">${f.blocks.map((b) => cardHtml(b, { hideSrc: true })).join('')}</div>`)
      S.expandedFiles.add(path)
      if (btn) { btn.innerHTML = ic('chev-down'); btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true') }
      markOverflowIn(it.nextElementSibling)
    }
    const gb = root.querySelector('[data-globaltoggle="files"]')
    if (gb) {
      const allOpen = filesListCache.length > 0 && filesListCache.every((f) => S.expandedFiles.has(f.path))
      gb.textContent = allOpen ? '全部收起' : '全部展开'
    }
  }

  function bindDocFlow(list) {
    const root = main()
    if (!root) return
    const allExpanded = () => list.length > 0 && list.every((f) => S.expandedFiles.has(f.path))

    root.querySelectorAll('[data-sort]').forEach((b) => {
      b.onclick = () => {
        const s = b.getAttribute('data-sort')
        if (s === S.fileSort) return
        S.fileSort = s
        store.saveFileSort(s)
        render()
      }
    })
    root.querySelectorAll('[data-globaltoggle="files"]').forEach((b) => {
      b.onclick = () => {
        if (allExpanded()) list.forEach((f) => S.expandedFiles.delete(f.path))
        else list.forEach((f) => S.expandedFiles.add(f.path))
        render()
      }
    })
    // 单个文件的展开/折叠：就地插删，不再 render()
    // 从前点一下 ▸ 会重画整个文件列表（含已展开文件里的全部卡片），
    // 移动端上就是肉眼可见的「白闪一下」。
    filesListCache = list
    root.querySelectorAll('[data-ftoggle]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        toggleFileItem(b.getAttribute('data-ftoggle'))
      }
    })
    root.querySelectorAll('.fileitem').forEach((it) => {
      it.onclick = (e) => {
        if (e.target.closest('[data-ftoggle],[data-exp],[data-doc]')) return
        toggleFileItem(it.getAttribute('data-path'))
      }
    })
    root.querySelectorAll('[data-doc]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); go('#/doc/' + encodeURIComponent(b.getAttribute('data-doc'))) }
    })
    root.querySelectorAll('[data-exp]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        const p = b.getAttribute('data-exp')
        const doc = (S.snap.docs || []).find((d) => d.path === p)
        if (!doc) { toast('本次快照未包含文档全文'); return }
        const blocks = S.snap.blocks.filter((x) => x.filePath === p)
        exp.downloadHtml(doc, blocks, { vaultName: S.snap.vaultName })
        toast('已导出：' + doc.name.replace(/\.md$/i, '') + '.html')
      }
    })
    bindCards()
  }

  /* -------- 按增量：年 / 月切换 + 日列表 + 当日文档（两级，不再面包屑） -------- */

  function buildIncrBlocks(fb) {
    const map = new Map()
    for (const b of fb) {
      const k = views.dayKey(views.blockCreatedAt(b)) + '|' + b.filePath
      let arr = map.get(k)
      if (!arr) { arr = []; map.set(k, arr) }
      arr.push(b)
    }
    for (const arr of map.values()) {
      arr.sort((x, y) => (x.lineNumber ?? 1e9) - (y.lineNumber ?? 1e9) || views.blockCreatedAt(x) - views.blockCreatedAt(y))
    }
    incrBlocksCache = map
  }

  function incrTreeFor(fb) {
    // filteredBlocks() 在筛选不变时返回同一数组引用，按其引用缓存增量树，切日 / 展开不再重扫全库
    if (incrTreeCache && incrTreeCache.arr === fb) return incrTreeCache.tree
    const tree = views.buildIncremental(fb)
    incrTreeCache = { arr: fb, tree }
    return tree
  }

  function incrFilesHtml(day, files) {
    if (!day) {
      return `<div class="empty flow-empty"><div class="big">${ic('layers')}</div><div class="t1">这个月没有新增</div><div class="t2">换个月份，或清除顶部的筛选。</div></div>`
    }
    const info = dayInfo(day)
    // buildIncremental 返回的当日文档项是 { path, name, count }（不是 drill 后的 key/label）
    incrDayKeysCache = files.map((it) => day + '|' + it.path)
    const allOpen = incrDayKeysCache.length > 0 && incrDayKeysCache.every((k) => S.expandedIncr.has(k))
    const docsSet = new Set((Array.isArray(S.snap.docs) ? S.snap.docs : []).map((d) => d.path))
    const sum = files.reduce((n, it) => n + it.count, 0)
    const rows = files.map((it) => {
      const key = day + '|' + it.path
      const open = S.expandedIncr.has(key)
      const blocks = incrBlocksCache.get(key) || []
      const body = open ? `<div class="incblocks">${blocks.map((b) => cardHtml(b, { hideSrc: true })).join('')}</div>` : ''
      const hasDoc = docsSet.has(it.path)
      return `<div class="incgroup" data-key="${esc(key)}" data-path="${esc(it.path)}">
          <button type="button" class="ig-toggle${open ? ' open' : ''}" data-itoggle="${esc(key)}" aria-label="${open ? '收起' : '展开'}高亮块" aria-expanded="${open}">${ic(open ? 'chev-down' : 'chev-right')}</button>
          <div class="ig-n">${it.count}<small>块</small></div>
          <div class="ig-main"><div class="ig-name">${esc(it.name)}</div><div class="ig-sub">${esc(it.path)}</div></div>
          ${hasDoc ? `<button type="button" class="ig-doc" data-doc="${esc(it.path)}">看全文</button>` : ''}
        </div>${body}`
    }).join('')
    return `<div class="sortbar incr-sortbar">
        <div class="incr-files-date"><b>${info.m} 月 ${info.d} 日</b><small>${info.week}${info.rel ? ' · ' + info.rel : ''} · ${files.length} 个文档 · ${sum} 块</small></div>
        <button type="button" class="globaltoggle" data-globaltoggle="incr" aria-label="展开或收起当日全部文档" aria-expanded="${allOpen}">${allOpen ? '全部收起' : '全部展开'}</button>
      </div>` + (rows || `<div class="empty flow-empty"><div class="big">${ic('layers')}</div><div class="t1">这一天没有新增</div><div class="t2">换一天看看。</div></div>`)
  }

  function renderIncrHtml(fb) {
    buildIncrBlocks(fb)
    const tree = incrTreeFor(fb)
    const years = tree.map((y) => y.year)
    if (!years.length) {
      return {
        html: `<div class="flow-incr"><div class="empty flow-empty"><div class="big">${ic('layers')}</div><div class="t1">当前筛选下没有新增块</div><div class="t2">清除顶部的标签 / 日期 / 主题筛选，或换一份快照。</div></div></div>`,
        meta: '暂无可统计的新增',
      }
    }
    const year = years.includes(S.incrYear) ? S.incrYear : years[0]
    const yNode = tree.find((y) => y.year === year)
    const monthMap = new Map((yNode.months || []).map((m) => [m.month, m]))
    let month = (S.incrMonth && monthMap.has(S.incrMonth)) ? S.incrMonth : (yNode.months[0] ? yNode.months[0].month : '')
    if (!month) month = `${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
    const mNode = monthMap.get(month) || null
    const days = mNode ? mNode.days : []
    const dayKeys = days.map((d) => d.day)
    const day = dayKeys.includes(S.incrDay) ? S.incrDay : (dayKeys[0] || '')
    S.incrYear = year
    S.incrMonth = month
    S.incrDay = day
    incrDayMap = new Map(days.map((d) => [d.day, d]))

    const yearBtns = tree.map((y) =>
      `<button type="button" class="incr-ybtn${y.year === year ? ' on' : ''}" data-incr-year="${esc(y.year)}" aria-pressed="${y.year === year}">${esc(y.year)} 年<b>${y.count}</b></button>`).join('')
    const monthNum = parseInt(month.slice(5), 10) || 1
    const monthBtns = Array.from({ length: 12 }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`
      const node = monthMap.get(key)
      const n = node ? node.count : 0
      const on = key === month
      return `<button type="button" class="incr-mbtn${on ? ' on' : ''}" data-incr-month="${key}" aria-pressed="${on}" ${n ? '' : 'disabled'}>${i + 1}月<b>${n || '·'}</b></button>`
    }).join('')
    const dayBtns = days.map((d) => {
      const info = dayInfo(d.day)
      const on = d.day === day
      return `<button type="button" class="incr-day${on ? ' on' : ''}" data-incr-day="${esc(d.day)}" aria-pressed="${on}" aria-current="${on ? 'true' : 'false'}">
          <span class="id-d">${info.d}</span>
          <span class="id-main"><b>${info.week}${info.rel ? ' · ' + info.rel : ''}</b><small>${info.m} 月 · ${d.files.length} 个文档</small></span>
          <span class="id-n">${d.count}<small>块</small></span>
        </button>`
    }).join('')
    const files = (day && incrDayMap.get(day) ? incrDayMap.get(day).files : []) || []
    const html = `<div class="flow-incr">
      <div class="incr-nav">
        <div class="incr-years" role="group" aria-label="选择年份">${yearBtns}</div>
        <div class="incr-months" role="group" aria-label="选择月份">${monthBtns}</div>
      </div>
      <div class="incr-summary">
        <span><b>${esc(year)} 年 ${monthNum} 月</b> · ${days.length} 天有新增 · 共 <b>${mNode ? mNode.count : 0}</b> 块</span>
        <span class="incr-summary-tip">${days.length ? '左侧选一天，右侧看当天文档；点文档展开当日高亮块' : ''}</span>
      </div>
      <div class="incr-layout">
        <aside class="incr-days" aria-label="按日选择">
          <div class="incr-days-h"><span>新增日期</span><small>${days.length} 天</small></div>
          <div class="incr-day-list" role="group" aria-label="${esc(month)} 新增日期">${dayBtns}</div>
        </aside>
        <section class="incr-files" data-incr-panel aria-label="当日文档">${incrFilesHtml(day, files)}</section>
      </div>
    </div>`
    return { html, meta: `${year} 年 ${monthNum} 月 · ${mNode ? mNode.count : 0} 块新增` }
  }

  function setIncrFileOpen(g, open) {
    const key = g.getAttribute('data-key')
    const btn = g.querySelector('.ig-toggle')
    const next = g.nextElementSibling
    const box = next && next.classList && next.classList.contains('incblocks') ? next : null
    if (open) {
      if (box) return
      const blocks = incrBlocksCache.get(key) || []
      g.insertAdjacentHTML('afterend', `<div class="incblocks">${blocks.map((b) => cardHtml(b, { hideSrc: true })).join('')}</div>`)
      S.expandedIncr.add(key)
      if (btn) { btn.innerHTML = ic('chev-down'); btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true') }
      markOverflowIn(g.nextElementSibling)
    } else {
      if (box) box.remove()
      S.expandedIncr.delete(key)
      if (btn) { btn.innerHTML = ic('chev-right'); btn.classList.remove('open'); btn.setAttribute('aria-expanded', 'false') }
    }
  }

  function syncIncrGlobalToggle() {
    const root = main()
    const gt = root && root.querySelector('[data-globaltoggle="incr"]')
    if (!gt) return
    const allOpen = incrDayKeysCache.length > 0 && incrDayKeysCache.every((k) => S.expandedIncr.has(k))
    gt.textContent = allOpen ? '全部收起' : '全部展开'
    gt.setAttribute('aria-expanded', allOpen ? 'true' : 'false')
  }

  function toggleIncrFile(key) {
    const root = main()
    if (!root) return
    let g = null
    const groups = root.querySelectorAll('.incgroup')
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].getAttribute('data-key') === key) { g = groups[i]; break }
    }
    if (!g) return
    setIncrFileOpen(g, !S.expandedIncr.has(key))
    syncIncrGlobalToggle()
  }

  function toggleAllIncr() {
    const root = main()
    if (!root) return
    const keys = incrDayKeysCache.slice()
    if (!keys.length) return
    const allOpen = keys.every((k) => S.expandedIncr.has(k))
    root.querySelectorAll('.incgroup').forEach((g) => {
      if (keys.indexOf(g.getAttribute('data-key')) >= 0) setIncrFileOpen(g, !allOpen)
    })
    syncIncrGlobalToggle()
  }

  function bindIncrPanel() {
    const root = main()
    if (!root) return
    const panel = root.querySelector('[data-incr-panel]')
    if (!panel) return
    const gt = panel.querySelector('[data-globaltoggle="incr"]')
    if (gt) gt.onclick = (e) => { e.stopPropagation(); toggleAllIncr() }
    panel.querySelectorAll('[data-itoggle]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        toggleIncrFile(b.getAttribute('data-itoggle'))
      }
    })
    panel.querySelectorAll('.incgroup').forEach((g) => {
      g.onclick = (e) => {
        if (e.target.closest('[data-itoggle],[data-doc]')) return
        toggleIncrFile(g.getAttribute('data-key'))
      }
    })
    panel.querySelectorAll('[data-doc]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); go('#/doc/' + encodeURIComponent(b.getAttribute('data-doc'))) }
    })
    bindCards()
  }

  function bindIncrFlow() {
    const root = main()
    if (!root) return
    root.querySelectorAll('[data-incr-year]').forEach((b) => {
      b.onclick = () => {
        const y = b.getAttribute('data-incr-year')
        if (y === S.incrYear) return
        S.incrYear = y
        S.incrMonth = ''
        S.incrDay = ''
        render()
        refocusFlow(`[data-incr-year="${y}"]`)
      }
    })
    root.querySelectorAll('[data-incr-month]').forEach((b) => {
      b.onclick = () => {
        const m = b.getAttribute('data-incr-month')
        if (b.disabled || m === S.incrMonth) return
        S.incrMonth = m
        S.incrDay = ''
        render()
        refocusFlow(`[data-incr-month="${m}"]`)
      }
    })
    // 切日只重绘右侧面板：不重建年 / 月 / 日导航，焦点和滚动位置都不丢
    root.querySelectorAll('[data-incr-day]').forEach((b) => {
      b.onclick = () => {
        const day = b.getAttribute('data-incr-day')
        if (!day || day === S.incrDay) return
        S.incrDay = day
        root.querySelectorAll('[data-incr-day]').forEach((x) => {
          const on = x.getAttribute('data-incr-day') === day
          x.classList.toggle('on', on)
          x.setAttribute('aria-pressed', on ? 'true' : 'false')
          x.setAttribute('aria-current', on ? 'true' : 'false')
        })
        const panel = root.querySelector('[data-incr-panel]')
        if (!panel) return
        const dn = incrDayMap.get(day)
        panel.innerHTML = incrFilesHtml(day, (dn && dn.files) || [])
        bindIncrPanel()
      }
    })
    bindIncrPanel()
    // 桌面端日列表限高内滚：内容超出时底部加渐隐，提示下面还有日期（窄屏横向滑动不需要）
    const dayList = root.querySelector('.incr-day-list')
    if (dayList) dayList.classList.toggle('is-fade', dayList.scrollHeight > dayList.clientHeight + 2)
  }

  function renderFiles() {
    const mode = flowModeNow()
    const fb = filteredBlocks()
    let list = views.buildFileFlow(S.snap.files || [], fb, S.fileSort)
    // v3.0：徽标数一律用「当前筛选后」的块数（不只单标签 tagFilter，还覆盖多选标签 / 主题 / 日期 / 归档），
    // 否则筛选后会出现「有文件行、点开 0 张卡」或排序仍按全量块数的错位。
    list.forEach((f) => { f.blockCount = f.blocks.length })
    list = list.filter((f) => f.blockCount > 0)

    if (mode === 'incr') {
      const inc = renderIncrHtml(fb)
      main().innerHTML = flowHeadHtml('incr', inc.meta, list.length, fb.length) + inc.html
      bindFlowHead()
      bindIncrFlow()
      return
    }

    const docsSet = new Set((Array.isArray(S.snap.docs) ? S.snap.docs : []).map((d) => d.path))
    const total = list.reduce((n, f) => n + f.blockCount, 0)
    const allOpen = list.length > 0 && list.every((f) => S.expandedFiles.has(f.path))
    const sortbar = `<div class="sortbar">${views.FILE_SORTS.map((s) =>
      `<button type="button" data-sort="${s.key}" class="${S.fileSort === s.key ? 'on' : ''}" aria-pressed="${S.fileSort === s.key}">${s.label}</button>`).join('')}` +
      `<button type="button" class="globaltoggle" data-globaltoggle="files" ${list.length ? '' : 'hidden'}>${allOpen ? '全部收起' : '全部展开'}</button></div>`

    const items = list.map((f) => {
      const open = S.expandedFiles.has(f.path)
      const docForFile = docsSet.has(f.path)
      const blocksHtml = open
        ? `<div class="fileblocks">${f.blocks.map((b) => cardHtml(b, { hideSrc: true })).join('')}</div>` : ''
      return `<div class="fileitem" data-path="${esc(f.path)}">
        <button type="button" class="fi-toggle${open ? ' open' : ''}" data-ftoggle="${esc(f.path)}" aria-label="${open ? '收起' : '展开'}高亮块" aria-expanded="${open}">${ic(open ? 'chev-down' : 'chev-right')}</button>
        <div class="fi-n">${f.blockCount}<small>块</small></div>
        <div class="fi-main">
          <div class="fi-name">${esc(f.name)}</div>
          <div class="fi-sub">${f.wordCount} 字 · 改 ${esc(String(views.fmtDate(f.mtime)).slice(5))}${f.ctime && f.ctime !== f.mtime ? ` · 建 ${esc(String(views.fmtDate(f.ctime)).slice(5))}` : ''}</div>
        </div>
        ${docForFile ? `<button type="button" class="fi-exp" data-exp="${esc(f.path)}">导出</button>` : ''}
        ${docForFile ? `<button type="button" class="fi-doc" data-doc="${esc(f.path)}">看全文</button>` : ''}
      </div>${blocksHtml}`
    }).join('')

    const body = `<div class="flow-doc">${sortbar}${items || `<div class="empty flow-empty"><div class="big">${ic('folder')}</div><div class="t1">没有文件</div><div class="t2">换一个文件夹，或先读入一份快照。</div></div>`}</div>`
    main().innerHTML = flowHeadHtml('doc', `共 ${list.length} 篇文档 · ${total} 块`, list.length, fb.length) + body
    bindFlowHead()
    bindDocFlow(list)
  }

    /* ---------------------------------------------------------- 文档分页 */

  function renderDocs() {
    const docs = Array.isArray(S.snap.docs) ? S.snap.docs : []
    const keep = filteredDocPaths()
    const list = docs.filter((d) => !S.tagFilter || keep.has(d.path))
    const byPath = new Map()
    for (const b of filteredBlocks()) {
      if (!byPath.has(b.filePath)) byPath.set(b.filePath, [])
      byPath.get(b.filePath).push(b)
    }
    const q = String(S.docQuery || '').trim()
    const ql = q.toLowerCase()
    let shownN = 0
    const items = list.map((d) => {
      const blocks = byPath.get(d.path) || []
      const first = blocks[0]
      const textPreview = first ? '' : String(d.text || '').split('\n').map((s) => s.replace(/^#+\s*/, '').replace(/\^hl-[\w-]+\s*$/, '').trim()).filter((s) => s && !s.startsWith('---'))[0] || ''
      const preview = first ? (first.content || '') : textPreview
      const tags = first ? Array.from(new Set(blocks.flatMap((b) => b.tags || []))).slice(0, 5) : (Array.isArray(d.tags) ? d.tags.slice(0, 3) : [])
      const hay = `${d.name || ''} ${d.path || ''} ${tags.map((t) => '#' + t).join(' ')} ${(blocks.length ? blocks.map((b) => String(b.content || '')).join(' ') : String(d.text || '')).slice(0, 360)}`.toLowerCase()
      const hide = ql && hay.indexOf(ql) < 0
      if (!hide) shownN++
      const wc = Number(d.textLength) || Number(d.excerptChars) || (d.text ? String(d.text).replace(/\s+/g, '').length : 0)
      return `<div class="doccard${hide ? ' lib-hide' : ''}" data-path="${esc(d.path)}" data-search="${esc(hay)}">
        <div class="dc-head">
          <div class="dc-name">${esc(String(d.name || d.path).replace(/\.md$/i, ''))}</div>
          <div class="dc-meta">${blocks.length} 块 · ${wc} 字 · 改 ${esc(views.fmtDate(d.mtime))}</div>
        </div>
        ${preview ? `<div class="dc-prev">${esc(preview.length > 120 ? preview.slice(0, 120) + '…' : preview)}</div>` : '<div class="dc-prev muted">（该文档无高亮块正文）</div>'}
        <div class="dc-tags">${tags.map((t) => tagPill(t)).join('')}</div>
      </div>`
    }).join('')

    const countTxt = (n) => `共 ${n}${q ? ' / ' + list.length : ''} 篇文档${S.tagFilter ? '（已按标签筛选）' : ''} · 点击进入逐行渲染，不显示源码`
    main().innerHTML = `<div class="docs-head">
        <label class="lib-search docs-search">
          <span class="lib-search-ico">${ic('search')}</span>
          <input type="search" data-doc-search placeholder="搜文档：标题 / 路径 / 正文片段 / 标签" value="${esc(q)}" aria-label="搜索文档" autocomplete="off" spellcheck="false">
          <button type="button" class="lib-search-x" data-doc-clear aria-label="清空文档搜索" ${q ? '' : 'hidden'}>×</button>
        </label>
        <span class="docs-count" data-doc-count>${countTxt(shownN)}</span>
      </div>` +
      (items
        ? `<div class="docs-list">${items}</div><div class="lib-search-empty" data-doc-empty ${q && !shownN ? '' : 'hidden'}>没有匹配“${esc(q)}”的文档${S.tagFilter ? '（当前已按标签筛选）' : ''}</div>`
        : `<div class="empty"><div class="big">${ic('doc')}</div><div class="t1">没有文档</div><div class="t2">这份快照里没有带全文的文档。</div></div>`)

    const inp = main().querySelector('[data-doc-search]')
    const applyDocSearch = () => {
      const val = String(S.docQuery || '').trim().toLowerCase()
      const raw = String(S.docQuery || '').trim()
      let n = 0
      main().querySelectorAll('.doccard').forEach((c) => {
        const hit = !val || (c.getAttribute('data-search') || '').indexOf(val) >= 0
        c.classList.toggle('lib-hide', !hit)
        if (hit) n++
      })
      const cnt = main().querySelector('[data-doc-count]')
      if (cnt) cnt.textContent = `共 ${n}${raw ? ' / ' + list.length : ''} 篇文档${S.tagFilter ? '（已按标签筛选）' : ''} · 点击进入逐行渲染，不显示源码`
      const emp = main().querySelector('[data-doc-empty]')
      if (emp) { emp.hidden = !raw || n > 0; emp.textContent = `没有匹配“${raw}”的文档${S.tagFilter ? '（当前已按标签筛选）' : ''}` }
      const clr = main().querySelector('[data-doc-clear]')
      if (clr) clr.hidden = !raw
    }
    if (inp) {
      inp.addEventListener('input', () => { S.docQuery = inp.value; applyDocSearch() })
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); if (S.docQuery) { S.docQuery = ''; inp.value = ''; applyDocSearch(); inp.focus() } }
      })
    }
    const clrBtn = main().querySelector('[data-doc-clear]')
    if (clrBtn) clrBtn.addEventListener('click', () => { S.docQuery = ''; if (inp) { inp.value = ''; inp.focus() } applyDocSearch() })
    main().querySelectorAll('.doccard').forEach((c) => {
      c.onclick = () => go('#/doc/' + encodeURIComponent(c.getAttribute('data-path')))
    })
    fitExcerpts()
  }

  /**
   * 摘要按「完整行」收敛（v23 · 用户反馈：文档库的摘要是"直接截断"，第 3 行只剩半截）。
   *
   * 根因不是 `-webkit-line-clamp` 写错，而是它**不可靠**：
   *   · 行的实际高度 = font-size × line-height = 13.5 × 1.62 = 21.87px（小数）；
   *   · clamp 把高度按 3 行算成 65.58px，安卓 WebView 上字形按整数像素落位，
   *     第三行就会被 overflow:hidden 从中间切断，而且部分 WebView 根本不画省略号。
   * 于是会出现"刀切"观感：没有 …，最后一行只剩上半截。
   *
   * 解法：不跟浏览器赌 clamp —— 量一次，超了就用二分把文字收敛到「刚好装得下 + …」。
   * 这样任何字体 / 任何 line-height 下，最后一行都是完整的，省略号一定在可视区内。
   */
  function fitExcerpts() {
    const els = main().querySelectorAll('.dc-prev, .fi-snip')
    for (const el of els) {
      // jsdom 里 clientHeight 恒为 0 → 直接跳过，回归脚本不受影响
      if (!el.clientHeight || el.scrollHeight <= el.clientHeight + 1) continue
      const full = el.textContent || ''
      let lo = 0
      let hi = full.length
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        el.textContent = full.slice(0, mid) + '…'
        if (el.scrollHeight <= el.clientHeight + 1) lo = mid
        else hi = mid - 1
      }
      // 收尾去掉「… 前面刚好断在标点」的丑相
      el.textContent = full.slice(0, lo).replace(/[，、；：,;:\s]+$/, '') + '…'
    }
  }

  /* ------------------------------------------------------------ 统计视图 */

  /* ---------------------------------------------------------- 统计图表辅助 */

  function niceMax(v) {
    if (v <= 0) return 1
    const exp = Math.floor(Math.log10(v))
    const base = Math.pow(10, exp)
    const f = v / base
    const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10
    return nf * base
  }
  function fmtK(n) {
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万'
    return String(n)
  }

  // 本周/上周「每日高亮字数」序列（周一起，本周未来天为 null）
  function weeklyWordSeries(blocks) {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const dow = (today.getDay() + 6) % 7
    const curMon = new Date(today); curMon.setDate(today.getDate() - dow)
    const lastMon = new Date(curMon); lastMon.setDate(curMon.getDate() - 7)
    const dayChars = {}
    for (const b of blocks) {
      const k = views.dayKey(views.blockCreatedAt(b))
      dayChars[k] = (dayChars[k] || 0) + (b.content || '').replace(/\s/g, '').length
    }
    const series = (mon) => {
      const arr = []
      for (let d = 0; d < 7; d++) {
        const day = new Date(mon); day.setDate(mon.getDate() + d)
        arr.push(dayChars[views.dayKey(day.getTime())] || 0)
      }
      return arr
    }
    const thisWeek = series(curMon)
    const lastWeek = series(lastMon)
    for (let d = dow + 1; d < 7; d++) thisWeek[d] = null
    const elapsed = thisWeek.filter((v) => v != null)
    const avgThis = elapsed.length ? Math.round(elapsed.reduce((a, b) => a + b, 0) / elapsed.length) : 0
    return { thisWeek, lastWeek, avgThis }
  }

  // 折线图 SVG：本周/上周双线 + 本周日均虚线，hover 显示数值，无数字遮挡
  function lineChartSvg(wr) {
    const W = 660, H = 260, pl = 46, pr = 14, pt = 16, pb = 36
    const iw = W - pl - pr, ih = H - pt - pb
    const xs = (i) => pl + iw * (i / 6)
    const rawMax = Math.max(1, ...wr.thisWeek.filter((v) => v != null), ...wr.lastWeek)
    const ymax = niceMax(rawMax)
    const ys = (v) => pt + ih - (v / ymax) * ih
    const wd = ['一', '二', '三', '四', '五', '六', '日']
    const ticks = 4
    let grid = '', yl = ''
    for (let t = 0; t <= ticks; t++) {
      const v = ymax * t / ticks, y = ys(v)
      grid += `<line x1="${pl}" y1="${y}" x2="${W - pr}" y2="${y}" class="ln-grid"/>`
      yl += `<text x="${pl - 8}" y="${y + 3}" text-anchor="end" class="ln-yl">${fmtK(v)}</text>`
    }
    let xl = ''
    for (let i = 0; i < 7; i++) xl += `<text x="${xs(i)}" y="${H - pb + 18}" text-anchor="middle" class="ln-xl">${wd[i]}</text>`
    const pts = (arr) => arr.map((v, i) => v == null ? null : `${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).filter(Boolean).join(' ')
    const mk = (arr, cls) => arr.map((v, i) => v == null ? null : `<circle cx="${xs(i).toFixed(1)}" cy="${ys(v).toFixed(1)}" r="3.4" class="${cls}"><title>${wd[i]} · ${fmtK(v)} 字</title></circle>`).filter(Boolean).join('')
    const ay = ys(wr.avgThis)
    return `<svg viewBox="0 0 ${W} ${H}" class="ln" preserveAspectRatio="xMidYMid meet">
      ${grid}${yl}
      ${wr.avgThis ? `<line x1="${pl}" y1="${ay.toFixed(1)}" x2="${W - pr}" y2="${ay.toFixed(1)}" class="ln-avg"/><text x="${W - pr}" y="${(ay - 5).toFixed(1)}" text-anchor="end" class="ln-avg-l">本周日均 ≈ ${fmtK(wr.avgThis)}</text>` : ''}
      <polyline points="${pts(wr.lastWeek)}" class="ln-last"/>
      <polyline points="${pts(wr.thisWeek)}" class="ln-this"/>
      ${mk(wr.lastWeek, 'ln-dot-last')}${mk(wr.thisWeek, 'ln-dot-this')}
      ${xl}
    </svg>`
  }

  /* --------------------------------------------------- 趋势折线组（v24） */

  /**
   * 近 N 天的每日新增 + 累计。
   * 为什么两条都画：新增看"这几天有没有在记"，累计看"总量在涨还是在停"——
   * 单看一条都会误判（比如最近狂补旧笔记，新增很高但累计斜率不变）。
   */
  function daySeries(blocks, N) {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const from = new Date(today); from.setDate(today.getDate() - (N - 1))
    const count = new Map()
    let before = 0
    for (const b of blocks) {
      const ms = views.blockCreatedAt(b)
      if (!ms) continue
      const k = views.dayKey(ms)
      if (k < views.dayKey(from.getTime())) { before++; continue }
      count.set(k, (count.get(k) || 0) + 1)
    }
    const days = []
    let acc = before
    for (let i = 0; i < N; i++) {
      const d = new Date(from); d.setDate(from.getDate() + i)
      const k = views.dayKey(d.getTime())
      const n = count.get(k) || 0
      acc += n
      days.push({ k, n, acc })
    }
    return days
  }

  /** 回复趋势：每天几条、当天的平均原创占比（没有回复的日子留空，不要连成假线） */
  function replySeries(N) {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const from = new Date(today); from.setDate(today.getDate() - (N - 1))
    const map = new Map()
    for (const r of store.loadReplies()) {
      const k = views.dayKey(r.ts)
      if (k < views.dayKey(from.getTime())) continue
      const cur = map.get(k) || { n: 0, own: 0 }
      cur.n++
      cur.own += Number(r.ownRatio) || 0
      map.set(k, cur)
    }
    const days = []
    for (let i = 0; i < N; i++) {
      const d = new Date(from); d.setDate(from.getDate() + i)
      const k = views.dayKey(d.getTime())
      const v = map.get(k)
      days.push({ k, n: v ? v.n : 0, own: v ? Math.round(v.own / v.n * 100) : null })
    }
    return days
  }

  /**
   * 小型折线（无库，纯 SVG）。
   * 点上的透明大圆是给手指的（r=6），不是给眼睛的——手机上 2px 的点根本点不中。
   */
  function sparkSvg(series, opt) {
    const o = opt || {}
    const n = series.length
    if (!n) return ''
    const W = 320, H = o.h || 82, pl = 4, pr = 4, pt = 12, pb = 15
    const iw = W - pl - pr, ih = H - pt - pb
    const vals = series.map((p) => (p.v == null ? null : p.v))
    const real = vals.filter((v) => v != null)
    if (!real.length && o.emptyText !== false) return ''
    // v39：支持「截断纵轴」。累计块数 331→334 用 0 作基线时是一条死平的线，
    // 看着像没涨；给它一个 min 后变化可见，但必须把上下界都标出来，不能骗人。
    const lo = o.min != null ? Math.min(o.min, Math.min.apply(null, real)) : 0
    const max = Math.max(lo + 1, o.max != null ? o.max : Math.max.apply(null, real.concat([lo])))
    const X = (i) => pl + (n > 1 ? iw * i / (n - 1) : iw / 2)
    const Y = (v) => pt + ih - ih * ((v - lo) / (max - lo))
    // 逐段连：遇到 null 断开，别把「那天没数据」画成 0（0 和"没记录"是两件事）
    let line = ''
    let run = []
    const flush = () => {
      if (run.length > 1) line += `<polyline points="${run.join(' ')}" class="sp-line"/>`
      else if (run.length === 1) line += `<circle cx="${run[0].split(',')[0]}" cy="${run[0].split(',')[1]}" r="1.6" class="sp-dot"/>`
      run = []
    }
    series.forEach((p, i) => {
      if (vals[i] == null) { flush(); return }
      run.push(`${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`)
    })
    flush()
    const dots = series.map((p, i) => (vals[i] == null ? '' :
      `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="6" class="sp-hit" data-day="${esc(p.k)}"><title>${esc(p.k)}${o.unit ? ' · ' + (o.fmt ? o.fmt(p.v) : p.v) + o.unit : ''}</title></circle>`)).join('')
    const kd = (k) => k.slice(5).replace('-', '/')
    const lastI = series.map((p, i) => (vals[i] == null ? -1 : i)).filter((i) => i >= 0).pop()
    // 末端数值标签与右上角最大值标签会撞在一起（累计曲线末点=最大值的常态），
    // 撞了就是「3#3」这种叠字 —— 数值相同就只留最大值那个。
    const lastTag = (lastI != null && o.showLast && vals[lastI] !== max)
      ? `<text x="${X(lastI).toFixed(1)}" y="${(Y(vals[lastI]) - 6).toFixed(1)}" text-anchor="middle" class="sp-last">${o.fmt ? o.fmt(vals[lastI]) : vals[lastI]}</text>`
      : ''
    return `<svg viewBox="0 0 ${W} ${H}" class="spark" preserveAspectRatio="none" aria-hidden="true">
      <line x1="${pl}" y1="${pt + ih}" x2="${W - pr}" y2="${pt + ih}" class="sp-base"/>
      <line x1="${pl}" y1="${(pt + ih) / 2 + pt / 2}" x2="${W - pr}" y2="${(pt + ih) / 2 + pt / 2}" class="sp-mid"/>
      ${line}${dots}
      <text x="${pl}" y="${H - 3}" class="sp-xl">${esc(kd(series[0].k))}</text>
      <text x="${W - pr}" y="${H - 3}" text-anchor="end" class="sp-xl">${esc(kd(series[n - 1].k))}</text>
      <text x="${W - pr}" y="${pt - 3}" text-anchor="end" class="sp-max">${o.fmtY ? o.fmtY(max) : max}</text>
      ${lo > 0 ? `<text x="${pl}" y="${pt - 3}" text-anchor="start" class="sp-max">${o.fmtY ? o.fmtY(lo) : lo}</text>` : ''}
      ${lastTag}
    </svg>`
  }

  /**
   * 统计页「趋势」一节：三张小图 + 四个数字。
   * 这一节回答的是用户原话里那句「我有没有在进步」——所以必须有原创占比，
   * 光看块数涨只是"存得多"，不代表"用得上"。
   */
  function trendSection(blocks, N) {
    const days = daySeries(blocks, N)
    const accBefore = days.length ? days[0].acc - days[0].n : 0
    const accAfter = days.length ? days[days.length - 1].acc : 0
    const newSer = days.map((d) => ({ k: d.k, v: d.n }))
    const accSer = days.map((d) => ({ k: d.k, v: d.acc }))
    const rep = replySeries(N)
    const hasReply = rep.some((d) => d.n > 0)
    const ownSer = rep.map((d) => ({ k: d.k, v: d.own }))
    const newSum = days.reduce((a, d) => a + d.n, 0)
    const firstB = blocks.reduce((m, b) => {
      const ms = views.blockCreatedAt(b)
      return ms && (!m || ms < m) ? ms : m
    }, 0)
    const lastB = blocks.reduce((m, b) => {
      const ms = views.blockCreatedAt(b)
      return ms && ms > m ? ms : m
    }, 0)
    const archPct = blocks.length ? Math.round(store.archiveCount() / blocks.length * 100) : 0
    const replies = store.loadReplies()
    const avgOwn = replies.length
      ? Math.round(replies.reduce((a, r) => a + (Number(r.ownRatio) || 0), 0) / replies.length * 100)
      : 0

    const card = (title, sub, svg, empty) => `<div class="sp-card">
        <div class="sp-h"><span class="sp-t">${esc(title)}</span><span class="sp-s">${esc(sub || '')}</span></div>
        ${svg || `<div class="sp-empty">${esc(empty || '这段时间没有数据')}</div>`}
      </div>`

    return `<div class="st-sec"><div class="st-sec-h">趋势 · 近 ${N} 天
        <span class="st-seg"><button class="st-segb${N === 30 ? ' on' : ''}" data-trend="30">30 天</button><button class="st-segb${N === 90 ? ' on' : ''}" data-trend="90">90 天</button></span></div>
      <div class="st-kpis st-kpis4">
        <div class="st-kpi"><b>${newSum}</b><span>近 ${N} 天新增</span></div>
        <div class="st-kpi"><b>${firstB ? esc(views.dayKey(firstB).slice(2)) : '—'}</b><span>最早一条</span></div>
        <div class="st-kpi"><b>${lastB ? esc(views.dayKey(lastB).slice(2)) : '—'}</b><span>最近一条</span></div>
        <div class="st-kpi"><b>${archPct}%</b><span>归档占比</span></div>
      </div>
      ${card('累计块数', `${accBefore} → ${accAfter} 块 · 纵轴自 ${accBefore} 起`, sparkSvg(accSer, { showLast: true, min: accBefore }), '')}
      ${card('每日新增', `合计 ${newSum} 块`, sparkSvg(newSer, { showLast: true }))}
      ${hasReply
        ? card('回复原创占比', `平均 ${avgOwn}% · ${replies.length} 条`, sparkSvg(ownSer, { max: 100, unit: '%', fmtY: (v) => v + '%', showLast: true, fmt: (v) => v + '%' }), '')
        : `<div class="sp-card"><div class="sp-h"><span class="sp-t">回复原创占比</span><span class="sp-s">还没用过「回复」</span></div>
            <div class="sp-empty">把发出去的回复贴进「回复」视图，这里就会出现「你自己说了多少」的曲线。</div></div>`}
      <div class="muted st-note">点折线上的点 = 只看那天的块（和日历、侧栏热力图是同一套筛选）。</div>
    </div>`
  }

  /**
   * 统计页「主题趋势」：多系列折线（v25）
   *
   * 为什么是主题，不是标签：主题是有限的几类（一般 3–6 个），
   * 正好画成几条线互相比较；标签动辄几十个，画出来就是一团毛线。
   * 这一节回答的是「我以前在记什么，现在在记什么」——结构变化比总量更能说明问题。
   */
  function themeTrendSection(blocks) {
    const gran = S.trendGran === 'quarter' ? 'quarter' : 'month'
    const mode = S.trendMode === 'ratio' ? 'ratio' : 'count'
    const n = gran === 'quarter' ? 8 : 12
    const data = linechart.build({
      blocks, gran, n, mode,
      tsOf: (b) => views.blockCreatedAt(b),
      themeOf: (b) => b.theme || '',
      maxSeries: 5,
    })
    const focus = S.trendFocus && data.series.some((s) => s.name === S.trendFocus) ? S.trendFocus : ''

    const head = `<div class="st-sec-h">主题趋势 · 近 ${n} ${gran === 'quarter' ? '个季度' : '个月'}
        <span class="st-seg"><button class="st-segb${gran === 'month' ? ' on' : ''}" data-gran="month">月</button><button class="st-segb${gran === 'quarter' ? ' on' : ''}" data-gran="quarter">季</button></span></div>`

    if (data.empty) {
      return `<div class="st-sec">${head}
        <div class="sp-card"><div class="sp-empty">这段时间没有高亮块，画不出趋势。<br>去「时间流」翻几条，或者换更长的区间看。</div></div></div>`
    }
    if (!data.series.length) {
      return `<div class="st-sec">${head}
        <div class="sp-card"><div class="sp-empty">这段时间的块都没有写主题，先按主题分组才能画这张图。</div></div></div>`
    }

    // 占比模式下，样本太少的期画出来是假信号（1 块 = 100%），要说明白
    const tinyNote = mode === 'ratio' && data.tiny && data.tiny.length
      ? `当期少于 ${data.ratioMin} 块的 ${data.tiny.length} 个时间点没有画（${data.tiny.map((i) => data.periods[i].label).join('、')}）——样本太小的占比会失真。`
      : ''

    return `<div class="st-sec">${head}
      <div class="tt-card">
        <div class="tt-legend">${linechart.legendHtml(data, focus)}</div>
        ${linechart.svgOf(data, { focus })}
        <div class="ttp" id="ttp" hidden role="dialog" aria-label="数据点详情"></div>
        <div class="tt-foot">
          <span class="muted">${focus ? '只看「' + esc(focus) + '」' : (mode === 'ratio' ? '点图例看具体百分比' : '点图例只看一条')}</span>
          <span class="st-seg"><button class="st-segb${mode === 'count' ? ' on' : ''}" data-tmode="count">块数</button><button class="st-segb${mode === 'ratio' ? ' on' : ''}" data-tmode="ratio">占比</button></span>
        </div>
      </div>
      <div class="muted st-note">点线上的点 → 看这一${gran === 'quarter' ? '季' : '个月'}的数值，再决定「只看这批」还是「看这个主题的全部」。占比 = 该主题占当期全部高亮块的比例（跨主题比较用这个，不用块数）。${tinyNote ? '<br>' + esc(tinyNote) : ''}</div>
    </div>`
  }

  /* ------------------------------------------ 折线数据点 → 数值气泡（v28）
   * 为什么要气泡，而不是像 v25 那样「点一下直接跳走」：
   *   ① 热区只有 18px，手指点歪是常态，跳走之后还得手动回来；
   *   ② 光看折线只知道"这期高"，不知道"高多少、占多少"，
   *      而这两个数恰恰决定我要不要真去翻这批卡。
   * 所以：点 → 先看数值，再选「只看这批」或「该主题全部」。
   */
  function hideTrendPop() {
    const p = $('ttp')
    if (!p) return
    p.hidden = true
    p.dataset.sig = ''
    const on = main() && main().querySelector('.tl-hit.on')
    if (on) on.classList.remove('on')
  }

  function showTrendPop(circle) {
    const pop = $('ttp')
    if (!pop) return
    const card = pop.closest('.tt-card')
    const key = circle.getAttribute('data-key') || ''
    const name = circle.getAttribute('data-name') || ''
    // 再点同一个点 = 收起（同一个点连点两下不该跳两次）
    if (!pop.hidden && pop.dataset.sig === key + '|' + name) { hideTrendPop(); return }

    const unit = circle.getAttribute('data-unit') === '%' ? '%' : '块'
    const v = Number(circle.getAttribute('data-v')) || 0
    const total = Number(circle.getAttribute('data-total')) || 0
    const other = name === linechart.OTHER
    const pct = (unit === '块' && total) ? Math.round(v / total * 100) : 0
    // 文案只留一个「当期共 N 块」：原来「占当期 23% · 当期共 120 块」在一行里
    // 撑到 195px 宽，412 屏上几乎是半块屏，把折线全盖住了。
    const sub = unit === '%' ? '' : (total ? `占 ${pct}%` : '')

    pop.dataset.sig = key + '|' + name
    pop.dataset.from = circle.getAttribute('data-period') || ''
    pop.dataset.to = circle.getAttribute('data-to') || ''
    // 「其他」是几个主题合并出来的，筛不了 → 不把名字写进 dataset，按钮也禁用
    pop.dataset.name = other ? '' : name
    pop.innerHTML = `<button class="ttp-x" id="ttp-x" aria-label="关闭">${ic('close')}</button>
      <div class="ttp-h"><b>${esc(key)}</b><span class="ttp-n">${esc(name)}</span></div>
      <div class="ttp-v"><b>${v}${unit}</b>${sub ? `<span class="ttp-sub">${esc(sub)}</span>` : ''}</div>
      ${total ? `<div class="ttp-meta">当期共 ${total} 块</div>` : ''}
      ${other
        ? `<div class="ttp-note">「其他」是几个小主题合并的，没法单独筛</div>`
        : `<div class="ttp-ops">
             <button class="mini ttp-go" data-ttp="both">只看这批 ›</button>
             <button class="mini" data-ttp="theme">该主题全部</button>
           </div>`}`
    pop.hidden = false
    // 选中的点描一圈：气泡一挡，用户很容易忘了自己点的是哪条线
    const prevOn = main() && main().querySelector('.tl-hit.on')
    if (prevOn) prevOn.classList.remove('on')
    circle.classList.add('on')

    // 定位：SVG 用户单位 → 卡片内像素。jsdom 里 rect 恒 0，
    // 这时按 scale=1 落在逻辑坐标上（回归只断言内容与开关，不断言像素）。
    const svg = circle.closest('svg')
    const r = svg ? svg.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 }
    const cb = card ? card.getBoundingClientRect() : { left: 0, top: 0 }
    const box = ((svg && svg.getAttribute('viewBox')) || '0 0 400 206').split(/\s+/)
    const vw = Number(box[2]) || 400, vh = Number(box[3]) || 206
    const sx = r.width ? r.width / vw : 1
    const sy = r.height ? r.height / vh : 1
    const px = (r.left - cb.left) + (Number(circle.getAttribute('cx')) || 0) * sx
    const py = (r.top - cb.top) + (Number(circle.getAttribute('cy')) || 0) * sy
    const pw = pop.offsetWidth || 168
    const ph = pop.offsetHeight || 108
    const cw = (card && card.clientWidth) || 400
    const ch = (card && card.clientHeight) || 300
    const left = Math.max(8, Math.min(cw - pw - 8, px - pw / 2))
    let below = false
    let top = py - ph - 12
    if (top < 4) { top = py + 12; below = true }       // 上方放不下（峰值点贴顶）→ 翻到点下方
    if (top + ph > ch - 2) top = Math.max(4, ch - ph - 2)
    // 小三角指着数据点：气泡一挡，用户很容易忘了自己点的是哪条线
    pop.classList.toggle('below', below)
    pop.style.setProperty('--ax', Math.round(Math.max(16, Math.min(pw - 16, px - left))) + 'px')
    pop.style.left = Math.round(left) + 'px'
    pop.style.top = Math.round(top) + 'px'

    const x = $('ttp-x')
    if (x) x.onclick = (e) => { e.stopPropagation(); hideTrendPop() }
    pop.querySelectorAll('[data-ttp]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation()
        const how = b.getAttribute('data-ttp')
        const from = pop.dataset.from, to = pop.dataset.to, nm = pop.dataset.name
        hideTrendPop()
        if (how === 'both') {
          S.dateRange = (from && to) ? { from, to } : null
          if (nm) S.themeFilter = nm
        } else {
          S.dateRange = null
          S.themeFilter = nm
        }
        rebuildOrder()
        if (S.tab !== 'timeline') { S.tab = 'timeline'; store.saveTab('timeline') }
        go('#/timeline')
        window.scrollTo(0, 0)
        toast(how === 'both'
          ? `${key} · ${nm || name} · ${filteredBlocks().length} 块（筛选条上可一键清掉）`
          : `${nm || name} · 全部 ${filteredBlocks().length} 块`)
      }
    })
  }

  // 活跃度分布：本月活跃天数 / 连续活跃 / 年度（各月）饼图数据
  function activityInfo(blocks) {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const set = new Set()
    const monthChars = Array(12).fill(0)
    for (const b of blocks) {
      const ms = views.blockCreatedAt(b)
      if (!ms) continue
      set.add(views.dayKey(ms))
      const d = new Date(ms)
      if (d.getFullYear() === today.getFullYear()) monthChars[d.getMonth()]++
    }
    const ym = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0')
    let monthActive = 0
    for (const k of set) if (k.startsWith(ym)) monthActive++
    let streak = 0
    const d = new Date(today)
    if (!set.has(views.dayKey(d.getTime()))) d.setDate(d.getDate() - 1)
    while (set.has(views.dayKey(d.getTime()))) { streak++; d.setDate(d.getDate() - 1) }
    const todayK = views.dayKey(today.getTime())
    const note = streak === 0 ? '最近两天没记' : (set.has(todayK) ? '连续中 · 截至今天' : '今天还没记 · 截至昨天')
    // 莫兰迪 12 色（v26 · 与统计折线同一套灰调，12 个月份之间只靠明度差区分）
    const palette = ['#B4807A', '#B89A73', '#7B90A6', '#948CAB', '#79977F', '#7F9DA0', '#B18D9B', '#9A8C7E', '#8C9B84', '#A88F8A', '#8595A0', '#A3947F']
    const slices = monthChars.map((c, m) => ({ label: (m + 1) + '月', value: c, color: palette[m] })).filter((s) => s.value > 0)
    return { monthActive, streak, streakNote: note, slices }
  }

  // 环形饼图 SVG（年度各月高亮块分布）
  function donutSvg(slices) {
    const total = slices.reduce((a, s) => a + s.value, 0)
    if (total === 0) return '<div class="muted">今年还没有数据</div>'
    const cx = 90, cy = 90, r = 70, ir = 44
    let ang = -Math.PI / 2
    const paths = slices.map((s) => {
      const frac = s.value / total
      const a2 = ang + frac * Math.PI * 2
      const large = (a2 - ang) > Math.PI ? 1 : 0
      const p = (rad, a) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]
      const [x1, y1] = p(r, ang), [x2, y2] = p(r, a2)
      const [xi2, yi2] = p(ir, a2), [xi1, yi1] = p(ir, ang)
      const dd = `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L${xi2.toFixed(2)} ${yi2.toFixed(2)} A${ir} ${ir} 0 ${large} 0 ${xi1.toFixed(2)} ${yi1.toFixed(2)} Z`
      ang = a2
      const pct = Math.round(frac * 100)
      return `<path d="${dd}" fill="${s.color}"><title>${s.label}：${s.value} 块（${pct}%）</title></path>`
    }).join('')
    return `<svg viewBox="0 0 180 180" class="pie" preserveAspectRatio="xMidYMid meet">${paths}<text x="${cx}" y="${cy - 3}" text-anchor="middle" class="pie-c-n">${total}</text><text x="${cx}" y="${cy + 14}" text-anchor="middle" class="pie-c-l">今年块数</text></svg>`
  }

  /* ------------------------------------------------ 今日节奏卡（v39）
   * 参考用户给的「节流河」：一张有场景感的水位图 + 三条人话建议 + 异常报告。
   * 三条硬约束：
   *   ① 所有数字都从真实数据算（块时间 / 本机使用事件 / 快照时间），不写死文案；
   *   ② 配色全走主题变量，五套主题和暗色都跟随，不照搬参考图的蓝白；
   *   ③ 点水面只翻本机内存里的提示，不落盘、不弹浮层、不挡卡片。
   */
  let rhythmTipPool = []

  function rhythmData(blocks) {
    const now = new Date()
    const todayK = views.dayKey(now.getTime())
    const hours = new Array(24).fill(0)
    const habit = new Array(24).fill(0)
    const from7 = new Date(now); from7.setHours(0, 0, 0, 0); from7.setDate(from7.getDate() - 6)
    const from7K = views.dayKey(from7.getTime())
    let todayNew = 0, lastMs = 0

    for (const b of blocks) {
      const ms = views.blockCreatedAt(b)
      if (!ms) continue
      if (ms > lastMs) lastMs = ms
      const k = views.dayKey(ms)
      const h = new Date(ms).getHours()
      if (k === todayK) { hours[h]++; todayNew++ }
      if (k >= from7K && k <= todayK) habit[h]++
    }
    // 本机「真的用了」的动作：复制 / 引用 / 复制草稿，按小时算今日活动
    for (const c of store.loadCiteLog()) {
      const ts = Number(c.ts) || 0
      if (ts && views.dayKey(ts) === todayK) hours[new Date(ts).getHours()]++
    }
    const actN = hours.reduce((a, b) => a + b, 0)
    const weekN = habit.reduce((a, b) => a + b, 0)
    const avg7 = Math.round(weekN / 7 * 10) / 10
    const target = Math.max(3, Math.round(avg7))
    const level = Math.max(0.1, Math.min(1, actN / target))
    const maxHour = Math.max(1, ...hours)
    const habitMax = Math.max(0, ...habit)
    const peakH = habitMax ? habit.indexOf(habitMax) : (actN ? hours.indexOf(maxHour) : -1)
    const daysSince = lastMs ? Math.floor((Date.now() - lastMs) / 86400000) : 0
    const genAge = S.snap && S.snap.generatedAt ? (Date.now() - S.snap.generatedAt) / 86400000 : 0
    const usageN = store.loadUsageEvents().length
    const globalN = (S.snap && Array.isArray(S.snap.blocks) ? S.snap.blocks : [])
      .reduce((n, b) => n + (Number((b.meta || {}).usageCount) || 0), 0)
    return { now, todayK, hours, habit, todayNew, actN, avg7, target, level,
      maxHour, peakH, habitMax, daysSince, lastMs, genAge, usageN, globalN }
  }

  /** 水位场景：太阳/月亮按当前钟点走，24 根半透明柱是每小时活动量 */
  function rhythmScene(d) {
    const W = 320, H = 132
    // 百分比照实显示（进度条 / 文字），但场景给一条「河床下限」：
    // 今天 0 活动时也得看得出是条河，否则水纹、水草全被压成一条细线。
    // 上限也留 23% 天空，不让满水把太阳吃掉。
    const visualLevel = 0.32 + d.level * 0.55
    const surfaceY = Math.round(H - 8 - visualLevel * (H - 24))
    const hr = d.now.getHours()
    // 曾经这里画一颗随钟点移动的太阳/月亮。它在 preserveAspectRatio="none" 下
    // 被横向拉成椭圆，无论五套主题里哪一套，都读成天空里一块擦不掉的污渍；
    // 而「夜里换成月亮」这件事，卡片正文（12月6日·周日、今天还没落笔）已经说清了。
    // 现在的场景只留水面本身：天空带、河面、水下波纹、时段柱、水草、水面线。
    void hr
    const bars = d.hours.map((n, i) => {
      if (!n) return ''
      const bw = (W - 12) / 24 - 2
      const x = 6 + i * (W - 12) / 24
      const bh = Math.max(5, n / d.maxHour * 40)
      return `<rect class="rhy-bar" x="${x.toFixed(1)}" y="${(H - 6 - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5"><title>${i}:00 · ${n} 次</title></rect>`
    }).join('')
    // 水草：两笔近乎竖直的细叶。以前左右张开 ±6/±7，横向被 1.4 倍拉伸后
    // 两笔合成一个「V」，四个 V 并排在水里像打勾符号；收窄到 ±2 就只是草了。
    const weeds = [[24, 1], [52, .8], [268, .9], [296, 1.1]].map(([x, k]) =>
      `<path class="rhy-weed" d="M${x} ${H - 3} q${-2.4 * k} -${18 * k} ${-1.2 * k} -${30 * k} M${x} ${H - 3} q${2.6 * k} -${15 * k} ${1.4 * k} -${26 * k}"/>`).join('')
    const wave = `M0 ${surfaceY} C 54 ${surfaceY - 5}, 96 ${surfaceY + 6}, 160 ${surfaceY} S 266 ${surfaceY - 6}, 320 ${surfaceY} L320 ${H} L0 ${H} Z`
    // 水下三层横波纹：参考「节流河」靠水纹把水域拉出深度，纯装饰、不承载数据。
    // 24 根时段柱仍在（真实数据，不能为了像图就删），但压到很淡，让场景先被读成一条河。
    const ripples = [0, 1, 2].map((i) => {
      const y = surfaceY + 17 + i * 21
      return y < H - 3 ? `<path class="rhy-ripple" d="M0 ${y} C 64 ${y - 3}, 124 ${y + 3}, 192 ${y} S 282 ${y - 3}, 320 ${y}"/>` : ''
    }).join('')
    return `<svg viewBox="0 0 ${W} ${H}" class="rhy-svg" preserveAspectRatio="none" aria-hidden="true">
      <rect class="rhy-sky" x="0" y="0" width="${W}" height="${H}"/>
      <path class="rhy-water" d="${wave}"/>
      ${ripples}
      ${bars}
      ${weeds}
      <path class="rhy-top" d="M0 ${surfaceY} C 54 ${surfaceY - 5}, 96 ${surfaceY + 6}, 160 ${surfaceY} S 266 ${surfaceY - 6}, 320 ${surfaceY}"/>
    </svg>`
  }

  function rhythmCardHtml(blocks, st) {
    const d = rhythmData(blocks)
    const total = blocks.length
    const readN = store.readCount(blocks.map((b) => b.id))
    const unread = Math.max(0, total - readN)
    const readPct = total ? Math.round(readN / total * 100) : 0
    const lvlPct = Math.round(d.level * 100)
    const genRel = S.snap && S.snap.generatedAt ? views.relativeTime(S.snap.generatedAt) : '很久'
    const b = store.usageBatchSummary()

    // ---- 智能建议：全部由上面的真实数字生成，按「当下最该做」排序取 3 条
    const advice = []
    if (d.peakH >= 0 && d.habitMax > 0) {
      const h2 = (d.peakH + 2) % 24
      advice.push({ icon: 'target', text: `你常在 ${d.peakH}:00–${h2}:00 落笔，把「今日回顾」放这之后最顺手` })
    }
    if (d.genAge >= 1) {
      advice.push({ icon: 'sync', text: `镜像 ${genRel}生成，回 Obsidian 跑一次「导出离线阅读包」就能更新全局次数` })
    }
    if (d.usageN || b.pending) {
      advice.push({ icon: 'upload', text: `本机待合并 ${d.usageN} 条使用记录${b.pending ? `（${b.pending} 批导出了但没导回回执）` : ''}，导出后放回 usage/` })
    }
    if (unread) {
      advice.push({ icon: 'book', text: `还有 ${unread} 张没读（已读 ${readPct}%），去「翻阅」补几张比从头翻时间流省力` })
    }
    if (st.topTags && st.topTags.length && total) {
      const t0 = st.topTags[0]
      const p = Math.round(t0.count / total * 100)
      if (p >= 30) advice.push({ icon: 'review', text: `#${t0.tag} 占了 ${p}%，开个新主题换换手会更容易冒出新连接` })
    }
    // 兜底候选：参考图固定三张建议卡，任何数据下都把「三条」这个形状撑住，
    // 前面的真实洞察优先，只有洞察不够时才用这两条补位。
    advice.push({ icon: 'compass', text: `库里 ${total} 块、已读 ${readPct}%，按主题翻比按时间翻更容易串起来` })
    advice.push({ icon: 'timeline', text: `近 7 天日均 ${d.avg7} 块，今天目标 ${d.target} 次落笔或使用` })
    advice.push({ icon: '✍️', text: `今天新增 ${d.todayNew} 块、活动 ${d.actN} 次；记录本身就是节奏，不用凑数` })
    const top3 = advice.slice(0, 3)

    // ---- 异常报告：只报能说清证据的，没异常就明确说没有
    const anom = []
    if (d.daysSince >= 7) anom.push({ icon: '⏳', tone: 'warn', text: `已经 ${d.daysSince} 天没有新高亮块，最近一条停在 ${d.lastMs ? views.fmtDate(d.lastMs) : '—'}` })
    if (d.actN) {
      const h = d.hours.indexOf(d.maxHour)
      const avgSame = d.habit[h] / 7
      if (d.maxHour >= 5 && d.maxHour > avgSame * 3) {
        anom.push({ icon: '⚡', tone: 'warn', text: `${h}:00 一口气 ${d.maxHour} 次，是近 7 天同时段的 ${Math.round(d.maxHour / Math.max(0.5, avgSame))} 倍` })
      }
    }
    if (d.genAge >= 3) anom.push({ icon: 'calendar', tone: 'warn', text: `镜像 ${Math.floor(d.genAge)} 天没更新，下面的「全局次数」可能滞后` })
    if (d.usageN >= store.USAGE_CAP * 0.8) anom.push({ icon: 'archive', tone: 'warn', text: `待递交队列 ${d.usageN}/${store.USAGE_CAP} 快满了，尽快导出，否则最老的事件会被挤掉` })
    if (d.usageN > 0 && d.globalN === 0) anom.push({ icon: 'link', tone: 'warn', text: `本机有 ${d.usageN} 条使用记录，但快照里全局次数还是 0 —— 多半还没合并` })
    if (!anom.length) anom.push({ icon: '✓', tone: 'ok', text: '没发现异常：时段平稳、镜像按时、队列正常' })

    const state = d.actN === 0 ? { word: '今天还没落笔', tone: 'quiet' }
      : d.level >= 0.7 ? { word: '水位充足', tone: 'ok' }
        : { word: '刚刚起步', tone: 'ok' }
    // 底部一句话要像参考图那样「给判断」，不是解释算法口径；口径放到进度条上方小字里。
    const warnN = anom.filter((a) => a.tone === 'warn').length
    const summary = d.actN === 0
      ? `今天还没落笔，河面在最低位；还有 ${unread} 张没读，随手翻两张就能涨水。`
      : d.level >= 0.7
        ? `水位充足，今天 ${d.actN} 次活动已越过近 7 天日均，保持这个节奏就好。`
        : `刚起步，今日 ${d.actN}/${d.target} 次，再落几笔就能把河面抬起来。`
    const foot = warnN ? `${summary}另有 ${warnN} 项异常要看。` : summary
    const dateStr = `${d.now.getMonth() + 1} 月 ${d.now.getDate()} 日 · 周${'日一二三四五六'[d.now.getDay()]}`

    rhythmTipPool = top3.map((a) => a.text)
      .concat(anom.map((a) => a.text))
      .concat([
        `今天 ${dateStr}，最活跃的是 ${d.peakH >= 0 ? d.peakH + ':00' : '—'}`,
        `近 7 天日均新增 ${d.avg7} 块，共读 ${readN}/${total} 张`,
      ])

    const row = (a) => `<div class="rhy-row ${a.tone || ''}"><span class="rhy-ico">${ic(a.icon)}</span><span>${esc(a.text)}</span></div>`
    // 顺序完全照参考图「我的节流河」：标题(左图标/右基准值) → 河面 → 点河面提示
    //   → 大字状态行(右配数值) → 进度条 → 三张建议卡 → 异常报告 → 一句话总结。
    // 状态从「头部小徽章」挪到图下方大字行，是这次核对最重要的形状修正。
    return `<section class="rhy-card">
      <div class="rhy-head">
        <div class="rhy-title"><span class="rhy-logo">${ic('spark')}</span><div><b>今日节奏</b><small>${esc(dateStr)}</small></div></div>
        <span class="rhy-cap">近 7 天日均 <b>${d.avg7}</b> 块</span>
      </div>
      <div class="rhy-scene" id="rhy-scene" role="button" tabindex="0" title="点一下翻一条今日提示">${rhythmScene(d)}</div>
      <div class="rhy-tip" id="rhy-tip">${ic('pointer')} 点点河面，翻一条今日提示</div>
      <div class="rhy-state"><b class="${state.tone}">${state.word}</b><span>今日 ${d.actN} 次 / 目标 ${d.target} 次</span></div>
      <div class="rhy-meter">
        <div class="rhy-meter-h"><span>水位 ${lvlPct}%</span><span>按近 7 天日均折算</span></div>
        <div class="rhy-meter-bar"><i style="width:${lvlPct}%"></i></div>
      </div>
      <div class="rhy-sec-t">智能建议 <span>${top3.length} 条</span></div>
      <div class="rhy-list">${top3.map(row).join('')}</div>
      <div class="rhy-sec-t">异常报告 <span>${warnN} 项</span></div>
      <div class="rhy-list">${anom.map(row).join('')}</div>
      <div class="rhy-foot">${esc(foot)}</div>
    </section>`
  }

  function renderStats() {
    // 标签筛选时，统计也只看筛选后的块（文档/文件元信息仍用全局，便于对照）
    const snapForStats = S.tagFilter
      ? { blocks: filteredBlocks(), docs: S.snap.docs, files: S.snap.files }
      : S.snap
    const st = views.buildStats(snapForStats)
    const readN = store.readCount(S.order)
    const readRate = S.order.length ? Math.round(readN / S.order.length * 100) : 0
    const pct = (n, max) => (max ? Math.round(n / max * 100) : 0)

    // 周对比折线 + 活跃度分布（随标签筛选范围变化）
    const wr = weeklyWordSeries(snapForStats.blocks || [])
    const act = activityInfo(snapForStats.blocks || [])
    const lineSvg = lineChartSvg(wr)
    const pieSvg = donutSvg(act.slices)
    const pieLegend = act.slices.length
      ? `<div class="pie-legend">${act.slices.map((s) => `<span class="pie-lg"><i style="background:${s.color}"></i>${s.label} ${s.value}</span>`).join('')}</div>`
      : ''
    const lineSec = `<div class="st-sec"><div class="st-sec-h">高亮字数 · 周对比（本周 vs 上周）</div>
      ${lineSvg}
      <div class="ln-legend"><span class="lg-this">${ic('dot')} 本周</span><span class="lg-last">${ic('dot')} 上周</span><span class="lg-avg">┄ 本周日均 ≈ ${fmtK(wr.avgThis)} 字</span></div>
    </div>`
    const actSec = `<div class="st-sec"><div class="st-sec-h">活跃度分布${S.tagFilter ? '（已按标签筛选）' : ''}</div>
      <div class="st-act">
        <div class="st-act-kpis">
          <div class="st-kpi"><b>${act.monthActive}</b><span>本月活跃天数</span></div>
          <div class="st-kpi"><b>${act.streak}</b><span>连续活跃（天）</span></div>
        </div>
        <div class="st-act-pie">${pieSvg}${pieLegend}<div class="muted st-note">${esc(act.streakNote)}</div></div>
      </div></div>`

    // 总字数：与卡片角标同口径（去空白逐字计数），标签筛选时随筛选变化
    const totalChars = (snapForStats.blocks || []).reduce((n, b) => n + (b.content || '').replace(/\s/g, '').length, 0)
    const fmtBig = (n) => (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n))

    // 字数分布：每块正文去空白字数分桶（与卡片角标同口径）
    const wcs = (snapForStats.blocks || []).map((b) => (b.content || '').replace(/\s/g, '').length)
    const WC_BUCKETS = [
      { label: '≤50', max: 50 },
      { label: '51–100', max: 100 },
      { label: '101–200', max: 200 },
      { label: '201–500', max: 500 },
      { label: '501–1000', max: 1000 },
      { label: '1000+', max: Infinity },
    ]
    const wcCounts = WC_BUCKETS.map(() => 0)
    for (const n of wcs) {
      let i = WC_BUCKETS.findIndex((bk) => n <= bk.max)
      if (i < 0) i = WC_BUCKETS.length - 1
      wcCounts[i]++
    }
    const wcMax = Math.max(1, ...wcCounts)
    const wcAvg = wcs.length ? Math.round(wcs.reduce((a, b) => a + b, 0) / wcs.length) : 0
    const wcSorted = wcs.slice().sort((a, b) => a - b)
    const wcMed = wcSorted.length ? wcSorted[Math.floor(wcSorted.length / 2)] : 0
    const wcBars = WC_BUCKETS.map((bk, i) => `
      <div class="stbar-row">
        <span class="stbar-label">${bk.label} 字</span>
        <div class="stbar-track"><div class="stbar-fill" style="width:${pct(wcCounts[i], wcMax)}%"></div></div>
        <span class="stbar-num">${wcCounts[i]}</span>
      </div>`).join('')
    const wcSec = `<div class="st-sec"><div class="st-sec-h">字数分布${S.tagFilter ? '（已按标签筛选）' : ''} · 平均 ${wcAvg} 字 · 中位 ${wcMed} 字</div>
      ${wcs.length ? wcBars : '<div class="muted">没有数据</div>'}
      <div class="muted st-note">按每块正文去空白后的字数分桶，用来看长块 / 短块的比例。</div></div>`

    // 增长柱状图：把中间无数据的月份补零，x 轴连续才看得出「增长」
    const monthsFull = (() => {
      const src = st.byMonth
      if (!src.length) return []
      const [y0, m0] = src[0].key.split('-').map(Number)
      const [y1, m1] = src[src.length - 1].key.split('-').map(Number)
      const byKey = new Map(src.map((x) => [x.key, x.count]))
      const out = []
      for (let y = y0, m = m0; ; m++) {
        if (m > 12) { m = 1; y++ }
        const k = `${y}-${String(m).padStart(2, '0')}`
        out.push({ key: k, count: byKey.get(k) || 0 })
        if (y === y1 && m === m1) break
        if (out.length > 600) break   // 防御：异常数据不赌命
      }
      return out
    })()
    const maxMonth = monthsFull.reduce((a, x) => Math.max(a, x.count), 1)
    const monthCols = monthsFull.map((m, i) => {
      const h = m.count ? Math.max(4, Math.round(m.count / maxMonth * 100)) : 0
      const yb = i === 0 || monthsFull[i - 1].key.slice(0, 4) !== m.key.slice(0, 4)
      const mm = Number(m.key.split('-')[1])
      // v39：18 个月全标「N月」在 412px 上会折成「6 / 月」两行还互相压。
      // 只标年份起点 + 每个季度末（3/6/9/12 月），其余留空但占位保高度。
      const showX = yb || mm % 3 === 0
      const xTxt = yb ? m.key.slice(2, 4) + '年' : mm + '月'
      return `<div class="stcol" title="${m.key}：${m.count} 块">
        <div class="stcol-bar">${m.count ? `<div class="stcol-fill" style="height:${h}%"><span class="stcol-v">${m.count}</span></div>` : ''}</div>
        <div class="stcol-x${yb ? ' yb' : ''}${showX ? '' : ' quiet'}">${showX ? xTxt : ''}</div>
      </div>`
    }).join('')
    const monthRange = monthsFull.length ? `${monthsFull[0].key} ~ ${monthsFull[monthsFull.length - 1].key}` : '—'

    const maxTag = st.topTags.reduce((a, x) => Math.max(a, x.count), 1)
    // 复制使用（纯本机 localStorage 统计，与镜像缓存无关；随标签筛选范围变化）
    const scopeIds = new Set((snapForStats.blocks || []).map((b) => b.id))
    const copyEntries = Array.from(store.allCopyCounts().entries()).filter(([id]) => scopeIds.has(id))
    const copyTotal = copyEntries.reduce((n, [, c]) => n + c, 0)
    const copyBlocks = copyEntries.length
    const byIdAll = new Map((S.snap.blocks || []).map((b) => [b.id, b]))
    const copyTop = copyEntries
      .map(([id, c]) => ({ id, c, b: byIdAll.get(id) }))
      .filter((x) => x.b)
      .sort((a, b2) => b2.c - a.c)
      .slice(0, 8)
    const maxCopy = copyTop.reduce((a, x) => Math.max(a, x.c), 1)
    const copyBars = copyTop.length
      ? copyTop.map((x) => `
        <div class="stbar-row" data-goto="${esc(x.id)}" style="cursor:pointer">
          <span class="stbar-label" title="${esc(x.b.title || x.b.fileName || x.id)}">${esc(x.b.title || x.b.theme || x.b.fileName || x.id)}</span>
          <div class="stbar-track"><div class="stbar-fill" style="width:${pct(x.c, maxCopy)}%"></div></div>
          <span class="stbar-num">${ic('copy')} ${x.c}</span>
        </div>`).join('')
      : '<div class="muted">还没有复制记录——在卡片上点「复制」后，这里会出现你的使用统计</div>'
    const tagBars = st.topTags.length
      ? st.topTags.map((t) => `
        <div class="stbar-row">
          <span class="stbar-label">${esc(t.tag)}</span>
          <div class="stbar-track"><div class="stbar-fill" style="width:${pct(t.count, maxTag)}%"></div></div>
          <span class="stbar-num">${t.count}</span>
        </div>`).join('')
      : '<div class="muted">没有标签</div>'

    const maxFile = st.topFiles.reduce((a, x) => Math.max(a, x.count), 1)
    const fileBars = st.topFiles.map((f) => `
      <div class="stbar-row">
        <span class="stbar-label" title="${esc(f.path)}">${esc(f.name)}</span>
        <div class="stbar-track"><div class="stbar-fill" style="width:${pct(f.count, maxFile)}%"></div></div>
        <span class="stbar-num">${f.count}</span>
      </div>`).join('')

    const themeBars = st.topThemes.length
      ? (() => {
          const maxT = st.topThemes.reduce((a, x) => Math.max(a, x.count), 1)
          return st.topThemes.map((t) => `
            <div class="stbar-row">
              <span class="stbar-label">${esc(t.theme)}</span>
              <div class="stbar-track"><div class="stbar-fill" style="width:${pct(t.count, maxT)}%"></div></div>
              <span class="stbar-num">${t.count}</span>
            </div>`).join('')
        })()
      : '<div class="muted">没有主题</div>'

    const STAT_ORDER = ['inbox', 'digested', 'evergreen', 'archived', 'none']
    const statBars = STAT_ORDER.map((k) => {
      const n = st.status[k] || 0
      return `<div class="ststat"><span class="ststat-l">${esc(st.STATUS_LABEL[k])}</span>
        <span class="ststat-bar"><i style="width:${pct(n, st.total)}%"></i></span>
        <span class="ststat-n">${n}</span></div>`
    }).join('')

    const trendSec = trendSection(snapForStats.blocks || [], S.trendN || 30)
    const themeSec = themeTrendSection(snapForStats.blocks || [])

    // 高频使用卡（v36）：全局 + 本机两个数并排摊开，**不做加法** ——
    // 本机事件可能已被插件合并进全局值，相加就是重复计数。
    // 排序取两者较大值：已合并的不虚高，刚复制还没合并的也不会沉底。
    const citeLog = store.loadCiteLog()
    const modeCount = (m) => citeLog.filter((x) => x.mode === m).length

    // 本机口径有两个来源，缺一个就会少算（v36 只读了事件台账，把回复借用漏了 —— v24 抓到）：
    //   ① hlb:cite 事件台账：复制正文 / 复制写作区 / 回复里点引用
    //   ② 回复分析判定的「借了谁」：存在 replies[].src 里，由 citeStats 派生
    // 同一动作可能两边都记，所以同 id 取较大值，**不相加**。
    const localStat = new Map()   // id → { n, lastTs }
    const bump = (id, ts) => {
      if (!id) return
      const cur = localStat.get(id) || { n: 0, lastTs: 0 }
      cur.n++
      const t = Number(ts) || 0
      if (t > cur.lastTs) cur.lastTs = t
      localStat.set(id, cur)
    }
    for (const x of citeLog) bump(x && x.id, x && x.ts)
    for (const c of store.topCited(9999)) {
      const cur = localStat.get(c.id) || { n: 0, lastTs: 0 }
      cur.n = Math.max(cur.n, c.n || 0)
      if ((c.lastTs || 0) > cur.lastTs) cur.lastTs = c.lastTs || 0
      localStat.set(c.id, cur)
    }
    const usedIds = new Set([...localStat.keys()].filter((id) => S.byId.has(id)))
    const usedPct = st.total ? Math.round(usedIds.size / st.total * 100) : 0
    const useRows = []
    for (const b of (S.snap.blocks || [])) {
      if (!b || !b.id) continue
      const m = b.meta || {}
      const g = Number(m.usageCount) || 0
      const gLast = Number(m.lastUsedAt) || 0
      const loc = localStat.get(b.id) || { n: 0, lastTs: 0 }
      if (!g && !loc.n) continue
      useRows.push({
        id: b.id, g, gLast, l: loc.n, lLast: loc.lastTs,
        score: Math.max(g, loc.n), last: Math.max(gLast, loc.lastTs),
      })
    }
    useRows.sort((a, b) => b.score - a.score || b.last - a.last)
    const citeList = useRows.slice(0, 10)
    const citeMax = citeList.length ? Math.max(1, citeList[0].score) : 1
    const useLabel = (c) => (c.g && c.l ? `${c.g} 全局 · ${c.l} 本机` : c.g ? `${c.g} 全局` : `${c.l} 本机`)
    const citeSec = citeList.length ? `<div class="st-sec"><div class="st-sec-h">高频使用卡 · Top ${citeList.length}</div>
      ${citeList.map((c, i) => `<div class="stbar-row stcite" data-goto="${esc(c.id)}">
        <span class="stbar-label"><i class="stcite-r">${i + 1}</i>${esc(blockLabel(c.id))}</span>
        <div class="stbar-track"><div class="stbar-fill" style="width:${Math.max(6, Math.round(c.score / citeMax * 100))}%"></div></div>
        <span class="stbar-num">${useLabel(c)}</span>
      </div>`).join('')}
      <div class="muted st-note"><b>全局</b> = 插件按（草稿 · 卡片 · 模式）重算后随快照发布，可能滞后；<b>本机</b> = 这台设备复制/引用的记录，含还没合并进插件的部分。两者不叠加，柱子按较大值排。</div>
      <div class="muted st-note">本机动作分布：复制正文 ${modeCount('copy')} 次 · 复制写作区 ${modeCount('draft')} 次 · 回复引用 ${modeCount('quote')} 次。</div></div>` : ''

    // 写作区（v26）：把「我到底用过哪些卡」变成看得见的数字，而不是凭印象
    const dft = store.loadDraft()
    const dftChars = dft.text.replace(/\s/g, '').length
    const dftSec = (dft.src.length || dftChars) ? `<div class="st-sec"><div class="st-sec-h">写作区</div>
      <div class="st-kpis st-kpis4">
        <div class="st-kpi"><b>${dft.src.length}</b><span>来源卡片</span></div>
        <div class="st-kpi"><b>${dftChars}</b><span>草稿字数</span></div>
        <div class="st-kpi"><b>${usedIds.size}</b><span>用过的卡</span></div>
        <div class="st-kpi"><b>${usedPct}%</b><span>库内使用率</span></div>
      </div>
      <div class="muted">还有 ${Math.max(0, st.total - usedIds.size)} 张卡从没被复制或引用过。${dft.copiedAt ? `上次整份复制：${esc(views.fmtDate(dft.copiedAt))}。` : ''}</div>
      <div class="st-note-row"><button class="mini" data-go-draft="1">去写作区</button></div></div>` : ''

    const rhythmHtml = rhythmCardHtml(snapForStats.blocks || [], st)
    // v1.4：首屏先给数字。原来「今日节奏」插画卡在最上面，六张 KPI 全被推到
    // 第一屏之外 —— 进来想看统计的人得先滑过一张画。节奏卡挪到 KPI 与进度条之后。
    main().innerHTML = `<div class="stats">
      <div class="st-cards">
        <div class="st-kpi"><b>${st.total}</b><span>高亮块</span></div>
        <div class="st-kpi"><b>${fmtBig(totalChars)}</b><span>总字数</span></div>
        <div class="st-kpi"><b>${st.docs}</b><span>文档</span></div>
        <div class="st-kpi"><b>${copyTotal}</b><span>复制次数</span></div>
        <div class="st-kpi"><b>${st.distinctDays}</b><span>有内容的天</span></div>
        <div class="st-kpi"><b>${st.spanDays}</b><span>跨度天</span></div>
      </div>
      <div class="st-prog">
        <div class="st-prog-head"><span>已读进度</span><b>${readN}/${S.order.length} · ${readRate}%</b></div>
        <div class="st-prog-bar"><i style="width:${readRate}%"></i></div>
      </div>
      ${rhythmHtml}
      ${trendSec}
      ${themeSec}
      <div class="st-sec"><div class="st-sec-h">复制使用 · 共 ${copyTotal} 次 / ${copyBlocks} 张卡片${S.tagFilter ? '（已按标签筛选）' : ''}</div>
        ${copyBars}
        <div class="muted st-note">只统计本机 App 内的复制，不写入「高亮块镜像」，换设备不互通。</div></div>
      ${citeSec}
      ${dftSec}
      <div class="st-sec"><div class="st-sec-h">高亮块增长 · ${esc(monthRange)}${S.tagFilter ? '（已按标签筛选）' : ''}</div>
        <div class="stcols">${monthCols || '<div class="muted">没有数据</div>'}</div></div>
      ${wcSec}
      ${lineSec}
      ${actSec}
      <div class="st-sec"><div class="st-sec-h">消化状态</div>${statBars}</div>
      <div class="st-sec"><div class="st-sec-h">热门标签 · Top ${st.topTags.length}</div>${tagBars}</div>
      ${st.topThemes.length ? `<div class="st-sec"><div class="st-sec-h">主题分布 · Top ${st.topThemes.length}</div>${themeBars}</div>` : ''}
      <div class="st-sec"><div class="st-sec-h">高产文档 · Top ${st.topFiles.length}</div>${fileBars}</div>
    </div>`
    // 今日节奏卡：点水面翻一条提示（纯本机内存，不落盘、不弹浮层）
    const rhyScene = $('rhy-scene')
    if (rhyScene) {
      let ri = 0
      const flip = () => {
        const tip = $('rhy-tip')
        if (!tip || !rhythmTipPool.length) return
        tip.textContent = rhythmTipPool[ri % rhythmTipPool.length]
        ri++
        tip.classList.remove('pop'); void tip.offsetWidth; tip.classList.add('pop')
      }
      rhyScene.onclick = flip
      rhyScene.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip() } }
    }
    // 复制 Top 行点击 → 块详情
    main().querySelectorAll('[data-goto]').forEach((r) => {
      r.onclick = () => go('#/block/' + encodeURIComponent(r.getAttribute('data-goto')))
    })
    // 趋势区间切换（30 / 90 天）
    main().querySelectorAll('[data-trend]').forEach((b) => {
      b.onclick = () => { S.trendN = Number(b.getAttribute('data-trend')) || 30; render(); }
    })
    // 点折线上的点 → 只看那天（沿用日历/热力图同一套 dateRange）
    main().querySelectorAll('.sp-hit[data-day]').forEach((c) => {
      c.onclick = () => setDateRange(c.getAttribute('data-day'), c.getAttribute('data-day'))
    })
    // 主题趋势：粒度 / 口径 / 聚焦 / 点选区间
    main().querySelectorAll('[data-gran]').forEach((b) => {
      b.onclick = () => {
        const g = b.getAttribute('data-gran') === 'quarter' ? 'quarter' : 'month'
        if (g === S.trendGran) return
        S.trendGran = g
        S.trendFocus = ''            // 粒度变了，原来聚焦的那条可能已不存在
        render()
      }
    })
    main().querySelectorAll('[data-tmode]').forEach((b) => {
      b.onclick = () => {
        const m = b.getAttribute('data-tmode') === 'ratio' ? 'ratio' : 'count'
        if (m === S.trendMode) return
        S.trendMode = m
        render()
      }
    })
    main().querySelectorAll('[data-focus]').forEach((b) => {
      b.onclick = () => {
        const name = b.getAttribute('data-focus')
        S.trendFocus = S.trendFocus === name ? '' : name
        render()
      }
    })
    main().querySelectorAll('.tl-hit[data-period]').forEach((c) => {
      c.onclick = (e) => { e.stopPropagation(); showTrendPop(c) }
    })
    // 统计页 → 写作区
    main().querySelectorAll('[data-go-draft]').forEach((b) => { b.onclick = () => go('#/draft') })
  }

  /* --------------------------------- 「养成」第 10 个视图：成长树 + 成就墙
   * 只读红线不变：光（XP）/ 互动 / 成就只写 localStorage（hl-pet:state），
   * 绝不写「高亮块镜像」，也不读插件内部缓存。
   * 光的来源是 App 已有行为的派生值（已读 / 喜欢 / 复制 / 活跃天 / 互动），
   * 不新增打卡负担；换快照不会清零（只按当前快照里仍存在的 id 统计）。
   */

  // v39：养成从「小高小人」改成一棵会长大的树，阶段名跟着形态走。
  // 阈值（at）一个没动 —— 等级 / 成就 / XP 口径全保留，只换皮。
  // v2.6：养成升级为「创作养成」——树还叫创作之树，但养分主要来自反向创作中心
  // （素材 / 作品 / 模板 / 复用），本机阅读行为作为辅助；旧版浇水互动与 13 条成就墙已收掉。
  const LEVELS = [
    { at: 0, name: '一颗种子' },
    { at: 60, name: '初芽' },
    { at: 160, name: '嫩苗' },
    { at: 320, name: '小树' },
    { at: 560, name: '抽枝' },
    { at: 900, name: '茂叶' },
    { at: 1400, name: '花苞' },
    { at: 2100, name: '开花' },
    { at: 3000, name: '结果' },
    { at: 4200, name: '成荫' },
  ]

  /** 创作养分公式（一处定义，页面说明与 growStats 共用） */
  const GROW_NUTRIENTS = [
    { key: 'clips', label: '入库素材', unit: 2 },
    { key: 'artifacts', label: '作品', unit: 8 },
    { key: 'templates', label: '模板', unit: 10 },
    { key: 'totalUses', label: '复用', unit: 3 },
    { key: 'readN', label: '已读', unit: 1 },
    { key: 'likes', label: '喜欢', unit: 2 },
  ]

  /**
   * 养成树（纯 SVG，不依赖图片）。
   * 1 级只有一株小芽，随等级长高、长叶、开花、结果 —— 形态和 LEVELS 阶段名对得上。
   * 所有颜色走主题变量，浅色 / 深色 / 五套主题都自动跟随；没有动画浮层，
   * 只长在养成页里，绝不挂到 body 上挡卡片。
   */
  function treeSvg(level, cls) {
    const L = Math.max(1, Math.min(10, Number(level) || 1))
    const groundY = 84
    const trunkTop = 78 - (12 + L * 4.0)          // L1:62 → L10:26
    const trunkW = (2.0 + L * 0.45).toFixed(1)
    const s = 0.5 + L * 0.06                      // 树冠整体缩放
    const puffs = [                              // 相对树顶的叶簇（层级递进）
      [0, -4, 9], [-13, 4, 8], [13, 4, 8], [-7, -14, 8], [8, -13, 8],
      [-19, -3, 6], [19, -3, 6], [0, -21, 7], [-11, 11, 6], [11, 11, 6],
    ]
    const buds = Math.min(10, 1 + Math.round(L * 1.05))
    const cy = trunkTop + 2
    const crown = puffs.slice(0, buds).map(([dx, dy, r], i) =>
      `<circle class="tree-leaf${i % 3 === 0 ? ' alt' : ''}" cx="${(50 + dx * s).toFixed(1)}" cy="${(cy + dy * s).toFixed(1)}" r="${(r * s).toFixed(1)}"/>`).join('')
    let twigs = ''
    if (L >= 4) {
      twigs = `<path class="tree-twig" d="M50 ${(trunkTop + 16).toFixed(1)} q-9 -5 -14 -12 M50 ${(trunkTop + 11).toFixed(1)} q9 -5 14 -12"/>`
    }
    let flowers = ''
    if (L >= 7) {
      const n = Math.min(6, L - 4)
      for (let i = 0; i < n; i++) {
        const [dx, dy] = puffs[(i * 3 + 1) % buds]
        flowers += `<circle class="tree-flower" cx="${(50 + dx * s).toFixed(1)}" cy="${(cy + dy * s).toFixed(1)}" r="1.7"/>`
      }
    }
    let fruits = ''
    if (L >= 9) {
      const n = L - 7
      for (let i = 0; i < n; i++) {
        const [dx, dy] = puffs[(i * 4 + 2) % buds]
        fruits += `<circle class="tree-fruit" cx="${(50 + dx * s).toFixed(1)}" cy="${(cy + dy * s + 2).toFixed(1)}" r="2.3"/>`
      }
    }
    let sparks = ''
    if (L >= 5) {
      const n = Math.min(5, L - 3)
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (i - (n - 1) / 2) * 0.7
        sparks += `<circle class="tree-spark" cx="${(50 + Math.cos(a) * 39).toFixed(1)}" cy="${(50 + Math.sin(a) * 39).toFixed(1)}" r="1.5"/>`
      }
    }
    return `<svg class="tree-svg${cls ? ' ' + cls : ''}" viewBox="0 0 100 100" aria-hidden="true">
      <ellipse class="tree-ground" cx="50" cy="${groundY + 1}" rx="30" ry="3.2"/>
      <path class="tree-trunk" style="stroke-width:${trunkW}" d="M50 ${groundY} L50 ${trunkTop.toFixed(1)}"/>
      ${twigs}
      ${crown}
      ${flowers}${fruits}${sparks}
      <path class="tree-grass" d="M32 ${groundY + 1} q2 -5 4 0 M64 ${groundY + 1} q2 -5 4 0"/>
    </svg>`
  }

  /** 汇总养成指标：反向创作中心（镜像只读摘要）+ 本机阅读行为，不受标签筛选影响 */
  function growStats() {
    const blocks = (S.snap && S.snap.blocks) || []
    const ids = new Set(blocks.map((b) => b.id))
    const libData = dataLibrary()
    const rc = libData.reverseCreation
    const readN = store.readCount(Array.from(ids))
    let like1 = 0, like2 = 0
    for (const [id, lv] of store.allLiked()) {
      if (!ids.has(id)) continue
      if (lv === 2) like2++; else like1++
    }
    const days = new Set(blocks.map((b) => views.dayKey(views.blockCreatedAt(b)))).size
    const clips = rc ? rc.clips : 0
    const artifacts = rc ? rc.artifacts : 0
    const drafts = rc ? rc.drafts : 0
    const templates = rc ? rc.templates : 0
    const totalUses = rc ? rc.totalUses : 0
    const templateUses = rc ? rc.templateUses : 0
    const likes = like1 + like2
    const xp = Math.round(
      clips * 2 + artifacts * 8 + templates * 10 + totalUses * 3 + readN * 1 + likes * 2
    )

    let li = 0
    for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i].at) li = i
    const base = LEVELS[li].at
    const next = LEVELS[li + 1] || null
    const nextAt = next ? next.at : null
    const ratio = nextAt == null ? 100 : Math.max(0, Math.min(100, Math.round(((xp - base) / (nextAt - base)) * 100)))

    const act = activityInfo(blocks)
    const todayK = views.dayKey(Date.now())
    const todayNew = blocks.filter((b) => views.dayKey(views.blockCreatedAt(b)) === todayK).length
    return {
      total: blocks.length, readN, like1, like2, likes, copyBlocks: 0, days,
      hasRc: !!rc, rc, clips, artifacts, drafts, templates, totalUses, templateUses,
      xp,
      level: li + 1, levelName: LEVELS[li].name, nextName: next ? next.name : '', nextAt, ratio,
      streak: act.streak, monthActive: act.monthActive, todayNew,
    }
  }

  /** v2.6 精简里程碑：从 13 条收成 6 条，创作侧为主、阅读侧保底 */
  function achievementList(g) {
    const A = (id, icon, name, desc, cur, goal) => {
      const raw = Number(cur) || 0
      return {
        id, icon, name, desc, goal,
        cur: Math.min(raw, goal), raw,
        done: raw >= goal,
        pct: Math.max(0, Math.min(100, Math.round((raw / goal) * 100))),
      }
    }
    return [
      A('first-clip', 'package', '第一份素材', '在反向创作中心收纳 1 条素材', g.clips, 1),
      A('first-use', 'refresh', '开始流转', '素材与作品累计复用 3 次', g.totalUses, 3),
      A('first-work', 'doc', '第一件作品', '作品与草稿达到 1 件', g.artifacts, 1),
      A('first-template', 'star', '模板成形', '把 1 件作品标为模板', g.templates, 1),
      A('ten-works', 'spark', '持续产出', '作品达到 10 件', g.artifacts, 10),
      A('read100', 'book', '百块过眼', '累计已读 100 个高亮块', g.readN, 100),
    ]
  }

  /** 里程碑同步：首次静默建档（避免一次性弹一堆），之后只对新解锁的提示 */
  function syncAchievements() {
    const list = achievementList(growStats())
    const done = list.filter((a) => a.done).map((a) => a.id)
    const pet = store.loadPet()
    const seen = new Set(Array.isArray(pet.seen) ? pet.seen : [])
    if (!pet.init) { store.savePet({ seen: done, init: true }); return [] }
    const fresh = done.filter((id) => !seen.has(id))
    if (!fresh.length) return []
    store.savePet({ seen: Array.from(new Set([...seen, ...fresh])) })
    return fresh.map((id) => (list.find((a) => a.id === id) || {}).name).filter(Boolean)
  }

  function growItemTitle(it) {
    if (it.title) return it.title
    const s = String(it.text || '').replace(/\s+/g, ' ').trim()
    return s ? s.slice(0, 18) + (s.length > 18 ? '…' : '') : (it.kind === 'artifact' ? '未命名作品' : '未命名素材')
  }
  function growItemWhen(it) { return Math.max(Number(it.lastUsedAt) || 0, Number(it.createdAt) || 0) }
  function growBadgeOf(it) {
    if (it.isDraft) return '草稿'
    if (it.isTemplate) return '模板'
    return it.kind === 'artifact' ? '作品' : '素材'
  }

  /** v2.6 养成页：创作之树 + 反向创作链路 + 素材/作品快览 + 6 条里程碑
   *  不再有「浇水按钮」和 13 条成就墙；养分规则见 GROW_NUTRIENTS（页面只展示结果，不堆公式）。 */
  function renderGrow() {
    const g = growStats()
    const rc = g.rc
    const list = achievementList(g)
    const doneN = list.filter((a) => a.done).length
    const freshNames = syncAchievements()
    const initNote = freshNames.length ? `新解锁：${freshNames.join('、')}` : ''

    const nextHref = g.totalUses === 0 ? '#/flip' : '#/timeline'
    const nextLabel = g.totalUses === 0 ? '去翻阅未读' : '看看时间流'

    let statusLine
    if (!g.hasRc) {
      statusLine = g.todayNew > 0
        ? `今天新增 ${g.todayNew} 块高亮；反向创作数据还没同步进来`
        : '反向创作数据还没同步进来，当前先按阅读行为养树'
    } else if (g.todayNew > 0) {
      statusLine = `今天新增 ${g.todayNew} 块高亮 · ${g.totalUses > 0 ? `素材已流转 ${g.totalUses} 次` : '素材已入库，去用起来'}`
    } else if (g.totalUses > 0) {
      statusLine = `素材已流转 ${g.totalUses} 次，树在慢慢结果`
    } else if (g.clips > 0) {
      statusLine = `素材库有 ${g.clips} 条积累，去反向创作中心让它们开始流转`
    } else {
      statusLine = '还没有创作养分，先去反向创作中心收第一条素材'
    }

    const remain = g.nextAt == null ? 0 : Math.max(0, g.nextAt - g.xp)
    const progSub = g.nextAt == null ? '已满级 · 这棵树已经成荫' : `距「${g.nextName}」还差 ${remain} 养分`
    const statChip = (label, val) => `<div class="gh-stat"><span>${esc(label)}</span><b>${val}</b></div>`

    const stepHtml = [
      { icon: 'package', label: '素材入库', n: g.clips },
      { icon: 'draft', label: '草稿', n: g.drafts },
      { icon: 'star', label: '模板', n: g.templates },
      { icon: 'doc', label: '作品', n: g.artifacts },
    ].map((s) => `<div class="gz-step" data-on="${s.n > 0 ? '1' : '0'}">
        <span class="gz-step-ico">${ic(s.icon)}</span>
        <span class="gz-step-meta"><em>${esc(s.label)}</em><b>${s.n}</b></span>
      </div>`).join('<span class="gz-step-arrow" aria-hidden="true">→</span>')

    const rcItems = rc ? rc.items : []
    const byWhen = (a, b) => growItemWhen(b) - growItemWhen(a)
    const topClips = rcItems.filter((it) => it.kind === 'clip' && !it.isDraft)
      .sort((a, b) => (b.useCount - a.useCount) || byWhen(a, b)).slice(0, 3)
    // 最近作品：未定稿的草稿排最前（最需要继续），其余按最近活动排序
    const topWorks = rcItems.filter((it) => it.kind === 'artifact')
      .sort((a, b) => ((b.isDraft ? 1 : 0) - (a.isDraft ? 1 : 0)) || byWhen(a, b)).slice(0, 3)

    const itemRow = (it) => {
      const when = growItemWhen(it)
      const badge = growBadgeOf(it)
      const tags = (it.tags || []).slice(0, 3).map((t) => `<span class="gz-tag">#${esc(t)}</span>`).join('')
      const useTxt = it.kind === 'clip' && it.useCount > 0 ? `<span class="gz-use">复用 ${it.useCount}</span>` : ''
      return `<li class="gz-item">
        <button class="gz-item-main" data-grow-rc-open="1" title="在反向创作中心打开">
          <span class="gz-item-top"><b>${esc(growItemTitle(it))}</b><i class="gz-badge" data-kind="${esc(badge)}">${esc(badge)}</i>${useTxt}</span>
          <span class="gz-item-text">${esc(String(it.text || '').replace(/\s+/g, ' ').trim() || '（无正文摘要）')}</span>
          <span class="gz-item-foot">${tags}${when ? `<span class="gz-when">${esc(views.relativeTime(when))}</span>` : ''}</span>
        </button>
      </li>`
    }
    const rcPanel = rc
      ? `<div class="gz-duo">
          <div class="gz-panel">
            <div class="gz-panel-h"><b>值得再用的素材</b><span>按复用热度 · 共 ${g.clips} 条</span></div>
            ${topClips.length ? `<ul class="gz-list">${topClips.map(itemRow).join('')}</ul>`
              : '<div class="gz-quiet">还没有入库素材，去反向创作中心收纳第一条素材。</div>'}
          </div>
          <div class="gz-panel">
            <div class="gz-panel-h"><b>最近作品</b><span>作品 ${g.artifacts} · 模板 ${g.templates}</span></div>
            ${topWorks.length ? `<ul class="gz-list">${topWorks.map(itemRow).join('')}</ul>`
              : '<div class="gz-quiet">还没有作品或草稿，把素材拼成第一件作品试试。</div>'}
          </div>
        </div>
        <div class="gz-rc-foot">
          <span>反向创作中心快照只读同步${rc.updatedAt ? ` · 更新于 ${esc(views.relativeTime(rc.updatedAt))}` : ''} · 累计复用 ${g.totalUses} 次（模板 ${g.templateUses}）</span>
          <button class="gz-textbtn" data-grow-rc-open="1">管理素材与作品 →</button>
        </div>`
      : `<div class="gz-panel gz-rc-empty">
          <span class="gz-empty-ico">${ic('spark')}</span>
          <div class="gz-empty-main">
            <b>反向创作中心还没同步到快照</b>
            <p>在 Obsidian 打开一次反向创作中心并导出镜像后，这里会显示素材、模板、作品、复用与创作热力。现在仍可先按本机阅读行为养树。</p>
          </div>
          <button class="gz-btn" data-grow-rc-open="1">${ic('arrow-up-right')}<span>打开反向创作中心</span></button>
        </div>`

    main().innerHTML = `<section class="grow" aria-label="养成">
      <div class="gh-card">
        <div class="gh-hero gz-hero">
          <div class="gh-avatar" id="gh-avatar" title="${esc(g.levelName)}">${treeSvg(g.level, 'lg')}<span class="gh-lv">Lv.${g.level}</span></div>
          <div class="gh-main">
            <div class="gh-eyebrow"><span>${esc(g.levelName)}</span><i class="gh-dot" aria-hidden="true"></i><span>${g.nextAt == null ? '顶阶' : `下一阶段「${esc(g.nextName)}」`}</span></div>
            <h2>我的创作树</h2>
            <p class="gz-status">${esc(statusLine)}${initNote ? ` · <em>${esc(initNote)}</em>` : ''}</p>
            <div class="gh-prog">
              <div class="gh-prog-row"><span>${esc(progSub)}</span><span>${g.xp} 养分</span></div>
              <div class="gh-bar"><i style="width:${g.ratio}%"></i></div>
            </div>
            <div class="gh-actions gz-actions">
              <button class="gz-btn primary" data-grow-rc-open="1">${ic('spark')}<span>打开反向创作中心</span></button>
              <a class="gz-btn ghost" href="${nextHref}">${ic('flip')}<span>${esc(nextLabel)}</span></a>
            </div>
          </div>
        </div>
        <div class="gh-stats gz-stats">
          ${statChip('素材', g.clips)}
          ${statChip('作品', g.artifacts)}
          ${statChip('模板', g.templates)}
          ${statChip('复用', g.totalUses)}
          ${statChip('已读', `${g.readN}/${g.total}`)}
        </div>
      </div>

      <div class="gz-card">
        <div class="gz-card-h"><div><h3>创作链路</h3><span>素材 → 草稿 → 模板 → 作品</span></div><span class="gz-card-note">${g.hasRc ? `累计复用 ${g.totalUses} 次` : '等待反向创作数据同步'}</span></div>
        <div class="gz-steps${g.hasRc ? '' : ' is-idle'}">${stepHtml}</div>
      </div>

      ${rcPanel}

      <div class="gz-card gz-miles">
        <div class="gz-sec-h"><h3>成长里程碑</h3><span>已点亮 ${doneN}/${list.length} · 创作侧为主，阅读侧保底</span></div>
        <div class="ach-grid">${list.map((a) => `<div class="ach-card${a.done ? ' done' : ''}" data-id="${esc(a.id)}">
          <span class="ach-ico${a.done ? '' : ' ach-lock'}">${ic(a.done ? a.icon : 'lock')}</span>
          <span class="ach-meta"><b>${esc(a.name)}</b><small>${esc(a.desc)}</small>
            <span class="ach-bar"><i style="width:${a.pct}%"></i></span>
          </span>
          <span class="ach-n">${a.done ? ic('check') : `${a.cur}/${a.goal}`}</span>
        </div>`).join('')}</div>
      </div>

      <p class="gz-foot-note">创作树与里程碑存在本机浏览器里；反向创作数据从插件 JSON 只读同步，不会改动你的素材库。</p>
    </section>`

    main().querySelectorAll('[data-grow-rc-open]').forEach((b) => { b.onclick = openReverseCenter })
  }

  /* ------------------------------------------------------------ 翻阅（闪卡复习：一次一张 + 翻面） */

  function flipSeq() {
    let arr = S.order.slice()
    if (S.flipUnreadOnly) arr = arr.filter((id) => !store.isRead(id))
    if (S.flipShuffle) arr = shuffleArr(arr.slice())
    return arr
  }
  function shuffleArr(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const t = a[i]; a[i] = a[j]; a[j] = t
    }
    return a
  }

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

  function goPrev() {
    if (S.flip > 0) { S.flip--; S.flipFlipped = false; store.saveFlipPos(S.flip); render() }
  }
  function goNext() {
    const seq = flipSeq()
    if (S.flip < seq.length - 1) { S.flip++; S.flipFlipped = false; store.saveFlipPos(S.flip); render() }
  }
  function markAndAdvance(id) {
    const nowRead = store.toggleRead(id)
    const seq = flipSeq()
    if (nowRead && S.flipUnreadOnly) {
      if (S.flip > seq.length - 1) S.flip = Math.max(0, seq.length - 1)
      S.flipFlipped = false
      render()
    } else if (nowRead) {
      if (S.flip < seq.length - 1) S.flip++
      S.flipFlipped = false
      store.saveFlipPos(S.flip)
      render()
    } else {
      render()
    }
  }

  /* -------------------------------------------------------- 文档详情 */

  function openDoc(b) {
    if (!Array.isArray(S.snap.docs) || !S.snap.docs.length) { toast('本次快照未包含文档全文'); return }
    go('#/doc/' + encodeURIComponent(b.filePath) + (b.context ? '?at=' + encodeURIComponent(b.id) : ''))
  }

  /**
   * 在只读镜像里定位某个高亮块所在的行（0-based）。
   * 只读场景下列号只是快照时刻的快照——文档若被改过，存下来的 lineStart/lineEnd 会漂移，
   * 这时不能再信行号，应改用块「自身内容」在镜像全文里重新匹配（镜像内容稳定，最可靠）。
   * 优先级：① 行号仍可信（该行内容确实含块首行）→ 直接用；
   *         ② 行号漂移/缺失 → 按块正文首行在文档里文本查找；
   *         ③ 块锚点 ^hl-<id>（部分快照在正文嵌了块引用锚点）。
   * 任一命中返回行索引，都不中返回 null。
   */
  function locateBlockLine(lines, block, view) {
    if (!block || !Array.isArray(lines)) return null
    const first = (block.content || '').split('\n').map((x) => x.trim()).find((x) => x.length > 0)
    const ctx = block.context
    // ① 行号可信：落在区间内，且那一行内容确实包含块首行（防止「行号还在范围里但内容已变」的伪命中）
    // v4 起 blocks[].context 的行号是【原文绝对行号】：节选视图里要按 abs 反查可见索引
    let byNo = null
    if (ctx && Number.isInteger(ctx.lineStart) && ctx.lineStart >= 0) {
      if (view && view.abs) {
        const i = view.abs.indexOf(ctx.lineStart)
        if (i >= 0) byNo = i
      } else if (ctx.lineStart < lines.length) {
        byNo = ctx.lineStart
      }
      if (byNo != null && (!first || lines[byNo].includes(first))) return byNo
    }
    // ② 内容首行查找（覆盖行号漂移，这是「用块本身定位」的核心）
    if (first) {
      for (let i = 0; i < lines.length; i++) if (lines[i].includes(first)) return i
    }
    // ③ 块锚点 ^hl-<id>（高亮块在正文里的引用锚点，等价于「块编号」）
    if (block.id) {
      const aid = '^' + block.id
      for (let i = 0; i < lines.length; i++) if (lines[i].includes(aid)) return i
    }
    return null
  }

  /* ------------------------------- 文档页「高亮块位置切换器」（v25）
   *
   * 形态参照 diff 阅读器的底部「N/M ∧∨」，但语义完全不同：
   * 高亮块是只读镜像，没有「接受 / 拒绝」这个动作，需要的只是
   * 「在这篇长文里把 N 个块逐块走一遍，别让我滚着找」。
   *
   * 三条约束：
   *   1. 只收录**能标亮**的块（行号漂移 / 落在省略行里的不进导航）——
   *      进了导航却跳不过去，比不收录更糟。
   *   2. window 级 scroll / 键盘监听必须能被 teardownDocNav() 摘掉：
   *      否则切到时间流按 ↑↓ 会去改一个已经不在页面上的 docnav。
   *   3. jsdom 里 getBoundingClientRect 恒为 0 —— 滚动同步必须能识别这种情况
   *      并直接跳过，否则回归里当前项永远停在最后一个。
   */
  let docNavItems = []      // [{ id, abs, el }]
  let docNavIdx = 0
  let docNavScroll = null
  let docNavRaf = 0
  let docNavLock = 0        // 程序化滚动期间锁住反向同步，见 docNavGo 注释

  function teardownDocNav() {
    if (docNavScroll) { window.removeEventListener('scroll', docNavScroll); docNavScroll = null }
    if (docNavRaf) { cancelAnimationFrame(docNavRaf); docNavRaf = 0 }
    // 它是 HTML 里的静态节点（不在 main 里），离开文档页必须手动藏起来，
    // 否则回到时间流底部还挂着一条「3/47」
    const box = $('docnav')
    if (box) box.hidden = true
    docNavItems = []
    docNavIdx = 0
  }

  function paintDocNav() {
    const n = docNavItems.length
    if (!n || !$('docnav')) return
    const cur = docNavItems[docNavIdx]
    $('dn-i').textContent = String(docNavIdx + 1)
    $('dn-n').textContent = String(n)
    $('dn-loc').textContent = cur ? 'L' + (cur.abs + 1) : ''
    $('dn-prev').disabled = docNavIdx <= 0
    $('dn-next').disabled = docNavIdx >= n - 1
    const box = $('docnav')
    box.setAttribute('aria-label', `高亮块 ${docNavIdx + 1} / ${n}，第 ${cur ? cur.abs + 1 : '?'} 行`)
    const mid = $('dn-mid')
    if (mid) {
      const b = cur && S.byId.get(cur.id)
      const tip = b ? String(b.title || b.content || '').replace(/\s+/g, ' ').trim().slice(0, 40) : ''
      mid.title = tip
    }
  }

  /** 跳到第 i 个块（越界自动夹紧）；scroll=false 用于「滚动时反向同步」以免自己滚自己 */
  function docNavGo(i, opt) {
    const o = opt || {}
    const n = docNavItems.length
    if (!n) return
    const next = Math.max(0, Math.min(n - 1, i))
    if (next === docNavIdx && o.force !== true) { if (o.scroll !== false) scrollTo; }
    docNavIdx = next
    // 平滑滚动会连续触发 scroll，反向同步此时算出来的还是「原来那一块」，
    // 会把刚加上的序号打回去（连点两次「下一个」只前进一格就是这个原因）。
    // 500ms 覆盖 smooth 动画时长，之后恢复手动滚动的跟随。
    docNavLock = Date.now() + 500
    for (const it of docNavItems) if (it.el) it.el.classList.remove('dl-cur')
    const cur = docNavItems[next]
    if (cur && cur.el) {
      cur.el.classList.add('dl-cur')
      if (o.scroll !== false && typeof cur.el.scrollIntoView === 'function') {
        try { cur.el.scrollIntoView({ block: 'center', behavior: o.smooth ? 'smooth' : 'auto' }) } catch (e) {}
      }
    }
    paintDocNav()
  }

  /** 滚动时反向同步「现在是第几个」（手指滚动也算数，不用非点按钮） */
  function syncDocNavFromScroll() {
    const n = docNavItems.length
    if (!n) return
    if (Date.now() < docNavLock) return
    const H = window.innerHeight || 800
    const anchor = H * 0.42
    let best = 0
    let measured = false
    for (let i = 0; i < n; i++) {
      const el = docNavItems[i].el
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.height > 0) measured = true
      if (r.top <= anchor) best = i
    }
    // jsdom：所有 rect 都是 0 —— 跳过硬同步，否则当前项永远停在最后一块
    if (!measured) return
    if (best !== docNavIdx) { docNavIdx = best; paintDocNav() }
  }

  function setupDocNav(r, rb, view, blocks, missed, startAbs) {
    const box = $('docnav')
    if (!box) return
    const docEl = $('d-doc')
    docNavItems = []
    for (const rg of rb.ranges) {
      const el = docEl && docEl.querySelector(`[data-line="${rg.absStart}"]`)
      // 找不到对应行的块不进导航：进了却跳不过去，比不收录更误导
      if (el) docNavItems.push({ id: rg.id, abs: rg.absStart, el })
    }
    if (!docNavItems.length) { box.hidden = true; return }
    box.hidden = false
    if (docEl) docEl.classList.add('has-docnav')

    // 初始位置：带 ?at= 进来 → 那个块；块已漂移（不在可标亮集合里）→ 退到它前面最近的一块
    const nearestBefore = (abs) => {
      let best = 0
      for (let i = 0; i < docNavItems.length; i++) if (docNavItems[i].abs <= abs) best = i
      return best
    }
    let start = 0
    if (r && r.at) {
      const i = docNavItems.findIndex((x) => x.id === r.at)
      start = i >= 0 ? i : (startAbs != null ? nearestBefore(startAbs) : 0)
    } else if (startAbs != null) {
      start = nearestBefore(startAbs)
    }
    docNavIdx = start
    for (const it of docNavItems) it.el.classList.remove('dl-cur')
    if (docNavItems[start]) docNavItems[start].el.classList.add('dl-cur')
    paintDocNav()

    $('dn-prev').onclick = () => docNavGo(docNavIdx - 1, { smooth: true })
    $('dn-next').onclick = () => docNavGo(docNavIdx + 1, { smooth: true })
    $('dn-mid').onclick = () => openBlocksDrawer(view, blocks, rb.ranges, missed)

    docNavScroll = () => {
      if (docNavRaf) return
      docNavRaf = requestAnimationFrame(() => { docNavRaf = 0; syncDocNavFromScroll() })
    }
    window.addEventListener('scroll', docNavScroll, { passive: true })
  }

  function renderDoc(r) {
    const docs = Array.isArray(S.snap.docs) ? S.snap.docs : []
    const doc = docs.find((d) => d.path === r.path)
    if (!doc) {
      main().innerHTML = `<div class="empty">
        <div class="big">${ic('doc')}</div>
        <div class="t1">这篇文档没有全文</div>
        <div class="t2">${esc(contract.TIER_TEXT.huge)}<br>${(S.snap.warnings || []).map((w) => esc(w)).join('<br>')}</div>
        <button id="d-back">返回</button></div>`
      $('d-back').onclick = () => history.back()
      return
    }

    const blocks = S.snap.blocks.filter((b) => b.filePath === doc.path)
    // v4 精简文档：按 segments 渲染（段间「省略 N 行」），行号一律用原文绝对行号
    const view = docview.buildView(doc)
    const lines = view.lines
    const rb = docview.blockRangesView(view, blocks)
    const ranges = rb.ranges
    const missed = rb.missed
    const toc = docview.buildToc(lines).map((t) => ({ level: t.level, text: t.text, line: docview.absAt(view, t.line) }))
    const located = new Set(ranges.map((r) => r.id)).size
    const drift = missed.filter((id) => {
      const b = blocks.find((x) => x.id === id)
      return !b || !b.context || !Number.isInteger(b.context.lineStart) || !Number.isInteger(b.context.lineEnd)
    }).length
    const offSeg = missed.length - drift
    const seg = view.mode === 'segments'
    const dense = (Array.isArray(S.snap.warnings) ? S.snap.warnings : [])
      .filter((w) => /摘录过密|未进入精简视图|精简/.test(String(w)))

    main().innerHTML = `
      <button class="back" id="d-back">${ic('chev-left')} 返回</button>
      <div class="dochead">
        <div class="dn">${esc(doc.name)}</div>
        <div class="ds">${blocks.length} 个高亮块 · ${located} 处已标亮${drift ? ` · ${drift} 处锚点漂移未标亮` : ''}${offSeg ? ` · ${offSeg} 处落在被省略的行里` : ''}
          · 改 ${esc(views.fmtDate(doc.mtime))}${doc.truncated ? ' · 正文已截断' : ''}</div>
        <div class="db">
          <button class="mini" id="d-info">${ic('list')}<span>目录与信息</span></button>
          ${toc.length ? `<button class="mini" id="d-toc">目录（${toc.length}）</button>` : ''}
          <button class="mini" id="d-blocks">块列表（${blocks.length}）</button>
          <button class="mini" id="d-export">导出这篇</button>
        </div>
        ${seg ? `<div class="dtrim">离线包只带<b>节选</b>（插件为控体积做的精简）：原文 ${view.totalLines} 行，保留 <b>${view.keptLines}</b> 行，省略 ${view.totalLines - view.keptLines} 行${doc.excerptChars ? ` · ${esc(String(doc.excerptChars))} / ${esc(String(doc.textLength || '?'))} 字` : ''}
          ${offSeg ? `<br>${offSeg} 个块所在的行被省略了：在下方「块列表」里仍然完整可见。` : ''}</div>` : ''}
        ${dense.length ? `<div class="dtrim warn">${ic('warn')} ${dense.map((w) => esc(String(w))).join('<br>')}</div>` : ''}
      </div>
      <div class="doc" id="d-doc">${docview.renderViewHtml(view, ranges, { hl: searchCtxQ() })}</div>`

    $('d-back').onclick = () => history.back()
    const infoBtn = $('d-info')
    if (infoBtn) infoBtn.onclick = () => openDocSideDrawer({ doc, view, blocks, toc, ranges, missed, drift, offSeg, located })
    const tocBtn = $('d-toc')
    if (tocBtn) tocBtn.onclick = () => openTocDrawer(toc)
    $('d-blocks').onclick = () => openBlocksDrawer(view, blocks, ranges, missed)
    $('d-export').onclick = () => {
      exp.downloadHtml(doc, blocks, { vaultName: S.snap.vaultName })
      toast('已导出：' + doc.name.replace(/\.md$/i, '') + '.html')
    }

    main().querySelectorAll('.dl-hl').forEach((el) => {
      el.onclick = () => go('#/block/' + encodeURIComponent(el.getAttribute('data-block')) + '?from=doc')
    })

    // 先算出「这次要停在哪个块」（?at= 或 ?line=），位置切换器的初始序号要用它
    let focusAbs = null
    if (r.at) {
      const b = S.snap.blocks.find((x) => x.id === r.at)
      const idx = b ? locateBlockLine(lines, b, view) : null
      focusAbs = idx != null ? docview.absAt(view, idx) : null
    } else if (r.line != null) {
      const n = docview.relToAbs(doc, parseInt(r.line, 10))
      focusAbs = n != null ? n : null
    } else if (r.habs != null) {
      const ha = parseInt(r.habs, 10)
      focusAbs = Number.isFinite(ha) ? ha : null
    }
    setupDocNav(r, rb, view, blocks, missed, focusAbs)

    if (r.at) {
      // 不再只依赖行号（会漂移）。统一用 locateBlockLine：行号可信就用行号，
      // 漂移了就按块正文内容在镜像里重新定位——只读镜像内容稳定，定位可靠。
      if (focusAbs != null) {
        const target = main().querySelector(`.doc [data-line="${focusAbs}"]`)
        if (target) {
          setTimeout(() => {
            target.scrollIntoView({ block: 'center' })
            // 只加 dl-found（按内容找回的临时标亮）：dl-cur 归位置切换器管，两边都加会出现两个"你在这里"
            target.classList.add('dl-found')
          }, 30)
        }
      } else {
        toast('这个块在这篇文档里找不到对应位置（可能已被移动或删除）')
      }
    } else if (r.line != null) {
      // 搜索命中定位：滚到首个命中行
      const n = docview.relToAbs(doc, parseInt(r.line, 10))
      if (n != null) {
        const target = main().querySelector(`.doc [data-line="${n}"]`)
        if (target) {
          setTimeout(() => {
            target.scrollIntoView({ block: 'center' })
            target.classList.add('dl-cur')
          }, 30)
        }
      }
    } else if (r.habs != null) {
      // 大纲收藏定位：按绝对源行号滚到标题（若该行在精简节选中省略，退到其后最近可见行）
      const ha = parseInt(r.habs, 10)
      let el = Number.isFinite(ha) ? main().querySelector(`.doc [data-line="${ha}"]`) : null
      if (!el && Number.isFinite(ha) && view && Array.isArray(view.abs) && view.abs.length) {
        const nextAbs = view.abs.find((x) => x >= ha)
        const useAbs = nextAbs != null ? nextAbs : view.abs[view.abs.length - 1]
        el = main().querySelector(`.doc [data-line="${useAbs}"]`)
      }
      if (el) {
        setTimeout(() => {
          el.scrollIntoView({ block: 'center' })
          el.classList.add('dl-found')
        }, 30)
      } else {
        window.scrollTo(0, 0)
      }
    }
  }

  const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'))

  /** 文档侧边抽屉（2026-12-31）：目录 + 文档信息 + 块列表入口；复用 #drawer 壳，右侧滑出，不占正文区 */
  function openDocSideDrawer(c) {
    const { doc, view, blocks, toc, ranges, missed, drift, offSeg, located } = c || {}
    if (!doc) return
    const totalLines = view.totalLines || (view.lines ? view.lines.length : 0)
    const keptLines = view.keptLines || (view.lines ? view.lines.length : 0)
    const rows = [
      ['文件', doc.name],
      ['篇幅', view.mode === 'segments' ? `节选 ${keptLines} / 原文 ${totalLines} 行` : `${totalLines} 行`],
      ['高亮块', `${blocks.length} 个 · 已标亮 ${located || 0} 处`],
      ['修改时间', views.fmtDate(doc.mtime)],
    ]
    const html = `<div class="docside">
      <section class="docside-info">
        ${rows.map(([k, v]) => `<div class="docside-row"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('')}
        ${drift ? `<div class="docside-warn">${drift} 个块锚点漂移，正文里没有标亮</div>` : ''}
        ${offSeg ? `<div class="docside-warn">${offSeg} 个块落在被节选的省略行里，可在块列表里看全文</div>` : ''}
      </section>
      <section class="docside-toc">
        <h4>目录</h4>
        ${toc && toc.length ? toc.map((t) => `<button class="tocitem l${Math.min(t.level, 4)}" data-line="${t.line}">${esc(t.text)}</button>`).join('') : '<p class="muted">这篇文档没有标题行</p>'}
      </section>
      <div class="docside-acts">
        <button class="mini" data-docside-blocks="1">${ic('layers')}<span>块列表（${blocks.length}）</span></button>
      </div>
    </div>`
    openSideDrawer('目录与信息', html)
    const db = $('drawer-body')
    if (!db) return
    db.querySelectorAll('.tocitem[data-line]').forEach((b) => {
      b.onclick = () => {
        closeDrawer()
        const el = document.querySelector(`.doc [data-line="${b.getAttribute('data-line')}"]`)
        if (el) el.scrollIntoView({ block: 'center' })
      }
    })
    const bb = db.querySelector('[data-docside-blocks]')
    if (bb) bb.onclick = () => openBlocksDrawer(view, blocks, ranges, missed)
  }

  function openTocDrawer(toc) {
    openDrawer('目录', toc.map((t) =>
      `<button class="tocitem l${Math.min(t.level, 4)}" data-line="${t.line}">${esc(t.text)}</button>`).join(''))
    $('drawer-body').querySelectorAll('[data-line]').forEach((b) => {
      b.onclick = () => {
        closeDrawer()
        const el = document.querySelector(`.doc [data-line="${b.getAttribute('data-line')}"]`)
        if (el) el.scrollIntoView({ block: 'center' })
      }
    })
  }

  function openBlocksDrawer(view, blocks, ranges, missed) {
    const sorted = blocks.slice().sort((a, b) => (a.lineNumber ?? 1e9) - (b.lineNumber ?? 1e9))
    const lines = view.lines
    const html = sorted.map((b, i) => {
      const rg = ranges.find((x) => x.id === b.id)
      const idx = rg ? rg.start : locateBlockLine(lines, b, view) // 漂移块也尝试按内容定位
      const ok = idx != null
      const absIdx = ok ? docview.absAt(view, idx) : null
      const off = !ok && missed && missed.indexOf(b.id) >= 0 && b.context
      const label = rg ? `L${absIdx + 1}` : (ok ? `↳${absIdx + 1}` : (off ? '省略' : '漂移'))
      const txt = ok
        ? docview.excerpt(lines, idx, idx + (rg ? rg.end - rg.start : 0), 46)
        : esc((b.content || '').slice(0, 46))
      return `<button class="blkitem" ${ok ? `data-line="${absIdx}"` : (off ? 'data-off="1"' : 'data-drift="1"')}>
        <span class="bn">${i + 1}</span><span class="bt">${ok || !off ? esc(txt) : txt}</span><span class="bl">${label}</span></button>`
    }).join('')
    openDrawer('这篇里的高亮块', html)
    $('drawer-body').querySelectorAll('.blkitem').forEach((b) => {
      b.onclick = () => {
        closeDrawer()
        if (b.hasAttribute('data-drift')) { toast('这个块在离线包里找不到对应位置（可能已被移动或删除）'); return }
        if (b.hasAttribute('data-off')) { toast('这个块所在的行被节选省略了 —— 块正文在卡片里是完整的'); return }
        const el = document.querySelector(`.doc [data-line="${b.getAttribute('data-line')}"]`)
        if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('dl-cur', 'dl-found') }
      }
    })
  }

  let drawerCloseHook = null
  function runDrawerHook() {
    if (!drawerCloseHook) return
    const f = drawerCloseHook
    drawerCloseHook = null
    try { f() } catch (e) {}
  }
  function openDrawer(title, html) {
    runDrawerHook()
    const dr = $('drawer')
    if (dr) dr.classList.remove('drawer-side')
    $('drawer-title').textContent = title
    $('drawer-body').innerHTML = html
    if (dr) dr.hidden = false
  }
  /** 右侧滑出的侧边抽屉（文档目录与信息用）；同一 #drawer 壳 */
  function openSideDrawer(title, html) {
    runDrawerHook()
    const dr = $('drawer')
    if (!dr) return
    dr.classList.add('drawer-side')
    $('drawer-title').textContent = title
    $('drawer-body').innerHTML = html
    dr.hidden = false
  }
  function closeDrawer() {
    runDrawerHook()
    const dr = $('drawer')
    if (dr) { dr.hidden = true; dr.classList.remove('drawer-side') }
  }

  /* ---------------------------------------------------------- 块详情 */

  function renderBlock(r) {
    const b = S.snap.blocks.find((x) => x.id === r.id)
    if (!b) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('search')}</div><div class="t1">找不到这个块</div>
        <div class="t2">它可能已被删除，或这份快照不是最新的。</div><button id="b-back">返回</button></div>`
      $('b-back').onclick = () => window.__HLB_back()
      return
    }

    // 2026-12-31 块详情 / 频道细读页重做：主卡（标题·正文·备注·标签·使用次数）→ 出处卡（文档·行号·章节 + 原文连续片段）→ 操作 → 相关
    // 原文片段：上文（后 3 行，淡）→ 本块（强调竖条 + 摘要）→ 下文（前 3 行，淡），不再拆成「上文（后 3 行）」这种抽象结构
    const ctx = b.context
    const docName = b.fileName || b.filePath || ''
    const line = ctx && Number.isInteger(ctx.lineStart) ? ctx.lineStart + 1 : 0
    const secPath = ctx && Array.isArray(ctx.sectionPath) && ctx.sectionPath.length ? ctx.sectionPath.join(' › ') : ''
    const beforeL = ctx && ctx.before ? ctx.before.split('\n').map((s) => s.trim()).filter(Boolean).slice(-3) : []
    const afterL = ctx && ctx.after ? ctx.after.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 3) : []
    const tbBk = typeof splitTitleBody === 'function' ? splitTitleBody(b) : { title: b.title || '', body: b.content || '' }
    const bodySnippet = String(tbBk.body || b.content || '').replace(/\s+/g, ' ').trim().slice(0, 110)
    const srcCard = docName ? `<section class="sec bk-src">
      <div class="ctx">
        <div class="seg hi">${ic('doc')} <span class="bk-src-name">${esc(docName)}</span>${line ? `<span class="bk-src-line">第 ${line} 行</span>` : ''}</div>
        ${secPath ? `<div class="seg bk-src-path">${esc(secPath)}</div>` : ''}
      </div>
      ${(beforeL.length || afterL.length) ? `<div class="bk-ctx">
        ${beforeL.map((l) => `<div class="bk-ctx-l">${esc(l)}</div>`).join('')}
        <div class="bk-ctx-hl"><span class="bk-ctx-tag">本块</span><span class="bk-ctx-txt">${esc(bodySnippet)}${bodySnippet.length >= 110 ? '…' : ''}</span></div>
        ${afterL.map((l) => `<div class="bk-ctx-l">${esc(l)}</div>`).join('')}
      </div>` : ''}
    </section>` : ''

    const status = (b.meta && b.meta.cardStatus) ? STATUS[b.meta.cardStatus] || b.meta.cardStatus : ''
    const hasDocs = Array.isArray(S.snap.docs) && S.snap.docs.length > 0
    const hlq = searchCtxQ()
    const lv = store.likeLevel(b.id)
    // 相关卡片：同文档 / 共标签 / 同主题 加权。给理由，不猜。
    // 使用次数：全局来自快照（插件重算发布，可能滞后），本机来自 hlb:cite 台账。
    // 两个数分开摆，不相加 —— 本机记录可能已经被插件合并进全局值。
    const um = b.meta || {}
    const gUse = Number(um.usageCount) || 0
    const gLast = Number(um.lastUsedAt) || 0
    const myUse = store.citeLogFor(b.id)
    // 本机口径 = 「复制/引用动作台账」与「回复分析判定的借用」取较大值（两处都可能记同一动作，不相加）
    const myN = Math.max(myUse.length, store.citeCount(b.id))
    const myLast = myUse.reduce((mx, x) => Math.max(mx, Number(x.ts) || 0), 0)
    const usageStrip = (gUse || myN) ? `<div class="bk-usage">
        <span><i>全局</i><b>${gUse}</b> 次${gLast ? ` · 最近 ${esc(views.relativeTime(gLast))}` : ''}</span>
        <span><i>本机</i><b>${myN}</b> 次${myLast ? ` · 最近 ${esc(views.relativeTime(myLast))}` : ''}</span>
      </div>
      <div class="bk-usage-note">全局口径由插件重算、随快照发布，可能滞后；本机只记这台设备的复制/引用</div>` : ''

    const rel = relatedBlocks(b, 4)
    const relSec = rel.length ? `<div class="sec"><h4>你可能也想看</h4>
      ${rel.map((x) => `<div class="rel-item" data-rel="${esc(x.b.id)}">
        <div class="rel-t">${esc(String(x.b.title || x.b.content || '').replace(/\s+/g, ' ').trim().slice(0, 46) || '（无标题）')}</div>
        <div class="rel-w">${esc(x.why.join(' · '))}</div>
      </div>`).join('')}
    </div>` : ''

    main().innerHTML = `
      <button class="back" id="b-back">${ic('chev-left')} 返回</button>
      <article class="bk-card">
        <div class="bk-card-meta">${esc(views.relativeTime(views.blockCreatedAt(b)))} · ${esc(new Date(views.blockCreatedAt(b)).toLocaleString('zh-CN'))}</div>
        ${b.title ? `<div class="bk-title">${hlText(esc(b.title), hlq)}</div>` : ''}
        <div class="bk-body">${docview.mdInline(hlText(esc(stripTrailingTagLine(b.content || '')), hlq))}</div>
        ${b.note ? `<div class="bk-note"><span class="bk-note-l">备注</span><div class="bk-note-t">${docview.mdInline(hlText(esc(b.note), hlq))}</div></div>` : ''}
        <div class="f-meta bk-tags">
          ${(b.tags || []).map((t) => tagPill(t)).join('') || '<span class="muted">无标签</span>'}
          ${b.theme ? `<span class="theme">${esc(b.theme)}</span>` : ''}
          ${status ? `<span class="badge">${esc(status)}</span>` : ''}
        </div>
        ${usageStrip}
      </article>
      ${srcCard}
      <div class="ops">
        <button id="o-copy" data-block="${esc(b.id)}">${ic('copy')} 复制正文${store.copyCount(b.id) ? ` · 已复制 ${store.copyCount(b.id)} 次` : ''}</button>
        <button id="o-note">${ic('note')} 引用到闪念${store.noteCountFor(b.id) ? ` · 写过 ${store.noteCountFor(b.id)} 条` : ''}</button>
        ${hasDocs ? `<button id="o-doc">${ic('doc')} 看全文并定位</button>` : ''}
        <button id="o-like" class="${lv === 1 ? 'on' : ''}">${ic('like', lv >= 1 ? 'i-on' : '')} 喜欢</button>
        <button id="o-love" class="${lv === 2 ? 'on-love' : lv ? '' : 'ghost'}">${ic('like', lv === 2 ? 'i-on' : '')} 特别喜欢</button>
        <button class="ghost" id="o-open">${ic('arrow-up-right')} 在 Obsidian 打开</button>
        ${line ? `<button class="ghost" id="o-line">${ic('paragraph')} 精确到第 ${line} 行（需 Advanced URI）</button>` : ''}
      </div>
      ${relSec}`

    $('b-back').onclick = () => window.__HLB_back()
    main().querySelectorAll('[data-rel]').forEach((el) => {
      el.onclick = () => go('#/block/' + encodeURIComponent(el.getAttribute('data-rel')))
    })
    $('o-copy').onclick = () => copyText(b.content || '', b.id)
    $('o-note').onclick = () => quoteBlockToNote(b)
    $('o-like').onclick = () => {
      const cur = store.likeLevel(b.id)
      store.setLike(b.id, cur === 1 ? 0 : 1, likeMetaOf(b))
      toast(store.likeLevel(b.id) ? '已喜欢' : '已取消喜欢')
      render()
    }
    $('o-love').onclick = () => {
      const cur = store.likeLevel(b.id)
      store.setLike(b.id, cur === 2 ? 0 : 2, likeMetaOf(b))
      toast(store.likeLevel(b.id) === 2 ? '已特别喜欢' : '已取消喜欢')
      render()
    }
    const docBtn = $('o-doc')
    if (docBtn) docBtn.onclick = () => openDoc(b)
    $('o-open').onclick = () => jump.open(jump.openUrl(S.snap.vaultName, b.filePath), toast)
    const lineBtn = $('o-line')
    if (lineBtn) lineBtn.onclick = () => jump.open(jump.advancedUriUrl(S.snap.vaultName, b.filePath, line - 1), toast)
  }

  function copyText(t, id) {
    const done = () => {
      if (!id) { toast('已复制'); return }
      const n = store.bumpCopy(id)
      // 引用台账（v24）：记的是「哪块、什么时候、复制了多长」，不是只记次数。
      // 300ms 节流写盘，连续点复制不会卡主线程。
      store.pushCite({ id, ts: Date.now(), mode: 'copy', chars: String(t || '').length, excerpt: t })
      toast(n > 1 ? `已复制 · 第 ${n} 次` : '已复制')
      // 就地更新复制角标（不整页重渲染，避免列表被弹回顶部）
      const attr = `[data-block="${id.replace(/"/g, '\\"')}"]`
      document.querySelectorAll('.card' + attr + ' .row').forEach((row) => {
        let cp = row.querySelector('.cp')
        if (n > 0) {
          if (!cp) { cp = document.createElement('span'); cp.className = 'cp'; row.appendChild(cp) }
          cp.textContent = '⧉ ' + n
          cp.title = `已在 App 内复制 ${n} 次`
        } else if (cp) cp.remove()
      })
      // 块详情 ops 按钮文案同步
      const oc = document.getElementById('o-copy')
      if (oc && oc.getAttribute('data-block') === id) oc.textContent = `复制正文 · 已复制 ${n} 次`
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(done).catch(() => fallbackCopy(t, done))
    } else fallbackCopy(t, done)
  }
  function fallbackCopy(t, done) {
    try {
      const ta = document.createElement('textarea')
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'
      document.body.appendChild(ta); ta.select()
      document.execCommand('copy'); document.body.removeChild(ta); done()
    } catch { toast('复制失败，请长按选择文本') }
  }

  /* ------------------------------------------------------------ 搜索 */

  /* ------------------------------------------------------------ 搜索页 */

  /** 搜索范围 chips（页面内控件，与顶栏 select 双向同步） */
  function scopeChipsHtml() {
    return `<div class="scopes">${views.SEARCH_SCOPES.map((s) =>
      `<button class="sc-chip${S.scope === s.key ? ' on' : ''}" data-scope="${s.key}">${s.label}</button>`).join('')}</div>`
  }

  function bindScopeChips() {
    main().querySelectorAll('[data-scope]').forEach((c) => {
      c.onclick = () => {
        S.scope = c.getAttribute('data-scope')
        $('scope').value = S.scope
        store.saveScope(S.scope)
        render()
      }
    })
  }

  /** 搜索页过滤选项：全部标签 / 全部主题（按出现次数降序） */
  function searchFilterOpts() {
    const blocks = (S.snap && S.snap.blocks) || []
    const tagCount = new Map()
    const themeCount = new Map()
    for (const b of blocks) {
      for (const t of (b.tags || [])) { const k = String(t); tagCount.set(k, (tagCount.get(k) || 0) + 1) }
      if (b.theme) themeCount.set(b.theme, (themeCount.get(b.theme) || 0) + 1)
    }
    const tags = Array.from(tagCount.entries()).sort((a, b) => b[1] - a[1]).map(([t]) => t)
    const themes = Array.from(themeCount.entries()).sort((a, b) => b[1] - a[1]).map(([t]) => t)
    return { tags, themes }
  }

  /** 搜索页过滤条：限制标签 / 主题范围（简单条件筛选） */
  function searchFiltersHtml() {
    const { tags, themes } = searchFilterOpts()
    if (!tags.length && !themes.length) return ''
    const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${label}</option>`
    const active = !!(S.searchTag || S.searchTheme)
    return `<div class="sfilters">
      <label class="sf"><span class="sf-k">限定标签</span>
        <select class="sf-sel" id="sf-tag">${opt('', S.searchTag, '全部标签')}${tags.map((t) => opt(t, S.searchTag, '#' + t)).join('')}</select>
      </label>
      <label class="sf"><span class="sf-k">限定主题</span>
        <select class="sf-sel" id="sf-theme">${opt('', S.searchTheme, '全部主题')}${themes.map((t) => opt(t, S.searchTheme, t)).join('')}</select>
      </label>
      ${active ? '<button class="sf-clear" id="sf-clear">清除筛选</button>' : ''}
    </div>`
  }

  function bindSearchFilters() {
    const tg = $('sf-tag'), th = $('sf-theme'), cl = $('sf-clear')
    if (tg) tg.onchange = () => { S.searchTag = tg.value; render() }
    if (th) th.onchange = () => { S.searchTheme = th.value; render() }
    if (cl) cl.onclick = () => { S.searchTag = ''; S.searchTheme = ''; render() }
  }

  /** 搜索页结果过滤：标签（搜索专用优先，否则沿用全局标签筛选）+ 主题 */
  function passSearchFilter(b) {
    if (S.searchTag) { if (!matchTag(b, S.searchTag)) return false }
    else if (!matchTagSel(b)) return false
    if (S.searchTheme && b.theme !== S.searchTheme) return false
    return true
  }

  /**
   * 逻辑查询的执行路径（v24）
   *
   * 为什么单独一条路：纯关键词走 views.search 的「索引 + indexOf」快路径（每键零分配），
   * 而 `tag:#灵感 AND -废弃 after:2026-06` 这种必须逐块求值。两条路分开，
   * 常用路径不为一周用一次的语法付费。
   */
  function searchAdvanced(parsed) {
    const out = { blocks: [], docs: [] }
    if (!S.snap) return out
    const ix = views.snapIndex(S.snap)
    const ctx = {
      isLiked: (id) => !!store.likeLevel(id),
      isArchived: (id) => store.isArchived(id),
      createdMs: (b) => views.blockCreatedAt(b),
      ix: null,
    }
    const hits = []
    for (const b of S.snap.blocks) {
      const e = ix.blocks.get(b.id)
      if (!e) continue
      ctx.ix = e
      if (query.matches(b, parsed, ctx)) hits.push(b)
    }
    // 时间新→旧：逻辑查询没有相关性排序（没有词频意义），按"最近的先看"更符合直觉
    hits.sort((a, b) => (views.blockCreatedAt(b) || 0) - (views.blockCreatedAt(a) || 0))
    out.blocks = hits

    // 文档范围：命中的块所在文档 ∪ 正文里含正向词的文档
    const seen = new Set()
    const byPath = new Map(hits.map((b) => [b.filePath, (b.filePath && 1) || 0]))
    for (const d of (S.snap.docs || [])) {
      if (!d || !d.path) continue
      const low = String(d.text || '').toLowerCase()
      let n = 0, at = -1
      for (const t of parsed.positiveTexts) {
        const key = String(t).toLowerCase()
        if (!key) continue
        let from = 0, i = 0
        while ((i = low.indexOf(key, from)) >= 0) { n++; if (at < 0) at = i; from = i + key.length; if (n > 999) break }
      }
      if (byPath.has(d.path) || n) {
        if (seen.has(d.path)) continue
        seen.add(d.path)
        out.docs.push({ doc: d, hits: n || 1, at })
      }
    }
    out.docs.sort((a, b) => b.hits - a.hits)
    return out
  }

  /** 把解析结果摊成一行小标签，让用户看清「系统到底理解成了什么」 */
  function queryChipsHtml(parsed) {
    const label = (t) => {
      if (t.field === 'text') return `「${t.value}」`
      const name = { tag: '标签', file: '文件', is: '状态', after: '之后', before: '之前', theme: '主题', note: '备注', title: '标题' }[t.field] || t.field
      const v = t.field === 'tag' ? '#' + t.value : t.value
      return `${name} ${v}`
    }
    const groups = parsed.groups.map((g) => g.map((t) => `<span class="qchip${t.neg ? ' neg' : ''}">${t.neg ? '排除 ' : ''}${esc(label(t))}</span>`).join('<i class="qand">+</i>'))
    return `<div class="qchips">${groups.join('<i class="qor">或</i>')}</div>`
  }

  /**
   * 拼音首字母索引：按快照指纹缓存，只建一次。
   * 为什么单独一份而不是塞进 views 的小写索引：首字母串只用得上「块范围内搜」，
   * 文档全文与标签搜索用不到，没必要为它们付这份内存。
   * 内容截前 2400 字——拼音搜索找的是"这段话里有没有这几个音"，不是全文比对。
   */
  let pyIdx = null
  let pyKey = ''
  function pinyinIndex() {
    const key = String(S.sha || '') + ':' + (S.snap ? S.snap.blocks.length : 0)
    if (pyIdx && pyKey === key) return pyIdx
    pyIdx = new Map()
    for (const b of (S.snap ? S.snap.blocks : [])) {
      const t = (String(b.title || '') + '\n' + String(b.content || '')).slice(0, 2400)
      pyIdx.set(b.id, pinyin.initials(t))
    }
    pyKey = key
    return pyIdx
  }

  /** 拼音首字母搜索：纯字母查询，在首字母串里找子串 */
  function searchPinyin(q) {
    const needle = String(q || '').toLowerCase().replace(/\s+/g, '')
    if (!needle || !S.snap) return { blocks: [], docs: [] }
    const idx = pinyinIndex()
    const hits = []
    for (const b of S.snap.blocks) {
      const s = idx.get(b.id) || ''
      const at = s ? s.indexOf(needle) : -1
      if (at >= 0) hits.push({ b, at })
    }
    // 排序：命中越靠前越相关（标题在拼接串最前面，天然优先），位置相同再按时间新→旧。
    // 纯按时间排会出现"打了 zd，第一条是正文中段才提到制度"这种看着没道理的结果。
    hits.sort((x, y) => x.at - y.at || views.blockCreatedAt(y.b) - views.blockCreatedAt(x.b))
    return { blocks: hits.map((h) => h.b), docs: [] }
  }

  function renderSearch() {
    const q = (S.q || '').trim()
    if (!q) return renderSearchLanding()

    // 逻辑语法（v24）：带字段/引号/OR/排除的查询走解析器，纯关键词仍走老的高速路径
    const parsed = query.parse(q)
    const adv = parsed.advanced
    // 拼音首字母（v24）：只在「块」范围、纯字母、且没写语法指令时启用。
    // 写 `tag:js` 这种不该被当成拼音——那是标签查询，语法优先。
    const py = !adv && S.scope === 'block' && pinyin.looksPinyin(q)
    const res = adv ? searchAdvanced(parsed) : (py ? searchPinyin(q) : views.search(S.snap, q, S.scope))
    // 高亮只标真正被搜的词：`is:liked` 不是内容，标黄了反而让人以为数据里有这串字
    const hl = adv ? (parsed.positiveTexts.length ? parsed.positiveTexts : q) : q
    const scopeLabel = (views.SEARCH_SCOPES.find((s) => s.key === S.scope) || {}).label || ''
    // hits 为 0 时干脆不写「· 0 处」：纯语法查询（tag: / is:）本来就没有内容词可标，
    // 摆个 0 在那里会让人以为搜索没生效。
    const head = (n, unit, hits, label) =>
      `<div class="sres-h"><span class="sres-scope">${esc(label || (adv ? '逻辑查询' : scopeLabel))}</span>` +
      `<span class="sres-n">命中 <b>${n}</b> ${unit}${hits ? ` · <b>${hits}</b> 处` : ''}</span></div>`
    const bar = scopeChipsHtml() + searchFiltersHtml() + (adv ? queryChipsHtml(parsed) : '')

    if (S.scope === 'doc') {
      // 主题/标签筛选对文档同样生效：文档里存在满足条件的块才算命中
      let allowPaths = null
      if (S.searchTheme || S.searchTag) {
        allowPaths = new Set()
        for (const b of (S.snap.blocks || [])) if (passSearchFilter(b)) allowPaths.add(b.filePath)
      }
      const docs = res.docs.filter((x) =>
        (!S.tagFilter || filteredDocPaths().has(x.doc.path)) && (!allowPaths || allowPaths.has(x.doc.path)))
      const items = docs.map(({ doc, hits, at }) => {
        const raw = doc.text || ''
        const lineNo = at >= 0 ? raw.slice(0, at).split('\n').length - 1 : 0
        let snip = ''
        if (at >= 0) {
          const s = Math.max(0, at - 22), e = Math.min(raw.length, at + 34 + Math.max(2, Array.isArray(hl) ? hl[0].length : q.length))
          snip = raw.slice(s, e).replace(/\s+/g, ' ').trim()
          if (s > 0) snip = '…' + snip
          if (e < raw.length) snip += '…'
        }
        return `<div class="fileitem" data-path="${esc(doc.path)}" data-line="${lineNo}">
          <div class="fi-n">${hits}<small>处</small></div>
          <div class="fi-main"><div class="fi-name">${hlText(esc(doc.name), q)}</div>
            ${snip ? `<div class="fi-snip">${hlText(esc(snip), q)}</div>` : ''}
            <div class="fi-sub">${doc.blockCount} 块 · 改 ${esc(views.fmtDate(doc.mtime))}</div></div>
        </div>`
      }).join('')
      const totalHits = docs.reduce((n, x) => n + x.hits, 0)
      main().innerHTML = head(docs.length, '篇', totalHits) + bar + (items || noResult(q))
      bindScopeChips()
      bindSearchFilters()
      main().querySelectorAll('.fileitem').forEach((it) => {
        it.onclick = () => go('#/doc/' + encodeURIComponent(it.getAttribute('data-path')) + '?line=' + it.getAttribute('data-line'))
      })
      fitExcerpts()   // 文档全文搜索的摘要同样会半行截断，一套逻辑一起收
      return
    }

    const blocks = res.blocks.filter(passSearchFilter)
    const totalHits = blocks.reduce((n, b) => n + countHits(b, hl, S.scope), 0)
    // 惰性单元：宽泛查询可能命中上千块，只拼真正要挂载的那批
    // forceOpen（v23）：命中经常落在三行截断里 —— 搜到了却看不见，等于没搜到。
    // 搜索态一律展开命中卡，把 <mark> 真正露出来（离开搜索页后自然恢复折叠）。
    const units = blocks.map((b) => ({ b, opts: { hl, forceOpen: true } }))
    // 拼音命中是"读音"命中，正文里根本没有那几个字母 → 标不出黄。
    // 不解释一句，用户会觉得"它凭什么把这块拎出来"。
    const pyTip = py
      ? `<div class="sres-py">按<b>拼音首字母</b>匹配，同音字都算命中（所以正文里没有可标黄的字）。多打几个字母更准。</div>`
      : ''
    main().innerHTML = head(blocks.length, '块', totalHits,
      py ? `拼音首字母「${q}」` : '') + bar + pyTip + (units.length ? '' : (py ? noResultPinyin(q) : noResult(q)))
    if (units.length) mountUnits(main(), units)
    bindScopeChips()
    bindSearchFilters()
    bindCards()
    scrollToFirstHit(Array.isArray(hl) ? hl.join(' ') : hl)
  }

  /**
   * 滚到第一处命中：只在命中不在视野里时才滚，且同一个查询只滚一次。
   * （边打字边跳页面是灾难，所以 q 没变就不动。）
   */
  function scrollToFirstHit(q) {
    if (!q || lastScrolledQ === q) return
    lastScrolledQ = q
    const m = main().querySelector('mark.q')
    if (!m) return
    const r = m.getBoundingClientRect()
    const vh = window.innerHeight || 0
    if (r.top >= 0 && r.top <= vh * 0.7) return
    try { m.scrollIntoView({ block: 'center', behavior: 'auto' }) } catch { m.scrollIntoView() }
  }

  /** 记一次搜索历史（太短的不记，避免留下 "a" 这种噪音） */
  function rememberSearch(q) {
    const s = String(q || '').trim()
    if (s.length >= 2) store.pushSearchHist(s)
  }

  /** 搜索落地页（无关键词）：范围切换 + 最近搜索 + 常用标签快捷入口 */
  function renderSearchLanding() {
    const st = views.buildStats(S.snap)
    const hot = (st.topTags || []).slice(0, 12)
    const hist = store.loadSearchHist()
    const histHtml = hist.length ? `<div class="sland-sec">最近搜索<button class="sh-clear" id="sh-clear">清空</button></div>
      <div class="sh-list">${hist.map((h) => `<button class="sh-chip" data-hist="${esc(h)}" title="点击重搜 · 长按删除">${esc(h)}</button>`).join('')}</div>` : ''
    // v39：整页改左对齐 + 结构化技巧条。
    // 旧版是「居中大标题 + 一段 inline 说明」，412px 上 <code>tag:读书</code>
    // 会被从中间拆成「tag:读 / 书」两行，视觉上像乱码；三个范围按钮居中、
    // 下面一行筛选器却左对齐，两行左边界错开，还出现两个「标签」。
    main().innerHTML = `<div class="sland">
      <div class="sland-hero">
        <div class="sland-big" aria-hidden="true">${ic('search')}</div>
        <div class="sland-hero-t">
          <div class="sland-t1">搜索全部高亮块</div>
          <div class="sland-t2">输入关键词，或从下面的常用标签开始</div>
        </div>
      </div>
      <div class="sland-tips">
        <span class="sland-tip"><code>js</code> 拼音首字母</span>
        <span class="sland-tip"><code>tag:读书</code> 按标签</span>
        <span class="sland-tip"><code>is:liked</code> 只看喜欢</span>
      </div>
      <div class="sland-cap">搜索范围</div>
      ${scopeChipsHtml()}
      ${searchFiltersHtml()}
      ${histHtml}
      ${hot.length ? `<div class="sland-sec">常用标签</div><div class="sland-tags">${hot.map((t) =>
        `<button class="tag" data-hot="${esc(t.tag)}">#${esc(t.tag)}</button>`).join('')}</div>` : ''}
    </div>`
    bindScopeChips()
    bindSearchFilters()
    // 历史 chip：点一下复现；长按 500ms 删除单条
    main().querySelectorAll('[data-hist]').forEach((c) => {
      let timer = 0
      let long = false
      const q = c.getAttribute('data-hist')
      c.onpointerdown = () => {
        long = false
        timer = setTimeout(() => {
          long = true
          store.delSearchHist(q)
          render()
        }, 500)
      }
      c.onpointerup = c.onpointerleave = () => clearTimeout(timer)
      c.onclick = () => {
        if (long) return
        clearTimeout(timer)
        $('q').value = q
        $('q-clear').hidden = false
        S.q = q
        store.pushSearchHist(q)
        render()
      }
    })
    const shClear = $('sh-clear')
    if (shClear) shClear.onclick = () => { store.clearSearchHist(); render() }
    main().querySelectorAll('[data-hot]').forEach((c) => {
      c.onclick = () => {
        const tag = c.getAttribute('data-hot')
        $('q').value = tag
        $('q-clear').hidden = false
        S.q = tag
        S.scope = 'tag'
        $('scope').value = 'tag'
        store.saveScope('tag')
        store.pushSearchHist(tag)
        render()
      }
    })
    // 用户主动进搜索页（点 tab / 打字）才抢焦点，避免开机就弹键盘
    if (searchFocusWanted) { searchFocusWanted = false; $('q').focus() }
  }

  const noResult = (q) => `<div class="empty"><div class="big">${ic('search')}</div><div class="t1">没有匹配${q ? `“${esc(q)}”` : ''}</div>
    <div class="t2">换个关键词，或切换搜索范围试试。</div></div>`

  // 拼音搜不到时要说清「我按首字母找过了」——否则用户会以为跟中文搜索一样只是没命中，
  // 而实际上可能是他打了全拼（jiansuo）这里只认首字母（js）
  const noResultPinyin = (q) => `<div class="empty"><div class="big">${ic('font')}</div><div class="t1">没有拼音首字母是「${esc(q)}」的块</div>
    <div class="t2">这里是按<b>首字母</b>找的：<code>js</code> → 检索、<code>fl</code> → 复利。<br>
    打了全拼（<code>jiansuo</code>）的话，换成首字母，或直接打中文。</div></div>`

  /* ------------------------------------------------------------ Tab */

  function renderTab() {
    const tab = S.tab
    document.querySelectorAll('.tab[data-tab]').forEach((t) => t.classList.toggle('on', t.getAttribute('data-tab') === tab))
    // 「⋯」按钮：当前不在常驻 tab 栏里就高亮；今天还没回顾就在它上面点个小点
    const more = $('tab-more')
    if (more) {
      more.classList.toggle('on', MORE_KEYS.includes(tab) || tab === 'settings')
      more.classList.toggle('has-dot', reviewPending())
      more.title = reviewPending() ? '全部视图（今天还没回顾）' : '全部视图'
    }
    if (tab === 'data') return renderData()
    if (tab === 'library') return renderLibrary()
    if (tab === 'me') return renderMePage()
    if (tab === 'rhythm') return renderRhythmPage()
    if (tab === 'plugin-usage') return renderPluginUsagePage()
    if (tab === 'home') return renderHome()
    if (tab === 'channel') return renderChannelPage(parseHash().chId || '')
    if (tab === 'files' || tab === 'incr') return renderFiles()
    if (tab === 'docs') return renderDocs()
    if (tab === 'flip') return renderFlip()
    if (tab === 'like') return renderLikes()
    if (tab === 'calendar') return renderCalendar()
    if (tab === 'review') return renderReview()
    if (tab === 'stats') return renderStats()
    if (tab === 'grow') return renderGrow()
    if (tab === 'health') return renderHealth()
    if (tab === 'search') return renderSearch()
    if (tab === 'updates') return renderUpdates()
    if (tab === 'archive') return renderArchive()
    if (tab === 'reply') return renderReply()
    if (tab === 'note') return renderNotes()
    if (tab === 'draft') return renderDraft()
    if (tab === 'galaxy') return renderGalaxyPage()
    return renderTimeline()
  }

  /** 星系星图（App 1.2 起）：深空画布由 HL.galaxyView 接管；跳回原块 / 文档全文 / Obsidian 全部复用 App 既有跳转 */
  function renderGalaxyPage() {
    const M = window.HL && HL.galaxyModel
    const V = window.HL && HL.galaxyView
    if (!M || !V) {
      main().innerHTML = '<div class="empty"><div class="t1">星系星图组件未加载</div><button type="button" id="gx-reload">重新加载</button></div>'
      const rb = $('gx-reload')
      if (rb) rb.onclick = () => location.reload()
      return
    }
    const blocks = S.snap && Array.isArray(S.snap.blocks) ? S.snap.blocks : []
    const jumpMod = (window.HL && HL.jump) || null
    V.mount(main(), {
      openBlock: (blockId) => {
        go('#/block/' + encodeURIComponent(blockId))
        window.scrollTo(0, 0)
      },
      openDocFile: (filePath, blockId) => {
        const hasDoc = Array.isArray(S.snap && S.snap.docs) && S.snap.docs.some((d) => d && d.path === filePath)
        if (hasDoc) {
          go('#/doc/' + encodeURIComponent(filePath) + (blockId ? '?at=' + encodeURIComponent(blockId) : ''))
          window.scrollTo(0, 0)
          return
        }
        if (jumpMod && S.snap) jumpMod.open(jumpMod.openUrl(S.snap.vaultName, filePath), toast)
      },
      openInObsidian: (filePath, lineNumber) => {
        if (!filePath || !S.snap || !jumpMod) return
        const url = lineNumber != null ? jumpMod.advancedUriUrl(S.snap.vaultName, filePath, lineNumber) : jumpMod.openUrl(S.snap.vaultName, filePath)
        jumpMod.open(url, toast)
      },
      copyBlock: (blockId, content) => { copyText(String(content || ''), blockId || '') },
      copyText: (text) => { copyText(String(text || ''), '') },
      openInfo: (title, html) => openDrawer(title, html),
      closeDrawer: () => closeDrawer(),
      toast: (m) => toast(m),
    }, blocks)
  }

  /* ------------------------------------------------------ 镜像更新记录 */

  const pad2u = (n) => String(n).padStart(2, '0')
  /** 插件导出时间的「日 时:分」 */
  const genStamp = (ms) => {
    if (!ms) return '—'
    const d = new Date(ms)
    return `${views.fmtDate(ms)} ${pad2u(d.getHours())}:${pad2u(d.getMinutes())}`
  }

  /* ------------------------------------------------------ 回复 ↔ 卡片（B1.5） */

  /**
   * 相似度索引：跟着快照走，内存里只建一次。
   * 333 块约 23ms、2000 块约 140ms —— 所以只在真正打开「回复」视图时才建，
   * 不能放到启动路径上。
   */
  let simIdx = null
  let simKey = ''
  function similarIndex() {
    const key = `${S.sha}|${S.gen}|${S.snap ? S.snap.blocks.length : 0}`
    if (simIdx && simKey === key) return simIdx
    simIdx = similar.buildIndex(S.snap ? S.snap.blocks : [])
    simKey = key
    return simIdx
  }

  /** 块的显示名：标题优先，否则正文前 18 字 */
  function blockLabel(id) {
    const b = S.byId.get(id)
    if (!b) return '（这张卡已不在本次快照里）'
    const t = String(b.title || '').trim() || String(b.content || '').replace(/\s+/g, ' ').trim()
    return t.slice(0, 18) || '（无标题）'
  }

  const KIND_TXT = { quote: '原样引用', edit: '改写', own: '你自己的话' }

  function renderReply() {
    const list = store.loadReplies()
    const hist = list.slice(0, 10).map((r) => {
      const n = (r.src || []).length
      return `<div class="rp-hrow" data-rtext="${esc(r.text.slice(0, 20000))}">
        <span class="rp-ht">${esc(r.text.replace(/\s+/g, ' ').slice(0, 46))}</span>
        <span class="rp-hm">${n ? `借了 ${n} 张` : '全原创'} · 原创 ${Math.round((r.ownRatio || 0) * 100)}% · ${esc(views.relativeTime(r.ts))}</span>
      </div>`
    }).join('')

    // 一条记录都没有时，光给一个空 textarea 会让人不知道这页能干什么
    const tips = list.length ? '' : `<div class="rp-tip">
      <div class="rp-tip-r"><b>写完再回头看</b>把已经发出去的回复粘进来，它按字句比对，
        告诉你这段话借了哪几张卡、哪几句是你自己加的。</div>
      <div class="rp-tip-r"><b>写之前先找卡</b>草稿写一半按「我准备写点什么」，
        它把贴得上的卡拎出来，省得一本本翻。</div>
      <div class="rp-tip-r"><b>比对在本地做</b>不上传、不联网。回复原文只留在这台设备上，
        最多 200 条，删掉哪条，哪条的引用计数就跟着回去。</div>
      <div class="rp-tip-n">认的是三字一组的字句，不是整句照搬——换语序、换虚词、掺自己的话都还能认出来；
        只撞上一两个常用词不算。</div>
    </div>`

    main().innerHTML = `<div class="rp">
      <div class="rp-h">把刚发出去的回复贴进来，看看这段借了哪几张卡。</div>
      <textarea id="rp-text" class="rp-text" rows="6" placeholder="粘贴论坛 / 群里的回复原文。改写过的也算——它认的是字句，不是标点。"></textarea>
      <div class="rp-acts">
        <button class="rp-go" id="rp-analyze">看看借了谁</button>
        <button class="rp-ghost" id="rp-suggest">我准备写点什么 ›</button>
      </div>
      <div id="rp-out" class="rp-out"></div>
      ${list.length ? `<div class="rp-hh">最近 ${list.length} 条 · 点一条重新看</div>${hist}` : tips}
    </div>`

    // 重新分析历史里的一条
    main().querySelectorAll('[data-rtext]').forEach((row) => {
      row.onclick = () => {
        $('rp-text').value = row.getAttribute('data-rtext')
        $('rp-analyze').click()
      }
    })

    // ① 写后归档：这段回复借了谁
    $('rp-analyze').onclick = () => {
      const text = $('rp-text').value.trim()
      if (text.length < 8) { notify('太短了，至少写两句再试', { level: 'warn' }); return }
      const t0 = performance.now ? performance.now() : Date.now()
      const r = similar.analyze(similarIndex(), text)
      const ms = Math.round((performance.now ? performance.now() : Date.now()) - t0)
      // 同一段文字只记一次（反复点"看看"不该把计数刷上去）
      const dup = store.loadReplies().some((x) => x.text === text)
      if (!dup) {
        store.addReply({ text, src: r.matches, ownRatio: r.ownRatio })
      }
      $('rp-out').innerHTML = replyResultHtml(r, { saved: !dup, ms })
      bindReplyResult(r)
      if (!dup) notify(`记下了：${r.matches.length} 张卡的引用数 +1`, { level: 'ok' })
      // 历史区必须跟着更新——否则第一次分析完，用户看不到「最近几条」，
      // 会以为没存下来（只有重复分析时才会走到重绘，这个 bug 就藏在那儿）
      renderReplyKeepText(text, r)
    }

    // ② 写前取卡：草稿 → 可用的卡
    $('rp-suggest').onclick = () => {
      const text = $('rp-text').value.trim()
      if (text.length < 4) { notify('先写点草稿，哪怕一句', { level: 'warn' }); return }
      const idx = similarIndex()
      const hits = similar.suggest(idx, text, 5)
      if (!hits.length) {
        $('rp-out').innerHTML = `<div class="rp-none">没找到贴得上的卡。这段更像你自己的判断，或者换几个关键词再试。</div>`
        return
      }
      $('rp-out').innerHTML = `<div class="rp-res-h">可能用得上的 ${hits.length} 张</div>` +
        hits.map((h, i) => {
          const b = S.byId.get(h.id)
          if (!b) return ''
          // 用卡片视图那套拆标题/剥标签，否则候选卡的正文会把标题再念一遍、
          // 尾巴还挂着「#种子数据/读书 #摘录」
          const sb = splitTitleBody(b)
          const body = String(sb.body || '').replace(/\s+/g, ' ').trim()
          return `<div class="rp-card" data-sug="${esc(h.id)}">
            <div class="rp-c-h"><b>${i + 1}. ${esc(sb.title || blockLabel(h.id))}</b><span>${Math.round(h.score * 100)}% 贴合</span></div>
            <div class="rp-c-b">${esc(body.slice(0, 90))}${body.length > 90 ? '…' : ''}</div>
            <div class="rp-c-a"><button class="mini" data-sugcopy="${esc(h.id)}">复制正文</button>
              <button class="mini dw-primary" data-sugdraft="${esc(h.id)}">写入草稿</button>
              <button class="mini" data-sugopen="${esc(h.id)}">看全文</button></div>
          </div>`
        }).join('')
      $('rp-out').querySelectorAll('[data-sugdraft]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation()
          const b = S.byId.get(btn.getAttribute('data-sugdraft'))
          if (!b) return
          addToDraft(b)
          const ab = $('dw-act-bar')
          if (ab) ab.hidden = true
          if (!location.hash.startsWith('#/draft')) openDraftPeek()
        }
      })
      $('rp-out').querySelectorAll('[data-sugcopy]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation()
          const b = S.byId.get(btn.getAttribute('data-sugcopy'))
          if (b) copyText(b.content || '', b.id)
        }
      })
      $('rp-out').querySelectorAll('[data-sugopen]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation()
          go('#/block/' + encodeURIComponent(btn.getAttribute('data-sugopen')))
        }
      })
      $('rp-out').querySelectorAll('[data-sug]').forEach((row) => {
        row.onclick = () => go('#/block/' + encodeURIComponent(row.getAttribute('data-sug')))
      })
    }
  }

  /** 分析后重绘（为了刷新历史区），但保留输入框文字与结果区内容 */
  function renderReplyKeepText(text, r) {
    const keep = $('rp-text') ? $('rp-text').value : text
    const out = $('rp-out') ? $('rp-out').innerHTML : ''
    renderReply()
    if ($('rp-text')) $('rp-text').value = keep
    if ($('rp-out')) {
      $('rp-out').innerHTML = out
      if (r) bindReplyResult(r)     // 结果节点是新建的，事件要重新绑
    }
  }

  function replyResultHtml(r, o) {
    const opt = o || {}
    const n = r.matches.length
    const own = Math.round(r.ownRatio * 100)
    // 毫秒数不给用户看（33ms 对他来说不是信息）；只有慢到会卡手时才提示一句
    const slow = opt.ms > 120 ? ' · 这次算得有点久' : ''
    const head = `<div class="rp-res-h">
      <span>${n ? `借了 <b>${n}</b> 张卡` : '这次没借卡'} · 你自己的话约 <b>${own}%</b></span>
      <span class="rp-res-meta">${r.stat ? `原样 ${r.stat.quote} · 改写 ${r.stat.edit} · 自有 ${r.stat.own}` : ''}${slow}${opt.saved ? ' · 已记下' : ' · 已在记录里'}</span>
    </div>`

    const cards = r.matches.map((m) => {
      const pct = Math.round(m.cover * 100)
      // 同文副本：同一段话在库里被高亮过多次时，只列一张，但把"另有几份"说清楚，
      // 否则用户会以为算法漏了（他明明记得这篇笔记在三个文档里出现过）。
      const dup = m.dups ? `<i class="rp-dup">+${m.dups} 同文</i>` : ''
      return `<div class="rp-src" data-sb="${esc(m.id)}">
        <div class="rp-src-t"><b class="rp-src-lab">${esc(blockLabel(m.id))}</b>${dup}<span>${pct}%</span></div>
        <div class="rp-bar"><i style="width:${Math.max(4, pct)}%"></i></div>
      </div>`
    }).join('')

    const segs = r.segments.map((sg) => `<div class="rp-seg k-${esc(sg.kind)}">
        <span class="rp-kind">${KIND_TXT[sg.kind] || sg.kind}</span>
        <span class="rp-seg-t">${esc(sg.text)}</span>
        ${sg.src ? `<span class="rp-seg-s">来源 · ${esc(blockLabel(sg.src))}</span>` : ''}
      </div>`).join('')

    return head + (cards ? `<div class="rp-srcs">${cards}</div>` : '') +
      (segs ? `<div class="rp-segs-h">逐段看：哪句是借的，哪句是你的</div><div class="rp-segs">${segs}</div>` : '')
  }

  function bindReplyResult(r) {
    const root = $('rp-out')
    if (!root) return
    root.querySelectorAll('[data-sb]').forEach((el) => {
      el.onclick = () => go('#/block/' + encodeURIComponent(el.getAttribute('data-sb')))
    })
  }

  /* ------------------------------------------------------ 闪念收集箱 */

  /**
   * 闪念是本机唯一可写的一层：不进快照、不改 md、不联网。
   *
   * 它为什么值得单独一个视图：用户原话是「复制出去的回复没留存；想重写后粘回 App；
   * 想分析最常引用哪些卡片」。前两件事在别的视图里都没有落点——归档管「不想看」，
   * 喜欢管「优先级」，回复管「这段借了谁」，只有这里管「我要写点什么，并且让它回到库里」。
   *
   * 闭环 = 导出成插件认得的块格式 + 用户手动粘贴。App 自己永远不碰 Obsidian 的文件。
   */
  let noteDraft = null
  let noteFilterSrc = ''   // 非空 = 只看来源于这个块的闪念（从详情页「我这块写过什么」进来）

  /** 主题候选：只取快照里真实出现过的值，免得手打一个 Obsidian 认不出的主题 */
  function noteThemeList() {
    const set = new Set([store.NOTE_THEME_DEF])
    if (S.snap) for (const b of S.snap.blocks) if (b.theme) set.add(b.theme)
    return Array.from(set)
  }

  function blankDraft() {
    return { id: '', body: '', theme: store.NOTE_THEME_DEF, tags: [], src: null }
  }

  /**
   * 打开编辑器并预填。
   * @param {object} [seed] { body, theme, tags, src }
   */
  function openNoteEditor(seed) {
    noteDraft = Object.assign(blankDraft(), seed || {})
    if (S.tab === 'note') { render(); focusNoteBody(); return }
    go('#/note')
    setTimeout(focusNoteBody, 0)
  }
  function focusNoteBody() {
    const ta = $('nt-body')
    if (!ta) return
    try {
      ta.focus()
      const n = ta.value.length
      ta.setSelectionRange(n, n)
    } catch { /* 部分 WebView 不支持，忽略 */ }
  }

  /** 从一张卡「引用」：正文 + 来源锚点一起带过去，同时落一条引用台账 */
  function quoteBlockToNote(b) {
    if (!b) return
    const sb = splitTitleBody(b)
    store.pushCite({
      id: b.id, ts: Date.now(), mode: 'quote',
      chars: String(b.content || '').length,
      title: sb.title || '', excerpt: String(sb.body || b.content || ''),
    })
    openNoteEditor({
      body: String(sb.body || b.content || '').trim(),
      theme: b.theme || store.NOTE_THEME_DEF,
      tags: (b.tags || []).slice(0, 6),
      src: {
        blockId: b.id,
        doc: b.filePath || b.fileName || '',
        line: b.lineNumber || 0,
        date: b.createdAt || 0,
        title: sb.title || '',
      },
    })
  }

  function noteSrcLabel(src) {
    if (!src) return ''
    const t = src.title ? `「${src.title.slice(0, 18)}」` : '卡片'
    const parts = [t]
    if (src.doc) parts.push(src.doc.split('/').pop())
    if (src.line) parts.push(`第 ${src.line} 行`)
    return parts.join(' · ')
  }

  function renderNotes() {
    const all = store.loadNotes()
    const list = noteFilterSrc ? all.filter((n) => n.src && n.src.blockId === noteFilterSrc) : all
    const d = noteDraft || blankDraft()
    const themes = noteThemeList()
    const editing = !!d.id
    const srcLine = d.src
      ? `<div class="nt-src-on">来源：<b>${esc(noteSrcLabel(d.src))}</b>
           <button class="nt-x" id="nt-src-clear" title="断开来历，当普通闪念写">断开</button></div>`
      : ''
    const opt = themes.map((t) => `<option value="${esc(t)}"${t === d.theme ? ' selected' : ''}>${esc(t)}</option>`).join('')

    const pending = all.filter((n) => !n.exportedAt)
    const expN = all.length - pending.length
    const rows = list.map((n) => {
      const body = String(n.body || '')
      const one = body.replace(/\s+/g, ' ').trim()
      const tags = (n.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')
      const src = n.src ? `<span class="nt-r-src" title="${esc(noteSrcLabel(n.src))}">⤷ ${esc(noteSrcLabel(n.src))}</span>` : ''
      const exp = n.exportedAt ? `<span class="nt-r-exp" title="已导出过">已导出</span>` : '<span class="nt-r-new">未导出</span>'
      return `<div class="nt-row" data-nt="${esc(n.id)}">
        <div class="nt-r-b">${esc(one.slice(0, 96))}${one.length > 96 ? '…' : ''}</div>
        <div class="nt-r-m">
          <span class="tag nt-r-theme">${esc(n.theme || store.NOTE_THEME_DEF)}</span>${tags}
          ${exp}<span class="nt-r-t">${esc(views.relativeTime(n.ts))}</span>
        </div>
        ${src ? `<div class="nt-r-foot">${src}</div>` : ''}
      </div>`
    }).join('')

    const emptyTip = `<div class="nt-tip">
      <div class="nt-tip-r"><b>在哪儿都能写</b>卡片菜单、块详情都有「引用到闪念」，
        会把正文和来源（哪篇文档、第几行）一起带过来；也可以直接点下面空白处写。</div>
      <div class="nt-tip-r"><b>写完能回库</b>「导出」生成的是插件认得的块格式
        （<code>&gt; [!highlight-主题]</code> … <code>&gt; ^hl-xxx</code>），
        粘进 Obsidian 就是一张真卡片。App 不写你的文件，只给你这段文本。</div>
      <div class="nt-tip-r"><b>只存在这台设备</b>不联网、不进快照；换设备靠「导出我的数据」搬。</div>
    </div>`

    main().innerHTML = `<div class="nt">
      <div class="nt-editor">
        <div class="nt-e-h">${editing ? '改这条闪念' : '写一条闪念'}
          ${noteFilterSrc ? `<button class="mini" id="nt-unfilter">只看这块 · 点此看全部</button>` : ''}</div>
        ${srcLine}
        <textarea id="nt-body" class="nt-body" rows="5" placeholder="想到什么就写什么。写完可以导出成高亮块，粘回 Obsidian。">${esc(d.body || '')}</textarea>
        <div class="nt-e-row">
          <label class="nt-lb">主题</label>
          <select id="nt-theme" class="nt-sel">${opt}</select>
          <label class="nt-lb">标签</label>
          <input id="nt-tags" class="nt-inp" placeholder="空格分开" value="${esc((d.tags || []).join(' '))}">
        </div>
        <div class="nt-e-acts">
          <button class="nt-go" id="nt-save">${editing ? '保存修改' : '存下这条'}</button>
          ${editing ? '<button class="nt-ghost" id="nt-cancel">取消修改</button>' : ''}
          ${editing ? '<button class="nt-ghost nt-del" id="nt-del">删除</button>' : ''}
        </div>
      </div>
      <div class="nt-list-h">
        <span>${noteFilterSrc ? `这块写过 ${list.length} 条` : `${all.length} 条闪念${all.length ? ` · ${pending.length} 条还没导出` : ''}`}</span>
        ${all.length ? `<span class="nt-list-acts">
          <button class="mini" id="nt-peek">看导出文本${pending.length ? `（${pending.length}）` : ''}</button>
          <button class="mini" id="nt-copy">复制未导出</button>
          <button class="mini" id="nt-export" title="只导出还没导出的">导出 .md</button>
          ${expN ? `<button class="mini" id="nt-export-all" title="含 ${expN} 条已导出，重复粘贴会多出卡片">全部重发</button>` : ''}
        </span>` : ''}
      </div>
      ${list.length ? rows : (all.length ? '<div class="nt-none">这块还没有闪念。</div>' : emptyTip)}
    </div>`

    // ---- 编辑器 ----
    const ta = $('nt-body')
    if (ta) ta.oninput = () => { noteDraft = Object.assign({}, noteDraft || blankDraft(), { body: ta.value }) }
    const th = $('nt-theme')
    if (th) th.onchange = () => { noteDraft = Object.assign({}, noteDraft || blankDraft(), { theme: th.value }) }
    const tg = $('nt-tags')
    if (tg) tg.oninput = () => { noteDraft = Object.assign({}, noteDraft || blankDraft(), { tags: store.normTags(tg.value) }) }
    const sc = $('nt-src-clear')
    if (sc) sc.onclick = () => { noteDraft = Object.assign({}, noteDraft || blankDraft(), { src: null }); render() }
    if ($('nt-unfilter')) $('nt-unfilter').onclick = () => { noteFilterSrc = ''; render() }

    $('nt-save').onclick = () => saveNoteDraft()
    if ($('nt-cancel')) $('nt-cancel').onclick = () => { noteDraft = blankDraft(); render() }
    if ($('nt-del')) $('nt-del').onclick = () => {
      const id = (noteDraft || {}).id
      if (!id) return
      store.delNote(id)
      noteDraft = blankDraft()
      notify('已删除', { level: 'ok' })
      render()
    }

    // ---- 列表 ----
    main().querySelectorAll('[data-nt]').forEach((row) => {
      row.onclick = () => {
        const n = store.loadNotes().find((x) => x.id === row.getAttribute('data-nt'))
        if (!n) return
        noteDraft = { id: n.id, body: n.body, theme: n.theme, tags: (n.tags || []).slice(), src: n.src || null }
        render()
        focusNoteBody()
      }
    })

    // ---- 导出（默认只导未导出；全部重发走确认框） ----
    if ($('nt-export')) $('nt-export').onclick = () => exportNotes(false)
    if ($('nt-copy')) $('nt-copy').onclick = () => exportNotes(true)
    if ($('nt-peek')) $('nt-peek').onclick = () => peekNotes()
    if ($('nt-export-all')) $('nt-export-all').onclick = () => confirmReexportAll()
  }

  function saveNoteDraft() {
    const d = noteDraft || {}
    const ta = $('nt-body')
    const body = (ta ? ta.value : d.body || '').trim()
    if (!body) { notify('还没写内容', { level: 'warn' }); return }
    const theme = ($('nt-theme') || {}).value || d.theme || store.NOTE_THEME_DEF
    const tags = store.normTags(($('nt-tags') || {}).value || d.tags || [])
    if (d.id) {
      store.updNote(d.id, { body, theme, tags })
      notify('已保存修改', { level: 'ok' })
    } else {
      store.addNote({ body, theme, tags, src: d.src })
      notify('存下了。想回库就点「导出 .md」', { level: 'ok' })
    }
    noteDraft = blankDraft()
    render()
  }

  /** 导出前自检的同一段文本，供预览 / 复制 / 下载三处共用 */
  function notesBlockText(list) {
    const all = store.loadNotes()
    const use = Array.isArray(list) ? list : all
    if (!use.length) return { text: '', check: { ok: false, blocks: 0, errors: ['没有闪念'] }, list: use, all }
    const text = notedoc.exportText(use)
    return { text, check: notedoc.selfCheck(text), list: use, all }
  }

  /**
   * 默认只导「还没导出」的：整箱重发会让同一内容在库里多出一张卡。
   * 要重发已导出的，必须显式传 list（只由「全部重发」确认框传入）。
   * @param {boolean} toClipboard true = 复制到剪贴板（不下载），false = 下载 .md
   */
  function exportNotes(toClipboard, list) {
    const all = store.loadNotes()
    if (!all.length) { notify('还没有闪念可导出', { level: 'warn' }); return }
    const use = Array.isArray(list) ? list : all.filter((n) => !n.exportedAt)
    if (!use.length) {
      notify('都导出过了；要重发点「全部重发」', { level: 'warn' })
      return
    }
    const r = notesBlockText(use)
    if (!r.text) { notify('还没有闪念可导出', { level: 'warn' }); return }
    // 自检不过就不给导出——粘回去变成死文字比不给更糟
    if (!r.check.ok) {
      notify('导出文本自检没过：' + r.check.errors[0], { level: 'err' })
      return
    }
    const left = all.length - use.length
    const tail = left ? `（${left} 条已导出未包含）` : ''
    const stamp = views.fmtDate(Date.now())
    if (toClipboard) {
      copyRaw(r.text, () => {
        store.markNotesExported(r.list.map((n) => n.id))
        notify(`已复制 ${r.check.blocks} 个块${tail}。粘进 Obsidian 就是真卡片`, { level: 'ok' })
        render()
      })
      return
    }
    downloadText(`高亮块-闪念-${stamp}.md`, r.text, 'text/markdown;charset=utf-8')
    store.markNotesExported(r.list.map((n) => n.id))
    notify(`已导出 ${r.check.blocks} 个块${tail}（.md 文件）`, { level: 'ok' })
    render()
  }

  /** 显式重发：已导出的也再给一次，先确认「会多出卡片」 */
  function confirmReexportAll() {
    const all = store.loadNotes()
    const expN = all.filter((n) => n.exportedAt).length
    openDrawer('全部重发', `<div class="dw-confirm">
        <p>这次会导出 <b>${all.length}</b> 条闪念，其中 <b>${expN}</b> 条之前已经导出过。</p>
        <p class="dw-warn">${ic('warn')} 再粘一次会在库里多出同样内容的卡片：每块会生成新的 <code>^hl-</code> id，不会撞 id，但内容会翻倍。</p>
        <p class="muted">只想要新的，点列表上的「导出未导出」就行。</p>
      </div>
      <div class="dw-confirm-ops">
        <button class="mini" id="nt-all-copy">复制全部 ${all.length} 条</button>
        <button class="mini danger" id="nt-all-md">下载 .md</button>
        <button class="mini" data-close="1">算了</button>
      </div>`)
    $('nt-all-copy').onclick = () => { closeDrawer(); exportNotes(true, all) }
    $('nt-all-md').onclick = () => { closeDrawer(); exportNotes(false, all) }
  }

  /** 文本预览：WebView 里下载不一定成，长按选中复制是最后一条退路 */
  function peekNotes(list) {
    const all = store.loadNotes()
    const pending = all.filter((n) => !n.exportedAt)
    const use = Array.isArray(list) ? list : (pending.length ? pending : all)
    const r = notesBlockText(use)
    if (!r.text) { notify('还没有闪念可导出', { level: 'warn' }); return }
    const left = all.length - use.length
    const bad = r.check.ok ? '' : `<div class="nt-warn">自检未过：${esc(r.check.errors[0])}</div>`
    openDrawer('导出文本 · 可长按复制',
      `<div class="nt-peek-h">${r.check.blocks} 个块 · ${r.text.length} 字 · 自检 ${r.check.ok ? '<b class="ok">通过</b>' : '<b class="bad">未过</b>'}${left ? ` · 另有 ${left} 条已导出未包含` : ''}</div>
       ${bad}
       <pre class="nt-pre">${esc(r.text)}</pre>`)
  }

  /**
   * 复制但不改复制计数、不落台账：导出这动作不是「引用某张卡」，
   * 算进引用榜会把统计污染掉。
   */
  /* ------------------------------------------------------ 写作区（v26）
   *
   * 用户原话：「我手动挑选几个卡片进入写作区，你可以计入这些卡片编号，
   * 但不要我写入时把编号带到正文。我选中这些卡片后直接把正文都写入一个草稿区，
   * 我在这个草稿区基础上删改创作，然后复制去论坛回复别人。」
   *
   * 所以这一页只有三件事：
   *   ① 可编辑草稿（正文拼接，不带任何编号/分隔符）
   *   ② 来源清单（编号只活在这里，用来回看「这段是借了哪几张卡」）
   *   ③ 复制即记账（复制那一刻才 pushCite，不用用户额外点任何按钮）
   */
  /* --------------------------------------------------------- 每日回顾（v27） */

  const RV_N = 3
  const rvTs = (b) => views.blockCreatedAt(b)

  /**
   * 今天该看哪几张：有记录就照旧（刷新、切视图都不变），没有就现挑并落盘。
   * 现挑一定要落盘——不落盘的话「今天已看过」会让候选池反复变化，越刷越不一样。
   */
  function reviewToday(nowTs) {
    const now = nowTs || Date.now()
    const today = review.dayKey(now)
    const hist = store.loadReview().days
    const rec = hist.find((x) => x.d === today)
    if (rec) return rec
    const blocks = (S.snap && Array.isArray(S.snap.blocks)) ? S.snap.blocks : []
    const r = review.pick(blocks, { now, history: hist, n: RV_N, tsOf: rvTs })
    return store.reviewPut(today, { ids: r.ids, relaxed: r.relaxed || '' })
  }

  /** 今天还有没看完的卡（侧栏/⋯ 的小红点用；库空则不算「待回顾」） */
  function reviewPending() {
    const rec = store.reviewDay(review.dayKey(Date.now()))
    if (!rec) return true
    const ids = rec.ids || []
    if (!ids.length) return false
    return ids.some((id) => !(rec.marks || {})[id])
  }

  function renderReview(nowTs) {
    const now = nowTs || Date.now()
    const today = review.dayKey(now)
    const rec = reviewToday(now)
    const ids = rec.ids || []
    const marks = rec.marks || {}
    const doneN = ids.filter((id) => marks[id]).length
    const st = review.streak(store.loadReview().days, now)
    const items = ids.map((id) => S.byId.get(id)).filter(Boolean)

    if (!items.length) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('grow')}</div><div class="t1">还没有可以回顾的旧卡</div>
        <div class="t2">回顾只挑<b> 7 天前写下</b>、且最近 14 天没出现过的块。<br>
        库里都是新块时会这样 —— 过几天再来。</div>
        <button class="mini" id="rv-empty-refresh" style="margin-top:14px">重新挑一批</button></div>`
      const b = $('rv-empty-refresh')
      if (b) b.onclick = () => { store.reviewClear(); render() }
      return
    }

    const d = new Date(now)
    const wk = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()]
    const pct = Math.round(doneN / items.length * 100)

    const card = (b) => {
      const mk = marks[b.id] || ''
      // 卡里已经有一行「5 个月前」了，操作条不再重复写「写于」——
      // 之前两处都写，一屏里同一张卡出现两个相同的时间，看着像 bug。
      return `<div class="rv-item${mk ? ' done' : ''}" data-rvb="${esc(b.id)}">
        ${cardHtml(b)}
        <div class="rv-ops">
          <button class="rv-b${mk === 'keep' ? ' on' : ''}" data-rv-act="keep">${ic('check')} 记住了</button>
          <button class="rv-b${mk === 'later' ? ' on' : ''}" data-rv-act="later">${ic('clock')} 再想想</button>
          <button class="rv-b${mk === 'draft' ? ' on' : ''}" data-rv-act="draft">${ic('draft')} 写进写作区</button>
        </div>
      </div>`
    }

    main().innerHTML = `<div class="rv">
      <div class="rv-head">
        <div class="rv-top">
          <div>
            <div class="rv-date">${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${wk}</div>
            <div class="rv-t">今天回顾 <b>${items.length}</b> 张旧卡</div>
          </div>
          <div class="rv-stat">
            <b>${doneN}<i>/${items.length}</i></b>
            <span>${st > 1 ? `连续 ${st} 天` : '今天开始'}</span>
          </div>
        </div>
        <div class="rv-bar"><i style="width:${pct}%"></i></div>
        <div class="rv-tip">${doneN >= items.length
          ? '今天的看完了。回顾不是任务清单 —— 想再看就接着翻，不想就明天见。'
          : '不用做笔记：看一眼、给它一个态度就行。<b>记住了</b>表示以后不用再提醒你。'}</div>
      </div>
      ${items.map(card).join('')}
      <div class="rv-foot">
        <span class="muted">${rec.relaxed ? esc(rec.relaxed) : `只挑 7 天前写的，且最近 14 天没出现过`}</span>
        <button class="mini" id="rv-shuffle">换一批</button>
      </div>
    </div>`

    main().querySelectorAll('[data-rv-act]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation()
        const box = btn.closest('[data-rvb]')
        const id = box && box.getAttribute('data-rvb')
        if (!id) return
        const how = btn.getAttribute('data-rv-act')
        if (how === 'draft') {
          const b = S.byId.get(id)
          if (!b) { toast('这张卡不在本次快照里'); return }
          const r = store.draftAppend(b, b.content)
          store.reviewMark(today, id, 'draft')
          toast(r.added ? '已汇进写作区 · 正文里不带编号' : '写作区里已经有这张卡了')
          render()
          return
        }
        // 同一态度再点一次 = 取消，避免点错了没法回头
        const cur = (store.reviewDay(today) || {}).marks || {}
        store.reviewMark(today, id, cur[id] === how ? '' : how)
        render()
      }
    })
    const sh = $('rv-shuffle')
    if (sh) sh.onclick = () => {
      // 换一批 = salt+1 后用同一套规则重挑；标记清零，今天仍算「没看完」
      const next = (store.reviewDay(today) || {}).salt || 0
      const hist = store.loadReview().days.filter((x) => x.d !== today)
      const r = review.pick(S.snap.blocks || [], { now, history: hist, n: RV_N, tsOf: rvTs, salt: next + 1 })
      store.reviewPut(today, { ids: r.ids, marks: {}, salt: next + 1, relaxed: r.relaxed || '' })
      render()
      toast('换了一批')
    }
  }

  /* ---------------------------------------------- 写作区模板（v28）
   * 真实流程是「挑几张卡 → 自动汇成草稿 → 在草稿上删改 → 复制去论坛」，
   * 汇进来的正文天然是「一堆引文」，缺的是「我拿它们论证什么」。
   * 模板只补骨架，**绝不猜内容**：哪段引文属于哪个论点，是作者的判断。
   * 同一按钮再点一次 = 撤掉这段骨架（沿用回顾卡的「再点即取消」手感）。
   */
  const DRAFT_TPLS = {
    arg: { label: '论点 · 引用 · 结论', head: '论点：', text: '论点：\n\n引用：\n\n结论：\n' },
    quote: { label: '摘录 · 我的想法', head: '原文摘录：', text: '原文摘录：\n\n我的想法：\n' },
  }

  function toggleDraftTpl(key) {
    const tpl = DRAFT_TPLS[key]
    const ta = $('dw-text')
    if (!tpl || !ta) return
    const plain = tpl.text.replace(/\n+$/, '')
    const apply = (v, caret) => {
      ta.value = v
      if (caret != null) { try { ta.setSelectionRange(caret, caret) } catch { } ; try { ta.focus() } catch { } }
      if (ta.oninput) ta.oninput()
    }
    if (ta.value.indexOf(plain) >= 0) {
      // 骨架还在原样 → 撤掉（连同它前后的空行，别留一坨空白）
      // 注意开头的 \n 也要清：骨架插在第一位时，撤走会留下一个空行，
      // 而「撤掉」的语义是「回到插之前」，不是「回到插之前再多一行」。
      const v = ta.value.replace(plain, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\s+$/, '')
      apply(v, v.length)
      toast('已撤掉「' + tpl.label + '」骨架')
      return
    }
    // 插在光标处；没在使用 textarea 时追加到末尾（不抢走用户正在编辑的位置）
    const active = document.activeElement === ta
    const pos = active && ta.selectionStart != null ? ta.selectionStart : ta.value.length
    const head = ta.value.slice(0, pos)
    const need = pos === 0 ? '' : (head.endsWith('\n') ? '\n' : '\n\n')
    const next = head + need + tpl.text + ta.value.slice(pos)
    apply(next, (pos + need.length) + tpl.text.indexOf('\n') + 1)
    toast('已插入「' + tpl.label + '」骨架 · 把卡片正文搬进对应段落')
  }

  /** 写作区保存状态用的时间：HH:mm:ss */
  function fmtClock(ts) {
    const d = new Date(Number(ts) || Date.now())
    const two = (n) => String(n).padStart(2, '0')
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds())
  }

  /** 局部刷新写作区头部（标题 / 保存按钮 / 草稿库计数 / 来源计数），不重绘 textarea，保住光标与滚动 */
  function refreshDraftHead() {
    const d = store.loadDraft()
    const dt = draftToolsApi()
    const title = d.title || (dt && dt.buildDraftTitle ? dt.buildDraftTitle(d.text) : '未命名草稿')
    const tEl = $('dw-title')
    if (tEl) { tEl.textContent = title; tEl.title = title; tEl.classList.toggle('is-empty', title === '未命名草稿'); tEl.classList.toggle('is-auto', title !== '未命名草稿' && !d.title) }
    const saveBtn = $('dw-save')
    if (saveBtn) {
      saveBtn.disabled = !!d.libId
      saveBtn.classList.toggle('is-on', !!d.libId)
      saveBtn.innerHTML = ic(d.libId ? 'check' : 'doc') + `<span>${d.libId ? '已存入草稿库' : '保存到草稿库'}</span>`
    }
    const histBtn = $('dw-hist')
    if (histBtn) {
      const total = store.loadDraftLib().length + store.loadDraftHistory().length
      histBtn.innerHTML = ic('folder') + `<span>草稿库${total ? `（${total}）` : ''}</span>`
    }
    const nEl = $('dw-src-n')
    if (nEl) nEl.textContent = String(d.src.length)
    const stEl = $('dw-src-title')
    if (stEl) stEl.textContent = '来源卡片 · ' + d.src.length + ' 张'
    const has = !!(d.src.length || d.text)
    ;['dw-copy', 'dw-export-menu', 'dw-md', 'dw-clear'].forEach((id) => { const b = $(id); if (b) b.disabled = !has })
  }

  /** 保存到草稿库：起个名字（默认取首行），已入库的稿由自动保存同步更新，无需重复保存 */
  function openDraftSaveDrawer(cur) {
    const d = cur || store.loadDraft()
    if (!d.text.trim() && !d.src.length) { toast('草稿还是空的，先写几句再保存'); return }
    const dt = draftToolsApi()
    const defTitle = d.title || (dt && dt.buildDraftTitle ? dt.buildDraftTitle(d.text) : '')
    openDrawer('存入草稿库', `<div class="rt-day-detail">
        <p class="rt-note">给这篇草稿起个名字，方便以后在草稿库里找到。</p>
        <input id="ds-title" class="cite-search" type="text" maxlength="40" placeholder="未命名草稿" value="${esc(defTitle)}" autocomplete="off">
        <p class="rt-note muted">存入后继续写也会自动更新这一篇；换一篇写时点「新开一篇」即可。</p>
      </div>
      <div class="dw-confirm-ops"><button type="button" class="mini dw-primary" id="ds-do">存入草稿库</button></div>`)
    const inp = $('ds-title')
    const doSave = () => {
      const r = store.draftLibSave(inp ? inp.value : '')
      if (!r.ok) { toast('草稿还是空的，先写几句再保存'); return }
      closeDrawer()
      refreshDraftHead()
      const st = $('dw-save-state')
      if (st) st.textContent = '已保存 ' + fmtClock(Date.now()) + ' · 草稿库已同步'
      toast(`已存入草稿库《${r.title}》（共 ${r.count} 篇）`)
    }
    const btn = $('ds-do')
    if (btn) btn.onclick = doSave
    if (inp) {
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSave() } }
      setTimeout(() => { try { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length) } catch (e) {} }, 60)
    }
  }

  /** 草稿库抽屉：上半区「我的草稿」（主动保存，不自动淘汰），下半区「自动备份」（新开/恢复前自动存入，最多 10 篇） */
  function openDraftLibraryDrawer() {
    const cur = store.loadDraft()
    const lib = store.loadDraftLib()
    const hist = store.loadDraftHistory()
    const rowHtml = (x, kind) => {
      const chars = String(x.text || '').replace(/\s/g, '').length
      const srcN = Array.isArray(x.src) ? x.src.length : 0
      const isCur = kind === 'lib' && cur.libId === x.lid
      const when = kind === 'lib' ? views.relativeTime(x.updatedAt || x.savedAt) : views.relativeTime(x.archivedAt)
      const key = kind === 'lib' ? 'dl' : 'dh'
      return `<div class="dh-row${isCur ? ' is-current' : ''}">
        <div class="dh-row-h"><span class="dh-row-t">${esc(x.title || '未命名草稿')}${isCur ? '<span class="tag">正在写</span>' : ''}</span><span class="dh-row-time">${esc(when)}</span></div>
        <div class="dh-row-m">${chars} 字 · ${srcN} 张来源卡</div>
        <div class="dh-row-a">
          <button type="button" class="mini${isCur ? '' : ' dw-primary'}" data-${key}-open="${esc(kind === 'lib' ? x.lid : x.hid)}">${isCur ? '回到这一篇' : (kind === 'lib' ? '打开接着写' : '恢复此稿')}</button>
          ${kind === 'lib' ? `<button type="button" class="mini" data-dl-rename="${esc(x.lid)}">重命名</button>` : ''}
          <button type="button" class="mini" data-${key}-md="${esc(kind === 'lib' ? x.lid : x.hid)}">导出 .md</button>
          <button type="button" class="mini" data-${key}-del="${esc(kind === 'lib' ? x.lid : x.hid)}">删除</button>
        </div>
      </div>`
    }
    const libHtml = lib.length
      ? lib.map((x) => rowHtml(x, 'lib')).join('')
      : '<div class="log-empty">还没有主动保存的草稿。<br>写完一段点「保存到草稿库」，这篇就会一直留在这里。</div>'
    const histHtml = hist.length
      ? hist.map((x) => rowHtml(x, 'hist')).join('')
      : '<div class="log-empty">暂无自动备份。</div>'
    openDrawer(`草稿库（${lib.length + hist.length}）`, `<div class="dh-list">
        <div class="cite-sec-lab">我的草稿 · ${lib.length}</div>${libHtml}
        <div class="cite-sec-lab">自动备份 · ${hist.length}/10（新开或换稿前自动存入）</div>${histHtml}
      </div>`)
    const body = $('drawer-body')
    const reopen = () => { if ($('drawer-body')) openDraftLibraryDrawer() }
    const exportMd = (name, text) => { downloadText(name, text, 'text/markdown;charset=utf-8'); toast('已导出 .md') }
    body.querySelectorAll('[data-dl-open]').forEach((b) => {
      b.onclick = () => {
        const r = store.draftLibOpen(b.getAttribute('data-dl-open'))
        closeDrawer()
        if (!r) { toast('这篇草稿已不存在'); return }
        lastDraftCaret = null
        if ($('dw-text')) { render(); toast('已打开《' + r.title + '》接着写') }
        else { openDraftPeek(); toast('已打开到随身草稿') }
      }
    })
    body.querySelectorAll('[data-dh-open]').forEach((b) => {
      b.onclick = () => {
        const restored = store.restoreDraftHistory(b.getAttribute('data-dh-open'))
        closeDrawer()
        if (!restored) { toast('这条草稿已不存在'); return }
        lastDraftCaret = null
        if ($('dw-text')) { render(); toast('已恢复草稿（当前稿若是未入库的新稿，已自动备份）') }
        else { openDraftPeek(); toast('已恢复到随身草稿') }
      }
    })
    body.querySelectorAll('[data-dl-rename]').forEach((b) => {
      b.onclick = () => {
        const lid = b.getAttribute('data-dl-rename')
        const item = store.loadDraftLib().find((x) => x.lid === lid)
        if (!item) return
        openDrawer('重命名草稿', `<div class="rt-day-detail"><input id="dr-title" class="cite-search" type="text" maxlength="40" value="${esc(item.title)}" autocomplete="off"></div>
          <div class="dw-confirm-ops"><button type="button" class="mini dw-primary" id="dr-do">保存名字</button></div>`)
        const inp = $('dr-title')
        const doRename = () => {
          store.draftLibRename(lid, inp ? inp.value : '')
          if (store.loadDraft().libId === lid) refreshDraftHead()
          openDraftLibraryDrawer()
        }
        const btn = $('dr-do')
        if (btn) btn.onclick = doRename
        if (inp) {
          inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doRename() } }
          setTimeout(() => { try { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length) } catch (e) {} }, 60)
        }
      }
    })
    body.querySelectorAll('[data-dl-md]').forEach((b) => {
      b.onclick = () => {
        const h = store.loadDraftLib().find((x) => x.lid === b.getAttribute('data-dl-md'))
        if (h) exportMd(`草稿-${h.title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 24)}.md`, h.text)
      }
    })
    body.querySelectorAll('[data-dh-md]').forEach((b) => {
      b.onclick = () => {
        const h = store.loadDraftHistory().find((x) => x.hid === b.getAttribute('data-dh-md'))
        if (h) exportMd(`草稿-${h.hid.slice(1, 6)}.md`, h.text)
      }
    })
    body.querySelectorAll('[data-dl-del]').forEach((b) => {
      b.onclick = () => {
        const lid = b.getAttribute('data-dl-del')
        const item = store.loadDraftLib().find((x) => x.lid === lid)
        if (!item) return
        const isCur = store.loadDraft().libId === lid
        openDrawer('删除这篇草稿？', `<div class="dw-confirm">
            <p>删除《<b>${esc(item.title)}</b>》。</p>
            <p class="muted">${isCur ? '它正在编辑区里：只解除草稿库关联，正文仍留在编辑区，之后可重新保存。' : '删除后无法找回；需要的话先用「导出 .md」留一份。'}</p>
          </div>
          <div class="dw-confirm-ops">
            <button type="button" class="mini danger" id="dd-do">确认删除</button>
            <button type="button" class="mini" data-close="1">取消</button>
          </div>`)
        const btn = $('dd-do')
        if (btn) btn.onclick = () => { store.draftLibDelete(lid); refreshDraftHead(); openDraftLibraryDrawer() }
      }
    })
    body.querySelectorAll('[data-dh-del]').forEach((b) => {
      b.onclick = () => { store.deleteDraftHistory(b.getAttribute('data-dh-del')); reopen() }
    })
  }

  function renderDraft() {
    const d = store.loadDraft()
    const n = d.src.length
    const chars = d.text.replace(/\s/g, '').length
    const live = d.src.filter((s) => S.byId.has(s.id)).length
    const missing = n - live
    // 跨端「以前写过哪些」：镜像 drafts 索引（允许陈旧）+ 本机已递交事件的并集
    const myIds = Array.from(new Set(d.src.map((s) => s.id).filter(Boolean)))
    const mySet = new Set(myIds)
    const snapDrafts = (S.snap && Array.isArray(S.snap.drafts)) ? S.snap.drafts : []
    const draftWarn = (S.draftWarnings || []).join(' · ')
    // 本机待合并计数：不读 usage-ack/ 目录（单文件模式拿不到同目录），绝口不说「已同步」
    const usageEvents = store.loadUsageEvents()
    const pendingUsage = usageEvents.length
    const usageDropped = store.loadUsageDropped()
    // 只有「导出过的那批」才允许清；导出之后新产生的记录继续挂着，不会被一起抹掉
    const exportedAt = store.loadUsageExportedAt()
    const exportedPending = exportedAt
      ? usageEvents.filter((e) => (Number(e.ts) || 0) <= exportedAt).length
      : 0

    const histN = store.loadDraftHistory().length
    const libList = store.loadDraftLib()
    const libN = libList.length
    const dtApi = draftToolsApi()
    const draftTitle = d.title || (dtApi && dtApi.buildDraftTitle ? dtApi.buildDraftTitle(d.text) : '未命名草稿')
    const untitled = draftTitle === '未命名草稿'
    const dis = (n || d.text) ? '' : ' disabled'

    main().innerHTML = `<div class="dw">
      <div class="dw-head">
        <div class="dw-head-top">
          <div class="dw-t">写作区</div>
          <div class="dw-title${untitled ? ' is-empty' : (d.title ? '' : ' is-auto')}" id="dw-title" title="${esc(draftTitle)}">${esc(draftTitle)}</div>
        </div>
        <div class="dw-s">
          <b id="dw-src-n">${n}</b> 张卡 · <b>${chars}</b> 字${d.copiedAt ? ` · 上次复制 ${esc(views.fmtDate(d.copiedAt))}` : ''}
          ${missing ? ` · ${missing} 张已不在快照里` : ''}
        </div>
        ${draftWarn ? `<div class="dw-tip">${esc(draftWarn)}</div>` : ''}
        <div class="dw-tools-row">
          <button type="button" class="dw-sub" id="dw-find">${ic('search')}<span>找素材</span></button>
          <button type="button" class="dw-sub${d.libId ? ' is-on' : ''}" id="dw-save"${d.libId ? ' disabled' : ''}>${ic(d.libId ? 'check' : 'doc')}<span>${d.libId ? '已存入草稿库' : '保存到草稿库'}</span></button>
          <button type="button" class="dw-sub" id="dw-hist">${ic('folder')}<span>草稿库${(libN + histN) ? `（${libN + histN}）` : ''}</span></button>
          <button type="button" class="dw-sub" id="dw-new">${ic('plus')}<span>新开一篇</span></button>
        </div>
        <div class="dw-tpl">
          <span class="dw-tpl-l">骨架</span>
          ${Object.keys(DRAFT_TPLS).map((k) => `<button class="dw-tpl-b${d.text.indexOf(DRAFT_TPLS[k].head) >= 0 ? ' on' : ''}" data-tpl="${k}" title="插到光标处 · 再点一次撤掉">${DRAFT_TPLS[k].label}</button>`).join('')}
        </div>
        <div class="dw-ops">
          <button class="mini dw-primary" id="dw-copy"${dis}>复制草稿</button>
          <button class="mini" id="dw-export-menu"${dis}>带出处 ▾</button>
          <button class="mini" id="dw-md"${dis}>导出 .md</button>
          <button class="mini dw-quiet" id="dw-clear"${dis}>清空</button>
        </div>
      </div>
      <div class="dw-viewbar" id="dw-viewbar" hidden>
        <div class="dw-viewseg" role="tablist" aria-label="写作区视图">
          <button type="button" class="dw-vseg is-on" data-dw-view="rich" role="tab" aria-selected="true">卡片视图</button>
          <button type="button" class="dw-vseg" data-dw-view="edit" role="tab" aria-selected="false">编辑原文</button>
        </div>
        <span class="dw-viewhint">引用按块号展开为内联卡片，草稿仍只存块号</span>
      </div>
      <div class="dw-rich" id="dw-rich" hidden></div>
      <textarea id="dw-text" class="dw-text" spellcheck="false"
        placeholder="在这里接着写。点「找素材」从右侧滑出抽屉，可插「高亮块」或「文档段落」到光标处；也能从卡片「更多 → 写入草稿」汇入。&#10;（只会写入正文，不带头像、编号和标签）"></textarea>
      <div class="dw-foot"><span id="dw-count">${chars} 字 · ${d.text.split('\n').length} 行</span><span class="dw-save" id="dw-save-state" data-state="saved">${d.updatedAt ? '已保存 ' + fmtClock(d.updatedAt) + (d.libId ? ' · 草稿库已同步' : '') : '边打边存'}</span></div>
      <div class="dw-refbox" id="dw-refbox" hidden>
        <div class="dw-ref-h"><span class="dw-ref-title" data-ref-title></span></div>
        <div class="dw-ref-list" data-ref-strip></div>
      </div>
      <div class="dw-src">
        <div class="dw-src-h"><span id="dw-src-title">来源卡片 · ${n} 张</span><span class="dw-src-head-r"><button type="button" class="dw-mini-btn" id="dw-detect"${d.text.trim() ? '' : ' disabled'}>识别借用的卡</button><button type="button" class="dw-mini-btn" data-dw-src-help="1" title="来源与记账说明" aria-label="来源与记账说明">i</button></span></div>
        <div class="dw-tip">编号只在这份清单里，<b>不会带进正文</b>；骨架模板只补结构，不搬卡片正文。</div>
        <div id="dw-src-rows">${draftSrcRowsHtml(d)}</div>
      </div>
      <details class="dw-more dw-snap"><summary>插件里已有的回复草稿 · ${snapDrafts.length} 篇</summary>
        ${snapDrafts.length ? `<div class="muted dw-more-sub">镜像索引，可能不是最新；只用来防重复</div>${snapDrafts.slice(0, 8).map((x) => {
          const ids = Array.isArray(x.cardIds) ? x.cardIds : []
          const inter = ids.filter((id) => mySet.has(id)).length
          const union = new Set(ids.concat(myIds)).size
          const pct = union ? Math.round(inter / union * 100) : 0
          return `<div class="dw-row">
            <span class="dw-ex" title="集合指纹 ${esc(String(x.cardSetFp || ''))}">${esc(String(x.title || '未命名草稿'))}</span>
            <span class="muted">${ids.length} 张卡${x.createdAt ? ' · ' + esc(views.fmtDate(x.createdAt)) : ''}</span>
            <span class="dw-c">${myIds.length && inter ? '重合 ' + pct + '%' : esc(String(x.status || ''))}</span>
          </div>`
        }).join('')}` : `<div class="muted dw-more-sub">镜像里还没有草稿索引。插件导出新快照后，这里能看到「以前写过哪些」，避免隔段时间又挑同一批卡。</div>`}
      </details>
      <details class="dw-more"><summary>更多：使用记录同步${pendingUsage ? `（本机待合并 ${pendingUsage} 条）` : ''}</summary>
        <div class="dw-more-body">
          <button class="mini" id="dw-usage" title="导出本机的使用记录，交给插件合并">导出使用记录${pendingUsage ? `（本机待合并 ${pendingUsage} 条）` : ''}</button>
          <button class="mini" id="dw-usage-clear"${exportedPending ? '' : ' disabled'}
            title="确认导出文件已交给插件合并后，清掉本机待递交队列；本机使用统计不受影响">清空已导出${exportedPending ? `（${exportedPending} 条）` : ''}</button>
          ${usageDropped ? `<div class="dw-tip">${ic('warn')} 待递交队列到 ${store.USAGE_CAP} 条上限后，已有 <b>${usageDropped}</b> 条最早事件被挤掉，这部分不会进全局次数。请先导出并合并。</div>` : ''}
          <div class="dw-tip dw-usage-guide">导出后得到 <b>hlb-usage-*.json</b>：放回「高亮块镜像/usage/」→ 在 Obsidian 跑「立即合并 App 使用记录」→ 回执在 <b>usage-ack/</b>。按钮上的「本机待合并」只是本机记录，插件收没收到要看回执。</div>
        </div>
      </details>
    </div>`

    const ta = $('dw-text')
    ta.value = d.text
    draftRefView = makeDraftRefView($('dw-refbox'), () => ta.value)
    draftRefView.refresh()
    draftViewMode = draftToolsApi() && draftToolsApi().listBlockRefs(d.text).length ? 'rich' : 'edit'
    syncDraftRich(ta)
    main().querySelectorAll('[data-dw-view]').forEach((b) => {
      b.onclick = () => {
        const want = b.getAttribute('data-dw-view') === 'edit' ? 'edit' : 'rich'
        if (want === draftViewMode) return
        if (want === 'rich') {
          if (editor.flush) editor.flush()
          draftViewMode = 'rich'
          syncDraftRich(ta)
        } else {
          draftViewMode = 'edit'
          syncDraftRich(ta)
          if (draftEditorCtl && draftEditorCtl.grow) draftEditorCtl.grow()
          try { ta.focus() } catch (e) {}
        }
      }
    })
    // 2026-12-31：正文区加高（原 0.52 视口太矮），至少约 44dvh，随内容长到 0.68 视口高后内部滚动
    const capH = Math.max(300, Math.round((window.innerHeight || 760) * 0.68))
    const grow = () => {
      ta.style.height = 'auto'
      ta.style.height = Math.min(ta.scrollHeight + 4, capH) + 'px'
    }
    grow()
    // touched：用户亲自点过/打过字（有明确光标意图）；没碰过正文框时，插入默认接在文末而不是顶部
    const editor = { ta, grow, flush: null, touched: false }
    const markTouched = () => { editor.touched = true }
    ta.addEventListener('pointerdown', markTouched)
    ta.addEventListener('input', markTouched)
    draftEditorCtl = editor
    let tmr = 0
    const setSaveState = (state, ts) => {
      const el = $('dw-save-state')
      if (!el) return
      el.setAttribute('data-state', state)
      const lib = store.loadDraft().libId
      el.textContent = state === 'pending' ? '保存中…' : (ts ? '已保存 ' + fmtClock(ts) + (lib ? ' · 草稿库已同步' : '') : '边打边存')
    }
    const flush = () => {
      if (tmr) { clearTimeout(tmr); tmr = 0 }
      const cur = store.saveDraft({ text: ta.value })
      const cnt = $('dw-count')
      if (cnt) cnt.textContent = cur.text.replace(/\s/g, '').length + ' 字 · ' + cur.text.split('\n').length + ' 行'
      setSaveState('saved', cur.updatedAt)
      return cur
    }
    editor.flush = flush
    const rememberCaret = () => {
      try { lastDraftCaret = { start: ta.selectionStart, end: ta.selectionEnd } } catch (e) {}
    }
    ta.addEventListener('keyup', rememberCaret)
    ta.addEventListener('mouseup', rememberCaret)
    ta.addEventListener('select', rememberCaret)
    ta.addEventListener('blur', rememberCaret)
    ta.addEventListener('input', rememberCaret)
    ta.oninput = () => {
      grow()
      rememberCaret()
      if (draftRefView) draftRefView.refresh()
      syncDraftRich(ta)
      const det = $('dw-detect')
      if (det) det.disabled = !ta.value.trim()
      setSaveState('pending')
      if (tmr) clearTimeout(tmr)
      tmr = setTimeout(flush, 400)
    }
    ta.onblur = () => { flush() }

    $('dw-copy').onclick = () => { flush(); copyDraft('plain') }
    $('dw-export-menu').onclick = () => { flush(); openDraftFmtMenu('copy') }
    $('dw-usage').onclick = exportUsageEvents
    $('dw-usage-clear').onclick = confirmClearUsageQueue
    $('dw-md').onclick = () => { flush(); exportDraftWithFormat('plain') }
    $('dw-clear').onclick = confirmClearDraft
    const findBtn = $('dw-find')
    if (findBtn) findBtn.onclick = () => {
      flush()
      // 没碰过正文框：默认接到文末（接着写），而不是插到第一行前面
      if (!editor.touched) lastDraftCaret = { start: ta.value.length, end: ta.value.length }
      else rememberCaret()
      openCiteSheet('draft')
    }
    const saveBtn = $('dw-save')
    if (saveBtn) saveBtn.onclick = () => { const c = flush(); openDraftSaveDrawer(c) }
    const histBtn = $('dw-hist')
    if (histBtn) histBtn.onclick = () => { flush(); openDraftLibraryDrawer() }
    const newBtn = $('dw-new')
    if (newBtn) newBtn.onclick = () => { flush(); confirmNewDraft() }
    const detBtn = $('dw-detect')
    if (detBtn) detBtn.onclick = () => { const c = flush(); openDraftAnalyzeDrawer(c.text) }
    const helpBtn = main().querySelector('[data-dw-src-help]')
    if (helpBtn) helpBtn.onclick = openDraftSourceHelp
    main().querySelectorAll('[data-tpl]').forEach((b) => {
      b.onclick = () => {
        toggleDraftTpl(b.getAttribute('data-tpl'))
        // 不整页重绘：重绘会把光标和滚动位置一起弄丢，只同步骨架按钮的「已插入」态
        const curTa = $('dw-text')
        const cur = curTa ? curTa.value : store.loadDraft().text
        main().querySelectorAll('[data-tpl]').forEach((x) => {
          const tp = DRAFT_TPLS[x.getAttribute('data-tpl')]
          x.classList.toggle('on', !!tp && cur.indexOf(tp.head) >= 0)
        })
      }
    })
    bindDraftSrcEvents()
  }

  /* ---------------------------------------------- 回复草稿 · 跨端去重 / 写回（P1 §7.6） */

  // 提醒只在「复制成稿」查一次；同一 draftId + 同一集合指纹只提醒一次。
  // 强弱分开计数，别让弱提醒把强提醒屏蔽掉；清空写作区换了 draftId 就自然重置。
  const dupShown = { exact: new Set(), similar: new Set() }

  function draftCardIds(d) {
    return Array.from(new Set((d.src || []).map((s) => s.id).filter(Boolean)))
  }

  /** 比对范围：快照 drafts 索引（允许陈旧）∪ 本机已递交事件。只提示，不拦截。 */
  function findDraftDuplicate(d, ids) {
    if (!ids.length) return null
    const fp = contract.cardSetFp(ids)
    const set = new Set(ids)
    const pool = []
    const drafts = (S.snap && Array.isArray(S.snap.drafts)) ? S.snap.drafts : []
    for (const x of drafts) {
      if (x && Array.isArray(x.cardIds)) {
        pool.push({ title: x.title || '未命名草稿', cardIds: x.cardIds, fp: x.cardSetFp || contract.cardSetFp(x.cardIds) })
      }
    }
    for (const e of store.loadUsageEvents()) {
      if (e && Array.isArray(e.cardIds)) pool.push({ title: '本机写过的草稿', cardIds: e.cardIds, fp: contract.cardSetFp(e.cardIds) })
    }
    let similar = null
    for (const c of pool) {
      if (c.fp === fp) return { fp, level: 'exact', hit: c }
      const rset = new Set(c.cardIds)
      let inter = 0
      set.forEach((x) => { if (rset.has(x)) inter++ })
      const union = set.size + rset.size - inter
      const jac = union ? inter / union : 0
      if (jac >= 0.8 && (!similar || jac > similar.jaccard)) similar = { title: c.title, jaccard: jac }
    }
    if (similar) return { fp, level: 'similar', hit: similar }
    return null
  }

  /** App 只读镜像，不写 Obsidian 库：导出离线信封，由用户放回 高亮块镜像/usage/ */
  function exportUsageEvents() {
    const events = store.loadUsageEvents()
    if (!events.length) { toast('还没有使用记录：复制一次草稿或卡片后再来'); return }
    const payload = {
      schemaVersion: 1,
      exportedAt: Date.now(),
      source: 'app',
      events: events.map((e) => {
        const out = { draftId: e.draftId, cardIds: e.cardIds, mode: e.mode, ts: e.ts }
        if (e.title) out.title = e.title
        return out
      }),
    }
    const json = JSON.stringify(payload, null, 2)
    const now = Date.now()
    const day = String(views.dayKey(now)).replace(/-/g, '')
    const hash = contract.sha256Hex(json)
    const name = 'hlb-usage-' + day + '-' + hash.slice(0, 8) + '.json'
    downloadText(name, json, 'application/json;charset=utf-8')
    // 记下「这批已经导出过了」，于是「清空」只敢删到这一刻为止；
    // 导出后继续用产生的新事件会留着，不会被一起抹掉。
    const at = store.markUsageExported(now)
    // v39：同时留一条批次台账（文件名 / 条数 / 内容 hash / 最大事件时间），
    // 用于和插件的 usage-ack/ 回执对账 —— 否则多次导出后根本分不清哪批收了。
    const batches = store.recordUsageBatch({
      file: name, count: events.length, hash: hash.slice(0, 16), at: now,
      maxTs: events.reduce((m, e) => Math.max(m, Number(e.ts) || 0), 0),
    })
    notify(`已导出 ${events.length} 条（第 ${batches.length} 批）· 放回「高亮块镜像/usage/」后，在 Obsidian 跑「立即合并 App 使用记录」；回执在 usage-ack/，可导回 App 确认`, { level: 'ok' })
    // 局部改按钮，不整页重绘 —— 重绘会重置写作区光标
    const btn = $('dw-usage-clear')
    if (btn) {
      btn.disabled = false
      const nExport = store.loadUsageEvents().filter((e) => (Number(e.ts) || 0) <= at).length
      btn.textContent = nExport ? `清空已导出（${nExport} 条）` : '清空已导出'
    }
  }

  /** 清空「已导出」的那批事件：先确认，再只删到上次导出时刻为止 */
  function confirmClearUsageQueue() {
    const at = store.loadUsageExportedAt()
    if (!at) { toast('先导出一次，再清空'); return }
    const n = store.loadUsageEvents().filter((e) => (Number(e.ts) || 0) <= at).length
    if (!n) { toast('没有可清空的已导出记录'); return }
    // v39：把「这批到底被插件收了没」摆到确认框里。
    // 之前只有一个「上次导出时刻」，用户无法判断清空会不会把没合并的事件抹掉。
    const bs = store.usageBatchSummary()
    const batchLine = bs.pending
      ? `<p class="dw-warn">${ic('warn')} 还有 <b>${bs.pending}</b> 批导出没导入过合并回执。清空后这些事件不再留在本机；若文件没放回或插件没合并，就<b>不会进全局次数</b>。建议先到「设置 → 创作数据与同步」导入回执。</p>`
      : '<p class="muted">已导入的合并回执显示：导出批次都已被插件收下。</p>'
    openDrawer('清空已导出记录', `<div class="dw-confirm">
        <p>清掉本机待递交队列里 <b>${n}</b> 条已导出的记录。</p>
        <p class="muted">前提：那个 <b>hlb-usage-*.json</b> 已经放回「高亮块镜像/usage/」并由插件合并。<br>
          清空只动待递交队列，<b>本机使用统计（复制 / 引用次数）不受影响</b>，卡片和正文也不会动。</p>
        <p class="muted">插件按「草稿 + 卡片 + 模式」去重，同一文件重复导入不会重复计数；所以没合并就清空，这批使用记录就不会进全局次数了。</p>
        ${batchLine}
      </div>
      <div class="dw-confirm-ops">
        <button class="mini danger" id="dw-do-usage-clear">确认清空 ${n} 条</button>
        <button class="mini" data-close="1">算了</button>
      </div>`)
    $('dw-do-usage-clear').onclick = () => {
      closeDrawer()
      const keep = store.clearUsageEvents(at)
      // 不整页重绘：重绘会把写作区 textarea 的未落盘内容和光标一起丢掉
      const btn = $('dw-usage-clear')
      if (btn) { btn.disabled = true; btn.textContent = '清空已导出' }
      const exp = $('dw-usage')
      if (exp) exp.textContent = keep.length ? `导出使用记录（本机待合并 ${keep.length} 条）` : '导出使用记录'
      toast(keep.length ? `已清空已导出的，还剩 ${keep.length} 条新的没递交` : '本机待递交队列已清空（本机统计不变）')
    }
  }

  /** 复制草稿 = 记账的唯一时机（不是加入时，也不是打开时）；fmt 默认 plain 纯正文 */
  function copyDraft(fmt) {
    const mode = fmt || 'plain'
    const d = store.loadDraft()
    const clipText = buildDraftOutText(d, mode, false)
    if (!clipText.trim()) { toast('草稿还是空的'); return }
    const ids = draftCardIds(d)
    const dup = findDraftDuplicate(d, ids)
    if (dup && !dupShown[dup.level].has(d.draftId + '|' + dup.fp)) {
      dupShown[dup.level].add(d.draftId + '|' + dup.fp)
      const why = dup.level === 'exact'
        ? '插件里已有一份用了<b>完全相同</b>卡片的草稿'
        : `与《${esc(dup.hit.title)}》重合约 <b>${Math.round(dup.hit.jaccard * 100)}%</b> 的卡片`
      openDrawer('这几张卡是不是写过了？', `<div class="dw-confirm">
          <p>${why}：《<b>${esc(dup.hit.title || '未命名草稿')}</b>》</p>
          <p class="muted">同样的卡聊不同话题是合理的，这里只提醒不拦你。本次草稿不再重复提醒；完整清单在写作区底部。</p>
        </div>
        <div class="dw-confirm-ops">
          <button class="mini" id="dw-dup-copy">仍要复制</button>
          <button class="mini" data-close="1">先回去看看</button>
        </div>`)
      $('dw-dup-copy').onclick = () => { closeDrawer(); doCopyDraft(d, ids, clipText) }
      return
    }
    doCopyDraft(d, ids, clipText)
  }

  function doCopyDraft(d, ids, textOverride) {
    const payload = textOverride != null ? textOverride : d.text
    copyRaw(payload, () => {
      const ts = Date.now()
      for (const s of d.src) {
        store.bumpCopy(s.id)
        // 整份草稿只写一条带完整 cardIds 的事件，逐卡 pushCite 不再各产一条
        store.pushCite({ id: s.id, ts, mode: 'draft', chars: s.chars || 0, excerpt: '', _noUsage: true })
      }
      if (ids.length) store.pushUsageEvent({ draftId: d.draftId, cardIds: ids, mode: 'draft', ts })
      store.flushCiteLog()
      store.saveDraft({ copiedAt: ts })
      notify(d.src.length ? `已复制草稿 · 记下 ${new Set(ids).size} 张来源卡的引用` : '已复制草稿', { level: 'ok' })
      render()
    })
  }

  function confirmClearDraft() {
    const d = store.loadDraft()
    const n = d.src.length
    const chars = d.text.replace(/\s/g, '').length
    openDrawer('清空或新开写作区', `<div class="dw-confirm">
        <p>当前草稿正文 <b>${chars}</b> 字、<b>${n}</b> 张来源卡。</p>
        <p class="muted">建议选「归档并新开」：当前稿存进草稿库的自动备份（最多 10 篇）后开启空白稿，不怕误删。想长期保留就先点「保存到草稿库」。已经复制出去的内容不受影响。</p>
      </div>
      <div class="dw-confirm-ops">
        <button type="button" class="mini dw-primary" id="dw-do-archive-new">归档当前稿并新开</button>
        <button type="button" class="mini danger" id="dw-do-clear">不保留直接清空</button>
        <button type="button" class="mini" data-close="1">取消</button>
      </div>`)
    const archBtn = $('dw-do-archive-new')
    if (archBtn) archBtn.onclick = () => {
      closeDrawer()
      store.draftArchiveAndNew()
      notify('当前稿已存入最近草稿并新开空白稿', { level: 'ok' })
      render()
    }
    const clearBtn = $('dw-do-clear')
    if (clearBtn) clearBtn.onclick = () => {
      closeDrawer()
      store.draftClear()
      notify('写作区已直接清空（未归档）', { level: 'ok' })
      render()
    }
  }

  let lastMenuWrite = { id: '', at: 0 }
  /** 卡片菜单「写入草稿」（1.1）：同页插光标 / 跨页追加末尾不跳路由，弹「打开看看 / 撤销」轻提示 */
  function addToDraft(b, opts) {
    if (!b || !b.id) return
    const now = Date.now()
    if (lastMenuWrite.id === b.id && now - lastMenuWrite.at < 800) { toast('刚写入过这张卡，正在为你保留草稿'); return }
    lastMenuWrite = { id: b.id, at: now }
    const raw = String(opts && opts.snippet != null ? opts.snippet : (b.content || '')).replace(/\r\n/g, '\n').trim()
    if (!raw) { toast('这块没有正文可写入'); return }

    // 随身草稿抽屉开着：直接写进随身草稿输入框并局部保存
    const dpTa = $('dp-text')
    if (dpTa && peekCtl) {
      const ok = insertSnippetsToTa(dpTa, [{ block: b, snippet: raw }], { mode: 'block', start: dpTa.selectionStart, end: dpTa.selectionEnd })
      if (ok) toast('已写入随身草稿')
      return
    }
    // 已在完整写作区：插到当前（或记忆）光标处，局部刷新不整页重绘
    const dwTa = $('dw-text')
    if (dwTa) {
      if (draftEditorCtl && draftEditorCtl.flush) draftEditorCtl.flush()
      // 用户没亲自点过正文框：默认接到文末，而不是插到第一行前面
      const touched = !(draftEditorCtl && draftEditorCtl.touched === false)
      const st = (touched && lastDraftCaret) ? Math.min(lastDraftCaret.start, dwTa.value.length) : (touched ? dwTa.selectionStart : dwTa.value.length)
      const en = (touched && lastDraftCaret) ? Math.min(lastDraftCaret.end, dwTa.value.length) : (touched ? dwTa.selectionEnd : dwTa.value.length)
      const ok = insertSnippetsToTa(dwTa, [{ block: b, snippet: raw }], { mode: 'block', start: st, end: en })
      if (ok) toast('已插入草稿光标处')
      return
    }
    // 跨页写入：追加到草稿末尾，不跳路由、不重绘当前页，提供撤销与打开看看
    const before = store.loadDraft()
    const r = store.draftInsertSnippet(b, raw, { mode: 'block' })
    if (!r.added) { toast('这张卡刚刚已写入过，稍等半秒再试'); return }
    const afterText = r.draft.text
    syncDraftPeekUI()
    showDraftActBar('已写入当前草稿', [
      { label: '打开看看', fn: () => openDraftPeek() },
      { label: '撤销', fn: () => {
        const cur = store.loadDraft()
        if (cur.text !== afterText) { toast('草稿之后又有新改动，请打开手动微调'); return }
        store.saveDraft({ text: before.text, src: before.src })
        refreshDraftSrcBox()
        syncDraftPeekUI()
        if (peekCtl && peekCtl.ta) { peekCtl.ta.value = before.text; peekCtl.afterExternalInsert() }
        toast('已撤销本次写入')
      } },
    ])
  }

  /** 引用模式写入草稿：只存 `〔引:块号|短标题〕`，不复制原文；复制/导出时再展开全文 */
  function addToDraftRef(b) {
    if (!b || !b.id) return
    const dt = draftToolsApi()
    const token = dt && dt.makeBlockRefToken ? dt.makeBlockRefToken(b) : `〔引:${String(b.id)}|引用〕`
    if (!token) { toast('这张卡没有可引用的块号'); return }
    const now = Date.now()
    if (lastMenuWrite.id === b.id && now - lastMenuWrite.at < 800) { toast('刚引用过这张卡，正在为你保留草稿'); return }
    lastMenuWrite = { id: b.id, at: now }
    const dpTa = $('dp-text')
    if (dpTa && peekCtl) {
      const ok = insertSnippetsToTa(dpTa, [{ block: b, snippet: token, refOnly: true }], { mode: 'block', start: dpTa.selectionStart, end: dpTa.selectionEnd })
      if (ok) toast('已引用到随身草稿（只存块号）')
      return
    }
    const dwTa = $('dw-text')
    if (dwTa) {
      if (draftEditorCtl && draftEditorCtl.flush) draftEditorCtl.flush()
      const touched = !(draftEditorCtl && draftEditorCtl.touched === false)
      const st = (touched && lastDraftCaret) ? Math.min(lastDraftCaret.start, dwTa.value.length) : (touched ? dwTa.selectionStart : dwTa.value.length)
      const en = (touched && lastDraftCaret) ? Math.min(lastDraftCaret.end, dwTa.value.length) : (touched ? dwTa.selectionEnd : dwTa.value.length)
      const ok = insertSnippetsToTa(dwTa, [{ block: b, snippet: token, refOnly: true }], { mode: 'block', start: st, end: en })
      if (ok) {
        draftViewMode = 'rich'
        syncDraftRich(dwTa)
        toast('已引用到草稿（只存块号，导出时自动展开全文）')
      }
      return
    }
    const r = store.draftInsertRef(b, { mode: 'block' })
    if (!r.added) { toast('这张卡刚刚已引用过，稍等半秒再试'); return }
    syncDraftPeekUI()
    showDraftActBar('已引用到当前草稿（不复制原文）', [
      { label: '打开看看', fn: () => openDraftPeek() },
      { label: '撤销', fn: () => {
        store.draftRemove(String(b.id), '')
        syncDraftPeekUI()
        toast('已撤销本次引用')
      } },
    ])
  }

  /* ── 随身草稿抽屉（v1.0 打磨）：不离开当前路由、不重置滚动位置查看与快编写作区草稿 ── */
  function syncDraftPeekUI(r) {
    const route = r || parseHash()
    const onDraftPage = route.kind === 'tab' && route.tab === 'draft'
    const topBtn = $('mh-draft-peek')
    const sbBtn = $('btn-draft-peek')
    const dot = $('mh-draft-dot')
    let hasText = false
    try { hasText = !!(store.loadDraft().text || '').trim() } catch (e) {}
    if (topBtn) {
      topBtn.hidden = onDraftPage
      if (!topBtn.dataset.dpBound) { topBtn.dataset.dpBound = '1'; topBtn.onclick = () => openDraftPeek() }
    }
    if (sbBtn) {
      sbBtn.hidden = onDraftPage
      if (!sbBtn.dataset.dpBound) { sbBtn.dataset.dpBound = '1'; sbBtn.onclick = () => openDraftPeek() }
    }
    if (dot) dot.hidden = !hasText || onDraftPage
  }

  function openDraftPeek() {
    runDrawerHook()
    closeCiteSheet()
    const cur = store.loadDraft()
    const srcChipsHtml = () => {
      const d = store.loadDraft()
      const arr = Array.isArray(d.src) ? d.src : []
      if (!arr.length) return ''
      return `<div class="dp-srcs">${arr.slice(0, 5).map((x) => `<span class="dp-chip">${esc(x.theme || '来源块')}${x.chars ? ' · ' + x.chars + '字' : ''}</span>`).join('')}${arr.length > 5 ? `<span class="dp-chip">+${arr.length - 5}</span>` : ''}</div>`
    }
    openDrawer('随身草稿 · 预览与快编', `<div class="draft-peek" id="draft-peek-box">
      <div class="dp-bar">
        <span id="dp-count" class="dp-count"></span>
        <span id="dp-saved" class="dp-saved"></span>
      </div>
      <textarea id="dp-text" class="dp-text" rows="9" placeholder="在这里接着写……上方草稿与来源会自动保留，编号不会写进正文。"></textarea>
      <div class="dw-refbox" id="dp-refbox" hidden>
        <div class="dw-ref-h"><span class="dw-ref-title" data-ref-title></span><button type="button" class="dw-ref-toggle" data-ref-toggle aria-expanded="false">预览草稿</button></div>
        <div class="dw-ref-list" data-ref-strip></div>
        <div class="dw-ref-preview" data-ref-preview hidden></div>
      </div>
      <div id="dp-srcs-wrap">${srcChipsHtml()}</div>
      <div class="dp-acts dp-acts-sub" style="margin-bottom:8px">
        <button type="button" class="dt-btn ghost" id="dp-find">${ic('search')} 找素材插入</button>
        <button type="button" class="dt-btn ghost" id="dp-fmt">${ic('download')} 带出处复制 / 导出</button>
      </div>
      <div class="dp-acts">
        <button type="button" class="dt-btn ghost" id="dp-copy">${ic('draft')} 复制全文</button>
        <button type="button" class="dt-btn ghost" id="dp-md">${ic('download')} 导出 .md</button>
        <button type="button" class="dt-btn" id="dp-full">${ic('draft')} 进入完整写作区</button>
      </div>
    </div>`)
    const ta = $('dp-text')
    const cntEl = $('dp-count')
    const savedEl = $('dp-saved')
    if (!ta) return
    ta.value = cur.text || ''
    const peekRef = makeDraftRefView($('dp-refbox'), () => ta.value, { closeOnGo: true })
    let timer = null
    const maxTaH = () => Math.round((window.innerHeight || 844) * 0.5)
    const autoSize = () => {
      ta.style.height = 'auto'
      ta.style.height = Math.min(maxTaH(), Math.max(190, ta.scrollHeight + 6)) + 'px'
    }
    const fmtCount = () => {
      const v = ta.value || ''
      const nonSpace = v.replace(/\s/g, '').length
      const lines = v.trim() ? v.trim().split(/\n/).length : 0
      let srcN = 0
      try { srcN = (store.loadDraft().src || []).length } catch (e) {}
      if (cntEl) cntEl.textContent = `${nonSpace} 字 · ${lines} 行 · 来源 ${srcN} 块`
    }
    const saveNow = () => {
      if (timer) { clearTimeout(timer); timer = null }
      const saved = store.saveDraft({ text: ta.value })
      if (!saved || saved.__saveError) {
        if (savedEl) savedEl.textContent = '保存失败，请检查存储空间'
      } else if (savedEl) {
        const d = new Date()
        const pad = (n) => String(n).padStart(2, '0')
        savedEl.textContent = '已自动保存 ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
      }
      fmtCount()
      syncDraftPeekUI()
    }
    peekCtl = {
      ta,
      saveNow,
      afterExternalInsert() {
        autoSize()
        saveNow()
        const wrap = $('dp-srcs-wrap')
        if (wrap) wrap.innerHTML = srcChipsHtml()
        peekRef.refresh()
      },
    }
    fmtCount()
    autoSize()
    peekRef.refresh()
    savedEl.textContent = '改动自动保存'
    ta.addEventListener('input', () => {
      autoSize()
      peekRef.refresh()
      savedEl.textContent = '正在输入…'
      if (timer) clearTimeout(timer)
      timer = setTimeout(saveNow, 180)
    })
    ta.addEventListener('blur', saveNow)
    ta.addEventListener('change', saveNow)
    drawerCloseHook = () => { saveNow(); peekCtl = null }
    window.addEventListener('pagehide', () => saveNow(), { once: true })

    const copyBtn = $('dp-copy')
    if (copyBtn) copyBtn.onclick = () => {
      saveNow()
      const text = buildDraftOutText(store.loadDraft(), 'plain', false)
      if (!text.trim()) { toast('草稿还是空的'); return }
      copyRaw(text, () => toast('已复制草稿全文'))
    }
    const mdBtn = $('dp-md')
    if (mdBtn) mdBtn.onclick = () => {
      saveNow()
      const text = buildDraftOutText(store.loadDraft(), 'plain', true)
      if (!text.trim()) { toast('草稿还是空的'); return }
      const d = new Date()
      const pad = (n) => String(n).padStart(2, '0')
      downloadText(`随身草稿-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.md`, text, 'text/markdown;charset=utf-8')
      toast('已导出 Markdown 草稿')
    }
    const findPeekBtn = $('dp-find')
    if (findPeekBtn) findPeekBtn.onclick = () => {
      saveNow()
      openCiteSheet('peek')
    }
    const fmtPeekBtn = $('dp-fmt')
    if (fmtPeekBtn) fmtPeekBtn.onclick = () => {
      saveNow()
      openDraftPeekFmtMenu()
    }
    const fullBtn = $('dp-full')
    if (fullBtn) fullBtn.onclick = () => {
      saveNow()
      closeDrawer()
      go('#/draft')
    }
    setTimeout(() => { try { ta.focus() } catch (e) {} }, 60)
  }

  /** 随身草稿里的带出处复制 / 导出（不关闭底层随身草稿） */
  function openDraftPeekFmtMenu() {
    if (!peekCtl || !peekCtl.ta) return
    const prefs = store.loadDraftFmtPrefs()
    openCiteMiniOverlay('选择复制或导出格式', `
      <div class="dh-list">
        <button type="button" class="menu-item" data-pf-act="copy:plain">复制 · 只发正文</button>
        <button type="button" class="menu-item" data-pf-act="copy:sources">复制 · 正文 + 参考来源</button>
        <button type="button" class="menu-item" data-pf-act="copy:review">复制 · 审阅版（含我的批注）</button>
        <button type="button" class="menu-item" data-pf-act="md:plain">导出 .md · 纯正文</button>
        <button type="button" class="menu-item" data-pf-act="md:sources">导出 .md · 含参考来源</button>
        <button type="button" class="menu-item" data-pf-act="md:review">导出 .md · 审阅版</button>
      </div>
      <label class="gh-auto-row" style="margin-top:8px"><input type="checkbox" id="pf-cardnote" ${prefs.includeCardNote ? 'checked' : ''}><span>审阅版附原卡批注</span></label>
    `, (box) => {
      box.querySelectorAll('[data-pf-act]').forEach((b) => {
        b.onclick = () => {
          const [act, fmt] = b.getAttribute('data-pf-act').split(':')
          peekCtl.saveNow()
          const d = store.loadDraft()
          const text = buildDraftOutText(d, fmt, act === 'md')
          closeCiteMiniOverlay()
          if (!text.trim()) { toast('草稿还是空的'); return }
          if (act === 'copy') {
            copyRaw(text, () => toast('已按所选格式复制（记账规则与纯正文一致）'))
          } else {
            const suf = fmt === 'sources' ? '-含来源' : fmt === 'review' ? '-审阅版' : ''
            downloadText(`随身草稿-${views.fmtDate(Date.now())}${suf}.md`, text, 'text/markdown;charset=utf-8')
            toast('已导出 .md')
          }
        }
      })
      const cn = box.querySelector('#pf-cardnote')
      if (cn) cn.onchange = () => store.saveDraftFmtPrefs({ includeCardNote: !!cn.checked })
    })
  }

  /* ── 写作区 1.1 辅助：来源清单渲染、三档导出、写后认来源、历史保险箱、光标插入适配器 ── */
  let lastDraftCaret = null
  let draftEditorCtl = null
  let peekCtl = null
  let draftRefView = null
  let draftViewMode = 'rich'
  const draftToolsApi = () => (window.HL && window.HL.draftTools) || null

  /** 卡片视图：把草稿正文里 `〔引:块号|标题〕` 展开成行内原文卡片 + 角标（只读展示，草稿存储不变） */
  function draftRefRichHtml(raw) {
    const dt = draftToolsApi()
    const parts = dt && dt.blockRefPreviewParts ? dt.blockRefPreviewParts(String(raw || ''), S.byId) : [{ type: 'text', text: String(raw || '') }]
    const nums = new Map()
    let next = 0
    let out = ''
    parts.forEach((p) => {
      if (p.type === 'text') {
        out += esc(p.text).replace(/\n/g, '<br>')
      } else if (p.type === 'ref') {
        if (!nums.has(p.id)) nums.set(p.id, ++next)
        const n = nums.get(p.id)
        const full = String(p.content || '').replace(/\s+/g, ' ').trim()
        const excerpt = full.length > 80 ? full.slice(0, 80) + '…' : (full || '（无正文）')
        const title = String(p.title || '引用').replace(/\s+/g, ' ').trim()
        out += `<button type="button" class="dw-ric" data-rich-goto="${esc(p.id)}" title="${esc('《' + title + '》\n' + full)}" aria-label="引用：${esc(title)}，点击查看原块"><span class="dw-ric-ico">${ic('link')}</span><span class="dw-ric-x">${esc(excerpt)}</span><sup class="dw-ric-n">[${n}]</sup></button>`
      } else {
        out += `<span class="dw-rich-gone">〔引用缺失 · ${esc(p.id)}〕</span>`
      }
    })
    return out || '<div class="dw-rich-empty">草稿还是空的，切到「编辑原文」开始写，或点「找素材」插入内容。</div>'
  }

  function bindDraftRichGoto(root, closeOnGo) {
    if (!root) return
    root.querySelectorAll('[data-rich-goto]').forEach((b) => {
      b.onclick = () => {
        if (closeOnGo && typeof closeDrawer === 'function') closeDrawer()
        go('#/block/' + encodeURIComponent(b.getAttribute('data-rich-goto')) + '?from=draft')
      }
    })
  }

  /** 主写作区视图切换：有引用时默认卡片视图；用户一旦在文本框里写，就保持编辑态不抢切换 */
  function syncDraftRich(ta) {
    const rich = $('dw-rich')
    const bar = $('dw-viewbar')
    if (!rich || !bar || !ta) return
    const dt = draftToolsApi()
    const refN = dt && dt.listBlockRefs ? dt.listBlockRefs(ta.value).length : 0
    bar.hidden = refN === 0
    if (!refN) {
      draftViewMode = 'edit'
      rich.hidden = true
      rich.innerHTML = ''
      ta.hidden = false
      return
    }
    const showRich = draftViewMode === 'rich'
    rich.hidden = !showRich
    ta.hidden = showRich
    bar.querySelectorAll('[data-dw-view]').forEach((b) => {
      const on = b.getAttribute('data-dw-view') === (showRich ? 'rich' : 'edit')
      b.classList.toggle('is-on', on)
      b.setAttribute('aria-selected', on ? 'true' : 'false')
    })
    if (showRich) {
      rich.innerHTML = draftRefRichHtml(ta.value)
      bindDraftRichGoto(rich, false)
    } else {
      rich.innerHTML = ''
    }
  }

  /** 草稿引用条：把 `〔引:块号|标题〕` 解析成带编号的可读卡片与卡片视图预览，不改变草稿存的仍是块号 */
  function draftRefBlockInfo(raw) {
    const dt = draftToolsApi()
    const ids = dt && dt.listBlockRefs ? dt.listBlockRefs(raw) : []
    if (!ids.length) return { count: 0, stripHtml: '', previewHtml: '' }
    const nums = new Map(ids.map((id, i) => [id, i + 1]))
    const cards = ids.map((id) => {
      const b = S.byId.get(id)
      const n = nums.get(id)
      if (!b) return `<div class="dw-ref-card is-gone"><span class="dw-ref-card-h"><span class="dw-ref-n">${n}</span><span class="dw-ref-card-t">引用缺失</span></span><span class="dw-ref-card-x">这张卡已不在本次快照里（块号 ${esc(id)}）</span></div>`
      const title = String(b.title || b.content || '引用').replace(/\s+/g, ' ').trim().slice(0, 32) || '引用'
      const full = String(b.content || '').replace(/\s+/g, ' ').trim()
      const excerpt = full.length > 60 ? full.slice(0, 60) + '…' : (full || '（无正文）')
      return `<button type="button" class="dw-ref-card" data-ref-goto="${esc(id)}" title="点击查看块详情；草稿只存块号，复制/导出时自动展开全文"><span class="dw-ref-card-h"><span class="dw-ref-n">${n}</span><span class="dw-ref-card-t">${esc(title)}</span></span><span class="dw-ref-card-x">${esc(excerpt)}</span></button>`
    }).join('')
    return { count: ids.length, stripHtml: cards, previewHtml: draftRefRichHtml(raw) }
  }

  function makeDraftRefView(root, getText, opts) {
    if (!root) return { refresh() {} }
    const q = (sel) => root.querySelector(sel)
    const toggle = q('[data-ref-toggle]')
    const titleEl = q('[data-ref-title]')
    const stripEl = q('[data-ref-strip]')
    const previewEl = q('[data-ref-preview]')
    let open = false
    const draw = () => {
      const info = draftRefBlockInfo(getText ? getText() : '')
      root.hidden = info.count === 0
      if (!info.count) return
      if (titleEl) titleEl.textContent = `引用 ${info.count} 条 · 只存块号`
      if (stripEl) {
        stripEl.innerHTML = info.stripHtml
        stripEl.querySelectorAll('[data-ref-goto]').forEach((b) => {
          b.onclick = () => {
            if (opts && opts.closeOnGo && typeof closeDrawer === 'function') closeDrawer()
            go('#/block/' + encodeURIComponent(b.getAttribute('data-ref-goto')) + '?from=draft')
          }
        })
      }
      if (previewEl) {
        previewEl.hidden = !open
        previewEl.innerHTML = open ? info.previewHtml : ''
        if (open) bindDraftRichGoto(previewEl, !!(opts && opts.closeOnGo))
      }
      if (toggle) {
        toggle.textContent = open ? '收起预览' : '预览草稿'
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
      }
    }
    if (toggle) toggle.onclick = () => { open = !open; draw() }
    return { refresh: draw }
  }

  function draftSrcRowsHtml(d) {
    const list = Array.isArray(d.src) ? d.src : []
    const idCounts = {}
    list.forEach((s) => { const k = String(s.id); idCounts[k] = (idCounts[k] || 0) + 1 })
    if (!list.length) return `<div class="muted" style="padding:10px 2px">还没有加入任何卡片。点上方「找素材」在光标处插入，或在任意卡片上点「更多 → 写入草稿」。</div>`
    return list.map((s, i) => {
      const b = S.byId.get(s.id)
      const theme = (b && b.theme) || s.theme || ''
      const ex = b ? String(b.title || b.content || '').replace(/\s+/g, ' ').trim().slice(0, 52) : '（这张卡已不在本次快照里）'
      const gone = !b
      const curChars = b ? String(b.content || '').replace(/\s/g, '').length : 0
      const baseChars = s.refOnly ? curChars : (s.rawLen ? Math.max(1, Math.round(s.rawLen * 0.85)) : (s.chars || 0))
      const changed = !!(b && !s.refOnly && baseChars > 0 && Math.abs(curChars - baseChars) / Math.max(1, baseChars) > 0.15)
      return `<div class="dw-row${gone ? ' gone' : ''}">
        <span class="dw-n">${i + 1}</span>
        ${theme ? `<span class="tag dw-th">${esc(theme)}</span>` : ''}
        <button class="dw-ex" ${gone ? 'disabled' : `data-goto="${esc(s.id)}"`} title="${esc(ex)}">${esc(ex)}</button>
        ${changed ? `<span class="dw-upd-dot" title="原卡内容较写入时有更新"></span>` : ''}
        <span class="dw-c">${s.refOnly ? '引用·省存储' : (s.chars || 0) + ' 字'}</span>
        <button type="button" class="dw-mini-btn" data-note-i="${i}" title="${s.note ? '查看/修改我的引用批注' : '写引用批注'}" aria-label="引用批注">${s.note ? '有注' : '注'}</button>
        ${idCounts[String(s.id)] > 1 ? `<button type="button" class="dw-mini-btn" data-rm-all="${esc(s.id)}" title="移除整张卡的全部来源记录">清此卡</button>` : ''}
        <button class="dw-x" data-rm="${esc(s.id)}" data-idx="${i}" title="${idCounts[String(s.id)] > 1 ? '只移除这一条记录（不动正文）' : '从来源里移除'}">${ic('close')}</button>
      </div>${s.note ? `<div class="dw-sg-sub"><span class="dw-sg-note">批注：${esc(s.note)}</span></div>` : ''}`
    }).join('')
  }

  function bindDraftSrcEvents() {
    const box = $('dw-src-rows')
    if (!box) return
    box.querySelectorAll('[data-rm]').forEach((b) => {
      b.onclick = () => {
        const id = b.getAttribute('data-rm')
        const idx = Number(b.getAttribute('data-idx'))
        const cur = store.loadDraft()
        const sameCount = cur.src.filter((x) => x.id === id).length
        const blk = S.byId.get(id)
        if (sameCount > 1) {
          store.draftRemoveOne(idx)
          toast('已移除这一条来源记录，正文未动')
        } else {
          const r = store.draftRemove(id, blk ? blk.content : '')
          toast(r.dropped ? '已移除，正文里那一段也摘掉了' : '已从来源移除（正文没动，你可能改过）')
        }
        render()
      }
    })
    box.querySelectorAll('[data-rm-all]').forEach((b) => {
      b.onclick = () => {
        const id = b.getAttribute('data-rm-all')
        const blk = S.byId.get(id)
        const r = store.draftRemove(id, blk ? blk.content : '')
        toast(r.dropped ? '已移除整张卡并摘掉未改原文' : '已移除这张卡的来源记录（正文未动）')
        render()
      }
    })
    box.querySelectorAll('[data-note-i]').forEach((b) => {
      b.onclick = () => openDraftNoteEditor(Number(b.getAttribute('data-note-i')))
    })
    box.querySelectorAll('[data-goto]').forEach((b) => {
      b.onclick = () => go('#/block/' + encodeURIComponent(b.getAttribute('data-goto')) + '?from=draft')
    })
  }

  function refreshDraftSrcBox() {
    if (draftRefView) draftRefView.refresh()
    const dwTa = $('dw-text')
    if (dwTa) syncDraftRich(dwTa)
    const box = $('dw-src-rows')
    if (!box) return
    const d = store.loadDraft()
    box.innerHTML = draftSrcRowsHtml(d)
    bindDraftSrcEvents()
    const tEl = $('dw-src-title')
    if (tEl) tEl.textContent = `来源卡片 · ${d.src.length} 张`
    const nEl = $('dw-src-n')
    if (nEl) nEl.textContent = String(d.src.length)
    const det = $('dw-detect')
    if (det) {
      const curTa = $('dw-text')
      det.disabled = !((curTa ? curTa.value : d.text) || '').trim()
    }
  }

  function openDraftNoteEditor(idx) {
    const d = store.loadDraft()
    const item = d.src[idx]
    if (!item) return
    openDrawer('我的引用批注', `<div class="rt-field">
        <textarea id="dn-note" class="dw-text" rows="4" placeholder="记一句：这段素材准备论证什么？（只存在来源清单里，不进正文）">${esc(item.note || '')}</textarea>
      </div>
      <div class="dw-confirm-ops">
        <button type="button" class="mini dw-primary" id="dn-save">保存批注</button>
        <button type="button" class="mini" data-close="1">取消</button>
      </div>`)
    const saveBtn = $('dn-save')
    if (saveBtn) saveBtn.onclick = () => {
      const v = ($('dn-note') ? $('dn-note').value : '').trim().slice(0, 200)
      const list = store.loadDraft().src.map((x, i) => (i === idx ? Object.assign({}, x, { note: v }) : x))
      store.saveDraft({ src: list })
      closeDrawer()
      refreshDraftSrcBox()
      toast(v ? '批注已存进来源清单（不进正文）' : '已清除这条批注')
    }
  }

  function openDraftSourceHelp() {
    openDrawer('来源与记账说明', `<div class="rt-day-detail">
      <p class="rt-note"><b>编号不进正文</b>：来源清单只在这台设备上管理卡片编号与批注，复制「纯正文」时一个字都不带；骨架模板只补结构，不搬卡片正文。</p>
      <p class="rt-note"><b>边打边存</b>：正文每停顿不到半秒就自动存到本机，正文框下方显示「已保存 时间」。想长期留着一篇，点「保存到草稿库」并起个名字，之后继续写会自动同步到草稿库。</p>
      <p class="rt-note"><b>草稿库与自动备份</b>：「我的草稿」是你主动保存的，不会自动删除；「自动备份」是在新开一篇或换稿前自动留的底，最多 10 篇。</p>
      <p class="rt-note"><b>两种记账分开</b>：点「复制草稿」才会记引用次数并生成待导出使用记录（放回 Obsidian 合并进全局次数）；「补进来源清单」和「引用批注」只是整理出处，<b>不会增加引用次数</b>。</p>
      <p class="rt-note"><b>改过正文不删字</b>：只有来源原文还整段留在草稿里时，移除来源才会顺手摘掉那段；你自己改过写的句子永远原样保留。</p>
      <p class="rt-note"><b>小圆点含义</b>：来源行右侧淡色圆点表示这张原卡在你写入后有过更新，正文不会自动变，由你决定要不要回原文看看。</p>
      <div class="rt-acts"><button type="button" class="mini" data-close="1">知道了</button></div>
    </div>`)
  }

  function buildDraftOutText(d, fmt, forMd) {
    const dt = draftToolsApi()
    const prefs = store.loadDraftFmtPrefs()
    if (!dt) return String((d && d.text) || '').trim()
    return dt.buildDraftExport(d, S.byId, fmt || 'plain', {
      includeCardNote: prefs.includeCardNote,
      links: !!(forMd && prefs.mdLinks),
      linkOf: (b) => (b && b.filePath ? jump.openUrl(S.snap.vaultName, b.filePath) : ''),
    })
  }

  function exportDraftWithFormat(fmt) {
    const cur = store.loadDraft()
    if (!cur.text.trim() && !cur.src.length) { toast('草稿还是空的'); return }
    const mode = fmt || 'plain'
    const out = buildDraftOutText(cur, mode, true)
    const suf = mode === 'sources' ? '-含来源' : mode === 'review' ? '-审阅版' : '-纯正文'
    downloadText(`写作区-${views.fmtDate(Date.now())}${suf}.md`, out, 'text/markdown;charset=utf-8')
    toast('已导出 .md（' + (mode === 'plain' ? '纯正文' : mode === 'sources' ? '正文+来源' : '审阅版') + '）')
  }

  function openDraftFmtMenu(action) {
    const isCopy = action !== 'md'
    const prefs = store.loadDraftFmtPrefs()
    const rows = [
      ['plain', '只发正文', '默认档位：一字不多加，直接粘去论坛'],
      ['sources', '正文 + 文末参考来源', '编号来源清单附在末尾；同卡多引合并一行'],
      ['review', '审阅版（含我的批注）', '在带来源基础上附上你写的引用批注'],
    ].map(([k, t, sub]) => `<button type="button" class="menu-item" data-fmt-pick="${k}"><b>${t}</b><small style="display:block;color:var(--dim);margin-top:2px">${sub}</small></button>`).join('')
    openDrawer(isCopy ? '选择复制格式' : '选择 .md 导出格式', `<div class="dw-fmt-list">${rows}</div>
      <div class="dw-src" style="margin-top:10px">
        <label class="gh-auto-row"><input type="checkbox" id="dfp-cardnote" ${prefs.includeCardNote ? 'checked' : ''}><span>审阅版附原卡批注（卡本身的批注）</span></label>
        ${isCopy ? '' : `<label class="gh-auto-row"><input type="checkbox" id="dfp-links" ${prefs.mdLinks ? 'checked' : ''}><span>.md 导出时附原卡 Obsidian 链接（复制永不附）</span></label>`}
      </div>`)
    const body = $('drawer-body')
    body.querySelectorAll('[data-fmt-pick]').forEach((b) => {
      b.onclick = () => {
        const fmt = b.getAttribute('data-fmt-pick') || 'plain'
        closeDrawer()
        if (isCopy) copyDraft(fmt)
        else exportDraftWithFormat(fmt)
      }
    })
    const cn = $('dfp-cardnote')
    if (cn) cn.onchange = () => store.saveDraftFmtPrefs({ includeCardNote: !!cn.checked })
    const lk = $('dfp-links')
    if (lk) lk.onchange = () => store.saveDraftFmtPrefs({ mdLinks: !!lk.checked })
  }

  function confirmNewDraft() {
    const cur = store.loadDraft()
    if (!cur.text.trim()) {
      store.draftArchiveAndNew()
      render()
      toast('已开启新草稿')
      return
    }
    openDrawer('新开一篇草稿', `<div class="dw-confirm">
        <p>当前稿《${esc(store.loadDraft().title || '未命名草稿')}》已有 <b>${cur.text.replace(/\s/g, '').length}</b> 字、<b>${cur.src.length}</b> 张来源卡。</p>
        <p class="muted">${cur.libId ? '这篇已在草稿库里，可直接新开；也可先给它起个名字。' : '「归档并新开」会把当前稿存进草稿库的「自动备份」（最多 10 篇）。想长期保留就先「保存到草稿库」。'}</p>
      </div>
      <div class="dw-confirm-ops">
        <button type="button" class="mini dw-primary" id="dw-do-new-archive">${cur.libId ? '直接新开一篇' : '归档并新开一篇'}</button>
        ${cur.libId ? '' : '<button type="button" class="mini" id="dw-do-new-save">先存入草稿库</button>'}
        <button type="button" class="mini danger" id="dw-do-new-drop">不保留直接清空</button>
        <button type="button" class="mini" data-close="1">取消</button>
      </div>`)
    const a = $('dw-do-new-archive')
    if (a) a.onclick = () => { closeDrawer(); store.draftArchiveAndNew(); render(); toast('已开启新的一篇') }
    const sBtn = $('dw-do-new-save')
    if (sBtn) sBtn.onclick = () => { closeDrawer(); openDraftSaveDrawer(cur) }
    const dBtn = $('dw-do-new-drop')
    if (dBtn) dBtn.onclick = () => { closeDrawer(); store.draftClear(); render(); toast('已清空当前稿') }
  }

  /** C3 写后自动认来源：只在点击时跑一次 similar.analyze；补清单只增不删、绝不触发引用计数 */
  function openDraftAnalyzeDrawer(textOverride) {
    const ta = $('dw-text')
    const text = String(textOverride != null ? textOverride : (ta ? ta.value : store.loadDraft().text) || '').trim()
    if (!text) { toast('草稿还是空的，先写几句再识别'); return }
    const dt = draftToolsApi()
    const similarMod = window.HL && window.HL.similar ? window.HL.similar : similar
    const r = similarMod.analyze(similarIndex(), text)
    const inSrc = new Set(store.loadDraft().src.map((s) => String(s.id)))
    const ownPct = Math.round((r.ownRatio || 0) * 100)
    const rows = r.matches.length ? r.matches.map((m) => {
      const already = inSrc.has(String(m.id))
      const b = S.byId.get(m.id)
      return `<label class="dh-row da-row">
        <input type="checkbox" class="cite-chk" data-an-chk="${esc(m.id)}" ${already ? 'disabled' : 'checked'} ${already ? 'data-already="1"' : ''}>
        <span class="da-row-body">
          <span class="da-row-t">${esc(blockLabel(m.id))}</span>
          <small class="dh-row-m">${b && b.theme ? esc(b.theme) + ' · ' : ''}贴合 ${Math.round(m.cover * 100)}%${m.dups ? ` · 另有 ${m.dups} 份同文卡` : ''}</small>
        </span>
        <span class="tag">${already ? '已在清单' : '可补入'}</span>
      </label>`
    }).join('') : `<div class="log-empty">没有认到明显的来源卡。<br>说明这段话主要是你自己的表达；常用词撞一两个不会硬算。</div>`
    const newCount = r.matches.filter((m) => !inSrc.has(String(m.id))).length
    const alreadyLogged = store.loadReplies().some((x) => x.text === text)
    openDrawer('这段借了哪几张卡？', `<div class="rt-day-detail">
        <p class="rt-note">你自己的话约 <b>${ownPct}%</b>${r.matches.length ? ` · 认到 <b>${r.matches.length}</b> 张来源卡` : ''}。勾选未入清单的卡可一键补进下方来源列表（<b>不改正文、不涨引用次数</b>）。</p>
        <div id="da-list">${rows}</div>
      </div>
      <div class="dw-confirm-ops">
        ${newCount ? `<button type="button" class="mini dw-primary" id="da-merge">把选中的补进来源清单</button>` : ''}
        <button type="button" class="mini" id="da-log" ${alreadyLogged ? 'disabled' : ''}>${alreadyLogged ? '这段已记过归档' : '记为正式借卡归档'}</button>
      </div>`)
    const mergeBtn = $('da-merge')
    if (mergeBtn) mergeBtn.onclick = () => {
      const ids = Array.from(($('da-list') || document).querySelectorAll('[data-an-chk]:checked:not([data-already])')).map((el) => el.getAttribute('data-an-chk'))
      const blocks = ids.map((id) => S.byId.get(id)).filter(Boolean)
      const res = store.draftMergeSources(blocks, { auto: true })
      closeDrawer()
      refreshDraftSrcBox()
      toast(`已把 ${res.addedIds.length} 张补进来源清单（正文与引用次数未动）`)
    }
    const logBtn = $('da-log')
    if (logBtn) logBtn.onclick = () => {
      const curText = String((ta ? ta.value : store.loadDraft().text) || '').trim()
      if (store.loadReplies().some((x) => x.text === curText)) {
        logBtn.disabled = true
        logBtn.textContent = '这段已记过归档'
        toast('这段已记过，不重复加次数')
        return
      }
      store.addReply({ text: curText, src: r.matches, ownRatio: r.ownRatio })
      logBtn.disabled = true
      logBtn.textContent = '这段已记过归档'
      toast('已记入借卡归档，可在「回复」页回看')
    }
  }

  /** 兼容旧入口：最近草稿保险箱已并入草稿库抽屉 */
  function openDraftHistoryDrawer() { openDraftLibraryDrawer() }

  /**
   * 统一光标插入器：往目标 textarea（#dw-text 或 #dp-text）用原生 setRangeText 原子插入（保留撤销栈），
   * 立即持久化正文；高亮块登记来源（含 occ/note/rawLen/auto），文档段落只插正文不登记卡片来源；
   * 局部刷新计数与来源区（不重绘 textarea）。
   * items: [{ block, snippet }] 高亮块 | [{ text, docPath, docTitle }] 文档段落（2026-12-31 新增）
   */
  function insertSnippetsToTa(ta, items, opts) {
    const o = opts || {}
    const dt = draftToolsApi()
    const rawText = (x) => String(x.snippet != null ? x.snippet : (x.block ? (x.block.content || '') : (x.text != null ? x.text : '')) || '')
    const list = (Array.isArray(items) ? items : []).filter((x) => x && (x.block || x.text != null) && rawText(x).trim())
    if (!ta || !list.length || !dt) return false
    const mode = o.mode === 'inline' ? 'inline' : 'block'
    const sep = mode === 'inline' ? ' ' : '\n\n'
    const snippets = list.map((x) => rawText(x).replace(/\r\n/g, '\n').trim())
    const combined = snippets.join(sep)
    const start = o.start != null ? Number(o.start) : ta.selectionStart
    const end = o.end != null ? Number(o.end) : (o.start != null ? start : ta.selectionEnd)
    const res = dt.computeInsert(ta.value, combined, start, end, { mode })
    if (typeof ta.setRangeText === 'function') {
      ta.setRangeText(res.rawInserted, Math.max(0, Math.min(ta.value.length, start)), Math.max(0, Math.min(ta.value.length, end)), 'end')
      try { ta.focus(); ta.setSelectionRange(res.caret, res.caret) } catch (e) {}
    } else {
      ta.value = res.text
      try { ta.setSelectionRange(res.caret, res.caret) } catch (e) {}
    }
    store.saveDraft({ text: ta.value })
    const blockEntries = []
    list.forEach((x, i) => { if (x.block) blockEntries.push({ block: x.block, snippet: snippets[i], note: x.note || '', refOnly: !!x.refOnly }) })
    const r = blockEntries.length ? store.draftAddSrcEntries(blockEntries) : { added: 0 }
    if (blockEntries.length) store.recordDraftRecent(blockEntries.map((x) => String(x.block.id)))
    lastDraftCaret = { start: res.caret, end: res.caret }

    if (ta.id === 'dp-text' && peekCtl) peekCtl.afterExternalInsert()
    else if (ta.id === 'dw-text') {
      if (draftEditorCtl) { draftEditorCtl.touched = true; if (draftEditorCtl.grow) draftEditorCtl.grow() }
      const cnt = $('dw-count')
      if (cnt) cnt.textContent = ta.value.replace(/\s/g, '').length + ' 字 · ' + ta.value.split('\n').length + ' 行'
      const st = $('dw-save-state')
      if (st) {
        const lib = store.loadDraft().libId
        st.setAttribute('data-state', 'saved')
        st.textContent = '已保存 ' + fmtClock(Date.now()) + (lib ? ' · 草稿库已同步' : '')
      }
      const det = $('dw-detect')
      if (det) det.disabled = !ta.value.trim()
      refreshDraftSrcBox()
    }
    return !!(r && r.added >= 0)
  }

  /* ── C2 二级小浮层与「找素材」叠加抽屉（独立于 #drawer，不触发底层随身草稿关闭钩子） ── */
  function openCiteMiniOverlay(title, html, bindFn) {
    closeCiteMiniOverlay()
    const wrap = document.createElement('div')
    wrap.id = 'cs-mini-overlay'
    wrap.className = 'cite-sheet cs-mini-overlay'
    wrap.innerHTML = `<div class="cite-mask" data-mclose="1"></div>
      <div class="cite-panel cs-mini-panel" role="dialog" aria-label="${esc(title)}">
        <div class="cite-top"><b class="cs-mini-title">${esc(title)}</b><span class="cite-tools-sp"></span><button type="button" class="dw-mini-btn" data-mclose="1">关闭</button></div>
        <div class="cs-mini-body">${html}</div>
      </div>`
    document.body.appendChild(wrap)
    wrap.querySelectorAll('[data-mclose]').forEach((el) => { el.onclick = () => closeCiteMiniOverlay() })
    if (typeof bindFn === 'function') bindFn(wrap)
  }
  function closeCiteMiniOverlay() {
    const old = $('cs-mini-overlay')
    if (old) old.remove()
  }

  let citeState = null
  function closeCiteSheet() {
    const el = $('cite-sheet')
    if (el) el.hidden = true
    closeCiteMiniOverlay()
    if (citeState && citeState.vvHandler && window.visualViewport) {
      try { window.visualViewport.removeEventListener('resize', citeState.vvHandler) } catch (e) {}
    }
    citeState = null
  }

  function openCiteSheet(targetKind) {
    const kind = targetKind === 'peek' ? 'peek' : 'draft'
    const ta = kind === 'peek' ? $('dp-text') : $('dw-text')
    if (!ta) { toast('请先打开草稿输入框'); return }
    if (kind === 'draft' && draftEditorCtl && draftEditorCtl.flush) draftEditorCtl.flush()
    if (kind === 'peek' && peekCtl && peekCtl.saveNow) peekCtl.saveNow()
    closeCiteMiniOverlay()

    let start = Number(ta.selectionStart)
    let end = Number(ta.selectionEnd)
    if (!Number.isFinite(start)) start = ta.value.length
    if (!Number.isFinite(end)) end = start
    if (kind === 'draft' && lastDraftCaret && Number.isFinite(lastDraftCaret.start)) {
      start = Math.min(lastDraftCaret.start, ta.value.length)
      end = Math.min(lastDraftCaret.end, ta.value.length)
    }

    let el = $('cite-sheet')
    if (!el) {
      el = document.createElement('div')
      el.id = 'cite-sheet'
      el.className = 'cite-sheet'
      document.body.appendChild(el)
    }
    citeState = { open: true, kind, start, end, q: '', sort: 'rel', mode: 'block', multi: false, tag: '', limit: 20, checked: [], vvHandler: null,
      // 2026-12-31：右侧抽屉两种插入 —— 高亮块 / 文档段落（搜索命中片段 → 文档内选段落）
      tab: 'block', docStep: 'search', docPath: '', docChecked: [], docLimit: 12, docCache: {} }
    el.innerHTML = `<div class="cite-mask" data-cs-close="1"></div>
      <div class="cite-panel" role="dialog" aria-label="找素材">
        <div class="cite-kinds" role="tablist" aria-label="插入类型">
          <button type="button" class="cite-kind on" role="tab" data-cs-kind="block">高亮块</button>
          <button type="button" class="cite-kind" role="tab" data-cs-kind="doc">文档段落</button>
        </div>
        <div class="cite-top">
          <input id="cs-q" class="cite-search" type="search" placeholder="搜正文 / 批注 / 标签 / 拼音首字母" autocomplete="off" autocorrect="off" spellcheck="false">
          <button type="button" class="dw-mini-btn" id="cs-help" title="找素材说明" aria-label="找素材说明">i</button>
          <button type="button" class="dw-mini-btn" data-cs-close="1">关闭</button>
        </div>
        <div class="cite-tools" id="cs-blocktools">
          <button type="button" class="cite-chip on" data-cs-sort="rel">综合</button>
          <button type="button" class="cite-chip" data-cs-sort="recent">最近用</button>
          <button type="button" class="cite-chip" data-cs-sort="liked">我收藏</button>
          <button type="button" class="cite-chip on" data-cs-mode="block" data-mode-chip="1">整段</button>
          <button type="button" class="cite-chip" data-cs-mode="inline" data-mode-chip="1">句中</button>
          <span class="cite-tools-sp"></span>
          <button type="button" class="cite-chip" id="cs-multi-btn">多选</button>
        </div>
        <div id="cs-guide" class="cite-guide dw-tip" hidden>
          <div>顶部可切换「高亮块 / 文档段落」：高亮块搜标题、正文、原卡批注和标签（支持拼音首字母）；文档段落搜文档正文里的段落。</div>
          <div>文档段落：点命中片段进入「文档内选择」，勾选要引用的段落再插入，全程不离开写作区。</div>
          <div>「整段」自动补段落空行；「句中」嵌进一句话里。点「插入」直接落光标处，接着打字即可。</div>
          <div>「多选」按勾选先后顺序一次插入，浏览器原生撤销（Ctrl+Z / 输入法撤销）一次就能整批撤回。</div>
        </div>
        <div class="cite-tagbar" id="cs-tags"></div>
        <div class="cite-dochead" id="cs-dochead" hidden></div>
        <div class="cite-list" id="cs-list"></div>
        <div class="cite-foot" id="cs-foot" hidden>
          <span id="cs-sel-info">已选 0 条</span>
          <button type="button" class="mini dw-primary" id="cs-batch-btn">插入选中</button>
        </div>
      </div>`
    el.hidden = false

    const qInp = $('cs-q')
    const panel = el.querySelector('.cite-panel')
    if (window.visualViewport) {
      citeState.vvHandler = () => {
        if (!citeState || !citeState.open) return
        const h = window.visualViewport.height || window.innerHeight
        panel.style.maxHeight = Math.max(260, Math.round(h * 0.84)) + 'px'
      }
      try { window.visualViewport.addEventListener('resize', citeState.vvHandler) } catch (e) {}
    }

    el.querySelectorAll('[data-cs-close]').forEach((b) => { b.onclick = () => closeCiteSheet() })
    el.querySelectorAll('[data-cs-kind]').forEach((b) => {
      b.onclick = () => {
        if (!citeState) return
        const nk = b.getAttribute('data-cs-kind') === 'doc' ? 'doc' : 'block'
        if (citeState.tab === nk) return
        citeState.tab = nk
        citeState.q = ''
        citeState.limit = 20
        citeState.docStep = 'search'
        citeState.docPath = ''
        citeState.docChecked = []
        qInp.value = ''
        el.querySelectorAll('[data-cs-kind]').forEach((x) => x.classList.toggle('on', x.getAttribute('data-cs-kind') === nk))
        renderCiteAll()
        try { qInp.focus() } catch (e) {}
      }
    })
    el.querySelector('#cs-help').onclick = () => {
      const g = $('cs-guide')
      if (g) g.hidden = !g.hidden
    }
    el.querySelectorAll('[data-cs-sort]').forEach((b) => {
      b.onclick = () => {
        if (!citeState) return
        citeState.sort = b.getAttribute('data-cs-sort') || 'rel'
        el.querySelectorAll('[data-cs-sort]').forEach((x) => x.classList.toggle('on', x.getAttribute('data-cs-sort') === citeState.sort))
        citeState.limit = 20
        renderCiteList()
      }
    })
    el.querySelectorAll('[data-cs-mode]').forEach((b) => {
      b.onclick = () => {
        if (!citeState) return
        citeState.mode = b.getAttribute('data-cs-mode') === 'inline' ? 'inline' : 'block'
        el.querySelectorAll('[data-cs-mode]').forEach((x) => x.classList.toggle('on', x.getAttribute('data-cs-mode') === citeState.mode))
      }
    })
    el.querySelector('#cs-multi-btn').onclick = (ev) => {
      if (!citeState) return
      citeState.multi = !citeState.multi
      citeState.checked = []
      ev.currentTarget.classList.toggle('on', citeState.multi)
      renderCiteList()
      renderCiteFoot()
    }
    el.querySelector('#cs-batch-btn').onclick = () => {
      if (!citeState) return
      if (citeState.tab === 'doc') {
        if (!citeState.docChecked.length) { toast('先点选要插入的段落'); return }
        performDocInsert()
        return
      }
      if (!citeState.checked.length) { toast('先勾选要插入的素材'); return }
      const items = citeState.checked.map((id) => S.byId.get(id)).filter(Boolean).map((b) => ({ block: b, snippet: b.content }))
      performCiteInsert(items)
    }

    qInp.addEventListener('input', () => {
      if (!citeState) return
      citeState.q = qInp.value
      citeState.limit = 20
      citeState.docLimit = 12
      renderCiteAll()
    })

    const listEl = $('cs-list')
    // 阻止 pointerdown 抢搜索框焦点，保留 click 正常触发插入
    listEl.addEventListener('pointerdown', (e) => {
      if (e.target && e.target.closest && (e.target.closest('.cite-item') || e.target.closest('button'))) e.preventDefault()
    })
    listEl.addEventListener('click', (e) => {
      if (!citeState) return
      if (citeState.tab === 'doc') { handleCiteDocClick(e); return }
      const more = e.target.closest('[data-cs-more]')
      if (more) { citeState.limit += 20; renderCiteList(); return }
      if (e.target.closest('[data-cs-tagbrowse]')) {
        citeState.q = ''
        qInp.value = ''
        citeState.limit = 20
        renderCiteTags()
        renderCiteList()
        try { qInp.focus() } catch (err) {}
        return
      }
      if (e.target.closest('[data-cs-flash]')) {
        const body = String(citeState.q || '').trim()
        if (body) store.addNote({ body, theme: store.NOTE_THEME_DEF, tags: [] })
        toast('已把这段话存成一条闪念')
        citeState.q = ''
        qInp.value = ''
        renderCiteList()
        return
      }
      const row = e.target.closest('[data-cs-id]')
      if (!row) return
      const id = row.getAttribute('data-cs-id')
      if (citeState.multi) {
        const pos = citeState.checked.indexOf(id)
        if (pos >= 0) citeState.checked.splice(pos, 1)
        else citeState.checked.push(id)
        const on = pos < 0
        row.setAttribute('data-checked', on ? '1' : '0')
        const chk = row.querySelector('.cite-chk')
        if (chk) chk.checked = on
        renderCiteFoot()
      } else {
        const b = S.byId.get(id)
        if (b) performCiteInsert([{ block: b, snippet: b.content }])
      }
    })

    const docheadEl = el.querySelector('#cs-dochead')
    if (docheadEl) docheadEl.addEventListener('click', (e) => { if (citeState && citeState.tab === 'doc') handleCiteDocClick(e) })

    renderCiteAll()
    setTimeout(() => { try { qInp.focus() } catch (e) {} }, 60)
  }

  /* ── 找素材 · 文档段落模式（2026-12-31）：搜索文档命中片段 → 进入「文档内选择」勾选段落 → 插到写作区光标处 */

  function citeDocList() {
    return Array.isArray(S.snap && S.snap.docs) ? S.snap.docs : []
  }
  function citeDocTitle(doc) {
    return String((doc && (doc.name || String(doc.path || '').split('/').pop())) || '未命名文档').replace(/\.md$/i, '')
  }
  function citeDocViewLines(doc) {
    const dv = window.HL && window.HL.docview
    if (dv && typeof dv.buildView === 'function') {
      try {
        const v = dv.buildView(doc)
        if (v && Array.isArray(v.lines)) return { lines: v.lines, abs: Array.isArray(v.abs) ? v.abs : null }
      } catch (e) { /* 退回整篇 */ }
    }
    const lines = String((doc && doc.text) || '').split('\n')
    return { lines, abs: null }
  }
  /** 文档 → 段落列表 [{ i, text, lineStart, lineEnd, head }]（标题自成一段、围栏代码整块成段，其余按空行分段） */
  function citeDocParas(doc) {
    if (!doc) return []
    const key = String(doc.path || '')
    if (citeState && citeState.docCache && citeState.docCache[key]) return citeState.docCache[key]
    const view = citeDocViewLines(doc)
    const absOf = (i) => (view.abs ? view.abs[i] : i)
    const out = []
    let buf = []
    let bStart = -1, bEnd = -1, inFence = false
    const flush = () => {
      const text = buf.join('\n').replace(/\s+$/, '').trim()
      if (text) out.push({ i: out.length, text, lineStart: bStart, lineEnd: bEnd, head: false })
      buf = []; bStart = -1; bEnd = -1
    }
    for (let i = 0; i < view.lines.length; i++) {
      const raw = String(view.lines[i] == null ? '' : view.lines[i])
      const t = raw.trim()
      if (inFence) {
        buf.push(raw)
        if (bStart < 0) bStart = absOf(i)
        bEnd = absOf(i)
        if (/^(```|~~~)/.test(t)) { flush(); inFence = false }
        continue
      }
      if (/^(```|~~~)/.test(t)) { flush(); buf.push(raw); bStart = absOf(i); bEnd = absOf(i); inFence = true; continue }
      if (!t) { flush(); continue }
      const hm = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(t)
      if (hm) {
        flush()
        out.push({ i: out.length, text: hm[1].trim(), lineStart: absOf(i), lineEnd: absOf(i), head: true })
        continue
      }
      if (bStart < 0) bStart = absOf(i)
      bEnd = absOf(i)
      buf.push(raw)
    }
    flush()
    if (citeState && citeState.docCache) citeState.docCache[key] = out
    return out
  }
  function citeQueryTokens() {
    return String((citeState && citeState.q) || '').toLowerCase().split(/\s+/).map((s) => s.trim()).filter(Boolean)
  }
  function citeHlTokens(text, tokens) {
    let out = esc(text)
    const list = (tokens || []).filter(Boolean).slice().sort((a, b) => b.length - a.length)
    if (!list.length) return out
    try {
      const re = new RegExp('(' + list.map((t) => esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi')
      out = out.replace(re, '<mark>$1</mark>')
    } catch (e) { /* 忽略高亮失败 */ }
    return out
  }
  function citeParaSnippet(text, tokens) {
    const t = String(text || '').replace(/\s+/g, ' ').trim()
    const low = t.toLowerCase()
    let pos = -1
    for (const tk of tokens || []) {
      const p = low.indexOf(tk)
      if (p >= 0 && (pos < 0 || p < pos)) pos = p
    }
    if (pos < 0) return t.length > 100 ? t.slice(0, 100) + '…' : t
    const a = Math.max(0, pos - 36), b = Math.min(t.length, pos + 84)
    return (a > 0 ? '…' : '') + t.slice(a, b) + (b < t.length ? '…' : '')
  }

  function renderCiteAll() {
    if (!citeState) return
    const blockTab = citeState.tab !== 'doc'
    const docPick = !blockTab && citeState.docStep === 'pick'
    const qInp = $('cs-q')
    if (qInp) qInp.placeholder = blockTab ? '搜正文 / 批注 / 标签 / 拼音首字母' : (docPick ? '在这篇文档里筛段落…' : '搜文档段落关键词…')
    const tools = $('cs-blocktools'); if (tools) tools.hidden = !blockTab
    const tags = $('cs-tags'); if (tags) tags.hidden = !blockTab
    const dochead = $('cs-dochead'); if (dochead) dochead.hidden = !docPick
    if (blockTab) { renderCiteTags(); renderCiteList(); renderCiteFoot(); return }
    if (docPick) renderCiteDocPick(); else renderCiteDocSearch()
    renderCiteFoot()
  }

  function renderCiteDocSearch() {
    const listEl = $('cs-list')
    if (!listEl || !citeState) return
    const docs = citeDocList()
    if (!docs.length) {
      listEl.innerHTML = `<div class="cite-empty"><div>本次快照没有文档全文，暂时无法按段落检索</div></div>`
      return
    }
    const tokens = citeQueryTokens()
    if (!tokens.length) {
      const withText = docs.filter((d) => d && typeof d.text === 'string')
      const recent = withText.slice().sort((a, b) => Number(b.mtime || 0) - Number(a.mtime || 0)).slice(0, citeState.docLimit)
      listEl.innerHTML = `<div class="cite-sec-lab">最近文档 · 搜索关键词可直接命中段落</div>` +
        recent.map((d) => `<div class="cite-item cite-doc-row" data-cs-doc="${esc(d.path || '')}">
          <div class="cite-item-main"><div class="cite-item-t">${esc(citeDocTitle(d))}</div>
            <div class="cite-item-b cite-item-sub">${citeDocParas(d).length} 段${d.mtime ? ' · 改 ' + esc(views.fmtDate(d.mtime)) : ''}</div></div>
          <span class="dw-mini-btn cite-item-act">选段落</span></div>`).join('') +
        (withText.length > recent.length ? `<button type="button" class="dw-mini-btn cite-more" data-cs-docmore="1">加载更多（已显示 ${recent.length} / ${withText.length} 篇）</button>` : '')
      return
    }
    const hits = []
    for (const d of docs) {
      if (!d || typeof d.text !== 'string') continue
      const lowAll = d.text.toLowerCase()
      if (!tokens.every((t) => lowAll.indexOf(t) >= 0)) continue
      const paras = citeDocParas(d).filter((p) => tokens.every((t) => p.text.toLowerCase().indexOf(t) >= 0))
      if (!paras.length) continue
      hits.push({ doc: d, paras })
    }
    hits.sort((a, b) => b.paras.length - a.paras.length)
    const page = hits.slice(0, citeState.docLimit)
    if (!page.length) {
      listEl.innerHTML = `<div class="cite-empty">
        <div>没有文档段落同时包含「${esc(citeState.q)}」</div>
        <div class="cite-foot-inline"><button type="button" class="dw-mini-btn" data-cs-docback="1">清空关键词</button></div>
      </div>`
      return
    }
    listEl.innerHTML = `<div class="cite-sec-lab">命中 ${hits.length} 篇文档 · 点片段进入文档内选段落</div>` + page.map((h) => {
      const shown = h.paras.slice(0, 3)
      const title = citeDocTitle(h.doc)
      return `<div class="cite-item cite-doc-hit" data-cs-doc="${esc(h.doc.path || '')}">
        <div class="cite-item-main">
          <div class="cite-item-t">${esc(title)}<span class="cite-item-cnt">${h.paras.length} 段命中</span></div>
          ${shown.map((p) => `<div class="cite-item-b cite-hit-line">${p.head ? '<span class="cite-hit-head">标题</span>' : ''}${citeHlTokens(citeParaSnippet(p.text, tokens), tokens)}</div>`).join('')}
          ${h.paras.length > shown.length ? `<div class="cite-item-sub">还有 ${h.paras.length - shown.length} 段命中，点开看全部</div>` : ''}
        </div>
        <span class="dw-mini-btn cite-item-act">选段落</span>
      </div>`
    }).join('') +
      (hits.length > page.length ? `<button type="button" class="dw-mini-btn cite-more" data-cs-docmore="1">加载更多（已显示 ${page.length} / ${hits.length} 篇）</button>` : '')
  }

  function renderCiteDocPick() {
    const listEl = $('cs-list')
    const dochead = $('cs-dochead')
    if (!listEl || !citeState) return
    const doc = citeDocList().find((d) => d && d.path === citeState.docPath) || null
    if (!doc) { listEl.innerHTML = `<div class="cite-empty"><div>找不到这篇文档的全文</div></div>`; return }
    const tokens = citeQueryTokens()
    const all = citeDocParas(doc)
    const list = tokens.length ? all.filter((p) => tokens.every((t) => p.text.toLowerCase().indexOf(t) >= 0)) : all
    if (dochead) {
      dochead.innerHTML = `<button type="button" class="dw-mini-btn" data-cs-docback="1">${ic('arrow-left')}<span>返回</span></button>
        <b class="cite-dochead-t">${esc(citeDocTitle(doc))}</b>
        <span class="cite-dochead-n">${tokens.length ? `命中 ${list.length} / ${all.length} 段` : `共 ${all.length} 段`}</span>`
    }
    const checked = new Set(citeState.docChecked)
    if (!list.length) {
      listEl.innerHTML = `<div class="cite-empty"><div>这篇文档里没有同时包含「${esc(citeState.q)}」的段落</div></div>`
      return
    }
    listEl.innerHTML = list.map((p) => {
      const on = checked.has(p.i)
      return `<div class="cite-item cite-para" data-cs-para="${p.i}" data-checked="${on ? '1' : '0'}">
        <input type="checkbox" class="cite-chk" ${on ? 'checked' : ''} tabindex="-1" aria-label="选择这一段">
        <div class="cite-item-main">
          <div class="cite-item-b${p.head ? ' cite-para-head' : ''}">${citeHlTokens(p.text, tokens)}</div>
          <div class="cite-item-sub">原文第 ${(p.lineStart || 0) + 1}${p.lineEnd > p.lineStart ? '–' + ((p.lineEnd || 0) + 1) : ''} 行</div>
        </div>
      </div>`
    }).join('')
  }

  function handleCiteDocClick(e) {
    if (!citeState) return
    if (e.target.closest('[data-cs-docback]')) {
      citeState.q = ''
      const qInp = $('cs-q'); if (qInp) qInp.value = ''
      citeState.docStep = 'search'
      citeState.docPath = ''
      citeState.docChecked = []
      citeState.docLimit = 12
      renderCiteAll()
      return
    }
    if (e.target.closest('[data-cs-docmore]')) {
      citeState.docLimit = (citeState.docLimit || 12) + 12
      if (citeState.docStep === 'pick') renderCiteDocPick(); else renderCiteDocSearch()
      return
    }
    const docRow = e.target.closest('[data-cs-doc]')
    if (docRow && citeState.docStep !== 'pick') {
      citeState.docPath = docRow.getAttribute('data-cs-doc') || ''
      citeState.docStep = 'pick'
      citeState.docChecked = []
      citeState.q = ''
      const qInp = $('cs-q'); if (qInp) qInp.value = ''
      const listEl = $('cs-list'); if (listEl) listEl.scrollTop = 0
      renderCiteAll()
      return
    }
    const row = e.target.closest('[data-cs-para]')
    if (row) {
      const idx = Number(row.getAttribute('data-cs-para'))
      if (!Number.isInteger(idx)) return
      const pos = citeState.docChecked.indexOf(idx)
      if (pos >= 0) citeState.docChecked.splice(pos, 1)
      else citeState.docChecked.push(idx)
      const on = pos < 0
      row.setAttribute('data-checked', on ? '1' : '0')
      const chk = row.querySelector('.cite-chk')
      if (chk) chk.checked = on
      renderCiteFoot()
    }
  }

  function performDocInsert() {
    if (!citeState) return
    const doc = citeDocList().find((d) => d && d.path === citeState.docPath) || null
    const paras = doc ? citeDocParas(doc) : []
    const picked = citeState.docChecked.slice().sort((a, b) => a - b).map((i) => paras[i]).filter(Boolean)
    if (!picked.length) { toast('先点选要插入的段落'); return }
    const title = doc ? citeDocTitle(doc) : ''
    const items = picked.map((p) => ({ text: p.text, docPath: doc ? doc.path : '', docTitle: title }))
    performCiteInsert(items)
  }

  function renderCiteFoot() {
    const foot = $('cs-foot')
    if (!foot || !citeState) return
    const info = $('cs-sel-info')
    const btn = $('cs-batch-btn')
    if (citeState.tab === 'doc' && citeState.docStep === 'pick') {
      foot.hidden = false
      if (info) info.textContent = `已选 ${citeState.docChecked.length} 段（按文档顺序插入）`
      if (btn) btn.textContent = citeState.docChecked.length ? `插入 ${citeState.docChecked.length} 段` : '插入选中段落'
      return
    }
    foot.hidden = !citeState.multi || citeState.tab === 'doc'
    if (info) info.textContent = `已选 ${citeState.checked.length} 条（按勾选顺序插入）`
    if (btn) btn.textContent = citeState.checked.length ? `插入 ${citeState.checked.length} 条` : '插入选中'
  }

  function renderCiteTags() {
    const bar = $('cs-tags')
    if (!bar || !citeState) return
    const freq = new Map()
    for (const b of ((S.snap && S.snap.blocks) || [])) {
      if (!b || !Array.isArray(b.tags)) continue
      for (const t of b.tags) {
        const k = String(t || '').replace(/^#/, '').trim()
        if (k) freq.set(k, (freq.get(k) || 0) + 1)
      }
    }
    const top = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0])
    if (citeState.tag && top.indexOf(citeState.tag) < 0) top.push(citeState.tag)
    // 层级标签显示末级短名（如「种子数据/闪念」显示为「#闪念」）；末级重名则保留全路径防歧义
    const leafOf = (t) => {
      const seg = String(t).split('/').map((s) => s.trim()).filter(Boolean)
      return seg.length ? seg[seg.length - 1] : String(t)
    }
    const leafCnt = {}
    top.forEach((t) => { const k = leafOf(t); leafCnt[k] = (leafCnt[k] || 0) + 1 })
    bar.innerHTML = top.length
      ? top.map((t) => {
        const leaf = leafOf(t)
        const label = (leafCnt[leaf] === 1 ? leaf : t).slice(0, 10)
        return `<button type="button" class="cite-chip${citeState.tag === t ? ' on' : ''}" data-cs-tag="${esc(t)}" title="#${esc(t)}">#${esc(label)}</button>`
      }).join('')
      : ''
    bar.querySelectorAll('[data-cs-tag]').forEach((b) => {
      b.onclick = () => {
        if (!citeState) return
        const t = b.getAttribute('data-cs-tag') || ''
        citeState.tag = citeState.tag === t ? '' : t
        citeState.limit = 20
        renderCiteTags()
        renderCiteList()
      }
    })
  }

  function citeCardHtml(b, tokens, checkedSet, multi) {
    const dt = draftToolsApi()
    const sb = (typeof splitTitleBody === 'function') ? splitTitleBody(b) : { title: b.title || '', body: b.content || '' }
    const title = (sb.title || blockLabel(b.id) || '').slice(0, 60)
    const bodyText = String(b.content || '').replace(/\s+/g, ' ').trim()
    let bodyHtml
    if (tokens && tokens.length && dt) {
      const cs = dt.contextSnippet(b.content, tokens, 26)
      bodyHtml = cs.matched ? `${esc(cs.before)}<mark>${esc(cs.hit)}</mark>${esc(cs.after)}` : esc(bodyText.slice(0, 88)) + (bodyText.length > 88 ? '…' : '')
    } else {
      bodyHtml = esc(bodyText.slice(0, 88)) + (bodyText.length > 88 ? '…' : '')
    }
    const noteStr = String(b.note || '')
    const tokensLow = (tokens || []).slice()
    let noteHtml = ''
    if (noteStr && tokensLow.length && dt) {
      const ns = dt.contextSnippet(noteStr, tokensLow, 20)
      if (ns.matched) noteHtml = `<div class="cite-note-hit">批注：${esc(ns.before)}<mark>${esc(ns.hit)}</mark>${esc(ns.after)}</div>`
    }
    const checked = checkedSet.has(String(b.id))
    return `<div class="cite-item" data-cs-id="${esc(b.id)}" data-checked="${checked ? '1' : '0'}">
      ${multi ? `<input type="checkbox" class="cite-chk" ${checked ? 'checked' : ''} tabindex="-1" aria-label="选择这张素材">` : ''}
      <div class="cite-item-main">
        ${title ? `<div class="cite-item-t">${esc(title)}</div>` : ''}
        <div class="cite-item-b">${bodyHtml}</div>
        ${noteHtml}
      </div>
      ${multi ? '' : `<button type="button" class="dw-mini-btn cite-item-act">插入</button>`}
    </div>`
  }

  function renderCiteList() {
    const listEl = $('cs-list')
    const dt = draftToolsApi()
    if (!listEl || !dt || !citeState) return
    const tokens = dt.queryTokens(citeState.q)
    const checkedSet = new Set(citeState.checked)
    const blocks = (S.snap && S.snap.blocks) || []

    // 默认空搜索态：依次「最近用过」「我收藏的高亮」；两组都空才展示最近 20 条高亮，绝不塞随机陌生卡
    if (!tokens.length && !citeState.tag && citeState.sort === 'rel') {
      const recentIds = store.loadDraftRecent().map((x) => x.id)
      const recentBlocks = recentIds.map((id) => S.byId.get(id)).filter(Boolean).slice(0, 8)
      const likedIds = Array.from(store.allLiked().keys())
      const likedBlocks = likedIds.map((id) => S.byId.get(id)).filter(Boolean).slice(0, 8)
      if (recentBlocks.length || likedBlocks.length) {
        let html = ''
        if (recentBlocks.length) html += `<div class="cite-sec-lab">最近用过</div>` + recentBlocks.map((b) => citeCardHtml(b, tokens, checkedSet, citeState.multi)).join('')
        if (likedBlocks.length) html += `<div class="cite-sec-lab">我收藏的高亮</div>` + likedBlocks.map((b) => citeCardHtml(b, tokens, checkedSet, citeState.multi)).join('')
        listEl.innerHTML = html
        return
      }
      const tsOf = (b) => Number(b.updatedAt || b.createdAt || 0)
      const latest = blocks.slice().sort((a, b) => tsOf(b) - tsOf(a)).slice(0, 20)
      listEl.innerHTML = `<div class="cite-sec-lab">最近的高亮</div>` + latest.map((b) => citeCardHtml(b, tokens, checkedSet, citeState.multi)).join('')
      return
    }

    const py = window.HL && window.HL.pinyin && window.HL.pinyin.initials ? window.HL.pinyin.initials : null
    const results = dt.searchBlocks(blocks, {
      q: citeState.q, sort: citeState.sort, tag: citeState.tag,
      likedSet: new Set(store.allLiked().keys()), recentList: store.loadDraftRecent(),
      initialsOf: py,
    })
    const page = results.slice(0, citeState.limit)
    if (!page.length) {
      listEl.innerHTML = `<div class="cite-empty">
        <div>没有找到包含「${esc(citeState.q || citeState.tag)}」的高亮卡</div>
        <div class="cite-foot-inline">
          <button type="button" class="dw-mini-btn" data-cs-tagbrowse="1">清空关键词选标签</button>
          <button type="button" class="dw-mini-btn" data-cs-flash="1">把这段话存成闪念</button>
        </div>
      </div>`
      return
    }
    listEl.innerHTML = page.map((x) => citeCardHtml(x.b, tokens, checkedSet, citeState.multi)).join('') +
      (results.length > page.length ? `<button type="button" class="dw-mini-btn cite-more" data-cs-more="1">加载更多（已显示 ${page.length} / ${results.length} 条）</button>` : '')
  }

  function performCiteInsert(items) {
    if (!citeState || !items.length) return
    const kind = citeState.kind
    const ta = kind === 'peek' ? $('dp-text') : $('dw-text')
    if (!ta) { closeCiteSheet(); toast('目标草稿已关闭，未插入'); return }
    const st = Math.max(0, Math.min(ta.value.length, citeState.start))
    const en = Math.max(st, Math.min(ta.value.length, citeState.end))
    const ok = insertSnippetsToTa(ta, items, { mode: citeState.mode, start: st, end: en })
    const caret = ta.selectionStart
    const isDoc = items[0] && !items[0].block && items[0].text != null
    closeCiteSheet()
    try { ta.focus(); ta.setSelectionRange(caret, caret) } catch (e) {}
    const unit = isDoc ? '段' : '条素材'
    toast(ok ? (items.length > 1 ? `已插入 ${items.length} ${unit}（可一次撤销）` : (isDoc ? '已插入文档段落 · 接着写吧' : '已插入光标处 · 接着写吧')) : '未找到插入内容')
  }

  function copyRaw(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done))
    } else fallbackCopy(text, done)
  }

  /* ---------------------------------------------------------- 归档箱 */

  /**
   * 归档箱（v23）：镜像只读 → 用户删不掉块，但「不想再看到」是真实需求。
   * 归档只是在本机打一个标记，块仍在快照里；这里负责把它们列出来并放回去。
   *
   * 两种条目分开列：
   *   live  = 快照里还有 → 能点进去看、能一键放回
   *   gone  = 归档之后在 Obsidian 里被删了 → 只剩摘要，给「从清单移除」收尾
   */
  function renderArchive() {
    const items = store.archiveList()
    const head = (n) => `<div class="arc-head">
      <div class="arc-t">已归档 <b>${n}</b> 张</div>
      <div class="arc-sub">块本身还在 Obsidian 里，App 只是默认不显示。归档只记在本机，不写镜像。</div>
      <div class="arc-acts">
        <button class="mini" id="arc-export">导出清单</button>
        <button class="mini" id="arc-import">导入…</button>
        <input type="file" id="arc-file" accept=".json,application/json" hidden>
      </div>
    </div>`

    if (!items.length) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('package')}</div><div class="t1">归档箱是空的</div>
        <div class="t2">在任意卡片的「⋯ 更多」里选<b>归档</b>，它会从列表里收进这里。<br>想放回时，在归档箱里点「放回」。</div></div>`
      const ex = $('arc-export')
      if (ex) ex.onclick = exportArchive
      return
    }

    const live = []
    const gone = []
    for (const it of items) {
      const b = S.byId.get(it.id)
      if (b) live.push({ it, b }); else gone.push(it)
    }

    const liveHtml = live.map(({ it, b }) => {
      const title = String(b.title || b.content || '').replace(/\s+/g, ' ').trim().slice(0, 60) || '（无标题）'
      const file = b.fileName || String(b.filePath || '').split('/').pop() || ''
      return `<div class="arc-item" data-ab="${esc(b.id)}">
        <div class="ai-main"><div class="ai-t">${esc(title)}</div>
          <div class="ai-s">${esc(file)} · 归档于 ${esc(views.relativeTime(it.ts))}</div></div>
        <button class="ai-restore" data-restore="${esc(b.id)}">放回</button>
      </div>`
    }).join('')

    const goneHtml = gone.length ? `<div class="arc-gone-h">已不在本次快照里 · ${gone.length} 项</div>` +
      gone.map((it) => `<div class="arc-item gone">
        <div class="ai-main"><div class="ai-t">${esc(it.t || '（无摘要）')}</div>
          <div class="ai-s">${esc(it.f || '未知文件')} · 归档于 ${esc(views.relativeTime(it.ts))}</div></div>
        <button class="ai-restore ghost" data-drop="${esc(it.id)}">移除</button>
      </div>`).join('') : ''

    main().innerHTML = head(items.length) + liveHtml + goneHtml
    main().querySelectorAll('[data-restore]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation()
        const id = btn.getAttribute('data-restore')
        store.unarchive(id)
        notify('已放回列表', { level: 'ok' })
        render()
      }
    })
    main().querySelectorAll('[data-drop]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation()
        store.unarchive(btn.getAttribute('data-drop'))
        render()
      }
    })
    main().querySelectorAll('.arc-item[data-ab]').forEach((row) => {
      row.onclick = () => go('#/block/' + encodeURIComponent(row.getAttribute('data-ab')))
    })
    $('arc-export').onclick = exportArchive
    $('arc-import').onclick = () => $('arc-file').click()
    $('arc-file').onchange = (e) => {
      const f = e.target.files && e.target.files[0]
      if (!f) return
      const fr = new FileReader()
      fr.onload = () => importArchive(String(fr.result || ''))
      fr.onerror = () => notify('读取文件失败', { level: 'err' })
      fr.readAsText(f)
      e.target.value = ''
    }
    syncBell()
  }

  function exportArchive() {
    try {
      const text = store.exportArchive(S.snap)
      const n = JSON.parse(text).count
      if (!n) { notify('归档箱是空的，没有可导出的清单'); return }
      downloadText('我的归档.json', text)
      notify(`已导出 ${n} 项归档清单`, { level: 'ok' })
    } catch (e) {
      notify('导出失败：' + ((e && e.message) || e), { level: 'err' })
    }
  }

  function importArchive(text) {
    try {
      const r = store.importArchive(text)
      render()
      notify(`归档清单已导入：新增 ${r.added} · 覆盖 ${r.updated}${r.skipped ? ` · 跳过 ${r.skipped}` : ''}`, { level: 'ok' })
    } catch (e) {
      notify('导入失败：' + ((e && e.message) || e), { level: 'err' })
    }
  }

  function renderUpdates() {
    const list = store.loadUpdates()
    if (!list.length) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('plus')}</div><div class="t1">还没有更新记录</div>
        <div class="t2">每次重新读镜像，App 会和上一份对比，<br>把「新增 / 修改 / 删除」记在这里。</div></div>`
      return
    }
    const t = store.updateTotals()
    const sum = `<div class="upd-sum">
      <div class="us-cell"><b>${t.count}</b><small>次读取</small></div>
      <div class="us-cell add"><b>+${t.add}</b><small>累计新增</small></div>
      <div class="us-cell mod"><b>~${t.mod}</b><small>累计修改</small></div>
      <div class="us-cell del"><b>-${t.del}</b><small>累计删除</small></div>
    </div>`
    main().innerHTML = sum + list.map((e, i) => updateEntryHtml(e, i)).join('')
    main().querySelectorAll('[data-ub]').forEach((r) => {
      r.onclick = () => go('#/block/' + encodeURIComponent(r.getAttribute('data-ub')))
    })
  }

  function updateEntryHtml(e, i) {
    const when = genStamp(e.gen)
    const rel = e.at ? views.relativeTime(e.at) : ''
    const sub = e.first
      ? `首次载入 · ${e.blocks} 块`
      : `App ${rel}读到 · ${e.prevBlocks} → ${e.blocks} 块`
    // 首次载入没有可比对象：那 N 块是「基线」，不是「新增」
    const delta = e.first
      ? `<span class="ud none">基线 ${e.blocks} 块</span>`
      : ([
        e.addN ? `<span class="ud add">+${e.addN} 新增</span>` : '',
        e.modN ? `<span class="ud mod">~${e.modN} 修改</span>` : '',
        e.delN ? `<span class="ud del">-${e.delN} 删除</span>` : '',
      ].filter(Boolean).join('') || '<span class="ud none">块内容无变化</span>')

    const rows = []
    const pushRows = (arr, cls, sign) => {
      for (const x of (arr || [])) {
        // 删除的块已经不在当前快照里，点了也打不开 → 不给点击态
        const alive = cls !== 'del' && !!(S.snap && S.snap.blocks.some((b) => b.id === x.id))
        rows.push(`<div class="upd-row ${cls}${alive ? ' link' : ''}"${alive ? ` data-ub="${esc(x.id)}"` : ''}>
          <span class="ur-s">${sign}</span><span class="ur-t">${esc(x.t)}</span><span class="ur-f">${esc(x.f)}</span></div>`)
      }
    }
    pushRows(e.add, 'add', '+')
    pushRows(e.mod, 'mod', '~')
    pushRows(e.del, 'del', '-')
    const shown = rows.length
    const more = (e.addN + e.modN + e.delN) - shown

    const files = (e.files || []).length
      ? `<div class="upd-files">${ic('doc')} ${e.files.map((f) => esc(f)).join('、')}${e.fileN > e.files.length ? ` 等 ${e.fileN} 个文件` : ''}</div>`
      : ''
    const sha = e.sha ? `<div class="upd-sha">指纹 ${esc(e.sha)}${e.prevSha && e.prevSha !== e.sha ? ` ← ${esc(e.prevSha)}` : ''}</div>` : ''

    return `<div class="upd-card" data-ue="${i}">
      <div class="upd-head">
        <div class="uh-l"><b>${esc(when)}</b><small>${esc(sub)}</small></div>
        <div class="uh-r">${delta}</div>
      </div>
      ${files}${sha}
      ${rows.length ? `<div class="upd-list">${rows.join('')}${more > 0 ? `<div class="upd-row more">还有 ${more} 项没列出来</div>` : ''}</div>` : ''}
    </div>`
  }

  /* ------------------------------------------------- 命令面板（v24） */

  /**
   * 为什么需要它：主 tab 已经 6 个 + ⋯ + 铃铛 + 收起，再塞功能就要挤爆；
   * 而"我想切个主题""跳到日历""导出我的数据"这种需求，用面板一次敲完最快。
   * 桌面 Ctrl/⌘+K、移动端长按状态条、侧栏底部也有入口。
   */
  // v3.0：文件流合并为单页，命令面板里直接给出「按文档 / 按增量」两种直达方式
  const VIEW_CMDS = () => [
    { key: 'data', label: '数据', icon: 'stats' },
    { key: 'library', label: '喜欢与大纲', icon: 'book' },
    { key: 'timeline', label: '时间流', icon: 'timeline' },
    { key: 'flip', label: '翻阅', icon: 'flip' },
    { key: 'like', label: '喜欢', icon: 'like' },
    { key: 'calendar', label: '日历', icon: 'calendar' },
    { key: 'stats', label: '统计', icon: 'stats' },
    { key: 'grow', label: '养成', icon: 'grow' },
    { key: 'files', label: '文件流', icon: 'files' },
    { key: 'files-doc', label: '文件流 · 按文档', icon: 'files', hash: '#/files?mode=doc' },
    { key: 'files-incr', label: '文件流 · 按增量', icon: 'incr', hash: '#/files?mode=incr' },
    { key: 'docs', label: '文档库', icon: 'docs' },
    { key: 'search', label: '搜索', icon: 'search' },
    { key: 'reply', label: '回复比对', icon: 'reply' },
    { key: 'note', label: '闪念', icon: 'note' },
    { key: 'archive', label: '归档箱', icon: 'archive' },
    { key: 'updates', label: '镜像更新', icon: 'updates' },
    { key: 'plugin-usage', label: '插件使用', icon: 'clock' },
    { key: 'rhythm', label: '屏幕节律', icon: 'moon' },
    { key: 'settings', label: '设置', icon: 'settings' },
  ]

  function cmdsAll() {
    const s = store.loadSettings()
    const out = []
    for (const v of VIEW_CMDS()) {
      out.push({ id: 'view-' + v.key, label: '去 ' + v.label, hint: '视图', icon: v.icon, run: () => go(v.hash || ('#/' + v.key)) })
    }
    // v30：命令面板的主题项跟随「可见 + 排序」，跟设置页的选择器保持一致
    for (const t of visibleThemes(store.loadSettings())) {
      if (t.key === s.theme) continue
      out.push({ id: 'theme-' + t.key, label: '主题 · ' + t.name, hint: t.desc, icon: 'palette', run: () => { store.saveSettings({ theme: t.key }); applySettings(); render(); notify('主题换成「' + t.name + '」', { log: false }) } })
    }
    for (const f of FONTS) {
      if (f.key === s.font) continue
      out.push({ id: 'font-' + f.key, label: '字体 · ' + f.name, hint: f.desc, icon: '文', run: () => { store.saveSettings({ font: f.key }); applySettings(); render(); notify('字体换成「' + f.name + '」', { log: false }) } })
    }
    out.push({
      id: 'act-cstyle', label: '切换卡片样式', hint: '当前：' + cstyleName(CARD_STYLE), icon: 'list',
      run: () => { const next = nextCstyle(CARD_STYLE); store.saveSettings({ cardStyle: next }); applySettings(); render() },
    })
    for (const c of store.CARD_STYLES) {
      if (c.key === CARD_STYLE) continue
      out.push({
        id: 'cstyle-' + c.key, label: '卡片 · ' + c.name, hint: c.desc, icon: 'list',
        run: () => { store.saveSettings({ cardStyle: c.key }); applySettings(); render(); notify('卡片换成「' + c.name + '」', { log: false }) },
      })
    }
    out.push({ id: 'act-export', label: '导出我的数据包', hint: '全部本机状态打包成 .hlbpack.json（不含快照正文）', icon: '⬇', run: () => exportPrivateData() })
    // 闪念是「写」的入口，必须能从命令面板直接到，不然它藏在 ⋯ 里没人找得到
    out.push({ id: 'act-note', label: '写一条闪念', hint: '本机可写层 · 能导出成高亮块', icon: 'note', run: () => openNoteEditor(null) })
    if (store.loadNotes().length) {
      out.push({ id: 'act-note-export', label: '导出闪念为高亮块', hint: `${store.loadNotes().length} 条 · 粘回 Obsidian 就是真卡片`, icon: '⇪', run: () => exportNotes(true) })
    }
    out.push({ id: 'act-refresh', label: '刷新数据', hint: '重新读一次快照', icon: '↻', run: () => { const b = $('btn-refresh'); if (b) b.click() } })
    out.push({ id: 'act-clear', label: '清除筛选', hint: '主题 / 标签 / 日期一起清', icon: 'close', run: () => { S.tagsSel.clear(); S.tagFilter = ''; S.dateRange = null; S.themeFilter = ''; rebuildOrder(); render() } })
    out.push({ id: 'act-fold', label: (store.loadSettings().topCollapsed ? '展开' : '收起') + '顶栏', hint: '把状态条那几行折起来', icon: '⌃', run: () => { const b = $('btn-fold'); if (b) b.click() } })
    return out
  }

  let cmdkItems = []
  let cmdkIdx = 0

  function blockCmds(q) {
    if (!q || !S.snap) return []
    const parsed = query.parse(q)
    const res = parsed.advanced ? searchAdvanced(parsed) : views.search(S.snap, q, 'block')
    return (res.blocks || []).slice(0, 8).map((b) => ({
      id: 'block-' + b.id,
      label: blockLabel(b.id),
      hint: (b.theme ? b.theme + ' · ' : '') + (b.fileName || ''),
      icon: '¶',
      run: () => go('#/block/' + encodeURIComponent(b.id)),
    }))
  }

  function renderCmdk(q) {
    const list = $('cmdk-list')
    if (!list) return
    const key = String(q || '').trim().toLowerCase()
    const all = cmdsAll()
    const hits = key ? all.filter((c) => (c.label + ' ' + (c.hint || '')).toLowerCase().indexOf(key) >= 0) : all
    // 上限给到 40：14 个视图 + 4 主题 + 5 字体 + 5 个动作就已经 28 条，
    // 之前卡 24 会把「导出我的数据 / 刷新 / 清除筛选 / 收顶栏」全截掉。
    cmdkItems = blockCmds(String(q || '').trim()).concat(hits.slice(0, 40))
    if (!cmdkItems.length) {
      list.innerHTML = `<div class="cmdk-empty">没找到「${esc(q)}」<br><span>试试块里的字、视图名（日历 / 统计）、或「主题」</span></div>`
      list.classList.remove('can-scroll')
      return
    }
    if (cmdkIdx >= cmdkItems.length) cmdkIdx = 0
    list.innerHTML = cmdkItems.map((c, i) => `<button class="cmdk-row${i === cmdkIdx ? ' on' : ''}" data-cmd="${i}" role="option">
        <span class="cmdk-i">${ic(c.icon || 'dot')}</span>
        <span class="cmdk-l">${esc(c.label)}</span>
        <span class="cmdk-h">${esc(c.hint || '')}</span>
      </button>`).join('')
    list.querySelectorAll('[data-cmd]').forEach((b) => {
      b.onclick = () => { runCmd(Number(b.getAttribute('data-cmd'))) }
    })
    const on = list.querySelector('.cmdk-row.on')
    if (on && on.scrollIntoView) { try { on.scrollIntoView({ block: 'nearest' }) } catch { } }
    // 溢出才给底部渐隐：列表短的时候不该淡掉最后一行（见 .cmdk-list.can-scroll）
    const syncScrollFade = () => list.classList.toggle('can-scroll', list.scrollHeight > list.clientHeight + 2)
    syncScrollFade()
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncScrollFade)
  }

  function runCmd(i) {
    const c = cmdkItems[i]
    if (!c) return
    // 先关面板再执行：命令可能会 render()，留着面板会闪
    closeCmdk()
    setTimeout(() => { try { c.run() } catch (e) { notify('这条命令出错了：' + ((e && e.message) || e), { level: 'err' }) } }, 0)
  }

  function openCmdk(prefill) {
    const box = $('cmdk')
    if (!box) return
    box.hidden = false
    document.body.classList.add('cmdk-open')
    cmdkIdx = 0
    const inp = $('cmdk-q')
    // 窄屏放不下「↑↓ 选择 · 回车执行」这一截，截断后剩个「回车执」很难看：
    // 提示语按宽度给两版，键盘提示只在有键盘的宽屏出现（手机本来也没方向键）
    inp.placeholder = innerWidth <= 560
      ? '搜块 / 跳视图 / 切主题…'
      : '搜块 / 跳视图 / 切主题…  ↑↓ 选择 · 回车执行'
    inp.value = prefill || ''
    renderCmdk(inp.value)
    setTimeout(() => inp.focus(), 20)
  }

  function closeCmdk() {
    const box = $('cmdk')
    if (!box || box.hidden) return
    box.hidden = true
    document.body.classList.remove('cmdk-open')
    const inp = $('cmdk-q')
    if (inp) inp.value = ''
  }

  function bindCmdk() {
    const box = $('cmdk')
    if (!box) return
    box.querySelectorAll('[data-cmdclose]').forEach((el) => { el.onclick = closeCmdk })
    const inp = $('cmdk-q')
    const x = $('cmdk-close')
    if (x) x.onclick = closeCmdk
    inp.addEventListener('input', () => { cmdkIdx = 0; renderCmdk(inp.value) })
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); cmdkIdx = Math.min(cmdkItems.length - 1, cmdkIdx + 1); renderCmdk(inp.value) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cmdkIdx = Math.max(0, cmdkIdx - 1); renderCmdk(inp.value) }
      else if (e.key === 'Enter') { e.preventDefault(); runCmd(cmdkIdx) }
      else if (e.key === 'Escape') { e.preventDefault(); closeCmdk() }
    })
  }

  /**
   * 状态条：短按 = 镜像状态（数据从哪来 / 新不新 / 怎么刷新），长按 = 命令面板。
   *
   * v38：以前只有长按，手机上几乎没人发现；而「数据是不是最新的、这份是从哪读的」
   * 恰好是最高频的疑问，所以把短按给它。
   * 用 pointerdown + 550ms 判定，且移动超过 8px 视为滚动、取消。
   */
  function bindCmdkLongPress() {
    const box = $('sb-info')
    if (!box) return
    let timer = null, sx = 0, sy = 0, moved = false, downAt = 0, fired = false
    box.addEventListener('pointerdown', (e) => {
      sx = e.clientX; sy = e.clientY; moved = false; fired = false; downAt = Date.now()
      clearTimeout(timer)
      timer = setTimeout(() => { timer = null; fired = true; openCmdk() }, 550)
    })
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null } }
    box.addEventListener('pointerup', cancel)
    box.addEventListener('pointercancel', cancel)
    box.addEventListener('pointermove', (e) => {
      if (timer && (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8)) { moved = true; cancel() }
    })
    box.addEventListener('click', () => {
      if (fired || moved) return
      // 长按已经开过命令面板，这次 click 不再叠一个抽屉
      if (downAt && Date.now() - downAt > 500) return
      openMirrorDrawer()
    })
    box.title = '点一下：镜像状态与同步说明 · 长按：命令面板'
  }

  /* ------------------------------------------------ 今日工作台 · v1.0 */

  /**
   * 一屏回答「我今天 / 这个月写得怎么样、有什么没做完」。
   * 与日历同一口径：按 filteredBlocks() 逐日现算，尊重当前标签筛选，
   * 不落盘、不写回镜像；所有 DOM 都是静态字符串，不挂任何浮层。
   */
  function homeData() {
    const byDay = new Map()
    for (const b of filteredBlocks()) {
      const k = views.dayKey(views.blockCreatedAt(b))
      if (!byDay.has(k)) byDay.set(k, [])
      byDay.get(k).push(b)
    }
    const now = Date.now()
    const todayKey = views.dayKey(now)
    const stats = calMonthStats(byDay, ymOf(now))
    let lastKey = '', lastList = []
    for (const [k, list] of byDay) {
      if (k <= todayKey && k > lastKey) { lastKey = k; lastList = list }
    }
    const dayMs = (k) => new Date(k + 'T00:00:00').getTime()
    const daysSince = lastKey ? Math.max(0, Math.round((dayMs(todayKey) - dayMs(lastKey)) / 86400000)) : null
    return { now, todayKey, stats, todayList: byDay.get(todayKey) || [], lastKey, lastList, daysSince }
  }

  /* ------------------------------------------------------------ 数据页（v2.0） */

  /**
   * 不开 Obsidian 时的第一屏：只读当前快照，按时间范围现算总览、节奏与分布。
   * 口径与日历 / 统计共用 filteredBlocks + views.buildStats，不另建一套统计；
   * 所有数字只读，不落盘、不写回镜像目录。
   */
  /** 数据页读到的 library 概况；旧版快照没有 library 时返回空壳，不崩、不假装有数据 */
  function dataLibrary() {
    const raw = S.snap && S.snap.library && typeof S.snap.library === 'object' ? S.snap.library : null
    const docs = raw && Array.isArray(raw.docs) ? raw.docs.filter((d) => d && d.path) : []
    const files = S.snap && Array.isArray(S.snap.files) ? S.snap.files : []
    const has = !!(raw && (Number.isFinite(Number(raw.totalDocs)) || docs.length))
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
    const totalDocs = has ? num(raw.totalDocs) : files.length
    const withHighlights = has ? num(raw.withHighlights) : files.length
    const withoutHighlights = has ? num(raw.withoutHighlights) : Math.max(0, totalDocs - withHighlights)
    const readTotal = has ? num(raw.readTotal) : 0
    const readWithHighlights = has ? num(raw.readWithHighlights) : 0
    const readNoHighlights = has ? num(raw.readNoHighlights) : 0
    const reading = has ? num(raw.reading) : 0
    const unreadWithHighlights = has ? num(raw.unreadWithHighlights) : 0
    const unreadNoHighlights = has ? num(raw.unreadNoHighlights) : 0
    const favoriteDocs = raw && Array.isArray(raw.favoriteDocs) ? raw.favoriteDocs.filter((d) => d && d.path) : []
    const outlineBookmarks = raw && Array.isArray(raw.outlineBookmarks)
      ? raw.outlineBookmarks.filter((b) => b && (b.id || b.title))
      : []
    // v2.6：反向创作中心只读摘要（插件随镜像导出；旧快照没有则 reverseCreation=null）
    const rcRaw = raw && raw.reverseCreation && raw.reverseCreation.available !== false
      && typeof raw.reverseCreation === 'object' ? raw.reverseCreation : null
    const rcNum = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)
    const rcMsOf = (v) => {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
      if (typeof v === 'string' && v.trim()) { const t = Date.parse(v); return Number.isFinite(t) && t > 0 ? t : 0 }
      return 0
    }
    const reverseCreation = rcRaw ? {
      available: true,
      clips: rcNum(rcRaw.clips),
      artifacts: rcNum(rcRaw.artifacts),
      drafts: rcNum(rcRaw.drafts),
      templates: rcNum(rcRaw.templates),
      totalUses: rcNum(rcRaw.totalUses),
      templateUses: rcNum(rcRaw.templateUses),
      updatedAt: rcMsOf(rcRaw.updatedAt),
      daily: (Array.isArray(rcRaw.daily) ? rcRaw.daily : [])
        .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '')))
        .map((d) => ({ date: String(d.date), clips: rcNum(d.clips), artifacts: rcNum(d.artifacts), used: rcNum(d.used) })),
      items: (Array.isArray(rcRaw.items) ? rcRaw.items : [])
        .filter((it) => it && (it.text || it.title))
        .map((it) => ({
          id: String(it.id || ''),
          kind: it.kind === 'artifact' ? 'artifact' : 'clip',
          title: it.title ? String(it.title) : '',
          text: String(it.text || ''),
          tags: Array.isArray(it.tags) ? it.tags.map((t) => String(t)).filter(Boolean).slice(0, 6) : [],
          source: it.source ? String(it.source) : '',
          url: it.url ? String(it.url) : '',
          useCount: rcNum(it.useCount),
          templateUseCount: rcNum(it.templateUseCount),
          isDraft: it.isDraft === true,
          isTemplate: it.isTemplate === true,
          createdAt: rcMsOf(it.createdAt),
          lastUsedAt: rcMsOf(it.lastUsedAt),
          renderPath: it.renderPath ? String(it.renderPath) : '',
        })),
    } : null
    // v1.3：全库仓库概况（总字数由插件字数扫描缓存随镜像发布）与插件使用概况摘要
    const vsRaw = raw && raw.vaultStats && typeof raw.vaultStats === 'object' ? raw.vaultStats : null
    const vaultStats = vsRaw ? {
      totalWords: Math.max(0, Number(vsRaw.totalWords) || 0),
      wordDocs: Math.max(0, Number(vsRaw.wordDocs) || 0),
    } : null
    const puRaw = raw && raw.pluginUsage && typeof raw.pluginUsage === 'object' ? raw.pluginUsage : null
    const pluginUsage = puRaw ? {
      todaySec: Math.max(0, Number(puRaw.todaySec) || 0),
      totalSec: Math.max(0, Number(puRaw.totalSec) || 0),
      windowDays: Math.max(0, Number(puRaw.windowDays) || 0),
      activeDays: Math.max(0, Number(puRaw.activeDays) || 0),
      topViews: Array.isArray(puRaw.topViews) ? puRaw.topViews.length : 0,
    } : null
    return {
      has, raw, docs, files,
      totalDocs, withHighlights, withoutHighlights,
      readTotal, readWithHighlights, readNoHighlights, reading,
      unreadWithHighlights, unreadNoHighlights,
      favoriteDocs, outlineBookmarks,
      outlineBackup: raw && raw.outlineBackup ? raw.outlineBackup : null,
      reverseCreation,
      vaultStats, pluginUsage,
      truncated: !!(raw && raw.truncated),
    }
  }

  let vaultOverviewCache = null
  /**
   * v1.3 仓库概况（全库 + 本月变动）：供数据页顶部「仓库概况」卡。
   * 只读当前快照：文档数/总字数来自 library（总字数由插件字数扫描缓存随镜像发布），
   * 本月变动 = 本月新建/改动文档 + 本月新增高亮块 + 有变动的天数。
   * 结果按「快照对象 + 当月 + 库规模」缓存，切换统计范围重渲染时不再重扫全库。
   */
  function vaultOverview(libData, today0) {
    const snap = S.snap || {}
    const todayKey = views.dayKey(today0.getTime())
    const monthKey = todayKey.slice(0, 7)
    const y = today0.getFullYear(), m = today0.getMonth()
    const daysInMonth = new Date(y, m + 1, 0).getDate()
    const prevKey = (() => { const d = new Date(y, m - 1, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })()
    const docs = libData.docs.length ? libData.docs : libData.files
    const blocks = Array.isArray(snap.blocks) ? snap.blocks : []
    const vs = libData.vaultStats
    const key = `${todayKey}|${docs.length}|${blocks.length}|${libData.totalDocs}|${libData.withHighlights}|${vs ? vs.totalWords + '/' + vs.wordDocs : '-'}`
    if (vaultOverviewCache && vaultOverviewCache.snap === snap && vaultOverviewCache.key === key) return vaultOverviewCache.val

    const daily = Array.from({ length: daysInMonth }, (_, i) => ({ d: i + 1, docs: 0, blocks: 0 }))
    const daySet = new Set()
    let newDocs = 0, modDocs = 0, newBlocks = 0, prevModDocs = 0, prevNewDocs = 0, prevNewBlocks = 0
    for (const d of docs) {
      if (!d) continue
      const mt = Number(d.mtime) || 0, ct = Number(d.ctime) || 0
      const mk = mt ? views.dayKey(mt).slice(0, 7) : ''
      const ck = ct ? views.dayKey(ct).slice(0, 7) : ''
      if (ck === monthKey) newDocs++
      else if (ck === prevKey) prevNewDocs++
      if (mk === monthKey) {
        modDocs++
        const k = views.dayKey(mt), day = Number(k.slice(8, 10))
        if (day >= 1 && day <= daysInMonth) { daily[day - 1].docs++; daySet.add(k) }
      } else if (mk === prevKey) prevModDocs++
    }
    for (const b of blocks) {
      if (!b) continue
      const t = Number(views.blockCreatedAt(b)) || 0
      if (!t) continue
      const k = views.dayKey(t), mk = k.slice(0, 7)
      if (mk === monthKey) {
        newBlocks++
        const day = Number(k.slice(8, 10))
        if (day >= 1 && day <= daysInMonth) { daily[day - 1].blocks++; daySet.add(k) }
      } else if (mk === prevKey) prevNewBlocks++
    }
    const maxTotal = Math.max(1, ...daily.map((x) => x.docs + x.blocks))
    const val = {
      monthKey, monthLabel: `${m + 1} 月`, daysInMonth, todayDate: today0.getDate(),
      daily, maxTotal, newDocs, modDocs, newBlocks, activeDays: daySet.size,
      prevModDocs, prevNewDocs, prevNewBlocks, hasMonthData: newDocs + modDocs + newBlocks > 0,
      docTotal: libData.has ? libData.totalDocs : docs.length,
      withHl: libData.has ? libData.withHighlights : libData.files.length,
      blockTotal: blocks.length || Number(snap.blockCount) || 0,
      vaultStats: vs,
      pluginUsage: libData.pluginUsage,
    }
    vaultOverviewCache = { snap, key, val }
    return val
  }

  /** v2.6：反向创作中心深链（插件注册 obsidian://workbench 协议） */
  function reverseCenterUrl() {
    const vault = (S.snap && S.snap.vaultName) || ''
    const jumpApi = (typeof HL !== 'undefined' && HL && HL.jump) || jump
    if (jumpApi && typeof jumpApi.viewUrl === 'function') return jumpApi.viewUrl(vault, 'open-reverse-creation')
    return `obsidian://workbench?action=open-reverse-creation${vault ? `&vault=${encodeURIComponent(vault)}` : ''}`
  }
  function openReverseCenter() {
    if (S.demo) { toast('演示样例不连接 Obsidian；换成自己的镜像后可直达反向创作中心', { level: 'warn' }); return }
    const jumpApi = (typeof HL !== 'undefined' && HL && HL.jump) || jump
    if (jumpApi && typeof jumpApi.open === 'function') jumpApi.open(reverseCenterUrl(), (msg) => toast(msg))
    else { try { location.href = reverseCenterUrl() } catch { } }
  }

  function openDocOrObsidian(path) {
    const target = String(path || '')
    if (!target) return
    const hasDoc = Array.isArray(S.snap.docs) && S.snap.docs.some((d) => d && d.path === target)
    if (hasDoc) {
      go('#/doc/' + encodeURIComponent(target))
      window.scrollTo(0, 0)
      return
    }
    if (S.demo) {
      toast('演示样例不连接 Obsidian；换成自己的镜像后可跳转', { level: 'warn' })
      return
    }
    const vault = (S.snap && S.snap.vaultName) || ''
    if (!vault) {
      toast('快照里没有库名，无法拼出 Obsidian 跳转链接', { level: 'warn' })
      return
    }
    jump.open(jump.openUrl(vault, target), (msg) => toast(msg))
  }

  function hasOfflineDoc(path) {
    const target = String(path || '')
    const d = (Array.isArray(S.snap.docs) ? S.snap.docs : []).find((x) => x && x.path === target)
    return !!(d && (d.text || (Array.isArray(d.segments) && d.segments.length)))
  }
  // 点大纲收藏：有离线全文时直接在 App 内打开并跳到该标题行（标题+层级+祖先链+同名序号消歧）；
  // 无离线全文时保持原有 Obsidian 深链/演示提示逻辑。
  function openOutlineBookmark(b) {
    if (!b || !b.filePath) return
    if (hasOfflineDoc(b.filePath)) {
      const d = S.snap.docs.find((x) => x && x.path === b.filePath)
      const hit = window.HL.libraryHub.findOutlineTargetLine(d, b, docview)
      go('#/doc/' + encodeURIComponent(b.filePath) + (hit && hit.absLine != null ? '?habs=' + hit.absLine : ''))
      window.scrollTo(0, 0)
      return
    }
    openDocOrObsidian(b.filePath)
  }

  function downloadPrefsBackup() {
    const lib = (S.snap && S.snap.library) || {}
    const local = loadLibLocal()
    const rawFav = Array.isArray(lib.favoriteDocs) ? lib.favoriteDocs : []
    const rawOl = Array.isArray(lib.outlineBookmarks) ? lib.outlineBookmarks : []
    // 把本机阅读状态合并进导出条目的 readState 字段（Obsidian「从 JSON 备份回导」直接读这个字段；
    // 此前只放在 localMarks 里，回导后阅读状态会丢。localMarks 继续保留供 App 自身还原）。
    const payload = {
      kind: 'hlb-prefs-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      vaultName: (S.snap && S.snap.vaultName) || '',
      favoriteDocs: rawFav.map((d) => (local.favRead[d.path] ? Object.assign({}, d, { readState: local.favRead[d.path] }) : d)),
      outlineBookmarks: rawOl.map((b) => { const k = String(b.id || b.filePath || ''); return local.olRead[k] ? Object.assign({}, b, { readState: local.olRead[k] }) : b }),
      localMarks: local,
    }
    const stamp = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const name = `工作台-文档与大纲备份-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}.json`
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => { try { URL.revokeObjectURL(url) } catch (e) { /* ignore */ } }, 1000)
      toast(`已导出备份：${name}`)
    } catch (e) {
      toast('导出备份失败，请检查浏览器是否允许下载', { level: 'warn' })
    }
  }

  const LIB_LOCAL_KEY = 'hlb:libLocalV1'
  function loadLibLocal() {
    const empty = { favRead: {}, olRead: {}, pins: [], nameLines: 2 }
    try {
      const raw = localStorage.getItem(LIB_LOCAL_KEY)
      if (!raw) return empty
      const o = JSON.parse(raw) || {}
      return {
        favRead: o.favRead && typeof o.favRead === 'object' ? o.favRead : {},
        olRead: o.olRead && typeof o.olRead === 'object' ? o.olRead : {},
        pins: Array.isArray(o.pins) ? o.pins.map(String) : [],
        nameLines: Number(o.nameLines) === 3 ? 3 : 2,
      }
    } catch (e) { return empty }
  }
  function saveLibLocal(data) {
    try { localStorage.setItem(LIB_LOCAL_KEY, JSON.stringify(data)) } catch (e) { /* ignore quota */ }
  }
  function rerenderKeepScroll() {
    const y = window.scrollY || (document.documentElement && document.documentElement.scrollTop) || 0
    render()
    try { window.scrollTo(0, y) } catch (e) { /* ignore */ }
  }

  /**
   * 文档与大纲（原「喜欢与大纲」更名扩充，工作台 1.0）：
   * 顶部新增文档变动数据卡 + 本周/上周新增文档双折线 + 最近文档变动流；
   * 下方喜欢文档与大纲收藏保留原搜索/未读/导出备份闭环，并增加本机阅读状态标记、来源与状态筛选、
   * 排序与置顶、大纲分组筛选、列表/按文档分组双视图。本机标记只写本机 localStorage，不改快照镜像。
   */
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

  /** 「我的」个人中心页（工作台 1.0 底部第 6 项，#/me） */
  function renderMePage() {
    const LH = window.HL.libraryHub
    const lib = (S.snap && S.snap.library) || {}
    const local = loadLibLocal()
    const localMarks = Object.keys(local.favRead).length + Object.keys(local.olRead).length + local.pins.length
    let genAtText = '—'
    if (S.snap && S.snap.generatedAt) {
      try { genAtText = new Date(S.snap.generatedAt).toLocaleString('zh-CN', { hour12: false }) } catch (e) { genAtText = String(S.snap.generatedAt) }
    }
    const themeKey = document.documentElement.getAttribute('data-theme') || store.loadSettings().theme || 'page'
    main().innerHTML = `<div class="dt lib-page">${LH.mePageHtml({
      vault: (S.snap && S.snap.vaultName) || '',
      demo: !!S.demo,
      hasSnap: !!S.snap,
      ver: SW_VER,
      theme: themeKey,
      themes: THEMES,
      docCount: S.snap ? (S.snap.docs ? S.snap.docs.length : (S.snap.files || []).length) : 0,
      blockCount: S.snap ? ((S.snap.blocks || []).length) : 0,
      favCount: Array.isArray(lib.favoriteDocs) ? lib.favoriteDocs.length : 0,
      olCount: Array.isArray(lib.outlineBookmarks) ? lib.outlineBookmarks.length : 0,
      localMarks,
      genAtText,
    }, { esc, ic })}</div>`
    paintIconSlots(main())

    main().querySelectorAll('[data-me-go]').forEach((b) => {
      b.onclick = () => { const k = b.getAttribute('data-me-go'); if (k) go('#/' + k) }
    })
    main().querySelectorAll('[data-me-theme]').forEach((b) => {
      b.onclick = () => {
        const key = b.getAttribute('data-me-theme')
        store.saveSettings({ theme: key })
        applySettings()
        renderMePage()
        const t = THEMES.find((x) => x.key === key)
        if (t) toast('主题已切换为「' + t.name + '」')
      }
    })
    const allV = main().querySelector('[data-me-allviews]'); if (allV) allV.onclick = () => openMoreTabs()
    const tdB = main().querySelector('[data-me-tagdrawer]'); if (tdB) tdB.onclick = () => openTagDrawer()
    const exB = main().querySelector('[data-me-export-lib]'); if (exB) exB.onclick = () => { if (!S.snap) toast('当前还没有导入镜像快照', { level: 'warn' }); else downloadPrefsBackup() }
    const clB = main().querySelector('[data-me-clear-local]'); if (clB) clB.onclick = () => { saveLibLocal({ favRead: {}, olRead: {}, pins: [] }); toast('已清除本机阅读状态与置顶标记'); renderMePage() }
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

  function renderHome() {
    const d = homeData()
    const dt = new Date(d.now)
    const week = ['日', '一', '二', '三', '四', '五', '六'][dt.getDay()]
    const dateTxt = `${dt.getFullYear()} 年 ${dt.getMonth() + 1} 月 ${dt.getDate()} 日 · 星期${week}`
    const diff = d.stats.diff
    const diffTxt = diff > 0 ? ` · 比上月 +${diff}` : diff < 0 ? ` · 比上月 ${diff}` : ' · 与上月持平'
    const headline = d.todayList.length
      ? `今天已经落笔 <b>${d.todayList.length}</b> 块，本月累计 <b>${d.stats.total}</b> 块。`
      : d.daysSince == null
        ? '还没有落笔记录。导入一份镜像快照，这里就会亮起来。'
        : `今天还没落笔。最近一次是 <b>${d.daysSince === 0 ? '今天' : d.daysSince + ' 天前'}</b>，那天记了 ${d.lastList.length} 块。`

    const pk = packApi()
    const lastBackup = pk ? pk.lastExportAt() : 0
    const ch = channelApi()
    const laterN = ch ? Object.keys(ch.laterOf()).length : 0
    const todos = [
      { n: laterN, label: '频道「稍后」待读', hint: '7 天内读，点开自动销', to: '#/channel' },
      { n: reviewPending() ? 1 : 0, label: '今天的回顾还没看完', hint: '3 张旧卡等你捞回来', to: '#/review' },
      { n: store.loadUsageEvents().length, label: '待递交使用事件', hint: '导出后放回 usage/', to: '#/health' },
      { n: store.usageBatchSummary().pending, label: '待确认批次', hint: '把回执导进来才会标已合并', to: '#/health' },
      { n: store.loadNotes().length, label: '闪念待导出', hint: '导出成插件认得的高亮块', to: '#/note' },
      { n: (store.loadDraft().text || '').trim() ? 1 : 0, label: '写作区有草稿', hint: '复制那一刻才记账', to: '#/draft' },
    ].filter((x) => x.n > 0)
    if (!lastBackup || d.now - lastBackup > 30 * 86400000) {
      todos.push({ n: 1, label: '该备份本机数据了', hint: '导出一份 .hlbpack.json', to: '#/health' })
    }

    const excerpt = d.lastList.length
      ? String(d.lastList[0].content || d.lastList[0].title || '').replace(/\s+/g, ' ').trim().slice(0, 46)
      : ''
    const lastDateTxt = d.lastKey
      ? `${views.fmtDate(new Date(d.lastKey + 'T00:00:00').getTime())}${d.daysSince ? ` · ${d.daysSince} 天前` : ' · 今天'}`
      : ''
    const hist = store.loadSearchHist().slice(0, 5)
    const judge = !d.stats.total
      ? '这个月还没有落笔。去日历翻一个有记录的月份，或从写作区开个头。'
      : diff > 0
        ? `本月比上月多 ${diff} 块，覆盖 ${d.stats.docs} 篇文档，最长连续 ${d.stats.streak} 天 —— 节奏在往上走。`
        : diff < 0
          ? `本月比上月少 ${-diff} 块，但仍有 ${d.stats.active} 天在写；翻翻日历看看空在哪几天。`
          : `本月与上月持平，${d.stats.active} 天有记录，最长连续 ${d.stats.streak} 天。`

    main().innerHTML = `<div class="home">
      <section class="hm-hero">
        <div class="hm-date">${esc(dateTxt)}</div>
        <div class="hm-headline">${headline}</div>
        <div class="hm-kpis">
          <div class="hm-kpi"><span>今日</span><b>${d.todayList.length}</b><small>块</small></div>
          <div class="hm-kpi"><span>本月</span><b>${d.stats.total}</b><small>块${diffTxt}</small></div>
          <div class="hm-kpi"><span>活跃</span><b>${d.stats.active}</b><small>天 · 最长连续 ${d.stats.streak}</small></div>
        </div>
        <div class="hm-pace"><span>本月活跃 <b>${d.stats.pct}%</b></span>
          <div class="hm-pace-bar"><i style="width:${d.stats.pct}%"></i></div></div>
        <div class="hm-judge">${judge}</div>
      </section>

      <section class="hm-sec">
        <h3>最近落笔</h3>
        ${d.lastKey ? `<div class="hm-card">
          <div class="hm-last-h"><b>${esc(lastDateTxt)}</b><span>${d.lastList.length} 块</span></div>
          ${excerpt ? `<div class="hm-quote">「${esc(excerpt)}${excerpt.length >= 46 ? '…' : ''}」</div>` : ''}
          <div class="hm-btns">
            <button class="hm-go" data-hmday="${esc(d.lastKey)}">看那天 ›</button>
            <button class="hm-go ghost" data-hmgo="#/timeline">回时间流 ›</button>
          </div>
        </div>` : `<div class="hm-card hm-quiet">还没有落笔记录。<button class="hm-go" data-hmgo="#/calendar">去日历看看 ›</button></div>`}
      </section>

      <section class="hm-sec">
        <h3>待办 <small>${todos.length ? todos.length + ' 项' : '已清空'}</small></h3>
        <div class="hm-todos">${todos.length
          ? todos.map((t) => `<button class="hm-todo" data-hmgo="${t.to}"><span>${esc(t.label)}</span><b>${t.n}</b><small>${esc(t.hint)} ›</small></button>`).join('')
          : '<div class="hm-card hm-quiet">眼下没有待办，去翻几张卡吧。</div>'}</div>
      </section>

      <section class="hm-sec">
        <h3>今日回顾</h3>
        <div class="hm-card hm-review">
          <div class="hm-rev"><span class="hm-rev-ico">${ic('grow')}</span><div>
            <b>${reviewPending() ? '今天还有旧卡没看' : '今天的回顾已经看完'}</b>
            <small>每天 3 张，把忘了的捞回来</small></div></div>
          <button class="hm-go" data-hmgo="#/review">去回顾 ›</button>
        </div>
      </section>

      <section class="hm-sec">
        <h3>最近搜索</h3>
        <div class="hm-chips">${hist.length
          ? hist.map((q) => `<button class="hm-chip" data-hmq="${esc(q)}">${esc(q)}</button>`).join('')
          : '<span class="hm-quiet">还没有搜索记录。按 / 或 Ctrl/⌘ + K 就能找。</span>'}</div>
      </section>

      <section class="hm-sec">
        <h3>快捷入口</h3>
        <div class="hm-links">
          ${[['#/calendar', '日历'], ['#/stats', '统计'], ['#/draft', '写作区'],
             ['#/updates', '镜像更新'], ['#/health', '数据健康'], ['#/settings', '设置']]
            .map(([to, label]) => `<button class="hm-link" data-hmgo="${to}">${label}</button>`).join('')}
          <button class="hm-link" data-gh-open="1">GitHub 云同步</button>
        </div>
      </section>

      <p class="set-note">今日 / 本月 / 活跃天数按<b>当前标签筛选</b>从快照按日现算，与日历同一口径；待办只统计 App 本机记录。<b>不落盘、不写回「高亮块镜像」目录</b>。</p>
    </div>`

    main().querySelectorAll('[data-hmgo]').forEach((b) => {
      b.onclick = () => go(b.getAttribute('data-hmgo'))
    })
    const ghOpenB = main().querySelector('[data-gh-open]')
    if (ghOpenB) ghOpenB.onclick = () => {
      go('#/health')
      setTimeout(() => { const sec = main().querySelector('.gh-sync-sec'); if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, 160)
    }
    main().querySelectorAll('[data-hmday]').forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-hmday')
        S.calYm = k.slice(0, 7); S.calDay = k
        go('#/calendar')
      }
    })
    main().querySelectorAll('[data-hmq]').forEach((b) => {
      b.onclick = () => { S.q = b.getAttribute('data-hmq'); go('#/search') }
    })
  }

  /* -------------------------------------------------------- 频道（v1.1） */

  /**
   * 频道 = 常驻订阅的筛选流，不是「高级搜索换皮」。
   * 形态借手机 QQ 频道的两级：#/channel 订阅列表 → #/channel/<id> 分区帖子流。
   * 数据与搜索彻底分开：基础池只排除归档，不叠加全局标签 / 日期 / 主题筛选，
   * 否则会出现「频道说 12 条、标签树说 15 条」这种两套口径打架。
   */
  function channelApi() { return (window.HL && window.HL.channel) || null }

  const CH_SOURCE = { custom: '我的分类', theme: '主题 · 自动', tag: '标签 · 自动' }

  function chPool() {
    const all = (S.snap && S.snap.blocks) || []
    return all.filter((b) => !store.isArchived(b && b.id))
  }

  function chDefs(pool) {
    const ch = channelApi()
    if (!ch) return []
    const custom = ch.loadDefs().map((d) => Object.assign({}, d, { hue: channelSpread('cu:' + d.name) }))
    const auto = ch.deriveAuto(pool).map((d) => Object.assign({}, d, { hue: channelSpread(d.source + ':' + d.name) }))
    return custom.concat(auto)
  }

  function chCount(def, pool) {
    const ch = channelApi()
    if (!ch || !def) return { all: 0, unread: 0 }
    const base = { store, channelId: def.id }
    return {
      all: ch.evaluate(def, pool, base).length,
      unread: ch.evaluate(def, pool, Object.assign({}, base, { section: 'unread' })).length,
    }
  }

  function chSyncDraftName() {
    const el = $('ch-name')
    if (el) S.chDraft.name = el.value
  }

  function chResetDraft() { S.chDraft = { field: 'theme', rules: [], match: 'all', name: '' } }

  /** 点选式自建面板：字段 → 真实候选值 → 规则 chip；不写表达式，值不从手输来 */
  function chEditorHtml(ch, pool) {
    if (!S.chEditor) return ''
    const d = S.chDraft
    const picks = ch.FIELD_OPTIONS.map((o) => `<button class="ch-pick${d.field === o.key ? ' on' : ''}" data-chfield="${o.key}">
      <b>${esc(o.name)}</b><small>${esc(o.hint)}</small></button>`).join('')
    const vals = d.field ? ch.valuesFor(d.field, pool, store) : []
    const picked = (v) => d.rules.some((r) => r.field === d.field && String(r.value) === String(v))
    const valsHtml = !d.field ? '<div class="ch-quiet">先选一个字段，再点候选值。</div>'
      : !vals.length ? '<div class="ch-quiet">这个字段在快照里还没有候选值。</div>'
        : `<div class="ch-vals">${vals.map((v) => `<button class="ch-val${picked(v.value) ? ' on' : ''}" data-chvalue="${esc(v.value)}">${esc(v.name)}</button>`).join('')}</div>`
    const rulesHtml = d.rules.length
      ? d.rules.map((r, i) => {
        const f = ch.FIELD_OPTIONS.find((o) => o.key === r.field)
        return `<span class="ch-rule">${esc(f ? f.name : r.field)} = ${esc(r.value)}<button data-chrm="${i}" aria-label="移除条件">${ic('close')}</button></span>`
      }).join('')
      : '<span class="ch-quiet">还没有条件。</span>'

    return `<section class="ch-editor" id="ch-editor">
      <div class="ch-ed-head"><b>新建频道</b><small>全部存在 App 本机 · 不写回插件</small></div>
      <label class="ch-ed-name">频道名 <input id="ch-name" type="text" maxlength="24" placeholder="例如：值得重读的长笔记" value="${esc(d.name || '')}"></label>
      <div class="ch-ed-lab">选字段</div>
      <div class="ch-picks">${picks}</div>
      <div class="ch-ed-lab">选值（可多选）</div>
      ${valsHtml}
      <div class="ch-ed-lab">条件之间</div>
      <div class="ch-match">
        <button class="ch-val${d.match === 'all' ? ' on' : ''}" data-chmatch="all">同时满足</button>
        <button class="ch-val${d.match === 'any' ? ' on' : ''}" data-chmatch="any">满足任一</button>
      </div>
      <div class="ch-ed-lab">当前条件</div>
      <div class="ch-rules">${rulesHtml}</div>
      <div class="ch-ed-btns">
        <button class="ch-save" data-chsave="1">保存频道</button>
        <button class="ch-cancel" data-chcancel="1">取消</button>
      </div>
    </section>`
  }

  /** #/channel · 我订阅的频道（QQ 频道式列表页） */
  function renderChannels(poolArg) {
    const ch = channelApi()
    if (!ch) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('warn')}</div><div class="t1">频道暂不可用</div><div class="t2">刷新页面再试。</div></div>`
      return
    }
    const pool = poolArg || chPool()
    const defs = chDefs(pool)
    const st = ch.stats()
    const groups = [
      { name: '我的分类', hint: 'App 本机维护，不写回插件', empty: '还没有自建频道。点「＋ 新建」把常看的条件存成一个频道。', items: defs.filter((d) => d.source === 'custom') },
      { name: '主题 · 自动', hint: '块里真实出现的主题，≥3 块', empty: '快照里的主题还不足 3 块，暂时不生成自动频道。', items: defs.filter((d) => d.source === 'theme') },
      { name: '标签 · 自动', hint: '一级标签，≥3 块', empty: '快照里的一级标签还不足 3 块，暂时不生成自动频道。', items: defs.filter((d) => d.source === 'tag') },
    ]

    const groupHtml = (g) => `<section class="ch-sec">
      <h3>${esc(g.name)}<small>${esc(g.hint)}</small></h3>
      <div class="ch-rows">${g.items.length ? g.items.map((d) => {
        const n = chCount(d, pool)
        return `<button class="ch-row" data-chnav="${esc(d.id)}" style="--chsp:${d.hue}">
          <span class="ch-avatar">${esc(String(d.name || '频').slice(0, 1))}</span>
          <span class="ch-main"><b>${esc(d.name)}</b><small>${esc(CH_SOURCE[d.source] || d.source)} · ${n.all} 条</small></span>
          ${n.unread ? `<i class="ch-badge">${n.unread}</i>` : ''}
          <span class="ch-arrow">›</span>
        </button>`
      }).join('') : `<div class="ch-empty">${esc(g.empty)}</div>`}</div>
    </section>`

    main().innerHTML = `<div class="ch">
      <section class="ch-hero">
        <div class="ch-hero-t"><span class="ch-hero-ico">${ic('channel')}</span><div>
          <b>频道</b><small>订阅主题 / 标签，像刷频道一样翻卡片</small></div></div>
        <button class="ch-new" data-cheditor="1">＋ 新建</button>
      </section>
      <div class="ch-sum">${defs.length} 个频道 · ${st.later} 条稍后 · ${st.muted} 条不再推荐</div>
      ${st.later ? `<div class="ch-quick"><button class="ch-row" data-chlaterlist="1">
        <span class="ch-avatar">${ic('hourglass')}</span>
        <span class="ch-main"><b>稍后待读</b><small>${st.later} 条 · 7 天内读完，打开即销</small></span>
        <span class="ch-arrow">›</span>
      </button></div>` : ''}
      ${groups.map(groupHtml).join('')}
      <section class="ch-sec"><h3>发现更多<small>不是搜索，是长期订阅</small></h3>
        <div class="ch-discover">
          <div><b>把常看的主题 / 标签变成频道</b><small>点选条件即可，不用写表达式，也不碰插件侧字段。</small></div>
          <button class="ch-new" data-cheditor="1">＋ 新建频道</button>
        </div>
      </section>
      ${chEditorHtml(ch, pool)}
      <p class="set-note">频道定义、稍后、不再推荐都只存在 App 本机（<b>hlb:channel:*</b>），会进「我的数据包」备份，<b>绝不写回「高亮块镜像」目录</b>。基础池只排除归档，不叠加其它视图的筛选。</p>
    </div>`

    main().querySelectorAll('[data-chnav]').forEach((b) => {
      b.onclick = () => {
        S.chOffset = 0; S.chDelConfirm = ''
        ch.saveState({ last: b.getAttribute('data-chnav') })
        go('#/channel/' + encodeURIComponent(b.getAttribute('data-chnav')))
      }
    })
    const laterRow = main().querySelector('[data-chlaterlist]')
    if (laterRow) laterRow.onclick = () => {
      const last = ch.loadState().last
      ch.saveState({ section: 'later' })
      const target = defs.some((d) => d.id === last) ? last : (defs[0] && defs[0].id)
      if (!target) return
      S.chOffset = 0
      go('#/channel/' + encodeURIComponent(target))
    }
    main().querySelectorAll('[data-cheditor]').forEach((b) => {
      b.onclick = () => {
        chSyncDraftName()
        S.chEditor = !S.chEditor
        if (S.chEditor) chResetDraft()
        renderChannels(pool)
      }
    })
    if (S.chEditor) {
      main().querySelectorAll('[data-chfield]').forEach((b) => {
        b.onclick = () => { chSyncDraftName(); S.chDraft.field = b.getAttribute('data-chfield'); renderChannels(pool) }
      })
      main().querySelectorAll('[data-chvalue]').forEach((b) => {
        b.onclick = () => {
          chSyncDraftName()
          const v = b.getAttribute('data-chvalue')
          const i = S.chDraft.rules.findIndex((r) => r.field === S.chDraft.field && String(r.value) === String(v))
          if (i >= 0) S.chDraft.rules.splice(i, 1)
          else S.chDraft.rules.push({ field: S.chDraft.field, op: 'eq', value: v })
          renderChannels(pool)
        }
      })
      main().querySelectorAll('[data-chmatch]').forEach((b) => {
        b.onclick = () => { chSyncDraftName(); S.chDraft.match = b.getAttribute('data-chmatch'); renderChannels(pool) }
      })
      main().querySelectorAll('[data-chrm]').forEach((b) => {
        b.onclick = () => { chSyncDraftName(); S.chDraft.rules.splice(Number(b.getAttribute('data-chrm')), 1); renderChannels(pool) }
      })
      const cancel = main().querySelector('[data-chcancel]')
      if (cancel) cancel.onclick = () => { S.chEditor = false; renderChannels(pool) }
      const save = main().querySelector('[data-chsave]')
      if (save) save.onclick = () => {
        chSyncDraftName()
        if (!S.chDraft.rules.length) { toast('至少选一个条件'); return }
        const name = String(S.chDraft.name || '').trim()
          || S.chDraft.rules.map((r) => String(r.value)).join(' + ').slice(0, 24)
        const made = ch.addDef({
          id: 'cu:' + Date.now().toString(36), name, rules: S.chDraft.rules,
          match: S.chDraft.match, sort: 'recent',
        })
        if (!made) { notify('保存失败：本机存储不可用', { level: 'err' }); return }
        S.chEditor = false; chResetDraft(); S.chOffset = 0
        notify(`频道「${name}」已建好，只存在本机`, { level: 'ok' })
        go('#/channel/' + encodeURIComponent(made.id))
      }
    }
  }

  function chPostHtml(b, def, laterAt) {
    // 与知识卡片同源：插件块经常把标题写在正文第一行，直接拿 content 当摘录会重复一遍标题。
    // 2026-12-31 帖子流打磨：像刷帖子 —— 主题头（头像+来源+时间+未读点）→ 大标题 → 三行摘录 → 标签 → 底部三出口；已读卡降一档底色
    const tb = splitTitleBody(b)
    const raw = String(tb.body || b.content || '').replace(/\s+/g, ' ').trim()
    const title = String(tb.title || '').trim() || raw.slice(0, 40) || '（无标题）'
    let body = raw
    if (title && body.startsWith(title)) body = body.slice(title.length).replace(/^[\s:：·—\-]+/, '')
    const longBody = body.length > 120
    body = body.slice(0, 120)
    const tags = ((b && b.tags) || []).slice(0, 3)
    const id = esc(b.id)
    const read = !!store.isRead(b.id)
    const docName = String(b.fileName || String(b.filePath || '').split('/').pop() || '').replace(/\.md$/i, '')
    return `<article class="ch-post" data-read="${read ? '1' : '0'}" style="--chsp:${channelSpread(b.theme)}">
      <div class="ch-post-h">
        <span class="ch-avatar">${esc(String(b.theme || '块').slice(0, 1))}</span>
        <div class="ch-post-id"><b>${esc(b.theme || '未分主题')}${read ? '' : '<i class="ch-unread-dot" aria-label="未读"></i>'}</b><small>${esc(docName || '未标来源')} · ${esc(views.relativeTime(views.blockCreatedAt(b)))}</small></div>
      </div>
      <h3 class="ch-post-t">${esc(title)}</h3>
      ${body && body !== title ? `<p class="ch-excerpt">${esc(body)}${longBody ? '…' : ''}</p>` : ''}
      ${tags.length ? `<div class="ch-tags">${tags.map((t) => `<span class="ch-tag">#${esc(channelApi() ? channelApi().topTag(t) : t)}</span>`).join('')}</div>` : ''}
      <div class="ch-acts">
        <button class="ch-act primary" data-chopen="${id}">读全文</button>
        <button class="ch-act${laterAt ? ' on' : ''}" data-chlater="${id}">${laterAt ? '取消稍后' : '稍后'}</button>
        <button class="ch-act ch-act-quiet" data-chmute="${id}">不再推荐</button>
      </div>
    </article>`
  }

  /** #/channel/<id> · 频道内帖子流（全部 / 未读 / 稍后 + 三出口） */
  function renderChannelPage(id) {
    const ch = channelApi()
    if (!ch) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('warn')}</div><div class="t1">频道暂不可用</div><div class="t2">刷新页面再试。</div></div>`
      return
    }
    const pool = chPool()
    if (!id) return renderChannels(pool)
    const def = chDefs(pool).find((d) => d.id === id)
    if (!def) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('compass')}</div><div class="t1">这个频道不在了</div><div class="t2">可能已经删除，或这份快照里不再有它的条件。</div><button id="ch-goback">返回频道列表</button></div>`
      $('ch-goback').onclick = () => go('#/channel')
      return
    }

    const st = ch.loadState()
    const sec = st.section
    const sort = st.sort
    const muted = ch.muteOf(def.id)
    const later = ch.laterOf()
    let list = ch.evaluate(def, pool, { store, channelId: def.id, section: sec })
    list = ch.sortBlocks(list, sort, st.seed || ch.todaySeed())
    const shown = list.slice(0, S.chOffset + ch.BATCH)
    const secLabel = { all: '全部', unread: '未读', later: '稍后' }
    const mutedN = Object.keys(muted).length
    const allList = sec === 'all' ? list : ch.evaluate(def, pool, { store, channelId: def.id, section: 'all' })
    const unreadN = allList.filter((b) => !store.isRead(b.id)).length
    const laterN = allList.filter((b) => !!later[b.id]).length
    const tabCounts = { all: allList.length, unread: unreadN, later: laterN }
    const secEmpty = sec === 'unread' ? '这个频道都读过了。切到「全部」再翻翻。'
      : sec === 'later' ? '还没有标「稍后」的卡。在卡片上点一下「稍后」就会进这里。'
        : '这个频道暂时没有卡。换一个频道，或新建时放宽条件。'

    main().innerHTML = `<div class="ch ch-inner">
      <div class="ch-top">
        <button class="ch-back" data-chback="1">‹ 频道</button>
        ${def.source === 'custom' ? `<button class="ch-del" data-chdel="${esc(def.id)}">${S.chDelConfirm === def.id ? '确认删除' : '删除频道'}</button>` : ''}
      </div>
      <section class="ch-banner" style="--chsp:${def.hue}">
        <span class="ch-avatar big">${esc(String(def.name || '频').slice(0, 1))}</span>
        <div><b>${esc(def.name)}</b><small>${esc(CH_SOURCE[def.source] || def.source)} · ${allList.length} 条 · 未读 ${unreadN}</small></div>
      </section>
      <div class="ch-tabs">${[['all', '全部'], ['unread', '未读'], ['later', '稍后']]
        .map(([k, label]) => `<button class="ch-tab${sec === k ? ' on' : ''}" data-chsec="${k}">${label}<span class="ch-tab-n">${tabCounts[k] || 0}</span></button>`).join('')}</div>
      <div class="ch-toolbar"><span>${esc(secLabel[sec] || '全部')} · ${list.length} 条</span>
        <button class="ch-sort" data-chsort="1">${sort === 'shuffle' ? '每天换一批' : '按时间'} ›</button></div>
      ${mutedN ? `<div class="ch-muted">已隐藏 ${mutedN} 条 · 30 天后自动恢复 <button data-chunmuteall="1">撤销全部</button></div>` : ''}
      <div class="ch-posts">${shown.length
        ? shown.map((b) => chPostHtml(b, def, later[b.id])).join('')
        : `<div class="ch-empty">${secEmpty}</div>`}</div>
      ${list.length > shown.length ? `<button class="ch-more" data-chmore="1">再看 ${Math.min(ch.BATCH, list.length - shown.length)} 条</button>` : ''}
    </div>`

    const rerender = () => {
      const y = window.scrollY || 0
      renderChannelPage(id)
      requestAnimationFrame(() => { try { window.scrollTo(0, y) } catch (e) { /* jsdom 无 scroll */ } })
    }
    const back = main().querySelector('[data-chback]')
    if (back) back.onclick = () => go('#/channel')

    const del = main().querySelector('[data-chdel]')
    if (del) del.onclick = () => {
      if (S.chDelConfirm !== def.id) { S.chDelConfirm = def.id; rerender(); return }
      ch.removeDef(def.id)
      S.chDelConfirm = ''
      notify(`频道「${def.name}」已删除（只删了本机分类）`, { level: 'ok' })
      go('#/channel')
    }

    main().querySelectorAll('[data-chsec]').forEach((b) => {
      b.onclick = () => {
        ch.saveState({ section: b.getAttribute('data-chsec') })
        S.chOffset = 0; rerender()
      }
    })
    const sortBtn = main().querySelector('[data-chsort]')
    if (sortBtn) sortBtn.onclick = () => {
      const next = sort === 'shuffle' ? 'recent' : 'shuffle'
      ch.saveState({ sort: next, seed: ch.todaySeed() })
      S.chOffset = 0; rerender()
    }
    const unAll = main().querySelector('[data-chunmuteall]')
    if (unAll) unAll.onclick = () => {
      Object.keys(muted).forEach((bid) => ch.unmute(def.id, bid))
      notify('已撤销这条频道里的所有「不再推荐」', { level: 'ok' })
      rerender()
    }
    main().querySelectorAll('[data-chopen]').forEach((b) => {
      b.onclick = () => {
        const bid = b.getAttribute('data-chopen')
        store.markRead(bid, true)
        ch.unmarkLater(bid)
        ch.saveState({ last: def.id })
        go('#/block/' + encodeURIComponent(bid) + '?from=channel')
      }
    })
    main().querySelectorAll('[data-chlater]').forEach((b) => {
      b.onclick = () => {
        const bid = b.getAttribute('data-chlater')
        if (later[bid]) { ch.unmarkLater(bid); toast('已从稍后移除') }
        else { ch.markLater(bid); notify('已放进稍后：7 天内会在今日工作台提醒', { level: 'ok' }) }
        rerender()
      }
    })
    main().querySelectorAll('[data-chmute]').forEach((b) => {
      b.onclick = () => {
        const bid = b.getAttribute('data-chmute')
        if (!ch.mute(def.id, bid)) { notify('保存失败：本机存储不可用', { level: 'err' }); return }
        notify('这条不再推荐，30 天后自动恢复', { level: 'ok' })
        rerender()
      }
    })
    const more = main().querySelector('[data-chmore]')
    if (more) more.onclick = () => { S.chOffset += ch.BATCH; rerender() }
  }

  /* ------------------------------------------- 我的数据包 v1（v1.0） */

  /**
   * v24 那份「导出我的全部数据」只有导出、没有导入，字段也是手抄的一份清单，
   * 后来新增的闪念 / 草稿 / 使用事件 / 批次 / 回顾都没进去。
   * v1.0 改成：按白名单枚举本机键（以后新增自动进包）+ 校验 + 差异预览 + 两种导入策略。
   * 数据包里**不含镜像快照正文**，导入也绝不写「高亮块镜像/」目录。
   */
  const packApi = () => (window.HL && window.HL.pack) || null

  function hpAgo(ms) {
    if (!ms) return '从未'
    const d = Date.now() - Number(ms)
    if (!Number.isFinite(d) || d < 0) return '刚刚'
    const day = Math.floor(d / 86400000)
    if (day >= 1) return `${day} 天前`
    const h = Math.floor(d / 3600000)
    return h >= 1 ? `${h} 小时前` : '刚刚'
  }
  function hpBytes(n) {
    if (!n) return '0 B'
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
    return (n / 1024 / 1024).toFixed(2) + ' MB'
  }

  function exportPrivateData() {
    const pack = packApi()
    if (!pack) { notify('数据包模块没有加载，刷新页面再试', { level: 'err' }); return }
    try {
      store.flushCiteLog()   // 导出前把节流中的引用台账落盘，否则会少最近几条
      const built = pack.build(pack.collect(), {
        appVer: SW_VER,
        snapshot: { sha256: S.sha || '', generatedAt: S.gen || 0, blocks: S.snap ? S.snap.blocks.length : 0 },
      })
      downloadText(`高亮块-我的数据包-v1-${views.dayKey(Date.now())}.hlbpack.json`, built.text)
      pack.markExported()
      notify(`已备份 ${built.payload.sections.count} 项本机数据（不含快照正文）`, { level: 'ok' })
      if (S.tab === 'health') renderHealth()
    } catch (e) {
      notify('导出失败：' + ((e && e.message) || e), { level: 'err' })
    }
  }

  function openPackFile() {
    const el = main().querySelector('#pack-file')
    if (el) el.click()
  }

  function bindPackFile() {
    const el = main().querySelector('#pack-file')
    if (!el) return
    el.onchange = () => {
      const f = el.files && el.files[0]
      if (f) readPackFile(f)
      el.value = ''
    }
  }

  function readPackFile(file) {
    const pack = packApi()
    if (!pack || !file) return
    const rd = new FileReader()
    rd.onload = () => {
      const r = pack.parse(String(rd.result || ''))
      if (!r.ok) { notify(r.errors.join('；'), { level: 'err' }); return }
      // 只解析 + 算差异，一个字都不写；用户点了「合并 / 覆盖」才 apply
      S.packPreview = { keys: r.keys, payload: r.payload, diff: pack.diff(r.keys), warnings: r.warnings || [] }
      S.packConfirmReplace = false
      if (S.tab !== 'health') go('#/health')
      else renderHealth()
    }
    rd.onerror = () => notify('这个文件读不出来', { level: 'err' })
    rd.readAsText(file)
  }

  function applyPack(mode) {
    const pack = packApi()
    if (!pack || !S.packPreview) return
    // 覆盖导入要两下：第一下换成红字确认，第二下才真的清数据
    if (mode === 'replace' && !S.packConfirmReplace) {
      S.packConfirmReplace = true
      renderHealth()
      return
    }
    const r = pack.apply(S.packPreview.keys, mode)
    if (!r.ok) {
      notify(r.reason === 'quota' ? '本机空间不足，导入没做完；先清理再试' : '导入失败：本机存储不可用', { level: 'err' })
      return
    }
    S.packPreview = null
    S.packConfirmReplace = false
    store.resetCaches()
    notify(`导入完成：写入 ${r.written} 项${r.removed ? ` · 清掉 ${r.removed} 项` : ''}，正在刷新…`, { level: 'ok' })
    // 各模块有内存缓存，刷新一次最干净；jsdom 里没有 reload 也不影响回归
    setTimeout(() => { try { location.reload() } catch (e) { /* 测试环境忽略 */ } }, 800)
  }

  /* ------------------------------------------- GitHub 远程仓库云同步（复用我的数据包 v1） */

  const ghApi = () => (window.HL && window.HL.cloudSync) || null

  /** 从当前页面输入框读取并落盘配置（点按钮时也先读一次，未失焦的输入同样生效） */
  function ghReadInputs() {
    const cs = ghApi()
    if (!cs) return null
    const cur = cs.loadConfig()
    const rootEl = main()
    const val = (k) => { const el = rootEl.querySelector(`[data-gh="${k}"]`); return el ? el.value : undefined }
    const repoIn = val('repo')
    const next = Object.assign({}, cur, {
      token: repoIn === undefined ? cur.token : String(val('token') != null ? val('token') : '').trim(),
      repo: repoIn === undefined ? cur.repo : String(repoIn).trim(),
      branch: val('branch') !== undefined ? String(val('branch')).trim() : cur.branch,
      path: val('path') !== undefined ? String(val('path')).trim() : cur.path,
    })
    const apEl = rootEl.querySelector('input[data-gh="autoPush"]')
    if (apEl) next.autoPush = !!apEl.checked
    return cs.saveConfig(next)
  }

  function buildPackForCloud() {
    const pack = packApi()
    if (!pack) throw new Error('数据包模块未加载，请刷新页面再试')
    store.flushCiteLog()
    const keys = pack.collect()
    const built = pack.build(keys, {
      appVer: SW_VER,
      snapshot: { sha256: S.sha || '', generatedAt: S.gen || 0, blocks: S.snap ? S.snap.blocks.length : 0 },
    })
    return { text: built.text, checksum: pack.checksum(pack.canonical(keys)), count: built.payload.sections.count }
  }

  /** 原地刷新云同步卡状态文字（不打断用户正在输入的焦点与光标） */
  function ghPaintStatus() {
    const cs = ghApi()
    if (!cs) return
    const cfg = cs.loadConfig()
    const rootEl = main()
    const stEl = rootEl.querySelector('[data-gh-status]')
    if (stEl) {
      const pr = cs.parseRepoInput(cfg.repo)
      stEl.textContent = pr.ok ? `已绑定 ${pr.full}` : '尚未绑定仓库'
      stEl.classList.toggle('ok', pr.ok)
    }
    const metaEl = rootEl.querySelector('[data-gh-meta]')
    if (metaEl) {
      const bits = []
      if (cfg.lastPushAt) bits.push(`上次上传 ${hpAgo(cfg.lastPushAt)}`)
      if (cfg.lastPullAt) bits.push(`上次拉取 ${hpAgo(cfg.lastPullAt)}`)
      metaEl.textContent = bits.length ? bits.join(' · ') : '把本机数据备份到私有仓库，换手机可一键拉回'
    }
    const msgEl = rootEl.querySelector('[data-gh-msg]')
    if (msgEl) {
      if (S.ghSyncMsg) {
        msgEl.hidden = false
        msgEl.textContent = S.ghSyncMsg.text
        msgEl.className = 'gh-msg ' + (S.ghSyncMsg.tone || 'info')
      } else {
        msgEl.hidden = true
        msgEl.textContent = ''
      }
    }
    const busy = S.ghSyncBusy
    const labels = { test: '测试连接', push: '立即上传到云端', pull: '从云端拉取…' }
    rootEl.querySelectorAll('[data-gh-btn]').forEach((b) => {
      const k = b.getAttribute('data-gh-btn')
      b.disabled = !!busy
      const span = b.querySelector('span')
      if (span) span.textContent = (busy === k && labels[k]) ? (k === 'test' ? '正在测试…' : k === 'push' ? '正在上传…' : '正在拉取…') : labels[k]
    })
    const logEl = rootEl.querySelector('[data-gh-lastlog]')
    if (logEl) {
      const last = store.loadCloudLogs()[0]
      logEl.textContent = last ? cloudLogLineText(last) : '暂无同步记录 · 点击「立即上传到云端」开始首次备份'
    }
  }

  function cloudLogLineText(rec) {
    if (!rec) return '暂无同步记录'
    const dt = window.HL && window.HL.draftTools
    if (dt && typeof dt.formatCloudLogText === 'function') return dt.formatCloudLogText(rec)
    const opLab = { push: '上传', pull: '拉取', test: '测试连接', 'auto-push': '自动上传' }[rec.op] || rec.op
    return `${rec.ok ? '✓' : '✕'} ${opLab} · ${views.relativeTime(rec.ts)}${rec.reasonLabel && !rec.ok ? ' · ' + rec.reasonLabel : ''}`
  }

  function writeCloudLog(op, okFlag, info, err) {
    try {
      const dt = window.HL && window.HL.draftTools
      const cs = ghApi()
      const cfg = cs ? cs.loadConfig() : {}
      const p = info || {}
      const classified = !okFlag && dt ? dt.classifyCloudError(err && err.message ? err.message : String(err || ''), cfg) : null
      const item = {
        op, ok: !!okFlag,
        repoMasked: dt ? dt.maskRepoName(p.repoFull || cfg.repo || '') : '',
        branch: cfg.branch || 'main', path: cfg.path || '',
        commitShort: p.commitShort || '',
        reasonCode: classified ? classified.code : 'ok',
        reasonLabel: okFlag ? (p.repoFull ? '完成 · ' + String(p.repoFull).split('/').slice(-1)[0] : '完成') : (classified ? classified.label : '失败'),
      }
      if (dt && dt.formatCloudLogText) item.text = dt.formatCloudLogText(item)
      const prevCloudLogs = store.loadCloudLogs()
      store.recordCloudLog(item)
      // 铃铛消息中心：手动操作成败均记录；自动备份成功静默、失败 30 分钟同因节流（不弹 toast 打扰）
      if (dt && dt.planCloudBellLog && store.pushLog) {
        const bell = dt.planCloudBellLog(item, prevCloudLogs, Date.now())
        if (bell) store.pushLog(bell)
      }
      if (!S.ghSyncBusy || S.ghSyncBusy === '') {
        const logEl = main() ? main().querySelector('[data-gh-lastlog]') : null
        if (logEl) logEl.textContent = cloudLogLineText(store.loadCloudLogs()[0])
      }
    } catch (e) {}
  }

  function openCloudLogsDrawer() {
    const list = store.loadCloudLogs()
    const opMap = { push: '手动上传', pull: '手动拉取', test: '测试连接', 'auto-push': '自动备份' }
    const rows = list.length ? list.map((r) => `<div class="gh-log-item">
        <div class="dh-row-h">
          <span>${r.ok ? '✓' : '✕'} ${esc(opMap[r.op] || r.op)}${r.ok ? '' : ' · 失败'}</span>
          <span class="muted" style="font-weight:400;font-size:12px">${esc(views.relativeTime(r.ts))}</span>
        </div>
        <div class="dh-row-m">${esc(r.repoMasked || '未绑定仓库')}${r.commitShort ? ' · 提交 ' + esc(r.commitShort) : ''}</div>
        ${r.reasonLabel ? `<div class="dh-row-m">${esc(r.reasonLabel)}</div>` : ''}
      </div>`).join('') : '<div class="log-empty">还没有同步记录。<br>每次手动测试、上传、拉取和自动备份的结果都会记在这里（最多保留 50 条，只存本机，绝不记录 Token）。</div>'
    openDrawer(`云同步记录（${list.length}/50）`, `<div class="dh-list">${rows}</div>
      ${list.length ? `<div class="dh-row-a"><button type="button" class="mini" id="gh-log-md">复制 Markdown</button><button type="button" class="mini" id="gh-log-clear">清空记录</button></div>` : ''}`)
    const cb = $('gh-log-clear')
    if (cb) cb.onclick = () => { store.clearCloudLogs(); closeDrawer(); ghPaintStatus(); toast('已清空云同步记录') }
    const mb = $('gh-log-md')
    if (mb) mb.onclick = () => {
      const dt = window.HL && window.HL.draftTools
      const md = dt && dt.buildCloudLogMarkdown ? dt.buildCloudLogMarkdown(store.loadCloudLogs(), { now: Date.now() }) : ''
      if (!md) { toast('暂无同步记录可复制'); return }
      Promise.resolve(copyText(md)).then(() => {
        toast('已复制同步记录 Markdown，可直接粘贴进 Obsidian 日记')
      }).catch(() => toast('复制失败，请重试'))
    }
  }

  function ghSyncSectionHtml() {
    const cs = ghApi()
    if (!cs) return ''
    const cfg = cs.loadConfig()
    const pr = cs.parseRepoInput(cfg.repo)
    return `<section class="set-sec gh-sync-sec" data-ghsync-card>
      <div class="gh-head-row">
        <h3>GitHub 云同步</h3>
        <span class="gh-state-pill${pr.ok ? ' ok' : ''}" data-gh-status>${pr.ok ? esc('已绑定 ' + pr.full) : '尚未绑定仓库'}</span>
      </div>
      <p class="gh-meta-line" data-gh-meta>${cfg.lastPushAt || cfg.lastPullAt ? esc([cfg.lastPushAt ? '上次上传 ' + hpAgo(cfg.lastPushAt) : '', cfg.lastPullAt ? '上次拉取 ' + hpAgo(cfg.lastPullAt) : ''].filter(Boolean).join(' · ')) : '把本机数据备份到私有仓库，换手机可一键拉回'}</p>
      <div class="gh-form">
        <label class="gh-f"><span>远程仓库</span><input type="text" data-gh="repo" value="${esc(cfg.repo)}" placeholder="用户名/仓库名 或 https://github.com/..." autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <div class="gh-row2">
          <label class="gh-f"><span>分支</span><input type="text" data-gh="branch" value="${esc(cfg.branch)}" placeholder="main" autocomplete="off" spellcheck="false"></label>
          <label class="gh-f"><span>备份文件路径</span><input type="text" data-gh="path" value="${esc(cfg.path)}" placeholder="${esc(cs.DEFAULT_PATH)}" autocomplete="off" spellcheck="false"></label>
        </div>
        <div class="gh-f">
          <span>访问令牌 Token</span>
          <div class="gh-tok-wrap">
            <input type="password" data-gh="token" value="${esc(cfg.token)}" placeholder="github_pat_...（只存本机，不进备份包）" autocomplete="new-password" autocapitalize="off" spellcheck="false">
            <button type="button" class="gh-eye" data-gh-eye aria-label="显示或隐藏令牌">显示</button>
          </div>
        </div>
      </div>
      <label class="gh-auto-row"><input type="checkbox" data-gh="autoPush" ${cfg.autoPush ? 'checked' : ''}><span>本地有变化时自动备份到云端</span></label>
      <div class="gh-msg" data-gh-msg ${S.ghSyncMsg ? '' : 'hidden'}>${S.ghSyncMsg ? esc(S.ghSyncMsg.text) : ''}</div>
      <div class="gh-btn-row">
        <button type="button" class="gh-btn primary" data-gh-btn="push" ${S.ghSyncBusy ? 'disabled' : ''}>${ic('upload')}<span>${S.ghSyncBusy === 'push' ? '正在上传…' : '立即上传到云端'}</span></button>
        <button type="button" class="gh-btn ghost" data-gh-btn="pull" ${S.ghSyncBusy ? 'disabled' : ''}>${ic('download')}<span>${S.ghSyncBusy === 'pull' ? '正在拉取…' : '从云端拉取…'}</span></button>
        <button type="button" class="gh-btn ghost" data-gh-btn="test" ${S.ghSyncBusy ? 'disabled' : ''}>${ic('link')}<span>${S.ghSyncBusy === 'test' ? '正在测试…' : '测试连接'}</span></button>
      </div>
      <div class="gh-log-line"><span data-gh-lastlog>${esc(store.loadCloudLogs()[0] ? cloudLogLineText(store.loadCloudLogs()[0]) : '暂无同步记录 · 点「立即上传到云端」开始首次备份')}</span><button type="button" class="gh-log-btn" data-gh-logs="1">同步记录</button></div>
      <details class="gh-help">
        <summary>怎么开通与使用（含 Token 获取图文步骤）</summary>
        <div class="gh-help-body">
          <p><b>1. 建一个私有仓库（用你现有 GitHub 账号即可，不用新注册账号）</b>：登录 github.com → 右上角 + → New repository → 填个名字（如 workbench-backup）→ 务必选 <b>Private</b> → 点创建。建议单独建一个专用备份仓库（「Initialize this repository with a README」勾不勾都可以，完全空白仓库也已兼容首传）；不建议用公开仓库，因为备份是明文 JSON。</p>
          <p><b>2. 生成最小权限令牌</b>：头像 → Settings → 左侧最底部 Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token。Repository access 选 Only select repositories 勾选刚才的私有仓库；下方 Permissions 里找到 <b>Contents</b> 改为 <b>Read and write</b> → 生成并复制以 <b>github_pat_</b> 开头的令牌。</p>
          <p><b>3. 上传与拉回</b>：粘贴令牌后先点「测试连接」，再点「立即上传到云端」。换手机时在新手机填相同仓库、分支与令牌，点「从云端拉取…」，在下方「差异预览」确认后选「合并导入」即可。</p>
          <p><b>安全与范围</b>：令牌只保存在这台设备的本地存储里，<b>不会写进导出的备份包，也不会上传进仓库</b>。云同步复用「我的数据包 v1」（喜欢、已读、闪念、草稿、使用台账、设置等本机数据），<b>不含镜像快照正文</b>（换机后可在 Obsidian 镜像目录重新导入快照）。同步记录会出现在仓库 commit 历史里，因此强烈建议使用私有仓库。</p>
          <p class="gh-clear-line"><button type="button" class="gh-link-btn" data-gh-clear-token="1">清除本机保存的 Token</button></p>
        </div>
      </details>
    </section>`
  }

  async function ghRunAction(kind) {
    const cs = ghApi()
    if (!cs || S.ghSyncBusy) return
    const cfg = ghReadInputs()
    const client = cs.createClient(cfg)
    S.ghSyncBusy = kind
    S.ghSyncMsg = { text: kind === 'test' ? '正在连接 GitHub…' : kind === 'push' ? '正在打包并上传到私有仓库…' : '正在从仓库读取最新备份…', tone: 'info' }
    ghPaintStatus()
    try {
      if (kind === 'test') {
        const r = await client.testConnection()
        const repoLabel = r.private ? '私有仓库' : '公开仓库（建议改为私有）'
        S.ghSyncMsg = { text: `连接成功：${r.fullName}（${repoLabel}，默认分支 ${r.defaultBranch}）`, tone: r.private ? 'ok' : 'info' }
        writeCloudLog('test', true, { repoFull: r.fullName }, null)
        notify('GitHub 连接成功', { level: 'ok' })
      } else if (kind === 'push') {
        const built = buildPackForCloud()
        const r = await client.push(built.text)
        packApi().markExported()
        cs.saveConfig(Object.assign({}, cs.loadConfig(), {
          lastPushAt: r.pushedAt, lastCommit: r.commitSha, lastChecksum: built.checksum,
          lastMsg: `commit ${r.commitShort}`,
        }))
        S.ghSyncMsg = { text: `上传成功：已备份 ${built.count} 项本机数据到 ${r.repoFull}（提交 ${r.commitShort || '已更新'}）`, tone: 'ok' }
        writeCloudLog('push', true, { repoFull: r.repoFull, commitShort: r.commitShort }, null)
        notify('已上传到 GitHub 私有仓库', { level: 'ok' })
      } else if (kind === 'pull') {
        const r = await client.pull()
        const pack = packApi()
        const pr = pack.parse(r.text)
        if (!pr.ok) throw new Error(pr.errors && pr.errors.length ? pr.errors.join('；') : '云端文件不是有效的「我的数据包」，未做任何修改')
        cs.saveConfig(Object.assign({}, cs.loadConfig(), { lastPullAt: r.pulledAt }))
        S.packPreview = { keys: pr.keys, payload: pr.payload, diff: pack.diff(pr.keys), warnings: pr.warnings || [], fromCloud: true }
        S.packConfirmReplace = false
        S.ghSyncMsg = { text: `已从云端拉取数据包（${r.text.length > 1024 ? (r.text.length / 1024).toFixed(1) + ' KB' : r.text.length + ' B'}），请在下方差异预览中确认后再导入`, tone: 'ok' }
        writeCloudLog('pull', true, { repoFull: cfg.repo }, null)
        notify('拉取成功，请确认差异预览后导入', { level: 'ok' })
      }
    } catch (e) {
      const m = (e && e.message) ? e.message : String(e)
      S.ghSyncMsg = { text: m, tone: 'err' }
      writeCloudLog(kind, false, {}, e)
      if (kind !== 'auto') notify(m, { level: 'err', ms: 5200 })
    } finally {
      S.ghSyncBusy = ''
      if (kind === 'pull' && S.packPreview) {
        renderHealth()
        setTimeout(() => {
          const pvEl = main().querySelector('.hp-preview')
          if (pvEl) pvEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }, 60)
      } else {
        ghPaintStatus()
      }
    }
  }

  function bindGhSyncCard() {
    const card = main().querySelector('[data-ghsync-card]')
    if (!card) return
    card.querySelectorAll('[data-gh]').forEach((el) => {
      el.addEventListener('change', () => { ghReadInputs() })
    })
    const eye = card.querySelector('[data-gh-eye]')
    if (eye) eye.onclick = () => {
      const inp = card.querySelector('input[data-gh="token"]')
      if (!inp) return
      const show = inp.type === 'password'
      inp.type = show ? 'text' : 'password'
      eye.textContent = show ? '隐藏' : '显示'
    }
    card.querySelectorAll('[data-gh-btn]').forEach((b) => {
      b.onclick = () => { ghRunAction(b.getAttribute('data-gh-btn')) }
    })
    card.querySelectorAll('[data-gh-logs]').forEach((b) => {
      b.onclick = () => { openCloudLogsDrawer() }
    })
    const clr = card.querySelector('[data-gh-clear-token]')
    if (clr) clr.onclick = () => {
      const cs = ghApi()
      cs.saveConfig(Object.assign({}, cs.loadConfig(), { token: '', autoPush: false }))
      const inp = card.querySelector('input[data-gh="token"]')
      if (inp) inp.value = ''
      const ap = card.querySelector('input[data-gh="autoPush"]')
      if (ap) ap.checked = false
      S.ghSyncMsg = { text: '已清除本机保存的 Token（云端仓库里的历史备份文件不受影响）', tone: 'info' }
      ghPaintStatus()
    }
  }

  /** 自动云同步节流循环：每 60s 检查一次，开关开启 + 数据指纹有变化 + 距上次 ≥20 分钟才静默上传 */
  function tickGhAutoSync() {
    const cs = ghApi()
    const pack = packApi()
    if (!cs || !pack || S.ghSyncBusy) return
    const cfg = cs.loadConfig()
    if (!cfg.autoPush || !cfg.token || !cs.parseRepoInput(cfg.repo).ok) return
    let sum = ''
    try { const keys = pack.collect(); sum = pack.checksum(pack.canonical(keys)) } catch { return }
    if (!cs.shouldAutoPush(cfg, sum, Date.now())) return
    const client = cs.createClient(cfg)
    S.ghSyncBusy = 'auto'
    try {
      store.flushCiteLog()
      const built = pack.build(pack.collect(), { appVer: SW_VER })
      client.push(built.text, { message: `chore(workbench): 自动云备份 ${new Date().toLocaleString('zh-CN', { hour12: false })}` })
        .then((r) => {
          cs.saveConfig(Object.assign({}, cs.loadConfig(), { lastPushAt: r.pushedAt, lastCommit: r.commitSha, lastChecksum: sum }))
          pack.markExported()
          writeCloudLog('auto-push', true, { repoFull: (r && r.repoFull) || cfg.repo, commitShort: r && (r.commitShort || (r.commitSha || '').slice(0, 7)) }, null)
          if (S.tab === 'health') ghPaintStatus()
        })
        .catch((e) => { writeCloudLog('auto-push', false, {}, e) /* 静默自动备份失败不打扰用户，下次节流周期重试 */ })
        .finally(() => { S.ghSyncBusy = '' })
    } catch { S.ghSyncBusy = '' }
  }
  if (typeof setTimeout === 'function') {
    const loop = () => {
      const t = setTimeout(() => { try { tickGhAutoSync() } catch { /* 忽略 */ } loop() }, 60000)
      if (t && typeof t.unref === 'function') t.unref()
    }
    loop()
  }

  /** #/health · 数据健康：备份状态 / 配额 / 快照副本 / 待办 / 明细 / 导入预览 */
  function renderHealth() {
    const pack = packApi()
    if (!pack) {
      main().innerHTML = `<div class="empty"><div class="big">${ic('health')}</div><div class="t1">数据健康暂不可用</div><div class="t2">刷新页面再试。</div></div>`
      return
    }
    const keys = pack.collect()
    const sum = pack.summarize(keys)
    const usage = pack.storageUsage()
    const snap = pack.snapshotInfo()
    const meta = store.loadMeta() || {}
    const lastAt = pack.lastExportAt()
    const liveIds = (S.snap && Array.isArray(S.snap.blocks) ? S.snap.blocks : []).map((b) => b.id)
    const orphanN = store.orphanLiked(liveIds).length
    const usageN = store.loadUsageEvents().length
    const pendingN = store.usageBatchSummary().pending
    const notesN = store.loadNotes().length
    const draftLen = (store.loadDraft().text || '').length
    const pct = Math.min(100, Math.round(usage.bytes / usage.estimatedQuota * 100))
    const backup = meta.backup || (snap.hasPrev ? 'ok' : 'none')
    const backupTxt = {
      ok: '上一版备份正常', lost: '空间不足，上一版没保住', dropped: '空间不足，已丢弃上一版',
      idb: '大快照存在本机数据库', none: '还没有上一版备份',
    }[backup] || '未知'

    const todo = (name, n, hint) => `<div class="hp-todo-row${n ? ' on' : ''}"><span>${esc(name)}</span><b>${n}</b><small>${esc(hint)}</small></div>`
    const rows = pack.GROUPS.map((g) => sum[g.key]).filter((r) => r && (r.items || r.keys))
      .map((r) => `<div class="hp-row"><span>${esc(r.name)}</span><b>${r.items} 项</b><small>${hpBytes(r.bytes)}</small></div>`).join('')

    const pv = S.packPreview
    let preview = ''
    if (pv) {
      const d = pv.diff
      const grow = pack.GROUPS
        .map((g) => ({ name: g.name, a: d.current[g.key].items, b: d.incoming[g.key].items }))
        .filter((r) => r.a || r.b)
        .map((r) => `<div class="hp-row"><span>${esc(r.name)}</span><b>${r.a} → ${r.b}</b></div>`).join('')
      preview = `<section class="set-sec hp-preview">
        <h3>${pv.fromCloud ? '从云端拉取' : '导入前'} · 差异预览</h3>
        <p class="set-note">文件导出于 ${esc(views.fmtDate(pv.payload.exportedAt) || '—')} · ${d.incomingKeys} 项 / ${hpBytes(d.bytes)}。<b>合并</b> = 新增 ${d.added}、覆盖 ${d.changed}，本机多出的 ${d.removed} 项保留；<b>覆盖</b> = 先清空本机全部 ${d.currentKeys} 项再写入。</p>
        <div class="hp-rows">${grow || '<div class="hp-row"><span>这个数据包是空的</span></div>'}</div>
        ${pv.warnings.length ? `<p class="set-note">${esc(pv.warnings.join('；'))}</p>` : ''}
        <div class="hp-btns">
          <button class="set-btn" id="pack-merge">合并导入（推荐）</button>
          ${S.packConfirmReplace
            ? `<button class="set-btn danger" id="pack-replace">确认覆盖：会删掉本机多出的 ${d.removed} 项</button>`
            : '<button class="set-btn ghost" id="pack-replace">覆盖导入…</button>'}
          <button class="set-btn ghost" id="pack-cancel">取消</button>
        </div>
      </section>`
    }

    main().innerHTML = `<div class="health">
      <div class="set-head">
        <button id="hp-back" class="mini">${ic('chev-left')} 返回</button>
        <b>数据健康</b>
        <span class="set-head-tip">本机可见</span>
      </div>

      <section class="set-sec">
        <h3>备份状态</h3>
        <div class="hp-kpis">
          <div class="hp-kpi"><span>上次备份</span><b>${lastAt ? esc(hpAgo(lastAt)) : '从未'}</b><small>${lastAt ? esc(views.fmtDate(lastAt)) : '建议现在导一份'}</small></div>
          <div class="hp-kpi"><span>本机数据</span><b>${Object.keys(keys).length} 项</b><small>${hpBytes(Object.keys(keys).reduce((n, k) => n + pack.byteLen(k) + pack.byteLen(keys[k]), 0))}</small></div>
          <div class="hp-kpi"><span>快照存放</span><b>${snap.mode === 'idb' ? '本机数据库' : '本地存储'}</b><small>${snap.mode === 'idb' ? '大快照已迁出' : '常规路径'}</small></div>
        </div>
        <div class="hp-quota">
          <div class="hp-quota-t"><span>浏览器本地存储占用</span><b>${hpBytes(usage.bytes)} / 约 ${hpBytes(usage.estimatedQuota)} · ${pct < 1 ? '<1' : pct}%</b></div>
          <div class="hp-quota-bar"><i style="width:${Math.max(2, pct)}%"></i></div>
          <p class="set-note">${snap.mode === 'idb' ? '快照正文另存 IndexedDB，<b>不占</b>上面这块本地存储配额。' : ''}${pct >= 80 ? ic('warn') + ' 接近配额上限，建议先导出数据包，再清理不需要的本机记录。' : '配额按浏览器常见值估算，实际因环境而异；这里只显示占用，不会自动删任何东西。'}</p>
        </div>
      </section>

      ${ghSyncSectionHtml()}

      <section class="set-sec">
        <h3>快照副本与回退</h3>
        <div class="hp-rows">
          <div class="hp-row"><span>当前副本</span><b>${snap.mode === 'idb' ? 'IndexedDB' : hpBytes(snap.curBytes)}</b></div>
          <div class="hp-row"><span>上一版副本</span><b>${snap.hasPrev === null ? 'IndexedDB' : snap.hasPrev ? hpBytes(snap.prevBytes) : '没有'}</b></div>
          <div class="hp-row"><span>回退能力</span><b>${esc(backupTxt)}</b></div>
          <div class="hp-row"><span>上次读入</span><b>${esc(hpAgo(S.readAt || Number(meta.at) || 0))}</b></div>
          <div class="hp-row"><span>镜像导出于</span><b>${S.gen ? esc(views.fmtDate(S.gen)) : '—'}</b></div>
        </div>
        <p class="set-note">超过约 700KB 的快照会自动存到 IndexedDB，把 localStorage 留给喜欢 / 草稿等交互态；不支持 IndexedDB 的环境自动退回原路径。<b>两种模式存的都只是 App 自己读入的副本</b>。</p>
      </section>

      <section class="set-sec">
        <h3>待办</h3>
        <div class="hp-todo">
          ${todo('待递交使用事件', usageN, '导出 hlb-usage-*.json 放回 usage/')}
          ${todo('待确认批次', pendingN, '把 usage-ack 回执导进来才会标已合并')}
          ${todo('未导出闪念', notesN, '在闪念页导出成插件认得的高亮块')}
          ${todo('写作区草稿字数', draftLen, '复制那一刻才记账')}
          ${todo('已失效的喜欢', orphanN, '块已不在当前快照里，可清理')}
        </div>
      </section>

      <section class="set-sec">
        <h3>本机数据明细</h3>
        <div class="hp-rows">${rows || '<div class="hp-row"><span>还没有本机数据</span></div>'}</div>
      </section>

      ${preview}

      <section class="set-sec">
        <h3>备份 / 恢复</h3>
        <button class="set-btn" id="hp-export">导出我的数据包 v1</button>
        <button class="set-btn" id="hp-import">导入我的数据包…</button>
        <input type="file" id="pack-file" accept=".json,application/json" hidden>
        <p class="set-note">数据包只含 App 本机状态（喜欢 / 已读 / 归档 / 闪念 / 草稿 / 回复 / 使用台账 / 回顾 / 养成 / 设置等），<b>不含镜像快照正文</b>。导入前一定先给差异预览，由你选「合并」或「覆盖」，绝不静默覆盖。<b>App 对「高亮块镜像/」目录只读、零写入</b>。</p>
      </section>
    </div>`

    $('hp-back').onclick = () => go(S.snap ? '#/timeline' : '#/me')
    $('hp-export').onclick = exportPrivateData
    $('hp-import').onclick = openPackFile
    bindPackFile()
    bindGhSyncCard()
    if (pv) {
      $('pack-merge').onclick = () => applyPack('merge')
      $('pack-replace').onclick = () => applyPack('replace')
      $('pack-cancel').onclick = () => { S.packPreview = null; S.packConfirmReplace = false; renderHealth() }
    }
  }

  /**
   * 相关卡片：同文档 + 共标签 加权。
   * 用在块详情底部「你可能也想看」——比"猜你喜欢"诚实：给的是为什么相关。
   */
  function relatedBlocks(b, k) {
    if (!b || !S.snap) return []
    const tags = new Set(b.tags || [])
    const out = []
    for (const x of S.snap.blocks) {
      if (x.id === b.id) continue
      let s = 0
      const why = []
      if (x.filePath === b.filePath) { s += 3; why.push('同文档') }
      let common = 0
      for (const t of (x.tags || [])) if (tags.has(t)) common++
      if (common) { s += common * 2; why.push(`同标签 ${common}`) }
      if (x.theme && x.theme === b.theme) { s += 1; why.push('同主题') }
      if (s > 0) out.push({ b: x, s, why })
    }
    out.sort((p, q) => q.s - p.s || (views.blockCreatedAt(q.b) || 0) - (views.blockCreatedAt(p.b) || 0))
    return out.slice(0, k || 4)
  }

  /* ------------------------------------------------------------ 设置页 */

  /**
   * v2.8：五套主题。雾岚下线，替换为「日报」中性灰报刊风：
   *   page 纸页：暖纸纤维 + 宋体手帐；news 日报：中性灰底 + 墨黑粗标题 + 硬边 offset 投影；
   *   night 墨夜：深底暖金；glass 玻璃：Apple 风格清透流光；cream 奶油：森系奶油拟态护眼。
   * 旧键全部迁移到这五套，老用户不会因为升级掉回默认。
   */
  const THEMES = [
    { key: 'page', name: '纸页', desc: '暖纸纤维 · 宋体 · 手帐长读' },
    { key: 'news', name: '日报', desc: '中性灰 · 报刊排版 · 黑白分明' },
    { key: 'night', name: '墨夜', desc: '深底暖金 · 宋体 · 夜间沉浸' },
    { key: 'glass', name: '玻璃', desc: '清透流光 · 磨砂玻璃 · 轻盈通透' },
    { key: 'cream', name: '奶油', desc: '奶油森绿 · 柔和拟态 · 护眼长读' },
  ]
  function orderedThemes() { return [...THEMES] }
  function visibleThemes() { return [...THEMES] }

  /** 旧主题键 → 新主题：雾岚旧档迁到日报（同一中性浅灰调），其余老键保持既有归属 */
  const THEME_ALIAS = {
    mist: 'news', newspaper: 'news', glacier: 'news', season: 'news', anime: 'news',
    forest: 'cream', eye: 'cream', paper: 'page', ink: 'night', dark: 'night', light: 'page', glass: 'glass',
  }
  /** 各主题的浏览器 theme-color（安卓状态栏 / 地址栏） */
  const THEME_COLOR = {
    page: ['#E9E5DB', '#E9E5DB'],
    news: ['#D4D4D1', '#D4D4D1'],
    night: ['#17191B', '#17191B'],
    glass: ['#E3ECFA', '#E3ECFA'],
    cream: ['#ECEAE0', '#ECEAE0'],
  }
  const THEME_ACCENT = { page: '#6B5B3E', news: '#1F1F1F', night: '#C5A56B', glass: '#0A66D8', cream: '#466B52' }
  const MODES = [
    { key: 'auto', name: '跟随系统' },
    { key: 'light', name: '浅色' },
    { key: 'dark', name: '深色' },
  ]
  const FONT_SCALES = [
    { key: 'sm', name: '小' },
    { key: 'md', name: '标准' },
    { key: 'lg', name: '大' },
    { key: 'xl', name: '特大' },
  ]
  const FONTS = [
    { key: 'sys', name: '系统默认', desc: '苹方 / 雅黑 · 跟随设备，最干净', stack: '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif' },
    { key: 'song', name: '宋体', desc: '衬线 · 长读沉浸、更有纸感', stack: '"Songti SC","STSong","Noto Serif CJK SC","Source Han Serif SC","SimSun",serif' },
    { key: 'solid', name: '清朗 · 准粗', desc: '600 字重 · 低对比笔画，小屏更清楚', stack: '"MiSans","HarmonyOS Sans SC","OPPO Sans","Source Han Sans SC","Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif', weight: '600', ls: '.15px', stroke: '.18px' },
  ]

  // 把设置写进 <html> 属性，全部视觉变化由 CSS 变量/选择器接管
  function applySettings() {
    const s = store.loadSettings()
    const html = document.documentElement
    // 旧主题键统一迁移到五套主题；未知值也安全回落到默认「纸页」
    const mapped = THEME_ALIAS[s.theme] || s.theme
    const theme = THEMES.some((t) => t.key === mapped) ? mapped : 'page'
    if (theme !== s.theme) store.saveSettings({ theme })
    // 五套主题各自固定深浅：墨夜固定深色，其余浅色
    const dark = theme === 'night'
    html.setAttribute('data-theme', theme)
    html.setAttribute('data-mode', dark ? 'dark' : 'light')
    html.setAttribute('data-fs', s.fontScale)
    html.setAttribute('data-font', s.font)
    const f = FONTS.find((x) => x.key === s.font) || FONTS[0]
    html.style.setProperty('--app-font', f.stack)
    html.style.setProperty('--app-fw', f.weight || '400')
    html.style.setProperty('--app-ls', f.ls || '0')
    html.style.setProperty('--app-stroke', f.stroke || '0')
    // 旧的「主题管理 / 自定义强调色」随主题收敛一并停用：清掉可能残留的内联强调色
    ;['--accent', '--accent-2', '--accent-soft', '--hl-b', '--grp-bg', '--grp-bg-hover', '--grp-bd', '--accent-h']
      .forEach((k) => html.style.removeProperty(k))
    /**
     * 无障碍属性（v27）：用「空格分隔的多值属性」而不是多个布尔属性，
     * 这样 CSS 只要写 html[data-a11y~="contrast"]，以后加第三项也不用改选择器。
     */
    const a11y = []
    if (s.a11yContrast) a11y.push('contrast')
    if (s.a11yMotion) a11y.push('motion')
    if (a11y.length) html.setAttribute('data-a11y', a11y.join(' '))
    else html.removeAttribute('data-a11y')
    // 浏览器 theme-color 同步当前主题
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const pair = THEME_COLOR[theme] || THEME_COLOR.page
      meta.setAttribute('content', dark ? pair[1] : pair[0])
    }
    CARD_STYLE = (s.cardStyle === 'list' || s.cardStyle === 'mag') ? s.cardStyle : 'card'
    html.setAttribute('data-cstyle', CARD_STYLE)
    syncCstyleBtn()
    syncThemeQuick(theme)
    applyFold(!!s.topCollapsed)
  }

  /** 侧栏顶部三色点：同步当前主题（名称 + 选中态），三主题随时一键换肤 */
  function syncThemeQuick(theme) {
    const t = THEMES.find((x) => x.key === theme) || THEMES[0]
    const nameEl = $('th-theme-name')
    if (nameEl) nameEl.textContent = t.name
    document.querySelectorAll('[data-theme-quick]').forEach((b) => {
      const on = b.getAttribute('data-theme-quick') === theme
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    })
  }

  /**
   * 顶栏收起（2026-11-02）：状态条 + 搜索行折起来，只留一行数据摘要与展开箭头，
   * 把纵向空间让给正文。警告条不折——契约要求 warnings 必须可见。
   * 状态持久化在 hlb:settings.topCollapsed，重开仍保持。
   */
  function applyFold(collapsed) {
    const tb = $('topbar')
    if (tb) tb.classList.toggle('folded', !!collapsed)
    const b = $('btn-fold')
    if (b) {
      b.title = collapsed ? '展开顶栏（数据信息 / 搜索）' : '收起顶栏（留出阅读空间）'
      b.setAttribute('aria-expanded', String(!collapsed))
      b.setAttribute('aria-label', collapsed ? '展开顶栏' : '收起顶栏')
    }
  }
  function toggleFold() {
    const next = !store.loadSettings().topCollapsed
    store.saveSettings({ topCollapsed: next })
    applyFold(next)
  }

  /** 卡片样式三档：列表 → 卡片 → 杂志 → 列表（顶栏按钮与命令面板都走这条顺序） */
  const CSTYLE_ORDER = ['list', 'card', 'mag']
  const CSTYLE_ICON = { list: 'list', card: 'block', mag: 'grid' }
  const cstyleName = (k) => (store.CARD_STYLES.find((x) => x.key === k) || {}).name || k
  const nextCstyle = (cur) => CSTYLE_ORDER[(CSTYLE_ORDER.indexOf(cur) + 1) % CSTYLE_ORDER.length]

  /** 顶栏「卡片样式」按钮：图标 + 当前样式名，点一下切到下一个 */
  function syncCstyleBtn() {
    const btn = $('btn-cstyle')
    if (!btn) return
    const name = cstyleName(CARD_STYLE)
    btn.innerHTML = '<i class="i-slot" data-icon="' + (CSTYLE_ICON[CARD_STYLE] || 'list') + '"></i>' + name
    paintIconSlots(btn)
    btn.title = '当前：' + name + '（点一下切到「' + cstyleName(nextCstyle(CARD_STYLE)) + '」）'
    btn.setAttribute('aria-pressed', String(CARD_STYLE !== 'card'))
  }

  function toggleCardStyle() {
    const next = nextCstyle(CARD_STYLE)
    store.saveSettings({ cardStyle: next })
    applySettings()
    render()
    toast('已切换为「' + cstyleName(next) + '」')
  }

  /* ------------------------------------------------ 镜像状态 / 同步说明（v38） */

  /**
   * 用户 2026-11-06：
   *   「如何确保与 obsidian 插件侧数据同步？如何使用镜像数据？
   *    我在移动端测试显示不存在，但实际是有的」
   *
   * 这说明三件事以前都没在界面上说清：
   *   ① 数据从哪来（插件导出 → 高亮块镜像/snapshot.json → App 只读）
   *   ② 什么时候会变新（插件延迟导出；App 启动/切前台/点刷新才重读）
   *   ③ 读不到时到底卡在哪（授权 / 没找到 / 读失败 / 解析失败）
   * 所以这里给出一张「镜像状态」卡 + 一个能复制走的诊断。
   */
  function mirrorProto() {
    if (S.demo) return { text: '演示样例', tone: 'warn', hint: '这不是你的镜像，是随 App 附带的样例；点「换文件夹 / 换目录」接入你自己的库' }
    if (isAndroid()) {
      if (S.mirrorDiag && S.mirrorDiag.reason === 'no-permission') {
        return { text: '待授权 · 仓库目录（SAF）', tone: 'warn', hint: '系统回收了目录授权；点「重新扫描镜像」或「选择仓库目录」重新授权一次' }
      }
      return { text: 'Android · 仓库目录（SAF）', tone: 'ok', hint: '授权一次即可：启动 / 切回前台 / 点刷新都会自动重扫「高亮块镜像/snapshot.json」' }
    }
    if (S.authPending) return { text: '待授权 · 仓库目录', tone: 'warn', hint: '浏览器把读取权限收回了；点「刷新」重新授权（不会自动弹窗）' }
    if (S.permLost) return { text: '读取失败 · 仓库目录', tone: 'warn', hint: '权限失效或目录里读不到 snapshot.json；点「刷新」重新授权 / 重扫' }
    if (hasDirPicker()) return { text: '浏览器 · 仓库目录', tone: 'ok', hint: '点「刷新」会重扫同一个目录；切回前台也会静默重读一次，不用每次重选' }
    if (isMobileBrowser()) return { text: '手机浏览器 · 单个文件', tone: 'ok', hint: '手机浏览器没有目录授权，换了新镜像要再选一次 snapshot.json（选过会存本机）' }
    return { text: '浏览器 · 单个文件', tone: 'ok', hint: '桌面用 Chrome / Edge 可以换成「选目录」，之后刷新就不用重选文件' }
  }

  const msPad2 = (n) => String(n).padStart(2, '0')
  function fmtDateTime(ts) {
    if (!ts) return '—'
    const d = new Date(ts)
    return `${d.getFullYear()}-${msPad2(d.getMonth() + 1)}-${msPad2(d.getDate())} ${msPad2(d.getHours())}:${msPad2(d.getMinutes())}`
  }

  /** 快照「新不新」的判断：>48h 提醒一次，不拦截 */
  function mirrorFreshness() {
    const gen = S.snap ? (S.snap.generatedAt || 0) : 0
    if (!gen) return { tone: 'warn', text: '快照没有生成时间（老版本插件导出的）' }
    const h = (Date.now() - gen) / 3600000
    if (h < 1) return { tone: 'ok', text: '刚刚生成' }
    if (h < 24) return { tone: 'ok', text: `${Math.round(h)} 小时前生成` }
    const d = Math.round(h / 24)
    return { tone: d >= 2 ? 'warn' : 'ok', text: `${d} 天前生成` }
  }

  function mirrorStateRows() {
    const proto = mirrorProto()
    const fresh = mirrorFreshness()
    const rows = []
    rows.push({ k: '读取方式', v: proto.text, tone: proto.tone })
    if (isAndroid()) rows.push({ k: '授权目录', v: S.nativeDir || '未授权', tone: S.nativeDir ? 'ok' : 'warn' })
    rows.push({ k: '快照生成', v: S.snap ? `${fmtDateTime(S.snap.generatedAt)} · ${fresh.text}` : '还没有数据', tone: fresh.tone })
    rows.push({ k: '这次读入', v: S.readAt ? `${fmtDateTime(S.readAt)} · ${views.relativeTime(S.readAt)}` : '—' })
    rows.push({ k: '内容', v: S.snap ? `${S.snap.blocks.length} 块 / ${(S.snap.docs || []).length} 篇 · ${fmtSize(S.bytes)}` : '—' })
    rows.push({ k: '指纹', v: (S.sha || '—').slice(0, 12) })
    const bad = S.mirrorDiag
    if (bad) rows.push({ k: '读取问题', v: (MIRROR_REASON[bad.reason] || bad.reason || '未知'), tone: 'err' })
    return rows
  }

  /* ------------------------------------------------ 创作数据与同步（v39）
   * 用户问「创作数据双向同步安不安全」。实情是：
   * 快照只读 + 事件单向递交 + 人工搬运 + 插件合并后回写快照 —— 是闭环，
   * 但不是实时双向，也不共享可写缓存。这里把本机状态摊开，
   * 并用「导入合并回执」补上 SAF 只读扫不到 usage-ack/ 的盲区。
   */
  function creationCardHtml() {
    const ev = store.loadUsageEvents()
    const b = store.usageBatchSummary()
    const genAt = S.snap && S.snap.generatedAt
    const exportedAt = store.loadUsageExportedAt()
    const dft = store.loadDraft()
    const dropped = store.loadUsageDropped()
    const rows = [
      ['使用事件（待递交队列）', `${ev.length} / ${store.USAGE_CAP} 条${ev.length >= store.USAGE_CAP ? ' · 已满，请尽快导出' : ''}${dropped ? ` · 已挤掉 ${dropped} 条最早的` : ''}`],
      ['导出批次', `${b.total} 批 · 已确认合并 ${b.acked} 批 · 待确认 ${b.pending} 批`],
      ['上次导出', exportedAt ? fmtDateTime(exportedAt) : '从未导出'],
      ['镜像里的全局次数截至', genAt ? `${fmtDateTime(genAt)}（${views.relativeTime(genAt)}）` : '—'],
      ['回复草稿 / 笔记 / 喜欢 / 归档', `${store.loadReplies().length} / ${store.loadNotes().length} / ${store.allLiked().size} / ${store.archiveCount()}`],
      ['写作区草稿', `${dft.src.length} 张卡 · ${dft.text.replace(/\s/g, '').length} 字`],
    ]
    const recent = b.list.slice(0, 4).map((x) => `<div class="cb-row">
        <span class="cb-file" title="${esc(x.file)}">${esc(x.file)}</span>
        <span class="cb-n">${x.count} 条</span>
        <span class="cb-st ${x.status === 'acked' ? 'ok' : 'wait'}" title="${esc((x.ack && x.ack.mismatch) || '')}">${x.status === 'acked' ? '已合并' : (x.status === 'warn' ? '回执不符' : '待确认')}</span>
      </div>`).join('')
    return `<section class="set-sec">
      <h3>创作数据与同步 <span class="ms-badge ${b.pending ? 'warn' : 'ok'}">${b.pending ? `${b.pending} 批待确认` : '无待确认'}</span></h3>
      <div class="about-rows">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      ${recent ? `<div class="cb-list">${recent}</div>` : '<p class="set-note">还没有导出过使用记录。</p>'}
      <p class="set-note">App <b>只读</b>「高亮块镜像/snapshot.json」，从不写回库。创作数据分两类：<b>只留本机</b>（草稿正文 / 回复 / 笔记 / 喜欢 / 归档 / 成就树），以及 <b>append-only 使用事件</b>（只有卡片编号、模式、时间，不带正文、不带次数）。事件导出成 <b>hlb-usage-*.json</b> → 手动放回 <b>高亮块镜像/usage/</b> → 插件合并 → 回执在 <b>usage-ack/</b> → 下一次快照里才更新全局次数。<b>不是实时双向同步</b>。</p>
      <p class="set-note">安卓 APK 点「导入合并回执」会先自动扫授权目录里的 <b>usage-ack/</b>；没扫到再让你手选。Web 版没有目录权限，只能手选。</p>
      <button class="set-btn" id="set-ack-import">导入合并回执（Android 自动扫 usage-ack/；可多选）…</button>
      <input type="file" id="set-ack-file" accept=".json,application/json" multiple hidden>
    </section>`
  }

  /** 解析插件写的 usage-ack 回执；纯文本入口，回归脚本可直接调 */
  function importUsageAckText(text) {
    let ack
    try { ack = JSON.parse(String(text || '')) } catch (e) { toast('回执不是合法 JSON'); return { ok: false, reason: 'bad-json' } }
    const r = store.markBatchAcked(ack)
    if (!r.ok) { toast('回执无法识别：' + r.reason); return r }
    const a = r.row.ack
    if (r.mismatch) {
      notify('回执对不上：' + r.mismatch + '，未标已合并', { level: 'err' })
      renderSettings()
      return r
    }
    const parts = [`已收 ${a.accepted} 条`]
    if (a.skipped) parts.push(`跳过 ${a.skipped} 条`)
    if (a.conflicts) parts.push(`冲突 ${a.conflicts} 条`)
    if (a.reason) parts.push(a.reason)
    if (r.verified) parts.push('hash / 条数已核对')
    else if (r.hashOk) parts.push('已核对文件名 hash（回执无条数）')
    else if (r.countOk) parts.push('已核对条数（回执无 hash）')
    else parts.push('旧回执未带校验字段，仅按文件名匹配')
    if (!r.matched) parts.push('本机无同名批次，已按回执补记')
    notify('合并回执已导入：' + parts.join(' · '), { level: (a.conflicts || a.skipped) ? 'warn' : 'ok' })
    renderSettings()
    return r
  }

  /** P3-8：安卓原生扫 usage-ack/ 并批量导入；没有目录/没授权回 0，让调用方退回手选 */
  async function importAndroidAcks() {
    if (!isAndroid()) return 0
    try {
      const list = await Capacitor.Plugins.Snapshot.loadAcks()
      if (!Array.isArray(list) || !list.length) return 0
      let ok = 0, verified = 0, failed = 0
      for (const a of list.slice(0, 50)) {
        try {
          const r = importUsageAckText(String((a && a.text) || ''))
          if (r && r.ok) { ok++; if (r.verified) verified++ } else failed++
        } catch { failed++ }
      }
      notify(`已扫 usage-ack/：${list.length} 份回执 → ${ok} 份对上${verified ? `（${verified} 份 hash/条数已核对）` : ''}${failed ? ` · ${failed} 份未对上` : ''}`, { level: failed ? 'warn' : 'ok', ms: 5000 })
      return list.length
    } catch { return 0 }
  }

  function mirrorCardHtml() {
    const proto = mirrorProto()
    const rows = mirrorStateRows()
    return `<section class="set-sec">
        <h3>镜像状态 <span class="ms-badge ${proto.tone}">${proto.tone === 'ok' ? '已连接' : '注意'}</span></h3>
        <div class="ms-rows">
          ${rows.map((r) => `<div class="ms-row${r.tone ? ' t-' + r.tone : ''}"><span>${esc(r.k)}</span><b>${esc(r.v)}</b></div>`).join('')}
        </div>
        <p class="set-note">${esc(proto.hint)}。App 对镜像是<b>只读</b>：不改名、不删除、不写回任何文件。</p>
        <div class="ms-acts">
          <button class="set-btn" id="set-rescan">${isAndroid() ? '重新扫描镜像' : '重新读取镜像'}</button>
          <button class="set-btn ghost" id="set-mirror-diag">同步说明 / 诊断</button>
        </div>
        ${isAndroid() ? '<button class="set-btn ghost" id="set-repick">更换仓库目录</button><button class="set-btn ghost" id="set-revoke">取消目录授权</button>' : ''}
      </section>`
  }

  /** 诊断面板：能定位问题、也能一键复制去求助 */
  function mirrorDiagText() {
    const proto = mirrorProto()
    const d = S.mirrorDiag
    const L = []
    L.push('高亮块 App · 镜像诊断')
    L.push('时间：' + fmtDateTime(Date.now()))
    L.push('形态：' + (isAndroid() ? 'Android APK' : (isMobileBrowser() ? '手机浏览器 / PWA' : '桌面浏览器')))
    L.push('读取方式：' + proto.text)
    L.push('授权目录：' + (S.nativeDir || '（无）'))
    L.push('数据来源：' + (S.srcName || '（无）') + (S.demo ? '（演示样例）' : ''))
    L.push('快照块数：' + (S.snap ? S.snap.blocks.length : 0) + ' / 文档 ' + (S.snap ? (S.snap.docs || []).length : 0))
    L.push('快照生成：' + (S.snap ? fmtDateTime(S.snap.generatedAt) : '—'))
    L.push('sha256：' + (S.sha || '—'))
    L.push('本机读入：' + (S.readAt ? fmtDateTime(S.readAt) : '—'))
    if (d) {
      L.push('最近一次失败原因：' + (d.reason || '未知'))
      L.push('扫描目录数：' + (d.scanned || 0) + ' / 命中 snapshot.json：' + (d.hits || 0))
      L.push('目录样本：' + ((d.dirs || []).join(' / ') || '（无）'))
    }
    if (S.reasons.length) L.push('界面提示：' + S.reasons.join('；'))
    return L.join('\n')
  }

  function openMirrorDrawer() {
    const d = S.mirrorDiag
    const rows = mirrorStateRows()
    const bad = d ? `<div class="md-bad">
        <b>这次没读到</b>
        <p>${esc(MIRROR_REASON[d.reason] || d.reason || '未知原因')}</p>
        <div class="md-kv"><span>扫描目录</span><b>${d.scanned || 0} 个</b></div>
        <div class="md-kv"><span>命中 snapshot.json</span><b>${d.hits || 0} 个</b></div>
        ${(d.dirs || []).length ? `<div class="md-kv"><span>目录下有</span><b>${esc((d.dirs || []).slice(0, 20).join(' / '))}</b></div>` : ''}
      </div>` : ''
    openDrawer('镜像状态', `
      <div class="md-rows">
        ${rows.map((r) => `<div class="md-kv${r.tone ? ' t-' + r.tone : ''}"><span>${esc(r.k)}</span><b>${esc(r.v)}</b></div>`).join('')}
      </div>
      ${bad}
      <div class="md-sec">
        <h4>数据是怎么过来的</h4>
        <ol class="md-steps">
          <li>Obsidian 里插件把高亮块导出成 <b>仓库根/高亮块镜像/snapshot.json</b>（先写临时文件再改名，所以不会出现半份）。</li>
          <li>App 只读这份文件，自己另存一份在本机，用来离线翻。</li>
          <li>想让它变新：回 Obsidian 跑一次「<b>导出离线阅读包</b>」，再回 App 点 <b>刷新</b>（安卓壳直接「重新扫描」）。</li>
          <li>插件是<b>延迟导出</b>（启动 30 秒后 / 编辑后空闲 10 分钟），所以刚改的笔记不会立刻出现在这里。</li>
        </ol>
      </div>
      <div class="md-sec">
        <h4>为什么手机上说「不存在」</h4>
        <p class="md-p">先看上面的「读取方式」：手机浏览器只能<b>选单个文件</b>，不会自己去翻目录；只有装了 <b>APK</b> 才能授权仓库目录、自动扫描。两条路都需要镜像真的在手机里（Obsidian 手机版把库放在手机存储上，App 读的就是同一份）。</p>
        <p class="md-p">如果已经装了 APK 还提示没找到，点下面「复制诊断」发出来，里面会带上「授权目录名 + 扫到几个目录 + 目录里有什么」。</p>
      </div>
      <div class="md-acts">
        <button class="set-btn" id="md-copy">复制诊断</button>
        <button class="set-btn ghost" id="md-refresh">${isAndroid() ? '重新扫描镜像' : '重新读取镜像'}</button>
        ${isAndroid() ? '<button class="set-btn ghost" id="md-pick">更换仓库目录</button>' : ''}
      </div>
    `)
    const cp = $('md-copy')
    if (cp) cp.onclick = () => copyText(mirrorDiagText(), 'mirror-diag')
    const rf = $('md-refresh')
    if (rf) rf.onclick = () => { closeDrawer(); refresh() }
    const pk = $('md-pick')
    if (pk) pk.onclick = () => { closeDrawer(); if (isAndroid()) androidPick(); else pickDirSmart() }
  }

  /* ------------------------------------------------- v3.2 插件使用 & 屏幕节律 */

  const puUi = { temp: 'all' }
  const rtUi = {
    settingsOpen: false, adbOpen: false, poolDetailsOpen: false, folds: {}, busySync: false, todayTouchedAt: 0,
    monthKey: null, currentViewMonth: null, poolSettle: null, poolSimMin: 0, poolMode: 'live', poolVessel: null,
    perm: { checked: false, checking: false, supported: false, granted: false, xiaomi: false },
    visBound: false, fabDocBound: false, netRangeDays: 7, rangeDays: 14, lastAutoSyncAt: 0,
  }
  let rtStoreInst = null

  function upPages() { return (window.HL && window.HL.usagePages) || null }
  function stEng() { return (window.HL && window.HL.screentime) || null }
  function getRtStore() {
    if (rtStoreInst) return rtStoreInst
    const mod = (window.HL && window.HL.rhythmStore) || null
    if (!mod) return null
    try { rtStoreInst = mod.createStore() } catch (e) { rtStoreInst = null }
    return rtStoreInst
  }
  function onRhythmRoute() {
    const r = parseHash()
    return r.kind === 'tab' && r.tab === 'rhythm'
  }
  function subTitle(text) {
    const el = $('mh-sub')
    if (el) el.textContent = text
    if (typeof setPageSub === 'function') { try { setPageSub(text) } catch (e) { /* 忽略 */ } }
  }

  function renderPluginUsagePage() {
    const up = upPages()
    const host = main()
    if (!up) { host.innerHTML = '<div class="empty-box">插件使用页组件未加载</div>'; return }
    const libUsage = (S.snap && S.snap.library && S.snap.library.pluginUsage) || null
    const genAt = (S.snap && S.snap.meta && (S.snap.meta.generatedAt || S.snap.meta.createdAt)) || 0
    host.innerHTML = up.pluginUsageHtml({ ic, libUsage, tempFilter: puUi.temp, snapshotGeneratedAt: genAt })
    subTitle(libUsage ? `插件使用 · 今日 ${Math.round((libUsage.todaySec || 0) / 60)} 分` : '插件使用概况 · 待导出镜像')
    host.querySelectorAll('[data-pu-temp]').forEach((b) => {
      b.onclick = () => { puUi.temp = b.getAttribute('data-pu-temp') || 'all'; renderPluginUsagePage() }
    })
    host.querySelectorAll('[data-pu-refresh]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true
        try { await refresh() } catch (e) { toast('刷新失败：' + (e && e.message ? e.message : e)) }
        if (parseHash().tab === 'plugin-usage') renderPluginUsagePage()
      }
    })
    host.querySelectorAll('[data-pu-go-data]').forEach((b) => { b.onclick = () => go('#/data') })
  }

  async function rtPermCheck(force) {
    if (rtUi.perm.checking || (rtUi.perm.checked && !force)) return
    const U = window.HLBUsage
    if (!U || typeof U.permission !== 'function') {
      rtUi.perm = { checked: true, checking: false, supported: false, granted: false, xiaomi: false }
      return
    }
    rtUi.perm.checking = true
    try {
      const r = await U.permission()
      rtUi.perm = {
        checked: true, checking: false,
        supported: !!(r && r.supported), granted: !!(r && r.granted),
        xiaomi: !!(r && r.xiaomi), manufacturer: (r && r.manufacturer) || '',
      }
    } catch (e) {
      rtUi.perm = { checked: true, checking: false, supported: false, granted: false, xiaomi: false }
    }
  }

  function rtViewForDate(dateKey) {
    const rs = getRtStore(), st = stEng()
    if (!rs || !st) return null
    const settings = rs.settings()
    const anchors = rs.anchors()
    const meta = rs.meta()
    const autoOff = st.computeAutoOffset(rs.days(), anchors, settings, { maxPairs: 10 })
    const v = st.calibratedView(rs.days()[dateKey], anchors[dateKey], settings, autoOff, dateKey)
    // 把 labels 挂进 meta 让 dayDetailHtml 内的 st.appLabel 能读到中文名（引擎内 appLabel 默认查内置表）
    if (meta.labels) Object.keys(meta.labels).forEach((p) => { st.BUILTIN_APP_LABELS[p] = st.BUILTIN_APP_LABELS[p] || meta.labels[p] })
    return { v, status: st.dayCheckInStatus(v, settings, dateKey === st.dayKeyOf(Date.now()), rs.checkins()[dateKey]), anchorMin: anchors[dateKey] != null ? anchors[dateKey] : null }
  }

  function rtOpenAnchor(dateKey) {
    const rs = getRtStore(), st = stEng(), up = upPages()
    if (!rs || !st || !up) return
    const key = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '')) ? dateKey : st.dayKeyOf(Date.now())
    const anchors = rs.anchors()
    const hasAnchor = anchors[key] != null
    const raw = st.calibratedView(rs.days()[key], null, rs.settings(), null, key)
    const sysTxt = raw.sysMs ? ` · 系统（小米同源）日汇总 ${st.fmtShort(raw.sysMs)}` : ''
    const summary = raw.hasData
      ? `原始物理亮屏 ${st.fmtShort(raw.screenOnMs)} · 有效使用 ${st.fmtShort(raw.effectiveMs)}${sysTxt}` + (hasAnchor ? ` · 当前小米锚点 ${st.fmtShort(anchors[key] * 60000)}` : '')
      : '这一天还没有系统事件汇总，可直接用小米显示数字建立锚点。'
    const prefill = hasAnchor ? anchors[key] : Math.round(raw.screenOnMs / 300000) * 5
    openDrawer(key + ' · 小米时长校准', up.anchorDrawerHtml(key, summary, prefill, hasAnchor))
    const db = $('drawer-body')
    if (!db) return
    const ad = db.querySelector('.rt-adrawer')
    if (!ad) return
    const infoEl = () => {
      const d = $('rt-anc-date')
      return d && d.value
    }
    const getMin = () => {
      const h = Math.max(0, Number(($('rt-anc-h') || {}).value) || 0)
      const m = Math.min(59, Math.max(0, Number(($('rt-anc-m') || {}).value) || 0))
      return Math.round(h) * 60 + Math.round(m)
    }
    ad.querySelectorAll('[data-rt-anchor-chip]').forEach((b) => {
      b.onclick = () => {
        const mm = Number(b.getAttribute('data-rt-anchor-chip')) || 0
        if ($('rt-anc-h')) $('rt-anc-h').value = Math.floor(mm / 60)
        if ($('rt-anc-m')) $('rt-anc-m').value = mm % 60
      }
    })
    if ($('rt-anc-date')) {
      $('rt-anc-date').onchange = () => {
        const nv = infoEl()
        if (nv && nv !== key) rtOpenAnchor(nv)
      }
    }
    ad.querySelectorAll('[data-rt-anchor-save]').forEach((b) => {
      b.onclick = () => {
        const dk = infoEl()
        const total = getMin()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk || '') || total < 1 || total > 1440) {
          toast('请填写 1 分钟到 24 小时之间的有效时长（小时 0–23、分钟 0–59）')
          return
        }
        rs.setAnchor(dk, total)
        closeDrawer()
        renderRhythmPage()
        toast(`已把 ${dk} 校准为 ${st.fmtShort(total * 60000)}`)
      }
    })
    ad.querySelectorAll('[data-rt-anchor-clear]').forEach((b) => {
      b.onclick = () => {
        rs.setAnchor(key, null)
        closeDrawer()
        renderRhythmPage()
        toast('已移除该日的小米时长锚点')
      }
    })
  }

  function rtOpenDay(dateKey) {
    const up = upPages()
    const info = rtViewForDate(dateKey)
    if (!up || !info) return
    openDrawer(dateKey + ' · 屏幕节律详情', up.dayDetailHtml(dateKey, info.v, info.status, info.anchorMin))
    const db = $('drawer-body')
    if (!db) return
    if (db) { try { db.scrollTop = 0 } catch (e) { /* 忽略 */ } }
    const box = db.querySelector('.rt-day-detail')
    if (!box) return
    box.querySelectorAll('[data-rt-day-checkin]').forEach((b) => {
      b.onclick = () => {
        const rs = getRtStore()
        if (!rs) return
        const doWhat = b.getAttribute('data-do')
        if (doWhat === 'undo') rs.setManualCheckIn(dateKey, info.status.source === 'manual' ? null : 'skip', Date.now())
        else rs.setManualCheckIn(dateKey, 'done', Date.now())
        closeDrawer()
        renderRhythmPage()
        toast(doWhat === 'undo' ? '已更新这天的打卡状态' : `已为 ${dateKey} 补签打卡`)
      }
    })
    box.querySelectorAll('[data-rt-open-anchor]').forEach((b) => {
      b.onclick = () => rtOpenAnchor(b.getAttribute('data-date') || dateKey)
    })
  }

  let netStoreInst = null
  function getNetStore() {
    if (netStoreInst) return netStoreInst
    const mod = (window.HL && window.HL.netStats) || null
    if (!mod) return null
    try { netStoreInst = mod.createNetStore() } catch (e) { netStoreInst = null }
    return netStoreInst
  }

  async function rtSyncNetworkSilent(now) {
    const U = window.HLBUsage
    if (!U || typeof U.queryNetworkStats !== 'function') return 0
    try {
      const r = await U.queryNetworkStats({ days: 30 })
      if (r && r.granted !== false && r.days) {
        const ns = getNetStore()
        if (ns) { ns.ingest(r.days, r.wifiDays || {}, now || Date.now()); return Object.keys(r.days).length }
      }
    } catch (e) { /* 流量读取异常不阻塞屏幕时长同步 */ }
    return 0
  }

  /**
   * 同步系统数据：
   *  - 事件明细：evDays=7（默认手动/自动）或 30（悬浮菜单「同步近 30 天」）；
   *  - 日汇总补齐：每次同步同时拉近 30 天 queryUsageStats(INTERVAL_DAILY) 补事件留存不到的第 8–30 天；
   *  - 流量：每次同步顺带拉取近 30 天蜂窝流量（NetworkStatsManager，同一权限）。
   */
  async function rtSyncEvents(opts) {
    const o = opts || {}
    const evDays = o.evDays === 30 ? 30 : 7
    const rs = getRtStore(), st = stEng(), U = window.HLBUsage
    if (rtUi.busySync || !rs || !st) return
    if (!U || typeof U.queryRange !== 'function') {
      toast('当前环境没有原生时长桥；请安装最新工作台 APK 或用「导入 ADB / CSV」')
      return
    }
    rtUi.busySync = true
    if (onRhythmRoute()) renderRhythmPage()
    try {
      const now = Date.now()
      const startMs = st.dayStartMs(st.addDaysKey(st.dayKeyOf(now), -(evDays - 1)))
      const res = await U.queryRange({ startMs, endMs: now })
      if (res && res.supported === false) {
        rtUi.perm = { checked: true, checking: false, supported: false, granted: false, xiaomi: false }
        if (!o.silent) toast('当前 APK 壳不支持系统事件读取，请安装最新 APK')
      } else if (res && res.granted === false) {
        rtUi.perm = { checked: true, checking: false, supported: true, granted: false, xiaomi: false }
        if (!o.silent) toast('还没有「使用情况访问」权限，点上方「开启权限」')
      } else {
        const events = (res && res.events) || []
        const r = rs.ingestEvents(events, 'native', (res && res.labels) || {}, now)
        rtUi.perm.checked = true; rtUi.perm.supported = true; rtUi.perm.granted = true
        let dailyCnt = 0
        if (typeof U.queryDailyUsage === 'function' && typeof rs.ingestDailySummary === 'function') {
          try {
            const dr = await U.queryDailyUsage({ days: 30 })
            if (dr && dr.days) dailyCnt = (rs.ingestDailySummary(dr.days, now).filledDays || []).length
          } catch (e) { /* 日汇总补齐失败不影响事件汇总 */ }
        }
        const netDays = await rtSyncNetworkSilent(now)
        rtUi.lastAutoSyncAt = Date.now()
        if (!o.silent) {
          const cnt = (r.addedDates || []).length
          toast(`已同步屏幕 ${cnt} 天${dailyCnt ? `（另补 ${dailyCnt} 天日汇总）` : ''} · 流量 ${netDays ? netDays + ' 天' : '暂无数据'}`)
        }
      }
    } catch (e) {
      if (!o.silent) toast('同步失败：' + (e && e.message ? e.message : e))
    } finally {
      rtUi.busySync = false
      if (onRhythmRoute()) renderRhythmPage()
    }
  }

  /** 自动同步节流：已授权且距上次同步超过 3 分钟时静默拉取（进健康管理页 / 从系统设置回前台触发） */
  function rtMaybeAutoSync() {
    if (!onRhythmRoute() || rtUi.busySync) return
    if (!rtUi.perm.checked || !rtUi.perm.supported || !rtUi.perm.granted) return
    const rs = getRtStore()
    const last = Math.max(rtUi.lastAutoSyncAt || 0, (rs && rs.meta() && rs.meta().lastIngestAt) || 0)
    if (Date.now() - last < 3 * 60000) return
    rtSyncEvents({ evDays: 7, silent: true })
  }

  function rtHandleImportFile(file) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const rs = getRtStore(), st = stEng()
      if (!rs || !st) return
      const text = String(reader.result || '')
      try {
        const trimmed = text.trim()
        if (trimmed.charAt(0) === '{') {
          const data = JSON.parse(trimmed)
          if (data && (data.app === 'hlb-rhythm' || data.anchors || data.days || data.checkins)) {
            const r = rs.importText(data, 'merge')
            renderRhythmPage()
            toast(`已合并恢复备份（锚点 ${r.anchorCount} 天、打卡 ${r.checkinCount} 天、事件 ${r.eventCount} 条）`)
            return
          }
        }
        const csvRows = trimmed.split(/\r?\n/).filter((l) => l.trim() && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}\s*,/.test(l.trim()))
        if (/\.csv$/i.test(file.name || '') || csvRows.length) {
          const parsed = st.parseCsvText(text)
          Object.keys(parsed.anchors || {}).forEach((k) => rs.setAnchor(k, parsed.anchors[k]))
          const r = parsed.events && parsed.events.length ? rs.ingestEvents(parsed.events, 'csv', null, Date.now()) : { addedDates: [] }
          renderRhythmPage()
          toast(`CSV 导入完成：${Object.keys(parsed.anchors || {}).length} 条时长锚点、${parsed.events ? parsed.events.length : 0} 条事件，覆盖 ${(r.addedDates || []).length} 天`)
          return
        }
        const parsed = st.parseAdbText(text)
        if (!parsed.events.length) {
          renderRhythmPage()
          toast('没识别到有效 UsageEvents 行：请确认是 adb shell dumpsys usagestats 导出的原文（type=ACTIVITY_RESUMED / 1 等）')
          return
        }
        const r = rs.ingestEvents(parsed.events, 'adb', null, Date.now())
        renderRhythmPage()
        toast(`ADB 导入成功：解析事件 ${parsed.eventCount} 条，有效 ${parsed.events.length} 条，重算 ${(r.addedDates || []).length} 天`)
      } catch (e) {
        renderRhythmPage()
        toast('文件导入失败：' + (e && e.message ? e.message : e))
      }
    }
    reader.onerror = () => toast('文件读取失败，请重试')
    reader.readAsText(file, 'utf-8')
  }

  function rtOpenImportConfirm(file) {
    if (!file) return
    const rs = getRtStore()
    if (!rs) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      let preview = ''
      try {
        const d = JSON.parse(text)
        preview = `包含：设置 ${d.settings ? '1 份' : '无'} · 锚点 ${d.anchors ? Object.keys(d.anchors).length : 0} 天 · 打卡 ${d.checkins ? Object.keys(d.checkins).length : 0} 天 · 事件 ${Array.isArray(d.events) ? d.events.length : 0} 条`
      } catch (e) {
        toast('备份文件不是有效 JSON')
        return
      }
      openDrawer('恢复屏幕节律备份', `<div class="rt-day-detail">
        <p class="rt-note">${esc(preview)}</p>
        <p class="rt-note">「合并」会保留现有记录并叠加备份内容（推荐）；「覆盖」会先清掉当前屏幕节律数据再导入备份，不影响高亮块收藏、闪念与插件设置。</p>
        <div class="rt-acts">
          <button type="button" class="mini primary" data-rt-imp-ok="merge">合并恢复（推荐）</button>
          <button type="button" class="mini" data-rt-imp-ok="replace">覆盖恢复</button>
          <button type="button" class="mini" data-close="1">取消</button>
        </div></div>`)
      const db = $('drawer-body')
      if (!db) return
      db.querySelectorAll('[data-rt-imp-ok]').forEach((b) => {
        b.onclick = () => {
          try {
            const r = rs.importText(text, b.getAttribute('data-rt-imp-ok'))
            closeDrawer()
            renderRhythmPage()
            toast(`备份已恢复：${r.dayCount} 天日汇总、${r.anchorCount} 天锚点`)
          } catch (e) { toast(e && e.message ? e.message : '恢复失败') }
        }
      })
    }
    reader.readAsText(file, 'utf-8')
  }

  function rtPaint() {
    const rs = getRtStore(), st = stEng(), up = upPages()
    const host = main()
    if (!rs || !st || !up) {
      host.innerHTML = '<div class="empty-box">屏幕节律组件未加载，请确认 src/screentime.js、src/rhythm-store.js、src/usage-pages.js 已随包发布</div>'
      return
    }
    const nowMs = Date.now()
    // 用留存事件把「今天」延伸到当前时刻（节流 60s 一次，避免每次交互都写 localStorage）
    if (rs.retainedEventCount() > 0 && nowMs - (rs.meta().todayRefreshedAt || 0) > 60000 && nowMs - rtUi.todayTouchedAt > 60000) {
      rs.refreshToday(nowMs)
      rs.saveMeta({ todayRefreshedAt: nowMs })
      rtUi.todayTouchedAt = nowMs
    }
    const settings = rs.settings()
    const anchors = rs.anchors()
    const autoOff = st.computeAutoOffset(rs.days(), anchors, settings, { maxPairs: 10 })
    const buildM = (snaps) => up.buildRhythmModel({
      settings, anchors, checkins: rs.checkins(), days: rs.days(), meta: rs.meta(), poolSnaps: snaps,
      perm: rtUi.perm, ui: { rangeDays: rtUi.rangeDays || 14, monthKey: rtUi.monthKey }, nowMs,
    })
    let model = buildM(rs.poolSnaps ? rs.poolSnaps() : {})
    // 双层蓄水池：今日放水每天只算一次并存快照（当天后续重绘/用量变化都不改今日放出额度）
    if (model.settle && model.settle.pendingSnapshot && rs.setPoolSnap) {
      const ps = model.settle.pendingSnapshot
      rs.setPoolSnap(ps.dateKey, ps)
      model = buildM(rs.poolSnaps())
    }
    rtUi.currentViewMonth = model.monthKey
    rtUi.poolSettle = model.settle
    rtUi.poolSimMin = 0
    rtUi.poolMode = 'live'
    rtUi.poolVessel = null
    const ns = getNetStore()
    const netMod = (window.HL && window.HL.netStats) || null
    const netModel = (ns && netMod) ? netMod.buildNetModel({
      settings: ns.settings(), days: ns.days(), wifiDays: ns.wifiDays(), rangeDays: rtUi.netRangeDays || 7,
      updatedAt: ns.meta().updatedAt, perm: rtUi.perm, nowMs,
      nativeAvailable: !!(window.HLBUsage && typeof window.HLBUsage.queryNetworkStats === 'function'),
    }) : null
    host.innerHTML = up.rhythmHtml(model, { ic, settingsOpen: rtUi.settingsOpen, busySync: rtUi.busySync, poolDetailsOpen: rtUi.poolDetailsOpen, poolMode: rtUi.poolMode, poolVessel: rtUi.poolVessel || undefined, folds: rtUi.folds || (rtUi.folds = {}), netModel })
    subTitle(`屏幕节律 · 今日 ${st.fmtShort(model.tv.metricMs)}`)
    bindRhythmEvents(host)
    // 让 appLabel 在详情弹窗里也能读到本次同步的 App 中文名
    const labels = (rs.meta() || {}).labels || {}
    Object.keys(labels).forEach((p) => { if (!st.BUILTIN_APP_LABELS[p]) st.BUILTIN_APP_LABELS[p] = labels[p] })
  }

  function renderRhythmPage() {
    rtPaint()
    if (!rtUi.perm.checked && !rtUi.perm.checking) {
      rtPermCheck(true).then(() => { if (onRhythmRoute()) { rtPaint(); rtMaybeAutoSync() } })
    } else if (rtUi.perm.checked && rtUi.perm.granted) {
      rtMaybeAutoSync()
    }
    if (!rtUi.visBound) {
      rtUi.visBound = true
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && onRhythmRoute()) {
          rtPermCheck(true).then(() => { if (onRhythmRoute()) { rtPaint(); rtMaybeAutoSync() } })
        }
      })
    }
    if (!rtUi.fabDocBound) {
      rtUi.fabDocBound = true
      document.addEventListener('click', (e) => {
        if (!onRhythmRoute()) return
        const menu = main().querySelector('[data-rt-fab-menu]')
        if (menu && !menu.hidden && !(e.target && e.target.closest && e.target.closest('.rt-sync-fab'))) {
          menu.hidden = true
          const tg = main().querySelector('[data-rt-fab-toggle]')
          if (tg) tg.setAttribute('aria-expanded', 'false')
        }
      })
    }
  }

  function bindRhythmEvents(host) {
    const rs = getRtStore()
    if (!rs) return
    const st = stEng()
    const keepDetails = () => {
    const sd = host.querySelector('[data-rt-set-details]')
    const pd = host.querySelector('[data-rt-pool-details]')
    if (sd) rtUi.settingsOpen = !!sd.open
    if (pd) rtUi.poolDetailsOpen = !!pd.open
    host.querySelectorAll('[data-rt-fold]').forEach((d) => { rtUi.folds[d.getAttribute('data-rt-fold')] = !!d.open })
  }
  host.querySelectorAll('[data-rt-fold]').forEach((d) => {
    d.addEventListener('toggle', () => { rtUi.folds[d.getAttribute('data-rt-fold')] = !!d.open })
  })
  const sd = host.querySelector('[data-rt-set-details]')
  const pd = host.querySelector('[data-rt-pool-details]')
  if (sd) sd.addEventListener('toggle', () => { rtUi.settingsOpen = !!sd.open })
  if (pd) pd.addEventListener('toggle', () => { rtUi.poolDetailsOpen = !!pd.open })

  host.querySelectorAll('[data-rt-rhythm-help]').forEach((b) => {
    b.onclick = () => {
      const up = upPages(), kind = b.getAttribute('data-rt-rhythm-help')
      if (!up) return
      if (kind === 'sleep' && up.sleepGuideHtml) openDrawer('作息与睡前节律 · 口径说明', up.sleepGuideHtml(rs.settings()))
      else if (kind === 'week' && up.weekGuideHtml) openDrawer('每周节奏对比 · 口径说明', up.weekGuideHtml())
    }
  })

    // 打卡日历月份切换（同步驱动下方蓄水池与月度独立结算，保留按钮焦点）
    const todayMonth = st.dayKeyOf(Date.now()).slice(0, 7)
    host.querySelectorAll('[data-rt-cal-month]').forEach((b) => {
      b.onclick = () => {
        const delta = Number(b.getAttribute('data-rt-cal-month')) || 0
        let next = st.shiftMonthKey(rtUi.currentViewMonth || todayMonth, delta)
        if (next > todayMonth) next = todayMonth
        keepDetails()
        rtUi.monthKey = next
        rtPaint()
        const nb = host.querySelector('[data-rt-cal-month="' + delta + '"]:not(:disabled)')
        if (nb) { try { nb.focus({ preventScroll: true }) } catch (e) { nb.focus() } }
      }
    })
    host.querySelectorAll('[data-rt-cal-today]').forEach((b) => {
      b.onclick = () => {
        keepDetails()
        rtUi.monthKey = todayMonth
        rtPaint()
        const nb = host.querySelector('[data-rt-cal-month="1"]:not(:disabled)')
        if (nb) { try { nb.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
      }
    })

    // 云雨生态参考交互：无重绘更新生态动画与读数（滑块不丢焦点，水位 CSS 过渡自然流动）
    const applyPoolSim = (minutes) => {
      if (!rtUi.poolSettle) return
      const up = upPages()
      if (!up || typeof up.applyPoolVisual !== 'function') return
      const v = Math.max(0, Math.min(480, Math.round(Number(minutes) || 0)))
      rtUi.poolSimMin = v
      up.applyPoolVisual(host, st, rtUi.poolSettle, v, rtUi.poolMode || 'live', rtUi.poolVessel || undefined)
    }
    const simRange = host.querySelector('[data-rt-pool-sim]')
    if (simRange) {
      const onRange = () => {
        const v = Number(simRange.value) || 0
        rtUi.poolMode = v > 0 ? 'over' : 'live'
        applyPoolSim(v)
      }
      simRange.addEventListener('input', onRange)
      simRange.addEventListener('change', onRange)
    }
    host.querySelectorAll('[data-rt-pool-sim-add]').forEach((b) => {
      b.onclick = () => {
        const add = Number(b.getAttribute('data-rt-pool-sim-add')) || 0
        rtUi.poolMode = add === 0 ? 'live' : 'over'
        applyPoolSim(add === 0 ? 0 : rtUi.poolSimMin + add)
      }
    })
    host.querySelectorAll('[data-rt-pool-sim-reset]').forEach((b) => {
      b.onclick = () => { rtUi.poolMode = 'live'; applyPoolSim(0) }
    })
    // 三态演示页签：实时 / 结余入塘 / 超支试算
    host.querySelectorAll('[data-rt-pool-mode]').forEach((b) => {
      b.onclick = () => {
        const m = b.getAttribute('data-rt-pool-mode')
        if (!['live', 'save', 'over'].includes(m)) return
        rtUi.poolMode = m
        if (m === 'over') {
          const se = rtUi.poolSettle
          const exhaustMin = (se.today.grantMs - se.today.usedMs) / 60000
          const drawMin = Math.min(60, Math.max(30, (se.carryMs / 60000) * 0.5))
          const autoExtra = Math.min(480, Math.max(rtUi.poolSimMin || 0, Math.ceil(exhaustMin + drawMin)))
          applyPoolSim(autoExtra)
        } else {
          applyPoolSim(0)
        }
      }
    })
    // 容器切换（下方等宽小卡 + 图上点选云/流域/池塘）
    const pickVessel = (v) => {
      if (!['pool', 'cup', 'carry'].includes(v)) return
      rtUi.poolVessel = v
      applyPoolSim(rtUi.poolSimMin)
    }
    host.querySelectorAll('[data-pool-vchip]').forEach((b) => {
      b.onclick = () => pickVessel(b.getAttribute('data-pool-vchip'))
    })
    host.querySelectorAll('.rt-pool-svg [data-pool-vessel]').forEach((g) => {
      g.addEventListener('click', () => pickVessel(g.getAttribute('data-pool-vessel')))
    })
    // 「i」详情图标：口径、闭环调用与静态/动态隔离说明统一收进抽屉
    host.querySelectorAll('[data-rt-pool-help]').forEach((b) => {
      b.onclick = () => {
        const up = upPages()
        if (!up || typeof up.poolGuideHtml !== 'function') return
        openDrawer('低洼积水生态 · 口径与闭环说明', up.poolGuideHtml(rtUi.poolSettle, rs.settings(), ic))
      }
    })
    // 每日正负柱悬停提示位
    const barTip = host.querySelector('[data-pool-bar-tip]')
    if (barTip) {
      const defaultTip = barTip.textContent
      host.querySelectorAll('.pool-bar-col[data-bar-tip]').forEach((col) => {
        col.addEventListener('mouseenter', () => { barTip.textContent = col.getAttribute('data-bar-tip') })
        col.addEventListener('focus', () => { barTip.textContent = col.getAttribute('data-bar-tip') })
        col.addEventListener('mouseleave', () => { barTip.textContent = defaultTip })
        col.addEventListener('blur', () => { barTip.textContent = defaultTip })
      })
    }
    host.querySelectorAll('[data-rt-pool-recalc]').forEach((b) => {
      b.onclick = () => {
        if (rs.removePoolSnap) rs.removePoolSnap(st.dayKeyOf(Date.now()))
        toast('已按「剩余云量 ÷ 剩余天数」重新计算今日降水')
        rtPaint()
      }
    })

    host.querySelectorAll('[data-rt-metric]').forEach((b) => {
      b.onclick = () => { rs.saveSettings({ metric: b.getAttribute('data-rt-metric') }); rtPaint() }
    })
    host.querySelectorAll('[data-rt-range]').forEach((b) => {
      b.onclick = () => {
        const v = Number(b.getAttribute('data-rt-range'))
        rtUi.rangeDays = v === 30 ? 30 : v === 7 ? 7 : 14
        rtPaint()
      }
    })
    host.querySelectorAll('[data-rt-open-anchor]').forEach((b) => {
      b.onclick = () => { keepDetails(); rtOpenAnchor(b.getAttribute('data-date')) }
    })
    host.querySelectorAll('[data-rt-day]').forEach((b) => {
      b.onclick = () => { keepDetails(); rtOpenDay(b.getAttribute('data-rt-day')) }
    })
    host.querySelectorAll('[data-rt-checkin]').forEach((b) => {
      b.onclick = () => {
        const todayKey = st.dayKeyOf(Date.now())
        const cur = rs.checkins()[todayKey]
        if (cur && (cur.status === 'done' || cur.status === 'skip')) { rs.setManualCheckIn(todayKey, null, Date.now()); toast('已撤销手动记录，回到自动判定') }
        else { rs.setManualCheckIn(todayKey, 'done', Date.now()); toast('已为今天手动打卡') }
        rtPaint()
      }
    })
    host.querySelectorAll('[data-rt-perm]').forEach((b) => {
      b.onclick = async () => {
        try {
          const r = await window.HLBUsage.openUsagePermission()
          toast(r && r.opened ? '在列表里找到「高亮块」并开启使用情况访问，返回后本页会自动刷新授权状态' : '未能直接跳转，请到 系统设置 → 应用管理 → 特殊权限 → 使用情况访问 手动开启')
        } catch (e) { toast('跳转失败，请手动到系统设置开启「使用情况访问」') }
      }
    })
    host.querySelectorAll('[data-rt-open-xiaomi]').forEach((b) => {
      b.onclick = async () => {
        try {
          const r = await window.HLBUsage.openXiaomiScreenTime()
          toast(r && r.opened ? '已尝试打开小米屏幕使用时间：记下今日小时/分钟，回来点「填小米时长校准」' : '这台 ROM 未能直达小米组件，请到 设置 → 屏幕使用时长 / 健康使用手机 查看后填数')
        } catch (e) { toast('请手动到 设置 → 屏幕使用时长 / 健康使用手机 查看今日时长') }
      }
    })
    host.querySelectorAll('[data-rt-sync]').forEach((b) => { b.onclick = () => rtSyncEvents({ evDays: 7 }) })
    host.querySelectorAll('[data-rt-sync-30]').forEach((b) => { b.onclick = () => rtSyncEvents({ evDays: 30 }) })

    // 侧边悬浮渐进披露菜单：点圆钮展开/收起，点菜单项执行后自动收起
    const fabMenu = host.querySelector('[data-rt-fab-menu]')
    const fabToggle = host.querySelector('[data-rt-fab-toggle]')
    if (fabMenu && fabToggle) {
      fabToggle.onclick = (e) => {
        e.stopPropagation()
        const nextOpen = fabMenu.hidden
        fabMenu.hidden = !nextOpen
        fabToggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false')
      }
      fabMenu.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('button')) {
          fabMenu.hidden = true
          fabToggle.setAttribute('aria-expanded', 'false')
        }
      })
    }

    const openSrcGuide = () => {
      const up = upPages()
      if (!up || typeof up.srcGuideHtml !== 'function') return
      openDrawer('数据同步与校准说明', up.srcGuideHtml({
        meta: rs.meta(), perm: rtUi.perm,
        nativeAvailable: !!(window.HLBUsage && typeof window.HLBUsage.queryNetworkStats === 'function'),
        settings: rs.settings(), days: rs.days(), anchors: rs.anchors(),
      }, { ic }))
      const db = $('drawer-body')
      if (!db) return
      db.querySelectorAll('[data-rt-toggle-calib]').forEach((b) => {
        b.onclick = () => {
          const cur = rs.settings().calibMode
          rs.saveSettings({ calibMode: cur === 'off' ? 'auto-offset' : 'off' })
          rtPaint()
          openSrcGuide()
        }
      })
      db.querySelectorAll('[data-rt-open-anchor]').forEach((b) => {
        b.onclick = () => { closeDrawer(); rtOpenAnchor(st.dayKeyOf(Date.now())) }
      })
      db.querySelectorAll('[data-rt-perm]').forEach((b) => {
        b.onclick = async () => {
          closeDrawer()
          try { await window.HLBUsage.openUsagePermission(); toast('开启「高亮块」的使用情况访问后返回，本页会自动同步') } catch (e) { toast('请手动到系统设置开启使用情况访问') }
        }
      })
      db.querySelectorAll('[data-rt-open-xiaomi]').forEach((b) => {
        b.onclick = async () => {
          try { const r = await window.HLBUsage.openXiaomiScreenTime(); toast(r && r.opened ? '已打开小米屏幕使用时间' : '未直达小米组件，请到系统设置查看') } catch (e) { toast('请手动到设置查看屏幕使用时长') }
        }
      })
      db.querySelectorAll('[data-rt-pick-file]').forEach((b) => {
        b.onclick = () => { closeDrawer(); const fi = $('rt-file-input'); if (fi) fi.click() }
      })
    }
    host.querySelectorAll('[data-rt-src-help]').forEach((b) => { b.onclick = openSrcGuide })

    // 健康目标（小时输入 → 分钟落库）
    host.querySelectorAll('[data-rt-goal-help]').forEach((b) => {
      b.onclick = () => { const up = upPages(); openDrawer('健康目标口径说明', up && up.goalGuideHtml ? up.goalGuideHtml(rs.settings()) : '') }
    })
    host.querySelectorAll('[data-rt-goal-hour]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.getAttribute('data-rt-goal-hour')
        const h = Number(el.value)
        if (!key || !Number.isFinite(h) || h <= 0) { toast('请输入有效的目标小时数'); rtPaint(); return }
        rs.saveSettings({ [key]: Math.round(h * 60) })
        toast(key === 'monthGoalMin' ? '已更新每月健康总目标' : '已更新每日目标（同步调整打卡标准）')
        rtPaint()
      })
    })

    // 流量双卡：预算切换、7/30 天趋势切换、i 口径抽屉
    const netMod = (window.HL && window.HL.netStats) || null
    const ns = getNetStore()
    host.querySelectorAll('[data-net-budget]').forEach((b) => {
      b.onclick = () => {
        if (!netMod || !ns) return
        const g = Number(b.getAttribute('data-net-budget')) || 3
        ns.saveSettings({ dailyBudgetBytes: g * netMod.GB })
        toast(`流量每日预算已设为 ${g} GB`)
        rtPaint()
      }
    })
    host.querySelectorAll('[data-net-range]').forEach((b) => {
      b.onclick = () => { rtUi.netRangeDays = Number(b.getAttribute('data-net-range')) === 30 ? 30 : 7; rtPaint() }
    })
    host.querySelectorAll('[data-net-billing]').forEach((el) => {
      el.onchange = () => {
        if (!ns) return
        const day = Math.max(1, Math.min(28, Math.round(Number(el.value) || 1)))
        ns.saveSettings({ billingDay: day })
        toast(`流量账期已设为每月 ${day} 号起算`)
        rtPaint()
      }
    })
    host.querySelectorAll('[data-net-help]').forEach((b) => {
      b.onclick = () => {
        if (!netMod) return
        const nm = netMod.buildNetModel({ settings: ns ? ns.settings() : null, days: ns ? ns.days() : {}, updatedAt: ns ? ns.meta().updatedAt : 0 })
        openDrawer('流量健康 · 统计口径说明', netMod.netGuideHtml(nm))
        const db = $('drawer-body')
        const sysBtn = db && db.querySelector('[data-net-open-sys]')
        if (sysBtn) sysBtn.onclick = async () => {
          try {
            const U = window.HLBUsage
            if (U && typeof U.openNetworkUsage === 'function') {
              const r = await U.openNetworkUsage()
              if (r && r.opened) return
            }
            toast('当前环境无法直达系统流量页，请到 设置 → 流量使用情况 查看')
          } catch (e) { toast('请到 系统设置 → 流量使用情况 查看') }
        }
      }
    })

    host.querySelectorAll('[data-rt-pick-file]').forEach((b) => { b.onclick = () => { keepDetails(); const fi = $('rt-file-input'); if (fi) fi.click() } })
    const fi = $('rt-file-input')
    if (fi) fi.onchange = () => { const f = fi.files && fi.files[0]; fi.value = ''; rtHandleImportFile(f) }

    host.querySelectorAll('[data-rt-exempt]').forEach((b) => {
      b.onclick = () => {
        const pkg = b.getAttribute('data-rt-exempt')
        if (!pkg) return
        const list = (rs.settings().exemptPackages || []).slice()
        const idx = list.indexOf(pkg)
        if (idx >= 0) list.splice(idx, 1); else list.push(pkg)
        rs.saveSettings({ exemptPackages: list })
        rtPaint()
      }
    })
    const addEx = host.querySelector('[data-rt-add-exempt]')
    if (addEx) {
      addEx.onclick = () => {
        const inp = $('rt-exempt-input')
        const v = inp ? String(inp.value || '').trim() : ''
        if (!v || /\s/.test(v)) { toast('请输入不含空格的应用包名（如 com.miui.notes）') ; return }
        const list = (rs.settings().exemptPackages || []).slice()
        if (list.indexOf(v) < 0) list.push(v)
        rs.saveSettings({ exemptPackages: list })
        rtPaint()
        toast('已加入豁免应用')
      }
    }

    host.querySelectorAll('[data-rt-set]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.getAttribute('data-rt-set')
        if (!key) return
        let val = el.value
        if (el.type === 'checkbox') val = el.checked
        else if (el.type === 'number') val = Number(el.value)
        if (key.indexOf('pool') !== 0) rtUi.settingsOpen = true
        else keepDetails()
        rs.saveSettings({ [key]: val })
        if (key.indexOf('pool') === 0 && rs.removePoolSnap) {
          rs.removePoolSnap(st.dayKeyOf(Date.now())) // 参数调整后重算一次今日快照，之后当天继续保持固定
          toast('已更新蓄水池参数并重算今日放水快照')
        }
        rtPaint()
      })
    })

    const exBtn = host.querySelector('[data-rt-export]')
    if (exBtn) exBtn.onclick = () => {
      downloadText('屏幕节律备份-' + st.dayKeyOf(Date.now()) + '.json', rs.exportText(), 'application/json;charset=utf-8')
      toast('已导出屏幕节律独立备份 JSON')
    }
    const rsBtn = host.querySelector('[data-rt-restore]')
    const rbInp = $('rt-backup-input')
    if (rsBtn && rbInp) rsBtn.onclick = () => rbInp.click()
    if (rbInp) rbInp.onchange = () => { const f = rbInp.files && rbInp.files[0]; rbInp.value = ''; rtOpenImportConfirm(f) }
    const clrBtn = host.querySelector('[data-rt-clear]')
    if (clrBtn) clrBtn.onclick = () => {
      openDrawer('清空屏幕节律数据', `<div class="rt-day-detail">
        <p class="rt-note">会清除本机保存的全部屏幕事件汇总、小米锚点、打卡记录与节律自定义设置（不影响高亮块快照、收藏和闪念）。建议先「导出 JSON 备份」。</p>
        <div class="rt-acts">
          <button type="button" class="mini" data-rt-clear-ok="1">确认清空</button>
          <button type="button" class="mini" data-close="1">取消</button>
        </div></div>`)
      const ok = $('drawer-body') && $('drawer-body').querySelector('[data-rt-clear-ok]')
      if (ok) ok.onclick = () => { rs.clearAll(); closeDrawer(); rtPaint(); toast('屏幕节律本机数据已清空') }
    }
  }

  function renderSettings() {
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

    $('set-back').onclick = () => { location.hash = '#/' + S.tab }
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

  // 清掉 App 自己的全部本机数据（localStorage + IndexedDB），镜像目录不碰
  async function clearLocalData() {
    if (!window.localStorage) return
    try { await store.clearAll() } catch { /* 单个清理失败也继续 */ }
    try {
      const keys = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && (k.startsWith('hl-') || k.startsWith('hlb:'))) keys.push(k)
      }
      keys.forEach((k) => localStorage.removeItem(k))
      S.updLatest = null           // 更新流水（hlb:updates）也一起清了，内存缓存同步失效
    } catch { /* 隐私模式等：忽略 */ }
    // P2-4：句柄库（hlb-handles）也是本机数据，以前「清除」后下次启动还会自动读同一目录
    try {
      if (window.indexedDB) indexedDB.deleteDatabase(IDB_NAME)
    } catch { /* 忽略 */ }
    dirHandle = null; fileHandle = null; lastHandle = null
  }

  /* -------------------------------------------------- Android 桥接（SAF 目录授权 + 桌面小组件） */
  // 仅在 Capacitor 外壳（安卓 App）里生效；浏览器/PWA 下 isAndroid() 永远 false。
  function isAndroid() {
    return !!(window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Snapshot)
  }

  // 移动端浏览器（非 Capacitor 壳）：PWA 装到手机上时 UA 命中这里。
  // 用途：区分引导文案与可选入口——手机浏览器没有目录选择器，只能选单个文件。
  function isMobileBrowser() {
    if (isAndroid()) return false
    const ua = navigator.userAgent || ''
    if (/Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(ua)) return true
    return navigator.maxTouchPoints > 1 && !!window.matchMedia && window.matchMedia('(pointer:coarse)').matches
  }

  // 把高亮总览推给原生小组件（Web 端已解析好 snapshot，无需原生再解析）。
  function androidPushWidget() {
    if (!isAndroid() || !S.snap) return
    try {
      const todayKey = views.dayKey(Date.now())
      const today = (S.snap.blocks || []).filter((b) => views.dayKey(views.blockCreatedAt(b)) === todayKey).length
      Capacitor.Plugins.Widget.update({
        total: (S.snap.blocks || []).length,
        docs: Array.isArray(S.snap.docs) ? S.snap.docs.length : 0,
        today,
        vaultName: S.snap.vaultName || '',
        generatedAt: S.snap.generatedAt || 0,
      })
    } catch (e) { /* 小组件失败不影响主体验 */ }
  }

  /**
   * 原生壳读快照：主快照解析失败时自动回退「snapshot.prev.json」，
   * 两份都坏则进「离线包待重新导出」空态（CodeBuddy 建议，2026-10-18 定）。
   * 全程只读：只读镜像，绝不写回。
   */
  /**
   * 原生壳读快照：主快照解析失败时自动回退「snapshot.prev.json」，
   * 两份都坏则进「离线包待重新导出」空态（CodeBuddy 建议，2026-10-18 定）。
   * 全程只读：只读镜像，绝不写回。
   *
   * v38：原生现在会把「为什么没找到」带回来（reason / hits / dirs 样本），
   * 以前一律显示「授权目录里没找到 snapshot.json」——
   * 用户明明手机里有镜像，却被这句话堵住，也没法查是哪一层出的问题。
   */
  const MIRROR_REASON = {
    'no-permission': '还没有授权仓库目录：点「选择仓库目录」，选 Obsidian 库根（里面应有「高亮块镜像」文件夹）',
    'permission-lost': '目录授权失效了（换手机、清理过 App 数据、或系统里撤销了权限）：请重新选一次仓库目录',
    'not-found': '这个目录里没有找到「高亮块镜像/snapshot.json」',
    'read-failed': '找到了 snapshot.json，但读不出来（可能正被 Obsidian 写入，或文件被别的程序占用）',
    'json-failed': '读到了 snapshot.json，但不是合法的 JSON（导出可能被中断）',
    'empty': 'snapshot.json 是空的（0 字节）',
  }

  function mirrorReasonText(r) {
    const k = (r && r.reason) || ''
    let t = MIRROR_REASON[k] || '授权目录里没找到可用的镜像'
    const d = (r && r.dirs) || []
    if (k === 'not-found' && d.length) {
      t += `。当前目录是「${r.dirName || '未知'}」，它下面有：${d.slice(0, 12).join(' / ')}${d.length > 12 ? ' …' : ''}`
    }
    return t
  }

  async function nativeIngest(quiet) {
    if (!isAndroid()) return false
    try {
      const r = await Capacitor.Plugins.Snapshot.loadSnapshot()
      if (!r || !r.found || !r.json) {
        S.mirrorDiag = {
          at: Date.now(),
          reason: (r && r.reason) || 'not-found',
          dirName: (r && r.dirName) || S.nativeDir || '',
          hits: (r && r.hits) || 0,
          dirs: (r && r.dirs) || [],
          scanned: (r && r.scanned) || 0,
        }
        // 插件原子写期间（旧文件改名 prev → 新文件顶上）主快照会短暂不存在，
        // 这时不该报「没找到」，先拿上一版顶上
        try {
          const p = await Capacitor.Plugins.Snapshot.loadPrev()
          if (p && p.found && p.json) {
            S.mirrorDiag = null
            return ingestWithPrev(null, p.json, p.name || 'snapshot.prev.json')
          }
        } catch (e) { /* 没有上一版，交给下面的提示 */ }
        const why = mirrorReasonText(S.mirrorDiag)
        S.reasons = [why]
        if (!quiet) toast(why, 4200)
        // 有数据时别打断当前阅读；没数据时立刻把「为什么空」画出来
        if (!S.snap) render()
        return false
      }
      S.mirrorDiag = null
      let prevText = null
      if (!contract.validateText(r.json).ok) {
        try {
          const p = await Capacitor.Plugins.Snapshot.loadPrev()
          if (p && p.found && p.json) prevText = p.json
        } catch (e) { /* 没有上一版就交给空态 */ }
      }
      return ingestWithPrev(r.json, prevText, r.name || 'snapshot.json')
    } catch (e) {
      const msg = '读取镜像失败：' + ((e && e.message) || e)
      S.reasons = [msg]
      if (!quiet) toast(msg, 4200)
      if (!S.snap) render()
      return false
    }
  }

  /** 重新扫描已授权的仓库目录，把最新镜像读进来（原生壳专用，零交互） */
  async function androidRescan(quiet) {
    if (!isAndroid()) return false
    try {
      const st = await Capacitor.Plugins.Snapshot.getState()
    if (!st || !st.authorized) {
      S.mirrorDiag = { at: Date.now(), reason: 'no-permission', dirName: (st && st.dirName) || '', hits: 0, dirs: [] }
      S.reasons = [mirrorReasonText(S.mirrorDiag)]
      if (!quiet) {
        toast(MIRROR_REASON['no-permission'], 4000)
        androidPick()
      }
      if (!S.snap) render()
      return false
    }
      if (st.dirName) S.nativeDir = st.dirName
      const ok = await nativeIngest(true)
      if (ok && !quiet) toast('已重新扫描「' + (S.nativeDir || '仓库目录') + '」并载入最新镜像')
      return ok
    } catch (e) {
      if (!quiet) toast('扫描失败：' + ((e && e.message) || e))
      return false
    }
  }

  /** 切回前台静默重读：20s 节流，失败不打扰；文案承诺的「切回前台自动重扫」在这里兑现（P2-5） */
  let lastFgRescan = 0
  async function foregroundRescan() {
    if (Date.now() - lastFgRescan < 20000) return
    lastFgRescan = Date.now()
    if (S.readOnly) return
    try {
      if (isAndroid()) { await androidRescan(true); return }
      if (hasDirPicker()) {
        await autoResumeDir(true)
        if (S.authPending) renderStatus()
        return
      }
      const fh = fileHandle || lastHandle
      if (fh) {
        const text = await readFile(await fh.getFile())
        ingestText(text, 'snapshot.json', false)
      }
    } catch { /* 权限被回收等：保持现状，等用户点刷新 */ }
  }

  async function androidLoadAuthorized() {
    try {
      const st = await Capacitor.Plugins.Snapshot.getState()
      if (st && st.dirName) S.nativeDir = st.dirName
      if (st && st.authorized) {
        const ok = await nativeIngest(true)
        if (ok) toast('已从「' + (st.dirName || '仓库目录') + '」载入快照')
        return
      }
      // 没授权也要把「为什么空」写出来：以前这里直接 return，
      // 用户看到的是通用空态，以为 App 有 bug（v38）
      S.mirrorDiag = { at: Date.now(), reason: 'no-permission', dirName: (st && st.dirName) || '', hits: 0, dirs: [] }
      if (!S.snap) {
        S.reasons = [MIRROR_REASON['no-permission']]
        render()
      }
    } catch (e) { /* 忽略，交给空状态引导 */ }
  }

  async function androidPick() {
    try {
      const p = await Capacitor.Plugins.Snapshot.pickDirectory()
      if (p && p.dirName) S.nativeDir = p.dirName
      await nativeIngest(false)
    } catch (e) {
      if (!(e && e.message === 'canceled')) toast('选择目录失败：' + (e && e.message || e))
    }
  }

  /* ------------------------------------------------------------ 启动 */

  /* ------------------------------------------------------------ 首次引导（v38） */

  /**
   * 只在第一次有数据时出现一次，教三件事：
   *   ① 数据是「只读镜像」不是云同步 → 所以会有「怎么更新」的疑问
   *   ② 卡片能点什么（展开 / 更多动作）
   *   ③ 导航分四组 + 顶栏那行字能看镜像状态
   * 看过 / 点跳过都记 localStorage，换快照不再打扰；`?noguide=1` 可完全跳过（验收用）。
   */
  const GUIDE_KEY = 'hlb-guide:v1'
  const GUIDE_STEPS = [
    {
      icon: 'window',
      title: '这里的卡片，来自你的 Obsidian',
      body: 'App 只<b>读</b>仓库里的 <b>高亮块镜像/snapshot.json</b>，不改、不删、也不写回。<br>想让它变新：回 Obsidian 跑一次「<b>导出离线阅读包</b>」，再回来点右上角<b>刷新</b>。',
    },
    {
      icon: 'pointer',
      title: '点一下卡片就能看全文',
      body: '卡片右上角的按钮能<b>复制正文</b>、<b>加进写作区</b>、<b>标喜欢</b>；正文被截断时右下会出现「<b>展开全文</b>」。<br>顶栏「<b>⋯</b>」里还有翻阅、日历、统计、闪念。',
    },
    {
      icon: 'compass',
      title: '导航按「你要干什么」分四组',
      body: '导航栏分 <b>浏览 / 检索 / 产出 / 我的</b>；标签树可以一层层展开，勾选框才是筛选。<br>顶栏那行「<b>时间 · 块数</b>」点一下，能看到<b>镜像状态与同步诊断</b>。',
    },
  ]

  function guideSeen() {
    try { return localStorage.getItem(GUIDE_KEY) === '1' } catch (e) { return true }
  }
  function markGuideSeen() {
    try { localStorage.setItem(GUIDE_KEY, '1') } catch (e) { /* 隐私模式：不记也没关系 */ }
  }

  let guideIdx = 0
  let guideTimer = 0

  function maybeGuide(delay) {
    if (guideSeen() || !S.snap) return
    if (/[?&]noguide=1/.test(location.search || '')) return
    clearTimeout(guideTimer)
    guideTimer = setTimeout(showGuide, delay == null ? 600 : delay)
  }

  function showGuide() {
    if (guideSeen() || $('guide')) return
    guideIdx = 0
    const el = document.createElement('div')
    el.id = 'guide'
    el.className = 'guide'
    document.body.appendChild(el)
    paintGuide()
  }

  function paintGuide() {
    const el = $('guide')
    if (!el) return
    const s = GUIDE_STEPS[guideIdx]
    const last = guideIdx === GUIDE_STEPS.length - 1
    el.innerHTML = `
      <div class="gd-mask"></div>
      <div class="gd-card" role="dialog" aria-modal="true" aria-label="上手引导">
        <button class="gd-x" aria-label="关闭引导">${ic('close')}</button>
        <div class="gd-ico" aria-hidden="true">${ic(s.icon)}</div>
        <h3>${s.title}</h3>
        <p>${s.body}</p>
        <div class="gd-foot">
          <span class="gd-dots">${GUIDE_STEPS.map((_, i) => `<i class="${i === guideIdx ? 'on' : ''}"></i>`).join('')}</span>
          <span class="gd-acts">
            <button class="gd-skip">${last ? '' : '跳过'}</button>
            <button class="gd-next">${last ? '开始用' : '下一步'}</button>
          </span>
        </div>
      </div>`
    el.querySelector('.gd-mask').onclick = closeGuide
    el.querySelector('.gd-x').onclick = closeGuide
    const sk = el.querySelector('.gd-skip')
    if (sk) sk.onclick = closeGuide
    el.querySelector('.gd-next').onclick = () => {
      if (guideIdx < GUIDE_STEPS.length - 1) { guideIdx++; paintGuide(); return }
      closeGuide()
    }
  }

  function closeGuide() {
    const el = $('guide')
    if (el) el.remove()
    markGuideSeen()
  }

  /**
   * 电脑上预览手机布局：`?frame=1`。
   * 把 topbar / main / 抽屉 / toast 收进一个 400px 宽、自带滚动的「手机框」里，
   * 不用把 App 装到手机上也能看真实移动端效果。
   * 真机（<520px）下框自动全屏，与普通打开完全一致。
   */
  function setupPhoneFrame() {
    if (!/[?&]frame=1/.test(location.search || '')) return
    try {
      document.documentElement.classList.add('fx')
      const body = document.body
      const topbar = $('topbar'), mainEl = main()
      const ph = document.createElement('div'); ph.id = 'phone'
      const sc = document.createElement('div'); sc.id = 'pscroll'
      const kids = Array.from(body.children)
      ph.appendChild(topbar)
      sc.appendChild(mainEl)
      for (const n of kids) { if (n !== topbar && n !== mainEl) ph.appendChild(n) }
      ph.appendChild(sc)
      body.appendChild(ph)
    } catch { /* 框预览失败不影响正常使用 */ }
  }

  /** 大快照解析前的一帧骨架：告诉用户「在读」，而不是白屏 */
  function renderBootingSkeleton() {
    const m = main()
    if (!m) return
    const one = '<div class="bsk-c"><i></i><i></i><i class="s"></i></div>'
    m.innerHTML = `<div class="bsk"><div class="bsk-tip">正在读本机副本…</div>${one}${one}${one}${one}</div>`
  }

  /** 静态 HTML 里的图标占位槽：<i class="i-slot" data-icon="list"></i>
   *  入口页只有骨架、没有构建步骤，图标统一在启动时填一次，之后按主题继承颜色。 */
  function paintIconSlots(root) {
    const scope = root || document
    scope.querySelectorAll('.i-slot[data-icon]').forEach((el) => {
      const k = el.getAttribute('data-icon')
      if (el.getAttribute('data-painted') === k) return
      el.innerHTML = ic(k)
      el.setAttribute('data-painted', k)
    })
  }

  async function boot() {
    setupPhoneFrame()
    syncMobileShell()
    applySettings()
    paintIconSlots()
    // 更新流水的最新一条进内存：状态条每次渲染都要用，不能每次都去 parse localStorage
    S.updLatest = store.loadUpdates()[0] || null
    // 宽窄屏切换：宽屏侧栏常驻，内容要跟着刷新
    if (typeof matchMedia === 'function') {
      const navMq = matchMedia('(min-width:921px)')
      if (navMq.addEventListener) navMq.addEventListener('change', () => renderTagDrawerIfOpen())
      const mobMq = matchMedia(MOB_Q)
      const onMobChange = () => {
        syncMobileShell()
        if (!isMobileShell()) document.body.classList.remove('msearch-open')
        syncTopbarVar()
        syncMobileNav()
        applyMobileDrawerSeg()
      }
      if (mobMq.addEventListener) mobMq.addEventListener('change', onMobChange)
    }
    window.addEventListener('resize', syncTopbarVar)
    // 日历默认落在当月（每次打开重置，不持久化）
    if (!S.calYm) {
      const d = new Date()
      S.calYm = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    }
    $('scope').innerHTML = views.SEARCH_SCOPES.map((s) => `<option value="${s.key}">${s.label}</option>`).join('')
    $('scope').value = S.scope

    document.querySelectorAll('.tab').forEach((t) => {
      // 「⋯ 更多」没有 data-tab，走独立入口
      if (!t.hasAttribute('data-tab')) { t.onclick = openMoreTabs; return }
      t.onclick = () => {
        S.tab = t.getAttribute('data-tab')
        store.saveTab(S.tab)
        if (S.tab === 'search') searchFocusWanted = true
        go('#/' + S.tab)
      }
    })

    const q = $('q')
    let qt = null
    q.oninput = () => {
      $('q-clear').hidden = !q.value
      clearTimeout(qt)
      searchFocusWanted = true
      qt = setTimeout(() => { S.q = q.value; go('#/search') }, 180)
    }
    $('q-clear').onclick = () => { q.value = ''; S.q = ''; $('q-clear').hidden = true; render() }
    // 搜索历史（v23）：按回车 / 离开输入框才记一笔。
    // 不在每次 input 时记 —— 否则「检」「检索」「检索方」会连着留下三条半截词。
    q.onkeydown = (e) => {
      if (e.key !== 'Enter') return
      clearTimeout(qt)
      S.q = q.value
      rememberSearch(q.value)
      go('#/search')
    }
    q.onblur = () => rememberSearch(q.value)
    $('scope').onchange = () => { S.scope = $('scope').value; store.saveScope(S.scope); render() }

    $('btn-refresh').onclick = refresh
    const native = isAndroid(), mobile = !native && isMobileBrowser()
    $('btn-pick').innerHTML = '<i class="i-slot" data-icon="folder"></i>' + (native ? '换目录' : (mobile ? '换文件' : '换文件夹'))
  paintIconSlots($('btn-pick'))
    $('btn-pick').onclick = () => {
      if (native) { toast('请选择含 snapshot.json 的 Obsidian 仓库目录'); androidPick() }
      else if (mobile) { toast('选仓库根「高亮块镜像」里的 snapshot.json（可见文件夹，不是 .obsidian）'); pickFileSmart() }
      else if (hasDirPicker()) { toast('选 Obsidian 仓库根目录，自动扫描「高亮块镜像/snapshot.json」'); pickDirSmart() }
      else { toast('选择「高亮块镜像」文件夹里的 snapshot.json'); pickFileSmart() }
    }
    $('btn-tags').onclick = toggleTagNav
    $('btn-cstyle').onclick = toggleCardStyle
    $('btn-fold').onclick = toggleFold
    // 窄屏上这几个按钮只显示图标（把宽度让给数据信息），所以文案落到 title 里
    $('btn-cstyle').title = '切换卡片样式（极简 / 标准 / 精美）'
    $('btn-tags').title = '导航栏（视图 / 标签筛选）'
    $('btn-refresh').title = '重新读取镜像'
    $('btn-pick').title = '换文件夹 / 换文件'
    const bell = $('btn-bell')
    if (bell) bell.onclick = openLogDrawer
    // v3.1 移动端 App 顶栏 / 底部导航 / 抽屉分页
    const mhSearch = $('mh-search')
    if (mhSearch) mhSearch.onclick = openMobileSearch
    const mhSearchClose = $('mh-search-close')
    if (mhSearchClose) mhSearchClose.onclick = closeMobileSearch
    const mhBell = $('mh-bell')
    if (mhBell) mhBell.onclick = openLogDrawer
    const mobNavBtn = $('mob-nav-btn')
    if (mobNavBtn) mobNavBtn.onclick = toggleTagNav
    const mobnav = $('mobnav')
    if (mobnav) {
      mobnav.addEventListener('click', (e) => {
        const b = e.target.closest ? e.target.closest('button[data-mtab]') : null
        if (!b) return
        const key = b.getAttribute('data-mtab')
        if (!key) return
        // 再点一次当前主视图：回到顶部（原生 App 的常见手势语义）
        if (curViewKey() === key) {
          try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch (err) { window.scrollTo(0, 0) }
          return
        }
        S.tab = key
        store.saveTab(key)
        if (key === 'search') searchFocusWanted = true
        go('#/' + key)
      })
    }
    document.querySelectorAll('[data-mseg]').forEach((b) => {
      b.onclick = () => { msegMode = b.getAttribute('data-mseg') === 'tags' ? 'tags' : 'nav'; applyMobileDrawerSeg() }
    })
    applyMobileDrawerSeg()
    syncMobileNav()
    syncBell()

    $('pick-file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) ingestFile(f) }
    $('pick-dir').onchange = (e) => {
      const files = Array.from(e.target.files || [])
      e.target.value = ''
      const hit = files
        .filter((f) => f.name === 'snapshot.json')
        .sort((a, b) => (a.webkitRelativePath || '').length - (b.webkitRelativePath || '').length)[0]
      if (!hit) { S.permLost = false; S.reasons = ['这个文件夹里没有找到 snapshot.json']; render(); return }
      const dirOf = (p) => String(p || '').replace(/\/[^/]*$/, '')
      const prevFile = files.find((f) => f.name === 'snapshot.prev.json' && dirOf(f.webkitRelativePath) === dirOf(hit.webkitRelativePath))
      Promise.resolve()
        .then(() => readFile(hit))
        .then(async (text) => {
          const prevText = prevFile ? await readFile(prevFile) : null
          ingestWithPrev(text, prevText, hit.name)
        })
        .catch((e) => { S.reasons = ['读取失败：' + e.message]; render() })
    }

    bindCmdk()
    bindCmdkLongPress()
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        const box = $('cmdk')
        if (box && !box.hidden) closeCmdk(); else openCmdk()
      }
    }, true)

    $('drawer').addEventListener('click', (e) => { if (e.target.hasAttribute('data-close')) closeDrawer() })
    $('tagdrawer').addEventListener('click', (e) => {
      const tq = e.target.closest ? e.target.closest('[data-theme-quick]') : null
      if (tq) {
        const key = tq.getAttribute('data-theme-quick')
        const t = THEMES.find((x) => x.key === key)
        if (!t) return
        if (store.loadSettings().theme !== key) {
          store.saveSettings({ theme: key })
          applySettings()
          const r = parseHash()
          if (r.kind === 'tab' && r.tab === 'settings') renderSettings()
          toast('主题已切换为「' + t.name + '」')
        }
        // v2.7：窄屏抽屉保持打开，方便连续比较五套主题；显式关闭才收起
        return
      }
      if (e.target.hasAttribute('data-close')) closeTagDrawer()
    })

    // 引用台账是 300ms 节流写的：切走 / 后台化时那几百毫秒里的最后一条还没落盘。
    // 不补这一下，"复制完立刻切走再回来"就会少一条（用户看不到，但统计是错的）。
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { store.flushCiteLog(); return }
      foregroundRescan()
    })
    window.addEventListener('pagehide', () => store.flushCiteLog())
    window.addEventListener('beforeunload', () => store.flushCiteLog())

    document.addEventListener('keydown', (e) => {
      // v3.1：移动搜索覆盖层里的 Escape 先收搜索，不被输入框早退拦截
      if (e.key === 'Escape' && document.body.classList.contains('msearch-open')) { closeMobileSearch(); return }
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return
      const r = parseHash()
      if (e.key === 'Escape') {
        // v2.7：Escape 只关临时浮层（抽屉 / 底部面板），不改常驻侧栏折叠态
        closeDrawer()
        if (!isWideNav()) closeTagDrawer()
        return
      }
      // 「/」聚焦搜索框（桌面便利，移动端无实体键盘无影响）
      if (e.key === '/' && document.activeElement !== q) { e.preventDefault(); q.focus(); return }
      // 文档页：↑↓ / j k 逐块走（和底部位置切换器同一套动作，桌面阅读不用去点）
      if (r.kind === 'doc' && docNavItems.length &&
          (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'j' || e.key === 'k')) {
        e.preventDefault()
        const step = (e.key === 'ArrowDown' || e.key === 'j') ? 1 : -1
        docNavGo(docNavIdx + step, { smooth: true })
        return
      }
      if (r.kind === 'tab' && S.tab === 'flip' && S.order.length) {
        if (e.key === 'ArrowLeft') { goPrev() }
        else if (e.key === 'ArrowRight') { goNext() }
        else if (e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault()
          S.flipFlipped = !S.flipFlipped
          const c = $('rev-card'); if (c) c.classList.toggle('flipped', S.flipFlipped)
        } else if (e.key === 'r' || e.key === 'R') {
          const seq = flipSeq(); const cur = S.snap.blocks.find((x) => x.id === seq[S.flip])
          if (cur) markAndAdvance(cur.id)
        }
      }
    })

    /* ---------------------------------------------- 路由栈 / 返回 / 手势（v24） */

    /**
     * 为什么不再直接 addEventListener('hashchange', render)：
     * ① 详情页看完返回列表时，滚动位置应该回到原处 —— 否则一退就顶到最上面，
     *    用户得重新找到刚才看的那一条（这是「缺返回键」抱怨的真实来源）；
     * ② 安卓实体返回键需要一个统一的判断入口（__HLB_back），栈空才退出 App。
     *
     * 这里不做 pushState 自建栈：hash 本身就有历史记录，再造一层反而会和浏览器手势打架。
     */
    let lastHash = location.hash || '#/timeline'
    // 详情页"从哪来的"：跳进详情/文档前记下那个列表页 hash。
    // 不用 history.back() —— 详情里连点几张相关卡之后，back 会一层层退卡片，
    // 用户要的是"退出阅读，回到刚才的列表"，不是沿着卡片链倒车。
    let listHash = '#/timeline'
    const scrollMem = new Map()
    const parseKind = (h) => {
      const raw = String(h || '').replace(/^#\/?/, '').split('?')[0]
      const seg = raw.split('/')
      return { kind: seg[0] || 'timeline', id: seg[1] ? decodeURIComponent(seg[1]) : '' }
    }
    function onRoute() {
      scrollMem.set(lastHash, window.scrollY || 0)
      const prevFull = lastHash
      const from = parseKind(prevFull).kind
      lastHash = location.hash || '#/timeline'
      const to = parseKind(lastHash).kind
      if ((to === 'block' || to === 'doc') && from !== 'block' && from !== 'doc') listHash = prevFull
      render()
      const y = scrollMem.get(lastHash) || 0
      // 详情页从顶部开始看；列表页恢复原位
      const k = parseKind(lastHash).kind
      const target = (k === 'block' || k === 'doc') ? 0 : y
      requestAnimationFrame(() => { try { window.scrollTo(0, target) } catch { } })
    }
    window.addEventListener('hashchange', onRoute)

    // 点空白处收起折线气泡（数据点自己的 click 里有 stopPropagation，不会到这里）
    document.addEventListener('click', (e) => {
      const pop = $('ttp')
      if (!pop || pop.hidden) return
      if (e.target && e.target.closest && (e.target.closest('#ttp') || e.target.closest('.tl-hit'))) return
      hideTrendPop()
    })

    /**
     * 返回：所有"退一层"的动作都走这里（界面上的返回按钮、手势、安卓实体键）。
     * 返回 true = 我处理了；false = 真的在根上，可以让系统退出。
     */
    window.__HLB_back = function () {
      // 浮层优先：抽屉 > 命令面板 > 详情 > 非首页 tab
      const dr = $('drawer')
      if (dr && !dr.hidden) { closeDrawer(); return true }
      const td = $('tagdrawer')
      if (td && !td.hidden) { closeTagDrawer(); return true }
      const pal = $('cmdk')
      if (pal && !pal.hidden) { closeCmdk(); return true }
      // 星系星图分层退出（菜单/框选/路径/聚焦/时间轴/详情/钻取）优先于离开页面
      if (S.tab === 'galaxy' && window.HL && HL.galaxyView && HL.galaxyView.handleBack()) return true
      const k = parseKind(location.hash)
      if (k.kind === 'block' || k.kind === 'doc') {
        // 退回"进详情前那一页"，而不是 history.back()：
        // 连点相关卡之后 back 会一层层退卡片，用户要的是退出阅读回列表。
        if (listHash && listHash !== location.hash) { go(listHash); return true }
        go('#/' + (S.tab || 'timeline'))
        return true
      }
      // v1.1 频道两级：在频道内按返回先退到「我订阅的频道」列表，不直接跳出这个视图。
      if (k.kind === 'channel' && k.id) { go('#/channel'); return true }
      if (S.tab && S.tab !== 'timeline') { go('#/timeline'); return true }
      return false
    }

    /**
     * 边缘手势：左缘右滑开侧栏、右缘左滑返回。
     * 只在边缘 24px 起手才算 —— 中间滑动留给列表滚动，抢了就是事故。
     */
    let gx = 0, gy = 0, gt = 0, gEdge = 0
    document.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { gEdge = 0; return }
      const t = e.touches[0]
      gx = t.clientX; gy = t.clientY; gt = Date.now()
      const w = window.innerWidth || 0
      gEdge = gx <= 24 ? 1 : (gx >= w - 24 ? 2 : 0)
    }, { passive: true })
    document.addEventListener('touchend', (e) => {
      if (!gEdge) return
      const t = (e.changedTouches && e.changedTouches[0]) || null
      if (!t) { gEdge = 0; return }
      const dx = t.clientX - gx
      const dy = Math.abs(t.clientY - gy)
      const dt = Date.now() - gt
      const edge = gEdge
      gEdge = 0
      if (dt > 700 || dy > 46) return
      if (edge === 1 && dx > 56) { openTagDrawer(); return }
      if (edge === 2 && dx < -56) { window.__HLB_back() }
    }, { passive: true })

    // v1.0：大快照存在 IndexedDB 时这里会异步取回并填进内存缓存，
    // 后面所有同步的 loadSnapshot() 调用点不用改。
    const saved = await store.loadSnapshotAsync()
    const hadSaved = !!saved.text
    // 大快照（>800KB）解析 + 建索引是同步的，期间页面一片白。
    // 先画骨架、让出一帧再解析：用户至少知道「在读」，不是卡死。
    if (saved.text && saved.text.length > 800000) {
      renderBootingSkeleton()
      await new Promise((r) => (window.requestAnimationFrame ? requestAnimationFrame(() => requestAnimationFrame(r)) : setTimeout(r, 16)))
    }
    if (saved.text) {
      const r = contract.validateText(saved.text)
      if (r.keepPrevious && !r.ok) {
        S.reasons = r.reasons
      } else {
        S.raw = saved.text
        S.bytes = textBytes(saved.text)
        S.snap = r.snap
        S.tier = r.tier
        S.readOnly = r.readOnly
        S.from = saved.from
        S.readAt = Number(store.loadMeta().at) || 0
        pruneLikes(r.snap)
        const meta = store.loadMeta()
        S.srcName = meta.name || ''
        rebuildOrder()
        S.flip = store.loadFlipPos()
      }
    }

    // 首次打开（本机没有任何副本）→ 自动载入演示样例，避免看到空屏；
    // ?demo=1 强制载入；?nodemo=1 跳过（保留纯空态，供验收空态流程）
    const qs = location.search || ''
    if (!hadSaved && !/[?&]nodemo=1/.test(qs)) loadDemo(true)
    else if (/[?&]demo=1/.test(qs)) loadDemo(false)

    render()
    if (isAndroid()) androidLoadAuthorized()
    // 桌面：若上次授权过仓库目录/快照文件且权限仍在，静默同步最新一份
    autoResumeDir()
    // 第一次进来（本机有副本 / 自动载入样例）给一次上手引导；空态先不给，等真的读到数据
    maybeGuide(900)
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()

  // 测试钩子：回归脚本靠 WIN 调批大小/触发距离，靠 winState 看内部状态
  window.__HLB = {
    S, render, ingestText, ingestWithPrev, markBroken, parseHash, filteredBlocks,
    // v28：回归要直接验「复制草稿记账」与「筛选后重建顺序」，走按钮太绕（复制是异步回调）
    copyDraft, rebuildOrder,
    WIN, winState: () => ({ shown: win.shown, units: win.units.length, sentinel: !!win.sentinel }),
    applySettings, openCmdk, closeCmdk,
    // v38：引导 / 镜像诊断要能被回归与截图脚本直接驱动
    showGuide, closeGuide, openMirrorDrawer, mirrorProto,
    importUsageAckText, treeSvg, store, openDrawer, closeDrawer, openDraftPeek,
    openCiteSheet, closeCiteSheet, addToDraft, addToDraftRef, openDraftAnalyzeDrawer, openDraftHistoryDrawer, openDraftLibraryDrawer, openDraftFmtMenu,
  }
})()

