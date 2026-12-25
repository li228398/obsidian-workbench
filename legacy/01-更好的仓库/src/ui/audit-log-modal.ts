// 操作审计日志查看器（阶段 2 / P0-1）。
//
// 背景：第六批落地了写操作审计中枢（core/audit-log.ts），会把重组、恢复、
// 时间旅行、批量属性、批量替换等写操作记录到 .repo-dashboard/audit.json。
// 但插件内一直没有查看入口 —— 用户只能去文件系统翻 JSON，审计形同「只写不读」。
// 本模块补上查看 UI，让审计真正闭环：可筛选、可展开、可清空。

import { App, Notice } from "obsidian";
import { auditLog, type AuditEntry, type AuditOp } from "../core/audit-log";
import { ModalShell } from "./modal-shell";
import { confirmAction } from "./confirm";

/** 操作类型的中文标签。 */
const OP_LABEL: Record<AuditOp, string> = {
	"file-write": "文件写入",
	"file-create": "新建文件",
	"file-rename": "重命名/移动",
	"file-delete": "删除文件",
	"properties-apply": "批量属性/标签",
	"properties-undo": "批量撤销",
	reorg: "重组",
	recover: "历史恢复",
	"time-travel": "时间旅行",
	"bulk-replace": "批量替换",
	"auto-organize": "自动分类/编号",
	"numbering-cascade": "级联补齐编号",
	"numbering-create": "新建编号项",
	"merge-dedupe": "合并去重",
	refactor: "笔记重构",
	"note-health": "笔记体检",
	lint: "排版整理",
};

/** 时间范围筛选项。 */
type SinceFilter = "all" | "24h" | "7d" | "30d";
const SINCE_LABEL: Record<SinceFilter, string> = {
	all: "全部时间",
	"24h": "近 24 小时",
	"7d": "近 7 天",
	"30d": "近 30 天",
};
const SINCE_MS: Record<SinceFilter, number> = {
	all: 0,
	"24h": 86400000,
	"7d": 7 * 86400000,
	"30d": 30 * 86400000,
};

