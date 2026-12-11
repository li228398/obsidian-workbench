/**
 * 测试运行器：先用 esbuild 把 TS 测试打包成 ESM，再交给 node:test 执行。
 * 不引入 ts-node / jest 等新依赖，复用已有的 esbuild。
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, ".build", "tests.mjs");

fs.mkdirSync(path.dirname(outFile), { recursive: true });

await build({
    entryPoints: [path.join(here, "index.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    outfile: outFile,
    external: ["node:*"],
    // 让 import "obsidian" 的模块（ErrorLogStore / AuthorFavoriteStore）也能进单测：
    // 与 sim 共用同一份运行时桩，避免两套桩各说各话。
    alias: { obsidian: path.join(here, "sim", "_obsidian_stub.ts") },
    logLevel: "warning",
});

const r = spawnSync(process.execPath, ["--test", outFile], { stdio: "inherit" });
process.exit(r.status ?? 1);
