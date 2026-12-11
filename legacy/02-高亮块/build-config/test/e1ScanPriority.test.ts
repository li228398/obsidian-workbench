import { findCalloutRangeInFile } from '../../src/services/scanService'

/**
 * E-1（2026-12-06）：`findCalloutRangeInFile` 把「严格 / 宽松 / 旧格式」三个循环合并成一遍后，
 * 命中优先级必须与旧实现完全一致：严格 > 宽松 > 旧格式，且各自取**首个**命中行。
 *
 * 这里把旧实现原样抄一份作为参考，在「三种命中同时出现、且位置交错」的极端文件上对拍。
 */
function findRangeRef(
  lines: string[],
  blockId: string
): { calloutStart: number; calloutEnd: number } {
  const NOT_FOUND = { calloutStart: -1, calloutEnd: -1 }
  if (!Array.isArray(lines) || lines.length === 0) return NOT_FOUND
  const id = (blockId || '').replace(/^\^/, '')

  let anchorLine = -1
  const strictAnchor = new RegExp(
    `^(?:>\\s*)*\\^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`
  )
  for (let i = 0; i < lines.length; i++) {
    if (strictAnchor.test((lines[i] || '').trim())) {
      anchorLine = i
      break
    }
  }
  if (anchorLine < 0) {
    for (let i = 0; i < lines.length; i++) {
      const t = (lines[i] || '').trim()
      if (t.startsWith('>') && t.endsWith(`^${id}`)) {
        anchorLine = i
        break
      }
    }
  }
  if (anchorLine < 0) {
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i] || '').includes(`id:: ${id}`)) {
        anchorLine = i
        break
      }
    }
  }
  if (anchorLine < 0) return NOT_FOUND

  // 回溯 callout 起始（与生产实现同口径，仅用于本测试的参考结果）
  const depthOf = (line: string): number => {
    const m = /^((?:>\s*)+)/.exec(line.trim())
    return m ? (m[1].match(/>/g) || []).length : 0
  }
  const anchorDepth = depthOf(lines[anchorLine] || '')
  let calloutStart = -1
  for (let i = anchorLine; i >= 0; i--) {
    const t = (lines[i] || '').trim()
    if (!/^(?:>\s*)+\[!highlight/i.test(t)) continue
    if (anchorDepth > 0) {
      const d = depthOf(lines[i] || '')
      if (d > anchorDepth) continue
      if (d < anchorDepth) break
    }
    calloutStart = i
    break
  }
  if (calloutStart < 0) return NOT_FOUND
  return { calloutStart, calloutEnd: anchorLine }
}

function check(lines: string[], id: string): void {
  const got = findCalloutRangeInFile(lines, id)
  const want = findRangeRef(lines, id)
  if (got.calloutStart !== want.calloutStart || got.calloutEnd !== want.calloutEnd) {
    throw new Error(
      `不一致 id=${id}\nlines=${JSON.stringify(lines)}\ngot=${JSON.stringify(got)} want=${JSON.stringify(want)}`
    )
  }
}

describe('E-1 · findCalloutRangeInFile 合并单遍后优先级不变', () => {
  it('严格命中在文件末尾，宽松候选在前面 —— 仍取严格那条', () => {
    const lines = [
      '> [!highlight] 甲',
      '> 正文 ^hl-abc',
      '',
      '> [!highlight] 乙',
      '> ^hl-abc',
    ]
    check(lines, 'hl-abc')
    expect(findCalloutRangeInFile(lines, 'hl-abc')).toEqual({ calloutStart: 3, calloutEnd: 4 })
  })

  it('只有宽松候选时取首个宽松行', () => {
    const lines = ['> [!highlight] 甲', '> 正文 ^hl-x', '> [!highlight] 乙', '> 另一段 ^hl-x']
    check(lines, 'hl-x')
    expect(findCalloutRangeInFile(lines, 'hl-x')).toEqual({ calloutStart: 0, calloutEnd: 1 })
  })

  it('宽松优先于旧格式，即使旧格式行更靠前', () => {
    const lines = ['<!-- id:: hl-y -->', '> [!highlight] 甲', '> 正文 ^hl-y']
    check(lines, 'hl-y')
    expect(findCalloutRangeInFile(lines, 'hl-y')).toEqual({ calloutStart: 1, calloutEnd: 2 })
  })

  it('只有旧格式时能兜底命中', () => {
    const lines = ['> [!highlight] 甲', '<!-- id:: hl-z -->', '> 正文']
    check(lines, 'hl-z')
  })

  it('完全找不到（负路径）：每个文件只扫一遍，结果仍是 -1', () => {
    const lines = ['# 标题', '正文里提到 ^hl-other 但不在 callout 内', '> 引用别人 ^hl-another']
    check(lines, 'hl-none')
    expect(findCalloutRangeInFile(lines, 'hl-none')).toEqual({ calloutStart: -1, calloutEnd: -1 })
  })

  it('带前导 ^ 的入参与不带等价', () => {
    const lines = ['> [!highlight] 甲', '> ^hl-k']
    expect(findCalloutRangeInFile(lines, '^hl-k')).toEqual(findCalloutRangeInFile(lines, 'hl-k'))
  })

  it('嵌套 callout：锚点在内层时回溯到内层起始', () => {
    const lines = ['> [!highlight] 外层', '> > [!highlight] 内层', '> > ^hl-n', '> 外层正文']
    check(lines, 'hl-n')
    expect(findCalloutRangeInFile(lines, 'hl-n')).toEqual({ calloutStart: 1, calloutEnd: 2 })
  })
})
