// V6d 参考稿：看板 emoji 收口
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:24px;background:#EEF1E2;color:#2F3A2C;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  --primary:#FCFAF3;--secondary:#F3EEE3;--border:#E1D8C7;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;--moss:#5E8C5C;--moss-text:#4E6B49}
 h1{font-size:16px;margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px;line-height:1.75;max-width:1080px}
 .cap{font-size:11px;color:#6A7563;margin:0 0 8px 2px}.cap b{color:var(--ink)}
 .cols{display:flex;gap:18px;align-items:flex-start}
 .col{width:470px}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}.lab b{color:var(--ink)}
 .frame{background:#F7F3E8;border:1px solid var(--line);border-radius:12px;padding:10px}
 .card{background:var(--primary);border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-bottom:8px;box-shadow:0 1px 2px rgba(47,58,44,.05)}
 .ch{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;margin-bottom:6px}
 .ch .ico{display:inline-flex;align-items:center;color:var(--moss-text)}.ch .ico svg{width:15px;height:15px}
 .cd{font-size:11px;color:var(--muted);line-height:1.7}
 .tip{display:flex;gap:6px;font-size:11.5px;color:var(--muted);padding:3px 0}
 .tip .ico{display:inline-flex;color:var(--moss-text)}.tip .ico svg{width:13px;height:13px}
 .streak{display:flex;align-items:baseline;gap:6px;font-size:12px;color:var(--muted)}
 .flame{color:#C2703A;display:inline-flex}.flame svg{width:16px;height:16px}
 .num{font-family:ui-monospace,Consolas,monospace;font-size:30px;font-weight:700;color:var(--ink)}
 .btns{display:flex;gap:6px}
 .btn{height:26px;padding:0 10px;border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:var(--muted);font-size:11px;display:inline-flex;align-items:center;gap:5px}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.75}
`;

const I = {
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  thermometer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 14.8V4a2 2 0 1 0-4 0v10.8a4 4 0 1 0 4 0z"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="4" width="3" height="14"/></svg>',
  stetho: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 3v6a5 5 0 0 0 10 0V3"/><path d="M9 14v3a4 4 0 0 0 8 0v-2"/><circle cx="19" cy="12" r="2"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M12 3v12M7 8l5-5 5 5"/></svg>',
  flame: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2c2 4-1 5-1 8a3 3 0 0 0 6 0c0-1 0-2-1-3 3 2 5 5 5 8a9 9 0 0 1-18 0c0-4 3-7 5-9 0 2 1 3 2 3 1 0 2-1 2-3 0-2 0-3 0-4z"/></svg>',
};

const card = (ico, title, desc) => `<div class="card"><div class="ch">${ico ? `<span class="ico">${ico}</span>` : ''}${title}</div><div class="cd">${desc}</div></div>`;

const before = `
 <div class="frame">
  ${card('', '📑 重复文件', '点按后再扫描重复文件（O(n²) 全库比对）')}
  ${card('', '🌡️ 变动文件冷热分区', '冷区 / 热区按变动频次分区')}
  ${card('', '📊 年度增长趋势', '点按后再统计全库字数')}
  ${card('', '🩺 库健康 · 文件冷区', '长期无改动的文件列表')}
  ${card('', '🚀 快速上手', '<div class="tip">✍️ 新建或编辑任意笔记，次日即可看到写作趋势</div><div class="tip">🗓️ 贡献日历会逐日点亮</div><div class="tip">🔍 用顶部筛选按「某天 / 状态」下钻</div><div class="tip">📤 随时导出 Markdown 报告</div>')}
  ${card('', '写作连续', '<div class="streak"><span>🔥</span><span class="num">12</span> 天连续写作</div>')}
  ${card('', '导出中继', '<div class="btns"><span class="btn">📦 打开暂存区 →</span><span class="btn">📜 记录</span></div>')}
 </div>`;

const after = `
 <div class="frame">
  ${card(I.copy, '重复文件', '点按后再扫描重复文件（O(n²) 全库比对）')}
  ${card(I.thermometer, '变动文件冷热分区', '冷区 / 热区按变动频次分区')}
  ${card(I.chart, '年度增长趋势', '点按后再统计全库字数')}
  ${card(I.stetho, '库健康 · 文件冷区', '长期无改动的文件列表')}
  ${card('', '快速上手', `<div class="tip"><span class="ico">${I.pen}</span>新建或编辑任意笔记，次日即可看到写作趋势</div><div class="tip"><span class="ico">${I.cal}</span>贡献日历会逐日点亮</div><div class="tip"><span class="ico">${I.search}</span>用顶部筛选按「某天 / 状态」下钻</div><div class="tip"><span class="ico">${I.upload}</span>随时导出 Markdown 报告</div>`)}
  ${card('', '写作连续', `<div class="streak"><span class="flame">${I.flame}</span><span class="num">12</span> 天连续写作</div>`)}
  ${card('', '导出中继', '<div class="btns"><span class="btn">打开暂存区 →</span><span class="btn">记录</span></div>')}
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V6d · 看板 emoji 收口</h1>
 <p class="lead">看板是 01 里 emoji 最密的一处（28 处）。4 张卡直接把 emoji 当 <code>icon</code> 传，等于绕过了线性图标体系；指南 4 行、连续写作 🔥、两个导出按钮也是 emoji。全部换 Lucide 或纯文字，状态字（➕/➖/✏️）改「新增 / 删除 / 修改」。</p>
 <p class="cap">改前 / 改后</p>
 <div class="cols">
  <div class="col"><p class="lab"><b>改前</b></p>${before}</div>
  <div class="col"><p class="lab"><b>改后</b>（V6d）</p>${after}</div>
 </div>
 <div class="note">emoji 当 icon 的问题不只是风格：它是彩色位图字形，深浅主题下对比度不受控，也不吃 <code>--vc-ico</code> 语义色。</div>
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v6d.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v6d.html'));
