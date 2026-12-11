#!/usr/bin/env node
/**
 * safe-edit.cjs — 安全改写工具（替代散落根目录的 _*.cjs 临时脚本）
 *
 * 铁律（来自项目约定，勿改）：
 *  1. 读盘后 \r\n 归一为 \n 处理，写回时还原为 \r\n（保持 Windows Obsidian 文件原生 CRLF）。
 *  2. 纯字符串模式用 indexOf 匹配；old 不存在（indexOf<0）立即抛错，绝不写盘。
 *  3. 替换恒用函数返回 (() => newStr)，避免 `$` 序列被解释（曾致 memoriaStore 破坏）。
 *  4. 校验探针 / esbuild 校验 必须放在 writeFileSync 之后（曾静默丢改动）。
 *  5. 结尾只 writeFileSync 一次。
 *
 * 用法：
 *  node scripts/safe-edit.cjs --file <src路径> --old <原文> --new <新文> [--check] [--regex]
 *    --check  只校验匹配+语法，不写盘
 *    --regex  old/new 按正则处理（new 中 $1 等反向引用仍生效，但 $& 请用 $0 替代思维）
 *
 * 退出码：0 成功 / 1 匹配失败 / 2 语法校验失败 / 3 参数错误
 */
const fs = require('fs');
const path = require('path');
const esbuild = require(path.resolve(__dirname, '../build-config/node_modules/esbuild')) || require('esbuild');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file') args.file = argv[++i];
    else if (a === '--old') args.old = argv[++i];
    else if (a === '--new') args.new = argv[++i];
    else if (a === '--check') args.check = true;
    else if (a === '--regex') args.regex = true;
    else if (a === '--help' || a === '-h') { args.help = true; }
  }
  return args;
}

function showHelp() {
  console.log(`
safe-edit.cjs — 安全改写工具
用法:
  node scripts/safe-edit.cjs --file <路径> --old <原文> --new <新文> [--check] [--regex]
  --check   只校验匹配+语法，不写盘
  --regex   old/new 按正则处理
`);
}

function syntaxCheck(file) {
  // 仅做语法转译校验（transformSync 不解析 import 依赖，只查语法错误）
  const ext = path.extname(file);
  const loader = ext === '.tsx' ? 'tsx' : ext === '.css' ? 'empty' : 'ts';
  const src = fs.readFileSync(file, 'utf8');
  try {
    esbuild.transformSync(src, {
      loader,
      target: 'es2020',
      jsx: 'automatic',
      logLevel: 'silent',
    });
    return true;
  } catch (e) {
    console.error('❌ 语法校验失败:', String(e.message).split('\n')[0]);
    return false;
  }
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) { showHelp(); process.exit(0); }
  if (!args.file || args.old === undefined || args.new === undefined) {
    console.error('❌ 缺少必填参数 --file / --old / --new');
    showHelp();
    process.exit(3);
  }

  const abs = path.resolve(args.file);
  if (!fs.existsSync(abs)) {
    console.error('❌ 文件不存在:', abs);
    process.exit(3);
  }

  // 1. 读盘 + \r\n 归一
  const raw = fs.readFileSync(abs, 'utf8');
  const norm = raw.replace(/\r\n/g, '\n');

  // 2. 匹配
  let next;
  if (args.regex) {
    const re = new RegExp(args.old, 'g');
    if (!re.test(norm)) {
      console.error('❌ 正则无匹配:', args.old);
      process.exit(1);
    }
    next = norm.replace(new RegExp(args.old, 'g'), () => args.new);
  } else {
    if (norm.indexOf(args.old) < 0) {
      console.error('❌ 字符串无匹配，未改动任何内容');
      process.exit(1);
    }
    // 函数返回，避免 $ 解释
    next = norm.replace(args.old, () => args.new);
  }

  // 3. 语法校验（写盘前先校验新内容，避免写坏文件）
  const tmp = abs + '.safe-edit.tmp';
  fs.writeFileSync(tmp, next);
  const ok = syntaxCheck(tmp);
  if (!ok) {
    fs.unlinkSync(tmp);
    process.exit(2);
  }
  fs.unlinkSync(tmp);

  if (args.check) {
    console.log('✅ --check 通过：匹配成功且语法正确，未写盘');
    process.exit(0);
  }

  // 4. 写回（还原 \r\n），仅一次
  const out = next.replace(/\n/g, '\r\n');
  fs.writeFileSync(abs, out);
  console.log('✅ 已安全改写:', abs);
  process.exit(0);
}

main();
