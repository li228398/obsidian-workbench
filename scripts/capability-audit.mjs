#!/usr/bin/env node
/**
 * 能力账本扫描器（capability-audit）
 *
 * 用途：把 legacy 三插件与合一仓 src 的「非视图能力面」逐项数出来，
 * 不再靠人眼对照 main.ts —— docs/64 与 docs/67 的两次遗漏都是手工盘点造成的。
 *
 * 口径：
 *  · 只读 .ts/.tsx；跳过 node_modules / dist / build-config / __tests__
 *  · 「注册点」同时给两列：全仓命中 / main 文件命中
 *    —— 全仓会把搬迁件内部的死入口算进来（如 ports/01 里的 addCommand），main 列才是真装配
 *  · 弹出层按**类名**对齐：legacy 有、新仓同名存在 → 代码在；不存在 → 未搬
 *  · 正文内样式：从 legacy CSS 抽出「作用于阅读/实时预览」的选择器（body hint），
 *    再逐个类名查新仓 styles.css 是否存在 —— 只查类名，不判断样式细节
 *
 * 输出：markdown 到 stdout + .audit-out/capability-ledger.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const GROUPS = {
  '01': 'legacy/01-更好的仓库/src',
  '02': 'legacy/02-高亮块/src',
  '03': 'legacy/03-超级大纲/src',
  '新仓': 'src',
};
const EXCLUDE_DIR = /(^|\\)(node_modules|dist|build-config|__tests__|tests)(\\|$)/;

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      if (EXCLUDE_DIR.test(p.slice(ROOT.length))) continue;
      walk(p, acc);
    } else if (/\.(ts|tsx)$/.test(name)) {
      acc.push(p);
    }
  }
  return acc;
}

const MODAL_BASES = ['Modal', 'SuggestModal', 'FuzzySuggestModal', 'Menu', 'PluginSettingTab'];

const PATTERNS = {
  registerView: /registerView\s*\(/g,
  addCommand: /addCommand\s*\(/g,
  addRibbonIcon: /addRibbonIcon\s*\(/g,
  addSettingTab: /addSettingTab\s*\(/g,
  registerMarkdownPostProcessor: /registerMarkdownPostProcessor\s*\(/g,
  registerEditorExtension: /registerEditorExtension\s*\(/g,
  registerEditorSuggest: /registerEditorSuggest\s*\(/g,
  addStatusBarItem: /addStatusBarItem\s*\(/g,
  registerObsidianProtocolHandler: /registerObsidianProtocolHandler\s*\(/g,
  registerHoverLinkSource: /registerHoverLinkSource\s*\(/g,
  registerCodeMirror: /registerCodeMirror\s*\(/g,
  registerMarkdownCodeBlockProcessor: /registerMarkdownCodeBlockProcessor\s*\(/g,
  'class … extends MarkdownRenderChild': /class\s+(\w+)\s+extends\s+(?:\w+\.)?MarkdownRenderChild\b/g,
  registerInterval: /registerInterval\s*\(/g,
  onLayoutReady: /onLayoutReady\s*\(/g,
  'new Menu(': /new\s+Menu\s*\(/g,
  'Platform.isMobile': /Platform\.isMobile/g,
  processFrontMatter: /processFrontMatter\s*\(/g,
  requestUrl: /requestUrl\s*\(/g,
  '右键菜单事件(file/editor/files/url-menu)':
    /workspace\.on\(\s*["'](file-menu|editor-menu|files-menu|url-menu)["']/g,
  'new Setting(': /new Setting\s*\(/g,
  'class … extends Modal': /class\s+(\w+)\s+extends\s+(?:\w+\.)?Modal\b/g,
  'class … extends SuggestModal': /class\s+(\w+)\s+extends\s+(?:\w+\.)?(?:Fuzzy)?SuggestModal\b/g,
  'class … extends Menu': /class\s+(\w+)\s+extends\s+(?:\w+\.)?Menu\b/g,
  'class … extends PluginSettingTab': /class\s+(\w+)\s+extends\s+(?:\w+\.)?PluginSettingTab\b/g,
};

function scanGroup(relDir) {
  const files = walk(path.join(ROOT, relDir));
  const counts = {};
  const mainHits = {};
  const classes = {};
  for (const key of Object.keys(PATTERNS)) {
    counts[key] = 0;
    mainHits[key] = 0;
  }
  for (const b of MODAL_BASES) classes[b] = new Set();
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const isMain = /(^|\\)main\.(ts|tsx)$/.test(f);
    for (const [key, re] of Object.entries(PATTERNS)) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        counts[key]++;
        if (isMain) mainHits[key]++;
        if (m[1] && key.startsWith('class … extends ')) {
          const base = key.replace('class … extends ', '');
          classes[base]?.add(m[1]);
        }
      }
    }
  }
  const cls = {};
  for (const b of MODAL_BASES) cls[b] = [...classes[b]].sort();
  return { files: files.length, counts, mainHits, classes: cls };
}

const res = {};
for (const [k, dir] of Object.entries(GROUPS)) res[k] = scanGroup(dir);

// ── 正文内样式对照 ────────────────────────────────────────────────
const CSS_FILES = {
  '01': 'legacy/01-更好的仓库/src/styles.css',
  '02': 'legacy/02-高亮块/src/styles.css',
  '03': 'legacy/03-超级大纲/src/styles.css',
};
const BODY_HINT =
  /markdown-preview-view|markdown-rendered|markdown-source-view|markdown-embed|internal-embed|is-live-preview|cm-editor|cm-content|cm-line|HyperMD|callout|data-callout|workspace-leaf-content\[data-type=["']markdown["']\]/;
/** 插件自有类名前缀（用于区分 Obsidian 内置/主题通用类，避免把 markdown-rendered 这类算成"没搬"） */
const OWN_PREFIX = /^(vc-|vcl-|hdbm-|hdd-|hdb-|hdc-|hl-|obd-|hb-|ol-|wb-|sun-)/;

