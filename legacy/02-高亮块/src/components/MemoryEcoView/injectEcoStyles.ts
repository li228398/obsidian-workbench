// 记忆森林视图 · 运行时样式注入（【纯补充】层，不重复定义 styles.css 已有的类）
// ────────────────────────────────────────────────────────────
// 背景：构建链路 esbuild `loader:{'.css':'empty'}` 会丢掉所有 .ts 里的 css import，
// 且 src/styles.css 已被压缩成单行巨型文件，直接按行编辑风险高。
// 但核查发现：记忆森林的"共享组件"样式（卡片/弹窗/网格/列表/护林员日志/果藏/成就/
// 树抽屉/永冻土…）**已经全部在 src/styles.css 中定义**，且带完整响应式媒体查询
// （768/600/480 + 触摸）。过去某轮误以为 styles.css 缺这些样式，于是在本文件里
// 重复定义了一批类（其中大量带 !important），运行时注入后覆盖了 styles.css 的精良
// 响应式设计，导致指标卡/生态概览/护林员日志等布局错乱。
//
// 因此本文件改为【纯补充】角色：
//   · 只注入 styles.css 不持有的内容：生态令牌(--hb-eco-*)、生态背景层(.hb-eco-*)、
//     外层容器(.memory-eco-view-container)、探索模式、自定义复习、每日上限、
//     复习卡片补充子集、以及从死文件移植的 4 个缺失类。
//   · 不再重复定义 styles.css 已有的类，避免 !important 互相覆盖。
// 幂等：重复调用只注入一次。

const STYLE_ID = 'hb-memory-eco-injected-styles'

