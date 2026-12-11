import { describe, it, expect } from '@jest/globals'

import { AtomicFileWriter } from '../../src/cache/fileUtils'
import { CacheManager } from '../../src/cache/cacheManager'

// B-1（2026-12-06）：数据文件损坏时不能当「没有数据」，更不能被空壳覆盖。
// 这组测试只覆盖新增的 readJSONChecked 与 CacheManager 的损坏恢复分支。

const DATA_DIR = '.obsidian/plugins/obsidian-highlight-blocks'
const DD = `${DATA_DIR}/dynamic-data.json`
const LASTGOOD = `${DD}.lastgood`

function makePlugin() {
  const files = new Map<string, string>()
  const adapter = {
    async exists(p: string) {
      if (files.has(p)) return true
      for (const key of files.keys()) if (key.startsWith(p + '/')) return true
      return false
    },
    async read(p: string) {
      if (!files.has(p)) throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' })
      return files.get(p) as string
    },
    async write(p: string, data: string) { files.set(p, data) },
    async writeBinary(p: string, data: ArrayBuffer) { files.set(p, Buffer.from(data).toString()) },
    async remove(p: string) { files.delete(p) },
    async rename(from: string, to: string) {
      if (!files.has(from)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      files.set(to, files.get(from) as string)
      files.delete(from)
    },
    async copy(from: string, to: string) {
      if (!files.has(from)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      files.set(to, files.get(from) as string)
    },
    async mkdir() { /* 内存模型里目录隐式存在 */ },
    async stat(p: string) {
      if (!files.has(p)) throw new Error('ENOENT')
      return { size: (files.get(p) as string).length, mtime: 0, ctime: 0 }
    },
  }
  const plugin: any = {
    manifest: { id: 'obsidian-highlight-blocks', dir: DATA_DIR },
    app: { vault: { configDir: '.obsidian', adapter } },
  }
  return { plugin, files }
}

const goodData = () => ({
  version: 1,
  blocks: { b1: { userRating: 4, diary: '今天读到好句', copiedCount: 2 } },
  deletedBlocks: [],
  stats: { totalViews: 3, lastOpened: 1 },
})

describe('AtomicFileWriter.readJSONChecked（区分缺失与损坏）', () => {
  it('文件不存在 → missing', async () => {
    const { plugin } = makePlugin()
    const w = new AtomicFileWriter(plugin)
    const r = await w.readJSONChecked(`${DATA_DIR}/nope.json`)
    expect(r.status).toBe('missing')
  })

  it('截断 JSON → corrupt，且不返回半截数据', async () => {
    const { plugin, files } = makePlugin()
    const w = new AtomicFileWriter(plugin)
    files.set(DD, '{"blocks": {"b1": {"user')
    const r = await w.readJSONChecked(DD)
    expect(r.status).toBe('corrupt')
  })

  it('空文件 → corrupt（写盘中断），不是 missing', async () => {
    const { plugin, files } = makePlugin()
    const w = new AtomicFileWriter(plugin)
    files.set(DD, '')
    const r = await w.readJSONChecked(DD)
    expect(r.status).toBe('corrupt')
  })

  it('正常文件 → ok', async () => {
    const { plugin, files } = makePlugin()
    const w = new AtomicFileWriter(plugin)
    files.set(DD, JSON.stringify(goodData()))
    const r: any = await w.readJSONChecked(DD)
    expect(r.status).toBe('ok')
    expect(r.data.blocks.b1.userRating).toBe(4)
  })
})

describe('CacheManager 损坏恢复（B-1）', () => {
  it('损坏 + 有 lastgood → 恢复快照、坏文件改名留证、绝不写空壳', async () => {
    const { plugin, files } = makePlugin()
    files.set(DD, '{"blocks": {broken')
    files.set(LASTGOOD, JSON.stringify(goodData()))
    const cm: any = new CacheManager(plugin)

    const data = await cm.loadDynamicData()

    expect(data?.blocks?.b1?.userRating).toBe(4)
    // 坏文件被改名留证，内容仍在
    const corruptKeys = [...files.keys()].filter((k) => k.includes('.corrupt-'))
    expect(corruptKeys.length).toBe(1)
    expect(files.get(corruptKeys[0])).toBe('{"blocks": {broken')
    // 目标文件被快照内容顶回去，而不是空壳
    const restored = JSON.parse(files.get(DD) as string)
    expect(restored.blocks.b1.diary).toBe('今天读到好句')
  })

  it('损坏 + 无 lastgood → 返回 null 交给迁移兜底，坏文件留证且不覆盖', async () => {
    const { plugin, files } = makePlugin()
    files.set(DD, 'not json at all')
    const cm: any = new CacheManager(plugin)

    const data = await cm.loadDynamicData()

    expect(data).toBeNull()
    const corruptKeys = [...files.keys()].filter((k) => k.includes('.corrupt-'))
    expect(corruptKeys.length).toBe(1)
    // 此刻目标文件应已不存在（改名走了），不存在任何「空壳」被写回
    expect(files.has(DD)).toBe(false)
  })

  it('lastgood 本身也坏了 → 弃用它，仍以坏文件留证收场', async () => {
    const { plugin, files } = makePlugin()
    files.set(DD, '{"oops"')
    files.set(LASTGOOD, '{"also broken')
    const cm: any = new CacheManager(plugin)

    const data = await cm.loadDynamicData()

    expect(data).toBeNull()
    expect(files.has(LASTGOOD)).toBe(false) // 坏快照被删，避免反复拿来顶
    const corruptKeys = [...files.keys()].filter((k) => k.includes('.corrupt-'))
    expect(corruptKeys.length).toBe(1)
  })

  it('正常加载时顺手拍一张 lastgood（单份覆盖）', async () => {
    const { plugin, files } = makePlugin()
    files.set(DD, JSON.stringify(goodData()))
    const cm: any = new CacheManager(plugin)

    const data = await cm.loadDynamicData()
    expect(data?.blocks?.b1?.copiedCount).toBe(2)

    // snapshot 是 fire-and-forget，等一轮微任务
    await new Promise((r) => setTimeout(r, 20))
    expect(files.has(LASTGOOD)).toBe(true)
    expect(JSON.parse(files.get(LASTGOOD) as string).blocks.b1.userRating).toBe(4)
  })
})

describe('CacheManager 镜像兜底（B-2b：镜像只能救评分/收藏，日记不在里面）', () => {
  const MIRROR = '高亮块镜像/snapshot.json'
  const mirrorSnap = () => ({
    schemaVersion: 1,
    blocks: [
      { id: 'b1', content: 'x', tags: [], filePath: 'a.md', fileName: 'a.md', createdAt: 1, updatedAt: 2, contentHash: 'h', meta: { copiedCount: 5, lastCopiedAt: 9, isFavorite: true, isStar: false, lastAccessedAt: 8, userRating: 5 } },
      { id: 'b2', content: 'y', tags: [], filePath: 'a.md', fileName: 'a.md', createdAt: 1, updatedAt: 2, contentHash: 'h2', meta: { copiedCount: 0, lastCopiedAt: null, isFavorite: false, isStar: true, lastAccessedAt: null } },
    ],
    deletedBlocks: [{ id: 'b3', deletedAt: 7 }],
  })

  it('损坏 + 无 lastgood + 有镜像 → 从镜像恢复评分/收藏，日记不出现在结果里', async () => {
    const { plugin, files } = makePlugin()
    files.set(DD, '{"blocks": {oops')
    files.set(MIRROR, JSON.stringify(mirrorSnap()))
    const cm: any = new CacheManager(plugin)

    const data = await cm.loadDynamicData()

    expect(data?.blocks?.b1?.userRating).toBe(5)
    expect(data?.blocks?.b1?.isFavorite).toBe(true)
    expect(data?.blocks?.b1?.copiedCount).toBe(5)
    expect(data?.blocks?.b2?.isStar).toBe(true)
    expect(data?.deletedBlocks?.[0]?.id).toBe('b3')
    // 镜像里没有日记：不能凭空造出来
    expect((data?.blocks?.b1 as any)?.diary).toBeUndefined()
    // 坏文件仍然留证
    expect([...files.keys()].filter((k) => k.includes('.corrupt-')).length).toBe(1)
  })

  it('镜像存在但 blocks 为空 → 不拿空镜像顶，仍以空数据启动', async () => {
    const { plugin, files } = makePlugin()
    files.set(DD, '{"blocks": {oops')
    files.set(MIRROR, JSON.stringify({ schemaVersion: 1, blocks: [] }))
    const cm: any = new CacheManager(plugin)

    const data = await cm.loadDynamicData()
    expect(data).toBeNull()
  })
})