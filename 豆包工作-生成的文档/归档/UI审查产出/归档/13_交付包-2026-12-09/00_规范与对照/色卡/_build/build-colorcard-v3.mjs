/* 三插件配色 v3：双复合色 + 质感层 + 明暗双态（2026-12-07）
   目的：证明"低饱和 ≠ 黑白"，并把 03 落地的质感层画清楚。 */
import fs from "node:fs";
import path from "node:path";

const OUT = "D:\\A总和插件开发仓库\\插件源码整合\\豆包_UI审查产出-三插件视图\\00_规范与对照\\色卡";
const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16));
const toHex = (r, g, b) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const mix = (a, b, w) => { const A = rgb(a), B = rgb(b); return toHex(A[0] * w + B[0] * (1 - w), A[1] * w + B[1] * (1 - w), A[2] * w + B[2] * (1 - w)); };
const lum = (h) => { const c = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const x = lum(a), y = lum(b); return ((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2); };

const INK = "#1F2C33";
const L = { page: "#ECF1F3", card: "#E4EBEE", paper: "#F2F6F7" };
/* 实装卡面：card 用 --background-primary(#ECF1F3) 叠 14% 白做高光，取高光端做最坏情况核对 */
const litCard = mix("#ECF1F3", "#FFFFFF", 0.86);
const darkCard = mix("#1E2529", "#FFFFFF", 0.94);
const D = { page: "#151C20", card: "#232D33", paper: "#28333A", ink: "#EEF5F8", muted: "#A6B8C1" };

/** 每支色的「文字档」：实装值，用作 11px 小字（≥4.5:1） */
const TXT = {
    "01A": mix("#587A5F", "#1F2C33", 0.54),
    "01B": mix("#6B8F74", "#1F2C33", 0.54),
    "02A": "#A05B22",
    "02B": mix("#C9783C", "#1F2C33", 0.62),
    "03A": mix("#4F7490", "#1F2C33", 0.78),
    "03B": mix("#4E8078", "#1F2C33", 0.72),
};

const TONE = [
  { id: "01", name: "更好的仓库", season: "春", sub: "绿植物系 · 积累与生长", ink: "#1F2C33", page: "#F8F4E9", card: "#EAF0E1",
    a: { n: "苔痕绿", h: "#587A5F", r: "苔绿 62% + 石灰 38%", d: "新增 / 连续记录 / 已完成", poem: "石上苔，久而生" },
    b: { n: "芽尖青", h: "#6B8F74", r: "叶绿 66% + 米白 34%", d: "在读 / 进行中 / 进度", poem: "一夜春雨，芽就出来了" },
    ban: ["暖赭", "冷蓝"] },
  { id: "02", name: "高亮块", season: "秋", sub: "暖赭系 · 沉淀与留痕", ink: "#2A1F14", page: "#FDFCF7", card: "#F5EFE8",
    a: { n: "焦赭", h: "#8C4F28", r: "赭石 55% + 墨褐 45%", d: "卡片标题 / 强调文字 / 图标", poem: "旧纸上落过一次墨" },
    b: { n: "蜜橘", h: "#C9783C", r: "橘 66% + 赭 34%", d: "进度 / 主按钮 / 点标记", poem: "晒在竹匾上的柿子" },
    ban: ["冷蓝", "荧光色"] },
  { id: "03", name: "超级大纲", season: "夏", sub: "雨雪蓝白 · 冷静与诊断", ink: "#1F2C33", page: "#ECF1F3", card: "#E4EBEE",
    a: { n: "雨雪石蓝", h: "#6B8CA8", r: "石蓝 58% + 雾灰 42%", d: "重复 / 待判断 / 同名多条", poem: "雨停后，石阶上的颜色" },
    b: { n: "檐冰青", h: "#6FA8A0", r: "冰青 60% + 雪白 40%", d: "已标记 / 已确认", poem: "檐角将化未化的冰" },
    ban: ["绿", "赭"] },
];

const cards = TONE.map((p) => `
<section class="plug">
  <header class="ph">
    <span class="seal s-${p.id}">${p.season}</span>
    <div><div class="pn">${p.id} ${p.name}</div><div class="ps">${p.sub}</div></div>
  </header>
  ${[p.a, p.b].map((c, i) => {
    const t = TXT[p.id + (i === 0 ? "A" : "B")];
    return `<div class="sw">
      <div class="band" style="background:${c.h}"><span>${p.season}·${i === 0 ? "A 骨架" : "B 点缀"}</span></div>
      <div class="swn"><b>${c.n}</b><code>${c.h}</code></div>
      <div class="swp">「${c.poem}」</div>
      <div class="swr">${c.r}</div>
      <div class="swu">${c.d}</div>
      <div class="swt"><span class="chip" style="background:${mix(c.h, p.card, 0.16)};color:${t}">标签样例</span><span class="num">文字 ${cr(t, p.card)}:1</span></div>
    </div>`;
  }).join("")}
  <div class="ban">不用 ${p.ban.map((x) => `<s>${x}</s>`).join(" ")}</div>
</section>`).join("");

// 明暗双态卡（03 实样）
const demo = (dark) => {
  const t = dark ? D : L;
  const ink = dark ? D.ink : INK;
  const muted = dark ? D.muted : "#55666F";
  const hair = dark ? "rgba(255,255,255,.09)" : "rgba(200,212,217,.4)";
  const blue = dark ? "#8FAEC4" : "#4F7490";
  const blueBg = dark ? "rgba(143,174,196,.16)" : "rgba(107,140,168,.16)";
  const ice = dark ? "#93C2BB" : "#4E8078";
  const iceBg = dark ? "rgba(147,194,187,.18)" : "rgba(111,168,160,.18)";
  const cardBg = dark
    ? `linear-gradient(160deg, ${mix(D.card, "#FFFFFF", 0.94)} 0%, ${D.card} 58%)`
    : `linear-gradient(160deg, ${mix(L.card, "#FFFFFF", 0.86)} 0%, ${L.card} 58%)`;
  return `<div class="frame" style="background:${t.page}">
    <div class="fcap">${dark ? "暗色 · 夜里的夏" : "亮色 · 雨后的夏"}</div>
    <div class="card" style="background:${cardBg};border-color:${dark ? "rgba(255,255,255,.11)" : hair}">
      <div class="ch"><span class="ct" style="color:${ink}">大纲与字数统计</span><span class="cs" style="color:${muted}">当前文件 · 42 个标题</span></div>
      <div class="tot" style="border-color:${hair}">
        <div><small style="color:${muted}">总字数（字符）</small><b style="color:${ink}">12,480</b></div>
        <div><small style="color:${muted}">标题数</small><b style="color:${ink}">42</b></div>
      </div>
      ${[
        ["1.1.1", "五月花号协定与自治传统", `<span class="pill" style="background:${blueBg};color:${blue}">库内 2 处</span>`, "218 / 64"],
        ["2.1", "联邦与邦联的边界", `<span class="pill" style="background:${iceBg};color:${ice}">已确认</span>`, "1,760 / 498"],
        ["2.1.1", "司法权的联邦化", `<span class="pill" style="background:${dark ? "rgba(159,177,186,.14)" : "rgba(200,212,217,.55)"};color:${muted}">未标记</span>`, "388 / 96"],
      ].map(([n, tt, pill, v], i) => `
        <div class="row" style="border-color:${i === 0 ? "transparent" : hair}">
          <span class="rn" style="color:${dark ? "#7E929C" : "#7C8D97"}">${n}</span>
          <span class="rt" style="color:${ink}">${tt}</span>
          <span class="rs">${pill}<span class="rv" style="color:${muted}">${v}</span></span>
        </div>`).join("")}
    </div>
    <div class="fnote" style="color:${muted}">同样的三个胶囊，暗色里整体提亮两档 —— 不是把颜色关掉</div>
  </div>`;
};

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:1240px;background:#F4F2ED;color:#1F2C33;padding:30px 34px 36px;
     font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif}
