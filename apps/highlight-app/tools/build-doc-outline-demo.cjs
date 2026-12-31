#!/usr/bin/env node
/**
 * 生成「模拟文档 + 模拟大纲收藏」数据集（豆包工作，2026-12-31）
 * - 4 篇真实 Markdown 文件（含 H1/H2/H3 嵌套、重复同名标题「小结」、块引用高亮块 ^hl- 锚点、frontmatter 阅读状态，
 *   以及 1 篇 0 高亮块的纯文本文档）。
 * - 模拟 Obsidian 大纲收藏树（含分组层级、阅读状态 unread/reading/done、进度、笔记、同名标题 occurrence、
 *   自定义显示名 displayName、1 条不在镜像正文里的外部文档收藏用于验证兜底）。
 * - outlineBookmarks 字段直接调用插件真实源码 collectOutlineMirrorBookmarks() 生成（esbuild 现场编译，非手抄结构）。
 * 输出位置：
 *   - apps/highlight-app/sample/snapshot.doc-outline.json（可直接导入 App 的完整快照）
 *   - apps/highlight-app/sample/doc-outline/（.md 原文、收藏树 JSON、备份 JSON）
 *   - apps/highlight-app/交付/工作台App-1.2/模拟文档与大纲/（开箱即用目录：仓库文件/*.md、snapshot.doc-outline.json、大纲收藏模拟备份.json、说明.md）
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')

const APP_DIR = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(APP_DIR, '..', '..')
const repoRequire = createRequire(path.join(REPO_ROOT, 'package.json'))
const esbuild = repoRequire('esbuild')

function loadPluginTs(relFromRepo) {
  const entry = path.join(REPO_ROOT, relFromRepo)
  const built = esbuild.buildSync({ entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node' })
  const mod = { exports: {} }
  const fn = new Function('module', 'exports', 'require', built.outputFiles[0].text)
  fn(mod, mod.exports, repoRequire)
  return mod.exports
}

const { collectOutlineMirrorBookmarks } = loadPluginTs('src/modules/outline/bookmark-snapshot.ts')

const NOW = new Date('2026-12-31T09:30:00+08:00').getTime()
const DAY = 86400000

const DOCS = [
  {
    path: '财政与公共选择/央地财政关系札记.md',
    ctime: NOW - 24 * DAY,
    mtime: NOW - 2 * DAY,
    readState: '在读',
    tags: ['财政', '央地关系', '读书笔记'],
    lines: [
      '---', '阅读状态: 在读', 'tags:', '  - 财政', '  - 央地关系', '  - 读书笔记', '---', '',
      '# 央地财政关系札记', '',
      '梳理财政联邦制视角下中央与地方事权、财权与考核激励的错位问题，为年底那篇比较制度文章攒材料。', '',
      '## 一、分税制后的激励重构', '',
      '分税制集中了收入权，但支出责任更多留在地方，两者之间的缺口由转移支付和土地出让收入来填。', '',
      '> 财政体制表面上是分钱，实质上是重新配置地方政府的行为激励。', '> ^hl-cz0001', '',
      '### 1.1 转移支付的规模效应', '',
      '一般性转移支付给了地方自由裁量的空间，专项转移支付则带着更强的部门意图和配套要求。', '',
      '> [!quote] 外部观点摘录', '> 转移支付规模扩大后，地方自主性反而可能下降，关键在于资金使用规则由谁制定。', '> ^hl-cz0002', '',
      '### 1.2 激励相容的悖论', '',
      '当上级考核指标与地方长期利益不一致时，短期数字达标就会挤掉长期公共品投入，这在环保与债务领域最明显。', '',
      '> 当考核指标与地方长期利益错位时，短期达标就会替代长期发展，形成逆向激励。', '> ^hl-cz0003', '',
      '这里还要补一个反向案例：某些转移支付附带严格的绩效审计，反而逼着地方公开预算明细，值得继续追文献。', '',
      '## 二、横向竞争与公共品供给', '',
      '地方政府之间的标尺竞争会同时影响教育、医疗和基础设施的投放结构。', '',
      '### 小结', '',
      '第一章小结：收入上收与支出下沉共同塑造了地方政府的融资冲动，这是理解土地财政的起点。', '',
      '## 三、比较视野下的联邦制', '',
      '把国内地方竞争经验与联邦制国家做对照，能看清哪些问题是财政分权必然带来的，哪些是特定体制特有的。', '',
      '### 联邦制与地方分权的边界', '',
      '> 制度比较的关键不在于贴标签，而在于决策信息能否在距离问题最近的层级被充分使用。', '> ^hl-cz0004', '',
      '### 小结', '',
      '第三章小结：没有单纯好坏的集权或分权，只有激励与信息结构的匹配或错配。', '',
    ],
  },
  {
    path: '城市与聚落/台地边缘的水系与聚落.md',
    ctime: NOW - 18 * DAY,
    mtime: NOW - 5 * DAY,
    readState: '已读',
    tags: ['聚落形态', '水系'],
    lines: [
      '---', '阅读状态: 已读', 'tags:', '  - 聚落形态', '  - 水系', '---', '',
      '# 台地边缘的水系与聚落', '',
      '结合桃花峪一带的地形记录，整理季节性水体与早期聚落选址之间的关系。', '',
      '## 古荥泽与黄河冲积扇', '',
      '黄河冲积扇前缘的地下水溢出带，历史上形成过大片季节性湖沼与草甸。', '',
      '### 季节性积水与台地选址', '',
      '高台地既能避开夏季漫溢洪水，又能就近利用台缘湿地的水源与渔猎资源。', '',
      '> 台地边缘聚落的兴衰，本质上是对季节水位涨落的长期适应。', '> ^hl-td0001', '',
      '## 现代城市扩张中的水系退缩', '',
      '近二十年建成区扩张切断了自然排水通道，许多古荥泽遗留低洼地在地图上只剩下名字。', '',
      '### 建成区不透水面积增长', '',
      '不透水面比例上升后，同等降雨强度下的峰值汇流时间明显提前。', '',
    ],
  },
  {
    path: '方法工具箱/卡片写作与素材分流.md',
    ctime: NOW - 9 * DAY,
    mtime: NOW - 1 * DAY,
    readState: '未读',
    tags: ['写作方法', '工作流'],
    lines: [
      '---', '阅读状态: 未读', 'tags:', '  - 写作方法', '  - 工作流', '---', '',
      '# 卡片写作与素材分流', '',
      '记录一套从日常摘录到成稿的轻量分流法，减少高亮块越攒越多、真正写作用不上的囤积感。', '',
      '## 素材进入草稿前的三道筛', '',
      '第一道看相关性，第二道看证据强度，第三道看能不能改写成自己的话。', '',
      '### 相关性筛选', '',
      '> 卡片不是收藏得越多越好，能在写作当下被调用的才是有效素材。', '> ^hl-ff0001', '',
      '## 改写与转述的节奏', '',
      '摘录完成后隔一晚再回看，往往比当场点评更容易看出原论证里的漏洞。', '',
      '### 把引用变成自己的问题', '',
      '不要只把引用块搬进文章，先把它改写成一个你真正想回答的问题，再决定要不要保留原文。', '',
    ],
  },
  {
    path: '灵感收件箱/无高亮观察笔记.md',
    ctime: NOW - 3 * DAY,
    mtime: NOW - 1 * DAY + 3600000,
    readState: '未读',
    tags: ['观察笔记'],
    lines: [
      '---', '阅读状态: 未读', 'tags:', '  - 观察笔记', '---', '',
      '# 无高亮观察笔记', '',
      '这篇故意不放任何高亮块，用来验证纯文本文档与大纲收藏在 App 里能否正常读取、打开和定位。', '',
      '## 菜市场晨间观察', '',
      '早上七点半到八点之间，买菜人流最集中，摊主补货和定价牌更新都发生在这个窗口。', '',
      '### 摊位动线与人流节奏', '',
      '靠入口右手边第三个摊位前总是堵着人：不是货最便宜，而是称重台正好卡在过道收窄的位置，后面排队的人会被迫停下来挑旁边的菜。', '',
      '## 傍晚散步的感官记录', '',
      '雨后六点以后，柏油路温度下降很快，行道树的腥味和远处食堂的蒸汽混在一起。', '',
    ],
  },
]

const hashHex = (s) => crypto.createHash('sha256').update(s).digest('hex')
const stripHlMarks = (s) => String(s || '').replace(/\^\w[\w-]*\s*$/, '').trim()

// 1. 解析 Markdown → 生成真实快照 docs / files / blocks
const blocks = []
const files = []
const docs = []
const libDocs = []

for (const item of DOCS) {
  const text = item.lines.join('\n')
  const textLength = text.length
  const wordCount = text.replace(/\s+/g, '').length
  const nonQuote = item.lines.filter((l) => l && !l.startsWith('#') && !l.startsWith('---') && !l.startsWith('tags:') && !l.startsWith('阅读状态:') && !l.startsWith('>') && !l.startsWith('  - ')).map((l) => l.trim())
  const excerpt = (nonQuote[0] || '').slice(0, 120)
  const docBlocks = []
  let secH1 = '', secH2 = '', secH3 = ''
  for (let i = 0; i < item.lines.length; i++) {
    const l = item.lines[i]
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(l)
    if (m) {
      const lv = m[1].length
      if (lv === 1) { secH1 = m[2]; secH2 = ''; secH3 = '' }
      else if (lv === 2) { secH2 = m[2]; secH3 = '' }
      else if (lv === 3) { secH3 = m[2] }
      continue
    }
    if (l.startsWith('>')) {
      const start = i
      const chunk = []
      while (i < item.lines.length && item.lines[i].startsWith('>')) { chunk.push(item.lines[i]); i++ }
      i--
      const end = i
      const anchorLine = chunk.find((c) => /\^hl-[\w-]+/.test(c)) || ''
      const anchorM = /\^([hl\w-]+)/.exec(anchorLine)
      if (!anchorM) continue
      const id = anchorM[1]
      const content = chunk
        .map((c) => c.replace(/^>\s?\[!?[^\]]*\]\s*/, '').replace(/^>\s?/, '').trim())
        .filter((line) => line && !/^\^/.test(line))
        .map(stripHlMarks)
        .join('\n')
        .trim()
      const b = {
        id,
        content,
        title: '',
        note: '',
        tags: item.tags.slice(),
        theme: item.tags[0] || '未分组',
        filePath: item.path,
        fileName: path.basename(item.path),
        lineNumber: start,
        createdAt: item.mtime - 3600000 * (end - start + 1),
        updatedAt: item.mtime,
        fileModifiedAt: item.mtime,
        contentHash: hashHex(content + item.path + start).slice(0, 12),
        meta: { copiedCount: 0, lastCopiedAt: null, isFavorite: id === 'hl-ff0001', isStar: id === 'hl-ff0001', lastAccessedAt: null, usageCount: 1, lastUsedAt: item.mtime - 7200000 },
        context: { sectionPath: [secH1, secH2, secH3].filter(Boolean), before: item.lines[Math.max(0, start - 2)] || '', after: item.lines[end + 1] || '', lineStart: start, lineEnd: end },
      }
      blocks.push(b)
      docBlocks.push(b)
    }
  }
  files.push({ path: item.path, name: path.basename(item.path), ctime: item.ctime, mtime: item.mtime, blockCount: docBlocks.length, wordCount, hasHighlights: docBlocks.length > 0 })
  docs.push({
    path: item.path, name: path.basename(item.path), ctime: item.ctime, mtime: item.mtime,
    mode: 'full', text, textLength, excerptChars: textLength, wordCount,
    blockCount: docBlocks.length, hasHighlights: docBlocks.length > 0, truncated: false,
  })
  libDocs.push({ path: item.path, name: path.basename(item.path), ctime: item.ctime, mtime: item.mtime, hasHighlights: docBlocks.length > 0, blockCount: docBlocks.length, readState: item.readState, excerpt })
}

