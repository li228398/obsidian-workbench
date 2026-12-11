/** @jest-environment jsdom */
/**
 * E-1c（2026-12-06）：`applyCardSkins` 改成「主题覆盖没变就不重写 <style>」之后，
 * 必须证明三件事：
 *   1) 写出来的 CSS 与旧实现**逐字相同**（对拍：旧实现原样抄一份当参考）。
 *   2) 只改全局皮肤 id 时**不再重写**样式表（这正是切换皮肤的实际路径），但 body class 照旧更新。
 *   3) 该写的时候还是要写：改主题的皮肤 / 改主题名 / 样式元素被移除过。
 *
 * 注：这里数的是「写了几次 textContent」，不是浏览器重解析耗时——jsdom 不模拟样式计算。
 */
import type { HTMLStyleElement } from 'jest-environment-jsdom'

const STYLE_ID = 'highlight-blocks-card-skins'

interface SkinMod {
  applyCardSkins: (s: unknown) => void
  removeCardSkins: () => void
}

/** 每个用例拿一套全新的模块实例（模块内有指纹缓存） */
function loadModule(): SkinMod {
  let mod: SkinMod
  jest.isolateModules(() => {
    mod = require('../../src/services/cardSkinStyles')
  })
  return mod!
}

interface CoreMod {
  generateSkinsCSS: () => string
  generateThemeSkinCSS: (skin: unknown, scope: 'view' | 'doc', suffix?: string) => string
  generateDefaultSkinCSS: (scope: 'view' | 'doc', suffix?: string) => string
  getSkinById: (id?: number) => any
  isDefaultSkin: (id?: number | null) => boolean
  CARD_SKINS: any[]
}

function loadCore(): CoreMod {
  return require('../../src/core/cardSkins')
}

/** 旧实现：每次全量生成、每次写回 —— 当参考基准 */
function referenceCss(core: CoreMod, settings: any): string {
  const helper = require('../../src/utils/helpers')
  let css = core.generateSkinsCSS()
  for (const theme of settings.themes || []) {
    const suffix = helper.themeNameToCalloutSuffix(theme.name)
    if (core.isDefaultSkin(theme.viewSkinId)) {
      css += '\n\n/* 主题级覆盖（视图内）：' + theme.name + ' → 默认（原生样式） */\n' + core.generateDefaultSkinCSS('view')
    } else {
      const viewSkin = core.getSkinById(theme.viewSkinId ?? undefined)
      if (viewSkin) {
        css += '\n\n/* 主题级覆盖（视图内）：' + theme.name + ' → ' + viewSkin.name + ' */\n' + core.generateThemeSkinCSS(viewSkin, 'view')
      }
    }
    if (core.isDefaultSkin(theme.docSkinId)) {
      if (suffix) {
        css += '\n\n/* 主题级覆盖（文档内）：' + theme.name + ' → 默认（原生样式） */\n' + core.generateDefaultSkinCSS('doc', suffix)
      }
    } else {
      const docSkin = core.getSkinById(theme.docSkinId ?? undefined)
      if (docSkin && suffix) {
        css += '\n\n/* 主题级覆盖（文档内）：' + theme.name + ' → ' + docSkin.name + ' */\n' + core.generateThemeSkinCSS(docSkin, 'doc', suffix)
      }
    }
  }
  return css
}

/** 让 <style> 的 textContent 写入可计数（同时保留读回值） */
function trackWrites(el: HTMLStyleElement): { count: () => number; value: () => string } {
  let n = 0
  let v = el.textContent
  Object.defineProperty(el, 'textContent', {
    configurable: true,
    get: () => v,
    set: (x: string) => {
      n++
      v = x
    },
  })
  return { count: () => n, value: () => v ?? '' }
}

function settingsOf(viewSkinId: number | null, docSkinId: number | null, themes: any[]) {
  return { cardStyle: { viewSkinId, docSkinId }, themes }
}

function themesOf(): any[] {
  const core = loadCore()
  const [a, b, c] = core.CARD_SKINS
  return [
    { name: '研究', viewSkinId: a.id, docSkinId: b.id },
    { name: '备忘', viewSkinId: null, docSkinId: null },
    { name: '复盘', viewSkinId: 0, docSkinId: c.id },
  ]
}

