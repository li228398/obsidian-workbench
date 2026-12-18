// 稳定版插件包归档：把 Obsidian 运行所需文件打成可直接安装的 zip。
// 用法：
//   node scripts/release-snapshot.mjs
//   node scripts/release-snapshot.mjs --verified --note "verify 全绿后的稳定快照"
//
// 产物只落在仓库根的 release-archive/：
//   workbench-v<版本>-<日期>-<短哈希>.zip
//   release-log.jsonl（每次归档追加一条机器可读记录）
// 不覆盖旧包，也不在仓库外层创建散落目录。

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const JSZip = require("jszip");

const root = process.cwd();
const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : "";
};

const requiredFiles = ["manifest.json", "main.js", "styles.css"];
const includedDirs = ["assets", "fonts"];
const archiveDir = path.join(root, "release-archive");
const logPath = path.join(archiveDir, "release-log.jsonl");

function readManifest() {
  const manifestPath = path.join(root, "manifest.json");
  return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

function gitInfo() {
  try {
    const hash = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const branch = execFileSync("git", ["branch", "--show-current"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return { hash, branch };
  } catch {
    return { hash: "nogit", branch: "unknown" };
  }
}

function timestampParts(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return {
    day: `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`,
    minute: `${p(date.getHours())}${p(date.getMinutes())}`,
    iso: date.toISOString(),
  };
}

function addDirectory(zip, dirName) {
  const abs = path.join(root, dirName);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return 0;

  let count = 0;
  const walk = (currentAbs, zipFolder) => {
    for (const entry of fs.readdirSync(currentAbs, { withFileTypes: true })) {
      const entryAbs = path.join(currentAbs, entry.name);
      const entryZipPath = zipFolder ? `${zipFolder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(entryAbs, entryZipPath);
      } else if (entry.isFile()) {
        zip.file(entryZipPath, fs.readFileSync(entryAbs));
        count += 1;
      }
    }
  };
  walk(abs, dirName);
  return count;
}

async function main() {
  const missing = requiredFiles.filter((file) => !fs.existsSync(path.join(root, file)));
  if (missing.length) {
    console.error(`[release] 缺少构建产物：${missing.join(", ")}；请先运行 npm run build。`);
    process.exit(1);
  }

  const manifest = readManifest();
  const { hash, branch } = gitInfo();
  const time = timestampParts();
  const note = option("note");
  const verified = hasFlag("verified");

  fs.mkdirSync(archiveDir, { recursive: true });

  const zipName = `workbench-v${manifest.version}-${time.day}-${time.minute}-${hash}.zip`;
  const zipPath = path.join(archiveDir, zipName);
  if (fs.existsSync(zipPath)) {
    console.error(`[release] 同名包已存在：${zipName}；请稍后重试或检查提交哈希。`);
    process.exit(1);
  }

  const zip = new JSZip();
  const fileSizes = {};
  for (const file of requiredFiles) {
    const content = fs.readFileSync(path.join(root, file));
    zip.file(file, content);
    fileSizes[file] = content.length;
  }

  const dirCounts = {};
  for (const dir of includedDirs) {
    dirCounts[dir] = addDirectory(zip, dir);
  }

  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  fs.writeFileSync(zipPath, buffer);

  const record = {
    time: time.iso,
    version: manifest.version,
    hash,
    branch,
    verified,
    note,
    file: zipName,
    bytes: buffer.length,
    files: fileSizes,
    directories: dirCounts,
  };
  fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`, "utf8");

  console.log(`[release] ${zipName} (${(buffer.length / 1024).toFixed(1)} KB)`);
  console.log(`[release] 日志：release-archive/release-log.jsonl`);
  if (!verified) {
    console.log("[release] 未标记 --verified；若要记录稳定版，请在 npm run verify 全绿后重新归档。");
  }
}

main().catch((error) => {
  console.error("[release] 打包失败：", error);
  process.exit(1);
});