// 2. 模拟大纲收藏树（喂给插件真实 collectOutlineMirrorBookmarks）
let seq = 0
const bmk = (filePath, title, level, extra) => Object.assign({
  type: 'bookmark',
  id: 'bm-sim-' + String(++seq).padStart(2, '0'),
  filePath,
  title,
  level,
  readState: 'unread',
  progress: 0,
  status: 'ok',
  wordCountNow: 380,
  createdAt: NOW - 12 * DAY,
  updatedAt: NOW - 2 * DAY,
}, extra || {})

const P1 = '财政与公共选择/央地财政关系札记.md'
const P2 = '城市与聚落/台地边缘的水系与聚落.md'
const P3 = '方法工具箱/卡片写作与素材分流.md'
const P4 = '灵感收件箱/无高亮观察笔记.md'

const bookmarkTreeRoot = {
  type: 'group',
  id: 'root',
  title: '收藏夹', // 与插件 bookmark-store 默认根节点完全一致（type:'group', title:'收藏夹'）
  children: [
    {
      type: 'group', title: '专题深读', children: [
        {
          type: 'group', title: '财政与城市', children: [
            bmk(P1, '1.1 转移支付的规模效应', 3, { readState: 'done', progress: 100, wordCountNow: 486, note: '与地方债章节对照读，留意配套比例' }),
            bmk(P1, '1.2 激励相容的悖论', 3, { readState: 'unread', progress: 0, wordCountNow: 512, note: '重点核对两个逆向激励反例' }),
            bmk(P1, '小结', 3, { occurrence: 1, ancestorTitles: ['央地财政关系札记', '三、比较视野下的联邦制'], readState: 'reading', progress: 45, wordCountNow: 210, note: '注意：这篇有两个「小结」，我要看的是第三章末尾那个' }),
            bmk(P2, '季节性积水与台地选址', 3, { readState: 'unread', progress: 0, wordCountNow: 330, note: '结合卫星图看桃花峪台缘线' }),
          ],
        },
      ],
    },
    {
      type: 'group', title: '方法复盘', children: [
        bmk(P3, '把引用变成自己的问题', 3, { displayName: '引用转化法速查', readState: 'unread', progress: 0, wordCountNow: 290, note: '重命名了显示名，原标题仍保留可回导定位' }),
        {
          type: 'group', title: '随手观察', children: [
            bmk(P4, '摊位动线与人流节奏', 3, { readState: 'unread', progress: 0, wordCountNow: 128, note: '这篇零高亮文档也有大纲收藏' }),
          ],
        },
        bmk(P3, '相关性筛选', 3, { readState: 'done', progress: 100, wordCountNow: 260 }),
      ],
    },
    bmk(P1, '一、分税制后的激励重构', 2, { readState: 'unread', progress: 20, wordCountNow: 960, note: '放在收藏根目录（无分组）测试空分组路径' }),
    bmk('未导出资料/集市空间研究.md', '集市摊位密度', 2, { readState: 'unread', progress: 0, wordCountNow: 410, note: '这篇不在镜像正文里，用来测试无离线全文时的兜底' }),
  ],
}

