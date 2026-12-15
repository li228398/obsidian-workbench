// V1 参考稿：频道视图顶栏排序键（改前 / 改后）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:26px;background:#EEF1E2;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
   --bg:#F8F4E9;--card:#EAF0E1;--paper:#FCFAF3;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A}
 .wrap{width:780px;background:var(--bg);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-bottom:22px;
   box-shadow:0 1px 2px rgba(47,58,44,.07),0 12px 32px -8px rgba(47,58,44,.16),inset 0 1px 0 rgba(255,255,255,.6)}
 .cap{font-size:11px;letter-spacing:.06em;color:#6A7563;margin:0 0 8px 2px;text-transform:none}
 .cap b{color:var(--ink)}
 .top{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--line);
   background-image:linear-gradient(180deg,rgba(255,255,255,.5),rgba(255,255,255,0))}
 .name{font-size:15px;font-weight:700;color:var(--ink)}
 .count{font-size:11px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:1px 8px;background:var(--paper)}
 .fill{flex:1}
 .sort{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);border-radius:6px;
   background:var(--paper);color:var(--ink);font-size:12px;font-weight:600;padding:5px 9px}
 .sort svg{width:13px;height:13px}
 .sort .caret{display:inline-flex;color:var(--faint)}
 .sort .caret svg{width:12px;height:12px}
 .body{padding:14px}
 .card{border:1px solid var(--line);border-radius:10px;background:var(--card);padding:10px 12px;margin-bottom:8px;
   box-shadow:inset 0 1px 0 rgba(255,255,255,.55)}
 .ct{font-size:13px;font-weight:700;color:var(--ink);margin-bottom:3px}
 .cs{font-size:11px;color:var(--muted)}
`;

const UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 7l4-4 4 4M12 3v14M16 17l-4 4-4-4M12 21V7"/></svg>';
const DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>';

const bars = `
 <p class="cap">改前：<b>「↕ 最近修改 ▾」</b> —— 两个方向不同的字符图标挤在文字两侧，字号与正文同权，看不出「可点开菜单」</p>
 <div class="wrap">
  <div class="top"><span class="name">频道</span><span class="count">领域 · 自动</span><span class="fill"></span>
   <span class="sort">↕ 最近修改 ▾</span></div>
  <div class="body">
   <div class="card"><div class="ct">台地的分层与古城分布</div><div class="cs">11 台地 · 2 天前 · 1 206 字</div></div>
   <div class="card"><div class="ct">古城与台地的对应关系</div><div class="cs">11 台地 · 3 天前 · 636 字</div></div>
  </div>
 </div>

 <p class="cap">改后：<b>线性箭头 + 文字 + 细箭头</b> —— 主轴图标 13px / 折叠箭头 12px 且压成 faint，按钮里三层各司其职</p>
 <div class="wrap">
  <div class="top"><span class="name">频道</span><span class="count">领域 · 自动</span><span class="fill"></span>
   <span class="sort">${UP}最近修改<span class="caret">${DOWN}</span></span></div>
  <div class="body">
   <div class="card"><div class="ct">台地的分层与古城分布</div><div class="cs">11 台地 · 2 天前 · 1 206 字</div></div>
   <div class="card"><div class="ct">古城与台地的对应关系</div><div class="cs">11 台地 · 3 天前 · 636 字</div></div>
  </div>
 </div>
`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${bars}</body></html>`;
fs.writeFileSync(path.join(OUT, 'v1-sort.html'), html, 'utf8');
console.log('ok');
