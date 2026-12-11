/**
 * 命令面板命名护栏（G-6，2026-12-07）
 *
 * 背景：命令数量一度 57 条、其中 25 条以 emoji 开头、1 条带「高亮块：」前缀、31 条裸名 ——
 * 同一张命令面板三种写法。命令面板是**文字检索**场景，emoji 前缀既让视觉变乱，
 * 也让「按动作名搜命令」多一层噪音；插件名在面板每行已有副标题，不必再写进 name。
 *
 * 规范（与 03 超级大纲一致，理由见其 tests/index.ts:2703）：
 *   ① 命令名以动作开头，不以 emoji / 插件名前缀开头；
 *      2026-12-07 · 02-D 收束后统一为「动作 · 对象」（如「导出 · 高亮块」），动作词仍打头；
 *   ② 命令名唯一（Obsidian 里同名命令无法区分）；
 *   ③ 命令 id 唯一（重复 id 会被后者静默覆盖，前一条从面板消失）。
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import path from 'path'

const SRC = path.resolve(__dirname, '..', '..', 'src')
const EMOJI = /[\p{Extended_Pictographic}\uFE0F\u200D]/u

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(e) && !/\.test\./.test(e) && !/\.d\.ts$/.test(e)) out.push(p)
  }
  return out
}

const COMMANDS: Array<{ file: string; id: string; name: string }> = (() => {
  const rows: Array<{ file: string; id: string; name: string }> = []
  const re = /\b(?:addCommand|reg)\(\s*(?:plugin\s*,\s*)?\{/g
  for (const abs of walk(SRC)) {
    const s = readFileSync(abs, 'utf8')
    let m: RegExpExecArray | null
    while ((m = re.exec(s))) {
      const blk = s.slice(m.index, m.index + 320)
      const id = /id:\s*'([^']+)'/.exec(blk)
      const nm = /name:\s*'([^']*)'/.exec(blk)
      if (id && nm) rows.push({ file: path.relative(SRC, abs), id: id[1], name: nm[1] })
    }
  }
  return rows
})()

describe('命令面板命名（02 高亮块）', () => {
  it('扫到的命令数与实际注册量一致（防正则失效假绿）', () => {
    expect(COMMANDS.length).toBeGreaterThanOrEqual(50)
  })

  it('命令名不以 emoji 开头，也不带「高亮块：」前缀', () => {
    const bad = COMMANDS.filter(c => EMOJI.test(Array.from(c.name)[0] || '') || c.name.startsWith('高亮块：'))
    expect(bad.map(c => `${c.file} · ${c.name}`)).toEqual([])
  })

  it('命令名唯一、id 唯一、名称非空且无首尾空格', () => {
    const byName = new Map<string, number>()
    const byId = new Map<string, number>()
    for (const c of COMMANDS) {
      byName.set(c.name, (byName.get(c.name) || 0) + 1)
      byId.set(c.id, (byId.get(c.id) || 0) + 1)
      expect(c.name).toBe(c.name.trim())
      expect(c.name.length).toBeGreaterThan(0)
    }
    expect([...byName].filter(([, n]) => n > 1).map(([name]) => name)).toEqual([])
    expect([...byId].filter(([, n]) => n > 1).map(([id]) => id)).toEqual([])
  })
})