/**
 * 正文类**已核实豁免**（M3-55 加）。
 *
 * 为什么需要：这个脚本只按"类名在 legacy CSS 里出现过、且挂在阅读/编辑选择器上"判"未搬"，
 * **不查这个类现在还有没有生成方**。于是三类必然误报，且每批都要人工重判一遍：
 *   ① 所属功能模块整体未搬 —— 单搬 CSS 只会得到孤儿样式（比没搬更难查）；
 *   ② 生成方已在 legacy 里废弃（只留 .closest 之类的处理器）—— 搬了也永不命中；
 *   ③ 类名只在设计备案表里出现（`design/catalog.ts` 的 doc 档）—— 从来不上 DOM。
 * 处理方式同 03 的 `CLASSES_SPARE`：**登记 + 写理由 + 留依据**，扫描时跳过；
 * 依据一变（模块要搬了），删掉条目它就会重新出现在"未搬"里，不会悄悄漏掉。
 */
const EXEMPT_BODY_CLASSES = {
  // ① 功能模块整体未搬：01 的行级编辑差异（ui/editor-diff.ts）+ 变更标尺（change-ruler.ts）
  'vc-ediff-slim': '01 · 所属 editor-diff（行级差异装饰）模块未搬，CSS 不单搬',
  'vc-ediff-add': '01 · 同上（editor-diff）',
  'vc-ediff-mod': '01 · 同上（editor-diff）',
  'vc-ediff-dup': '01 · 同上（editor-diff）；另被 doc-dup-decor 复用，随 editor-diff 一起接',
  'vc-ediff-flash': '01 · 所属 change-ruler（变更标尺）模块未搬',
  'vc-tt-add': '01 · 所属 time-travel（整库时间旅行还原）模块未搬',
  // ② 生成方已废：02 的跳转脉冲（CSS 在，TS 零引用）、03 的行内跳转按钮（2.0.50 后不再生成）
  'hl-jump-highlight': '02 · 仅 styles.css:2087 有定义，TS 零引用（生成方已不存在）',
  'hdd-jump-btn': '03 · 生成方已废（legacy main.ts:952 只剩 .closest 处理器），搬了也永不命中',
  // ③ 设计备案类：03 catalog.ts 的「doc 仅文档/JSON 提及」档
  'hdd-label-tag': '03 · design/catalog.ts 登记为 doc 类（仅文档提及，从不上 DOM）',
};

