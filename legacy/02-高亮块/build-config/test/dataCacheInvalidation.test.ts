import { describe, it, expect } from '@jest/globals'

import { loadDataCached, runExclusiveData } from '../../src/utils/dataLock'

/**
 * B-2（2026-12-06）：data.json 内存缓存必须能被外部改动（Obsidian 同步、外部脚本）失效。
 * 旧实现是纯 WeakMap，一旦读进来就永不再读盘 → 本进程拿旧快照 read-modify-write，
 * 把另一端刚写进来的内容整份盖掉。
 */

function makeIo() {
  const state = { mtime: 1000, size: 10, reads: 0, saved: [] as any[] }
  const io: any = {
    manifest: { dir: '.obsidian/plugins/x' },
    app: {
      vault: {
        adapter: {
          async stat() {
            return { mtime: state.mtime, size: state.size }
          },
        },
      },
    },
    async loadData() {
      state.reads += 1
      return { reads: state.reads }
    },
    async saveData(data: any) {
      state.saved.push(data)
      state.mtime += 1
      state.size = JSON.stringify(data).length
    },
  }
  return { io, state }
}

describe('loadDataCached（B-2：用 mtime+size 做版本戳）', () => {
  it('文件未变时不重复读盘', async () => {
    const { io, state } = makeIo()
    const a = await loadDataCached(io)
    const b = await loadDataCached(io)
    expect(a).toBe(b)
    expect(state.reads).toBe(1)
  })

  it('外部改动（mtime 变了）→ 丢掉旧快照重读', async () => {
    const { io, state } = makeIo()
    const first = await loadDataCached(io)
    state.mtime = 2000 // 模拟另一端同步落地
    const second = await loadDataCached(io)
    expect(state.reads).toBe(2)
    expect(second).not.toBe(first)
  })

  it('只改 size（mtime 精度不足时）也会触发重读', async () => {
    const { io, state } = makeIo()
    await loadDataCached(io)
    state.size = 999
    await loadDataCached(io)
    expect(state.reads).toBe(2)
  })

  it('写入后刷新版本戳，紧接着读不再读盘', async () => {
    const { io, state } = makeIo()
    await loadDataCached(io)
    await runExclusiveData(io, (data: any) => {
      data.touched = true
      return data
    })
    expect(state.saved.length).toBe(1)
    const readsAfterWrite = state.reads
    const again = await loadDataCached(io)
    expect(again.touched).toBe(true)
    expect(state.reads).toBe(readsAfterWrite) // 没有多读一次盘
  })

  it('拿不到 stat（非 Obsidian 环境）时退回旧行为：缓存优先', async () => {
    const { io, state } = makeIo()
    delete io.app
    const a = await loadDataCached(io)
    const b = await loadDataCached(io)
    expect(a).toBe(b)
    expect(state.reads).toBe(1)
  })
})
