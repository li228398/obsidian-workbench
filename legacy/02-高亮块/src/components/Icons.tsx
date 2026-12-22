import { ReactNode } from 'react'

interface IconProps {
  size?: number
  color?: string
  className?: string
  style?: React.CSSProperties
  filled?: boolean
}

export function SearchIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <circle cx="11" cy="11" r="8"/>
      <line x1="21" y1="21" x2="16.65" y2="16.65"/>
    </svg>
  )
}

export function CopyIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
    </svg>
  )
}

export function FileIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/>
      <polyline points="13 2 13 9 20 9"/>
    </svg>
  )
}

export function TagIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/>
      <line x1="7" y1="7" x2="7.01" y2="7"/>
    </svg>
  )
}

export function StarIcon({ size = 16, color = 'currentColor', className = '', style, filled = false }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill={filled ? color : 'none'} 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
    </svg>
  )
}

export function DownloadIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="7 10 12 15 17 10"/>
      <line x1="12" y1="15" x2="12" y2="3"/>
    </svg>
  )
}

export function CalendarIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
      <line x1="16" y1="2" x2="16" y2="6"/>
      <line x1="8" y1="2" x2="8" y2="6"/>
      <line x1="3" y1="10" x2="21" y2="10"/>
    </svg>
  )
}

export function ClockIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <circle cx="12" cy="12" r="10"/>
      <polyline points="12 6 12 12 16 14"/>
    </svg>
  )
}

export function ChevronRightIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polyline points="9 18 15 12 9 6"/>
    </svg>
  )
}

export function ChevronDownIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polyline points="6 9 12 15 18 9"/>
    </svg>
  )
}

export function ChartBarIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <line x1="12" y1="20" x2="12" y2="10"/>
      <line x1="18" y1="20" x2="18" y2="4"/>
      <line x1="6" y1="20" x2="6" y2="16"/>
    </svg>
  )
}

export function CheckIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  )
}

export function XIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <line x1="18" y1="6" x2="6" y2="18"/>
      <line x1="6" y1="6" x2="18" y2="18"/>
    </svg>
  )
}

export function LayoutGridIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <rect x="3" y="3" width="7" height="7"/>
      <rect x="14" y="3" width="7" height="7"/>
      <rect x="14" y="14" width="7" height="7"/>
      <rect x="3" y="14" width="7" height="7"/>
    </svg>
  )
}

export function ListIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <line x1="8" y1="6" x2="21" y2="6"/>
      <line x1="8" y1="12" x2="21" y2="12"/>
      <line x1="8" y1="18" x2="21" y2="18"/>
      <line x1="3" y1="6" x2="3.01" y2="6"/>
      <line x1="3" y1="12" x2="3.01" y2="12"/>
      <line x1="3" y1="18" x2="3.01" y2="18"/>
    </svg>
  )
}

export function ZapIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
    </svg>
  )
}

export function PlusIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <line x1="12" y1="5" x2="12" y2="19"/>
      <line x1="5" y1="12" x2="19" y2="12"/>
    </svg>
  )
}

export function EditIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
    </svg>
  )
}

export function MoreIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <circle cx="12" cy="12" r="2.5"/>
      <circle cx="5" cy="12" r="2.5"/>
      <circle cx="19" cy="12" r="2.5"/>
    </svg>
  )
}

export function ArrowRightIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <line x1="5" y1="12" x2="19" y2="12"/>
      <polyline points="12 5 19 12 12 19"/>
    </svg>
  )
}

export function RefreshIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polyline points="23 4 23 10 17 10"/>
      <polyline points="1 20 1 14 7 14"/>
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
    </svg>
  )
}

export function BookmarkIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>
    </svg>
  )
}

export function FilterIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <polygon points="22 3 2 3 10 13.5 10 17 14 17 14 13.5 22 3"/>
    </svg>
  )
}

export function SortIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M3 18h6l-6-6 6-6H3"/>
      <path d="M21 6h-6l6 6-6 6h6"/>
    </svg>
  )
}

export function LinkIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
    </svg>
  )
}

export function ExternalLinkIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill="none" 
      stroke={color} 
      strokeWidth="2" 
      strokeLinecap="round" 
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
      <polyline points="15 3 21 3 21 9"/>
      <line x1="10" y1="14" x2="21" y2="3"/>
    </svg>
  )
}

