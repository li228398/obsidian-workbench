import { describe, it, expect, afterEach } from '@jest/globals'
import { render, fireEvent, cleanup, waitFor, screen } from '@testing-library/react'
import { ComposeBookModal } from '../../src/components/ComposeBookModal'
import type { HighlightBlock } from '../../src/types'

afterEach(() => cleanup())

function blk(id: string, content: string, theme = ''): HighlightBlock {
  return {
    id,
    filePath: `笔记/${id}.md`,
    content,
    theme,
    tags: [],
    createdAt: 1764547200,
  } as HighlightBlock
}

function makeApp() {
  const created: Array<{ path: string; data: string }> = []
  const app = {
    vault: {
      getAbstractFileByPath: () => null,
      createFolder: async () => {},
      create: async (path: string, data: string) => {
        created.push({ path, data })
        return { path, basename: path.split('/').pop()!.replace(/\.md$/, '') }
      },
    },
    workspace: { getLeaf: () => ({ openFile: async () => {} }) },
  }
  return { app: app as any, created }
}

const blocks = [blk('a1', '甲内容', '甲主题'), blk('a2', '乙内容', '乙主题'), blk('a3', '丙内容', '丙主题')]

describe('ComposeBookModal 渲染与交互', () => {
  it('列出全部块，标题带块数', () => {
    const { app } = makeApp()
    render(<ComposeBookModal app={app} plugin={{ settings: {} }} blocks={blocks} onClose={() => {}} />)
    expect(screen.getByText(/成书（3 块/)).toBeTruthy()
    // 条目名在列表行、小标题、目录里各出现一次，故用 getAllByText
    expect(screen.getAllByText(/甲主题 · 甲内容/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/丙主题 · 丙内容/).length).toBeGreaterThan(0)
  })

  it('↓ 下移改变顺序（预览跟着变）', () => {
    const { app } = makeApp()
    const { container } = render(
      <ComposeBookModal app={app} plugin={{ settings: {} }} blocks={blocks} onClose={() => {}} />
    )
    const before = container.textContent || ''
    expect(before.indexOf('甲主题')).toBeLessThan(before.indexOf('乙主题'))

    fireEvent.click(screen.getAllByLabelText('下移')[0])
    const after = container.textContent || ''
    expect(after.indexOf('乙主题')).toBeLessThan(after.indexOf('甲主题'))
  })

  it('✕ 剔除后块数下降，首块的 ↑ 被禁用', () => {
    const { app } = makeApp()
    render(<ComposeBookModal app={app} plugin={{ settings: {} }} blocks={blocks} onClose={() => {}} />)
    fireEvent.click(screen.getAllByLabelText('剔除')[0])
    expect(screen.getByText(/成书（2 块/)).toBeTruthy()
    expect(screen.queryByText(/甲主题 · 甲内容/)).toBeNull()
    expect((screen.getAllByLabelText('上移')[0] as HTMLButtonElement).disabled).toBe(true)
  })

  it('关掉摘录/脚注后预览随之变化', () => {
    const { app } = makeApp()
    const { container } = render(
      <ComposeBookModal app={app} plugin={{ settings: {} }} blocks={blocks} onClose={() => {}} />
    )
    expect(container.textContent).toContain('— 来源：[^1]')
    fireEvent.click(screen.getByLabelText(/来源用脚注/))
    expect(container.textContent).toContain('— 来源：[[笔记/a1.md|a1.md]]')
  })

  it('生成书稿：按当前顺序落盘，带目录与脚注，成功后回调', async () => {
    const { app, created } = makeApp()
    let done: any = null
    render(
      <ComposeBookModal
        app={app}
        plugin={{ settings: {} }}
        blocks={blocks}
        onClose={() => {}}
        onDone={f => { done = f }}
      />
    )
    // 换顺序：把乙提到最前
    fireEvent.click(screen.getAllByLabelText('上移')[1])
    fireEvent.change(screen.getByPlaceholderText(/关于「联邦」的三章/), { target: { value: '测试书稿' } })
    fireEvent.click(screen.getByText('生成书稿'))

    await waitFor(() => expect(created.length).toBe(1))
    expect(created[0].path).toBe('田野牧场/文章库/测试书稿.md')
    const md = created[0].data
    // 2026-12-07：生成物首行是 frontmatter（03 识别用），标题在它之后
    expect(md.startsWith('---')).toBe(true)
    expect(md).toContain('hb-generated: book')
    expect(md.indexOf('# 测试书稿')).toBeGreaterThan(0)
    expect(md).toContain('## 目录')
    expect(md.indexOf('乙主题')).toBeLessThan(md.indexOf('甲主题'))
    expect(md).toContain('## 01 ')
    expect(md).toContain('[^1]: [[笔记/a2.md|a2.md]]')
    expect(done?.basename).toBe('测试书稿')
  })
})
