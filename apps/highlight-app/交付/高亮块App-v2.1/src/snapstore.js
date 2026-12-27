/**
 * snapstore.js —— 大快照的 IndexedDB 存储层（v1.0）
 *
 * localStorage 通常只有约 5MB 配额，一份 1.5MB 的镜像 cur + prev 两份就把它撑满，
 * 评审报告 P2-03「上一版快照回退静默失效」的根因就在这里。
 * 这里只放一层极薄的 kv 封装；不可用时（jsdom / 隐私模式 / 老 WebView）
 * store.js 自动退回纯 localStorage 路径，历史回归脚本完全不受影响。
 *
 * 红线：这里存的是 App 自己读进来的快照**副本**，与 Obsidian 仓库里的
 * 「高亮块镜像/」目录无关，App 对那个目录仍然只读、零写入。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { snapstore: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const DB_NAME = 'hlb-snap'
  const STORE = 'kv'
  const DB_VER = 1

  function available() {
    try { return typeof indexedDB !== 'undefined' && !!indexedDB } catch { return false }
  }

  function open() {
    return new Promise((resolve, reject) => {
      if (!available()) return reject(new Error('no-indexeddb'))
      let req
      try { req = indexedDB.open(DB_NAME, DB_VER) } catch (e) { return reject(e) }
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error || new Error('idb-open-failed'))
      req.onblocked = () => reject(new Error('idb-open-blocked'))
    })
  }

  function get(key) {
    return open().then((db) => new Promise((resolve, reject) => {
      let t
      try { t = db.transaction(STORE, 'readonly') } catch (e) { db.close(); return reject(e) }
      const req = t.objectStore(STORE).get(key)
      req.onsuccess = () => resolve(req.result == null ? null : String(req.result))
      req.onerror = () => reject(req.error || new Error('idb-get-failed'))
      t.oncomplete = () => db.close()
      t.onerror = () => { db.close(); reject(t.error || new Error('idb-get-tx-failed')) }
    }))
  }

  function put(key, value) {
    return open().then((db) => new Promise((resolve, reject) => {
      let t
      try {
        t = db.transaction(STORE, 'readwrite')
        t.objectStore(STORE).put(value, key)
      } catch (e) { db.close(); return reject(e) }
      t.oncomplete = () => { db.close(); resolve(true) }
      t.onerror = () => { db.close(); reject(t.error || new Error('idb-put-failed')) }
      t.onabort = () => { db.close(); reject(t.error || new Error('idb-put-aborted')) }
    }))
  }

  function del(key) {
    return open().then((db) => new Promise((resolve, reject) => {
      let t
      try {
        t = db.transaction(STORE, 'readwrite')
        t.objectStore(STORE).delete(key)
      } catch (e) { db.close(); return reject(e) }
      t.oncomplete = () => { db.close(); resolve(true) }
      t.onerror = () => { db.close(); reject(t.error || new Error('idb-del-failed')) }
      t.onabort = () => { db.close(); reject(t.error || new Error('idb-del-aborted')) }
    }))
  }

  function clear() {
    return open().then((db) => new Promise((resolve, reject) => {
      let t
      try {
        t = db.transaction(STORE, 'readwrite')
        t.objectStore(STORE).clear()
      } catch (e) { db.close(); return reject(e) }
      t.oncomplete = () => { db.close(); resolve(true) }
      t.onerror = () => { db.close(); reject(t.error || new Error('idb-clear-failed')) }
      t.onabort = () => { db.close(); reject(t.error || new Error('idb-clear-aborted')) }
    }))
  }

  return { DB_NAME, STORE, available, open, get, put, del, clear }
})
