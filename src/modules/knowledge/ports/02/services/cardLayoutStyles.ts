/**
 * 知识卡片三种版式（P02 卡片样式复盘 · 2026-12-06）。
 *
 * 背景：02 早年为高亮块做过三种卡片信息布局，后来视图（浏览/flomo/侧栏）都收成了同一套
 * 通用卡片，只留 skin 改颜色不改结构。这里把版式做成可切换的三档，且要**看起来就是三种东西**：
 *
 *   classic  经典      现状：日期→标题→正文→标签→页脚，双分割线，信息最全
 *   quote    摘录签    主题色淡底 + 大字号衬线正文 + 左上大引号 + 右下署名「— 文件名」，
 *                      操作按钮默认隐身；参考微信读书分享卡 / Readwise 每日回顾卡
 *   index    索引清单  去卡片外壳的密排行：等宽小字主题 + 加粗标题 + 一行淡色摘要 +
 *                      等宽页脚，行间虚线；参考 Zettelkasten 目录页 / Things 列表
 *
 * 为什么走「注入一份 CSS + body 上的 data 属性」而不是给每张卡加 class：
 *   - 卡片有十几个调用点（浏览/flomo/侧栏/搜索/沉浸模态…），逐个传 layout 容易漏；
 *   - skin 本身就是全局注入（`#highlight-blocks-card-skins`），版式用同一套机制，切换即时生效、无需重渲染；
 *   - 版式差异是「结构 + 排序 + 字体语气」，CSS 就能表达，不必改组件树。
 *
 * 优先级说明：02 的 skin 规则带 `!important`，所以这里关键属性也用 `!important`，
 * 否则换肤后版式会被皮肤规则盖回去（实测过同样的坑：内联 border 盖掉 skin）。
 */

export type CardLayout = 'classic' | 'quote' | 'index'

export const CARD_LAYOUTS: { id: CardLayout; label: string; desc: string }[] = [
  { id: 'classic', label: '经典（默认）', desc: '日期→标题→正文→标签→页脚，双分割线，信息最全' },
  { id: 'quote', label: '摘录签', desc: '主题色淡底 + 大字号衬线正文 + 右下署名，像一张能直接发出去的书摘卡' },
  { id: 'index', label: '索引清单', desc: '去卡片外壳的密排行，等宽小字 + 一行摘要，一眼扫很多条' },
]

export const CARD_LAYOUT_STYLE_ID = 'highlight-blocks-card-layout'

export function resolveCardLayout(raw: unknown): CardLayout {
  return raw === 'quote' || raw === 'index' ? raw : 'classic'
}

/**
 * 摘录签：把「一张卡片」做成「一段被引用的话」。
 * - 底色用主题色 10% 混进背景，卡片本体不再有边框与阴影；
 * - 正文换衬线、放到 15/1.9，标题降成 12px 的引题；
 * - 左上角一个大引号（伪元素），右下角署名以「—」开头；
 * - 操作按钮默认透明，鼠标进来才出现（读的时候别被图标打扰）。
 */
