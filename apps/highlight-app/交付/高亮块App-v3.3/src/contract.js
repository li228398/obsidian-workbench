/**
 * contract.js —— 快照契约校验（规格 §3.1 / §3.3 / §3.4）
 *
 * 三条启动必做校验：
 *   1. JSON.parse 成功且 schemaVersion === 1
 *   2. blockCount === blocks.length
 *   3. sha256 是 64 位十六进制
 * 任一不过 → 保留上一份可用数据继续展示 + 顶部提示「数据文件损坏（原因）」
 * schemaVersion > 1 → 只读模式 + 「请更新 App」
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { contract: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const SCHEMA_VERSION = 1
  const SIZE_NORMAL = 5 * 1024 * 1024   // ≤5MB 正常档（老快照 / 拿不到 excerptChars 时的兜底口径）
  const SIZE_DROP = 20 * 1024 * 1024    // >20MB 超大档（插件侧会丢掉 docs）
  // v4 起档位按「保留下来的正文」算，但换算必须用插件口径：bytes = Σ excerptChars × 3
  // （2026-10-19 与 CodeBuddy 对齐：我之前自定的 50 万字偏严约 3 倍，会让 50万~175万 段两边降级行为对不上）
  const CHARS_LARGE = 1747573           // ≤5MB 对应的字数（插件换算表）
  const CHARS_DROP = 6990506            // ≤20MB 对应的字数
  const HEX64 = /^[0-9a-fA-F]{64}$/

  /* ---------------------------------------------------------------- *
   * 同步 SHA-256（P1 · 2026-11-04）
   * draftsHash / cardSetFp 必须在 validateText 里当场算完：WebView 里
   * crypto.subtle 不可用（非安全上下文），Node 里又是异步的。口径与插件
   * 侧契约一致：先把 UTF-8 字节补位，再按标准 64 轮压缩，输出 64 位 hex。
   * ---------------------------------------------------------------- */
  const SHA_K = ('428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5 ' +
    'd807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 ' +
    'e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da ' +
    '983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967 ' +
    '27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 ' +
    'a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070 ' +
    '19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3 ' +
    '748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2')
    .split(' ').map((h) => parseInt(h, 16))
  const SHA_H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]

  function utf8Bytes(s) {
    const str = String(s == null ? '' : s)
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str)
    const bin = unescape(encodeURIComponent(str))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }

  function sha256Hex(text) {
    const src = utf8Bytes(text)
    const bits = src.length * 8
    const total = (((src.length + 9 + 63) >> 6) << 6)
    const buf = new Uint8Array(total)
    buf.set(src)
    buf[src.length] = 0x80
    const dv = new DataView(buf.buffer)
    dv.setUint32(total - 8, Math.floor(bits / 0x100000000))
    dv.setUint32(total - 4, bits >>> 0)
    const H = SHA_H0.slice()
    const w = new Uint32Array(64)
    const rotr = (x, n) => (x >>> n) | (x << (32 - n))
    const hex8 = (x) => ('0000000' + (x >>> 0).toString(16)).slice(-8)
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4)
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2]
        const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)
        const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7]
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
        const ch = (e & f) ^ (~e & g)
        const t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
        const maj = (a & b) ^ (a & c) ^ (b & c)
        const t2 = (S0 + maj) >>> 0
        h = g; g = f; f = e; e = (d + t1) >>> 0
        d = c; c = b; b = a; a = (t1 + t2) >>> 0
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0
      H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0
      H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0
    }
    return H.map(hex8).join('')
  }

  /** cardIds 集合指纹：去重 → 字典序 → join('|') → sha256 前 16 位，忽略勾选顺序 */
  function cardSetFp(ids) {
    const s = Array.from(new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))).sort().join('|')
    return sha256Hex(s).slice(0, 16)
  }

  /** draftsHash 只算不可变字段，不含 title/status/updatedAt（§7.6 §4） */
  function draftsDigest(drafts) {
    const list = (Array.isArray(drafts) ? drafts : []).slice()
      .sort((a, b) => String((a && a.draftId) || '').localeCompare(String((b && b.draftId) || '')))
    const parts = list.map((d) => {
      const ids = Array.from(new Set((Array.isArray(d && d.cardIds) ? d.cardIds : []).map(String))).sort()
      return [String((d && d.draftId) || ''), ids.join(','),
        String((d && d.createdAt) != null ? d.createdAt : ''),
        String((d && d.source) || '')].join(':')
    })
    return sha256Hex(parts.join('|'))
  }

  const TIER = { NORMAL: 'normal', LARGE: 'large', HUGE: 'huge' }

  const TIER_TEXT = {
    normal: '全功能',
    large: '偏大档：文档正文按需渲染（只渲染当前打开的这篇）',
    huge: '超大档：本次快照未包含文档全文，「看全文」入口已隐藏',
  }

  /**
   * v4 精简后的真实渲染量：Σ docs[].excerptChars（插件 v5 若给了根部 stats 就用它）
   * 拿不到就返回 0 —— 调用方需回退到字节口径。
   */
  function excerptTotal(snap) {
    if (!snap) return 0
    if (snap.stats && Number.isFinite(snap.stats.excerptChars)) return snap.stats.excerptChars
    const docs = Array.isArray(snap.docs) ? snap.docs : []
    let n = 0
    for (const d of docs) if (d && Number.isFinite(d.excerptChars)) n += d.excerptChars
    return n
  }

  /** 原文总字数：Σ docs[].textLength（仅用于算「精简掉百分之几」，不用于档位） */
  function sourceTotal(snap) {
    if (!snap) return 0
    if (snap.stats && Number.isFinite(snap.stats.sourceChars)) return snap.stats.sourceChars
    const docs = Array.isArray(snap.docs) ? snap.docs : []
    let n = 0
    for (const d of docs) if (d && Number.isFinite(d.textLength)) n += d.textLength
    return n
  }

  /**
   * 精简比例 **0~1 小数**（0.782 = 精简 78.2%）：插件 v5 给了 stats.omittedRatio 就直接用它，
   * 没有才自己算。显示方记得 ×100 再加 %（否则会显示成「精简 0.78%」）。
   */
  function trimRatio(snap) {
    if (snap && snap.stats && Number.isFinite(snap.stats.omittedRatio)) return snap.stats.omittedRatio
    const src = sourceTotal(snap)
    const keep = excerptTotal(snap)
    if (!src || keep > src) return 0
    return 1 - keep / src
  }

  /** 档位判定（规格 §3.4）：docs 缺失优先；v4 起按 Σ excerptChars 换算出的等效字节判 */
  function detectTier(snap, bytes) {
    if (!snap || !Array.isArray(snap.docs)) return TIER.HUGE
    const chars = excerptTotal(snap)
    if (chars > 0) return chars > CHARS_LARGE ? TIER.LARGE : TIER.NORMAL
    if (typeof bytes === 'number' && bytes > SIZE_NORMAL) return TIER.LARGE
    return TIER.NORMAL
  }

  /**
   * @param {object|null} snap 已 parse 的快照
   * @param {number} bytes 原始文本字节数
   * @returns {{ok:boolean, tier:string, fatal:string[], reasons:string[], readOnly:boolean, keepPrevious:boolean}}
   */
  function validate(snap, bytes) {
    const fatal = []
    const reasons = []
    const warnings = []

    if (!snap || typeof snap !== 'object' || Array.isArray(snap)) {
      return {
        ok: false, tier: TIER.HUGE,
        fatal: ['不是合法的 JSON 对象'],
        reasons: ['数据文件损坏（不是合法的 JSON 对象）'],
        readOnly: false, keepPrevious: true, warnings,
      }
    }

    // ① schemaVersion
    const v = snap.schemaVersion
    let readOnly = false
    if (v === SCHEMA_VERSION) {
      /* 正常 */
    } else if (typeof v === 'number' && v > SCHEMA_VERSION) {
      readOnly = true
      reasons.push(`快照版本 ${v} 高于 App 支持的 ${SCHEMA_VERSION}：已切到只读模式，请更新 App`)
    } else {
      fatal.push(`schemaVersion=${v}`)
      reasons.push(`数据文件损坏（schemaVersion = ${v}，期望 ${SCHEMA_VERSION}）`)
    }

    // ② blockCount === blocks.length
    if (!Array.isArray(snap.blocks)) {
      fatal.push('blocks 缺失')
      reasons.push('数据文件损坏（blocks 缺失或不是数组）')
    } else if (snap.blockCount !== snap.blocks.length) {
      fatal.push('blockCount 不符')
      reasons.push(`数据文件损坏（blockCount 声明 ${snap.blockCount} ≠ 实际 ${snap.blocks.length}）`)
    }

    // ③ sha256
    if (typeof snap.sha256 !== 'string' || !HEX64.test(snap.sha256)) {
      fatal.push('sha256 非法')
      reasons.push('数据文件损坏（sha256 不是 64 位十六进制）')
    }

    // ④ drafts 索引（§7.6 §4）：老快照没有这两个字段 → 整段跳过，不算错。
    // 字段齐全但长度 / 哈希对不上 → 只加一条 warnings，绝不判致命，也绝不挡住主快照。
    if (Array.isArray(snap.drafts) && typeof snap.draftsCount === 'number') {
      let bad = snap.draftsCount !== snap.drafts.length
      if (!bad && typeof snap.draftsHash === 'string' && HEX64.test(snap.draftsHash)) {
        let calc = ''
        try { calc = draftsDigest(snap.drafts) } catch { calc = '' }
        bad = !!calc && calc !== snap.draftsHash.toLowerCase()
      }
      if (bad) warnings.push('drafts 索引可能不完整，去重提醒暂不可用')
    }

    return {
      ok: fatal.length === 0,
      tier: detectTier(snap, bytes),
      fatal,
      reasons,
      warnings,
      readOnly,
      keepPrevious: fatal.length > 0,
    }
  }

  /** 一步到位：文本 → 校验结果（parse 失败也返回结构化结果，绝不抛异常） */
  function validateText(text) {
    let snap = null
    try {
      snap = JSON.parse(text)
    } catch (e) {
      return {
        snap: null,
        ok: false, tier: TIER.HUGE,
        fatal: ['JSON.parse 失败'],
        reasons: [`数据文件损坏（JSON.parse 失败：${e.message}）`],
        readOnly: false, keepPrevious: true, warnings: [],
      }
    }
    const bytes = typeof text === 'string' ? text.length : 0
    return Object.assign({ snap }, validate(snap, bytes))
  }

  return {
    SCHEMA_VERSION, SIZE_NORMAL, SIZE_DROP, CHARS_LARGE, CHARS_DROP, TIER, TIER_TEXT,
    validate, validateText, detectTier, excerptTotal, sourceTotal, trimRatio,
    sha256Hex, cardSetFp, draftsDigest,
  }
})
