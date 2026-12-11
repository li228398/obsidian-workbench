// 部署：把构建产物复制到某个库的插件目录（M1-1）
// 用法（仓根）：
//   node scripts/deploy.mjs --target "D:\...\<库>\.obsidian\plugins\obsidian-workbench"
//   node scripts/deploy.mjs --target "..." --dry        # 只打印会做什么
// 安全线：只复制 manifest.json / main.js / styles.css，绝不碰 data.json（用户数据在那边，别覆盖）。

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : undefined;
};
const dry = args.includes('--dry');
const target = arg('target');
const files = ['manifest.json', 'main.js', 'styles.css'];

if (!target) {
  console.error('缺 --target，例：--target "D:\\库\\.obsidian\\plugins\\obsidian-workbench"');
  process.exit(1);
}
const missing = files.filter((f) => !fs.existsSync(f));
if (missing.length) {
  console.error('缺构建产物：' + missing.join(', ') + '；先在仓根跑 npm run build');
  process.exit(1);
}
const dest = path.resolve(target);
console.log(`[deploy] → ${dest}${dry ? '（dry run）' : ''}`);
if (!dry) fs.mkdirSync(dest, { recursive: true });
for (const f of files) {
  const to = path.join(dest, f);
  const size = fs.statSync(f).size;
  console.log(`  ${f} ${(size / 1024).toFixed(1)}KB`);
  if (!dry) fs.copyFileSync(f, to);
}
if (fs.existsSync(path.join(dest, 'data.json'))) {
  console.log('  data.json 已存在，保留原文件（未覆盖）');
}
console.log(`[deploy] ${dry ? '演练完成' : '完成'}；到 Obsidian 里重载插件（或重启）生效`);
