/**
 * 打包并运行仿真：把 sim.ts 与真实模块用 esbuild 打包为 ESM，
 * 将 `obsidian` 模块别名到本目录的桩 _obsidian_stub.ts，再用 node 执行。
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, ".build", "sim.mjs");

fs.mkdirSync(path.dirname(outFile), { recursive: true });

await build({
    entryPoints: [path.join(here, "sim.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    outfile: outFile,
    external: ["node:*"],
    alias: { obsidian: path.join(here, "_obsidian_stub.ts") },
    logLevel: "warning",
});

const r = spawnSync(process.execPath, [outFile], { stdio: "inherit" });
process.exit(r.status ?? 1);
