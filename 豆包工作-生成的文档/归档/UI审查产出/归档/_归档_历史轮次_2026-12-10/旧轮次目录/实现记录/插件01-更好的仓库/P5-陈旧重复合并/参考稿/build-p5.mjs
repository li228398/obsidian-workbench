// P5 参考稿：陈旧笔记 + 合并去重（一页），重复检测（一页）；含 P5 质感层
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
      --bg:#F8F4E9;--card:#EAF0E1;--paper:#FCFAF3;--alt:#E3E9D8;--line:#CFD8BE;
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--clay:#9A5B45;--amber:#B08A3C;--sediment:#A98B5E}
 .shell{background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;
        box-shadow:0 18px 44px -16px rgba(30,38,28,.32),0 3px 10px rgba(30,38,28,.10)}
 .head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
 .head::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;pointer-events:none;
   background:linear-gradient(90deg,rgba(106,143,90,.42),rgba(106,143,90,.08) 46%,transparent 78%)}
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint);font-size:14px}
 .body{padding:14px 16px;background:var(--bg);background-image:linear-gradient(168deg,rgba(255,255,255,.40),transparent 36%);
       font-size:12px;color:var(--ink)}
 .lead{font-size:12px;line-height:1.5;color:var(--muted);margin:0 0 12px}
 .sum{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;margin:0 0 10px;font-size:11px;color:var(--muted)}
 .sum .n{font-size:12px;font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
 .sum .sub{color:var(--faint)}
 .sec{border:1px solid var(--line);border-radius:8px;background:var(--paper);overflow:hidden;margin-bottom:12px;
      box-shadow:0 1px 0 rgba(255,255,255,.55) inset,0 1px 2px rgba(30,38,28,.05)}
 .sec:last-child{margin-bottom:0}
 .sec-head{display:flex;align-items:center;gap:6px;padding:6px 12px;background:color-mix(in srgb,var(--moss) 8%,var(--paper));
   background-image:linear-gradient(90deg,rgba(106,143,90,.09),transparent 62%);border-bottom:1px solid var(--line)}
 .sec-head svg{width:14px;height:14px;color:var(--moss)}
 .sec-t{font-size:12px;font-weight:600;color:var(--ink)}
 .sec-b{margin-left:auto;font-size:10px;color:var(--muted);white-space:nowrap}
 .sec-body{padding:12px}
 .list{border:1px solid var(--line);border-radius:8px;background:var(--paper);overflow:hidden}
 .row{display:flex;align-items:center;gap:10px;padding:6px 10px;border-bottom:1px solid var(--alt)}
 .row:last-child{border-bottom:0}
 .days{flex:none;width:4.6em;text-align:center;font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;font-variant-numeric:tabular-nums}
 .days.late{background:rgba(154,91,69,.18);color:#7A4432}
 .days.mid{background:rgba(176,138,60,.22);color:#7A5B22}
 .days.near{background:rgba(169,139,94,.18);color:#6E5B3C}
 .main{flex:1;min-width:0}
 .p{font-size:12px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .m{margin-top:2px;font-size:10px;color:var(--muted);font-variant-numeric:tabular-nums}
 .open{flex:none;font-size:11px;padding:2px 10px;border:1px solid var(--line);border-radius:6px;
   background:transparent;color:var(--muted)}
 .choice-list{display:flex;flex-direction:column;gap:6px}
 .choice{display:flex;align-items:flex-start;gap:8px;padding:6px 10px;border:1px solid var(--line);
   border-radius:6px;background:var(--bg)}
 .choice.on{background:color-mix(in srgb,var(--moss) 10%,var(--bg));border-color:color-mix(in srgb,var(--moss) 58%,var(--line))}
 .radio{flex:none;width:13px;height:13px;border-radius:50%;border:1px solid var(--line);margin-top:2px;background:var(--paper)}
 .choice.on .radio{border:4px solid var(--moss);background:var(--paper)}
 .ct{flex:1;min-width:0}
 .cp{font-family:ui-monospace,Consolas,monospace;font-size:12px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .cm{margin-top:2px;font-size:10px;color:var(--muted);line-height:1.35}
 .legend{display:flex;flex-wrap:wrap;align-items:baseline;gap:10px;font-size:10px;color:var(--muted);margin-bottom:6px}
 .legend .stat{margin-left:auto;font-size:10px;font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
 .diff{border:1px solid var(--line);border-radius:6px;background:var(--paper);padding:8px 10px;
   font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.6;white-space:pre-wrap}
 .diff .eq{color:var(--muted)}
 .diff .add{background:rgba(106,143,90,.16)}
 .diff .del{background:rgba(154,91,69,.13)}
 .foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;background:var(--card);border-top:1px solid var(--line)}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:7px;padding:6px 14px;font-size:12px}
 .btn.cta{background:var(--moss);border-color:transparent;color:#F7FBF4;font-weight:600}
 .hint{font-size:11px;color:var(--faint);line-height:1.5;margin:0 0 10px}
 .dcard{border:1px solid var(--line);border-radius:8px;background:var(--paper);padding:8px 10px;margin-bottom:8px;
   box-shadow:0 1px 0 rgba(255,255,255,.55) inset}
 .dhead{display:flex;align-items:center;gap:8px;margin-bottom:6px}
 .dbdg{font-size:10px;font-weight:600;padding:1px 8px;border-radius:999px}
 .dbdg.exact{background:rgba(154,91,69,.16);color:#7A4432}
 .dbdg.approx{background:rgba(176,138,60,.2);color:#7A5B22}
 .dcnt{font-size:10px;color:var(--muted)}
 .dwaste{margin-left:auto;font-size:10px;font-weight:600;color:#4F6E45;font-variant-numeric:tabular-nums}
 .dbtn{font-size:11px;padding:2px 9px;border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink)}
 .dbtn.primary{background:color-mix(in srgb,var(--moss) 14%,var(--paper));border-color:color-mix(in srgb,var(--moss) 45%,var(--line));color:#3F5C35;font-weight:600}
 .ditem{border-top:1px solid var(--alt);padding:6px 0 2px}
 .dhead2{display:flex;align-items:baseline;gap:6px}
 .pill{flex:none;font-size:9px;font-weight:600;padding:1px 6px;border-radius:999px}
 .pill.keep{background:rgba(106,143,90,.18);color:#48673C}
 .pill.red{background:rgba(154,91,69,.14);color:#7A4432}
 .dpath{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .dmeta{font-size:10px;color:var(--faint);margin-top:2px}
 .dact{display:flex;justify-content:flex-end;gap:6px;margin-top:4px}
`;

const I = {
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  merge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M8.5 7.5L15.5 11M8.5 16.5L15.5 13"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3h9l5 5v13H6z"/><path d="M14 3v5h5"/><path d="M9 14l2 2 4-4"/></svg>',
  git: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v12a3 3 0 0 0 3 3h6"/><circle cx="18" cy="18" r="2.5"/><circle cx="6" cy="3" r="0"/></svg>',
  diff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 4v16M16 4v16M4 9h8M12 15h8"/></svg>',
};

const staleMerge = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.clock}<span class="t">陈旧笔记（超过 90 天未改动）</span><span class="x">✕</span></div>
  <div class="body">
   <div class="sum"><span class="n">共 12 篇待回顾</span><span class="sub">· 最久 412 天 · 按未改动天数从长到短</span></div>
   <div class="list">
    <div class="row"><span class="days late">412 天</span><div class="main"><div class="p">读书笔记/明清史/张居正与考成法.md</div><div class="m">1,940 字</div></div><button class="open">打开</button></div>
    <div class="row"><span class="days late">338 天</span><div class="main"><div class="p">读书笔记/制度史/驿传与白银.md</div><div class="m">1,346 字</div></div><button class="open">打开</button></div>
    <div class="row"><span class="days mid">214 天</span><div class="main"><div class="p">长期项目/地理志/水系与台地.md</div><div class="m">4,082 字</div></div><button class="open">打开</button></div>
    <div class="row"><span class="days near">104 天</span><div class="main"><div class="p">阅读笔记/一条鞭法的税基.md</div><div class="m">1,526 字</div></div><button class="open">打开</button></div>
   </div>
  </div>
  <div class="foot"><button class="btn">关闭</button></div>
 </div>

 <div class="shell" style="width:780px">
  <div class="head">${I.merge}<span class="t">合并去重</span><span class="x">✕</span></div>
  <div class="body">
   <div class="lead">3 份内容一致 · 合并后保留 1 份，其余 2 份加标记后移入回收站（可恢复，不静默删除）。</div>
   <div class="sec">
    <div class="sec-head">${I.file}<span class="sec-t">保留哪一份</span><span class="sec-b">3 份候选</span></div>
    <div class="sec-body">
     <div class="choice-list">
      <div class="choice on"><span class="radio"></span><div class="ct"><div class="cp">读书笔记/明清史/张居正与考成法.md</div><div class="cm">1,940 字 · 2026/12/4</div></div></div>
      <div class="choice"><span class="radio"></span><div class="ct"><div class="cp">归档/明清史/张居正与考成法（副本）.md</div><div class="cm">1,928 字 · 2026/11/2</div></div></div>
      <div class="choice"><span class="radio"></span><div class="ct"><div class="cp">临时/考成法旧稿.md</div><div class="cm">1,903 字 · 2026/9/18</div></div></div>
     </div>
    </div>
   </div>
   <div class="sec">
    <div class="sec-head">${I.git}<span class="sec-t">怎么合</span><span class="sec-b">二选一</span></div>
    <div class="sec-body">
     <div class="choice-list">
      <div class="choice on"><span class="radio"></span><div class="ct"><div class="cp" style="font-family:inherit">合并到保留份</div><div class="cm">保留份 + 其余几份里不重复的内容，差异行会补进保留份</div></div></div>
      <div class="choice"><span class="radio"></span><div class="ct"><div class="cp" style="font-family:inherit">仅保留保留份</div><div class="cm">保留份内容不动，其余份原样移入回收站</div></div></div>
     </div>
    </div>
   </div>
   <div class="sec">
    <div class="sec-head">${I.diff}<span class="sec-t">合并差异预览</span><span class="sec-b">以保留份为基准</span></div>
    <div class="sec-body">
     <div class="legend"><span>＋ 会补进保留份</span><span>－ 只存在于原来某份</span><span class="stat">＋2 行　－0 行</span></div>
     <div class="diff"><span class="eq">## 考成法的三层考核链</span>
<span class="eq">- 内阁：票拟与稽核</span>
<span class="eq">- 六科：对口监察</span>
<span class="add">- 地方：抚按考成，逐月申报</span>
<span class="add">> 注：副本中补记了万历六年的考成细则。</span></div>
    </div>
   </div>
  </div>
  <div class="foot"><button class="btn">取消</button><button class="btn cta">确认合并去重</button></div>
 </div>
</body></html>`;

const dup = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.copy}<span class="t">重复文件检测</span><span class="x">✕</span></div>
  <div class="body">
   <div class="sum"><span class="n">共 3 组 · 涉及 7 个文件 · 约可节省 2,480 字</span></div>
   <p class="hint">检测只读不改文件：合并去重才动库，且冗余份先进回收站（可恢复）。</p>

   <div class="dcard">
    <div class="dhead"><span class="dbdg exact">精确重复</span><span class="dcnt">3 个文件</span><span class="dwaste">可省 1,928 字</span>
      <button class="dbtn">打开全部</button><button class="dbtn primary">合并去重</button></div>
    <div class="ditem"><div class="dhead2"><span class="pill keep">保留</span><div class="dpath">读书笔记/明清史/张居正与考成法.md</div></div>
      <div class="dmeta">1,940 字 · 48 行 · 2026/12/4</div>
      <div class="dact"><button class="dbtn">复制路径</button><button class="dbtn">打开</button></div></div>
    <div class="ditem"><div class="dhead2"><span class="pill red">冗余</span><div class="dpath">归档/明清史/张居正与考成法（副本）.md</div></div>
      <div class="dmeta">1,928 字 · 48 行 · 2026/11/2</div>
      <div class="dact"><button class="dbtn">复制路径</button><button class="dbtn">打开</button></div></div>
   </div>

   <div class="dcard">
    <div class="dhead"><span class="dbdg approx">近似 82%</span><span class="dcnt">2 个文件</span><span class="dwaste">可省 552 字</span>
      <button class="dbtn">打开全部</button><button class="dbtn" disabled style="opacity:.55">合并去重</button></div>
    <div class="ditem"><div class="dhead2"><span class="pill keep">保留</span><div class="dpath">阅读笔记/一条鞭法的税基.md</div></div>
      <div class="dmeta">1,526 字 · 39 行 · 2026/12/5</div>
      <div class="dact"><button class="dbtn">复制路径</button><button class="dbtn">打开</button></div></div>
   </div>
  </div>
  <div class="foot"><button class="btn">关闭</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p5-stale-merge.html'), staleMerge, 'utf8');
fs.writeFileSync(path.join(OUT, 'p5-dup.html'), dup, 'utf8');
console.log('ok');