/** 格式化时间为「MM-DD HH:mm」，跨年时补年份。 */
function fmtTime(iso: string): string {
	const d = new Date(iso);
	if (isNaN(d.getTime())) return iso;
	const now = new Date();
	const mm = String(d.getMonth() + 1).padStart(2, "0");
	const dd = String(d.getDate()).padStart(2, "0");
	const hh = String(d.getHours()).padStart(2, "0");
	const mi = String(d.getMinutes()).padStart(2, "0");
	return d.getFullYear() === now.getFullYear()
		? `${mm}-${dd} ${hh}:${mi}`
		: `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

export class AuditLogModal extends ModalShell {
	private closed = false;
	private opFilter: AuditOp | "all" = "all";
	private sinceFilter: SinceFilter = "all";
	private keyword = "";
	private listEl: HTMLElement | null = null;
	private statEl: HTMLElement | null = null;

	constructor(app: App) {
		super(app);
	}

	async onOpen(): Promise<void> {
		this.buildShell("操作审计日志", "shield");
		this.buildControls(this.bodyEl);
		this.listEl = this.bodyEl.createDiv({ cls: "vc-audit-list" });
		this.buildFooter();
		this.render();
	}

	onClose(): void {
		this.closed = true;
	}

	// ==================== 构建 UI ====================

	/** 筛选栏：操作类型 + 时间范围 + 关键词。 */
	private buildControls(parent: HTMLElement): void {
		const bar = parent.createDiv({ cls: "vc-audit-controls" });

		// 操作类型
		const opSel = document.createElement("select");
		opSel.addClass("dropdown", "vc-audit-select");
		opSel.setAttribute("aria-label", "按操作类型筛选");
		const allOpt = document.createElement("option");
		allOpt.value = "all";
		allOpt.textContent = "全部操作";
		opSel.appendChild(allOpt);
		for (const op of Object.keys(OP_LABEL) as AuditOp[]) {
			const o = document.createElement("option");
			o.value = op;
			o.textContent = OP_LABEL[op];
			opSel.appendChild(o);
		}
		opSel.addEventListener("change", () => {
			this.opFilter = opSel.value as AuditOp | "all";
			this.render();
		});

		// 时间范围
		const sinceSel = document.createElement("select");
		sinceSel.addClass("dropdown", "vc-audit-select");
		sinceSel.setAttribute("aria-label", "按时间范围筛选");
		for (const k of Object.keys(SINCE_LABEL) as SinceFilter[]) {
			const o = document.createElement("option");
			o.value = k;
			o.textContent = SINCE_LABEL[k];
			sinceSel.appendChild(o);
		}
		sinceSel.addEventListener("change", () => {
			this.sinceFilter = sinceSel.value as SinceFilter;
			this.render();
		});

		// 关键词（按文件路径过滤）
		const kw = document.createElement("input");
		kw.type = "search";
		kw.placeholder = "按文件路径或说明筛选…";
		kw.addClass("vc-audit-keyword");
		kw.setAttribute("aria-label", "按文件路径或说明筛选");
		kw.addEventListener("input", () => {
			this.keyword = kw.value.trim().toLowerCase();
			this.render();
		});

		bar.appendChild(opSel);
		bar.appendChild(sinceSel);
		bar.appendChild(kw);

		this.statEl = parent.createDiv({ cls: "vc-audit-stat" });
	}

	/** 底栏：刷新 + 清空。 */
	private buildFooter(): void {
		const refresh = document.createElement("button");
		refresh.type = "button";
		refresh.className = "ds-btn vc-tool-btn";
		refresh.textContent = "刷新";
		refresh.addEventListener("click", () => {
			this.render();
			new Notice("审计日志已刷新");
		});

		const clear = document.createElement("button");
		clear.type = "button";
		clear.className = "vc-tool-btn mod-warning";
		clear.textContent = "清空审计记录";
		clear.addEventListener("click", () => void this.clearAll());

		this.footEl.appendChild(refresh);
		this.footEl.appendChild(clear);
	}

	// ==================== 渲染 ====================

	private render(): void {
		if (this.closed || !this.listEl || !this.statEl) return;
		const list = this.listEl;
		list.empty();

		const all = auditLog.getEntries().slice().reverse(); // 最新在前
		const sinceMs = SINCE_MS[this.sinceFilter];
		const cutoff = sinceMs > 0 ? Date.now() - sinceMs : 0;
		const kw = this.keyword;

		const rows = all.filter((e) => {
			if (this.opFilter !== "all" && e.op !== this.opFilter) return false;
			if (cutoff > 0 && new Date(e.ts).getTime() < cutoff) return false;
			if (kw && !e.files.some((f) => f.toLowerCase().includes(kw)) && !(e.detail ?? "").toLowerCase().includes(kw))
				return false;
			return true;
		});

		const failed = all.filter((e) => !e.ok).length;
		this.statEl.textContent =
			`共 ${all.length} 条记录 · 失败 ${failed} 条 · 当前筛选显示 ${rows.length} 条`;

		if (rows.length === 0) {
			const empty = list.createDiv({ cls: "vc-audit-empty" });
			empty.textContent = all.length === 0
				? "暂无审计记录（通常不是故障）：这本账只记「显式写操作」——\n重组 · 历史恢复 · 时间旅行 · 批量属性/替换 · 自动整理 · 笔记体检 · 捕获箱分流。\n日常新增 / 编辑 / 删除不在这里，记在「变动面板」与编年史。\n日志文件：" + (auditLog.location || "插件缓存目录下的 cache/changelog/audit.json")
				: "当前筛选条件下没有匹配的记录。";
			return;
		}

		// 大列表只渲染最近 300 条，避免超长列表卡顿
		const shown = rows.slice(0, 300);
		for (const e of shown) this.renderRow(list, e);
		if (rows.length > shown.length) {
			const more = list.createDiv({ cls: "vc-audit-more" });
			more.textContent = `… 另有 ${rows.length - shown.length} 条未显示（请缩小筛选范围）`;
		}
	}

	/** 单行记录：时间 + 操作类型 + 成败徽章 + 文件数 + 可展开详情（样式见 modal-surfaces.css）。 */
	private renderRow(parent: HTMLElement, e: AuditEntry): void {
		const row = parent.createDiv({ cls: "vc-audit-row" });

		// 主行：时间 + 操作类型 + 成败徽章（横向，可换行）
		const main = row.createDiv({ cls: "vc-audit-main" });
		main.createSpan({ cls: "vc-audit-time", text: fmtTime(e.ts) });
		main.createSpan({ cls: "vc-audit-op", text: OP_LABEL[e.op] ?? e.op });
		const badge = main.createSpan({ cls: "vc-audit-badge", text: e.ok ? "成功" : "失败" });
		badge.dataset.tone = e.ok ? "ok" : "fail";

		// 次行：文件数（若有）+ 详情（左对齐）
		const sub = row.createDiv({ cls: "vc-audit-sub" });
		sub.createSpan({
			cls: "vc-audit-count",
			text: e.files.length > 0 ? `${e.files.length} 个文件` : "无文件影响",
		});

		// 详情（文件列表 / 失败原因 / 备份目录）折叠展示
		const hasDetail = e.files.length > 0 || !!e.detail || !!e.backupDir;
		if (hasDetail) {
			const det = sub.createEl("details", { cls: "vc-audit-detail" });
			det.createEl("summary", { text: "详情" });
			const box = det.createDiv({ cls: "vc-audit-detail-box" });
			if (e.backupDir) {
				box.createDiv({ text: `备份目录：${e.backupDir}` });
			}
			if (e.detail) {
				box.createDiv({ text: `说明：${e.detail}` });
			}
			if (e.files.length > 0) {
				const ul = box.createEl("ul");
				for (const f of e.files) ul.createEl("li", { text: f });
			}
		}
	}

	// ==================== 操作 ====================

	private async clearAll(): Promise<void> {
		const ok = await confirmAction(this.app, "清空全部操作审计记录？此操作不可撤销。", {
			confirmText: "清空记录",
			cancelText: "取消",
		});
		if (!ok) return;
		await auditLog.clear();
		new Notice("操作审计记录已清空");
		this.render();
	}
}
