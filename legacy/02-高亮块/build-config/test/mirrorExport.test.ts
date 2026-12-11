/**
 * 轨道 A（2026-12-06）：外部只读镜像的白名单投影 + 增量写。
 *
 * 这个测试要盯死的三件事：
 *   1) `content` / `note` 绝不能出现在镜像里（插件自己的存储里它们是和块同层的）；
 *   2) 内容没变时第二次调用不写盘（否则每次保存都在重写同一份 JSON）；
 *   3) 改一个文件只重写它所在的分片，其余分片不碰。
 */
import {
  MIRROR_DIR,
  MIRROR_INDEX_FILE,
  MIRROR_SHARD_DIR,
  buildMirror,
  cancelScheduledMirror,
  forgetMirrorState,
  fingerprint,
  projectBlock,
  scheduleMirrorExport,
  shardNameOf,
  writeMirror,
  type MirrorSink,
} from '../../src/services/mirrorExport'

const baseBlock = {
  id: 'hl-1',
  title: '为了追求区域的协调发展',
  content: '为了追求区域的协调发展，许多大都市地区尝试着进行区域范围的改革与规划。',
  note: '这是我自己的私房话，不该出现在镜像里',
  tags: ['欧洲', '联邦'],
  theme: '联邦',
  filePath: '1城市规划/1.12双层制大都市区政府.md',
  fileName: '1.12双层制大都市区政府.md',
  lineNumber: 188,
  createdAt: 1790333195000,
  updatedAt: 1790333195000,
  fileModifiedAt: 1791247351873,
}

function memSink() {
  const files = new Map<string, string>()
  const writes: string[] = []
  const sink: MirrorSink = {
    exists: async (p: string) => files.has(p) || [...files.keys()].some(k => k.startsWith(p + '/')),
    mkdir: async () => {},
    write: async (p: string, data: string) => {
      files.set(p, data)
      writes.push(p)
    },
    remove: async (p: string) => {
      files.delete(p)
    },
    list: async (dir: string) => ({
      files: [...files.keys()].filter(k => k.startsWith(dir + '/') && !k.slice(dir.length + 1).includes('/')),
      folders: [],
    }),
  }
  return { sink, files, writes }
}

describe('轨道 A 镜像：字段白名单', () => {
  test('投影只留白名单字段，content / note 被丢掉', () => {
    const p = projectBlock(baseBlock as any)!
    expect(p.id).toBe('hl-1')
    expect(p.title).toBe('为了追求区域的协调发展')
    expect(p.tags).toEqual(['欧洲', '联邦'])
    expect(p.theme).toBe('联邦')
    expect(p.lineNumber).toBe(188)
    expect(Object.keys(p)).not.toContain('content')
    expect(Object.keys(p)).not.toContain('note')
    expect(JSON.stringify(p)).not.toContain('私房话')
    expect(JSON.stringify(p)).not.toContain('大都市地区尝试着')
  })

  test('没有 id 的块不进镜像；坏 tags 被过滤', () => {
    expect(projectBlock({ content: 'x' } as any)).toBeNull()
    const p = projectBlock({ id: 'hl-2', tags: ['a', 1 as any, null as any, 'b'] } as any)!
    expect(p.tags).toEqual(['a', 'b'])
  })

  test('同一路径永远落在同一分片', () => {
    const a = shardNameOf('a/b.md')
    expect(shardNameOf('a/b.md')).toBe(a)
    expect(a).toMatch(/^f\d{2}\.json$/)
  })
})

