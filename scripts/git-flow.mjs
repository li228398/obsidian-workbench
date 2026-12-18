// 轻量 trunk 工作流（单人 + AI 高频小批次版）
//
// 常用：
//   npm run git:save -- "fix: 说明"         verify + 本地提交（不推送）
//   npm run git:checkpoint -- "批次说明"    verify + 提交（如有改动）+ 推送当前分支
//   npm run git:branch -- fix/short-name    可选：高风险/跨多轮时开短分支（不自动推送）
//   npm run git:merge                        可选：短分支 verify 后合回 main 并本地清理
//
// 口径：
// - main 是唯一长期主干；小批次直接提交 main。
// - 推送按检查点执行：批次完成、当天收尾、换设备或大改前；不每次提交都推，也不长期不推。
// - 文档/记忆/台账已在 .gitignore 排除，只提交代码、脚本与运行产物。
// - 发布归档仍由 npm run release:snapshot 负责；本脚本不自动改版本号。

import { spawnSync } from "node:child_process";

const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";
const args = process.argv.slice(2);
const command = args[0];
const rest = args.slice(1);
const flags = new Set(rest.filter((item) => item.startsWith("--")));
const positional = rest.filter((item) => !item.startsWith("--"));

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: process.cwd(),
    stdio: options.stdio ?? "inherit",
    encoding: options.encoding ?? "utf8",
    maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
    // 仅 Windows 下调用 npm.cmd 需要 shell 解析；git 直接走参数数组，避免消息里的空格/中文被拆成多个 pathspec。
    shell: options.shell ?? (isWin && cmd === npm),
  });
  if (result.error) console.error(`[git] 无法执行 ${cmd}:`, result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
  return (result.stdout ?? "").trim();
}

function git(...gitArgs) {
  let options = {};
  const last = gitArgs[gitArgs.length - 1];
  if (last && typeof last === "object" && !Array.isArray(last)) options = gitArgs.pop();
  return run("git", gitArgs, options);
}

function currentBranch() {
  return git("branch", "--show-current", { stdio: ["ignore", "pipe", "ignore"] });
}

function hasChanges() {
  return git("status", "--porcelain", { stdio: ["ignore", "pipe", "ignore"] }).length > 0;
}

function assertClean(action) {
  if (hasChanges()) {
    console.error(`[git] 工作区有未提交改动，不能执行 ${action}；请先 npm run git:save。`);
    process.exit(1);
  }
}

function hasUpstream() {
  const result = spawnSync("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "ignore"],
  });
  return result.status === 0;
}

function pushCurrent() {
  const branch = currentBranch();
  if (!branch) {
    console.error("[git] 当前处于 detached HEAD，不能推送。");
    process.exit(1);
  }
  if (hasUpstream()) git("push");
  else git("push", "-u", "origin", "HEAD");
  console.log(`[git] 已推送 ${branch}。`);
}

function save(message) {
  if (!hasChanges()) {
    console.log("[git] 工作区干净，无需提交。");
    return false;
  }
  const msg = message || "chore: 保存工作批次";
  if (!flags.has("--no-verify")) {
    console.log("[git] 有代码/产物改动，先运行 npm run verify。");
    run(npm, ["run", "verify"]);
  } else {
    console.log("[git] 已跳过 verify（--no-verify）。");
  }
  git("add", "-A");
  git("commit", "-m", msg);
  const hash = git("rev-parse", "--short", "HEAD", { stdio: ["ignore", "pipe", "ignore"] });
  console.log(`[git] 已提交 ${hash}：${msg}`);
  return true;
}

function checkpoint(message) {
  const saved = save(message);
  if (saved || hasUpstream()) {
    // 即使本次无新提交，也把之前未推送的本地提交一起推上去。
    pushCurrent();
  }
  const hash = git("rev-parse", "--short", "HEAD", { stdio: ["ignore", "pipe", "ignore"] });
  const branch = currentBranch();
  console.log(`[git] 检查点完成：${branch}@${hash}`);
  console.log("[git] 提醒：远程检查点至少每个工作日一次；稳定包用 npm run release:snapshot -- --verified。");
}

function validateBranchName(name) {
  if (!name || !/^(feature|fix|chore|refactor)\/[a-z0-9][a-z0-9._-]{1,60}$/.test(name)) {
    console.error("[git] 分支名应为 type/short-name，例如 fix/outline-empty-state。");
    console.error("      type 支持 feature/fix/chore/refactor；轻量改造可直接在 main 提交。");
    process.exit(1);
  }
}

function startBranch(name) {
  validateBranchName(name);
  assertClean("branch");
  git("checkout", "main");
  git("checkout", "-b", name);
  console.log(`[git] 已从 main 创建短分支 ${name}（本地，不自动推送）。`);
  console.log("[git] 完成后执行 npm run git:merge；检查点用 npm run git:checkpoint。");
}

function mergeBranch(message) {
  const branch = currentBranch();
  if (!branch || branch === "main") {
    console.error("[git] merge 必须在短分支上执行（main 上的小批次直接 git:save 即可）。");
    process.exit(1);
  }
  assertClean("merge");
  if (!flags.has("--no-verify")) {
    console.log("[git] 合并前运行 npm run verify。");
    run(npm, ["run", "verify"]);
  }
  git("checkout", "main");
  git("merge", "--no-ff", branch, "-m", message || `merge: ${branch}`);
  git("branch", "-D", branch);
  const hash = git("rev-parse", "--short", "HEAD", { stdio: ["ignore", "pipe", "ignore"] });
  console.log(`[git] ${branch} 已合回 main@${hash} 并清理；检查点用 npm run git:checkpoint 推送。`);
}

if (command === "save") {
  save(positional.join(" "));
} else if (command === "checkpoint") {
  checkpoint(positional.join(" "));
} else if (command === "push") {
  pushCurrent();
} else if (command === "branch" || command === "start") {
  startBranch(positional[0]);
} else if (command === "merge" || command === "finish") {
  mergeBranch(positional.join(" "));
} else {
  console.log("用法：npm run git:save -- <msg> | git:checkpoint -- <msg> | git:branch -- <type/name> | git:merge | git:push");
  process.exit(command ? 1 : 0);
}