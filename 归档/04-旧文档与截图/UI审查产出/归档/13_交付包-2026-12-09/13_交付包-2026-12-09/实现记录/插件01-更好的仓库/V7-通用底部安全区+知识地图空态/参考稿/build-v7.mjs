// V7a 参考稿：移动端底部安全区「一处改、多视图生效」
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, 'out');
fs.mkdirSync(OUT, { recursive: true });

const CSS = `
*{box-sizing:border-box}
body{margin:0;padding:26px 30px;background:#EEF1E2;color:#2F3A2C;
 font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
 --card:#FCFAF3;--sec:#F3EEE3;--bd:#E1D8C7;--line:#CFD8BE;--muted:#5C6355;--faint:#828A7C;
 --moss:#5E8C5C;--mossText:#4E6B49;--amber:#A9822F}
h1{font-size:17px;margin:0 0 4px;font-weight:700}
.lead{font-size:11px;color:#6A7563;margin:0 0 14px;line-height:1.8;max-width:1180px}
.token{display:flex;align-items:center;gap:10px;background:var(--card);border:1px solid var(--bd);border-radius:10px;
 padding:10px 14px;margin-bottom:16px;box-shadow:0 1px 2px rgba(47,58,44,.05)}
.token b{font-size:12px}
code{font-family:Consolas,ui-monospace,monospace;font-size:11px;background:var(--sec);border:1px solid var(--bd);
 border-radius:4px;padding:1px 6px;color:#3E4A3A}
.cols{display:flex;gap:16px;align-items:stretch}
.col{flex:1;background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:12px 14px;
 box-shadow:0 1px 2px rgba(47,58,44,.05);display:flex;flex-direction:column;gap:8px}
.tag{display:inline-flex;align-items:center;gap:5px;font-size:10px;font-weight:700;color:var(--mossText);
 background:color-mix(in srgb,var(--moss) 13%,transparent);border:1px solid color-mix(in srgb,var(--moss) 35%,transparent);
 border-radius:999px;padding:2px 9px;align-self:flex-start}
.col h2{font-size:12.5px;margin:2px 0 0;font-weight:700}
.how{font-size:10.5px;color:var(--muted);line-height:1.7;padding:7px 9px;border-radius:6px;
 background:color-mix(in srgb,var(--amber) 7%,transparent);border-left:2.5px solid color-mix(in srgb,var(--amber) 45%,transparent)}
ul{margin:2px 0 0;padding-left:15px}
li{font-size:10.5px;color:var(--muted);line-height:1.85}
li b{color:#2F3A2C;font-weight:600}
.diagram{margin-top:6px;border:1px solid var(--line);border-radius:8px;background:#F7F3E8;padding:8px}
.scroll{height:78px;border:1px dashed #C9BFA8;border-radius:6px;background:#FFFDF6;position:relative;overflow:hidden}
.row{height:15px;margin:5px 8px;background:#EDE7D6;border-radius:3px}
.bar{position:absolute;left:0;right:0;bottom:0;height:20px;background:#DCD5C2;border-top:1px solid #C9BFA8}
.zone{position:absolute;left:0;right:0;bottom:20px;background:color-mix(in srgb,var(--moss) 18%,transparent);
 border-top:1px dashed var(--moss);text-align:center;font-size:9px;color:var(--mossText);line-height:16px}
.legend{display:flex;gap:14px;font-size:10px;color:var(--faint);margin-top:10px}
.legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px;vertical-align:-1px}
.foot{margin-top:14px;background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:11px 14px}
.foot h3{font-size:11.5px;margin:0 0 6px}
.foot ol{margin:0;padding-left:16px}
.foot li{font-size:10.5px}
`;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
<h1>P01 · V7a 移动端底部安全区：一处改，多视图生效</h1>
<p class="lead">病根不是「某个视图忘了写 padding」，而是<b>每个视图各写一套</b>：有的写在自滚根上，有的写在内层滚动体上，有的交给 view-content，改一个漏一个。现在只留一个来源——令牌 <code>--vc-bottom-safe</code>（100px + 安全区），CSS 末尾一段统一给三组位置，新视图接注册即继承。</p>

