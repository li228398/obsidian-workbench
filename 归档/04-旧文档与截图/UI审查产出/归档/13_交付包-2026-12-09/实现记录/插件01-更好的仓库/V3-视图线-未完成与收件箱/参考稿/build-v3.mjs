// V3 参考稿：未完成笔记 + 收件箱（字符箭头 / 全角＋ / "!" → 线性图标）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:24px;background:#EEF1E2;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  --bg:#F8F4E9;--card:#EAF0E1;--paper:#FCFAF3;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;
  --moss:#5E8C5C;--amber:#A9781F;--sediment:#8A7233;--danger:#B4534B;--accent:#6A8F5A}
 h1{font-size:15px;color:var(--ink);margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px}
 .sec{width:1080px;margin-bottom:20px}
 .sec>.cap{font-size:11px;color:#6A7563;margin:0 0 7px 2px}
 .sec>.cap b{color:var(--ink)}
 .pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}
 .panel{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:12px 14px;
  box-shadow:0 1px 2px rgba(47,58,44,.07),0 10px 26px -10px rgba(47,58,44,.18),inset 0 1px 0 rgba(255,255,255,.6)}
 .tag{display:inline-block;font-size:10px;letter-spacing:.05em;color:var(--muted);border:1px solid var(--line);
  border-radius:999px;padding:1px 7px;background:var(--paper);margin-bottom:10px}
 .tag.after{color:#4F6B41;border-color:#B7C8A6;background:#F2F6EA}
 .ico{display:inline-flex;align-items:center;padding:2px;border-radius:4px;background:color-mix(in srgb,currentColor 12%,transparent)}
 .ico svg{width:13px;height:13px}
 .mute{color:var(--muted)} .warm{color:var(--amber)}
 .barrow{display:flex;align-items:center;gap:8px;margin-bottom:8px}
 .toggle{width:24px;height:24px;border:1px solid var(--line);border-radius:4px;background:transparent;
  display:inline-flex;align-items:center;justify-content:center;color:var(--muted);font-size:11px;flex:none}
 .toggle svg{width:14px;height:14px}
 .titles{flex:1;min-width:0}
 .t1{font-size:13px;font-weight:700;color:var(--ink)}
 .t2{font-size:10px;color:var(--faint)}
 .btn{font-size:11px;font-weight:600;padding:4px 10px;border-radius:6px;background:var(--accent);color:#fff;border:none;display:inline-flex;align-items:center;gap:4px;flex:none}
 .hint{display:flex;align-items:center;gap:6px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;
  background:var(--paper);font-size:11px;color:var(--muted)}
 .hint .act{margin-left:auto;color:var(--moss);font-weight:600}
 .hint .bang{font-weight:700;color:var(--muted)}
 .banner{margin-top:10px;border:1px dashed var(--line);border-radius:8px;padding:12px;background:var(--paper);
  display:flex;align-items:center;gap:10px}
 .banner .txt{flex:1;font-size:11px;color:var(--muted);line-height:1.5}
`;

const I = {
  chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
  chevRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10.3 3.9 2.5 17a2 2 0 0 0 1.7 3h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
  folderPlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/></svg>',
};

const secInbox = `
 <div class="sec">
  <p class="cap">① 收件箱 · 头部：<b>折叠键「▸ / ▾」与提示条「!」→ chevron / alert-triangle</b>（字符不再当图标用，补 aria-label）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span>
    <div class="barrow">
     <span class="toggle">▾</span>
     <span class="titles"><span class="t1">待分流 12</span></span>
     <span class="t1" style="font-size:11px">已处理 4</span>
     <button class="btn">新建</button>
    </div>
    <div class="hint"><span class="bang">!</span><span>3 条规则未勾选「含子文件夹」</span><span class="act">去勾选 ›</span></div>
   </div>
   <div class="panel"><span class="tag after">改后</span>
    <div class="barrow">
     <span class="toggle"><span class="ico mute">${I.chevDown}</span></span>
     <span class="titles"><span class="t1">待分流 12</span></span>
     <span class="t1" style="font-size:11px">已处理 4</span>
     <button class="btn">新建</button>
    </div>
    <div class="hint"><span class="ico warm">${I.alert}</span><span>3 条规则未勾选「含子文件夹」</span><span class="act">去勾选 ›</span></div>
   </div>
  </div>
 </div>`;

const secIncomplete = `
 <div class="sec">
  <p class="cap">② 未完成笔记 · 空分组横幅：<b>「＋ 新建分组」→ folder-plus 图标 + 文字</b>（不再用全角加号冒充图标）</p>
  <div class="pair">
   <div class="panel"><span class="tag">改前</span>
    <div class="banner"><span class="txt">还没有分组。新建分组可按你的维度（标签 / 文件夹 / 关键词）归类这些笔记。</span>
     <button class="btn">＋ 新建分组</button></div>
   </div>
   <div class="panel"><span class="tag after">改后</span>
    <div class="banner"><span class="txt">还没有分组。新建分组可按你的维度（标签 / 文件夹 / 关键词）归类这些笔记。</span>
     <button class="btn"><span class="ico" style="color:#fff">${I.folderPlus}</span>新建分组</button></div>
   </div>
  </div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V3 · 视图线（未完成笔记 / 收件箱）</h1>
 <p class="lead">这批不再动颜色，只把「用字符冒充图标」的地方收干净：字符箭头、全角加号、感叹号，统一换 lucide。</p>
 ${secInbox}${secIncomplete}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v3-head.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v3-head.html'));
