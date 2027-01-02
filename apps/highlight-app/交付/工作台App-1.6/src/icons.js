/**
 * icons.js —— 统一线性图标字典（纯函数，Node 里可直接测）
 *
 * 口径（见《UI重构方案》第六节）：
 *   - 24×24 viewBox，stroke 1.5，round 线帽，currentColor
 *   - 只用 path / circle / line，不引字体、不引外链
 *   - 尺寸交给 CSS（width/height = 1em），颜色继承文字色，主题切换零改动
 *
 * 两种取用方式：
 *   ic('timeline')      → 按 key
 *   ic('🕒')            → 按旧字符 / Emoji 反查（历史数据、旧 localStorage 里的 icon 字段都能就地渲染）
 * 查不到时返回转义后的原字符，保证不会渲染出空白。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { icons: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  /** key → SVG 内部图形（不含 <svg> 外壳） */
  const BODY = {
    /* ---------------- 视图 ---------------- */
    home: '<path d="M3.4 11.1 12 4l8.6 7.1"/><path d="M5.9 9.5V20h12.2V9.5"/><path d="M9.9 20v-5.3h4.2V20"/>',
    channel: '<path d="M8.7 8.7a4.7 4.7 0 0 0 0 6.6"/><path d="M5.6 5.6a9.1 9.1 0 0 0 0 12.8"/><path d="M15.3 8.7a4.7 4.7 0 0 1 0 6.6"/><path d="M18.4 5.6a9.1 9.1 0 0 1 0 12.8"/><path d="M12.7 12a.7.7 0 1 1-1.4 0 .7.7 0 0 1 1.4 0z"/>',
    timeline: '<path d="M12 20.6a8.6 8.6 0 1 0 0-17.2 8.6 8.6 0 0 0 0 17.2z"/><path d="M12 7.6V12l3.2 1.9"/>',
    flip: '<path d="M9.2 4.4h8.2a2 2 0 0 1 2 2v8.2"/><path d="M6.6 9.4h8.6a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2H6.6a2 2 0 0 1-2-2v-7.2a2 2 0 0 1 2-2z"/>',
    calendar: '<path d="M4.6 6.6h14.8v13H4.6z"/><path d="M8.2 3.9v2.7M15.8 3.9v2.7M4.6 10.4h14.8"/>',
    review: '<path d="M12 20v-7.2"/><path d="M12 12.8c0-3.3-2.4-5.6-6-5.6 0 3.3 2.4 5.6 6 5.6z"/><path d="M12 12.8c0-3.9 2.6-6.4 6.4-6.4 0 3.9-2.6 6.4-6.4 6.4z"/>',
    files: '<path d="M4 6.9a2 2 0 0 1 2-2h3.3l1.8 2.2H18a2 2 0 0 1 2 2v9.1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
    incr: '<path d="M12 3.9 20 8.1l-8 4.2L4 8.1z"/><path d="M4 12.4l8 4.2 8-4.2"/><path d="M4 16.5l8 4.2 8-4.2"/>',
    docs: '<path d="M7 4.6A1.6 1.6 0 0 1 8.6 3H14l4.4 4.4v12.1A1.6 1.6 0 0 1 16.8 21H8.6A1.6 1.6 0 0 1 7 19.4z"/><path d="M13.6 3v5h4.8"/><path d="M9.9 13h4.8M9.9 16.4h3.3"/>',
    search: '<path d="M10.9 17.7a6.9 6.9 0 1 0 0-13.8 6.9 6.9 0 0 0 0 13.8z"/><path d="M15.9 15.9 20.4 20.4"/>',
    like: '<path d="M12 20.1S4.6 15.6 4.6 10.8A4.3 4.3 0 0 1 12 8a4.3 4.3 0 0 1 7.4 2.8c0 4.8-7.4 9.3-7.4 9.3z"/>',
    archive: '<path d="M3.6 4.9h16.8v3.6H3.6z"/><path d="M5 8.5v10.4a1.6 1.6 0 0 0 1.6 1.6h10.8a1.6 1.6 0 0 0 1.6-1.6V8.5"/><path d="M10.1 12.9h3.8"/>',
    draft: '<path d="M4.6 19.4h14.8"/><path d="M14.9 5.2l3.5 3.5-8.8 8.8-4.4 1 1-4.4z"/>',
    note: '<path d="M5.2 18.9l1-4.4L15.6 5.1a1.7 1.7 0 0 1 2.4 0l1.4 1.4a1.7 1.7 0 0 1 0 2.4L9.6 18.3z"/><path d="M13.9 6.8l3.3 3.3"/>',
    reply: '<path d="M6.8 4.4h10.4a2 2 0 0 1 2 2v6.6a2 2 0 0 1-2 2H9.9l-4.3 3.3v-3.3H6.8a2 2 0 0 1-2-2V6.4a2 2 0 0 1 2-2z"/>',
    stats: '<path d="M4.4 19.6h15.2"/><path d="M8 19.6v-7.8M12 19.6v-13M16 19.6v-4.9"/>',
    grow: '<path d="M11.4 3.8l1.6 4.4 4.4 1.6-4.4 1.6-1.6 4.4-1.6-4.4L5.4 9.8l4.4-1.6z"/><path d="M17.6 15.6l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    updates: '<path d="M19.6 12a7.6 7.6 0 1 1-2.3-5.4"/><path d="M19.9 4.4v4.3h-4.3"/><path d="M12 9.3v4.1M12 15.6h.01"/>',
    health: '<path d="M3.8 12.6h3.3l2-4.8 3.2 9.4 2.2-6 1.4 3.4h4.3"/>',
    settings: '<path d="M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z"/><path d="M12 3.6v2.4M12 18v2.4M3.6 12H6M18 12h2.4M6.1 6.1l1.7 1.7M16.2 16.2l1.7 1.7M17.9 6.1l-1.7 1.7M7.8 16.2l-1.7 1.7"/>',
    block: '<path d="M8.2 4.6H5.6v14.8h2.6M15.8 4.6h2.6v14.8h-2.6"/><path d="M9.8 9.6h4.4M9.8 12.4h4.4M9.8 15.2h2.8"/>',
    doc: '<path d="M7 4.6A1.6 1.6 0 0 1 8.6 3H14l4.4 4.4v12.1A1.6 1.6 0 0 1 16.8 21H8.6A1.6 1.6 0 0 1 7 19.4z"/><path d="M13.6 3v5h4.8"/>',

    /* ---------------- 通用控件 ---------------- */
    bell: '<path d="M12 4.2a5.2 5.2 0 0 1 5.2 5.2c0 4 1.4 5.6 1.4 5.6H5.4s1.4-1.6 1.4-5.6A5.2 5.2 0 0 1 12 4.2z"/><path d="M10 18.3a2.2 2.2 0 0 0 4 0"/>',
    close: '<path d="M6.6 6.6l10.8 10.8M17.4 6.6 6.6 17.4"/>',
    'chev-up': '<path d="M6.6 14.4 12 9l5.4 5.4"/>',
    'chev-down': '<path d="M6.6 9.6 12 15l5.4-5.4"/>',
    'chev-left': '<path d="M14.4 6.6 9 12l5.4 5.4"/>',
    'chev-right': '<path d="M9.6 6.6 15 12l-5.4 5.4"/>',
    more: '<path d="M6.2 12h.01M12 12h.01M17.8 12h.01"/>',
    download: '<path d="M12 4.2v10.4"/><path d="M8.1 10.8 12 14.7l3.9-3.9"/><path d="M4.9 19.3h14.2"/>',
    upload: '<path d="M12 19.6V9.2"/><path d="M8.1 13.1 12 9.2l3.9 3.9"/><path d="M4.9 4.7h14.2"/>',
    refresh: '<path d="M19.4 12a7.4 7.4 0 1 1-2.2-5.2"/><path d="M19.7 4.6v4.2h-4.2"/>',
    filter: '<path d="M4.6 6.4h14.8l-5.7 6.7v5.3l-3.4 2v-7.3z"/>',
    check: '<path d="M5.1 12.7 9.6 17.2 18.9 7.9"/>',
    warn: '<path d="M12 4.6l8.4 14.9H3.6z"/><path d="M12 9.6v4.3M12 16.6h.01"/>',
    info: '<path d="M12 20.6a8.6 8.6 0 1 0 0-17.2 8.6 8.6 0 0 0 0 17.2z"/><path d="M12 11.2v5.1M12 8.1h.01"/>',
    lock: '<path d="M6.9 10.6h10.2v8.9H6.9z"/><path d="M9.3 10.6V8.3a2.7 2.7 0 0 1 5.4 0v2.3"/>',
    target: '<path d="M12 20.6a8.6 8.6 0 1 0 0-17.2 8.6 8.6 0 0 0 0 17.2z"/><path d="M12 16.1a4.1 4.1 0 1 0 0-8.2 4.1 4.1 0 0 0 0 8.2z"/><path d="M12 12.6a.6.6 0 1 0 0-1.2.6.6 0 0 0 0 1.2z"/>',
    sync: '<path d="M4.7 11.1A7.4 7.4 0 0 1 17 6.6"/><path d="M4.7 6.4v4.7h4.7"/><path d="M19.3 12.9A7.4 7.4 0 0 1 7 17.4"/><path d="M19.3 17.6v-4.7h-4.7"/>',
    inbox: '<path d="M4 12.6h4l1.6 2.6h4.8l1.6-2.6h4"/><path d="M4 12.6 6.2 5.6h11.6L20 12.6v5.3a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.9z"/>',
    book: '<path d="M12 6.7C9.7 5.1 6.7 4.7 4.3 5.3v12.9c2.4-.6 5.4-.2 7.7 1.4 2.3-1.6 5.3-2 7.7-1.4V5.3c-2.4-.6-5.4-.2-7.7 1.4z"/><path d="M12 6.7v12.9"/>',
    compass: '<path d="M12 20.6a8.6 8.6 0 1 0 0-17.2 8.6 8.6 0 0 0 0 17.2z"/><path d="M15.2 8.8 13.2 14 8.8 15.2 10.8 10z"/>',
    clock: '<path d="M12 20.6a8.6 8.6 0 1 0 0-17.2 8.6 8.6 0 0 0 0 17.2z"/><path d="M12 7.6V12l3.1 1.8"/>',
    pen: '<path d="M5.2 18.9l1-4.4L15.6 5.1a1.7 1.7 0 0 1 2.4 0l1.4 1.4a1.7 1.7 0 0 1 0 2.4L9.6 18.3z"/><path d="M13.9 6.8l3.3 3.3"/>',
    spark: '<path d="M11.6 3.9l1.7 4.5 4.5 1.7-4.5 1.7-1.7 4.5-1.7-4.5L5.4 10.1l4.5-1.7z"/><path d="M17.7 15.7l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z"/>',
    package: '<path d="M12 3.7 20 8v8.1l-8 4.3-8-4.3V8z"/><path d="M4.3 8 12 12.4 19.7 8"/><path d="M12 12.4v8"/>',
    link: '<path d="M10.2 13.8a3.8 3.8 0 0 1 0-5.4l2.2-2.2a3.8 3.8 0 0 1 5.4 5.4l-1.5 1.5"/><path d="M13.8 10.2a3.8 3.8 0 0 1 0 5.4l-2.2 2.2a3.8 3.8 0 0 1-5.4-5.4l1.5-1.5"/>',
    bolt: '<path d="M13.5 3.7 6.6 13h4.3l-1.2 7.3L17.4 11h-4.3z"/>',
    flame: '<path d="M12 20.5c3.2 0 5.5-2 5.5-4.9 0-3.3-3.1-5.3-4.1-8.8-1 2-1 3.5-2 4.7-.8-1.4-1-2.9-1-4.1-1.6 1.6-3.9 4.5-3.9 8.2 0 2.9 2.3 4.9 5.5 4.9z"/>',
    mountain: '<path d="M3.4 18.6 9.3 7.8l3 5.4 1.9-2.9 6.4 8.3z"/><path d="M7.6 12.4h3.4"/>',
    hourglass: '<path d="M7.4 4.3h9.2M7.4 19.7h9.2"/><path d="M8.4 4.3v3.1c0 2 3.6 3.4 3.6 4.6 0 1.2 3.6 2.6 3.6 4.6v3.1"/><path d="M15.6 4.3v3.1c0 2-3.6 3.4-3.6 4.6 0 1.2-3.6 2.6-3.6 4.6v3.1"/>',
    paragraph: '<path d="M9.4 18V6.2h4.2a3.3 3.3 0 0 1 0 6.6H9.4"/><path d="M13.6 18V6.2"/>',
    window: '<path d="M4.7 6.6h14.6v11.2H4.7z"/><path d="M4.7 10.1h14.6"/><path d="M7.3 8.3h.01"/>',
    pointer: '<path d="M9 11.2V5.8a1.6 1.6 0 0 1 3.2 0v5.4"/><path d="M12.2 10.6a1.5 1.5 0 0 1 3 0v1.6"/><path d="M15.2 11.1a1.5 1.5 0 0 1 3 0v3.4c0 3.2-2.2 5.4-5.4 5.4h-.7c-2 0-3.2-.8-4.2-2.4l-1.9-3a1.5 1.5 0 0 1 2.4-1.8L9 13.9"/>',
    palette: '<path d="M12 20.6a8.6 8.6 0 1 1 0-17.2c4.8 0 8.6 3.2 8.6 7.2 0 2.4-1.8 3.6-3.6 3.6h-1.7a1.8 1.8 0 0 0-1.3 3 1 1 0 0 1-.8 1.6z"/><path d="M8.3 9.3h.01M11 7.4h.01M14.3 8.7h.01M7.5 13.1h.01"/>',
    list: '<path d="M8.6 6.6h11M8.6 12h11M8.6 17.4h11"/><path d="M4.5 6.6h.01M4.5 12h.01M4.5 17.4h.01"/>',
    // 导航：左边一条竖轨 + 三行条目。原来的纯三横线跟 list 在 14px 下几乎分不出
    menu: '<path d="M4.5 6.2v11.6"/><path d="M9 6.6h10.5M9 12h10.5M9 17.4h10.5"/>',
    grid: '<path d="M4.6 4.6h5.8v5.8H4.6zM13.6 4.6h5.8v5.8h-5.8zM4.6 13.6h5.8v5.8H4.6zM13.6 13.6h5.8v5.8h-5.8z"/>',
    font: '<path d="M5 19 11 5l6 14"/><path d="M7.3 14.3h7.4"/>',
    folder: '<path d="M4 6.9a2 2 0 0 1 2-2h3.3l1.8 2.2H18a2 2 0 0 1 2 2v9.1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
    layers: '<path d="M12 3.9 20 8.1l-8 4.2L4 8.1z"/><path d="M4 12.4l8 4.2 8-4.2"/><path d="M4 16.5l8 4.2 8-4.2"/>',
    tag: '<path d="M4.7 12.4 12 5.1h6.3v6.3l-7.3 7.3a1.7 1.7 0 0 1-2.4 0z"/><path d="M15.3 9.4h.01"/>',
    command: '<path d="M9 6.4a2.2 2.2 0 1 0-2.2 2.2H17a2.2 2.2 0 1 0-2.2-2.2v11.2A2.2 2.2 0 1 0 17 15.4H6.8A2.2 2.2 0 1 0 9 17.6z"/>',
    star: '<path d="M12 4.2l2.4 5 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 10z"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20c.6-3.8 3.4-6 7.2-6s6.6 2.2 7.2 6"/>',
    'arrow-right': '<path d="M4.6 12h14.2"/><path d="M13.3 6.5 18.8 12l-5.5 5.5"/>',
    'arrow-left': '<path d="M19.4 12H5.2"/><path d="M10.7 6.5 5.2 12l5.5 5.5"/>',
    'arrow-up-right': '<path d="M6.6 17.4 17.4 6.6"/><path d="M8.4 6.6h9v9"/>',
    'arrow-down': '<path d="M12 4.6v14.2"/><path d="M6.5 13.3 12 18.8l5.5-5.5"/>',
    'arrow-up': '<path d="M12 19.4V5.2"/><path d="M6.5 10.7 12 5.2l5.5 5.5"/>',
    undo: '<path d="M9.2 8.4 4.8 12.8l4.4 4.4"/><path d="M4.8 12.8h9.4a5.1 5.1 0 0 1 0 10.2"/>',
    plus: '<path d="M12 5.2v13.6M5.2 12h13.6"/>',
    minus: '<path d="M5.2 12h13.6"/>',
    copy: '<path d="M9.2 9.2h9.2v9.2H9.2z"/><path d="M6 15V6h9"/>',
    dot: '<path d="M12 12.9a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8z"/>',
    sun: '<path d="M12 15.6a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2z"/><path d="M12 3.4v1.9M12 18.7v1.9M3.4 12h1.9M18.7 12h1.9M6 6l1.4 1.4M16.6 16.6 18 18M18 6l-1.4 1.4M7.4 16.6 6 18"/>',
    moon: '<path d="M19.4 14.7A7.9 7.9 0 0 1 9.3 4.6 8.3 8.3 0 1 0 19.4 14.7z"/>',
    eye: '<path d="M2.9 12S6.1 6.5 12 6.5 21.1 12 21.1 12 17.9 17.5 12 17.5 2.9 12 2.9 12z"/><path d="M12 14.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z"/>',
  }

  /** 旧字符 / Emoji → key。历史 localStorage、旧快照里的 icon 字段靠它就地渲染 */
  const ALIAS = {
    '🏠': 'home', '📡': 'channel', '🕒': 'timeline', '⏱': 'timeline', '🎴': 'flip',
    '📅': 'calendar', '🗓': 'calendar', '🗓️': 'calendar', '🌱': 'review', '📁': 'folder',
    '🗂': 'layers', '🗂️': 'layers', '📄': 'doc', '🔍': 'search', '❤': 'like', '♥': 'like',
    '❤️': 'like', '♡': 'like', '📦': 'package', '✍': 'draft', '✍️': 'draft', '✎': 'note',
    '✏': 'note', '💬': 'reply', '📊': 'stats', '✨': 'grow', '🆕': 'updates', '🩺': 'health',
    '⚙': 'settings', '⚙️': 'settings', '🎯': 'target', '🔄': 'sync', '📤': 'upload',
    '📖': 'book', '🧭': 'compass', '⏳': 'hourglass', '⚡': 'bolt', '🔗': 'link',
    '✓': 'check', '✅': 'check', '⚠': 'warn', '!': 'warn', 'ⓘ': 'info', '🔒': 'lock',
    '🪟': 'window', '👆': 'pointer', '🎨': 'palette', '文': 'font', '¶': 'paragraph',
    '☰': 'list', '▤': 'list', '▦': 'grid', '⌘': 'command', '✕': 'close', '×': 'close',
    '∧': 'chev-up', '∨': 'chev-down', '⌃': 'chev-up', '⌄': 'chev-down',
    '⋯': 'more', '…': 'more', '⧉': 'copy', '⇪': 'upload', '⬇': 'download',
    '↓': 'arrow-down', '↑': 'arrow-up', '↗': 'arrow-up-right', '↳': 'arrow-up-right',
    '←': 'arrow-left', '→': 'arrow-right', '↻': 'refresh', '↺': 'undo', '↩': 'undo',
    '●': 'dot', '·': 'dot', '★': 'star', '▸': 'chev-right', '▾': 'chev-down',
    '‹': 'chev-left', '›': 'chev-right', '☾': 'moon', '☀': 'sun', '👁': 'eye',
    /* 成就与引导里的旧字形 */
    '💗': 'like', '💞': 'like', '🌟': 'star', '📋': 'copy', '🚚': 'package',
    '🔁': 'sync', '🔥': 'flame', '🌳': 'grow', '🏔': 'mountain', '⛰': 'mountain',
    '🎉': 'spark', '🏅': 'star', '📌': 'compass', '📍': 'compass', '🧩': 'grid',
  }

  const KEYS = Object.keys(BODY)
  const SAFE = /^[a-z0-9-]+$/

  /** 传入 key 或旧字符，返回标准化 key（拿不到就返回 null） */
  function resolve(name) {
    if (!name) return null
    const s = String(name).trim()
    if (SAFE.test(s) && BODY[s]) return s
    if (ALIAS[s] && BODY[ALIAS[s]]) return ALIAS[s]
    // 「🍂 秋」这类「图标+文字」的旧写法：取首字符再查一次
    const head = Array.from(s)[0]
    if (head && head !== s && ALIAS[head]) return ALIAS[head]
    return null
  }

  function has(name) { return !!resolve(name) }

  /** 只吐 SVG 外壳 + 图形，不含任何样式属性 —— 尺寸与颜色全交给 CSS */
  function svg(name, cls) {
    const k = resolve(name)
    if (!k) return ''
    return `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${BODY[k]}</svg>`
  }

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ESC[c])

  /** 图标优先；查不到就原样吐出（转义），绝不吞内容 */
  function ic(name, cls) {
    const s = svg(name, cls)
    if (s) return s
    if (name == null || name === '') return ''
    return `<span class="i-txt">${esc(name)}</span>`
  }

  return { BODY, ALIAS, KEYS, resolve, has, svg, ic, esc }
})
