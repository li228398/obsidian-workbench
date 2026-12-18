// 轻量 Git Flow 自动化（单人 + AI 高频提交版）。
//
//   npm run git:start -- feature/xxx   从 develop 建分支并立即推送备份
//   npm run git:push                   推送当前分支；新分支自动 -u
//   npm run git:finish                 verify 全绿后 --no-ff 合回 develop、推送并清理分支
//
// 设计口径：
// - main 只接收已验证的稳定批次/发布；日常集成在 develop。
// - feature/fix/chore/docs/refactor 从 develop 切出；hotfix 从 main 切出。
// - 分支第一次有意义提交后就应推送；即使尚未完成，也先做远端备份。
// - finish 不自动碰 main、不自动打 tag；正式发布走 release 流程与 release:snapshot。

import { spawnSync } from "node:child_process";

const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";
const args = process.argv.slice(2);
const command = args[0];
const rest = args.slice(1);

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: process.cwd(),
    stdio: options.stdio ?? "inherit",
    encoding: options.encoding ?? "utf8",
    // Windows 下直接 spawn npm.cmd 会被 Node 安全策略拒绝，需要 shell 解析。
    shell: isWin,
  });
  if (result.error) {
    console.error(`[git-flow] 无法执行 ${cmd}:`, result.error.message);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  return result.stdout?.trim() ?? "";
}

function git(...gitArgs) {
  let options = {};
  const last = gitArgs[gitArgs.length - 1];
  if (last && typeof last === "object" && !Array.isArray(last)) {
    options = gitArgs.pop();
  }
  return run("git", gitArgs, options);
}

function currentBranch() {
  return git("branch", "--show-current", { stdio: ["ignore", "pipe", "ignore"] });
}

function isClean() {
  const status = git("status", "--porcelain", { stdio: ["ignore", "pipe", "ignore"] });
  return status.length === 0;
}

function assertClean(action) {
  if (!isClean()) {
    console.error(`[git-flow] 工作区有未提交改动，不能执行 ${action}；请先提交或暂存。`);
    process.exit(1);
  }
}

function hasUpstream() {
  const result = spawnSync(
    "git",
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    { cwd: process.cwd(), stdio: ["ignore", "pipe", "ignore"] },
  );
  return result.status === 0;
}

function validateBranchName(name) {
  if (!name || !/^(feature|fix|chore|docs|refactor|hotfix|release)\/[a-z0-9][a-z0-9._-]{1,60}$/.test(name)) {
    console.error("[git-flow] 分支名应为 type/short-name，例如 fix/outline-empty-state。");
    console.error("           type 支持 feature/fix/chore/docs/refactor/hotfix/release。");
    process.exit(1);
  }
}

function startBranch(name) {
  validateBranchName(name);
  assertClean("start");
  const type = name.split("/")[0];
  const base = type === "hotfix" ? "main" : "develop";

  git("fetch", "origin", "--prune");
  git("checkout", base);
  git("pull", "--ff-only", "origin", base);
  git("checkout", "-b", name);
  git("push", "-u", "origin", name);

  console.log(`[git-flow] 已从 ${base} 创建并推送 ${name}。`);
  console.log("[git-flow] 第一次逻辑提交后即可 npm run git:push；完成后 npm run git:finish。");
}

function pushCurrent() {
  const branch = currentBranch();
  if (!branch) {
    console.error("[git-flow] 当前处于 detached HEAD，不能推送分支。");
    process.exit(1);
  }
  if (hasUpstream()) {
    git("push");
  } else {
    git("push", "-u", "origin", "HEAD");
  }
  console.log(`[git-flow] 已推送 ${branch}。`);
}

function changedCodeFiles(base) {
  const output = git("diff", "--name-only", `${base}...HEAD`, {
    stdio: ["ignore", "pipe", "ignore"],
  });
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((file) => !file.endsWith(".md"));
}

function finishBranch() {
  const branch = currentBranch();
  if (!branch || ["main", "develop"].includes(branch)) {
    console.error("[git-flow] finish 必须在 feature/fix/chore/docs 等工作分支上执行。");
    process.exit(1);
  }
  assertClean("finish");

  const type = branch.split("/")[0];
  const base = type === "hotfix" ? "main" : "develop";
  const codeFiles = changedCodeFiles(base);

  if (codeFiles.length > 0 && !rest.includes("--skip-verify")) {
    console.log(`[git-flow] 检测到 ${codeFiles.length} 个非文档文件，先运行 npm run verify。`);
    run(npm, ["run", "verify"]);
  } else {
    console.log("[git-flow] 仅文档变更或显式跳过 verify；仍执行合并。");
  }

  git("checkout", base);
  git("pull", "--ff-only", "origin", base);
  git("merge", "--no-ff", branch, "-m", `merge: ${branch}`);
  git("push", "origin", base);

  // 已成功 --no-ff 合入目标分支；用 -D 避免远端特性分支未同步最后提交时 -d 误判未合并。
  // 远端工作分支删除可避免分支列表堆积；tag/release 不在此自动处理。
  git("branch", "-D", branch);
  const remoteDelete = spawnSync("git", ["push", "origin", "--delete", branch], {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  if (remoteDelete.status !== 0) {
    console.warn(`[git-flow] 本地分支已清理；远端分支删除失败，可稍后手动 git push origin --delete ${branch}。`);
  }

  if (base === "main") {
    git("push", "origin", "develop");
    console.log("[git-flow] hotfix 已合入 main；请确认 develop 已同步，并在需要时打 patch tag。");
  } else {
    console.log(`[git-flow] ${branch} 已 --no-ff 合并并推送到 develop。`);
    console.log("[git-flow] 真机/测试库验收稳定后，再由发布流程合并 main、打 tag 并归档安装包。");
  }
}

if (command === "start") {
  startBranch(rest[0]);
} else if (command === "push") {
  pushCurrent();
} else if (command === "finish") {
  finishBranch();
} else {
  console.log("用法：npm run git:start -- <type/name> | npm run git:push | npm run git:finish");
  process.exit(command ? 1 : 0);
}
