// 卡片风格（Card Skin）样式注入与作用域 class 管理。
// 职责：① 把 core/cardSkins 生成的 CSS 注入 <head>；② 在 <body> 上维护作用域 class。
// 作用域相互独立：
//   - body.hb-skin-view[-N] → 视图内 React 卡片 / 侧栏卡片
//   - body.hb-skin-doc[-N]  → 文档内 Obsidian callout
// 「快速恢复默认」= 不挂 -N 后缀，基础样式里的 var(--hb-skin-x, 原生默认值) 自动回退。
import { generateSkinsCSS, generateThemeSkinCSS, generateDefaultSkinCSS, getSkinById, isDefaultSkin } from '../core/cardSkins'
import { themeNameToCalloutSuffix } from '../utils/helpers'
// CardStyleSettings 以 types.ts 为唯一定义，避免同名接口在多处漂移
import type { CardStyleSettings, ThemeConfig } from '../types'

const STYLE_ID = 'highlight-blocks-card-skins'

/**
 * E-1c（2026-12-06）：两处缓存，避免「切个皮肤把整段样式表重写一遍」。
 *
 * 量过的账（`build-config/perf/bench-skins-css.cjs`）：
 *   静态部分 24.1KB（22 个 skin），20 个主题覆盖后 47.7KB；JS 侧拼装 0.10–0.15ms/次。
 *   JS 侧不贵，贵的是 `el.textContent = css` 会让浏览器把这一整段（24–48KB）重新解析、重算样式；
 *   而这段文本只由「主题的名字与它的 view/doc 皮肤」决定——**全局皮肤 id 只影响 body class，不影响 CSS**。
 *   也就是说切换皮肤时那次写回是 100% 白写。
 *
 * 所以：① 静态部分只生成一次；② 主题覆盖配置没变就不写回。
 * 浏览器侧的重解析耗时在 jsdom / Node 里量不到，这里按「该不该写」判断，不假造数字。
 */
let staticSkinsCss: string | null = null
/** 上次真正写进 <style> 的 CSS 对应的「主题覆盖指纹」；null = 需要重写（首次 / 元素被移除过） */
let lastCssKey: string | null = null

function getStaticSkinsCss(): string {
  if (staticSkinsCss === null) staticSkinsCss = generateSkinsCSS()
  return staticSkinsCss
}

/** 指纹只收「会影响这段 CSS 文本」的字段：主题名 + 主题级 view/doc 皮肤。 */
function themesCssKey(themes: ThemeConfig[]): string {
  let key = ''
  for (const t of themes) {
    key += t.name + '\u0001' + String(t.viewSkinId ?? '') + '\u0001' + String(t.docSkinId ?? '') + '\u0002'
  }
  return key
}

/** 移除 body 上同前缀的全部 skin class（含基类与 -N 变体） */
function clearBodySkinClasses(prefix: 'hb-skin-view' | 'hb-skin-doc'): void {
  const list = Array.from(document.body.classList)
  for (const c of list) {
    if (c === prefix || c.startsWith(prefix + '-')) document.body.classList.remove(c)
  }
}

function setBodySkin(prefix: 'hb-skin-view' | 'hb-skin-doc', skinId: number | null): void {
  clearBodySkinClasses(prefix)
  // 基类恒挂：主题级覆盖选择器依赖它提高特异性
  document.body.classList.add(prefix)
  if (skinId && getSkinById(skinId)) document.body.classList.add(`${prefix}-${skinId}`)
}

/**
 * 应用卡片风格：注入 CSS + 更新 body 作用域 class。
 * 幂等，可重复调用（设置变更 / 主题变更 / 插件启动时）。
 */
export function applyCardSkins(settings: { cardStyle?: CardStyleSettings | null; themes?: ThemeConfig[] }): void {
  try {
    const viewSkinId = settings.cardStyle?.viewSkinId ?? null
    const docSkinId = settings.cardStyle?.docSkinId ?? null

    // 基类恒挂（setBodySkin 内部已无条件 add），主题级覆盖选择器依赖基类提高特异性；
    // -N 变体仅当全局有值时挂，供全局作用域精确命中。
    setBodySkin('hb-skin-view', viewSkinId)
    setBodySkin('hb-skin-doc', docSkinId)

    const themes = settings.themes || []
    const cssKey = themesCssKey(themes)

    let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = STYLE_ID
      document.head.appendChild(el)
      // 新建的元素是空的，无论指纹是否相同都必须写一次
      lastCssKey = null
    }
    // 主题覆盖配置没变、元素也还在 → 这段 CSS 一个字节都不会变，跳过生成与写回。
    if (lastCssKey === cssKey) return

    // 全局 22 个 skin 的 CSS（静态，只生成一次）+ 主题级覆盖（按主题分别指定视图内 / 文档内）
    let css = getStaticSkinsCss()
    for (const theme of themes) {
      const suffix = themeNameToCalloutSuffix(theme.name)
      // 视图内：0 = 显式原生（强制，不受全局影响）；1..25 = 具体 skin；null = 跟随全局
      if (isDefaultSkin(theme.viewSkinId)) {
        css += '\n\n/* 主题级覆盖（视图内）：' + theme.name + ' → 默认（原生样式） */\n' +
          generateDefaultSkinCSS('view')
      } else {
        const viewSkin = getSkinById(theme.viewSkinId ?? undefined)
        if (viewSkin) {
          css += '\n\n/* 主题级覆盖（视图内）：' + theme.name + ' → ' + viewSkin.name + ' */\n' +
            generateThemeSkinCSS(viewSkin, 'view')
        }
      }
      // 文档内：同理，精确 callout 后缀（特异性高于全局 ^= 匹配，只命中本主题）
      if (isDefaultSkin(theme.docSkinId)) {
        if (suffix) {
          css += '\n\n/* 主题级覆盖（文档内）：' + theme.name + ' → 默认（原生样式） */\n' +
            generateDefaultSkinCSS('doc', suffix)
        }
      } else {
        const docSkin = getSkinById(theme.docSkinId ?? undefined)
        if (docSkin && suffix) {
          css += '\n\n/* 主题级覆盖（文档内）：' + theme.name + ' → ' + docSkin.name + ' */\n' +
            generateThemeSkinCSS(docSkin, 'doc', suffix)
        }
      }
    }

    el.textContent = css
    lastCssKey = cssKey
  } catch (error) {
    console.error('[HighlightBlocks] 应用卡片风格失败: ' + String(error))
  }
}

/** 卸载（插件 unload 时调用） */
export function removeCardSkins(): void {
  const el = document.getElementById(STYLE_ID)
  if (el) el.remove()
  // E-1c：样式元素被移除后，下次 applyCardSkins 必须重写，别被指纹骗过去
  lastCssKey = null
  clearBodySkinClasses('hb-skin-view')
  clearBodySkinClasses('hb-skin-doc')
}
