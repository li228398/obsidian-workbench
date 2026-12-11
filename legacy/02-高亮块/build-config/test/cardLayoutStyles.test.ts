/**
 * P02 卡片版式（2026-12-06）：经典 / 引文签 / 索引卡。
 *
 * 结构上只做两件事：给 body 打 `data-hb-layout`，注入一份只作用于该属性的样式。
 * classic 必须「什么都不留」——不注入样式、不留 data 属性，等于完全回到原生。
 */
import {
  CARD_LAYOUT_STYLE_ID,
  applyCardLayoutToDocument,
  buildLayoutCSS,
  resolveCardLayout,
} from '../../src/services/cardLayoutStyles'

function fakeDoc() {
  const styles = new Map<string, string>()
  const doc = {
    body: { dataset: {} as Record<string, string | undefined> },
    getElementById: (id: string) => (styles.has(id) ? { remove: () => styles.delete(id) } : null),
    createElement: (_tag: string) => {
      const el: any = { id: '', textContent: '' }
      Object.defineProperty(el, 'textContent', {
        set(v: string) { styles.set(el.id, v) },
        get() { return styles.get(el.id) || '' },
      })
      return el
    },
    head: { appendChild: () => { /* fake */ } },
  }
  return { doc, styles }
}

describe('卡片版式：解析与降级', () => {
  test('只有 quote / index 生效，其余一律回落 classic', () => {
    expect(resolveCardLayout('quote')).toBe('quote')
    expect(resolveCardLayout('index')).toBe('index')
    expect(resolveCardLayout('classic')).toBe('classic')
    expect(resolveCardLayout('magazine')).toBe('classic')
    expect(resolveCardLayout(undefined)).toBe('classic')
    expect(resolveCardLayout(3)).toBe('classic')
  })

  test('classic 不产出任何 CSS', () => {
    expect(buildLayoutCSS('classic')).toBe('')
  })

  test('两种版式都只作用于 body[data-hb-layout]，不写全局选择器', () => {
    for (const layout of ['quote', 'index'] as const) {
      const css = buildLayoutCSS(layout)
      expect(css.length).toBeGreaterThan(200)
      const selectors = css.split('\n').filter(l => l.includes('{'))
      for (const sel of selectors) {
        expect(sel).toContain(`body[data-hb-layout="${layout}"]`)
      }
      // 皮肤规则带 !important，版式关键属性也得带上，否则换肤后被盖回去
      expect(css).toContain('!important')
    }
  })
})

describe('卡片版式：注入与还原', () => {
  test('apply quote：写 data 属性并注入样式', () => {
    const { doc, styles } = fakeDoc()
    const got = applyCardLayoutToDocument(doc, 'quote')
    expect(got).toBe('quote')
    expect(doc.body.dataset.hbLayout).toBe('quote')
    expect(styles.get(CARD_LAYOUT_STYLE_ID)).toContain('hb-card-body')
  })

  test('quote → index：样式元素被替换而不是叠加', () => {
    const { doc, styles } = fakeDoc()
    applyCardLayoutToDocument(doc, 'quote')
    applyCardLayoutToDocument(doc, 'index')
    expect(doc.body.dataset.hbLayout).toBe('index')
    expect(styles.get(CARD_LAYOUT_STYLE_ID)).toContain('data-hb-layout="index"')
    expect(styles.get(CARD_LAYOUT_STYLE_ID)).not.toContain('data-hb-layout="quote"')
  })

  test('回到 classic：清掉 data 属性与样式元素', () => {
    const { doc, styles } = fakeDoc()
    applyCardLayoutToDocument(doc, 'quote')
    applyCardLayoutToDocument(doc, 'classic')
    expect(doc.body.dataset.hbLayout).toBeUndefined()
    expect(styles.has(CARD_LAYOUT_STYLE_ID)).toBe(false)
  })

  test('CSS 里给正文/标题/日期/标签/页脚都排了 order（引文签靠它重排）', () => {
    const css = buildLayoutCSS('quote')
    for (const sel of ['.hb-card-date', '.hb-card-title', '.hb-card-content', '.hb-card-tags', '.hb-card-footer']) {
      expect(css).toContain(sel)
    }
    expect(css).toContain('flex-direction:column')
  })
})
