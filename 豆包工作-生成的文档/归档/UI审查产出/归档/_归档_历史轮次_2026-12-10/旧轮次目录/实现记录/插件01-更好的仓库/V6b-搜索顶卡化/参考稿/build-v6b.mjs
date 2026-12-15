// V6b 参考稿：高级搜索 · 工具栏顶卡化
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
 .cols{display:flex;gap:20px;align-items:flex-start}
 .col{width:520px}
 .lab{font-size:10px;color:var(--faint);margin:0 0 6px 2px}.lab b{color:var(--ink)}
 .frame{background:#F7F3E8;border:1px solid var(--line);border-radius:12px;padding:10px}
 .tb{display:flex;flex-direction:column;gap:6px}
 .tb.card{background:var(--primary);border:1px solid var(--border);border-radius:10px;padding:10px 12px;box-shadow:0 1px 2px rgba(47,58,44,.05)}
 .irow{display:flex;align-items:center;gap:6px;position:relative}
 .input{flex:1;min-height:52px;border:1px solid var(--border);border-radius:6px;background:var(--primary);padding:8px 10px;font-size:12px;color:var(--faint)}
 .icbtn{width:24px;height:24px;border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:var(--muted);display:flex;align-items:center;justify-content:center;font-size:11px}
 .tags{display:flex;gap:4px;flex-wrap:wrap}
 .chip{height:20px;padding:0 7px;border:1px solid var(--border);border-radius:999px;background:var(--secondary);font-size:10px;color:var(--muted);display:inline-flex;align-items:center}
 .chip.on{background:color-mix(in srgb,var(--moss) 14%,transparent);border-color:color-mix(in srgb,var(--moss) 40%,transparent);color:var(--moss-text)}
 .brow{display:flex;gap:6px;flex-wrap:wrap}
 .tbtn{height:24px;padding:0 9px;border:1px solid var(--border);border-radius:6px;background:var(--secondary);color:var(--muted);font-size:11px;display:inline-flex;align-items:center}
 .meta{display:flex;justify-content:space-between;font-size:10.5px;color:var(--faint);padding:2px 2px 0}
 .rbar{display:flex;align-items:center;justify-content:space-between;font-size:10.5px;color:var(--muted)}
 .hit{background:var(--primary);border:1px solid var(--border);border-left:3px solid color-mix(in srgb,var(--moss) 28%,var(--border));border-radius:10px;padding:8px 10px;margin-top:6px}
 .hit .h{font-size:12px;font-weight:600;color:var(--ink);display:flex;justify-content:space-between;gap:6px}
 .hit .h span{font-size:10px;color:var(--faint);font-weight:400}
 .hit .s{font-size:11px;color:var(--muted);line-height:1.6;margin-top:3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
 .foot{display:flex;gap:6px;align-items:center;border-top:1px solid var(--border);padding-top:8px;font-size:10.5px;color:var(--faint)}
 .note{font-size:10px;color:#4F6B41;margin-top:8px;line-height:1.75}
`;

const tb = (card) => `
 <div class="tb${card ? ' card' : ''}">
  <div class="irow"><div class="input">输入关键词；空格分词，支持“精确短语”、-排除、标签:xxx</div><span class="icbtn">✕</span></div>
  <div class="tags"><span class="chip on">全部</span><span class="chip">标题</span><span class="chip">正文</span><span class="chip">标签</span></div>
  <div class="brow"><span class="tbtn">高级搜索</span><span class="tbtn">标题</span><span class="tbtn">片段</span><span class="tbtn">片段清单</span><span class="tbtn">⋯</span></div>
 </div>`;

const body = `
 <div class="meta"><span>口径：全库正文 · 任一命中 · 同段落内</span><span>耗时 0.42s</span></div>
 <div class="rbar"><span>按文件分组 · 12 个文件 / 38 条命中</span><span>折叠全部文件</span></div>
 <div class="hit"><div class="h">周会纪要 1103<span>3 条 · 2.1k 字</span></div><div class="s">……决定把「暂存区」的导出入口收进头部卡，避免每次滚动到底部才能导出。同段还提到分片阈值 1.5s。</div></div>
 <div class="hit"><div class="h">测试笔记 10<span>2 条 · 328 字</span></div><div class="s">……卡片式的关键不是圆角阴影，是三档间距：卡内边距 / 元素间距 / 卡间距分开设。</div></div>
 <div class="foot"><span>格式</span><span class="chip">Markdown 列表</span><span>范围</span><span class="chip">全库</span><span style="margin-left:auto">复制全部（Markdown 列表）</span></div>`;

const sec = `
 <p style="font-size:11px;color:#6A7563;margin:0 0 8px 2px">高级搜索 · 顶卡化：<b>工具栏从「裸铺三行」收进一张白卡，和命中卡同一物种；通用件（骨架 / 空态 / 命中卡 / 虚拟化）本来就在，不动</b></p>
 <div class="cols">
  <div class="col"><p class="lab"><b>改前</b>（工具栏透明，输入/标签/按钮直接摊在视图底上）</p><div class="frame">${tb(false)}${body}</div>
   <div class="note">三行控件没有容器边界，和下面的命中卡分量一致；窄栏换行后更容易糊成一片。</div></div>
  <div class="col"><p class="lab"><b>改后</b>（V6b）</p><div class="frame">${tb(true)}${body}</div>
   <div class="note">白卡 + 圆角 10 + 1px 边 + 贴地投影；卡内 gap 6，按钮行允许换行；≤500px 内边距 8、按钮高 30 触摸目标。命中区、底栏、结果条不动。</div></div>
 </div>`;

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${CSS}</style></head><body>
 <h1>V6b · 高级搜索 · 工具栏顶卡化</h1>
 <p class="lead">搜索视图是 01 里通用件最齐的一个：骨架屏、空态、命中卡、CSS 原生虚拟化都在。它的问题只剩「头部没有容器」——这一段只加一张卡，不改 DOM、不改交互，风险最低。</p>
 ${sec}
</body></html>`;
fs.writeFileSync(path.join(OUT, 'v6b.html'), html, 'utf8');
console.log('wrote', path.join(OUT, 'v6b.html'));
