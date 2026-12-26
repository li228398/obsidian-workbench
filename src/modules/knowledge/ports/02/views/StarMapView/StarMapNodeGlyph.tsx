// 星图节点渲染（2026-12-26 从 StarMapCanvas.tsx 拆出：只搬代码不改行为）
// 三种节点视觉：文档空心环 / 标签菱形跃迁点（按分级带环）/ 高亮块恒星（光晕 + 白炽核）。
import React from 'react'
import type { StarNode } from '../../services/starMapService'

export type StarMapTagTier = 0 | 1 | 2

export const TAG_TIER_STYLE = [
  { color: '#7dd3fc', stroke: 'rgba(125,211,252,0.85)', ring1: 0, ring2: 0 }, // 小：青蓝，无环
  { color: '#a78bfa', stroke: '#c4b5fd', ring1: 1.0, ring2: 0 },              // 中：紫，单环
  { color: '#fb923c', stroke: '#fdba74', ring1: 1.6, ring2: 0.7 },            // 大：橙金，双环
] as const

// 节点名称渲染：对齐 Obsidian 关系图谱——纯文字置于节点正下方、无背景框。
// 可读性交给 CSS 的 paint-order:stroke 描边（随深浅主题自适应），视觉更轻盈不遮挡星域。
export function NodeLabel({
  y, text, cls, fontSize = 11, opacity = 1,
}: { y: number; text: string; cls: string; fontSize?: number; opacity?: number }) {
  return (
    <text className={cls} x={0} y={y} textAnchor="middle" fontSize={fontSize} opacity={opacity} pointerEvents="none">
      {text}
    </text>
  )
}

export interface StarMapNodeGlyphProps {
  node: StarNode
  radius: number
  tier: StarMapTagTier
  selected: boolean
  hovered: boolean
  frozen: boolean
  showLabel: boolean
  labelText: string
  labelY: number
  labelFontSize: number
}

export function StarMapNodeGlyph({
  node, radius, tier, selected, hovered, frozen, showLabel, labelText, labelY, labelFontSize,
}: StarMapNodeGlyphProps): JSX.Element {
  const isDoc = node.kind === 'doc'
  const isTag = node.kind === 'tag'
  const tagStyle = TAG_TIER_STYLE[tier]
  const hot = selected || hovered
  return isDoc ? (
    <>
      {/* 含高亮块文档：空心环 + 中心点，与实心恒星 / 菱形跃迁点区分 */}
      <circle
        r={radius}
        fill="none"
        stroke={hot ? '#e2e8f0' : node.color}
        strokeWidth={hot ? 1.8 : 1.2}
        opacity={0.9}
      />
      <circle r={2} fill={node.color} opacity={0.9} />
      {showLabel && (
        <NodeLabel
          y={labelY}
          text={labelText}
          cls="hb-starmap-tag-label"
          fontSize={labelFontSize}
          opacity={hot ? 1 : 0.85}
        />
      )}
    </>
  ) : isTag ? (
    <>
      {/* 分级外圈：中=单环；大=双环（内实线 + 外虚线圈）—— 层级一眼可辨 */}
      {tier > 0 && (
        <circle
          r={radius * 2.0}
          fill="none"
          stroke={tagStyle.stroke}
          strokeWidth={tagStyle.ring1}
          opacity={hot ? 0.95 : (tier === 2 ? 0.8 : 0.5)}
        />
      )}
      {tier === 2 && (
        <circle
          r={radius * 3.0}
          fill="none"
          stroke={tagStyle.stroke}
          strokeWidth={tagStyle.ring2}
          strokeDasharray="3 5"
          opacity={hot ? 0.75 : 0.38}
        />
      )}
      {/* 跃迁点：菱形；小=青蓝 / 中=紫 / 大=橙金 */}
      <polygon
        points={`0,-${radius} ${radius},0 0,${radius} -${radius},0`}
        fill={node.isCommon ? '#5b6172' : tagStyle.color}
        stroke={selected ? '#fff' : tagStyle.stroke}
        strokeWidth={tier === 2 ? 2 : (selected ? 1.8 : 1)}
        opacity={hot ? 1 : 0.9}
      />
      {showLabel && (
        <NodeLabel
          y={labelY}
          text={labelText}
          cls="hb-starmap-tag-label"
          fontSize={labelFontSize}
          opacity={hot ? 1 : 0.85}
        />
      )}
    </>
  ) : (
    <>
      {/* 恒星：亮度=重要性（degree 越高越亮越热），带柔和光晕 */}
      <circle
        r={radius * 1.8}
        fill={node.color}
        /* 光晕：随星等(健康分)增强；暗星（无标签）再大幅压低，视觉上"未被标签点亮" */
        opacity={(() => {
          const mag = node.magnitude ?? 1
          const base = (node.noTag ? 0.04 : 0.08) + Math.min(0.18, node.degree * 0.018)
          return base * (node.noTag ? 0.5 : 1) * (0.45 + mag * 0.55)
        })()}
        style={{ filter: 'blur(3px)' }}
      />
      {/* 白炽核：中心亮度随重要性提升（核心星接近炽白） */}
      <circle
        r={radius}
        fill={node.color}
        /* 星等 = 透明度：健康分越高越不透明（用户明确要求调透明度而非亮度）。
           暗星（无标签）在此基础上再打 0.55 折 —— 两个语义独立、可叠加。 */
        fillOpacity={(() => {
          const mag = node.magnitude ?? 1
          return node.noTag ? mag * 0.55 : mag
        })()}
        stroke={selected ? '#fff' : (frozen ? '#fbbf24' : (node.noTag ? 'rgba(180,186,200,0.5)' : 'rgba(255,255,255,0.4)'))}
        strokeWidth={selected ? 2.2 : (node.noTag ? 0.9 : 1.1)}
        strokeDasharray={node.noTag ? '2 2' : undefined}
      />
      {/* 白炽核心：仅【有标签】的恒星才有——暗星无核，一眼区分「已连入标签网」与「孤立」 */}
      {!node.noTag && (
        <circle
          r={Math.max(1.4, radius * 0.45)}
          fill="#fff"
          opacity={0.35 + Math.min(0.5, node.degree * 0.04)}
        />
      )}
      {showLabel && (
        <NodeLabel
          y={labelY}
          text={labelText}
          cls="hb-starmap-label"
          fontSize={labelFontSize}
          opacity={hot ? 1 : 0.85}
        />
      )}
    </>
  )
}