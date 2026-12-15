// P8 参考稿：新手引导（560）+ 笔记重构·动作版（780）+ 笔记重构·大纲选择（780）+ 功能菜单（640）
// 规则与 P7 相同：CSS 与 styles.css 的共享层同源（外壳投影 / 斜光 / 纸纤维 / 标题条 2px 收边 / 分节卡）。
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
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--danger:#B4534B}
 .shell{background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;
        box-shadow:0 1px 2px rgba(47,58,44,.07),0 12px 32px -8px rgba(47,58,44,.16),inset 0 1px 0 rgba(255,255,255,.6)}
 .head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
 .head::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;pointer-events:none;
   background:linear-gradient(90deg,rgba(106,143,90,.55),rgba(106,143,90,.14) 42%,transparent 82%)}
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint);font-size:14px}
 .body{padding:14px 16px;color:var(--ink);font-size:12px;
   background-image:linear-gradient(168deg,rgba(255,255,255,.55),rgba(255,255,255,.12) 30%,rgba(255,255,255,0) 52%),
     repeating-linear-gradient(0deg,rgba(47,58,44,.016) 0 1px,transparent 1px 3px),
     repeating-linear-gradient(90deg,rgba(47,58,44,.010) 0 1px,transparent 1px 4px)}
 .foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 16px;background:var(--card);
   border-top:1px solid var(--line);background-image:linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0))}
 .foot .spacer{flex:1}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:6px;padding:6px 14px;font-size:13px;font-weight:600}
 .btn.cta{background:var(--moss);border-color:var(--moss);color:#F7FBF4}
 .mono{font-family:ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums}

 /* 分节卡（vc-sec-card） */
 .sec{border:1px solid color-mix(in srgb,var(--line) 82%,var(--faint));border-radius:10px;background:var(--sec);
      overflow:hidden;margin-bottom:10px;box-shadow:inset 0 1px 0 rgba(255,255,255,.55),0 2px 6px -3px rgba(47,58,44,.14)}
 .sec:last-child{margin-bottom:0}
 .sec-head{display:flex;align-items:center;gap:6px;padding:2px 0 8px;margin:0 12px;
   border-bottom:1px solid rgba(207,216,190,.8);background-image:linear-gradient(90deg,rgba(106,143,90,.09),transparent 62%)}
 .sec-head svg{width:13px;height:13px;color:var(--moss);flex:none}
 .sec-t{flex:1;font-size:13px;font-weight:700;color:var(--ink);letter-spacing:.02em}
 .sec-b{font-size:10px;color:var(--muted);border-radius:999px;padding:1px 8px;background:rgba(106,143,90,.12)}
 .sec-body{padding:9px 12px 11px;font-size:12px;line-height:1.55;color:var(--muted)}

 /* 新手引导 */
 .guide-intro{font-size:13px;line-height:1.75;color:var(--ink);margin:0 0 14px}
 .guide-tip{margin-top:12px;font-size:12px;line-height:1.5;color:var(--faint)}

 /* 笔记重构 · 动作版 */
 .info{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--muted);margin-bottom:10px;
   background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
 .info .path{color:var(--muted);font-family:ui-monospace,Consolas,monospace;font-size:12px}
 .outline-wrap{border:1px solid var(--line);border-radius:8px;background:var(--paper);margin-bottom:12px;overflow:hidden}
 .outline-head svg{width:13px;height:13px;color:var(--moss);flex:none}
 .outline-head{display:flex;align-items:center;gap:6px;padding:8px 10px;font-size:12px;font-weight:700;color:var(--ink);
   border-bottom:1px dashed var(--line);background:color-mix(in srgb,var(--moss) 6%,var(--paper))}
 .outline-row{display:flex;align-items:baseline;gap:8px;padding:4px 10px;font-size:12px;color:var(--muted)}
 .outline-row.l1{padding-left:10px;font-weight:700;color:var(--ink)}
 .outline-row.l2{padding-left:24px}
 .outline-row .n{flex:1}
 .outline-row .c{font-size:11px;color:var(--faint);font-family:ui-monospace,Consolas,monospace}
 .sm-section{font-size:11px;font-weight:700;color:var(--moss);letter-spacing:.04em;margin:12px 0 6px;
   display:flex;align-items:center;gap:6px}
 .sm-section::after{content:'';flex:1;height:1px;background:linear-gradient(90deg,rgba(106,143,90,.28),transparent)}
 .op{display:flex;flex-direction:column;gap:3px;width:100%;text-align:left;padding:8px 10px;margin-bottom:6px;
   border:1px solid var(--line);border-radius:8px;background:var(--paper)}
 .op-t{font-size:12px;font-weight:700;color:var(--ink)}
 .op-d{font-size:11px;line-height:1.5;color:var(--muted)}
 .op.off{opacity:.55}

 /* 大纲选择 */
 .bar{display:flex;align-items:center;gap:8px;margin-bottom:10px}
 .bar-label{font-size:12px;color:var(--muted)}
 .sel{border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);font-size:12px;padding:4px 8px}
 .bar .grow{flex:1}
 .tree{border:1px solid var(--line);border-radius:10px;background:var(--paper);overflow:hidden}
 .trow{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid rgba(207,216,190,.55);font-size:12px}
 .trow:last-child{border-bottom:none}
 .trow .box{width:13px;height:13px;border:1px solid var(--faint);border-radius:4px;flex:none}
 .trow .box.on{background:var(--moss);border-color:var(--moss);position:relative}
 .trow .box.on::after{content:'';position:absolute;left:3px;top:1px;width:5px;height:8px;border:2px solid #F7FBF4;border-top:0;border-left:0;transform:rotate(42deg)}
 .trow .h{font-size:11px;color:var(--faint);font-family:ui-monospace,Consolas,monospace;width:22px}
 .trow .n{flex:1;color:var(--ink)}
 .trow .c{font-size:11px;color:var(--faint);font-family:ui-monospace,Consolas,monospace}
 .trow.l2{padding-left:28px}.trow.l3{padding-left:46px}
 .status{margin-top:10px;font-size:12px;color:var(--muted)}

 /* 功能菜单 */
 .fm-search{display:flex;align-items:center;gap:8px;margin-bottom:10px;border:1px solid var(--line);border-radius:8px;
   background:var(--paper);padding:7px 10px}
 .fm-search svg{width:15px;height:15px;color:var(--faint);flex:none}
 .fm-search .ph{color:var(--faint);font-size:12px;flex:1}
 .tabs{display:flex;gap:6px;margin-bottom:10px}
 .tab{font-size:12px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--paper);color:var(--muted)}
 .tab.on{background:color-mix(in srgb,var(--moss) 16%,var(--paper));border-color:var(--moss);color:var(--ink);font-weight:700}
 .row{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;font-size:12px;color:var(--ink)}
 .row:nth-child(odd){background:rgba(106,143,90,.05)}
 .row svg{width:13px;height:13px;color:var(--moss);flex:none}
 .row .tag{margin-left:auto;font-size:10px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:0 7px}
