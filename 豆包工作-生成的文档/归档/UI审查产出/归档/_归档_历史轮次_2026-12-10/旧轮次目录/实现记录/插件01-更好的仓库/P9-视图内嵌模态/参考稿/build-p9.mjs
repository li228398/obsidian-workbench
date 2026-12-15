// P9 参考稿：频道编辑（560）+ 忽略文件夹/标签（560）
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
 .head svg{width:17px;height:17px;color:var(--moss);flex:none}
 .head .t{flex:1;font-size:15px;font-weight:700;color:var(--ink)}
 .head .x{color:var(--faint)}
 .body{padding:14px 16px;color:var(--ink);font-size:12px;
   background-image:linear-gradient(168deg,rgba(255,255,255,.55),rgba(255,255,255,.12) 30%,rgba(255,255,255,0) 52%),
     repeating-linear-gradient(0deg,rgba(47,58,44,.016) 0 1px,transparent 1px 3px),
     repeating-linear-gradient(90deg,rgba(47,58,44,.010) 0 1px,transparent 1px 4px)}
 .foot{display:flex;align-items:center;gap:8px;padding:10px 16px;background:var(--card);border-top:1px solid var(--line);
   background-image:linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0))}
 .foot .fill{flex:1}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:6px;padding:6px 14px;font-size:13px;font-weight:600}
 .btn.cta{background:var(--moss);border-color:var(--moss);color:#F7FBF4}
 .btn.danger{color:var(--danger);border-color:color-mix(in srgb,var(--danger) 40%,var(--line))}

 /* 频道编辑 */
 .mrow{display:flex;align-items:center;gap:10px;margin-bottom:10px}
 .mlabel{width:44px;flex:none;font-size:12px;color:var(--muted)}
 .minput{flex:1;border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);
   font-size:13px;padding:6px 9px}
 .msrc{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
 .msrc-card{border:1px solid var(--line);border-radius:8px;background:var(--paper);padding:9px 11px}
 .msrc-card.on{border-color:var(--moss);background:color-mix(in srgb,var(--moss) 10%,var(--paper));
   box-shadow:inset 0 0 0 1px rgba(106,143,90,.35)}
 .msrc-t{font-size:12px;font-weight:700;color:var(--ink);margin-bottom:3px}
 .msrc-s{font-size:11px;line-height:1.5;color:var(--muted)}
 .mhint{font-size:11px;color:var(--faint);margin-bottom:8px}
 .mchip{display:flex;align-items:center;gap:6px;margin-bottom:6px}
 .msel{border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);font-size:12px;padding:5px 7px}
 .mval{flex:1;border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--ink);font-size:12px;padding:5px 8px}
 .micon{width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;
   border:1px solid var(--line);border-radius:6px;background:var(--paper);color:var(--muted)}
 .micon svg{width:13px;height:13px}
 .madd{border:1px dashed color-mix(in srgb,var(--moss) 45%,var(--line));background:transparent;color:var(--moss);
   border-radius:6px;padding:5px 10px;font-size:12px;font-weight:600;margin-top:2px}
 .mcount{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}

 /* 忽略选择 */
 .etitle{font-size:12px;font-weight:700;color:var(--muted);margin-bottom:4px}
 .etitle.sp{margin-top:14px}
 .ehint{font-size:11px;color:var(--faint);margin-bottom:6px}
 .einput{width:100%;font-size:13px;padding:6px 9px;border-radius:6px;border:1px solid var(--line);
   background:var(--paper);color:var(--ink)}
 .echips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
 .echip{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--ink);
   padding:2px 8px;border-radius:999px;background:var(--paper);border:1px solid var(--line)}
 .echip svg{width:12px;height:12px;color:var(--muted)}
 .eempty{font-size:11px;color:var(--faint)}
`;

const I = {
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  ban: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
};

const edit = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.sliders}<span class="t">编辑频道</span><span class="x">✕</span></div>
  <div class="body">
   <div class="mrow"><span class="mlabel">名称</span><input class="minput" value="待读文献"></div>

   <div class="msrc">
    <div class="msrc-card on"><div class="msrc-t">从领域派生</div><div class="msrc-s">选一个领域，自动生成条件；标签变了会自动跟上</div></div>
    <div class="msrc-card"><div class="msrc-t">自由组合</div><div class="msrc-s">任意属性 + 判断方式 + 值，可跨属性混搭</div></div>
   </div>

   <div class="mhint">下面是自动填好的条件，可以直接改；改过之后就按自建频道保存。</div>
   <div class="mchip"><select class="msel"><option>标签</option></select><select class="msel"><option>包含</option></select>
     <input class="mval" value="地理志"><span class="micon">${I.ban}</span><span class="micon">${I.trash}</span></div>
   <div class="mchip"><select class="msel"><option>阅读状态</option></select><select class="msel"><option>等于</option></select>
     <input class="mval" value="未读"><span class="micon">${I.ban}</span><span class="micon">${I.trash}</span></div>
   <button class="madd">＋ 添加条件</button>
  </div>
  <div class="foot">
   <span class="mcount">当前符合 23 篇 · 判定在读盘前完成</span>
   <span class="fill"></span>
   <button class="btn danger">删除频道</button>
   <button class="btn">取消</button>
   <button class="btn cta">保存为频道</button>
  </div>
 </div>
</body></html>`;

const excl = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.filter}<span class="t">选择要忽略的文件夹 / 标签</span><span class="x">✕</span></div>
  <div class="body">
   <div class="etitle">文件夹（其下所有笔记不计入达标考核）</div>
   <div class="ehint">开始输入时，Obsidian 会自动列出匹配文件夹，选中即可忽略。</div>
   <input class="einput" placeholder="输入文件夹名…">
   <div class="echips">
    <span class="echip">99 归档${I.x}</span>
    <span class="echip">模板${I.x}</span>
    <span class="echip">剪藏${I.x}</span>
   </div>

   <div class="etitle sp">标签（带该标签的笔记不计入达标考核，如 日记）</div>
   <div class="ehint">开始输入时，Obsidian 会自动列出匹配标签，选中即可忽略。</div>
   <input class="einput" placeholder="输入标签名…">
   <div class="echips"><span class="eempty">（尚未选择标签）</span></div>
  </div>
  <div class="foot">
   <span class="fill"></span>
   <button class="btn">取消</button>
   <button class="btn cta">确定</button>
  </div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p9-edit.html'), edit, 'utf8');
fs.writeFileSync(path.join(OUT, 'p9-excl.html'), excl, 'utf8');
console.log('ok');
