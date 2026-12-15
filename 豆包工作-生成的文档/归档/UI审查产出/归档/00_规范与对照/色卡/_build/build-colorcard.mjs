/* 三插件「双复合色」色卡生成器（2026-12-07）
   口径：每个插件只有两个复合色（A 骨架 / B 点缀），都是低饱和复合（不是纯色）。
   这里只做静态页；截图由 shot.ps1 完成。 */
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve("D:\\A总和插件开发仓库\\插件源码整合\\豆包_UI审查产出-三插件视图\\00_规范与对照\\色卡");

const hex = (h) => h.replace("#", "");
const toRgb = (h) => [0, 2, 4].map((i) => parseInt(hex(h).slice(i, i + 2), 16));
const toHex = (r, g, b) =>
    "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
/** weightA = A 的比例（0~1） */
const mix = (a, b, wA) => {
    const A = toRgb(a), B = toRgb(b);
    return toHex(A[0] * wA + B[0] * (1 - wA), A[1] * wA + B[1] * (1 - wA), A[2] * wA + B[2] * (1 - wA));
};
const lum = (h) => {
    const c = toRgb(h).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
    const L1 = lum(a), L2 = lum(b);
    return ((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)).toFixed(2);
};

// ── 实装底（三插件各自的纸） ──
const BASE = {
    "01": { page: "#F8F4E9", card: "#EAF0E1", paper: "#FBFCFD" },
    "02": { page: "#FDFCF7", card: "#F5EFE8", paper: "#FAF8F5" },
    "03": { page: "#ECF1F3", card: "#E4EBEE", paper: "#F2F6F7" },
};

const INK = "#1F2C33";

// ── 每插件两个复合色 ──
const PLUGINS = [
    {
        id: "01",
        name: "更好的仓库",
        season: "春",
        seasonSub: "绿植物系 · 积累与生长",
        note: "绿色=活的、还在长的。春天没有警戒色，所以这里连红都只留给删除。",
        A: { name: "苔痕绿", hex: "#587A5F", recipe: "苔绿 62% + 石灰 38%", why: "压在石上的苔，不是草坪绿；掺灰才不像荧光" },
        B: { name: "芽尖青", hex: "#6B8F74", recipe: "叶绿 66% + 米白 34%", why: "刚抽出来的芽，比 A 亮一档，只出现在「正在变好」处" },
        toneA: "新增 / 连续记录 / 已完成",
        toneB: "在读 / 进行中 / 进度条",
        ban: ["暖赭", "冷蓝"],
    },
    {
        id: "02",
        name: "高亮块",
        season: "秋",
        seasonSub: "暖赭系 · 沉淀与留痕",
        note: "赭=纸与旧墨。划重点不是「做对了」，所以这里不用绿。",
        A: { name: "焦赭", hex: "#8C4F28", recipe: "赭石 55% + 墨褐 45%", why: "标题与骨架，压得住纸，不会像咖啡渍" },
        B: { name: "蜜橘", hex: "#C9783C", recipe: "橘 66% + 赭 34%", why: "只给进度 / 主按钮 / 点标记三处，一屏不超过三眼" },
        toneA: "卡片标题 / 强调文字 / 图标描边",
        toneB: "进度 / 主按钮 / 点标记",
        ban: ["冷蓝", "荧光色", "绿"],
    },
    {
        id: "03",
        name: "超级大纲",
        season: "夏",
        seasonSub: "雨雪蓝白 · 冷静与诊断",
        note: "蓝要压灰才像「病历」；纯蓝会被读成系统提示或报错。绿和赭在这里一律不出现。",
        A: { name: "雨雪石蓝", hex: "#6B8CA8", text0: "#4F7490", recipe: "石蓝 58% + 雾灰 42%", why: "重复 / 待判断的全部标签，唯一的「诊断色」" },
        B: { name: "檐冰青", hex: "#6FA8A0", text0: "#4E8078", recipe: "冰青 60% + 雪白 40%", why: "收束语义（已标记 / 已确认），比石蓝轻一档" },
        toneA: "重复 / 待判断 / 同名多条",
        toneB: "已标记 / 已确认",
        ban: ["绿", "赭"],
    },
];

// 派生三档：底（16% 透明 ≈ 与纸混 16%）、文字（与墨混 78%）、深（压一档）
const derive = (c, base, pct = 0.16) => {
    const bg = mix(c, base, pct);
    const text = mix(c, INK, 0.78);
    return { bg, text, deep: text };
};