const outlineBookmarks = collectOutlineMirrorBookmarks(bookmarkTreeRoot)

const docByPath = Object.fromEntries(docs.map((d) => [d.path, d]))
const fileByPath = Object.fromEntries(files.map((f) => [f.path, f]))
const favoriteDocs = [
  { path: P1, name: path.basename(P1), source: 'both', readState: '在读', blockCount: fileByPath[P1].blockCount, excerpt: libDocs[0].excerpt, ctime: fileByPath[P1].ctime, mtime: fileByPath[P1].mtime },
  { path: P2, name: path.basename(P2), source: 'bookmark', readState: '已读', blockCount: fileByPath[P2].blockCount, excerpt: libDocs[1].excerpt, ctime: fileByPath[P2].ctime, mtime: fileByPath[P2].mtime },
  { path: P3, name: path.basename(P3), source: 'favorite-block', readState: '未读', blockCount: fileByPath[P3].blockCount, excerpt: libDocs[2].excerpt, ctime: fileByPath[P3].ctime, mtime: fileByPath[P3].mtime },
  { path: P4, name: path.basename(P4), source: 'bookmark', readState: '未读', blockCount: 0, excerpt: libDocs[3].excerpt, ctime: fileByPath[P4].ctime, mtime: fileByPath[P4].mtime },
]

