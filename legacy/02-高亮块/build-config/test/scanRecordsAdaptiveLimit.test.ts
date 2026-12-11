/**
 * E-1f（2026-12-06）：扫描记录上限跟着库规模走，止住「丢了再重扫」的固定抖动。
 *
 * 旧行为：limit 固定 2000，库里 3000 个文件时，
 *   本轮丢掉 1000 条 → 下轮这 1000 个文件没记录 → 读盘重扫 → 变成最新 scanTime →
 *   挤掉另外 1000 条 → 再重扫……每轮稳定重扫 1/3 的库（10000 文件时是 8000 个）。
 */
import { cleanExpiredRecords, resolveScanRecordsLimit } from '../../src/core/storage'

function rec(scanTime: number) {
  return { filePath: 'x', lastModified: 1, scanTime }
}

describe('E-1f 扫描记录留存上限', () => {
  test('小库沿用默认 2000', () => {
    expect(resolveScanRecordsLimit(undefined, 0)).toBe(2000)
    expect(resolveScanRecordsLimit(undefined, 500)).toBe(2000)
    expect(resolveScanRecordsLimit(undefined, 2000)).toBe(2100) // 余量 5%
  })

  test('大库按规模放大，不再每轮丢一批', () => {
    expect(resolveScanRecordsLimit(undefined, 3000)).toBe(3150)
    expect(resolveScanRecordsLimit(undefined, 10000)).toBe(10500)
  })

  test('配置值更大时以配置为准；硬顶 20000 封住体积', () => {
    expect(resolveScanRecordsLimit(5000, 1000)).toBe(5000)
    expect(resolveScanRecordsLimit(undefined, 30000)).toBe(20000)
    expect(resolveScanRecordsLimit(50000, 1000)).toBe(20000)
  })

  test('坏配置回落到默认（0 / 负数 / NaN）', () => {
    expect(resolveScanRecordsLimit(0, 100)).toBe(2000)
    expect(resolveScanRecordsLimit(-5, 100)).toBe(2000)
    expect(resolveScanRecordsLimit(Number.NaN, 100)).toBe(2000)
  })

  test('模拟两轮扫描：放大后的上限让第二轮零重扫', () => {
    const fileCount = 3000
    let records: Record<string, any> = {}
    let t = 1_000_000
    const passRescans: number[] = []

    for (let pass = 0; pass < 3; pass++) {
      let rescanned = 0
      for (let i = 0; i < fileCount; i++) {
        const p = `n${i}.md`
        if (!records[p]) {
          rescanned++
          records[p] = rec(++t)
        }
      }
      passRescans.push(rescanned)
      records = cleanExpiredRecords(records, resolveScanRecordsLimit(undefined, fileCount))
    }

    expect(passRescans).toEqual([3000, 0, 0])
    expect(Object.keys(records).length).toBe(fileCount)
  })
})
