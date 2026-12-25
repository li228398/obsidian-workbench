// 笔记属性编辑模态框（右键菜单快捷入口）。
// 编辑插件维护的三个 frontmatter 字段：阅读状态 / 评分 / 阅读进度。
// 使用 Obsidian processFrontMatter 安全 API 写入，只改约定字段。

import { App, Notice, TFile, setIcon } from "obsidian";
import {
	getReadingStatus,
	getReadingDates,
	isOverdue,
	READING_STATUSES,
	READING_PRIORITIES,
	setReadingStatus,
	type ReadingStatus,
	type ReadingPriority,
} from "../reading-status";
import { ModalShell } from "./modal-shell";

/** 评分范围 0–6（0 表示未评分，用于标记"超级核心"等 6 分制） */
const RATING_MIN = 0;
const RATING_MAX = 6;

/** 阅读进度选项（中文档） */
const PROGRESS_OPTIONS = ["刚开始读", "在读过半", "将要读完"];

export class NotePropertiesModal extends ModalShell {
	private file: TFile;
	private currentStatus: ReadingStatus;
	private currentRating: number;
	private currentProgress: string;
	private currentPlan: string;
	private currentPriority: ReadingPriority;

	constructor(app: App, file: TFile) {
		super(app);
		this.file = file;
		this.currentStatus = getReadingStatus(app, file);

		const cache = app.metadataCache.getFileCache(file);
		const fm = cache?.frontmatter ?? {};
		const rawRating = fm["评分"];
		this.currentRating =
			typeof rawRating === "number" &&
			rawRating >= RATING_MIN &&
			rawRating <= RATING_MAX
				? rawRating
				: 0;

		const rawProgress = fm["阅读进度"];
		this.currentProgress = PROGRESS_OPTIONS.includes(rawProgress)
			? rawProgress
			: "";

		const dates = getReadingDates(fm as Record<string, unknown>);
		this.currentPlan = dates.plan ?? "";
		this.currentPriority = dates.priority ?? "普通";
	}