beforeEach(() => {
  document.head.innerHTML = ''
  document.body.className = ''
})

test('CSS 与旧实现逐字一致（同设置连调三次只写一次）', () => {
  const core = loadCore()
  const mod = loadModule()
  const settings = settingsOf(5, 7, themesOf())

  mod.applyCardSkins(settings)
  const el = document.getElementById(STYLE_ID) as HTMLStyleElement
  const w = trackWrites(el)
  mod.applyCardSkins(settings)
  mod.applyCardSkins(settings)

  expect(w.count()).toBe(0)
  expect(w.value()).toBe(referenceCss(core, settings))
})

test('切换全局皮肤：不重写样式表，只改 body class', () => {
  const mod = loadModule()
  mod.applyCardSkins(settingsOf(5, 7, themesOf()))
  const el = document.getElementById(STYLE_ID) as HTMLStyleElement
  const before = el.textContent
  const w = trackWrites(el)

  mod.applyCardSkins(settingsOf(9, 7, themesOf()))

  expect(w.count()).toBe(0)
  expect(el.textContent).toBe(before)
  expect(document.body.classList.contains('hb-skin-view-9')).toBe(true)
  expect(document.body.classList.contains('hb-skin-view-5')).toBe(false)
  expect(document.body.classList.contains('hb-skin-doc-7')).toBe(true)
})

test('恢复默认（全局两个 id 都置空）：仍是 0 次重写', () => {
  const mod = loadModule()
  mod.applyCardSkins(settingsOf(5, 7, themesOf()))
  const el = document.getElementById(STYLE_ID) as HTMLStyleElement
  const w = trackWrites(el)

  mod.applyCardSkins(settingsOf(null, null, themesOf()))

  expect(w.count()).toBe(0)
  expect(document.body.classList.contains('hb-skin-view')).toBe(true)
  expect(document.body.classList.contains('hb-skin-doc')).toBe(true)
  expect(Array.from(document.body.classList).some(c => /^hb-skin-view-/.test(c))).toBe(false)
})

test('改主题自己的皮肤：要重写，且 CSS 等于旧实现', () => {
  const core = loadCore()
  const mod = loadModule()
  const themes = themesOf()
  mod.applyCardSkins(settingsOf(5, 7, themes))
  const el = document.getElementById(STYLE_ID) as HTMLStyleElement
  const w = trackWrites(el)

  const next = themes.map((t, i) => (i === 0 ? { ...t, viewSkinId: core.CARD_SKINS[6].id } : t))
  mod.applyCardSkins(settingsOf(5, 7, next))

  expect(w.count()).toBe(1)
  expect(el.textContent).toBe(referenceCss(core, settingsOf(5, 7, next)))
})

test('改主题名：要重写（注释与 callout 后缀都跟着变）', () => {
  const mod = loadModule()
  const themes = themesOf()
  mod.applyCardSkins(settingsOf(5, 7, themes))
  const el = document.getElementById(STYLE_ID) as HTMLStyleElement
  const w = trackWrites(el)

  mod.applyCardSkins(settingsOf(5, 7, themes.map((t, i) => (i === 0 ? { ...t, name: '研究笔记' } : t))))

  expect(w.count()).toBe(1)
})

test('样式元素被移除后再 apply：必须重建并重写', () => {
  const mod = loadModule()
  mod.applyCardSkins(settingsOf(5, 7, themesOf()))
  mod.removeCardSkins()
  expect(document.getElementById(STYLE_ID)).toBeNull()

  mod.applyCardSkins(settingsOf(5, 7, themesOf()))
  const el = document.getElementById(STYLE_ID) as HTMLStyleElement
  expect(el).not.toBeNull()
  expect(el.textContent!.length).toBeGreaterThan(1000)
})

test('指纹不掺全局 id：全局 id 改了但主题没变 → 序列化后文本不变', () => {
  const mod = loadModule()
  mod.applyCardSkins(settingsOf(1, 2, themesOf()))
  const a = (document.getElementById(STYLE_ID) as HTMLStyleElement).textContent
  mod.applyCardSkins(settingsOf(3, 4, themesOf()))
  const b = (document.getElementById(STYLE_ID) as HTMLStyleElement).textContent
  expect(b).toBe(a)
})
