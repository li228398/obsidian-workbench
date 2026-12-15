/* 03 超级大纲 · 13 视图（预览包）
   每个视图按 src/<view>.ts 的真实类名与层级搭 DOM，灌 PVData 的覆盖型数据。
   覆盖范围：头部卡 / 主列表骨架 / 行内徽标与元信息 / 空态 / 工具条 / 分组与树。
   未还原：视图特有的复杂子结构（重复浏览器的相似度网格、体检中心的队列分页细节等），
           这些在本预览里以「结构占位」出现，类名仍取自真实源码。 */
(function (g) {
  const PV = g.PV, D = g.PVData;
  const h = PV.h, div = PV.div, span = PV.span, btn = PV.btn, num = PV.num;
  const P = () => PV.parts["03"];
  const ic = PV.iconHtml;

  /* ═════════ 1. 作者汇总 ═════════ */
  PV.register("03", "author-summary", {
    name: "作者汇总", group: "大纲", rootCls: "hd-author-view",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const groups = D.byAuthor(data);
      const t = D.totals(data);
      const mode = p.modeSwitch({
        ariaLabel: "分组口径",
        items: [{ id: "author", label: "按作者" }, { id: "domain", label: "按领域" }, { id: "date", label: "按日期" }],
        value: "author"
      });
      p.headerCard(mount, {
        title: "作者汇总", icon: "users", titleExtra: mode,
        summary: { text: num(t.notes) + " 篇 · " + num(t.headings) + " 标题 · 共 " + groups.length + " 组" },
        buttons: [
          /* src/expand-collapse.ts：两颗固定图标，状态已到位的那颗置灰禁用 */
          { icon: "chevrons-up-down", title: "展开全部作者分组", disabled: true },
          { icon: "chevrons-down-up", title: "折叠全部作者分组" }
        ],
        more: true,
        search: { placeholder: "搜索作者或作品…" },
        buildBody: function (body) {
          p.statStrip(body, {
            boxed: true, compact: true,
            items: [
              { label: "作者", value: groups.length, tone: "blue" },
              { label: "作品", value: t.notes, tone: "neutral" },
              { label: "标题", value: num(t.headings), tone: "neutral" },
              { label: "同名", value: t.dups, tone: t.dups ? "orange" : "neutral" }
            ]
          });
        }
      });

      const list = div("hd-author-list");
      mount.appendChild(list);
      if (!groups.length) {
        p.emptyState(list, { icon: "users", title: "还没有作者数据", desc: "先扫描一次仓库。", action: { label: "开始扫描" } });
        return;
      }
      groups.slice(0, 8).forEach(function (grp) {
        const card = div("hd-author-group");
        const head = div("hd-author-grouphead");
        const caret = span("hd-author-caret"); caret.innerHTML = ic("chevron-down");
        const fico = span("hd-author-folder-icon"); fico.innerHTML = ic("folder");
        head.appendChild(caret); head.appendChild(fico);
        head.appendChild(span("hd-author-name", grp.key));
        head.appendChild(span("hd-author-count", grp.count + " 篇"));
        if (grp.dup) p.badge(head, { text: "同名 " + grp.dup + " 条", tone: "dup", cls: "hd-author-co-badge" });
        const star = span("hd-author-star"); star.innerHTML = ic("star");
        head.appendChild(star);
        card.appendChild(head);

        const works = div("hd-author-works");
        grp.items.slice(0, 5).forEach(function (n) {
          const row = div("hd-author-work");
          row.appendChild(span("hd-author-worktitle", n.title));
          const f = span("hd-author-file"); f.innerHTML = ic("file-text");
          row.appendChild(f);
          const st = div("hd-author-stats");
          st.appendChild(span("", n.headings.length + " 标题"));
          st.appendChild(span("hd-author-stats-sep", "·"));
          st.appendChild(span("hd-author-workwords", num(n.words) + " 字"));
          row.appendChild(st);
          works.appendChild(row);
        });
        card.appendChild(works);
        list.appendChild(card);
      });
    }
  });

  /* ═════════ 2. 短书籍（book-entry）═════════
     DOM 逐字对齐 src/book-entry-view.ts L433-696：
     .hd-bke-list > .hd-bke-group > .hd-bke-grouphead(.hd-bke-caret + .hd-group-ico + .hd-bke-groupname + .hd-bke-groupcount)
                                  > .hd-bke-rows > .hd-bke-row > .hd-bke-main > .hd-bke-title + .hd-bke-meta(.hd-bke-sub + .hd-bke-slot)
                                                        + .hd-bke-ignore
     条目口径：真实插件只收《书名》/「短书籍：」/「作者 | 《书名》」；
     预览放宽到「全部标题」，好让四种徽标、同名、超长标题、边界值都有样本。 */
  PV.register("03", "book-entry", {
    name: "短书籍", group: "大纲", rootCls: "hd-bkeview",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;

      /* 条目 = 大纲标题（一条 = 一个标题，不是整篇文件） */
      const entries = [];
      data.forEach(function (n) {
        (n.headings || []).forEach(function (hd) {
          entries.push({ file: n.name, path: n.path, line: hd.line || 1, title: hd.text, words: hd.words || 0 });
        });
      });
      const dupKey = function (s) { return s.replace(/\s+/g, "").toLowerCase(); };
      const dupMap = {};
      entries.forEach(function (e) { const k = dupKey(e.title); dupMap[k] = (dupMap[k] || 0) + 1; });
      entries.forEach(function (e) { const c = dupMap[dupKey(e.title)]; e.dup = c > 1 ? c : 0; });

      const isMarked = function (t) { return t.indexOf("短书籍：") === 0 || t.indexOf("短书籍:") === 0; };
      const isReview = function (t) { return t.indexOf("|") >= 0 && t.indexOf("《") >= 0; };
      const markedCount = entries.filter(function (e) { return isMarked(e.title); }).length;
      const totalWords = entries.reduce(function (a, e) { return a + e.words; }, 0);

      /* 按文档分组（groupMode 默认 "doc"） */
      const groups = [], gmap = {};
      entries.forEach(function (e) {
        if (!gmap[e.file]) { gmap[e.file] = { key: e.file, entries: [] }; groups.push(gmap[e.file]); }
        gmap[e.file].entries.push(e);
      });
      /* 预览取样：把「含书籍条目的文档」排前面，保证四种徽标都能在首屏看到；
         真实插件按文档顺序 / 收录日期排序，不做这个排序。 */
      const bookish = function (t) { return isMarked(t) || isReview(t) || t.indexOf("《") >= 0; };
      groups.forEach(function (g) {
        g.hits = g.entries.filter(function (e) { return bookish(e.title); }).length;
      });
      groups.sort(function (a, b) { return b.hits - a.hits; });

      const summary = entries.length + " 条 · 已标记 " + markedCount + " · 共 " + num(totalWords) + " 字";
      p.headerCard(mount, {
        title: "短书籍", icon: "book-open", card: true,
        summary: {
          text: summary,
          title: "条目级书籍：一个大纲标题算一条（不是一篇文件）。按收录日期分组时取 events.json 的最早收录日。"
        },
        search: { placeholder: "搜索书名 / 作者 / 文档", title: "搜索书名 / 作者 / 文档（Esc 清空）" },
        buttons: [
          { icon: "chevrons-up-down", title: "展开全部", disabled: true },
          { icon: "chevrons-down-up", title: "折叠全部" }
        ],
        more: [
          { label: "只看已标记（短书籍：）", checked: false },
          { label: "也显示书评/收录条目", checked: false },
          { label: "管理已忽略（3）" }
        ],
        buildBody: function (body) {
          const row = div("hd-bke-toolbar");
          const selRow = div("hd-bke-selrow");
          const w1 = span("hd-select");
          const s1 = h("select", "hd-bke-select");
          s1.setAttribute("aria-label", "分组方式");
          [["按文档", "doc"], ["按收录日期", "date"]].forEach(function (o) {
            const op = h("option", "", o[0]); op.value = o[1]; s1.appendChild(op);
          });
          w1.appendChild(s1);
          const w2 = span("hd-select");
          const s2 = h("select", "hd-bke-select");
          s2.setAttribute("aria-label", "范围");
          [["书籍（默认）", "books"], ["仅已标记", "marked"], ["全部（含书评）", "everything"]].forEach(function (o) {
            const op = h("option", "", o[0]); op.value = o[1]; s2.appendChild(op);
          });
          w2.appendChild(s2);
          selRow.appendChild(w1); selRow.appendChild(w2);
          row.appendChild(selRow);
          body.appendChild(row);
        }
      });

      const list = div("hd-bke-list");
      mount.appendChild(list);
      if (!groups.length) {
        const empty = div("hd-bke-empty");
        empty.appendChild(div("", "没有可收录的短书籍。"));
        empty.appendChild(div("hd-bke-empty-tip",
          "识别口径：带「短书籍：」= 已确认；无作者竖杠的《书名》= 微信读书导出的短书籍；\n" +
          "「作者 | 《书名》」= 收录的书评 / 文章，默认不列（可在「⋯」里打开）。\n" +
          "给真书加显式标记即可被精确识别：\n" +
          "  ## 作者 | 短书籍：书名\n" +
          "  ## 《短书籍：书名》\n" +
          "  ## 短书籍：书名"));
        list.appendChild(empty);
        return;
      }

      groups.slice(0, 6).forEach(function (g) {
        const card = div("hd-bke-group");
        const head = div("hd-bke-grouphead");
        head.setAttribute("aria-expanded", "true");
        head.title = g.key;
        const caret = span("hd-bke-caret"); caret.innerHTML = ic("chevron-down");
        const ico = span("hd-group-ico"); ico.innerHTML = ic("file-text");
        head.appendChild(caret); head.appendChild(ico);
        head.appendChild(span("hd-bke-groupname", g.key));
        head.appendChild(span("hd-bke-groupcount", g.entries.length + " 条"));
        card.appendChild(head);

        const rows = div("hd-bke-rows");
        g.entries.slice(0, 4).forEach(function (e) {
          const row = div("hd-bke-row");
          row.title = e.path + " · 第 " + e.line + " 行";
          const main = div("hd-bke-main");
          const title = span("hd-bke-title", e.title);
          title.title = e.title;
          main.appendChild(title);

          /* 副行只说一件事：出处 + 字数（文档模式下组头已是文件名，改说行号） */
          const meta = div("hd-bke-meta");
          const sub = span("hd-bke-sub", "第 " + e.line + " 行 · " + num(e.words) + " 字");
          sub.title = "整节 " + e.words.toLocaleString() + " 字（含子章节）";
          meta.appendChild(sub);
          const slot = span("hd-bke-slot");
          meta.appendChild(slot);
          main.appendChild(meta);
          row.appendChild(main);

          /* 同一行只留一个胶囊：同名（可点）> 书评/收录 > 未标记 > 已标记 */
          if (e.dup) {
            p.pill(slot, {
              text: "同名 " + e.dup + " 条", tone: "dup", cls: "hd-bke-badge is-dup",
              title: "同一书名在库里出现多条（常见于导出的读书笔记）——点这里只保留一条，其余忽略",
              ariaLabel: "处理同名 " + e.dup + " 条"
            });
          } else if (isReview(e.title)) {
            p.pill(slot, {
              text: "书评/收录", cls: "hd-bke-badge is-review",
              title: "标题带作者竖杠 —— 多半是收录的文章 / 书评，不是书。点右侧「忽略」可移出本视图。"
            });
          } else if (isMarked(e.title)) {
            p.pill(slot, {
              text: "已标记", tone: "ok", cls: "hd-bke-badge",
              title: "带「短书籍：」标记，已确认为书。"
            });
          } else {
            p.pill(slot, {
              text: "未标记", tone: "faint", cls: "hd-bke-badge",
              title: "无作者竖杠的书名号条目（多半是微信读书导出的短书籍）。补上「短书籍：」即算已确认。"
            });
          }

          const ig = span("hd-bke-ignore", "忽略");
          ig.title = "不是书（收录文章 / 书评等）→ 移出本视图，可在「管理已忽略」撤销";
          row.appendChild(ig);
          rows.appendChild(row);
        });
        card.appendChild(rows);
        list.appendChild(card);
      });
    }
  });

  /* ═════════ 3. 文件夹大纲（树）═════════ */
  /* ═════════ 3. 文件夹大纲（folder-outline-view.ts 逐字）═════════
     真实结构（当前书 · 按篇折叠）：
     .fov-root
       .fov-headcard（buildHeaderCard：icon book-open / 标题「书籍大纲」/ titleExtra=modeSwitch /
                      summary「当前书 · <范围> · N 篇 · M 节」/ bodyCls=fov-headbody）
         .hd-hcard-acts ← 收藏星 insertBefore 到最左，其后是编辑模式开关（收起后仍可点）
         .fov-headbody > .fov-headbody-inner
           .fov-toolbar-row > button.fov-book-btn(span.fov-book-name + span.fov-book-caret)
           .fov-stats(span.fov-stat「N 篇」· span.fov-stat「M 节」· span.fov-words.fov-total-words)
           .fov-toolbar-row.fov-act-row(btn 连续 ghost .fov-continuous-btn
                                        + span.fov-act-spacer
                                        + 两颗 hd-hbtn.fov-expand-btn（展开全部篇 / 折叠全部篇）
                                        + btn 含子目录 ghost .fov-recursive-btn)
       .fov-resume(span.fov-resume-text「上次读到：…」+ button.fov-resume-btn「继续阅读」)
       .fov-list
         .fov-file[.fov-file-current][.is-last-read]
           .fov-file-head(span.fov-arrow + span.fov-file-icon + span.fov-file-name [+ span.fov-last-dot])
           .fov-file-meta(span.fov-file-count「N 节」+ span.fov-file-sep + span.fov-words[data-fov-path])
         .fov-tree   ← 与 .fov-file 同级（不是它的子元素），仅展开时才有
           .fov-heading.fov-level-N.fov-depth-D[.is-last-read][.is-group-start]
             span.fov-heading-line(span.fov-heading-level + span.fov-heading-text + span.fov-heading-words)
           .fov-branch   ← 每深一层多包一个（缩进 + 引导竖线）
     未还原：renderFolderHead 子文件夹分组头（预览取单文件夹作用域，只有 一层）、
             renderContinuous 连续总纲形态、结构手术台的 .fov-edit-acts 四颗按钮。 */
  const FOV_MAX_HEADINGS_PER_FILE = 300; /* src/folder-outline-view.ts L59 */

  /* computeDepths：压缩过的深度——跳级（H2 直接挂 H6）时不会一步缩进 5 级 */
  function fovDepths(levels) {
    const stack = [], out = [];
    levels.forEach(function (lv) {
      while (stack.length && stack[stack.length - 1] >= lv) stack.pop();
      out.push(stack.length);
      stack.push(lv);
    });
    return out;
  }

  function fovHeadingTree(tree, note, lastHeadingText) {
    const hs = note.headings;
    const depths = fovDepths(hs.map(function (x) { return x.level; }));
    const branchStack = [tree];
    let prevDepth = 0, shown = 0, budget = FOV_MAX_HEADINGS_PER_FILE;
    for (let i = 0; i < hs.length; i++) {
      if (budget <= 0) break;
      const hd = hs[i], depth = depths[i];
      /* 回退：把栈收到目标层；前进：逐级开出分支容器，缩进与引导线都交给 CSS */
      while (branchStack.length - 1 > depth) branchStack.pop();
      while (branchStack.length - 1 < depth) {
        const br = div("fov-branch");
        branchStack[branchStack.length - 1].appendChild(br);
        branchStack.push(br);
      }
      const isLast = !!lastHeadingText && hd.text === lastHeadingText;
      const item = div("fov-heading fov-level-" + hd.level + " fov-depth-" + Math.min(depth, 3) +
        (isLast ? " is-last-read" : "") +
        /* 从更深处回到本层 = 上一块读完，补上边距做分组 */
        (depth < prevDepth ? " is-group-start" : ""));
      /* 行已单行截断，悬停要能看全：级别 + 完整标题 */
      item.title = "H" + hd.level + " · " + (hd.text || "(空标题)");
      /* 三个 span 必须包进一层：.fov-heading 是 -webkit-box（纵向） */
      const line = span("fov-heading-line");
      line.appendChild(span("fov-heading-level", "H" + hd.level));
      line.appendChild(span("fov-heading-text", hd.text || "(空标题)"));
      const hw = span("fov-heading-words", num(hd.words));
      hw.setAttribute("data-fov-path", note.path);
      hw.setAttribute("data-fov-idx", String(i));
      line.appendChild(hw);
      item.appendChild(line);
      branchStack[branchStack.length - 1].appendChild(item);
      prevDepth = depth; shown++; budget--;
    }
    return { shown: shown, skipped: hs.length - shown };
  }

  PV.register("03", "folder-outline", {
    name: "文件夹大纲", group: "大纲", rootCls: "fov-root",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      /* 预览取「单个文件夹」作用域：优先 04-边界（0 标题 / 12 层嵌套 / 超长标题 / emoji 全在这），
         其他数据集下没有这个前缀就退回前 8 篇。 */
      let files = data.filter(function (n) { return n.path.indexOf("04-边界/") === 0; });
      if (!files.length) files = data.slice(0, 8);
      const folder = files.length ? files[0].path.split("/")[0] : "当前文件夹";
      const totalHeadings = files.reduce(function (s, n) { return s + n.headings.length; }, 0);
      const totalWords = files.reduce(function (s, n) { return s + n.words; }, 0);

      /* 展开态：深层嵌套 / 空笔记 / 超长标题 三篇展开，其余折叠（覆盖两种行态 + 空树） */
      const expanded = {};
      ["深层嵌套", "空笔记", "超长标题"].forEach(function (k) {
        files.forEach(function (n) { if (n.name.indexOf(k) >= 0) expanded[n.path] = true; });
      });
      const lastRead = files.filter(function (n) { return n.name.indexOf("深层嵌套") >= 0; })[0] || files[0];
      const lastHeading = lastRead && lastRead.headings.length ? lastRead.headings[0].text : "";

      const mode = p.modeSwitch({
        ariaLabel: "大纲范围",
        items: [{ id: "overview", label: "书籍总览" }, { id: "current", label: "当前书" }],
        value: "current"
      });
      const card = p.headerCard(mount, {
        cls: "fov-headcard", title: "书籍大纲", icon: "book-open", titleExtra: mode,
        summary: {
          text: "当前书 · " + folder + " · " + files.length + " 篇 · " + totalHeadings + " 节",
          title: "当前模式：当前书；当前范围：" + folder + "（" + files.length + " 篇笔记 / " +
            totalHeadings + " 个小节）。总字数在展开后异步回填，收起时省掉"
        },
        buildBody: function (body) {
          const inner = div("fov-headbody-inner");
          /* 第一行：书名（点开=书库菜单） */
          const row1 = div("fov-toolbar-row");
          const bookBtn = h("button", "fov-book-btn");
          bookBtn.setAttribute("aria-label", "书库（当前锁定：" + folder + "）");
          bookBtn.title = "锁定在「" + folder + "」";
          bookBtn.appendChild(span("fov-book-name", folder));
          const caret = span("fov-book-caret"); caret.innerHTML = ic("chevron-down");
          bookBtn.appendChild(caret);
          row1.appendChild(bookBtn);
          inner.appendChild(row1);

          /* 第二行：本书规模（篇数 / 节数 / 总字数） */
          const stats = div("fov-stats");
          stats.appendChild(span("fov-stat", files.length + " 篇"));
          stats.appendChild(span("fov-stat-sep", "·"));
          stats.appendChild(span("fov-stat", totalHeadings + " 节"));
          stats.appendChild(span("fov-stat-sep", "·"));
          stats.appendChild(span("fov-words fov-total-words", num(totalWords) + " 字"));
          inner.appendChild(stats);

          /* 第三行：连续开关 + 一键展开/折叠 + 含子目录 */
          const row2 = div("fov-toolbar-row fov-act-row");
          p.btn(row2, {
            label: "连续", variant: "ghost", cls: "fov-continuous-btn", on: false,
            title: "当前：按篇折叠（点此把所有篇的大纲拼成一条流）"
          });
          row2.appendChild(span("fov-act-spacer"));
          const canExpand = files.some(function (n) { return !expanded[n.path]; });
          const canCollapse = files.length > 0 && files.every(function (n) { return expanded[n.path]; });
          /* src/expand-collapse.ts：两颗固定图标，状态已到位的那颗置灰禁用 */
          const ex = h("button", "hd-hbtn fov-expand-btn");
          ex.title = "展开全部篇"; ex.setAttribute("aria-label", "展开全部篇");
          ex.innerHTML = ic("chevrons-up-down");
          if (!canExpand) ex.disabled = true;
          row2.appendChild(ex);
          const co = h("button", "hd-hbtn fov-expand-btn");
          co.title = "折叠全部篇"; co.setAttribute("aria-label", "折叠全部篇");
          co.innerHTML = ic("chevrons-down-up");
          if (!canCollapse) co.disabled = true;
          row2.appendChild(co);
          p.btn(row2, {
            label: "含子目录", variant: "ghost", cls: "fov-recursive-btn", on: true,
            title: "这本书是否把子文件夹里的笔记也算进来（按书记忆）"
          });
          inner.appendChild(row2);
          body.appendChild(inner);
        }
      });

      /* 收藏星 + 编辑模式：真实代码 insertBefore 到 .hd-hcard-acts 最左（收起后也该能点） */
      const acts = card.head.querySelector(".hd-hcard-acts");
      const star = h("button", "fov-star-btn is-on");
      star.setAttribute("aria-pressed", "true");
      star.setAttribute("aria-label", "取消收藏这本书");
      star.title = "取消收藏「" + folder + "」";
      star.innerHTML = ic("star");
      const editBtn = h("button", "hd-btn hd-btn--ghost fov-edit-toggle");
      editBtn.setAttribute("aria-pressed", "false");
      editBtn.setAttribute("aria-label", "进入编辑模式：调整本篇标题顺序与层级");
      editBtn.title = "编辑模式：对展开的笔记整节上移/下移、升级/降级标题层级（只改同文件结构，不跨文件）";
      const eico = span("hd-btn-ico"); eico.innerHTML = ic("pencil");
      editBtn.appendChild(eico);
      editBtn.appendChild(span("hd-btn-label", "编辑"));
      if (acts) { acts.insertBefore(editBtn, acts.firstChild); acts.insertBefore(star, acts.firstChild); }
      else { card.head.appendChild(star); card.head.appendChild(editBtn); }

      if (!files.length) {
        mount.appendChild(div("fov-empty", "「" + folder + "」里没有 Markdown 笔记。若笔记在子文件夹里，试试打开「含子文件夹」。"));
        return;
      }

      /* 「上次读到哪」：只有收藏成书后才可能有记录 */
      if (lastRead) {
        const resume = div("fov-resume");
        const rtext = span("fov-resume-text");
        const where = lastHeading ? lastRead.name + " · " + lastHeading : lastRead.name;
        rtext.appendChild(document.createTextNode("上次读到："));
        rtext.appendChild(document.createTextNode(where));
        rtext.title = where;
        resume.appendChild(rtext);
        const rbtn = h("button", "fov-resume-btn", "继续阅读");
        rbtn.setAttribute("aria-label", "继续阅读：" + where);
        resume.appendChild(rbtn);
        mount.appendChild(resume);
      }

      const list = div("fov-list");
      mount.appendChild(list);
      files.forEach(function (n) {
        const isExpanded = !!expanded[n.path];
        const isLastRead = lastRead && n.path === lastRead.path;
        const row = div("fov-file" + (n === files[0] ? " fov-file-current" : "") + (isLastRead ? " is-last-read" : ""));
        const head = div("fov-file-head");
        const arrow = span("fov-arrow");
        arrow.innerHTML = ic(isExpanded ? "chevron-down" : "chevron-right");
        p.a11y(arrow, "button", "展开或折叠 " + n.name);
        head.appendChild(arrow);
        const fi = span("fov-file-icon"); fi.innerHTML = ic("file-text");
        head.appendChild(fi);
        const nm = span("fov-file-name", n.name);
        p.a11y(nm, "button", "打开 " + n.name);
        head.appendChild(nm);
        if (isLastRead) {
          const dot = span("fov-last-dot", "•");
          dot.title = "上次读到这里"; dot.setAttribute("aria-label", "上次读到这里");
          head.appendChild(dot);
        }
        row.appendChild(head);
        const meta = div("fov-file-meta");
        meta.appendChild(span("fov-file-count", n.headings.length + " 节"));
        meta.appendChild(span("fov-file-sep", "·"));
        const w = span("fov-words", num(n.words) + " 字");
        w.setAttribute("data-fov-path", n.path);
        meta.appendChild(w);
        row.appendChild(meta);
        list.appendChild(row);

        if (!isExpanded) return;
        /* .fov-tree 与 .fov-file 同级（真实代码 createDiv 在 parent 上） */
        const tree = div("fov-tree");
        list.appendChild(tree);
        if (!n.headings.length) {
          tree.appendChild(div("fov-tree-empty", "（这篇笔记没有标题）"));
          return;
        }
        const r = fovHeadingTree(tree, n, isLastRead ? lastHeading : "");
        if (r.skipped > 0) tree.appendChild(div("fov-tree-more", "… 还有 " + r.skipped + " 项未显示"));
      });
    }
  });

  /* ═════════ 4. 浮动目录 ═════════ */
  /* ═════════ 4. 浮动目录（floating-toc-view.ts 逐字）═════════
     真实结构（桌面态）：
     .ftoc-root(.is-right/.is-left/.is-pinned)
       .ftoc-head
         .ftoc-progress.ftoc-progress-<mode>[role=button][tabindex=0]
           ring → .ftoc-ring        text → .ftoc-pct        bar → .ftoc-vbar > .ftoc-vbar-fill
       .ftoc-body
         .ftoc-rail > .ftoc-bars > .ftoc-bar[data-line][role=button][tabindex=-1]（宽=层级，厚=篇幅）
         .ftoc-panel
           .ftoc-panel-head
             .ftoc-scorebar[role=note] > .ftoc-scorebar-label + .ftoc-scorebar-num + .ftoc-scorebar-note
             .ftoc-tools > button.ftoc-btn.clickable-icon × 5（search / chevrons-down-up / files / hash / more.ftoc-btn-more）
           .ftoc-progressbar > .ftoc-progressbar-fill
           .ftoc-search(.is-open) > input.ftoc-search-input[type=search]
           .ftoc-listwrap > .ftoc-list > .ftoc-item[data-line][data-index][data-depth][role=button][tabindex=0]
             .ftoc-h（H 徽标在名称之前）
             .ftoc-text > .ftoc-text-label + (.ftoc-empty-tag) + (.ftoc-share)
             (.ftoc-count (直接/全部)) + (button.ftoc-fold.clickable-icon)
             .ftoc-slot-time > span.ftoc-time(.ftoc-time-dated/.ftoc-time-period)
             .ftoc-slot-flag > span.ftoc-score(.is-auto / .ftoc-score--off)
             .ftoc-more（hover / 聚焦才出现）
       .ftoc-grip[aria-hidden=true] */
  PV.register("03", "floating-toc", {
    name: "浮动目录", group: "大纲", hostCls: "ftoc-desktop-mode",
    render: function (mount, ctx) {
      const data = ctx.data;
      const doc = data.find(function (n) { return n.kind === "long-outline"; }) || data[0];
      /* 预览取「固定展开」态（is-pinned）：只画窄条态看不到面板，等于没预览。
         真实插件里 is-pinned 由设置 floatingTocPinned 决定。 */
      const root = div("ftoc-root is-right is-pinned");
      mount.appendChild(root);
      if (!doc) {
        const wrap = div("ftoc-listwrap");
        wrap.appendChild(div("ftoc-empty", "没有打开的文档"));
        root.appendChild(wrap);
        return;
      }

      /* ── 顶部：进度（收起态的全部）—— 预览取 text 形态 ── */
      const head = div("ftoc-head");
      const plate = div("ftoc-progress ftoc-progress-text");
      plate.setAttribute("role", "button");
      plate.setAttribute("tabindex", "0");
      plate.setAttribute("aria-label", "阅读进度（点击固定/收起悬浮大纲）");
      plate.appendChild(div("ftoc-pct", "38%"));
      head.appendChild(plate);
      root.appendChild(head);

      /* ── 主体：左导轨 + 右面板 ── */
      const body = div("ftoc-body");
      const rail = div("ftoc-rail");
      const bars = div("ftoc-bars");
      const hs = doc.headings.slice(0, 40);
      hs.forEach(function (hd, i) {
        const bar = div("ftoc-bar");
        bar.style.width = (10 + Math.min(5, hd.level) * 6) + "px";
        bar.style.height = (2 + Math.min(4, Math.round((hd.words || 800) / 1400))) + "px";
        bar.setAttribute("data-line", String(hd.line || i + 1));
        bar.setAttribute("role", "button");
        bar.setAttribute("tabindex", "-1");
        bar.setAttribute("aria-label", hd.text);
        if (i === 3) bar.classList.add("is-active");
        bars.appendChild(bar);
      });
      rail.appendChild(bars);
      body.appendChild(rail);

      const panel = div("ftoc-panel");
      const panelHead = div("ftoc-panel-head");
      const score = div("ftoc-scorebar");
      score.setAttribute("role", "note");
      score.setAttribute("aria-label", "文档加权分 4.2（1–6）：加权均值 4.2，尖峰 5；只算当前文档，不做全库排名");
      score.appendChild(span("ftoc-scorebar-label", "文档评分"));
      score.appendChild(span("ftoc-scorebar-num", "4.2"));
      score.appendChild(span("ftoc-scorebar-note", "已评 18 节 · 3 节优秀"));
      panelHead.appendChild(score);

      const tools = div("ftoc-tools");
      [["search", "搜索标题（过滤）", ""],
       ["chevrons-down-up", "全部展开 / 全部折叠", ""],
       ["files", "在重复大纲浏览器中查看本篇", ""],
       ["hash", "打开大纲字数", ""],
       ["more-horizontal", "更多操作…", "ftoc-btn-more"]].forEach(function (x) {
        const b = btn("ftoc-btn clickable-icon " + x[2], null, { "aria-label": x[1], type: "button" });
        b.innerHTML = ic(x[0]);
        tools.appendChild(b);
      });
      panelHead.appendChild(tools);
      panel.appendChild(panelHead);

      const prog = div("ftoc-progressbar");
      const fill = div("ftoc-progressbar-fill");
      fill.style.width = "38%";
      prog.appendChild(fill);
      panel.appendChild(prog);

      const search = div("ftoc-search is-open");
      const input = h("input", "ftoc-search-input");
      input.type = "search";
      input.placeholder = "过滤标题…";
      input.setAttribute("aria-label", "过滤标题");
      search.appendChild(input);
      panel.appendChild(search);

      const listwrap = div("ftoc-listwrap");
      const list = div("ftoc-list");
      hs.forEach(function (hd, i) {
        const row = div("ftoc-item" + (i === 3 ? " is-active" : "") + (i % 9 === 4 ? " is-empty-section" : ""));
        row.setAttribute("data-line", String(hd.line || i + 1));
        row.setAttribute("data-index", String(i));
        row.setAttribute("data-depth", String(Math.max(0, hd.level - 1)));
        row.setAttribute("role", "button");
        row.setAttribute("tabindex", "0");

        const hBadge = div("ftoc-h", "H" + hd.level);
        row.appendChild(hBadge);

        const text = div("ftoc-text");
        text.appendChild(span("ftoc-text-label", hd.text));
        if (i % 9 === 4) {
          const tag = span("ftoc-empty-tag", "空");
          tag.setAttribute("aria-label", "空小节：标题下还没有正文");
          text.appendChild(tag);
          hBadge.setAttribute("aria-label", "H" + hd.level + "（空小节）");
        }
        const share = span("ftoc-share", "（" + (3 + (i % 17)) + "%）");
        share.setAttribute("aria-label", "本节（含子节）占全文 " + (3 + (i % 17)) + "%");
        text.appendChild(share);
        text.setAttribute("aria-label", hd.text);
        row.appendChild(text);

        if (hd.level < 5) {
          const cnt = span("ftoc-count", "(" + (1 + (i % 3)) + "/" + (2 + (i % 6)) + ")");
          row.appendChild(cnt);
          const fold = btn("ftoc-fold clickable-icon", null, { "aria-label": "展开/折叠子级", type: "button" });
          fold.innerHTML = ic(i % 5 === 0 ? "chevron-right" : "chevron-down");
          if (i % 5 === 0) fold.classList.add("is-collapsed");
          row.appendChild(fold);
        }

        const timeSlot = div("ftoc-slot-time");
        const chip = span("ftoc-time " + (i % 3 === 0 ? "ftoc-time-dated" : "ftoc-time-period"), i % 3 === 0 ? "2024" : "上半年");
        chip.setAttribute("aria-label", "时间：" + chip.textContent + "（点击编辑）");
        timeSlot.appendChild(chip);
        row.appendChild(timeSlot);

        const flagSlot = div("ftoc-slot-flag");
        if (i % 11 === 7) {
          const off = span("ftoc-score ftoc-score--off", "不相关");
          off.setAttribute("aria-label", "该章节不计入文档评分（「⋯」菜单可取消）");
          flagSlot.appendChild(off);
        } else {
          const sc = span("ftoc-score" + (i % 4 === 0 ? "" : " is-auto"), String(3 + (i % 4)));
          sc.setAttribute("aria-label", i % 4 === 0 ? "章节评分 " + sc.textContent + " 分（人工）" : "章节评分 " + sc.textContent + " 分（自动建议，「⋯」菜单可改）");
          flagSlot.appendChild(sc);
        }
        row.appendChild(flagSlot);

        const more = div("ftoc-more");
        more.setAttribute("aria-label", "「" + hd.text + "」的更多操作");
        more.setAttribute("role", "button");
        more.setAttribute("tabindex", "0");
        more.innerHTML = ic("more-horizontal");
        row.appendChild(more);

        list.appendChild(row);
      });
      listwrap.appendChild(list);
      panel.appendChild(listwrap);
      body.appendChild(panel);
      root.appendChild(body);

      const grip = div("ftoc-grip");
      grip.setAttribute("aria-hidden", "true");
      root.appendChild(grip);
    }
  });

  /* ═════════ 5. 体检中心 ═════════ */
  /* ═════════ 5. 体检中心 ═════════
     DOM 逐字对齐 src/health-center-view.ts（renderHeader / renderMetrics / renderWarnings /
     renderQueue / renderFixed）：
     .hdd-hc
       .hd-hcard[data-layout=hero]（activity 图标 / 「体检中心」/ 副标题 / 重新体检 + 导出报告）
            > .hd-hcard-foot > .hdd-hc-strip > .hdd-hc-cell(.is-high/.is-mid/.is-low) > b + span
       .hdd-hc-metrics > .hdd-hc-metric(.is-active/.is-na)
            > .hdd-hc-metric-mark + .hdd-hc-metric-label + .hdd-hc-metric-value + .hdd-hc-metric-ratio
            > .hdd-hc-metric-chips > .hdd-hc-chip(.is-add / .is-delta.is-up/.is-down > .hdd-hc-delta-ico)
            > .hdd-hc-drill
       .hdd-hc-warn > .hdd-hc-warn-line(.is-dim) > .hdd-hc-warn-ico + 文本
       .hdd-hc-queue
         .hdd-hc-queue-top
           .hdd-hc-queue-titlerow > .hdd-hc-queue-title + .hdd-hc-queue-count
           .hdd-hc-sevbar > .hdd-hc-sevseg.is-<sev>
           .hdd-hc-queue-legend > .hdd-hc-legend.is-<sev> + .hdd-hc-chip.is-link
           .hdd-hc-pager > .hdd-hc-page-btn + .hdd-hc-page-label + .hdd-hc-page-btn
         .hdd-hc-groups
           .hdd-hc-group.is-<key>(.is-open)
             .hdd-hc-group-head > .hdd-hc-group-dot + .hdd-hc-group-name + .hdd-hc-group-count
                                  + .hdd-hc-group-mix > .hdd-hc-chip.is-<sev> + .hdd-hc-group-chev + .hdd-hc-group-drill
             .hdd-hc-group-body
               .hdd-hc-filegroup > .hdd-hc-file > .hdd-hc-file-icon + .hdd-hc-file-path + .hdd-hc-file-count
                                 > .hdd-hc-task.is-<sev> > .hdd-hc-task-rail
                                                       + .hdd-hc-task-main > .hdd-hc-task-title
                                                                           + .hdd-hc-task-meta > .hdd-hc-task-kind + .hdd-hc-task-line
                                                       + .hdd-hc-task-go
               .hdd-hc-more.is-link
       .hdd-hc-fixed > .hdd-hc-fixed-head > .hdd-hc-fixed-title + .hdd-hc-fixed-toggle
                     > .hdd-hc-fixed-list > .hdd-hc-fixed-line
     指标口径：五项指标各算「分子 / 分母」比率，不做总分（真实插件口径）。 */
  PV.register("03", "health-center", {
    name: "体检中心", group: "健康", rootCls: "hdd-hc",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const t = D.totals(data);

      /* ── 五项指标（分子/分母 → 比率；分母 0 时标 is-na）── */
      const METRIC = [
        { key: "duplicate", label: "重复率", icon: "layers", num: t.dups, den: t.headings },
        { key: "dangling-anchor", label: "悬空锚点率", icon: "link-2", num: t.broken, den: Math.max(1, t.headings) },
        { key: "invalid-link", label: "无效链接率", icon: "search-x", num: 3, den: Math.max(1, t.notes * 2) },
        { key: "structure", label: "结构问题率", icon: "triangle-alert", num: 5, den: Math.max(1, t.notes) },
        { key: "low-score", label: "低分章节率", icon: "star", num: 2, den: Math.max(1, t.headings) }
      ];
      const KIND = {
        "dup-heading": "重复标题", "dangling-anchor": "悬空锚点", "invalid-link": "无效链接",
        "struct-empty": "空章节", "struct-level-skip": "层级跳级", "struct-too-deep": "嵌套过深", "low-score": "低分章节"
      };
      const SEV = { high: "高", medium: "中", low: "低" };
      const SEV_ORDER = ["high", "medium", "low"];

      /* ── 队列条目（确定性合成：按数据集顺序取标题）── */
      const issues = [];
      const kinds = ["dup-heading", "dangling-anchor", "invalid-link", "struct-empty", "struct-level-skip", "struct-too-deep", "low-score"];
      data.slice(0, 14).forEach(function (n, i) {
        const kind = kinds[i % kinds.length];
        const sev = kind === "dangling-anchor" ? "high" : (kind === "invalid-link" || kind === "low-score" ? "low" : "medium");
        const hd = (n.headings && n.headings[0]) || { text: n.title, line: 1 };
        issues.push({
          kind: kind, severity: sev, file: n.path, line: hd.line || 1,
          title: hd.text, stock: 3 + (i % 4), added: i % 3 === 0 ? 1 : 0, delta: i % 2 === 0 ? 1 : -1
        });
      });
      const counts = { high: 0, medium: 0, low: 0 };
      issues.forEach(function (i) { counts[i.severity]++; });
      const total = issues.length;

      /* ── 头部卡（hero 档）── */
      p.headerCard(mount, {
        layout: "hero", icon: "activity", title: "体检中心",
        summary: { text: "上次体检 2026-12-09 14:20 · 历史 3 次" + (total ? " · 共 " + total + " 条待处理" : "") },
        buildActions: function (acts) {
          acts.appendChild(btn("hdd-hc-run mod-cta", "重新体检"));
          const ex = btn("hdd-hc-run is-export", "导出报告");
          ex.title = "把这次体检结果写成一篇带 frontmatter 的笔记，可用 Bases 按属性查询 / 追踪趋势";
          acts.appendChild(ex);
        },
        afterHead: function (foot) {
          if (!total) return;
          const strip = div("hdd-hc-strip");
          [["待处理", total, ""], ["高", counts.high, "is-high"], ["中", counts.medium, "is-mid"], ["低", counts.low, "is-low"]].forEach(function (c) {
            const cell = div(c[2] ? "hdd-hc-cell " + c[2] : "hdd-hc-cell");
            cell.appendChild(h("b", "", String(c[1])));
            cell.appendChild(span("", c[0]));
            strip.appendChild(cell);
          });
          foot.appendChild(strip);
        }
      });

      if (!total) {
        const box = div("hdd-hc-empty");
        box.appendChild(div("hdd-hc-empty-title", "五项指标，一次扫完"));
        box.appendChild(div("hdd-hc-empty-line", "重复率 · 悬空锚点率 · 无效链接率 · 结构问题率 · 低分章节率"));
        box.appendChild(div("hdd-hc-empty-line is-dim", "只读扫描，不改任何笔记；每项单独给分子 / 分母，不做总分。"));
        box.appendChild(btn("hdd-hc-empty-cta mod-cta", "开始体检"));
        mount.appendChild(box);
        return;
      }

      /* ── 指标卡（.hdd-hc-metrics）── */
      const grid = div("hdd-hc-metrics");
      METRIC.forEach(function (m, idx) {
        const ratio = m.den > 0 ? m.num / m.den : 0;
        const card = div("hdd-hc-metric" + (idx === 0 ? " is-active" : "") + (m.den === 0 ? " is-na" : ""));
        card.setAttribute("title", m.label + "：" + m.num + " / " + m.den);
        const mark = div("hdd-hc-metric-mark"); mark.innerHTML = ic(m.icon);
        card.appendChild(mark);
        card.appendChild(div("hdd-hc-metric-label", m.label));
        card.appendChild(div("hdd-hc-metric-value", (ratio * 100).toFixed(1) + "%"));
        card.appendChild(div("hdd-hc-metric-ratio", m.den > 0 ? m.num + " / " + m.den : "分母为 0（无可统计对象）"));
        const chips = div("hdd-hc-metric-chips");
        chips.appendChild(span("hdd-hc-chip", "存量 " + (m.num + 2)));
        chips.appendChild(span("hdd-hc-chip" + (m.num > 0 ? " is-add" : ""), "新增 " + m.num));
        const dchip = span("hdd-hc-chip is-delta" + (m.num > 0 ? " is-up" : " is-down"));
        const dico = span("hdd-hc-delta-ico"); dico.innerHTML = ic(m.num > 0 ? "arrow-up" : "arrow-down");
        dchip.appendChild(dico);
        dchip.appendChild(span("", m.num > 0 ? "+1" : "-1"));
        chips.appendChild(dchip);
        card.appendChild(chips);
        const drill = span("hdd-hc-drill", "看队列 ›");
        card.appendChild(drill);
        grid.appendChild(card);
      });
      mount.appendChild(grid);

      /* ── 告警条 ── */
      const warn = div("hdd-hc-warn");
      const wl = div("hdd-hc-warn-line");
      const wico = span("hdd-hc-warn-ico"); wico.innerHTML = ic("alert-triangle");
      wl.appendChild(wico);
      wl.appendChild(span("", "有 " + counts.high + " 条高严重度问题：悬空锚点会让 [[笔记#标题]] 直接跳不到目标。"));
      warn.appendChild(wl);
      warn.appendChild(div("hdd-hc-warn-line is-dim", "点指标卡可只看那一类；队列按严重度排序，一页最多两类。"));
      mount.appendChild(warn);

      /* ── 队列 ── */
      const queue = div("hdd-hc-queue");
      const top = div("hdd-hc-queue-top");
      const titleRow = div("hdd-hc-queue-titlerow");
      titleRow.appendChild(div("hdd-hc-queue-title", "待处理"));
      titleRow.appendChild(div("hdd-hc-queue-count", String(total)));
      top.appendChild(titleRow);

      const sevbar = div("hdd-hc-sevbar");
      SEV_ORDER.forEach(function (sv) {
        if (!counts[sv]) return;
        const seg = span("hdd-hc-sevseg is-" + sv);
        seg.style.flex = String(counts[sv]);
        sevbar.appendChild(seg);
      });
      top.appendChild(sevbar);

      const legend = div("hdd-hc-queue-legend");
      SEV_ORDER.forEach(function (sv) {
        if (!counts[sv]) return;
        legend.appendChild(span("hdd-hc-legend is-" + sv, SEV[sv] + " " + counts[sv]));
      });
      legend.appendChild(span("hdd-hc-chip is-link", "看全部指标"));
      top.appendChild(legend);

      const pager = div("hdd-hc-pager");
      pager.appendChild(span("hdd-hc-page-btn", "‹"));
      pager.appendChild(span("hdd-hc-page-label", "第 1 / 3 页 · 每页 2 类"));
      pager.appendChild(span("hdd-hc-page-btn", "›"));
      top.appendChild(pager);
      queue.appendChild(top);

      const groups = div("hdd-hc-groups");
      ["dup-heading", "dangling-anchor"].forEach(function (key, gi) {
        const list = issues.filter(function (i) { return i.kind === key; });
        if (!list.length) return;
        const open = gi === 0;
        const g = div("hdd-hc-group is-" + key + (open ? " is-open" : ""));
        const head = div("hdd-hc-group-head");
        head.appendChild(span("hdd-hc-group-dot"));
        head.appendChild(span("hdd-hc-group-name", KIND[key]));
        head.appendChild(span("hdd-hc-group-count", String(list.length)));
        const mix = span("hdd-hc-group-mix");
        const bySev = { high: 0, medium: 0, low: 0 };
        list.forEach(function (i) { bySev[i.severity]++; });
        SEV_ORDER.forEach(function (sv) {
          if (bySev[sv] > 0) mix.appendChild(span("hdd-hc-chip is-" + sv, SEV[sv] + " " + bySev[sv]));
        });
        head.appendChild(mix);
        head.appendChild(span("hdd-hc-group-chev", open ? "收起" : "展开"));
        head.appendChild(span("hdd-hc-group-drill", "去处理 ›"));
        g.appendChild(head);

        if (open) {
          const body = div("hdd-hc-group-body");
          const byFile = {};
          list.forEach(function (i) { (byFile[i.file] = byFile[i.file] || []).push(i); });
          Object.keys(byFile).slice(0, 3).forEach(function (file) {
            const fg = div("hdd-hc-filegroup");
            const fh = div("hdd-hc-file");
            fh.setAttribute("title", file);
            const fico = span("hdd-hc-file-icon"); fico.innerHTML = ic("file-text");
            fh.appendChild(fico);
            fh.appendChild(span("hdd-hc-file-path", file));
            fh.appendChild(span("hdd-hc-file-count", byFile[file].length + " 处"));
            fg.appendChild(fh);
            byFile[file].slice(0, 3).forEach(function (it) {
              const row = div("hdd-hc-task is-" + it.severity);
              row.appendChild(span("hdd-hc-task-rail"));
              const main = div("hdd-hc-task-main");
              main.appendChild(div("hdd-hc-task-title", it.title));
              const meta = div("hdd-hc-task-meta");
              meta.appendChild(span("hdd-hc-task-kind", KIND[it.kind]));
              meta.appendChild(span("hdd-hc-task-line", "第 " + it.line + " 行"));
              main.appendChild(meta);
              row.appendChild(main);
              const go = span("hdd-hc-task-go"); go.innerHTML = ic("arrow-up-right");
              row.appendChild(go);
              fg.appendChild(row);
            });
            body.appendChild(fg);
          });
          if (list.length > 6) body.appendChild(div("hdd-hc-more is-link", "展开本类其余 " + (list.length - 6) + " 条"));
          g.appendChild(body);
        }
        groups.appendChild(g);
      });
      queue.appendChild(groups);
      mount.appendChild(queue);

      /* ── 已修复清单（折叠态）── */
      const fixed = div("hdd-hc-fixed");
      const fhead = div("hdd-hc-fixed-head");
      fhead.appendChild(span("hdd-hc-fixed-title", "已修复 4 条（上次体检里本次没再出现）"));
      fhead.appendChild(span("hdd-hc-fixed-toggle", "展开"));
      fixed.appendChild(fhead);
      mount.appendChild(fixed);
    }
  });

  /* ═════════ 6. 无意义链接 ═════════
     DOM 逐字对齐 src/meaningless-link-view.ts（renderHeader / renderGroup / renderCard / renderFooter）：
     .so-root
       .hd-hcard.so-headcard > .hd-hcard-head（unlink 图标 / 「无意义链接」/ 摘要 / 重新扫描 + 标题锚点 / ⋯）
                              > .hd-hcard-body.lh-headbody > .lh-headbody-inner > .lh-desc + .lh-status-row > input.lh-filter
       .so-body
         .so-group[data-tone=<kind>] > .so-group__head（.lh-caret + .so-group__title + .so-group__hint + .so-group__count + .so-group__bulk）
                                     > .so-group__body
                                         > .hd-card.is-<kind>[data-layout=stacked][data-density=tight][data-interactive]
                                             > .hd-card__head > .so-loc（.so-loc__name + .so-loc__line + .ml-loc-cta）
                                                             + label.lh-check（input + .lh-check-text「修复」）或 span.so-group__hint「需人工」
                                                             + button.lh-card-ignore「忽略」
                                             > .hd-card__body > .so-row（pill「现在」+ span.so-old）
                                                              > .so-row（pill「改成」+ span.so-new 或 .so-new.is-none）
                                                              > .ml-wiki-hint（仅 wikilink）
                                         > button.so-more
       .so-footer > button.lh-apply.mod-cta + button.so-undo「撤销上一批」+ span.so-footer__hint
     口径：需修 / 无害 / 已忽略 三个数拆开（页码引用默认不列、不计入需修）。 */
  PV.register("03", "meaningless-link", {
    name: "无意义链接", group: "健康", rootCls: "so-root",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;

      const KIND_META = {
        deadlink: { title: "死链（javascript: 等）", hint: "点了没反应，改为纯文字，外观不变", bulk: true },
        pageref: { title: "页码引用（摘录常见）", hint: "通常无需处理；真改就是 [编号]（页码）纯文本", bulk: true },
        suspect: { title: "目标可疑", hint: "目标不是笔记也不是网址，需人工判断", bulk: false },
        emptylabel: { title: "空文字链接", hint: "链接没有可读文字，需人工补文字", bulk: false },
        wikilink: { title: "[[wiki]] 目标不存在", hint: "Obsidian 自己解析不到；只能人工看，不能批量改", bulk: false }
      };
      const ORDER = ["deadlink", "suspect", "emptylabel", "wikilink"]; // pageref 属无害项，默认不列

      /* ── 合成条目（确定性）── */
      const samples = [
        { kind: "deadlink", original: "[返回顶部](javascript:void(0))", suggestion: "返回顶部", reason: "目标是 javascript: 伪协议" },
        { kind: "deadlink", original: "[点击这里](about:blank)", suggestion: "点击这里", reason: "目标是 about:blank" },
        { kind: "suspect", original: "[附录](#fn-3)", suggestion: null, reason: "目标是页内锚点，无法自动判断" },
        { kind: "emptylabel", original: "[](https://example.com/a)", suggestion: null, reason: "链接没有可读文字" },
        { kind: "wikilink", original: "[[不存在的笔记]]", suggestion: null, reason: "Obsidian 解析不到这个目标" },
        { kind: "deadlink", original: "[下载](file:///C:/tmp/a.zip)", suggestion: "下载", reason: "目标是本地文件路径" },
        { kind: "suspect", original: "[第三章](#chapter-3)", suggestion: null, reason: "目标是页内锚点，无法自动判断" }
      ];
      const issues = samples.map(function (s, i) {
        const n = data[i % Math.max(1, data.length)] || { path: "04-边界/空笔记.md", headings: [] };
        const hd = (n.headings && n.headings[0]) || { line: 1 };
        return {
          kind: s.kind, original: s.original, suggestion: s.suggestion, reason: s.reason,
          path: n.path, line: s.kind === "wikilink" ? -1 : (hd.line || 1)
        };
      });
      const needFix = issues.length;
      const harmless = 5, ignored = 2;
      const chosen = issues.filter(function (i) { return i.suggestion !== null; }).length;

      /* ── 头部卡 ── */
      p.headerCard(mount, {
        cls: "so-headcard",
        icon: "unlink",
        title: "无意义链接",
        summary: {
          text: "扫描 " + Math.max(1, data.length) + " 篇 · 需修 " + needFix + " · 无害 " + harmless + " · 已忽略 " + ignored + " · 用时 0.4s",
          title: "死链 / 页码引用 / 空文字链接体检"
        },
        buttons: [
          { label: "重新扫描", icon: "refresh-cw", title: "重新扫描全库链接" },
          { label: "标题锚点", icon: "link-2", title: "打开「标题链接健康度」（[[笔记#标题]] 锚点体检）" }
        ],
        more: [
          { label: "显示页码等无害项", checked: false },
          { label: "管理已忽略（" + ignored + "）" }
        ],
        bodyCls: "lh-headbody",
        buildBody: function (b) {
          const bar = div("lh-headbody-inner");
          bar.appendChild(div("lh-desc", "检查 [文字](目标) 里目标无效的链接。页码 / 卷次引用多为摘录时复制残留，默认算「无害项」、不计入需修。"));
          const row = div("lh-status-row");
          const search = h("input", "lh-filter");
          search.type = "text";
          search.placeholder = "筛选：笔记名 / 链接文字 / 目标…";
          row.appendChild(search);
          bar.appendChild(row);
          b.appendChild(bar);
        }
      });

      const body = div("so-body");
      mount.appendChild(body);
      if (!issues.length) {
        const clean = div("lh-clean");
        const cico = span("lh-clean-ico"); cico.innerHTML = ic("circle-check");
        clean.appendChild(cico);
        clean.appendChild(span("", "没有需要修的链接（另有 " + harmless + " 处页码等无害项，可在「⋯」里打开显示）。"));
        body.appendChild(clean);
      } else {
        ORDER.forEach(function (kind) {
          const items = issues.filter(function (i) { return i.kind === kind; });
          if (!items.length) return;
          const meta = KIND_META[kind];
          const sec = p.groupBox(body, {
            tone: kind, title: meta.title, hint: meta.hint, count: items.length,
            before: function (head) {
              const c = span("lh-caret"); c.innerHTML = ic("chevron-down");
              head.appendChild(c);
            },
            action: meta.bulk ? function (head) { p.groupBulk(head, "全选"); } : null
          });
          const list = p.groupBody(sec);

          items.slice(0, 3).forEach(function (it) {
            const card = p.card(list, { cls: "is-" + it.kind, layout: "stacked", density: "tight", interactive: true });
            card.title = it.reason;

            const head = p.cardHead(card);
            const hasLine = it.line >= 0;
            const loc = div("so-loc");
            loc.title = hasLine ? "打开 " + it.path + " 第 " + (it.line + 1) + " 行" : "打开 " + it.path;
            loc.appendChild(span("so-loc__name", it.path.split("/").pop().replace(/\.md$/, "")));
            if (hasLine) loc.appendChild(span("so-loc__line", "· 第 " + (it.line + 1) + " 行"));
            if (it.kind === "wikilink") loc.appendChild(span("ml-loc-cta", "打开原文"));
            head.appendChild(loc);

            if (it.suggestion !== null) {
              const lab = h("label", "lh-check");
              const cb = h("input", ""); cb.type = "checkbox"; cb.checked = true;
              lab.appendChild(cb);
              lab.appendChild(span("lh-check-text", "修复"));
              head.appendChild(lab);
            } else if (meta.bulk) {
              p.groupHint(head, "需人工");
            }
            const skip = btn("lh-card-ignore", "忽略");
            skip.title = "不再提示这一处（可撤销：头部「⋯ → 管理已忽略」）";
            head.appendChild(skip);

            const cbody = p.cardBody(card);
            const nowRow = p.inspectLine(cbody);
            p.pill(nowRow, { text: "现在", tone: "neutral" });
            const oldEl = span("so-old", it.original);
            oldEl.title = it.original;
            nowRow.appendChild(oldEl);

            const nextRow = p.inspectLine(cbody);
            p.pill(nextRow, { text: "改成", tone: "neutral" });
            if (it.suggestion !== null) {
              nextRow.appendChild(span("so-new", it.suggestion));
            } else {
              nextRow.appendChild(span("so-new is-none", it.kind === "emptylabel" ? "需要人工补文字" : "需要人工判断目标"));
            }

            if (it.kind === "wikilink") {
              cbody.appendChild(div("ml-wiki-hint", "Obsidian 解析不到这个目标：若只是示例 / 占位，点「忽略」；若本该指向某篇笔记，请到原文改 [[ ]] 里的名字。"));
            }
          });

          if (items.length > 3) list.appendChild(btn("so-more", "显示全部 " + items.length + " 条"));
        });
      }

      /* ── 底部动作条 ── */
      const foot = div("so-footer");
      foot.appendChild(btn("lh-apply mod-cta", "应用修复 (" + chosen + ")"));
      foot.appendChild(btn("so-undo", "撤销上一批"));
      foot.appendChild(span("so-footer__hint", "改前自动备份，可整批撤销"));
      mount.appendChild(foot);
    }
  });

  /* ═════════ 7. 链接健康度 ═════════
     DOM 逐字对齐 src/link-health-view.ts：
     .so-root
       .hd-hcard.so-headcard > .hd-hcard-head（图标 link / 标题「链接健康」/ 摘要 / 重新扫描 / 收起）
                              > .hd-hcard-body.lh-headbody > .lh-headbody-inner
                                  > .lh-strip > .lh-cell(.is-renamed/.is-ambiguous/.is-lost) > b + span
                                  > .lh-explain > .lh-desc + .lh-explain-rules > span.lh-rule
                                  > .lh-status-row > label.lh-status-label + select.dropdown.lh-status-select
                                  > input.lh-filter
       .so-group[data-tone] > .so-group__head（.lh-caret + .lh-gdot.is-* + .so-group__title + .so-group__hint + .so-group__count + .so-group__bulk）
                            > .so-group__body
                                > .hd-card.is-<status>[data-layout=stacked][data-density=tight][data-interactive]
                                    > .hd-card__head > .so-loc（.so-loc__name + .so-loc__line）+ 控件（.lh-check / .lh-manual / select.lh-select）
                                    > .hd-card__body > .so-row（pill「旧」+ .so-old > .lh-diff-same/.lh-diff-hit）
                                                     > .so-row（pill「新」+ .so-new 或 .so-new.is-none）
                                    > .lh-reason(.is-open) > button.lh-reason-toggle + span.lh-reason-text
                                > button.so-more
       .so-footer > button.lh-apply.mod-cta + span.so-footer__hint
     数据为演示用合成（真实口径来自扫描结果），但三种状态与行内 diff 都铺到了。 */
  PV.register("03", "link-health", {
    name: "链接健康度", group: "健康", rootCls: "so-root",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;

      /* ── 合成问题清单（确定性：只依赖数据集顺序）── */
      const GROUPS = [
        { status: "renamed", title: "疑似改名", hint: "标题变了，可一键修复", bulk: true },
        { status: "ambiguous", title: "多个候选", hint: "有多个相似，请选一个", bulk: false },
        { status: "lost", title: "未找到候选", hint: "目标笔记里没有相近标题", bulk: false }
      ];
      const issues = [];
      data.slice(0, 12).forEach(function (n, i) {
        const hs = n.headings || [];
        const anchor = hs.length ? hs[Math.min(1, hs.length - 1)].text : n.title;
        const status = i % 3 === 0 ? "renamed" : (i % 3 === 1 ? "ambiguous" : "lost");
        const cand = hs.length > 1 ? hs[Math.min(2, hs.length - 1)].text : (n.title + "（修订）");
        issues.push({
          status: status,
          sourcePath: n.path,
          line: (hs[0] && hs[0].line) || 1,
          anchor: anchor,
          targetPath: "05-常规/" + (n.book || n.name) + ".md",
          candidates: status === "lost" ? [] :
            (status === "ambiguous"
              ? [{ heading: cand, line: 12 }, { heading: cand + "（二稿）", line: 48 }, { heading: anchor, line: 96 }]
              : [{ heading: cand, line: 12 }]),
          reason: status === "renamed" ? "目标笔记里只有一个标题与旧锚点相似度 ≥ 92%"
            : (status === "ambiguous" ? "有 3 个标题都相似，插件不替你决定" : "目标笔记里没有相似度 ≥ 85% 的标题"),
          original: "[[" + (n.book || n.name) + "#" + anchor + "]]",
          chosen: status === "renamed" && i % 2 === 0 ? cand : null
        });
      });

      /* 行内 diff：只亮变化段（对齐 diffSegments 的口径） */
      function diff(oldText, newText) {
        const a = Array.from(oldText || ""), b = Array.from(newText || "");
        let s = 0;
        while (s < a.length && s < b.length && a[s] === b[s]) s++;
        let ea = a.length, eb = b.length;
        while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
        return {
          oldSame: a.slice(0, s).join(""), oldChanged: a.slice(s, ea).join(""),
          newSame: b.slice(0, s).join(""), newChanged: b.slice(s, eb).join(""),
          tail: a.slice(ea).join("")
        };
      }
      function paint(host, same, changed, tail) {
        if (same) host.appendChild(span("lh-diff-same", same));
        if (changed) host.appendChild(span("lh-diff-hit", changed));
        if (tail) host.appendChild(span("lh-diff-same", tail));
      }

      const renamedN = issues.filter(function (i) { return i.status === "renamed"; }).length;
      const ambiguousN = issues.filter(function (i) { return i.status === "ambiguous"; }).length;
      const lostN = issues.filter(function (i) { return i.status === "lost"; }).length;
      const chosenN = issues.filter(function (i) { return !!i.chosen; }).length;
      const filesN = new Set(issues.map(function (i) { return i.sourcePath; })).size;

      /* ── 头部卡 ── */
      p.headerCard(mount, {
        cls: "so-headcard",
        icon: "link",
        title: "链接健康",
        summary: {
          text: issues.length
            ? chosenN + "/" + issues.length + " 已纳入 · 影响 " + filesN + " 篇 · 自动可修 " + renamedN
            : "尚未扫描",
          title: "检查全库 [[笔记#标题]] 链接是否还能对上目标笔记的真实标题"
        },
        buttons: [{ label: "重新扫描", icon: "refresh-cw", title: "重新扫描全库锚点链接" }],
        bodyCls: "lh-headbody",
        buildBody: function (b) {
          const bar = div("lh-headbody-inner");
          if (issues.length) {
            const strip = div("lh-strip");
            const cell = function (n, label, cls) {
              const c = div(cls ? "lh-cell " + cls : "lh-cell");
              c.appendChild(h("b", "", String(n)));
              c.appendChild(span("", label));
              strip.appendChild(c);
            };
            cell(issues.length, "待处理");
            cell(renamedN, "疑似改名", "is-renamed");
            cell(ambiguousN, "多个候选", "is-ambiguous");
            cell(lostN, "未找到", "is-lost");
            bar.appendChild(strip);
          }

          const ex = div("lh-explain");
          ex.appendChild(div("lh-desc", "查全库 [[笔记#标题]] 里的标题锚点还能不能对上目标笔记的真实标题。只读，不改任何笔记。"));
          const rules = div("lh-explain-rules");
          [["一个且很像 → 疑似改名", "目标笔记里只有一个标题与旧锚点相似度 ≥ 92%，且长度差不超过 1.6 倍"],
           ["多个或不够自信 → 多个候选", "同名标题重复、有多个都挺像、相似度没到 92%、或长度差超过 1.6 倍 → 一律交你指定"],
           ["一个都不像 → 完全丢失", "目标笔记里没有相似度 ≥ 85% 的标题；锚点短于 4 字时不做模糊匹配"]].forEach(function (r) {
            const chip = span("lh-rule", r[0]);
            chip.setAttribute("aria-label", r[1]);
            rules.appendChild(chip);
          });
          ex.appendChild(rules);
          bar.appendChild(ex);

          if (issues.length) {
            const statusRow = div("lh-status-row");
            statusRow.appendChild(h("label", "lh-status-label", "状态"));
            const sel = h("select", "dropdown lh-status-select");
            sel.setAttribute("aria-label", "按状态筛选");
            [["all", "全部", issues.length]].concat(GROUPS.map(function (g) {
              return [g.status, g.title, issues.filter(function (i) { return i.status === g.status; }).length];
            })).forEach(function (e) {
              const o = h("option", "", e[1] + "（" + e[2] + "）");
              o.value = e[0];
              sel.appendChild(o);
            });
            statusRow.appendChild(sel);
            bar.appendChild(statusRow);

            const filter = h("input", "lh-filter");
            filter.type = "text";
            filter.placeholder = "筛选：笔记名 / 锚点 / 新标题…";
            bar.appendChild(filter);
          }
          b.appendChild(bar);
        }
      });

      /* ── 分组 + 卡片 ── */
      const body = div("so-body");
      mount.appendChild(body);
      if (!issues.length) {
        p.emptyState(body, { icon: "link", title: "尚未扫描", desc: "点「重新扫描」检查全库锚点链接。", action: { label: "重新扫描" } });
        return;
      }

      GROUPS.forEach(function (g) {
        const items = issues.filter(function (i) { return i.status === g.status; });
        if (!items.length) return;
        const sec = p.groupBox(body, {
          tone: g.status, title: g.title, hint: g.hint, count: items.length,
          before: function (head) {
            const caret = span("lh-caret"); caret.innerHTML = ic("chevron-down");
            head.appendChild(caret);
            head.appendChild(span("lh-gdot is-" + g.status));
          },
          action: g.bulk ? function (head) { p.groupBulk(head, "全选修复"); } : null
        });
        const list = p.groupBody(sec);

        items.slice(0, 4).forEach(function (it) {
          const card = p.card(list, { cls: "is-" + it.status, layout: "stacked", density: "tight", interactive: true });
          card.title = it.original;

          const head = p.cardHead(card);
          const loc = div("so-loc");
          loc.title = "打开源笔记并定位到第 " + it.line + " 行：" + it.sourcePath;
          loc.appendChild(span("so-loc__name", it.sourcePath.split("/").pop().replace(/\.md$/, "")));
          loc.appendChild(span("so-loc__line", "· 第 " + it.line + " 行"));
          head.appendChild(loc);

          /* 控件：renamed=勾选纳入；lost=手动指认按钮；ambiguous=候选下拉 */
          if (it.status === "renamed") {
            const lab = h("label", "lh-check");
            const cb = h("input", ""); cb.type = "checkbox"; cb.checked = !!it.chosen;
            lab.appendChild(cb);
            lab.appendChild(span("lh-check-text", "纳入修复"));
            head.appendChild(lab);
          } else if (it.status === "lost") {
            const b = btn("lh-manual", null);
            b.innerHTML = ic("crosshair");
            b.appendChild(span("", "手动指认目标标题"));
            head.appendChild(b);
          } else {
            const sel = h("select", "lh-select dropdown");
            const o0 = h("option", "", "不修复（保持原样）"); o0.value = "";
            sel.appendChild(o0);
            it.candidates.forEach(function (c) {
              const o = h("option", "", c.heading + "（第 " + c.line + " 行）");
              o.value = c.heading;
              sel.appendChild(o);
            });
            head.appendChild(sel);
          }

          const cbody = p.cardBody(card);
          const cand = it.candidates[0];
          const seg = diff(it.anchor, it.status === "lost" ? "" : (cand ? cand.heading : ""));

          const oldRow = p.inspectLine(cbody);
          p.pill(oldRow, { text: "旧", tone: "neutral" });
          const oldEl = div("so-old");
          oldEl.title = "当前链接里的标题锚点";
          paint(oldEl, seg.oldSame, seg.oldChanged, seg.tail);
          oldRow.appendChild(oldEl);

          const newRow = p.inspectLine(cbody);
          p.pill(newRow, { text: "新", tone: "neutral" });
          if (it.status === "lost") {
            newRow.appendChild(span("so-new is-none", "未找到相近标题"));
          } else {
            const newEl = div("so-new");
            newEl.title = "点击跳转到目标笔记的该标题";
            paint(newEl, seg.newSame, seg.newChanged, seg.tail);
            newRow.appendChild(newEl);
          }

          const why = div("lh-reason" + (it.status === "renamed" ? "" : " is-open"));
          const toggle = btn("lh-reason-toggle", "判据 ⓘ");
          toggle.title = "展开 / 折叠这条判定的依据";
          why.appendChild(toggle);
          why.appendChild(span("lh-reason-text", it.reason));
          card.appendChild(why);
        });

        if (items.length > 4) {
          list.appendChild(btn("so-more", "显示全部 " + items.length + " 条"));
        }
      });

      /* ── 底部动作条 ── */
      const foot = div("so-footer");
      foot.appendChild(btn("lh-apply mod-cta", "修复选中项 (" + chosenN + ")"));
      foot.appendChild(span("so-footer__hint", "只改标题文字，路径和别名不受影响"));
      mount.appendChild(foot);
    }
  });

  /* ═════════ 8. 链接体检（合并外壳）═════════
     DOM 逐字对齐 src/link-checkup-view.ts：它**只是外壳**，两个页签各自把
     LinkHealthView / MeaninglessLinkView 挂进 .lk-panel（同一份数据、同一套样式）。
     .lk-root
       .lk-tabs[role=tablist][data-active=<key>]
         button.lk-tab[role=tab][title][aria-label](.is-active)[aria-selected] > .lk-tab-label + .lk-tab-count
       .lk-body
         .lk-panel[role=tabpanel](.is-active) > 内层视图根（.so-root …）
     预览里内层视图直接复用本文件已注册的 link-health / meaningless-link 渲染器，
     所以外壳与内层一定同源，不会各画一套。 */
  PV.register("03", "link-checkup", {
    name: "链接体检", group: "健康", rootCls: "lk-root",
    render: function (mount, ctx) {
      const TABS = [
        { key: "title", label: "标题链接", hint: "写了 [[笔记#标题]]，但目标笔记里没有这个标题（可一键重链接）", view: "link-health", count: 12 },
        { key: "meaningless", label: "无意义链接", hint: "死链 / 页码引用 / 空文字链接（可批量修、可忽略）", view: "meaningless-link", count: 7 }
      ];
      const active = TABS[0].key;

      const tabs = div("lk-tabs");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "选择要检查的链接类型");
      tabs.setAttribute("data-active", active);
      TABS.forEach(function (t) {
        const chip = btn("lk-tab" + (t.key === active ? " is-active" : ""), null);
        chip.setAttribute("role", "tab");
        chip.setAttribute("title", t.hint);
        chip.setAttribute("aria-label", t.label + "：" + t.hint);
        chip.setAttribute("aria-selected", String(t.key === active));
        chip.appendChild(span("lk-tab-label", t.label));
        chip.appendChild(span("lk-tab-count", String(t.count)));
        tabs.appendChild(chip);
      });
      mount.appendChild(tabs);

      const body = div("lk-body");
      mount.appendChild(body);

      TABS.forEach(function (t) {
        const panel = div("lk-panel" + (t.key === active ? " is-active" : ""));
        panel.setAttribute("role", "tabpanel");
        /* 内层视图的根类由它自己加在 contentEl 上；这里 panel 不是 contentEl，
           所以手动补一个带根类的宿主，等价于真实挂载后的 DOM。 */
        const inner = div("view-content so-root");
        panel.appendChild(inner);
        const v = (PV.views["03"] || []).find(function (x) { return x.id === t.view; });
        if (v) {
          try { v.render(inner, ctx); }
          catch (e) {
            panel.innerHTML = "";
            panel.appendChild(div("lh-hint", "这个页签没能加载。可以用原来的独立视图查看，数据是同一份。"));
          }
        }
        body.appendChild(panel);
      });
    }
  });

  /* ═════════ 9. 收藏面板（书签）═════════ */
  PV.register("03", "bookmark", {
    name: "收藏面板", group: "大纲", rootCls: "hdbm-root",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const host = div("hdbm-headcard");
      const header = div("hdbm-header");
      const titleRow = div("hdbm-title-row");
      const titleWrap = div("hdbm-title-wrap");
      const ti = span("hdbm-title-icon"); ti.innerHTML = ic("bookmark");
      titleWrap.appendChild(ti);
      titleWrap.appendChild(span("hdbm-title", "收藏"));
      titleWrap.appendChild(span("hdbm-title-count", String(data.length)));
      titleRow.appendChild(titleWrap);
      const acts = div("hdbm-problem-acts");
      ["maximize-2", "minimize-2", "more-horizontal"].forEach(function (n) {
        const b = btn("hdbm-icon-btn", null, { "aria-label": n });
        b.innerHTML = ic(n);
        acts.appendChild(b);
      });
      titleRow.appendChild(acts);
      header.appendChild(titleRow);

      const sortRow = div("hdbm-sort-row");
      const sortLabel = span("hdbm-sort-label", "排序");
      sortRow.appendChild(sortLabel);
      const sortSel = h("select", "hdbm-sort-select dropdown");
      ["按时间", "按名称", "按字数"].forEach(function (x) { sortSel.appendChild(h("option", "", x)); });
      sortRow.appendChild(sortSel);
      const sortBtn = btn("hdbm-sort-btn", null, { "aria-label": "切换升降序" });
      sortBtn.innerHTML = ic("arrow-up-down");
      sortRow.appendChild(sortBtn);
      header.appendChild(sortRow);

      const search = div("hdbm-search");
      const sico = span("hdbm-search-icon"); sico.innerHTML = ic("search");
      search.appendChild(sico);
      const input = h("input", "hdbm-search-input");
      input.type = "text"; input.placeholder = "搜索收藏…";
      search.appendChild(input);
      const clear = span("hdbm-search-clear"); clear.innerHTML = ic("x");
      search.appendChild(clear);
      header.appendChild(search);
      host.appendChild(header);
      mount.appendChild(host);

      const problems = div("hdbm-problems");
      const ph = div("hdbm-problems-head");
      const pi = span("hdbm-problems-icon"); pi.innerHTML = ic("alert-triangle");
      ph.appendChild(pi);
      ph.appendChild(span("hdbm-problems-title", "3 个收藏的目标文件已不存在"));
      const pt = span("hdbm-problems-toggle"); pt.innerHTML = ic("chevron-down");
      ph.appendChild(pt);
      problems.appendChild(ph);
      const plist = div("hdbm-problem-item");
      plist.appendChild(div("hdbm-problem-title", "《【地区主义】地区主义的形成与演进》"));
      const pmeta = div("hdbm-problem-meta");
      pmeta.appendChild(span("", "05-常规/副本-1/…"));
      plist.appendChild(pmeta);
      problems.appendChild(plist);
      mount.appendChild(problems);

      const list = div("hdbm-list");
      mount.appendChild(list);
      if (!data.length) { p.emptyState(list, { icon: "bookmark", title: "还没有收藏", desc: "把光标放到标题行 → 右键「收藏此大纲」。", action: { label: "收藏当前光标处" } }); return; }

      const grp = div("hdbm-node hdbm-group");
      const gh = div("hdbm-item-main");
      gh.appendChild(span("hdbm-group-icon", ""));
      gh.firstChild.innerHTML = ic("folder");
      gh.appendChild(span("hdbm-group-title", "01-长大纲"));
      gh.appendChild(span("hdbm-count", "2"));
      grp.appendChild(gh);
      list.appendChild(grp);

      data.slice(0, 8).forEach(function (n) {
        const row = div("hdbm-node hdbm-item");
        const main = div("hdbm-item-main");
        const trow = div("hdbm-title-row");
        trow.appendChild(span("hdbm-item-title", n.title));
        main.appendChild(trow);
        const badges = div("hdbm-badges");
        if (n.dup) p.badge(badges, { text: "同名 " + n.dup + " 条", tone: "dup", cls: "hdbm-badge is-clickable" });
        if (n.starred) p.badge(badges, { text: "★", tone: "neutral", cls: "hdbm-badge" });
        if (n.kind === "edge") p.badge(badges, { text: "边界", tone: "faint", cls: "hdbm-badge" });
        main.appendChild(badges);
        row.appendChild(main);
        const sub = div("hdbm-item-sub");
        sub.appendChild(span("hdbm-sub-dot", "·"));
        sub.appendChild(span("hdbm-sub-loc", n.path));
        sub.appendChild(span("hdbm-sub-dot", "·"));
        sub.appendChild(span("hdbm-sub-time", n.mtime));
        sub.appendChild(span("hdbm-sub-dot", "·"));
        sub.appendChild(span("hdbm-sub-words", num(n.words) + " 字"));
        row.appendChild(sub);
        list.appendChild(row);
      });

      const bar = div("hdbm-select-bar");
      bar.appendChild(span("hdbm-select-count", "已选 0 项"));
      bar.appendChild(btn("hdbm-select-btn", "全选"));
      bar.appendChild(btn("hdbm-select-btn is-danger", "删除"));
      mount.appendChild(bar);
    }
  });

  /* ═════════ 10. 任务板 ═════════ */
  PV.register("03", "task", {
    name: "任务板", group: "大纲", rootCls: "hd-task-board",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const t = D.totals(data);
      p.headerCard(mount, {
        title: "任务板", icon: "clipboard-list", card: true,
        summary: { text: "待处理 5 · 进行中 2 · 已完成 9" },
        buttons: [{ label: "新建任务", primary: true }],
        more: true,
        buildBody: function (body) {
          const trend = div("hd-task-board-trend");
          const label = span("hd-task-trend-label", "近 7 天");
          trend.appendChild(label);
          const bars = div("hd-task-trend-bars");
          [3, 5, 2, 8, 6, 4, 7].forEach(function (v) {
            const b = div("hd-task-trend-bar");
            b.style.height = (v * 6) + "px";
            bars.appendChild(b);
          });
          trend.appendChild(bars);
          body.appendChild(trend);
        }
      });
      const controls = div("hd-task-board-controls");
      const st = h("select", "hd-select hd-task-status-select dropdown");
      ["全部状态", "待处理", "进行中", "已完成"].forEach(function (x) { st.appendChild(h("option", "", x)); });
      controls.appendChild(st);
      controls.appendChild(btn("hd-task-board-btn", "批量"));
      controls.appendChild(btn("hd-task-board-btn hd-task-board-btn-danger", "清理"));
      mount.appendChild(controls);

      const list = div("hd-task-board-list");
      mount.appendChild(list);
      if (!data.length) { p.emptyState(list, { icon: "clipboard-list", title: "还没有任务", desc: "在笔记里写 - [ ] 待办，就会出现在这里。", action: { label: "怎么创建" } }); return; }
      const statuses = ["todo", "doing", "done", "todo", "todo"];
      data.slice(0, 5).forEach(function (n, i) {
        const card = div("hd-task-card hd-task-card-" + statuses[i]);
        const head = div("hd-task-card-head");
        head.appendChild(span("hd-task-status", ""));
        head.appendChild(span("hd-task-status-label", ["待处理", "进行中", "已完成", "待处理", "待处理"][i]));
        head.appendChild(span("hd-task-card-title", n.title));
        card.appendChild(head);
        const meta = div("hd-task-card-meta");
        meta.appendChild(span("hd-task-meta-item", n.path));
        meta.appendChild(span("hd-task-meta-item", "L" + (n.headings[0] ? n.headings[0].line : 1)));
        card.appendChild(meta);
        const note = div("hd-task-card-note");
        const ni = span("hd-task-note-icon"); ni.innerHTML = ic("message-square");
        note.appendChild(ni);
        note.appendChild(span("", "（无备注）"));
        card.appendChild(note);
        const acts = div("hd-task-card-actions");
        acts.appendChild(btn("hd-task-btn", "完成"));
        acts.appendChild(btn("hd-task-btn hd-task-btn-diff", "差异"));
        const more = btn("hd-task-btn hd-task-btn-more", null, { "aria-label": "更多" });
        more.innerHTML = ic("more-horizontal");
        acts.appendChild(more);
        card.appendChild(acts);
        const times = div("hd-task-card-times");
        times.appendChild(span("hd-task-card-time", n.mtime));
        card.appendChild(times);
        list.appendChild(card);
      });
      const foot = div("hd-task-board-footer");
      foot.appendChild(span("hd-task-board-count", "共 " + t.notes + " 篇被扫描"));
      mount.appendChild(foot);
    }
  });

  /* ═════════ 11. 字数统计 ═════════ */
  PV.register("03", "word-count", {
    name: "字数统计", group: "统计", rootCls: "hd-wc",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const t = D.totals(data);
      const headcard = div("wc-headcard");
      p.headerCard(headcard, {
        title: "字数统计", icon: "bar-chart-3", cls: "wc-headcard-inner",
        summary: { text: num(t.words) + " 字 · " + t.notes + " 篇" },
        buttons: [{ icon: "maximize-2", title: "全部展开" }],
        more: true
      });
      mount.appendChild(headcard);

      const toolbar = div("word-count-toolbar");
      const segBox = div("ds-seg ds-seg--dual");
      ["本文档", "整个仓库"].forEach(function (x, i) {
        const it = span("ds-seg__item" + (i === 0 ? " is-active" : ""), x);
        segBox.appendChild(it);
      });
      toolbar.appendChild(segBox);
      const scope = div("word-count-scope");
      scope.appendChild(span("word-count-scope-label", "范围"));
      const sb = btn("word-count-scope-btn", "当前文件");
      scope.appendChild(sb);
      toolbar.appendChild(scope);
      const srow = div("word-count-search-row");
      const swrap = div("word-count-search-wrap");
      const sico = span("word-count-search-icon"); sico.innerHTML = ic("search");
      swrap.appendChild(sico);
      const input = h("input", "word-count-search-input");
      input.type = "text"; input.placeholder = "搜索标题…";
      swrap.appendChild(input);
      srow.appendChild(swrap);
      toolbar.appendChild(srow);
      mount.appendChild(toolbar);

      const total = div("hd-total");
      total.appendChild(span("hd-total-k", "总字数"));
      total.appendChild(span("hd-total-lead", num(t.words)));
      total.appendChild(span("hd-total-note", "含标点"));
      mount.appendChild(total);

      const scroll = div("word-count-scroll");
      const list = div("word-count-list");
      scroll.appendChild(list);
      mount.appendChild(scroll);
      if (!data.length) { p.emptyState(list, { icon: "bar-chart-3", title: "还没有可统计的文档", desc: "打开一篇笔记，或切换到「整个仓库」。", action: { label: "切换范围" } }); return; }

      const doc = data.find(function (n) { return n.kind === "long-outline"; }) || data[0];
      doc.headings.slice(0, 30).forEach(function (hd) {
        const item = div("word-count-item level-" + hd.level);
        const head = div("word-count-heading");
        const caret = span("word-count-caret"); caret.innerHTML = ic("chevron-right");
        head.appendChild(caret);
        p.badge(head, { text: "H" + hd.level, tone: "neutral", cls: "hd-lv-badge" });
        head.appendChild(span("word-count-title-hits", hd.text));
        item.appendChild(head);
        const val = div("word-count-value");
        val.appendChild(span("word-count-number", num(hd.words)));
        item.appendChild(val);
        if (hd.words > 3000) p.badge(item, { text: "长", tone: "pending", cls: "word-count-dup-badge" });
        list.appendChild(item);
      });
    }
  });

  /* ═════════ 12. 大纲看板 ═════════ */
  PV.register("03", "outline-board", {
    name: "大纲看板", group: "统计", rootCls: "hdd-board",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const t = D.totals(data);
      const filters = div("hdd-board-filters");
      const segBox = div("hd-seg hdd-board-seg");
      [["全部", true], ["重复", false], ["断链", false]].forEach(function (x) {
        const b = h("button", "hd-seg-btn" + (x[1] ? " is-active" : ""), x[0]);
        segBox.appendChild(b);
      });
      filters.appendChild(segBox);
      const search = div("hdd-board-search");
      const input = h("input", "hdd-board-search-input");
      input.type = "text"; input.placeholder = "搜索文档…";
      search.appendChild(input);
      filters.appendChild(search);
      mount.appendChild(filters);

      const cols = div("hdd-board-cols");
      mount.appendChild(cols);
      if (!data.length) { p.emptyState(cols, { icon: "layout-grid", title: "看板还是空的", desc: "扫描后这里会出现文档分布。", action: { label: "开始扫描" } }); return; }

      [["文档", t.notes], ["标题", t.headings], ["重复", t.dups]].forEach(function (c) {
        const col = div("hdd-board-col");
        const ch = div("hdd-board-card-head");
        ch.appendChild(span("hdd-board-col-label", c[0]));
        ch.appendChild(span("hdd-board-col-num", num(c[1])));
        col.appendChild(ch);
        const bar = div("hdd-board-col-bar");
        const fill = div("hdd-board-row-fill"); fill.style.width = "62%";
        bar.appendChild(fill);
        col.appendChild(bar);
        const cap = div("hdd-board-col-caption", "较上周 +12%");
        col.appendChild(cap);
        cols.appendChild(col);
      });

      const hbars = div("hdd-board-hbars");
      hbars.appendChild(div("hdd-board-hbar-caption", "各领域文档数"));
      D.byDomain(data).slice(0, 6).forEach(function (d, i) {
        const row = div("hdd-board-hbar-row");
        row.appendChild(span("hdd-board-row-label", d.key));
        const track = div("hdd-board-hbar-track");
        const fill = div("hdd-board-hbar-fill");
        fill.style.width = Math.max(6, Math.round(d.count / data.length * 100)) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(span("hdd-board-hbar-num", String(d.count)));
        hbars.appendChild(row);
      });
      mount.appendChild(hbars);

      const listBox = div("hdd-board-list");
      data.slice(0, 6).forEach(function (n) {
        const item = div("hdd-board-list-item");
        item.appendChild(span("hdd-board-list-title", n.title));
        item.appendChild(span("hdd-board-list-file", n.path));
        listBox.appendChild(item);
      });
      mount.appendChild(listBox);

      const next = div("hdd-board-next");
      const nm = div("hdd-board-next-main");
      nm.appendChild(div("hdd-board-next-title", "下一步建议"));
      nm.appendChild(div("hdd-board-next-body", "有 " + t.dups + " 处重复标题可以合并"));
      next.appendChild(nm);
      next.appendChild(btn("hdd-board-next-cta", "去处理"));
      mount.appendChild(next);
    }
  });

  /* ═════════ 13. 重复浏览器 ═════════ */
  /* ═════════ 13. 重复大纲浏览器（duplicate-browser-view.ts 逐字）═════════ */
  PV.register("03", "duplicate-browser", {
    name: "重复大纲浏览器", group: "健康", hostCls: "hdd-multiselect",
    render: function (mount, ctx) {
      const p = P(), data = ctx.data;
      const t = D.totals(data);

      /* 真实口径：完全重复 = 同一标题文本在全库出现 ≥2 处；每处记 文件 + 行号 + 等级 */
      const byText = {};
      data.forEach(function (n) {
        (n.headings || []).forEach(function (hd) {
          (byText[hd.text] = byText[hd.text] || []).push({ note: n, h: hd });
        });
      });
      const allGroups = Object.keys(byText)
        .filter(function (k) { return byText[k].length > 1; })
        .map(function (k) { return { title: k, infos: byText[k] }; })
        .sort(function (a, b) { return b.infos.length - a.infos.length; });
      const filesOf = function (infos) {
        return new Set(infos.map(function (i) { return i.note.path; })).size;
      };

      /* 相似组：真实插件用索引里的相似度；这里在真实标题上用二元组 Dice 系数算，语义一致 */
      const bigrams = function (s) {
        const x = s.replace(/\s+/g, ""), out = {};
        for (let i = 0; i < x.length - 1; i++) { const b = x.slice(i, i + 2); out[b] = (out[b] || 0) + 1; }
        return out;
      };
      const sim = function (a, b) {
        const A = bigrams(a), B = bigrams(b);
        let inter = 0, ua = 0, ub = 0;
        Object.keys(A).forEach(function (k) { ua += A[k]; if (B[k]) inter += Math.min(A[k], B[k]); });
        Object.keys(B).forEach(function (k) { ub += B[k]; });
        return ua + ub ? (2 * inter) / (ua + ub) : 0;
      };
      const cand = Object.keys(byText).slice(0, 90);
      const pairs = [];
      for (let i = 0; i < cand.length; i++) {
        for (let j = i + 1; j < cand.length; j++) {
          const s = sim(cand[i], cand[j]);
          if (s >= 0.5 && s < 0.999) pairs.push({ a: cand[i], b: cand[j], s: s });
        }
      }
      pairs.sort(function (x, y) { return y.s - x.s; });
      const used = {}, similarGroups = [];
      pairs.forEach(function (pr) {
        if (similarGroups.length >= 2 || used[pr.a] || used[pr.b]) return;
        const titles = [pr.a, pr.b];
        cand.forEach(function (c) {
          if (titles.length >= 3 || used[c] || titles.indexOf(c) >= 0) return;
          if (sim(c, titles[0]) >= 0.5) titles.push(c);
        });
        titles.forEach(function (x) { used[x] = 1; });
        similarGroups.push({ titles: titles, pct: Math.round(pr.s * 100) });
      });

      /* 覆盖三种组形态：≥3 处（count-hot + ⋯）/ 含同文档重复（count-samedoc）/ 恰好 2 处（count-warm）*/
      const exactGroups = [];
      [allGroups.filter(function (g) { return g.infos.length >= 3; })[0],
       allGroups.filter(function (g) { return filesOf(g.infos) < g.infos.length; })[0],
       allGroups.filter(function (g) { return g.infos.length === 2; })[0],
       allGroups.filter(function (g) { return g.infos.length >= 3; })[1]
      ].forEach(function (g) { if (g && exactGroups.indexOf(g) < 0) exactGroups.push(g); });

      const totalExactDups = allGroups.reduce(function (a, g) { return a + g.infos.length; }, 0);
      const totalAll = t.headings;
      const dupRate = totalAll ? ((totalExactDups / totalAll) * 100).toFixed(1) + "%" : "—";
      const ignoredCount = 2;

      /* ── 头部卡：标题 + 摘要 + 导出（唯一实心 CTA）+ 展开/折叠两颗 + 收起 + ⋯ ── */
      p.headerCard(mount, {
        cls: "hdd-browser-headcard", icon: "list-tree", title: "重复大纲浏览器",
        summary: {
          text: dupRate + " · 完全 " + allGroups.length + " / 相似 " + similarGroups.length + " 组",
          title: "重复率 = " + totalExactDups + " 处完全重复 / " + totalAll + " 个全库标题；已忽略 " + ignoredCount + " 个。展开头部可搜索、按类型筛选、看重复率条"
        },
        buttons: [
          { icon: "chevrons-up-down", title: "展开全部重复分组", disabled: true },
          { icon: "chevrons-down-up", title: "折叠全部重复分组" }
        ],
        more: [
          { label: "刷新列表", icon: "refresh-cw" },
          { label: "开启多选（批量合并/忽略）", icon: "square-check", checked: true },
          { label: "按重复次数排序", icon: "bar-chart-2", checked: true },
          { label: "按标题名称排序", icon: "arrow-down-a-z" },
          { label: "重建标题索引…", icon: "hammer" }
        ],
        moreTitle: "更多操作",
        bodyCls: "hdd-browser-headbody",
        buildActions: function (acts) {
          const ex = btn("hd-hbtn is-primary", "导出");
          ex.title = "导出重复标题报告（Markdown / HTML）";
          ex.setAttribute("aria-label", "导出重复标题报告（Markdown / HTML）");
          acts.insertBefore(ex, acts.firstChild);
        },
        buildBody: function (body) {
          const searchRow = div("hdd-search-row");
          const input = h("input", "hdd-search-input");
          input.type = "text"; input.placeholder = "搜索标题...";
          searchRow.appendChild(input);
          body.appendChild(searchRow);

          const stats = div("hdd-browser-stats");
          body.appendChild(stats);
          p.statStrip(stats, {
            layout: "hero",
            items: [{
              label: "重复率", value: dupRate,
              caption: totalExactDups + " / " + totalAll + " 处重复",
              ariaLabel: "重复率 " + totalExactDups + " / " + totalAll + " 处重复"
            }]
          });
          p.statStrip(stats, {
            compact: true, active: "all",
            items: [
              { label: "完全重复", value: allGroups.length, filterValue: "exact", onClick: true, title: "只看完全重复（再点一次取消）", ariaLabel: "完全重复 " + allGroups.length },
              { label: "相似标题", value: similarGroups.length, filterValue: "similar", onClick: true, title: "只看相似标题（再点一次取消）", ariaLabel: "相似标题 " + similarGroups.length },
              { label: "全库标题", value: totalAll, ariaLabel: "全库标题 " + totalAll },
              { label: "已忽略", value: ignoredCount, filterValue: "ignored", onClick: true, title: "只看已忽略（再点一次取消）", ariaLabel: "已忽略 " + ignoredCount }
            ]
          });
        }
      });

      /* ── 选择辅助行 / 批量行：真实用内联 style.display 控显隐；这里渲染「多选已开 + 已勾选」态 ── */
      const selectRow = div("hdd-browser-btnrow hdd-select-row");
      selectRow.style.display = "flex";
      ["全选", "取消全选", "全选组"].forEach(function (l) {
        p.btn(selectRow, { label: l, variant: "ghost", sm: true });
      });
      mount.appendChild(selectRow);

      const batchRow = div("hdd-browser-btnrow hdd-batch-row");
      batchRow.style.display = "flex";
      batchRow.appendChild(span("hdd-batch-label", "已勾选 1 个组 + 2 个标题："));
      p.btn(batchRow, { label: "一键合并勾选", variant: "primary", sm: true });
      p.btn(batchRow, { label: "一键忽略勾选", variant: "danger", sm: true });
      mount.appendChild(batchRow);

      const footer = function () {
        const f = div("hdd-browser-footer");
        f.appendChild(span("hdd-browser-footer-text", "总计: " + totalAll + " 个标题 / " + t.notes + " 个文件"));
        if (ignoredCount > 0) {
          const link = span("hdd-browser-footer-link", "  |  " + ignoredCount + " 个标题已忽略 — 点击管理");
          p.a11y(link, "button", "打开设置管理已忽略标题");
          f.appendChild(link);
        }
        mount.appendChild(f);
      };

      if (!allGroups.length && !similarGroups.length) {
        const box = p.emptyState(mount, {
          icon: "sparkles", title: "没有发现重复或相似的标题",
          desc: "全库标题状态良好，没有重复项。",
          action: { label: "重新扫描全库", icon: "refresh-cw" }
        });
        box.appendChild(h("p", "hd-empty-desc", "（" + ignoredCount + " 个标题已被忽略）"));
        footer();
        return;
      }

      /* ── 滚动区 ── */
      const scroll = div("hdd-browser-scroll");
      mount.appendChild(scroll);

      const caret = function (el, collapsed) {
        el.innerHTML = ic(collapsed ? "chevron-right" : "chevron-down");
      };
      const sectionTitle = function (cls, text) {
        const st = div("hdd-section-title " + cls);
        const tg = span("hdd-section-toggle");
        caret(tg, false);
        st.appendChild(tg);
        st.appendChild(span("", text));
        st.setAttribute("aria-expanded", "true");
        scroll.appendChild(st);
        return st;
      };

      /* 文件项（renderFileItem）：li > [checkbox] + .hdd-file-main > .hdd-file-top / .hdd-file-bottom */
      const fileItem = function (list, info, withCb, sameDoc) {
        const li = h("li", "hdd-file-item" + (sameDoc ? " is-same-doc" : ""));
        if (withCb) {
          const cb = h("input", "hdd-checkbox");
          cb.type = "checkbox";
          li.appendChild(cb);
        }
        const main = div("hdd-file-main");
        const top = div("hdd-file-top");
        p.badge(top, { text: "H" + info.h.level, cls: "hdd-level-badge", tone: "faint", title: "大纲等级 H" + info.h.level });
        const name = info.note.path.split("/").pop();
        const pathEl = span("hdd-file-path", name);
        pathEl.title = info.note.path;
        top.appendChild(pathEl);
        main.appendChild(top);
        const bottom = div("hdd-file-bottom");
        bottom.appendChild(span("hdd-file-line hdd-file-loc", "第 " + (info.h.line || 1) + " 行"));
        bottom.appendChild(span("hdd-file-line", "—"));
        main.appendChild(bottom);
        li.appendChild(main);
        li.setAttribute("role", "button");
        li.setAttribute("tabindex", "0");
        li.setAttribute("aria-label", "跳转到 " + info.note.path + " 第 " + (info.h.line || 1) + " 行");
        list.appendChild(li);
        return li;
      };

      /* 判据折叠块（renderDuplicateReason）*/
      const reason = function (parent, originals, isSimilar) {
        const uniq = Array.from(new Set(originals.filter(Boolean)));
        const box = h("details", "hdd-dup-reason");
        box.appendChild(h("summary", "", isSimilar ? "为什么算相似 · 原始标题对照" : "为什么算重复 · 原始标题对照"));
        box.appendChild(div("hdd-dup-reason-text", "去掉标点与空白后核心标题一致（coreTitle 归一）。"));
        if (uniq.length >= 2) {
          const list = div("hdd-dup-reason-originals");
          list.appendChild(div("hdd-dup-reason-label", "原始标题："));
          uniq.slice(0, 6).forEach(function (x) { list.appendChild(div("hdd-dup-reason-original", x)); });
          if (uniq.length > 6) list.appendChild(div("hdd-dup-reason-label", "…另有 " + (uniq.length - 6) + " 个"));
          box.appendChild(list);
        }
        parent.appendChild(box);
      };

      /* ── 完全重复 ── */
      sectionTitle("hdd-section-exact", "完全重复 (" + allGroups.length + " 组)");
      const exactGrid = div("hdd-exact-grid");
      scroll.appendChild(exactGrid);

      exactGroups.forEach(function (g, gi) {
        const group = div("hdd-dup-group hdd-exact-group");
        const gh = div("hdd-group-header");
        const gcb = h("input", "hdd-group-checkbox");
        gcb.type = "checkbox";
        if (gi === 0) gcb.checked = true;
        gh.appendChild(gcb);
        const tg = span("hdd-toggle");
        caret(tg, false);
        gh.appendChild(tg);
        const ico = span("hd-group-ico");
        ico.innerHTML = ic("layers");
        gh.appendChild(ico);
        const main = div("hdd-group-main");
        const titleEl = div("hdd-group-title", g.title);
        titleEl.title = g.title;
        main.appendChild(titleEl);
        const meta = div("hdd-group-meta");
        meta.appendChild(span("hdd-group-count " + (g.infos.length >= 3 ? "count-hot" : "count-warm"), g.infos.length + " 处出现"));
        if (g.infos.length > 4) {
          meta.appendChild(span("hdd-group-count count-truncated", "已截断 · 仅显示 4 / 共 " + g.infos.length + " 处"));
        }
        const df = filesOf(g.infos);
        if (df < g.infos.length) {
          const sd = span("hdd-group-count count-samedoc", df + " 个文件 · 含同文档重复");
          sd.title = "有 " + (g.infos.length - df) + " 处重复出现在同一文档内，可在文档内直接合并";
          meta.appendChild(sd);
        } else {
          meta.appendChild(span("hdd-group-count", df + " 个文件"));
        }
        p.badge(meta, { text: "100%", tone: "dup", cls: "hdd-similarity-badge hdd-sim-100", title: "标题完全一致" });
        main.appendChild(meta);
        gh.appendChild(main);
        group.appendChild(gh);
        reason(group, g.infos.map(function (i) { return i.h.text; }), false);

        const body = div("hdd-group-body");
        const ul = h("ul", "hdd-file-list");
        const occ = {};
        g.infos.forEach(function (i) { occ[i.note.path] = (occ[i.note.path] || 0) + 1; });
        g.infos.slice(0, 4).forEach(function (i) {
          fileItem(ul, i, true, occ[i.note.path] > 1);
        });
        body.appendChild(ul);
        group.appendChild(body);

        const act = div("hdd-group-actions-row");
        p.btn(act, { label: "对比", variant: "ghost", sm: true, title: "对比这组重复标题的正文差异" });
        p.btn(act, { label: "合并", variant: "secondary", sm: true, title: "智能合并这组重复标题下的内容（保留全部正文）" });
        p.btn(act, { label: "忽略", variant: "danger", sm: true, title: "忽略这个标题（不再检测其重复）" });
        if (g.infos.length >= 3) {
          const more = btn("hd-hbtn", null, { title: "更多操作：全局合并（并集去重预览）", "aria-label": "更多操作" });
          more.innerHTML = ic("more-horizontal");
          act.appendChild(more);
        }
        group.appendChild(act);
        exactGrid.appendChild(group);
      });

      /* ── 相似标题组 ── */
      if (similarGroups.length) {
        sectionTitle("hdd-section-similar", "相似标题组 (" + similarGroups.length + " 组)");
        const simHost = div("");
        scroll.appendChild(simHost);
        similarGroups.forEach(function (sg) {
          const group = div("hdd-dup-group hdd-similar-group");
          const gh = div("hdd-group-header");
          const gcb = h("input", "hdd-group-checkbox");
          gcb.type = "checkbox";
          gh.appendChild(gcb);
          const tg = span("hdd-toggle");
          caret(tg, false);
          gh.appendChild(tg);
          const main = div("hdd-group-main");
          const titleStr = sg.titles.slice(0, 3).join(", ") + (sg.titles.length > 3 ? " +" + (sg.titles.length - 3) + " 更多" : "");
          const titleEl = div("hdd-group-title", titleStr);
          titleEl.title = sg.titles.join(", ");
          main.appendChild(titleEl);
          const meta = div("hdd-group-meta");
          meta.appendChild(span("hdd-group-count", sg.titles.length + " 个相似标题"));
          p.badge(meta, { text: "≈" + sg.pct + "%", tone: "pending", cls: "hdd-similarity-badge hdd-sim-pct", title: "组内标题最高相似度约 " + sg.pct + "%" });
          main.appendChild(meta);
          gh.appendChild(main);
          group.appendChild(gh);
          reason(group, sg.titles, true);

          const body = div("hdd-group-body");
          sg.titles.forEach(function (tt) {
            const infos = byText[tt] || [];
            if (!infos.length) return;
            const sub = div("hdd-similar-subgroup");
            const subTitle = div("hdd-similar-subtitle");
            const subMain = div("hdd-group-main");
            const subText = span("hdd-group-title hdd-similar-title-text", tt);
            subText.title = tt;
            subMain.appendChild(subText);
            const subMeta = div("hdd-group-meta");
            subMeta.appendChild(span("hdd-group-count", filesOf(infos) + " 个文件"));
            subMain.appendChild(subMeta);
            subTitle.appendChild(subMain);
            sub.appendChild(subTitle);
            const ul = h("ul", "hdd-file-list");
            const occ = {};
            infos.forEach(function (i) { occ[i.note.path] = (occ[i.note.path] || 0) + 1; });
            infos.slice(0, 3).forEach(function (i) { fileItem(ul, i, false, occ[i.note.path] > 1); });
            sub.appendChild(ul);
            const sa = div("hdd-group-actions-row hdd-sub-actions");
            p.btn(sa, { label: "对比", variant: "ghost", sm: true, title: "对比这组重复标题的正文差异" });
            p.btn(sa, { label: "合并", variant: "secondary", sm: true, title: "智能合并这组重复标题下的内容（保留全部正文）" });
            p.btn(sa, { label: "忽略", variant: "danger", sm: true, title: "忽略这个标题（不再检测其重复）" });
            sub.appendChild(sa);
            body.appendChild(sub);
          });
          group.appendChild(body);
          simHost.appendChild(group);
        });
      }

      /* ── 已忽略标题 ── */
      if (ignoredCount > 0) {
        sectionTitle("hdd-section-ignored", "已忽略标题 (" + ignoredCount + ")");
        const igHost = div("");
        scroll.appendChild(igHost);
        ["（示例）已被忽略的重复标题", "（示例）另一个被忽略的标题"].forEach(function (x) {
          const row = div("hdd-ignored-row");
          row.appendChild(span("hdd-ignored-title", x));
          p.btn(row, { label: "恢复", variant: "ghost", sm: true });
          igHost.appendChild(row);
        });
      }

      footer();
    }
  });
})(window);
