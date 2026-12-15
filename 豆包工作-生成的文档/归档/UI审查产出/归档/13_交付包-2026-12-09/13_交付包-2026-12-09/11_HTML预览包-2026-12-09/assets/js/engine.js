/* 预览包引擎：工具条 + 设备框 + 视图注册 + 标注层
   不参与被审查的 UI；只负责「把真实 CSS 装进一个可切换视口/主题/数据集的框里」，
   并让你能在框上拖框/圈选标记问题区域，回传时自动带上类名与尺寸。 */
(function (g) {
  const PV = (g.PV = {});
  PV.views = {};      // plugin -> [{id,name,group,render}]
  PV.parts = {};      // plugin -> 部件函数集

  PV.VP = {
    desktop1280: { w: 1280, h: 860, label: "电脑 1280" },
    tablet768: { w: 768, h: 900, label: "平板 768" },
    phone375: { w: 375, h: 760, label: "手机 375", phone: true },
    sidebar342: { w: 342, h: 760, label: "侧栏 342" },
    sidebar280: { w: 280, h: 760, label: "侧栏 280" }
  };

  /* ── DOM 小工具 ── */
  PV.h = function (tag, cls, content) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (content != null) {
      if (Array.isArray(content)) content.forEach(function (c) { if (c) el.appendChild(c); });
      else if (content instanceof Node) el.appendChild(content);
      else el.textContent = String(content);
    }
    return el;
  };
  PV.div = function (cls, content) { return PV.h("div", cls, content); };
  PV.span = function (cls, text) { return PV.h("span", cls, text); };
  PV.btn = function (cls, text, attrs) {
    const b = PV.h("button", cls, text);
    if (attrs) Object.keys(attrs).forEach(function (k) { b.setAttribute(k, attrs[k]); });
    return b;
  };
  PV.icon = function (name, cls) {
    const s = PV.h("span", cls || "");
    s.innerHTML = g.PVIcon.icon(name);
    return s.firstChild;
  };
  PV.iconHtml = function (name, cls) { return g.PVIcon.icon(name, cls); };
  PV.num = function (n) { return Number(n || 0).toLocaleString("en-US"); };

  /* ── 注册 ──
     rootCls：真实视图挂在 contentEl 上的根类（如 .hd-bkeview / .so-root）。
     缺了它，插件里写成 `.hd-bkeview .hd-bke-meta {…}` 的规则整片失效——预览会「看着不对」但其实是我的 DOM 错。 */
  PV.register = function (plugin, id, def) {
    (PV.views[plugin] = PV.views[plugin] || []).push({
      id: id, name: def.name, group: def.group || "", render: def.render,
      rootCls: def.rootCls || "", hostCls: def.hostCls || "", note: def.note || ""
    });
  };

  /* ── 状态 ── */
  const LS = "pv-state-v1";
  PV.state = { p: "03", v: "", vp: "sidebar342", theme: "light", set: "full", touch: false, anno: false, shape: "rect" };
  function loadState() {
    try { const s = JSON.parse(localStorage.getItem(LS) || "{}"); Object.keys(s).forEach(function (k) { PV.state[k] = s[k]; }); } catch (e) { }
  }
  function saveState() {
    try { localStorage.setItem(LS, JSON.stringify(PV.state)); } catch (e) { }
  }
  function fromQuery() {
    const q = new URLSearchParams(location.search);
    ["p", "v", "vp", "theme", "set", "shape"].forEach(function (k) { if (q.get(k)) PV.state[k] = q.get(k); });
    if (q.get("touch") != null) PV.state.touch = q.get("touch") === "1";
    if (q.get("anno") != null) PV.state.anno = q.get("anno") === "1";
    PV.bare = q.get("bare") === "1";
    PV.diagAll = q.get("diag") === "all";  /* all = 本插件全部视图依次量一遍，一次读完 */
    PV.diagOnly = q.get("only") ? q.get("only").split(",") : null;  /* 只量指定视图（面板太长时分段读） */
    PV.diag = q.get("diag") === "1" || q.get("diag") === "2" || PV.diagAll;
    PV.diagText = q.get("diag") === "2";   /* 2 = 只留数字面板（截图读数用） */
  }

  /* ── 启动 ── */
  PV.init = function (cfg) {
    PV.cfg = cfg;                       // {plugin, version, title, file}
    loadState();
    PV.state.p = cfg.plugin;
    fromQuery();
    if (cfg.version) PV.state.version = cfg.version;
    const list = PV.views[cfg.plugin] || [];
    if (!PV.state.v || !list.some(function (x) { return x.id === PV.state.v; })) PV.state.v = list.length ? list[0].id : "";
    buildBar();
    buildStage();
    applyState();
    window.addEventListener("keydown", function (e) {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === "a" || e.key === "A") { PV.state.anno = !PV.state.anno; saveState(); applyState(); }
      if (e.key === "t" || e.key === "T") { PV.state.theme = PV.state.theme === "dark" ? "light" : "dark"; saveState(); applyState(); }
      if (e.key === "1") { PV.state.vp = "sidebar342"; saveState(); applyState(); }
      if (e.key === "2") { PV.state.vp = "phone375"; saveState(); applyState(); }
      if (e.key === "3") { PV.state.vp = "tablet768"; saveState(); applyState(); }
      if (e.key === "4") { PV.state.vp = "desktop1280"; saveState(); applyState(); }
    });
  };

  /* ── 工具条 ── */
  function buildBar() {
    const bar = PV.h("div"); bar.id = "pv-bar";
    const list = PV.views[PV.cfg.plugin] || [];

    const gPlugin = PV.h("div", "pv-g");
    gPlugin.appendChild(PV.h("label", "", "插件"));
    const selP = PV.h("select");
    [["03", "03 超级大纲"], ["02", "02 高亮块"], ["01", "01 更好的仓库"]].forEach(function (o) {
      const op = PV.h("option", "", o[1]); op.value = o[0];
      if (o[0] === PV.cfg.plugin) op.selected = true;
      selP.appendChild(op);
    });
    selP.addEventListener("change", function () { go({ p: selP.value, v: "" }); });
    gPlugin.appendChild(selP);

    const gView = PV.h("div", "pv-g");
    gView.appendChild(PV.h("label", "", "视图"));
    const selV = PV.h("select"); selV.id = "pv-sel-view";
    const groups = {};
    list.forEach(function (v) { (groups[v.group || "视图"] = groups[v.group || "视图"] || []).push(v); });
    Object.keys(groups).forEach(function (gk) {
      const og = PV.h("optgroup"); og.label = gk;
      groups[gk].forEach(function (v) {
        const op = PV.h("option", "", v.name); op.value = v.id; og.appendChild(op);
      });
      selV.appendChild(og);
    });
    selV.addEventListener("change", function () { PV.state.v = selV.value; saveState(); render(); });
    gView.appendChild(selV);

    const gVp = PV.h("div", "pv-g");
    gVp.appendChild(PV.h("label", "", "视口"));
    const selVp = PV.h("select"); selVp.id = "pv-sel-vp";
    Object.keys(PV.VP).forEach(function (k) {
      const op = PV.h("option", "", PV.VP[k].label + " · " + PV.VP[k].w + "px"); op.value = k; selVp.appendChild(op);
    });
    selVp.addEventListener("change", function () { PV.state.vp = selVp.value; saveState(); applyState(); });
    gVp.appendChild(selVp);

    const gTh = PV.h("div", "pv-g");
    const bTh = PV.btn("", "亮 / 暗", { title: "快捷键 T" }); bTh.id = "pv-btn-theme";
    bTh.addEventListener("click", function () { PV.state.theme = PV.state.theme === "dark" ? "light" : "dark"; saveState(); applyState(); });
    gTh.appendChild(bTh);
    const bTc = PV.btn("", "触屏", { title: "给 body 加 is-mobile（插件的触屏档会生效）" }); bTc.id = "pv-btn-touch";
    bTc.addEventListener("click", function () { PV.state.touch = !PV.state.touch; saveState(); applyState(); });
    gTh.appendChild(bTc);

    const gSet = PV.h("div", "pv-g");
    gSet.appendChild(PV.h("label", "", "数据"));
    const selS = PV.h("select"); selS.id = "pv-sel-set";
    [["full", "全量（含边界）"], ["edge", "仅边界样本"], ["empty", "空（测空态）"]].forEach(function (o) {
      const op = PV.h("option", "", o[1]); op.value = o[0]; selS.appendChild(op);
    });
    selS.addEventListener("change", function () { PV.state.set = selS.value; saveState(); render(); });
    gSet.appendChild(selS);

    const gAn = PV.h("div", "pv-g");
    const bAn = PV.btn("", "标注", { title: "快捷键 A：拖框 / 圈选标记问题区域" }); bAn.id = "pv-btn-anno";
    bAn.addEventListener("click", function () { PV.state.anno = !PV.state.anno; saveState(); applyState(); });
    gAn.appendChild(bAn);
    const bSh = PV.btn("", "框", { title: "矩形" }); bSh.id = "pv-btn-rect";
    bSh.addEventListener("click", function () { PV.state.shape = "rect"; saveState(); applyState(); });
    gAn.appendChild(bSh);
    const bCi = PV.btn("", "圈", { title: "椭圆" }); bCi.id = "pv-btn-circle";
    bCi.addEventListener("click", function () { PV.state.shape = "circle"; saveState(); applyState(); });
    gAn.appendChild(bCi);

    const gVer = PV.h("div", "pv-g");
    const other = PV.cfg.version === "ref" ? "当前版" : "参考版";
    const aVer = PV.h("a", "", "→ 切到" + other);
    aVer.href = "javascript:void 0";
    aVer.addEventListener("click", function () { go({ version: PV.cfg.version === "ref" ? "current" : "ref" }); });
    gVer.appendChild(aVer);
    const aCmp = PV.h("a", "", "并排对比");
    aCmp.href = "../对比.html?" + qs();
    gVer.appendChild(PV.h("span", "", "·"));
    gVer.appendChild(aCmp);

    [gPlugin, gView, gVp, gTh, gSet, gAn, gVer].forEach(function (x, i) {
      if (i) bar.appendChild(PV.h("span", "pv-sep"));
      bar.appendChild(x);
    });
    document.body.appendChild(bar);
    if (PV.bare) bar.style.display = "none";
  }

  function qs() {
    const s = PV.state;
    return "p=" + s.p + "&v=" + encodeURIComponent(s.v || "") + "&vp=" + s.vp + "&theme=" + s.theme +
      "&set=" + s.set + (s.touch ? "&touch=1" : "") + (s.anno ? "&anno=1" : "");
  }
  function go(patch) {
    const s = PV.state;
    const p = patch.p || s.p;
    const file = p === "03" ? "03-超级大纲.html" : p === "02" ? "02-高亮块.html" : "01-更好的仓库.html";
    const dir = (patch.version || PV.cfg.version) === "ref" ? "../参考版/" : "../当前版/";
    const v = patch.v != null ? patch.v : (patch.p ? "" : s.v);
    location.href = dir + file + "?p=" + p + "&v=" + encodeURIComponent(v || "") + "&vp=" + s.vp +
      "&theme=" + s.theme + "&set=" + s.set + (s.touch ? "&touch=1" : "");
  }

  /* ── 舞台 ── */
  function buildStage() {
    const stage = PV.h("div"); stage.id = "pv-stage";
    const left = PV.h("div");
    PV.cap = PV.h("div"); PV.cap.id = "pv-cap";
    left.appendChild(PV.cap);
    PV.device = PV.h("div"); PV.device.id = "pv-device";
    PV.leaf = PV.h("div", "workspace-leaf-content");
    PV.mount = PV.h("div", "view-content");
    PV.leaf.appendChild(PV.mount);
    PV.device.appendChild(PV.leaf);
    PV.annoLayer = PV.h("div"); PV.annoLayer.id = "pv-anno";
    PV.device.appendChild(PV.annoLayer);
    left.appendChild(PV.device);
    stage.appendChild(left);

    PV.side = PV.h("div"); PV.side.id = "pv-side";
    stage.appendChild(PV.side);
    document.body.appendChild(stage);

    PV.toast = PV.h("div"); PV.toast.id = "pv-toast";
    document.body.appendChild(PV.toast);

    bindAnno();
  }

  function applyState() {
    const s = PV.state;
    document.body.classList.toggle("theme-dark", s.theme === "dark");
    document.body.classList.toggle("theme-light", s.theme !== "dark");
    document.body.classList.toggle("is-mobile", !!s.touch);
    const vp = PV.VP[s.vp] || PV.VP.sidebar342;
    PV.device.style.width = vp.w + "px";
    PV.device.style.height = vp.h + "px";
    PV.device.classList.toggle("is-phone", !!vp.phone);
    const v = (PV.views[PV.cfg.plugin] || []).find(function (x) { return x.id === s.v; });
    PV.cap.textContent = PV.cfg.title + " · " + (v ? v.name : "—") + " · " + vp.label + " · " +
      (s.theme === "dark" ? "暗" : "亮") + (s.touch ? " · 触屏" : "") + " · " +
      (PV.cfg.version === "ref" ? "参考版" : "当前版") + " · 数据 " + s.set;
    const selV = document.getElementById("pv-sel-view"); if (selV) selV.value = s.v;
    const selVp = document.getElementById("pv-sel-vp"); if (selVp) selVp.value = s.vp;
    const selS = document.getElementById("pv-sel-set"); if (selS) selS.value = s.set;
    const bTh = document.getElementById("pv-btn-theme"); if (bTh) bTh.textContent = s.theme === "dark" ? "暗" : "亮";
    const bTc = document.getElementById("pv-btn-touch"); if (bTc) bTc.classList.toggle("is-on", !!s.touch);
    const bAn = document.getElementById("pv-btn-anno"); if (bAn) bAn.classList.toggle("is-on", !!s.anno);
    const bR = document.getElementById("pv-btn-rect"); if (bR) bR.classList.toggle("is-on", s.shape === "rect");
    const bC = document.getElementById("pv-btn-circle"); if (bC) bC.classList.toggle("is-on", s.shape === "circle");
    PV.annoLayer.classList.toggle("is-on", !!s.anno);
    PV.side.style.display = s.anno ? "" : "none";
    render();
    renderAnno();
  }

  /* ── 渲染视图 ── */
  function render() {
    const s = PV.state;
    const v = (PV.views[PV.cfg.plugin] || []).find(function (x) { return x.id === s.v; });
    PV.mount.innerHTML = "";
    PV.mount.scrollTop = 0;
    /* 还原真实宿主：contentEl 上的视图根类 + main.ts 写的 data-hd-view-type */
    PV.mount.className = "view-content" + (v && v.rootCls ? " " + v.rootCls : "") + (v && v.hostCls ? " " + v.hostCls : "");
    if (v) PV.mount.setAttribute("data-hd-view-type", v.id);
    if (!v) { PV.mount.appendChild(PV.div("", "（该插件尚未注册视图）")); return; }
    const data = g.PVData.get(s.set);
    try {
      v.render(PV.mount, { data: data, state: s, parts: PV.parts[PV.cfg.plugin] || {}, icon: PV.iconHtml, h: PV.h, div: PV.div, span: PV.span, btn: PV.btn, num: PV.num });
    } catch (e) {
      const box = PV.div("", "");
      box.style.padding = "16px";
      box.appendChild(PV.h("div", "", "渲染出错：" + e.message));
      box.appendChild(PV.h("pre", "", String(e.stack || "")));
      PV.mount.appendChild(box);
      console.error(e);
    }
    if (PV.diag && !PV._diagBatch) { if (PV.diagAll) runDiagAll(); else runDiag(); }
  }
  PV.render = render;

  /* ── 实测诊断（?diag=1）──
     用途：先量后改。不靠肉眼猜「哪里不对」，直接把数字打出来：
       · 横向溢出（scrollWidth - clientWidth）
       · 越界元素（左右边缘超出容器）Top 8
       · 行高普查（按类名分组：数量 / 最小 / 中位 / 最大）
       · 疑似逐字竖排（宽度 < 44px 却含文本）
       · 被 ellipsis 截断的元素数
     面板固定在右侧，不遮挡设备框。 */
  function measureLines() {
    const m = PV.mount;
    const mr = m.getBoundingClientRect();
    const lines = [];
    const px = function (n) { return Math.round(n * 10) / 10; };

    lines.push("视图 " + (PV.state.v || "—") + " · " + (PV.cfg.version === "ref" ? "参考版" : "当前版") + " · " + PV.state.vp);
    lines.push("容器 " + m.clientWidth + "×" + m.clientHeight + " · 内容高 " + m.scrollHeight);
    /* 保真度自检：根类 / 视图类型必须和真实源码一致，否则带作用域的 CSS 整片失效 */
    lines.push("根类 " + (m.className || "（无）") + " · type=" + (m.getAttribute("data-hd-view-type") || "—"));
    lines.push("横向溢出 " + (m.scrollWidth - m.clientWidth) + "px" + (m.scrollWidth > m.clientWidth ? "  ⚠" : "  ✓"));

    /* 越界元素 */
    const over = [];
    m.querySelectorAll("*").forEach(function (el) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const dR = r.right - mr.right, dL = mr.left - r.left;
      const d = Math.max(dR, dL);
      if (d > 1) over.push({ el: el, d: d, w: r.width, side: dR > dL ? "右" : "左" });
    });
    over.sort(function (a, b) { return b.d - a.d; });
    lines.push("越界元素 " + over.length + " 个" + (over.length ? "  ⚠" : "  ✓"));
    over.slice(0, 8).forEach(function (o) {
      lines.push("  " + o.side + "+" + px(o.d) + "px  w=" + px(o.w) + "  " + sel(o.el));
    });

    /* 行高普查 */
    const census = {};
    m.querySelectorAll("*").forEach(function (el) {
      const cls = (el.className && typeof el.className === "string") ? el.className.trim().split(/\s+/)[0] : "";
      if (!cls) return;
      if (!/(row|item|line|work|entry|cell|node|heading|li$|tab|btn|chip|pill|badge)/i.test(cls)) return;
      const r = el.getBoundingClientRect();
      if (r.height === 0) return;
      (census[cls] = census[cls] || []).push(r.height);
    });
    const keys = Object.keys(census).sort(function (a, b) { return census[b].length - census[a].length; }).slice(0, 14);
    lines.push("行高普查（类名 × 数量 · min/中位/max）");
    keys.forEach(function (k) {
      const a = census[k].slice().sort(function (x, y) { return x - y; });
      const med = a[Math.floor(a.length / 2)];
      lines.push("  " + k + " ×" + a.length + " · " + px(a[0]) + "/" + px(med) + "/" + px(a[a.length - 1]));
    });

    /* 疑似逐字竖排 */
    const narrow = [];
    m.querySelectorAll("*").forEach(function (el) {
      if (!el.childNodes.length) return;
      let hasText = false;
      el.childNodes.forEach(function (n) { if (n.nodeType === 3 && n.textContent.trim()) hasText = true; });
      if (!hasText) return;
      /* 短文本（计数、徽标数字）天然窄，不算竖排 */
      if ((el.textContent || "").trim().length <= 4) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.width < 64 && r.height > r.width * 1.4) narrow.push({ el: el, w: r.width, h: r.height });
    });
    lines.push("疑似竖排 " + narrow.length + " 个" + (narrow.length ? "  ⚠" : "  ✓"));
    narrow.slice(0, 6).forEach(function (n) {
      lines.push("  " + px(n.w) + "×" + px(n.h) + "  " + sel(n.el));
    });

    /* ellipsis 截断 */
    let clipped = 0;
    m.querySelectorAll("*").forEach(function (el) {
      const cs = getComputedStyle(el);
      if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) clipped++;
    });
    lines.push("ellipsis 截断 " + clipped + " 处");

    /* 兄弟重叠：同父元素、都有文字、矩形互相压住 —— 肉眼最容易漏、截图里最难看的一类。
       用 getClientRects() 逐行比对：多行 inline 元素的 getBoundingClientRect() 是所有行的并集，
       拿并集比对会把「徽标在第 1 行、文字折到第 2 行」误报成重叠。 */
    const overlaps = [];
    m.querySelectorAll("*").forEach(function (parent) {
      const kids = Array.prototype.filter.call(parent.children, function (k) {
        if (!k.childNodes.length) return false;
        let hasText = false;
        k.childNodes.forEach(function (n) { if (n.nodeType === 3 && n.textContent.trim()) hasText = true; });
        if (!hasText) return false;
        const cs = getComputedStyle(k);
        return cs.position !== "absolute" && cs.position !== "fixed" && cs.display !== "none";
      });
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const ra = kids[i].getClientRects(), rb = kids[j].getClientRects();
          let hit = null;
          for (let x = 0; x < ra.length && !hit; x++) {
            for (let y = 0; y < rb.length && !hit; y++) {
              const ox = Math.min(ra[x].right, rb[y].right) - Math.max(ra[x].left, rb[y].left);
              const oy = Math.min(ra[x].bottom, rb[y].bottom) - Math.max(ra[x].top, rb[y].top);
              if (ox > 2 && oy > 2) hit = { ox: ox, oy: oy };
            }
          }
          if (hit) overlaps.push({ a: kids[i], b: kids[j], ox: hit.ox, oy: hit.oy });
        }
      }
    });
    lines.push("兄弟重叠 " + overlaps.length + " 对" + (overlaps.length ? "  ⚠" : "  ✓"));
    overlaps.slice(0, 6).forEach(function (o) {
      lines.push("  " + px(o.ox) + "×" + px(o.oy) + "  " + sel(o.a) + "  ⨯  " + sel(o.b));
    });

    /* 内容溢出自身盒子：clamp / max-height / 定高把内容裁掉，
       溢出部分会直接画到下一条条目上（兄弟重叠检测抓不到，因为盒子本身不重叠）。
       只看「有文字、且自身不可滚动」的盒子：overflow-y:auto/scroll 是设计如此，不算问题。
       分两类：① 自身带 -webkit-line-clamp 的裁切 = 设计内；② 其余（尤其 overflow:visible）= 画到外面，是缺陷。 */
    const spills = [], clamps = [];
    m.querySelectorAll("*").forEach(function (el) {
      if (!el.clientHeight) return;
      if (!el.textContent || !el.textContent.trim()) return;
      const cs = getComputedStyle(el);
      if (cs.display === "inline") return;
      if (cs.overflowY === "auto" || cs.overflowY === "scroll") return;
      const dy = el.scrollHeight - el.clientHeight;
      if (dy <= 2) return;
      const lc = cs.webkitLineClamp || cs.getPropertyValue("-webkit-line-clamp") || "none";
      const hidden = cs.overflowY !== "visible";
      if (hidden && lc && lc !== "none") clamps.push({ el: el, dy: dy, lc: lc });
      else spills.push({ el: el, dy: dy, hidden: hidden });
    });
    lines.push("内容溢出 " + spills.length + " 个" + (spills.length ? "  ⚠" : "  ✓"));
    spills.sort(function (a, b) { return b.dy - a.dy; }).slice(0, 6).forEach(function (o) {
      lines.push("  溢出 " + px(o.dy) + (o.hidden ? "（被裁）" : "（画到外面）") + "  " + sel(o.el));
    });
    lines.push("clamp 裁切 " + clamps.length + " 个（设计内）");

    /* 内联 style：Obsidian 官方建议「用 class 而非内联 style」（低特异性、主题可覆盖）。
       这里只把清单列出来，逐个判是「真实代码就这么写的」还是「预览为了还原行为写的」。 */
    const inl = [];
    m.querySelectorAll("[style]").forEach(function (el) { inl.push(el); });
    lines.push("内联 style " + inl.length + " 处" + (inl.length ? "（逐个判：官方建议用 class）" : "  ✓"));
    inl.slice(0, 5).forEach(function (el) {
      lines.push("  " + sel(el) + "  {" + (el.getAttribute("style") || "").slice(0, 48) + "}");
    });

    /* 缺图标告警：icons.js 收集所有找不到的图标名（图错比没图更糟） */
    const miss = (g.PVIcon && g.PVIcon.missingUnique) ? g.PVIcon.missingUnique() : [];
    lines.push("缺图标 " + miss.length + " 个" + (miss.length ? "  ⚠ " + miss.join(" ") : "  ✓"));

    return lines;

    function sel(el) {
      const parts = [];
      let n = el, depth = 0;
      while (n && n !== m && depth < 4) {
        const c = (n.className && typeof n.className === "string") ? n.className.trim().split(/\s+/)[0] : "";
        parts.unshift(n.tagName.toLowerCase() + (c ? "." + c : ""));
        n = n.parentElement; depth++;
      }
      return parts.join(" > ");
    }
  }

  function showDiag(lines) {
    let panel = document.getElementById("pv-diag");
    if (!panel) {
      panel = document.createElement("pre");
      panel.id = "pv-diag";
      panel.style.cssText = "position:fixed;right:8px;top:8px;z-index:99999;width:330px;max-height:96vh;" +
        "overflow:hidden;margin:0;padding:10px;background:#101418;color:#9fe8a8;border:1px solid #2c3a44;" +
        "border-radius:8px;font:11px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;pointer-events:none";
      document.body.appendChild(panel);
    }
    panel.textContent = lines.join("\n");
    if (PV.diagText || PV.diagAll) {
      const stage = document.getElementById("pv-stage");
      if (stage) stage.style.display = "none";
      panel.style.position = "static";
      panel.style.width = "100%";
      panel.style.maxHeight = "none";
      panel.style.borderRadius = "0";
      document.body.style.background = "#101418";
    }
  }

  function runDiag() { showDiag(measureLines()); }

  /* ?diag=all：把本插件所有视图依次渲染并量一遍，一次截图读完。
     验证成本从「13 张图」降到「1 张图」，剩下的视图核验才做得完。
     行高普查只留「最大行高明显异常」的类（max > 中位 × 1.6），否则 13 个视图会把面板撑到读不清。 */
  function compact(lines) {
    const out = [];
    let inCensus = false;
    lines.forEach(function (l) {
      if (l.indexOf("行高普查") === 0) { inCensus = true; out.push(l); return; }
      if (inCensus) {
        if (l.indexOf("  ") === 0) {
          const m = l.match(/·\s*([\d.]+)\/([\d.]+)\/([\d.]+)$/);
          if (m && parseFloat(m[3]) > parseFloat(m[2]) * 1.6) out.push(l + "  ⚠");
          return;
        }
        inCensus = false;
      }
      out.push(l);
    });
    return out;
  }

  function runDiagAll() {
    let views = PV.views[PV.cfg.plugin] || [];
    if (PV.diagOnly) views = views.filter(function (v) { return PV.diagOnly.indexOf(v.id) >= 0; });
    const keep = PV.state.v;
    const all = [];
    PV._diagBatch = true;
    views.forEach(function (v) {
      PV.state.v = v.id;
      render();
      all.push("════ " + v.id + " ════");
      compact(measureLines()).forEach(function (l) { all.push(l); });
      all.push("");
    });
    PV.state.v = keep;
    render();               /* 仍在 _diagBatch 里，不会再次触发诊断（否则无限递归） */
    PV._diagBatch = false;
    showDiag(all);
  }

  /* ── 标注层 ── */
  const ANNO_LS = "pv-anno-v1";
  PV.annos = [];
  function loadAnnos() { try { PV.annos = JSON.parse(localStorage.getItem(ANNO_LS) || "[]"); } catch (e) { PV.annos = []; } }
  function saveAnnos() { try { localStorage.setItem(ANNO_LS, JSON.stringify(PV.annos)); } catch (e) { } }
  loadAnnos();

  function bindAnno() {
    let drag = null;
    const layer = PV.annoLayer;
    layer.addEventListener("mousedown", function (e) {
      if (!PV.state.anno) return;
      if (e.target.closest(".an")) return;
      const r = layer.getBoundingClientRect();
      drag = { x0: e.clientX - r.left, y0: e.clientY - r.top, el: PV.div("draft") };
      if (PV.state.shape === "circle") drag.el.style.borderRadius = "50%";
      layer.appendChild(drag.el);
      e.preventDefault();
    });
    window.addEventListener("mousemove", function (e) {
      if (!drag) return;
      const r = layer.getBoundingClientRect();
      const x1 = e.clientX - r.left, y1 = e.clientY - r.top;
      const x = Math.min(drag.x0, x1), y = Math.min(drag.y0, y1);
      const w = Math.abs(x1 - drag.x0), h = Math.abs(y1 - drag.y0);
      drag.el.style.left = x + "px"; drag.el.style.top = y + "px";
      drag.el.style.width = w + "px"; drag.el.style.height = h + "px";
      drag.rect = { x: x, y: y, w: w, h: h };
    });
    window.addEventListener("mouseup", function (e) {
      if (!drag) return;
      const rect = drag.rect;
      drag.el.remove();
      drag = null;
      if (!rect || rect.w < 8 || rect.h < 8) return;
      const r = layer.getBoundingClientRect();
      const cx = r.left + rect.x + rect.w / 2, cy = r.top + rect.y + rect.h / 2;
      const hit = document.elementFromPoint(cx, cy);
      const info = describe(hit);
      PV.annos.push({
        id: Date.now() + "-" + Math.floor(Math.random() * 1000),
        shape: PV.state.shape, x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h),
        plugin: PV.cfg.plugin, version: PV.cfg.version, view: PV.state.v, vp: PV.state.vp,
        theme: PV.state.theme, set: PV.state.set, touch: PV.state.touch,
        sel: info.sel, cls: info.cls, text: info.text, kind: "issue", note: ""
      });
      saveAnnos();
      renderAnno();
      toast("已记一条标注（" + PV.annos.length + "）");
    });
  }

  function describe(el) {
    if (!el) return { sel: "（未命中元素）", cls: "", text: "" };
    const parts = [];
    let cur = el, depth = 0;
    while (cur && cur !== PV.device && depth < 5) {
      let seg = cur.tagName.toLowerCase();
      const cls = (cur.className && typeof cur.className === "string") ? cur.className.trim().split(/\s+/).filter(Boolean) : [];
      if (cls.length) seg += "." + cls.slice(0, 2).join(".");
      parts.unshift(seg);
      cur = cur.parentElement; depth++;
    }
    const txt = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return { sel: parts.join(" > "), cls: (el.className || "").toString().trim(), text: txt };
  }

  function renderAnno() {
    const layer = PV.annoLayer;
    layer.querySelectorAll(".an").forEach(function (n) { n.remove(); });
    const s = PV.state;
    const mine = PV.annos.filter(function (a) {
      return a.plugin === PV.cfg.plugin && a.view === s.v && a.vp === s.vp && a.theme === s.theme &&
        a.version === PV.cfg.version && a.set === s.set;
    });
    mine.forEach(function (a, i) {
      const el = PV.div("an" + (a.shape === "circle" ? " is-circle" : "") + (a.kind === "fix" ? " is-fix" : ""));
      el.style.left = a.x + "px"; el.style.top = a.y + "px";
      el.style.width = a.w + "px"; el.style.height = a.h + "px";
      el.appendChild(PV.span("no", String(i + 1)));
      el.title = (a.note || "（无备注）") + "\n" + a.sel;
      el.addEventListener("click", function (e) {
        e.stopPropagation();
        const t = document.getElementById("an-note-" + a.id);
        if (t) t.focus();
      });
      el.addEventListener("dblclick", function (e) {
        e.stopPropagation();
        PV.annos = PV.annos.filter(function (x) { return x.id !== a.id; });
        saveAnnos(); renderAnno();
      });
      layer.appendChild(el);
    });
    renderSide(mine);
  }

  function renderSide(mine) {
    const side = PV.side;
    side.innerHTML = "";
    side.appendChild(PV.h("h4", "", "标注清单 · " + mine.length + " 条"));
    side.appendChild(PV.h("div", "muted", "拖框/圈选即可标记；点标记聚焦备注，双击标记删除。回传时带上类名与尺寸。"));
    mine.forEach(function (a, i) {
      const item = PV.div("an-item" + (a.kind === "fix" ? " is-fix" : ""));
      const hd = PV.div("hd");
      hd.appendChild(PV.span("no", String(i + 1)));
      const kindBtn = PV.btn("", a.kind === "fix" ? "美化" : "问题", { title: "点一下切换 问题 / 美化" });
      kindBtn.addEventListener("click", function () {
        a.kind = a.kind === "fix" ? "issue" : "fix"; saveAnnos(); renderAnno();
      });
      hd.appendChild(kindBtn);
      const del = PV.btn("", "删除");
      del.addEventListener("click", function () {
        PV.annos = PV.annos.filter(function (x) { return x.id !== a.id; }); saveAnnos(); renderAnno();
      });
      hd.appendChild(del);
      item.appendChild(hd);
      item.appendChild(PV.h("div", "sel", a.sel));
      item.appendChild(PV.h("div", "muted", (a.shape === "circle" ? "圈" : "框") + " " + a.w + "×" + a.h + " @ (" + a.x + "," + a.y + ")" +
        (a.text ? " · 「" + a.text + "」" : "")));
      const ta = PV.h("textarea"); ta.id = "an-note-" + a.id; ta.value = a.note || "";
      ta.placeholder = "写一句：哪里不对 / 想改成什么";
      ta.addEventListener("input", function () { a.note = ta.value; saveAnnos(); });
      item.appendChild(ta);
      side.appendChild(item);
    });
    const row = PV.div("row");
    const bCopy = PV.btn("", "复制清单");
    bCopy.addEventListener("click", function () { copyText(toMarkdown(mine)); });
    const bJson = PV.btn("", "下载 JSON");
    bJson.addEventListener("click", function () { download("标注-" + PV.cfg.plugin + "-" + PV.state.v + ".json", JSON.stringify(mine, null, 2)); });
    const bClear = PV.btn("", "清空本视图");
    bClear.addEventListener("click", function () {
      PV.annos = PV.annos.filter(function (a) { return mine.indexOf(a) === -1; });
      saveAnnos(); renderAnno();
    });
    row.appendChild(bCopy); row.appendChild(bJson); row.appendChild(bClear);
    side.appendChild(row);
    if (PV.annos.length > mine.length) {
      side.appendChild(PV.h("div", "muted", "另有 " + (PV.annos.length - mine.length) + " 条标注属于其它视图/视口/主题/版本，不在此显示。"));
    }
  }

  function toMarkdown(mine) {
    const s = PV.state;
    const v = (PV.views[PV.cfg.plugin] || []).find(function (x) { return x.id === s.v; });
    const head = "### 标注清单 · " + PV.cfg.title + " / " + (v ? v.name : s.v) + " / " +
      (PV.VP[s.vp] || {}).label + " / " + (s.theme === "dark" ? "暗" : "亮") +
      (s.touch ? " / 触屏" : "") + " / " + (PV.cfg.version === "ref" ? "参考版" : "当前版") + " / 数据 " + s.set;
    const lines = [head, ""];
    mine.forEach(function (a, i) {
      lines.push((i + 1) + ". **[" + (a.kind === "fix" ? "美化" : "问题") + "]** " +
        (a.shape === "circle" ? "圈" : "框") + " " + a.w + "×" + a.h + " @ (" + a.x + "," + a.y + ")");
      lines.push("   - 元素：`" + a.sel + "`");
      if (a.text) lines.push("   - 内容：「" + a.text + "」");
      lines.push("   - 备注：" + (a.note || "（未填）"));
    });
    return lines.join("\n");
  }
  PV.toMarkdown = function () { return toMarkdown(PV.annos); };

  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(function () { toast("已复制到剪贴板"); }, function () { fallback(t); });
    } else fallback(t);
  }
  function fallback(t) {
    const ta = PV.h("textarea"); ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); toast("已复制到剪贴板"); } catch (e) { toast("请手动复制"); }
    ta.remove();
  }
  function download(name, text) {
    const a = PV.h("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    toast("已下载 " + name);
  }
  function toast(msg) {
    PV.toast.textContent = msg; PV.toast.classList.add("is-on");
    clearTimeout(PV._tt); PV._tt = setTimeout(function () { PV.toast.classList.remove("is-on"); }, 1600);
  }
  PV.toast = toast;
})(window);
