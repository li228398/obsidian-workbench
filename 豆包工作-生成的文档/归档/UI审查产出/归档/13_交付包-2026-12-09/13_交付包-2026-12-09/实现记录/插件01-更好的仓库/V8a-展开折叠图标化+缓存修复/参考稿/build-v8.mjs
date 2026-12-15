// V8a 参考稿：全局展开/折叠 = 两颗固定语义图标钮
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(DIR, 'out'), { recursive: true });

const CSS = `
*{box-sizing:border-box}
body{margin:0;padding:24px 28px;background:#EEF1E2;color:#2F3A2C;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
 --card:#FCFAF3;--sec:#F3EEE3;--bd:#E1D8C7;--muted:#5C6355;--faint:#828A7C;--moss:#5E8C5C;--mossText:#4E6B49}
h1{font-size:16px;margin:0 0 4px;font-weight:700}
.lead{font-size:11px;color:#6A7563;line-height:1.8;margin:0 0 16px;max-width:1100px}
.cols{display:flex;gap:18px;align-items:flex-start}
.col{width:540px}
.lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}
.lab b{color:#2F3A2C}
.card{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:10px 12px;box-shadow:0 1px 2px rgba(47,58,44,.05)}
.head{display:flex;align-items:center;gap:6px}
.title{font-size:12.5px;font-weight:700}
.sub{font-size:10px;color:var(--faint)}
.spacer{flex:1}
.tbtn{height:24px;padding:0 9px;border:1px solid var(--bd);border-radius:6px;background:var(--sec);color:var(--muted);font-size:11px;display:inline-flex;align-items:center;gap:4px}
.ibtn{width:26px;height:26px;border:none;border-radius:6px;background:transparent;color:var(--muted);display:inline-flex;align-items:center;justify-content:center}
.ibtn.dim{opacity:.32}
.note{font-size:10px;color:#4F6B41;line-height:1.7;margin-top:7px}
.list{margin-top:12px;background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:10px 14px}
.list h3{font-size:11.5px;margin:0 0 6px}
.list ul{margin:0;padding-left:16px}
.list li{font-size:10.5px;color:var(--muted);line-height:1.9}
.list b{color:#2F3A2C}
.rule{display:flex;gap:8px;margin-top:10px}
.rule div{flex:1;background:var(--card);border:1px solid var(--bd);border-radius:8px;padding:9px 11px;font-size:10.5px;color:var(--muted);line-height:1.7}
.rule b{color:#2F3A2C}
`;

const ico = (d) =>
	`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const EXP = ico('<path d="M7 15l5 5 5-5"/><path d="M7 9l5-5 5 5"/>');
const COL = ico('<path d="M7 20l5-5 5 5"/><path d="M7 4l5 5 5-5"/>');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
<h1>P01 · V8a 全局展开/折叠：文字二态钮 → 两颗固定语义图标钮</h1>
<p class="lead">文字钮在 360px 侧栏里要吃掉 60–120px；更麻烦的是一颗钮既展开又折叠，图标含义随状态翻转，点之前猜不到会发生什么。现在统一成两颗：<b>向外箭头＝展开、向内箭头＝折叠</b>，当前没意义的那颗置灰，不换语义。头部卡右侧的「收起」箭头是另一件事（管整张卡），两者不再混用。</p>

<div class="cols">
  <div class="col">
    <p class="lab"><b>改前</b> · 一颗文字钮，语义翻转</p>
    <div class="card">
      <div class="head"><span class="title">文件夹 · 本月</span><span class="sub">共 128 条</span><span class="spacer"></span>
        <button class="tbtn">展开全部</button><button class="tbtn">⋯</button></div>
      <div class="note">点下去可能是展开、也可能是折叠——取决于当前状态；占宽把「共 N 条」挤到换行。</div>
    </div>
    <div class="card" style="margin-top:10px">
      <div class="head"><span class="title">同步块 · 未被引用</span><span class="spacer"></span>
        <button class="tbtn">全部展开/折叠</button></div>
      <div class="note">「全部展开/折叠」连动作方向都写在同一句里，手机上没有 hover 更难判断。</div>
    </div>
  </div>

  <div class="col">
    <p class="lab"><b>改后</b> · 两颗图标，固定语义 + 置灰</p>
    <div class="card">
      <div class="head"><span class="title">文件夹 · 本月</span><span class="sub">共 128 条</span><span class="spacer"></span>
        <button class="ibtn dim">${EXP}</button><button class="ibtn">${COL}</button><button class="tbtn">⋯</button></div>
      <div class="note">26px 方形（手机 34px 触摸目标）；展开/折叠各管一件事，灰掉的那颗表示「已经全展开了」。</div>
    </div>
    <div class="card" style="margin-top:10px">
      <div class="head"><span class="title">同步块 · 未被引用</span><span class="spacer"></span>
        <button class="ibtn">${EXP}</button><button class="ibtn">${COL}</button></div>
      <div class="note">标题与对象写进 aria-label / title：「全部展开 · 分组」「全部折叠 · 分组」。</div>
    </div>
  </div>
</div>

<div class="rule">
  <div><b>语义</b><br>向外＝展开，向内＝折叠；一颗钮只做一件事。</div>
  <div><b>状态</b><br>没意义时 disabled 置灰，不静默无反应、不改图标含义。</div>
  <div><b>可辨</b><br>纯图标必须 aria-label + title，写清对象（文件夹 / 分组 / 日期）。</div>
</div>

<div class="list">
  <h3>本批收口的 4 个视图（同一套规则，一处改多处生效）</h3>
  <ul>
    <li><b>变动浏览器</b> · 第二行工具条：展开/折叠全部文件夹</li>
    <li><b>仓库书架</b> · 每个分层卡头：展开/折叠本层所有文件夹（与头部卡「收起」区分）</li>
    <li><b>同步块管理</b> · 顶部工具条：展开/折叠全部分组</li>
    <li><b>暂存区</b> · 按日期时间树：展开/折叠全部日期分组</li>
  </ul>
</div>
</body></html>`;
fs.writeFileSync(path.join(DIR, 'out', 'v8a.html'), html, 'utf8');
console.log(path.join(DIR, 'out', 'v8a.html'));