`;

const I = {
  bookOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 6v15"/><path d="M3 5.5A2 2 0 0 1 5 4h5a2 2 0 0 1 2 2v15a2 2 0 0 0-2-2H5a2 2 0 0 1-2-2z"/><path d="M21 5.5A2 2 0 0 0 19 4h-5a2 2 0 0 0-2 2v15a2 2 0 0 1 2-2h5a2 2 0 0 0 2-2z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.3l2.4 2.4 4.6-4.8"/></svg>',
  split: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v6"/><path d="M12 9l-5 5v7M12 9l5 5v7"/><path d="M4 18h6M14 18h6"/></svg>',
  tree: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 4h11M9 12h11M9 20h11"/><path d="M4 4h1M4 12h1M4 20h1"/></svg>',
  hash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z"/><path d="M9 3v18"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
};

const guide = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.bookOpen}<span class="t">插件介绍 / 新手引导</span><span class="x">✕</span></div>
  <div class="body">
   <p class="guide-intro">「更好的仓库」是一套类 git 的本地变动追踪 + 类图书馆的笔记整理工具：记录文件每次变动、按阅读状态管理书库、并帮你自动分类与编号。不需要 git 也能在移动端运行。</p>

   <div class="sec">
    <div class="sec-head">${I.check}<span class="sec-t">① 看变动</span></div>
    <div class="sec-body">打开「仓库仪表盘 / 看板」或「变动日历」，先看全库最近发生了什么。</div>
   </div>
   <div class="sec">
    <div class="sec-head">${I.check}<span class="sec-t">② 理书库</span></div>
    <div class="sec-body">用「阅读画像 / 书架 / 读书日历」管理阅读状态与进度。</div>
   </div>
   <div class="sec">
    <div class="sec-head">${I.check}<span class="sec-t">③ 自动整理</span></div>
    <div class="sec-body">用「自动分类与编号」按规则归位笔记，用「批量属性 / 标签」批量补元数据。</div>
   </div>

   <div class="guide-tip">提示：随时从命令面板「更好的仓库：仓库与书架：功能菜单」或左侧 ribbon 图标打开本菜单，按位置快速找到所有视图与模态。</div>
  </div>
  <div class="foot"><button class="btn cta">知道了</button></div>
 </div>
</body></html>`;

