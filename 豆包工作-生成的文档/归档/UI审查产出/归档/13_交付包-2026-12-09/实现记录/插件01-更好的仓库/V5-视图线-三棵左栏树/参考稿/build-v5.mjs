// V5 参考稿：属性浏览器 / 时间跨文档大纲 / 变动浏览器 的行文呼吸
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:24px;background:#EEF1E2;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  --bg:#F8F4E9;--paper:#FCFAF3;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;
  --moss:#5E8C5C;--moss-text:#4E6B49;--amber:#A9781F;--sediment:#8A7233}
 h1{font-size:15px;color:var(--ink);margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px}
 .sec{width:1080px;margin-bottom:18px}
 .sec>.cap{font-size:11px;color:#6A7563;margin:0 0 7px 2px}
 .sec>.cap b{color:var(--ink)}
 .pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
 .panel{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;
  box-shadow:0 1px 2px rgba(47,58,44,.07),0 10px 26px -10px rgba(47,58,44,.18),inset 0 1px 0 rgba(255,255,255,.6)}
 .tag{display:inline-block;font-size:10px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:1px 7px;background:var(--paper);margin-bottom:10px}
 .tag.after{color:#4F6B41;border-color:#B7C8A6;background:#F2F6EA}
 .ico{display:inline-flex;align-items:center;justify-content:center;color:var(--muted)}
 .ico svg{width:12px;height:12px}
 /* —— 属性浏览器 —— */
 .pt{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
 .pt-head{display:flex;align-items:baseline;gap:6px;padding:5px 6px;border-radius:6px;font-size:13px;cursor:pointer}
 .pt-head .nm{font-weight:600;color:var(--ink);flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .pt-head .meta{margin-left:auto;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
 .pt-val{display:flex;align-items:baseline;gap:6px;padding:3px 6px 3px 22px;font-size:12px;color:var(--ink);cursor:pointer}
 .pt-val .b{font-weight:600;color:var(--moss-text)}
 .pt-val .meta{margin-left:auto;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
 .pt-file{display:block;padding:3px 6px 3px 40px;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .pt-file svg{width:12px;height:12px;vertical-align:-2px;margin-right:4px;color:var(--faint)}
 .badge{display:inline-block;padding:0 5px;border-radius:8px;font-size:10px;line-height:16px;border:1px solid var(--line);color:var(--muted);font-variant-numeric:tabular-nums}
 .badge.managed{border-color:color-mix(in srgb,var(--moss) 50%,transparent);color:var(--moss-text)}
 /* 改后：行高 + 引导线 */
 .pt.after .pt-head{min-height:30px;align-items:center}
 .pt.after .pt-val{min-height:28px;align-items:center;padding:4px 6px 4px 22px;position:relative}
 .pt.after .pt-file{min-height:26px;line-height:1.5;padding:4px 6px 4px 40px;position:relative}
 .pt.after .pt-val::before,.pt.after .pt-file::before{content:"";position:absolute;top:0;bottom:0;width:1px;background:var(--line)}
 .pt.after .pt-val::before{left:12px}
 .pt.after .pt-file::before{left:30px}
 /* —— 时间大纲 —— */
 .obd{font-size:13px;color:var(--ink);line-height:1.5}
 .obd .it{display:flex;align-items:flex-start;flex-wrap:wrap;gap:4px 6px;padding:5px 6px;border-radius:6px;cursor:pointer}
 .obd .it:hover{background:rgba(94,140,92,.10)}
 .obd .it .lv{font-size:10px;font-weight:700;color:var(--faint);border:1px solid var(--line);border-radius:4px;padding:0 4px;line-height:15px}
 .obd .it .tt{flex:1 1 auto;min-width:0;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
 .obd .it .wc{margin-left:auto;font-size:10.5px;color:var(--faint);font-variant-numeric:tabular-nums}
 .obd .it.h2{padding-left:22px}
 .obd .it.h3{padding-left:38px}
 .obd.after .it + .it{margin-top:2px}
 /* —— 变动浏览器 —— */
 .tree{font-size:13px;color:var(--ink);line-height:1.5}
 .tr{display:flex;align-items:stretch;gap:8px;margin:0 0 8px;border-radius:6px;padding:10px 12px;background:var(--paper);
  border-left:3px solid transparent;box-shadow:0 1px 2px rgba(47,58,44,.06)}
 .tr.added{border-left-color:var(--moss)}
 .tr.modified{border-left-color:var(--sediment)}
 .tr .body{min-width:0;flex:1}
 .tr .l1{display:flex;align-items:center;gap:6px;min-width:0}
 .tr .dot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;background:var(--moss)}
 .tr .ver{font-size:10px;color:var(--muted);border:1px solid var(--line);border-radius:4px;padding:0 4px}
 .tr .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
 .tr .delta{flex:0 0 auto;font-size:11px;white-space:nowrap;font-variant-numeric:tabular-nums}
 .tr .plus{color:#4E7A4C}.tr .minus{color:#A6693F}
 .tr .l2{margin-top:3px;display:flex;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
 .tr.focus{outline:2px solid var(--moss);outline-offset:-2px}
 .pill{font-size:10px;border-radius:999px;padding:0 6px;border:1px solid var(--line);color:var(--muted);background:var(--bg)}
 .phone{width:390px;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:12px 10px;box-shadow:0 8px 24px -12px rgba(47,58,44,.35)}
 .phone .pt-head{min-height:34px}
 .phone .pt-val{min-height:32px}
 .phone .pt-file{min-height:30px}
 .phone .pt-val::before,.phone .pt-file::before{display:none}
 .note{font-size:10px;color:#4F6B41;margin-top:6px}
`;

const I = {
  prop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h10M4 12h16M4 17h7"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
};

const propBefore = `
 <div class="panel"><span class="tag">改前 · value/file 上下各 3px</span>
  <div class="pt">
   <div class="pt-head"><span class="ico">${I.chev}</span><span class="ico">${I.prop}</span><span class="nm">来源</span><span class="meta">317 篇 · 98 值 · 文本</span><span class="badge managed">托管</span></div>
   <div class="pt-val"><span class="ico" style="color:var(--moss-text)">${I.chev}</span><span class="b">读书笔记</span><span class="meta">142 篇</span></div>
   <div class="pt-file">${I.doc} 读书-08 · 长夜行</div>
   <div class="pt-file">${I.doc} 读书-09 · 山月记</div>
   <div class="pt-val"><span class="ico" style="color:var(--moss-text)">${I.chev}</span><span class="b">会议记录</span><span class="meta">58 篇</span></div>
   <div class="pt-file">${I.doc} 周会 2026-11-28</div>
  </div>
 </div>`;

const propAfter = `
 <div class="panel"><span class="tag after">改后 · 30 / 28 / 26px + 12·30px 引导线</span>
  <div class="pt after">
   <div class="pt-head"><span class="ico">${I.chev}</span><span class="ico">${I.prop}</span><span class="nm">来源</span><span class="meta">317 篇 · 98 值 · 文本</span><span class="badge managed">托管</span></div>
   <div class="pt-val"><span class="ico" style="color:var(--moss-text)">${I.chev}</span><span class="b">读书笔记</span><span class="meta">142 篇</span></div>
   <div class="pt-file">${I.doc} 读书-08 · 长夜行</div>
   <div class="pt-file">${I.doc} 读书-09 · 山月记</div>
   <div class="pt-val"><span class="ico" style="color:var(--moss-text)">${I.chev}</span><span class="b">会议记录</span><span class="meta">58 篇</span></div>
   <div class="pt-file">${I.doc} 周会 2026-11-28</div>
  </div>
 </div>`;

const secProp = `
 <div class="sec">
  <p class="cap">① 属性浏览器三级树：<b>行高从 3px 内距抬到 28 / 26px，并补 1px 层级引导线</b>（同层同高，层级不用靠猜）</p>
  <div class="pair">${propBefore}${propAfter}</div>
 </div>`;

const obdRow = (lv, t, wc, h) => `<div class="it ${h ? 'h'+h : ''}"><span class="lv">H${lv}</span><span class="tt">${t}</span><span class="wc">${wc} 字</span></div>`;
const rows = [
  obdRow(2, '第一节 · 山体与坡度：从昆仑到不周的三级台地', '1,284', 1),
  obdRow(3, '一、坡度的量法：等高线密度与可通行性', '642', 2),
  obdRow(3, '二、台地边缘的断崖：三处古城为何都建在崖口', '918', 2),
  obdRow(2, '第二节 · 水系：主干河道与季节性支流', '1,762', 1),
  obdRow(3, '一、上游雪融补给与夏季洪水位', '503', 2),
];

const secObd = `
 <div class="sec">
  <p class="cap">② 时间跨文档大纲：<b>条目之间给 2px 呼吸 + 字数等宽</b>（原来只靠 5px 内距，一屏 20 条贴成一堵字墙）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span><div class="obd">${rows.join('')}</div></div>
   <div class="panel"><span class="tag after">改后</span><div class="obd after">${rows.join('')}</div></div>
  </div>
 </div>`;

const tr = (cls, name, add, red, meta, focus) => `
  <div class="tr ${cls}${focus ? ' focus' : ''}">
   <div class="body">
    <div class="l1"><span class="dot" style="background:${cls === 'added' ? 'var(--moss)' : 'var(--sediment)'}"></span><span class="ver">V4</span><span class="nm">${name}</span>
     <span class="delta"><span class="plus">+${add}字</span>${red ? ` <span style="color:#828A7C">·</span> <span class="minus">-${red}字</span>` : ''}</span></div>
    <div class="l2"><span class="pill">${cls === 'added' ? '新增' : '润色'}</span><span>总 12,480 字</span><span>基线 12,160</span></div>
   </div>
  </div>`;

const secTree = `
 <div class="sec">
  <p class="cap">③ 变动浏览器：<b>行高与虚拟滚动常量（ROW_GAP=8）一律不动</b>，只补「数字等宽不跳 + 键盘焦点可见」——右图第三条是键盘聚焦态</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前 · 数字比例字宽，行尾跳动</span>
    ${tr('added', '地理志-第二章-山体', '1,204', '86', '')}${tr('modified', '读书-08 · 长夜行', '312', '0', '')}
   </div>
   <div class="panel"><span class="tag after">改后 · tabular-nums + 2px 焦点环</span>
    ${tr('added', '地理志-第二章-山体', '1,204', '86', '')}${tr('modified', '读书-08 · 长夜行', '312', '0', '', true)}
   </div>
  </div>
 </div>`;

const secMobile = `
 <div class="sec">
  <p class="cap">④ 移动端 390px：<b>行高抬到触摸友好（34 / 32 / 30px），引导线收起</b>——窄屏里竖线太抢，层级交给缩进</p>
  <div class="pair" style="grid-template-columns:390px 390px">
   <div class="phone"><span class="tag">改前 · 22px 行，手指容易点错</span>
    <div class="pt">
     <div class="pt-head" style="display:flex;align-items:center;gap:6px;font-size:13px;padding:2px 6px"><span class="ico">${I.chev}</span><span class="ico">${I.prop}</span><span class="nm" style="flex:1;font-weight:600">来源</span><span class="meta" style="font-size:10px;color:var(--faint)">317 篇</span></div>
     <div class="pt-val" style="padding:0 6px 0 22px;font-size:12px"><span class="b" style="font-weight:600;color:var(--moss-text)">读书笔记</span><span class="meta" style="margin-left:auto;font-size:10px;color:var(--faint)">142 篇</span></div>
     <div class="pt-file" style="padding:0 6px 0 40px;font-size:12px;color:var(--muted)">读书-08 · 长夜行</div>
     <div class="pt-file" style="padding:0 6px 0 40px;font-size:12px;color:var(--muted)">读书-09 · 山月记</div>
    </div>
   </div>
   <div class="phone"><span class="tag after">改后 · 32px 行，无竖线</span>
    <div class="pt after" style="--x:0">
     <div class="pt-head"><span class="ico">${I.chev}</span><span class="ico">${I.prop}</span><span class="nm">来源</span><span class="meta" style="font-size:10px">317 篇</span></div>
     <div class="pt-val" style="font-size:12px;padding-left:22px"><span class="b">读书笔记</span><span class="meta" style="margin-left:auto;font-size:10px">142 篇</span></div>
     <div class="pt-file" style="font-size:12px;padding-left:40px">读书-08 · 长夜行</div>
     <div class="pt-file" style="font-size:12px;padding-left:40px">读书-09 · 山月记</div>
    </div>
   </div>
  </div>
  <div class="note">左：单行约 22px，一行字贴一行字；右：舒适口径 32px 触摸目标（+45%），引导线在 ≤500px 关闭，避免 390px 宽里出现三条平行竖线。</div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V5 · 三棵左栏树（变动浏览器 / 属性浏览器 / 时间跨文档大纲）</h1>
 <p class="lead">口径：「优质的列表看起来舒服不累」——同层同高、数字等宽、层级用一条细线，而不是加底色或色条。变动浏览器尺寸不动，因为它走虚拟滚动。</p>
 ${secProp}${secObd}${secTree}${secMobile}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v5.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v5.html'));
