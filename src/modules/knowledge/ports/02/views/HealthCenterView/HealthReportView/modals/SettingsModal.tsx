import { UiIcon } from '../../../../components/Icons';
import React, { useState } from 'react';
import type { HealthSettings } from '../types';
import { CacheValidationModal } from './CacheValidationModal';
import { BaseModal } from './BaseModal';
import { App } from 'obsidian';
import { CacheManager } from '../../../../cache/index.ts';

interface Props {
  healthSettings: HealthSettings;
  colors?: any;
  onSave: (settings: HealthSettings) => void;
  onClose: () => void;
  app: App;
  cacheManager: CacheManager;
}

const rowStyle: React.CSSProperties = {
  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
  minHeight: 36,
};

const toggleStyle = (on: boolean): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 999,
  fontSize: 12, fontWeight: 600, cursor: 'pointer',
  border: '1px solid var(--background-modifier-border)',
  background: on ? 'color-mix(in srgb, var(--hb-rococo-ok) 12%, transparent)' : 'transparent',
  color: on ? 'var(--hb-rococo-ok)' : 'var(--text-muted)',
});

const selectStyle: React.CSSProperties = {
  padding: '5px 8px', background: 'var(--background-modifier-form-field)',
  border: '1px solid var(--background-modifier-border)', borderRadius: 8,
  color: 'var(--text-normal)', cursor: 'pointer', fontSize: 12,
};

