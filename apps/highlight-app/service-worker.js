/**
 * service-worker.js —— 只缓存 App 外壳，让「断网 + 关 Obsidian」也能打开。
 *   - 网络优先（在线每次拿最新，避免迭代时一直显示旧缓存）；
 *   - 断网才回退到缓存，保证离线可用；
 *   - 每次发布都升 CACHE 版本，旧缓存一次性清掉。
 */
// 与 src/app.js 的 SW_VER 保持一致；verify/version.cjs 会拦住不一致与回退。
const CACHE = 'hlb-shell-v1.7'
const SHELL = [
  './',
  './highlight-app.html',
  './styles.css',
  './redesign.css',
  './usage-pages.css',
  './library-hub.css',
  './galaxy.css',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './src/contract.js',
  './src/snapstore.js',
  './src/store.js',
  './src/icons.js',
  './src/views.js',
  './src/docview.js',
  './src/export.js',
  './src/jump.js',
  './src/similar.js',
  './src/draft-tools.js',
  './src/query.js',
  './src/notedoc.js',
  './src/pinyin.js',
  './src/linechart.js',
  './src/review.js',
  './src/native-bridge.js',
  './src/screentime.js',
  './src/rhythm-store.js',
  './src/net-stats.js',
  './src/usage-pages.js',
  './src/pack.js',
  './src/cloud-sync.js',
  './src/channel.js',
  './src/library-hub.js',
  './src/galaxy-model.js',
  './src/galaxy-view.js',
  './src/app-rhythm.js',
  './src/app-pages.js',
  './src/app-stats.js',
  './src/app-settings.js',
  './src/app-calendar.js',
  './src/app-flip.js',
  './src/app.js',
  './sample/snapshot.demo.js',
]

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin) return
  // 原生桥本地数据端点（快照 / 屏幕事件大 JSON）不进 SW 缓存，避免累积占满存储
  if (url.pathname.indexOf('/__hlb/') === 0) return

  // 网络优先：在线一定拿最新，失败才用缓存（离线兜底）
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(req, copy))
        }
        return res
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./highlight-app.html')))
  )
})
