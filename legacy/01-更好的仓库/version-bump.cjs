// 版本同步脚本：把 package.json 的版本号同步到 manifest.json 与 versions.json。
//
// 背景：此前三处版本长期失步 —— package.json 与 manifest.json 停在 1.0.0，
// 而 versions.json 已累积到 2.0.50，且所有条目的 value 都错写成 "1.0.0"
// （正确语义是「该插件版本要求的最低 Obsidian 版本」，应为 minAppVersion 1.4.11）。
// 结果是 Obsidian 读到的永远是 1.0.0，版本更新机制形同虚设。
//
// 用法（由 package.json 的 scripts.version 钩子自动调用，无需手动执行）：
//   npm version patch   # 2.0.51 -> 2.0.52
//   npm version minor   # 2.0.51 -> 2.1.0
//   npm version major   # 2.0.51 -> 3.0.0
//
// npm 会先更新 package.json 的 version，再触发本脚本，
// 因此这里直接读 process.env.npm_package_version 即可得到目标版本。

const fs = require("fs");
const path = require("path");

const targetVersion = process.env.npm_package_version;
if (!targetVersion) {
	console.error(
		"[version-bump] 未取到 npm_package_version，请通过 `npm version <patch|minor|major>` 调用。",
	);
	process.exit(1);
}

const root = __dirname;

// 1) manifest.json：同步 version 字段
const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const minAppVersion = manifest.minAppVersion;
if (!minAppVersion) {
	console.error("[version-bump] manifest.json 缺少 minAppVersion 字段。");
	process.exit(1);
}
manifest.version = targetVersion;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, "\t") + "\n");

// 2) versions.json：追加「插件版本 → 最低 Obsidian 版本」映射
const versionsPath = path.join(root, "versions.json");
let versions = {};
try {
	versions = JSON.parse(fs.readFileSync(versionsPath, "utf8"));
} catch {
	versions = {};
}
versions[targetVersion] = minAppVersion;
fs.writeFileSync(versionsPath, JSON.stringify(versions, null, "\t") + "\n");

console.log(`[version-bump] 已同步到 v${targetVersion}（minAppVersion ${minAppVersion}）`);
console.log("  - manifest.json  version");
console.log("  - versions.json  新增映射条目");
