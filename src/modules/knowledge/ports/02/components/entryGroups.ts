/**
 * 四入口（2026-12-07 · V1-D 收束）
 *
 * 背景：视图从 1 个长到 14 个之后，「切视图」菜单变成一条 13 行的平铺清单 ——
 * 每一行都对，但没人能一眼说出「我现在该去哪个」。命令面板那边同样：56 条命令平铺。
 *
 * 做法：不再按「视图/模态」分，而按**用户此刻的状态**分四组——
 *   今日（今天该做什么）· 记忆（回想与灵感）· 工坊（把块写成东西）· 档案（回看与体检）
 * 只做入口归并，视图与命令一条不少；`FunctionHubModal` 仍是「全部功能」的兜底清单。
 *
 * 数据即文档：新增视图/命令时只要往这里补一行（不改任何调用点）。
 */
import { Menu } from 'obsidian'
import { EMOJI_TO_ICON } from './Icons'

export type EntryGroupKey = 'today' | 'memory' | 'workshop' | 'archive'

export interface EntryItem {
  label: string
  /** emoji，经 EMOJI_TO_ICON 映射成 Obsidian 线性图标 */
  icon: string
  desc?: string
  run: (p: any) => void
}

export interface EntryGroup {
  key: EntryGroupKey
  label: string
  icon: string
  desc: string
  items: EntryItem[]
}

export const ENTRY_GROUPS: EntryGroup[] = [
  {
    key: 'today',
    label: '今日',
    icon: '☀️',
    desc: '今天该做什么：战线 / 收件箱 / 快速采集',
    items: [
      { label: '今日战线（每日模态）', icon: '🌅', desc: '今天的目标与进度', run: p => p.showFrontlineModal?.() },
      { label: '收件箱', icon: '📥', desc: '还没分配的高亮块', run: p => p.showInboxModal?.() },
      { label: 'Flomo 回顾', icon: '📝', desc: '只读回顾 / 漫游', run: p => p.activateFlomoView?.() },
      { label: '快速采集', icon: '⚡', desc: '随手记一条到收件箱', run: p => p.openQuickCapture?.() },
      { label: '随机漫游一块', icon: '🎲', desc: '翻到哪块算哪块', run: p => p.showRandomRoamModal?.() },
    ],
  },
  {
    key: 'memory',
    label: '记忆',
    icon: '🌲',
    desc: '回想与灵感：复习 / 闪念 / 星图 / 画像',
    items: [
      { label: '复习（FSRS）', icon: '🌲', desc: '到期卡片与评分', run: p => p.activateMemoryEcoView?.() },
      { label: '闪念灵感', icon: '✨', desc: '创作入口（写闪念年记）', run: p => p.activateMemoriaView?.() },
      { label: '星图', icon: '🌌', desc: '主题标签关系', run: p => p.activateStarMapView?.() },
      { label: '矿脉', icon: '⛏️', desc: '库里值得摘的段落', run: p => p.activateMineView?.() },
      { label: '溪流与地层', icon: '🌊', desc: '随机漫游 / 时间沉积', run: p => p.showStreamStrataModal?.() },
      { label: '我的用户画像', icon: '🧬', desc: '长期关注点与节奏', run: p => p.showTopographyModal?.() },
      { label: '笔记管家', icon: '💬', desc: '聊天解闷 / 不知道干什么时找它', run: p => p.activateFriendView?.() },
    ],
  },
  {
    key: 'workshop',
    label: '工坊',
    icon: '✍️',
    desc: '把块写成东西：写作台 / 成书 / 导出',
    items: [
      { label: '写作台', icon: '✍️', desc: '左侧栏：从卡片写笔记', run: p => p.activateWritingDeskView?.() },
      { label: '浏览（可多选成书）', icon: '📂', desc: '选中多块 → 一键成文 / 成书', run: p => p.activateBrowseView?.() },
      { label: '大河田野', icon: '🌾', desc: '游戏化创造：良田池 / 集市', run: p => p.activateFieldManorView?.() },
      { label: '导出高亮块', icon: '📤', desc: 'Markdown / JSON / 文本 / Anki CSV', run: p => p.showExportModal?.() },
      { label: '回复草稿', icon: '💌', desc: '素材篮与存档', run: p => p.showReplyDraftModal?.() },
    ],
  },
  {
    key: 'archive',
    label: '档案',
    icon: '🗄️',
    desc: '回看与体检：统计 / 时光 / 引用 / 回收站',
    items: [
      { label: '统计报告', icon: '📊', desc: '数量 / 主题 / 标签', run: p => p.activateStatsView?.() },
      { label: '时光档案', icon: '📈', desc: '积累速度与使用节奏', run: p => p.activateGrowthTrajectoryView?.() },
      { label: '小镇居民（体检）', icon: '🏠', desc: '健康巡检 / 体检中心', run: p => p.activateHealthCenterView?.() },
      { label: '引用管理', icon: '🔗', desc: '引用关系 / 失效修复', run: p => p.activateReferenceManagerView?.() },
      { label: '回收站', icon: '🗑️', desc: '精简规模 / 找回删掉的块', run: p => p.activateRecycleBinView?.() },
      { label: '灯塔搜索', icon: '🔦', desc: '高级搜索（左侧边栏）', run: p => p.activateLighthouseSidebar?.() },
    ],
  },
]

function menuIcon(emoji?: string): string | undefined {
  return emoji ? EMOJI_TO_ICON[emoji] : undefined
}

function addGroup(menu: Menu, p: any, group: EntryGroup): void {
  // 组名当「不可点标题」：Menu 没有 section title，用 disabled 项换视觉分组。
  // setDisabled 在真实 Obsidian 有；测试替身（build-config/__mocks__）不一定实现，故做能力判断。
  menu.addItem(i => {
    i.setTitle(group.label)
    const ic = menuIcon(group.icon)
    if (ic) i.setIcon(ic)
    if (typeof (i as any).setDisabled === 'function') (i as any).setDisabled(true)
  })
  for (const it of group.items) {
    menu.addItem(i => {
      i.setTitle('　' + it.label)
      const ic = menuIcon(it.icon)
      if (ic) i.setIcon(ic)
      if (it.desc) {
        const dom = (i as any).dom as HTMLElement | undefined
        if (dom && typeof dom.setAttribute === 'function') dom.setAttribute('title', it.desc)
      }
      i.onClick(() => it.run(p))
    })
  }
}

/** 单个入口组（今日工作台顶部四个按钮用） */
export function buildEntryGroupMenu(menu: Menu, plugin: any, key: EntryGroupKey): void {
  const group = ENTRY_GROUPS.find(g => g.key === key)
  if (!group) return
  addGroup(menu, plugin, group)
}

/** 四个组连排（导航壳「切视图」用，替代原来 13 行平铺） */
export function buildAllEntriesMenu(menu: Menu, plugin: any): void {
  ENTRY_GROUPS.forEach((g, idx) => {
    if (idx > 0) menu.addSeparator()
    addGroup(menu, plugin, g)
  })
}

/** 在坐标处弹出某个入口组 */
export function showEntryGroupMenuAt(plugin: any, key: EntryGroupKey, x: number, y: number): void {
  const menu = new Menu()
  buildEntryGroupMenu(menu, plugin, key)
  // showAtPosition 是 Obsidian 1.4+ 的 Menu 方法；测试替身可能没有，能力判断后再调
  if (typeof (menu as any).showAtPosition === 'function') (menu as any).showAtPosition({ x, y })
}
