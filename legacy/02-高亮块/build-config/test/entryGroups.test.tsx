import { describe, it, expect } from '@jest/globals'
import { render, fireEvent, cleanup, screen } from '@testing-library/react'
import { ENTRY_GROUPS } from '../../src/components/entryGroups'
import { TAB_VIEWS } from '../../src/views/viewSwitcher'
import { TodayWorkbench } from '../../src/components/TodayWorkbench'

afterEach(() => cleanup())

/** 记录被访问的插件方法名：既能断言「入口真的指向某个方法」，又不触发真实打开 */
function recordingPlugin(blocks: any[] = []) {
  const accessed = new Set<string>()
  const target: any = { blocks, app: {}, settings: {} }
  const proxy = new Proxy(target, {
    get(t, key: string) {
      if (key in t) return t[key]
      accessed.add(key)
      return () => undefined
    },
  })
  return { plugin: proxy, accessed }
}

describe('四入口分组（V1-D）', () => {
  it('恰好四组：今日 / 记忆 / 工坊 / 档案', () => {
    expect(ENTRY_GROUPS.map(g => g.key)).toEqual(['today', 'memory', 'workshop', 'archive'])
    expect(ENTRY_GROUPS.map(g => g.label)).toEqual(['今日', '记忆', '工坊', '档案'])
  })

  it('每组非空，条目名全局唯一，且有描述', () => {
    const labels: string[] = []
    for (const g of ENTRY_GROUPS) {
      expect(g.items.length).toBeGreaterThan(0)
      expect(g.desc.length).toBeGreaterThan(0)
      labels.push(...g.items.map(i => i.label))
    }
    expect(new Set(labels).size).toBe(labels.length)
    for (const g of ENTRY_GROUPS) for (const i of g.items) expect(typeof i.run).toBe('function')
  })

  it('14 个主视图一个不少（每个 TAB_VIEWS 方法都能从某组点到；今日工作台自身除外）', () => {
    const { plugin, accessed } = recordingPlugin()
    for (const g of ENTRY_GROUPS) for (const i of g.items) i.run(plugin)
    const missing = TAB_VIEWS.map(v => v.method).filter(m => m !== 'activateView' && !accessed.has(m))
    expect(missing).toEqual([])
  })

  it('侧栏类入口也在（写作台 / 灯塔）', () => {
    const { plugin, accessed } = recordingPlugin()
    for (const g of ENTRY_GROUPS) for (const i of g.items) i.run(plugin)
    expect(accessed.has('activateWritingDeskView')).toBe(true)
    expect(accessed.has('activateLighthouseSidebar')).toBe(true)
  })

  it('插件缺方法时不抛（旧版本 / 精简构建）', () => {
    for (const g of ENTRY_GROUPS) for (const i of g.items) expect(() => i.run({})).not.toThrow()
  })
})

describe('今日工作台四入口按钮', () => {
  it('渲染四个按钮，点击不抛', () => {
    const { plugin } = recordingPlugin()
    render(<TodayWorkbench plugin={plugin} />)
    for (const label of ['今日', '记忆', '工坊', '档案']) {
      const btn = screen.getByRole('button', { name: new RegExp(label) })
      expect(btn).toBeTruthy()
      expect(() => fireEvent.click(btn)).not.toThrow()
    }
  })
})
