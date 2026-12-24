// V6.C 写作分支纯逻辑单测（不 import obsidian）
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appendVersion,
  backupBranchName,
  groupBranches,
  activeRecords,
  makeBranchRecord,
  makeVersion,
  parseBranchRecord,
  renameBranchRecord,
  restoreVersionInto,
  sanitizeBranchName,
  serializeBranch,
  setBranchNote,
  setBranchStatus,
  summarizeDiff,
  uniqueBranchName,
  lineDiff,
  countOpChanges,
  orderBodyFiles,
  formatShortTime,
} from '../modules/knowledge/ports/02/components/writing-desk/branch/branchModel.ts'

const NOW = '2026-12-24T10:00:00.000Z'

test('分支名清洗与去重', () => {
  assert.equal(sanitizeBranchName('  压缩版/投稿 #1  '), '压缩版_投稿 _1')
  assert.equal(sanitizeBranchName('___'), '未命名分支')
  assert.equal(sanitizeBranchName(''), '未命名分支')
  assert.equal(uniqueBranchName('压缩版', ['压缩版']), '压缩版-2')
  assert.equal(uniqueBranchName('压缩版', ['压缩版', '压缩版-2']), '压缩版-3')
  assert.equal(uniqueBranchName('新方向', ['压缩版']), '新方向')
  const b = backupBranchName('采用前备份', ['采用前备份-1224-180505'], new Date(2026, 11, 24, 18, 5, 5))
  assert.equal(b, '采用前备份-1224-180505-2')
})

test('整稿 / 单章分支记录创建与序列化往返', () => {
  const rec = makeBranchRecord({
    id: 'br_1',
    scope: 'project',
    name: '压缩版-投稿',
    note: '压到 1.2 万字',
    files: { '_项目.md': '---\ntype: longform\n---\n# 项目', '第一章.md': '正文一' },
    now: NOW,
  })
  assert.equal(rec.version, 1)
  assert.equal(rec.status, 'active')
  assert.equal(rec.versions.length, 0)
  assert.equal(rec.targetFile, undefined)
  const parsed = parseBranchRecord(serializeBranch(rec))
  assert.ok(parsed)
  assert.equal(parsed.name, '压缩版-投稿')
  assert.equal(parsed.files['第一章.md'], '正文一')

  const chap = makeBranchRecord({
    id: 'br_2',
    scope: 'chapter',
    name: '重写第三章',
    note: '',
    files: { '第三章.md': '新写法' },
    targetFile: '第三章.md',
    baseBranch: '压缩版-投稿',
    now: NOW,
  })
  assert.equal(chap.targetFile, '第三章.md')
  assert.equal(chap.base.branch, '压缩版-投稿')
  assert.equal(chap.base.milestone, null)
})

test('parseBranchRecord 容错：坏 JSON / 缺字段 / 缺 versions 的旧记录', () => {
  assert.equal(parseBranchRecord('not json'), null)
  assert.equal(parseBranchRecord('{"version":2}'), null)
  assert.equal(parseBranchRecord(JSON.stringify({ version: 1, id: 'a', name: 'n', scope: 'chapter', files: {} })), null)
  const legacy = parseBranchRecord(JSON.stringify({ version: 1, id: 'a', name: '旧分支', scope: 'project', files: { 'a.md': 'x' }, status: 'unknown' }))
  assert.ok(legacy)
  assert.equal(legacy.status, 'active')
  assert.deepEqual(legacy.versions, [])
})

test('版本点：append / 恢复 / 不淹没工作态', () => {
  const rec = makeBranchRecord({ id: 'br_1', scope: 'project', name: '试读版', note: '', files: { '第一章.md': '第一版' }, now: NOW })
  const v1 = makeVersion({ id: 'v_1', label: '改成第二人称试读', files: { '第一章.md': '第二人称版' }, now: NOW })
  const withV1 = appendVersion(rec, v1, NOW)
  assert.equal(withV1.versions.length, 1)
  assert.equal(withV1.versions[0].label, '改成第二人称试读')
  assert.equal(withV1.versions[0].words, 5)
  assert.equal(withV1.files['第一章.md'], '第一版') // 存版本点不改工作态

  const v2 = makeVersion({ id: 'v_2', label: '', files: { '第一章.md': '第三版内容' }, now: NOW })
  assert.equal(v2.label, '未命名版本')
  const withV2 = appendVersion(withV1, v2, NOW)
  const restored = restoreVersionInto({ ...withV2, files: { '第一章.md': '写偏了的最新态' } }, 'v_1', NOW)
  assert.ok(restored)
  assert.equal(restored.files['第一章.md'], '第二人称版')
  assert.equal(restored.versions.length, 2) // 版本点本身不被恢复操作改动
  assert.equal(restoreVersionInto(withV2, 'v_missing'), null)
})

