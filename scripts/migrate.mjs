// M0-4 迁移演练（只读源、写到 .build 下，绝不改测试库）
// 用法（新仓根）：
//   node scripts/migrate.mjs                     # 干跑：只出计划与报告
//   node scripts/migrate.mjs --apply             # 真的产出 workbench-data.json（写 .build/migrate-test）
//   node scripts/migrate.mjs --src "D:\...\.obsidian\plugins" --out ".build/migrate-test"
//
// 安全线：无论 --apply 与否，都先给三份旧 data.json 做一份备份到 <out>/backup-<时间>/；
// 目标文件永远写在 <out> 下，不会写进任何插件的 data.json。

import fs from 'node:fs';
import path from 'node:path';
import { buildPlan, compose, verify, PLUGIN_LABEL } from '../src/core/migrate/plan.ts';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const apply = args.includes('--apply');

const ROOT = process.cwd();
const SRC = arg('src', 'D:\\A总和插件开发仓库\\obsidian 笔记和高亮块测试库\\.obsidian\\plugins');
const OUT = path.resolve(ROOT, arg('out', '.build/migrate-test'));
const FILES = {
  '01': ['vault-changelog', 'data.json'],
  '02': ['obsidian-highlight-blocks', 'data.json'],
  '03': ['测试重复大纲', 'data.json'],
};

const snapshots = {};
const missing = [];
for (const [plugin, [dir, file]] of Object.entries(FILES)) {
  const p = path.join(SRC, dir, file);
  if (!fs.existsSync(p)) {
    missing.push(`${PLUGIN_LABEL[plugin]}（${p}）`);
    continue;
  }
  try {
    snapshots[plugin] = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    missing.push(`${PLUGIN_LABEL[plugin]}（解析失败：${e.message}）`);
  }
}

if (!Object.keys(snapshots).length) {
  console.error('三份旧 data.json 一份都没读到，检查 --src：' + SRC);
  process.exit(1);
}

const plan = buildPlan(snapshots);
const { data, issues } = compose(snapshots, plan);
const verifyIssues = verify(data);
const settingsCount = Object.values(data.modules).reduce((s, m) => s + Object.keys(m).length, 0);
const stateCount = data.state ? Object.values(data.state).reduce((s, m) => s + Object.keys(m).length, 0) : 0;

fs.mkdirSync(OUT, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupDir = path.join(OUT, 'backup-' + stamp);
fs.mkdirSync(backupDir, { recursive: true });
for (const [plugin, [dir, file]] of Object.entries(FILES)) {
  const src = path.join(SRC, dir, file);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(backupDir, `${plugin}-${file}`));
}

const lines = [];
lines.push('# 迁移演练报告');
lines.push('');
lines.push(`- 时间：${new Date().toISOString()}`);
lines.push(`- 源：\`${SRC}\``);
lines.push(`- 输出：\`${OUT}\``);
lines.push(`- 备份：\`${path.relative(OUT, backupDir)}\`（三份原文件副本，只做对账用）`);
lines.push('');
lines.push('## 总量');
lines.push('');
lines.push('| 指标 | 值 |');
lines.push('| --- | --- |');
lines.push(`| 旧键总数（02 设置包已展开） | ${plan.entries.length} |`);
for (const p of ['01', '02', '03']) lines.push(`| ${PLUGIN_LABEL[p]} | ${plan.byPlugin[p] || 0} |`);
lines.push(`| 设置项（→ modules.*） | ${plan.counts.setting} |`);
lines.push(`| 界面状态（→ state.*） | ${plan.counts.state} |`);
lines.push(`| 数据/缓存（不搬） | ${plan.counts.data} |`);
lines.push(`| 实际写入 modules 的键 | ${settingsCount} |`);
lines.push(`| 实际写入 state 的键 | ${stateCount} |`);
lines.push('');
if (missing.length) {
  lines.push('## 没读到的源');
  lines.push('');
  for (const m of missing) lines.push(`- ${m}`);
  lines.push('');
}
if (issues.length || verifyIssues.length) {
  lines.push('## 问题');
  lines.push('');
  for (const i of [...issues, ...verifyIssues]) lines.push(`- ${i}`);
  lines.push('');
}
lines.push('## 不搬的数据（原样留在旧插件里）');
lines.push('');
for (const e of plan.entries.filter((x) => x.kind === 'data')) {
  lines.push(`- \`${PLUGIN_LABEL[e.plugin]} / ${e.from}\` — ${e.reason}`);
}
lines.push('');
lines.push('## 按名字推测、需人眼过一遍的界面状态（前 30）');
lines.push('');
for (const e of plan.entries.filter((x) => x.kind === 'state').slice(0, 30)) {
  lines.push(`- \`${PLUGIN_LABEL[e.plugin]} / ${e.from}\` → \`${e.to}\` — ${e.reason}`);
}
lines.push('');
lines.push('## 设置项逐条（按模块）');
lines.push('');
for (const [id, bag] of Object.entries(data.modules)) {
  const keys = Object.keys(bag);
  lines.push(`### ${id}（${keys.length}）`);
  lines.push('');
  lines.push(keys.map((k) => '`' + k + '`').join(' '));
  lines.push('');
}
fs.writeFileSync(path.join(OUT, 'migration-report.md'), lines.join('\n'), 'utf8');

if (apply) {
  fs.writeFileSync(path.join(OUT, 'workbench-data.json'), JSON.stringify(data, null, 2), 'utf8');
  console.log('已写出 ' + path.relative(ROOT, path.join(OUT, 'workbench-data.json')));
}

console.log(JSON.stringify({
  total: plan.entries.length,
  byPlugin: plan.byPlugin,
  counts: plan.counts,
  written: { modules: settingsCount, state: stateCount },
  issues: issues.length + verifyIssues.length,
  missing,
  backup: path.relative(ROOT, backupDir),
  report: path.relative(ROOT, path.join(OUT, 'migration-report.md')),
  applied: apply,
}, null, 2));
