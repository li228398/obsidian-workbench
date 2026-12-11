/**
 * 记忆森林 · 运行时样式注入（02-5）回归。
 *
 * 锁死三件事：
 *   1. 反复调用只创建一次 <style>，不再让浏览器反复解析约 1000 行 CSS；
 *   2. 已有节点且内容不同（模拟热更新）时只重写 textContent，不重复插节点；
 *   3. 节点被卸载摘掉后（P6-e 的 removeStyles），下次调用能重建，不会「样式永远缺失」。
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals'

import { injectEcoStyles } from '../../src/components/MemoryEcoView/injectEcoStyles'

const STYLE_ID = 'hb-memory-eco-injected-styles'

describe('injectEcoStyles 幂等与重建', () => {
  let created: number

  beforeEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    created = 0
    const orig = document.createElement.bind(document)
    jest.spyOn(document, 'createElement').mockImplementation(((tag: string, opts?: any) => {
      if (tag === 'style') created++
      return orig(tag, opts)
    }) as any)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('连续调用 50 次只创建 1 个 style 节点', () => {
    for (let i = 0; i < 50; i++) injectEcoStyles()
    expect(created).toBe(1)
    expect(document.querySelectorAll('#' + STYLE_ID)).toHaveLength(1)
  })

  it('注入的样式包含生态令牌（不是空节点）', () => {
    injectEcoStyles()
    const el = document.getElementById(STYLE_ID) as HTMLStyleElement
    expect(el.textContent).toContain('--hb-eco-leaf')
    expect(el.textContent!.length).toBeGreaterThan(500)
  })

  it('head 里已有旧版节点（热更新残留）时只重写内容，不新建节点', () => {
    // 模拟上一版模块留下的节点：模块内缓存为空，只能靠 id 找到并纠正
    const stale = document.createElement('style')
    stale.id = STYLE_ID
    stale.textContent = '/* stale */'
    document.head.appendChild(stale)

    injectEcoStyles()
    expect(document.getElementById(STYLE_ID)).toBe(stale)
    expect(stale.textContent).toContain('--hb-eco-leaf')
    expect(created).toBe(1)
  })

  it('节点被卸载摘掉后，下次调用会重建（不被缓存卡住）', () => {
    injectEcoStyles()
    document.getElementById(STYLE_ID)!.remove()
    injectEcoStyles()
    expect(document.getElementById(STYLE_ID)).toBeTruthy()
    expect(created).toBe(2)
  })
})