function cssSelectors(file) {
  if (!fs.existsSync(file)) return [];
  let text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let depth = 0;
  let buf = '';
  for (const ch of text) {
    if (ch === '{') {
      const sel = buf.trim();
      if (sel && depth === 0) out.push(sel);
      depth++;
      buf = '';
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
      buf = '';
    } else if (ch === ';' && depth === 0) {
      buf = '';
    } else {
      buf += ch;
      if (buf.length > 4000) buf = buf.slice(-2000);
    }
  }
  // 2026-12-25：同一规则里的逗号分隔选择器要拆成单条再比对；
  // 否则「换行+缩进」与「压缩空格」两种写法会把同一条规则误报成缺失。
  return out.flatMap((sel) => {
    const list = [];
    let cur = '';
    let paren = 0;
    for (const ch of sel) {
      if (ch === '(') paren++;
      else if (ch === ')') paren = Math.max(0, paren - 1);
      if (ch === ',' && paren === 0) {
        if (cur.trim()) list.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) list.push(cur.trim());
    return list;
  });
}

const newCss = fs.existsSync(path.join(ROOT, 'styles.css'))
  ? fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8')
  : '';

const bodyStats = {};
const ownClass = new Map(); // name -> { count, body, groups:Set }
for (const [g, rel] of Object.entries(CSS_FILES)) {
  const sels = cssSelectors(path.join(ROOT, rel));
  bodyStats[g] = sels.filter((s) => BODY_HINT.test(s)).length;
  for (const s of sels) {
    const isBody = BODY_HINT.test(s);
    for (const m of s.matchAll(/\.([a-zA-Z][\w-]{2,})/g)) {
      const name = m[1];
      if (!OWN_PREFIX.test(name)) continue;
      const rec = ownClass.get(name) || { count: 0, body: 0, groups: new Set() };
      rec.count++;
      if (isBody) rec.body++;
      rec.groups.add(g);
      ownClass.set(name, rec);
    }
  }
}

const ownTop = [...ownClass.entries()].sort((a, b) => b[1].count - a[1].count);
const ownMissing = ownTop.filter(([name]) => !newCss.includes('.' + name));
const ownBodyMissing = ownMissing.filter(([, r]) => r.body > 0);
// 正文类分两槽：真缺 vs 已核实豁免（理由见 EXEMPT_BODY_CLASSES）
const ownBodyExempt = ownBodyMissing.filter(([name]) => EXEMPT_BODY_CLASSES[name]);
const ownBodyGap = ownBodyMissing.filter(([name]) => !EXEMPT_BODY_CLASSES[name]);

// ── 三之三、命令 id 对账（2027-01-02 加）───────────────────────────
// 根因：迁移按视图 import 依赖图复制，验收按文件号点名，导致旧命令「在 legacy 有、
// 在 active 没注册」长期全绿。这里以 smoke 实际注册的命令快照（.audit-out/active-commands.json）
// 对 legacy 命令 id 全集做逐条对账；未原样命中的必须登记替代入口或暂未迁原因，否则失败。
const LEGACY_COMMAND_EQUIVALENTS = {
  'bookmark-checkup': '替代入口：open-heading-bookmarks（收藏面板内「收藏体检」按钮）',
  'bookmark-restore-backup': '替代入口：import-outline-bookmarks-backup（JSON 备份导入）',
  'bookmark-import-native': '暂未迁：原生 Obsidian 书签导入；JSON 备份恢复由 import-outline-bookmarks-backup 承接',
  'duplicate-self-check': '替代入口：workbench-self-check',
  'export-duplicate-report': '替代入口：show-all-duplicates / export-html-report（重复报告导出）',
  'highlight-blocks-open-function-hub': '替代入口：open-function-menu（统一功能菜单）',
  'normalize-author-separators': '暂未迁：AuthorNormalizeModal 未搬，作者分隔符规范化待排期',
  'open-capture-inbox': '替代入口：视图 vault-changelog-capture-inbox（功能菜单/首页进入）',
  'open-knowledge-map': '替代入口：视图 vault-changelog-knowledge-map（功能菜单进入）',
  'open-reading-profile': '替代入口：视图 vault-changelog-reading-profile（功能菜单进入）',
  'probe-layout': '替代入口：workbench-probe-layout',
  'roam-config': '已并入设置页（随机漫游范围在设置里，无独立命令）',
  'roam-random-note': '替代入口：workbench-random-note',
  'view-usage-log': '替代入口：view-usage-frequency',
  'replace-in-files': '暂未迁：跨文件批量替换（MultiFileReplaceModal）高危，需干跑/勾选/批量撤销，单独排期',
  'book-skeleton-check': '暂未迁：旧 runBookSkeleton 能力不在 active',
  'outline-evolution': '暂未迁：旧 runOutlineEvolution 能力不在 active',
  'show-doc-banner': '暂未迁：旧 docBanner.resetDismiss 无对应命令（文档横幅展示能力在 active）',
};

function extractLegacyCommandIds() {
  const ids = new Map();
  for (const g of ['01', '02', '03']) {
    for (const f of walk(path.join(ROOT, GROUPS[g]))) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/addCommand\s*\(\s*\{[\s\S]{0,160}?\bid:\s*["']([a-z0-9-]+)["']/g)) {
        if (!ids.has(m[1])) ids.set(m[1], f);
      }
      for (const m of text.matchAll(/reg\(\s*plugin\s*,\s*\{[\s\S]{0,160}?\bid:\s*["']([a-z0-9-]+)["']/g)) {
        if (!ids.has(m[1])) ids.set(m[1], f);
      }
    }
  }
  return ids;
}

function readActiveCommandSnapshot() {
  const snapPath = path.join(ROOT, '.audit-out', 'active-commands.json');
  const bundle = path.join(ROOT, 'main.js');
  try {
    if (!fs.existsSync(snapPath)) return null;
    if (fs.existsSync(bundle) && fs.statSync(snapPath).mtimeMs < fs.statSync(bundle).mtimeMs) return null;
    const data = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    return Array.isArray(data.ids) ? { ids: new Set(data.ids), generatedAt: data.generatedAt } : null;
  } catch {
    return null;
  }
}

let activeSnap = readActiveCommandSnapshot();
if (!activeSnap && fs.existsSync(path.join(ROOT, 'main.js'))) {
  // 快照缺失或比 main.js 旧：自动跑一次 smoke 取实注册命令（失败则保持 null，下方明示跳过）
  spawnSync(process.execPath, ['scripts/smoke.mjs'], { cwd: ROOT, stdio: 'ignore', timeout: 240000 });
  activeSnap = readActiveCommandSnapshot();
}

const legacyCmdIds = extractLegacyCommandIds();
const cmdRows = [];
let cmdUnaccounted = 0;
let cmdHits = 0;
if (activeSnap) {
  for (const [id] of [...legacyCmdIds.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (activeSnap.ids.has(id)) {
      cmdHits++;
      continue;
    }
    const note = LEGACY_COMMAND_EQUIVALENTS[id];
    if (!note) cmdUnaccounted++;
    cmdRows.push({ id, note: note ?? '未登记（需判定：恢复 / 映射 / 注销）' });
  }
}

// ── 输出 ─────────────────────────────────────────────────────────
const keys = Object.keys(PATTERNS);
const out = [];
out.push('# 能力账本（自动扫描）');
out.push('');
out.push('> `node scripts/capability-audit.mjs`（`npm run audit`）生成，勿手改。口径见脚本头注释。');
out.push('');
out.push('## 一、注册点对照（全仓 / main 文件）');
out.push('');
out.push('| 能力 | 01 | 02 | 03 | 新仓 |');
out.push('| --- | --- | --- | --- | --- |');
for (const key of keys) {
  if (key.startsWith('class … extends ')) continue;
  const cell = (g) => {
    const c = res[g].counts[key];
    const m = res[g].mainHits[key];
    if (c === 0) return '0';
    return m === c ? String(c) : `${c} / main ${m}`;
  };
  out.push(`| ${key} | ${cell('01')} | ${cell('02')} | ${cell('03')} | ${cell('新仓')} |`);
}
out.push('');
out.push('## 二、弹出层与菜单类（按类名对齐）');
out.push('');
const newByBase = {};
for (const b of MODAL_BASES) newByBase[b] = new Set(res['新仓'].classes[b]);
for (const b of MODAL_BASES) {
  out.push(`### ${b}`);
  out.push('');
  for (const g of ['01', '02', '03']) {
    const list = res[g].classes[b];
    if (!list.length) continue;
    const missing = list.filter((n) => !newByBase[b].has(n));
    out.push(`- **${g}** ${list.length} 个，未搬 ${missing.length}：${missing.length ? missing.map((n) => `\`${n}\``).join('、') : '—'}`);
  }
  out.push(`- **新仓** ${res['新仓'].classes[b].length} 个：${res['新仓'].classes[b].map((n) => `\`${n}\``).join('、') || '—'}`);
  out.push('');
}
out.push('## 三、正文内样式对照（只数插件自有类名，不含 Obsidian 内置类）');
out.push('');
out.push('| 组 | 作用于阅读/实时预览的选择器条数 |');
out.push('| --- | --- |');
for (const g of Object.keys(CSS_FILES)) out.push(`| ${g} | ${bodyStats[g]} |`);
out.push('');
out.push(
  `插件自有类名共 **${ownTop.length}** 个，新仓 styles.css **完全没有**的有 **${ownMissing.length}** 个（其中 ${ownBodyMissing.length} 个是正文内用到的：真缺 **${ownBodyGap.length}** · 已核实豁免 **${ownBodyExempt.length}**）：`
);
out.push('');
out.push(
  ownMissing
    .slice(0, 80)
    .map(([n, r]) => `\`${n}\`(${[...r.groups].join('+')}×${r.count}${r.body ? '·正文' : ''})`)
    .join('、') || '（无，全部命中）'
);
out.push('');
out.push('### 按插件分组的自有正文类（未搬）');
out.push('');
for (const g of Object.keys(CSS_FILES)) {
  const list = ownBodyGap.filter(([, r]) => r.groups.has(g));
  out.push(`- **${g}** ${list.length} 个：${list.slice(0, 40).map(([n]) => `\`${n}\``).join('、') || '—'}`);
}
out.push('');
out.push('### 正文类已核实豁免（不搬，理由见脚本 EXEMPT_BODY_CLASSES）');
out.push('');
for (const [name] of ownBodyExempt) out.push(`- \`${name}\` — ${EXEMPT_BODY_CLASSES[name]}`);
if (!ownBodyExempt.length) out.push('- （无）');
out.push('');

// ── 三之二、内置选择器正文覆写（M3-55 新增）─────────────────────────
// 为什么单开一节：上面数的是"插件自有类名"，而插件还有一大类正文样式是**直接覆写 Obsidian 内置选择器**
// （`.markdown-rendered u` / `li.task-list-item[data-task="x"]` / `del, s, .cm-strikethrough` …）。
// 这些类名不是插件前缀，永远进不了上面那张表 —— 01 的「删除线弱化 / 已完成任务降权 / 划线基础」
// 就是这么整段丢的（M3-55 用同样口径量出来的 4 条）。
// 判定：legacy 选择器命中 BODY_HINT 且**不含**插件自有前缀；与打包后的 styles.css 做选择器集合比对
// （空白归一化，不做语义等价判断——宁可报一条假差异，也不漏真缺）。
// 压缩器会把 [attr="x"] 写成 [attr=x]，属性值仍等价；比对前统一去掉属性值引号。
const normSel = (s) => s.replace(/\s+/g, ' ').replace(/="([^"\]]+)"/g, '=$1').trim();
/** 已核实的"静态里没有但不算缺"：运行时注入到 head 的 CSS 字符串，静态扫描必然看不到 */
const EXEMPT_BUILTIN_BODY = {
  '.callout[data-callout^=highlight-] > .callout-content':
    '02 · `services/CalloutStyles.ts` 运行时拼 CSS 注入 head（同文件同族十几条都走这条路）',
};
const newSelSet = new Set(cssSelectors(path.join(ROOT, 'styles.css')).map(normSel));
out.push('### 内置选择器正文覆写（自有类名口径数不到的那一半）');
out.push('');
out.push('| 组 | legacy 内置正文规则 | 静态缺 | 已核实豁免 |');
out.push('| --- | --- | --- | --- |');
const builtinGaps = [];
for (const g of Object.keys(CSS_FILES)) {
  const sels = cssSelectors(path.join(ROOT, CSS_FILES[g]));
  const builtin = sels.filter((s) => BODY_HINT.test(s) && !OWN_PREFIX.test(s.replace(/^.*\./, '')) && !/\.[a-z]+-(?:vc|hb|hdd|hdbm|hl)-/.test(s));
  const missing = builtin.filter((s) => !newSelSet.has(normSel(s)));
  const exempt = missing.filter((s) => EXEMPT_BUILTIN_BODY[normSel(s)]);
  const gap = missing.filter((s) => !EXEMPT_BUILTIN_BODY[normSel(s)]);
  out.push(`| ${g} | ${builtin.length} | ${gap.length} | ${exempt.length} |`);
  for (const s of gap) builtinGaps.push({ g, s: normSel(s) });
}
out.push('');
if (builtinGaps.length) {
  out.push('**未搬（真缺）**：');
  out.push('');
  for (const { g, s } of builtinGaps.slice(0, 40)) out.push(`- **${g}** \`${s.slice(0, 160)}\``);
} else {
  out.push('真缺 **0** 条。');
}
out.push('');
out.push('## 三之三、命令 id 对账（legacy → active 实注册）');
out.push('');
if (activeSnap) {
  out.push(
    `- legacy 命令 id **${legacyCmdIds.size}** 条；active 实注册 **${activeSnap.ids.size}** 条（快照 ${activeSnap.generatedAt ?? '未知时间'}）。`
  );
  out.push(
    `- 旧 id 原样命中 **${cmdHits}**；未原样命中 **${cmdRows.length}**，其中已登记替代入口/暂未迁 **${cmdRows.length - cmdUnaccounted}**，未登记 **${cmdUnaccounted}**。`
  );
  out.push('');
  if (cmdRows.length) {
    out.push('| 旧命令 id | 判定与现入口 |');
    out.push('| --- | --- |');
    for (const r of cmdRows) out.push(`| \`${r.id}\` | ${r.note} |`);
    out.push('');
  }
  if (cmdUnaccounted === 0) out.push('未登记 **0** 条。');
  else {
    out.push(`**未登记 ${cmdUnaccounted} 条**：必须恢复命令、登记替代入口，或在脚本 LEGACY_COMMAND_EQUIVALENTS 说明暂未迁原因。`);
    process.exitCode = 1;
  }
} else {
  out.push('- 未找到 `.audit-out/active-commands.json`（或比 main.js 旧且自动 smoke 失败）：跳过实注册对账。请先 `npm run build && npm run smoke`。');
}
out.push('');
out.push('## 四、文件量');
out.push('');
out.push('| 组 | .ts/.tsx 文件数 |');
out.push('| --- | --- |');
for (const g of Object.keys(GROUPS)) out.push(`| ${g} | ${res[g].files} |`);

const md = out.join('\n') + '\n';
fs.mkdirSync(path.join(ROOT, '.audit-out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '.audit-out', 'capability-ledger.md'), md, 'utf8');
process.stdout.write(md);
