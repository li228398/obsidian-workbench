// P4 参考稿：按区间导出（780 三卡）+ 导出预览/结果 两件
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
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--danger:#B4534B}
 .shell{background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;
        box-shadow:0 18px 44px -16px rgba(30,38,28,.32),0 3px 10px rgba(30,38,28,.10)}
 .head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
 .head::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;pointer-events:none;
   background:linear-gradient(90deg,rgba(106,143,90,.42),rgba(106,143,90,.08) 46%,transparent 78%)}
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint);font-size:14px}
 .body{padding:14px 16px;background:var(--bg);font-size:12px;color:var(--ink)}
 .lead{font-size:12px;line-height:1.5;color:var(--muted);margin:0 0 12px}
 .sec{border:1px solid var(--line);border-radius:8px;background:var(--paper);overflow:hidden;margin-bottom:12px;
      box-shadow:0 1px 0 rgba(255,255,255,.55) inset,0 1px 2px rgba(30,38,28,.05)}
 .sec:last-child{margin-bottom:0}
 .sec-head{display:flex;align-items:center;gap:6px;padding:6px 12px;
           background:color-mix(in srgb,var(--moss) 8%,var(--paper));
           background-image:linear-gradient(90deg,rgba(106,143,90,.09),transparent 62%);border-bottom:1px solid var(--line)}
 .sec-head svg{width:14px;height:14px;color:var(--moss);opacity:.95;background:rgba(106,143,90,.13);border-radius:4px;padding:3px;box-sizing:content-box}
 .sec-t{font-size:12px;font-weight:600;color:var(--ink)}
 .sec-b{margin-left:auto;font-size:10px;color:var(--muted);white-space:nowrap}
 .sec-body{padding:12px}
 .dates{display:flex;align-items:flex-end;gap:8px}
 .field{display:flex;flex-direction:column;gap:4px}
 .fl{font-size:10px;color:var(--muted);letter-spacing:.04em}
 .fi{height:28px;border:1px solid var(--line);border-radius:6px;background:var(--bg);
     display:flex;align-items:center;padding:0 9px;font-size:12px;color:var(--ink);
     font-variant-numeric:tabular-nums;min-width:118px}
 .arrow{color:var(--faint);padding-bottom:6px}
 .quick{display:flex;gap:6px;margin-top:10px}
 .qbtn{font-size:11px;line-height:1.5;padding:2px 8px;border-radius:999px;border:1px solid var(--line);
       color:var(--muted);background:transparent}
 .dup{margin-top:9px;background:color-mix(in srgb,var(--danger) 8%,var(--paper));
      border:1px solid color-mix(in srgb,var(--danger) 26%,var(--line));border-radius:7px;
      padding:6px 10px;font-size:11px;color:#7A3B34}
 .chips{display:flex;gap:8px;flex-wrap:wrap}
 .chip{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;
       border:1px solid var(--line);font-size:12px;color:var(--muted)}
 .chip.on{background:color-mix(in srgb,var(--moss) 14%,var(--paper));
          border-color:color-mix(in srgb,var(--moss) 60%,var(--line));color:var(--ink);font-weight:600}
 .cb{width:13px;height:13px;border:1px solid var(--line);border-radius:3px;background:var(--bg);
     display:inline-flex;align-items:center;justify-content:center;font-size:9px;color:transparent}
 .chip.on .cb{background:var(--moss);border-color:var(--moss);color:#F7FBF4}
 .hint{margin-top:8px;font-size:11px;color:var(--faint);line-height:1.5}
 .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .fmt{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border:1px solid var(--line);
      border-radius:6px;background:var(--bg);text-align:left}
 .fmt svg{width:15px;height:15px;color:var(--moss);margin-top:2px;flex:none}
 .fmt .tx{display:flex;flex-direction:column;gap:2px;min-width:0}
 .fmt .n{font-size:12px;font-weight:600;line-height:1.35;color:var(--ink)}
 .fmt .d{font-size:10px;line-height:1.35;color:var(--muted)}
 .foot-note{margin-top:10px;font-size:11px;color:var(--faint);line-height:1.5}
 .foot{display:flex;justify-content:space-between;align-items:center;gap:8px;
       padding:10px 16px;background:var(--card);border-top:1px solid var(--line)}
 .foot.end{justify-content:flex-end}
 .sum{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:7px;
      padding:6px 14px;font-size:12px}
 .btn.cta{background:var(--moss);border-color:transparent;color:#F7FBF4;font-weight:600}
 .meta{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:10px;font-size:11px;color:var(--muted)}
 .badge{font-size:10px;padding:1px 8px;border-radius:999px;font-weight:700;letter-spacing:.03em;
        background:color-mix(in srgb,var(--moss) 16%,var(--paper));
        color:color-mix(in srgb,var(--moss) 78%,var(--ink))}
 .fname{display:flex;align-items:baseline;gap:6px;margin-bottom:10px;font-size:11px;color:var(--muted)}
 .fname code{font-family:ui-monospace,Consolas,monospace;font-size:11px;background:var(--card);
             border:1px solid var(--line);border-radius:4px;padding:1px 6px;color:var(--ink)}
 .sumline{font-size:12px;line-height:1.5;color:var(--ink);padding:2px 0}
 .sumline+.sumline{border-top:1px dashed var(--line)}
 .list{max-height:240px;overflow:hidden;border:1px solid var(--line);border-radius:6px;background:var(--paper)}
 .lhead{display:flex;align-items:center;gap:8px;padding:6px 10px;font-size:10px;font-weight:600;
        color:var(--muted);background:var(--card);border-bottom:1px solid var(--line)}
 .row{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--alt)}
 .row:last-child{border-bottom:0}
 .bdg{flex:none;width:3.2em;text-align:center;font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px}
 .bdg.add{background:color-mix(in srgb,var(--moss) 20%,var(--paper));color:#4A6B3E}
 .bdg.mod{background:color-mix(in srgb,#6B8CA8 18%,var(--paper));color:#46617A}
 .p{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
    font-family:ui-monospace,Consolas,monospace;font-size:12px;color:var(--ink)}
 .dt{flex:none;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
 .zip{flex:1;min-width:0;font-family:ui-monospace,Consolas,monospace;font-size:10px;color:var(--faint);
      overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:34%}
 .wd{flex:none;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
`;

const I = {
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M8 14h3M8 18h6"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v11M8 10l4 4 4-4M4 17v3h16v-3"/></svg>',
  zip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v4M10 8h4M12 12v2M10 14h4"/></svg>',
  md: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3h9l5 5v13H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/></svg>',
  csv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/></svg>',
  json: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 4H7a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h2M15 4h2a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2h-2"/></svg>',
  html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 4 3 14 0 18M12 3c-3 4-3 14 0 18"/></svg>',
  ics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/><path d="M9 15l2 2 4-4"/></svg>',
  preview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v11M8 10l4 4 4-4M4 17v3h16v-3"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h10"/><path d="M4 7l0 0"/></svg>',
};

const rangeHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.cal}<span class="t">按区间导出</span><span class="x">✕</span></div>
  <div class="body">
   <p class="lead">手动指定一段历史导出。日常增量请用暂存区的「导出增量」。</p>

   <div class="sec">
    <div class="sec-head">${I.cal}<span class="sec-t">时间区间</span><span class="sec-b">上次 2026-11-20 → 2026-11-30</span></div>
    <div class="sec-body">
     <div class="dates">
      <div class="field"><span class="fl">起</span><span class="fi">2026-12-01</span></div>
      <span class="arrow">→</span>
      <div class="field"><span class="fl">止</span><span class="fi">2026-12-05</span></div>
     </div>
     <div class="quick"><span class="qbtn">沿用上次区间</span><span class="qbtn">上次之后（增量）</span></div>
     <div class="dup">⚠ 这段区间与 2026-11-26 的一次导出重叠 5 天，其中 9 篇内容未再变动</div>
    </div>
   </div>

   <div class="sec">
    <div class="sec-head">${I.filter}<span class="sec-t">纳入范围</span><span class="sec-b">按状态筛选</span></div>
    <div class="sec-body">
     <div class="chips">
      <span class="chip on"><span class="cb">✓</span>新增</span>
      <span class="chip on"><span class="cb">✓</span>修改</span>
      <span class="chip"><span class="cb"></span>改名</span>
      <span class="chip"><span class="cb"></span>已删除</span>
     </div>
     <div class="hint">至少保留一种；文件路径 / 标签的筛选沿用插件设置里的包含规则。</div>
    </div>
   </div>

   <div class="sec">
    <div class="sec-head">${I.out}<span class="sec-t">导出格式</span><span class="sec-b">点即导出</span></div>
    <div class="sec-body">
     <div class="grid">
      <div class="fmt">${I.zip}<span class="tx"><span class="n">ZIP 归档</span><span class="d">保留目录结构，整包带走</span></span></div>
      <div class="fmt">${I.md}<span class="tx"><span class="n">Markdown 年报</span><span class="d">按月成篇，适合直接读</span></span></div>
      <div class="fmt">${I.csv}<span class="tx"><span class="n">CSV 表格</span><span class="d">一行一篇，适合统计</span></span></div>
      <div class="fmt">${I.json}<span class="tx"><span class="n">JSON 数据</span><span class="d">给程序或脚本消费</span></span></div>
      <div class="fmt">${I.html}<span class="tx"><span class="n">HTML 网页</span><span class="d">双击即看，可发给别人</span></span></div>
      <div class="fmt">${I.ics}<span class="tx"><span class="n">iCal 日历</span><span class="d">导入系统日历回看</span></span></div>
     </div>
    </div>
   </div>

   <div class="foot-note">Markdown 按「起」所在月份生成年报；按区间导出不会改动暂存区基线。</div>
  </div>
  <div class="foot"><span class="sum">2026-12-01 → 2026-12-05 · 新增/修改</span><button class="btn">关闭</button></div>
 </div>
</body></html>`;

const listsHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.preview}<span class="t">导出预览 · 2026-12-01 → 2026-12-05</span><span class="x">✕</span></div>
  <div class="body">
   <div class="meta"><span class="badge">ZIP 归档</span><span>约 42 项内容</span></div>
   <div class="fname"><span>将生成</span><code>变动_2026-12-01_2026-12-05.zip</code></div>
   <div class="sec">
    <div class="sec-head">${I.list}<span class="sec-t">将包含</span></div>
    <div class="sec-body">
     <div class="sumline">42 个文件（新增 27 / 修改 15），按原目录结构打包</div>
     <div class="sumline">另附 _变动清单.md 与 _导出日志.md</div>
     <div class="sumline">不包含已删除文件（当前设置：记录但不导出）</div>
    </div>
   </div>
   <div class="list" style="margin-top:10px">
    <div class="lhead"><span class="bdg" style="background:transparent;color:var(--muted);width:3.2em">状态</span><span style="flex:1">文件名</span><span>最新版本</span></div>
    <div class="row"><span class="bdg add">新增</span><span class="p">张居正与考成法.md</span><span class="dt">2026-12-04 21:18</span></div>
    <div class="row"><span class="bdg mod">修改</span><span class="p">一条鞭法的税基.md</span><span class="dt">2026-12-05 09:42</span></div>
    <div class="row"><span class="bdg add">新增</span><span class="p">驿传与白银.md</span><span class="dt">2026-12-03 16:05</span></div>
   </div>
  </div>
  <div class="foot end"><button class="btn">取消</button><button class="btn cta">确认导出 (42)</button></div>
 </div>

 <div class="shell" style="width:780px">
  <div class="head">${I.check}<span class="t">导出完成 · 变动归档</span><span class="x">✕</span></div>
  <div class="body">
   <div class="meta"><span>共 3 个文件</span><span style="color:var(--ink);font-variant-numeric:tabular-nums">合计 4,812 字</span></div>
   <div class="list">
    <div class="row"><span class="p">读书笔记/明清史/张居正与考成法.md</span><span class="zip">→ 明清史/张居正与考成法.md</span><span class="wd">1,940 字</span></div>
    <div class="row"><span class="p">读书笔记/明清史/一条鞭法的税基.md</span><span class="zip">→ 明清史/一条鞭法的税基.md</span><span class="wd">1,526 字</span></div>
    <div class="row"><span class="p">读书笔记/制度史/驿传与白银.md</span><span class="zip">→ 制度史/驿传与白银.md</span><span class="wd">1,346 字</span></div>
   </div>
  </div>
  <div class="foot end"><button class="btn">复制清单</button><button class="btn cta">完成</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p4-range.html'), rangeHtml, 'utf8');
fs.writeFileSync(path.join(OUT, 'p4-lists.html'), listsHtml, 'utf8');
console.log('ok');
