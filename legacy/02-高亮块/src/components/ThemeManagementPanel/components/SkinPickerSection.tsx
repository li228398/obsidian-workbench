import React from 'react'
import { CARD_SKINS, DEFAULT_SKIN_ID, getScopedSkins, SKIN_FAMILY_ORDER, SKIN_FAMILY_LABELS, type CardSkin, type SkinFamily } from '../../../core/cardSkins'

/** Obsidian 会给原生 button 加 flex/min-height/底色：卡片式选项必须先复位成块级再叠皮肤材质。 */
export const SKIN_TILE_RESET: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  justifyContent: 'flex-start',
  width: '100%',
  minHeight: 0,
  height: 'auto',
  maxHeight: 'none',
  padding: '10px',
  borderRadius: '10px',
  cursor: 'pointer',
  textAlign: 'left',
  overflow: 'hidden',
  transition: 'all 0.2s ease',
  boxSizing: 'border-box',
  lineHeight: 1.3,
}

/**
 * 选项卡外壳：外层永远是中性主题面（不染皮肤底色），皮肤只出现在上方 50px 的迷你预览里。
 * 这样暗色主题下不会出现整块亮色纸面刺眼，名称/描述也始终走主题文字色、对比度稳定。
 */
function OptionCard({ selected, title, desc, onClick, children }: {
  selected: boolean
  title: string
  desc: string
  onClick: () => void
  children: React.ReactNode
}) {
  // 用 div[role=button] 而非 <button>：Obsidian app.css 的 button:not(.mod-cta) 会强压高度/圆角成胶囊
  return (
    <div
      role="button"
      tabIndex={0}
      title={desc}
      aria-pressed={selected}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onClick()
      }}
      style={{
        ...SKIN_TILE_RESET,
        background: selected ? 'var(--background-modifier-hover)' : 'var(--wb-c-paper)',
        border: `2px solid ${selected ? 'var(--color-accent)' : 'var(--wb-c-line)'}`,
        boxShadow: selected ? '0 0 0 2px var(--wb-c-accent-wash)' : 'none',
      }}
    >
      {children}
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '8px' }}>
        <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-normal)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </span>
        {selected && (
          <span aria-hidden style={{ marginLeft: 'auto', flex: 'none', fontSize: '11px', fontWeight: 700, color: 'var(--color-accent)' }}>✓</span>
        )}
      </div>
      <div style={{ fontSize: '11px', lineHeight: '1.45', color: 'var(--text-muted)', marginTop: '2px', minHeight: '32px' }}>
        {desc}
      </div>
    </div>
  )
}