const QUOTE_CSS = `
body[data-hb-layout="quote"] .highlight-block-card{background:color-mix(in srgb, var(--hb-theme-color, var(--interactive-accent)) 10%, var(--background-primary)) !important;border:none !important;border-radius:12px !important;box-shadow:none !important;margin-top:12px !important;padding-top:2px;transform:none !important}
body[data-hb-layout="quote"] .highlight-block-card::after{content:none !important}
body[data-hb-layout="quote"] .hb-card-left-bar{width:3px !important;border-radius:3px !important;box-shadow:none !important;opacity:.9}
body[data-hb-layout="quote"] .hb-card-header{background:transparent !important;border:none !important;padding:12px 20px 0 !important;justify-content:flex-start !important;gap:8px !important;position:relative}
body[data-hb-layout="quote"] .hb-card-theme-label{writing-mode:horizontal-tb !important;white-space:nowrap !important;flex:0 0 auto !important;width:auto !important;font-size:10.5px !important;letter-spacing:.14em !important;opacity:.75}
body[data-hb-layout="quote"] .hb-emoji{display:none !important}
body[data-hb-layout="quote"] .hb-card-status-badge{display:none !important}
body[data-hb-layout="quote"] .hb-card-header>div{position:absolute !important;top:6px;right:8px;opacity:0;transition:opacity .15s ease}
body[data-hb-layout="quote"] .highlight-block-card:hover .hb-card-header>div{opacity:.85}
/* 键盘 Tab 进卡片也算「进入」：否则纯键盘用户在按钮显形前根本看不到它 */
body[data-hb-layout="quote"] .highlight-block-card:focus-within .hb-card-header>div{opacity:.85}
/* 触屏没有 hover：按钮必须常显，否则复制/更多在手机上永远点不到 */
@media (hover: none), (pointer: coarse){body[data-hb-layout="quote"] .hb-card-header>div{opacity:.85 !important}}
body[data-hb-layout="quote"] .hb-card-body{display:flex !important;flex-direction:column !important;padding:2px 22px 14px 22px !important;position:relative}
/* 引文记号收到卡片右下角外沿：原来在右上会和「复制 / 更多」撞在一起，
   现在压到署名基线下方，只露上半截，不压字 */
body[data-hb-layout="quote"] .hb-card-body::after{content:"\\201D";position:absolute;right:4px;bottom:-18px;font-size:40px;line-height:1;color:color-mix(in srgb, var(--hb-theme-color, var(--interactive-accent)) 22%, transparent);font-family:Georgia,serif;pointer-events:none;user-select:none}
body[data-hb-layout="quote"] .hb-card-date{display:none !important}
body[data-hb-layout="quote"] .hb-card-title{order:1 !important;font-size:12px !important;font-weight:500 !important;line-height:1.6 !important;margin:0 0 6px !important;color:var(--text-muted) !important;letter-spacing:.02em}
body[data-hb-layout="quote"] .hb-card-content,
body[data-hb-layout="quote"] .hb-card-content-compact{order:2 !important;font-size:15px !important;line-height:1.9 !important;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",serif !important;color:var(--text-normal) !important}
body[data-hb-layout="quote"] .hb-card-tags{order:3 !important;margin-top:10px !important}
body[data-hb-layout="quote"] .hb-card-tags>div:first-child{display:none !important}
body[data-hb-layout="quote"] .hb-tag{background:transparent !important;border:none !important;padding:0 10px 0 0 !important;font-size:11.5px !important;color:color-mix(in srgb, var(--hb-theme-color, var(--interactive-accent)) 65%, var(--text-muted)) !important}
body[data-hb-layout="quote"] .hb-card-footer{order:5 !important;border:none !important;justify-content:flex-end !important;gap:8px !important;font-size:10.5px !important;color:var(--text-faint) !important;padding:0 26px 0 0 !important;margin-top:6px !important}
body[data-hb-layout="quote"] .hb-card-footer-item{font-size:10.5px !important;color:var(--text-muted) !important}
body[data-hb-layout="quote"] .hb-card-footer-item::before{content:"— ";opacity:.6}
body[data-hb-layout="quote"] .hb-card-footer::before{display:none !important}
body[data-hb-layout="quote"] .hb-card-divider{display:none !important}
`

/**
 * 索引清单：不画卡片，画「一行记录」。
 * - 去背景去边框，靠 1px 虚线分隔行；
 * - 主题行等宽大写小字，标题 13px 加粗，摘要只留一行；
 * - 页脚改等宽数字、左对齐，方便纵向对齐着扫；
 * - 状态徽标也收成纯文字，避免每行一堆彩色块。
 */
