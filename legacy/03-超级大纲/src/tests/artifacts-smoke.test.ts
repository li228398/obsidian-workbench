/**
 * 冒烟：产物对不对得上（改完没构建、构建完没部署，这两类事故一次拦住）
 * ================================================
 *
 * 背景：本项目最常发生的不是"代码写错"，而是"代码对、产物错"——
 * 跑完 tsc 与单测就以为好了，实际 `插件安装包` 里的 main.js 还是上一版；
 * 或者四件只拷了三件，插件在 Obsidian 里起不来。
 * 静态单测全在 `src/*.ts` 上做，管不到 `插件安装包` 这一层，所以单开一份冒烟。
 *
 * 检查项（只读）：
 *  ① 四件齐全 + 体积下限（main.js/styles.css 明显缩水 = 构建被截断）
 *  ② 根 manifest 与产物 manifest 版本一致，versions.json 收了这个版本
 *  ③ main.js 里能找到源码里每一个视图类型 id（构建过期就会缺新视图）
 *  ④ styles.css 里核心季节色令牌在、已删的 `--ds-ico-4` 不在
 *  ⑤ 部署到测试库的那一份与安装包逐文件 SHA256 一致（测试库路径不存在则跳过）
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();
const pkgDir = path.resolve(root, "..", "插件安装包");
const vaultPluginDir =
    process.env.OBSIDIAN_TEST_VAULT_PLUGIN ??
    "D:\\A总和插件开发仓库\\obsidian 笔记和高亮块测试库\\.obsidian\\plugins\\测试重复大纲";

const ARTIFACTS = ["main.js", "styles.css", "manifest.json", "versions.json"];

function sha256(file: string): string {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function readJson(file: string): Record<string, unknown> {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
}

test("冒烟 · 构建产物四件齐全且体积正常", () => {
    assert.ok(fs.existsSync(pkgDir), `没有构建产物目录：${pkgDir}（先在插件根跑 node src/esbuild.config.mjs production）`);
    const missing = ARTIFACTS.filter((f) => !fs.existsSync(path.join(pkgDir, f)));
    assert.deepEqual(missing, [], `产物缺件：${missing.join("、")}——部署会半套，插件起不来`);

    const mainSize = fs.statSync(path.join(pkgDir, "main.js")).size;
    const cssSize = fs.statSync(path.join(pkgDir, "styles.css")).size;
    assert.ok(mainSize > 600_000, `main.js 只有 ${mainSize}B，明显不是完整构建（正常约 1.1MB）`);
    assert.ok(cssSize > 200_000, `styles.css 只有 ${cssSize}B，明显被截断（正常约 640KB）`);
});

test("冒烟 · 产物 manifest 与源 manifest 版本一致，versions.json 收录该版本", () => {
    // 源 manifest 在 src/ 下：构建时打日期版本号，同时写源文件与成品目录（esbuild.config.mjs）
    const srcManifestPath = path.join(root, "src", "manifest.json");
    const rootManifest = readJson(srcManifestPath);
    const outManifest = readJson(path.join(pkgDir, "manifest.json"));
    assert.equal(outManifest.id, rootManifest.id, "产物 manifest 的 id 与源 manifest 不一致");
    assert.equal(
        outManifest.version,
        rootManifest.version,
        `产物 manifest 版本 ${String(outManifest.version)} ≠ 源版本 ${String(rootManifest.version)}——忘了重新构建`
    );
    assert.match(String(outManifest.version), /^\d{4}\.\d{2}\.\d{2}$/, "版本号应是构建打的日期版本号 YYYY.MM.DD");
    const versions = readJson(path.join(pkgDir, "versions.json"));
    assert.ok(
        Object.prototype.hasOwnProperty.call(versions, String(outManifest.version)),
        `versions.json 里没有 ${String(outManifest.version)} 这一项，Obsidian 会判"不支持当前版本"`
    );
});

test("冒烟 · main.js 含源码里的每一个视图类型 id（防构建过期）", () => {
    const viewIds: string[] = [];
    for (const f of fs.readdirSync(path.join(root, "src"))) {
        if (!f.endsWith(".ts")) continue;
        const text = fs.readFileSync(path.join(root, "src", f), "utf8");
        for (const m of text.matchAll(/export const [A-Z_]*VIEW_TYPE\s*=\s*"([^"]+)"/g)) viewIds.push(m[1]);
    }
    assert.ok(viewIds.length >= 10, `只解析到 ${viewIds.length} 个视图 id，正则或文件结构变了`);
    const bundle = fs.readFileSync(path.join(pkgDir, "main.js"), "utf8");
    const absent = viewIds.filter((id) => !bundle.includes(id));
    assert.deepEqual(absent, [], `main.js 里找不到这些视图 id：${absent.join("、")}——产物是旧的，重新构建`);
});

test("冒烟 · styles.css 季节色令牌在、已删令牌不在", () => {
    const css = fs.readFileSync(path.join(pkgDir, "styles.css"), "utf8");
    for (const token of ["--hd-blue", "--hd-blue-deep", "--hd-ice", "--hd-ice-deep"]) {
        assert.ok(css.includes(`${token}:`), `styles.css 里没有定义 ${token}`);
    }
    assert.ok(!css.includes("--ds-ico-4"), "styles.css 里还留着已删的 --ds-ico-4（32px 图标档已撤销）");
});

test("冒烟 · 测试库部署的那一份与安装包逐文件一致", (t) => {
    if (!fs.existsSync(vaultPluginDir)) {
        t.skip(`测试库插件目录不存在，跳过：${vaultPluginDir}`);
        return;
    }
    const diff: string[] = [];
    for (const f of ARTIFACTS) {
        const a = path.join(pkgDir, f);
        const b = path.join(vaultPluginDir, f);
        if (!fs.existsSync(b)) {
            diff.push(`${f}（测试库缺失）`);
            continue;
        }
        if (sha256(a) !== sha256(b)) diff.push(`${f}（内容不同）`);
    }
    assert.deepEqual(diff, [], `测试库里的插件与安装包不一致：${diff.join("、")}——重新拷四件再实机看`);
});
