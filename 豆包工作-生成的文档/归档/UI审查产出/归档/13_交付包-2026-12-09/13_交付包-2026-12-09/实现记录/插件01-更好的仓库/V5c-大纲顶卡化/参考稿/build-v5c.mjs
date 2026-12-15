// V5c 参考稿：大纲视图顶卡化（改前 / 360 左栏 / 390 移动端）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:24px;background:#EEF1E2;color:#2F3A2C;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  --primary:#FCFAF3;--secondary:#F3EEE3;--border:#E1D8C7;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;
  --moss:#5E8C5C;--moss-text:#4E6B49;--amber:#A9781F}
 h1{font-size:16px;margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px;line-height:1.7}
 .sec{width:1180px;margin-bottom:22px}
 .cap{font-size:11px;color:#6A7563;margin:0 0 8px 2px}
 .cap b{color:var(--ink)}
 .cols{display:flex;gap:16px;align-items:flex-start}
 .col{flex:0 0 auto}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}
 .lab b{color:var(--ink)}
 .frame{background:#F7F3E8;border:1px solid var(--line);border-radius:12px;padding:8px;box-shadow:0 1px 2px rgba(47,58,44,.06)}
 .w360{width:360px}.w390{width:390px}.w400{width:400px}
 .ico{display:inline-flex;align-items:center;justify-content:center}
 .ico svg{width:13px;height:13px}
 /* ===== 顶卡 ===== */
 .topcard{background:var(--primary);border:1px solid var(--border);border-radius:10px;overflow:hidden;
  box-shadow:0 1px 2px rgba(47,58,44,.06),0 8px 20px -14px rgba(47,58,44,.35)}
 .head{display:flex;align-items:center;gap:8px;padding:10px 12px 8px;min-height:42px}
 .sum{flex:1 1 auto;min-width:0;font-size:11px;font-weight:600;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;flex:0 0 auto;height:26px;padding:0 8px;
  border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:var(--muted);font-size:11px;cursor:pointer}
 .btn.on{background:color-mix(in srgb,var(--moss) 12%,transparent);border-color:color-mix(in srgb,var(--moss) 36%,transparent);color:var(--moss-text)}
 .btn .ico svg{width:13px;height:13px}
 .scope{padding:0 12px 8px;display:flex;align-items:center;justify-content:space-between;gap:8px}
 .seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--border);border-radius:999px;background:var(--secondary)}
 .seg button{height:26px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--muted);font-size:11px;cursor:pointer}
 .seg button.on{background:var(--moss);color:#FBF7EC;font-weight:600}
 .cal{margin:0 10px 8px;border-radius:6px;background:var(--secondary);padding:8px 10px 10px}
 .calnav{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
 .calnav .t{font-size:12px;font-weight:600}
 .calnav button{width:24px;height:24px;border:0;background:transparent;color:var(--muted);border-radius:4px;cursor:pointer}
 .grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}
 .wd{text-align:center;font-size:10px;color:var(--faint);padding:2px 0}
 .cell{height:26px;display:flex;align-items:center;justify-content:center;border-radius:4px;font-size:11.5px;color:var(--muted)}
 .cell.dim{color:#B9B3A4}
 .cell.h1{background:color-mix(in srgb,var(--moss) 10%,transparent)}
 .cell.h2{background:color-mix(in srgb,var(--moss) 16%,transparent)}
 .cell.h3{background:color-mix(in srgb,var(--moss) 23%,transparent)}
 .cell.h4{background:color-mix(in srgb,var(--moss) 31%,transparent)}
 .cell.sel{background:var(--moss);color:#FBF7EC;font-weight:700}
 .cell.today{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--moss) 60%,transparent)}
 .legend{display:flex;align-items:center;gap:4px;margin-top:8px;font-size:10px;color:var(--faint)}
 .legend i{width:10px;height:10px;border-radius:2px;display:inline-block;background:var(--moss)}
 .mode{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-top:1px solid var(--border)}
 .count{font-size:10.5px;padding:2px 8px;border:1px solid var(--border);border-radius:999px;background:var(--secondary);color:var(--muted);white-space:nowrap}
 /* ===== 空态 ===== */
 .emptywrap{display:flex;flex-direction:column;align-items:center;padding:20px 10px}
 .emptycard{width:100%;max-width:320px;display:flex;flex-direction:column;align-items:center;gap:6px;
  padding:16px;text-align:center;border:1px dashed color-mix(in srgb,var(--moss) 34%,var(--border));border-radius:10px;
  background:color-mix(in srgb,var(--moss) 4%,var(--primary))}
 .emptyico{width:36px;height:36px;border-radius:50%;background:color-mix(in srgb,var(--moss) 12%,transparent);color:var(--moss-text);display:flex;align-items:center;justify-content:center}
 .emptyico svg{width:18px;height:18px}
 .emptytitle{font-size:13px;font-weight:600;color:var(--ink)}
 .emptyhint{font-size:11px;line-height:1.75;color:var(--faint);max-width:30ch}
 .emptybtn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;margin-top:4px;padding:0 12px;
  border:0;border-radius:6px;background:var(--moss);color:#FBF7EC;font-size:12px;cursor:pointer}
 .emptybtn svg{width:13px;height:13px}
 /* ===== 时间轴卡 ===== */
 .tl{display:flex;gap:0;padding:8px 10px 0}
 .rail{flex:0 0 auto;width:18px;position:relative}
 .rail::before{content:"";position:absolute;left:8px;top:6px;bottom:-6px;width:2px;background:color-mix(in srgb,var(--moss) 28%,transparent)}
 .dot{position:absolute;left:4px;top:8px;width:10px;height:10px;border-radius:50%;background:var(--moss);border:2px solid #F7F3E8}
 .tcol{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;padding-bottom:8px}
 .grphead{display:flex;align-items:baseline;gap:6px;font-size:12px;font-weight:600}
 .grphead span{font-size:10.5px;color:var(--faint);font-weight:400}
 .gcard{background:var(--primary);border:1px solid var(--border);border-radius:10px;padding:10px 12px;
  box-shadow:0 1px 2px rgba(47,58,44,.05)}
 .frow{display:flex;align-items:center;gap:6px;font-size:12.5px}
 .frow .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .frow .c{font-size:10.5px;color:var(--faint)}
 .hrow{display:flex;align-items:center;gap:6px;padding:4px 0 0 10px;font-size:12px}
 .hrow .lv{font-size:9.5px;font-weight:700;color:var(--faint);background:var(--secondary);border-radius:4px;padding:0 4px;line-height:15px}
 .hrow .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
 .hrow .w{font-size:10.5px;color:var(--faint)}
 /* 改前 */
 .before{background:#EFF4E6;border:1px solid var(--line);border-radius:10px;overflow:hidden}
 .bhead{display:flex;align-items:center;gap:6px;padding:8px 8px;background:color-mix(in srgb,var(--moss) 10%,#EFF4E6)}
 .bsum{flex:1;font-size:10.5px;letter-spacing:.02em;color:#3E4A38;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .bbtn{display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 6px;border:0;background:transparent;color:#3E4A38;font-size:10.5px}
 .bscope{display:flex;gap:6px;padding:8px}
 .bpill{height:24px;padding:0 10px;border-radius:999px;border:1px solid var(--line);background:#FBFDF5;color:#3E4A38;font-size:10.5px;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}\n .bpill .ico svg{width:12px;height:12px}
 .bpill.on{background:#3E6EA8;color:#fff;border-color:#3E6EA8}
 .bmode{display:flex;align-items:center;gap:6px;padding:0 8px 8px}
 .bsm{width:18px;height:18px;border-radius:50%;border:1px solid #9CAF8B;background:#FBFDF5}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.7}
`;

const I = {
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  files: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7z"/><path d="M15 3v4h4"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5 5h14l3 7v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
};

const week = ['日','一','二','三','四','五','六'];
const cells = [
  ['27',1,'dim'],['28',1,'dim'],['29',1,'dim'],['30',1,'dim'],['1',0,''],['2',0,''],['3',1,'h1'],
  ['4',1,''],['5',0,''],['6',0,''],['7',1,'h1'],['8',1,'h2'],['9',1,'h2'],['10',1,'h1'],
  ['11',0,''],['12',0,''],['13',1,'h2'],['14',1,'h3'],['15',1,'h2'],['16',1,''],['17',0,''],
  ['18',1,'h1'],['19',0,''],['20',1,'h1'],['21',1,'h2'],['22',1,'h3'],['23',1,'h4'],['24',0,''],
  ['25',0,''],['26',0,''],['27',1,'h2'],['28',1,'h3'],['29',0,''],['30',1,''],['31',0,''],
];
const calGrid = week.map(w => `<div class="wd">${w}</div>`).join('') +
  cells.map(([d, has, cls], i) => {
    const selected = d === '28' && cls.indexOf('h') === 0;
    return `<div class="cell ${cls}${selected ? ' sel' : ''}${d === '16' ? ' today' : ''}">${d}</div>`;
  }).join('');

const topcard = (opts) => `
 <div class="topcard">
  <div class="head">
   <span class="sum">${opts.sum}</span>
   <button class="btn"><span class="ico">${I.refresh}</span>今天</button>
   <button class="btn on"><span class="ico">${I.cal}</span>日历</button>
   <button class="btn" style="width:26px;padding:0"><span class="ico">${I.more}</span></button>
  </div>
  <div class="scope">
   <div class="seg"><button class="on">全库</button><button>本文档</button></div>
  </div>
  <div class="cal">
   <div class="calnav"><button>‹</button><span class="t">2026 年 10 月</span><button>›</button></div>
   <div class="grid">${calGrid}</div>
   <div class="legend">当天条目数　少
     <i style="background:color-mix(in srgb,var(--moss) 10%,transparent)"></i>
     <i style="background:color-mix(in srgb,var(--moss) 16%,transparent)"></i>
     <i style="background:color-mix(in srgb,var(--moss) 23%,transparent)"></i>
     <i style="background:color-mix(in srgb,var(--moss) 31%,transparent)"></i>
     <i style="background:color-mix(in srgb,var(--moss) 40%,transparent)"></i> 多（无色 = 无条目）
   </div>
  </div>
  <div class="mode">
   <div class="seg"><button><span class="ico">${I.files}</span>按文件</button><button class="on"><span class="ico" style="margin-right:4px">${I.clock}</span>按时间</button></div>
   <span class="count">${opts.count}</span>
  </div>
 </div>`;

const tl = `
 <div class="tl">
  <div class="rail"><span class="dot"></span></div>
  <div class="tcol">
   <div class="grphead">20:44 <span>328 字 · 13 条 · 13 个文档</span></div>
   <div class="gcard">
    <div class="frow"><span class="ico">${I.doc}</span><span class="n">测试笔记 10.md</span><span class="c">3 条</span></div>
    <div class="hrow"><span class="lv">H1</span><span class="t">笔记系统</span><span class="w">328 字</span></div>
    <div class="hrow"><span class="lv">H2</span><span class="t">模块划分与数据流</span><span class="w">210 字</span></div>
   </div>
   <div class="gcard">
    <div class="frow"><span class="ico">${I.doc}</span><span class="n">测试笔记 9.md</span><span class="c">2 条</span></div>
    <div class="hrow"><span class="lv">H1</span><span class="t">最佳实践</span><span class="w">247 字</span></div>
  </div>
 </div>
 </div>`;

const before = `
 <div class="before">
  <div class="bhead">
   <span class="bsum">12-05 · 0 篇 · 共 0 条 · … 字</span>
   <button class="bbtn"><span class="ico">${I.cal}</span>今天</button>
   <button class="bbtn"><span class="ico">${I.cal}</span>日历</button>
   <button class="bbtn"><span class="ico">${I.more}</span></button>
  </div>
  <div class="bscope"><span class="bpill on">全库</span><span class="bpill">本文档</span></div>
  <div class="bmode">
   <span class="bpill on"><span class="ico">${I.files}</span>按文件</span><span class="bpill"><span class="ico">${I.clock}</span>按时间</span>
   <span style="margin-left:auto;font-size:10.5px;color:#6A7563">当日 0 条 · 0 文件</span>
  </div>
  <div style="padding:14px 10px 18px;text-align:center;color:#5C6355;font-size:11px;line-height:1.8">
   这一天还没有大纲条目。<br>
   <span style="color:#828A7C">**创建于这天**的文档，可以用下面的按钮一键收录其中的标题（老文件请切到它自己的创建日）。</span><br>
   <span class="bpill" style="margin-top:6px">＋ 收这天创建的</span>
  </div>
 </div>`;

const sec = `
 <div class="sec">
  <p class="cap">时间跨文档大纲 · 顶卡化：<b>四块裸铺 → 一张白卡；按钮从裸文字 → 描边 chip；选中色从主题蓝 → 苔藓</b></p>
  <div class="cols">
   <div class="col w400"><p class="lab">改前（用户截到的那一版）</p>${before}
    <div class="note">头顶一条绿带 + 两排裸按钮；空日还显示「0 篇 · 共 0 条 · … 字」，空态里漏出 Markdown 星号。</div>
   </div>
   <div class="col w360"><p class="lab"><b>改后 · 360 左栏（有数据）</b></p>
    <div class="frame">${topcard({ sum: '10-28 · 14 篇 · 共 20 条 · 3.2k 字', count: '当日 20 条 · 14 文件' })}${tl}</div>
   </div>
   <div class="col w390"><p class="lab"><b>改后 · 390 移动端（空日）</b></p>
    <div class="frame">${topcard({ sum: '12-05 · 暂无条目', count: '当日 0 条 · 0 文件' })}
     <div class="emptywrap"><div class="emptycard">
      <span class="emptyico">${I.inbox}</span>
      <div class="emptytitle">这一天还没有大纲条目。</div>
      <div class="emptyhint">创建于这一天的文档，可以一键收录其中的标题；老文件请切到它自己的创建日。</div>
      <button class="emptybtn"><span class="ico">${I.plus}</span>收这天创建的</button>
     </div></div>
    </div>
   </div>
  </div>
  <div class="note">顶卡内部层级：标题行（日/篇/条/字 + 今天·日历·⋯）→ 范围分段 → 日历面板 → 切换条（按文件/按时间 + 计数胶囊）。卡片外边距 8，卡内 10/12；按钮 26（移动端 30）。</div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V5c · 时间跨文档大纲 · 顶卡化</h1>
 <p class="lead">回答「裸头部一堆按钮能不能做成卡片式」。没有加视图大标题（侧栏 tab 已有），改的是承载方式：把头部、范围、日历、切换收进同一张白卡，层级用卡内分隔与内嵌面板表达。</p>
 ${sec}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v5c.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v5c.html'));
