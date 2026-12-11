/**
 * I-2b 圆角并档守卫：border-radius 只允许落在档位上。
 *
 * 档位：0 / 2（行内标记）/ 4（小块、chip）/ 6（控件）/ 8（容器）/ 10（卡片）/ 12（面板）/ 16（弹窗）/ 50%（圆）/ 999（胶囊）
 * 合理性：44 种取值里 9/7/5/3/1/18/20/24 都只差 1–4px，肉眼分不出，却让「同一件事几种长相」——
 * 统一后档位可枚举，后续加样式不会又冒出 11px 这种随手值。
 * var() / calc() / inherit 不在此测范围（让主题皮肤自己决定）。
 */
import * as fs from "fs";
import * as path from "path";

const CSS_PATH = path.resolve(__dirname, "../../src/styles.css");
const TIERS = new Set([0, 2, 4, 6, 8, 10, 12, 16]);

function declarations(css: string): string[] {
	return [...css.matchAll(/(?:^|[;{])\s*border-radius\s*:\s*([^;{}]+);/g)].map((m) =>
		m[1].replace(/!important/, "").trim()
	);
}

function offTier(value: string): boolean {
	if (/var\(|calc\(|inherit|initial|unset/.test(value)) return false;
	for (const corner of value.split(/\s+/)) {
		if (corner === "999px") continue;
		if (corner === "50%") continue;
		if (corner === "0") continue;
		const px = corner.match(/^([0-9.]+)px$/);
		if (!px) return true;
		if (!TIERS.has(parseFloat(px[1]))) return true;
	}
	return false;
}

describe("I-2b 圆角并档", () => {
	it("样式表里的 border-radius 全部落在档位上", () => {
		const css = fs.readFileSync(CSS_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
		const bad = declarations(css).filter(offTier);
		expect([...new Set(bad)].join(" | ")).toBe("");
		expect(bad.length).toBe(0);
	});

	it("档位覆盖率：至少 95% 的声明用到的都是档位值", () => {
		const css = fs.readFileSync(CSS_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
		const all = declarations(css);
		const ok = all.filter((v) => !offTier(v)).length;
		expect(all.length).toBeGreaterThan(400);
		expect(ok / all.length).toBeGreaterThan(0.95);
	});
});
