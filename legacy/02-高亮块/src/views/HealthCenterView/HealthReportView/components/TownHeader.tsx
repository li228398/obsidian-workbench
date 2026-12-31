import React, { useState, useEffect } from 'react';
import { UiIcon } from '../../../../components/Icons';
import { townMetaphors } from '../../../../components/MetaphorDict.ts';
import { MetaphorModal, ConceptTip } from '../../../../components/ConceptTip.tsx';
import { useNow } from '../utils/useNow.ts';
import { getSeasonData } from '../utils/season.ts';

interface RecommendedTask {
  priority: 'urgent' | 'important' | 'suggestion';
  icon: string;
  title: string;
  description: string;
  count: number;
  action: () => void;
}

interface Props {
  signature: string;
  weatherEmoji: string;
  weatherDesc: string;
  textMuted: string;
  greeting: string;
  weatherDescription: string;
  todayHighlight: string;
  summaryItems: Array<{ icon: string; text: string; color?: string }>;
  townMessages: Array<{ icon: string; from: string; content: string }>;
  onViewAllMessages?: () => void;
  seasonEmoji?: string;
  seasonName?: string;
  seasonDescription?: string;
  recommendedTasks?: RecommendedTask[];
  onOpenGovernance?: () => void;
}

const getTimeOfDay = (hour: number): { icon: string; label: string } => {
  if (hour >= 5 && hour < 8) return { icon: 'sun', label: '清晨' };
  if (hour >= 8 && hour < 12) return { icon: 'sun', label: '上午' };
  if (hour >= 12 && hour < 14) return { icon: 'cloud-sun', label: '中午' };
  if (hour >= 14 && hour < 18) return { icon: 'cloud-sun', label: '下午' };
  if (hour >= 18 && hour < 21) return { icon: 'moon', label: '傍晚' };
  return { icon: 'moon', label: '夜晚' };
};

