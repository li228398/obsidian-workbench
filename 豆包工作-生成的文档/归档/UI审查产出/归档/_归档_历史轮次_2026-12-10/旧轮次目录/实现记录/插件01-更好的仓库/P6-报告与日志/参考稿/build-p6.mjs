// P6 参考稿：笔记体检（780）+ 使用频次（560）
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
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--clay:#9A5B45;--danger:#B4534B}
 .shell{background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;
        box-shadow:0 18px 44px -16px rgba(30,38,28,.32),0 3px 10px rgba(30,38,28,.10)}
 .head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
 .head::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;pointer-events:none;
   background:linear-gradient(90deg,rgba(106,143,90,.42),rgba(106,143,90,.08) 46%,transparent 78%)}
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint);font-size:14px}
 .body{padding:14px 16px;background:var(--bg);background-image:linear-gradient(168deg,rgba(255,255,255,.40),transparent 36%);
       font-size:12px;color:var(--ink)}
 .lead{font-size:12px;line-height:1.6;color:var(--muted);margin:0 0 12px}
 .sec{border:1px solid var(--line);border-radius:8px;background:var(--paper);overflow:hidden;margin-bottom:12px;
      box-shadow:0 1px 0 rgba(255,255,255,.55) inset,0 1px 2px rgba(30,38,28,.05)}
 .sec:last-child{margin-bottom:0}
 .sec-head{display:flex;align-items:center;gap:6px;padding:6px 12px;background:color-mix(in srgb,var(--moss) 8%,var(--paper));
   background-image:linear-gradient(90deg,rgba(106,143,90,.09),transparent 62%);border-bottom:1px solid var(--line)}
 .sec-head svg{width:14px;height:14px;color:var(--moss);background:rgba(106,143,90,.13);border-radius:4px;padding:3px;box-sizing:content-box}
 .sec-t{font-size:12px;font-weight:600;color:var(--ink)}
 .sec-b{margin-left:auto;font-size:10px;color:var(--muted);white-space:nowrap}
 .sec-body{padding:12px}
 .chips{display:flex;gap:8px;margin-bottom:10px}
 .chip{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;
   border:1px solid var(--line);font-size:12px;color:var(--muted)}
 .chip.on{background:color-mix(in srgb,var(--moss) 14%,var(--paper));border-color:color-mix(in srgb,var(--moss) 60%,var(--line));color:var(--ink);font-weight:600}
 .rd{width:12px;height:12px;border-radius:50%;border:1px solid var(--line);background:var(--paper)}
 .chip.on .rd{border:4px solid var(--moss)}
 .grp+.grp{margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}
 .grp-t{font-size:11px;font-weight:600;color:var(--muted);margin-bottom:6px;letter-spacing:.02em}
 .opt{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--ink);padding:2px 0}
 .opt input{width:13px;height:13px;accent-color:#6A8F5A}
 .opt.sub{padding-left:22px;color:var(--muted)}
 .sel{border:1px solid var(--line);border-radius:6px;background:var(--bg);padding:2px 8px;font-size:11px;color:var(--ink)}
 .scanrow{display:flex;justify-content:space-between;align-items:center;margin-top:12px}
 .scan-hint{font-size:11px;color:var(--faint)}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:7px;padding:6px 14px;font-size:12px}
 .btn.cta{background:var(--moss);border-color:transparent;color:#F7FBF4;font-weight:600}
 .btn.warn{background:var(--danger);border-color:transparent;color:#fff;font-weight:600}
 .status{font-size:11px;color:var(--muted);background:var(--paper);padding:4px 0;border-bottom:1px dashed var(--line);margin-bottom:8px}
 .item{border:1px solid var(--line);border-radius:7px;background:var(--bg);padding:7px 10px;margin-bottom:6px}
 .ihead{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
 .bdg{font-size:9px;padding:1px 6px;border-radius:999px;border:1px solid var(--line)}
 .bdg.meta{color:#7A4432;border-color:rgba(154,91,69,.45)}
 .bdg.fmt{color:#48673C;border-color:rgba(106,143,90,.45)}
 .ipath{font-size:11.5px;font-weight:600;color:var(--ink);word-break:break-all}
 .idet{font-size:11px;color:var(--muted);margin-top:2px;word-break:break-all}
 .isample{margin-top:4px;font-size:11px;line-height:1.45}
 .ib{color:var(--faint);word-break:break-all}
 .ia{color:#48673C;word-break:break-all}
 .foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;background:var(--card);border-top:1px solid var(--line)}
 .urow{display:flex;align-items:center;gap:10px;padding:4px 0}
 .urank{width:1.6em;text-align:right;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
 .umain{flex:1;min-width:0}
 .uname{font-size:12px;color:var(--ink)}
 .ubar{height:4px;margin-top:4px;border-radius:999px;background:rgba(207,216,190,.6);overflow:hidden}
 .ubar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,rgba(106,143,90,.55),#6A8F5A)}
 .ucount{font-size:11px;color:var(--muted);font-family:ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums}
`;

const I = {
  steth: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v5a4 4 0 0 0 8 0V3"/><path d="M10 11v4a5 5 0 0 0 10 0v-2"/><circle cx="20" cy="11" r="2"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9z"/><path d="M9 13l2 2 4-4"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
};

const health = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.steth}<span class="t">笔记体检</span><span class="x">✕</span></div>
  <div class="body">
   <div class="lead">一处修两类问题：元数据（本地化长日期、会让 frontmatter 变非法 YAML 的 {} 根节点）与文本格式（CJK 空格、全角空格、零宽字符）。扫描只读，写入前自动备份原文。</div>

   <div class="sec">
    <div class="sec-head">${I.list}<span class="sec-t">扫描什么</span><span class="sec-b">可多选</span></div>
    <div class="sec-body">
     <div class="chips"><span class="chip on"><span class="rd"></span>全库</span><span class="chip"><span class="rd"></span>当前笔记</span></div>
     <div class="grp">
      <div class="grp-t">元数据</div>
      <label class="opt"><input type="checkbox" checked>本地化日期 / 空 {} 根节点</label>
      <label class="opt sub">日期写成：<span class="sel">2024-04-22 10:37:52（日期 + 时间） ▾</span></label>
     </div>
     <div class="grp">
      <div class="grp-t">格式 · 安全档（改了也不会动语义）</div>
      <label class="opt"><input type="checkbox" checked>CJK 之间多余空格</label>
      <label class="opt"><input type="checkbox" checked>全角空格 U+3000</label>
      <label class="opt"><input type="checkbox" checked>零宽字符 / BOM / 不换行空格</label>
      <label class="opt"><input type="checkbox" checked>行内连续空格压成一个</label>
     </div>
     <div class="grp">
      <div class="grp-t">格式 · 谨慎档</div>
      <label class="opt"><input type="checkbox">段落内异常断行合并（可能误合并小标题，建议先用「逐条修复」）</label>
     </div>
     <div class="scanrow"><span class="scan-hint">扫描只读，不改任何文件。</span><button class="btn cta">开始扫描</button></div>
    </div>
   </div>

   <div class="sec">
    <div class="sec-head">${I.clip}<span class="sec-t">体检结果</span><span class="sec-b">扫描后填充</span></div>
    <div class="sec-body">
     <div class="status">共 7 篇需要处理：元数据 4 篇 · 格式 5 篇（23 处）。下面列出前 7 篇。</div>
     <div class="item">
      <div class="ihead"><span class="bdg meta">元数据</span><span class="bdg fmt">格式</span><span class="ipath">读书笔记/明清史/张居正与考成法.md</span></div>
      <div class="idet">created: 2026年4月17日 14:30 → 2026-04-17 14:30:00　·　空格 6 · 全角空格 2</div>
      <div class="isample"><div class="ib">前：考成法 是 明代 的 考核 制度</div><div class="ia">后：考成法是明代的考核制度</div></div>
     </div>
     <div class="item">
      <div class="ihead"><span class="bdg meta">元数据</span><span class="ipath">读书笔记/制度史/驿传与白银.md</span></div>
      <div class="idet">删 1 个 {} 行</div>
     </div>
     <div class="item">
      <div class="ihead"><span class="bdg fmt">格式</span><span class="ipath">长期项目/地理志/水系与台地.md</span></div>
      <div class="idet">零宽 3 · 压空格 4</div>
     </div>
    </div>
   </div>
  </div>
  <div class="foot"><button class="btn warn">一键修复全部（7 篇）</button><button class="btn">逐条修复</button><button class="btn">关闭</button></div>
 </div>
</body></html>`;

const usage = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.chart}<span class="t">使用频次 · 近 4 周</span><span class="x">✕</span></div>
  <div class="body">
   <div class="lead">只统计入口点击（视图 / 命令）的 id 与时间，不涉及笔记内容。攒够一周后会按真实点击重排功能菜单的视图分组。</div>
   <div class="urow"><span class="urank">1</span><div class="umain"><div class="uname">变动日记</div><div class="ubar"><i style="width:100%"></i></div></div><span class="ucount">42 次</span></div>
   <div class="urow"><span class="urank">2</span><div class="umain"><div class="uname">仪表盘</div><div class="ubar"><i style="width:74%"></i></div></div><span class="ucount">31 次</span></div>
   <div class="urow"><span class="urank">3</span><div class="umain"><div class="uname">暂存区</div><div class="ubar"><i style="width:52%"></i></div></div><span class="ucount">22 次</span></div>
   <div class="urow"><span class="urank">4</span><div class="umain"><div class="uname">知识地图</div><div class="ubar"><i style="width:26%"></i></div></div><span class="ucount">11 次</span></div>
   <div class="urow"><span class="urank">5</span><div class="umain"><div class="uname">tag: #考成法</div><div class="ubar"><i style="width:12%"></i></div></div><span class="ucount">5 次</span></div>
  </div>
  <div class="foot"><button class="btn">关闭</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p6-health.html'), health, 'utf8');
fs.writeFileSync(path.join(OUT, 'p6-usage.html'), usage, 'utf8');
console.log('ok');
