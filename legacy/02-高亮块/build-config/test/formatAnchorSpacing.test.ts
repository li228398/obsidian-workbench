import { fixAnchorSpacing, inspectFormatIssues } from '../../src/services/formatAudit'

describe('fixAnchorSpacing（锚点后缺空行护栏）', () => {
  it('锚点后紧跟外部正文 → 补一个空行，且体检不再报 anchor-no-blank-after', () => {
    const src = '> [!highlight-a]\n> 正文\n> ^hl-abc12\n外部第一行\n外部第二行'
    const res = fixAnchorSpacing(src)
    expect(res.fixed).toBe(1)
    expect(res.content).toBe('> [!highlight-a]\n> 正文\n> ^hl-abc12\n\n外部第一行\n外部第二行')
    expect(inspectFormatIssues(res.content).some((i) => i.kind === 'anchor-no-blank-after')).toBe(false)
  })

  it('已有空行 / 文件末尾的锚点 → 不动', () => {
    const a = '> ^hl-abc12\n\n后续'
    expect(fixAnchorSpacing(a).fixed).toBe(0)
    expect(fixAnchorSpacing('> ^hl-abc12').fixed).toBe(0)
  })

  it('锚点后还是 > 正文（另一种病）→ 不动，避免把块拆坏', () => {
    const src = '> ^hl-abc12\n> 被错放的正文'
    expect(fixAnchorSpacing(src).fixed).toBe(0)
    expect(inspectFormatIssues(src).some((i) => i.kind === 'anchor-before-content')).toBe(true)
  })

  it('代码围栏里的示例锚点 → 不动', () => {
    const src = '```md\n^hl-abc12\n普通文本\n```'
    expect(fixAnchorSpacing(src).fixed).toBe(0)
  })

  it('多处锚点 → 按出现次数补', () => {
    const src = '^hl-a1\n甲\n\n^hl-b2\n乙'
    expect(fixAnchorSpacing(src).fixed).toBe(2)
  })
})
