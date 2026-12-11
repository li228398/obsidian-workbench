/**
 * 通用件「活着的」纪律（棘轮）
 * ================================================
 *
 * 背景：用户提出过一句判据 —— 「以前造的通用件及其变体会变得无人使用，成为死编码」。
 * 今天实测就撞上：`kit.row()` 导出后 0 个调用点，而词数视图里手写 `cls: "hd-row"`。
 * 于是 CSS 有人用、函数没人用、绕过照样发生。
 *
 * 规则：`design/kit.ts` 里每一个导出，必须在别处至少被引用一次。
 * 想加新通用件，就要同时接上第一个真实调用点 —— 否则不许合并。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

const srcDir = path.resolve(process.cwd(), "src");
const kitPath = path.join(srcDir, "design", "kit.ts");

function readTs(dir: string): Array<{ name: string; text: string }> {
    return fs
        .readdirSync(dir)
        .filter((f: string) => f.endsWith(".ts"))
        .map((name: string) => ({ name, text: fs.readFileSync(path.join(dir, name), "utf8") }));
}

test("kit 的每个导出都必须有调用点（不许留死通用件）", () => {
    const kit = fs.readFileSync(kitPath, "utf8");
    const exports = [...kit.matchAll(/export\s+(?:function|const)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
    assert.ok(exports.length > 0, "kit.ts 里没解析出导出，正则或文件结构变了");

    const others = readTs(srcDir).filter((f) => f.name !== "kit.ts");
    const dead: string[] = [];
    for (const name of exports) {
        const re = new RegExp(`\\b${name}\\b`);
        const used = others.some((f) => re.test(f.text));
        if (!used) dead.push(name);
    }
    assert.deepEqual(
        dead,
        [],
        `这些 kit 导出没有任何调用点，等于死编码：${dead.join("、")}。` +
            `要么接上第一个真实调用点，要么删掉导出与它的 CSS。`
    );
});
