import { describe, it, expect } from '@jest/globals'
import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * B7 样例 3（回收站分组列表 → 变体 B）与 B9-2（记忆森林奶油底）的样式契约。
 *
 * 这两处都是「读代码看不出问题、只有真渲染才暴露」的类型：
 * 组头铺回底色 = 每组分一张卡；行加回边框 = 20 行变 20 张卡；
 * 底色写错主题 = 暗色下发亮。断言锁住的是这三条，不是具体像素。
 */

const read = (rel: string): string =>
  fs.readFileSync(path.join(__dirname, '../..', rel), 'utf8')

/** 取某条选择器下的大括号块（单层，够用：我们的规则都不嵌套） */
const rule = (css: string, selector: string): string => {
  const i = css.indexOf(selector + '{')
  const j = css.indexOf(selector + ' {')
  const start = i >= 0 ? i : j
  expect(start).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open + 1, close)
}

describe('B7 样例 3：回收站分组列表用「行」，不用「卡片墙」', () => {
  const css = read('src/styles.css')

  it('组头不铺底色（否则每组变成一张二级卡片）', () => {
    const head = rule(css, '.hb-recycle-group-head')
    expect(head).not.toMatch(/background:\s*var\(--background-secondary\)/)
    expect(head).not.toMatch(/border-radius/)
  })

  it('子行不描边不投影，圆角归零', () => {
    const row = rule(css, '.hb-recycle-row')
    expect(row).not.toMatch(/border:\s*1px/)
    expect(row).not.toMatch(/border-radius:\s*var\(--radius-m/)
    expect(row).toMatch(/background:\s*transparent/)
  })

  it('组间 12 > 组内 2（间距分层，不靠竖线）', () => {
    expect(rule(css, '.hb-recycle-list')).toMatch(/gap:\s*var\(--hb-spacing-md\)/)
    expect(rule(css, '.hb-recycle-group-body')).toMatch(/gap:\s*2px/)
    expect(rule(css, '.hb-recycle-group-body')).not.toMatch(/border-left/)
  })
})

describe('B9-2：记忆森林奶油底（token 先行，双主题各一份）', () => {
  const src = read('src/components/MemoryEcoView/injectEcoStyles.ts')

  it('两套主题都定义了 paper 令牌', () => {
    expect(src).toMatch(/--hb-eco-paper:\s*color-mix/)
    expect(src).toMatch(/\.theme-dark\{[\s\S]*?--hb-eco-paper:/)
  })

  it('底色由 token 提供，且不加阴影', () => {
    const container = rule(src, '.memory-eco-view-container')
    expect(container).toMatch(/background:\s*var\(--hb-eco-paper\)/)
    expect(container).not.toMatch(/box-shadow/)
  })

  it('内容卡浮一档用 raised 令牌，不改边框圆角', () => {
    expect(src).toMatch(
      /\.memory-eco-view-container \.hb-memory-primary-card\{[\s\S]*?background:\s*var\(--hb-eco-paper-raised\)/
    )
  })
})
