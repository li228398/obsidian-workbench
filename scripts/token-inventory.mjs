// M0-1 令牌盘点：扫描三个旧插件 src/styles.css，抽出自定义属性定义，
// 输出（1）原始清单 JSON（2）按取值分组的归并候选表（3）控制台摘要。
// 只读 legacy/，不改任何东西。
// 用法（新仓根）：node scripts/token-inventory.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const LEGACY = path.join(ROOT, 'legacy');
const OUT_DIR = path.join(ROOT, 'docs', 'tokens');

const PLUGINS = [
  { id: '01', dir: '01-更好的仓库', prefix: '--vc-' },
  { id: '02', dir: '02-高亮块', prefix: '--hb-' },
  { id: '03', dir: '03-超级大纲', prefix: '--ds-' },
];

// 一个 CSS 里可能同时有 --ds-* 与 --hd-*（03），01/02 也可能混前缀，所以按实际名字归类，不按目录猜。
const PREFIX = [/^--vc-/, /^--hb-/, /^--ds-/, /^--hd-/, /^--wb-/];

function readCss(plugin) {
  const p = path.join(LEGACY, plugin.dir, 'src', 'styles.css');
  if (!fs.existsSync(p)) throw new Error(`缺文件：${p}`);
  return fs.readFileSync(p, 'utf8');
}

const DECL = /(--[a-zA-Z0-9-_]+)\s*:\s*([^;{}]+);/g;

// 去掉 /* */ 注释但保留换行，避免注释里的冒号被当成声明（--ds-ico-1 曾因此吃到脏值）
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function collect() {
  const byName = new Map(); // name -> { value, decls:[{plugin,line}], prefixes:Set }
  for (const plugin of PLUGINS) {
    const css = stripComments(readCss(plugin));
    const lines = css.split(/\r?\n/);
    let m;
    DECL.lastIndex = 0;
    while ((m = DECL.exec(css)) !== null) {
      const name = m[1];
      const value = m[2].trim().replace(/\s+/g, ' ');
      const line = css.slice(0, m.index).split('\n').length;
      if (!byName.has(name)) byName.set(name, { name, value, decls: [] });
      const rec = byName.get(name);
      // 同名多次定义（媒体查询/主题覆盖）取最后一次为「当前值」，同时记全部取值
      rec.decls.push({ plugin: plugin.id, line, value });
      rec.value = value;
    }
  }
  return byName;
}

function normalizeValue(v) {
  return v.toLowerCase().replace(/\s+/g, ' ').replace(/,\s*/g, ',').trim();
}

function prefixOf(name) {
  const hit = PREFIX.find((re) => re.test(name));
  return hit ? hit.source.replace('^', '').replace('-', '').replace('--', '') : 'other';
}

const byName = collect();
const all = [...byName.values()].map((r) => ({
  name: r.name,
  value: r.value,
  prefix: prefixOf(r.name),
  declCount: r.decls.length,
  plugins: [...new Set(r.decls.map((d) => d.plugin))].sort(),
  values: [...new Set(r.decls.map((d) => d.value))],
}));

// 按归一值分组，找「同一取值被多个名字重复定义」
const byValue = new Map();
for (const t of all) {
  const k = normalizeValue(t.value);
  if (!byValue.has(k)) byValue.set(k, []);
  byValue.get(k).push(t);
}

const groups = [...byValue.entries()]
  .map(([value, list]) => ({
    value,
    names: list.map((t) => t.name).sort(),
    prefixes: [...new Set(list.map((t) => t.prefix))].sort(),
    totalDecls: list.reduce((s, t) => s + t.declCount, 0),
  }))
  .sort((a, b) => b.names.length - a.names.length || a.value.localeCompare(b.value));

// 归类：颜色 / 尺寸 / 字体 / 阴影 / 其它
function kindOf(value) {
  if (/^#|^rgb|^hsl|^color-mix|^var\(--.*(color|blue|ink|paper|line|bg|fg)/i.test(value)) return 'color';
  if (/^-?\d*\.?\d+(px|rem|em|%|vh|vw|ch)$/i.test(value)) return 'size';
  if (/var\(--[a-z-]*(font|fs|fw|lh)/i.test(value) || /^\d+(\.\d+)?$/.test(value)) return 'font';
  if (/shadow|cubic-bezier|ease|ms$|s$/.test(value)) return 'motion';
  return 'other';
}

const summary = {
  generatedAt: new Date().toISOString(),
  plugins: PLUGINS.map((p) => ({ id: p.id, dir: p.dir })),
  totalTokens: all.length,
  byPrefix: all.reduce((acc, t) => ((acc[t.prefix] = (acc[t.prefix] || 0) + 1), acc), {}),
  distinctValues: byValue.size,
  duplicateValueGroups: groups.filter((g) => g.names.length > 1).length,
  tokensInDuplicates: groups.filter((g) => g.names.length > 1).reduce((s, g) => s + g.names.length, 0),
  kinds: all.reduce((acc, t) => ((acc[kindOf(t.value)] = (acc[kindOf(t.value)] || 0) + 1), acc), {}),
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'tokens-raw.json'), JSON.stringify({ summary, tokens: all, valueGroups: groups }, null, 2), 'utf8');

// markdown 报告
const lines = [];
lines.push('# M0-1 令牌盘点（原始）');
lines.push('');
lines.push(`> 生成：${summary.generatedAt} · 由 \`scripts/token-inventory.mjs\` 扫描 \`legacy/*/src/styles.css\``);
lines.push('');
lines.push('## 总量');
lines.push('');
lines.push('| 指标 | 值 |');
lines.push('| --- | --- |');
lines.push(`| 令牌总数（按名字去重） | ${summary.totalTokens} |`);
lines.push(`| 不同取值 | ${summary.distinctValues} |`);
lines.push(`| 多名字同取值的组 | ${summary.duplicateValueGroups} |`);
lines.push(`| 落在重复组里的令牌 | ${summary.tokensInDuplicates} |`);
lines.push('');
lines.push('按前缀：' + Object.entries(summary.byPrefix).map(([k, v]) => `\`${k}\` ${v}`).join(' / '));
lines.push('');
lines.push('按取值类型：' + Object.entries(summary.kinds).map(([k, v]) => `${k} ${v}`).join(' / '));
lines.push('');
lines.push('## 重复最重的取值（前 40 组）');
lines.push('');
lines.push('| 取值 | 名字数 | 前缀 | 名字 |');
lines.push('| --- | --- | --- | --- |');
for (const g of groups.filter((g) => g.names.length > 1).slice(0, 40)) {
  lines.push(`| \`${g.value}\` | ${g.names.length} | ${g.prefixes.join('/')} | ${g.names.join('<br>')} |`);
}
lines.push('');
fs.writeFileSync(path.join(OUT_DIR, '01-盘点.md'), lines.join('\n'), 'utf8');

console.log(JSON.stringify(summary, null, 2));
console.log('\n多名字同取值组（前 15）：');
for (const g of groups.filter((g) => g.names.length > 1).slice(0, 15)) {
  console.log(`  ${g.value}  ←  ${g.names.join(', ')}`);
}
