/**
 * native-bridge.js —— 安卓原生壳（APK）的桥接层。
 *
 * 背景：同一套 Web 代码要同时跑在
 *   ① 浏览器 / PWA（无原生能力，只能选单个文件）
 *   ② 安卓原生壳 APK（有 SAF 目录授权，能"选一次仓库目录 → 之后自动扫描镜像"）
 *
 * 做法：原生侧用 addJavascriptInterface 注入 `window.__HLBNative`，
 * 本文件把它包装成 **Capacitor 风格**的 `window.Capacitor.Plugins.{Snapshot,Widget,Bars}`，
 * 于是 app.js 里原本为 Capacitor 预留的 isAndroid()/androidPick()/androidLoadAuthorized()
 * 一行都不用改就能跑起来；浏览器里 `__HLBNative` 不存在 → 本文件直接 return，零副作用。
 *
 * 为什么大文件不走桥：
 *   snapshot.json 真实数据 2MB+，作为字符串从 Java 回传给 JS 需要转义/直通，
 *   既慢又容易在特定 WebView 版本上截断。所以原生只回"元信息"，
 *   真正的正文由原生内置的本地 HTTP 服务通过 /__hlb/snapshot.json 直接吐给 fetch()。
 */
;(function () {
  var N = window.__HLBNative
  if (!N) return
  var has = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Snapshot
  if (has) return

  var pending = Object.create(null)
  var seq = 0

  /** 原生回调入口（Java 侧 evaluateJavascript 调用）：__HLBBridge.resolve(id, ok, payloadJson) */
  window.__HLBBridge = {
    resolve: function (id, ok, payload) {
      var p = pending[String(id)]
      if (!p) return
      delete pending[String(id)]
      if (!ok) {
        p.rej(new Error(String(payload || 'native-error')))
        return
      }
      // Java 侧统一用 JSONObject.quote(...) 传「JSON 字符串」，这里必须 parse。
      // v38 修：以前直接把字符串交给调用方，于是 st.authorized / meta.found
      // 全是 undefined —— getState 永远「未授权」、loadSnapshot 永远「没找到」。
      // 这就是「手机里明明有镜像，App 说不存在」的根因。
      var v = payload
      if (typeof v === 'string') {
        var s = v.trim()
        if (s && (s.charAt(0) === '{' || s.charAt(0) === '[')) {
          try { v = JSON.parse(s) } catch (e) { v = payload }
        }
      }
      p.res(v)
    },
  }

  function call(method, params, timeoutMs) {
    return new Promise(function (res, rej) {
      var id = String(++seq)
      var timer = null
      if (timeoutMs) {
        timer = setTimeout(function () {
          if (pending[id]) { delete pending[id]; rej(new Error('timeout')) }
        }, timeoutMs)
      }
      pending[id] = {
        res: function (v) { if (timer) clearTimeout(timer); res(v) },
        rej: function (e) { if (timer) clearTimeout(timer); rej(e) },
      }
      try {
        // 返回 void；结果由 __HLBBridge.resolve 异步回填（Java → JS）
        N.call(method, JSON.stringify(params || {}), id)
      } catch (e) {
        delete pending[id]
        if (timer) clearTimeout(timer)
        rej(e)
      }
    })
  }

  /**
   * 与 app.js 里 androidPick/androidLoadAuthorized 的预期完全一致：
   *   getState()      → { authorized, dirName }
   *   pickDirectory() → { dirName }   （取消 → reject(new Error('canceled'))）
   *   loadSnapshot()  → { found, json, name, size }
   */
  var Snapshot = {
    getState: function () {
      return call('getState', {}, 8000).then(function (r) { return r || { authorized: false } })
    },
    pickDirectory: function () {
      return call('pickDirectory', {}, 180000)
    },
    loadSnapshot: function () {
      return call('loadSnapshot', {}, 30000).then(function (meta) {
        // 失败时把 reason / dirs / hits 原样带回去：
        // 前端要靠它区分「没授权 / 授权失效 / 没找到 / 读不出来」，
        // 以前这里直接 return {found:false}，所有原因都被吞成一句「没找到」。
        if (!meta || !meta.found) return meta || { found: false }
        // 正文走本地 HTTP（同源，无需 CORS），避免 2MB 字符串过桥
        var url = '/__hlb/snapshot.json?t=' + encodeURIComponent(meta.token || Date.now())
        return fetch(url, { cache: 'no-store' }).then(function (r) {
          if (!r.ok) return { found: false, reason: 'read-failed', name: meta.name || 'snapshot.json' }
          return r.text().then(function (txt) {
            return { found: true, json: txt, name: meta.name || 'snapshot.json', size: meta.size || txt.length }
          })
        })
      })
    },
    /**
     * 上一版快照（主快照解析失败时回退用）。
     * 原生只回元信息，正文同样走本地 http：/__hlb/snapshot.prev.json
     */
    loadPrev: function () {
      return call('loadPrev', {}, 30000).then(function (meta) {
        if (!meta || !meta.found) return { found: false }
        var url = '/__hlb/snapshot.prev.json?t=' + encodeURIComponent(meta.token || Date.now())
        return fetch(url, { cache: 'no-store' }).then(function (r) {
          if (!r.ok) return { found: false }
          return r.text().then(function (txt) {
            return { found: true, json: txt, name: meta.name || 'snapshot.prev.json', size: meta.size || txt.length }
          })
        })
      })
    },
    clearDirectory: function () {
      return call('clearDirectory', {}, 8000)
    },
    /**
     * P3-8：原生扫 usage-ack/，回 [{name,text}]。
     * 没授权 / 没这个目录回 []，前端据此退回「手动选文件」。
     */
    loadAcks: function () {
      return call('loadAcks', {}, 30000).then(function (r) {
        return Array.isArray(r) ? r : []
      })
    },
  }

  // 桌面小组件：壳里暂为 no-op（预留，后续可接 AppWidgetProvider），不影响主流程
  var Widget = {
    update: function (data) {
      return call('widget', data || {}, 5000).catch(function () { /* 忽略 */ })
    },
  }

  // 状态栏 / 导航栏染色，跟随 App 的 data-mode 变化
  var Bars = {
    setColor: function (hex, dark) {
      return call('bars', { color: hex, dark: !!dark }, 5000).catch(function () { /* 忽略 */ })
    },
  }

  /**
   * 屏幕使用时长原生桥（v3.2 新增，对应 Java ScreenTimeBridge）：
   *   permission()             → { supported:true, granted, manufacturer, model, xiaomi }
   *   openUsagePermission()    → { opened, target }（跳系统使用情况访问设置）
   *   openXiaomiScreenTime()   → { opened, target }（优先小米屏幕使用时长，退到数字健康/授权页）
   *   queryRange({startMs,endMs}) → { supported:true, granted, events:[[ts,type,pkg]], labels:{pkg:name}, count }
   *
   * 查询按 ≤48h 分块「串行」执行：原生每次只把一块正文放进 /__hlb/usage.json，
   * 串行 fetch 保证不会读串块；正文不经过 evaluateJavascript 大字符串。
   */
  var UsageTime = {
    permission: function () {
      return call('usagePermission', {}, 8000).then(function (r) {
        if (!r || typeof r.granted !== 'boolean') {
          return { supported: false, granted: false, reason: 'old-apk-shell' }
        }
        return Object.assign({ supported: true }, r)
      })
    },
    openUsagePermission: function () {
      return call('openUsagePermission', {}, 12000)
    },
    openXiaomiScreenTime: function () {
      return call('openXiaomiScreenTime', {}, 15000)
    },
    openNetworkUsage: function () {
      return call('openNetworkUsage', {}, 8000)
    },
    /** 最近 N 天系统按日聚合总时长（可补齐 queryEvents 拿不到的第 2–30 天），返回 { supported, granted, days } */
    queryDailyUsage: function (opts) {
      var o = opts || {}
      return call('queryDailyUsage', { days: Number(o.days) || 30 }, 20000).then(function (meta) {
        if (!meta || meta.granted === false || meta.found === false) {
          return { supported: false, granted: !!(meta && meta.granted), days: {}, count: 0 }
        }
        var done = function (body) {
          var days = (body && body.days) || {}
          return { supported: true, granted: true, days: days, count: Object.keys(days).length }
        }
        if (meta.body && typeof meta.body === 'object') return Promise.resolve(done(meta.body))
        return fetch('/__hlb/daily-usage.json?t=' + encodeURIComponent(String(meta.token || Date.now())), { cache: 'no-store' })
          .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('daily-http-' + res.status)) })
          .then(done)
          .catch(function () { return { supported: true, granted: true, days: {}, count: 0 } })
      })
    },
    /** 最近 N 天每日蜂窝流量与 Wi-Fi 参考字节，返回 { supported, granted, days, wifiDays } */
    queryNetworkStats: function (opts) {
      var o = opts || {}
      return call('queryNetworkStats', { days: Number(o.days) || 30 }, 25000).then(function (meta) {
        if (!meta || meta.granted === false || meta.found === false) {
          return { supported: false, granted: !!(meta && meta.granted), days: {}, wifiDays: {}, count: 0 }
        }
        var done = function (body) {
          var days = (body && body.days) || {}
          return { supported: true, granted: true, days: days, wifiDays: (body && body.wifiDays) || {}, count: Object.keys(days).length }
        }
        if (meta.body && typeof meta.body === 'object') return Promise.resolve(done(meta.body))
        return fetch('/__hlb/net.json?t=' + encodeURIComponent(String(meta.token || Date.now())), { cache: 'no-store' })
          .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('net-http-' + res.status)) })
          .then(done)
          .catch(function () { return { supported: true, granted: true, days: {}, wifiDays: {}, count: 0 } })
      })
    },
    queryRange: function (opts) {
      var o = opts || {}
      var start = Number(o.startMs) || 0, end = Number(o.endMs) || Date.now()
      if (end - start > 31 * 86400000) start = end - 31 * 86400000
      var chunks = []
      for (var s = start; s < end; s += 48 * 3600000) {
        chunks.push({ s: s, e: Math.min(end, s + 48 * 3600000) })
      }
      var allEvents = []
      var labels = {}
      var seqP = Promise.resolve({ granted: true })
      chunks.forEach(function (c) {
        seqP = seqP.then(function (prev) {
          if (prev.granted === false) return prev
          return call('queryUsageEvents', { startMs: c.s, endMs: c.e }, 45000).then(function (meta) {
            if (!meta || meta.found !== true) {
              if (meta && meta.reason === 'no-permission') return { granted: false }
              throw new Error((meta && meta.reason) || 'usage-query-failed')
            }
            var pBody
            if (meta.body && typeof meta.body === 'object') {
              pBody = Promise.resolve(meta.body)
            } else {
              pBody = fetch('/__hlb/usage.json?t=' + encodeURIComponent(String(meta.token || Date.now())), { cache: 'no-store' })
                .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('usage-http-' + res.status)) })
            }
            return pBody.then(function (body) {
              if (body && Array.isArray(body.events)) allEvents = allEvents.concat(body.events)
              if (body && body.labels) Object.keys(body.labels).forEach(function (k) { labels[k] = body.labels[k] })
              return { granted: true }
            })
          })
        })
      })
      return seqP.then(function (st) {
        return {
          supported: true,
          granted: st.granted !== false,
          events: allEvents,
          labels: labels,
          count: allEvents.length,
        }
      })
    },
  }

  window.Capacitor = Object.assign({}, window.Capacitor || {}, {
    isNativePlatform: function () { return true },
    getPlatform: function () { return 'android' },
    Plugins: Object.assign({}, (window.Capacitor || {}).Plugins || {}, {
      Snapshot: Snapshot,
      Widget: Widget,
      Bars: Bars,
      UsageTime: UsageTime,
    }),
  })
  window.HLBUsage = UsageTime

  // ---- 状态栏跟随主题（首次 + 切主题/深浅色时同步） ----
  function syncBars() {
    try {
      var root = document.documentElement
      var bg = getComputedStyle(root).getPropertyValue('--bg').trim()
      if (!bg) return
      var dark = root.getAttribute('data-mode') === 'dark'
      Bars.setColor(bg, dark)
    } catch (e) { /* 拿不到色值就算了 */ }
  }
  try {
    if (window.MutationObserver) {
      new MutationObserver(syncBars).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-mode', 'data-theme'],
      })
    }
    setTimeout(syncBars, 60)
    setTimeout(syncBars, 600)
  } catch (e) { /* 忽略 */ }
})()
