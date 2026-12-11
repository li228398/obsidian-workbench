/**
 * I-2a 颜色归位守卫：样式表里不允许再出现「与已有 --hb-* token 同值」的硬编码 hex。
 *
 * 为什么只抓这一条：颜色收敛分两步——先做**等价归位**（同值换 token，视觉零变化），
 * 再做**近似映射**（换色，必须看图）。等价归位是可以机器守住的，所以先钉死它，
 * 免得后面每一批新样式又把旧 hex 抄回来，收敛成果一路回吐。
 *
 * 排除：--hb-chart-* / --hb-signal-* / --hb-grade-* 属语义专用色（图表、信号、评级），
 * 不能被通用样式借去当背景；变量定义本身也不算"硬编码使用"。
 */
import * as fs from "fs";
import * as path from "path";

const CSS_PATH = path.resolve(__dirname, "../../src/styles.css");

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** 已有 token：值 → token 名（排除语义专用） */
function collectTokens(css: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const m of css.matchAll(/(--hb-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
		const name = m[1];
		if (/^--hb-(chart|signal|grade)-/.test(name)) continue;
		const val = m[2].toLowerCase();
		if (!map.has(val)) map.set(val, name);
	}
	return map;
}

/** 声明值里的 hex（跳过自定义属性定义） */
function hardcodedHex(css: string): Array<{ hex: string; prop: string }> {
	const out: Array<{ hex: string; prop: string }> = [];
	const re = /(^|[{;]\s*)([-a-z][-a-z0-9]*)\s*:\s*([^;{}]+);/g;
	for (const m of css.matchAll(re)) {
		const prop = m[2];
		if (prop.startsWith("--")) continue;
		for (const h of m[3].matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
			out.push({ hex: h[0].toLowerCase(), prop });
		}
	}
	return out;
}

describe("I-2a 颜色归位（等价，视觉零变化）", () => {
	it("样式表里没有「与已有 token 同值」的硬编码 hex", () => {
		const css = stripComments(fs.readFileSync(CSS_PATH, "utf8"));
		const tokens = collectTokens(css);
		const offenders = hardcodedHex(css).filter((x) => tokens.has(x.hex));
		const detail = offenders
			.slice(0, 12)
			.map((x) => `${x.hex} 应写 ${tokens.get(x.hex)}（属性 ${x.prop}）`)
			.join("\n");
		expect(detail).toBe("");
		expect(offenders.length).toBe(0);
	});

	it("token 定义本身仍在（归位不是删色，只换写法）", () => {
		const css = stripComments(fs.readFileSync(CSS_PATH, "utf8"));
		const tokens = collectTokens(css);
		// 归位用到的核心 token 必须存在，否则说明被误删
		for (const name of [
			"--hb-color-danger",
			"--hb-color-paper",
			"--hb-color-border",
			"--hb-color-primary",
		]) {
			expect([...tokens.values()]).toContain(name);
		}
	});
});