const refactor = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.split}<span class="t">笔记重构 · 按当前位置拆分 / 移动 / 合并</span><span class="x">✕</span></div>
  <div class="body">
   <div class="info">
    <span class="path">长期项目/地理志/11 台地.md</span>
    <span>第 42 行</span>
    <span>当前标题：H2「台地的分层与古城分布」</span>
   </div>

   <div class="outline-wrap">
    <div class="outline-head">${I.tree}<span>大纲速览（每节字数）</span></div>
    <div class="outline-row l1"><span class="n">11 台地</span><span class="c">1 842 字</span></div>
    <div class="outline-row l2"><span class="n">台地的分层与古城分布</span><span class="c">1 206 字</span></div>
    <div class="outline-row l2"><span class="n">古城与台地的对应关系</span><span class="c">636 字</span></div>
   </div>

   <div class="sm-section">拆分（生成新文件）</div>
   <button class="op"><span class="op-t">按大纲等级拆分（H1–H6）</span><span class="op-d">把整篇按所选标题层级切分为多篇独立笔记（约 1 842 字）；原段落替换为指向新文件的链接，新文件记录「来源」、原笔记记录「拆分至」。</span></button>
   <button class="op"><span class="op-t">仅拆分当前大纲</span><span class="op-d">把 H2「台地的分层与古城分布」及其子大纲（到下一个同级标题为止）（约 1 206 字）拆成独立笔记。</span></button>
   <button class="op"><span class="op-t">拆分当前大纲及以下内容</span><span class="op-d">从 H2 所在行到文末的全部内容（约 1 842 字）拆成独立笔记。</span></button>

   <div class="sm-section">移动（追加到其它文件）</div>
   <button class="op"><span class="op-t">仅移动当前大纲</span><span class="op-d">把 H2 子树（约 1 206 字）追加到另一篇笔记末尾，目标记录「合并自」、原笔记记录「移动至」。</span></button>
   <button class="op off"><span class="op-t">移动当前大纲及以下内容</span><span class="op-d">需将光标置于某个标题下。</span></button>

   <div class="sm-section">合并（删除原文件）</div>
   <button class="op"><span class="op-t">合并整篇 → 其它文件</span><span class="op-d">把当前整篇笔记内容（约 1 842 字）追加到另一篇笔记末尾，并删除原文件；目标记录「合并自」。</span></button>
  </div>
  <div class="foot"><span class="spacer"></span><button class="btn">打开大纲视图（可勾选多个标题）</button><button class="btn">关闭</button></div>
 </div>
</body></html>`;

const outline = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.tree}<span class="t">笔记重构 · 大纲选择</span><span class="x">✕</span></div>
  <div class="body">
   <div class="info"><span class="path">长期项目/地理志/11 台地.md</span><span>已选 2 节 · 约 1 206 字</span></div>

   <div class="bar">
    <span class="bar-label">范围：</span>
    <select class="sel"><option>子树（本章节 + 全部子章节）</option></select>
    <span class="grow"></span>
    <button class="btn">折叠 / 展开</button>
    <button class="btn">⋯ 重构</button>
   </div>

   <div class="tree">
    <div class="trow"><span class="box"></span><span class="h">H1</span><span class="n">11 台地</span><span class="c">1 842 字</span></div>
    <div class="trow l2"><span class="box on"></span><span class="h">H2</span><span class="n">台地的分层与古城分布</span><span class="c">1 206 字</span></div>
    <div class="trow l3"><span class="box on"></span><span class="h">H3</span><span class="n">古城与台地的对应关系</span><span class="c">636 字</span></div>
    <div class="trow l3"><span class="box"></span><span class="h">H3</span><span class="n">台地高度与视野</span><span class="c">570 字</span></div>
    <div class="trow l2"><span class="box"></span><span class="h">H2</span><span class="n">台地水源与驻留条件</span><span class="c">636 字</span></div>
   </div>

   <div class="status">已选 2 节 · 预计生成 2 篇笔记 · 源文件保留 1 处链接</div>
  </div>
  <div class="foot"><span class="spacer"></span><button class="btn">关闭</button></div>
 </div>
</body></html>`;

const menu = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:640px">
  <div class="head">${I.grid}<span class="t">功能菜单</span><span class="x">✕</span></div>
  <div class="body">
   <div class="fm-search">${I.search}<span class="ph">搜索视图 / 模态…</span></div>
   <div class="tabs"><span class="tab on">常用</span><span class="tab">变动</span><span class="tab">书库</span><span class="tab">整理</span><span class="tab">系统</span></div>

   <div class="row">${I.cal}<span>变动日历</span><span class="tag">视图</span></div>
   <div class="row">${I.book}<span>书架</span><span class="tag">视图</span></div>
   <div class="row">${I.sliders}<span>阅读画像</span><span class="tag">视图</span></div>
   <div class="row">${I.hash}<span>自动分类与编号</span><span class="tag">命令</span></div>
   <div class="row">${I.list}<span>本文变更清单</span><span class="tag">模态</span></div>
   <div class="row">${I.tree}<span>笔记重构 · 大纲选择</span><span class="tag">模态</span></div>
  </div>
  <div class="foot"><button class="btn">关闭</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p8-guide.html'), guide, 'utf8');
fs.writeFileSync(path.join(OUT, 'p8-refactor.html'), refactor, 'utf8');
fs.writeFileSync(path.join(OUT, 'p8-outline.html'), outline, 'utf8');
fs.writeFileSync(path.join(OUT, 'p8-menu.html'), menu, 'utf8');
console.log('ok');
