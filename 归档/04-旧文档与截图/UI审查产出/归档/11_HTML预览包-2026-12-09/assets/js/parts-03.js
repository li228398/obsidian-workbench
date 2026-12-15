/* 03 超级大纲 · 部件层（预览包）
   逐字复刻 src/header-card.ts 与 src/design/kit.ts 的真实 DOM 与类名，
   只把 Obsidian 的 createDiv/createSpan/setIcon 换成等价 DOM 操作。
   目的：预览里看到的每个节点，类名与层级都和插件里一致，真实 styles.css 才能正确命中。 */
(function (g) {
  const PV = g.PV;
  const h = PV.h, div = PV.div, span = PV.span, btn = PV.btn, ic = PV.iconHtml;

  function join(base, extra) { const e = (extra || "").trim(); return e ? base + " " + e : base; }

  /* ── 头部卡按钮（buildHeaderButton）── */
  function hbtn(spec) {
    const b = h("button", "hd-hbtn" + (spec.primary ? " is-primary" : "") + (spec.on ? " is-on" : ""));
    if (spec.disabled) b.disabled = true;
    if (spec.title) { b.title = spec.title; b.setAttribute("aria-label", spec.title); }
    if (spec.icon) { const i = span("hd-hbtn-ico"); i.innerHTML = ic(spec.icon); b.appendChild(i); }
    if (spec.label) b.appendChild(span("hd-hbtn-label", spec.label));
    return b;
  }

  /* ── 头部卡（buildHeaderCard）── */
  function headerCard(parent, spec) {
    const hero = spec.layout === "hero";
    const root = div(join(spec.card ? "hd-hcard hd-card" : "hd-hcard", spec.cls));
    if (hero) root.setAttribute("data-layout", "hero");
    const head = div("hd-hcard-head");
    root.appendChild(head);

    const lead = div("hd-hcard-lead");
    (spec.lead || []).forEach(function (e) { lead.appendChild(e); });
    head.appendChild(lead);

    let sumEl = null;
    function makeSum(host) {
      if (!spec.summary) return null;
      const el = span("hd-hcard-sum", spec.summary.text);
      if (spec.summary.title) el.title = spec.summary.title;
      host.appendChild(el);
      return el;
    }

    if (hero) {
      const mark = div("hd-hcard-icon");
      if (spec.icon) mark.innerHTML = ic(spec.icon); else mark.classList.add("is-empty");
      head.appendChild(mark);
      const idBox = div("hd-hcard-id");
      idBox.appendChild(span("hd-hcard-title", spec.title));
      if (spec.titleExtra) idBox.appendChild(spec.titleExtra);
      sumEl = makeSum(idBox);
      if (sumEl) sumEl.classList.add("hd-hcard-sub");
      head.appendChild(idBox);
    } else {
      if (spec.icon) { const i = span("hd-hcard-icon"); i.innerHTML = ic(spec.icon); head.appendChild(i); }
      const idline = span("hd-hcard-idline");
      idline.appendChild(span("hd-hcard-title", spec.title));
      if (spec.titleExtra) idline.appendChild(spec.titleExtra);
      head.appendChild(idline);
      sumEl = makeSum(head);
    }

    const acts = div("hd-hcard-acts");
    head.appendChild(acts);
    (spec.buttons || []).forEach(function (b) { acts.appendChild(hbtn(b)); });
    if (spec.buildActions) spec.buildActions(acts);

    let toggleBtn = null, toggleIco = null, toggleLabel = null;
    if (spec.buildBody || spec.search) {
      toggleBtn = btn("hd-hbtn hd-hcard-toggle", null, { "aria-label": "收起 / 展开头部" });
      toggleIco = span("hd-hcard-toggle-ico");
      toggleLabel = span("hd-hcard-toggle-label");
      toggleBtn.appendChild(toggleIco); toggleBtn.appendChild(toggleLabel);
      acts.appendChild(toggleBtn);
      toggleBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        apply(!root.classList.contains("is-collapsed"));
      });
    }

    const moreItems = spec.more === true ? [{ label: "（菜单项）" }] : (spec.more || []);
    if (moreItems.length) {
      const moreBtn = btn("hd-hbtn hd-hcard-more", null, { "aria-haspopup": "menu" });
      const moreTitle = spec.moreTitle || "更多操作";
      moreBtn.title = moreTitle;
      moreBtn.setAttribute("aria-label", moreTitle);
      moreBtn.innerHTML = ic("more-horizontal");
      acts.appendChild(moreBtn);
    }

    if (spec.afterHead) {
      const foot = div("hd-hcard-foot");
      root.appendChild(foot);
      spec.afterHead(foot);
    }

    if (spec.search) {
      const row = div("hd-hcard-search");
      const ico = span("hd-hcard-search-ico"); ico.innerHTML = ic("search");
      row.appendChild(ico);
      const input = h("input", "hd-hcard-search-input");
      input.type = "text";
      input.placeholder = spec.search.placeholder || "搜索";
      input.value = spec.search.value || "";
      if (spec.search.title) input.title = spec.search.title;
      row.appendChild(input);
      root.appendChild(row);
    }

    let body = null;
    if (spec.buildBody) {
      body = div(join("hd-hcard-body", spec.bodyCls));
      root.appendChild(body);
      spec.buildBody(body);
    }

    function apply(collapsed) {
      root.classList.toggle("is-collapsed", !!collapsed);
      if (!toggleBtn) return;
      toggleBtn.setAttribute("aria-expanded", String(!collapsed));
      toggleBtn.title = collapsed ? "展开头部（统计 + 筛选）" : "收起头部，把高度让给列表";
      toggleIco.innerHTML = ic(collapsed ? "chevrons-down" : "chevrons-up");
      toggleLabel.textContent = collapsed ? "放下" : "收起";
    }
    apply(spec.collapsed === true);

    parent.appendChild(root);
    return {
      el: root, head: head, body: body,
      setSummary: function (t) { if (sumEl) sumEl.textContent = t; },
      setCollapsed: apply
    };
  }

  /* ── 胶囊 / 徽标（chip）── */
  function chip(parent, base, s) {
    if (typeof s === "string") s = { text: s };
    const el = span(join(base, s.cls));
    if (s.tone) el.setAttribute("data-tone", s.tone);
    if (s.title) el.setAttribute("title", s.title);
    if (s.ariaLabel) el.setAttribute("aria-label", s.ariaLabel);
    if (s.icon) {
      if (s.text) {
        const i = span(s.iconCls || base + "__ico"); i.innerHTML = ic(s.icon); el.appendChild(i);
        el.appendChild(span("", s.text));
      } else if (s.iconCls) {
        const i2 = span(s.iconCls); i2.innerHTML = ic(s.icon); el.appendChild(i2);
      } else {
        el.innerHTML = ic(s.icon);
      }
    } else if (s.text) {
      el.textContent = s.text;
    }
    parent.appendChild(el);
    return el;
  }
  function pill(parent, s) { return chip(parent, "hd-pill", s); }
  function badge(parent, s) { return chip(parent, "hd-badge", s); }

  /* ── 空态（emptyState）── */
  function emptyState(parent, spec) {
    const layout = spec.layout || "dashed";
    const box = div(join("hd-empty", spec.cls));
    box.setAttribute("data-layout", layout);
    if (layout === "inline") {
      if (spec.icon) { const i = span("hd-empty-ico"); i.innerHTML = ic(spec.icon); box.appendChild(i); }
      box.appendChild(span("", spec.title));
      parent.appendChild(box);
      return box;
    }
    if (spec.icon) { const i2 = div("hd-empty-ico"); i2.innerHTML = ic(spec.icon); box.appendChild(i2); }
    box.appendChild(div("hd-empty-title", spec.title));
    if (spec.desc) box.appendChild(div("hd-empty-desc", spec.desc));
    if (spec.action) {
      const b = btn("hd-btn hd-btn--sm hd-btn--ghost", null);
      if (spec.action.icon) { b.innerHTML = ic(spec.action.icon); b.appendChild(span("", spec.action.label)); }
      else b.textContent = spec.action.label;
      if (spec.action.title) b.setAttribute("title", spec.action.title);
      box.appendChild(b);
    }
    parent.appendChild(box);
    return box;
  }

  /* ── 卡（card / cardHead / cardBody）── */
  function card(parent, spec) {
    spec = spec || {};
    const el = div(join("hd-card", spec.cls));
    if (spec.variant === "sunken") el.setAttribute("data-variant", "sunken");
    if (spec.density === "tight") el.setAttribute("data-density", "tight");
    if (spec.layout === "stacked") el.setAttribute("data-layout", "stacked");
    if (spec.interactive) el.setAttribute("data-interactive", "true");
    parent.appendChild(el);
    return el;
  }
  function cardHead(box) { const e = div("hd-card__head"); box.appendChild(e); return e; }
  function cardBody(box) { const e = div("hd-card__body"); box.appendChild(e); return e; }

  /* ── 四格指标带（statStrip）── */
  function statStrip(parent, spec) {
    const wrap = div(join("hdd-stat-strip", spec.cls));
    if (spec.boxed) wrap.setAttribute("data-boxed", "");
    if (spec.elevated) wrap.setAttribute("data-elevated", "");
    if (spec.layout === "hero") wrap.setAttribute("data-layout", "hero");
    (spec.items || []).forEach(function (t) {
      const tile = div("hdd-stat" + (t.tone && t.tone !== "neutral" ? " is-" + t.tone : ""));
      if (spec.compact) tile.setAttribute("data-size", "sm");
      if (spec.layout === "hero") {
        tile.appendChild(div("hdd-stat-num", String(t.value)));
        const top = div("hdd-stat-top");
        top.appendChild(span("hdd-stat-label", t.label));
        if (t.tag) top.appendChild(span("hdd-stat-tag", t.tag));
        tile.appendChild(top);
        if (t.caption) tile.appendChild(div("hdd-stat-cap", t.caption));
      } else {
        const top2 = div("hdd-stat-top");
        top2.appendChild(span("hdd-stat-label", t.label));
        if (t.tag) top2.appendChild(span("hdd-stat-tag", t.tag));
        tile.appendChild(top2);
        tile.appendChild(div("hdd-stat-num", String(t.value)));
        if (t.caption) tile.appendChild(div("hdd-stat-cap", t.caption));
      }
      if (t.onClick || spec.onPick) {
        tile.setAttribute("role", "button");
        tile.setAttribute("tabindex", "0");
      } else {
        tile.setAttribute("data-static", "true");
      }
      if (t.filterValue !== undefined && spec.active !== undefined) {
        tile.setAttribute("aria-pressed", String(spec.active === t.filterValue));
      }
      if (t.ariaLabel) tile.setAttribute("aria-label", t.ariaLabel);
      if (t.title) tile.setAttribute("title", t.title);
      wrap.appendChild(tile);
    });
    parent.appendChild(wrap);
    return wrap;
  }

  /* ── 分组（groupBox / groupBody / groupHint / groupBulk）── */
  function groupBox(parent, spec) {
    const el = div(join("so-group", spec.cls));
    if (spec.tone) el.setAttribute("data-tone", spec.tone);
    const head = div("so-group__head");
    el.appendChild(head);
    if (spec.before) spec.before(head);
    head.appendChild(span("so-group__title", spec.title));
    if (spec.hint) head.appendChild(span("so-group__hint", spec.hint));
    if (spec.count !== undefined) head.appendChild(span("so-group__count", String(spec.count)));
    if (spec.action) spec.action(head);
    parent.appendChild(el);
    return { el: el, head: head };
  }
  function groupBody(box) { const e = div("so-group__body"); box.el.appendChild(e); return e; }
  function groupHint(parent, text) { const e = span("so-group__hint", text); parent.appendChild(e); return e; }
  function groupBulk(head, label) { const b = btn("so-group__bulk", label); head.appendChild(b); return b; }

  /* ── 行骨架 / 对照行 ── */
  function row(parent, spec) {
    spec = spec || {};
    const el = div(join("hd-row", spec.cls));
    if (spec.title) el.setAttribute("title", spec.title);
    if (spec.clickable) { el.setAttribute("tabindex", "0"); el.setAttribute("role", "button"); }
    parent.appendChild(el);
    return el;
  }
  function inspectLine(parent, spec) {
    spec = spec || {};
    const el = div(join("so-row", spec.cls));
    if (spec.title) el.setAttribute("title", spec.title);
    parent.appendChild(el);
    return el;
  }

  /* ── 通用按钮（btn）── */
  function kbtn(parent, spec) {
    if (typeof spec === "string") spec = { label: spec };
    const cls = ["hd-btn", spec.variant ? "hd-btn--" + spec.variant : "", spec.sm ? "hd-btn--sm" : "",
      spec.on ? "is-on" : "", spec.cls || ""].filter(Boolean).join(" ");
    const el = btn(cls, null);
    const aria = spec.title || spec.label;
    if (aria) el.setAttribute("aria-label", aria);
    if (spec.title) el.title = spec.title;
    if (spec.disabled) el.disabled = true;
    if (spec.icon) { const i = span("hd-btn-ico"); i.innerHTML = ic(spec.icon); el.appendChild(i); }
    if (spec.label) el.appendChild(span("hd-btn-label", spec.label));
    parent.appendChild(el);
    return el;
  }

  /* ── 模式钮（modeSwitch，批46 形态）── */
  function modeSwitch(spec) {
    const cur = (spec.items || []).find(function (i) { return i.id === spec.value; }) || (spec.items || [])[0];
    const el = btn("hd-mode", null, { type: "button", "aria-haspopup": "menu" });
    el.setAttribute("aria-label", spec.ariaLabel + "：" + (cur ? cur.label : "") + "（点击切换）");
    el.title = spec.ariaLabel + "：" + (cur ? cur.label : "") + "（点击切换）";
    el.appendChild(span("hd-mode-label", cur ? cur.label : ""));
    const cg = span("hd-mode-cg"); cg.innerHTML = ic("chevron-down");
    el.appendChild(cg);
    return el;
  }

  /* ── 参考版：给「可点击 span」补键盘可达性（当前版保持原样，便于对比）── */
  function a11y(el, role, label) {
    if (PV.cfg && PV.cfg.version === "ref") {
      el.setAttribute("role", role || "button");
      el.setAttribute("tabindex", "0");
      if (label) el.setAttribute("aria-label", label);
    }
    return el;
  }

  /* ── 分段控件（.hd-seg，体检中心 / 看板用；现状是 span 冒充按钮）── */
  function seg(parent, items, active, cls) {
    const box = div("hd-seg" + (cls ? " " + cls : ""));
    items.forEach(function (it) {
      const b = span("hd-seg-btn" + (it.id === active ? " is-active" : ""), it.label);
      if (PV.cfg && PV.cfg.version === "ref") {
        b.setAttribute("role", "tab");
        b.setAttribute("tabindex", "0");
        b.setAttribute("aria-selected", String(it.id === active));
      }
      box.appendChild(b);
    });
    parent.appendChild(box);
    return box;
  }

  g.PV.parts["03"] = {
    join: join, hbtn: hbtn, headerCard: headerCard, pill: pill, badge: badge, chip: chip,
    emptyState: emptyState, card: card, cardHead: cardHead, cardBody: cardBody,
    statStrip: statStrip, groupBox: groupBox, groupBody: groupBody, groupHint: groupHint, groupBulk: groupBulk,
    row: row, inspectLine: inspectLine, btn: kbtn, modeSwitch: modeSwitch, seg: seg, a11y: a11y, icon: ic
  };
})(window);