const rows = PLUGINS.map((p) => {
    const b = BASE[p.id];
    const dA = derive(p.A.hex, b.card);
    const dB = derive(p.B.hex, b.card);
    // 文字档：以「深档」为基准与墨混 78%，保证 11px 小字 ≥4.5:1（实测见下 chip）
    const tA = mix(p.A.text0 ?? p.A.hex, INK, 0.78);
    const tB = mix(p.B.text0 ?? p.B.hex, INK, 0.78);
    return `
  <section class="plug">
    <header class="plug-head">
      <span class="season s-${p.id}">${p.season}</span>
      <div>
        <div class="plug-name">${p.id} ${p.name}</div>
        <div class="plug-sub">${p.seasonSub}</div>
      </div>
    </header>
    ${["A", "B"].map((k) => {
        const c = p[k];
        const t = k === "A" ? tA : tB;
        const chipBg = k === "A" ? dA.bg : dB.bg;
        return `
    <div class="swatch">
      <div class="chip" style="background:${c.hex}"></div>
      <div class="sw-name"><b>${c.name}</b><code>${c.hex}</code></div>
      <div class="sw-recipe">${c.recipe}</div>
      <div class="sw-why">${c.why}</div>
      <div class="sw-use">
        <span class="mini" style="background:${chipBg};color:${t}">${k === "A" ? p.toneA.split(" / ")[0] : p.toneB.split(" / ")[0]}</span>
        <span class="mini-solid" style="background:${c.hex};color:#fff">白字 ${ratio(c.hex, "#FFFFFF")}</span>
        <span class="mini-text" style="color:${t}">文字档 ${t} · ${ratio(t, b.card)}</span>
      </div>
    </div>`;
    }).join("")}
    <div class="plug-note">${p.note}</div>
    <div class="ban">禁用：${p.ban.map((x) => `<span>${x}</span>`).join("")}</div>
  </section>`;
}).join("");

