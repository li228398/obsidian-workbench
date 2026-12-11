export const TIME = {
  MS_PER_SECOND: 1000,
  MS_PER_MINUTE: 60 * 1000,
  MS_PER_HOUR: 60 * 60 * 1000,
  MS_PER_DAY: 24 * 60 * 60 * 1000
}

export const COLORS = {
  accent: 'var(--color-accent)',
  accentDim: 'var(--color-accent-dim)',
  background: 'var(--background-primary)',
  backgroundSecondary: 'var(--background-secondary)',
  backgroundTertiary: 'var(--background-tertiary)',
  backgroundModifier: 'var(--background-modifier-hover)',
  backgroundBorder: 'var(--background-modifier-border)',
  textNormal: 'var(--text-normal)',
  textMuted: 'var(--text-muted)',
  success: 'var(--color-success)'
}

export const SIZES = {
  mobileBreakpoint: 768,
  defaultItemHeight: 120,
  defaultListHeight: 500
}

export const SHORTCUTS = {
  OPEN_VIEW: [{ modifiers: ['Mod', 'Shift'], key: 'h' }],
  ADD_BLOCK: [{ modifiers: ['Mod', 'Shift'], key: 'b' }],
  REFRESH: [{ modifiers: ['Mod', 'Shift'], key: 'r' }],
  TOGGLE_SIDEBAR: [{ modifiers: ['Mod', 'Shift'], key: 's' }]
}

export const DEFAULT_TAG_COLORS: Record<string, string> = {
  '重要': '#ef4444',
  '想法': '#8b5cf6',
  '学习': '#10b981',
  '参考': '#06b6d4',
  '引用': '#3b82f6',
  '工作': '#f59e0b',
  '灵感': '#ec4899',
  '笔记': '#6b7280',
  '阅读': '#14b8a6',
  '写作': '#f97316',
  '研究': '#8b5cf6',
  '创意': '#f43f5e',
  '生活': '#10b981',
  '未分类': '#6b7280'
}

export const BLOCK_LINK_REGEX = /\[\[([^\]]+)\]\]/g

/**
 * 主题预设色板（2026-11-30）：低饱和、有区分度，适配最多 20 个主题。
 * 色相环近似均匀（每 18°），饱和度 30–42%、明度 46–62%，比原 Tailwind 高饱和色柔和，
 * 取自用户参考图 bloom 的鼠尾草绿/暖橙陶土气质。三个颜色选择入口共用本常量，避免漂移。
 */
export const THEME_PRESET_COLORS: string[] = [
  '#7a9e8e', // 鼠尾草绿（参考图主色）
  '#6f93a6', // 雾蓝
  '#9a86a8', // 灰紫
  '#c08a76', // 暖陶土（参考图强调色）
  '#b8a06a', // 麦黄
  '#7f9d72', // 苔绿
  '#6f9ba0', // 青瓷
  '#a889a0', // 藕紫
  '#c29282', // 赭粉
  '#9fa86c', // 橄榄
  '#8094b0', // 灰靛
  '#b49a86', // 砂棕
  '#79a394', // 薄荷灰
  '#948fb2', // 鸢尾灰
  '#c0a08c', // 杏色
  '#8fa878', // 草绿
  '#7c9cb0', // 湖蓝
  '#ab8f96', // 豆沙
  '#b3a074', // 芥末
  '#88998f'  // 岩灰绿
]