const payload = {
  schemaVersion: 1,
  exportedAt: new Date(NOW).toISOString(),
  vaultName: '工作台模拟研究库',
  mode: 'full',
  blockCount: blocks.length,
  totalDocs: docs.length,
  withHighlights: docs.filter((d) => d.hasHighlights).length,
  favoriteDocCount: favoriteDocs.length,
  outlineBookmarkCount: outlineBookmarks.length,
  sha256: hashHex(blocks.map((b) => b.id + ':' + b.filePath).join('\n')),
  files,
  docs,
  blocks,
  library: {
    docs: libDocs,
    totalDocs: libDocs.length,
    hlDocs: libDocs.filter((d) => d.hasHighlights).length,
    favoriteDocs,
    outlineBookmarks,
    outlineBackup: { enabled: true, path: '大纲收藏备份.md', exists: true, exportedAt: new Date(NOW).toISOString() },
  },
  warnings: [],
}

const prefsBackup = {
  kind: 'hlb-prefs-backup',
  version: 1,
  exportedAt: new Date(NOW).toISOString(),
  vaultName: payload.vaultName,
  favoriteDocs,
  outlineBookmarks,
}

// 3. 写盘
const sampleDir = path.join(APP_DIR, 'sample')
const srcDir = path.join(sampleDir, 'doc-outline')
const delivRoot = path.join(APP_DIR, '交付', '工作台App-1.2')
const outDir = path.join(delivRoot, '模拟文档与大纲')
fs.mkdirSync(srcDir, { recursive: true })
fs.mkdirSync(path.join(outDir, '仓库文件'), { recursive: true })

const writeJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8')

for (const d of DOCS) {
  const p1 = path.join(srcDir, path.basename(d.path))
  fs.writeFileSync(p1, d.lines.join('\n'), 'utf8')
  const p2 = path.join(outDir, '仓库文件', d.path)
  fs.mkdirSync(path.dirname(p2), { recursive: true })
  fs.writeFileSync(p2, d.lines.join('\n'), 'utf8')
}

