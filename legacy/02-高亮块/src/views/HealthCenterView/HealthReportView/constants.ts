import { HealthSettings, ResidentSubType, ResidentSubStyle } from './types'
export const DEFAULT_SETTINGS: HealthSettings = {
  autoCheckInterval: '12h',
  showWeatherCard: true,
  autoImageDetection: false,
  maxDistressedDisplay: 5,
  visualStyle: 'anime',
  batchConfirmDialog: true,
  lowCompletenessThreshold: 70,
  ratingReminder: true,
  excellentCompletenessCheck: true,
  showResidentSquare: true,
  showTownMail: true,
}

export const RESIDENT_SUBTYPES: Record<ResidentSubType, ResidentSubStyle> = {
  citizen:  { emoji: 'home', label: '居民',       bar: 'var(--hb-rococo-ribbon)',                           ring: 'var(--hb-rococo-matte-gold)', avatarBg: 'var(--hb-rococo-pearl)',                                  chipBg: 'var(--hb-rococo-info-bg)',   chipFg: 'var(--hb-rococo-info)' },
  defect:   { emoji: 'clipboard-list', label: '完整度缺陷', bar: 'linear-gradient(90deg,#c9a86a,#a85a26)',            ring: '#BE854A',                      avatarBg: 'rgba(201,168,106,0.14)',                                  chipBg: 'var(--hb-rococo-warn-bg)',   chipFg: 'var(--hb-rococo-warn)' },
  lowmood:  { emoji: 'frown', label: '心情低落',   bar: 'linear-gradient(90deg,#8f7a5c,#7c6a57)',            ring: '#8F7A5C',                      avatarBg: 'rgba(143,122,92,0.14)',                                   chipBg: 'var(--hb-rococo-info-bg)',   chipFg: 'var(--hb-rococo-info)' },
  // 2026-11-09：原来用 ⚠️（警告三角），在待助卡头像位上像「报错」；换成拥抱，语义是「需要人搭把手」而不是「出错了」
  critical: { emoji: 'heart', label: '需要关注',   bar: 'linear-gradient(90deg,#a8543f,#b96a31)',            ring: '#A8543F',                      avatarBg: 'rgba(168,84,63,0.14)',                                    chipBg: 'var(--hb-rococo-danger-bg)', chipFg: 'var(--hb-rococo-danger)' },
  quality:  { emoji: 'crown', label: '三星优质·档案完整', bar: 'linear-gradient(90deg,#b8965a,#c9a86c,#a8854a)', ring: 'var(--hb-rococo-matte-gold)', avatarBg: 'radial-gradient(circle at 32% 30%,#fdf3e3,#e8d5b5 60%,#c9a86c)', chipBg: 'var(--hb-rococo-ok-bg)', chipFg: 'var(--hb-rococo-ok)' },
  highmood: { emoji: 'star', label: '心情昂扬',   bar: 'linear-gradient(90deg,#e8c98a,#f5d6c6,#d8b87a)',    ring: 'var(--hb-rococo-matte-gold)', avatarBg: 'radial-gradient(circle at 32% 30%,#fdf3ea,#f5d6c6 60%,#e0b89a)', chipBg: 'rgba(245,214,198,0.45)', chipFg: '#9a6b54' },
}