	onOpen(): void {
		// P7（2026-12-05）：收进外壳。原来自带 h3 标题条 + 手写 footer，属于"标题栏两套 / 底栏两套"
		// 两条共性问题；四张字段卡保留（这套卡片是它自己的信息组织，视觉已成立），只把
		// 卡片头部的「左侧 4px 装饰竖线」换成内侧顶部收边（全站口径禁用左侧竖线）。
		// 标题 = 文件名（单行省略，全名进 tooltip），所在文件夹下沉到正文第一行 —— 标题不再重复路径。
		const body = this.buildShell(this.file.basename, "sliders-horizontal", { size: "md" });
		this.modalEl.addClass("vc-np-modal");
		body.addClass("vc-note-props-modal");

		const folder = this.file.parent?.path ?? "";
		const pathLine = body.createDiv({ cls: "vc-np-path" });
		pathLine.textContent = folder && folder !== "/" ? folder : "库根";
		pathLine.setAttribute("title", this.file.path);

		// 独立卡片式表单：每个字段一张精致小卡片（样式统一在 modal-surfaces.css）
		const panel = body.createDiv({ cls: "vc-np-panel" });

		// ── 卡片一：阅读状态 ──
		this.buildCard(panel, "book-open", "阅读状态", (body) => {
			const group = body.createDiv({ cls: "vc-np-btn-row" });
			for (const s of READING_STATUSES) {
				const btn = group.createEl("button", {
					cls: "vc-np-chip",
					text: s,
				});
				if (s === this.currentStatus) this.markActive(btn);
				btn.onclick = () => {
					group.querySelectorAll<HTMLElement>(".vc-np-chip").forEach((b) =>
						this.markInactive(b),
					);
					this.markActive(btn);
					this.currentStatus = s;
				};
			}
		});

		// ── 卡片二：评分（数字 0–6） ──
		this.buildCard(panel, "star", "评分", (body) => {
			const digits = body.createDiv({ cls: "vc-np-digits" });
			const sync = (val: number) => {
				this.currentRating = val;
				digits.querySelectorAll<HTMLElement>(".vc-np-digit").forEach((b) => {
					const v = Number(b.dataset.val);
					if (v === val) this.markActive(b);
					else this.markInactive(b);
				});
			};
			for (let r = RATING_MIN; r <= RATING_MAX; r++) {
				const btn = digits.createEl("button", {
					cls: "vc-np-digit",
					text: r === 0 ? "无" : String(r),
				});
				btn.dataset.val = String(r);
				btn.title = r === 0 ? "未评分" : `${r} 分（6 为超级核心）`;
				if (r === this.currentRating) this.markActive(btn);
				btn.onclick = () => sync(r);
			}
		});

		// ── 卡片三：阅读进度 ──
		this.buildCard(panel, "pin", "阅读进度", (body) => {
			const group = body.createDiv({ cls: "vc-np-btn-row" });
			for (const p of PROGRESS_OPTIONS) {
				const active = this.currentProgress === p;
				const btn = group.createEl("button", {
					cls: "vc-np-chip",
					text: p,
				});
				btn.dataset.val = p;
				if (active) this.markActive(btn);
				btn.onclick = () => {
					const next = this.currentProgress === p ? "" : p;
					this.currentProgress = next;
					group.querySelectorAll<HTMLElement>(".vc-np-chip").forEach((b) => {
						if ((b as HTMLElement).dataset.val === next) this.markActive(b);
						else this.markInactive(b);
					});
				};
			}
		});

		// ── 卡片四：阅读周期（计划日期手动 + 开始/已读日期只读 + 效率分） ──
		this.buildCard(panel, "calendar-days", "阅读周期", (body) => {
			const fm0 = (this.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {}) as Record<string, unknown>;
			const dates = getReadingDates(fm0);

			// 计划日期（手动输入）
			const planField = body.createDiv({ cls: "vc-np-field" });
			planField.createEl("label", { cls: "vc-np-field-label", text: "计划日期" });
			const planInput = planField.createEl("input", {
				cls: "vc-np-input",
				type: "date",
				value: this.currentPlan,
			});
			planInput.oninput = () => {
				this.currentPlan = planInput.value;
			};

			// 优先级（手动 chip）
			const priField = body.createDiv({ cls: "vc-np-field" });
			priField.createEl("label", { cls: "vc-np-field-label", text: "优先级" });
			const priGroup = priField.createDiv({ cls: "vc-np-btn-row" });
			for (const pr of READING_PRIORITIES) {
				const btn = priGroup.createEl("button", {
					cls: "vc-np-chip",
					text: pr,
				});
				if (pr === this.currentPriority) this.markActive(btn);
				btn.onclick = () => {
					this.currentPriority = pr;
					priGroup.querySelectorAll<HTMLElement>(".vc-np-chip").forEach((b) => {
						if (b.textContent === pr) this.markActive(b);
						else this.markInactive(b);
					});
				};
			}

			// 只读自动日期
			const autoRow = body.createDiv({ cls: "vc-np-auto" });
			autoRow.createEl("span", {
				text: `开始 ${dates.start ?? "—"}　·　已读 ${dates.done ?? "—"}`,
			});
			autoRow.title = "开始/已读日期由状态变更自动记录，无需手动填写";

			// 完整周期文字 + 效率分
			const summary = body.createDiv({ cls: "vc-np-cycle-sum" });
			summary.textContent = this.buildCycleSummary(dates);
		});

		// 底部操作栏（外壳底栏）
		const cancelBtn = this.footEl.createEl("button", { cls: "vc-np-cancel", text: "取消" });
		cancelBtn.onclick = () => this.close();

		const saveBtn = this.footEl.createEl("button", { cls: "mod-cta vc-np-save", text: "保存属性" });
		saveBtn.onclick = () => void this.save();
	}

	/** 计算两个 YYYY-MM-DD 的相差天数（b - a，正为 b 更晚）。 */
	private diffDays(a: string, b: string): number {
		const da = new Date(a + "T00:00:00").getTime();
		const db = new Date(b + "T00:00:00").getTime();
		return Math.round((db - da) / 86400000);
	}

