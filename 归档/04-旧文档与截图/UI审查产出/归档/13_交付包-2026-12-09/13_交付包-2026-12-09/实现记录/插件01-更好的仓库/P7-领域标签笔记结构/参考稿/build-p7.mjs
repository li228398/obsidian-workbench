// P7 参考稿：笔记属性（560）+ 编号笔记（560）+ 通用文本输入（420）
// 与 styles.css 新增的「共享素材与字体层」同一套规则出图，避免"参考稿好看、真机没样式"。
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
      --ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#6A8F5A;--clay:#9A5B45;--danger:#B4534B}
 /* 外壳：双层投影 + 斜光 + 纸纤维 + 2px 苔藓收边（与共享层一致） */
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
 .lead{font-size:12px;line-height:1.6;color:var(--muted);margin:0 0 12px}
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
 .sec-body{padding:10px 12px;display:flex;flex-direction:column;gap:8px}
 /* 笔记属性：字段卡（反色标题条 + 内侧顶部收边） */
 .np-path{font-family:ui-monospace,Consolas,monospace;font-size:12px;color:var(--muted);margin:0 0 10px}
 .npc{border:1px solid color-mix(in srgb,var(--line) 80%,var(--muted));border-radius:8px;background:var(--paper);overflow:hidden;
   box-shadow:0 2px 5px rgba(47,58,44,.06)}
 .npc+.npc{margin-top:10px}
 .npc-head{display:flex;align-items:center;gap:8px;padding:8px 14px;background:var(--card);border-bottom:1px solid var(--line);
   box-shadow:inset 0 2px 0 rgba(106,143,90,.55)}
 .npc-head svg{width:13px;height:13px;color:var(--moss)}
 .npc-t{font-size:13px;font-weight:700;color:var(--ink);letter-spacing:.02em}
 .npc-body{padding:10px 12px;display:flex;flex-direction:column;gap:10px}
 .chips{display:flex;gap:8px;flex-wrap:wrap}
 .chip{border:1px solid color-mix(in srgb,var(--line) 75%,var(--muted));background:var(--bg);color:var(--ink);
   border-radius:6px;padding:6px 14px;font-size:13px;font-weight:500}
 .chip.on{background:color-mix(in srgb,var(--moss) 22%,var(--bg));border-color:var(--moss);color:var(--moss);font-weight:700;
   box-shadow:inset 0 0 0 1px rgba(106,143,90,.4)}
 .digits{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}
 .digit{display:flex;align-items:center;justify-content:center;aspect-ratio:1/1;border-radius:6px;
   border:1px solid color-mix(in srgb,var(--line) 75%,var(--muted));background:var(--bg);color:var(--ink);font-size:13px}
 .digit.on{background:color-mix(in srgb,var(--moss) 22%,var(--bg));border-color:var(--moss);color:var(--moss);font-weight:700}
 .field{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg)}
 .flabel{font-size:12px;font-weight:700;color:var(--muted)}
 .dinput{font-family:ui-monospace,Consolas,monospace;font-size:12px;color:var(--ink);background:var(--paper);
   border:1px solid var(--line);border-radius:6px;padding:5px 8px}
 .auto{font-size:12px;color:var(--muted);line-height:1.5}
 .cycle{font-size:12px;color:var(--ink);line-height:1.55;background:color-mix(in srgb,var(--moss) 7%,var(--paper));
   border-left:none;border-top:2px solid rgba(106,143,90,.45);padding:6px 9px;border-radius:6px}
 /* 编号笔记 */
 .info{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ink);margin-bottom:10px;
   background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
 .info svg{width:13px;height:13px;color:var(--muted)}
 .info .root{color:var(--muted)}
 .input{width:100%;border:1px solid color-mix(in srgb,var(--line) 80%,var(--faint));border-radius:6px;background:var(--bg);
   color:var(--ink);padding:8px 10px;font-size:13px}
 .hint{font-size:12px;color:var(--muted);margin-top:8px}
 .hint b{color:var(--moss);font-weight:700}
 .sibs{margin-top:12px;border-top:1px dashed var(--line);padding-top:8px}
 .sibs-t{font-size:11px;color:var(--faint);margin-bottom:6px;letter-spacing:.02em}
 .sib{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);padding:3px 0 3px 10px;
   border-left:1px solid var(--line);font-family:ui-monospace,Consolas,monospace}
 /* 底栏 */
 .foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;background:var(--card);border-top:1px solid var(--line);
   background-image:linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0))}
 .btn{border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:6px;padding:7px 16px;font-size:13px;font-weight:600}
 .btn.cta{background:var(--moss);border-color:var(--moss);color:#F7FBF4}
`;

const I = {
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z"/><path d="M9 3v18"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l2.8 5.9 6.2.8-4.5 4.4 1.1 6.3L12 17.8 6.4 20.4l1.1-6.3L3 9.7l6.2-.8z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 17v5"/><path d="M9 3h6l-1 6 4 4H6l4-4z"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/></svg>',
  hash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  msg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a3 3 0 0 1-3 3H8l-4 4V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z"/></svg>',
};

const props = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.sliders}<span class="t">考成法的层层考覆与实绩核查</span><span class="x">✕</span></div>
  <div class="body">
   <div class="np-path">读书笔记/制度史/明代</div>

   <div class="npc">
    <div class="npc-head">${I.book}<span class="npc-t">阅读状态</span></div>
    <div class="npc-body"><div class="chips">
      <span class="chip">未读</span><span class="chip on">在读</span><span class="chip">已读</span><span class="chip">搁置</span>
    </div></div>
   </div>

   <div class="npc">
    <div class="npc-head">${I.star}<span class="npc-t">评分</span></div>
    <div class="npc-body"><div class="digits">
      <span class="digit">无</span><span class="digit">1</span><span class="digit">2</span><span class="digit">3</span>
      <span class="digit on">4</span><span class="digit">5</span><span class="digit">6</span>
    </div></div>
   </div>

   <div class="npc">
    <div class="npc-head">${I.pin}<span class="npc-t">阅读进度</span></div>
    <div class="npc-body"><div class="chips">
      <span class="chip">刚开始读</span><span class="chip on">在读过半</span><span class="chip">将要读完</span>
    </div></div>
   </div>

   <div class="npc">
    <div class="npc-head">${I.cal}<span class="npc-t">阅读周期</span></div>
    <div class="npc-body">
     <div class="field"><span class="flabel">计划日期</span><span class="dinput">2026-12-20</span></div>
     <div class="field"><span class="flabel">优先级</span><div class="chips">
       <span class="chip">低</span><span class="chip on">普通</span><span class="chip">高</span><span class="chip">必读</span>
     </div></div>
     <div class="auto">开始 12-01　·　已读 —</div>
     <div class="cycle">开始 12-01 · 计划 12-20 · 进行中　|　已读 4 天 / 计划 19 天</div>
    </div>
   </div>
  </div>
  <div class="foot"><button class="btn">取消</button><button class="btn cta">保存属性</button></div>
 </div>
</body></html>`;

const numbered = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:560px">
  <div class="head">${I.hash}<span class="t">新建编号笔记</span><span class="x">✕</span></div>
  <div class="body">
   <div class="info">${I.folder}<span>目标文件夹：长期项目/地理志</span><span class="root">· 编号根已识别，该文件夹现有 9 项</span></div>
   <div class="input">台地的分层与古城分布</div>
   <div class="hint">将创建：<b>10 台地的分层与古城分布</b></div>
   <div class="sibs">
    <div class="sibs-t">同级现有条目（末 6 项）</div>
    <div class="sib">04 八至与范围.md</div>
    <div class="sib">05 地质.md</div>
    <div class="sib">06 山体与坡度.md</div>
    <div class="sib">07 生态.md</div>
    <div class="sib">08 气候.md</div>
    <div class="sib">09 水系.md</div>
   </div>
  </div>
  <div class="foot"><button class="btn">取消</button><button class="btn cta">创建</button></div>
 </div>
</body></html>`;

const prompt = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <div class="shell" style="width:420px">
  <div class="head">${I.msg}<span class="t">保存为收藏视图</span><span class="x">✕</span></div>
  <div class="body">
   <input class="input" value="考成法 · 制度史">
  </div>
  <div class="foot"><button class="btn">取消</button><button class="btn cta">确定</button></div>
 </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, 'p7-props.html'), props, 'utf8');
fs.writeFileSync(path.join(OUT, 'p7-numbered.html'), numbered, 'utf8');
fs.writeFileSync(path.join(OUT, 'p7-prompt.html'), prompt, 'utf8');
console.log('ok');