const CSS = `
/* ═══════════ 设计令牌 + 生态风格层（仅本文件注入，src/styles.css 不持有） ═══════════
   设计方向：森林"生态"隐喻——笔记如树木、复习如落叶归根、成熟如年轮、关联如根脉。
   视觉 = 暖绿 + 木质 + 晨雾光，但不破坏现有深色模式与 FSRS 语义色（独立 --hb-eco-* 令牌）。 */
/* 2026-11-30 配色换血：参考 bloom 健康打卡 UI——鼠尾草绿 / 暖陶土 / 米白暖灰 / 低饱和。
   只改令牌，SVG（EcoCard ecoColors）与进度环自动跟随；保留亮/暗双主题与 ecoThemeScope 可读性约束。 */
:root{
  --hb-eco-leaf:#5c7a6b;
  --hb-eco-leaf-deep:#3f5f52;
  --hb-eco-bark:#b08a70;
  --hb-eco-bark-deep:#8a6b55;
  --hb-eco-soil:#8a7561;
  --hb-eco-mist:#d9e4dc;
  --hb-eco-glow:radial-gradient(120% 90% at 85% 8%, rgba(92,122,107,0.13) 0%, rgba(92,122,107,0) 55%);
  --hb-eco-ink:#33473c;
  --hb-eco-stem:#7d9876;
  --hb-eco-firefly:#c4cf9a;
  --hb-eco-flower:#c99aa2;
  --hb-eco-frost:#8fadba;
  --hb-eco-divider: rgba(140,117,97,0.20);
  /* B9-2 第一步「只换底」：奶油底靠极淡色相混出来，不加阴影、不新增强调色。
     森林视图唯一强调色仍是 --hb-eco-leaf（moss）；红/绿/琥珀语义色一档不动。 */
  --hb-eco-paper: color-mix(in srgb, #f5f2ec 92%, var(--background-primary));
  --hb-eco-paper-raised: color-mix(in srgb, var(--background-primary) 94%, #f5f2ec);
}
.theme-dark{
  --hb-eco-leaf:#8fb3a2;
  --hb-eco-leaf-deep:#6d9281;
  --hb-eco-bark:#c2a389;
  --hb-eco-bark-deep:#9b7d64;
  --hb-eco-soil:#4a4036;
  --hb-eco-mist:#1e2b25;
  --hb-eco-glow:radial-gradient(120% 90% at 85% 8%, rgba(143,179,162,0.16) 0%, rgba(143,179,162,0) 55%);
  --hb-eco-ink:#dce8df;
  --hb-eco-stem:#9db596;
  --hb-eco-firefly:#d6dfae;
  --hb-eco-flower:#dcb0b8;
  --hb-eco-frost:#a8c6d2;
  --hb-eco-divider: rgba(194,163,137,0.24);
  /* 暗色：底色只向暖灰偏 8%，靠明度差分层，绝不发亮 */
  --hb-eco-paper: color-mix(in srgb, #1e2b25 88%, var(--background-secondary));
  --hb-eco-paper-raised: color-mix(in srgb, var(--background-primary) 94%, #1e2b25);
}

/* 背景层：晨雾光晕（右上）+ 底部土壤渐变，挂在根容器，不抢内容可读性 */
.hb-eco-bg{ position: relative; }
.hb-eco-bg::before{
  content:""; position: absolute; inset: 0; pointer-events: none; z-index: 0;
  background-image: var(--hb-eco-glow);
}
.hb-eco-bg::after{
  content:""; position: absolute; left: 0; right: 0; bottom: 0; height: 38vh; pointer-events: none; z-index: 0;
  /* 2026-11-30：土壤渐变跟随暖陶土令牌，不再用旧棕色 */
  background: linear-gradient(180deg, transparent 0%, rgba(176,138,112,0.06) 60%, rgba(176,138,112,0.12) 100%);
}
/* 让卡片等内容浮于背景层之上 */
.hb-eco-bg > *{ position: relative; z-index: 1; }

/* 卡片装饰锚点（挂 SVG 角饰）。
   注意：overflow 必须 visible —— 角饰 SVG 本身定位在卡片内边距(如 bottom/right:8px)，
   绝不会溢出卡片；而 overflow:hidden 会在卡片高度被意外压扁时把正文内容裁掉，
   表现为「整块塌成横向细条、标题不可见」。改为 visible 后内容永不因塌缩丢失。 */
.hb-eco-corner-host{ position: relative; overflow: visible; }

/* 卡片木质晨雾感叠加（不动原 border/background，仅右上角泛绿光） */
.hb-eco-card-tint{ position: relative; }
.hb-eco-card-tint::before{
  content:""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: 0;
  background-image: var(--hb-eco-glow); opacity: .8;
}
.hb-eco-card-tint > *{ position: relative; z-index: 1; }

/* 逾期/落叶堆：底部土壤底纹（呼应"落叶归根"） */
.hb-eco-card-soil::after{
  content:""; position: absolute; left: 0; right: 0; bottom: 0; height: 44%; border-radius: inherit; pointer-events: none; z-index: 0;
  background: linear-gradient(180deg, transparent 0%, rgba(107,79,52,0.09) 70%, rgba(107,79,52,0.16) 100%);
}

/* 角饰统一类（供移动端媒体查询收缩） */
.hb-eco-card-corner{ transition: opacity .2s ease; }

/* 移动端减法版：背景层减弱、角饰缩小，不抢占窄屏空间 */
@media (max-width: 768px){
  .hb-eco-bg::after{ height: 26vh; opacity: .7; }
  .hb-eco-card-corner{ transform: scale(.82); transform-origin: bottom right; opacity: .42; }
}

/* ═══════════ 根容器兜底（仅 inject 持有；src/styles.css 不含此外层容器） ═══════════
   复现路径：Obsidian ItemView → containerEl.children[1] → memory-eco-view-container → hb-memory-eco-container
   根因：memory-eco-view-container 仅 inline height:100% 但缺少 CSS 显式声明 + flex 布局，
   导致子元素 height:100% 解析为 auto → 在窄视口/小窗格下"塌成一条线"。
   修复：补 display:flex + flex-direction:column + height:100% + overflow 处理（不 clip position:fixed 子元素）。 */
.memory-eco-view-container{
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  overflow-y: auto;
  overflow-x: hidden;
  /* B9-2：整屏奶油底（极淡色相），卡片用 paper-raised 浮起一档 */
  background: var(--hb-eco-paper);
}
/* 补充：让内容容器在 flex 父级中正确占满并可滚动（双保险：即使父级未滚动，自身也能滚，
   避免卡片因高度链未传透而塌缩成细条）。padding/gap/响应式交给 src/styles.css。 */
.hb-memory-eco-container{
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
}

/* B9-2 第二步：内容卡在奶油底上浮一档 —— 只换底色，边框/圆角/间距沿用 styles.css。
   用后代选择器提权（0,2,0 > 0,1,0），不加 !important，避免与既有响应式规则互相打架。 */
.memory-eco-view-container .hb-memory-primary-card{
  background: var(--hb-eco-paper-raised);
}

/* ═══════════ 弹窗 z-index 兜底（防止被 Obsidian 视图层叠上下文压制，保留 intentional 覆盖） ═══════════ */
.hb-memory-modal-backdrop { z-index: 9999 !important; }
.hb-tree-drawer-backdrop { z-index: 9998 !important; }
.hb-achievements-overlay { z-index: 9997 !important; }
.hb-memory-feedback { z-index: 10000 !important; }

/* ═══════════ 自定义复习面板 .hb-custom-study-*（src/styles.css 未定义） ═══════════ */
.hb-custom-study-panel {
  margin: 12px 16px 0;
  padding: 14px 16px;
  border: 1px solid var(--background-modifier-border);
  border-radius: 10px;
  background: var(--background-secondary);
}
.hb-custom-study-header {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 14px; font-weight: 600; margin-bottom: 12px;
}
.hb-custom-study-section { margin-bottom: 14px; }
.hb-custom-study-label { font-size: 12px; color: var(--text-muted); margin-bottom: 6px; }
.hb-custom-study-tags { display: flex; flex-wrap: wrap; gap: 6px; max-height: 120px; overflow-y: auto; }
.hb-custom-study-tag {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 8px; border-radius: 14px; font-size: 12px;
  border: 1px solid var(--background-modifier-border); cursor: pointer; user-select: none;
}
.hb-custom-study-tag.active { background: rgba(143,173,186,0.15); border-color: #7fa5ad; color: #7fa5ad; }
.hb-custom-study-select {
  width: 100%; padding: 6px 8px; border-radius: 6px;
  border: 1px solid var(--background-modifier-border);
  background: var(--background-primary); color: var(--text-normal); font-size: 13px;
}
.hb-custom-study-days { display: flex; align-items: center; gap: 10px; }
.hb-custom-study-days input[type="range"] { flex: 1; }
.hb-custom-study-days-value { font-size: 12px; font-weight: 600; min-width: 72px; text-align: right; }
.hb-custom-study-hint { font-size: 11px; color: var(--text-faint); margin-top: 4px; }
.hb-custom-study-start {
  width: 100%; padding: 10px; border: none; border-radius: 8px;
  background: var(--color-accent); color: white; font-size: 14px; font-weight: 600; cursor: pointer;
}
.hb-custom-study-start:disabled { opacity: 0.5; cursor: not-allowed; }
.hb-custom-study-fav {
  display: flex; align-items: flex-start; gap: 8px; font-size: 12px; color: var(--text-normal);
  background: var(--background-secondary); border: 1px solid var(--background-modifier-border);
  border-radius: 8px; padding: 8px 10px; cursor: pointer; line-height: 1.4;
}
.hb-custom-study-fav input { margin-top: 2px; }
.hb-custom-study-presets { display: flex; flex-wrap: wrap; gap: 8px; }
.hb-custom-study-preset {
  display: flex; align-items: center; gap: 4px;
  border: 1px solid var(--background-modifier-border); border-radius: 7px; overflow: hidden;
  background: var(--background-secondary);
}
.hb-custom-study-preset-load {
  border: none; background: transparent; color: var(--text-normal);
  padding: 5px 10px; font-size: 12px; cursor: pointer; max-width: 160px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.hb-custom-study-preset-load:hover { color: var(--color-accent); }
.hb-custom-study-preset-del {
  border: none; border-left: 1px solid var(--background-modifier-border);
  background: transparent; color: var(--text-muted); padding: 5px 8px; cursor: pointer; font-size: 11px;
}
.hb-custom-study-preset-del:hover { color: #c08078; }
.hb-custom-study-save { display: flex; gap: 8px; align-items: center; }
.hb-custom-study-preset-name {
  flex: 1; padding: 8px 10px; border: 1px solid var(--background-modifier-border);
  border-radius: 7px; background: var(--background-primary); color: var(--text-normal); font-size: 12px;
}
.hb-custom-study-save-btn {
  white-space: nowrap; padding: 8px 12px; border: 1px solid var(--color-accent);
  border-radius: 7px; background: transparent; color: var(--color-accent); font-size: 12px; cursor: pointer;
}
.hb-custom-study-save-btn:disabled { opacity: 0.5; cursor: not-allowed; }


/* ═══════════ 每日上限面板 .hb-daily-limit-*（src/styles.css 未定义） ═══════════ */
.hb-daily-limit-panel {
  margin: 12px 16px 0; padding: 14px 16px;
  border: 1px solid var(--background-modifier-border); border-radius: 10px;
  background: var(--background-secondary);
}
.hb-daily-limit-header {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 14px; font-weight: 600; margin-bottom: 10px;
}
.hb-daily-limit-usage {
  font-size: 12px; color: var(--text-muted); margin-bottom: 12px;
  padding: 6px 8px; border-radius: 6px; background: var(--background-primary);
}
.hb-daily-limit-section { margin-bottom: 14px; }
.hb-daily-limit-label { font-size: 12px; color: var(--text-muted); margin-bottom: 6px; }
.hb-daily-limit-slider { display: flex; align-items: center; gap: 10px; }
.hb-daily-limit-slider input[type="range"] { flex: 1; }
.hb-daily-limit-value { font-size: 12px; font-weight: 600; min-width: 56px; text-align: right; }
.hb-daily-limit-hint { font-size: 11px; color: var(--text-faint); }

/* ═══════════ 🧭 探索模式（好奇心回路，青蓝/星空紫，与森林绿区分） ═══════════ */
/* 入口按钮微光 */
.hb-memory-explore-entry { box-shadow: 0 2px 8px rgba(154,134,168,0.25); transition: all .15s ease; }
.hb-memory-explore-entry:hover { transform: translateY(-1px); box-shadow: 0 4px 14px rgba(154,134,168,0.4); }

/* 种子选择弹窗 */
.hb-memory-explore-picker {
  width: min(440px, 92vw); background: var(--background-primary);
  border: 1px solid var(--background-modifier-border); border-radius: 16px;
  padding: 18px 20px; box-shadow: 0 12px 40px rgba(0,0,0,0.25);
  border-top: 3px solid #8a8fae;
}
.hb-memory-explore-picker-header { display: flex; align-items: center; justify-content: space-between; }
.hb-memory-explore-picker-title { font-size: 16px; font-weight: 700; color: var(--text-normal); }
.hb-memory-explore-picker-sub { font-size: 12px; color: var(--text-muted); margin: 4px 0 14px; }
.hb-memory-explore-picker-sub b { color: #7fa5ad; }
.hb-memory-explore-seed-list { display: flex; flex-direction: column; gap: 10px; }
.hb-memory-explore-seed {
  display: flex; align-items: center; gap: 12px; text-align: left; width: 100%;
  padding: 12px 14px; border-radius: 12px; cursor: pointer;
  border: 1px solid var(--background-modifier-border);
  background: linear-gradient(135deg, rgba(154,134,168,0.06), rgba(143,173,186,0.04));
  transition: all .15s ease;
}
.hb-memory-explore-seed:hover {
  border-color: #8a8fae; transform: translateY(-2px);
  box-shadow: 0 6px 18px rgba(154,134,168,0.18);
  background: linear-gradient(135deg, rgba(154,134,168,0.12), rgba(143,173,186,0.08));
}
/* 今日推荐（智能种子）琥珀色强调，与另三种区分 */
.hb-memory-explore-seed:first-child {
  border-color: rgba(184,148,106,0.5);
  background: linear-gradient(135deg, rgba(184,148,106,0.14), rgba(154,134,168,0.06));
}
.hb-memory-explore-seed:first-child:hover {
  border-color: #c4a56a;
  background: linear-gradient(135deg, rgba(184,148,106,0.22), rgba(154,134,168,0.1));
  box-shadow: 0 6px 18px rgba(184,148,106,0.22);
}
.hb-memory-explore-seed-icon { font-size: 26px; flex-shrink: 0; }
.hb-memory-explore-seed-text { display: flex; flex-direction: column; gap: 2px; flex: 1; }
.hb-memory-explore-seed-title { font-size: 14px; font-weight: 700; color: var(--text-normal); }
.hb-memory-explore-seed-desc { font-size: 12px; color: var(--text-muted); line-height: 1.4; }
.hb-memory-explore-seed-arrow { color: #8a8fae; font-size: 16px; font-weight: 700; }

/* 探索横幅（不占配额提示） */
.hb-memory-explore-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin-bottom: 10px; padding: 6px 12px; border-radius: 999px;
  background: linear-gradient(90deg, rgba(154,134,168,0.14), rgba(143,173,186,0.08));
  border: 1px solid rgba(154,134,168,0.25);
}
.hb-memory-explore-badge { font-size: 12px; font-weight: 600; color: #8a8fae; }
.theme-dark .hb-memory-explore-badge { color: #a5b4fc; }
.hb-memory-explore-progress { font-size: 12px; color: var(--text-muted); font-weight: 600; }

/* 谜面态（揭晓前） */
.hb-memory-explore-riddle {
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  padding: 24px 16px; text-align: center;
}
.hb-memory-explore-riddle-icon { font-size: 40px; opacity: .9; }
.hb-memory-explore-prompt {
  font-size: 15px; font-weight: 600; color: var(--text-normal); line-height: 1.6;
  max-width: 340px;
}
.hb-memory-explore-riddle-origin { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
.hb-memory-explore-reveal-btn {
  margin-top: 6px; padding: 8px 24px; border-radius: 999px; cursor: pointer;
  border: none; color: white; font-size: 14px; font-weight: 700;
  background: linear-gradient(135deg, #8a8fae, #7fa5ad);
  box-shadow: 0 4px 14px rgba(154,134,168,0.35); transition: all .15s ease;
}
.hb-memory-explore-reveal-btn:hover { transform: translateY(-2px); box-shadow: 0 6px 20px rgba(154,134,168,0.5); }

/* 主动回忆（「先回忆后揭晓」设置开启时的普通复习卡遮面态，2026-11-16）
   —— 只露标题 / 来源 / 字数，正文与评分按钮都不给：看见了就会去点，主动回忆就白做了。 */
.hb-memory-recall-mask {
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  padding: 26px 16px; text-align: center; cursor: pointer;
  border-radius: 10px; background: var(--background-secondary);
}
.hb-memory-recall-mask:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: 2px; }
.hb-memory-recall-mask-icon { font-size: 34px; opacity: .9; }
.hb-memory-recall-mask-title { font-size: 15px; font-weight: 600; color: var(--text-normal); line-height: 1.5; }
.hb-memory-recall-mask-hint { font-size: 12px; color: var(--text-muted); }
.hb-memory-recall-reveal {
  margin-top: 4px; padding: 8px 22px; border-radius: 999px; cursor: pointer;
  border: none; color: white; font-size: 14px; font-weight: 700;
  background: linear-gradient(135deg, #6f9a7a, #7fa5ad);
  box-shadow: 0 4px 14px rgba(111,154,122,0.3); transition: all .15s ease;
}
.hb-memory-recall-reveal:hover { transform: translateY(-1px); box-shadow: 0 6px 18px rgba(111,154,122,0.42); }

/* 复习屏「本轮进度」一行（单卡复习用；批量屏的进度在顶部细行） */
.hb-memory-review-round {
  margin: 10px 0 4px; font-size: 12px; color: var(--text-muted);
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
}

/* ═══════════ 复习卡片补充样式（仅本文件持有的子集；其余 review-* 已在 styles.css） ═══════════ */
.hb-memory-search-card { margin-bottom: 14px; }

/* 复习卡片：来源 + 字数 + 成长进度 */
.hb-memory-review-origin {
  display: flex; flex-wrap: wrap; gap: 10px; margin: 10px 0 4px;
  padding: 8px 12px; border-radius: 8px; background: var(--background-secondary);
}
.hb-memory-review-origin-item {
  font-size: 12px; color: var(--text-muted);
  display: inline-flex; align-items: center; gap: 3px;
  max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 成长进度（正向激励高亮为绿色，强化培育感/成就感） */
.hb-memory-review-growth .hb-memory-review-meta-value { color: #5c7a6b; font-weight: 700; }

/* 困难卡(leech)徽标 + 暂缓/恢复按钮（styles.css 未含，从死文件移植补充） */
.hb-memory-review-leech {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(184,148,106, 0.15);
  color: #c4a56a;
  border: 1px solid rgba(184,148,106, 0.35);
}
.hb-memory-review-leech-control { margin-top: 4px; }
.hb-memory-review-leech-btn {
  font-size: 12px; padding: 4px 12px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(184,148,106, 0.4);
  background: rgba(184,148,106, 0.12); color: #c4a56a; transition: all .15s ease;
}
.hb-memory-review-leech-btn:hover { background: rgba(184,148,106, 0.22); transform: translateY(-1px); }

.hb-memory-review-interval-preview { font-size: 11px; color: var(--text-muted); }

/* ═══════════ 复习弹窗额外补充样式（styles.css 未含） ═══════════ */
.hb-memory-review-daily {
  display: block; margin-top: 2px;
  font-size: 11px; font-weight: 600; color: var(--text-muted);
}
.hb-memory-review-capnotice {
  margin: 0 16px; padding: 8px 10px; border-radius: 6px; font-size: 12px;
  background: rgba(184,148,106,0.12); color: #c4a56a;
  border: 1px solid rgba(184,148,106,0.3);
}
.hb-memory-review-learning {
  display: inline-block; margin-left: 6px;
  font-size: 11px; font-weight: 600; color: #7fa5ad;
}
/* §14.3 顺序可解释：这一张在「今天的复习」主队列里的档位（悬停给出完整理由）。
   配色一律走主题令牌，不写死底色 —— 亮/暗主题下都要能读（曾因写死深藏青栽过）。 */
.hb-memory-review-tier {
  display: inline-block; margin-left: 6px;
  padding: 1px 6px; border-radius: 6px;
  font-size: 11px; font-weight: 600;
  color: var(--text-normal);
  background: var(--background-modifier-hover);
  border: 1px solid var(--background-modifier-border);
}

/* ═══════════ 移植自死文件 src/components/MemoryEcoView/styles.css ═══════════
   esbuild 的 loader:{'.css':'empty'} 不会打包该文件，故这些类在构建产物里零样式，
   必须在此注入，否则对应 DOM 为裸 div。 */
.hb-memory-modal-header-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
}
.hb-ranger-log-section { display: flex; flex-direction: column; gap: 12px; margin-bottom: 12px; }

/* 今日复习聚合面板（新增）：推荐顺序 / 推荐方案 / 质量评价 / 一键连续复习 */
.hb-ranger-log-rank {
  flex: 0 0 auto;
  min-width: 20px; height: 20px; line-height: 20px; text-align: center;
  font-size: 11px; font-weight: 700; color: var(--text-muted);
  background: var(--background-modifier-hover); border-radius: 999px;
}
.hb-ranger-log-recommend {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 2px;
}
.hb-ranger-log-plan {
  font-size: 11px; color: var(--text-muted);
  background: rgba(92,122,107,0.08); border: 1px solid rgba(92,122,107,0.18);
  padding: 0 6px; border-radius: 999px; white-space: nowrap;
}
.hb-ranger-log-quality {
  font-size: 11px; font-weight: 700; padding: 0 6px; border-radius: 999px;
  background: var(--background-modifier-hover);
}
.hb-ranger-log-batch {
  background: var(--color-accent); color: var(--text-on-accent);
  border: none; border-radius: 4px; padding: 3px 10px; font-size: 11px;
  font-weight: 600; cursor: pointer; white-space: nowrap;
}
.hb-ranger-log-batch:hover { filter: brightness(1.05); }

/* 护林员日志：按到期 / 按算法 模式切换 */
.hb-ranger-log-mode { display: inline-flex; gap: 4px; margin-left: 8px; }
.hb-ranger-log-mode-btn {
  border: 1px solid var(--background-modifier-border);
  background: var(--background-secondary);
  color: var(--text-muted);
  border-radius: 4px; padding: 3px 8px; font-size: 11px;
  font-weight: 600; cursor: pointer; white-space: nowrap;
}
.hb-ranger-log-mode-btn.active {
  background: var(--color-accent); color: var(--text-on-accent);
  border-color: var(--color-accent);
}
.hb-ranger-log-hint {
  margin-top: 6px; font-size: 11px; color: var(--text-muted); line-height: 1.5;
}

/* ═══════════ 森林瞭望台 · 森林气温 + 活跃情况 + 推荐节奏 + 负载仪表盘 + 智能队列 ═══════════ */
/* 森林气温（温度计） */
.hb-obs-temp {
  margin: 12px 16px 0; padding: 12px 14px;
  border: 1px solid var(--background-modifier-border); border-radius: 10px;
  background: rgba(139, 115, 85, 0.04);
}
.hb-obs-temp-head { display: flex; align-items: center; justify-content: space-between; }
.hb-obs-temp-title { font-size: 13px; font-weight: 700; color: var(--text-normal); }
.hb-obs-temp-band { font-size: 13px; font-weight: 700; }
.hb-obs-temp-gauge {
  position: relative; height: 10px; margin: 10px 0 8px; border-radius: 999px;
  background: linear-gradient(90deg, #6f93a6 0%, #60a5fa 20%, #6f9a7a 50%, #c4a56a 75%, #c08078 100%);
  overflow: visible;
}
.hb-obs-temp-marker {
  position: absolute; top: -3px; width: 3px; height: 16px; border-radius: 2px;
  background: var(--text-normal); transform: translateX(-50%); box-shadow: 0 0 0 2px var(--background-primary);
}
.hb-obs-temp-meta { display: flex; align-items: baseline; gap: 8px; }
.hb-obs-temp-value { font-size: 20px; font-weight: 800; color: var(--text-normal); }
.hb-obs-temp-driver { font-size: 11px; color: var(--text-muted); }

/* 复习活跃情况 */
.hb-obs-activity { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.hb-obs-act-card {
  padding: 8px 10px; border-radius: 8px; background: var(--background-modifier-hover);
  text-align: center;
}
.hb-obs-act-label { font-size: 11px; color: var(--text-muted); }
.hb-obs-act-value { font-size: 16px; font-weight: 700; color: var(--text-normal); margin-top: 2px; }

/* 概览 4 数字（瞭望台首屏）：与「森林气温」同宽，复用上面那套卡片样式 */
.hb-obs-summary { margin: 12px 16px 0; }
/* 手机上 4 列会把数字挤成两行，改 2×2（「复习活跃情况」区块同享这条） */
@media (max-width: 768px) { .hb-obs-activity { grid-template-columns: repeat(2, 1fr); } }

/* 推荐复习节奏 */
.hb-obs-pace {
  font-size: 12px; color: var(--text-muted); line-height: 1.6;
  background: rgba(111,154,122, 0.06); border: 1px solid rgba(111,154,122, 0.15);
  border-radius: 8px; padding: 8px 10px;
}
.hb-obs-pace b { color: var(--text-normal); }

/* 负载预测仪表盘 */
.hb-obs-loadbars { display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
.hb-obs-loadbar { display: flex; align-items: center; gap: 8px; }
.hb-obs-loadbar-label { flex: 0 0 36px; font-size: 11px; color: var(--text-muted); text-align: right; }
.hb-obs-loadbar-track {
  flex: 1; height: 12px; border-radius: 999px; background: var(--background-modifier-hover); overflow: hidden;
}
.hb-obs-loadbar-fill { height: 100%; border-radius: 999px; transition: width .2s; }
.hb-obs-loadbar-count { flex: 0 0 auto; font-size: 11px; font-weight: 700; min-width: 28px; }

/* 遗忘风险 + 智能队列 */
.hb-obs-risk {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px; color: var(--text-muted); padding: 8px 10px;
  border: 1px solid; border-radius: 8px; margin-bottom: 8px;
}
.hb-obs-queue { display: flex; flex-direction: column; gap: 8px; }
.hb-obs-queue-card {
  display: flex; align-items: center; gap: 10px; padding: 8px 10px;
  border: 1px solid var(--background-modifier-border); border-radius: 8px;
  background: var(--background-secondary);
}
.hb-obs-queue-icon { font-size: 20px; flex: 0 0 auto; }
.hb-obs-queue-body { flex: 1; min-width: 0; }
.hb-obs-queue-title { font-size: 13px; font-weight: 700; color: var(--text-normal); }
.hb-obs-queue-desc { font-size: 11px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hb-obs-queue-btn {
  flex: 0 0 auto; background: var(--color-accent); color: var(--text-on-accent);
  border: none; border-radius: 6px; padding: 5px 12px; font-size: 12px; font-weight: 600; cursor: pointer;
}
.hb-obs-queue-btn:hover { filter: brightness(1.05); }

/* 最近复习记录：可点击进入复习 */
.hb-obs-recent-item { transition: background .12s, box-shadow .12s; }
.hb-obs-recent-item:hover { background: var(--background-modifier-hover); box-shadow: 0 0 0 1px var(--color-accent); }

/* ═══════════ 养分管理卡片 ═══════════ */
.hb-nutrient-board { display: flex; align-items: center; gap: 16px; margin: 10px 16px; }
.hb-nutrient-big { font-size: 34px; font-weight: 800; line-height: 1; min-width: 64px; text-align: center; }
.hb-nutrient-bar-wrap { flex: 1; }
.hb-nutrient-bar {
  height: 12px; border-radius: 999px; background: var(--background-modifier-hover); overflow: hidden;
}
.hb-nutrient-fill { height: 100%; border-radius: 999px; transition: width .2s; }
.hb-nutrient-bar-label { font-size: 11px; color: var(--text-muted); margin-top: 4px; }
.hb-nutrient-flows { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 0 16px 10px; }
.hb-nutrient-flow {
  padding: 8px 10px; border-radius: 8px; border: 1px solid var(--background-modifier-border);
}
.hb-nutrient-flow-title { font-size: 12px; font-weight: 700; margin-bottom: 4px; }
.hb-nutrient-flow-item { font-size: 11px; color: var(--text-muted); line-height: 1.7; }
.hb-nutrient-in .hb-nutrient-flow-title { color: #6f9a7a; }
.hb-nutrient-out .hb-nutrient-flow-title { color: #c4a56a; }

/* ═══════════ 复习弹窗「分类标签」补充（替代顶部颜色线） ═══════════
   复习弹窗不再用顶部 4px 颜色线，改用「落叶/新叶/果实…」分类标签呈现卡片归属，
   故原 .hb-memory-modal-header-color-bar 已删除。这里只补分类 chip 的样式。 */
.hb-memory-review-category {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700;
  border: 1px solid currentColor;
  line-height: 1.35; white-space: nowrap;
}

/* ═══════════ 批量复习养分动画 ═══════════ */
/* 养分漂浮动画：从按钮区向上飘出 */
.hb-nutrient-toast {
  position: absolute; top: -8px; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; gap: 6px;
  padding: 4px 12px; border-radius: 999px;
  background: rgba(111,154,122,0.15); border: 1px solid rgba(111,154,122,0.35);
  pointer-events: none; z-index: 20;
  animation: hb-nutrient-float 1.4s ease-out forwards;
}
@keyframes hb-nutrient-float {
  0%   { opacity: 1; transform: translate(-50%, 0); }
  60%  { opacity: 0.8; transform: translate(-50%, -18px); }
  100% { opacity: 0; transform: translate(-50%, -32px); }
}
.hb-nutrient-toast-text {
  font-size: 14px; font-weight: 800; color: #6f9a7a; line-height: 1;
}
.hb-nutrient-toast-combo {
  font-size: 11px; font-weight: 600; color: #c08078; line-height: 1;
}

/* 养分连击徽标呼吸动画 */
.hb-nutrient-combo-badge {
  animation: hb-combo-pulse 2s ease infinite;
}
@keyframes hb-combo-pulse {
  0%, 100% { transform: scale(1); }
  50%      { transform: scale(1.08); }
}

/* 养分里程碑脉冲动画 */
@keyframes nutrientPulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(184,148,106,0.3); }
  50%      { box-shadow: 0 0 12px 4px rgba(184,148,106,0.15); }
}

/* ═══════════ 冻土区 · 解冻融化动画 + 临近冻结呼吸警告（温和，不闪烁） ═══════════
   解冻时卡片先播放融化（收缩+淡出+轻微模糊），420ms 后才真正从数据移除，对应 PermafrostZone 的 meltingId。 */
.hb-permafrost-melting {
  animation: hb-permafrost-melt 0.42s ease forwards;
  pointer-events: none;
}
@keyframes hb-permafrost-melt {
  0%   { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
  100% { opacity: 0; transform: translateY(-6px) scale(0.96); filter: blur(1.5px); }
}
/* 距永久冻结仅剩 ≤14 天 的浅/中层冰叶：呼吸脉冲边框，提示紧迫但不惊吓 */
.hb-permafrost-near-freeze {
  animation: hb-permafrost-pulse 2s ease-in-out infinite;
}
@keyframes hb-permafrost-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(181,113,107,0); }
  50%      { box-shadow: 0 0 0 2px rgba(181,113,107,0.35); }
}

/* ═══════════ 质量评价增强：趋势图 + 下钻面板 + 手动校正（新增类，styles.css 不持有） ═══════════ */
.hb-obs-section-subtitle { font-size: 12px; font-weight: 600; color: var(--text-muted); margin: 10px 0 6px; }
.hb-obs-trend { margin-top: 10px; padding: 8px 10px; border: 1px solid var(--background-modifier-border); border-radius: 8px; background: rgba(111,154,122,0.04); }
.hb-obs-trend-chart { display: flex; align-items: flex-end; gap: 8px; height: 74px; padding: 4px 0; }
.hb-obs-trend-col { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; gap: 2px; }
.hb-obs-trend-bar { width: 60%; border-radius: 3px 3px 0 0; min-height: 2px; }
.hb-obs-trend-label { font-size: 10px; color: var(--text-muted); }
.hb-obs-drill { margin-top: 10px; border: 1px solid var(--background-modifier-border); border-radius: 8px; padding: 8px 10px; background: var(--background-secondary); }
.hb-obs-drill-head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; font-weight: 700; margin-bottom: 8px; }
.hb-obs-drill-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--hb-eco-divider); }
.hb-obs-drill-row:first-of-type { border-top: none; }
.hb-obs-drill-title { flex: 1; min-width: 0; font-size: 12px; font-weight: 600; color: var(--text-normal); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hb-obs-drill-meta { flex: 0 0 auto; font-size: 10px; color: var(--text-muted); white-space: nowrap; }
.hb-obs-drill-correction { flex: 0 0 auto; display: inline-flex; gap: 4px; }
.hb-obs-drill-correction .hb-obs-quality-btn { padding: 2px 7px; font-size: 11px; }
/* ═══════════ 模块卡片折叠（移动端友好，点击区 ≥44px） ═══════════ */
.hb-collapsible-head {
  cursor: pointer;
  user-select: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
/* 折叠头现在是 role="button" + tabIndex=0（键盘可达），所以必须有看得见的焦点环 ——
   否则键盘用户 Tab 到这儿时完全不知道焦点在哪。用 :focus-visible 只在键盘操作时显示。 */
.hb-collapsible-head:focus-visible {
  outline: 2px solid var(--text-accent);
  outline-offset: 2px;
  border-radius: 4px;
}
.hb-collapsible-chevron {
  font-size: 12px;
  color: var(--text-muted);
  transition: transform 0.15s ease;
  flex: 0 0 auto;
}
.hb-obs-section.hb-collapsed > *:not(.hb-obs-section-title) {
  display: none;
}
@media (max-width: 768px) {
  .hb-collapsible-head {
    min-height: 44px;
    padding-top: 10px;
    padding-bottom: 10px;
  }
  .hb-collapsible-chevron {
    font-size: 14px;
    min-width: 30px;
    text-align: center;
  }
}
/* ═══════════ 冻土区 · 苔原中间态区域（新增类，styles.css 不持有） ═══════════
   苔原：冻土解冻后的中间态卡片集合；每张卡标注其来源冻土层，需复习一次才回归正常。 */
.hb-tundra-section { margin-top: 8px; }
.hb-tundra-section > .hb-permafrost-layer-header {
  background: linear-gradient(90deg, rgba(143,173,186,0.14), rgba(143,173,186,0.03));
}
/* 冻土层头部横向排布（避免竖向把卡片头拉高）+ 苔原/冻土分隔线 */
.hb-permafrost-layer-header {
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 10px;
  flex-wrap: wrap;
}
.hb-permafrost-layer-title {
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  flex-wrap: wrap !important;
  gap: 8px;
}
.hb-permafrost-layer-desc { opacity: 0.82; }
.hb-permafrost-expand-icon { flex: 0 0 auto !important; order: 2; }
.hb-permafrost-zone-divider {
  height: 0;
  margin: 14px 4px;
  border-top: 2px dashed rgba(148,163,184,0.55);
}
.hb-tundra-block {
  background: rgba(143,173,186,0.07);
  border: 1px solid rgba(143,173,186,0.28);
}
.hb-tundra-source {
  font-weight: 700;
  font-size: 12px;
}
.hb-tundra-empty-icon { color: #8fadba; }

/* 冻土容器/冻土块：**仅暗色主题**的深色友好配色（覆盖 styles.css 的近白背景）。
   ⚠️ 2026-10-16 修：原先这些规则**没有加 body.theme-dark 前缀**，等于把冻土块、
   统计徽章、生态状态条、苔原复习卡在**亮色主题**下也刷成了深藏青
   （rgba(15,23,42,.72)），而文字是 var(--text-normal)（亮色下是深色）→ 深底深字，
   用户原话"冻土区亮色主题下有的颜色太深了，里边的文字看不见"。
   教训：凡是"某个主题专属"的覆盖，选择器必须带主题类，别靠 !important 硬压。 */
body.theme-dark .hb-permafrost-container {
  background: linear-gradient(135deg, rgba(143,173,186,0.08), rgba(15,23,42,0.45)) !important;
}
body.theme-dark .hb-permafrost-layer-section,
body.theme-dark .hb-permafrost-layer-content {
  background: rgba(15,23,42,0.45) !important;
}
body.theme-dark .hb-permafrost-block,
body.theme-dark .hb-permafrost-block.thawable,
body.theme-dark .hb-permafrost-block.permanent {
  background: linear-gradient(160deg, rgba(15,23,42,0.72), rgba(30,41,59,0.66)) !important;
  border: 1px solid rgba(111,147,166,0.30) !important;
}
body.theme-dark .hb-permafrost-block .hb-permafrost-block-title,
body.theme-dark .hb-permafrost-block .hb-permafrost-block-meta,
body.theme-dark .hb-permafrost-block .hb-permafrost-block-content {
  color: var(--text-normal) !important;
}
.hb-permafrost-title,
.hb-permafrost-subtitle,
.hb-permafrost-alarm {
  white-space: nowrap !important;
}
/* 顶部三段布局：标题弹性收缩，养分/冰叶/帮助徽章与按钮横排可换行，杜绝被挤成竖排。
   （压缩版 src/styles.css 无这些规则；MemoryEcoView/styles.css 是死文件不参与构建，必须在此注入） */
/* 徽章底色分主题（2026-10-16 修"亮色主题深底深字"）：暗色用深藏青，
   亮色用主题自带的 hover 背景 —— 别把暗色专属底色无条件铺到两个主题上。 */
body.theme-dark .hb-permafrost-stat {
  background: rgba(15, 23, 42, 0.35) !important;
}
.hb-permafrost-header {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 10px 12px !important;
}
.hb-permafrost-title-container {
  flex: 1 1 auto !important;
  min-width: 0 !important;
}
.hb-permafrost-stats-row {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: wrap !important;
  align-items: center !important;
  gap: 8px !important;
  margin: 0 !important;
}
.hb-permafrost-stat,
.hb-permafrost-stat-info {
  display: inline-flex !important;
  flex-direction: row !important;
  align-items: center !important;
  gap: 4px !important;
  white-space: nowrap !important;
  writing-mode: horizontal-tb !important;
  font-size: 12px !important;
  padding: 5px 10px !important;
  border-radius: 6px !important;
  background: var(--background-modifier-hover) !important;
  border: 1px solid rgba(111,147,166, 0.28) !important;
  color: var(--text-normal) !important;
}
/* 暗色主题下徽章才用深藏青底（保持层次），亮色用上面的主题 hover 背景 */
body.theme-dark .hb-permafrost-stat,
body.theme-dark .hb-permafrost-stat-info {
  background: rgba(15, 23, 42, 0.35) !important;
}
.hb-permafrost-stat-info {
  cursor: help;
  color: var(--text-muted) !important;
}
.hb-permafrost-actions {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: wrap !important;
  gap: 8px !important;
}
.hb-permafrost-action-btn {
  white-space: nowrap !important;
}
/* 生态状态提醒条（EcoStatusStrip）：数据驱动的区域状态 + 建议。
   底色**分主题**：亮色用主题 hover 背景，暗色才用深藏青（2026-10-16 修"亮色深底深字"）。 */
.hb-eco-status-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
  padding: 8px 12px;
  margin: 8px 0 10px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-normal);
  background: var(--background-modifier-hover);
  border: 1px solid rgba(111,147,166, 0.22);
  border-left-width: 3px;
}
body.theme-dark .hb-eco-status-strip {
  background: rgba(15, 23, 42, 0.30);
}
.hb-eco-status-strip .hb-eco-status-icon { flex: 0 0 auto; }
.hb-eco-status-strip .hb-eco-status-msg { font-weight: 600; }
.hb-eco-status-strip .hb-eco-status-suggest { color: var(--text-muted); font-size: 12px; }
.hb-eco-status-strip.tone-good { border-left-color: #6f9a7a; background: rgba(111,154,122, 0.10); }
.hb-eco-status-strip.tone-info { border-left-color: #8fadba; background: rgba(143,173,186, 0.10); }
.hb-eco-status-strip.tone-warn { border-left-color: #c4a56a; background: rgba(184,148,106, 0.12); }
.hb-eco-status-strip.tone-danger { border-left-color: #c08078; background: rgba(181,113,107, 0.12); }

/* 苔原卡自身加强（冻土区） */
.hb-tundra-block {
  background: linear-gradient(160deg, rgba(143,173,186,0.12), rgba(143,173,186,0.04)) !important;
  border: 1.5px solid rgba(143,173,186,0.45) !important;
  box-shadow: 0 2px 10px rgba(143,173,186,0.15) !important;
}
.hb-tundra-block .hb-permafrost-block-title { color: var(--text-normal) !important; }
/* 冰叶复习弹窗专属样式：背景 + 容器 + 卡片 + 头部 */
.hb-tundra-review-backdrop {
  background: radial-gradient(circle at 50% 28%, rgba(143,173,186,0.20), rgba(15,23,42,0.72)) !important;
}
.hb-tundra-review {
  border: 2px solid #8fadba !important;
  box-shadow: 0 10px 40px rgba(143,173,186,0.30) !important;
}
.hb-tundra-review .hb-memory-modal-header {
  background: linear-gradient(145deg, rgba(143,173,186,0.22) 0%, transparent 100%) !important;
  border-left: 4px solid #8fadba !important;
}
/* 苔原复习卡底色分主题：亮色用淡蓝渐变（别用深藏青，否则深底深字看不见），暗色才用深色 */
.hb-tundra-review .hb-memory-review-card {
  background: linear-gradient(160deg, rgba(143,173,186,0.12) 0%, rgba(143,173,186,0.02) 100%) !important;
  border: 1.5px solid #7dd3fc !important;
  box-shadow: inset 0 0 0 1px rgba(143,173,186,0.18) !important;
  color: var(--text-normal) !important;
}
body.theme-dark .hb-tundra-review .hb-memory-review-card {
  background: linear-gradient(160deg, rgba(143,173,186,0.16) 0%, rgba(15,23,42,0.82) 100%) !important;
}
.hb-tundra-review .hb-memory-review-title { color: var(--text-normal) !important; }
.hb-memory-review-tundra-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-normal) !important;
  background: rgba(143,173,186,0.22) !important;
  border: 1px solid #7dd3fc !important;
}

/* ══════════ 果仓区增强（等待采摘 / 分类 / 工具库说明） ══════════ */
.hb-fruit-tab-btn { position: relative; }
.hb-fruit-tab-count {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 18px; height: 18px; margin-left: 6px; padding: 0 5px;
  border-radius: 999px; font-size: 11px; font-weight: 700; line-height: 1;
  color: var(--text-normal) !important;
  background: rgba(143,173,186,0.20) !important;
  border: 1px solid rgba(143,173,186,0.5) !important;
}
.hb-fruit-tab-btn.active .hb-fruit-tab-count { background: rgba(143,173,186,0.34) !important; }

.hb-fruit-stat-item.waiting .hb-fruit-stat-value { color: #d0b478 !important; }

.hb-fruit-section-hint { color: var(--text-muted) !important; font-size: 12px; font-weight: 400; }

.hb-fruit-waiting-card {
  display: flex; flex-direction: column; gap: 6px;
  padding: 10px 12px; border-radius: 10px;
  background: rgba(196,165,106,0.08) !important;
  border: 1px solid rgba(196,165,106,0.35) !important;
  color: var(--text-normal) !important;
}
.hb-fruit-waiting-card .hb-fruit-content { font-size: 13px; line-height: 1.45; }
.hb-fruit-waiting-card .hb-fruit-meta { color: var(--text-muted) !important; font-size: 12px; display: flex; gap: 6px; flex-wrap: wrap; }
.hb-fruit-pick-btn {
  align-self: flex-start; margin-top: 2px;
  padding: 4px 12px; border-radius: 999px; cursor: pointer;
  font-size: 12px; font-weight: 600;
  color: #1f2937 !important; background: #d0b478 !important;
  border: 1px solid #c4a56a !important;
}
.hb-fruit-pick-btn:hover { background: #fcd34d !important; }

.hb-fruit-freshness { color: var(--text-muted) !important; }

.hb-fruit-tool-info {
  margin: 0 0 10px; padding: 8px 12px; border-radius: 8px;
  font-size: 12px; line-height: 1.5; color: var(--text-muted) !important;
  background: rgba(143,173,186,0.08) !important;
  border: 1px solid rgba(143,173,186,0.25) !important;
}

/* ══════════ 高亮视图导航栏状态条间距 ══════════ */
.hb-highlights-header .hb-eco-status-strip { margin: 6px 12px 0; }
.hb-header-mobile .hb-eco-status-strip { margin: 6px 10px 0; }

/* ══════════ 视图左侧分区：可折叠状态与建议 ══════════ */
.hb-view-left-status { margin-bottom: 12px; }
.hb-view-left-status-head {
  display: flex; align-items: center; justify-content: space-between;
  width: 100%; padding: 6px 2px; background: none; border: none; cursor: pointer;
  color: var(--text-normal) !important; font-size: 12px; font-weight: 600;
}
.hb-view-left-status-head:hover { color: var(--text-accent) !important; }
.hb-view-left-status-chevron { color: var(--text-muted) !important; font-size: 11px; }
.hb-view-left-status-body { padding-top: 4px; }
.hb-view-left-status .hb-eco-status-strip { margin: 0 !important; box-shadow: none !important; }

.hb-memory-eco-container .hb-topbar{position:relative;top:auto;z-index:2;background:var(--background-primary);display:flex;align-items:center;gap:8px;margin:0;padding:8px 12px;border-bottom:1px solid var(--background-modifier-border)}
.hb-memory-eco-container .hb-topbar-chips{display:flex;flex-wrap:wrap;gap:6px;flex:1;overflow-x:auto}
.hb-memory-eco-container .hb-topbar-chip{font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);color:var(--text-normal);cursor:pointer;white-space:nowrap}
.hb-memory-eco-container .hb-topbar-chip:hover{background:var(--background-modifier-hover)}
.hb-memory-eco-container .hb-menu-btn{display:none;font-size:16px;padding:4px 10px;border-radius:8px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);cursor:pointer}
.hb-memory-eco-container .hb-jump-dropdown{position:absolute;top:100%;left:0;right:0;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-top:none;display:flex;flex-direction:column;padding:6px;gap:4px;max-height:60vh;overflow-y:auto;box-shadow:0 8px 24px rgba(0,0,0,.15);z-index:7}
.hb-memory-eco-container .hb-jump-dropdown .hb-topbar-chip{white-space:normal;text-align:left}
.hb-jump-anchor{height:0;scroll-margin-top:56px}
@media (max-width:768px){
  .hb-memory-eco-container .hb-topbar-chips{display:none}
  .hb-memory-eco-container .hb-menu-btn{display:flex}
  .hb-memory-eco-container .hb-topbar{position:relative;margin:-4px -4px 0}
}

/* ══════════ 最近复习：复习前 → 复习后 状态流转行（森林瞭望台） ══════════
   仅本文件持有（styles.css 无同名类）。
   把「最近复习」从「只显示 emoji」升级为：前状态 → 后状态 + FSRS 评分 + 下次间隔 + 遗忘/新卡标记。 */
.hb-obs-review-row{
  display:flex; align-items:center; gap:6px; flex-wrap:wrap;
  padding:7px 10px; border-radius:7px; font-size:12px;
  background:rgba(139,115,85,0.05); cursor:pointer;
}
.hb-obs-review-row:hover{ background:rgba(139,115,85,0.11); }
.hb-obs-review-row:first-child{ margin-top:2px; }
.hb-obs-review-chip{
  display:inline-flex; align-items:center; gap:3px; flex-shrink:0;
  padding:1px 7px; border-radius:999px; font-size:10.5px; line-height:1.6;
  white-space:nowrap; border:1px solid transparent;
}
.hb-obs-review-chip--pre{ background:rgba(184,148,106,0.14); color:#b45309; border-color:rgba(184,148,106,0.30); }
.hb-obs-review-chip--post{ background:rgba(111,154,122,0.14); color:#15803d; border-color:rgba(111,154,122,0.32); }
/* 非该卡最后一次复习时，「后状态」实际是之后又演变出的当前状态；
   用虚线如实区分，避免误读成当次复习的结果。 */
.hb-obs-review-chip--current{ background:rgba(139,115,85,0.12); color:#8b7355; border-style:dashed; border-color:rgba(139,115,85,0.40); }
.hb-obs-review-chip--lapse{ background:rgba(181,113,107,0.14); color:#b91c1c; border-color:rgba(181,113,107,0.32); }
.hb-obs-review-chip--new{ background:rgba(154,134,168,0.14); color:#6d28d9; border-color:rgba(154,134,168,0.32); }
.hb-obs-review-chip--interval{ background:rgba(143,173,186,0.12); color:#0369a1; border-color:rgba(143,173,186,0.30); }
.hb-obs-review-arrow{ flex-shrink:0; color:#8b7355; font-size:11px; opacity:.75; }
.hb-obs-review-title{
  flex:1 1 84px; min-width:0; font-weight:600; color:var(--text-normal);
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
.hb-obs-review-meta{ flex-shrink:0; color:#8b7355; font-size:11px; }
.theme-dark .hb-obs-review-chip--pre{ color:#d0b478; }
.theme-dark .hb-obs-review-chip--post{ color:#8fae96; }
.theme-dark .hb-obs-review-chip--current{ color:var(--text-muted); }
.theme-dark .hb-obs-review-chip--lapse{ color:#fca5a5; }
.theme-dark .hb-obs-review-chip--new{ color:#c4b5fd; }
.theme-dark .hb-obs-review-chip--interval{ color:#7dd3fc; }
.theme-dark .hb-obs-review-arrow,
.theme-dark .hb-obs-review-meta{ color:var(--text-muted); }
@media (max-width:768px){
  .hb-obs-review-row{ padding:6px 8px; }
}

/* === 护林员日志 · 窄屏修复（2026-10-16 真机截图）===
   ① 标题「📋 今日复习」被 flex 压到单字宽 → 一字一行竖排；
   ② header 是单行 flex，「⚡ 一键连续复习」右侧被裁掉。
   修法：标题 nowrap + 不参与收缩；header 允许换行；≤480px 时标题独占一行。 */
.hb-ranger-log-header{ flex-wrap:wrap; row-gap:6px; }
.hb-ranger-log-title{ white-space:nowrap; flex-shrink:0; }
@media (max-width:480px){
  .hb-ranger-log-title{ flex:1 1 100%; }
  .hb-ranger-log-batch{ flex:1 1 auto; }
}

/* === 今天页（v3 首屏第 1 块 · 对标一流闪卡的 Today · 2026-10-20 第 7 步升级）===
   首屏回答两件事：今天复习什么（主行动）+ 森林整体什么样（底部概况行）。
   ⚠️ button 必须显式写 height:auto !important —— Obsidian 给所有 button 写死 height:30px，
   三张小卡是"图标+数字 / 标签"两行内容，被压成 30px 后文字就会溢出方框（用户截图里的"被挤出去"）。
   这是第 5 次踩同一个坑，别再删这行。 */
.hb-today-section{ margin-bottom:12px; }
.hb-today-section .hb-today-head{ display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px; }
.hb-today-section .hb-today-title{ display:inline-flex; align-items:center; gap:6px; margin:0; font-weight:700; font-size:15px; color:var(--hb-sienna, #8C4F28); }
.hb-today-section .hb-today-title::before{ display:none; content:none; }
.hb-today-section .hb-today-title svg{ color:var(--hb-apricot, #C9783C); }
.hb-today-section .hb-today-streak{
  display:inline-flex; align-items:center; gap:4px;
  padding:1px 8px; border-radius:999px;
  border:1px solid color-mix(in srgb, var(--hb-apricot, #C9783C) 26%, transparent);
  background:color-mix(in srgb, var(--hb-apricot-soft, #F0D9C3) 55%, transparent);
  color:var(--hb-sienna-text, #A05B22); font-size:10.5px; white-space:nowrap;
}
.hb-today-section .hb-today-main{
  display:flex; align-items:center; gap:14px;
  padding:14px 16px; border-radius:12px;
  border:1px solid color-mix(in srgb, var(--hb-sienna, #8C4F28) 12%, var(--background-modifier-border));
  background:linear-gradient(135deg, color-mix(in srgb, var(--hb-apricot-soft, #F0D9C3) 42%, var(--background-primary)), var(--background-primary) 72%);
  margin-bottom:8px; flex-wrap:wrap;
}
.hb-today-section .hb-today-main-num{ font-size:34px; font-weight:800; line-height:1; min-width:58px; text-align:center; font-variant-numeric:tabular-nums; color:var(--hb-sienna, #8C4F28); }
.hb-today-section .hb-today-main-text{ flex:1; min-width:0; }
.hb-today-section .hb-today-main-label{ font-weight:700; font-size:13px; color:var(--text-normal); }
.hb-today-section .hb-today-main-sub{ font-size:11.5px; color:var(--text-muted); margin-top:3px; line-height:1.45; }
.hb-today-section .hb-today-start{
  display:inline-flex; flex-direction:row; align-items:center; justify-content:center; gap:5px;
  height:auto !important; padding:8px 18px !important;
  border:none; border-radius:8px;
  background:var(--hb-apricot-deep, #A85A26); color:#fff;
  font-weight:600; font-size:12.5px; flex-shrink:0;
  box-shadow:none;
}
.hb-today-section .hb-today-start:hover:not(:disabled){ background:var(--hb-sienna, #8C4F28); }
.hb-today-section .hb-today-start svg{ flex-shrink:0; }
.hb-today-section .hb-today-start:disabled{ opacity:.5; }
.hb-today-section .hb-today-empty{ display:flex; align-items:center; justify-content:center; gap:6px; padding:10px; color:var(--text-muted); font-size:12.5px; }
.hb-today-section .hb-today-empty svg{ color:var(--hb-apricot, #C9783C); }
/* 先救最久 N 张：数字略小一档，避免把"总量"继续推向焦虑（2026-11-05 批 2） */
.hb-today-section .hb-today-main-num.is-rescue{ color:#a8543f; font-size:28px; min-width:48px; }
/* 沉没播报：损失要发生在眼前，只报近 24h；老账不翻 */
.hb-today-section .hb-today-sunk{
  display:flex; align-items:center; gap:5px;
  margin-top:6px; padding:7px 10px; border-radius:8px;
  border:1px solid color-mix(in srgb, #a8543f 22%, var(--background-modifier-border));
  background:color-mix(in srgb, #a8543f 7%, var(--background-primary));
  font-size:10.5px; color:var(--text-muted);
}
.hb-today-section .hb-today-sunk svg{ color:#a8543f; flex-shrink:0; }
.hb-today-section .hb-today-sunk b{ color:#94452f; font-weight:700; font-variant-numeric:tabular-nums; }
/* 今日生长行：有活动就先报生长，存量退到没有活动时 */
.hb-today-section .hb-today-growth span:first-child{ color:var(--text-normal); }

.hb-today-section .hb-today-cards{ display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
.hb-today-section .hb-today-card{
  display:flex; flex-direction:column; gap:5px;
  height:auto !important; min-height:64px;
  padding:10px 12px; border-radius:10px;
  border:1px solid var(--background-modifier-border);
  background:var(--background-primary);
  cursor:pointer; text-align:left; font-size:12px;
  box-shadow:none; white-space:normal;
  transition:border-color 120ms ease, background 120ms ease;
}
.hb-today-section .hb-today-card:hover:not(:disabled){ border-color:var(--hb-apricot, #C9783C); background:color-mix(in srgb, var(--hb-apricot-soft, #F0D9C3) 28%, var(--background-primary)); }
.hb-today-section .hb-today-card:disabled{ opacity:.55; cursor:default; }
.hb-today-section .hb-today-card-top{ display:flex; align-items:center; gap:7px; }
.hb-today-section .hb-today-card-icon{
  width:26px; height:26px; display:grid; place-items:center;
  border-radius:7px; background:color-mix(in srgb, var(--hb-apricot, #C9783C) 11%, var(--background-primary));
  color:var(--hb-sienna, #8C4F28); line-height:1; flex-shrink:0;
}
.hb-today-section .hb-today-card-icon.is-alert{ background:color-mix(in srgb, #a8543f 11%, var(--background-primary)); color:#94452f; }
.hb-today-section .hb-today-card-icon.is-fruit{ background:color-mix(in srgb, #c9a86a 16%, var(--background-primary)); color:#8a6a2c; }
.hb-today-section .hb-today-card-icon.is-frozen{ background:color-mix(in srgb, #8e9a9b 15%, var(--background-primary)); color:#5f7476; }
.hb-today-section .hb-today-card-num{ font-size:21px; font-weight:800; line-height:1; font-variant-numeric:tabular-nums; color:var(--hb-sienna, #8C4F28); }
.hb-today-section .hb-today-card-label{ color:var(--text-muted); font-size:10.5px; line-height:1.35; }
.hb-today-section .hb-today-card-alert{ border-color:color-mix(in srgb, #a8543f 38%, var(--background-modifier-border)); background:color-mix(in srgb, #a8543f 6%, var(--background-primary)); }
.hb-today-section .hb-today-card-fruit{ border-color:color-mix(in srgb, #c9a86a 42%, var(--background-modifier-border)); background:color-mix(in srgb, #c9a86a 7%, var(--background-primary)); }

/* 森林概况行：已学 / 果实 / 冻结 / 成熟度 */
.hb-today-section .hb-today-overview{
  display:flex; flex-wrap:wrap; gap:4px 14px;
  margin-top:8px; padding-top:8px;
  border-top:1px solid color-mix(in srgb, var(--hb-sienna, #8C4F28) 12%, var(--background-modifier-border));
  font-size:10.5px; color:var(--text-muted);
}
.hb-today-section .hb-today-overview-item{ display:inline-flex; align-items:center; gap:4px; min-width:0; }
.hb-today-section .hb-today-overview-item svg{ color:var(--hb-apricot, #C9783C); opacity:.8; flex-shrink:0; }
.hb-today-section .hb-today-overview b{ color:var(--hb-sienna, #8C4F28); font-weight:600; font-variant-numeric:tabular-nums; }

/* === 折叠组（首屏 19→6 之后收纳现有区块用）=== */
.hb-memory-group{ margin-bottom:10px; }
.hb-memory-group-head{ display:flex; align-items:center; gap:6px; padding:8px 10px; border-radius:8px; cursor:pointer; user-select:none; background:var(--background-secondary); font-weight:600; font-size:13px; min-height:44px; height:auto; }
.hb-memory-group-head:focus-visible{ outline:2px solid var(--text-accent); outline-offset:2px; }
.hb-memory-group-title{ flex:1; min-width:0; }
.hb-memory-group-count{ font-size:11px; color:#888; font-weight:400; }
@media (max-width:480px){
  .hb-today-section .hb-today-cards{ grid-template-columns:1fr 1fr; }
  .hb-today-section .hb-today-main{ gap:8px; }
  .hb-today-section .hb-today-start{ width:100%; }
}
@media (max-width:360px){
  .hb-today-section .hb-today-cards{ grid-template-columns:1fr; }
}

/* === 护林员日志 · 瘦身后（§v3）===
   一行四项：状态图标 / 标题 / 主题 / 到期；批量动作下移到分区底部一个按钮。 */
.hb-ranger-log-item-slim{ display:grid; grid-template-columns:auto 1fr; gap:8px; align-items:start; padding:8px 10px; min-height:44px; }
.hb-ranger-log-item-slim .hb-ranger-log-info{ display:flex; flex-direction:column; gap:2px; min-width:0; }
.hb-ranger-log-item-slim .hb-ranger-log-name{ white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hb-ranger-log-item-slim .hb-ranger-log-tree{ font-size:11px; color:#888; }
.hb-ranger-log-item-slim .hb-ranger-log-due{ font-size:11px; }
.hb-ranger-log-batchwater{ display:block; width:100%; margin-top:6px; padding:8px 10px; min-height:44px; border-radius:8px; border:1px solid var(--background-modifier-border); background:var(--background-secondary); cursor:pointer; font-weight:600; font-size:13px; }
.hb-ranger-log-batch:hover{ background:var(--background-modifier-hover); }
@media (max-width:480px){
  .hb-ranger-log-batchwater{ position:sticky; bottom:0; }
}

/* === 复习屏 · 对标一流闪卡（§v3 第 2 刀）===
   卡片细节收进 ⓘ（默认收起）；评分按钮带 1/2/3/4 快捷键提示；成长阶段走头部小角标。 */
.hb-memory-review-meta-wrap{ margin-top:6px; }
.hb-memory-review-info-toggle{ background:transparent; border:1px solid var(--background-modifier-border); border-radius:6px; padding:4px 10px; font-size:12px; cursor:pointer; color:var(--text-muted); min-height:32px; }
.hb-memory-review-info-toggle:hover{ background:var(--background-modifier-hover); }
.hb-memory-review-stage-chip{ display:inline-flex; align-items:center; gap:4px; font-size:11px; padding:1px 6px; border-radius:8px; background:var(--background-modifier-hover); color:var(--text-muted); }
.hb-memory-review-stage-bar{ display:inline-block; width:34px; height:4px; border-radius:999px; background:var(--background-modifier-border); overflow:hidden; }
.hb-memory-review-stage-bar>span{ display:block; height:100%; border-radius:999px; background:var(--interactive-accent); transition:width .2s ease; }
.hb-memory-review-key{ position:absolute; top:3px; right:5px; font-size:10px; opacity:.55; }
.hb-memory-review-btn{ position:relative; }

/* ═══════════ 世界感视觉层 · 记忆森林（2026-12-20 豆包工作）═══════════
   目标：从「填色卡片」升级为有晨雾/林线/年轮/标本卡气质的森林世界；
   中性底色≥65%，暖金/苔绿只做装饰与强调；暗色单独压暗底色并提亮描边。 */
.hb-memory-eco-container{
  --hb-forest-ink:color-mix(in srgb, var(--hb-sienna, #8C4F28) 82%, var(--text-normal));
  --hb-forest-gold:color-mix(in srgb, var(--hb-apricot, #C9783C) 78%, #e8c27a);
  --hb-forest-leaf:#6f8f66;
  --hb-forest-mist:color-mix(in srgb, #cfe0d2 16%, transparent);
  position:relative;
  padding:14px 16px 28px;
  border-radius:16px;
  background:
    radial-gradient(120% 55% at 8% 0%, color-mix(in srgb, var(--hb-forest-gold) 13%, transparent), transparent 62%),
    radial-gradient(90% 46% at 100% 4%, color-mix(in srgb, var(--hb-forest-leaf) 12%, transparent), transparent 66%),
    linear-gradient(180deg, color-mix(in srgb, var(--hb-forest-leaf) 4%, var(--background-primary)) 0%, var(--background-primary) 34%, color-mix(in srgb, var(--hb-sienna, #8C4F28) 3%, var(--background-primary)) 100%);
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--background-modifier-border) 55%, transparent);
}
.theme-dark .hb-memory-eco-container{
  --hb-forest-leaf:#7fa28a;
  background:
    radial-gradient(110% 48% at 10% 0%, color-mix(in srgb, var(--hb-forest-gold) 9%, transparent), transparent 64%),
    radial-gradient(80% 40% at 96% 2%, color-mix(in srgb, #4f8a72 15%, transparent), transparent 68%),
    linear-gradient(180deg, color-mix(in srgb, #22372f 26%, var(--background-primary)) 0%, var(--background-primary) 40%);
}
.hb-memory-eco-container::before{
  content:""; pointer-events:none; position:absolute; inset:0 0 auto 0; height:190px;
  background:radial-gradient(60% 100% at 78% 0%, color-mix(in srgb, var(--hb-forest-gold) 11%, transparent), transparent 70%);
  opacity:.8; z-index:0;
}
.hb-memory-eco-container > *{ position:relative; z-index:1; }

/* 顶栏：林间木牌 + 玻璃纸面 */
.hb-eco-topbar{
  margin:0 0 12px; padding:8px 10px; border-radius:14px;
  border:1px solid color-mix(in srgb, var(--hb-sienna, #8C4F28) 16%, var(--background-modifier-border));
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--hb-forest-gold) 9%, var(--background-secondary)), color-mix(in srgb, var(--hb-forest-leaf) 5%, var(--background-secondary)));
  box-shadow:0 10px 24px -22px color-mix(in srgb, var(--text-normal) 55%, transparent), inset 0 1px 0 color-mix(in srgb, #fff 30%, transparent);
}
.theme-dark .hb-eco-topbar{ box-shadow:0 10px 24px -20px #00000099, inset 0 1px 0 color-mix(in srgb, #fff 5%, transparent); }
.hb-eco-topbar-btn{
  border-radius:10px; border:1px solid transparent; font-weight:600;
  transition:background .16s ease, border-color .16s ease, transform .16s ease, color .16s ease;
}
.hb-eco-topbar-btn:hover{
  background:color-mix(in srgb, var(--hb-forest-gold) 14%, transparent);
  border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 34%, transparent);
  color:var(--hb-forest-ink);
  transform:translateY(-1px);
}
.hb-eco-topbar-btn:focus-visible{ outline:2px solid var(--interactive-accent); outline-offset:2px; }

/* 主英雄卡：晨光林线 + 年轮徽记 */
.hb-review-hero{
  position:relative; overflow:hidden; border-radius:18px;
  padding:20px 22px 18px;
  border:1px solid color-mix(in srgb, var(--hb-sienna, #8C4F28) 17%, var(--background-modifier-border));
  background:
    radial-gradient(70% 130% at 88% -10%, color-mix(in srgb, var(--hb-forest-gold) 26%, transparent), transparent 60%),
    radial-gradient(50% 90% at 6% 110%, color-mix(in srgb, var(--hb-forest-leaf) 18%, transparent), transparent 66%),
    linear-gradient(140deg, color-mix(in srgb, var(--hb-forest-gold) 9%, var(--background-secondary)) 0%, var(--background-secondary) 56%, color-mix(in srgb, var(--hb-forest-leaf) 8%, var(--background-secondary)) 100%);
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, #fff 45%, transparent),
    0 18px 32px -28px color-mix(in srgb, var(--text-normal) 60%, transparent);
}
.theme-dark .hb-review-hero{
  background:
    radial-gradient(70% 130% at 88% -10%, color-mix(in srgb, var(--hb-forest-gold) 16%, transparent), transparent 60%),
    radial-gradient(50% 90% at 6% 110%, color-mix(in srgb, #4f8a72 24%, transparent), transparent 66%),
    linear-gradient(140deg, color-mix(in srgb, #2a3a33 55%, var(--background-secondary)) 0%, var(--background-secondary) 100%);
  box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 6%, transparent), 0 18px 34px -26px #000000cc;
}
.hb-review-hero::before{
  content:""; pointer-events:none; position:absolute; right:-14px; bottom:-8px; width:230px; height:120px; opacity:.42;
  background:linear-gradient(180deg, color-mix(in srgb, var(--hb-forest-gold) 55%, transparent), color-mix(in srgb, var(--hb-sienna, #8C4F28) 42%, transparent));
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 120'%3E%3Cpath d='M0 120V86l18-14 10 8 16-30 14 24 10-8 16 22 12-44 14 30 12-12 18 34 14-22 16 26 12-10 16 18 14-26 16 30 10-8v34z'/%3E%3C/svg%3E") center/contain no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 120'%3E%3Cpath d='M0 120V86l18-14 10 8 16-30 14 24 10-8 16 22 12-44 14 30 12-12 18 34 14-22 16 26 12-10 16 18 14-26 16 30 10-8v34z'/%3E%3C/svg%3E") center/contain no-repeat;
}
.hb-review-hero::after{
  content:""; pointer-events:none; position:absolute; left:0; right:0; bottom:0; height:46%;
  background:linear-gradient(180deg, transparent, color-mix(in srgb, var(--hb-forest-leaf) 9%, transparent));
}
.hb-review-hero > :not(.hb-review-hero-art){ position:relative; z-index:1; }
.hb-review-hero-eyebrow{
  display:inline-flex; align-items:center; gap:6px; letter-spacing:.14em; text-transform:uppercase;
  font-size:10.5px; font-weight:700; color:var(--hb-forest-ink);
  padding:3px 10px; border-radius:999px; margin-bottom:6px;
  border:1px solid color-mix(in srgb, var(--hb-apricot, #C9783C) 32%, transparent);
  background:color-mix(in srgb, var(--hb-forest-gold) 12%, transparent);
}
.hb-review-hero-title{
  font-family:var(--wb-f-serif, Georgia, serif); letter-spacing:.03em;
  font-size:28px; line-height:1.2; margin:0;
  color:color-mix(in srgb, var(--text-normal) 92%, var(--hb-sienna, #8C4F28));
}
.hb-review-hero-sub{ margin:6px 0 0; color:var(--text-muted); font-size:12.5px; line-height:1.6; max-width:62ch; }
.hb-review-hero-meta{ margin-top:0; display:flex; flex-wrap:nowrap; gap:16px; padding-left:16px; }
.hb-review-hero-meta > *{
  padding:0; border-radius:0; border:none; background:none; font-size:11px;
  font-variant-numeric:tabular-nums;
}
.hb-review-hero-art{ filter:drop-shadow(0 6px 14px color-mix(in srgb, var(--hb-sienna, #8C4F28) 28%, transparent)); }

/* 今天主卡 + 指标卡：像林间告示牌与种子瓶 */
.hb-today-section .hb-today-main{
  position:relative; overflow:hidden; border-radius:16px;
  border:1px solid color-mix(in srgb, var(--hb-apricot, #C9783C) 30%, var(--background-modifier-border));
  background:
    radial-gradient(80% 120% at 100% 0%, color-mix(in srgb, var(--hb-forest-gold) 20%, transparent), transparent 64%),
    linear-gradient(135deg, color-mix(in srgb, var(--hb-sienna, #8C4F28) 10%, var(--background-secondary)), var(--background-secondary));
  box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 40%, transparent), 0 14px 26px -24px color-mix(in srgb, var(--hb-sienna, #8C4F28) 70%, transparent);
}
.theme-dark .hb-today-section .hb-today-main{
  background:
    radial-gradient(80% 120% at 100% 0%, color-mix(in srgb, var(--hb-forest-gold) 13%, transparent), transparent 64%),
    linear-gradient(135deg, color-mix(in srgb, #3a2b22 40%, var(--background-secondary)), var(--background-secondary));
}
.hb-today-section .hb-today-main::after{
  content:""; position:absolute; right:-26px; top:-30px; width:130px; height:130px; border-radius:50%;
  border:1px dashed color-mix(in srgb, var(--hb-forest-gold) 36%, transparent);
  box-shadow:0 0 0 14px color-mix(in srgb, var(--hb-forest-gold) 5%, transparent), inset 0 0 0 18px color-mix(in srgb, var(--hb-forest-gold) 4%, transparent);
  pointer-events:none;
}
.hb-today-section .hb-today-cards{ gap:10px; }
.hb-today-section .hb-today-card{
  position:relative; overflow:hidden; border-radius:14px;
  background:linear-gradient(165deg, color-mix(in srgb, var(--background-secondary) 92%, var(--hb-forest-gold) 8%), var(--background-secondary));
  border:1px solid color-mix(in srgb, var(--background-modifier-border) 86%, var(--hb-sienna, #8C4F28));
  box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 32%, transparent), 0 8px 18px -18px color-mix(in srgb, var(--text-normal) 55%, transparent);
  transition:transform .16s ease, box-shadow .16s ease, border-color .16s ease;
}
.theme-dark .hb-today-section .hb-today-card{ box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 5%, transparent), 0 8px 18px -16px #000000bb; }
.hb-today-section .hb-today-card::before{
  content:""; position:absolute; inset:0 auto 0 0; width:3px; border-radius:3px;
  background:linear-gradient(180deg, var(--hb-forest-gold), transparent 92%); opacity:.75;
}
.hb-today-section .hb-today-card:hover{ transform:translateY(-2px); border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 45%, var(--background-modifier-border)); box-shadow:0 12px 24px -20px color-mix(in srgb, var(--hb-sienna, #8C4F28) 75%, transparent); }
.hb-today-section .hb-today-main b,
.hb-today-section .hb-today-card b{ font-variant-numeric:tabular-nums; }
.hb-today-section .hb-today-start,
.hb-memory-review-btn{
  background-image:linear-gradient(180deg, color-mix(in srgb, #fff 22%, var(--hb-apricot, #C9783C)), color-mix(in srgb, var(--hb-sienna, #8C4F28) 76%, var(--hb-apricot, #C9783C)));
  border:1px solid color-mix(in srgb, var(--hb-sienna, #8C4F28) 55%, transparent);
  box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 35%, transparent), 0 8px 18px -12px color-mix(in srgb, var(--hb-sienna, #8C4F28) 75%, transparent);
  transition:transform .15s ease, filter .15s ease, box-shadow .15s ease;
}
.hb-today-section .hb-today-start:hover,
.hb-memory-review-btn:hover{ transform:translateY(-1px); filter:brightness(1.05); }
.hb-today-section .hb-today-start:active,
.hb-memory-review-btn:active{ transform:scale(.98); }

/* 分区卡：标本纸 + 顶部叶脉细线 + 左侧种子色条 */
.hb-memory-primary-card{
  position:relative; overflow:hidden; border-radius:16px; padding:16px 18px 16px 20px;
  border:1px solid color-mix(in srgb, var(--background-modifier-border) 84%, var(--hb-sienna, #8C4F28));
  background:
    linear-gradient(180deg, color-mix(in srgb, #fff 3%, transparent), transparent 38%),
    color-mix(in srgb, var(--background-secondary) 96%, var(--hb-forest-gold) 4%);
  box-shadow:0 10px 24px -24px color-mix(in srgb, var(--text-normal) 65%, transparent), inset 0 1px 0 color-mix(in srgb, #fff 30%, transparent);
  transition:border-color .18s ease, box-shadow .18s ease;
}
.theme-dark .hb-memory-primary-card{ box-shadow:0 12px 26px -22px #000000bb, inset 0 1px 0 color-mix(in srgb, #fff 5%, transparent); }
.hb-memory-primary-card::before{
  content:""; position:absolute; inset:0 auto 0 0; width:4px;
  background:linear-gradient(180deg, var(--hb-forest-gold), color-mix(in srgb, var(--hb-forest-leaf) 70%, transparent));
}
.hb-memory-primary-card::after{
  content:""; pointer-events:none; position:absolute; right:14px; top:12px; width:96px; height:52px; opacity:.16;
  background:linear-gradient(135deg, var(--hb-forest-gold), transparent 78%);
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 52'%3E%3Cpath d='M4 44C26 40 44 26 58 6c-2 20-16 36-38 42M30 35c10-2 18-8 24-18' fill='none' stroke='%23000' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E") center/contain no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 52'%3E%3Cpath d='M4 44C26 40 44 26 58 6c-2 20-16 36-38 42M30 35c10-2 18-8 24-18' fill='none' stroke='%23000' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E") center/contain no-repeat;
}
.hb-memory-primary-card:hover{ border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 44%, var(--background-modifier-border)); }
.hb-memory-primary-card.hb-memory-leaves-card::before{ background:linear-gradient(180deg, #d8b46a, color-mix(in srgb, #d8b46a 30%, transparent)); }
.hb-memory-primary-card.hb-memory-overdue-card::before{ background:linear-gradient(180deg, #c08a45, color-mix(in srgb, #c08a45 28%, transparent)); }
.hb-memory-primary-card.hb-memory-swamp-card::before{ background:linear-gradient(180deg, #84a06a, color-mix(in srgb, #84a06a 28%, transparent)); }
.hb-memory-primary-card.hb-memory-forest-card::before{ background:linear-gradient(180deg, #7fa28a, color-mix(in srgb, #7fa28a 28%, transparent)); }
.hb-memory-section-header{ gap:10px; padding-bottom:10px; margin-bottom:12px; border-bottom:1px dashed color-mix(in srgb, var(--hb-sienna, #8C4F28) 18%, var(--background-modifier-border)); }
.hb-memory-section-title{ display:inline-flex; align-items:center; gap:8px; font-family:var(--wb-f-serif, Georgia, serif); letter-spacing:.02em; font-size:15px; color:color-mix(in srgb, var(--text-normal) 90%, var(--hb-sienna, #8C4F28)); }
.hb-memory-section-title > svg, .hb-memory-section-title > .svg-icon{
  width:26px; height:26px; padding:6px; border-radius:9px; box-sizing:border-box;
  color:var(--hb-forest-ink); background:color-mix(in srgb, var(--hb-forest-gold) 14%, transparent);
  border:1px solid color-mix(in srgb, var(--hb-apricot, #C9783C) 24%, transparent);
}
.hb-memory-section-btn{
  border-radius:999px; padding:5px 12px; font-size:11px; font-weight:650;
  border:1px solid color-mix(in srgb, var(--hb-apricot, #C9783C) 24%, var(--background-modifier-border));
  background:color-mix(in srgb, var(--background-primary) 62%, transparent);
  color:var(--text-muted); min-height:30px;
  transition:background .15s ease, border-color .15s ease, color .15s ease, transform .15s ease;
}
.hb-memory-section-btn:hover{ transform:translateY(-1px); color:var(--hb-forest-ink); background:color-mix(in srgb, var(--hb-forest-gold) 13%, transparent); border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 48%, transparent); }
.hb-memory-section-btn:active{ transform:scale(.97); }
.hb-memory-section-btn:focus-visible{ outline:2px solid var(--interactive-accent); outline-offset:2px; }

/* 统一三行卡 EcoCardRow（原样式缺失兜底 + 标本卡质感） */
.hb-eco-row-list{ display:flex; flex-direction:column; gap:8px; }
.hb-eco-row{
  position:relative; display:flex; flex-direction:column; gap:4px;
  padding:11px 13px 11px 16px; border-radius:12px;
  border:1px solid color-mix(in srgb, var(--background-modifier-border) 88%, var(--hb-sienna, #8C4F28));
  background:
    linear-gradient(180deg, color-mix(in srgb, #fff 3%, transparent), transparent 42%),
    color-mix(in srgb, var(--background-primary) 72%, var(--background-secondary));
  box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 26%, transparent), 0 6px 14px -16px color-mix(in srgb, var(--text-normal) 55%, transparent);
  transition:transform .15s ease, border-color .15s ease, box-shadow .15s ease, background .15s ease;
}
.theme-dark .hb-eco-row{ box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 5%, transparent), 0 6px 14px -14px #000000aa; }
.hb-eco-row::before{
  content:""; position:absolute; left:0; top:10px; bottom:10px; width:3px; border-radius:0 3px 3px 0;
  background:linear-gradient(180deg, var(--hb-forest-gold), color-mix(in srgb, var(--hb-forest-leaf) 70%, transparent));
  opacity:.8;
}
.hb-eco-row.is-clickable{ cursor:pointer; }
.hb-eco-row.is-clickable:hover{
  transform:translateY(-1px);
  border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 48%, var(--background-modifier-border));
  background:linear-gradient(180deg, color-mix(in srgb, var(--hb-forest-gold) 8%, transparent), transparent 60%), color-mix(in srgb, var(--background-primary) 62%, var(--background-secondary));
  box-shadow:0 10px 20px -18px color-mix(in srgb, var(--hb-sienna, #8C4F28) 80%, transparent);
}
.hb-eco-row.is-clickable:focus-visible{ outline:2px solid var(--interactive-accent); outline-offset:2px; }
.hb-eco-row-head{ display:flex; align-items:center; gap:6px; min-width:0; }
.hb-eco-row-badge{
  display:inline-flex; align-items:center; gap:4px; padding:1px 9px; border-radius:999px;
  font-size:10.5px; font-weight:700; letter-spacing:.02em; border:1px solid color-mix(in srgb, currentColor 28%, transparent); white-space:nowrap; line-height:1.65;
}
.hb-eco-row-meta{ flex:1 1 auto; min-width:0; font-size:11px; color:var(--text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.hb-eco-row-meta::before{ content:"· "; opacity:.6; }
.hb-eco-row-more{
  flex:none; width:28px; height:28px; margin-left:auto; padding:0; display:inline-flex; align-items:center; justify-content:center;
  border:1px solid transparent; border-radius:8px; background:transparent; color:var(--text-muted); font-size:15px; line-height:1; cursor:pointer;
  transition:background .14s ease, color .14s ease, border-color .14s ease;
}
.hb-eco-row-more:hover{ background:color-mix(in srgb, var(--hb-forest-gold) 14%, transparent); border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 30%, transparent); color:var(--hb-forest-ink); }
.hb-eco-row-more:focus-visible{ outline:2px solid var(--interactive-accent); outline-offset:1px; }
.hb-eco-row-title{ font-size:13.5px; font-weight:650; color:var(--text-normal); line-height:1.55; word-break:break-word; overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.hb-eco-row-hint{ font-size:11px; color:var(--text-muted); line-height:1.4; }
.hb-eco-row-foot{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:2px; }
.hb-eco-row-strength{ display:inline-flex; align-items:center; gap:5px; font-size:11px; color:var(--text-muted); font-variant-numeric:tabular-nums; }
.hb-eco-row-strength::before{ content:"🌿"; font-size:10px; filter:saturate(.75); }
.hb-eco-row-risk{ margin-left:auto; font-size:11px; padding:1px 9px; border-radius:999px; border:1px solid currentColor; white-space:nowrap; line-height:1.55; }

/* 折叠组头：土路木牌 */
.hb-memory-group-head{
  border-radius:12px; border:1px solid color-mix(in srgb, var(--hb-apricot, #C9783C) 20%, var(--background-modifier-border));
  background:linear-gradient(90deg, color-mix(in srgb, var(--hb-forest-gold) 12%, var(--background-secondary)), var(--background-secondary) 58%);
  font-family:var(--wb-f-serif, Georgia, serif); letter-spacing:.02em;
  box-shadow:inset 3px 0 0 color-mix(in srgb, var(--hb-apricot, #C9783C) 72%, transparent);
  transition:border-color .16s ease, background .16s ease;
}
.hb-memory-group-head:hover{ border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 48%, var(--background-modifier-border)); }
.hb-memory-empty-list{
  border:1px dashed color-mix(in srgb, var(--hb-apricot, #C9783C) 32%, var(--background-modifier-border));
  border-radius:14px;
  background:repeating-linear-gradient(135deg, color-mix(in srgb, var(--hb-forest-gold) 4%, transparent) 0 10px, transparent 10px 20px);
}
.hb-memory-empty-icon{
  width:38px; height:38px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center;
  color:var(--hb-forest-ink); background:color-mix(in srgb, var(--hb-forest-gold) 14%, transparent);
  border:1px dashed color-mix(in srgb, var(--hb-apricot, #C9783C) 40%, transparent);
}

/* 复习模式九宫格 & 统计/森林区域 */
.hb-review-mode-grid{ gap:10px; }
.hb-review-mode-grid .hb-memory-review-btn{
  border-radius:14px; border:1px solid color-mix(in srgb, var(--background-modifier-border) 86%, var(--hb-sienna, #8C4F28));
  background-image:linear-gradient(155deg, color-mix(in srgb, var(--hb-forest-gold) 7%, var(--background-secondary)), var(--background-secondary));
  box-shadow:inset 0 1px 0 color-mix(in srgb, #fff 26%, transparent), 0 8px 16px -18px color-mix(in srgb, var(--text-normal) 55%, transparent);
  color:var(--text-normal); transition:transform .15s ease, border-color .15s ease, box-shadow .15s ease;
}
.hb-review-mode-grid .hb-memory-review-btn:hover{
  transform:translateY(-2px); border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 50%, var(--background-modifier-border));
  box-shadow:0 12px 22px -18px color-mix(in srgb, var(--hb-sienna, #8C4F28) 75%, transparent);
}
.hb-memory-tree-grid{ gap:10px; }
.hb-memory-tree-summary, .hb-memory-forest-card .hb-memory-tree-grid > *{
  border-radius:12px; border:1px solid color-mix(in srgb, var(--background-modifier-border) 86%, var(--hb-forest-leaf));
  background:linear-gradient(160deg, color-mix(in srgb, var(--hb-forest-leaf) 8%, var(--background-secondary)), var(--background-secondary));
}
.hb-memory-forest-card .hb-memory-tree-grid > *{ transition:transform .15s ease, border-color .15s ease; }
.hb-memory-forest-card .hb-memory-tree-grid > *:hover{ transform:translateY(-2px); border-color:color-mix(in srgb, var(--hb-forest-leaf) 55%, var(--background-modifier-border)); }

/* 分区导览：今日 / 复习台 / 今日待复习 / 我的森林 一键直达 */
.hb-eco-zonemap{
  display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:8px;
  margin:0 0 10px;
}
.hb-eco-zone-btn{
  display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:5px;
  min-height:44px; padding:8px 8px; border-radius:12px; cursor:pointer;
  border:1px solid color-mix(in srgb, var(--hb-forest-leaf, #4f8a72) 24%, var(--background-modifier-border));
  background:linear-gradient(180deg, color-mix(in srgb, var(--hb-forest-leaf, #4f8a72) 7%, var(--background-secondary)), var(--background-secondary));
  color:var(--text-normal); font-size:12px; font-weight:600; line-height:1.25;
  box-shadow:inset 0 1px 0 rgba(255,250,240,.22), 0 3px 8px -6px color-mix(in srgb, var(--hb-forest-ink, #2e3b31) 55%, transparent);
  transition:transform .15s ease, border-color .15s ease, box-shadow .15s ease;
}
.hb-eco-zone-btn svg{ color:var(--hb-forest-ink, #2e3b31); flex-shrink:0; }
.hb-eco-zone-btn b{
  padding:0 6px; border-radius:999px; font-size:10px; line-height:16px;
  background:color-mix(in srgb, var(--hb-apricot, #C9783C) 18%, transparent);
  color:var(--hb-sienna, #8C4F28); font-variant-numeric:tabular-nums;
}
.hb-eco-zone-btn em{ font-style:normal; font-size:10px; font-weight:500; color:var(--text-muted); flex-basis:100%; text-align:center; margin-top:-2px; }
.hb-eco-zone-btn:hover{
  transform:translateY(-2px);
  border-color:color-mix(in srgb, var(--hb-apricot, #C9783C) 55%, var(--background-modifier-border));
  box-shadow:inset 0 1px 0 rgba(255,250,240,.26), 0 10px 18px -14px color-mix(in srgb, var(--hb-sienna, #8C4F28) 70%, transparent);
}
.hb-eco-zone-btn:focus-visible{ outline:2px solid var(--hb-apricot, #C9783C); outline-offset:2px; }
body.theme-dark .hb-eco-zone-btn{ box-shadow:inset 0 1px 0 rgba(255,250,240,.06), 0 4px 10px -8px rgba(0,0,0,.7); }
body.theme-dark .hb-eco-zone-btn svg{ color:var(--hb-forest-gold, #d3a15f); }

@media (max-width:640px){
  .hb-memory-eco-container{ padding:10px 10px 24px; border-radius:12px; }
  .hb-eco-zonemap{ grid-template-columns:repeat(2, minmax(0, 1fr)); }
  .hb-eco-zone-btn em{ display:none; }
  .hb-review-hero{ padding:16px 14px 14px; border-radius:15px; }
  .hb-review-hero-title{ font-size:23px; }
  .hb-review-hero::before{ width:160px; height:86px; opacity:.3; }
  .hb-memory-primary-card{ padding:13px 12px 13px 15px; border-radius:14px; }
  .hb-memory-section-title{ font-size:14px; }
  .hb-eco-row{ padding:10px 10px 10px 14px; }
}
@media (prefers-reduced-motion:reduce){
  .hb-memory-eco-container *, .hb-eco-row, .hb-memory-section-btn, .hb-review-mode-grid .hb-memory-review-btn{ transition:none; }
  .hb-eco-row.is-clickable:hover, .hb-today-section .hb-today-card:hover, .hb-review-mode-grid .hb-memory-review-btn:hover, .hb-memory-forest-card .hb-memory-tree-grid > *:hover{ transform:none; }
}
`

// 2026-12-06 · P6-f（02-5）：调用点是 EcoCard 的三个子组件**渲染函数体**，每张卡、
// 每次重渲染（悬停 / 展开 / 动画）都会进来一次。上一版虽已不再无条件重写，但每次仍做
// document.getElementById + 约 1000 行字符串比较。这里用「节点引用 + 字符串同一性」做 O(1) 短路：
// 样式是模块常量，同一性成立即代表内容没变；节点被卸载摘掉时 isConnected 为 false，
// 会自动回落到查找/重建，热更新（新模块实例）也能正常换样式。
let injectedEl: HTMLStyleElement | null = null
let injectedCSS: string | null = null

export function injectEcoStyles(): void {
  if (typeof document === 'undefined') return
  if (injectedEl && injectedEl.isConnected && injectedCSS === CSS) return

  let el: HTMLStyleElement | null =
    injectedEl && injectedEl.isConnected ? injectedEl : (document.getElementById(STYLE_ID) as HTMLStyleElement | null)

  if (el) {
    if (el.textContent !== CSS) el.textContent = CSS
  } else {
    el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = CSS
    document.head.appendChild(el)
  }

  injectedEl = el
  injectedCSS = CSS
}