/** 迷你预览：只用皮肤变量渲染 50px 小样；结构型皮肤（手札/档案/摘录）额外画出各自的结构特征。 */
function SkinMiniPreview({ skin }: { skin: CardSkin }) {
  const isQuote = skin.id === 25
  const isJournal = skin.id === 21
  const isDossier = skin.id === 22
  const isGlass = skin.id === 23
  const isLamp = skin.id === 24
  const isMinimal = skin.id === 26
  const line = (w: string, o: number, h = '4px') => (
    <span style={{ display: 'block', height: h, width: w, borderRadius: '2px', background: skin.text, opacity: o }} />
  )
  return (
    <div
      aria-hidden
      style={{
        position: 'relative',
        height: '50px',
        flex: 'none',
        borderRadius: isMinimal ? 0 : skin.radius,
        border: isMinimal ? '0' : skin.border,
        borderBottom: isMinimal ? `thin solid ${skin.divider}` : undefined,
        background: skin.bg,
        boxShadow: isMinimal ? 'none' : '0 2px 4px rgba(0,0,0,0.18)',
        overflow: 'hidden',
        boxSizing: 'border-box',
        padding: isDossier ? '6px 8px 6px 14px' : (isMinimal ? '4px 2px' : '6px 10px'),
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: '4px',
        backdropFilter: skin.blur > 0 ? 'blur(4px)' : undefined,
      }}
    >
      {isDossier && (
        <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '4px', background: 'var(--color-accent)', opacity: 0.55 }} />
      )}
      {isGlass && (
        <span style={{ position: 'absolute', left: '52%', top: '-30%', width: '32%', height: '160%', background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.55), transparent)', transform: 'rotate(24deg)' }} />
      )}
      {isLamp && (
        <span style={{ position: 'absolute', right: '10px', top: '8px', width: '6px', height: '6px', borderRadius: '50%', background: 'rgba(240,210,160,1)', boxShadow: '0 0 8px 2px rgba(240,210,160,0.5)' }} />
      )}
      {isMinimal ? (
        <>
          <span style={{ display: 'block', height: '4px', width: '48%', borderRadius: '2px', background: 'var(--wb-c-ink)', opacity: 0.75 }} />
          {line('88%', 0.32)}
          {line('66%', 0.22)}
          <span style={{ display: 'flex', gap: '4px', marginTop: '2px' }}>
            <span style={{ display: 'block', height: '8px', width: '24px', borderRadius: '4px', border: `thin solid ${skin.divider}` }} />
            <span style={{ display: 'block', height: '8px', width: '18px', borderRadius: '4px', border: `thin solid ${skin.divider}` }} />
          </span>
        </>
      ) : isQuote ? (
        <>
          <span style={{ position: 'absolute', left: '6px', top: '-2px', fontSize: '24px', lineHeight: '1', fontFamily: 'Georgia, serif', color: skin.text, opacity: 0.35 }}>“</span>
          {line('76%', 0.55)}
          {line('62%', 0.35)}
          <span style={{ display: 'block', height: '2px', width: '30%', background: skin.muted, opacity: 0.5, marginTop: '2px' }} />
        </>
      ) : isJournal ? (
        <>
          <span style={{ display: 'block', height: '6px', width: '54%', borderRadius: '2px', background: skin.text, opacity: 0.8, marginBottom: '2px' }} />
          <span style={{ display: 'block', height: '2px', width: '100%', background: skin.divider }} />
          {line('86%', 0.32)}
          {line('64%', 0.22)}
        </>
      ) : (
        <>
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: skin.chip, boxShadow: `0 0 0 2px ${skin.divider}` }} />
            <span style={{ display: 'block', height: '4px', width: '42%', borderRadius: '2px', background: skin.text, opacity: 0.8 }} />
          </span>
          {line('86%', 0.38)}
          {line('58%', 0.24)}
        </>
      )}
    </div>
  )
}

/** 中性占位预览：跟随全局（虚线空框）/ 原生（主题色细条 + 中性骨架）。 */
function PlainPreview({ kind }: { kind: 'follow' | 'native' }) {
  return (
    <div
      aria-hidden
      style={{
        height: '50px',
        flex: 'none',
        borderRadius: '8px',
        border: kind === 'follow' ? '2px dashed var(--wb-c-line)' : '2px solid var(--wb-c-line)',
        background: kind === 'follow' ? 'transparent' : 'var(--background-primary)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '4px',
        boxSizing: 'border-box',
      }}
    >
      {kind === 'follow' ? (
        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>随全局</span>
      ) : (
        <>
          <span style={{ display: 'block', height: '4px', width: '22%', borderRadius: '2px', background: 'var(--color-accent)', opacity: 0.7 }} />
          <span style={{ display: 'block', height: '4px', width: '62%', borderRadius: '2px', background: 'var(--wb-c-line)' }} />
          <span style={{ display: 'block', height: '4px', width: '44%', borderRadius: '2px', background: 'var(--wb-c-line)', opacity: 0.6 }} />
        </>
      )}
    </div>
  )
}

/** 皮肤选项小卡：上方迷你预览展示皮肤材质，下方中性面展示名称/描述。 */
export function SkinOptionTile({ skin, selected, onClick }: {
  skin: CardSkin
  selected: boolean
  onClick: () => void
}) {
  return (
    <OptionCard selected={selected} title={skin.name} desc={skin.desc} onClick={onClick}>
      <SkinMiniPreview skin={skin} />
    </OptionCard>
  )
}