describe('轨道 A 镜像：指纹与增量', () => {
  test('同样的块表产出同样的 sourceHash（顺序无关）', () => {
    const b2 = { ...baseBlock, id: 'hl-2', filePath: 'a/other.md' }
    const x = buildMirror([baseBlock as any, b2 as any])
    const y = buildMirror([b2 as any, baseBlock as any])
    expect(x.index.sourceHash).toBe(y.index.sourceHash)
  })

  test('只改正文（content）不影响指纹——镜像本来就不含正文', () => {
    const before = buildMirror([baseBlock as any])
    const after = buildMirror([{ ...baseBlock, content: '完全换一段正文' } as any])
    expect(after.index.sourceHash).toBe(before.index.sourceHash)
  })

  test('改标题会改变指纹，且只影响一个分片', () => {
    const other = { ...baseBlock, id: 'hl-9', filePath: 'z/别的.md' }
    const before = buildMirror([baseBlock as any, other as any])
    const after = buildMirror([{ ...baseBlock, title: '换个标题' } as any, other as any])
    expect(after.index.sourceHash).not.toBe(before.index.sourceHash)
    const changed = Object.keys(after.shards).filter(k => JSON.stringify(after.shards[k]) !== JSON.stringify(before.shards[k]))
    expect(changed.length).toBe(1)
  })

  test('写盘：首次写分片 + index，第二次内容没变则完全跳过', async () => {
    const { sink, files, writes } = memSink()
    const key = {}
    forgetMirrorState(key)

    const first = await writeMirror(key, sink, [baseBlock as any])
    expect(first.skipped).toBe(false)
    expect(writes).toContain(`${MIRROR_DIR}/${MIRROR_INDEX_FILE}`)
    expect(writes.some(p => p.startsWith(`${MIRROR_DIR}/${MIRROR_SHARD_DIR}/`))).toBe(true)

    const index = JSON.parse(files.get(`${MIRROR_DIR}/${MIRROR_INDEX_FILE}`)!)
    expect(index.schemaVersion).toBe(2)
    expect(index.excludes).toEqual(['content', 'note'])
    expect(index.blockCount).toBe(1)
    expect(index.fileCount).toBe(1)
    expect(index.generatedAt).toBeGreaterThan(0)

    writes.length = 0
    const second = await writeMirror(key, sink, [{ ...baseBlock, content: '又换正文' } as any])
    expect(second.skipped).toBe(true)
    expect(second.reason).toBe('unchanged')
    expect(writes.length).toBe(0)
  })

  test('改一个文件只重写一个分片（index 仍会更新 generatedAt）', async () => {
    const other = { ...baseBlock, id: 'hl-9', filePath: 'z/别的.md' }
    const { sink, writes } = memSink()
    const key = {}
    forgetMirrorState(key)

    await writeMirror(key, sink, [baseBlock as any, other as any])
    writes.length = 0

    await writeMirror(key, sink, [{ ...baseBlock, title: '换个标题' } as any, other as any])
    const shardWrites = writes.filter(p => p.includes(`/${MIRROR_SHARD_DIR}/`))
    expect(shardWrites.length).toBe(1)
    expect(writes).toContain(`${MIRROR_DIR}/${MIRROR_INDEX_FILE}`)
  })

  test('空库且盘上没有镜像：不建目录、不写文件', async () => {
    const { sink, writes } = memSink()
    const key = {}
    forgetMirrorState(key)
    const res = await writeMirror(key, sink, [])
    expect(res.skipped).toBe(true)
    expect(res.reason).toBe('empty')
    expect(writes.length).toBe(0)
  })

  test('块全部删光：写空 index 并清掉遗留分片（旧实现把幽灵块留在盘上）', async () => {
    const { sink, files } = memSink()
    const key = {}
    forgetMirrorState(key)
    await writeMirror(key, sink, [baseBlock as any])
    expect([...files.keys()].some(p => p.includes(`/${MIRROR_SHARD_DIR}/`))).toBe(true)

    const res = await writeMirror(key, sink, [])
    expect(res.skipped).toBe(false)
    expect(res.removedShards).toBeGreaterThan(0)

    const index = JSON.parse(files.get(`${MIRROR_DIR}/${MIRROR_INDEX_FILE}`)!)
    expect(index.blockCount).toBe(0)
    expect(index.files).toEqual([])
    expect(index.checksums).toEqual({})
    expect([...files.keys()].filter(p => p.includes(`/${MIRROR_SHARD_DIR}/`))).toEqual([])
  })

  test('某个文件被删空：只删它那片，其他分片原样保留', async () => {
    const other = { ...baseBlock, id: 'hl-9', filePath: 'z/别的.md' }
    const used = new Set([shardNameOf(baseBlock.filePath), shardNameOf(other.filePath)])
    let third = { ...baseBlock, id: 'hl-8', filePath: 'z/third.md' }
    let i = 0
    while (used.has(shardNameOf(third.filePath))) third = { ...baseBlock, id: 'hl-8', filePath: `z/third-${++i}.md` }

    const { sink, files } = memSink()
    const key = {}
    forgetMirrorState(key)
    await writeMirror(key, sink, [baseBlock as any, other as any, third as any])
    const stale = `${MIRROR_DIR}/${MIRROR_SHARD_DIR}/${shardNameOf(third.filePath)}`
    expect(files.has(stale)).toBe(true)

    const res = await writeMirror(key, sink, [baseBlock as any, other as any])
    expect(res.removedShards).toBe(1)
    expect(files.has(stale)).toBe(false)
    expect(files.has(`${MIRROR_DIR}/${MIRROR_SHARD_DIR}/${shardNameOf(other.filePath)}`)).toBe(true)
  })
})

