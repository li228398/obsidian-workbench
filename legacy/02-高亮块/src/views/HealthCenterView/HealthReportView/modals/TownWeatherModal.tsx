import React from 'react';
import { BaseModal } from './BaseModal';
import { UiIcon } from '../../../../components/Icons';

export type TownWeatherType = 'sunny' | 'cloudy' | 'rainy' | 'snowy';

interface Props {
  weather: TownWeatherType;
  weatherEmoji: string;
  weatherDesc: string;
  weatherTip: string;
  temperature: number;
  temperatureDesc: string;
  windDesc: string;
  windLevel: number;
  forecast: Array<{ day: string; icon: string; temp: string; desc: string }>;
  /** 计算明细输入：用于在弹窗底部展示真实公式与当前数值 */
  calc: { overallHealth: number; avgWordCount: number; completeness: number; weatherName: string };
  onClose: () => void;
}

const TIP_BOX_BG: Record<TownWeatherType, string> = {
  sunny: 'var(--hb-rococo-ok-bg)',
  cloudy: 'var(--hb-rococo-info-bg)',
  rainy: 'var(--hb-rococo-warn-bg)',
  snowy: 'var(--hb-rococo-info-bg)',
};
const TIP_BOX_FG: Record<TownWeatherType, string> = {
  sunny: 'var(--hb-rococo-ok)',
  cloudy: 'var(--hb-rococo-info)',
  rainy: 'var(--hb-rococo-warn)',
  snowy: 'var(--hb-rococo-info)',
};

export const TownWeatherModal: React.FC<Props> = ({
  weather,
  weatherEmoji,
  weatherDesc,
  weatherTip,
  temperature,
  temperatureDesc,
  windDesc,
  windLevel,
  forecast,
  calc,
  onClose,
}) => (
  <BaseModal onClose={onClose} title="小镇天气" icon="cloud-sun" maxWidth={360} className="hb-town-weather-modal">
    <div className="hb-town-weather-sky" data-weather={weather}>
      {weather === 'rainy' && <div className="hb-town-weather-rain" aria-hidden="true" />}
      {weather === 'snowy' && <div className="hb-town-weather-snow" aria-hidden="true" />}
      <div className="hb-town-weather-sky-inner">
        <div className="hb-town-weather-emoji"><UiIcon emoji={weatherEmoji} size={54} /></div>
        <div className="hb-town-weather-name">{weatherDesc}</div>
        <div className="hb-town-weather-temp">{temperature}°C</div>
        <div className="hb-town-weather-meta">{temperatureDesc} · {windDesc}{windLevel > 0 ? `（${windLevel}级）` : ''}</div>
      </div>
    </div>

    <div className="hb-town-weather-section-label">未来三天预报</div>
    <div className="hb-town-weather-forecast">
      {forecast.map((d, i) => (
        <div key={i} className="hb-town-weather-fc-card">
          <div className="hb-town-weather-fc-day">{d.day}</div>
          <div className="hb-town-weather-fc-icon"><UiIcon emoji={d.icon} size={22} /></div>
          <div className="hb-town-weather-fc-temp">{d.temp}</div>
          <div className="hb-town-weather-fc-desc">{d.desc}</div>
        </div>
      ))}
    </div>

    <div
      className="hb-town-weather-tip"
      style={{ background: TIP_BOX_BG[weather], color: TIP_BOX_FG[weather], borderColor: TIP_BOX_FG[weather] }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><UiIcon name="lightbulb" size={13} /> {weatherTip}</span>
    </div>

    {/* 批次 2：默认只讲人话，公式与换算口径收进「⋯ 怎么算的」 */}
    <details style={{ marginTop: '12px' }}>
      <summary style={{ cursor: 'pointer', minHeight: 40, display: 'flex', alignItems: 'center', gap: 5, fontSize: '12px', color: 'var(--text-muted)', padding: '8px 0' }}><UiIcon name="chevron-right" size={13} /> 怎么算的（口径与公式）</summary>
      <div className="hb-town-weather-note">
        <div><strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="sun" size={12} /> 天气</strong>：基于小镇整体心情值（综合健康分），心情越好越晴朗</div>
        <div><strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="thermometer" size={12} /> 温度</strong>：基于小镇平均字数，字数越多温度越高</div>
        <div><strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="wind" size={12} /> 风力</strong>：基于小镇完整度，完整度越低风力越大</div>
        <div><strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="bar-chart-3" size={12} /> 预报</strong>：基于历史健康趋势预测未来天气变化</div>
      </div>

      <div className="hb-town-weather-calc">
        <div className="hb-town-weather-calc-title"><UiIcon name="calculator" size={13} /> 今日天气计算明细</div>
        <div className="hb-town-weather-calc-row">
          <span className="hb-town-weather-calc-k"><UiIcon name="sun" size={12} /> 天气</span>
          <span className="hb-town-weather-calc-v">心情值 <b>{calc.overallHealth}</b> → {calc.weatherName}</span>
        </div>
        <div className="hb-town-weather-calc-row">
          <span className="hb-town-weather-calc-k"><UiIcon name="thermometer" size={12} /> 气温</span>
          <span className="hb-town-weather-calc-v">10 + 平均字数(<b>{calc.avgWordCount}</b>) ÷ 40 ≈ <b>{temperature}°C</b>（{temperatureDesc}）</span>
        </div>
        <div className="hb-town-weather-calc-row">
          <span className="hb-town-weather-calc-k"><UiIcon name="wind" size={12} /> 风力</span>
          <span className="hb-town-weather-calc-v">完整度 <b>{calc.completeness}</b> → {windLevel}级 {windDesc}</span>
        </div>
        <div className="hb-town-weather-calc-row">
          <span className="hb-town-weather-calc-k"><UiIcon name="bar-chart-3" size={12} /> 预报</span>
          <span className="hb-town-weather-calc-v">基于近 12 次健康快照趋势外推</span>
        </div>
      </div>
    </details>
  </BaseModal>
);
