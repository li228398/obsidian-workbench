// V6c 参考稿：看板骨架对齐 + 书架空态收编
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
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px;line-height:1.75;max-width:1120px}
 .cap{font-size:11px;color:#6A7563;margin:0 0 8px 2px}.cap b{color:var(--ink)}
 .cols{display:flex;gap:20px;align-items:flex-start;margin-bottom:22px}
 .col{width:460px}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}.lab b{color:var(--ink)}
 .frame{background:#F7F3E8;border:1px solid var(--line);border-radius:12px;padding:10px}
 .skel{background:var(--primary);border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:8px;box-shadow:0 1px 2px rgba(47,58,44,.05)}
 .skel .hd{display:flex;align-items:center;gap:6px;margin-bottom:8px}
 .skel .dot{width:6px;height:6px;border-radius:50%;background:color-mix(in srgb,var(--moss) 45%,transparent)}
 .skel .t{font-size:11px;color:var(--muted)}
 .skel .l{height:8px;border-radius:4px;background:linear-gradient(90deg,#EDE8DB 25%,#F6F2E7 37%,#EDE8DB 63%);background-size:400% 100%;margin-bottom:6px}
 .zone{border:1px dashed var(--line);border-radius:10px;padding:8px;margin-bottom:8px;background:color-mix(in srgb,var(--primary) 55%,transparent)}
 .zone .zh{font-size:10.5px;color:var(--faint);margin-bottom:6px}
 .emptybare{font-size:12px;color:var(--muted);padding:10px 2px;border-bottom:1px dashed var(--line)}
 .empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:14px 16px;text-align:center;background:var(--primary);border:1px solid var(--border);border-radius:10px}
 .empty .ico{width:30px;height:30px;opacity:.5;color:color-mix(in srgb,var(--moss) 70%,var(--muted));display:flex;align-items:center;justify-content:center}
 .empty .ico svg{width:28px;height:28px}
 .empty .t{font-size:13px;color:var(--muted);line-height:1.6}
 .empty .s{font-size:12px;opacity:.75;color:var(--muted);max-width:280px;line-height:1.5}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.75}
`;

const I = {
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m12 2 9 5-9 5-9-5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/></svg>',
};

const skel = (title, rows, w) => `<div class="skel"><div class="hd"><span class="dot"></span><span class="t">${title}</span></div>${Array.from({length: rows}, (_, i) => `<div class="l" style="width:${70 + (i*37)%28}%"></div>`).join('')}</div>`;

const beforeSkel = `
 <div class="frame">
  ${skel('月份切换 / 后端状态',1)}
  <div class="zone"><div class="zh">仓库仪表盘（旧名）</div>
   ${skel('仓库概况',3)}${skel('写作画像',4)}${skel('贡献日历',2)}${skel('本月趋势',3)}${skel('状态分布',2)}
  </div>
  <div class="zone"><div class="zh">变动监管与导出（旧名）</div>
   ${skel('最活跃文件',3)}${skel('周活跃分布',2)}${skel('近半年对比',3)}${skel('导出中心',2)}
  </div>
 </div>`;

const afterSkel = `
 <div class="frame">
  ${skel('月份切换 / 后端状态',1)}
  ${skel('今天',2)}
  ${skel('筛选条件（文件夹 / 标签）',1)}
  <div class="zone"><div class="zh">仓库笔记仪表盘</div>
   ${skel('仓库脉搏',2)}${skel('仓库概况',3)}${skel('写作画像',4)}${skel('贡献日历',2)}${skel('本月趋势',3)}
  </div>
  <div class="zone"><div class="zh">仓库变动看板</div>
   ${skel('状态分布',2)}${skel('最活跃文件',3)}${skel('周活跃分布',2)}${skel('近半年对比',3)}${skel('导出中心',2)}
  </div>
 </div>`;

const sec1 = `
 <p class="cap">看板骨架：<b>旧骨架少了「今天」与「筛选卡」，分区名也与真实不符 —— 数据一到整页上跳；现按真实落屏顺序重建</b></p>
 <div class="cols">
  <div class="col"><p class="lab"><b>改前</b>（顶栏 → 旧名两区，无今天/筛选）</p>${beforeSkel}
   <div class="note">缺两块 = 数据到达时高度多出约 144px，滚动位置与视觉锚点一起跳。</div></div>
  <div class="col"><p class="lab"><b>改后</b>（V6c：顶栏 → 今天 → 筛选 → 两区真实名）</p>${afterSkel}
   <div class="note">骨架与真实布局同构；分区类名仍用 repo / activity，旧 CSS 与折叠逻辑不受影响。</div></div>
 </div>`;

const sec2 = `
 <p class="cap">书架空态：<b>6 处裸文字（<code>.vc-bs-empty</code>）收编到统一空态组件，图标 + 主文案 + 一句引导</b></p>
 <div class="cols">
  <div class="col"><p class="lab"><b>改前</b>（一行灰字，无图标无引导，还容易被当成加载失败）</p>
   <div class="emptybare">这层书架还空着</div>
   <div class="emptybare">还没有「已读」笔记，标记已读后这里会按月统计。</div>
   <div class="emptybare">高频访问榜加载失败（快照索引读取异常）。</div>
  </div>
  <div class="col"><p class="lab"><b>改后</b>（buildEmptyState compact）</p>
   <div class="empty"><span class="ico">${I.layers}</span><div class="t">这层书架还空着</div><div class="s">换个筛选条件，或把笔记标成这个状态。</div></div>
   <div style="height:8px"></div>
   <div class="empty"><span class="ico">${I.layers}</span><div class="t">还没有已读笔记</div><div class="s">标记已读后，这里会按月统计。</div></div>
   <div style="height:8px"></div>
   <div class="empty"><span class="ico">${I.layers}</span><div class="t">高频访问榜加载失败</div><div class="s">快照索引读取异常，稍后会自动重试。</div></div>
  </div>
 </div>
 <div class="note">真空与筛选空分开说：筛选空写「没有符合当前筛选条件的…」，真空写「还没有…」——避免用户以为数据丢了。失败态用 triangle-alert，不用 info。</div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V6c · 看板骨架对齐 + 书架空态收编</h1>
 <p class="lead">这一批只做通用件的「对齐」，不换皮：骨架必须与真实布局同构，空态必须走同一个组件且区分真空 / 筛选空 / 失败。</p>
 ${sec1}
 ${sec2}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v6c.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v6c.html'));
