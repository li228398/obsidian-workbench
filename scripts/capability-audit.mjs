#!/usr/bin/env node
/**
 * 能力账本扫描器（capability-audit）
 *
 * 用途：把 legacy 三插件与合一仓 src 的「非视图能力面」逐项数出来，
 * 不再靠人眼对照 main.ts —— docs/64 与 docs/67 的两次遗漏都是手工盘点造成的。
 *
 * 口径：
 *  · 只读 .ts/.tsx；跳过 node_modules / dist / build-config / __tests__（测试里的类名不算能力）
 *  · 「注册点」同时给两列：全仓命中 / main 文件命中
 *    —— 全仓会把搬迁件内部的死入口算进来（如 ports/01 里的 addCommand），main 列才是真装配
 *  · Modal 按**类名**对齐：legacy 有、新仓同名存在 → 代码在；不存在 → 未搬
 *
 * 输出：markdown 到 stdout（可重定向为 docs 草稿），不写任何业务文件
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
  '右键菜单事件(file/editor/files/url-menu)':
    /workspace\.on\(\s*["'](file-menu|editor-menu|files-menu|url-menu)["']/g,
  'new Setting(': /new Setting\s*\(/g,
  'class … extends Modal': /class\s+(\w+)\s+extends\s+(?:\w+\.)?Modal\b/g,
}

function scanGroup(relDir) {
  const files = walk(path.join(ROOT, relDir));
  const counts = {};
  const modals = new Set();
  const mainHits = {};
  for (const key of Object.keys(PATTERNS)) {
    counts[key] = 0;
    mainHits[key] = 0;
  }
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const isMain = /(^|\\)main\.(ts|tsx)$/.test(f);
    for (const [key, re] of Object.entries(PATTERNS)) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        counts[key]++;
        if (isMain) mainHits[key]++;
        if (key === 'class … extends Modal' && m[1]) modals.add(m[1]);
      }
    }
  }
  return { files: files.length, counts, mainHits, modals: [...modals].sort() };
}

const res = {};
for (const [k, dir] of Object.entries(GROUPS)) res[k] = scanGroup(dir);

const keys = Object.keys(PATTERNS);
const out = [];
out.push('# 能力账本（自动扫描）');
out.push('');
out.push(`> \`node scripts/capability-audit.mjs\` 生成，勿手改。口径见脚本头注释。`);
out.push('');
out.push('## 一、注册点对照（全仓 / main 文件）');
out.push('');
out.push('| 能力 | 01 | 02 | 03 | 新仓 |');
out.push('| --- | --- | --- | --- | --- |');
for (const key of keys) {
  if (key === 'class … extends Modal') continue;
  const cell = (g) => {
    const c = res[g].counts[key];
    const m = res[g].mainHits[key];
    if (c === 0) return '0';
    return m === c ? String(c) : `${c} / main ${m}`;
  };
  out.push(`| ${key} | ${cell('01')} | ${cell('02')} | ${cell('03')} | ${cell('新仓')} |`);
}
out.push('');
out.push('## 二、Modal 类清单');
out.push('');
const newModals = new Set(res['新仓'].modals);
for (const g of ['01', '02', '03']) {
  const list = res[g].modals;
  out.push(`### ${g}（${list.length} 个）`);
  out.push('');
  for (const name of list) {
    out.push(`- ${newModals.has(name) ? '✅ 在' : '❌ 未搬'} \`${name}\``);
  }
  out.push('');
}
out.push(`### 新仓（${res['新仓'].modals.length} 个）`);
out.push('');
out.push(res['新仓'].modals.map((n) => `- \`${n}\``).join('\n') || '（无）');
out.push('');
out.push('## 三、文件量');
out.push('');
out.push('| 组 | .ts/.tsx 文件数 |');
out.push('| --- | --- |');
for (const g of Object.keys(GROUPS)) out.push(`| ${g} | ${res[g].files} |`);

const md = out.join('\n') + '\n';
fs.mkdirSync(path.join(ROOT, '.audit-out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '.audit-out', 'capability-ledger.md'), md, 'utf8');
process.stdout.write(md);