export function QuoteIcon({ size = 16, color = 'currentColor', className = '', style }: IconProps): ReactNode {
  return (
    <svg 
      width={size} 
      height={size} 
      viewBox="0 0 24 24" 
      fill={color}
      className={className}
      style={style}
    >
      <path d="M10 8c0-2.21-1.79-4-4-4S2 5.79 2 8c0 1.1.45 2.1 1.17 2.83L2 22h5l1.5-2.5c.73.37 1.57.6 2.5.6 2.21 0 4-1.79 4-4 0-2.21-1.79-4-4-4s-4 1.79-4 4m10 0c0-2.21-1.79-4-4-4s-4 1.79-4 4c0 1.1.45 2.1 1.17 2.83L12 22h5l1.5-2.5c.73.37 1.57.6 2.5.6 2.21 0 4-1.79 4-4 0-2.21-1.79-4-4-4s-4 1.79-4 4"/>
    </svg>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 通用线性图标渲染（2026-12-01）：把 UI 里的 emoji 统一换成 Lucide 风格线性 SVG。
// 原因：emoji 在 iOS / Android / Windows 上字形不一致（有的还显示成方块），
// 而线性 SVG 是同一份 path，双端像素级一致。用户 2026-12-01 明确要求全换。
// 用法：<UiIcon emoji="📝" size={64} /> 或 <UiIcon name="file-pen" size={16} />
// ─────────────────────────────────────────────────────────────────────────────

/** emoji → 线性图标名（只收 UI 图标位常见 emoji；文案里的 emoji 不走这里） */
export const EMOJI_TO_ICON: Record<string, string> = {
  '📭': 'inbox',        '📝': 'file-pen',     '📄': 'file-text',    '📋': 'clipboard-list',
  '📊': 'bar-chart-3',  '📈': 'trending-up',  '📚': 'book-open',    '📖': 'book-open',
  '📌': 'pin',          '📎': 'paperclip',    '🔖': 'bookmark',     '🔍': 'search',
  '🔎': 'search',       '🔄': 'refresh-cw',   '🔁': 'repeat',       '🔧': 'wrench',
  '🧹': 'sparkles',     '🗑': 'trash-2',      '🗑️': 'trash-2',     '⚠️': 'alert-triangle',
  '⚠': 'alert-triangle','✅': 'check-circle-2','✔': 'check',       '✔️': 'check',
  '❌': 'x-circle',     '✕': 'x',             '✖': 'x',             '✎': 'pencil',
  '✍': 'pen-line',      '✍️': 'pen-line',     '💡': 'lightbulb',    '💬': 'message-circle',
  '⭐': 'star',         '★': 'star',          '☆': 'star',          '🏆': 'trophy',
  '🧊': 'snowflake',    '🌱': 'sprout',       '🍂': 'leaf',         '🌾': 'wheat',
  '🌸': 'flower',       '🌿': 'leaf',         '❄️': 'snowflake',    '❄': 'snowflake',
  '🌳': 'tree-pine',    '🍎': 'apple',        '🍋': 'lemon',        '🔥': 'flame',
  '⏳': 'hourglass',    '⏰': 'alarm-clock',   '🎯': 'target',       '🚀': 'rocket',
  '🌤️': 'cloud-sun',
  '⛅': 'cloud-sun',        '🌅': 'sun',           '🌞': 'sun',          '⛈️': 'cloud-rain',
  '🌧️': 'cloud-rain',   '⛅️': 'cloud-sun',   '💖': 'heart',        '🏡': 'house',        '🛒': 'shopping-cart',
  '🪴': 'potted-plant', '🔮': 'crystal-ball', '🏷️': 'tag',          '🏷': 'tag',
  '🧭': 'compass',      '🛡️': 'shield',      '🔒': 'lock',          '🔓': 'unlock',
  '🧬': 'dna',
  '❤': 'heart',        '💯': 'badge-check',   '🗣': 'message-circle', '🎲': 'dices',
  '⏱': 'timer',        '↩': 'undo-2',         '✏': 'pencil',
  '⛏️': 'pickaxe',      '💎': 'gem',          '🪨': 'file-text',    '🏜️': 'sun',
  '✂️': 'scissors',     '🧠': 'brain',        '🩺': 'stethoscope',  '🎓': 'graduation-cap',
  '🌀': 'orbit',        '🌊': 'waves',        '📅': 'calendar-days', '🕐': 'clock',
  '🎨': 'palette',      '☰': 'menu',          '⋯': 'more-horizontal',
  '⚙️': 'settings',     '⚙': 'settings',
  '🏠': 'home',         '😊': 'smile',        '🙂': 'smile',        '😐': 'meh',
  '😔': 'frown',        '😢': 'frown',        '😭': 'frown',        '😄': 'smile',
  '😕': 'meh',          '🥇': 'trophy',       '🥈': 'trophy',       '🥉': 'trophy',
  '👑': 'crown',        '📍': 'map-pin',      '🪶': 'feather',      '🫥': 'eye-off',
  '📇': 'contact',      '❤️': 'heart',        '✏️': 'pencil',      '👴': 'user',
  '📏': 'ruler',        '🕸️': 'hourglass',    '🗺️': 'map',         '🏛️': 'landmark',
  '👀': 'eye',          '🤝': 'heart',        '👥': 'users',        '👶': 'sprout',
  '🚪': 'door-open',    '🔗': 'link',         '🌟': 'sparkles',     '🫂': 'heart',
  '🟢': 'circle',       '🟡': 'circle',       '🔵': 'circle',       '🔴': 'circle',
  '🌙': 'moon',         '🌈': 'layers',       '🕒': 'clock',        '🏘️': 'buildings',
  '☀️': 'sun',          '🍼': 'baby',           '🎂': 'cake',         '👣': 'footprints',
  '📔': 'notebook',     '💊': 'pill',           '🏅': 'trophy',       '🏗️': 'construction',
  '📜': 'scroll',       '📰': 'file-text',      '🌆': 'buildings',    '🏚️': 'house',
  '✒️': 'pencil',       '🔔': 'bell',           '📥': 'inbox',        '🗂️': 'folder-open',
  '🧺': 'package',      '🛠': 'wrench',       '🔨': 'construction', '⚡': 'zap',
  '👆': 'arrow-up',     '🆕': 'plus',         '🗂': 'folder-open',  '📂': 'folder-open',
  '📁': 'folder',       '🎣': 'waves',        '🐟': 'waves',        '🐠': 'waves',
  '🐚': 'droplets',     '💦': 'droplets',     '✨': 'sparkles',     '🌉': 'landmark',
  '🪞': 'image',        '💥': 'zap',          '👁': 'eye',          '🎉': 'trophy',
  '👉': 'chevron-right','🐑': 'package',      '➕': 'plus',         '⚖': 'filter',
  '🗄': 'archive',      '🌻': 'flower',       '☑': 'check-square',  '❓': 'help-circle',
  '📦': 'package',      '🥀': 'frown',        '📤': 'arrow-up-right','🚫': 'x-circle',
  '🧪': 'flask',        '🧩': 'layers',       '🧵': 'scissors',     '💭': 'message-circle',
  '🧾': 'file-text',    '🚜': 'construction', '💤': 'moon',         '🌒': 'moon',
  '🌑': 'moon',         '🕳': 'circle',       '▶': 'play',          '🗓': 'calendar-days',
  '🩹': 'pill',          '💾': 'save',
  // 2026-12-17 · P7-4 第二批：老模块仍在用的图标位 emoji 全部补映射，避免回退成系统 emoji
  '☕': 'coffee',       '⚖️': 'scale',       '🌋': 'flame',        '🌌': 'orbit',
  '🌐': 'globe',        '🌗': 'moon',        '🌰': 'leaf',         '🌲': 'tree-pine',
  '🍁': 'leaf',         '🍃': 'leaf',        '🍏': 'apple',        '🍳': 'coffee',
  '🎭': 'smile',        '🎵': 'music',       '🏔️': 'mountain',     '🏞️': 'map',
  '🏥': 'stethoscope',  '🐋': 'waves',       '👤': 'user',         '💌': 'mail',
  '💚': 'heart',        '💛': 'heart',       '💧': 'droplets',     '💪': 'zap',
  '💻': 'laptop',       '💼': 'briefcase',   '📐': 'ruler',        '📨': 'mail',
  '📸': 'image',        '🔦': 'flashlight',  '🔬': 'flask',        '🔭': 'globe',
  '🗄️': 'archive',      '🗿': 'landmark',    '🤖': 'brain',        '🪟': 'layers',
  '🫧': 'droplets',     '😟': 'meh',         '😫': 'frown',        '🚨': 'alert-triangle',
  '🛠️': 'wrench',
  // 2026-12-22 · P1-6 图标位 emoji 收口：补齐缺变体选择符(️)的常见写法，避免回退成彩色系统 emoji
  '☀': 'sun', '⛈': 'cloud-rain', '🌧': 'cloud-rain', '🌤': 'cloud-sun',
  '✂': 'scissors', '🏛': 'landmark', '🏘': 'buildings', '🗺': 'map',
  '⭐️': 'star',
  '🕑': 'clock', '🔢': 'calculator',
  '👍': 'thumbs-up', '👎': 'thumbs-down',
  // 2026-12-22 · P1-6 第二批：记忆生态/体检报告里出现但此前未映射的写法
  '🏔': 'mountain', '📉': 'arrow-down', '✓': 'check',
  '😓': 'meh', '😵': 'frown', '🏚': 'home', '🖼': 'image', '🖼️': 'image',
  '🛡': 'shield', '🐌': 'timer', '🕘': 'clock', '📢': 'megaphone', '🚑': 'pill',
  '🎊': 'sparkles', '🏞': 'mountain', '👋': 'smile', '😴': 'meh',
  '🏙': 'buildings', '🎈': 'sparkles', '☁': 'cloud-rain', '🍱': 'package', '🌃': 'moon',
  '👻': 'sparkles', '☐': 'square', 'ℹ️': 'help-circle', 'ℹ': 'help-circle',
  '⏸': 'pause', '⏸️': 'pause', '↩️': 'undo-2', '⏭': 'play', '⏭️': 'play', '🪐': 'orbit', '⚗': 'flask', '⚗️': 'flask',
  '☑️': 'check-square',
  '🌬': 'wind', '🌬️': 'wind', '🌡': 'thermometer', '🌡️': 'thermometer', '📆': 'calendar-days',
};

/** Lucide path data（viewBox 0 0 24 24）。key = 图标名。 */
const LINE_PATHS: Record<string, string> = {
  'inbox': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h5l2 3h4l2-3h5"/>',
  'file-pen': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M10 14l5-5 3 3-5 5-3 1z"/>',
  'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h8"/>',
  'clipboard-list': '<rect x="4" y="4" width="16" height="18" rx="2"/><path d="M9 4V2h6v2"/><path d="M8 10h8M8 14h8M8 18h5"/>',
  'bar-chart-3': '<path d="M3 3v18h18"/><rect x="7" y="10" width="3" height="8"/><rect x="12" y="6" width="3" height="12"/><rect x="17" y="13" width="3" height="5"/>',
  'trending-up': '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  'book-open': '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  'mail': '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  'archive': '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  'home': '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/>',
  'buildings': '<rect x="3" y="8" width="8" height="13" rx="1"/><rect x="13" y="3" width="8" height="18" rx="1"/><path d="M6 12h2M6 16h2M16 7h2M16 11h2M16 15h2"/>',
  'megaphone': '<path d="M3 10v4a1 1 0 0 0 1 1h3l7 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M18 8a5 5 0 0 1 0 8"/>',
  'history': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  'pin': '<path d="M12 17v5"/><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/>',
  'paperclip': '<path d="M21.4 11.6 12.5 20.5a6 6 0 0 1-8.5-8.5l9-9a4 4 0 1 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  'bookmark': '<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/>',
  'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  'refresh-cw': '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
  'repeat': '<path d="m17 2 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  'wrench': '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-3 3-3-3z"/>',
  'sparkles': '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 3v4M17 5h4M5 17v4M3 19h4"/>',
  'trash-2': '<path d="M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6"/><path d="M10 11v6M14 11v6"/>',
  'alert-triangle': '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  'check-circle-2': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  'check': '<path d="m5 12 5 5L20 7"/>',
  'x-circle': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
  'x': '<path d="M18 6 6 18M6 6l12 12"/>',
  'pencil': '<path d="M12 20h9"/><path d="M4 20h4l10-10-4-4L4 16z"/>',
  'pen-line': '<path d="M12 20h9"/><path d="M4 20h4l10-10-4-4L4 16z"/><path d="M15 5l4 4"/>',
  'lightbulb': '<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V18h8v-3.3A7 7 0 0 0 12 2z"/>',
  'message-circle': '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-4-.9L3 21l1.9-4.5A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z"/>',
  'star': '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2-6.2 3.2L7 14.2l-5-4.9 6.9-1z"/>',
  'trophy': '<path d="M6 3h12v5a6 6 0 0 1-12 0z"/><path d="M6 5H3v2a4 4 0 0 0 4 4M18 5h3v2a4 4 0 0 1-4 4M9 20h6M12 14v6"/>',
  'snowflake': '<path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1"/><path d="m9 5 3-3 3 3M9 19l3 3 3-3"/>',
  'sprout': '<path d="M12 22v-8"/><path d="M12 14c0-4 2-8 8-8 0 6-4 8-8 8z"/><path d="M12 17c0-3-2-5-6-5 0 4 2 5 6 5z"/>',
  // 天平：良田「复筛」的语义（盘点值不值得留），此前借的是 emoji ⚖（会被映射成漏斗）
  'scale': '<path d="M12 3v18"/><path d="M5 7h14"/><path d="M5 7 2 14h6z"/><path d="M19 7l-3 7h6z"/><path d="M8 21h8"/>',
  'leaf': '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 8-4 15-11 18z"/><path d="M2 21c2-5 5-8 9-10"/>',
  'wheat': '<path d="M12 22V4"/><path d="M12 8C9 8 7 6 7 3c3 0 5 2 5 5zM12 8c3 0 5-2 5-5-3 0-5 2-5 5zM12 13c-3 0-5-2-5-5 3 0 5 2 5 5zM12 13c3 0 5-2 5-5-3 0-5 2-5 5z"/>',
  'tree-pine': '<path d="m12 2-6 10h4l-5 8h14l-5-8h4z"/><path d="M12 20v2"/>',
  'apple': '<path d="M12 6c-3-3-8-1-8 5 0 5 3 10 6 10 1 0 1.5-.5 2-.5s1 .5 2 .5c3 0 6-5 6-10 0-6-5-8-8-5z"/><path d="M12 6c0-2 1-4 3-4"/>',
  'lemon': '<path d="M17 7c3 3 3 8 0 11s-8 3-11 0c4 0 6-2 8-4s4-4 3-7z"/><path d="M17 7c-1-2-3-3-5-3"/>',
  'flower': '<circle cx="12" cy="12" r="2.6"/><path d="M12 9.4a3 3 0 1 0-3-3 3 3 0 0 0 3 3zM12 14.6a3 3 0 1 0 3 3 3 3 0 0 0-3-3zM9.4 12a3 3 0 1 0-3 3 3 3 0 0 0 3-3zM14.6 12a3 3 0 1 0 3-3 3 3 0 0 0-3 3z"/>',
  'moon': '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  'zap': '<path d="M13 2 3 14h8l-1 8 11-13h-8z"/>',
  'play': '<path d="m6 3 15 9-15 9z"/>',
  'droplets': '<path d="M7 16.3c2.2 0 4-1.8 4-4 0-2.2-4-7.3-4-7.3S3 10.1 3 12.3c0 2.2 1.8 4 4 4z"/><path d="M17 21c2.2 0 4-1.8 4-4 0-2.2-4-7.3-4-7.3s-4 5.1-4 7.3c0 2.2 1.8 4 4 4z"/>',
  'flame': '<path d="M12 22c4 0 7-3 7-7 0-5-7-13-7-13S5 10 5 15c0 4 3 7 7 7z"/><path d="M12 22c2 0 3-1.5 3-3 0-2-3-5-3-5s-3 3-3 5c0 1.5 1 3 3 3z"/>',
  'hourglass': '<path d="M6 2h12M6 22h12M8 2v5l4 5-4 5v5M16 2v5l-4 5 4 5v5"/>',
  'alarm-clock': '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M5 3 2 6M19 3l3 3"/>',
  'target': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  'rocket': '<path d="M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2l11-11c2-2 2-5 0-7s-5-2-7 0z"/><path d="m9 15-3-3M14 10l3 3"/>',
  'cloud-sun': '<circle cx="8" cy="8" r="4"/><path d="M8 2v2M2 8h2M3.5 3.5 5 5M12.5 3.5 11 5"/><path d="M12 18a4 4 0 0 1 4-4 5 5 0 0 1 5 5 3 3 0 0 1-3 3H8a4 4 0 0 1 4-4z"/>',
  'heart': '<path d="M20.8 5.6a5.5 5.5 0 0 0-7.8 0L12 6.6l-1-1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>',
  'house': '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/>',
  'shopping-cart': '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h11L21 7H6"/>',
  'potted-plant': '<path d="M12 14V6M12 10C9 10 7 8 7 5c3 0 5 2 5 5zM12 12c3 0 5-2 5-5-3 0-5 2-5 5z"/><path d="M8 14h8l-1 8H9z"/>',
  'crystal-ball': '<circle cx="12" cy="10" r="7"/><path d="M9 17h6l1 4H8z"/><path d="m10 8 2-2 2 2-2 2z"/>',
  'tag': '<path d="M20 13 13 20a2 2 0 0 1-2.8 0L3 12.8V3h9.8L20 10.2a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  'compass': '<circle cx="12" cy="12" r="10"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',
  'shield': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  'lock': '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  'unlock': '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
  'pickaxe': '<path d="M14 4l6 6M3 21l8-8M8 8l8 8"/><path d="M14 4a5 5 0 0 1 6 6"/>',
  'gem': '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M6 3l4 6 2 12 2-12 4-6"/>',
  'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  'scissors': '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>',
  'brain': '<path d="M12 5a3 3 0 0 0-6 0 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 0zM12 5a3 3 0 0 1 6 0 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 0z"/><path d="M12 5v14"/>',
  'stethoscope': '<path d="M6 3v6a6 6 0 0 0 12 0V3"/><path d="M4 3h4M16 3h4M12 15v2a4 4 0 0 0 8 0v-1"/><circle cx="20" cy="14" r="2"/>',
  'graduation-cap': '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c0 2 3 4 6 4s6-2 6-4v-5M22 9v6"/>',
  'orbit': '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="5" transform="rotate(45 12 12)"/>',
  'waves': '<path d="M2 6c2 0 2 2 5 2s3-2 5-2 2 2 5 2 3-2 5-2M2 12c2 0 2 2 5 2s3-2 5-2 2 2 5 2 3-2 5-2M2 18c2 0 2 2 5 2s3-2 5-2 2 2 5 2 3-2 5-2"/>',
  'calendar-days': '<rect x="3" y="5" width="18" height="17" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 18h2M14 18h2"/>',
  'calendar-range': '<rect x="3" y="5" width="18" height="17" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M7 15h4M13 15h4"/>',
  'clock': '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'list': '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  'menu': '<path d="M3 6h18M3 12h18M3 18h18"/>',
  'more-horizontal': '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  'palette': '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 1 0 0 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.2 0-1.1.9-2 2-2h2.5A4.5 4.5 0 0 0 22 12a10 10 0 0 0-10-10z"/>',
  'package': '<path d="m12 2 9 5v10l-9 5-9-5V7z"/><path d="m3 7 9 5 9-5M12 22V12"/>',
  'folder-open': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1H3z"/><path d="M3 10h18l-2 10H5z"/>',
  'folder': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'shuffle': '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  'arrow-up': '<path d="M12 20V4M5 11l7-7 7 7"/>',
  'arrow-down': '<path d="M12 4v16M5 13l7 7 7-7"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-right': '<path d="m9 6 6 6-6 6"/>',
  'chevron-left': '<path d="m15 6-6 6 6 6"/>',
  'arrow-up-down': '<path d="M7 3v18M3 7l4-4 4 4M17 21V3M13 17l4 4 4-4"/>',
  'plus': '<path d="M12 5v14M5 12h14"/>',
  'check-square': '<path d="M9 11l3 3 8-8"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  'square': '<rect x="3" y="3" width="18" height="18" rx="2"/>',
  'filter': '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  'settings': '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 8.9 4.6 1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/>',
  'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
  'layers': '<path d="m12 2 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
  'smile': '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01M15 9h.01"/>',
  'meh': '<circle cx="12" cy="12" r="9"/><path d="M8 15h8"/><path d="M9 9h.01M15 9h.01"/>',
  'save': '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  'cloud-rain': '<path d="M4 14.9A5 5 0 0 1 6 5a6 6 0 0 1 11.5 2A4.5 4.5 0 0 1 18 16"/><path d="M16 17v3M8 17v3M12 19v3"/>',
  'image': '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  'calculator': '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/>',
  'help-circle': '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 1 1 4.8 2.4c-.9.6-1.9 1.2-1.9 2.6"/><path d="M12 17h.01"/>',
  'badge-check': '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  'timer': '<path d="M10 2h4"/><path d="M12 14v-4"/><circle cx="12" cy="14" r="8"/>',
  'undo-2': '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/>',  'sliders-horizontal': '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/>',
  'factory': '<path d="M2 20a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8l-7 5V8l-7 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M17 18h1"/><path d="M12 18h1"/><path d="M7 18h1"/>',
  'flask': '<path d="M10 2v7.31"/><path d="M14 9.3V1.99"/><path d="M8.5 2h7"/><path d="M14 9.3a6.5 6.5 0 1 1-4 0"/><path d="M5.52 16h12.96"/>',
  'dices': '<rect width="12" height="12" x="2" y="10" rx="2" ry="2"/><path d="m17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6"/><path d="M6 18h.01"/><path d="M10 14h.01"/><path d="M15 6h.01"/><path d="M18 9h.01"/>',  'activity': '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  'frown': '<circle cx="12" cy="12" r="9"/><path d="M8 16s1.5-2 4-2 4 2 4 2"/><path d="M9 9h.01M15 9h.01"/>',
  'crown': '<path d="M3 18h18l-1.5-8-4.5 3L12 5l-3 8-4.5-3z"/><path d="M5 21h14"/>',
  'map-pin': '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  'feather': '<path d="M20.2 12.2a6 6 0 0 0-8.5-8.5L5 10.5V19h8.5z"/><path d="M16 8 5 19"/><path d="M12 12H8"/>',
  'eye-off': '<path d="M2 2l20 20"/><path d="M6.7 6.7C4.6 8.2 3 10 2 12c2 4 6 7 10 7 1.8 0 3.5-.5 5-1.3"/><path d="M9.9 4.2A10.5 10.5 0 0 1 12 4c4 0 8 3 10 8-.5 1-1.2 2-2 2.9"/><path d="M14.1 14.1a3 3 0 0 1-4.2-4.2"/>',
  'contact': '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M6 16c0-1.7 1.3-3 3-3s3 1.3 3 3"/><path d="M15 9h4M15 13h4"/>',
  'user': '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  'ruler': '<path d="m15 3 6 6L9 21l-6-6z"/><path d="m7 11 2 2M10 8l2 2M13 5l2 2"/>',
  'map': '<path d="m9 3-6 2v16l6-2 6 2 6-2V3l-6 2z"/><path d="M9 3v16M15 5v16"/>',
  'landmark': '<path d="M3 21h18M4 10h16M5 10v8M9 10v8M15 10v8M19 10v8"/><path d="m12 3 9 5H3z"/>',
  'eye': '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'users': '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 21a7 7 0 0 0-3-5.7"/>',
  'door-open': '<path d="M13 3v18M13 3l7 2v16l-7-2"/><path d="M4 21h9M4 21V5l9-2"/><path d="M16 12h.01"/>',
  'link': '<path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.5-1.5"/>',
  'circle': '<circle cx="12" cy="12" r="7"/>',
  'baby': '<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/><path d="M10 6h.01M14 6h.01M11 9h2"/>',
  'cake': '<path d="M4 21h16M5 21v-9h14v9"/><path d="M5 12c1.5 1.5 3 1.5 4.5 0S12 10.5 13.5 12s3 1.5 4.5 0"/><path d="M12 8V5M12 3h.01"/>',
  'footprints': '<path d="M8 3c1.7 0 3 1.8 3 4s-1.3 4-3 4-3-1.8-3-4 1.3-4 3-4z"/><path d="M7 15c1.7 0 3 1.3 3 3s-1.3 3-3 3-3-1.3-3-3 1.3-3 3-3z"/><path d="M16 6c1.7 0 3 1.8 3 4s-1.3 4-3 4-3-1.8-3-4 1.3-4 3-4z"/><path d="M17 17c1.7 0 3 1.3 3 3s-1.3 3-3 3-3-1.3-3-3 1.3-3 3-3z"/>',
  'notebook': '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18"/><path d="M12 8h4M12 12h4"/>',
  'pill': '<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M8.5 8.5l7 7"/>',
  'construction': '<path d="M2 21h20"/><path d="M5 21V8h10v13"/><path d="M10 8V4h9v4"/><path d="M15 8v4M10 12h5"/>',
  'scroll': '<path d="M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6"/><path d="M6 3a2 2 0 0 0-2 2v1h4"/><path d="M6 21a2 2 0 0 1-2-2v-1h4"/><path d="M10 8h7M10 12h7M10 16h5"/>',
  'bell': '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  'thermometer': '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 9v7"/>',
  'wind': '<path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 12h14a3 3 0 1 1-3 3"/><path d="M3 16h7a2.5 2.5 0 1 1-2.5 2.5"/>',
  'copy': '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  'arrow-left-right': '<path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/>',
  'corner-up-left': '<path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  'arrow-up-right': '<path d="M7 17 17 7M8 7h9v9"/>',
  'pause': '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  'maximize': '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  'panel-left': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  'minus': '<path d="M5 12h14"/>',
  'dna': '<path d="M5 3c0 5 14 5 14 9s-14 4-14 9"/><path d="M19 3c0 5-14 5-14 9s14 4 14 9"/><path d="M7.5 6.5h9M7.5 17.5h9M6 12h12"/>',
  'coffee': '<path d="M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 9h2a3 3 0 0 1 0 6h-2"/><path d="M7 3v2M11 3v2"/>',
  'music': '<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>',
  'laptop': '<rect x="4" y="5" width="16" height="11" rx="1"/><path d="M2 19h20"/>',
  'briefcase': '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 12h18"/>',
  'mountain': '<path d="m3 20 6-11 4 7 3-4 5 8z"/><path d="m7 14 2 2 2-2"/>',
  'globe': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  'flashlight': '<path d="M8 2h8v5l-3 3v10h-2V10L8 7z"/><path d="M11 14h2"/>',
  'thumbs-up': '<path d="M7 10v12"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 8a2 2 0 0 1-2 1.7H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L10.3 4a1.9 1.9 0 0 1 3.4.4c.4.9.5 1.5.3 1.5z"/>',
  'thumbs-down': '<path d="M17 14V2"/><path d="M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-8a2 2 0 0 1 2-1.7H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.8a2 2 0 0 0-1.8 1.1L13.7 20a1.9 1.9 0 0 1-3.4-.4c-.4-.9-.5-1.5-.3-1.5z"/>',
};

/**
 * 把 UI 里的 emoji 字符串换成线性图标 SVG；非 emoji / 未映射的原样返回文本。
 * 这样老调用点 `icon="📝"` 不必改，渲染出来的却是双端一致的线性图标。
 */
/** 语义色档：默认 currentColor（跟文字）；只有状态/强调位才传 tone 上色（70/20/10）。 */
export type IconTone = 'accent' | 'success' | 'warning' | 'danger' | 'muted' | 'flame' | 'ice' | 'flower' | 'gold';

const ICON_TONE_COLOR: Record<IconTone, string> = {
  accent: 'var(--wb-c-accent, currentColor)',
  success: 'var(--wb-c-success, currentColor)',
  warning: 'var(--wb-c-warn, currentColor)',
  danger: 'var(--wb-c-danger, currentColor)',
  muted: 'var(--wb-c-ink-3, currentColor)',
  // 2026-12-22 P1-6：有语义的线性图标按含义上色（火 / 冰 / 花 / 金），只上小面积，守 70/20/10
  flame: 'var(--wb-c-flame, var(--wb-c-warn, currentColor))',
  ice: 'var(--wb-c-ice, currentColor)',
  flower: 'var(--wb-c-flower, var(--wb-c-accent, currentColor))',
  gold: 'var(--wb-c-amber, currentColor)',
};

/** 图标名 → 未显式传 tone/color 时的默认语义色（花/火/冰/成长/荣誉）；其余一律继承文字色 */
const ICON_DEFAULT_TONE: Record<string, IconTone> = {
  flame: 'flame',
  flower: 'flower',
  heart: 'flower',
  snowflake: 'ice',
  droplets: 'ice',
  droplet: 'ice',
  sprout: 'success',
  leaf: 'success',
  star: 'gold',
  trophy: 'gold',
  crown: 'gold',
  medal: 'gold',
  sun: 'gold',
};

export function UiIcon({ emoji, name, size = 20, color, className = '', style, filled = false, tone }: {
  emoji?: string; name?: string; size?: number; color?: string; className?: string; style?: React.CSSProperties; filled?: boolean; tone?: IconTone;
}): ReactNode {
  const icon = name || (emoji ? (EMOJI_TO_ICON[emoji] ?? (/^[a-z0-9-]+$/.test(emoji) ? emoji : undefined)) : undefined);
  const d = icon ? LINE_PATHS[icon] : undefined;
  // 2026-12-22 P1-6：线性图标默认继承文字色；有必要时用 tone（语义色令牌）或 color 上色
  const resolvedTone = tone ?? (icon ? ICON_DEFAULT_TONE[icon] : undefined);
  const paint = color ?? (resolvedTone ? ICON_TONE_COLOR[resolvedTone] : 'currentColor');
  if (!d) return emoji ? <span className={className} style={{ fontSize: size, color: paint, ...style }}>{emoji}</span> : null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? paint : 'none'} stroke={paint}
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      className={className} style={style} aria-hidden="true">
      <g dangerouslySetInnerHTML={{ __html: d }} />
    </svg>
  );
}

