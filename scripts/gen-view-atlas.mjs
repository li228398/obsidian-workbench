#!/usr/bin/env node
/**
 * gen-view-atlas —— 生成「全视图图集」的 54 张参考稿 HTML
 *
 * 目的：用户要"每个视图一张参考图，放到一个图集里先看"。
 * 做法不是让模型随机画 54 张风格不一的图，而是：**同一套令牌 + 同一批结构件**，
 * 每个视图按它真实的信息结构拼出来 —— 这样图集本身就是设计准则的可视化证据。
 *
 * 结构件（对应《参考图拆解》M1–M12）：
 *   head 卡头 / band 深色标题带 / strip 数据带 / gtitle 分组标题 / row 行三段式
 *   badge 状态徽章 / chips 胶囊 / search 搜索槽 / tbl 表格 / cal 月历 / tl 时间轴
 *   empty 空态 / actions 底部动作带 / graph 图谱 / kcol 看板列 / bar 进度 / modal 模态
 *
 * 模块季节：changelog=夏 / knowledge=秋 / outline=冬 / modal=日报中性灰
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2] || ".";
const VIEWS = join(OUT, "views");
const PNG = join(OUT, "png");
mkdirSync(VIEWS, { recursive: true });
mkdirSync(PNG, { recursive: true });

/* ───────── 小组件 ───────── */
const head = (icon, title, sub, tools = "") => `
<div class="head">
  <div class="head-ico">${icon}</div>
  <div class="head-txt">
    <h1 class="head-title">${title}</h1>
    <p class="head-sub">${sub}</p>
  </div>
  <div class="head-tools">${tools || `<button class="btn btn-icon">⟳</button><button class="btn btn-icon">⋯</button>`}</div>
</div>`;

const band = (title, sub, cells) => `
<div class="band">
  <h2 class="band-title">${title}</h2>
  <p class="band-sub">${sub}</p>
  <div class="band-row">
    ${cells.map((c) => `<div class="band-cell"><span class="band-num">${c[0]}</span><span class="band-lbl">${c[1]}</span></div>`).join("")}
  </div>
</div>`;

const strip = (cells, cols = 4) => `
<div class="strip strip-${cols}">
  ${cells.map((c) => `<div class="cell"><span class="cell-lbl">${c[2] ? `<i class="dot ${c[2]}"></i>` : ""}${c[1]}</span><span class="cell-num">${c[0]}</span></div>`).join("")}
</div>`;

const cardhead = (t, sub = "", right = "") => `
<div class="cardhead"><span class="cardhead-t">${t}</span>${sub ? `<span class="cardhead-sub">${sub}</span>` : ""}<span class="cardhead-r">${right}</span></div>`;

const row = (ico, title, meta, right = "", chev = true, badge = "") => `
<div class="row">
  <div class="row-ico">${ico}</div>
  <div class="row-main">
    <div class="row-title">${title}</div>
    <div class="row-meta">${meta}${badge ? ` · ${badge}` : ""}</div>
  </div>
  ${right ? `<div class="row-num">${right}</div>` : ""}
  ${chev ? `<div class="row-chev">›</div>` : ""}
</div>`;

const rows = (list) => list.map((r) => row(...r)).join("");

const gtitle = (t, n, right = "⌄ ＋") => `
<div class="gtitle"><span class="gtitle-t">${t}</span><span class="gtitle-n">· ${n}</span><span class="gtitle-r">${right}</span></div>`;

const search = (ph, seg = false) => `
<div class="search">⌕ <span>${ph}</span>${seg ? `<div class="searchseg" style="margin-left:auto"><b>文件名</b><span>大纲</span></div>` : `<span class="search-hint">⌘K</span>`}</div>`;

const chips = (list) => `<div class="chips">${list.map((c, i) => `<span class="chip ${i === 0 ? "chip-on" : ""}">${c}</span>`).join("")}</div>`;

const actions = (list) => `
<div class="actions">
  ${list.map((a) => `<div class="act"><div class="act-i">${a[0]}</div><div class="act-t">${a[1]}</div><div class="act-s">${a[2]}</div></div>`).join("")}
</div>`;

const foot = (left, right) => `<div class="foot"><span>${left}</span><span class="r">${right}</span></div>`;

const card = (inner, extra = "") => `<section class="card" ${extra}>${inner}</section>`;