export const TownHeader: React.FC<Props> = ({ 
  signature, 
  weatherEmoji, 
  weatherDesc, 
  textMuted,
  greeting,
  weatherDescription,
  todayHighlight,
  summaryItems,
  townMessages,
  onViewAllMessages,
  seasonEmoji,
  seasonName,
  seasonDescription,
  recommendedTasks,
  onOpenGovernance
}) => {
  const currentTime = useNow();
  const [showMetaphorModal, setShowMetaphorModal] = useState(false);

  const timeOfDay = getTimeOfDay(currentTime.getHours());
  const season = getSeasonData(currentTime);

  const weatherMetaphor = townMetaphors.items.find(item => item.key === 'weather')!;
  const residentMetaphor = townMetaphors.items.find(item => item.key === 'resident')!;

  return (
    <div className="hb-town-hero">
      <div className="hb-town-hero-top">
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 'bold', marginBottom: 4, fontFamily: 'var(--wb-f-serif)', letterSpacing: '1.5px', color: 'var(--hb-rococo-plum-ink)' }}>
            <span className="hb-town-title"><UiIcon name="home" size={22} /> 知识小镇 · 小镇居民</span><ConceptTip item={residentMetaphor} />
          </h1>
          <p style={{ fontSize: 13, color: 'var(--hb-rococo-info)', fontStyle: 'italic' }}>
            "{signature}"
          </p>
          {onOpenGovernance && (
            <button
              type="button"
              className="hb-town-cross-link"
              onClick={onOpenGovernance}
              title="这里看全库健康总览；大纲 / 链接 / 重复等结构质量体检在体检中心"
            >
              <UiIcon name="shield" size={12} /> 去体检中心做结构体检 →
            </button>
          )}
        </div>
        <div className="hb-town-hero-weather">
          <div style={{ fontSize: 18, fontWeight: 'bold', marginBottom: 2, color: 'var(--hb-rococo-plum-ink)' }}><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><UiIcon emoji={weatherEmoji} size={18} />{weatherDesc}</span><ConceptTip item={weatherMetaphor} /></div>
          <div style={{ fontSize: 12, color: 'var(--hb-rococo-info)' }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><UiIcon name={timeOfDay.icon} size={12} />{timeOfDay.label} · <UiIcon emoji={seasonEmoji || season.seasonEmoji} size={12} />{seasonName || season.seasonName}</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--hb-rococo-info)', marginTop: 2 }}>
            {currentTime.toLocaleDateString('zh-CN')}
          </div>
          <div style={{ fontSize: 18, fontWeight: 'bold', marginTop: 4, fontFamily: 'var(--wb-f-serif)', color: 'var(--hb-rococo-matte-gold)' }}>
            {currentTime.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
      </div>

      <div className="hb-rococo-dashboard hb-town-report">
        <div style={{ position: 'absolute', top: '-8px', left: '16px', background: 'var(--hb-rococo-cream)', padding: '0 12px', fontSize: '11px', color: 'var(--hb-rococo-info)', fontWeight: '500', borderRadius: '4px' }}>
          <UiIcon name="clipboard-list" size={12} /> 镇长报告
        </div>
        
        <div style={{ fontSize: 14, marginBottom: 16, color: 'var(--hb-rococo-plum-ink)', fontFamily: 'var(--wb-f-serif)', opacity: .85 }}>
          {greeting}
        </div>

        {/* 2026-12-31 首屏 P1：任务入口上移——「今日推荐」原来压在公告便签后面，首屏看不到；
            现在紧跟问候，先给能做的事，再看亮点与公告。 */}
        {recommendedTasks && recommendedTasks.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--hb-rococo-matte-gold)', marginBottom: 10, fontWeight: 'bold', paddingBottom: '6px', borderBottom: '1px dashed var(--hb-rococo-border)', fontFamily: 'var(--wb-f-serif)', letterSpacing: '1px' }}><UiIcon name="clipboard-list" size={12} /> 今日推荐 · {recommendedTasks.length} 项</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recommendedTasks.map((task, index) => {
                const priorityStyles: Record<string, { bg: string; border: string; text: string; badge: string }> = {
                  urgent:     { bg: 'var(--hb-rococo-danger-bg)', border: 'var(--hb-rococo-danger)', text: 'var(--hb-rococo-plum-ink)', badge: 'flame' },
                  important:  { bg: 'var(--hb-rococo-warn-bg)', border: 'var(--hb-rococo-warn)', text: 'var(--hb-rococo-plum-ink)', badge: 'target' },
                  suggestion: { bg: 'var(--hb-rococo-info-bg)',  border: 'var(--hb-rococo-info)', text: 'var(--hb-rococo-plum-ink)', badge: 'lightbulb' }
                }
                const style = priorityStyles[task.priority] || priorityStyles.suggestion
                return (
                  <button
                    key={index}
                    onClick={task.action}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '12px 14px',
                      background: style.bg,
                      borderRadius: '8px',
                      border: `1px solid ${style.border}`,
                      cursor: 'pointer',
                      textAlign: 'left' as const,
                      width: '100%',
                      transition: 'all 0.2s',
                      boxShadow: '0 2px 4px rgba(139,115,85,0.06)'
                    }}
                    onMouseEnter={(e) => {
                      const t = e.currentTarget as HTMLElement
                      t.style.transform = 'translateX(4px)'
                      t.style.boxShadow = '0 4px 8px rgba(139,115,85,0.12)'
                    }}
                    onMouseLeave={(e) => {
                      const t = e.currentTarget as HTMLElement
                      t.style.transform = 'translateX(0)'
                      t.style.boxShadow = '0 2px 4px rgba(139,115,85,0.06)'
                    }}
                  >
                    <span className="hb-town-task-ico"><UiIcon name={style.badge} size={18} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 14, fontWeight: 'bold', color: style.text }}>{task.title}</span>
                        <span style={{ 
                          fontSize: 10, 
                          padding: '2px 6px', 
                          background: 'rgba(201,168,108,0.12)',
                          borderRadius: '4px',
                          color: 'var(--hb-rococo-matte-gold)',
                          fontWeight: 500
                        }}>{task.count}</span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--hb-rococo-info)', marginTop: 2, fontStyle: 'italic' }}>{task.description}</div>
                    </div>
                    <UiIcon name="chevron-right" size={14} style={{ color: 'var(--hb-rococo-matte-gold)' }} />
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div style={{ 
          background: 'var(--hb-rococo-ok-bg)',
          borderRadius: '8px',
          padding: '16px',
          marginBottom: 16,
          border: '1px solid var(--hb-rococo-border)'
        }}>
          <div style={{ fontSize: 12, color: 'var(--hb-rococo-matte-gold)', marginBottom: 6, fontWeight: 'bold', letterSpacing: '1px' }}><UiIcon name="sparkles" size={12} /> 今日亮点</div>
          <div style={{ fontSize: 15, fontWeight: 'bold', lineHeight: 1.6, color: 'var(--hb-rococo-plum-ink)' }}>{todayHighlight}</div>
        </div>

        {townMessages.length > 0 && (
          <div>
            <div style={{ fontSize: 12, color: 'var(--hb-rococo-matte-gold)', marginBottom: 10, fontWeight: 'bold', paddingBottom: '6px', borderBottom: '1px dashed var(--hb-rococo-border)', fontFamily: 'var(--wb-f-serif)', letterSpacing: '1px' }}><UiIcon name="mail" size={12} /> 小镇公告</div>
            <div style={{ 
              display: 'flex', 
              flexDirection: 'column', 
              gap: 10,
              padding: '12px',
              background: 'var(--hb-rococo-cream)',
              borderRadius: '8px',
              border: '1px solid var(--hb-rococo-border)'
            }}>
              {townMessages.slice(0, 3).map((msg, index) => {
                // 洛可可便签风：温暖柔和色，保留手工旋转错落感
                const pinColors = [
                  { bg: 'var(--hb-rococo-cream)', border: 'var(--hb-rococo-ok-bg)', text: 'var(--hb-rococo-plum-ink)', pin: 'var(--hb-rococo-matte-gold)' },
                  { bg: 'var(--hb-rococo-paper-light)', border: 'var(--hb-rococo-info-bg)', text: 'var(--hb-rococo-plum-ink)', pin: 'var(--hb-rococo-warn)' },
                  { bg: 'var(--hb-rococo-cream)', border: 'var(--hb-rococo-warn-bg)', text: 'var(--hb-rococo-plum-ink)', pin: 'var(--hb-rococo-matte-gold)' },
                  { bg: 'var(--hb-rococo-paper-light)', border: 'var(--hb-rococo-danger-bg)', text: 'var(--hb-rococo-plum-ink)', pin: 'var(--hb-rococo-danger)' },
                  { bg: 'var(--hb-rococo-cream)', border: 'var(--hb-rococo-ok-bg)', text: 'var(--hb-rococo-plum-ink)', pin: 'var(--hb-rococo-matte-gold)' },
                ]
                const color = pinColors[index % pinColors.length]
                const rotation = index % 2 === 0 ? -0.3 : 0.3
                const marginTop = index % 2 === 0 ? 2 : 4
                return (
                  <div key={index} style={{ 
                    display: 'flex', 
                    alignItems: 'flex-start', 
                    gap: 10, 
                    fontSize: 13,
                    padding: '12px 14px',
                    background: color.bg,
                    borderRadius: '2px',
                    border: `1px solid var(--hb-rococo-border)`,
                    boxShadow: '2px 3px 6px rgba(139,115,85,0.10)',
                    transform: `rotate(${rotation}deg)`,
                    marginTop: marginTop,
                    fontFamily: 'var(--wb-f-serif)',
                    position: 'relative'
                  }}>
                    <div style={{ 
                      position: 'absolute', 
                      top: '-6px', 
                      right: '-6px', 
                      width: '12px', 
                      height: '12px', 
                      background: color.pin, 
                      borderRadius: '50%',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.15)',
                      border: '2px solid var(--hb-rococo-cream)'
                    }}>
                      <div style={{ 
                        position: 'absolute', 
                        top: '50%', 
                        left: '50%', 
                        transform: 'translate(-50%, -50%)',
                        width: '4px', 
                        height: '4px', 
                        background: 'var(--hb-rococo-cream)', 
                        borderRadius: '50%'
                      }}></div>
                    </div>
                    <span className="hb-town-msg-ico"><UiIcon emoji={msg.icon} size={15} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ fontWeight: 'bold', fontSize: 12, color: 'var(--hb-rococo-info)', fontFamily: 'var(--wb-f-serif)' }}>{msg.from}</span>
                      <span style={{ marginLeft: 6, lineHeight: 1.5, color: 'var(--hb-rococo-plum-ink)' }}>{msg.content}</span>
                    </div>
                  </div>
                )
              })}
            </div>
            {townMessages.length > 3 && onViewAllMessages && (
              <div style={{ marginTop: 10, textAlign: 'right' }}>
                <button 
                  onClick={onViewAllMessages}
                  className="hb-rococo-btn-ghost"
                >
                  查看全部消息 <UiIcon name="chevron-right" size={12} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {showMetaphorModal && (
        <MetaphorModal 
          items={townMetaphors.items}
          title={townMetaphors.title}
          description={townMetaphors.description}
          onClose={() => setShowMetaphorModal(false)}
        />
      )}
    </div>
  );
};


