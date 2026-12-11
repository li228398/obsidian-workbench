import { describe, it, expect } from '@jest/globals'
import {
  bookItemLabel,
  buildBookMarkdown,
  createBookFile,
  COMPOSE_BOOK_DEFAULTS,
  buildArticleMarkdown,
  type ComposeBookOptions,
} from '../../src/services/composeService'
import type { HighlightBlock } from '../../src/types'

function blk(id: string, content: string, extra: Partial<HighlightBlock> = {}): HighlightBlock {
  return {
    id,
    filePath: '笔记/' + id + '.md',
    content,
    theme: '',
    tags: [],
    createdAt: 1764547200, // 2025-12-01（秒级）
    ...extra,
  } as HighlightBlock
}

const opts = (o: Partial<ComposeBookOptions> = {}): ComposeBookOptions => ({
  ...COMPOSE_BOOK_DEFAULTS,
  title: '测试书',
  ...o,
})

describe('buildBookMarkdown 顺序由人定', () => {
  it('不排序、不分组：传入什么顺序就出什么顺序（与一键成文相反）', () => {
    const a = blk('a1', '丙内容', { theme: '丙主题' })
    const b = blk('b1', '甲内容', { theme: '甲主题' })
    const md = buildBookMarkdown([a, b], opts({ footnotes: false }))
    expect(md.indexOf('丙主题')).toBeLessThan(md.indexOf('甲主题'))
    // 不得出现「一键成文」那样的分组标题
    expect(md).not.toContain('## 甲主题\n')
  })

  it('小标题按 01/02 递补零，嵌入引用用 #^id', () => {
    const md = buildBookMarkdown([blk('a1', '第一段'), blk('a2', '第二段')], opts())
    expect(md).toContain('## 01 ')
    expect(md).toContain('## 02 ')
    expect(md).toContain('![[笔记/a1.md#^a1]]')
    expect(md).toContain('![[笔记/a2.md#^a2]]')
  })

  it('关掉小标题后不再输出 ## 序号', () => {
    const md = buildBookMarkdown([blk('a1', '第一段')], opts({ headings: false }))
    expect(md).not.toContain('## 01')
  })
})

describe('目录', () => {
  it('两块不给目录（短语不需要目录）', () => {
    const md = buildBookMarkdown([blk('a1', '一'), blk('a2', '二')], opts())
    expect(md).not.toContain('## 目录')
  })

  it('三块给有序目录，序号与正文小标题一致', () => {
    const md = buildBookMarkdown([blk('a1', '一'), blk('a2', '二'), blk('a3', '三')], opts())
    expect(md).toContain('## 目录')
    expect(md).toContain('\n1. 一\n2. 二\n3. 三\n')
  })

  it('显式关掉目录时即使块多也不给', () => {
    const three = [blk('a1', '一'), blk('a2', '二'), blk('a3', '三')]
    expect(buildBookMarkdown(three, opts({ toc: false }))).not.toContain('## 目录')
  })
})

describe('来源：脚注 / 行内', () => {
  it('脚注模式：正文只留 [^n]，文末统一列来源', () => {
    const md = buildBookMarkdown([blk('a1', '一', { theme: '主题甲' })], opts())
    expect(md).toContain('— 来源：[^1]')
    expect(md).toContain('## 来源')
    expect(md).toContain('[^1]: [[笔记/a1.md|a1.md]] · 主题：主题甲 · 创建于 2025-12-01')
    // 正文里不该再出现行内 wikilink 来源
    expect(md).not.toContain('— 来源：[[笔记/a1.md|a1.md]]')
  })

  it('关掉脚注：每块行内给来源，且不出「来源」节', () => {
    const md = buildBookMarkdown([blk('a1', '一')], opts({ footnotes: false }))
    expect(md).toContain('— 来源：[[笔记/a1.md|a1.md]] · 创建于 2025-12-01')
    expect(md).not.toContain('## 来源')
    expect(md).not.toContain('[^1]')
  })

  it('脚注编号与块顺序一一对应（剔块后仍连续）', () => {
    const md = buildBookMarkdown([blk('a2', '二'), blk('a5', '五')], opts())
    expect(md).toContain('[^1]: [[笔记/a2.md|a2.md]]')
    expect(md).toContain('[^2]: [[笔记/a5.md|a5.md]]')
    expect(md).not.toContain('[^3]')
  })
})

describe('摘录', () => {
  it('多行原文每行都加引用符', () => {
    const md = buildBookMarkdown([blk('a1', '第一行\n第二行')], opts())
    expect(md).toContain('> 第一行\n> 第二行')
  })

  it('关掉摘录后不出引用块原文，但嵌入引用与条目标签还在', () => {
    // 注意：条目名（小标题/目录）本就是「主题 · 首句」，所以首句会以标签形式残留 ≤24 字——
    // 这是刻意的（没有标签目录就没法读），真正要断的是整段引用块。
    const md = buildBookMarkdown(
      [blk('a1', '第一行正文写了很长很长很长很长的内容超过二十四个字了\n第二行不该整段搬进来')],
      opts({ includeQuote: false, footnotes: false })
    )
    expect(md).not.toContain('> 第一行正文')
    expect(md).not.toContain('第二行不该整段搬进来')
    expect(md).toContain('![[笔记/a1.md#^a1]]')
  })
})

