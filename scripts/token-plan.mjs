// M0-1 第二步：分类 + 冲突 + 提议主令牌
// 输入 docs/tokens/tokens-raw.json（由 token-inventory.mjs 生成）
// 输出 docs/tokens/02-分类与冲突.md 与 docs/tokens/03-映射提议.json
// 分类原则：只统一「全局设计令牌」（--vc-* / --hb-* / --ds-* / --hd-*），
// 组件局部令牌（--ftoc-* / --hc-* / --chip-* 等）留在模块里，不并进主令牌。

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'tokens', 'tokens-raw.json'), 'utf8'));

const GLOBAL_PREFIX = /^--(vc|hb|ds|hd)-/;

function category(t) {
  const n = t.name.toLowerCase();
  const v = t.value.toLowerCase();
  if (/(^|-)shadow/.test(n)) return 'shadow';
  if (/(^|-)(fw|font-weight)/.test(n)) return 'weight';
  if (/(^|-)(lh|line-height)/.test(n)) return 'leading';
  if (/(^|-)(fs|font-size|font)(-|$)/.test(n)) return 'font-size';
  if (/(^|-)(ico|icon)/.test(n)) return 'icon';
  if (/(^|-)(r|radius)(-|$)/.test(n)) return 'radius';
  if (/(^|-)(sp|space|spacing|gap|pad|padding|margin|inset|px|py|mx|my)(-|$)/.test(n)) return 'space';
  if (/(^|-)z(-|$)/.test(n)) return 'z';
  if (/(duration|delay|ease|cubic|transition)/.test(n)) return 'motion';
  if (/(^|-)color|(^|-)c-|-bg$|^--.*(ink|paper|line|border|blue|ice|gold|wash|deep|mute|text)/.test(n)) return 'color';
  if (/^#|^rgb|^hsl|^color-mix/.test(v)) return 'color';
  return 'other';
}

const tokens = raw.tokens.map((t) => ({
  ...t,
  global: GLOBAL_PREFIX.test(t.name),
  cat: category(t),
}));

const globals = tokens.filter((t) => t.global);
const locals = tokens.filter((t) => !t.global);

// 同一语义槽（去掉插件前缀后的名字）在不同插件里取值不同 → 真冲突
const slot = (name) => name.replace(/^--(vc|hb|ds|hd)-/, '');
const bySlot = new Map();
for (const t of globals) {
  const s = slot(t.name);
  if (!bySlot.has(s)) bySlot.set(s, []);
  bySlot.get(s).push(t);
}
const slotConflicts = [...bySlot.entries()]
  .filter(([, list]) => new Set(list.map((x) => x.value)).size > 1)
  .map(([s, list]) => ({ slot: s, variants: list.map((x) => ({ name: x.name, value: x.value })) }));

// 每类别：值 → 名字
const catMap = new Map();
for (const t of globals) {
  if (!catMap.has(t.cat)) catMap.set(t.cat, new Map());
  const m = catMap.get(t.cat);
  if (!m.has(t.value)) m.set(t.value, []);
  m.get(t.value).push(t.name);
}

const return_ = {
  summary: {
    total: tokens.length,
    globals: globals.length,
    locals: locals.length,
    slotConflicts: slotConflicts.length,
  },
  slotConflicts,
  categories: [...catMap.entries()].map(([cat, m]) => ({
    cat,
    distinctValues: m.size,
    tokens: [...m.values()].reduce((s, a) => s + a.length, 0),
    values: [...m.entries()].sort((a, b) => b[1].length - a[1].length).map(([value, names]) => ({ value, names })),
  })),
};

fs.writeFileSync(path.join(ROOT, 'docs', 'tokens', '03-分类.json'), JSON.stringify(return_, null, 2), 'utf8');

const L = [];
L.push('# M0-1 分类与冲突');
L.push('');
L.push(`> 由 \`scripts/token-plan.mjs\` 生成。全局令牌按前缀判定（\`--vc/hb/ds/hd-\`），其余视为组件局部令牌。`);
L.push('');
L.push('| 指标 | 值 |');
L.push('| --- | --- |');
L.push(`| 令牌名字总数 | ${return_.summary.total} |`);
L.push(`| 全局令牌 | ${return_.summary.globals} |`);
L.push(`| 组件局部令牌（不并入） | ${return_.summary.locals} |`);
L.push(`| 同槽不同值的真冲突 | ${return_.summary.slotConflicts} |`);
L.push('');
L.push('## 各类别规模');
L.push('');
L.push('| 类别 | 令牌数 | 不同取值 |');
L.push('| --- | --- | --- |');
for (const c of return_.categories) L.push(`| ${c.cat} | ${c.tokens} | ${c.distinctValues} |`);
L.push('');
L.push('## 同槽不同值（必须人工裁决，不许脚本擅自选一个）');
L.push('');
L.push('| 语义槽 | 各插件取值 |');
L.push('| --- | --- |');
for (const c of return_.slotConflicts) L.push(`| \`${c.slot}\` | ${c.variants.map((v) => `\`${v.name}\` = ${v.value}`).join('<br>')} |`);
L.push('');
for (const c of return_.categories) {
  L.push(`## ${c.cat}（${c.tokens} 个令牌 / ${c.distinctValues} 个取值）`);
  L.push('');
  L.push('| 取值 | 使用该取值的令牌 |');
  L.push('| --- | --- |');
  for (const v of c.values) L.push(`| \`${v.value}\` | ${v.names.map((n) => `\`${n}\``).join(' ')} |`);
  L.push('');
}
fs.writeFileSync(path.join(ROOT, 'docs', 'tokens', '02-分类与冲突.md'), L.join('\n'), 'utf8');

console.log(JSON.stringify(return_.summary, null, 2));
console.log('\n分类规模：');
for (const c of return_.categories) console.log(`  ${c.cat}: ${c.tokens} 令牌 / ${c.distinctValues} 取值`);
console.log('\n真冲突（前 20）：');
for (const c of return_.slotConflicts.slice(0, 20)) console.log(`  ${c.slot}: ` + c.variants.map((v) => `${v.name}=${v.value}`).join(' | '));
