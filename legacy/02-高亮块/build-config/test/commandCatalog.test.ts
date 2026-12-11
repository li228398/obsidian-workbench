/**
 * 命令目录对账（C4，2026-10-17）
 *
 * 为什么要有这个测试：命令面板 / 功能导航读的是 COMMAND_GROUP_DICT（字典），
 * 而真正能点的是 reg(...) 注册出来的。字典里有、注册里没有 → 用户看到一个点了没反应的命令。
 * 本测试把两者钉在一起：以后新增命令只写字典、忘了写注册，CI 立刻红。
 */

import * as fs from 'fs'
import * as path from 'path'
import {
  registerHighlightBlockCommands,
  COMMAND_CATALOG,
  COMMAND_GROUP_DICT,
  COMMAND_ACTION_GROUPS,
  actionGroupOfName,
} from '../../src/registerCommands'

describe('命令目录对账（分组字典 vs 实际注册）', () => {
  it('字典里的每条命令都必须真的注册', () => {
    COMMAND_CATALOG.length = 0
    const added: string[] = []
    const stubPlugin: any = {
      app: { workspace: { getActiveViewOfType: () => null } },
      settings: { hiddenCommands: [] },
      addCommand: (def: any) => added.push(def.id),
    }
    registerHighlightBlockCommands(stubPlugin)

    const registered = new Set(added)
    const missing = COMMAND_GROUP_DICT.filter(d => !registered.has(d.id)).map(d => d.id)
    expect(missing).toEqual([])
  })

  it('注册的命令都归了类（字典里查不到就归「其它」，说明字典漏了）', () => {
    const orphan = COMMAND_CATALOG.filter(c => !COMMAND_GROUP_DICT.some(d => d.id === c.id))
    expect(orphan.map(c => c.id)).toEqual([])
  })
})

/**
 * 分组口径（2026-12-07 · V1-D 尾巴）
 *
 * 命令名统一成「动作 · 对象」后，设置页「命令可见性」若还按旧模块名（组织/检索/…）分组，
 * 用户按名字就找不到：命令叫「整理 · 标签治理」、分组却叫「组织」。
 * 现在分组直接从名字取，本组测试钉住「名字 → 分组」这一条链不再各说各的。
 */
describe('命令分组 = 名字里的动作前缀', () => {
  it('actionGroupOfName：只认白名单里的动作，无前缀返回空串', () => {
    expect(actionGroupOfName('打开 · 今日工作台')).toBe('打开')
    expect(actionGroupOfName('整理 · 标签治理')).toBe('整理')
    expect(actionGroupOfName('导出 · 高亮块')).toBe('导出')
    // 旧名 / 没有分隔符 / 动作不在白名单
    expect(actionGroupOfName('创建高亮块')).toBe('')
    expect(actionGroupOfName('随便 · 什么')).toBe('')
    expect(actionGroupOfName('')).toBe('')
  })

  it('每条命令的分组都属于动作白名单（没有一条掉进「其它」）', () => {
    const allowed = new Set<string>([...COMMAND_ACTION_GROUPS, '其它'])
    const bad = COMMAND_CATALOG.filter(c => !allowed.has(c.group))
    expect(bad.map(c => c.id + ':' + c.group)).toEqual([])
    const other = COMMAND_CATALOG.filter(c => c.group === '其它')
    expect(other.map(c => c.name)).toEqual([])
  })

  it('分组与名字前缀逐一相等（不是巧合对上，而是同源）', () => {
    const mismatch = COMMAND_CATALOG.filter(c => actionGroupOfName(c.name) !== c.group)
    expect(mismatch.map(c => c.name + ' → ' + c.group)).toEqual([])
  })

  it('设置页读的是同一份分组清单（否则页面又会自己写一套）', () => {
    const tab = fs
      .readFileSync(path.join(__dirname, '../../src/settings/SettingTab.tsx'), 'utf8')
      .replace(/\r\n/g, '\n')
    expect(tab).toContain('COMMAND_ACTION_GROUPS')
    // 旧模块分组名不该再出现在可见性渲染里
    expect(tab).not.toContain("const groups = ['采集', '组织', '复习', '检索', '维护']")
  })
})