const INDEX_CSS = `
body[data-hb-layout="index"] .highlight-block-card{background:transparent !important;border:none !important;border-radius:0 !important;box-shadow:none !important;margin:0 !important;padding:0 !important;border-bottom:1px dashed color-mix(in srgb, var(--text-faint) 40%, transparent) !important;transform:none !important}
body[data-hb-layout="index"] .highlight-block-card::after{content:none !important}
body[data-hb-layout="index"] .highlight-block-card:hover{background:color-mix(in srgb, var(--text-faint) 8%, transparent) !important}
body[data-hb-layout="index"] .hb-card-left-bar{display:none !important}
body[data-hb-layout="index"] .hb-emoji{display:none !important}
body[data-hb-layout="index"] .hb-card-header{background:transparent !important;border:none !important;padding:8px 8px 0 !important;min-height:0 !important;align-items:center !important}
body[data-hb-layout="index"] .hb-card-body{padding:2px 8px 9px !important;display:block !important}
body[data-hb-layout="index"] .hb-card-theme-label{writing-mode:horizontal-tb !important;white-space:nowrap !important;flex:0 0 auto !important;font-size:10px !important;letter-spacing:.14em !important;font-family:ui-monospace,SFMono-Regular,Menlo,monospace !important;color:var(--text-faint) !important;opacity:.9}
body[data-hb-layout="index"] .hb-card-status-badge{display:none !important}
body[data-hb-layout="index"] .hb-card-header>div{opacity:0;transition:opacity .15s ease}
body[data-hb-layout="index"] .highlight-block-card:hover .hb-card-header>div{opacity:.85}
body[data-hb-layout="index"] .highlight-block-card:focus-within .hb-card-header>div{opacity:.85}
/* 触屏常显：清单在手机上靠这两个按钮复制/开菜单 */
@media (hover: none), (pointer: coarse){body[data-hb-layout="index"] .hb-card-header>div{opacity:.8 !important}}
body[data-hb-layout="index"] .hb-card-header .hb-btn-action{min-width:24px !important;min-height:24px !important;padding:2px !important}
body[data-hb-layout="index"] .hb-card-date{display:none !important}
body[data-hb-layout="index"] .hb-card-title{order:1 !important;font-size:13px !important;font-weight:600 !important;line-height:1.5 !important;margin:0 !important;display:block !important;white-space:nowrap !important;overflow:hidden !important;text-overflow:ellipsis !important}
body[data-hb-layout="index"] .hb-card-content,
body[data-hb-layout="index"] .hb-card-content-compact{order:2 !important;font-size:11.5px !important;line-height:1.6 !important;color:var(--text-muted) !important;max-height:1.6em !important;overflow:hidden !important;display:block !important;-webkit-line-clamp:unset !important;margin-top:2px !important}
body[data-hb-layout="index"] .hb-card-tags{order:3 !important;margin-top:4px !important}
body[data-hb-layout="index"] .hb-card-tags>div:first-child{display:none !important}
body[data-hb-layout="index"] .hb-tags-row{gap:10px !important}
body[data-hb-layout="index"] .hb-tag{background:transparent !important;border:none !important;padding:0 !important;font-size:10.5px !important;color:var(--text-faint) !important;font-family:ui-monospace,SFMono-Regular,Menlo,monospace !important}
body[data-hb-layout="index"] .hb-card-footer{order:4 !important;font-size:10px !important;font-family:ui-monospace,SFMono-Regular,Menlo,monospace !important;color:var(--text-faint) !important;gap:12px !important;margin-top:4px !important;padding-top:4px !important;justify-content:flex-start !important;flex-wrap:wrap !important}
body[data-hb-layout="index"] .hb-card-footer::before{display:none !important}
body[data-hb-layout="index"] .hb-card-divider{display:none !important}
`

/** 生成要注入的整段 CSS（classic 不注入任何东西，等于原生） */
export function buildLayoutCSS(layout: CardLayout): string {
  if (layout === 'quote') return QUOTE_CSS.trim()
  if (layout === 'index') return INDEX_CSS.trim()
  return ''
}

export interface LayoutDoc {
  body: { dataset: Record<string, string | undefined> }
  getElementById(id: string): { remove(): void } | null
  createElement(tag: string): any
  head: { appendChild(el: any): void }
}

/** 注入/切换版式。classic 时清掉 data 属性与样式元素，回到完全原生。 */
export function applyCardLayoutToDocument(doc: LayoutDoc, raw: unknown): CardLayout {
  const layout = resolveCardLayout(raw)
  const existing = doc.getElementById(CARD_LAYOUT_STYLE_ID)
  if (existing) existing.remove()

  if (layout === 'classic') {
    delete doc.body.dataset.hbLayout
    return layout
  }

  doc.body.dataset.hbLayout = layout
  const style = doc.createElement('style')
  style.id = CARD_LAYOUT_STYLE_ID
  style.textContent = buildLayoutCSS(layout)
  doc.head.appendChild(style)
  return layout
}

/** 插件里用的薄封装（jsdom/测试里可以直接用上面那个纯函数） */
export function applyCardLayout(raw: unknown): CardLayout {
  if (typeof document === 'undefined' || !document?.body) return resolveCardLayout(raw)
  return applyCardLayoutToDocument(document as any, raw)
}

export function removeCardLayout(): void {
  if (typeof document === 'undefined' || !document?.body) return
  applyCardLayoutToDocument(document as any, 'classic')
}
