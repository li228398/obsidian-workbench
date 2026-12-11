/**
 * 大河田野首页流向图：横向滚动改竖向树（2026-11-29 用户要求）。
 */
import * as fs from 'fs'
import * as path from 'path'

const view = fs.readFileSync(path.join(__dirname, '../../src/views/FieldManorView/FieldManorView.tsx'), 'utf8')
const css = fs.readFileSync(path.join(__dirname, '../../src/views/FieldManorView/fieldManorStyles.ts'), 'utf8')

describe('大河田野流向图竖向树', () => {
  test('DOM 用 fm-map-tree 而非横向滚动轨道', () => {
    expect(view).toContain('className="fm-map-tree"')
    expect(view).toContain('className="fm-map-stem"')
    expect(view).not.toContain('横向滑动看完整流向')
  })

  test('良田分发恰好三支：工坊/集市/问题台', () => {
    const branches = view.match(/className="fm-map-branches"[\s\S]*?<\/div>\s*<span className="fm-map-stem"/)?.[0] || ''
    for (const label of ['工坊', '集市', '问题台']) expect(branches).toContain(`label: '${label}'`)
    expect(branches).toContain('fm-map-node--fork')
    expect((branches.match(/tab: '/g) || []).length).toBe(3)
  })

  test('数字口径未变：河/田取 waterLevel.counts，三支取既有集合', () => {
    expect(view).toContain('waterLevel.counts.new ?? 0')
    expect(view).toContain('waterLevel.counts.gate2 ?? 0')
    expect(view).toContain('workshopQueueSet.size')
    expect(view).toContain('pastureTradeSet.size')
    expect(view).toContain('questionList.length')
  })

  test('CSS：竖向 flex + 窄屏三支竖排 + 解除 button 固定高度', () => {
    expect(css).toMatch(/\.fm-map-tree\{display:flex;flex-direction:column/)
    expect(css).toContain('.fm-map-branches{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))')
    expect(css).toMatch(/@media \(max-width:560px\)[\s\S]{0,220}grid-template-columns:1fr/)
    expect(css).toMatch(/\.fm-map-tree \.fm-map-node\{[^}]*height:auto;min-height:0/)
  })

  test('留白利用：主线三站挂左右产线读数，全部取现成指标', () => {
    expect(view).toContain('<div className="fm-map-lane">')
    expect(view).toContain('className="fm-map-side fm-map-side--l"')
    expect(view).toContain('className="fm-map-side fm-map-side--r"')
    expect(view).toContain('近 7 天进料')
    expect(view).toContain('daily7.reduce((s, n) => s + n, 0)')
    expect(view).toContain('backlogOldestDays ?')
    expect(view).toContain('fieldPool.total')
    expect(view).toContain('fieldPool.oldestDays')
    expect(view).toContain('overviewRates[1]?.percent')
    expect(view).toContain('overviewRates[2]?.percent')
  })

  test('CSS：读数三列利用留白，窄屏下沉为节点下方两列', () => {
    expect(css).toMatch(/\.fm-map-lane\{display:grid;grid-template-columns:minmax\(0,1fr\) 220px minmax\(0,1fr\)/)
    expect(css).toMatch(/@media \(max-width:560px\)[\s\S]{0,400}\.fm-map-lane\{grid-template-columns:1fr 1fr/)
    expect(css).toContain('.fm-map-lane .fm-map-step{grid-column:1 / -1;grid-row:1}')
  })
})