const snapPath = path.join(sampleDir, 'snapshot.doc-outline.json')
writeJson(snapPath, payload)
writeJson(path.join(outDir, 'snapshot.doc-outline.json'), payload)
writeJson(path.join(delivRoot, 'sample', 'snapshot.doc-outline.json'), payload)
writeJson(path.join(srcDir, '大纲收藏模拟备份.json'), prefsBackup)
writeJson(path.join(srcDir, '模拟书签树.json'), bookmarkTreeRoot)
writeJson(path.join(outDir, '大纲收藏模拟备份.json'), prefsBackup)
writeJson(path.join(outDir, '模拟书签树.json'), bookmarkTreeRoot)

const readme = `# 模拟文档与大纲数据集（豆包工作）

这套数据用来测试「外部工作台 App 能否获取文档、正文目录与大纲收藏，并把阅读状态标记带回 Obsidian」。

## 里面有什么

- **4 篇真实 Markdown 文档**（在 \`仓库文件/\` 下，保留仓库内相对路径）：
  1. \`财政与公共选择/央地财政关系札记.md\`：三级标题嵌套、两个同名 \`### 小结\`、4 个标准 \`^hl-\` 高亮块、frontmatter \`阅读状态: 在读\`。
  2. \`城市与聚落/台地边缘的水系与聚落.md\`：多级标题 + 高亮块，\`阅读状态: 已读\`。
  3. \`方法工具箱/卡片写作与素材分流.md\`：多级标题 + 星标/收藏高亮块，\`阅读状态: 未读\`。
  4. \`灵感收件箱/无高亮观察笔记.md\`：**0 个高亮块的纯文本文档**，专门验证没有高亮块的普通文档能否在 App 获取全文、目录与大纲定位。
- **snapshot.doc-outline.json**：按插件镜像契约打包好的完整快照（含 4 篇全文 \`docs\`、提取出的高亮块 \`blocks\`、喜欢文档 4 篇、大纲收藏 9 条——其中 8 条指向上面 4 篇文档，1 条故意指向未导出正文的文档测试兜底）。大纲字段由插件真实代码 \`collectOutlineMirrorBookmarks\` 生成。
- **大纲收藏模拟备份.json**：标准 \`hlb-prefs-backup\` 格式，可直接在 Obsidian 插件里回导。
- **模拟书签树.json**：生成上述大纲收藏时的原始分组树，便于复算核对。

## 三种试用方式

1. **在 App 里直接看（最快，不用动 Obsidian）**：
   - 网页/PWA 版打开 App，在「数据」或「设置」的换文件/导入快照入口选择 \`snapshot.doc-outline.json\`（或直接把 JSON 文件发给手机后用文件选择器导入）。
   - 安卓原生壳版本：把 \`snapshot.doc-outline.json\` 改名为 \`snapshot.json\`，放进你原来导出的镜像目录（覆盖或另建目录），在 App 里「换文件 / 重新读取」即可。
2. **在 Obsidian 里测回导大纲收藏**：
   - 打开插件「大纲与质量 → 收藏 → 从 JSON 备份回导」，选择 \`大纲收藏模拟备份.json\`，即可看到这 9 条带分组、进度、笔记和阅读状态的大纲收藏。
   - 回导前把 \`仓库文件/\` 下的 4 篇 \`.md\` 按原路径复制进你的仓库根目录（例如 \`财政与公共选择/央地财政关系札记.md\`），插件回导时就能按「标题 + 层级 + 祖先链」把每条收藏精确挂到对应标题行。
3. **在 Obsidian 里重跑真实导出链路**：
   - 把 \`仓库文件/\` 的 4 篇 \`.md\` 放进仓库后，运行工作台的扫描/镜像导出，新导出的 \`snapshot.json\` 会包含这 4 篇文档的高亮块与全文；再把对应大纲收藏加入收藏夹重新发布镜像，即可对比插件直出快照与我们的模拟快照是否一致。
`
fs.writeFileSync(path.join(outDir, '说明.md'), readme, 'utf8')

console.log('模拟数据已生成：')
console.log('  文档数:', docs.length, '（含 1 篇零高亮纯文档）')
console.log('  高亮块数:', blocks.length)
console.log('  喜欢文档数:', favoriteDocs.length)
console.log('  大纲收藏数:', outlineBookmarks.length, '（其中 1 条无离线正文兜底样本）')
console.log('  镜像快照:', snapPath)
console.log('  交付目录:', outDir)
