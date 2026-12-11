// M0-1c 颜色聚族：把 317 个全局令牌里的颜色类按"用途"聚成 8 族，
// 给出每族的令牌数、取值数与取值样本，作为后续命名与替换的底表。
// 只读 docs/tokens/tokens-raw.json，产出 docs/tokens/05-色彩族.md

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'tokens', 'tokens-raw.json'), 'utf8'));
// 口径唯一：颜色清单直接取 token-plan.mjs 的分类结果，避免两处各自判定得出两个数
const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'tokens', '03-分类.json'), 'utf8'));
const colorNames = new Set(plan.categories.find((c) => c.cat === 'color').values.flatMap((v) => v.names));

const RULES = [
  ['纸 / 底', /(paper|(^|-)bg|surface|sunken|page|shell|canvas|backdrop)/],
  ['墨 / 字', /(ink|text|fg$|-fg|muted|faint|title|sub$|-sub)/],
  ['线 / 边', /(line|border|rule|divider|stroke|outline)/],
  ['主蓝 / 冰', /(blue|ice|accent|wash)/],
  ['金 / 棕 / 暖', /(gold|honey|apricot|sienna|amber|clay|sediment|tag|warm|moss|green|leaf|forest|swamp|litter|glacier|bark|eco|flower|stem|frost|glow|mist)/],
  ['危险 / 成功 / 警告', /(danger|red|success|warn|error|(^|-)ok($|-))/],
  ['信号 / 图表 / 图形', /(signal|grade|strata|stream|rain|chart|star|dist|wr-|frag|(^|-)tm|sig|piece|fov|dash|hit-bg|stream)/],
  ['其余', /./],
];

const colors = raw.tokens.filter((t) => colorNames.has(t.name));

const fam = new Map(RULES.map(([name]) => [name, []]));
for (const t of colors) {
  const n = t.name.toLowerCase();
  const hit = RULES.find(([, re]) => re.test(n));
  fam.get(hit[0]).push(t);
}

// 跨插件同值计数：同一取值被几个不同插件用过
const valuePlugins = new Map();
for (const t of colors) {
  if (!valuePlugins.has(t.value)) valuePlugins.set(t.value, new Set());
  for (const p of t.plugins) valuePlugins.get(t.value).add(p);
}
const shared = [...valuePlugins.entries()].filter(([, s]) => s.size > 1);

const L = [];
L.push('# M0-1c 颜色聚族（底表）');
L.push('');
L.push(`> 由 \`scripts/color-families.mjs\` 从 \`tokens-raw.json\` 生成。全局颜色令牌 **${colors.length}** 个，取值 **${new Set(colors.map((t) => t.value)).size}** 个。`);
L.push('');
L.push('## 八族规模');
L.push('');
L.push('| 族 | 令牌 | 取值 | 取值样本（前 6） |');
L.push('| --- | --- | --- | --- |');
for (const [name, list] of fam) {
  const vals = [...new Set(list.map((t) => t.value))];
  L.push(`| ${name} | ${list.length} | ${vals.length} | ${vals.slice(0, 6).map((v) => `\`${v.length > 40 ? v.slice(0, 40) + '…' : v}\``).join(' ')} |`);
}
L.push('');
L.push('## 跨插件共用同一取值（合并的最低成本候选）');
L.push('');
L.push(`共 **${shared.length}** 个取值被两个及以上插件使用。`);
L.push('');
L.push('| 取值 | 用它的插件 | 令牌 |');
L.push('| --- | --- | --- |');
for (const [v, s] of shared.sort((a, b) => b[1].size - a[1].size).slice(0, 30)) {
  const names = colors.filter((t) => t.value === v).map((t) => `\`${t.name}\``);
  L.push(`| \`${v.length > 46 ? v.slice(0, 46) + '…' : v}\` | ${[...s].sort().join('/')} | ${names.join(' ')} |`);
}
L.push('');
L.push('## 每族明细');
L.push('');
for (const [name, list] of fam) {
  L.push(`### ${name}（${list.length}）`);
  L.push('');
  L.push('| 令牌 | 取值 | 定义处 |');
  L.push('| --- | --- | --- |');
  for (const t of list.sort((a, b) => a.name.localeCompare(b.name))) {
    const v = t.value.length > 60 ? t.value.slice(0, 60) + '…' : t.value;
    L.push(`| \`${t.name}\` | \`${v}\` | ${t.declCount} |`);
  }
  L.push('');
}
fs.writeFileSync(path.join(ROOT, 'docs', 'tokens', '05-色彩族.md'), L.join('\n'), 'utf8');

console.log(`颜色令牌 ${colors.length} / 取值 ${new Set(colors.map((t) => t.value)).size} / 跨插件同值 ${shared.length}`);
for (const [name, list] of fam) console.log(`  ${name}: ${list.length} 令牌 / ${new Set(list.map((t) => t.value)).size} 取值`);
