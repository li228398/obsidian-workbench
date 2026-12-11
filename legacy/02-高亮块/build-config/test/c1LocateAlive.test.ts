import { describe, it, expect } from '@jest/globals'
import { locateAliveAnchorLine } from '../../src/services/locationService'

/**
 * C-1（2026-12-06）：卡片 → 正文定位的「还活着吗」判据。
 *
 * 旧实现（main.openFileAtLine）只查「文件里还有没有这一行 ^hl-x」，
 * 于是 callout 头被手动删掉、只剩锚点的幽灵块会被判存活 → openLinkText 吸附到
 * 上一个块的 callout，用户看到「点 A 跳到 B」。
 *
 * 现在统一走 anchorGuard 的有主锚点口径（锚点 + 同层 callout 头），本文件锁死这个口径。
 */

const doc = (...lines: string[]) => lines.join('\n')

describe('locateAliveAnchorLine · 正常块', () => {
  it('callout 头 + 锚点同层 → 返回锚点行号（0 基）', () => {
    const content = doc(
      '# 标题',
      '',
      '> [!highlight-a] 标题',
      '> 正文内容',
      '> ^hl-aaa',
      '',
      '后文',
    )
    expect(locateAliveAnchorLine(content, 'hl-aaa')).toBe(4)
  })

  it('文档里有两个块 → 各自命中自己的锚点，不串位', () => {
    const content = doc(
      '> [!highlight-a] A',
      '> A 正文',
      '> ^hl-aaa',
      '',
      '> [!highlight-b] B',
      '> B 正文',
      '> ^hl-bbb',
    )
    expect(locateAliveAnchorLine(content, 'hl-aaa')).toBe(2)
    expect(locateAliveAnchorLine(content, 'hl-bbb')).toBe(6)
  })

  it('嵌套块：内层锚点归属内层 callout', () => {
    const content = doc(
      '> [!highlight-a] 外层',
      '> 外层正文',
      '> > [!highlight-b] 内层',
      '> > 内层正文',
      '> > ^hl-bbb',
      '> ^hl-aaa',
    )
    expect(locateAliveAnchorLine(content, 'hl-bbb')).toBe(4)
    expect(locateAliveAnchorLine(content, 'hl-aaa')).toBe(5)
  })
})

describe('locateAliveAnchorLine · 失联（旧判据会误判为存活）', () => {
  it('幽灵块：callout 头被删、只剩锚点 → -1（应提示已失联）', () => {
    const content = doc('> [!highlight-a] A', '> A 正文', '> ^hl-aaa', '', '> ^hl-bbb')
    expect(locateAliveAnchorLine(content, 'hl-bbb')).toBe(-1)
  })

  it('锚点被手动删掉 → -1', () => {
    const content = doc('> [!highlight-a] A', '> A 正文')
    expect(locateAliveAnchorLine(content, 'hl-aaa')).toBe(-1)
  })

  it('文件里只有 [[#^hl-aaa]] 引用，没有锚点行 → -1', () => {
    const content = doc('参见 [[#^hl-aaa]]', '> [!highlight-a] A', '> A 正文')
    expect(locateAliveAnchorLine(content, 'hl-aaa')).toBe(-1)
  })

  it('同一 callout 里两个锚点：第二个不算存活（B-1 幽灵口径）', () => {
    const content = doc('> [!highlight-a] A', '> A 正文', '> ^hl-aaa', '> ^hl-bbb')
    expect(locateAliveAnchorLine(content, 'hl-aaa')).toBe(2)
    expect(locateAliveAnchorLine(content, 'hl-bbb')).toBe(-1)
  })

  it('空内容 / 空 id → -1，不抛', () => {
    expect(locateAliveAnchorLine('', 'hl-aaa')).toBe(-1)
    expect(locateAliveAnchorLine('> [!highlight-a] A\n> ^hl-aaa', '')).toBe(-1)
  })
})
