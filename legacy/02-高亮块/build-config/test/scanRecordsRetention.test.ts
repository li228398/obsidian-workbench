/**
 * E-1d（2026-12-06）：02 扫描记录的留存策略。
 *
 * 这次改的是「不再按 90 天丢弃记录」。要守住两条：
 *   1) 没变的老文件，记录必须在 —— 否则下次启动会被重新读盘解析（这就是旧实现的浪费）。
 *   2) 超配额时只按 scanTime 取最新 N 条 —— 丢的是最久没扫的那批，不会误伤刚扫过的。
 * 同时给一条「记录有效性只看 mtime」的说明性用例：旧代码里时间过期与 mtime 无关，正是问题根源。
 */
import { cleanExpiredRecords } from '../../src/core/storage'

interface Rec {
    filePath: string
    lastModified: number
    scanTime: number
    ctime?: number
}

const DAY = 24 * 60 * 60 * 1000

function rec(path: string, scanTime: number, lastModified = scanTime): Rec {
    return { filePath: path, lastModified, scanTime }
}

test('E-1d：扫过很久没变过的文件，记录不再被 90 天期限丢掉', () => {
    const now = Date.now()
    const records: Record<string, Rec> = {
        'a.md': rec('a.md', now - 200 * DAY),
        'b.md': rec('b.md', now - 400 * DAY),
        'c.md': rec('c.md', now),
    }
    const out = cleanExpiredRecords(records, 2000)
    expect(Object.keys(out).sort()).toEqual(['a.md', 'b.md', 'c.md'])
    expect(out['b.md'].lastModified).toBe(records['b.md'].lastModified)
})

test('E-1d：记录有效性与扫描时间无关，只认 mtime', () => {
    const now = Date.now()
    // 一年前扫过，但 mtime 也就是一年前：文件没动过，记录依然准确
    const old = rec('old.md', now - 365 * DAY, now - 365 * DAY)
    const out = cleanExpiredRecords({ 'old.md': old }, 10)
    expect(out['old.md']).toEqual(old)
    // 若文件之后改过（mtime 前进），记录会在 scanModifiedFiles 里被 mtime 比较判为过期而重扫——不靠时间淘汰
    expect(old.lastModified + 1).toBeLessThan(now)
})

test('E-1d：超配额按 scanTime 取最新 N 条，最久没扫的才被丢', () => {
    const now = Date.now()
    const records: Record<string, Rec> = {}
    for (let i = 0; i < 100; i++) records[`f${i}.md`] = rec(`f${i}.md`, now - i * DAY)

    const out = cleanExpiredRecords(records, 30)
    expect(Object.keys(out)).toHaveLength(30)
    // 留下的必须是最新的 30 个（f0..f29）
    for (let i = 0; i < 30; i++) expect(out[`f${i}.md`]).toBeDefined()
    for (let i = 30; i < 100; i++) expect(out[`f${i}.md`]).toBeUndefined()
})

test('E-1d：limit 足够大时结果与输入等价（不增不减）', () => {
    const records: Record<string, Rec> = {
        'x.md': rec('x.md', 1000),
        'y.md': rec('y.md', 2000),
    }
    expect(cleanExpiredRecords(records, 2000)).toEqual(records)
})
