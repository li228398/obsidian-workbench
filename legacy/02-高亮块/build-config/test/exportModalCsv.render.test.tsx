import { describe, it, expect, afterEach } from '@jest/globals'
import { render, fireEvent, cleanup, screen } from '@testing-library/react'
import { ExportModal } from '../../src/components/ExportModal'
import type { HighlightBlock } from '../../src/types'

afterEach(() => cleanup())

const blocks = [
  {
    id: 'b1',
    filePath: '笔记/甲.md',
    fileName: '甲.md',
    content: '正文',
    theme: '主题甲',
    tags: ['#t1'],
    createdAt: 1764547200,
  } as unknown as HighlightBlock,
]

describe('ExportModal · CSV（Anki）入口', () => {
  it('默认三种格式，CSV 需要主动选', () => {
    render(<ExportModal blocks={blocks} onClose={() => {}} />)
    expect(screen.getByLabelText(/Markdown/)).toBeTruthy()
    expect(screen.getByLabelText(/CSV（Anki）/)).toBeTruthy()
    // 未选 CSV 时不显示 Anki 操作提示
    expect(screen.queryByText(/导入文件/)).toBeNull()
  })

  it('选 CSV 后出现导入指引，元数据开关隐藏（列结构固定，勾了也不会多一列）', () => {
    const { container } = render(<ExportModal blocks={blocks} onClose={() => {}} />)
    fireEvent.click(screen.getByLabelText(/CSV（Anki）/))
    expect(screen.getByText(/导入文件/)).toBeTruthy()
    const metaLabel = Array.from(container.querySelectorAll('label')).find(l =>
      (l.textContent || '').includes('包含元数据')
    ) as HTMLLabelElement
    expect(metaLabel.style.display).toBe('none')
  })
})
