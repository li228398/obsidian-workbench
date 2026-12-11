/**
 * 闸门围栏：把散落的检查脚本收进单测，谁红了单测就红
 * ================================================
 *
 * 背景（批63 血案）：仓里有 `ds-guard.cjs`（令牌/类名/!important/硬编码色）和
 * `style-tokens.mjs`（px 字面量/取值种类）两道闸门，但没人规定"全跑"。
 * 结果取值闸门从 `a1b1960` 起就是红的，四个提交都在汇报里写"闸门全绿"。
 *
 * 规则：检查不许靠人记得。凡是"能不绿"的脚本，都挂到这里来，
 * 由 `node src/tests/run-tests.mjs` 一条命令全跑；任一脚本退出码非 0，本文件先红。
 *
 * 注意：这里只跑**只读**脚本。带 `--update-baseline` 之类的写盘模式一律不许进来。
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();

interface Gate {
    name: string;
    file: string;
    /** 输出里必须出现的字串，防止脚本"静默通过"（比如 scan 到 0 个文件也给绿灯） */
    mustInclude: string[];
    /** 要解析出数字并断言的模式，防止脚本把断言的数字自己改小 */
    numbers?: Array<{ re: RegExp; label: string; compare: (cur: number, base: number) => boolean }>;
    /** 本机校验脚本（`scripts/` 被 .gitignore 排除，不随仓分发）：文件不在就跳过，在就必须过 */
    local?: boolean;
}

const GATES: Gate[] = [
    {
        name: "ds-guard 设计系统闸门（令牌 / 类名 / !important / 硬编码色）",
        file: "src/design/ds-guard.cjs",
        mustInclude: ["硬编码色"],
    },
    {
        name: "style-tokens 取值闸门（px 字面量与取值种类）",
        file: "src/tests/style-tokens.mjs",
        mustInclude: ["取值", "豁免"],
        numbers: [
            {
                re: /取值 (\d+)\/(\d+)/,
                label: "取值种类",
                compare: (cur, base) => cur <= base,
            },
        ],
    },
    {
        name: "verify-nav 导航一致性（死链 / 遗漏 / 卸载清单）",
        file: "scripts/verify-nav.cjs",
        mustInclude: ["无遗漏"],
        local: true,
    },
    {
        name: "docs-audit 规范文档口径（重复 / 打架）",
        file: "scripts/audit-docs.mjs",
        mustInclude: ["口径审计"],
        local: true,
    },
    {
        name: "ds-usage 共享类使用方清单（只做报告，必须跑得动）",
        file: "src/tests/ds-usage.mjs",
        mustInclude: ["按钮"],
    },
];

for (const gate of GATES) {
    test(`闸门 · ${gate.name}`, (t) => {
        const script = path.join(root, gate.file);
        if (gate.local && !fs.existsSync(script)) {
            t.skip(`本机校验脚本不存在，跳过：${gate.file}`);
            return;
        }
        const r = spawnSync(process.execPath, [script], {
            cwd: root,
            encoding: "utf8",
            timeout: 180_000,
        });
        const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
        assert.equal(
            r.status,
            0,
            `${gate.file} 退出码 ${r.status}，闸门是红的。原始输出：\n${out.slice(-2000)}`
        );
        for (const s of gate.mustInclude) {
            assert.ok(out.includes(s), `${gate.file} 输出里没有「${s}」，可能被改成静默通过了：\n${out.slice(-800)}`);
        }
        for (const n of gate.numbers ?? []) {
            const m = out.match(n.re);
            assert.ok(m, `${gate.file} 输出里解析不到「${n.label}」的 当前/基线 数字：\n${out.slice(-800)}`);
            const cur = Number(m[1]);
            const base = Number(m[2]);
            assert.ok(
                n.compare(cur, base),
                `${n.label} 已越基线：${cur}/${base}。要么收敛取值，要么按登记表写豁免理由——不许直接调高基线。`
            );
        }
    });
}
