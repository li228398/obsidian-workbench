import { UiIcon } from '../../../../components/Icons'
import React from 'react'
import { BaseModal } from './BaseModal'
import type { ColorPalette } from '../utils/macaron.ts'

interface HealthSnapshot { date: string; overallHealth: number; population: number; excellentCount?: number; }
interface ExamReportData {
  overallHealth: number; excellentCount: number; homelessCount: number;
  avgAge: number; avgWordCount: number; completeness: number;
  updateScore: number; ratingAvg: number; ratedCount: number; unratedCount: number;
  healthSnapshots: HealthSnapshot[]; honorWall: { description: string }[];
}
interface Props { cache: ExamReportData; colors?: ColorPalette; getHealthLabel:(s:number)=>{text:string;color:string}; onClose:()=>void; }

const SOFT_GOLD = 'var(--hb-rococo-matte-gold)'

export const ExamReportModal: React.FC<Props> = ({ cache: c, getHealthLabel, onClose }) => {
  const s = c.healthSnapshots
  const last = s.length > 1 ? s[s.length - 2] : null
  const healthColor = getHealthLabel(c.overallHealth).color
  const scoreDelta = last ? c.overallHealth - (last.overallHealth || 0) : 0

  const rows = [
    { label: '年龄健康', value: Math.round(100 - c.avgAge * 0.5), desc: `平均年龄 ${c.avgAge} 天`, status: c.avgAge > 90 ? '偏老化' : '正常', tone: c.avgAge > 90 ? 'var(--text-error)' : 'var(--text-success)' },
    { label: '字数健康', value: Math.round(c.avgWordCount < 200 ? 100 - (200 - c.avgWordCount) * 0.2 : Math.max(50, 100 - (c.avgWordCount - 200) * 0.1)), desc: `平均字数 ${c.avgWordCount} 字`, status: c.avgWordCount > 200 ? '偏长' : c.avgWordCount < 50 ? '偏短' : '正常', tone: c.avgWordCount > 200 || c.avgWordCount < 50 ? 'var(--text-warning)' : 'var(--text-success)' },
    { label: '完整度', value: c.completeness, desc: '', status: c.completeness >= 80 ? '良好' : c.completeness >= 50 ? '一般' : '偏低', tone: c.completeness >= 80 ? 'var(--text-success)' : c.completeness >= 50 ? 'var(--text-warning)' : 'var(--text-error)' },
    { label: '更新健康', value: c.updateScore, desc: '', status: c.updateScore >= 70 ? '活跃' : c.updateScore >= 40 ? '一般' : '较少', tone: c.updateScore >= 70 ? 'var(--text-success)' : c.updateScore >= 40 ? 'var(--text-warning)' : 'var(--text-error)' },
    { label: '用户评分', value: Math.round(Math.min(100, (c.ratingAvg || 0) / 3 * 100)), desc: `${c.ratedCount} 人已评`, status: `${c.unratedCount} 人未评`, tone: 'var(--interactive-accent)' },
  ]

  const exportJson = () => {
    const data = JSON.stringify(c, null, 2)
    const a = document.createElement('a')
    a.setAttribute('href', 'data:application/json;charset=utf-8,' + encodeURIComponent(data))
    a.setAttribute('download', `体检报告_${new Date().toISOString().slice(0, 10)}.json`)
    a.click()
  }

  const cardStyle: React.CSSProperties = {
    background: 'var(--wb-c-paper)', border: '1px solid var(--background-modifier-border)',
    borderRadius: 12, padding: '12px 14px',
  }

  return (
    <BaseModal title="体检报告" icon="clipboard-list" onClose={onClose} maxWidth={600}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>小镇整体状态与档案质量快照</span>
        <button type="button" className="hb-modal-btn" onClick={exportJson} style={{ minHeight: 32, padding: '4px 10px', fontSize: 12 }}>
          <UiIcon name="download" size={13} /> 导出
        </button>
      </div>

      <div style={{ ...cardStyle, marginBottom: 14, position: 'relative', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{
            width: 68, height: 68, borderRadius: '50%', flexShrink: 0,
            background: `color-mix(in srgb, ${healthColor} 16%, var(--wb-c-surface))`,
            border: `2px solid color-mix(in srgb, ${healthColor} 42%, transparent)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 26, fontWeight: 700, color: healthColor,
          }}>{c.overallHealth}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
              <UiIcon name="heart" size={13} /> 综合心情值
            </div>
            <div style={{ fontSize: 18, fontWeight: 700, color: healthColor, display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              {getHealthLabel(c.overallHealth).text}
              {last && (
                <span style={{ fontSize: 12, fontWeight: 500, color: scoreDelta >= 0 ? 'var(--text-success)' : 'var(--text-error)' }}>
                  {scoreDelta >= 0 ? '↑' : '↓'} {Math.abs(scoreDelta)}（较上次）
                </span>
              )}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 120px', padding: '8px 12px', borderRadius: 10, background: 'color-mix(in srgb, var(--hb-rococo-matte-gold) 12%, transparent)', border: '1px solid color-mix(in srgb, var(--hb-rococo-matte-gold) 30%, transparent)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: SOFT_GOLD }}>{c.excellentCount}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 3 }}><UiIcon name="crown" size={11} /> 优质居民</div>
          </div>
          <div style={{ flex: '1 1 120px', padding: '8px 12px', borderRadius: 10, background: 'color-mix(in srgb, var(--text-error) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--text-error) 24%, transparent)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-error)' }}>{c.homelessCount}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 3 }}><UiIcon name="home" size={11} /> 无家可归</div>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <UiIcon name="bar-chart-3" size={15} />
        <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>分项评分</h3>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, marginBottom: 16 }}>
        {rows.map((item, i) => (
          <div key={i} style={{ ...cardStyle, padding: '10px 12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{item.label}</span>
              <span style={{ fontSize: 15, fontWeight: 700, color: item.tone }}>{item.value}{item.label === '用户评分' ? '分' : '分'}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', minHeight: 16 }}>
              {item.desc}{item.desc && item.status ? ' · ' : ''}{item.status}
            </div>
            <div style={{ height: 4, background: 'var(--wb-c-line)', borderRadius: 999, marginTop: 8, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.max(0, Math.min(100, item.value))}%`, background: item.tone, borderRadius: 999 }} />
            </div>
          </div>
        ))}
      </div>

      {last && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <UiIcon name="trending-up" size={15} />
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>与上次体检对比</h3>
          </div>
          <div style={{ ...cardStyle, marginBottom: 16, display: 'flex', gap: 20, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>心情值</span>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{c.overallHealth}</span>
              <span style={{ color: scoreDelta >= 0 ? 'var(--text-success)' : 'var(--text-error)', fontSize: 12 }}>
                {scoreDelta >= 0 ? '↑' : '↓'}{Math.abs(scoreDelta)}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>优质居民</span>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{c.excellentCount}</span>
              <span style={{ color: c.excellentCount >= (last.excellentCount || 0) ? 'var(--text-success)' : 'var(--text-error)', fontSize: 12 }}>
                {c.excellentCount >= (last.excellentCount || 0) ? '↑' : '↓'}
              </span>
            </div>
          </div>
        </>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <UiIcon name="sparkles" size={15} />
        <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>体检趣闻</h3>
      </div>
      {c.honorWall.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {c.honorWall.map((item, i) => (
            <div key={i} style={{
              padding: '10px 12px', borderRadius: 10, background: 'var(--wb-c-paper)',
              border: '1px solid var(--background-modifier-border)',
              borderLeft: '3px solid var(--hb-rococo-matte-gold)',
              fontSize: 13, color: 'var(--text-normal)', lineHeight: 1.55,
            }}>{item.description}</div>
          ))}
        </div>
      ) : (
        <div style={{ ...cardStyle, padding: '22px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div style={{ marginBottom: 8, display: 'inline-flex' }}><UiIcon name="file-text" size={22} /></div>
          <div style={{ fontSize: 13 }}>暂无特别事件</div>
        </div>
      )}
    </BaseModal>
  )
}