// 基底三档
const baseRows = PLUGINS.map((p) => {
    const b = BASE[p.id];
    return `<div class="base-row">
      <span class="base-name">${p.id} ${p.name}</span>
      ${[["页面底", b.page], ["卡片底", b.card], ["纸白", b.paper]]
          .map(
              ([n, v]) =>
                  `<span class="base-cell"><i style="background:${v}"></i><em>${n}</em><code>${v}</code></span>`
          )
          .join("")}
      <span class="base-contrast">正文 ${ratio(INK, b.card)}:1</span>
    </div>`;
}).join("");

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{width:1240px;background:#F4F2ED;color:#1F2C33;
       font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;padding:28px 32px 34px}
  h1{font-size:20px;font-weight:700;letter-spacing:.2px}
  .sub{margin-top:6px;font-size:12.5px;color:#5A6A73;line-height:1.6}
  .rule{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap}
  .rule span{font-size:11.5px;color:#4C5B63;background:#FFFFFF;border:1px solid #E0DED6;
             border-radius:6px;padding:4px 9px}
  .plugwrap{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:20px}
  .plug{background:#FFFFFF;border:1px solid #E2DFD6;border-radius:12px;padding:14px 14px 12px}
  .plug-head{display:flex;align-items:center;gap:9px;padding-bottom:11px;border-bottom:1px solid #EFEDE6}
  .season{width:26px;height:26px;border-radius:8px;display:flex;align-items:center;justify-content:center;
          font-size:12px;font-weight:700;color:#fff}
  .s-01{background:#587A5F}.s-02{background:#8C4F28}.s-03{background:#6B8CA8}
  .plug-name{font-size:13.5px;font-weight:700}
  .plug-sub{font-size:10.5px;color:#6B7A82;margin-top:2px}
  .swatch{margin-top:11px}
  .chip{height:78px;border-radius:8px;border:1px solid rgba(0,0,0,.06)}
  .sw-name{display:flex;align-items:baseline;justify-content:space-between;margin-top:7px;font-size:12.5px}
  .sw-name code{font-family:"Consolas",monospace;font-size:11px;color:#5A6A73}
  .sw-recipe{font-size:10.5px;color:#7A878E;margin-top:2px}
  .sw-why{font-size:10.5px;color:#4C5B63;line-height:1.5;margin-top:4px;min-height:30px}
  .sw-use{display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap}
  .mini{font-size:10.5px;padding:2px 6px;border-radius:5px;font-weight:600}
  .mini-solid{font-size:10px;padding:2px 6px;border-radius:5px}
  .mini-text{font-size:10px;font-family:"Consolas",monospace}
  .plug-note{font-size:10.5px;color:#5A6A73;line-height:1.55;margin-top:11px;
             padding-top:9px;border-top:1px dashed #ECE9E1}
  .ban{margin-top:7px;font-size:10.5px;color:#8A6A62}
  .ban span{display:inline-block;text-decoration:line-through;background:#F6EEEB;
            border-radius:4px;padding:1px 6px;margin-left:4px}
  h2{font-size:13px;font-weight:700;margin:24px 0 9px;color:#2A3A44}
  .bases{background:#FFFFFF;border:1px solid #E2DFD6;border-radius:12px;padding:10px 14px}
  .base-row{display:flex;align-items:center;gap:14px;padding:7px 0}
  .base-row+.base-row{border-top:1px solid #F1EFE8}
  .base-name{width:116px;font-size:11.5px;font-weight:600}
  .base-cell{display:flex;align-items:center;gap:6px}
  .base-cell i{width:40px;height:20px;border-radius:4px;border:1px solid rgba(0,0,0,.08)}
  .base-cell em{font-size:10.5px;color:#6B7A82;font-style:normal}
  .base-cell code{font-family:Consolas,monospace;font-size:10px;color:#8B979D}
  .base-contrast{margin-left:auto;font-size:10.5px;color:#4C5B63}
  /* 骨架实样 */
  .demo{background:#ECF1F3;border:1px solid #DCE4E7;border-radius:12px;padding:14px}
  .hd-card{background:#F2F6F7;border:1px solid rgba(200,212,217,.4);border-radius:10px;padding:12px;
           box-shadow:0 1px 2px rgba(38,62,80,.06),0 8px 20px -12px rgba(38,62,80,.18)}
  .hd-head{display:flex;align-items:center;gap:8px}
  .hd-title{font-size:16px;font-weight:600}
  .hd-sum{font-size:11px;color:#55666F}
  .hd-run{margin-left:auto;display:flex;gap:6px;align-items:center}
  .hd-total{display:flex;gap:28px;align-items:flex-end;margin:12px 0 4px;padding-bottom:10px;
            border-bottom:1px solid rgba(200,212,217,.4)}
  .hd-metric small{display:block;font-size:10.5px;color:#55666F}
  .hd-metric b{font-size:24px;font-weight:700;letter-spacing:-.3px}
  .hd-row{position:relative;display:flex;align-items:center;gap:8px;min-height:36px;padding:4px 0}
  .hd-row+.hd-row::before{content:"";position:absolute;top:0;left:16px;right:0;height:1px;
                           background:rgba(200,212,217,.4)}
  .caret{width:13px;color:#7C8D97;font-size:10px}
  .num{width:26px;flex:0 0 26px;font-size:11px;color:#7C8D97;font-variant-numeric:tabular-nums}
  .t{flex:1 1 auto;min-width:0;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .slot{display:flex;align-items:center;gap:8px;flex:0 0 auto}
  .pill{display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;
        font-size:11px;font-weight:500}
  .pill.dup{background:${derive("#6B8CA8", "#E4EBEE").bg};color:${mix("#4F7490", INK, 0.78)}}
  .pill.ok{background:${derive("#6FA8A0", "#E4EBEE").bg};color:${mix("#4E8078", INK, 0.78)}}
  .pill.faint{background:#DDE5E8;color:#55666F}
  .val{width:5.6em;text-align:right;font-size:11px;color:#55666F;font-variant-numeric:tabular-nums}
  .demo-tip{font-size:10.5px;color:#5A6A73;margin-top:10px}
  .legend{display:flex;gap:18px;margin-top:8px;font-size:10.5px;color:#4C5B63;flex-wrap:wrap}
  .legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:middle}
  footer{margin-top:18px;font-size:10.5px;color:#7A878E;line-height:1.7}
</style></head><body>
  <h1>三插件 · 双复合色（2026-12-07 定稿）</h1>
  <div class="sub">每个插件只吃两个复合色：A 管骨架与标题，B 管一处点缀。都是「掺了别的东西」的复合色 —— 纯色在低饱和底上会读成系统色。<br>
  A/B 之外只允许中性灰与状态色（红=失败、黄=待办、绿=通过），不做装饰。</div>
  <div class="rule">
    <span>一个插件只吃自己那一季</span>
    <span>大面积底 S ≤ 10%</span>
    <span>单屏强调色 ≤ 10%</span>
    <span>正文 ≥ 7:1 · 次要 ≥ 4.5:1</span>
  </div>

  <div class="plugwrap">${rows}</div>

  <h2>三套基底（季节主要靠这层承载，不靠加饱和）</h2>
  <div class="bases">${baseRows}</div>

  <h2>复合色落到 03 骨架上是什么样</h2>
  <div class="demo">
    <div class="hd-card">
      <div class="hd-head">
        <span class="hd-title">大纲与字数统计</span>
        <span class="hd-sum">当前文件 · 42 个标题</span>
        <span class="hd-run"><span class="pill dup">2 处重复</span></span>
      </div>
      <div class="hd-total">
        <div class="hd-metric"><small>总字数（字符）</small><b>12,480</b></div>
        <div class="hd-metric"><small>标题数</small><b>42</b></div>
      </div>
      <div class="hd-row">
        <span class="caret">▾</span><span class="num">1</span>
        <span class="t">第一章 · 联邦制的起源</span>
        <span class="slot"><span class="val">1,204 / 356</span></span>
      </div>
      <div class="hd-row">
        <span class="caret">▾</span><span class="num">1.1.1</span>
        <span class="t">五月花号协定与自治传统</span>
        <span class="slot"><span class="pill dup">库内 2 处</span><span class="val">218 / 64</span></span>
      </div>
      <div class="hd-row">
        <span class="caret">▾</span><span class="num">2.1</span>
        <span class="t">联邦与邦联的边界</span>
        <span class="slot"><span class="pill ok">已确认</span><span class="val">1,760 / 498</span></span>
      </div>
      <div class="hd-row">
        <span class="caret"></span><span class="num">2.1.1</span>
        <span class="t">司法权的联邦化</span>
        <span class="slot"><span class="pill faint">未标记</span><span class="val">388 / 96</span></span>
      </div>
    </div>
    <div class="demo-tip">三个胶囊就是 03 的全部彩色：<b>石蓝=重复/待判断</b>、<b>冰青=已确认</b>、灰=未标记。除此之外屏幕上只剩纸色、发丝线和文字。</div>
    <div class="legend">
      <span><i style="background:#6B8CA8"></i>雨雪石蓝 · 诊断</span>
      <span><i style="background:#6FA8A0"></i>檐冰青 · 收束</span>
      <span><i style="background:#C8D4D9"></i>发丝线 40%</span>
      <span><i style="background:#ECF1F3"></i>页面 #ECF1F3</span>
      <span><i style="background:#E4EBEE"></i>卡片 #E4EBEE</span>
    </div>
  </div>

  <footer>
    「白字 x.xx」= 把该色当<b>实心按钮底</b>、配白字的对比度。<b>低于 4.5 的两支（01 芽尖青、03 檐冰青）只做浅底 + 深字，不做实心按钮底</b>；
    需要实心按钮时改用 A 色或 A 的深档（03 用 <code>#4F7490</code> 配白字 ${ratio("#4F7490", "#FFFFFF")}:1，合格）。<br>
    配比说明：A/B 的「x% + y%」是复合的构成比例，写进代码时用 color-mix 表达（如 <code>color-mix(in srgb, #6B8CA8 58%, #E9EEF1 42%)</code>），
    不用单一 hex 直接铺大面积 —— 掺了才不刺眼，也才换主题不炸。<br>
    01/02 的 A/B 取自实装令牌（<code>--vc-moss/--vc-leaf</code>、<code>--hb-sienna/--hb-apricot</code>）；03 的 A/B 于 2026-12-07 实装（<code>--hd-blue/--hd-ice</code>）。
  </footer>
</body></html>`;

fs.mkdirSync(path.join(OUT, "_build"), { recursive: true });
const file = path.join(OUT, "_build", "colorcard-v2.html");
fs.writeFileSync(file, html, "utf8");
console.log("WROTE", file);
console.log("contrast 03 blue on card:", ratio(mix("#4F7490", INK, 0.78), "#E4EBEE"));
console.log("contrast 03 ice  on card:", ratio(mix("#4E8078", INK, 0.78), "#E4EBEE"));
console.log("contrast 01 moss on card:", ratio(mix("#587A5F", INK, 0.78), "#EAF0E1"));
console.log("contrast 02 sienna on card:", ratio(mix("#8C4F28", INK, 0.78), "#F5EFE8"));
