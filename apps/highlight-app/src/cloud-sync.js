/**
 * cloud-sync.js —— GitHub 远程仓库云同步（工作台 1.0）
 *
 * 安全与架构原则：
 *   1. 载荷直接复用「我的数据包 v1」（HL.pack build/parse），自带 FNV checksum 与白名单键校验，
 *      不包含镜像快照正文；拉取绝不静默覆盖，交由数据健康页「差异预览 → 合并 / 覆盖」流程。
 *   2. Token 与同步配置只存本机 localStorage 键 hlb:ghsync:cfg，该键已列入 pack.js EXCLUDE，
 *      因此 Token 永不进入导出的备份文件、也永不被上传到 GitHub 仓库本身。
 *   3. 纯 UMD 模块，零 DOM 依赖：fetch 与 localStorage 均可注入，方便 Node 离线单测覆盖
 *      正常推拉、首次创建（无 sha）、sha 冲突自动重试一次、401/403/404/422 中文友好报错与令牌脱敏。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { cloudSync: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const STORE_KEY = 'hlb:ghsync:cfg'
  const TOKEN_SESSION_KEY = 'hlb:ghsync:token'
  const API_BASE = 'https://api.github.com'
  const DEFAULT_PATH = 'workbench-backup/latest.hlbpack.json'
  const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  // 自动上传最小间隔 20 分钟（避免频繁写 Git 提交与触发 API 限流）
  const AUTO_PUSH_MIN_GAP_MS = 20 * 60 * 1000

  function defaultConfig() {
    return { token: '', repo: '', branch: 'main', path: DEFAULT_PATH, autoPush: false, sessionOnly: false, lastPushAt: 0, lastPullAt: 0, lastCommit: '', lastChecksum: '', lastMsg: '' }
  }

  function getLS() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
  }
  // v1.5：可选的「仅本次会话记住 Token」——Token 单独放 sessionStorage，持久配置里不落 token 字段
  function getSS() {
    try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null } catch { return null }
  }

  /** 解析仓库输入：支持 owner/repo、完整 https://github.com/owner/repo(.git)、或单独拆好的两段 */
  function parseRepoInput(input) {
    const raw = String(input || '').trim().replace(/\/+$/, '')
    if (!raw) return { ok: false, error: '请填写 GitHub 仓库（格式：用户名/仓库名，或直接粘贴仓库网址）' }
    let s = raw
    const mUrl = /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/?#]+)/i.exec(s)
    if (mUrl) s = `${mUrl[1]}/${mUrl[2]}`
    s = s.replace(/\.git$/i, '')
    const parts = s.split('/').filter(Boolean)
    if (parts.length !== 2 || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?$/.test(parts[0]) || !/^[A-Za-z0-9._-]{1,100}$/.test(parts[1])) {
      return { ok: false, error: '仓库格式不对，请填「用户名/仓库名」，例如 zhangsan/workbench-data' }
    }
    if (parts[1] === '.' || parts[1] === '..') return { ok: false, error: '仓库名不合法' }
    return { ok: true, owner: parts[0], repo: parts[1], full: `${parts[0]}/${parts[1]}` }
  }

  function sanitizePath(p) {
    let s = String(p || DEFAULT_PATH).trim().replace(/^\/+/, '')
    if (!s) s = DEFAULT_PATH
    const segs = s.split('/').filter((seg) => seg && seg !== '.' && seg !== '..')
    return segs.join('/') || DEFAULT_PATH
  }

  function normalizeConfig(raw) {
    const d = defaultConfig()
    const o = raw && typeof raw === 'object' ? raw : {}
    const branch = String(o.branch || d.branch).trim().replace(/^refs\/heads\//, '')
    return {
      token: String(o.token || '').trim(),
      repo: (() => { const r0 = String(o.repo || '').trim(); const pr0 = parseRepoInput(r0); return pr0.ok ? pr0.full : r0 })(),
      branch: branch || d.branch,
      path: sanitizePath(o.path || d.path),
      autoPush: !!o.autoPush,
      sessionOnly: !!o.sessionOnly,
      lastPushAt: Number(o.lastPushAt) || 0,
      lastPullAt: Number(o.lastPullAt) || 0,
      lastCommit: String(o.lastCommit || ''),
      lastChecksum: String(o.lastChecksum || ''),
      lastMsg: String(o.lastMsg || '').slice(0, 200),
    }
  }

  function loadConfig(ls) {
    const L = ls || getLS()
    if (!L) return defaultConfig()
    let c
    try { c = normalizeConfig(JSON.parse(L.getItem(STORE_KEY) || '{}')) } catch { return defaultConfig() }
    if (c.sessionOnly) {
      const SS = getSS()
      if (SS) {
        try { c.token = String(SS.getItem(TOKEN_SESSION_KEY) || '') } catch { c.token = '' }
      }
    }
    return c
  }

  function saveConfig(cfg, ls) {
    const L = ls || getLS()
    const c = normalizeConfig(cfg)
    const shown = Object.assign({}, c)
    if (c.sessionOnly) {
      const SS = getSS()
      if (SS) {
        try { if (c.token) SS.setItem(TOKEN_SESSION_KEY, c.token); else SS.removeItem(TOKEN_SESSION_KEY) } catch { /* 会话存储不可用时退回仅内存 */ }
        c.token = ''
      }
    } else {
      const SS = getSS()
      if (SS) { try { SS.removeItem(TOKEN_SESSION_KEY) } catch { /* ignore */ } }
    }
    if (L) { try { L.setItem(STORE_KEY, JSON.stringify(c)) } catch { /* 配额满时忽略，不阻断本次同步 */ } }
    return shown
  }

  /** UTF-8 安全的 Base64 编解码（纯 JS 位运算，Node 与浏览器行为完全一致；中文不会触发 btoa Latin1 异常） */
  function bytesToB64(bytes) {
    let out = ''
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
      out += B64_CHARS[b0 >> 2] + B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)] +
        (i + 1 < bytes.length ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=') +
        (i + 2 < bytes.length ? B64_CHARS[b2 & 63] : '=')
    }
    return out
  }

  function b64ToBytes(b64) {
    const s = String(b64 || '').replace(/\s+/g, '')
    const clean = s.replace(/=+$/, '')
    const out = []
    for (let i = 0, acc = 0, bits = 0; i < clean.length; i++) {
      const v = B64_CHARS.indexOf(clean[i])
      if (v < 0) throw new Error('云端返回的 Base64 内容损坏，已中止读取')
      acc = (acc << 6) | v
      bits += 6
      if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff) }
    }
    return new Uint8Array(out)
  }

  function encodeB64Utf8(str) {
    return bytesToB64(new TextEncoder().encode(String(str == null ? '' : str)))
  }

  function decodeB64Utf8(b64) {
    return new TextDecoder('utf-8', { fatal: false }).decode(b64ToBytes(b64))
  }

  function contentsPath(path) {
    return sanitizePath(path).split('/').map((seg) => encodeURIComponent(seg)).join('/')
  }

  function contentsUrl(repoFull, filePath, branch) {
    return `${API_BASE}/repos/${repoFull}/contents/${contentsPath(filePath)}` + (branch ? `?ref=${encodeURIComponent(branch)}` : '')
  }

  function redact(text, token) {
    const s = String(text || '')
    return token ? s.split(token).join('***') : s
  }

  async function errFromResponse(res, token) {
    const status = res.status
    let ghMsg = ''
    try { const j = await res.json(); if (j && j.message) ghMsg = String(j.message) } catch { /* 非 JSON 响应 */ }
    ghMsg = redact(ghMsg, token)
    if (status === 401) return new Error('GitHub 令牌无效或已过期（401），请重新生成 Token 粘贴保存')
    if (status === 403) {
      const rate = res.headers && res.headers.get && res.headers.get('x-ratelimit-remaining') === '0'
      return new Error(rate ? 'GitHub 接口请求频率超限（403），请稍等几分钟再试' : '权限不足（403）：Fine-grained Token 需勾选目标仓库并给 Contents「Read and write」权限')
    }
    if (status === 404) return new Error('找不到文件或仓库（404）：私有仓库请确认 Token 已授权访问；首次同步若提示文件 404 属正常，可直接上传')
    if (status === 422) return new Error('GitHub 拒绝了写入请求（422）：请检查分支名是否存在、仓库是否有写入权限' + (ghMsg ? `（${ghMsg.slice(0, 80)}）` : ''))
    return new Error(`GitHub 接口请求失败（HTTP ${status}）${ghMsg ? '：' + ghMsg.slice(0, 100) : ''}`)
  }

  /**
   * 创建 GitHub 同步客户端（可通过 deps.fetchFn 注入假 fetch 单测）
   */
  function createClient(cfgInput, deps) {
    const d = deps || {}
    const fetchFn = d.fetchFn || ((typeof fetch === 'function') ? fetch.bind(globalThis) : null)
    const cfg = normalizeConfig(cfgInput)

    function headers(extra) {
      const h = {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      }
      return Object.assign(h, extra || {})
    }

    function validateBeforeNet() {
      const pr = parseRepoInput(cfg.repo)
      if (!pr.ok) throw new Error(pr.error)
      if (!cfg.token) throw new Error('请粘贴 GitHub Token（建议 Fine-grained PAT，仅授予该仓库 Contents 读写权限）')
      if (!fetchFn) throw new Error('当前环境不支持网络请求（fetch 不可用）')
      return pr
    }

    async function reqJson(url, opts) {
      let res
      try { res = await fetchFn(url, opts) } catch (e) {
        if (e instanceof TypeError || /fetch|network|Failed/i.test(String(e && e.message))) {
          throw new Error('网络连接失败：请检查网络、代理或能否访问 github.com（GitHub 在国内网络下偶发超时，可稍后重试）')
        }
        throw new Error(redact((e && e.message) || String(e), cfg.token))
      }
      if (!res.ok) throw await errFromResponse(res, cfg.token)
      return res
    }

    async function getRemoteMeta() {
      const pr = validateBeforeNet()
      const url = contentsUrl(pr.full, cfg.path, cfg.branch)
      try {
        const res = await fetchFn(url, { method: 'GET', headers: headers() })
        if (res.status === 404) return { sha: null, exists: false }
        // 0 次提交的完全空白仓库：GitHub Contents API 返回 409「Git Repository is empty」，视为可首传新建
        if (res.status === 409) {
          let gm = ''
          try { const jj = await res.json(); gm = String((jj && jj.message) || '') } catch { /* 非 JSON */ }
          if (/empty/i.test(gm)) return { sha: null, exists: false, emptyRepo: true }
        }
        if (!res.ok) throw await errFromResponse(res, cfg.token)
        const j = await res.json()
        if (Array.isArray(j) || (j && j.type === 'dir')) throw new Error('备份路径指向了一个文件夹，请填写具体的 .json 文件路径（如 workbench-backup/latest.hlbpack.json）')
        return { sha: (j && j.sha) || null, exists: true }
      } catch (e) {
        if (e instanceof TypeError || /fetch|network|Failed/i.test(String(e && e.message))) {
          throw new Error('网络连接失败：请检查网络或能否访问 api.github.com（国内访问 GitHub 偶发超时，可稍后重试）')
        }
        throw e
      }
    }

    async function testConnection() {
      const pr = validateBeforeNet()
      const res = await reqJson(`${API_BASE}/repos/${pr.full}`, { method: 'GET', headers: headers() })
      const j = await res.json()
      return {
        ok: true, fullName: j.full_name || pr.full, private: !!j.private,
        defaultBranch: j.default_branch || 'main', permissions: (j.permissions || {}).push !== false,
      }
    }

    async function putOnce(sha, text, message, useDefaultBranch) {
      const pr = parseRepoInput(cfg.repo)
      const body = {
        message: message || `chore(workbench): 云同步备份 ${new Date().toISOString()}`,
        content: encodeB64Utf8(text),
      }
      if (!useDefaultBranch) body.branch = cfg.branch
      if (sha) body.sha = sha
      const res = await reqJson(contentsUrl(pr.full, cfg.path, cfg.branch), {
        method: 'PUT', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body),
      })
      const j = await res.json()
      return {
        ok: true,
        fileSha: (j.content && j.content.sha) || sha || '',
        commitSha: (j.commit && j.commit.sha) || '',
        commitShort: j.commit && j.commit.sha ? j.commit.sha.slice(0, 7) : '',
        htmlUrl: (j.commit && j.commit.html_url) || '',
      }
    }

    /** 上传 .hlbpack.json 文本：先拿远端 sha（存在则更新），遇 sha 竞争冲突自动重取 sha 重试一次 */
    async function push(text, opts) {
      const pr = validateBeforeNet()
      if (typeof text !== 'string' || !text.length) throw new Error('备份内容为空，已中止上传')
      const meta = await getRemoteMeta()
      const message = (opts && opts.message) || `chore(workbench): 备份 ${pr.repo} · ${new Date().toLocaleString('zh-CN', { hour12: false })}`
      let out
      try {
        out = await putOnce(meta.sha, text, message, meta.emptyRepo)
      } catch (e) {
        const conflict = /422|409|does not match|sha/i.test(String(e && e.message))
        if (!conflict) throw e
        const meta2 = await getRemoteMeta()
        out = await putOnce(meta2.sha, text, message, meta2.emptyRepo)
      }
      return Object.assign(out, { pushedAt: Date.now(), repoFull: pr.full, path: sanitizePath(cfg.path) })
    }

    /** 拉取远端原始文本（Accept: application/vnd.github.raw，不受 >1MB 文件 content 字段省略限制） */
    async function pull() {
      const pr = validateBeforeNet()
      const url = contentsUrl(pr.full, cfg.path, cfg.branch)
      let res
      try {
        res = await fetchFn(url, { method: 'GET', headers: headers({ Accept: 'application/vnd.github.raw' }) })
      } catch (e) {
        throw new Error('网络连接失败：无法访问 api.github.com，请检查网络后重试')
      }
      if (res.status === 409) {
        let gm = ''
        try { const jj = await res.json(); gm = String((jj && jj.message) || '') } catch { /* 忽略 */ }
        if (/empty/i.test(gm)) throw new Error('远端还是一个空白仓库（没有任何提交），请先在任一台设备点「立即上传到云端」创建第一份备份')
      }
      if (res.status === 404) {
        // 私有仓库无权限时 GitHub 也返回 404；先尝试查仓库区分「仓库不可见」与「还没建备份文件」
        let repoOk = false
        try { await reqJson(`${API_BASE}/repos/${pr.full}`, { method: 'GET', headers: headers() }); repoOk = true } catch { /* 下面统一报权限提示 */ }
        if (!repoOk) throw new Error('拉取 404：仓库不存在，或当前 Token 没有权限读取这个私有仓库（请检查 Token 的仓库授权范围）')
        throw new Error('远端还没有备份文件：请在另一台设备先点「立即上传到云端」，或检查分支与文件路径是否一致')
      }
      if (!res.ok) throw await errFromResponse(res, cfg.token)
      const text = await res.text()
      return { ok: true, text, pulledAt: Date.now() }
    }

    return { testConnection, getRemoteMeta, push, pull, config: cfg }
  }

  /** 自动上传节流判定：开启开关 + 本地数据指纹较上次上传有变化 + 距上次上传超过最小间隔 */
  function shouldAutoPush(cfgInput, currentChecksum, nowMs) {
    const c = normalizeConfig(cfgInput)
    if (!c.autoPush || !c.token || !c.repo) return false
    const now = Number(nowMs) || Date.now()
    if (now - c.lastPushAt < AUTO_PUSH_MIN_GAP_MS) return false
    return String(currentChecksum || '') !== String(c.lastChecksum || '')
  }

  return {
    STORE_KEY, API_BASE, DEFAULT_PATH, AUTO_PUSH_MIN_GAP_MS,
    defaultConfig, normalizeConfig, loadConfig, saveConfig,
    parseRepoInput, sanitizePath, encodeB64Utf8, decodeB64Utf8,
    contentsPath, contentsUrl, redact, createClient, shouldAutoPush,
  }
})
