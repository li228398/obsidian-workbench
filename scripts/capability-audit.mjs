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
  return out;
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
  `插件自有类名共 **${ownTop.length}** 个，新仓 styles.css **完全没有**的有 **${ownMissing.length}** 个（其中 ${ownBodyMissing.length} 个是正文内用到的）：`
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
  const list = ownMissing.filter(([, r]) => r.groups.has(g) && r.body > 0);
  out.push(`- **${g}** ${list.length} 个：${list.slice(0, 40).map(([n]) => `\`${n}\``).join('、') || '—'}`);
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
