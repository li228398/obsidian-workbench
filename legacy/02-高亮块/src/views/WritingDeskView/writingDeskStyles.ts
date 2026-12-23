// 豆包工作 · 写作台样式注入（作用域 .writing-desk-view-container，不污染全局）
export function injectWritingDeskStyles() {
  const id = 'writing-desk-styles'
  document.getElementById(id)?.remove()
  const st = document.createElement('style')
  st.id = id
  st.textContent = `.writing-desk-view-container{height:100%;overflow:hidden;padding:10px;font-size:12px}
.writing-desk-view-container .wd-list-view,.writing-desk-view-container .wd-detail-view{position:relative;z-index:1;height:100%;display:flex;flex-direction:column;gap:10px;overflow-y:auto;background:var(--background-primary)}
.writing-desk-view-container .wd-cards{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.writing-desk-view-container .wd-cards-wrap{margin-bottom:0}
.writing-desk-view-container .wd-cards-head{display:flex;justify-content:space-between;align-items:center;cursor:pointer;font-size:12px;color:var(--text-muted);padding:2px 4px;user-select:none}
.writing-desk-view-container .wd-cards-toggle{font-size:11px;color:var(--text-faint)}
/* 概览摘要条：默认收成一行，点击展开为完整卡片——把首屏留给文档列表 */
.writing-desk-view-container .wd-summary{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;padding:7px 10px;border:1px solid var(--background-modifier-border);border-radius:9px;background:var(--background-secondary);cursor:pointer;font-size:11px;color:var(--text-muted);line-height:1.4}
.writing-desk-view-container .wd-summary:hover{border-color:var(--interactive-accent)}
.writing-desk-view-container .wd-summary-item{white-space:nowrap}
.writing-desk-view-container .wd-summary-item b{color:var(--interactive-accent);font-weight:700;margin-right:2px}
.writing-desk-view-container .wd-summary .wd-cards-toggle{margin-left:auto}
.writing-desk-view-container .wd-card{background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:10px;padding:8px 10px;text-align:left}
.writing-desk-view-container .wd-card:hover{border-color:var(--interactive-accent)}
.writing-desk-view-container .wd-card-num{font-size:17px;font-weight:700;color:var(--interactive-accent);line-height:1.2;font-variant-numeric:tabular-nums}
.writing-desk-view-container .wd-card-label{font-size:10px;color:var(--text-muted);margin-top:1px}
.writing-desk-view-container .wd-cards3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.writing-desk-view-container .wd-progress-box{position:relative;z-index:2;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:10px;padding:8px;margin-bottom:6px}
.writing-desk-view-container .wd-progress-sub{font-size:10px;color:var(--text-muted);margin-top:6px;text-align:center}
.writing-desk-view-container .wd-goal-edit{display:flex;gap:6px;margin-top:8px}
.writing-desk-view-container .wd-goal-input{flex:1;min-width:0;padding:5px 8px;border-radius:8px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);color:var(--text-normal);font-size:12px}
.writing-desk-view-container .wd-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:6px}
.writing-desk-view-container .wd-stats-head{margin-bottom:0}
.writing-desk-view-container .wd-cards-toggle{color:var(--text-muted);font-weight:500}
.writing-desk-view-container .wd-head-title{font-weight:600;color:var(--text-normal)}
.writing-desk-view-container .wd-head-hint{font-size:10px;color:var(--text-faint)}
.writing-desk-view-container .wd-count{display:inline-block;min-width:18px;padding:0 5px;border-radius:9px;background:var(--background-modifier-hover);color:var(--text-normal);font-size:11px;text-align:center;font-weight:600}
.writing-desk-view-container .wd-head-actions{display:flex;align-items:center;gap:4px}
.writing-desk-view-container .wd-mini-btn{border:1px solid var(--background-modifier-border);background:var(--background-secondary);color:var(--text-normal);border-radius:6px;padding:3px 9px;cursor:pointer;font-size:11px}
.writing-desk-view-container .wd-mini-btn:hover{background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-newgroup-btn{background:var(--interactive-accent);color:var(--text-on-accent);border-color:transparent;font-weight:600}
.writing-desk-view-container .wd-newgroup-btn:hover{filter:brightness(1.1)}
.writing-desk-view-container .wd-docs{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
/* 合并工具条：筛选 + 排序 + 分组 + 计数 一行（窄屏自动换行） */
.writing-desk-view-container .wd-toolbar{display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap}
.writing-desk-view-container .wd-toolbar .wd-filter-input{flex:1 1 120px;min-width:0;margin-top:0}
.writing-desk-view-container .wd-sort-btn{flex:0 0 auto;white-space:nowrap}
.writing-desk-view-container .wd-group-count{margin-left:auto;font-size:10px;color:var(--text-faint);white-space:nowrap}
/* 文档列表：容器本身不再自带边框/背景，层级交给「组卡」承担 */
.writing-desk-view-container .wd-doc-list{display:flex;flex-direction:column;gap:8px;flex:1;overflow-y:auto;min-height:0}
.writing-desk-view-container .wd-group{margin-bottom:0;border-radius:10px;overflow:hidden;border:1px solid var(--background-modifier-border);background:var(--background-secondary);padding:6px;display:flex;flex-direction:column;gap:6px}
.writing-desk-view-container .wd-group-head{display:flex;align-items:center;gap:8px;padding:7px 8px;background:transparent;cursor:pointer;user-select:none;position:sticky;top:0;z-index:1;border-radius:7px;transition:background .12s}
.writing-desk-view-container .wd-group-head:hover{background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-group-caret{font-size:11px;color:var(--text-muted);width:14px;text-align:center;transition:transform .15s}
.writing-desk-view-container .wd-group-name{font-weight:700;color:var(--text-normal);font-size:13px;display:flex;align-items:center;gap:5px}
.writing-desk-view-container .wd-group-meta{margin-left:auto;font-size:10px;color:var(--text-muted);background:var(--background-primary);padding:2px 8px;border-radius:999px;white-space:nowrap}
.writing-desk-view-container .wd-group-empty{padding:8px 10px;font-size:11px;color:var(--text-faint);font-style:italic}
/* 文档行 = 组内独立小卡（此前是 border-bottom 列表，三层边框叠在一起） */
.writing-desk-view-container .wd-doc-row{display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:8px;background:var(--background-primary);border:1px solid var(--background-modifier-border);cursor:pointer;transition:background .12s,border-color .12s}
.writing-desk-view-container .wd-doc-row:hover{background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-doc-row--active{background:var(--background-modifier-hover);box-shadow:inset 3px 0 0 var(--interactive-accent)}
.writing-desk-view-container .wd-doc-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.writing-desk-view-container .wd-doc-name{font-weight:600;color:var(--text-normal);white-space:normal;word-break:break-word;line-height:1.35;font-size:13px}
.writing-desk-view-container .wd-doc-data{display:flex;gap:10px;align-items:center;font-size:10px;color:var(--text-muted)}
.writing-desk-view-container .wd-doc-data span{display:inline-flex;align-items:center;gap:2px;background:transparent;border:none;padding:0}
.writing-desk-view-container .wd-doc-data i{font-style:normal;color:var(--text-faint);font-size:10px}
.writing-desk-view-container .wd-doc-go{font-size:18px;color:var(--text-faint);line-height:1;flex:0 0 auto;transition:color .12s,transform .12s}
.writing-desk-view-container .wd-doc-row:hover .wd-doc-go{color:var(--interactive-accent);transform:translateX(2px)}
.writing-desk-view-container .wd-empty{padding:16px 8px;text-align:center;color:var(--text-muted);line-height:1.7}
.writing-desk-view-container .wd-empty code{background:var(--background-secondary);padding:1px 5px;border-radius:5px;color:var(--text-muted);font-size:11px}
.writing-desk-view-container .wd-goal{background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:10px;padding:8px;margin-bottom:8px}
.writing-desk-view-container .wd-goal-top{display:flex;justify-content:space-between;color:var(--text-normal);margin-bottom:5px}
.writing-desk-view-container .wd-goal-pct{color:var(--interactive-accent);font-weight:700}
.writing-desk-view-container .wd-progress{height:8px;border-radius:5px;background:var(--background-modifier-border);overflow:hidden}
.writing-desk-view-container .wd-progress-fill{height:100%;background:var(--interactive-accent);border-radius:5px;transition:width .3s}
.writing-desk-view-container .wd-goal-edit{display:flex;gap:6px;margin-top:7px}
.writing-desk-view-container .wd-goal-edit input{flex:1;min-width:0;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:6px;padding:3px 7px;color:var(--text-normal);font-size:11px}
.writing-desk-view-container .wd-metrics{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}
.writing-desk-view-container .wd-metric{background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:10px;padding:7px 4px;text-align:center}
.writing-desk-view-container .wd-metric-num{font-size:16px;font-weight:700;color:var(--interactive-accent);font-variant-numeric:tabular-nums}
.writing-desk-view-container .wd-metric-label{font-size:10px;color:var(--text-muted);margin-top:2px}
.writing-desk-view-container .wd-detail-bar{display:flex;align-items:center;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--background-modifier-border);position:sticky;top:0;background:var(--background-primary);z-index:2}
.writing-desk-view-container .wd-back{border:none;background:var(--background-secondary);color:var(--text-normal);border-radius:7px;padding:5px 11px;cursor:pointer;font-size:12px;font-weight:600;transition:background .12s,color .12s}
.writing-desk-view-container .wd-back:hover{background:var(--interactive-accent);color:var(--text-on-accent)}
.writing-desk-view-container .wd-nav-arrow:hover:not(:disabled){background:var(--interactive-accent);color:var(--text-on-accent)}
.writing-desk-view-container .wd-nav-arrow:disabled{opacity:.3;cursor:default}
.writing-desk-view-container .wd-detail-title{flex:1;min-width:0;font-weight:600;color:var(--text-normal);white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.4;overflow-wrap:anywhere}
.writing-desk-view-container .wd-detail-body{display:flex;flex-direction:column;gap:12px;padding-top:4px;flex:1;min-height:0;overflow-y:auto}
.writing-desk-view-container .wd-doc-summary{display:flex;gap:18px;font-size:13px;color:var(--text-muted);flex-wrap:wrap}
.writing-desk-view-container .wd-doc-summary b{color:var(--text-normal);font-weight:700;margin-left:3px}
.writing-desk-view-container .wd-ref-list{display:flex;flex-direction:column;gap:10px}
.writing-desk-view-container .wd-ref-item{padding:10px 12px;border-radius:9px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);cursor:pointer;transition:border-color .12s,transform .08s;display:flex;flex-direction:column;gap:5px}
.writing-desk-view-container .wd-ref-item:hover{border-color:var(--interactive-accent)}
.writing-desk-view-container .wd-ref-item:active{transform:scale(.99)}
.writing-desk-view-container .wd-ref-title{font-size:13px;font-weight:600;color:var(--text-normal);margin-bottom:0;white-space:normal;word-break:break-word;line-height:1.4}
.writing-desk-view-container .wd-ref-content{font-size:11px;color:var(--text-muted);white-space:normal;word-break:break-word;line-height:1.55}
.writing-desk-view-container .wd-ref-source{font-size:10px;color:var(--text-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.4;margin-top:2px}
.writing-desk-view-container .wd-chips{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:0}
.writing-desk-view-container .wd-chip{border:1px solid var(--background-modifier-border);background:var(--background-secondary);color:var(--text-muted);border-radius:11px;padding:3px 9px;cursor:pointer;font-size:11px;transition:border-color .12s,color .12s}
.writing-desk-view-container .wd-chip:hover{border-color:var(--interactive-accent);color:var(--text-normal)}
/* 选中态：先给不支持 color-mix 的降级值，再覆盖为跟随主题的 accent 淡底 */
.writing-desk-view-container .wd-chip--on{background:var(--background-modifier-hover);border-color:var(--interactive-accent);color:var(--text-normal);font-weight:600}
.writing-desk-view-container .wd-chip--on{background:color-mix(in srgb,var(--interactive-accent) 16%,transparent)}
.writing-desk-view-container .wd-pantry-list{flex:1;min-height:0;overflow-y:auto}
.writing-desk-view-container .wd-pantry-page{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0}
/* Tab = segmented control：一个凹槽内的两段，不再是两个独立大按钮 */
.writing-desk-view-container .wd-tabbar{position:sticky;top:0;z-index:3;display:flex;gap:2px;margin-bottom:8px;padding:2px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:9px}
.writing-desk-view-container .wd-tab{flex:1 1 0;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:none;background:transparent;color:var(--text-muted);border-radius:7px;padding:5px 11px;font-size:12px;cursor:pointer;font-weight:600;white-space:nowrap;transition:background .12s,color .12s}
.writing-desk-view-container .wd-tab:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
.writing-desk-view-container .wd-tab--on{background:var(--interactive-accent);color:var(--text-on-accent)}
.writing-desk-view-container .wd-tab-count{display:inline-block;min-width:16px;padding:0 5px;border-radius:9px;background:var(--background-modifier-hover);color:inherit;font-size:10px;text-align:center}
.writing-desk-view-container .wd-ref-top{display:flex;flex-direction:column;align-items:stretch;gap:5px}
.writing-desk-view-container .wd-ref-top .wd-ref-title{margin-bottom:0}
.writing-desk-view-container .wd-ref-actions{display:flex;flex-wrap:wrap;gap:4px}
.writing-desk-view-container .wd-ref-top .wd-mini-btn{flex:0 0 auto;padding:2px 7px}
/* 徽标：语义色改用 Obsidian 调色板变量，背景统一用 hover 底（不硬编码十六进制） */
.writing-desk-view-container .wd-dir-badge{display:inline-block;font-size:10px;color:var(--color-cyan);background:var(--background-modifier-hover);border-radius:6px;padding:1px 6px;margin:3px 0}
.writing-desk-view-container .wd-chip-sep{width:1px;height:16px;background:var(--background-modifier-border);margin:0 3px;display:inline-block}
.writing-desk-view-container .wd-doc-badge{background:var(--background-modifier-hover);color:var(--color-green)}
.writing-desk-view-container .wd-draft-panel{background:var(--background-secondary);border:1px solid var(--background-modifier-border);border-radius:10px;padding:8px;margin-bottom:6px}
.writing-desk-view-container .wd-draft-title{font-size:12px;font-weight:700;color:var(--text-normal);margin-bottom:6px}
.writing-desk-view-container .wd-draft-list{display:flex;flex-direction:column;gap:4px;max-height:160px;overflow-y:auto;margin-bottom:6px}
.writing-desk-view-container .wd-draft-empty{font-size:11px;color:var(--text-muted);padding:4px 2px}
.writing-desk-view-container .wd-draft-item{font-size:11px;color:var(--text-normal);line-height:1.5;padding:4px 6px;background:var(--background-secondary);border-radius:6px;border-left:2px solid var(--interactive-accent)}
.writing-desk-view-container .wd-draft-input{width:100%;min-height:46px;resize:vertical;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:8px;padding:6px 8px;color:var(--text-normal);font-size:12px;margin-bottom:6px}
.writing-desk-view-container .wd-draft-panel .hb-btn-action{width:100%;border:none;background:var(--color-accent);color:var(--text-on-accent);border-radius:8px;padding:7px;font-size:12px;font-weight:600;cursor:pointer}
@media (max-width: 640px){
.writing-desk-view-container{padding:6px}
.writing-desk-view-container .wd-list-view,.writing-desk-view-container .wd-detail-view{gap:8px;overflow:hidden;padding-bottom:env(safe-area-inset-bottom)}
.writing-desk-view-container .wd-toolbar{gap:6px;margin-bottom:6px}
.writing-desk-view-container .wd-filter-input{padding:5px 7px;font-size:12px}
.writing-desk-view-container .wd-refresh-text{display:none}
.writing-desk-view-container .wd-newgroup-btn{padding:2px 7px;font-size:10px}
.writing-desk-view-container .wd-group-count{font-size:9px}
.writing-desk-view-container .wd-doc-data{gap:6px;font-size:10px}
.writing-desk-view-container .wd-doc-data i{font-size:9px;padding:0 1px}
.writing-desk-view-container .wd-tabbar{padding:4px;gap:4px}
.writing-desk-view-container .wd-tab{flex:1 1 0;font-size:12px;padding:5px 10px}
.writing-desk-view-container .wd-cards{grid-template-columns:repeat(2,1fr);gap:4px}
.writing-desk-view-container .wd-card{padding:6px 8px}
.writing-desk-view-container .wd-card-num{font-size:14px}
.writing-desk-view-container .wd-card-label{font-size:9px}
.writing-desk-view-container .wd-cards3{grid-template-columns:repeat(3,1fr);gap:4px}
.writing-desk-view-container .wd-metrics{grid-template-columns:repeat(3,1fr);gap:4px}
.writing-desk-view-container .wd-metric-num{font-size:15px}
.writing-desk-view-container .wd-metric-label{font-size:9px}
.writing-desk-view-container .wd-doc-row{padding:9px 10px}
.writing-desk-view-container .wd-doc-data{gap:8px;font-size:10px}
.writing-desk-view-container .wd-group-head{position:sticky;top:0;background:var(--background-primary);z-index:2}
.writing-desk-view-container .wd-draft-input,.writing-desk-view-container textarea{min-height:42px}
.writing-desk-view-container .wd-filter-input{font-size:12px;padding:6px 8px}
/* 移动端/侧边栏：筛选与排序垂直堆叠，占满宽度 */
.writing-desk-view-container .wd-toolbar .wd-filter-input{flex:1 1 100%;width:100%;box-sizing:border-box}
.writing-desk-view-container .wd-group-count{margin-left:0}
.writing-desk-view-container .wd-group-meta{margin-left:0}
}
@media (max-width: 360px){
.writing-desk-view-container .wd-tabbar{gap:4px}
.writing-desk-view-container .wd-tab{padding:3px 7px;font-size:11px;border-radius:5px}
.writing-desk-view-container .wd-cards{grid-template-columns:repeat(2,1fr);gap:3px}
.writing-desk-view-container .wd-card-num{font-size:13px}
.writing-desk-view-container .wd-card-label{font-size:9px}
}
/* 键盘焦点反馈：wd-ref-item / wd-doc-row 带 tabIndex，此前完全没有 focus 样式 */
.writing-desk-view-container .wd-ref-item:focus-visible,
.writing-desk-view-container .wd-doc-row:focus-visible,
.writing-desk-view-container .wd-mini-btn:focus-visible,
.writing-desk-view-container .wd-tab:focus-visible{outline:none;box-shadow:0 0 0 2px var(--color-accent)}
.writing-desk-view-container .wd-mini-btn:active{filter:brightness(.92)}
/* 触屏：把 19~26px 的小按钮放大到 32px 以上，避免侧边栏里点不准 */
@media (pointer: coarse){
.writing-desk-view-container .wd-mini-btn{padding:7px 12px;font-size:12px}
.writing-desk-view-container .wd-ref-top .wd-mini-btn{padding:7px 11px}
.writing-desk-view-container .wd-chip{padding:6px 12px;font-size:12px;border-radius:14px}
.writing-desk-view-container .wd-tab{padding:8px 12px}
.writing-desk-view-container .wd-back{padding:8px 13px}
.writing-desk-view-container .wd-outline-item{padding:7px 10px}
}

.writing-desk-view-container .wd-refdiff{margin-bottom:6px}
.writing-desk-view-container .wd-refdiff-summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:6px}
.writing-desk-view-container .wd-badge{font-size:11px;font-weight:600;border-radius:999px;padding:2px 9px;border:1px solid var(--background-modifier-border)}
.writing-desk-view-container .wd-badge--warn{color:var(--color-yellow);background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-badge--ok{color:var(--color-green);background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-badge--extra{color:var(--color-purple);background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-copy-pending{margin-left:auto}
.writing-desk-view-container .wd-refdiff-label{font-size:10px;color:var(--text-faint);margin:4px 2px 2px}
.writing-desk-view-container .wd-ref-item--ok{box-shadow:inset 3px 0 0 var(--color-green)}
.writing-desk-view-container .wd-ref-item--extra{box-shadow:inset 3px 0 0 var(--color-purple);opacity:.85}
.writing-desk-view-container .wd-mini-btn--on{border-color:var(--interactive-accent);background:var(--background-modifier-hover);color:var(--text-normal);font-weight:600}
.writing-desk-view-container .wd-mini-btn--on{background:color-mix(in srgb,var(--interactive-accent) 16%,transparent)}
.writing-desk-view-container .wd-mini-btn--accent{background:var(--interactive-accent);color:var(--text-on-accent);border-color:transparent;font-weight:600}
.writing-desk-view-container .wd-multisel-bar{display:flex;align-items:center;gap:6px;padding:6px 8px;margin-bottom:6px;background:var(--background-secondary);border:1px solid var(--interactive-accent);border-radius:8px}
.writing-desk-view-container .wd-multisel-count{font-size:11px;color:var(--text-normal);font-weight:600}
.writing-desk-view-container .wd-sel-check{position:absolute;top:8px;right:8px;z-index:2}
.writing-desk-view-container .wd-sel-check input{width:16px;height:16px;cursor:pointer;accent-color:var(--interactive-accent)}
.writing-desk-view-container .wd-ref-item{position:relative}
.writing-desk-view-container .wd-ref-item--sel{border-color:var(--interactive-accent);background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-ref-item--inserted{box-shadow:inset 3px 0 0 var(--color-green)}
.writing-desk-view-container .wd-inserted-badge{color:var(--color-green);background:var(--background-modifier-hover)}
.writing-desk-view-container .wd-outline{display:flex;flex-direction:column;gap:1px;max-height:200px;overflow-y:auto;padding:4px 2px;background:var(--background-secondary);border-radius:8px;border:1px solid var(--background-modifier-border);margin-bottom:6px}
.writing-desk-view-container .wd-outline-item{padding:3px 8px;border-radius:5px;font-size:11px;color:var(--text-muted);cursor:pointer;white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.45;overflow-wrap:anywhere}
.writing-desk-view-container .wd-outline-item:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
.writing-desk-view-container .wd-outline-item.lv1{font-weight:700;color:var(--text-normal);padding-left:8px}
.writing-desk-view-container .wd-outline-item.lv2{padding-left:20px}
.writing-desk-view-container .wd-outline-item.lv3{padding-left:32px}
.writing-desk-view-container .wd-outline-item.lv4{padding-left:44px}
.writing-desk-view-container .wd-outline-item.lv5{padding-left:56px}
.writing-desk-view-container .wd-outline-item.lv6{padding-left:68px}
.writing-desk-view-container .wd-outline-hash{color:var(--text-faint);margin-right:3px}
.writing-desk-view-container .wd-preview-pop{background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:10px;padding:10px 12px;box-shadow:0 8px 28px rgba(0,0,0,.35);overflow:hidden;pointer-events:none}
.writing-desk-view-container .wd-preview-title{font-size:13px;font-weight:700;color:var(--text-normal);margin-bottom:3px}
.writing-desk-view-container .wd-preview-meta{font-size:10px;color:var(--text-faint);margin-bottom:6px}
.writing-desk-view-container .wd-preview-content{font-size:12px;color:var(--text-muted);line-height:1.5;white-space:pre-wrap;overflow:hidden}
  /* 打磨新增：桌面输入框/状态徽标/滚动模型，避免依赖内联样式与移动端遗漏 */
  .writing-desk-view-container .wd-filter-input{margin-top:6px;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:6px;padding:5px 8px;color:var(--text-normal);font-size:11px;box-sizing:border-box;width:100%}
  .writing-desk-view-container .wd-refresh-btn{display:inline-flex;align-items:center;gap:2px}
  .writing-desk-view-container .wd-refresh-btn:hover .wd-refresh-icon{transform:rotate(90deg);transition:transform .3s}
  .writing-desk-view-container .wd-wait-badge{color:var(--color-yellow);background:var(--background-modifier-hover)}
  .writing-desk-view-container .wd-doc-data .wd-meta-time{color:var(--text-faint)}
  .writing-desk-view-container .wd-pantry-search{margin:4px 0 2px}
  .writing-desk-view-container .wd-draft-hint{font-size:10px;color:var(--text-faint);margin-top:4px}
  .writing-desk-view-container .wd-list-view{overflow:hidden}
  .writing-desk-view-container .wd-detail-view{overflow:hidden}
  .writing-desk-view-container .wd-pantry{display:flex;flex-direction:column;flex:1;min-height:0;overflow-y:auto}
  @media (max-width:640px){.writing-desk-view-container .wd-pantry{overflow-y:auto}}
  /* 素材库：搜索清除按钮 / 命中计数 / 清除筛选条 */
  .writing-desk-view-container .wd-search-wrap{position:relative;display:block}
  .writing-desk-view-container .wd-search-wrap .wd-filter-input{padding-right:26px}
  .writing-desk-view-container .wd-search-clear{position:absolute;right:6px;top:50%;transform:translateY(-50%);display:flex;align-items:center;justify-content:center;width:18px;height:18px;border:none;background:var(--background-secondary);color:var(--text-muted);cursor:pointer;font-size:11px;line-height:1;padding:0;border-radius:50%}
  .writing-desk-view-container .wd-search-clear:hover{background:var(--background-modifier-hover);color:var(--text-normal)}
  .writing-desk-view-container .wd-filter-bar{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px}
  .writing-desk-view-container .wd-filter-count{font-size:10px;color:var(--text-faint)}

  /* ===== P2-q 写作台 · A 蜜橘暖纸（2026-12-06） =====
     只在容器内换令牌，不污染全局；大数字用焦赭，主色用蜜橘。 */
  .writing-desk-view-container{
    --interactive-accent: var(--hb-apricot, #C9783C);
    --interactive-accent-hover: var(--hb-apricot-strong, #B96A31);
    --color-accent: var(--hb-apricot, #C9783C);
    --background-primary: #FFFBF3;
    --background-secondary: #F7EFE2;
    --background-modifier-border: #E2D3BE;
    --background-modifier-hover: #F2E7D6;
  }
  .writing-desk-view-container .wd-card,
  .writing-desk-view-container .wd-metric,
  .writing-desk-view-container .wd-draft-panel,
  .writing-desk-view-container .wd-progress-box{background:#FFFDF8;border-color:rgba(190,133,74,.24)}
  .writing-desk-view-container .wd-card-num,
  .writing-desk-view-container .wd-metric-num{color:var(--hb-sienna, #8C4F28)}
  /* 行内图标对齐（否则 SVG 会把文字基线顶歪） */
  .writing-desk-view-container .wd-head-title,
  .writing-desk-view-container .wd-draft-title,
  .writing-desk-view-container .wd-dir-badge,
  .writing-desk-view-container .wd-group-caret,
  .writing-desk-view-container .wd-group-name,
  .writing-desk-view-container .wd-doc-go,
  .writing-desk-view-container .wd-back,
  .writing-desk-view-container .wd-cards-toggle,
  .writing-desk-view-container .wd-refresh-icon,
  .writing-desk-view-container .wd-preview-meta,
  .writing-desk-view-container .wd-mini-btn{display:inline-flex;align-items:center;gap:4px}
  .writing-desk-view-container .wd-head-title svg,
  .writing-desk-view-container .wd-dir-badge svg,
  .writing-desk-view-container .wd-draft-title svg,
  .writing-desk-view-container .wd-back svg,
  .writing-desk-view-container .wd-mini-btn svg,
  .writing-desk-view-container .wd-group-name svg{flex:none;opacity:.85}
  /* 徽片：青/绿/紫/黄统一收进暖色阶，语义只靠深浅区分 */
  .writing-desk-view-container .wd-dir-badge{color:#8a6a2c;background:rgba(184,148,106,.16)}
  .writing-desk-view-container .wd-doc-badge{color:#7c6a57;background:rgba(124,106,87,.12)}
  .writing-desk-view-container .wd-inserted-badge,
  .writing-desk-view-container .wd-badge--ok{color:#6f8a5e;background:rgba(111,138,94,.14)}
  .writing-desk-view-container .wd-wait-badge,
  .writing-desk-view-container .wd-badge--warn{color:#b8946a;background:rgba(184,148,106,.16)}
  .writing-desk-view-container .wd-badge--extra{color:#a06b4a;background:rgba(160,107,74,.14)}
  .writing-desk-view-container .wd-ref-item--ok,
  .writing-desk-view-container .wd-ref-item--inserted{box-shadow:inset 3px 0 0 #8a9a6b}
  .writing-desk-view-container .wd-ref-item--extra{box-shadow:inset 3px 0 0 #c08a5a}
  /* 页签选中态：实心蜜橘在侧栏里像一条横幅，收成淡底 + 焦赭字 */
  .writing-desk-view-container .wd-tab--on{
    background: rgba(201,120,60,.16);
    color: var(--hb-sienna, #8C4F28);
  }
}`

  document.head.appendChild(st)
}