test('废案：带原因、恢复时清掉原因、归档/采用同理', () => {
  const rec = makeBranchRecord({ id: 'br_1', scope: 'project', name: '走偏路线', note: '', files: { 'a.md': 'x' }, now: NOW })
  const waste = setBranchStatus(rec, 'waste', { wasteReason: '方向走偏了', now: NOW })
  assert.equal(waste.status, 'waste')
  assert.equal(waste.wasteReason, '方向走偏了')
  const back = setBranchStatus(waste, 'active', { now: NOW })
  assert.equal(back.status, 'active')
  assert.equal(back.wasteReason, undefined)
  const adopted = setBranchStatus(rec, 'adopted', { now: NOW })
  assert.equal(adopted.status, 'adopted')
})

test('改名与改备注', () => {
  const rec = makeBranchRecord({ id: 'br_1', scope: 'project', name: '草稿', note: '旧备注', files: {}, now: NOW })
  const renamed = renameBranchRecord(rec, '压缩版/投稿', NOW)
  assert.equal(renamed.name, '压缩版_投稿')
  const noted = setBranchNote(renamed, '  新备注  ', NOW)
  assert.equal(noted.note, '新备注')
})

test('分组：按状态入组、组内按最近使用倒序、废案不进可选列表', () => {
  const mk = (id: string, status: any, updatedAt: string) => {
    const r = makeBranchRecord({ id, scope: 'project', name: id, note: '', files: {}, now: updatedAt })
    return { ...r, status, lastUsedAt: updatedAt }
  }
  const list = [mk('a1', 'active', '2026-12-24T10:00:00Z'), mk('a2', 'active', '2026-12-24T12:00:00Z'), mk('w1', 'waste', '2026-12-24T13:00:00Z'), mk('ad', 'adopted', '2026-12-24T09:00:00Z'), mk('ar', 'archived', '2026-12-24T08:00:00Z')]
  const g = groupBranches(list)
  assert.deepEqual(g.active.map((r) => r.id), ['a2', 'a1'])
  assert.deepEqual(g.waste.map((r) => r.id), ['w1'])
  assert.deepEqual(g.adopted.map((r) => r.id), ['ad'])
  assert.deepEqual(g.archived.map((r) => r.id), ['ar'])
  assert.deepEqual(activeRecords(list).map((r) => r.id), ['a2', 'a1'])
})

test('按行 diff 与正稿对比汇总', () => {
  const ops = lineDiff('甲\n乙\n丙', '甲\n乙改\n丙\n丁')
  const { added, removed } = countOpChanges(ops)
  assert.equal(added, 2)
  assert.equal(removed, 1)
  const main = { '_项目.md': '# 项目', '第一章.md': '甲\n乙\n丙', '第二章.md': '不动' }
  const branch = { '_项目.md': '# 项目', '第一章.md': '甲\n乙改\n丙\n丁', '第二章.md': '不动', '第三章.md': '新增章' }
  const sum = summarizeDiff(main, branch)
  const byFile = Object.fromEntries(sum.files.map((f) => [f.file, f]))
  assert.equal(byFile['_项目.md'].kind, 'same')
  assert.equal(byFile['第一章.md'].kind, 'changed')
  assert.equal(byFile['第二章.md'].kind, 'same')
  assert.equal(byFile['第三章.md'].kind, 'added')
  assert.equal(sum.changed, 2)
  assert.equal(sum.addedLines > 0, true)
  assert.equal(sum.removedLines > 0, true)
  assert.equal(sum.wordDelta, sum.branchWords - sum.baseWords)
  // 删除章：分支里没有该章 → removed
  const sum2 = summarizeDiff({ '第一章.md': 'a' }, {})
  assert.equal(sum2.files[0].kind, 'removed')
})

test('文件排序：_项目.md 最前，其余保序', () => {
  const order = orderBodyFiles({ '第二章.md': '', '_项目.md': '', '第一章.md': '' }, { '第三章.md': '', '第一章.md': '' })
  assert.deepEqual(order, ['_项目.md', '第二章.md', '第一章.md', '第三章.md'])
})

test('时间显示容错', () => {
  assert.equal(formatShortTime(''), '')
  assert.equal(formatShortTime('bad'), 'bad')
  assert.match(formatShortTime('2026-12-24T10:05:00'), /^12\/24 \d\d:05$/)
})