describe('bookItemLabel 条目名', () => {
  it('主题 + 首句，超过 24 字截断并加省略号', () => {
    const long = '这是一段很长很长很长很长的正文内容需要截断处理才好看'
    expect(bookItemLabel(blk('a1', long, { theme: '主题甲' }), 0)).toBe('主题甲 · ' + long.slice(0, 24) + '…')
    // 边界：正好 24 字不截断
    expect(bookItemLabel(blk('a2', '这是一段很长很长很长的正文内容需要截断处理才好看'), 0)).toBe(
      '这是一段很长很长很长的正文内容需要截断处理才好看'
    )
  })

  it('无主题时退回首句；都空时给「第 N 块」而不是「未命名」', () => {
    expect(bookItemLabel(blk('a1', '只有正文'), 0)).toBe('只有正文')
    expect(bookItemLabel(blk('a1', '   '), 2)).toBe('第 3 块')
  })

  it('同主题多块也能在目录里区分（靠首句）', () => {
    const one = bookItemLabel(blk('a1', '第一个要点', { theme: '同题' }), 0)
    const two = bookItemLabel(blk('a2', '第二个要点', { theme: '同题' }), 1)
    expect(one).not.toBe(two)
  })
})

describe('脏数据不炸（铁律）', () => {
  it('theme 是数字 / content 是 null / tags 非数组 / createdAt 非法', () => {
    const dirty = {
      id: 'd1',
      filePath: 'x.md',
      content: null,
      theme: 123,
      tags: 'not-array',
      createdAt: 'abc',
    } as unknown as HighlightBlock
    const md = buildBookMarkdown([dirty], opts())
    expect(md).toContain('![[x.md#^d1]]')
    expect(md).toContain('创建于 unknown')
    expect(md).not.toContain('主题：123')
  })

  it('没有 id 或 filePath 的块被过滤，不算块数', () => {
    const md = buildBookMarkdown(
      [blk('a1', '一'), { id: '', filePath: '', content: '坏块' } as unknown as HighlightBlock],
      opts()
    )
    expect(md).toContain('由 1 个高亮块成书')
    expect(md).not.toContain('坏块')
  })

  it('空列表给占位，不出半篇空壳', () => {
    const md = buildBookMarkdown([], opts())
    expect(md).toContain('# 测试书')
    expect(md).toContain('还没有选中的高亮块')
    expect(md).not.toContain('## 来源')
  })

  it('缺书名时兜底「未命名成书」', () => {
    expect(buildBookMarkdown([blk('a1', '一')], opts({ title: '   ' }))).toContain('# 未命名成书')
  })
})

describe('createBookFile 落盘', () => {
  function fakeApp(existing: string[] = []) {
    const created: Array<{ path: string; data: string }> = []
    const files = new Set(existing)
    const app = {
      vault: {
        getAbstractFileByPath: (p: string) => (files.has(p) ? { path: p } : null),
        createFolder: async () => {},
        create: async (p: string, data: string) => {
          created.push({ path: p, data })
          files.add(p)
          return { path: p, basename: p.split('/').pop()!.replace(/\.md$/, '') }
        },
      },
    }
    return { app: app as any, created }
  }

  it('写入工坊目录，重名自动 (2)', async () => {
    const { app, created } = fakeApp(['田野牧场/文章库/测试书.md'])
    const file = await createBookFile(app, {}, [blk('a1', '一')], opts())
    expect(created[0].path).toBe('田野牧场/文章库/测试书 (2).md')
    expect(created[0].data).toContain('![[笔记/a1.md#^a1]]')
    expect((file as any).basename).toBe('测试书 (2)')
  })

  it('尊重插件设置里的自定义工坊目录', async () => {
    const { app, created } = fakeApp()
    await createBookFile(app, { settings: { workshopFolder: '自定义/书库' } }, [blk('a1', '一')], opts())
    expect(created[0].path).toBe('自定义/书库/测试书.md')
  })

  it('书名含非法路径字符时替换为下划线', async () => {
    const { app, created } = fakeApp()
    await createBookFile(app, {}, [blk('a1', '一')], opts({ title: 'a/b:c*d' }))
    expect(created[0].path).toBe('田野牧场/文章库/a_b_c_d.md')
  })
})

describe('生成物的跨插件排除标记（V1 前置，2026-12-07）', () => {
  // 03 的重复标题检测 / 链接体检按 frontmatter 的 hb-generated 跳过生成物。
  // 标记丢了 = 成书里的 `## 01 主题 · 首句` 被当成用户标题报重复，且会越用越吵。
  it('成书首行是 frontmatter，且写了 hb-generated: book', () => {
    const md = buildBookMarkdown([blk('a1', '一')], opts({ headings: true }))
    expect(md.startsWith('---\n')).toBe(true)
    expect(md).toContain('hb-generated: book')
    expect(md).toContain('hb-plugin: highlight-blocks')
  })

  it('一键成文写 hb-generated: article', () => {
    const md = buildArticleMarkdown([blk('a1', '一')], {
      title: '测试文',
      groupBy: 'theme',
      template: 'compact',
      includeQuote: false,
    })
    expect(md.startsWith('---\n')).toBe(true)
    expect(md).toContain('hb-generated: article')
  })

  it('落盘文件也带标记（不是只在内存字符串里）', async () => {
    const created: Array<{ path: string; data: string }> = []
    const app = {
      vault: {
        getAbstractFileByPath: () => null,
        createFolder: async () => {},
        create: async (p: string, data: string) => {
          created.push({ path: p, data })
          return { path: p, basename: p.split('/').pop()!.replace(/\.md$/, '') }
        },
      },
    }
    await createBookFile(app as any, {}, [blk('a1', '一')], opts())
    expect(created[0].data).toContain('hb-generated: book')
  })
})