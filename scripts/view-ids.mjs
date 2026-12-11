// M0-2 视图 id 兼容表（第二版：两趟扫描）
// 一趟：找出「常量名 ↔ 字符串 id」的对应关系（VIEW_TYPE 声明可能和视图类不在同一个文件）；
// 二趟：找出「常量名 ↔ 中文名」的对应关系（视图类里的 getViewType() 返回常量名、getDisplayText() 返回中文）；
// 最后 join。全程只取源码里写死的字面量，不猜名字。
// 用法（新仓根）：node scripts/view-ids.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const LEGACY = path.join(ROOT, 'legacy');
const OUT_DOCS = path.join(ROOT, 'docs', 'views');
const OUT_TS = path.join(ROOT, 'src', 'core', 'views');

const PLUGINS = [
  { dir: '01-更好的仓库', module: 'changelog', name: '仓库变动' },
  { dir: '02-高亮块', module: 'knowledge', name: '知识花园' },
  { dir: '03-超级大纲', module: 'outline', name: '大纲与质量' },
];

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['node_modules', '__tests__', 'tests'].includes(e.name)) continue;
      walk(p, acc);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.|\.spec\./.test(e.name)) {
      acc.push(p);
    }
  }
  return acc;
}

const views = []; // { id, module, moduleName, label, source, constName }
const notes = []; // 采集过程中的异常，进报告，不静默吞