<div class="token"><b>唯一来源</b><code>--vc-bottom-safe: calc(100px + env(safe-area-inset-bottom, 0px))</code><span style="font-size:10px;color:#828A7C">registry.ts 注册即给 containerEl 加 <code>.vc-owned-view</code></span></div>

<div class="cols">
  <div class="col">
    <span class="tag">A 组 · 自滚根</span>
    <h2>根类自己 overflow:auto</h2>
    <div class="how">外层 padding 不会给自滚根加尾部空间，所以这一组必须落在根上。此前正是这一组被漏掉，才出现「有的被挡、有的不被挡」。</div>
    <div class="diagram"><div class="scroll">
      <div class="row"></div><div class="row"></div><div class="row"></div>
      <div class="zone">--vc-bottom-safe</div><div class="bar"></div>
    </div></div>
    <ul>
      <li><b>变动浏览器</b> .vc-explorer</li>
      <li><b>变动日历</b> .vc-calendar-root</li>
      <li><b>阅读画像</b> .vc-reading-profile</li>
      <li><b>全局中枢</b> .vc-task-root</li>
      <li><b>知识地图</b> .vc-km</li>
      <li><b>频道</b> .vc-ch-flow（导航自滚）</li>
    </ul>
  </div>

  <div class="col">
    <span class="tag">B 组 · 交给 view-content</span>
    <h2>根只是内容块，滚动在外层</h2>
    <div class="how">一条通用规则兜住：<code>body.is-mobile .vc-owned-view &gt; .view-content</code>。这一组本来就正常，不再重复写 padding。</div>
    <div class="diagram"><div class="scroll" style="overflow:visible">
      <div class="row"></div><div class="row"></div><div class="row"></div>
      <div class="zone" style="bottom:20px">.view-content padding-bottom</div><div class="bar"></div>
    </div></div>
    <ul>
      <li>书架 · 高级搜索 · 收件箱 · 暂存区</li>
      <li>文档划线 · 重复片段 · 同步块</li>
      <li>未完成笔记 · 时间跨文档大纲 · 标签树</li>
      <li>新视图默认走这条，无需写样式</li>
    </ul>
  </div>

  <div class="col">
    <span class="tag">C 组 · 内层滚动体</span>
    <h2>根 overflow:hidden，滚动在里层</h2>
    <div class="how">根上的 padding 会被裁掉（高亮块 10-28 踩过同款坑，border-box 还会吃掉可视高度），只能打到内层滚动体。</div>
    <div class="diagram"><div class="scroll">
      <div style="position:absolute;inset:0;overflow:hidden">
        <div class="row"></div><div class="row"></div>
        <div class="zone" style="bottom:6px">内层 padding-bottom</div>
      </div><div class="bar"></div>
    </div></div>
    <ul>
      <li><b>卡片工作台</b> .vc-cw-flow</li>
      <li><b>属性浏览器</b> .vc-pt-body</li>
      <li><b>标签树列表</b> .vc-tag-body</li>
    </ul>
  </div>
</div>

<div class="legend">
  <span><i style="background:#DCD5C2"></i>Obsidian 手机端原生工具栏（56–80px）</span>
  <span><i style="background:color-mix(in srgb,#5E8C5C 18%,transparent);border:1px dashed #5E8C5C"></i>底部安全区</span>
  <span>判定口径：<b>谁在滚，padding 就落在谁身上</b></span>
</div>

<div class="foot">
  <h3>新增视图只做三步，不再各写一份 padding</h3>
  <ol>
    <li>在 <code>registry.ts</code> 注册——自动拿到 <code>.vc-owned-view</code>，B 组直接生效。</li>
    <li>根类是否 <code>overflow:auto</code>？是则把根类补进 A 组一行；滚动在内层则补进 C 组一行。</li>
    <li>视图内<b>禁止</b>再写 <code>padding-bottom: calc(… + env(safe-area-inset-bottom))</code>；要调整只改令牌。</li>
  </ol>
</div>
</body></html>`;

const outHtml = path.join(OUT, 'v7a.html');
fs.writeFileSync(outHtml, html, 'utf8');
console.log(outHtml);