/** 非皮肤选项（跟随全局 / 默认原生）：与皮肤小卡同骨架同高度。 */
export function NeutralOptionTile({ kind, title, desc, selected, onClick }: {
  kind: 'follow' | 'native'
  title: string
  desc: string
  selected: boolean
  onClick: () => void
}) {
  return (
    <OptionCard selected={selected} title={title} desc={desc} onClick={onClick}>
      <PlainPreview kind={kind} />
    </OptionCard>
  )
}

/** 单个 skin 选择区（文档内 / 视图内 / 全局默认复用），含分类筛选 + 跟随全局选项。 */
export function SkinPickerSection({ label, hint, value, setValue, isMobile, category, setCategory, showFollowGlobal = true, scope }: {
  /** 作用域：doc 展示 原生+摘录；view 展示 6 个设计风格（不含原生皮，另提供恢复原生入口）。 */
  scope?: 'view' | 'doc'
  label: string
  hint: string
  value: number | null | undefined
  setValue: (v: number | null) => void
  isMobile: boolean
  category: SkinFamily | null
  setCategory: (c: SkinFamily | null) => void
  /** 是否显示「跟随全局」项。全局默认区本身没有更上层，传 false 隐藏该项。 */
  showFollowGlobal?: boolean
}) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
        <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-normal)' }}>
          {label}
        </div>
        {scope === 'view' && value !== DEFAULT_SKIN_ID && (
          <button onClick={() => setValue(DEFAULT_SKIN_ID)} style={{
            padding: '2px 6px', borderRadius: '4px', border: 'none', background: 'transparent',
            color: 'var(--text-muted)', fontSize: '11px', cursor: 'pointer'
          }}
            title="恢复系统原生卡片外观">恢复原生</button>
        )}
      </div>
      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '10px' }}>
        {hint}
      </div>
      {!scope && (
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <button onClick={() => setCategory(null)} style={{
          padding: '4px 10px', borderRadius: '4px',
          backgroundColor: category === null ? 'var(--color-accent)' : 'var(--wb-c-paper)',
          color: category === null ? 'white' : 'var(--text-muted)', border: 'none', cursor: 'pointer', fontSize: '12px'
        }}>全部</button>
        {SKIN_FAMILY_ORDER.map(family => (
          <button key={family} onClick={() => setCategory(family)} style={{
            padding: '4px 10px', borderRadius: '4px',
            backgroundColor: category === family ? 'var(--color-accent)' : 'var(--wb-c-paper)',
            color: category === family ? 'white' : 'var(--text-muted)', border: 'none', cursor: 'pointer', fontSize: '12px'
          }}>{SKIN_FAMILY_LABELS[family].split(' · ')[0]}</button>
        ))}
      </div>
      )}
      <div style={{
        display: 'grid',
        gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(3, 1fr)',
        gap: '8px'
      }}>
        {/* 跟随全局：未指定，全局改成什么它跟着变（全局默认区不显示此项） */}
        {showFollowGlobal && (
          <NeutralOptionTile
            kind="follow"
            title="跟随全局"
            desc="未指定，随全局设置变化"
            selected={value == null}
            onClick={() => setValue(null)}
          />
        )}
        {/* 默认（原生样式）：显式强制原生，不受全局设置影响。视图内按用户口径不列原生皮（改用标题行「恢复原生」）。 */}
        {scope !== 'view' && (
          <NeutralOptionTile
            kind="native"
            title="默认（原生）"
            desc="强制原生外观，不受全局影响"
            selected={value === DEFAULT_SKIN_ID}
            onClick={() => setValue(DEFAULT_SKIN_ID)}
          />
        )}
        {(scope ? getScopedSkins(scope) : CARD_SKINS).filter(s => category === null || s.family === category).map(skin => (
          <SkinOptionTile
            key={skin.id}
            skin={skin}
            selected={value === skin.id}
            onClick={() => setValue(skin.id)}
          />
        ))}
      </div>
    </div>
  )
}