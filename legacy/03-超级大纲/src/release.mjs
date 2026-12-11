/**
 * Heading Duplicate Detector & Merger — Release Packager
 *
 * Usage: node src/release.mjs [version]
 *
 * Directory structure:
 *   src/     — all source code + build config
 *   plugin/  — Obsidian plugin files (main.js + manifest.json + styles.css)
 *
 * After running, copy the plugin/ folder to:
 *   <vault>/.obsidian/plugins/heading-duplicate-detector/
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.dirname(__dirname);

const version = process.argv[2];

// Step 1: Update version if specified
if (version) {
    const manifestPath = path.join(__dirname, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    manifest.version = version;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`Version bumped to ${version}`);

    const versionsPath = path.join(__dirname, "versions.json");
    const versions = JSON.parse(fs.readFileSync(versionsPath, "utf-8"));
    versions[version] = manifest.minAppVersion;
    fs.writeFileSync(versionsPath, JSON.stringify(versions, null, "\t") + "\n");
}

// Step 2: Build (output goes to plugin/main.js)
console.log("Building...");
execSync("node src/esbuild.config.mjs production", { cwd: projectRoot, stdio: "inherit" });

// Step 3: Sync manifest.json and styles.css to plugin/
const pluginDir = path.join(projectRoot, "plugin");
if (!fs.existsSync(pluginDir)) {
    fs.mkdirSync(pluginDir, { recursive: true });
}

fs.copyFileSync(
    path.join(__dirname, "manifest.json"),
    path.join(pluginDir, "manifest.json")
);
fs.copyFileSync(
    path.join(__dirname, "styles.css"),
    path.join(pluginDir, "styles.css")
);
fs.copyFileSync(
    path.join(__dirname, "README.md"),
    path.join(pluginDir, "README.md")
);

// Step 4: Create timestamped source backup in plugin/
const now = new Date();
const ts = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
const backupDir = path.join(pluginDir, `source-backup-${ts}`);
fs.mkdirSync(backupDir, { recursive: true });

const srcFiles = fs.readdirSync(__dirname).filter(f => {
    const ext = path.extname(f);
    return [".ts", ".json", ".css", ".mjs", ".md"].includes(ext) || f === ".gitignore";
});
for (const file of srcFiles) {
    const srcPath = path.join(__dirname, file);
    if (fs.statSync(srcPath).isFile()) {
        fs.copyFileSync(srcPath, path.join(backupDir, file));
    }
}

// Step 5: Summary
const mainJsPath = path.join(pluginDir, "main.js");
const mainJsSize = fs.existsSync(mainJsPath) ? fs.statSync(mainJsPath).size : 0;
const cssPath = path.join(pluginDir, "styles.css");
const cssSize = fs.existsSync(cssPath) ? fs.statSync(cssPath).size : 0;

console.log(`\n========== Release Ready ==========`);
console.log(`  main.js       : ${(mainJsSize / 1024).toFixed(1)} KB`);
console.log(`  styles.css    : ${(cssSize / 1024).toFixed(1)} KB`);
console.log(`  Source backup : ${srcFiles.length} files → ${backupDir}`);
console.log(`  Plugin dir    : ${pluginDir}`);
console.log(`=====================================`);
console.log(`\nTo install, copy the plugin/ folder to:`);
console.log(`  <vault>/.obsidian/plugins/heading-duplicate-detector/\n`);
