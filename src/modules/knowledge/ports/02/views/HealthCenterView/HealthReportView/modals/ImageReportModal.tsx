import { UiIcon } from '../../../../components/Icons'
import React from 'react';
import { BaseModal } from './BaseModal';
import type { ColorPalette } from '../utils/macaron.ts';
import { countCharacters } from '../../../../utils/helpers.ts'

interface Props { cache: any; colors: ColorPalette; onClose: () => void; onRefresh: () => void; onMergeAll?: () => void; onIgnoreAll?: () => void; }

export const ImageReportModal: React.FC<Props> = ({ cache, colors, onClose, onRefresh, onMergeAll, onIgnoreAll }) => {
  const groups = cache.similarityGroups || [];
  return (
    <BaseModal onClose={onClose} title="影像科报告" icon="image" maxWidth={600}>
      <div style={{background:'var(--hb-paper-border, #ebe5dc)',borderRadius:16,padding:24,width:'100%',maxHeight:'80vh',overflowY:'auto'}}>
        <div style={{marginBottom:16,padding:12,background:colors.info.bg,borderRadius:8,border:`1px solid ${colors.info.border}`}}>
          <div style={{fontSize:13,color:colors.info.text}}>检查日期：{new Date().toLocaleDateString('zh-CN')}（缓存） | 共发现{groups.length}组相似内容，涉及{groups.reduce((acc:number,g:any)=>acc+g.blocks.length,0)}位居民。</div>
          <div style={{fontSize:12,color:colors.textMuted,marginTop:4,display:'flex',alignItems:'center',gap:4}}><UiIcon name="lightbulb" size={12} /> 提示：数据已缓存，点击刷新可重新检测。</div>
        </div>
        {groups.length>0?<div style={{display:'flex',flexDirection:'column',gap:12,maxHeight:400,overflowY:'auto'}}>
          {groups.map((group:any,gI:number)=>(
            <div key={gI} style={{padding:12,background:'var(--hb-paper-bg, #f5efe8)',borderRadius:8}}>
              <div style={{fontSize:14,fontWeight:'bold',color:group.similarity>=90?colors.danger.text:colors.warning.text,marginBottom:8,display:'flex',alignItems:'center',gap:5}}><UiIcon name="search" size={14} /> 相似度{group.similarity}% · {group.similarity>=90?'几乎完全相同':'部分相似'}</div>
              <div style={{display:'flex',flexDirection:'column',gap:8}}>
                {group.blocks.map((block:any,bI:number)=>(
                  <div key={bI} style={{fontSize:13,padding:8,background:colors.cardBackground,borderRadius:6}}>
                    <div style={{display:'flex',alignItems:'center',gap:8}}>{(block as any).userRating===3&&<span style={{display:'inline-flex',color:colors.honeyYellow.text}}><UiIcon name="crown" size={13} /></span>}<span>{block.title||block.content.slice(0,50)+'...'}</span></div>
                    <div style={{fontSize:11,color:colors.textMuted,marginTop:4}}>{block.filePath?.split('/').pop()} · {countCharacters(block.content||'')}字</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div style={{display:'flex',gap:12,justifyContent:'center',marginTop:16}}>
            <button onClick={onMergeAll} style={{padding:'6px 16px',fontSize:12,background:colors.healthy.bg,border:'none',borderRadius:6,color:colors.healthy.text,cursor:'pointer',display:'inline-flex',alignItems:'center',gap:5}}><UiIcon name="check" size={13} /> 一键合并所有可合并项</button>
            <button onClick={onIgnoreAll} style={{padding:'6px 16px',fontSize:12,background:'var(--hb-paper-bg, #f5efe8)',border:'none',borderRadius:6,color:'var(--text-normal)',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:5}}><UiIcon name="clipboard-list" size={13} /> 忽略全部</button>
          </div>
        </div>:<div style={{textAlign:'center',padding:40,color:colors.textMuted}}><div style={{marginBottom:12,display:'inline-flex'}}><UiIcon name="search" size={40} /></div><div style={{fontSize:14}}>暂无相似内容检测结果</div><div style={{fontSize:12,marginTop:8}}>点击下方按钮重新检测</div></div>}
        <div style={{display:'flex',gap:12,justifyContent:'center',marginTop:16}}>
          <button onClick={onRefresh} style={{padding:'6px 16px',fontSize:12,background:colors.honeyYellow.bg,border:'none',borderRadius:6,color:colors.honeyYellow.text,cursor:'pointer',display:'inline-flex',alignItems:'center',gap:5}}><UiIcon name="refresh-cw" size={13} /> 刷新检测</button>
        </div>
      </div>
    </BaseModal>
  );
};