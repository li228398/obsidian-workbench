// P5b 参考稿：本文变更清单（560）+ 时间旅行（780）+ 还原影响预览（780，破坏性档）
// CSS 与落地 styles.css 同一套（外壳质感 / 分节卡 / 计数胶囊 / 破坏性竖线）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:26px;background:#EEF1E2;display:flex;flex-direction:column;gap:22px;align-items:flex-start;
      font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
      --bg:#F8F4E9;--card:#EAF0E1;--paper:#FCFAF3;--alt:#E3E9D8;--line:#CFD8BE;--sec:#F1F2E6;
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--mossT:#4A6B3E;--clay:#9A5B45;--danger:#B4534B}
 .shell{background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;
        box-shadow:0 1px 2px rgba(47,58,44,.07),0 12px 32px -8px rgba(47,58,44,.16),inset 0 1px 0 rgba(255,255,255,.6)}
 .head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
 .head::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;pointer-events:none;
   background:linear-gradient(90deg,rgba(106,143,90,.55),rgba(106,143,90,.14) 42%,transparent 82%)}
 /* 破坏性档：标题栏底色保持与普通模态同族，只给左 3px 竖线 + 图标转红（G5 口径） */
 .head.danger{background:var(--bg);border-left:3px solid var(--danger)}
 .head.danger::after{background:linear-gradient(90deg,rgba(180,83,75,.5),rgba(180,83,75,.1) 42%,transparent 82%)}
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head.danger svg{color:var(--danger)}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint);font-size:14px}
 .body{padding:14px 16px;color:var(--ink);font-size:12px;
   background-image:linear-gradient(168deg,rgba(255,255,255,.55),rgba(255,255,255,.12) 30%,rgba(255,255,255,0) 52%),
     repeating-linear-gradient(0deg,rgba(47,58,44,.016) 0 1px,transparent 1px 3px),
     repeating-linear-gradient(90deg,rgba(47,58,44,.010) 0 1px,transparent 1px 4px)}
 .mono{font-family:ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums}
 .sub{margin-bottom:6px;font-size:10px;color:var(--faint);font-family:ui-monospace,Consolas,monospace}
 .chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
 .chip{padding:1px 8px;border-radius:999px;font-size:10px;color:var(--muted);background:rgba(207,216,190,.45);
   font-variant-numeric:tabular-nums}
 .chip.add{color:#2F6B36;background:rgba(46,160,67,.1)}
 .chip.del{color:#96322B;background:rgba(200,70,60,.1)}
 .chip.dup{color:#8A6A12;background:rgba(224,168,0,.14)}
 .list{display:flex;flex-direction:column;gap:2px}
 .row{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:4px;cursor:pointer}
 .row:hover{background:rgba(106,143,90,.08)}
 .dot{flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:#2FA063}
 .dot.dup{background:#E0A800}
 .ln{flex:0 0 auto;min-width:56px;font-size:10px;color:var(--muted);font-family:ui-monospace,Consolas,monospace}
 .tx{flex:1 1 auto;min-width:0;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .df{flex:0 0 auto;font-size:10px;color:var(--muted);font-family:ui-monospace,Consolas,monospace;white-space:nowrap}
 .tg{flex:0 0 auto;font-size:10px;color:var(--muted)}
 .foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;background:var(--card);border-top:1px solid var(--line);
   background-image:linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0))}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:6px;padding:7px 16px;font-size:13px;font-weight:600}
 .btn.cta{background:var(--moss);border-color:var(--moss);color:#F7FBF4}
 .btn.dgr{background:var(--danger);border-color:var(--danger);color:#fff}
 /* 时间旅行：模式行 + 滑块 + 导航 + 正文 */
 .ttrow{display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap}
 .mode{border:1px solid var(--line);background:var(--paper);border-radius:6px;padding:4px 12px;font-size:12px;color:var(--ink)}
 .mode.on{background:var(--moss);border-color:var(--moss);color:#F7FBF4;font-weight:600}
 .navbtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;
   border:1px solid var(--line);background:var(--paper);border-radius:6px;color:var(--ink)}
 .navbtn svg{width:13px;height:13px}
 .date{font-size:12px;color:var(--muted);font-family:ui-monospace,Consolas,monospace}
 .track{position:relative;height:6px;border-radius:999px;background:rgba(207,216,190,.7);margin:10px 0 6px}
 .track i{position:absolute;left:0;top:0;bottom:0;width:62%;border-radius:999px;background:linear-gradient(90deg,rgba(106,143,90,.45),#6A8F5A)}
 .knob{position:absolute;left:62%;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#FCFAF3;
   border:2px solid #6A8F5A;box-shadow:0 1px 3px rgba(47,58,44,.25)}
 .days{display:flex;gap:4px;margin-bottom:12px}
 .day{flex:1;height:5px;border-radius:999px;background:rgba(207,216,190,.55)}
 .day.on{background:#6A8F5A}
 .paper{background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:12px;line-height:1.8;color:var(--ink);
   box-shadow:inset 0 1px 0 rgba(255,255,255,.55),0 2px 6px -3px rgba(47,58,44,.14)}
 .paper .hl{background:rgba(47,160,99,.16);border-radius:3px;padding:0 2px}
 .paper .strike{color:#96322B;text-decoration:line-through;background:rgba(200,70,60,.1);border-radius:3px;padding:0 2px}
 /* 还原影响 */
 .warn{font-size:12px;line-height:1.6;color:var(--ink);margin:0 0 8px}
 .warn .em{color:var(--danger);font-weight:700}
 .mut{font-size:12px;color:var(--muted);margin:0 0 10px}
 .ir{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:4px}
 .ir+.ir{margin-top:2px}
 .ir .sym{flex:0 0 auto;width:14px;text-align:center;font-weight:700;font-size:11px}
 .ir.is-mod .sym{color:#8A6A12}
 .ir.is-new .sym{color:#2F6B36}
 .ir.is-del .sym{color:#96322B}
 .ir .p{flex:1 1 auto;min-width:0;font-size:11px;font-family:ui-monospace,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

const I = {
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v5l3 2"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.3 4.3 2.6 17.4A2 2 0 0 0 4.3 20.4h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
  chevLL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 17l-5-5 5-5M18 17l-5-5 5-5"/></svg>',
  chevL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>',
  chevRR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 7l5 5-5 5M6 7l5 5-5 5"/></svg>',
};

const chg = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.list}<span class="t">本文变更 · 5 段</span><span class="x">✕</span></div>
  <div class="body">
   <div class="sub">基线：12-05 14:20 · 自动快照</div>
   <div class="chips"><span class="chip add">新增 37 行</span><span class="chip del">替换 6 行</span><span class="chip dup">复制/移动 2 段</span></div>
   <div class="list">
    <div class="row"><span class="dot"></span><span class="ln">L12–L48</span><span class="tx">考成法的层层考覆与实绩核查</span><span class="df">+37</span></div>
    <div class="row"><span class="dot"></span><span class="ln">L53</span><span class="tx">其一，考满与考察并行，三年一考、六年再考</span><span class="df">+1</span></div>
    <div class="row"><span class="dot dup"></span><span class="ln">L61–L66</span><span class="tx">驿传的考成：由按站计程改为按月计到</span><span class="df">+6 / −6</span><span class="tg">复制/移动</span></div>
    <div class="row"><span class="dot"></span><span class="ln">L74</span><span class="tx">（空行）</span><span class="df">+1</span></div>
    <div class="row"><span class="dot dup"></span><span class="ln">L88–L92</span><span class="tx">附：万历六年清丈田亩的总数</span><span class="df">+5</span><span class="tg">复制/移动</span></div>
   </div>
  </div>
  <div class="foot"><button class="btn">关闭</button></div>
 </div>
</body></html>`;

const tt = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.history}<span class="t">时间旅行 · 考成法的层层考覆与实绩核查</span><span class="x">✕</span></div>
  <div class="body">
   <div class="ttrow">
    <button class="mode on">内联高亮</button><button class="mode">回溯视图</button><button class="mode">区间对比</button>
   </div>
   <div class="track"><i></i><span class="knob"></span></div>
   <div class="ttrow"><span class="date">2026-12-05</span></div>
   <div class="ttrow">
    <button class="navbtn">${I.chevLL}</button><button class="navbtn">${I.chevL}</button>
    <button class="navbtn">${I.chevR}</button><button class="navbtn">${I.chevRR}</button>
    <span class="date">变更日 4 / 5</span>
   </div>
   <div class="paper">
    考成法的核心不在考，而在<b>层层考覆</b>：抚按考州县、部院考抚按，环环相扣。<br>
    <span class="hl">其一，考满与考察并行，三年一考、六年再考</span>，前者论资、后者论罪。<br>
    <span class="strike">驿传的考成由按站计程</span><span class="hl">后改为按月计到</span>，因驿路里程难核。
   </div>
  </div>
  <div class="foot"><button class="btn">写入时间戳到文档</button><button class="btn">清除时间戳</button><button class="btn">复制时间线</button><button class="btn">关闭</button></div>
 </div>
</body></html>`;

const impact = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head danger">${I.alert}<span class="t">还原到 2026-12-03 的影响预览</span><span class="x">✕</span></div>
  <div class="body">
   <p class="warn">将覆盖 <span class="em">18 个文件</span>的内容（不删除其他文件）。</p>
   <p class="mut">另有 2 个文件因历史内容已被回收，还原时会保持现状、不被覆盖。</p>
   <div class="list">
    <div class="ir is-mod"><span class="sym">✎</span><span class="p">长期项目/地理志/台地的分层与古城分布.md</span></div>
    <div class="ir is-mod"><span class="sym">✎</span><span class="p">读书笔记/制度史/明代/考成法.md</span></div>
    <div class="ir is-new"><span class="sym">＋</span><span class="p">读书笔记/制度史/明代/驿传与白银.md</span></div>
    <div class="ir is-del"><span class="sym">−</span><span class="p">长期项目/地理志/_草稿_山脉走向.md</span></div>
    <div class="ir is-mod"><span class="sym">✎</span><span class="p">每日/2026-12-03.md</span></div>
   </div>
  </div>
  <div class="foot"><button class="btn">关闭</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p5b-changelist.html'), chg, 'utf8');
fs.writeFileSync(path.join(OUT, 'p5b-timetravel.html'), tt, 'utf8');
fs.writeFileSync(path.join(OUT, 'p5b-impact.html'), impact, 'utf8');
console.log('ok');