const empty = (t, s) => `<div class="empty"><b>${t}</b>${s}</div>`;

/* ───────── 布局：10 种骨架 ───────── */
const K = {
  home: (v) => `
${band("今天，先把该看的三件事看完", "库里共 1,284 篇 · 今日新增 6 · 断链 2", [["1,284", "总笔记"], ["6", "今日新增"], ["2", "待修断链"]])}
<div class="grid3" style="margin-top:12px">
  ${card(cardhead("① 仓库 · 变动", "夏季 · 数据面") + strip([["12", "新增", "dot"], ["8", "修改", "dot-lake"], ["2", "删除", "dot-clay"]], 3) + `<div style="margin-top:10px">${rows([
    ["📄", "卷一·台地总述.md", "改写 · 320 字 · 2 小时前", "+342"],
    ["📄", "阅读笔记/春日随想.md", "新增 · 1,200 字 · 昨天", "+1200"],
  ])}</div>`)}
  ${card(cardhead("② 花园 · 高亮", "秋季 · 收录") + strip([["46", "本周摘录"], ["12", "待归类"], ["3", "重复"]], 3) + `<div style="margin-top:10px">${rows([
    ["❝", "联邦制的三种读法", "来自 261016参考笔记 · 今天 14:12", "9"],
    ["❝", "关于注意力的长句", "来自 读书笔记/深度工作 · 昨天", "4"],
  ])}</div>`)}
  ${card(cardhead("③ 大纲 · 成文", "冬季 · 结构") + strip([["58", "大纲条目"], ["7", "重复标题"], ["91%", "链接健康"]], 3) + `<div style="margin-top:10px">${rows([
    ["≡", "卷二 · 第三章 第二节", "字数 2,140 · 无断链", ""],
    ["≡", "卷一 · 序", "字数 860 · 1 条待修", ""],
  ])}</div>`)}
</div>
<div class="grid-side" style="margin-top:12px">
  ${card(cardhead("晨报", "4 条主线") + rows([
    ["▦", "变动最多的三篇笔记", "卷一·台地总述 · 4 次改写 · 今日", ""],
    ["▦", "本周新增的 6 篇", "散文 / 日记 / 读书笔记 · 昨天", ""],
    ["▦", "还需处理的 2 条断链", "指向 已归档/2024 · 3 天前", ""],
    ["▦", "连续写作 12 天", "日均 268 字 · 近 30 天", ""],
  ]) + `<div style="margin-top:8px;color:var(--ink2);font-size:var(--fs-xs)">还有 2 条未展开 ›</div>`)}
  ${card(cardhead("库脉搏", "近 7 天") + strip([["48", "新增"], ["312", "改写"], ["9", "删除"], ["12", "连续天数"]], 2) + `<div style="margin:10px 0 6px;color:var(--ink2);font-size:var(--fs-xs)">今日完成度 68% · 目标 500 字</div><div class="bar"><i style="width:68%"></i></div>`)}
</div>
${foot("数据截至 15:40 · 缓存命中 92%", "重新取数 ⟳")}`,

  dashboard: (v) => `
${strip(v.stats || [["12", "总条目", "dot"], ["7", "已完成", "dot-lake"], ["3", "进行中"], ["2", "未开始", "dot-clay"]], 4)}
<div class="grid-side" style="margin-top:12px">
  ${card(cardhead("趋势", "近 7 天") + `<div style="display:flex;align-items:flex-end;gap:10px;height:120px;padding-top:8px">
    ${[38, 52, 74, 46, 88, 64, 40].map((h, i) => `<div style="flex:1;display:flex;flex-direction:column;gap:4px;align-items:center"><div style="width:100%;height:${h}%;border-radius:4px 4px 0 0;background:color-mix(in srgb,var(--accent) ${40 + i * 6}%,var(--tile))"></div><span style="font-size:10px;color:var(--ink2)">6/${9 + i}</span></div>`).join("")}
  </div>`)}
  ${card(cardhead("构成", "按来源") + rows([
    ["▦", "来自 01 仓库变动", "占 46% · 312 条", "46%", false],
    ["▦", "来自 02 高亮块", "占 32% · 218 条", "32%", false],
    ["▦", "来自 03 大纲", "占 22% · 149 条", "22%", false],
  ]))}
</div>
${card(cardhead("明细", "按更新时间") + chips(["全部 (24)", "本周 (9)", "待处理 (5)", "已完成 (7)"]) + `<div style="height:10px"></div>` + rows([
  ["▦", "撰写产品文档", "开始于 6 月 13 日 · 预计 4 小时 · 进行中", "3/5"],
  ["▦", "整理需求文档", "开始于 6 月 10 日 · 预计 2 小时 · 已完成", "2/2"],
  ["▦", "设计界面原型", "开始于 6 月 14 日 · 预计 6 小时 · 未开始", "0/6"],
]))}
${foot("24 条 · 净字数 1,248", "生成于 14:32 · 刷新 ⟳")}`,

  grouped: (v) => `
${card(cardhead(v.cardTitle || "全部条目", `${v.total || 36} 条 · 按最近改动`) + search("搜索标题或路径…") + `<div style="height:10px"></div>` + chips(["全部 (36)", "本周 (12)", "待处理 (5)", "已归档 (19)"]))}
<div style="height:12px"></div>
${gtitle(v.g1 || "正在写", 12)}
${rows([
  ["📄", "卷一 · 台地总述", "2,140 字 · 改于 2 小时前 · 引用 3", "2,140"],
  ["📄", "卷一 · 序", "860 字 · 改于 1 天前 · 引用 1", "860"],
  ["📄", "卷二 · 第三章 第二节", "1,520 字 · 改于 3 天前 · 引用 5", "1,520"],
  ["📄", "卷二 · 第三章 第一节", "980 字 · 改于 4 天前 · 引用 2", "980"],
])}
${gtitle("（未分组）", 4)}
${rows([
  ["📄", "碎片整理", "660 字 · 改于 1 天前 · 引用 1", "660"],
  ["📄", "午后三时", "520 字 · 改于 5 天前 · 引用 4", "520"],
])}
${foot("36 条 · 净字数 12,480", "折叠全部 ⌃")}`,

  table: (v) => `
${strip([["23", "全部条目", "dot"], ["12", "本周新增", "dot-lake"], ["5", "待处理"], ["3", "重复/冲突", "dot-clay"]], 4)}
<div style="height:12px"></div>
<div class="card">
  ${cardhead(v.cardTitle || "列表", `${v.total || 23} 条`, `<button class="btn">筛选</button><button class="btn btn-icon">⚙</button>`)}
  ${search("搜索文件名或路径…", true)}
  <div style="height:10px"></div>
  ${chips(["全部 (23)", "新增 (12)", "修改 (8)", "改名 (3)", "已删除 (2)"])}
  <div style="height:12px"></div>
  <table class="tbl">
    <thead><tr><th style="width:32px"></th><th>文件</th><th>状态</th><th class="num">净字数</th><th class="num">变更</th><th style="width:28px"></th></tr></thead>
    <tbody>
      <tr><td><span class="badge badge-quiet">✓</span></td><td><div>春日随想.md</div><div class="sub">日记/2024/</div></td><td><span class="badge">新增</span></td><td class="num">+342</td><td class="num">+12 −5</td><td>⌄</td></tr>
      <tr><td><span class="badge badge-quiet">✓</span></td><td><div>阅读笔记.md</div><div class="sub">读书笔记/</div></td><td><span class="badge badge-lake">修改</span></td><td class="num">+187</td><td class="num">+8 −3</td><td>⌄</td></tr>
      <tr><td><span class="badge badge-quiet">□</span></td><td><div>夏日计划.md</div><div class="sub">计划/</div></td><td><span class="badge badge-clay">改名</span></td><td class="num">0</td><td class="num">0</td><td>⌄</td></tr>
      <tr><td><span class="badge badge-quiet">✓</span></td><td><div>旧草稿.md</div><div class="sub">草稿/</div></td><td><span class="badge badge-clay">已删除</span></td><td class="num">−65</td><td class="num">−65</td><td>⌄</td></tr>
    </tbody>
  </table>
  <div class="foot"><span>显示 1 至 4 条，共 23 条</span><span class="r"><span class="chip">‹</span><span class="chip chip-on">1</span><span class="chip">2</span><span class="chip">3</span><span class="chip">›</span></span></div>
  <div style="margin-top:8px;text-align:center;color:var(--ink2);font-size:var(--fs-xs)">⌃ 折叠所有行</div>
</div>
<div style="height:12px"></div>
${actions([["⇩", "导出 ZIP", "打包选中文件"], ["≡", "导出 Markdown", "纯文本导出"], ["⟳", "重置勾选", "恢复默认"], ["🗑", "清空暂存", "删除全部记录"]])}
${foot("23 个文件 · 1,248 净字数 · +1,024 −427", "生成于 14:32 ⟳")}`,

  calendar: (v) => `
${card(`<div style="display:flex;align-items:center;gap:14px;padding-bottom:12px;border-bottom:1px solid var(--line)">
  <div style="font-family:var(--serif);font-size:44px;line-height:1;color:var(--accent)">${v.month || "04"}</div>
  <div><div style="font-size:var(--fs-lg);font-weight:600">${v.year || "2026"} 年 ${v.month || "04"} 月</div><div style="color:var(--ink2);font-size:var(--fs-sm)">${v.season || "夏 · 生长季"}</div></div>
  <div style="margin-left:auto;display:flex;gap:6px"><button class="btn">‹</button><button class="btn">今天</button><button class="btn">›</button></div>
</div>
<div style="height:12px"></div>
${chips(["月概览", "笔记", "主题", "回顾"])}
<div style="height:12px"></div>
<div class="cal">
  ${["日", "一", "二", "三", "四", "五", "六"].map((d) => `<div class="cal-h">${d}</div>`).join("")}
  ${Array.from({ length: 35 }, (_, i) => {
    const n = i - 2;
    const cls = n === 18 ? "cal-d today" : [4, 7, 11, 15, 22, 25, 28].includes(n) ? "cal-d on" : "cal-d";
    return `<div class="${cls}"><b>${n > 0 && n <= 30 ? n : ""}</b>${n > 0 && n <= 30 ? "<i></i>" : ""}</div>`;
  }).join("")}
</div>`)}
<div style="height:12px"></div>
<div class="grid2">
  ${card(cardhead("本月汇总") + `<div style="display:flex;align-items:center;gap:14px"><div style="width:56px;height:56px;border-radius:50%;border:6px solid var(--accent-soft);border-top-color:var(--accent);display:grid;place-items:center;font-family:var(--mono);font-size:14px">76%</div><div><div style="font-weight:600">已完成 68 篇 · 目标 90 篇</div><div style="color:var(--ink2);font-size:var(--fs-xs);margin-top:2px">日均 2.3 篇 · 连续 12 天</div><div class="bar" style="margin-top:8px"><i style="width:76%"></i></div></div></div>`)}
  ${card(cardhead("本周分布") + strip([["12", "周一"], ["9", "周二"], ["14", "周三"], ["7", "周四"]], 2))}
</div>${foot("按天聚合 · 只计已读完成的笔记", "导出月报 ⇩")}`,

  timeline: (v) => `
${card(cardhead(v.cardTitle || "事件流", "按时间倒序", `<button class="btn">全部类型 ⌄</button>`))}
${card(`<div class="tl">
  ${[
    ["今天 15:40", "卷一 · 台地总述", "改写 340 字 · 新增 1 段 · 引用 +2"],
    ["今天 14:12", "高亮块：联邦制的三种读法", "从 261016参考笔记 摘出 · 9 条批注"],
    ["昨天 21:08", "阅读笔记 / 春日随想", "新建 1,200 字 · 标签 +2"],
    ["昨天 09:30", "卷二 · 第三章 第二节", "结构调整 · 拆出 1 个小节"],
    ["3 天前", "已归档 / 2024 旧稿", "删除 65 字 · 由 旧草稿 移入"],
  ].map((e) => `<div class="tl-item"><div class="tl-time">${e[0]}</div><div class="row-title" style="margin-top:2px">${e[1]}</div><div class="row-meta">${e[2]}</div></div>`).join("")}
</div>`)}
${foot("共 218 条事件 · 已加载 5 条", "加载更多 ⌄")}`,

  graph: (v) => `
${card(cardhead(v.cardTitle || "关系图", "共 46 个节点 · 128 条边", `<button class="btn">按标签 ⌄</button>`))}
<div class="graph">
  <div class="node node-hub" style="left:50%;top:46%">台地总述</div>
  <div class="node" style="left:22%;top:24%">联邦制</div>
  <div class="node" style="left:78%;top:26%">引用收集</div>
  <div class="node" style="left:30%;top:74%">日记 / 2024</div>
  <div class="node" style="left:70%;top:72%">读书笔记</div>
  <div class="node" style="left:50%;top:12%">大纲 · 卷二</div>
  <div class="edge" style="left:29%;top:30%;width:24%"></div>
  <div class="edge" style="left:52%;top:40%;width:28%;transform:rotate(6deg)"></div>
  <div class="edge" style="left:34%;top:70%;width:18%;transform:rotate(-20deg)"></div>
  <div class="edge" style="left:70%;top:68%;width:16%;transform:rotate(24deg)"></div>
  <div class="edge" style="left:50%;top:16%;width:2%"></div>
</div>
<div style="height:12px"></div>
<div class="grid2">
  ${card(cardhead("中心节点", "按连接数") + rows([["◉", "台地总述", "连接 12 个节点 · 最近改动 2 小时前", "12"], ["◉", "联邦制", "连接 8 个节点 · 3 天前", "8"]]))}
  ${card(cardhead("孤立节点", "需要接线") + rows([["○", "午后三时", "无出入边 · 创建于 5 天前", "0"], ["○", "碎片整理", "无出入边 · 创建于 1 天前", "0"]]) + `<div style="height:8px"></div>${empty("还有 3 个孤立节点", "点「生成建议」可自动找候选父级")}`)}
</div>${foot("节点 46 · 边 128 · 平均连接 2.8", "重新布局 ⟳")}`,

  sidebar: (v) => `
<div class="narrow">
${card(`<div style="display:flex;align-items:center;gap:8px">
  <span style="font-size:18px">${v.icon || "❦"}</span>
  <span style="font-family:var(--serif);font-size:18px;font-weight:600">${v.sideTitle || "高亮块"}</span>
  <span class="badge badge-quiet">ⓘ</span>
  <span style="margin-left:auto;display:flex;gap:4px"><button class="btn btn-icon">⟳</button><button class="btn btn-icon">⋯</button><button class="btn btn-icon">✕</button></span>
</div>
<div class="head-sub" style="margin-top:4px">${v.sideSub || "本文档共 9 块 · 已归类 6"}</div>
<div style="height:10px"></div>
${strip([["9", "总块"], ["6", "已归类"], ["3", "待处理"]], 3)}`)}
<div style="height:10px"></div>
${card(search("筛选标题或来源…", true) + `<div style="height:8px"></div>` + chips(["全部 (9)", "待归类 (3)", "重复 (1)"]))}
<div style="height:10px"></div>
${card(rows([
  ["❝", "联邦制的三种读法", "来源 261016参考笔记 · 今天 14:12 · #政治", ""],
  ["❝", "关于注意力的长句", "来源 深度工作 · 昨天 · #专注", ""],
  ["❝", "台地的风与季节", "来源 卷一·台地总述 · 2 天前 · 未归类", ""],
]) + `<div style="height:10px"></div>` + actions([["❝", "新建块", "从选中段落"], ["⇩", "导出", "Markdown"], ["⌗", "归类", "批量打标"], ["⟳", "刷新", "重扫文档"]]) + `<div style="height:10px"></div><button class="btn btn-primary" style="width:100%;justify-content:center;height:34px">在弹窗中打开</button>`)}
${foot("9 块 · 3 待归类", "重扫 ⟳")}
</div>`,

  kanban: (v) => `
${card(cardhead(v.cardTitle || "看板", "4 列 · 23 张卡", search("搜索卡…", false)))}
<div style="height:12px"></div>
<div class="grid4">
  ${[
    ["待处理", 6, [["起草 · 卷二第三节", "未开始 · 预计 3 小时"], ["拆小节 · 台地总述", "未开始 · 预计 1 小时"]]],
    ["进行中", 4, [["撰写产品文档", "3/5 · 预计 4 小时"], ["整理需求文档", "2/4 · 进行中"]]],
    ["待校对", 5, [["卷一 · 序", "1 条待修断链"], ["读书笔记 / 春日随想", "标签待补"]]],
    ["已完成", 8, [["联邦制摘录", "今天 14:12 完成"], ["旧稿归档", "昨天完成"]]],
  ].map(([t, n, cards]) => `<div class="kcol"><div class="kcol-h">${t}<span class="badge badge-quiet" style="margin-left:auto">${n}</span></div>
    ${cards.map((c) => `<div class="kcard"><div>${c[0]}</div><div class="kcard-meta">${c[1]}</div></div>`).join("")}
    <div class="kcard" style="text-align:center;color:var(--ink2)">＋ 新增</div></div>`).join("")}
</div>
<div style="height:12px"></div>
${actions([["＋", "新建任务", "从当前笔记"], ["⇄", "移动列", "批量"], ["⌗", "打标签", "语义色"], ["⇩", "导出", "清单"]])}
${foot("23 张卡 · 今日完成 3", "按截止时间排序 ⌄")}`,

  modal: (v) => `
<div class="modal">
  <div class="modal-h"><span class="modal-t">${v.modalTitle || "创建高亮块"}</span><span class="badge badge-quiet" style="margin-left:auto">Esc 关闭</span></div>
  <div class="modal-b">
    <div class="field"><span class="field-l">选中内容</span><div class="field-i" style="height:64px;align-items:flex-start;padding-top:8px;line-height:1.6;color:var(--ink)">「联邦制不是一种制度，而是一套让差异共存的程序。」</div></div>
    <div class="grid2">
      <div class="field"><span class="field-l">标题</span><div class="field-i">联邦制的三种读法</div></div>
      <div class="field"><span class="field-l">来源</span><div class="field-i">261016参考笔记</div></div>
    </div>
    <div class="field"><span class="field-l">标签</span><div style="display:flex;gap:6px"><span class="badge">#政治</span><span class="badge badge-lake">#制度</span><span class="badge badge-quiet">＋ 添加</span></div></div>
    <div class="field"><span class="field-l">归类到</span><div class="field-i">未归类 ▾</div></div>
  </div>
  <div class="modal-f"><button class="btn">取消</button><button class="btn btn-primary">创建高亮块</button></div>
</div>`,

  course: (v) => `${card(cardhead("说明") + `<p style="margin:0;color:var(--ink2);font-size:var(--fs-sm)">${v.note || ""}</p>`)}`,
};

