// P9 第二批参考稿：改回真实写作日（780）+ 清理可疑条目（780·危险档）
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
      --bg:#F8F4E9;--card:#EAF0E1;--paper:#FCFAF3;--line:#CFD8BE;--sec:#F1F2E6;
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--danger:#B4534B}
 .shell{background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;
   box-shadow:0 1px 2px rgba(47,58,44,.07),0 12px 32px -8px rgba(47,58,44,.16),inset 0 1px 0 rgba(255,255,255,.6)}
 .head{position:relative;display:flex;align-items:center;gap:8px;padding:12px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
 .head::after{content:'';position:absolute;left:0;right:0;bottom:-1px;height:2px;
   background:linear-gradient(90deg,rgba(106,143,90,.55),rgba(106,143,90,.14) 42%,transparent 82%)}
 .head.danger{background:color-mix(in srgb,var(--danger) 12%,var(--bg))}
 .head.danger::after{background:linear-gradient(90deg,rgba(180,83,75,.62),rgba(180,83,75,.16) 42%,transparent 82%)}
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head.danger svg{color:var(--danger)}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint)}
 .body{padding:14px 16px;color:var(--ink);font-size:12px;
   background-image:linear-gradient(168deg,rgba(255,255,255,.55),rgba(255,255,255,.12) 30%,rgba(255,255,255,0) 52%),
     repeating-linear-gradient(0deg,rgba(47,58,44,.016) 0 1px,transparent 1px 3px),
     repeating-linear-gradient(90deg,rgba(47,58,44,.010) 0 1px,transparent 1px 4px)}
 .foot{display:flex;align-items:center;gap:8px;padding:10px 16px;background:var(--card);border-top:1px solid var(--line);
   background-image:linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0))}
 .fill{flex:1}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:6px;padding:6px 14px;font-size:13px;font-weight:600}
 .btn.cta{background:var(--moss);border-color:var(--moss);color:#F7FBF4}
 .btn.warn{background:color-mix(in srgb,var(--danger) 88%,#000 4%);border-color:var(--danger);color:#FBF3F1}
 .tip{font-size:11px;color:var(--muted);line-height:1.6;margin:0 0 10px}
 .list{max-height:46vh;overflow-y:auto;border:1px solid var(--line);border-radius:6px;padding:4px;background:var(--paper)}
 .row{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:4px}
 .row:nth-child(even){background:rgba(106,143,90,.045)}
 .cb{width:13px;height:13px;border:1px solid var(--faint);border-radius:3px;background:var(--paper);flex:none;position:relative}
 .cb.on{background:var(--moss);border-color:var(--moss)}
 .cb.on::after{content:'';position:absolute;left:3px;top:1px;width:4px;height:7px;border:2px solid #F7FBF4;border-top:0;border-left:0;transform:rotate(42deg)}
 .main{flex:1 1 auto;min-width:0;display:flex;align-items:baseline;gap:6px}
 .lv{flex:0 0 auto;font-family:ui-monospace,Consolas,monospace;font-size:10px;color:var(--muted)}
 .tt{font-size:12px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .file{flex:0 0 auto;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;color:var(--faint)}
 .count{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
`;

const I = {
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  eraser: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20h16"/><path d="M8 16l-3-3 8-8 5 5-7 7z"/></svg>',
};

const rows = (items) => items.map(([lv, t, f, on]) => `
   <div class="row"><span class="cb ${on ? 'on' : ''}"></span><span class="main"><span class="lv">${lv}</span><span class="tt">${t}</span></span><span class="file">${f}</span></div>`).join('');

const redate = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head">${I.clock}<span class="t">把 2026-12-03 的条目改回真实写作日</span><span class="x">✕</span></div>
  <div class="body">
   <p class="tip">依据：快照版本链里，这一节第一次出现的那天（不是收录那天）。只改日期，其它不动；没有快照证据的条目不会出现在这里。</p>
   <div class="list">${rows([
     ['12-03 → 11-28', '台地的分层与古城分布', '11 台地.md', true],
     ['12-03 → 11-28', '古城与台地的对应关系', '11 台地.md', true],
     ['12-03 → 12-01', '八至与范围', '04 八至与范围.md', true],
     ['12-03 → 11-30', '水系与季风', '09 水系.md', false],
     ['12-03 → 11-29', '气候带与水平衡', '08 气候.md', true],
   ])}</div>
  </div>
  <div class="foot"><span class="count">已选 4 / 5 条</span><span class="fill"></span>
   <button class="btn">取消</button><button class="btn warn">改到写作日（4 条）</button></div>
 </div>
</body></html>`;

const cleanup = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:780px">
  <div class="head danger">${I.eraser}<span class="t">清理 2026-12-03 的可疑条目</span><span class="x">✕</span></div>
  <div class="body">
   <p class="tip">这些条目的文件创建日不是这一天，多半是「旧文档被整篇标题收录」。若你今天确实在该文档里新增了某个标题，请取消勾选它。（只删除大纲条目，不会改动任何笔记正文）</p>
   <div class="list">${rows([
     ['H2', '明代考成法的层层考覆', '制度史/明代.md', true],
     ['H3', '考覆与实绩核查', '制度史/明代.md', true],
     ['H1', '地理志总纲', '地理志/00 总纲.md', true],
     ['H2', '台地水源与驻留条件', '11 台地.md', false],
   ])}</div>
  </div>
  <div class="foot"><span class="count">已选 3 / 4 条</span><span class="fill"></span>
   <button class="btn">取消</button><button class="btn warn">删除选中的 3 条</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p9-redate.html'), redate, 'utf8');
fs.writeFileSync(path.join(OUT, 'p9-cleanup.html'), cleanup, 'utf8');
console.log('ok');
