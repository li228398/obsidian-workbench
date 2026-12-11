/**
 * UI 审查交接包 T5 S2 按钮归位护栏（2026-11-28）。
 * 高亮块侧边栏：三处内联硬编码 #0ea5e9 + emoji 抽成统一组件 + 令牌。
 */
import * as fs from 'fs'
import * as path from 'path'

const tsx = fs.readFileSync(path.join(__dirname, '../../src/views/SidebarView/ThemeSidebarView.tsx'), 'utf8')
const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8')

describe('T5 S2 侧边栏范围切换去重', () => {
  test('三处都改为 StarFilterTabs 组件', () => {
    expect((tsx.match(/<StarFilterTabs /g) || []).length).toBe(3)
  })

  test('组件里不再有硬编码色与 emoji 标签', () => {
    const comp = tsx.slice(tsx.indexOf('function StarFilterTabs'), tsx.indexOf('function StarFilterTabs') + 900)
    expect(comp).not.toContain('#0ea5e9')
    expect(comp).not.toMatch(/🔵|📄/)
    expect(comp).toContain('hb-side-mode-btn')
    expect(comp).toContain('aria-pressed')
  })

  test('侧边栏整文件不再有内联硬编码星标色', () => {
    expect(tsx).not.toContain("#0ea5e9")
    expect(tsx).not.toContain('rgba(14,165,233')
  })

  test('色值收进 CSS 令牌，且 class 有定义', () => {
    expect(css).toContain('--hb-star: #0ea5e9')
    expect(css).toContain('.hb-side-mode-btn')
    expect(css).toContain('.hb-side-star')
    expect(css).toContain('--hb-star-wash')
  })
})
