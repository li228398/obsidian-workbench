// V6a 参考稿：仓库书架 · 图标口径收口（改前 / 改后）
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
  --moss:#5E8C5C;--moss-text:#4E6B49;--amber:#A9781F;--red:#B4543C}
 h1{font-size:16px;margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px;line-height:1.75;max-width:1100px}
 .sec{width:1120px;margin-bottom:16px}
 .cols{display:flex;gap:20px;align-items:flex-start}
 .col{width:540px;flex:0 0 auto}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}
 .lab b{color:var(--ink)}
 .frame{background:#F7F3E8;border:1px solid var(--line);border-radius:12px;padding:10px}
 .ico{display:inline-flex;align-items:center;justify-content:center}
 .ico svg{width:13px;height:13px}
 .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
 .btn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 12px;border:1px solid var(--border);border-radius:6px;
  background:var(--primary);color:var(--muted);font-size:12px}
 .btn.on{background:color-mix(in srgb,var(--moss) 12%,transparent);border-color:color-mix(in srgb,var(--moss) 40%,transparent);color:var(--moss-text);font-weight:600}
 .card{background:var(--primary);border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:8px;
  box-shadow:0 1px 2px rgba(47,58,44,.05)}
 .cardhd{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;margin-bottom:8px}
 .cardhd .ico{color:var(--moss-text)}
 .step{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:4px;margin-bottom:6px;
  background:color-mix(in srgb,var(--border) 20%,transparent);border-left:3px solid color-mix(in srgb,var(--faint) 50%,transparent);font-size:12px;color:var(--muted)}
 .step.overdue{border-left-color:color-mix(in srgb,var(--red) 60%,transparent)}
 .step.overdue .ni{color:color-mix(in srgb,var(--red) 72%,var(--ink))}
 .step.idle{border-left-color:color-mix(in srgb,var(--amber) 60%,transparent)}
 .step.idle .ni{color:var(--amber)}
 .step.priority{border-left-color:color-mix(in srgb,var(--moss) 55%,transparent)}
 .step.priority .ni{color:var(--moss-text)}
 .ni{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;font-size:13px;line-height:1}
 .ni svg{width:14px;height:14px}
 .literal{font-family:ui-monospace,Consolas,monospace;font-size:11.5px;color:var(--red);background:#FBEAE6;border:1px dashed #D8A79A;border-radius:3px;padding:0 4px}
 .filters{display:flex;gap:8px}
 .fcard{flex:1 1 0;min-width:0;background:var(--primary);border:1px solid var(--border);border-radius:10px;padding:8px 10px}
 .fhd{font-size:11px;font-weight:600;color:var(--muted);margin-bottom:6px}
 .chip{display:inline-flex;align-items:center;height:22px;padding:0 8px;border:1px solid var(--border);border-radius:999px;background:var(--secondary);font-size:10.5px;color:var(--muted);margin:0 4px 4px 0}
 .chip.on{background:var(--moss);color:#FBF7EC;border-color:var(--moss)}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.75}
 .tag{display:inline-block;font-size:9.5px;color:#8A5A2B;background:#F6E9D6;border-radius:3px;padding:0 4px;margin-left:4px}
`;

const I = {
  library: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/></svg>',
  waves: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 1.3 0 1.9-.5 2.5-1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 1.3 0 1.9-.5 2.5-1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 1.3 0 1.9-.5 2.5-1"/></svg>',
  alarm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/></svg>',
  hourglass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 22h14M5 2h14M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4A2 2 0 0 0 7 17.8V22M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4A2 2 0 0 0 17 6.2V2"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>',
  sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m12 3-1.9 5.8L4 10.7l6.1 1.9L12 18.4l1.9-5.8L20 10.7l-6.1-1.9z"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2z"/></svg>',
};

const before = `
 <div class="frame">
  <div class="row">
   <span class="btn">📚 书架</span><span class="btn on">🌊 已读事件流</span>
  </div>
  <div class="card">
   <div class="cardhd"><span class="ni">${I.sparkles}</span>下一步该做什么</div>
   <div class="step overdue"><span class="ni literal">alarm-clock</span>3 本在读已超期，先处理最紧急的那本。</div>
   <div class="step idle"><span class="ni literal">hourglass</span>12 篇久未动（≥30 天），该归档、重读或放下。</div>
   <div class="step priority"><span class="ni literal">list-ordered</span>优先队列还有 4 本待读，今天先读 1 本？</div>
  </div>
  <div class="card">
   <div class="cardhd"><span class="ni">${I.sparkles}</span>整理计划 · 2026 冬季</div>
   <div class="row" style="margin:0"><span class="btn">✏️ 编辑</span><span class="btn" style="color:var(--red)">🗑️ 删除</span></div>
  </div>
  <div class="filters">
   <div class="fcard"><div class="fhd">📚 书架内分组</div><span class="chip on">不分组</span><span class="chip">字数</span></div>
   <div class="fcard"><div class="fhd">📖 在读展示</div><span class="chip on">拆分</span></div>
   <div class="fcard"><div class="fhd">🧹 重置</div><span class="chip">清除全部</span></div>
  </div>
 </div>`;

const after = `
 <div class="frame">
  <div class="row">
   <span class="btn"><span class="ico">${I.library}</span>书架</span>
   <span class="btn on"><span class="ico">${I.waves}</span>已读事件流</span>
  </div>
  <div class="card">
   <div class="cardhd"><span class="ni" style="color:var(--moss-text)">${I.sparkles}</span>下一步该做什么</div>
   <div class="step overdue"><span class="ni">${I.alarm}</span>3 本在读已超期，先处理最紧急的那本。</div>
   <div class="step idle"><span class="ni">${I.hourglass}</span>12 篇久未动（≥30 天），该归档、重读或放下。</div>
   <div class="step priority"><span class="ni">${I.list}</span>优先队列还有 4 本待读，今天先读 1 本？</div>
  </div>
  <div class="card">
   <div class="cardhd"><span class="ni" style="color:var(--moss-text)">${I.sparkles}</span>整理计划 · 2026 冬季</div>
   <div class="row" style="margin:0">
    <span class="btn"><span class="ico">${I.pencil}</span>编辑</span>
    <span class="btn" style="color:var(--red)"><span class="ico">${I.trash}</span>删除</span>
   </div>
  </div>
  <div class="filters">
   <div class="fcard"><div class="fhd">书架内分组</div><span class="chip on">不分组</span><span class="chip">字数</span></div>
   <div class="fcard"><div class="fhd">在读展示</div><span class="chip on">拆分</span></div>
   <div class="fcard"><div class="fhd">重置</div><span class="chip">清除全部</span></div>
  </div>
 </div>`;

const sec = `
 <div class="sec">
  <p class="cap" style="font-size:11px;color:#6A7563;margin:0 0 8px 2px">仓库书架 · 图标口径收口：<b>把「下一步」里当文字显示的 Lucide 名改成真图标；浏览模式 / 整理计划 / 筛选卡的 emoji 改线性图标或纯文字</b></p>
  <div class="cols">
   <div class="col"><p class="lab"><b>改前</b>（顺手抓到的真缺陷 + emoji）</p>${before}
    <div class="note">红色框是 Lucide 名被当文字塞进 span：屏幕上是 <span class="literal">alarm-clock</span> 这串英文，不是闹钟。计划按钮 ✏️/🗑️、模式 📚/🌊、筛选卡 📚/📖/🧹 全是 emoji。</div>
   </div>
   <div class="col"><p class="lab"><b>改后</b>（V6a）</p>${after}
    <div class="note">图标 span 独立于文字标签，切换态只加 <span class="literal" style="background:#EAF0E4;border-color:#BBCBAE;color:#4E6B49">is-active</span>，不会再出现 setIcon 吞文字；紧急度色仍按逾期红 / 久未动琥珀 / 优先苔绿。</div>
   </div>
  </div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V6a · 仓库书架 · 图标口径收口</h1>
 <p class="lead">这一批不是「换皮」，是把书架里三处违规收口：① 「下一步该做什么」把 Lucide 名当文字渲染（真缺陷，屏上是 alarm-clock 英文）；② 浏览模式与整理计划按钮拼 emoji；③ 三张筛选卡标题带 emoji。顺带把语气 emoji（✅ / 🎉 / 📖 / 📁）清掉。</p>
 ${sec}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v6a.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v6a.html'));
