// V4 参考稿：标签树 meta / 读书日历 chip 与完成勾 / 移动端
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
  --moss:#5E8C5C;--moss-text:#4E6B49;--amber:#A9781F;--sediment:#8A7233}
 h1{font-size:15px;color:var(--ink);margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px}
 .sec{width:1080px;margin-bottom:20px}
 .sec>.cap{font-size:11px;color:#6A7563;margin:0 0 7px 2px}
 .sec>.cap b{color:var(--ink)}
 .pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
 .panel{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;
  box-shadow:0 1px 2px rgba(47,58,44,.07),0 10px 26px -10px rgba(47,58,44,.18),inset 0 1px 0 rgba(255,255,255,.6)}
 .tag{display:inline-block;font-size:10px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:1px 7px;background:var(--paper);margin-bottom:10px}
 .tag.after{color:#4F6B41;border-color:#B7C8A6;background:#F2F6EA}
 .ico{display:inline-flex;align-items:center;color:var(--muted)}
 .ico svg{width:11px;height:11px}
 .calm{color:var(--sediment)}
 .meta{display:flex;flex-wrap:wrap;gap:4px 8px;font-size:11px;color:var(--muted);margin-top:3px}
 .meta span{display:inline-flex;align-items:center;gap:2px}
 .pos{color:#4E7A4C} .neg{color:#A6693F}
 .row{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink);padding:6px 0}
 .row .name{flex:1}
 .row .n{font-size:10px;color:var(--faint);border:1px solid var(--line);border-radius:999px;padding:0 7px;background:var(--paper)}
 .hdr{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
 .chip{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;
  background:color-mix(in srgb,var(--moss) 18%,transparent);color:var(--moss-text);border:1px solid color-mix(in srgb,var(--moss) 50%,transparent)}
 .chip .ico svg{width:11px;height:11px}
 .nav{font-size:11px;padding:2px 8px;border:1px solid var(--line);border-radius:4px;color:var(--muted);min-width:44px;text-align:center}
 .grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:2px;margin-top:8px}
 .cell{position:relative;min-height:46px;border:1px solid var(--line);border-radius:4px;background:var(--paper);padding:3px 4px;font-size:10px;color:var(--faint)}
 .cell.has{background:color-mix(in srgb,var(--moss) 16%,var(--paper));color:var(--ink)}
 .mark{position:absolute;top:3px;left:4px;font-size:10px;font-weight:700;line-height:1;color:var(--moss-text);display:inline-flex}
 .mark svg{width:10px;height:10px}
 .phone{width:390px;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:12px;box-shadow:0 8px 24px -12px rgba(47,58,44,.35)}
 .phone .hdr{gap:6px}
 .clamp{max-width:46vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;vertical-align:bottom}
 .overflow{white-space:nowrap;color:#B4534B;font-size:10px;margin-top:4px}
`;

const I = {
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M19 12l-7 7-7-7"/></svg>',
  swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M20 6 9 17l-5-5"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  chevRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
};

const secTag = `
 <div class="sec">
  <p class="cap">① 标签树 · 汇总行：<b>✍ 与 ▲/▼ 换 pen-line / arrow-up·down</b>（语义色：字数砂、净增绿、净减赭）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span>
    <div class="row"><span class="name">未挂标签的笔记</span><span class="n">18</span></div>
    <div class="meta"><span>✍ 12,480</span><span class="pos">▲ 320</span></div>
   </div>
   <div class="panel"><span class="tag after">改后</span>
    <div class="row"><span class="name">未挂标签的笔记</span><span class="n">18</span></div>
    <div class="meta"><span><span class="ico calm">${I.pen}</span>12,480</span><span class="pos"><span class="ico" style="color:#4E7A4C">${I.up}</span>320</span></div>
   </div>
  </div>
 </div>`;

const secCal = `
 <div class="sec">
  <p class="cap">② 变动日历 · 卡头动作条：<b>setIcon 曾把「回到本周」的文字吞掉</b>（按钮变纯图标且无 aria-label）；折叠键「▸ 展开 / ▾ 收起」也换 chevron</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span>
    <div class="hdr">
     <span class="nav">‹</span><span class="nav" style="min-width:auto">今天</span><span class="nav">按月 · 按年 · 回廊</span>
     <span class="nav" style="min-width:auto;color:#B4534B">◀ 只有图标</span>
     <span class="nav" style="min-width:auto">▸ 展开</span>
    </div>
    <div class="overflow">「回到本周」文字被 setIcon 清空，只剩一个日历图标，读屏也读不出</div>
   </div>
   <div class="panel"><span class="tag after">改后</span>
    <div class="hdr">
     <span class="nav">‹</span><span class="nav" style="min-width:auto">今天</span><span class="nav">按月 · 按年 · 回廊</span>
     <span class="nav" style="min-width:auto;display:inline-flex;align-items:center;gap:4px"><span class="ico">${I.cal}</span>回到本周</span>
     <span class="nav" style="min-width:auto;display:inline-flex;align-items:center;gap:4px"><span class="ico">${I.chevRight}</span>展开</span>
    </div>
    <div class="overflow" style="color:#4E7A4C">图标与文字并存，按钮带 aria-label / title；翻页键按「上一月 / 下一年」说人话</div>
   </div>
  </div>
 </div>`;

const secRc = `
 <div class="sec">
  <p class="cap">③ 读书日历 · 口径 chip 与完成勾：<b>「⇄」→ arrow-left-right、「✓」→ check</b></p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span>
    <div class="hdr"><span class="chip">全部 · 当天 ⇄</span><span class="nav">‹</span><span class="nav">9月</span><span class="nav">›</span></div>
    <div class="grid">
     <div class="cell has">1<span class="mark">✓</span></div><div class="cell has">2</div><div class="cell">3</div><div class="cell has">4</div><div class="cell">5</div><div class="cell">6</div><div class="cell">7</div>
    </div>
   </div>
   <div class="panel"><span class="tag after">改后</span>
    <div class="hdr"><span class="chip">全部 · 当天<span class="ico">${I.swap}</span></span><span class="nav">‹</span><span class="nav">9月</span><span class="nav">›</span></div>
    <div class="grid">
     <div class="cell has">1<span class="mark">${I.check}</span></div><div class="cell has">2</div><div class="cell">3</div><div class="cell has">4</div><div class="cell">5</div><div class="cell">6</div><div class="cell">7</div>
    </div>
   </div>
  </div>
 </div>`;

const secMobile = `
 <div class="sec">
  <p class="cap">④ 移动端 390px：<b>口径 chip 限宽 46vw + 省略号</b>（长口径先让位给月份导航，不再无限占位）</p>
  <div class="pair" style="grid-template-columns:390px 390px">
   <div class="phone"><span class="tag">改前</span>
    <div class="hdr"><span class="chip">已完成 · 全库 ⇄</span><span class="nav">‹</span><span class="nav">9月</span><span class="nav">›</span></div>
    <div class="overflow">chip 不限宽：长口径先占满一行</div>
   </div>
   <div class="phone"><span class="tag after">改后</span>
    <div class="hdr"><span class="chip"><span class="clamp">已完成 · 全库</span><span class="ico">${I.swap}</span></span><span class="nav">‹</span><span class="nav">9月</span><span class="nav">›</span></div>
    <div class="overflow" style="color:#4E7A4C">chip 限宽：超长省略，导航留在原位</div>
   </div>
  </div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V4 · 视图线（变动日历 / 读书日历 / 标签树）</h1>
 <p class="lead">字符图标收口 + 移动端补丁：同一套 lucide，11px；窄屏只加限宽与省略，不改布局。</p>
 ${secTag}${secCal}${secRc}${secMobile}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v4.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v4.html'));
