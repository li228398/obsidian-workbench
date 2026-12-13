// 测试专用 module resolve hook。
//
// 背景：02 端口源码（services/scanService.ts 等）既有 `import ... from 'obsidian'`（裸包，
// obsidian 类型包 main="" 无运行时入口），又有 TS 风格无扩展名相对导入（`../utils/perf`）。
// node --experimental-strip-types 不会自动补 .ts，也不会凭空提供 obsidian，所以直测会报
// ERR_MODULE_NOT_FOUND。这里注册两个 resolve 规则，让纯函数（findCalloutRangeInFile /
// anchorGuard）能在 node 测试里直接加载，不改动搬迁件本身。
//
// 只在本测试文件的顶层调用一次；node --test 默认按文件独立进程，不影响其它测试文件。
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";

let installed = false;

/**
 * @param {{ stubCodemirror?: boolean }} [opts]
 *   `stubCodemirror`：把 `@codemirror/state` / `@codemirror/view` 换成空壳替身。
 *   只有直接 import 编辑器侧搬迁件（block-handle 这类顶层就跑 `StateField.define` 的）时才需要，
 *   原因见 `codemirror-stub.mjs` 文件头（`DecorationSet` 是类型却被当值导入，node ESM 会炸）。
 *   默认不开，老测试的行为一字不变。
 */
export function installTestHooks(opts = {}) {
  if (installed) return;
  installed = true;

  const stubUrl = new URL("./obsidian-stub.mjs", import.meta.url).href;
  const cmStubUrl = new URL("./codemirror-stub.mjs", import.meta.url).href;
  const FILE_EXTS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];

  registerHooks({
    resolve(specifier, context, nextResolve) {
      // 1) 裸包 obsidian → 本地 stub
      if (specifier === "obsidian") {
        return { url: stubUrl, shortCircuit: true };
      }

      // 1b) 显式开启时：两个 codemirror 包 → 同一个空壳（导出并集，够两种导入都解析到）
      if (opts.stubCodemirror && (specifier === "@codemirror/view" || specifier === "@codemirror/state")) {
        return { url: cmStubUrl, shortCircuit: true };
      }

      // 2) 无扩展名的相对导入 → 补 .ts/.tsx 等（源码 TS 风格）
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        !path.extname(specifier)
      ) {
        const parent = context.parentURL
          ? fileURLToPath(context.parentURL)
          : process.cwd();
        const base = path.resolve(
          path.extname(parent) ? path.dirname(parent) : parent,
          specifier
        );
        const toUrl = (p) =>
          new URL("file://" + p.replace(/\\/g, "/")).href;
        for (const ext of ["", ...FILE_EXTS]) {
          const f = ext === "" ? base : base + ext;
          if (fs.existsSync(f) && fs.statSync(f).isFile()) {
            return { url: toUrl(f), shortCircuit: true };
          }
          for (const idx of ["index.ts", "index.tsx", "index.js"]) {
            const p = path.join(ext === "" ? base : base + ext, idx);
            if (fs.existsSync(p) && fs.statSync(p).isFile()) {
              return { url: toUrl(p), shortCircuit: true };
            }
          }
        }
      }

      return nextResolve(specifier, context);
    },
  });
}