describe('轨道 A 镜像：分片校验和（A-1 尾巴三）', () => {
  test('index 列出每个分片的校验和，且与盘上文字算出来的一致', async () => {
    const b2 = { ...baseBlock, id: 'hl-2', filePath: 'z/别的.md' }
    const { sink, files } = memSink()
    const key = {}
    forgetMirrorState(key)
    await writeMirror(key, sink, [baseBlock as any, b2 as any])

    const index = JSON.parse(files.get(`${MIRROR_DIR}/${MIRROR_INDEX_FILE}`)!)
    expect(index.checksumAlgorithm).toBe('fnv1a32')
    expect(Object.keys(index.checksums).length).toBeGreaterThan(0)

    // 用与实现在同一套规则的 FNV-1a 独立复算，避免「自己验自己」的空转
    const fnv = (text: string): string => {
      let h = 2166136261
      for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i)
        h = Math.imul(h, 16777619)
      }
      return (h >>> 0).toString(16).padStart(8, '0')
    }
    for (const [name, sum] of Object.entries(index.checksums as Record<string, string>)) {
      const disk = files.get(`${MIRROR_DIR}/${MIRROR_SHARD_DIR}/${name}`)
      expect(disk).toBeTruthy()
      expect(fnv(disk!)).toBe(sum)
    }
  })

  test('分片被改过（哪怕只多一个空格）校验和就对不上', () => {
    const snap = buildMirror([baseBlock as any])
    const [name, arr] = Object.entries(snap.shards)[0]
    const sum = snap.index.checksums[name]
    const tampered = JSON.stringify(arr).replace(']', ' ]')
    expect(tampered).not.toBe(JSON.stringify(arr))
    // 消费方的判定方式：重算后比较
    expect(fingerprint(tampered)).not.toBe(sum)
  })
})

describe('轨道 A 镜像：卸载清理（A-1 尾巴一）', () => {
  test('去抖窗口内卸载 → 定时器被取消，一片也不写', async () => {
    jest.useFakeTimers()
    try {
      const { sink, writes } = memSink()
      const host: any = { settings: { mirrorExportEnabled: true }, app: { vault: { adapter: sink } }, __key: {} }
      scheduleMirrorExport(host, [baseBlock as any])
      cancelScheduledMirror(host)
      jest.advanceTimersByTime(5000)
      // 让 writeMirror 的 await 链有机会跑完（假定时器下用微任务冲刷）
      await Promise.resolve()
      await Promise.resolve()
      expect(writes.length).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })

  test('没取消时到点会写；关闭开关则排程时直接不排', async () => {
    jest.useFakeTimers()
    try {
      const a = memSink()
      const host: any = { settings: { mirrorExportEnabled: true }, app: { vault: { adapter: a.sink } } }
      forgetMirrorState(host)
      scheduleMirrorExport(host, [baseBlock as any])
      // advanceTimersByTimeAsync 会在每个定时器之间冲刷微任务，writeMirror 的 await 链才能跑完
      await jest.advanceTimersByTimeAsync(2500)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      expect(a.writes.length).toBeGreaterThan(0)

      const b = memSink()
      const off: any = { settings: { mirrorExportEnabled: false }, app: { vault: { adapter: b.sink } } }
      scheduleMirrorExport(off, [baseBlock as any])
      await jest.advanceTimersByTimeAsync(2500)
      expect(b.writes.length).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })
})
