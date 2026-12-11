/** @jest-environment jsdom */
// V1-P4 / P6 护栏（2026-12-07）
//
// 为什么要有：设置页这两处都是「静默失效」型改造 ——
// ① 高级折叠按**设置项名称文本**挪 DOM，一旦某分区改了文案，折叠就静默不生效（不报错、不崩）；
// ② 上三步按钮走 `vault-changelog:<id>`，命令改名后按钮会变成点了没反应。
// 所以这里同时锁「DOM 行为」与「命令 id 真的在注册表里」，而不是只断言函数存在。
import * as fs from "fs";
import * as path from "path";

import { collapseAdvancedSettings, GETTING_STARTED_STEPS } from "../ui/settings-advanced";

const ROOT = path.join(__dirname, "..");
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

function makeItem(name: string): HTMLElement {
	const item = document.createElement("div");
	item.className = "setting-item";
	const info = document.createElement("div");
	info.className = "setting-item-info";
	const nameEl = document.createElement("div");
	nameEl.className = "setting-item-name";
	nameEl.textContent = name;
	info.appendChild(nameEl);
	item.appendChild(info);
	return item;
}

describe("设置页「高级」折叠", () => {
	it("命中项被挪进 details，未命中项原地不动", () => {
		const body = document.createElement("div");
		const a = makeItem("后端策略");
		const b = makeItem("热力图分级阈值");
		const c = makeItem("忽略的文件夹");
		const d = makeItem("重复检测结果落盘缓存");
		body.append(a, b, c, d);

		const details = collapseAdvancedSettings(body, ["热力图分级阈值", "重复检测结果落盘缓存"]);

		expect(details).not.toBeNull();
		expect(details!.tagName.toLowerCase()).toBe("details");
		// 默认收起：没有 open 属性
		expect(details!.hasAttribute("open")).toBe(false);
		// 命中项已在折叠体内，且顺序保持
		const moved = Array.from(details!.querySelectorAll(".vc-set-adv-body .setting-item-name")).map(
			(n) => n.textContent,
		);
		expect(moved).toEqual(["热力图分级阈值", "重复检测结果落盘缓存"]);
		// 常用项仍在折叠块之外（details 本身也在 body 里，故判 closest 而非 contains）
		expect(a.closest("details")).toBeNull();
		expect(c.closest("details")).toBeNull();
		expect(b.closest("details")).toBe(details);
		expect(d.closest("details")).toBe(details);
	});

	it("折叠块出现在第一个命中项的位置（不跳到页尾）", () => {
		const body = document.createElement("div");
		const a = makeItem("后端策略");
		const b = makeItem("缓存告警阈值");
		const c = makeItem("忽略的文件夹");
		body.append(a, b, c);

		collapseAdvancedSettings(body, ["缓存告警阈值"]);
		const order = Array.from(body.children).map((el) => el.tagName.toLowerCase());
		expect(order).toEqual(["div", "details", "div"]);
	});

	it("一个都没命中时返回 null，且不制造空块", () => {
		const body = document.createElement("div");
		body.append(makeItem("后端策略"));
		const before = body.innerHTML;
		expect(collapseAdvancedSettings(body, ["某个已改名的设置"])).toBeNull();
		expect(body.innerHTML).toBe(before);
		expect(body.querySelector(".vc-set-adv")).toBeNull();
	});

	it("汇总条写明项数，方便一眼看出折叠了几项", () => {
		const body = document.createElement("div");
		body.append(makeItem("阈值 A"), makeItem("阈值 B"));
		const details = collapseAdvancedSettings(body, ["阈值 A", "阈值 B"]);
		expect(details!.querySelector(".vc-set-adv-summary")!.textContent).toContain("2 项");
	});
});

describe("设置页「三分钟上手」三步", () => {
	const register = read("commands/register.ts");
	const settings = read("settings.ts");

	it("三步各有按钮文案与命令", () => {
		expect(GETTING_STARTED_STEPS.length).toBe(3);
		for (const step of GETTING_STARTED_STEPS) {
			expect(step.label.length).toBeGreaterThan(0);
			expect(step.action.length).toBeGreaterThan(0);
			expect(step.text.length).toBeGreaterThan(0);
		}
	});

	it("每条命令都在命令注册表里（改名即挂）", () => {
		for (const step of GETTING_STARTED_STEPS) {
			expect(register).toContain(`id: "${step.command}"`);
		}
	});

	it("settings.ts 真的用上了：调用折叠 + 渲染三步按钮", () => {
		expect(settings).toContain("collapseAdvancedSettings(body, [");
		expect(settings).toContain("GETTING_STARTED_STEPS");
		expect(settings).toContain('executeCommandById?.("vault-changelog:" + step.command)');
	});

	it("高级折叠只收预算 / 阈值 / 自动探测类，不收核心配置", () => {
		const start = settings.indexOf("collapseAdvancedSettings(body, [");
		const block = settings.slice(start, settings.indexOf("]);", start));
		for (const core of ["后端策略", "基线模式", "忽略的文件夹", "排除带指定标签的文件"]) {
			expect(block).not.toContain(core);
		}
		expect(block).toContain("重复检测分桶时间预算(ms)");
	});
});
