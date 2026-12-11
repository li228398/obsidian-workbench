// H-02（2026-12-02 用户反馈）护栏：统计视图「主题矩形树图」
//   ① 返回按钮不得浮在图表里（原来 absolute top/left 6px，正好压住第一个色块的名称）
//   ② 右下角小块不能只剩一个色块（占比 <2% 合并成「其他 N 个主题」；<1% 的百分比给一位小数）
// 都是"改回去就静默变丑"的排版约定，所以直接锁源码里的关键分支。

import * as fs from 'fs'
import * as path from 'path'

const src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src', 'views', 'StatsView', 'MemoriaStats.tsx'),
  'utf8'
)

describe('H-02 主题矩形树图：返回按钮与小块占比', () => {
  test('返回按钮在标题行，图表内不再有绝对定位的浮层按钮', () => {
    // 图表容器内不允许再出现 `position: 'absolute', top: 6, left: 6` 的按钮
    expect(src).not.toMatch(/position:\s*'absolute',\s*top:\s*6,\s*left:\s*6/)
    // 标题行里那颗：flex 行的右端
    expect(src).toMatch(/justifyContent:\s*'space-between'/)
  })

  test('占比 <2% 的主题合并为「其他 N 个主题」，且不可下钻', () => {
    expect(src).toContain('rawThemes')
    expect(src).toMatch(/>=\s*0\.02/)
    expect(src).toContain('其他 ${mergedKinds} 个主题')
    // 合并项点进去只有 0 条，必须禁用下钻
    expect(src).toMatch(/isOther\s*&&|if \(!isOther\)/)
  })

  test('不足 1% 的占比不再被 Math.round 抹成 0%', () => {
    // 归一：0.4% → 0.4，而不是 0
    expect(src).toMatch(/exactPercent\s*>=\s*1\s*\?\s*Math\.round\(exactPercent\)/)
    expect(src).toContain('Math.max(0.1')
  })
})
