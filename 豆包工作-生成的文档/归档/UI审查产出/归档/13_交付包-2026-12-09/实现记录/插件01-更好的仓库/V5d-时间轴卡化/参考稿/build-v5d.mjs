// V5d 参考稿：时间跨文档大纲 · 按时间轴卡化（改前 / 360 左栏 / 390 移动端）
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
  --moss:#5E8C5C;--moss-text:#4E6B49}
 h1{font-size:16px;margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px;line-height:1.75;max-width:1120px}
 .sec{width:1180px;margin-bottom:18px}
 .cap{font-size:11px;color:#6A7563;margin:0 0 8px 2px}
 .cap b{color:var(--ink)}
 .cols{display:flex;gap:16px;align-items:flex-start}
 .col{flex:0 0 auto}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}
 .lab b{color:var(--ink)}
 .frame{background:#F7F3E8;border:1px solid var(--line);border-radius:12px;padding:8px}
 .w360{width:360px}.w390{width:390px}.w400{width:400px}
 .ico{display:inline-flex;align-items:center;justify-content:center}
 .ico svg{width:12px;height:12px}
 .topcard{background:var(--primary);border:1px solid var(--border);border-radius:10px;overflow:hidden;margin-bottom:8px;
  box-shadow:0 1px 2px rgba(47,58,44,.06),0 8px 20px -14px rgba(47,58,44,.35)}
 .head{display:flex;align-items:center;gap:6px;padding:10px 10px 8px;min-height:42px}
 .sum{flex:1 1 auto;min-width:0;font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 7px;border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:var(--muted);font-size:11px}
 .btn.on{background:color-mix(in srgb,var(--moss) 12%,transparent);border-color:color-mix(in srgb,var(--moss) 36%,transparent);color:var(--moss-text)}
 .mode{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-top:1px solid var(--border);margin-top:8px}
 .seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--border);border-radius:999px;background:var(--secondary)}
 .seg button{height:24px;padding:0 8px;border:0;border-radius:999px;background:transparent;color:var(--muted);font-size:10.5px;display:inline-flex;align-items:center;gap:4px}
 .seg button.on{background:var(--moss);color:#FBF7EC;font-weight:600}
 .count{font-size:10px;padding:2px 7px;border:1px solid var(--border);border-radius:999px;background:var(--secondary);color:var(--muted);white-space:nowrap}
 .hint{font-size:10px;color:var(--faint);padding:2px 4px 6px;line-height:1.5}
 /* ===== 改后：时间轴卡 ===== */
 .tlc{display:grid;grid-template-columns:40px 10px minmax(0,1fr);column-gap:8px;
  margin:0 2px 10px;padding:10px 12px 10px 10px;background:var(--primary);border:1px solid var(--border);border-radius:10px;
  box-shadow:0 1px 2px rgba(47,58,44,.05)}
 .tt{font-family:ui-monospace,Consolas,monospace;font-size:12px;font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
 .rail{position:relative}
 .rail::before{content:"";position:absolute;left:4px;top:2px;bottom:-10px;width:1.5px;background:color-mix(in srgb,var(--moss) 24%,transparent)}
 .dot{position:absolute;left:0;top:4px;width:9px;height:9px;border-radius:50%;background:var(--moss);border:2px solid var(--primary);box-sizing:content-box}
 .tb{min-width:0}
 .thd{font-size:11px;color:var(--faint);padding-bottom:6px}
 .src{padding-top:6px}
 .src+.src{margin-top:8px;border-top:1px solid var(--border)}
 .src.faint .fn{font-size:11px;font-weight:400;color:var(--faint)}
 .fn{font-size:13px;font-weight:600;color:var(--ink);line-height:1.5;overflow-wrap:anywhere}
 .fc{font-size:10px;color:var(--faint);margin-left:4px}
 .item{padding:4px 0 4px 10px}
 .item .t{font-size:12px;line-height:1.5;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
 .item .m{display:flex;gap:6px;font-size:10px;color:var(--faint);margin-top:2px}
 .item .m .w{margin-left:auto;font-variant-numeric:tabular-nums}
 .lv{font-size:9px;font-weight:700;color:var(--faint);background:var(--secondary);border-radius:3px;padding:0 4px;line-height:14px}
 /* ===== 改前：裸时间轴 ===== */
 .before{background:#EFF4E6;border:1px solid var(--line);border-radius:10px;overflow:hidden}
 .bhead{display:flex;align-items:center;gap:6px;padding:8px;background:color-mix(in srgb,var(--moss) 10%,#EFF4E6)}
 .bsum{flex:1;font-size:10.5px;color:#3E4A38;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .bbtn{display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 6px;border:0;background:transparent;color:#3E4A38;font-size:10.5px}
 .bscope{display:flex;gap:6px;padding:8px}
 .bpill{height:22px;padding:0 8px;border-radius:999px;border:1px solid var(--line);background:#FBFDF5;color:#3E4A38;font-size:10px;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
 .bpill.on{background:#3E6EA8;color:#fff;border-color:#3E6EA8}
 .brow{display:flex;gap:8px;padding:8px 8px 0}
 .btime{flex:0 0 auto;width:38px;text-align:right;font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--faint);padding-top:4px}
 .brail{position:relative;flex:0 0 auto;width:8px}
 .brail::before{content:"";position:absolute;left:3px;top:0;bottom:-8px;width:1px;background:color-mix(in srgb,var(--moss) 30%,transparent)}
 .bdot{position:absolute;left:0;top:9px;width:7px;height:7px;border-radius:50%;background:var(--moss)}
 .bbody{flex:1;min-width:0;padding-bottom:6px}
 .bcount{font-size:11px;color:var(--faint);padding:2px 0}
 .bsrc{padding:4px 4px 2px 10px;border-left:2px solid var(--border)}
 .bsrc+.bsrc{margin-top:12px}
 .bsrc .n{font-size:11px;color:var(--faint);line-height:1.5}
 .bsrc .c{font-size:10px;color:var(--faint)}
 .bitem{font-size:12px;color:var(--muted);line-height:1.5;padding:3px 0}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.75}
`;

const I = {
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  files: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7z"/><path d="M15 3v4h4"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
};

const head = (sum, w) => `
 <div class="topcard">
  <div class="head"><span class="sum">${sum}</span>
   <button class="btn" ${w === 360 ? 'style="height:26px"' : ''}><span class="ico">${I.refresh}</span>今天</button>
   <button class="btn on"><span class="ico">${I.cal}</span>日历</button>
   <button class="btn" style="width:26px;padding:0"><span class="ico">${I.more}</span></button>
  </div>
  <div class="mode"><div class="seg"><button><span class="ico">${I.files}</span>按文件</button><button class="on"><span class="ico">${I.clock}</span>按时间</button></div>
   <span class="count">当日 20 条 · 14 文件</span></div>
 </div>`;

const item = (t, lv, meta, w) => `<div class="item"><div class="t">${t}</div><div class="m"><span class="lv">${lv}</span>${meta}<span class="w">${w}</span></div></div>`;

const after = `
 <div class="hint">按收录时刻排列（不是写作时间）；同一分钟的批量收录会合成一组。</div>
 <div class="tlc">
  <div class="tt">21:59</div><div class="rail"><span class="dot"></span></div>
  <div class="tb"><div class="thd">6 条 · 2 个文档</div>
   <div class="src"><div class="fn">测试笔记 10.md<span class="fc">4 条</span></div>
    ${item('笔记系统：三层分区的取舍','H2','收录于 12-05','328 字')}
    ${item('模块划分与数据流','H3','收录于 12-05','210 字')}
   </div>
   <div class="src"><div class="fn">周会纪要 1103.md<span class="fc">2 条</span></div>
    ${item('本周结论','H2','收录于 12-05','96 字')}
   </div>
  </div>
 </div>
 <div class="tlc">
  <div class="tt">20:44</div><div class="rail"><span class="dot"></span></div>
  <div class="tb"><div class="thd">3 条 · 1 个文档</div>
   <div class="src"><div class="fn">测试笔记 9.md<span class="fc">3 条</span></div>
    ${item('最佳实践：先建骨架再补细节','H1','收录于 12-05','247 字')}
    ${item('命名与编号','H2','收录于 12-05','88 字')}
   </div>
  </div>
 </div>`;

const beforeRow = (time, cn, srcs) => `
 <div class="brow"><div class="btime">${time}</div><div class="brail"><span class="bdot"></span></div>
  <div class="bbody"><div class="bcount">${cn}</div>
   ${srcs.map(s => `<div class="bsrc"><span class="n">${s.n}</span> <span class="c">${s.c}</span>${s.items.map(t => `<div class="bitem">${t}</div>`).join('')}</div>`).join('')}
  </div></div>`;

const before = `
 <div class="before">
  <div class="bhead"><span class="bsum">12-05 · 14 篇 · 共 20 条 · 3.2k 字</span>
   <button class="bbtn"><span class="ico">${I.refresh}</span>今天</button>
   <button class="bbtn"><span class="ico">${I.cal}</span>日历</button>
   <button class="bbtn"><span class="ico">${I.more}</span></button></div>
  <div class="bscope"><span class="bpill on">全库</span><span class="bpill">本文档</span></div>
  <div style="display:flex;padding:0 8px 6px"><span class="bpill on" style="background:#3E6EA8"><span class="ico">${I.files}</span>按文件</span><span class="bpill" style="margin-left:6px"><span class="ico">${I.clock}</span>按时间</span></div>
  <div style="font-size:10px;color:#6A7563;padding:0 8px 6px">按收录时刻排列（不是写作时间）；同一分钟的批量收录会合成一组。</div>
  ${beforeRow('21:59', '6 条 · 2 个文档', [
    { n: '测试笔记 10.md', c: '4 条', items: ['笔记系统：三层分区的取舍 <span style="color:#828A7C">328 字</span>', '模块划分与数据流'] },
    { n: '周会纪要 1103.md', c: '2 条', items: ['本周结论'] },
  ])}
  ${beforeRow('20:44', '3 条 · 1 个文档', [
    { n: '测试笔记 9.md', c: '3 条', items: ['最佳实践：先建骨架再补细节', '命名与编号'] },
  ])}
  <div style="height:10px"></div>
 </div>`;

const sec = `
 <div class="sec">
  <p class="cap">时间跨文档大纲 · 按时间：<b>裸行 + 左侧 2px 竖线 → 一个时刻一张白卡（时间 / 轨道 / 内容三列），卡内来源文件用细线分隔</b></p>
  <div class="cols">
   <div class="col w400"><p class="lab"><b>改前</b>（V5c 之后：头部已进顶卡，时间轴仍是裸行）</p>${before}
    <div class="note">时间列 38px 右对齐灰字、文件靠左 2px 竖线缩进——在 360 栏里读成「缩进列表」，不是卡片；文件和条目之间没有容器边界。</div>
   </div>
   <div class="col w360"><p class="lab"><b>改后 · 360 左栏</b></p><div class="frame">${head('12-05 · 14 篇 · 共 20 条 · 3.2k 字', 360)}${after}</div></div>
   <div class="col w390"><p class="lab"><b>改后 · 390 移动端</b></p><div class="frame">${head('12-05 · 14 篇 · 共 20 条 · 3.2k 字', 390)}${after.replace(/21:59/g, '21:59')}</div></div>
  </div>
  <div class="note">卡：外边距 8（移动端 0）、圆角 10、内边距 10/12/10/10、双层投影；列宽 40 / 10 / auto，时间 12px 600 tabular；轨道 1.5px 苔藓 24%，节点 9px 带卡底描边；组头只报「N 条 · M 个文档」，来源文件名 13px 600，条目沿用列表口径（标题 2 行 clamp + 元信息行）。</div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V5d · 时间跨文档大纲 · 时间轴卡化</h1>
 <p class="lead">接 V5c：顶卡解决「头部裸按钮」，这一批解决「时间轴裸行」。不改数据与交互（簇头折叠、来源分组、条目点击都保留），只换承载方式——一个时刻 = 一张卡，卡内以细线分文件。</p>
 ${sec}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v5d.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v5d.html'));