/* ───────── 54 个视图定义 ───────── */
const DEFS = [
  // ── 01 更好的仓库（夏）
  ["vault-changelog-home", "首页", "changelog", "home", "P02-09 大河田野 + P02-L1 写作台", "深色标题带 · 三模块数据带 · 分组叙事 · 页脚", "先把该看的三件事看完"],
  ["vault-changelog-card-workspace", "卡片工作台", "changelog", "grouped", "P02-L1 写作台", "M3 分组卡 + M4 行三段式", "每天从这里开工"],
  ["vault-changelog-dashboard", "指挥中心", "changelog", "dashboard", "P02-09 大河田野", "数据带 + 趋势 + 构成", "三个模块的汇总视角"],
  ["vault-changelog-task-center", "全局中枢", "changelog", "kanban", "01 任务中心-分组任务流", "看板列 + 卡 + 徽章", "跨模块的任务都在这"],
  ["vault-changelog-calendar", "变动日历", "changelog", "calendar", "01 读书日历-月历网格", "月历网格 + 双信号 + 汇总", "按月看改动密度"],
  ["vault-changelog-explorer", "变动浏览器", "changelog", "table", "P01-R3 增量导出暂存区", "统计带 + 表格 + 行展开", "逐条翻改动"],
  ["vault-changelog-panel", "变动面板", "changelog", "sidebar", "P01-R3 暂存区右栏", "窄栏卡 + 行 + 动作带", "侧栏里的轻量视图"],
  ["vault-changelog-bookshelf", "仓库书架", "changelog", "timeline", "04 仓库书架-已读事件流", "M9 时间轴 + M6 徽章", "按时间读库里发生了什么"],
  ["vault-changelog-staging", "增量导出 · 暂存区", "changelog", "table", "P01-R3 增量导出暂存区", "数据带 6 格 + 胶囊 + 表格 + 动作带", "挑要导出的改动"],
  ["vault-changelog-reading-calendar", "读书日历", "changelog", "calendar", "07 读书日历-绿植物系", "月历 + 环形汇总 + 按日分组", "读了多少，一眼看到"],
  ["vault-changelog-reading-profile", "阅读画像", "changelog", "dashboard", "09 作者汇总 + 12 体检中心", "数据带 + 分布 + 排行", "阅读习惯的画像"],
  ["vault-changelog-ai-search", "高级搜索", "changelog", "table", "P02-L2 灯塔检索", "搜索槽 + 结果行 + 空态", "多条件找笔记"],
  ["vault-changelog-incomplete-notes", "未完成笔记", "changelog", "table", "P01-R3 暂存区", "数据带 + 行三段式", "写了一半的都在这里"],
  ["vault-changelog-capture-inbox", "收件箱 · 待分流", "changelog", "table", "P01-R3 暂存区", "行 + 批量动作带", "先把碎片收进来再分类"],
  ["vault-changelog-sync-refs", "同步块管理", "changelog", "table", "P01-R3 暂存区", "表格 + 状态徽章", "同一段文字在多处同步"],
  ["vault-changelog-doc-dup", "重复片段", "changelog", "table", "03 重复标题任务", "数据带 + 分组行 + 差异", "找出重复的段落"],
  ["vault-changelog-knowledge-map", "知识地图", "changelog", "graph", "P02-09 大河田野", "图谱 + 中心节点 + 孤立节点", "笔记之间的连线"],
  ["vault-changelog-property-tree", "属性浏览器", "changelog", "grouped", "P02-11 笔记管家", "键值分组卡 + 裸行", "按属性翻笔记"],
  ["vault-changelog-tag-tree", "标签树浏览器", "changelog", "grouped", "P02-11 笔记管家", "分组卡 + 计数胶囊", "标签的层级与用量"],
  ["vault-changelog-outline-by-date", "时间跨文档大纲", "changelog", "timeline", "01 时间跨文档大纲", "日期树 + 条目行 + 字数", "按时间串起所有大纲"],
  ["vault-changelog-underlines", "文档标记", "changelog", "table", "P02-11 笔记管家", "分组卡 + 行", "划线与批注"],
  ["vault-changelog-channel", "频道", "changelog", "timeline", "04 仓库书架-已读事件流", "时间流 + 卡片", "按主题订阅的流"],

  // ── 02 高亮块花园（秋）
  ["highlight-blocks-view", "今日工作台", "knowledge", "kanban", "01 任务中心", "看板 + 行", "今天摘了什么、归到哪"],
  ["highlight-blocks-sidebar-view", "高亮侧栏", "knowledge", "sidebar", "P01-R3 暂存区右栏", "窄栏卡头 + 行 + 动作带", "本篇的高亮块"],
  ["flomo-view", "闪念", "knowledge", "timeline", "04 闪念灵感-暖赭系", "时间流 + 标签行", "随手记下的念头"],
  ["memoria-view", "闪念灵感", "knowledge", "timeline", "04 闪念灵感-暖赭系", "瀑布卡 + 输入槽", "灵感的池子"],
  ["memory-eco-view", "记忆森林", "knowledge", "timeline", "04 闪念灵感", "时间流 + 记忆度", "记忆的存活与衰减"],
  ["growth-trajectory-view", "时光档案", "knowledge", "timeline", "04 仓库书架-已读事件流", "时间轴 + 里程碑", "成长轨迹"],
  ["field-manor-view", "大河田野", "knowledge", "dashboard", "P02-09 大河田野", "流程位置带 + 节点图 + 三率", "块处在哪一步"],
  ["health-center-view", "小镇居民", "knowledge", "dashboard", "12 体检中心", "数据带 + 分组体检", "每个居民（笔记）的健康"],
  ["mine-view", "矿脉", "knowledge", "dashboard", "09 作者汇总", "数据带 + 排行", "挖出来的东西"],
  ["browse-view", "浏览", "knowledge", "grouped", "P02-11 笔记管家", "分组卡 + 行", "随便逛逛"],
  ["friend-view", "联系人", "knowledge", "grouped", "P02-11 笔记管家", "分组卡 + 行", "人与其笔记"],
  ["recycle-bin-view", "回收站", "knowledge", "table", "P01-R3 暂存区", "表格 + 徽章 + 动作带", "删掉的还能捞回来"],
  ["reference-manager-view", "引用视图", "knowledge", "table", "P01-R3 暂存区", "表格 + 状态", "被引用的条目"],
  ["star-map-view", "星图", "knowledge", "graph", "P02-09 大河田野", "图谱 + 中心节点", "把笔记当地图看"],
  ["stats-view", "统计视图", "knowledge", "dashboard", "09 作者汇总", "数据带 + 分布", "数字说话"],
  ["writing-desk-view", "写作台", "knowledge", "sidebar", "P02-L1 写作台", "2×2 数据卡 + 分段胶囊 + 分组卡", "今天写什么"],
  ["lighthouse-sidebar-view", "灯塔检索", "knowledge", "sidebar", "P02-L2 灯塔检索-左栏", "搜索槽 + 结果行 + 空态", "在侧栏里检索"],
  ["health-center-view-2", "体检中心", "knowledge", "dashboard", "12 体检中心", "结论头卡 + 分组检查", "库整体体检"],

  // ── 03 超级大纲（冬）
  ["outline-board-view", "大纲看板", "outline", "kanban", "01 任务中心", "看板 + 卡", "大纲的推进状态"],
  ["outline-health-center-view", "体检中心", "outline", "dashboard", "12 体检中心", "结论 + 分组检查项", "结构健康度"],
  ["duplicate-task-board", "重复标题任务", "outline", "kanban", "03 重复标题任务", "数据带 4 格 + 行卡 + 双按钮", "重复标题要一个个处理"],
  ["heading-dup-browser", "重复大纲", "outline", "table", "03 重复标题任务", "表格 + 差异", "重复的大纲行"],
  ["heading-bookmarks-view", "大纲收藏", "outline", "grouped", "04 大纲收藏-夏蓝白系", "目录卡 + 跳转 + 空态", "收藏的结构位置"],
  ["outline-health-center-view-b", "标题链接健康度", "outline", "table", "12 体检中心", "表格 + 状态徽章", "标题锚点是否还能跳"],
  ["link-checkup-view", "链接体检", "outline", "dashboard", "12 体检中心", "数据带 + 分组", "链接的可达性"],
  ["link-health-view", "链接健康", "outline", "table", "12 体检中心", "表格 + 徽章", "逐条查链接"],
  ["meaningless-link-view", "无意义链接体检", "outline", "table", "12 体检中心", "表格 + 行", "链了但没意义"],
  ["author-summary-view", "作者汇总", "outline", "grouped", "09 作者汇总", "作者卡 + 三数", "按作者收拢"],
  ["book-entry-view", "短书籍", "outline", "table", "09 作者汇总", "表格 + 行", "短篇的入口"],
  ["folder-outline-view", "书籍大纲", "outline", "grouped", "01 时间跨文档大纲", "树 + 条目行", "一本书的结构"],
  ["heading-word-count", "大纲字数", "outline", "dashboard", "09 作者汇总", "数据带 + 排行", "字数分布"],

  // ── 模态（日报中性灰）
  ["modal-create-highlight", "模态 · 创建高亮块", "daily", "modal", "P01-R3 弹窗 + 日报气质", "双线报头 + 表单 + 底部按钮", "从选中段落建块"],
  ["modal-batch-ops", "模态 · 批量操作", "daily", "modal", "P01-R3 弹窗", "表单 + 分段 + 底部按钮", "一次改一批"],
  ["modal-selfcheck", "模态 · 自检报告", "daily", "modal", "12 体检中心", "结论 + 清单 + 复制按钮", "把诊断结果带走"],
];

/* ───────── 逐页生成 ───────── */
const page = (v, bodyHtml) => `<!doctype html>
<html lang="zh-CN" data-module="${v.module}">
<head>
<meta charset="utf-8">
<title>${v.label} · 图集</title>
<link rel="stylesheet" href="../atlas.css">
</head>
<body>
${head(v.icon || "◈", v.label, `${v.note} · 参考稿：${v.ref} · 模式：${v.pat}`, "")}
${bodyHtml}
</body>
</html>`;

const ICONS = {
  changelog: "◈",
  knowledge: "❦",
  outline: "≡",
  daily: "▤",
};

const meta = [];
for (const [id, label, module, kind, ref, pat, note] of DEFS) {
  const v = { id, label, module, kind, ref, pat, note, icon: ICONS[module] };
  const body = K[kind](v);
  writeFileSync(join(VIEWS, `${id}.html`), page(v, body), "utf8");
  meta.push(v);
}

writeFileSync(join(OUT, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
console.log(`已生成 ${meta.length} 个视图页 → ${VIEWS}`);