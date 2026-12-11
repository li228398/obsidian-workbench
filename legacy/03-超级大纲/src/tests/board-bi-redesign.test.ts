/** 261202 看板 BI 打磨护栏：竖柱图统一、卡片顺序、下钻联动、配色收敛 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

// run-tests.mjs 以插件根为 cwd 打包成 ESM，这里不能用 __dirname
const root = process.cwd();
const src = fs.readFileSync(path.join(root, "src/outline-board-view.ts"), "utf8");
const css = fs.readFileSync(path.join(root, "src/styles.css"), "utf8");

/** 取某个私有方法从声明到下一个私有方法之间的源码（不依赖行尾风格） */
function methodBody(name: string): string {
    const start = src.indexOf(`private ${name}(`);
    if (start < 0) return "";
    const next = src.indexOf("    private ", start + 10);
    return next < 0 ? src.slice(start) : src.slice(start, next);
}

test("主线卡片顺序：最近增量第一、下钻结果第二（不再排在看板底部）", () => {
    const block = src.match(/const BOARD_CARDS[^=]+=\s*\[([\s\S]*?)\];/);
    assert.ok(block, "BOARD_CARDS 注册表必须存在");
    const keys = [...block![1].matchAll(/key:\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.equal(keys[0], "cadence", "最近大纲条目增量应排第一");
    assert.equal(keys[1], "drill", "下钻结果卡应紧跟其后");
    for (const k of ["structure", "links", "domain"]) {
        assert.ok(
            new RegExp(`key: "${k}", defaultCollapsed: true`).test(block![1]),
            `${k} 诊断/长尾卡默认折叠`
        );
    }
    assert.match(src, /order\.length === LEGACY_CARD_ORDER\.length/, "旧顺序要迁移");
});

test("竖柱组件是唯一来源：评分/等级用 columns()，增量卡用日期竖排横条", () => {
    assert.match(src, /private columns\(/, "必须有通用竖柱组件");
    for (const name of ["renderScoreCard", "renderLevelCard"]) {
        const body = methodBody(name);
        assert.ok(body, `${name} 必须存在`);
        assert.match(body, /this\.columns\(/, `${name} 应用通用竖柱`);
        assert.doesNotMatch(body, /this\.bar\(/, `${name} 不应再画横条`);
    }
    const cadence = methodBody("renderCadenceCard");
    assert.match(cadence, /hdd-board-hbars/, "增量卡用日期竖排横条容器");
    assert.doesNotMatch(cadence, /this\.columns\(/, "增量卡不用 X 轴竖柱");
});

test("下钻与图表联动：active 状态与 onClick 都在", () => {
    assert.match(methodBody("renderCadenceCard"), /const active = this\.drill\?\.kind === "date"/, "增量行联动下钻高亮");
    assert.match(src, /active:\s*this\.drill\?\.kind === "score"/, "评分柱联动下钻高亮");
    assert.match(src, /active:\s*this\.drill\?\.kind === "level"/, "等级柱联动下钻高亮");
    assert.match(src, /drillTo\(\{ kind: "date", date: d\.key \}\)/, "点增量行仍下钻到当天条目");
});

test("CSS：竖柱有统一类、三主色、下钻高亮与说明行", () => {
    for (const cls of [".hdd-board-cols", ".hdd-board-col-bar", ".tone-accent", ".tone-good", ".tone-warn", ".tone-muted", ".hdd-board-col-caption", ".hdd-board-col.is-active"]) {
        assert.ok(css.includes(cls), `CSS 缺少 ${cls}`);
    }
    assert.ok(!css.includes("background:var(--color-blue)"), "不再用蓝色横条");
    assert.ok(!css.includes("background:var(--color-purple)"), "不再用紫色横条");
});

test("空数据卡片仍不渲染（信息过载护栏不回退）", () => {
    assert.match(src, /cadence: this\.cadence\.length > 0/, "空增量卡不渲染");
    assert.match(src, /levels: stats\.levels\.length > 0/, "空等级卡不渲染");
});

test("增量卡：15 天窗口 + 无饼图 + 日期竖排横条（条尾数值）", () => {
    assert.match(src, /const CADENCE_DAYS = 15;/, "窗口必须是 15 天");
    const body = methodBody("renderCadenceCard");
    assert.doesNotMatch(body, /donut|conic-gradient|hdd-board-donut/, "增量卡不再渲染评分环图");
    assert.doesNotMatch(css, /hdd-board-donut/, "饼图 CSS 应删干净");
    assert.match(body, /hdd-board-hbar-date/, "日期在左侧竖排一列");
    assert.match(body, /hdd-board-hbar-fill/, "淡色横条向右延伸");
    assert.match(body, /hdd-board-hbar-num/, "数值落在条尾");
    assert.match(css, /\.hdd-board-hbar-track/, "横条轨道样式存在");
    assert.match(css, /repeating-linear-gradient/, "参考图的竖向刻度网格线存在");
});
