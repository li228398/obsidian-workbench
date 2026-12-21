// 部署：把构建产物复制到某个库的插件目录（M1-1）
// 用法（仓根）：
//   node scripts/deploy.mjs --target "D:\...\<库>\.obsidian\plugins\obsidian-workbench"
//   node scripts/deploy.mjs --target "..." --dry        # 只打印会做什么
//   node scripts/deploy.mjs --target "..." --no-mobile  # 不同步桌面移动端复制包
// 安全线：复制 manifest.json / main.js / styles.css 与资源目录 fonts/、assets/（字体与五季背景素材，
// 运行时经 adapter.getResourcePath 按插件目录读取）；绝不碰 data.json（用户数据在那边，别覆盖）。
// 额外：每次部署同时同步一份到桌面「移动工作台插件复制包\obsidian-workbench」，方便直接拷去手机。

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : undefined;
};
const dry = args.includes('--dry');
const noMobile = args.includes('--no-mobile');
const target = arg('target');
const files = ['manifest.json', 'main.js', 'styles.css', 'README.md', 'CHANGELOG.md'];
const required = ['manifest.json', 'main.js', 'styles.css'];
const dirs = ['fonts', 'assets'];
const mobileDir = path.resolve('C:/Users/22839/Desktop/移动工作台插件复制包/obsidian-workbench');

if (!target) {
  console.error('缺 --target，例：--target "D:\\库\\.obsidian\\plugins\\obsidian-workbench"');
  process.exit(1);
}
const missing = required.filter((f) => !fs.existsSync(f));
if (missing.length) {
  console.error('缺构建产物：' + missing.join(', ') + '；先在仓根跑 npm run build');
  process.exit(1);
}

function deployTo(dest, label) {
  console.log(`[deploy] ${label} → ${dest}${dry ? '（dry run）' : ''}`);
  if (!dry) fs.mkdirSync(dest, { recursive: true });
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    const to = path.join(dest, f);
    const size = fs.statSync(f).size;
    console.log(`  ${f} ${(size / 1024).toFixed(1)}KB`);
    if (!dry) fs.copyFileSync(f, to);
  }
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    const names = fs.readdirSync(d).filter((n) => fs.statSync(path.join(d, n)).isFile());
    const total = names.reduce((sum, n) => sum + fs.statSync(path.join(d, n)).size, 0);
    console.log(`  ${d}/ ${names.length} 个文件 ${(total / 1024).toFixed(1)}KB`);
    if (!dry) {
      fs.mkdirSync(path.join(dest, d), { recursive: true });
      for (const n of names) fs.copyFileSync(path.join(d, n), path.join(dest, d, n));
    }
  }
  if (fs.existsSync(path.join(dest, 'data.json'))) {
    console.log('  data.json 已存在，保留原文件（未覆盖）');
  }
}

const dest = path.resolve(target);
deployTo(dest, '目标');
if (!noMobile && path.normalize(dest).toLowerCase() !== path.normalize(mobileDir).toLowerCase()) {
  deployTo(mobileDir, '桌面移动包');
}
console.log(`[deploy] ${dry ? '演练完成' : '完成'}；到 Obsidian 里重载插件（或重启）生效`);