for (const plugin of PLUGINS) {
  const files = walk(path.join(LEGACY, plugin.dir, 'src'));
  const texts = new Map(); // relPath -> text
  for (const f of files) texts.set(f, fs.readFileSync(f, 'utf8'));

  // ① 常量名 → id
  const constToId = new Map();
  const idToConst = new Map();
  const looksLikeViewFile = (rel) => /view/i.test(path.basename(rel));
  for (const [f, t] of texts) {
    const rel = path.relative(path.join(LEGACY, plugin.dir), f).replaceAll('\\', '/');
    for (const m of t.matchAll(/([A-Z][A-Z0-9_]*_VIEW_TYPE)\s*(?::\s*string\s*)?=\s*["'`]([a-z0-9-]+)["'`]/g)) {
      const [, constName, id] = m;
      const prev = constToId.get(constName);
      // 同一个常量被多个文件重复声明（聚合文件常见），优先保留「文件名里带 view」的那处
      if (!prev || (!looksLikeViewFile(prev.source) && looksLikeViewFile(rel))) {
        constToId.set(constName, { id, source: rel });
      }
      if (!idToConst.has(id)) idToConst.set(id, constName);
    }
  }

  // ② 常量名 → 中文名（同一个类里 getViewType 返回该常量）
  const constToLabel = new Map();
  for (const [, t] of texts) {
    const viewTypeM = /getViewType\(\)[^{]*\{\s*return\s+([A-Z][A-Z0-9_]*)\s*;?/.exec(t);
    if (!viewTypeM) continue;
    const constName = viewTypeM[1];
    const i = t.indexOf('getDisplayText');
    if (i < 0) continue;
    const seg = t.slice(i, i + 400);
    const m = /return\s*(["'`])([^"'`]+)\1/.exec(seg);
    if (m && !constToLabel.has(constName)) constToLabel.set(constName, m[2]);
  }

  for (const [id, constName] of idToConst) {
    const label = constToLabel.get(constName) || '';
    if (!label) notes.push(`取不到中文名：${id}（常量 ${constName}）`);
    views.push({
      id,
      constName,
      module: plugin.module,
      moduleName: plugin.name,
      label,
      source: constToId.get(constName)?.source || '',
    });
  }
}

const list = views.sort((a, b) => a.module.localeCompare(b.module) || a.id.localeCompare(b.id));
const noLabel = list.filter((v) => !v.label);
const summary = {
  generatedAt: new Date().toISOString(),
  total: list.length,
  byModule: PLUGINS.reduce((acc, p) => ((acc[p.module] = list.filter((v) => v.module === p.module).length), acc), {}),
  labeled: list.length - noLabel.length,
  withoutLabel: noLabel.map((v) => v.id),
  notes,
};

fs.mkdirSync(OUT_DOCS, { recursive: true });
fs.mkdirSync(OUT_TS, { recursive: true });
fs.writeFileSync(path.join(OUT_DOCS, 'legacy-view-ids.json'), JSON.stringify({ summary, views: list }, null, 2), 'utf8');

const T = [];
T.push('// M0-2 视图 id 兼容表 · 由 scripts/view-ids.mjs 从 legacy 源码抽出，勿手改。');
T.push('// 硬约束：这些 id 是用户 workspace.json 里存的字符串，一个都不许改、不许删。');
T.push('');
T.push('export type WorkbenchModule = "changelog" | "outline" | "knowledge";');
T.push('');
T.push('export interface LegacyViewId {');
T.push('  /** 旧插件注册的视图 type，必须原样继续注册 */');
T.push('  readonly id: string;');
T.push('  readonly module: WorkbenchModule;');
T.push('  /** 视图自己的中文名（源码 getDisplayText 的字面量，空串表示未声明） */');
T.push('  readonly label: string;');
T.push('  /** 旧代码里的常量名，迁移时按它对上号 */');
T.push('  readonly constName: string;');
T.push('  readonly source: string;');
T.push('}');
T.push('');
T.push('export const LEGACY_VIEW_IDS: readonly LegacyViewId[] = [');
for (const v of list) {
  T.push(`  { id: ${JSON.stringify(v.id)}, module: ${JSON.stringify(v.module)}, label: ${JSON.stringify(v.label)}, constName: ${JSON.stringify(v.constName)}, source: ${JSON.stringify(v.source)} },`);
}
T.push('];');
T.push('');
T.push('export const LEGACY_VIEW_ID_SET: ReadonlySet<string> = new Set(LEGACY_VIEW_IDS.map((v) => v.id));');
T.push('');
T.push('export function isLegacyViewId(id: string): boolean {');
T.push('  return LEGACY_VIEW_ID_SET.has(id);');
T.push('}');
T.push('');
T.push('export function viewsOfModule(module: WorkbenchModule): readonly LegacyViewId[] {');
T.push('  return LEGACY_VIEW_IDS.filter((v) => v.module === module);');
T.push('}');
T.push('');
fs.writeFileSync(path.join(OUT_TS, 'view-ids.ts'), T.join('\n'), 'utf8');

const L = [];
L.push(`# M0-2 视图 id 兼容表（${list.length} 个）`);
L.push('');
L.push('> 由 `scripts/view-ids.mjs` 抽出。id 取 `*_VIEW_TYPE` 常量声明，中文名取各视图 `getDisplayText()` 的字面量，两趟 join。');
L.push('');
L.push('## 总量');
L.push('');
L.push('| 模块 | 视图 | 来源 |');
L.push('| --- | --- | --- |');
for (const p of PLUGINS) L.push(`| ${p.name} \`${p.module}\` | ${summary.byModule[p.module]} | ${p.dir} |`);
L.push(`| **合计** | **${summary.total}** | 有中文名 ${summary.labeled} / 无 ${summary.total - summary.labeled} |`);
L.push('');
L.push('## 一个要更正的数字');
L.push('');
L.push('研究稿早期写"52 个视图"，逐个读注册清单是 **51**：01 的 `registerViews()` 里正好 22 个 `reg()` 调用（不是 23），02 是 17，03 的 `ALL_VIEW_TYPES` 是 12。22 + 17 + 12 = 51。');
L.push('');
L.push('## 清单');
L.push('');
L.push('| # | id | 模块 | 中文名 | 常量 | 来源 |');
L.push('| --- | --- | --- | --- | --- | --- |');
list.forEach((v, i) => L.push(`| ${i + 1} | \`${v.id}\` | ${v.module} | ${v.label || '_（未声明）_'} | \`${v.constName}\` | \`${v.source}\` |`));
L.push('');
if (noLabel.length) {
  L.push('## 源码没写中文名的');
  L.push('');
  L.push(noLabel.map((v) => `- \`${v.id}\`（\`${v.constName}\`，${v.source || '来源未定位'}）`).join('\n'));
  L.push('');
}
L.push('## 结论：id 一个都不改');
L.push('');
L.push('- 这些 id 会被 Obsidian 原样写进 `workspace.json`。改一个，用户那侧的标签页就变空白，且插件侧无法自动修复。');
L.push('- 新插件**原样继续注册这些 id**，不做"新 id + 旧 id 双注册"：双注册会让同一个视图在"新建视图"菜单里出现两份。');
L.push('- 合并带来的变化只发生在导航层（3 个一级模块、6 个二级组决定分类与入口），与 id 无关。');
fs.writeFileSync(path.join(OUT_DOCS, '06-M0-2-视图id.md'), L.join('\n'), 'utf8');

console.log(JSON.stringify(summary, null, 2));
console.log(`\n共 ${list.length} 个：` + Object.entries(summary.byModule).map(([k, v]) => `${k} ${v}`).join(' / ') + `，有中文名 ${summary.labeled}`);
