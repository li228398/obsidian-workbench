#!/usr/bin/env node
/**
 * css-guard.cjs · 样式纪律守卫（2026-12-08）
 *
 * 守三件事，对应 24 号第十九节：
 *   1) !important 预算：只许减不许增（防止再出现“层层强调 → 互相覆盖 → 再加一层”）
 *   2) 通用件纯净：src/styles/00-ds.css 内 !important 必须为 0
 *   3) 裸值：非 L0 层文件里不许出现 hex 颜色、不许出现奇数间距（3/5/7/9px）
 *
 * 用法：
 *   node scripts/css-guard.cjs            # 检查，超基线 exit 1
 *   node scripts/css-guard.cjs --update   # 以当前状态重设基线（只降不升才合理）
 *   node scripts/css-guard.cjs --report   # 只打印，不判定
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const STYLES_DIR = path.join(ROOT, "src", "styles");
const MAIN = path.join(ROOT, "src", "styles.css");
const BASELINE = path.join(__dirname, ".css-guard-baseline.json");
const DS_FILE = "00-ds.css"; // L0 层唯一允许写 hex 的文件

/** 收集所有样式文件（主文件 + 域文件） */
function collectFiles() {
    const out = [];
    if (fs.existsSync(MAIN)) out.push(MAIN);
    if (fs.existsSync(STYLES_DIR)) {
        for (const f of fs.readdirSync(STYLES_DIR)) {
            if (f.endsWith(".css") && !f.includes(".bak")) out.push(path.join(STYLES_DIR, f));
        }
    }
    return out;
}

function scan(file) {
    const raw = fs.readFileSync(file, "utf8");
    // 先剥离块注释（保留换行，行号不偏），避免把注释里那句“禁止 !important”当成真声明
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ""));
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    const lines = src.split(/\r?\n/);

    let important = 0;
    let hex = 0;
    let odd = 0;
    const hexLines = [];
    const oddLines = [];

    const isDs = path.basename(file) === DS_FILE;

    lines.forEach((line, i) => {
        const code = line.replace(/\/\*.*?\*\//g, ""); // 去掉行内注释
        if (!code.trim()) return;
        if (code.includes("!important")) important++;

        // ds-allow-odd：允许显式豁免（必须在同一行，且必须写理由）
        const oddExempt = line.includes("ds-allow-odd");

        // 裸 hex（#fff / #587a5f）；允许 var(--x, #fff) 兜底写法不算? —— 算，兜底也该用令牌
        const hexMatch = code.match(/#[0-9a-fA-F]{3,8}\b/g);
        if (hexMatch && !isDs) {
            hex += hexMatch.length;
            hexLines.push(`${i + 1}: ${line.trim().slice(0, 90)}`);
        }

        // 奇数间距（3/5/7/9px）：只认「属性名就是 padding / margin / gap」的声明。
        // 早期版本用的是行内任意位置匹配，把 border-left: 1px、box-shadow 偏移、
        // width/height 也算进来 —— 指标名不副实，会一直报 80+ 的假债。
        if (!oddExempt && /^\s*(padding|margin|gap)(-[a-z]+)?\s*:\s*[^;]*\b(3|5|7|9)px/.test(code)) {
            odd++;
            if (oddLines.length < 5) oddLines.push(`${i + 1}: ${line.trim().slice(0, 90)}`);
        }
    });

    return { rel, isDs, important, hex, odd, hexLines, oddLines };
}

function main() {
    const args = process.argv.slice(2);
    const files = collectFiles();
    const rows = files.map(scan);
    const cur = {};
    for (const r of rows) cur[r.rel] = { important: r.important, hex: r.hex, odd: r.odd };

    const total = rows.reduce(
        (a, r) => ({
            important: a.important + r.important,
            hex: a.hex + r.hex,
            odd: a.odd + r.odd,
        }),
        { important: 0, hex: 0, odd: 0 }
    );

    if (args.includes("--update")) {
        fs.writeFileSync(BASELINE, JSON.stringify({ at: new Date().toISOString(), total, cur }, null, 2), "utf8");
        console.log(`基线已更新：!important ${total.important} / 裸hex ${total.hex} / 奇数间距 ${total.odd}`);
        return;
    }

    const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, "utf8")) : null;
    const problems = [];

    // 规则 2：通用件必须零 !important
    const dsRow = rows.find((r) => r.isDs);
    if (dsRow && dsRow.important > 0) {
        problems.push(`00-ds.css 出现 ${dsRow.important} 处 !important（通用件必须为 0）`);
    }

    if (base) {
        // 规则 1：!important 只减不增
        for (const [f, v] of Object.entries(cur)) {
            const b = base.cur[f];
            if (b && v.important > b.important) {
                problems.push(`${f}: !important ${b.important} → ${v.important}（+${v.important - b.important}，只许减）`);
            }
            if (b && v.hex > b.hex) {
                problems.push(`${f}: 裸 hex ${b.hex} → ${v.hex}（+${v.hex - b.hex}，请用令牌）`);
            }
            if (b && v.odd > b.odd) {
                problems.push(`${f}: 奇数间距 ${b.odd} → ${v.odd}（+${v.odd - b.odd}，请用 4/8/12）`);
            }
        }
        const bt = base.total || null;
        if (bt) {
            console.log(
                `总量：!important ${total.important}（基线 ${bt.important}） / 裸hex ${total.hex}（${bt.hex}） / 奇数 ${total.odd}（${bt.odd}）`
            );
        }
    } else {
        console.log("未找到基线，跑一次 --update 生成。");
    }

    if (args.includes("--report")) {
        const top = rows
            .filter((r) => r.important > 0)
            .sort((a, b) => b.important - a.important)
            .slice(0, 8);
        console.log("\n!important 最重的文件：");
        for (const r of top) console.log(`  ${r.important.toString().padStart(4)}  ${r.rel}`);
        const hexTop = rows.filter((r) => r.hex > 0).sort((a, b) => b.hex - a.hex).slice(0, 5);
        if (hexTop.length) {
            console.log("\n裸 hex 最多的文件：");
            for (const r of hexTop) console.log(`  ${r.hex.toString().padStart(4)}  ${r.rel}`);
        }
        return;
    }

    if (problems.length) {
        console.log("\n✗ 守卫未通过：");
        for (const p of problems) console.log("  - " + p);
        process.exit(1);
    }
    console.log("✓ 守卫通过");
}

main();
