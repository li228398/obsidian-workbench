/**
 * jump.js —— 跳转到 Obsidian（规格 §4.5，诚实版）
 *
 * - 原生 obsidian://open 只到文件、不到行 → 别写一个永远跳不准的按钮
 * - 装了 Advanced URI 才给「精确到第 N 行」
 * - 手机 / 未安装：2 秒未切走 → 轻提示「未检测到 Obsidian，请用文档全文阅读」，
 *   **不许弹错误框**
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { jump: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const WAIT_MS = 2000

  /** obsidian://open?vault=<urlencode(vaultName)>&file=<urlencode(path 去 .md)> */
  function openUrl(vaultName, filePath) {
    const file = String(filePath || '').replace(/\.md$/i, '')
    return `obsidian://open?vault=${encodeURIComponent(vaultName || '')}&file=${encodeURIComponent(file)}`
  }

  /** obsidian://advanced-uri?vault=…&filepath=…&line=N */
  function advancedUriUrl(vaultName, filePath, line) {
    return `obsidian://advanced-uri?vault=${encodeURIComponent(vaultName || '')}` +
      `&filepath=${encodeURIComponent(filePath || '')}&line=${Number.isInteger(line) ? line + 1 : 1}`
  }

  /**
   * v2.6：插件自定义协议入口（Obsidian registerObsidianProtocolHandler("workbench")）。
   * 目前只支持 action=open-reverse-creation，由插件 main.ts 打开反向创作中心视图。
   */
  function viewUrl(vaultName, action) {
    const act = String(action || 'open-reverse-creation')
    return `obsidian://workbench?action=${encodeURIComponent(act)}` +
      (vaultName ? `&vault=${encodeURIComponent(vaultName)}` : '')
  }

  /**
   * 打开深链；2 秒内页面没有被切走就给轻提示
   * @param {string} url
   * @param {(msg:string)=>void} onHint 轻提示回调（toast，不是 alert）
   * @param {object} env 可注入 {document, setTimeout, clearTimeout} 便于测试
   */
  function open(url, onHint, env) {
    const d = (env && env.document) || (typeof document !== 'undefined' ? document : null)
    const st = (env && env.setTimeout) || setTimeout
    const ct = (env && env.clearTimeout) || clearTimeout

    if (!d) { try { location.href = url } catch { } return }

    let left = false
    const onLeave = () => { left = true; cleanup(); ct(timer) }
    const onVis = () => { if (d.visibilityState === 'hidden') onLeave() }
    function cleanup() {
      d.removeEventListener('visibilitychange', onVis)
      d.removeEventListener('pagehide', onLeave)
      if (d.defaultView) d.defaultView.removeEventListener('blur', onLeave)
    }

    d.addEventListener('visibilitychange', onVis)
    d.addEventListener('pagehide', onLeave)
    if (d.defaultView) d.defaultView.addEventListener('blur', onLeave)

    const timer = st(() => {
      cleanup()
      if (!left && typeof onHint === 'function') {
        onHint('未检测到 Obsidian，请用文档全文阅读')
      }
    }, WAIT_MS)

    // 触发跳转
    const a = d.createElement('a')
    a.href = url
    a.rel = 'noopener'
    a.style.display = 'none'
    d.body.appendChild(a)
    a.click()
    d.body.removeChild(a)
  }

  return { openUrl, advancedUriUrl, viewUrl, open, WAIT_MS }
})