export const SettingsModal: React.FC<Props> = ({ healthSettings, colors, onSave, onClose, app, cacheManager }) => {
  const [tempSettings, setTempSettings] = useState<HealthSettings>({ ...healthSettings });
  const [showCacheModal, setShowCacheModal] = useState(false);

  const handleSave = () => { onSave(tempSettings); onClose(); };
  const handleCancel = () => { setTempSettings({ ...healthSettings }); onClose(); };

  const label = (icon: string, text: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <UiIcon name={icon} size={14} />
      <span>{text}</span>
    </span>
  );

  const toggle = (icon: string, text: string, value: boolean, onToggle: () => void) => (
    <div style={rowStyle}>
      {label(icon, text)}
      <button type="button" style={toggleStyle(value)} onClick={onToggle}>{value ? '● 开启' : '○ 关闭'}</button>
    </div>
  );

  return (
    <>
      <BaseModal title="小镇设置" icon="settings" onClose={handleCancel} maxWidth={480}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>

          <div style={rowStyle}>
            {label('refresh-cw', '自动体检频率')}
            <select
              value={tempSettings.autoCheckInterval}
              onChange={e => setTempSettings({ ...tempSettings, autoCheckInterval: e.target.value as any })}
              style={selectStyle}
            >
              <option value="6h">每 6 小时</option>
              <option value="12h">每 12 小时</option>
              <option value="24h">每天</option>
            </select>
          </div>

          {toggle('cloud-sun', '天气卡片开关', tempSettings.showWeatherCard, () => setTempSettings({ ...tempSettings, showWeatherCard: !tempSettings.showWeatherCard }))}
          {toggle('image', '影像科自动检测', tempSettings.autoImageDetection, () => setTempSettings({ ...tempSettings, autoImageDetection: !tempSettings.autoImageDetection }))}

          <div style={rowStyle}>
            {label('heart', '需要帮助居民显示数量')}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="range" min="1" max="10" value={tempSettings.maxDistressedDisplay}
                onChange={e => setTempSettings({ ...tempSettings, maxDistressedDisplay: parseInt(e.target.value) })}
                style={{ width: 84, cursor: 'pointer' }}
              />
              <span style={{ fontSize: 13, fontWeight: 600, minWidth: 20, textAlign: 'center' }}>{tempSettings.maxDistressedDisplay}</span>
            </div>
          </div>

          <div style={rowStyle}>
            {label('palette', '视觉风格')}
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {(['anime', 'minimal'] as const).map(style => (
                <button
                  key={style}
                  type="button"
                  onClick={() => setTempSettings({ ...tempSettings, visualStyle: style })}
                  style={{
                    padding: '5px 10px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
                    border: '1px solid var(--background-modifier-border)',
                    background: tempSettings.visualStyle === style ? 'var(--interactive-accent)' : 'transparent',
                    color: tempSettings.visualStyle === style ? 'var(--text-on-accent)' : 'var(--text-muted)',
                  }}
                >{style === 'anime' ? '动漫风' : '简约风'}</button>
              ))}
            </div>
          </div>

          {toggle('save', '批量操作确认弹窗', tempSettings.batchConfirmDialog, () => setTempSettings({ ...tempSettings, batchConfirmDialog: !tempSettings.batchConfirmDialog }))}

          <div style={rowStyle}>
            {label('clipboard-list', '完整度低阈值')}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="number" value={tempSettings.lowCompletenessThreshold}
                onChange={e => setTempSettings({ ...tempSettings, lowCompletenessThreshold: Math.min(100, Math.max(35, parseInt(e.target.value) || 35)) })}
                min="35" max="100"
                style={{ width: 60, padding: '5px 8px', background: 'var(--background-modifier-form-field)', border: '1px solid var(--background-modifier-border)', borderRadius: 8, color: 'var(--text-normal)' }}
              />
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>%</span>
            </div>
          </div>

          {toggle('star', '评分提醒', tempSettings.ratingReminder, () => setTempSettings({ ...tempSettings, ratingReminder: !tempSettings.ratingReminder }))}
          {toggle('crown', '优质居民完整度强制检查', tempSettings.excellentCompletenessCheck, () => setTempSettings({ ...tempSettings, excellentCompletenessCheck: !tempSettings.excellentCompletenessCheck }))}

          <div style={{
            padding: '8px 12px', background: 'var(--wb-c-paper)', borderRadius: 10,
            border: '1px solid var(--background-modifier-border)', marginTop: 4,
            fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6,
          }}><UiIcon name="smile" size={14} /> 趣味功能开关</div>
          <div style={{ ...rowStyle, paddingLeft: 4 }}>
            <span style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}><UiIcon name="users" size={13} /> 居民广场</span>
            <button type="button" style={toggleStyle(tempSettings.showResidentSquare)} onClick={() => setTempSettings({ ...tempSettings, showResidentSquare: !tempSettings.showResidentSquare })}>{tempSettings.showResidentSquare ? '开启' : '关闭'}</button>
          </div>
          <div style={{ ...rowStyle, paddingLeft: 4 }}>
            <span style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}><UiIcon name="mail" size={13} /> 小镇邮局</span>
            <button type="button" style={toggleStyle(tempSettings.showTownMail)} onClick={() => setTempSettings({ ...tempSettings, showTownMail: !tempSettings.showTownMail })}>{tempSettings.showTownMail ? '开启' : '关闭'}</button>
          </div>

          <div style={{
            padding: '10px 12px', background: 'var(--wb-c-paper)', borderRadius: 10,
            border: '1px solid var(--background-modifier-border)', marginTop: 4,
          }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              <UiIcon name="trash-2" size={13} /> 缓存管理
            </div>
            <button type="button" className="hb-modal-btn" onClick={() => setShowCacheModal(true)} style={{ width: '100%' }}>
              <UiIcon name="search" size={13} /> 校对缓存与修复
            </button>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6, textAlign: 'center', lineHeight: 1.5 }}>
              缓存与实际高亮块不匹配时，可用它校对修复
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 6 }}>
            <button type="button" className="hb-modal-btn" onClick={handleCancel}>取消</button>
            <button type="button" className="hb-modal-btn hb-modal-btn--primary" onClick={handleSave}>
              <UiIcon name="save" size={13} /> 保存设置
            </button>
          </div>
        </div>
      </BaseModal>

      {showCacheModal && (
        <CacheValidationModal
          app={app}
          cacheManager={cacheManager}
          colors={colors}
          onClose={() => setShowCacheModal(false)}
        />
      )}
    </>
  );
};