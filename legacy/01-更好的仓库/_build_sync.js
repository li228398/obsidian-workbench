// 构建 + 符号校验 + 同步到测试库。
// 安全约束：仅复制本插件三文件到写死的精确目标目录，绝不遍历/删除兄弟插件。
// 2026-09-30 修正：① 部署目标原写死为不存在的 `仓库监管测试`，改为真实部署目录 `vault-changelog`；
//                  ② git 提交由 `git add -A`（会捎带 WIP）收紧为只提交构建产物。
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// 本工程根目录（含 src/ 与已构建产物）
const base = 'D:\\A总和插件开发仓库\\插件源码整合\\腾讯开发新仓库变动插件\\新仓库变动插件';

console.log('Building...');
execSync('node esbuild.config.cjs production', { stdio: 'inherit', cwd: base });

fs.copyFileSync(path.join(base, 'src', 'styles.css'), path.join(base, 'styles.css'));
console.log('styles.css copied');

const m = fs.readFileSync(path.join(base, 'main.js'), 'utf8');
const s = fs.readFileSync(path.join(base, 'styles.css'), 'utf8');

// 验证关键符号（与当前功能对应，按需增删）
const checks = [
  ['vc-bs-toolbar-row (compact toolbar)', m.includes('vc-bs-toolbar-row')],
  ['vc-bs-toolbar-advanced (collapsible panel)', m.includes('vc-bs-toolbar-advanced')],
  ['vc-book-icon-btn (icon buttons replace text)', m.includes('vc-book-icon-btn')],
  ['.vc-book-icon-btn css', s.includes('.vc-book-icon-btn')],
  ['vc-bs-adv-toggle', m.includes('vc-bs-adv-toggle')],
  ['tagColor (tag tree color)', m.includes('tagColor')],
];
let allOk = true;
for (const [name, ok] of checks) {
  console.log(name + ':', ok ? 'OK' : 'MISSING');
  if (!ok) allOk = false;
}

if (!allOk) {
  console.error('\nSOME CHECKS FAILED!');
  process.exit(1);
}

// git（在工程目录内提交，路径已限定，不会触碰其它仓库）
// 只提交本次构建产物，避免 `git add -A` 捎带用户其它 WIP（安全铁律）。
try {
  execSync('git add main.js styles.css manifest.json versions.json', { stdio: 'inherit', cwd: base });
  execSync('git commit -q -m "build: 自动构建同步"', { stdio: 'inherit', cwd: base });
  console.log('COMMITTED');
} catch (e) {
  console.log('git commit skipped (', e.message.split('\n')[0], ')');
}

// 同步到精确目标目录（仅本插件目录，不含兄弟插件）
const targets = [
  'D:\\A总和插件开发仓库\\obsidian 笔记和高亮块测试库\\.obsidian\\plugins\\vault-changelog',
  'D:\\A总和插件开发仓库\\移动端便捷复制插件包\\vault-changelog',
];
const files = ['main.js', 'manifest.json', 'styles.css'];
for (const t of targets) {
  fs.mkdirSync(t, { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(base, f), path.join(t, f));
  console.log('SYNCED ->', t);
}
console.log('ALL_DONE');
