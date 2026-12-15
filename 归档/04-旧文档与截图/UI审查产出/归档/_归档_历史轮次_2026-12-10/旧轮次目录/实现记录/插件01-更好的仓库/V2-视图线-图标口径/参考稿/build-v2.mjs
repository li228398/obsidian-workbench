// V2 参考稿：视图线 · 彩色线性图标（暂存区 / 变动面板 / 阅读画像）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:24px;background:#EEF1E2;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  --bg:#F8F4E9;--card:#EAF0E1;--paper:#FCFAF3;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;
  --moss:#5E8C5C;--moss-text:#4E6B49;--amber:#A9781F;--amber-text:#7E5E20;--sediment:#8A7233;--sediment-text:#877038;--danger:#B4534B}
 h1{font-size:15px;color:var(--ink);margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px}
 .sec{width:1080px;margin-bottom:20px}
 .sec>.cap{font-size:11px;color:#6A7563;margin:0 0 7px 2px}
 .sec>.cap b{color:var(--ink)}
 .pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
 .panel{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;
  box-shadow:0 1px 2px rgba(47,58,44,.07),0 10px 26px -10px rgba(47,58,44,.18),inset 0 1px 0 rgba(255,255,255,.6)}
 .tag{display:inline-block;font-size:10px;letter-spacing:.05em;color:var(--muted);border:1px solid var(--line);
  border-radius:999px;padding:1px 7px;background:var(--paper);margin-bottom:10px}
 .tag.after{color:#4F6B41;border-color:#B7C8A6;background:#F2F6EA}
 .grp{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--ink);margin-bottom:6px}
 .ico{display:inline-flex;align-items:center;color:var(--muted);padding:2px;border-radius:4px;background:color-mix(in srgb,currentColor 12%,transparent)}
 .ico svg{width:13px;height:13px}
 .grow{color:var(--moss-text)} .warm{color:var(--amber-text)} .calm{color:var(--sediment-text)} .mute{color:var(--muted)}
 .row{display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px dashed #E1E7D6;font-size:12px;color:var(--muted)}
 .row:last-child{border-bottom:none}
 .row .t{color:var(--ink);flex:1}
 .row .d{font-size:10px;color:var(--faint)}
 .chips{display:flex;flex-wrap:wrap;gap:4px}
 .chip{display:inline-flex;align-items:center;gap:4px;font-size:11px;border-radius:999px;padding:2px 8px;
  border:1px solid rgba(126,134,112,.3);color:var(--ink);line-height:1.35}
 .chip.warn{border-color:rgba(185,138,46,.45);background:rgba(185,138,46,.09)}
 .chip .ico{display:inline-flex;align-items:center;padding:2px;border-radius:999px;background:color-mix(in srgb,currentColor 12%,transparent)}
 .chip .ico svg{width:12px;height:12px}
 .sub{font-size:12px;color:var(--ink);font-weight:600;margin:0 0 6px}
 .fbar{display:flex;align-items:center;gap:6px;padding:6px;border:1px solid var(--line);border-radius:8px;background:var(--paper)}
 .seg{font-size:12px;padding:3px 9px;border-radius:6px;color:var(--muted)}
 .seg.on{background:var(--moss);color:#fff;font-weight:600}
 .clear{display:inline-flex;align-items:center;gap:4px;font-size:12px;padding:4px 9px;border-radius:6px;
  border:1px solid var(--line);background:transparent;color:var(--faint);line-height:1.35}
 .clear .ico svg{width:12px;height:12px}
 .fc{margin-left:auto;font-size:12px;color:var(--faint);font-variant-numeric:tabular-nums}
`;

const I = {
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
  flame: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2c1.2 3.6 4 5.4 4 9a4 4 0 0 1-8 0c0-1.9.8-3 1.8-4 .2 1.8 1.9 2 1.9.2 0-2-1-3.2.3-5.2z"/></svg>',
  sprout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 21V10"/><path d="M12 10c0-4-3-6-7-6 0 4 3 6 7 6z"/><path d="M12 13c0-3 3-5 7-5 0 3-3 5-7 5z"/></svg>',
  pkg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};

const secStaging = `
 <div class="sec">
  <p class="cap">① 暂存区 · 分组标题：<b>emoji → 彩色线性图标</b>（新增绿 / 修改琥珀 / 改名砂 / 已删除灰）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前（emoji）</span>
    <div class="grp">✂️ 新增（12）</div>
    <div class="row"><span class="t">地质章节初稿</span><span class="d">今天 09:12</span></div>
    <div class="grp" style="margin-top:8px">✏️ 修改（7）</div>
    <div class="row"><span class="t">水系与台地的关系</span><span class="d">昨天 21:40</span></div>
    <div class="grp" style="margin-top:8px">⇄ 改名（2）</div>
    <div class="grp" style="margin-top:8px">🗑 已删除（4）</div>
   </div>
   <div class="panel"><span class="tag after">改后（彩色线性）</span>
    <div class="grp"><span class="ico grow">${I.plus}</span>新增（12）</div>
    <div class="row"><span class="t">地质章节初稿</span><span class="d">今天 09:12</span></div>
    <div class="grp" style="margin-top:8px"><span class="ico warm">${I.pencil}</span>修改（7）</div>
    <div class="row"><span class="t">水系与台地的关系</span><span class="d">昨天 21:40</span></div>
    <div class="grp" style="margin-top:8px"><span class="ico calm">${I.swap}</span>改名（2）</div>
    <div class="grp" style="margin-top:8px"><span class="ico mute">${I.trash}</span>已删除（4）</div>
   </div>
  </div>
 </div>`;

const secChips = `
 <div class="sec">
  <p class="cap">② 变动面板 · 状态提醒：<b>五颗 emoji 换彩色线性图标</b>（连续记录琥珀 / 生长绿 / 待提交琥珀 / 新变动绿）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前（emoji）</span>
    <div class="sub">状态提醒</div>
    <div class="chips">
     <span class="chip">🔥 连续 17 天</span>
     <span class="chip warn">📦 3 个待提交</span>
     <span class="chip">🆕 自打开 9 条新变动</span>
     <span class="chip">🌱 今天动笔重建连续记录</span>
    </div>
   </div>
   <div class="panel"><span class="tag after">改后（彩色线性）</span>
    <div class="sub">状态提醒</div>
    <div class="chips">
     <span class="chip"><span class="ico warm">${I.flame}</span>连续 17 天</span>
     <span class="chip warn"><span class="ico warm">${I.pkg}</span>3 个待提交</span>
     <span class="chip"><span class="ico grow">${I.spark}</span>自打开 9 条新变动</span>
     <span class="chip"><span class="ico grow">${I.sprout}</span>今天动笔重建连续记录</span>
    </div>
   </div>
  </div>
 </div>`;

const secClear = `
 <div class="sec">
  <p class="cap">③ 阅读画像 · 筛选条：<b>「✕ 清除」→ x 图标 + 文字</b>（中性动作，不抢语义色）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span>
    <div class="fbar">
     <span class="seg on">全部</span><span class="seg">在读</span><span class="seg">已读</span>
     <span class="clear">✕ 清除</span><span class="fc">筛出 42 / 118 篇</span>
    </div>
   </div>
   <div class="panel"><span class="tag after">改后</span>
    <div class="fbar">
     <span class="seg on">全部</span><span class="seg">在读</span><span class="seg">已读</span>
     <span class="clear"><span class="ico">${I.x}</span>清除</span><span class="fc">筛出 42 / 118 篇</span>
    </div>
   </div>
  </div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V2 · 视图线彩色线性图标（3 个视图）</h1>
 <p class="lead">同一批改动：视图正文里的 emoji / 全角字符换 lucide 线性图标，并按 01 的春季语义上色（不铺底、不上大色块）。</p>
 ${secStaging}${secChips}${secClear}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v2-icons.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v2-icons.html'));
