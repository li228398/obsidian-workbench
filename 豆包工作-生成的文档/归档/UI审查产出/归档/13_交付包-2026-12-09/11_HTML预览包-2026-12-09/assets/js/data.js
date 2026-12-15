/* 覆盖型样例笔记数据集（预览包专用）
   目标：让每个视图都能同时看到「正常 / 截断 / 空 / 零值 / 极值 / 特殊字符」几种行，
   方便检查溢出、换行、截断、密度与移动端适配。
   全部确定性生成（固定种子），每次打开数据一致。 */
(function (g) {
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const R = rng(20261209);
  const pick = function (arr) { return arr[Math.floor(R() * arr.length) % arr.length]; };
  const int = function (a, b) { return a + Math.floor(R() * (b - a + 1)); };

  const AUTHORS = ["李泽厚", "王汎森", "汪荣祖", "林毓生", "张灏", "葛兆光", "罗志田", "王德威"];
  const DOMAINS = ["思想史", "国际关系", "区域经济", "文献学", "数字人文", "科学史", "城市研究"];
  const BOOKS = [
    "【地区主义】地区主义的形成与演进",
    "【地区主义】区域一体化的制度逻辑",
    "中国近代思想史的再认识",
    "明清之际的中西科技交流",
    "城市空间的再造",
    "数字人文方法论导论"
  ];
  const WORDS = ["导论", "问题的提出", "文献综述", "理论框架", "研究方法", "案例分析", "比较视野", "结论与展望",
    "概念的界定", "研究意义", "现实背景", "理论背景", "数据来源", "样本说明", "局限与反思", "延伸讨论"];

  /* ── 单篇笔记 ── */
  function note(o) {
    const hs = (o.headings || []).map(function (h, i) {
      return {
        level: h.level, text: h.text, words: h.words,
        line: h.line != null ? h.line : i * 7 + 1,
        children: h.children || []
      };
    });
    return {
      path: o.path, name: o.name || o.path.split("/").pop().replace(/\.md$/, ""),
      title: o.title || o.path.split("/").pop().replace(/\.md$/, ""),
      words: o.words, headings: hs, tags: o.tags || [], author: o.author || pick(AUTHORS),
      domain: o.domain || pick(DOMAINS), book: o.book || pick(BOOKS),
      mtime: o.mtime || "2026-12-0" + int(1, 9), links: o.links || [], kind: o.kind || "normal",
      starred: !!o.starred, dup: o.dup || 0, similar: o.similar || 0
    };
  }

  /* ── 1. 长大纲：6 层、240 个标题（测滚动 / 树 / 密度 / 折叠）── */
  function longOutline() {
    const hs = [];
    let line = 1;
    for (let i = 0; i < 240; i++) {
      const lvl = [1, 2, 3, 3, 4, 5, 6, 3, 2][i % 9];
      hs.push({ level: lvl, text: "第" + (i + 1) + "节 " + pick(WORDS) + "（" + pick(DOMAINS) + "视角）", words: int(120, 4800), line: line });
      line += int(4, 22);
    }
    return note({
      path: "01-长大纲/地区主义全书-长大纲.md", kind: "long-outline",
      title: "地区主义全书 · 长大纲（240 标题 / 6 层）",
      words: 486320, headings: hs, tags: ["#地区主义", "#长文档", "#测试"], starred: true
    });
  }

  /* ── 2. 短大纲：3 个标题（测稀疏 / 空隙 / 小组）── */
  function shortOutline() {
    return note({
      path: "02-短大纲/读书笔记-短大纲.md", kind: "short-outline",
      title: "读书笔记 · 短大纲（3 标题）", words: 860,
      headings: [
        { level: 1, text: "读书笔记", words: 120 },
        { level: 2, text: "一、核心论点", words: 420 },
        { level: 2, text: "二、待办与疑问", words: 320 }
      ],
      tags: ["#短大纲", "#测试"]
    });
  }

  /* ── 3. 超长文档：标题极少、正文极长（测截断 / 行内徽标 / 性能）── */
  function longDoc() {
    return note({
      path: "03-长文档/档案-超长正文.md", kind: "long-doc",
      title: "档案 · 超长正文（1 个标题 / 12 万字）", words: 124800,
      headings: [{ level: 1, text: "档案 · 超长正文", words: 124800 }],
      tags: ["#长文档", "#性能"]
    });
  }

  /* ── 4. 边界样本 ── */
  function edgeNotes() {
    const long = "这是一个刻意写得非常非常长的标题用来测试标题在窄侧栏里的截断与换行行为它应当最多显示两行然后被省略号截断并且鼠标悬停时能看到完整标题";
    return [
      note({ path: "04-边界/空笔记.md", kind: "empty", title: "空笔记（0 字 / 0 标题）", words: 0, headings: [], tags: [] }),
      note({ path: "04-边界/单字标题.md", kind: "edge", title: "一", words: 12, headings: [{ level: 1, text: "一", words: 12 }], tags: ["#边界"] }),
      note({ path: "04-边界/超长标题.md", kind: "edge", title: long, words: 3400,
        headings: [{ level: 1, text: long, words: 3400 }, { level: 2, text: long + "（二级）", words: 1200 }], tags: ["#边界", "#截断"] }),
      note({ path: "04-边界/emoji与特殊字符.md", kind: "edge", title: "🎯 emoji 与特殊字符 <b>&amp;</b> \"引号\" '单引号' \\反斜杠/",
        words: 1580,
        headings: [
          { level: 1, text: "🎯 emoji 与特殊字符", words: 420 },
          { level: 2, text: "⚠️ 警告：<script>alert(1)</script> 不应被渲染", words: 380 },
          { level: 2, text: "中文English混排 123,456.78 ｜ 全角　空格 ｜ 半角 空格", words: 780 }
        ], tags: ["#边界", "#emoji"] }),
      note({ path: "04-边界/重复标题.md", kind: "edge", title: "重复标题（同名 3 次）", words: 2400,
        headings: [
          { level: 1, text: "导论", words: 800 },
          { level: 2, text: "导论", words: 800 },
          { level: 2, text: "导论", words: 800 }
        ], dup: 3, tags: ["#重复"] }),
      note({ path: "04-边界/深层嵌套.md", kind: "edge", title: "深层嵌套（12 层）", words: 5200,
        headings: Array.from({ length: 12 }, function (_, i) {
          return { level: Math.min(6, i + 1), text: "第 " + (i + 1) + " 层嵌套标题", words: 430 };
        }), tags: ["#边界", "#嵌套"] }),
      note({ path: "04-边界/含代码块与表格.md", kind: "edge", title: "含代码块 / 表格 / 任务列表", words: 3100,
        headings: [
          { level: 1, text: "含代码块 / 表格 / 任务列表", words: 900 },
          { level: 2, text: "代码块：```ts const a = 1; ```", words: 700 },
          { level: 2, text: "表格：| 列 A | 列 B |", words: 800 },
          { level: 2, text: "任务：- [ ] 待办 - [x] 已完成", words: 700 }
        ], tags: ["#边界", "#富文本"] }),
      note({ path: "04-边界/零值与极值.md", kind: "edge", title: "零值与极值", words: 1,
        headings: [{ level: 1, text: "零值与极值", words: 1 }], tags: ["#零值"] })
    ];
  }

  /* ── 5. 常规样本（撑起分组 / 统计 / 看板）── */
  function normalNotes(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const book = BOOKS[i % BOOKS.length];
      const author = AUTHORS[i % AUTHORS.length];
      const hs = [];
      const cnt = int(3, 14);
      for (let k = 0; k < cnt; k++) {
        hs.push({ level: k === 0 ? 1 : int(2, 4), text: (k === 0 ? "" : "第" + (k + 1) + "章 ") + pick(WORDS), words: int(200, 5200), line: k * 9 + 1 });
      }
      out.push(note({
        path: "05-常规/" + book.slice(0, 12) + "-" + (i + 1) + ".md", kind: "normal",
        title: book + " · 笔记 " + (i + 1), words: hs.reduce(function (a, h) { return a + h.words; }, 0),
        headings: hs, author: author, domain: DOMAINS[i % DOMAINS.length], book: book,
        tags: ["#" + DOMAINS[i % DOMAINS.length], i % 3 === 0 ? "#重点" : "#常规"],
        starred: i % 5 === 0, dup: i % 7 === 0 ? int(2, 4) : 0, similar: i % 4 === 0 ? int(60, 99) : 0,
        links: i % 3 === 0 ? [{ to: "05-常规/" + book.slice(0, 12) + "-" + ((i + 2) % n + 1) + ".md", status: pick(["ok", "broken", "missing", "ok"]) }] : []
      }));
    }
    return out;
  }

  /* ── 6. 同名不同路径（测「同名 N 条」与跨文件重复）── */
  function sameName() {
    const base = "【地区主义】地区主义的形成与演进";
    return [1, 2, 3].map(function (i) {
      return note({
        path: "06-同名/副本-" + i + "/" + base + ".md", kind: "same-name", title: base,
        words: int(1200, 9000),
        headings: [
          { level: 1, text: base, words: 400 },
          { level: 2, text: "第一章 导论", words: int(600, 2400) },
          { level: 2, text: "第二章 理论谱系", words: int(600, 2400) }
        ], book: base, dup: 2, tags: ["#同名"]
      });
    });
  }

  /* ── 7. 短书籍条目（测 book-entry 的四种徽标：已标记 / 未标记 / 书评收录 / 同名）──
     真实插件的识别口径：
       「短书籍：书名」            → 已标记（tone ok）
       《书名》（无作者竖杠）       → 未标记（tone faint）
       「作者 | 《书名》」          → 书评/收录（is-review）
       同一书名跨文件出现多次       → 同名 N 条（tone dup，可点）
     这里把四种都铺上，并且故意放一条「同名不同路径」的书名。 */
  function bookNotes() {
    return [
      note({
        path: "07-短书籍/微信读书导出-01.md", kind: "book", title: "微信读书导出 · 01",
        words: 4200, book: "地区主义与国际关系",
        headings: [
          { level: 1, text: "短书籍：地区主义与国际关系", words: 620, line: 1 },
          { level: 2, text: "《霸权之后：制度与合作》", words: 880, line: 14 },
          { level: 2, text: "基欧汉 | 《国际制度与国家权力》", words: 540, line: 40 },
          { level: 2, text: "《地区主义与国际关系》", words: 760, line: 66 }
        ], tags: ["#短书籍", "#微信读书"]
      }),
      note({
        path: "07-短书籍/微信读书导出-02.md", kind: "book", title: "微信读书导出 · 02",
        words: 3600, book: "地区主义与国际关系",
        headings: [
          { level: 1, text: "《地区主义与国际关系》", words: 720, line: 1 },
          { level: 2, text: "短书籍：想象的共同体", words: 610, line: 22 },
          { level: 2, text: "安德森 | 《比较的幽灵》", words: 480, line: 51 },
          { level: 2, text: "《东南亚国家联盟史》", words: 690, line: 80 }
        ], tags: ["#短书籍"]
      }),
      note({
        path: "07-短书籍/读书笔记-书评.md", kind: "book", title: "读书笔记 · 书评",
        words: 2100, book: "想象的共同体",
        headings: [
          { level: 1, text: "短书籍：想象的共同体", words: 520, line: 1 },
          { level: 2, text: "本尼迪克特 | 《想象的共同体》", words: 460, line: 18 },
          { level: 2, text: "《想象的共同体》", words: 380, line: 44 }
        ], tags: ["#书评"]
      })
    ];
  }

  const ALL = [].concat([longOutline(), shortOutline(), longDoc()], edgeNotes(), normalNotes(24), sameName(), bookNotes());

  /* ── 派生集合 ── */
  function byKey(key) {
    const m = {};
    ALL.forEach(function (n) {
      const k = n[key] || "（未分类）";
      (m[k] = m[k] || []).push(n);
    });
    return Object.keys(m).map(function (k) {
      return {
        key: k, items: m[k],
        count: m[k].length,
        words: m[k].reduce(function (a, n) { return a + n.words; }, 0),
        dup: m[k].reduce(function (a, n) { return a + (n.dup || 0); }, 0)
      };
    }).sort(function (a, b) { return b.count - a.count || b.words - a.words; });
  }

  const SETS = {
    full: function () { return ALL; },
    edge: function () { return ALL.filter(function (n) { return n.kind !== "normal"; }); },
    empty: function () { return []; }
  };

  g.PVData = {
    notes: ALL,
    sets: SETS,
    get: function (set) { return (SETS[set] || SETS.full)(); },
    byAuthor: function (list) { return group(list || ALL, "author"); },
    byBook: function (list) { return group(list || ALL, "book"); },
    byDomain: function (list) { return group(list || ALL, "domain"); },
    byTag: function (list) { return group(list || ALL, "tag"); },
    byKind: function (list) { return group(list || ALL, "kind"); },
    authors: AUTHORS, domains: DOMAINS, books: BOOKS,
    totals: function (list) {
      const L = list || ALL;
      return {
        notes: L.length,
        words: L.reduce(function (a, n) { return a + n.words; }, 0),
        headings: L.reduce(function (a, n) { return a + n.headings.length; }, 0),
        dups: L.reduce(function (a, n) { return a + (n.dup || 0); }, 0),
        broken: L.reduce(function (a, n) { return a + n.links.filter(function (l) { return l.status !== "ok"; }).length; }, 0)
      };
    }
  };

  function group(list, key) {
    const m = {};
    list.forEach(function (n) {
      const ks = key === "tag" ? (n.tags.length ? n.tags : ["（无标签）"]) : [n[key] || "（未分类）"];
      ks.forEach(function (k) { (m[k] = m[k] || []).push(n); });
    });
    return Object.keys(m).map(function (k) {
      return {
        key: k, items: m[k], count: m[k].length,
        words: m[k].reduce(function (a, n) { return a + n.words; }, 0),
        dup: m[k].reduce(function (a, n) { return a + (n.dup || 0); }, 0)
      };
    }).sort(function (a, b) { return b.count - a.count || b.words - a.words; });
  }
})(window);