	/** 生成周期文字 + 效率分（模态内完整展示，书卡只取一行）。 */
	private buildCycleSummary(dates: {
		start?: string;
		plan?: string;
		done?: string;
		priority?: ReadingPriority;
	}): string {
		const m = (s?: string) =>
			s ? s.slice(5).replace("-", "-") : "—";
		if (this.currentStatus === "已读") {
			if (dates.start && dates.done) {
				const actual = this.diffDays(dates.start, dates.done);
				let tail = `实际 ${actual} 天`;
				if (dates.plan) {
					const plan = this.diffDays(dates.start, dates.plan);
					const diff = actual - plan;
					tail += ` · 计划 ${plan} 天`;
					if (diff < 0) tail += ` · 提前 ${-diff} 天`;
					else if (diff > 0) tail += ` · 超出 ${diff} 天`;
					else tail += ` · 准点`;
					if (plan > 0) {
						const eff = Math.max(0, Math.round(100 - (Math.abs(diff) / plan) * 50));
						tail += ` · 效率 ${eff}`;
					}
				}
				return `开始 ${m(dates.start)} · 计划 ${m(dates.plan)} · 完成 ${m(dates.done)}　|　${tail}`;
			}
			return `开始 ${m(dates.start)} · 完成 ${m(dates.done)}`;
		}
		if (this.currentStatus === "在读") {
			if (dates.start) {
				const now = new Date();
				const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
				const elapsed = this.diffDays(dates.start, todayStr);
				let tail = `已读 ${elapsed} 天`;
				if (dates.plan) {
					const plan = this.diffDays(dates.start, dates.plan);
					tail += ` / 计划 ${plan} 天`;
					if (isOverdue(dates.plan)) tail += " · ⚠ 逾期";
				}
				return `开始 ${m(dates.start)} · 计划 ${m(dates.plan)} · 进行中　|　${tail}`;
			}
			return `计划 ${m(dates.plan)} · 进行中`;
		}
		return "尚未开始阅读";
	}

	/** 建一张独立字段卡片：标题条（图标+标题）+ 内容区（样式见 modal-surfaces.css）。 */
	private buildCard(
		parent: HTMLElement,
		icon: string,
		title: string,
		buildBody: (body: HTMLDivElement) => void,
	): HTMLDivElement {
		const card = parent.createDiv({ cls: "vc-np-card" });
		const head = card.createDiv({ cls: "vc-np-card-head" });
		head.createSpan({ cls: "vc-np-card-icon" });
		const icoEl = head.querySelector<HTMLElement>(".vc-np-card-icon");
		if (icoEl) setIcon(icoEl, icon);
		head.createSpan({ cls: "vc-np-card-title", text: title });
		const body = card.createDiv({ cls: "vc-np-card-body" });
		buildBody(body);
		return card;
	}

	/** 选中态：只切换 data-active / aria-pressed，视觉由 CSS 令牌统一控制。 */
	private markActive(el: HTMLElement): void {
		el.dataset.active = "true";
		el.setAttribute("aria-pressed", "true");
	}

	/** 取消选中：回退到默认态。 */
	private markInactive(el: HTMLElement): void {
		delete el.dataset.active;
		el.setAttribute("aria-pressed", "false");
	}

	private async save(): Promise<void> {
		try {
			// 阅读状态走统一入口：自动维护 开始日期 / 添加时间 / 已读日期 / 默认计划 / 进度，
			// 并记入编年史。否则只写「阅读状态」会让读书日历因缺日期字段而看不到这篇笔记。
			await setReadingStatus(this.app, this.file, this.currentStatus);
			// 其余维护字段（评分 / 进度 / 计划 / 优先级）单独写入，不动刚维护好的状态与日期。
			await this.app.fileManager.processFrontMatter(this.file, (fm) => {
				if (this.currentRating > 0) {
					fm["评分"] = this.currentRating;
				} else {
					delete fm["评分"];
				}
				// 进度：模态手动选择优先；未选则保留（可能是 setReadingStatus 刚补的 100）
				if (this.currentProgress) fm["阅读进度"] = this.currentProgress;
				// 计划日期：手动优先；未填则保留默认计划
				if (this.currentPlan) fm["计划日期"] = this.currentPlan;
				// 优先级：手动，默认普通
				if (this.currentPriority) fm["阅读优先级"] = this.currentPriority;
			});

			new Notice(`✅ 属性已保存：${this.file.basename}`);
			this.app.workspace.trigger("vc:note-props-changed" as any);
			this.close();
		} catch (e) {
			new Notice(`❌ 保存失败：${(e as Error).message}`);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
