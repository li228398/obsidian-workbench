// 列表条目设计参考稿：解剖 / 三种密度 / 多行标题 / 变体
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
 *{box-sizing:border-box}
 body{margin:0;padding:24px;background:#EEF1E2;color:#2F3A2C;
  font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  --bg:#F8F4E9;--paper:#FCFAF3;--line:#CFD8BE;--ink:#2F3A2C;--muted:#5C6355;--faint:#828A7C;
  --moss:#5E8C5C;--moss-text:#4E6B49;--amber:#A9781F;--sediment:#8A7233;--clay:#A6693F}
 h1{font-size:16px;margin:0 0 4px 2px;font-weight:700}
 .lead{font-size:11px;color:#6A7563;margin:0 0 16px 2px;line-height:1.7}
 .sec{width:1080px;margin-bottom:22px}
 .cap{font-size:11px;color:#6A7563;margin:0 0 8px 2px}
 .cap b{color:var(--ink)}
 .panel{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:14px 14px;
  box-shadow:0 1px 2px rgba(47,58,44,.07),0 10px 26px -10px rgba(47,58,44,.18),inset 0 1px 0 rgba(255,255,255,.6)}
 .cols{display:flex;gap:14px;align-items:flex-start}
 .col{flex:0 0 auto}
 .w300{width:300px}.w360{width:360px}.w520{width:520px}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}
 /* ============ 行条目 ============ */
 .list{background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:12px}
 .grp svg{width:13px;height:13px}\n .grp{font-size:11px;color:var(--muted);font-weight:600;padding:2px 2px 8px;display:flex;align-items:center;gap:6px;line-height:1.4}
 .grp .n{font-weight:400;color:var(--faint);font-variant-numeric:tabular-nums}
 .rows{display:flex;flex-direction:column}
 .row{display:flex;gap:10px;align-items:flex-start;border-radius:8px;cursor:pointer;position:relative;
  font-size:13px;line-height:1.5;color:var(--ink)}
 .row:hover{background:rgba(94,140,92,.09)}
 .row .ico{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;margin-top:2px;color:var(--faint)}
 .ico svg{width:14px;height:14px}
 .row .body{flex:1 1 auto;min-width:0}
 .row .t{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;
  word-break:break-word;font-weight:500}
 .row .m{margin-top:4px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
 .row .m .dot{color:#C3CBB4}
 .row .r{flex:0 0 auto;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums;margin-top:2px}
 .sep{height:1px;background:#C3CBB4;opacity:.9;margin:2px 12px}
 /* 三种密度 */
 .dense .row{padding:6px 8px;font-size:12.5px}
 .dense .row .m{font-size:10.5px;margin-top:3px}
 .dense .rows{gap:4px}
 .cozy .row{padding:10px 12px}
 .cozy .rows{gap:8px}
 .loose .row{padding:12px 14px;font-size:13.5px}
 .loose .rows{gap:10px}
 .loose .row .m{font-size:11.5px;margin-top:5px}
 /* 状态胶囊 */
 .pill{font-size:10px;line-height:16px;padding:0 6px;border-radius:999px;border:1px solid var(--line);color:var(--muted);background:var(--bg)}
 .pill.ok{color:var(--moss-text);border-color:color-mix(in srgb,var(--moss) 45%,transparent);background:color-mix(in srgb,var(--moss) 12%,transparent)}
 .pill.warm{color:var(--amber);border-color:color-mix(in srgb,var(--amber) 45%,transparent);background:color-mix(in srgb,var(--amber) 10%,transparent)}
 /* 选中态 */
 .row.sel{background:rgba(94,140,92,.10)}
 .row.sel::before{content:"";position:absolute;left:0;top:6px;bottom:6px;width:3px;border-radius:3px;background:var(--moss)}
 /* 卡片式 */
 .cardlist{display:flex;flex-direction:column;gap:8px}
 .card{background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
 .card .t{font-weight:600;font-size:13px}
 .card .desc{font-size:12px;color:var(--muted);line-height:1.6;margin-top:4px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
 .card .m{margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--faint);font-variant-numeric:tabular-nums}
 .quote{background:var(--paper);border:1px solid var(--line);border-left:3px solid color-mix(in srgb,var(--moss) 55%,transparent);border-radius:8px;padding:10px 12px}
 .quote .q{font-size:13px;line-height:1.65;color:var(--ink)}
 .quote .src{margin-top:6px;font-size:11px;color:var(--faint)}
 .quote .foot{margin-top:8px;display:flex;gap:6px;align-items:center;font-size:11px;color:var(--muted)}
 /* 解剖标注 */
 .anat{position:relative;width:520px}
 .anat .list{padding:14px}
 .tag{position:absolute;font-size:10px;color:#4E6B49;background:#F2F6EA;border:1px solid #B7C8A6;border-radius:999px;padding:1px 7px;white-space:nowrap}
 .tag.grey{color:var(--muted);background:var(--bg);border-color:var(--line)}
 .rule{position:absolute;border-top:1px dashed #9CAF8B}
 .rule.v{border-top:0;border-left:1px dashed #9CAF8B}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.7}
 .bad{border-color:#D8B4A6;background:#FBF1EC}
 .bad .t{color:#8C4F28}
 .warn{font-size:10px;color:#8C4F28;margin-top:6px}
 .good{font-size:10px;color:#4F6B41;margin-top:6px}
 .kv{font-size:11px;color:var(--muted);line-height:1.9}
 .kv b{color:var(--ink);font-weight:600}
 .swatch{display:inline-block;width:10px;height:10px;border-radius:3px;vertical-align:-1px;margin-right:4px;border:1px solid rgba(0,0,0,.06)}
`;

const I = {
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 5a2 2 0 0 1 2-2h6v18H6a2 2 0 0 1-2-2z"/><path d="M20 3v18h-8"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  quote: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 7H5a2 2 0 0 0-2 2v4h4v4H3v2h6V9a2 2 0 0 0 0-2z"/></svg>',
};

const row = (o) => `
 <div class="row${o.sel ? ' sel' : ''}">
  <span class="ico">${o.icon || I.doc}</span>
  <div class="body">
   <div class="t">${o.title}</div>
   <div class="m">${o.meta.map(x => `<span>${x}</span>`).join('<span class="dot">·</span>')}</div>
  </div>
  <div class="r">${o.right || ''}</div>
 </div>`;

const metaSet = ['今天 08:20', '1,284 字', '<span class="pill ok">在读</span>'];

// ① 解剖
const secAnat = `
 <div class="sec">
  <p class="cap">① 单条解剖：一条两行条目的所有留白，只有 6 个数（括号内为紧凑档取值）</p>
  <div class="cols">
   <div class="anat">
    <div class="list" style="position:relative">
     <div class="grp">${I.folder} 文档 / 阅读 / 2026 <span class="n">· 14</span></div>
     <div class="rows cozy">
      ${row({ title: '地理志 · 第二章 山体与坡度：从昆仑到不周的三级台地', meta: metaSet, right: '+1,204' })}
     </div>
    </div>
    <div class="note" style="margin-left:2px">① 容器内边距 14（12）　② 组头与首条 8　③ 条目内 10/12（6/8）　　④ 图标槽 16 + 间距 10　⑤ 标题两行上限　⑥ 元信息距标题 4</div>
   </div>
   <div class="col w360">
    <div class="kv">
     <b>1. 条目与容器的留白</b>：容器内边距 12–14；条目不贴边，hover 底色才有「浮起」余地。<br>
     <b>2. 条目之间</b>：舒适档 8px，紧凑档 4px。低于 4px 两行的条目会粘住。<br>
     <b>3. 条目内部</b>：上下 10、左右 12（紧凑 6 / 8）。左内距与图标槽对齐，文字不压图标。<br>
     <b>4. 图标与文字</b>：图标槽 16，间距 10；标题第一行基线不与图标垂直居中，而是顶部对齐（多行标题时更稳）。<br>
     <b>5. 标题两行上限</b>：<code>-webkit-line-clamp:2</code>，超出省略；不允许三行——三行会把「条目高度」变成不可预测。<br>
     <b>6. 元信息与标题</b>：间距 4，字号 11，行高 1.5；不超过 3 段，段间用 6px 的弱圆点。
    </div>
    <div class="note">判断标准：把任意一条复制 20 条，屏幕是否还看得出「一行是一条」。看不出就是内距或间距不够。</div>
   </div>
  </div>
 </div>`;

// ② 三种密度
const mkList = (cls, rowsN = 3) => `
 <div class="list">
  <div class="grp">${I.folder} 文档 / 阅读 / 2026 <span class="n">· 14</span></div>
  <div class="rows ${cls}">
   ${row({ title: '长夜行 · 第三章 沿河而下', meta: ['今天 08:20', '1,284 字'], right: '+312' })}
   ${row({ title: '山月记 · 第一节 坡地与断崖：为什么三座古城都建在崖口', meta: ['昨天 21:06', '2,140 字'], right: '+86' })}
   ${row({ title: '周会纪要 2026-11-28', meta: ['11-28', '640 字', '<span class="pill warm">待整理</span>'], right: '' })}
  </div>
 </div>`;

const secDensity = `
 <div class="sec">
  <p class="cap">② 三种密度：同一内容，只改「条目内距 / 条目间距 / 字号」，不改结构</p>
  <div class="cols">
   <div class="w300"><p class="lab">紧凑 · 6/8 · 间距 4 · 12.5px<br>左栏树、条目 &gt; 50 条</p>${mkList('dense')}</div>
   <div class="w360"><p class="lab">舒适（默认）· 10/12 · 间距 8 · 13px<br>主区列表、右栏清单</p>${mkList('cozy')}</div>
   <div class="w360"><p class="lab">宽松 · 12/14 · 间距 10 · 13.5px<br>条目 &lt; 12 条、带摘要</p>${mkList('loose')}</div>
  </div>
  <div class="note">换算：同一条 3 行内容的列表，紧凑档一屏约 22 条，舒适档约 15 条，宽松档约 12 条。按「一屏要看多少条」选档，不按喜好选。</div>
 </div>`;

// ③ 多行标题
const secMulti = `
 <div class="sec">
  <p class="cap">③ 标题两行时怎么办：右边数字上移 / 元信息不动 / 图标顶对齐（300px 窄栏实测）</p>
  <div class="cols">
   <div class="w300">
    <p class="lab">对：标题两行，数字仍贴第一行右端；元信息整体下沉</p>
    <div class="list"><div class="rows cozy">
     ${row({ title: '山月记 · 第一节 坡地与断崖：为什么三座古城都建在崖口', meta: ['今天 09:12', '2,140 字'], right: '+86' })}
     ${row({ title: '长夜行 · 第三章', meta: ['昨天 21:06', '1,284 字'], right: '+312' })}
    </div></div>
   </div>
   <div class="w300">
    <p class="lab">错：标题不限行 → 一条吃掉半个列表，数字被挤到中间</p>
    <div class="list"><div class="rows cozy">
     <div class="row" style="align-items:center"><span class="ico" style="margin-top:0">${I.doc}</span>
      <div class="body"><div class="t" style="display:block;-webkit-line-clamp:unset;overflow:visible">山月记 · 第一节 坡地与断崖：为什么三座古城都建在崖口，又为什么在第三代人手里被整体迁走</div>
      <div class="m"><span>今天 09:12</span><span class="dot">·</span><span>2,140 字</span></div></div>
      <div class="r" style="align-self:center">+86</div></div>
     <div class="row"><span class="ico" style="margin-top:2px">${I.doc}</span><div class="body"><div class="t">长夜行 · 第三章</div><div class="m"><span>昨天 21:06</span></div></div></div>
    </div></div>
    <div class="warn">五行的标题把行高撑到 96px，右侧数字垂直居中悬在半空，扫读节奏全乱。</div>
   </div>
   <div class="w360">
    <p class="lab">超长标题：两行截断 + 全名进 title 提示</p>
    <div class="list"><div class="rows cozy">
     ${row({ title: '地理志 · 第二章 山体与坡度：从昆仑到不周的三级台地，以及台地边缘那三处被反复迁移的古城遗址', meta: ['昨天 18:40', '3,860 字', '<span class="pill ok">在读</span>'], right: '' })}
    </div></div>
    <div class="good">超过两行就省略：列表不是阅读器，要看全文点进去。</div>
   </div>
  </div>
 </div>`;

// ④ 分隔与变体
const secVariant = `
 <div class="sec">
  <p class="cap">④ 条目之间要不要画线：三种做法，按「组」的强弱选</p>
  <div class="cols">
   <div class="w360">
    <p class="lab">A · 不画线，只靠间距 + hover（推荐，默认）</p>
    <div class="list"><div class="rows cozy">
     ${row({ title: '长夜行 · 第三章', meta: ['今天 08:20', '1,284 字'], right: '+312' })}
     ${row({ title: '山月记 · 第一节', meta: ['昨天 21:06', '2,140 字'], right: '+86' })}
    </div></div>
   </div>
   <div class="w360">
    <p class="lab">B · 组内细线：线左右缩进 12，不与边框相接</p>
    <div class="list"><div class="rows dense">
     ${row({ title: '长夜行 · 第三章', meta: ['今天 08:20', '1,284 字'], right: '+312' })}
     <div class="sep"></div>
     ${row({ title: '山月记 · 第一节', meta: ['昨天 21:06', '2,140 字'], right: '+86' })}
     <div class="sep"></div>
     ${row({ title: '周会纪要', meta: ['11-28', '640 字'], right: '' })}
    </div></div>
    <div class="note">只在「没有 hover 的静态报表」里用；交互列表画线会显得重。</div>
   </div>
   <div class="w300">
    <p class="lab">C · 卡片式：每条自带边框，适合条目少、信息重</p>
    <div class="cardlist">
     <div class="card"><div class="t">周末爬山的灵感</div><div class="desc">山顶的风景不只是目的地，也是中途的每一步，想写成一篇短文。</div><div class="m"><span>今天 09:16</span><span>灵感</span><span>旅行</span></div></div>
     <div class="card"><div class="t">关于「足够好」的思考</div><div class="desc">不需要做到完美，足够好就已经很棒了。</div><div class="m"><span>昨天 20:30</span><span>整理</span></div></div>
    </div>
    <div class="warn">卡片间距 8、卡片内 10/12；卡片超过 8 张就会「一屏全是框」，改用 A。</div>
   </div>
  </div>
 </div>`;

// ⑤ 高亮块三行卡（02 预留）
const secQuote = `
 <div class="sec">
  <p class="cap">⑤ 预留给高亮块（02）：带原句 + 来源 + 操作的三行条目，行距沿用同一套数</p>
  <div class="cols">
   <div class="w520">
    <div style="display:flex;flex-direction:column;gap:8px">
     <div class="quote">
      <div class="q">真正的教育不是灌输，而是点燃火焰。</div>
      <div class="src">来源：知识库 / 成长 / 教育的本质.md</div>
      <div class="foot"><span class="pill ok">精确</span><span class="pill">已确认</span><span style="color:var(--faint)">4 处引用</span><span style="margin-left:auto;color:var(--faint)">→</span></div>
     </div>
     <div class="quote" style="border-left-color:color-mix(in srgb,var(--amber) 55%,transparent)">
      <div class="q">知识只有在被使用时，才真正转化为自己的能力。</div>
      <div class="src">来源：知识库 / 学习 / 学习的方法.md</div>
      <div class="foot"><span class="pill warm">相似</span><span class="pill">已确认</span><span style="color:var(--faint)">3 处引用</span><span style="margin-left:auto;color:var(--faint)">→</span></div>
     </div>
    </div>
   </div>
   <div class="col w360">
    <div class="kv">
     <b>三行结构</b>：原句（13px / 1.65，最多 3 行）→ 来源（11px，单行省略）→ 标记行（10px 胶囊 + 计数）。<br>
     <b>留白</b>：卡内 10 / 12，行间 4–6；卡片之间 8。<br>
     <b>左缘 3px</b>：只给「来源类型」上色（精确=苔藓、相似=琥珀、失效=赭），不逐条换色。<br>
     <b>操作</b>：默认只留一个箭头，hover 才出「复制 / 定位 / 合并」，避免每条右侧堆三个图标。
    </div>
   </div>
  </div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>列表条目设计 · 参考稿（01 / 02 通用）</h1>
 <p class="lead">口径：一条条目 = 标题（最多两行）+ 元信息（最多三段）+ 右侧数字；留白只有「容器内边距 / 条目间距 / 条目内距」三个数，其余装饰一律不加。<br>
 下面所有尺寸都对应现有令牌：12/14 → space-12/14，8 → space-8，4 → space-4；字号 13/12/11/10 均已在 --vc-fs-* 里。</p>
 ${secAnat}${secDensity}${secMulti}${secVariant}${secQuote}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'list-sheet.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'list-sheet.html'));