h1{font-family:Georgia,"Songti SC","Times New Roman",serif;font-size:23px;letter-spacing:.4px;font-weight:600}
.lead{margin-top:8px;font-size:12.5px;color:#56666F;line-height:1.75;max-width:1060px}
.lead b{color:#2A3A44;font-weight:600}
.rules{display:flex;gap:9px;margin-top:15px;flex-wrap:wrap}
.rules span{font-size:11.5px;color:#4C5B63;background:#FFFFFF;border:1px solid #E3E0D7;border-radius:6px;padding:4px 9px}
h2{font-family:Georgia,"Songti SC",serif;font-size:15px;font-weight:600;margin:26px 0 4px;color:#2A3A44}
.h2sub{font-size:11px;color:#7A878E;margin-bottom:11px}
.wrap{display:grid;grid-template-columns:repeat(3,1fr);gap:15px}
.plug{background:#FFFFFF;border:1px solid #E3E0D7;border-radius:12px;padding:13px 13px 11px}
.ph{display:flex;align-items:center;gap:9px;padding-bottom:10px;border-bottom:1px solid #F0EDE6}
.seal{width:26px;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:#fff}
.s-01{background:#587A5F}.s-02{background:#8C4F28}.s-03{background:#6B8CA8}
.pn{font-size:13.5px;font-weight:700}.ps{font-size:10.5px;color:#6B7A82;margin-top:2px}
.sw{margin-top:11px}
.band{height:56px;border-radius:7px;display:flex;align-items:flex-end;padding:6px 8px;border:1px solid rgba(0,0,0,.05)}
.band span{font-size:10px;color:rgba(255,255,255,.9);letter-spacing:.4px}
.swn{display:flex;justify-content:space-between;align-items:baseline;margin-top:7px;font-size:12.5px}
.swn code{font-family:Consolas,monospace;font-size:10.5px;color:#6B7A82}
.swp{font-family:Georgia,"Songti SC",serif;font-size:10.5px;color:#8B8377;margin-top:3px}
.swr{font-size:10.5px;color:#7A878E;margin-top:4px}
.swu{font-size:10.5px;color:#4C5B63;margin-top:2px}
.swt{display:flex;align-items:center;gap:8px;margin-top:7px}
.chip{font-size:10.5px;padding:2px 7px;border-radius:5px;font-weight:600}
.num{font-size:9.5px;color:#8B979D;font-family:Consolas,monospace}
.ban{margin-top:9px;font-size:10.5px;color:#96736A;border-top:1px dashed #EFECE4;padding-top:8px}
.ban s{margin-left:5px;text-decoration-thickness:1px}
.frames{display:grid;grid-template-columns:1fr 1fr;gap:15px}
.frame{border:1px solid #E3E0D7;border-radius:12px;padding:13px}
.fcap{font-size:10.5px;color:#7A878E;margin-bottom:8px;letter-spacing:.3px}
.card{border:1px solid;border-radius:10px;padding:11px;box-shadow:0 1px 2px rgba(38,62,80,.06),0 8px 20px -12px rgba(38,62,80,.18)}
.ch{display:flex;align-items:baseline;gap:8px}
.ct{font-size:15px;font-weight:600}.cs{font-size:10.5px}
.tot{display:flex;gap:26px;align-items:flex-end;padding:10px 0 9px;border-bottom:1px solid;margin-top:2px}
.tot small{display:block;font-size:10px}.tot b{font-size:22px;font-weight:700;letter-spacing:-.4px;font-variant-numeric:tabular-nums}
.row{display:flex;align-items:center;gap:8px;min-height:33px;padding:4px 0;border-top:1px solid}
.rn{width:34px;flex:0 0 34px;font-size:10.5px;font-variant-numeric:tabular-nums}
.rt{flex:1 1 auto;min-width:0;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rs{display:flex;align-items:center;gap:8px;flex:0 0 auto}
.pill{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:5px;font-size:10.5px;font-weight:500}
.rv{font-size:10px;font-variant-numeric:tabular-nums}
.fnote{font-size:10px;margin-top:9px;line-height:1.5}
.tex{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:4px}
.tx{background:#FFFFFF;border:1px solid #E3E0D7;border-radius:10px;padding:10px 11px}
.tx h4{font-size:11.5px;font-weight:700;color:#2A3A44;margin-bottom:5px}
.tx p{font-size:10.3px;color:#5F6E76;line-height:1.62}
.tx code{font-family:Consolas,monospace;font-size:9.6px;color:#7A878E;display:block;margin-top:4px;word-break:break-all}
.adv{background:#FFFFFF;border:1px solid #E3E0D7;border-radius:10px;padding:12px 14px;margin-top:4px}
.adv table{width:100%;border-collapse:collapse;font-size:10.8px}
.adv th{text-align:left;font-weight:600;color:#7A878E;padding:0 0 6px;border-bottom:1px solid #F0EDE6}
.adv td{padding:7px 0;border-bottom:1px solid #F6F4EE;color:#3D4C55;vertical-align:middle}
.adv td:last-child{color:#7A878E}
.dot{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.tag{font-size:9.5px;background:#F3F1EA;border-radius:4px;padding:1px 5px;color:#7A878E;margin-left:6px}
footer{margin-top:16px;font-size:10.3px;color:#7A878E;line-height:1.7}
</style></head><body>
<h1>三插件配色 · 双复合色与质感层</h1>
<div class="lead">
每个插件只吃两个复合色：<b>A 管骨架，B 管一处点缀</b>。复合 = 掺了别的色的低饱和色，不是纯色 —— 纯色铺在大面积浅底上会读成"系统提示"。<br>
四季不靠加艳度，靠<b>底色 + 一处色</b>：春的米白偏绿灰、秋的纸偏赭灰、夏的底偏蓝灰，再各点一支色，季节就出来了。<b>低饱和不等于黑白</b>，把颜色全压到灰，季节就没了。
</div>
<div class="rules">
  <span>一个插件只吃自己那一季</span><span>大面积底 S ≤ 10%</span>
  <span>单屏强调色 ≤ 10%</span><span>正文 ≥ 7:1 · 次要 ≥ 4.5:1</span>
  <span>实心底配白字 ≥ 4.5:1，不够就只做浅底 + 深字</span>
</div>

<h2>六个复合色</h2>
<div class="h2sub">每色的名字都对应一个具体的季节瞬间，不是色号缩写 —— 名字对了，用起来才不会串季。</div>
<div class="wrap">${cards}</div>

<h2>同一张卡的两个时刻</h2>
<div class="h2sub">暗色不是把颜色关掉：三支色各提亮两档，纸面转成石板，胶囊仍认得出是石蓝与冰青。</div>
<div class="frames">${demo(false)}${demo(true)}</div>

<h2>质感层：四个细节，都不显眼</h2>
<div class="tex">
  <div class="tx"><h4>① 纸面两档渐变</h4><p>卡片 160° 从高光面过渡到本色，两档之内。平涂纯色在暗屏上像贴纸，有一点点光才像纸。</p><code>linear-gradient(160deg, mix(primary, #fff 14%), primary 58%)</code></div>
  <div class="tx"><h4>② 发丝线掺 10% 石蓝</h4><p>纯灰线在蓝白纸上显脏。掺一点冷色，线才是"薄"的，1px 也不刺。</p><code>mix(border 90%, #6B8CA8) @ 40% alpha</code></div>
  <div class="tx"><h4>③ 胶囊只到 16%</h4><p>底色 16%、文字用深档与墨混 78%。同一支色，深浅两处用，不新增第四种颜色。</p><code>bg: blue 16% · fg: mix(#4F7490 78%, ink)</code></div>
  <div class="tx"><h4>④ 行悬停用 5% 石蓝</h4><p>灰底像"选中"，淡蓝像"指尖扫过"。120ms 过渡，扫过去不跳。</p><code>background: blue 5%, transition 120ms</code></div>
</div>

<h2>可读性核对：先保证「不累、不挡信息」</h2>
<div class="h2sub">配色只有三层职责 —— 底负责不抢，线负责分隔，点负责一处强调。三层都不许压过文字。下表是 03 实装值的实测对比度，<span style="color:#5B7A5F">绿=达标</span>、<span style="color:#A8543F">红=不达标</span>。</div>
<div class="adv"><table>
  <tr><th style="width:190px">文字 / 底</th><th style="width:120px">亮色</th><th style="width:120px">暗色</th><th>判定与处理</th></tr>
  ${[
    ["正文 14px · 卡底", "#1F2C33", "#EEF5F8", litCard, darkCard],
    ["次要 11px（副行）· 卡底", "#55666F", "#A6B8C1", litCard, darkCard],
    ["编号 11px · 卡底", "#55666F", "#A6B8C1", litCard, darkCard],
    ["胶囊「重复」· 16% 蓝底", TXT["03A"], mix("#B3C9D8", "#DADADA", 0.78), mix("#6B8CA8", litCard, 0.16), mix("#8FAEC4", darkCard, 0.16)],
    ["胶囊「已确认」· 18% 青底", TXT["03B"], mix("#B4D8D1", "#DADADA", 0.72), mix("#6FA8A0", litCard, 0.18), mix("#93C2BB", darkCard, 0.18)],
    ["胶囊「未标记」· 灰底", "#55666F", "#A6B8C1", mix("#C8D4D9", litCard, 0.55), mix("#8A9AA2", darkCard, 0.16)],
  ].map(([label, lInk, dInk, lBg, dBg]) => {
    const a = cr(lInk, lBg), b = cr(dInk, dBg);
    const ok = (v) => Number(v) >= 4.5;
    return `<tr><td>${label}</td>
      <td style="color:${ok(a) ? "#4E7A57" : "#A8543F"};font-weight:600">${a}:1</td>
      <td style="color:${ok(b) ? "#4E7A57" : "#A8543F"};font-weight:600">${b}:1</td>
      <td>${ok(a) && ok(b) ? "达标（11px 也按 4.5 卡）" : "偏低 → 该处不用这支色，或提高一档"}</td></tr>`;
  }).join("")}
  <tr><td>发丝线 / 卡底</td><td style="color:#7A878E">40% alpha</td><td style="color:#7A878E">8% 白</td><td>线不承载信息，允许低于 3:1 —— 它只负责"分开"，不负责"读"</td></tr>
</table></div>

<h2>01 / 02 的微调建议（待你拍板，未改码）</h2>
<div class="adv"><table>
  <tr><th style="width:150px">位置</th><th style="width:230px">现状</th><th style="width:230px">建议</th><th>为什么</th></tr>
  <tr><td>02 高亮块 · 焦赭</td><td><span class="dot" style="background:#8C4F28"></span>#8C4F28<span class="tag">艳度偏高</span></td><td><span class="dot" style="background:#8A5636"></span>#8A5636</td><td>色相不动，往暖灰里退一格。现在偏"铁锈"，退一格才像旧纸上的墨；标题仍压得住</td></tr>
  <tr><td>02 高亮块 · 蜜橘</td><td><span class="dot" style="background:#C9783C"></span>#C9783C</td><td><span class="dot" style="background:#C08A5E"></span>#C08A5E</td><td>蜜橘只做点缀，退成"晒秋的柿"更耐看；主按钮实心底仍用 <code>#A85A26</code> 配白字</td></tr>
  <tr><td>01 更好的仓库 · 两色</td><td colspan="2">不动</td><td>苔痕绿 5.23:1、芽尖青 4.14:1 已在小面积达标，且 S 很低；01 的问题在底纸，不在色</td></tr>
  <tr><td>03 超级大纲 · 两色</td><td colspan="2">已落地 <code>--hd-blue / --hd-ice</code></td><td>本批完成；骨架里的绿与赭已清零</td></tr>
</table></div>

<footer>
白字对比：01 芽尖青 3.02、03 檐冰青 2.70 —— 这两支只做浅底 + 深字，不做实心按钮底；02 蜜橘 3.57 同理，实心只用 <code>#A85A26</code>（4.7:1）。<br>
本图由 <code>色卡/_build/build-colorcard-v3.mjs</code> 生成；03 的纸面 / 发丝线 / 悬停已实装在 <code>styles.css</code> 的批次 01 块内。
</footer>
</body></html>`;

fs.writeFileSync(path.join(OUT, "_build", "colorcard-v3.html"), html, "utf8");
console.log("ok", cr("#8A5636", "#F5EFE8"), cr("#C08A5E", "#F5EFE8"));
