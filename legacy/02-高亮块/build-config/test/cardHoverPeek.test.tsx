/**
 * F-1（2026-12-06）：紧凑卡悬停 300ms 就地展开全文。
 *
 * 要守住三件事：
 *   1) 300ms 之前不展开（防止鼠标扫过一串卡片时全都在闪）；
 *   2) 到点后正文不再被截断（3 行 clamp 解除），移开鼠标立刻收回；
 *   3) 非紧凑卡本来就是全文，悬停不产生任何状态变化（不做无意义的 re-render）。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { HighlightBlockCard } from '../../src/components/HighlightBlockCard'

jest.mock('../../src/components/MarkdownContent', () => ({
  MarkdownContent: ({ content }: { content: string }) => <span data-testid="md">{content}</span>,
}))

const block: any = {
  id: 'blk1',
  content: '第一行标题\n第二行正文\n第三行正文\n第四行正文\n第五行正文\n第六行正文',
  filePath: 'notes/a.md',
  fileName: 'a',
  createdAt: Date.now(),
  tags: [],
  level: 2,
  line: 10,
  position: { startLine: 10 },
}

const appStub: any = {
  vault: {
    getAbstractFileByPath: () => null,
    getMarkdownFiles: () => [],
    cachedRead: async () => '',
    read: async () => '',
  },
  metadataCache: { getFileCache: () => null },
  workspace: { getActiveFile: () => null, on: () => ({}) },
}

function renderCard(compact: boolean) {
  return render(
    <HighlightBlockCard
      app={appStub}
      block={block}
      onCopy={() => {}}
      onNavigate={() => {}}
      compact={compact}
    /> as any
  )
}

function contentEl(container: HTMLElement): HTMLElement {
  const el = container.querySelector('.hb-card-content-compact, .hb-card-content') as HTMLElement
  expect(el).toBeTruthy()
  return el
}

afterEach(() => {
  cleanup()
  jest.useRealTimers()
})

test('F-1：紧凑卡悬停 300ms 后才解除 3 行截断，移开即收回', () => {
  jest.useFakeTimers()
  const { container } = renderCard(true)
  const card = container.firstElementChild as HTMLElement
  const content = contentEl(container)

  // 初始仍受 clamp 约束（靠 class 生效）
  expect(content.className).toContain('hb-card-content-compact')
  expect(content.style.overflow).toBe('')

  fireEvent.mouseEnter(card)
  act(() => { jest.advanceTimersByTime(299) })
  expect(contentEl(container).style.overflow).toBe('') // 差 1ms 不展开

  act(() => { jest.advanceTimersByTime(1) })
  expect(contentEl(container).style.overflow).toBe('visible')
  expect(contentEl(container).style.webkitLineClamp).toBe('unset')

  fireEvent.mouseLeave(card)
  expect(contentEl(container).style.overflow).toBe('')
})

test('F-1：悬停未满 300ms 就移开，不会展开', () => {
  jest.useFakeTimers()
  const { container } = renderCard(true)
  const card = container.firstElementChild as HTMLElement

  fireEvent.mouseEnter(card)
  act(() => { jest.advanceTimersByTime(120) })
  fireEvent.mouseLeave(card)
  act(() => { jest.advanceTimersByTime(500) })

  expect(contentEl(container).style.overflow).toBe('')
})

test('F-1：非紧凑卡悬停不改变正文样式（本来就是全文）', () => {
  jest.useFakeTimers()
  const { container } = renderCard(false)
  const card = container.firstElementChild as HTMLElement

  fireEvent.mouseEnter(card)
  act(() => { jest.advanceTimersByTime(400) })

  const content = contentEl(container)
  expect(content.className).toContain('hb-card-content')
  expect(content.className).not.toContain('compact')
  expect(content.style.overflow).toBe('')
})
