/**
 * UI 审查交接包 T3 回归护栏（2026-11-28）。
 * BUG-05：Flomo 周日「本周」算成明天 —— 筛选与按钮计数同时失效。
 */
import { getMondayOfWeek } from '../../src/utils/helpers'
import * as fs from 'fs'
import * as path from 'path'

describe('BUG-05 周起始：周日必须回退到上周一', () => {
  // 2026-11-29 是周日（本地时区）
  const sunday = new Date(2026, 10, 29, 15, 30, 0)

  test('周日 → 上周一 00:00，不是明天', () => {
    const monday = getMondayOfWeek(sunday)
    expect(monday.getDay()).toBe(1)
    expect(monday.getMonth()).toBe(10)
    expect(monday.getDate()).toBe(23)
    expect(monday.getHours()).toBe(0)
    expect(monday.getTime()).toBeLessThan(sunday.getTime())
  })

  test('周一 → 当天 00:00', () => {
    const monday = getMondayOfWeek(new Date(2026, 10, 23, 15, 30, 0))
    expect(monday.getDate()).toBe(23)
    expect(monday.getHours()).toBe(0)
  })

  test('周六 → 同一周周一（不是下周一）', () => {
    const monday = getMondayOfWeek(new Date(2026, 10, 28, 9, 0, 0))
    expect(monday.getDate()).toBe(23)
  })

  test('旧写法 (getDay()-1) 在周日会算出明天 —— 锁死这个反例', () => {
    const today = new Date(2026, 10, 29, 0, 0, 0).getTime()
    const buggy = new Date(today - (sunday.getDay() - 1) * 86400000).setHours(0, 0, 0, 0)
    expect(buggy).toBeGreaterThan(today) //  bug：落到了明天
    expect(getMondayOfWeek(sunday).getTime()).toBeLessThan(today) // 修后：落到过去
  })
})

describe('BUG-05 两处口径一致（筛选 + 按钮计数）', () => {
  const code = fs.readFileSync(path.join(__dirname, '../../src/views/FlomoView/FlomoView.tsx'), 'utf8')

  test('两处都改用 getMondayOfWeek', () => {
    expect((code.match(/getMondayOfWeek\(new Date\(\)\)\.getTime\(\)/g) || []).length).toBe(2)
  })

  test('旧写法已清除', () => {
    expect(code).not.toMatch(/getDay\(\)\s*-\s*1/)
  })

  test('KnowledgeTideCard 的同类写法不受影响，未被误改', () => {
    const tide = fs.readFileSync(
      path.join(__dirname, '../../src/views/StatsView/stats/KnowledgeTideCard.tsx'), 'utf8')
    expect(tide).toContain('getDay() - 1')
    expect(tide).toMatch(/wd\s*<\s*0\)\s*wd\s*=\s*6/)
  })
})
