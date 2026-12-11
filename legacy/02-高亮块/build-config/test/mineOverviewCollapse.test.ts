import * as fs from "fs";
import * as path from "path";

const mineSrc = fs.readFileSync(path.join(__dirname, "..", "..", "src", "views", "MineView", "MineView.tsx"), "utf8");

describe("矿脉列表上方概览可收起（2026-11-27）", () => {
	it("localStorage 持久化收起态，默认收起给列表让位", () => {
		expect(mineSrc).toContain("hb-mine-overview-collapsed");
		expect(mineSrc).toContain("overviewCollapsed");
		expect(mineSrc).toContain("return true"); // 默认收起
		expect(mineSrc).toContain("window.localStorage.setItem(OVERVIEW_COLLAPSED_KEY");
	});

	it("标题行有展开/收起切换按钮，两种文案齐备", () => {
		expect(mineSrc).toContain("hb-mine-overview-toggle");
		expect(mineSrc).toContain("'展开概览'");
		expect(mineSrc).toContain("'收起概览'");
		expect(mineSrc).toContain("aria-expanded={!overviewCollapsed}");
	});

	it("收起时隐藏概览说明/统计/tabHint，但保留三档与筛选等控件", () => {
		const norm = mineSrc.replace(/\r\n/g, "\n");
		expect(norm).toContain("!overviewCollapsed && (\n      <div className=\"hb-mine-claim\">");
		expect(norm).toContain("{!overviewCollapsed && <span className=\"hb-mine-statusText\"");
		expect(norm).toContain("!overviewCollapsed && showProcessed === 'none' && (\n        <div className=\"hb-mine-tabHint\">");
		// 三档/筛选/回升/撤销不受收起影响（仍在 DOM，无 overviewCollapsed 条件）
		const tabs = mineSrc.slice(mineSrc.indexOf('className="hb-mine-tabs"') - 80, mineSrc.indexOf('className="hb-mine-tabs"') + 40);
		expect(tabs).not.toContain("overviewCollapsed");
		const filters = mineSrc.slice(mineSrc.indexOf('className="hb-mine-filters"') - 80, mineSrc.indexOf('className="hb-mine-filters"') + 40);
		expect(filters).not.toContain("overviewCollapsed");
	});
});
