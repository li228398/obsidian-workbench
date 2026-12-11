import { describe, it, expect } from '@jest/globals'
import { ankiBack, ankiFront, ankiTags, buildAnkiCsv, csvCell } from '../../src/services/ankiCsv'
import type { HighlightBlock } from '../../src/types'

function blk(extra: Record<string, unknown> = {}): HighlightBlock {
  return {
    id: 'b1',
    filePath: '笔记/甲.md',
    fileName: '甲.md',
    content: '正文',
    title: '',
    note: '',
    theme: '',
    tags: [],
    createdAt: 1764547200,
    ...extra,
  } as unknown as HighlightBlock
}

/** 简易 CSV 解析（支持引号内换行 / 双写引号），用来验收「一条记录一行、三格」 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++ } else q = false
      } else cur += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows
}

describe('csvCell 转义', () => {
  it('普通文本原样，不加多余引号', () => {
    expect(csvCell('普通 文本')).toBe('普通 文本')
  })

  it('含逗号 / 引号 / 换行时整格加引号，内部引号双写', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('他说"好"')).toBe('"他说""好"""')
    expect(csvCell('第一行\n第二行')).toBe('"第一行\n第二行"')
  })

  it('null / undefined 变空串，数字变字符串', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell(3)).toBe('3')
  })
})

describe('正面 / 背面 / 标签', () => {
  it('正面优先标题', () => {
    expect(ankiFront(blk({ title: '标题在此', content: '正文很长' }))).toBe('标题在此')
  })

  it('无标题取首句，压平换行并按长度截断', () => {
    expect(ankiFront(blk({ content: '第一行\n第二行' }))).toBe('第一行 第二行')
    const long = '啊'.repeat(80)
    const front = ankiFront(blk({ content: long }), 10)
    expect(front).toBe('啊'.repeat(10) + '…')
  })

  it('正文为空也给正面，不留空格子（Anki 会当成空卡）', () => {
    expect(ankiFront(blk({ content: '   ' }))).toBe('（无内容）')
  })

  it('背面 = 正文 + 备注 + 来源/主题，缺项不占行', () => {
    const back = ankiBack(blk({ content: '正文', note: '我的想法', theme: '主题甲' }))
    expect(back).toBe('正文\n\n备注：我的想法\n\n来源：甲.md · 主题：主题甲')
    expect(ankiBack(blk({ content: '只有正文', fileName: '', filePath: 'x/y.md' }))).toBe('只有正文\n\n来源：x/y.md')
  })

  it('标签去 # 并用空格连接', () => {
    expect(ankiTags(blk({ tags: ['#甲', '乙', '  ', '#丙'] }))).toBe('甲 乙 丙')
    expect(ankiTags(blk({ tags: undefined }))).toBe('')
  })
})

describe('buildAnkiCsv', () => {
  it('默认带表头，三列，记录数 = 块数 + 1（背面含换行不会多出记录）', () => {
    const csv = buildAnkiCsv([blk({ id: 'a' }), blk({ id: 'b', content: '另一条' })])
    const rows = parseCsv(csv)
    expect(rows[0]).toEqual(['正面', '背面', '标签'])
    expect(rows).toHaveLength(3)
    expect(rows[1][0]).toBe('正文')
    // 背面自带「正文 + 来源」两段（含空行），必须仍是一格
    expect(rows[1][1]).toContain('来源：甲.md')
  })

  it('关掉表头时首行就是数据', () => {
    const csv = buildAnkiCsv([blk()], { includeHeader: false })
    expect(csv.startsWith('正文,')).toBe(true)
  })

  it('含逗号/换行的字段不会把一条记录拆成两条（解析回来仍是三格）', () => {
    const csv = buildAnkiCsv([blk({ content: '甲,乙\n丙', note: '他说"好"', tags: ['#t1'] })], { includeHeader: false })
    const rows = parseCsv(csv)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveLength(3)
    expect(rows[0][0]).toBe('甲,乙 丙') // 正面压平换行
    expect(rows[0][1]).toContain('甲,乙\n丙')
    expect(rows[0][1]).toContain('他说"好"')
    expect(rows[0][2]).toBe('t1')
  })

  it('空列表只给表头，不抛错', () => {
    expect(buildAnkiCsv([])).toBe('正面,背面,标签\n')
    expect(buildAnkiCsv(null as any)).toBe('正面,背面,标签\n')
  })

  it('脏数据（tags 非数组 / theme 是数字 / 无 id）不炸且跳过坏块', () => {
    const dirty = { id: '', content: '坏块' } as unknown as HighlightBlock
    const weird = blk({ id: 'w', theme: 123, tags: 'not-array', content: null })
    const csv = buildAnkiCsv([weird, dirty])
    const rows = parseCsv(csv)
    expect(rows).toHaveLength(2) // 表头 + 1 条
    expect(csv).not.toContain('主题：123') // 非字符串主题不算主题
    expect(rows[1][0]).toBe('（无内容）')
  })
})
