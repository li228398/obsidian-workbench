#!/usr/bin/env node
/**
 * v1_github_sync.cjs —— GitHub 远程仓库云同步单元 + 界面端到端测试（豆包工作）
 * 覆盖：
 *  1. 令牌隔离：hlb:ghsync:cfg 列入 pack.js EXCLUDE，绝不进「我的数据包」导出与云端载荷
 *  2. 仓库输入解析、路径清洗、UTF-8 中文/emoji Base64 编解码（含换行包裹的 GitHub base64）
 *  3. GitHub Contents API 客户端（mock fetch）：首传无 sha 创建、再传带 sha 更新、sha 竞争 422 自动重试一次、
 *     拉取 raw 文本、404 区分文件未建/仓库不可见、401/403 中文友好提示、错误消息 Token 脱敏
 *  4. 自动云同步节流 shouldAutoPush 判定
 *  5. 接线契约：HTML script 在 app.js 前、SW SHELL 包含 cloud-sync.js 且缓存仍 v1.0、styles 类齐全
 *  6. jsdom #/health 端到端：渲染云同步卡 → 填仓库/令牌点上传（fake GitHub 落盘）→ 断言令牌只进请求头且不入备份 →
 *     模拟另一台设备改动远端后点拉取 → 出现差异预览 → 点「合并导入」→ 本机 localStorage 按预期合并写入
 * 用法：node verify/v1_github_sync.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
require('../src/cloud-sync.js')
require('../src/pack.js')
const cs = globalThis.HL.cloudSync
const pack = globalThis.HL.pack
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

function makeFakeGitHub() {
  // 内存模拟一个私有 GitHub 仓库的文件存储（按 sha 字符串版本递增）
  const state = { files: {}, putCount: 0, calls: [], conflictOnce: false, version: 1, repoPrivate: true, repoVisible: true }
  const shaOf = (text) => 'sha_' + pack.checksum(text)
  const fakeFetch = async (url, opts) => {
    const o = opts || {}
    state.calls.push({ url, method: o.method || 'GET', headers: o.headers || {}, body: o.body || '' })
    const mFile = /\/repos\/([^/]+)\/([^/]+)\/contents\/(.+?)(?:\?.*)?$/.exec(url)
    const mRepo = /\/repos\/([^/]+)\/([^/]+)$/.exec(url)
    const mkRes = (status, bodyObj, rawText) => ({
      ok: status >= 200 && status < 300, status,
      headers: { get: () => '10' },
      json: async () => bodyObj,
      text: async () => (rawText !== undefined ? rawText : JSON.stringify(bodyObj)),
    })
    if (mRepo && !mFile) {
      if (!state.repoVisible) return mkRes(404, { message: 'Not Found' })
      return mkRes(200, { full_name: `${mRepo[1]}/${mRepo[2]}`, private: state.repoPrivate, default_branch: 'main', permissions: { push: true } })
    }
    if (!mFile) return mkRes(404, { message: 'Not Found' })
    const filePath = decodeURIComponent(mFile[3])
    if (o.method === 'GET') {
      if (state.emptyRepo) return mkRes(409, { message: 'Git Repository is empty.' })
      if (!state.files[filePath]) return mkRes(404, { message: 'Not Found' })
      const text = state.files[filePath]
      const isRaw = String((o.headers || {}).Accept || '').includes('github.raw')
      if (isRaw) return mkRes(200, null, text)
      return mkRes(200, { type: 'file', sha: shaOf(text), content: cs.encodeB64Utf8(text).replace(/(.{60})/g, '$1\n') })
    }
    if (o.method === 'PUT') {
      state.putCount++
      const body = JSON.parse(o.body || '{}')
      const exists = !!state.files[filePath]
      if (state.conflictOnce) { state.conflictOnce = false; return mkRes(422, { message: 'sha does not match' }) }
      if (exists && body.sha !== shaOf(state.files[filePath])) return mkRes(422, { message: 'sha does not match' })
      if (!exists && body.sha) return mkRes(422, { message: 'sha provided but file is new' })
      state.files[filePath] = cs.decodeB64Utf8(body.content)
      state.emptyRepo = false
      const cSha = ('a1b2c3d4e5f6' + String(state.version++).padStart(28, '0')).slice(0, 40)
      return mkRes(exists ? 200 : 201, { content: { sha: shaOf(state.files[filePath]) }, commit: { sha: cSha, html_url: `https://github.com/${mFile[1]}/${mFile[2]}/commit/${cSha}` } })
    }
    return mkRes(405, { message: 'Method Not Allowed' })
  }
  return { state, fakeFetch }
}

function inlineHtml() {
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  return html
}

;(async () => {
  head('一、令牌隔离、解析与 Base64 编解码')
  {
    const mem = new Map()
    const fakeLS = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(String(k), String(v)),
      removeItem: (k) => mem.delete(k),
      key: (i) => Array.from(mem.keys())[i] || null,
      get length() { return mem.size },
    }
    const SECRET = 'github_pat_supersecret_1234567890'
    fakeLS.setItem('hlb:ghsync:cfg', JSON.stringify({ token: SECRET, repo: 'li228398/wb-data' }))
    fakeLS.setItem('hlb:notes', '[{"t":"闪念A"}]')
    const prevLS = globalThis.localStorage
    globalThis.localStorage = fakeLS
    try {
      const c = pack.collect()
      ok('令牌配置键列入 EXCLUDE，pack.collect 绝不收集令牌', pack.EXCLUDE.includes(cs.STORE_KEY) && !('hlb:ghsync:cfg' in c) && c['hlb:notes'] === '[{"t":"闪念A"}]')
      ok('导出的数据包文本不含令牌明文', !pack.build().text.includes(SECRET))
      const cfg = cs.saveConfig({ token: SECRET, repo: 'https://github.com/li228398/wb-data.git/' }, fakeLS)
      ok('配置解析规整（仓库 URL 兼容 .git 与尾斜杠并归一为 owner/repo、分支默认 main）', cfg.repo === 'li228398/wb-data' && cfg.branch === 'main' && cfg.path === cs.DEFAULT_PATH)
    } finally { globalThis.localStorage = prevLS }

    ok('仓库输入支持 owner/repo、网址与非法输入报错',
      cs.parseRepoInput('owner/repo').ok && cs.parseRepoInput('https://github.com/a-b/repo_1.git').full === 'a-b/repo_1' && !cs.parseRepoInput('just-name').ok)
    ok('备份路径清洗去除越级 .. 与前导斜杠', cs.sanitizePath('/../evil//backup.json') === 'evil/backup.json' && cs.sanitizePath('') === cs.DEFAULT_PATH)

    const sample = '工作台云同步测试：闪念 🌱 汉字 🚀 ' + '长文本'.repeat(4000)
    const b64 = cs.encodeB64Utf8(sample)
    ok('UTF-8 Base64 编码与 Node Buffer 完全一致', b64 === Buffer.from(sample, 'utf8').toString('base64'))
    ok('UTF-8 Base64 解码兼容换行包裹且原样还原中文与 emoji', cs.decodeB64Utf8(b64.replace(/(.{50})/g, '$1\n')) === sample)
  }

  head('二、GitHub Contents API 客户端（mock fetch）')
  {
    const g = makeFakeGitHub()
    const cfg = { token: 'ghp_test_TOKEN_abc', repo: 'li228398/wb-data', branch: 'main', path: 'workbench-backup/latest.hlbpack.json' }
    const client = cs.createClient(cfg, { fetchFn: g.fakeFetch })

    const tc = await client.testConnection()
    ok('testConnection 返回仓库名、私有标记与默认分支', tc.ok && tc.fullName === 'li228398/wb-data' && tc.private === true && tc.defaultBranch === 'main')

    const packText = JSON.stringify({ app: 'highlight-block-reader', kind: 'hlbpack', text: '中文测试🌿' })
    const r1 = await client.push(packText, { message: 'first backup' })
    const put1 = g.state.calls.filter((c) => c.method === 'PUT').pop()
    ok('首次上传无 sha 直接新建文件，content 可无损还原中文', g.state.files[cs.DEFAULT_PATH] === packText && !JSON.parse(put1.body).sha && r1.commitShort.length === 7)
    ok('Token 只出现在 Authorization 请求头，绝不写进请求体或 URL', put1.headers.Authorization === 'Bearer ghp_test_TOKEN_abc' && !put1.body.includes('ghp_test_TOKEN_abc') && !put1.url.includes('ghp_test_TOKEN_abc'))

    const r2 = await client.push(packText + '-v2')
    const put2 = g.state.calls.filter((c) => c.method === 'PUT').pop()
    ok('再次上传先取远端 sha 并携带 sha 更新', JSON.parse(put2.body).sha === r1.fileSha && g.state.files[cs.DEFAULT_PATH] === packText + '-v2' && r2.ok)

    g.state.conflictOnce = true
    const r3 = await client.push(packText + '-v3-after-conflict')
    ok('sha 竞争冲突（422）自动重取 sha 重试一次成功', r3.ok && g.state.files[cs.DEFAULT_PATH] === packText + '-v3-after-conflict')

    const pull = await client.pull()
    ok('拉取走 raw 媒体类型并原样取回远端文本', pull.text === packText + '-v3-after-conflict')

    const cfgNoFile = cs.createClient({ token: cfg.token, repo: cfg.repo, branch: 'main', path: 'missing.json' }, { fetchFn: g.fakeFetch })
    let msgNoFile = ''
    try { await cfgNoFile.pull() } catch (e) { msgNoFile = e.message }
    ok('远端无备份文件时提示先上传首份备份', msgNoFile.includes('远端还没有备份文件'))

    g.state.repoVisible = false
    const cfgPriv = cs.createClient({ token: cfg.token, repo: 'other/invisible', branch: 'main', path: cs.DEFAULT_PATH }, { fetchFn: async (url, o) => {
      if (/\/contents\//.test(url) && g.state.repoVisible === false) return { ok: false, status: 404, headers: { get: () => '0' }, json: async () => ({ message: 'Not Found' }), text: async () => 'Not Found' }
      return g.fakeFetch(url, o)
    } })
    let msgPriv = ''
    try { await cfgPriv.pull() } catch (e) { msgPriv = e.message }
    g.state.repoVisible = true
    ok('仓库不可见与文件不存在区分清晰（权限提示）', msgPriv.includes('权限') || msgPriv.includes('404'))

    const echoTokenFetch = async () => ({ ok: false, status: 401, headers: { get: () => '1' }, json: async () => ({ message: 'Bad token ' + cfg.token }), text: async () => '' })
    const c401 = cs.createClient(cfg, { fetchFn: echoTokenFetch })
    let msg401 = ''
    try { await c401.push('x') } catch (e) { msg401 = e.message }
    ok('401 错误提示友好且回显 Token 自动脱敏', msg401.includes('令牌无效或已过期') && !msg401.includes(cfg.token))

    // 0 次提交的空白私有仓库（GET contents 返回 409 Git Repository is empty）
    const ge = makeFakeGitHub()
    ge.state.emptyRepo = true
    const ce = cs.createClient({ token: cfg.token, repo: 'li228398/brand-new-empty', branch: 'main', path: cs.DEFAULT_PATH }, { fetchFn: ge.fakeFetch })
    let pullEmptyMsg = ''
    try { await ce.pull() } catch (e) { pullEmptyMsg = e.message }
    const pushEmpty = await ce.push(packText)
    const putEmpty = ge.state.calls.filter((c) => c.method === 'PUT').pop()
    ok('0 提交空白仓库（GET 409 empty）拉取有专属提示、上传首传成功且不强制指定分支', pullEmptyMsg.includes('空白仓库') && pushEmpty.ok && !('branch' in JSON.parse(putEmpty.body)) && ge.state.files[cs.DEFAULT_PATH] === packText)

    const offline = cs.createClient(cfg, { fetchFn: async () => { throw new TypeError('Failed to fetch') } })
    let msgOff = ''
    try { await offline.pull() } catch (e) { msgOff = e.message }
    ok('断网 / DNS 失败给出中文网络提示（不抛英文原始报错）', msgOff.includes('网络连接失败'))
  }

  head('三、自动备份节流策略')
  {
    const now = Date.now()
    const base = { autoPush: true, token: 't', repo: 'a/b', lastPushAt: now - cs.AUTO_PUSH_MIN_GAP_MS - 1000, lastChecksum: 'old' }
    ok('开启开关 + 指纹变化 + 超最小间隔 → 触发自动上传', cs.shouldAutoPush(base, 'new', now))
    ok('数据无变化不空传（不制造无意义 commit）', !cs.shouldAutoPush(base, 'old', now))
    ok('距上次不足 20 分钟不触发；关闭开关不触发', !cs.shouldAutoPush(Object.assign({}, base, { lastPushAt: now - 60000 }), 'new', now) && !cs.shouldAutoPush(Object.assign({}, base, { autoPush: false }), 'new', now))
  }

  head('四、脚本 / SW / 样式接线契约')
  {
    const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
    const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
    const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
    const appSrc = fs.readFileSync(path.join(HERE, 'src/app.js'), 'utf8')
    const iApp = htmlRaw.indexOf('src="src/app.js"')
    ok('cloud-sync.js 在 app.js 前加载且加入 SW SHELL 预缓存（缓存随当前版本号同步）',
      htmlRaw.indexOf('src="src/cloud-sync.js"') > 0 && htmlRaw.indexOf('src="src/cloud-sync.js"') < iApp &&
      swSrc.includes('./src/cloud-sync.js') && /const CACHE = 'hlb-shell-v\d+\.\d+'/.test(swSrc) && swSrc.includes("hlb-shell-v1.2"))
    ok('app.js 渲染云同步卡并复用 packPreview 差异预览流程', appSrc.includes('${ghSyncSectionHtml()}') && appSrc.includes('bindGhSyncCard()') && appSrc.includes('fromCloud: true') && css.includes('.gh-btn.ghost'))
  }

  head('五、#/health 端到端：界面配置 → 上传 → 拉取 → 差异预览合并')
  {
    const g = makeFakeGitHub()
    const errors = []
    const dom = new JSDOM(inlineHtml(), {
      url: 'https://hlb.test/#/health',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(w) {
        w.Element.prototype.scrollIntoView = function () {}
        w.scrollTo = function () {}
        w.fetch = g.fakeFetch
        w.URL.createObjectURL = () => 'blob:stub'
        w.URL.revokeObjectURL = () => {}
        w.matchMedia = () => ({ media: '', matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
      },
    })
    const w = dom.window, d = w.document
    w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
    await tick(150)
    w.location.hash = '#/health'
    w.__HLB.render()
    await tick(150)

    w.localStorage.setItem('hlb:notes', JSON.stringify([{ t: '本机闪念甲' }]))
    const card = d.querySelector('[data-ghsync-card]')
    ok('#/health 页面顶部出现 GitHub 云同步卡', !!card, card ? '' : `errs=${errors.join('|')} html=${(d.getElementById('view') || d.body).innerHTML.slice(0, 220)}`)
    if (!card) { w.close(); console.log(out.join('\n')); process.exit(1) }
    ok('密码框默认 type=password 隐藏令牌', card.querySelector('input[data-gh="token"]').type === 'password')
    card.querySelector('[data-gh-eye]').click()
    ok('点「显示」切换令牌可见性', card.querySelector('input[data-gh="token"]').type === 'text')
    card.querySelector('[data-gh-eye]').click()

    card.querySelector('input[data-gh="repo"]').value = 'li228398/wb-private'
    const tokInp = card.querySelector('input[data-gh="token"]')
    tokInp.value = 'github_pat_ui_test_987654'
    tokInp.dispatchEvent(new w.Event('change', { bubbles: true }))
    d.querySelector('[data-gh-btn="push"]').click()
    await tick(120)
    ok('点击「立即上传到云端」成功把数据包推到远端私有仓库', !!g.state.files[cs.DEFAULT_PATH] && d.querySelector('[data-gh-msg]').textContent.includes('上传成功'), d.querySelector('[data-gh-msg]').textContent)
    ok('上传后云端数据包不含令牌、且界面状态栏显示已绑定仓库', !g.state.files[cs.DEFAULT_PATH].includes('github_pat_ui_test_987654') && d.querySelector('[data-gh-status]').textContent.includes('li228398/wb-private'))

    // 模拟另一台设备上传了新的数据包（不同闪念 + 新归档键），本机点拉取
    const remotePack = pack.build({ 'hlb:notes': JSON.stringify([{ t: '另一台设备的闪念乙' }]), 'hlb:archive': '["b1"]' }, { appVer: 'v1.0' }).text
    g.state.files[cs.DEFAULT_PATH] = remotePack
    d.querySelector('[data-gh-btn="pull"]').click()
    await tick(150)
    ok('点「从云端拉取」后不静默覆盖，本机原数据先保持不变', w.localStorage.getItem('hlb:notes') === JSON.stringify([{ t: '本机闪念甲' }]))
    const pv = d.querySelector('.hp-preview')
    ok('拉取后页面渲染「从云端拉取 · 差异预览」与合并/覆盖按钮', !!pv && pv.querySelector('h3').textContent.includes('从云端拉取') && !!d.getElementById('pack-merge'))
    ok('差异预览前本机 localStorage 未被覆盖', w.localStorage.getItem('hlb:notes') === JSON.stringify([{ t: '本机闪念甲' }]))

    d.getElementById('pack-merge').click()
    await tick(60)
    ok('点「合并导入」后写入云端数据并保留本机多余键（令牌依然保留）', w.localStorage.getItem('hlb:notes') === JSON.stringify([{ t: '另一台设备的闪念乙' }]) &&
      w.localStorage.getItem('hlb:archive') === '["b1"]' &&
      (JSON.parse(w.localStorage.getItem('hlb:ghsync:cfg') || '{}').token === 'github_pat_ui_test_987654'))
    w.close()
    ok('云同步端到端流程无未捕获异常', errors.length === 0, errors.join(' | '))
  }

  console.log(out.join('\n'))
  console.log(`\n—— v1_github_sync 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('未捕获测试异常：', e); process.exit(1) })
