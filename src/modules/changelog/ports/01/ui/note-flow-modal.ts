// 文档整理卡（笔记工作流模态，2026-12-26 · 豆包工作）
// ------------------------------------------------------------------
// 一次整理完成 4 件事（只动当前笔记）：
//   1. 文档首写入 / 更新 `# 内容总结：…` + `关键词：` 行内标签块（幂等，旧块原位替换）；
//   2. 属性写 评分 / 整理次数 / 整理时间（已读状态走 setReadingStatus 统一入口）；
//   3. 实时预览并重命名文档：`2.14盛世(A)3万,2`（S=5/6，A–D=4–1；字数按整万向下取整，不足 1 万写 0万；,N=高亮块数）；
//   4. 复用旧「编辑笔记属性」的卡片 / chip / 输入框样式，不新增设计系统分叉。
// 与旧 NotePropertiesModal 分工：旧模态 = 阅读属性速改；本模态 = 整套整理工作流。

import { App, Notice, TFile, setIcon } from "obsidian";
import {
	READING_STATUSES,
	getReadingStatus,
	setReadingStatus,
	type ReadingStatus,
} from "../reading-status";
import { ModalShell } from "./modal-shell";
import { todayStr } from "../../../../../core/util/date-range.ts";
import {
	computeWorkflowStats,
	formatWordWan,
	formatWorkflowFilename,
	gradeOfRating,
	normalizeKeyword,
	normalizeKeywords,
	readWorkflowHead,
	splitFrontmatterText,
	upsertWorkflowContent,
} from "../../../../../core/note-workflow.ts";

const RATING_CHOICES: ReadonlyArray<{ value: number; label: string; hint: string }> = [
	{ value: 0, label: "未评", hint: "未评分：文档名不带等级括号" },
	{ value: 6, label: "S·6", hint: "S 级 · 6 分（超级核心）" },
	{ value: 5, label: "S·5", hint: "S 级 · 5 分" },
	{ value: 4, label: "A·4", hint: "A 级 · 4 分" },
	{ value: 3, label: "B·3", hint: "B 级 · 3 分" },
	{ value: 2, label: "C·2", hint: "C 级 · 2 分" },
	{ value: 1, label: "D·1", hint: "D 级 · 1 分" },
];

export class NoteFlowModal extends ModalShell {
	private file: TFile;
	private raw = "";
	private summary = "";
	private keywords: string[] = [];
	private rating = 0;
	private status: ReadingStatus = "未读";
	private initialStatus: ReadingStatus = "未读";
	private organizeCount = 1;
	private organizeDate = "";
	private renameEnabled = true;
	private wordCount = 0;
	private highlightCount = 0;
	private tagRoots: string[];
	private keywordLimit: number;
	private tagCounts: Record<string, number> = {};

	constructor(app: App, file: TFile, tagRoots?: string[], keywordLimit?: number) {
		super(app);
		this.file = file;
		this.tagRoots = Array.isArray(tagRoots) && tagRoots.length ? tagRoots.map(String) : ["关键词"];
		const limit = Number(keywordLimit);
		this.keywordLimit = Number.isFinite(limit) ? Math.min(30, Math.max(1, Math.floor(limit))) : 8;
		const cache = app.metadataCache.getFileCache(file);
		const fm = (cache?.frontmatter ?? {}) as Record<string, unknown>;
		const rawRating = Number(fm["评分"]);
		this.rating = Number.isFinite(rawRating) && rawRating >= 1 && rawRating <= 6 ? Math.floor(rawRating) : 0;
		this.status = getReadingStatus(app, file);
		this.initialStatus = this.status;
		const rawCount = Number(fm["整理次数"]);
		this.organizeCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) + 1 : 1;
		this.organizeDate = todayStr();
		const rawTags =
			(app.metadataCache as unknown as { getTags?: () => Record<string, number> }).getTags?.() ?? {};
		this.tagCounts = Object.fromEntries(
			Object.entries(rawTags).map(([k, v]) => [k.replace(/^#/, ""), Number(v) || 0]),
		);
	}

	private defaultRoot(): string {
		return this.tagRoots[0] || "关键词";
	}

	onOpen(): void {
		this.modalEl.addClass("vc-np-modal");
		const body = this.buildShell(this.file.basename, "pencil", { size: "md" });
		body.addClass("vc-note-props-modal");
		body.addClass("vc-note-flow-modal");
		const folder = this.file.parent?.path ?? "";
		const pathLine = body.createDiv({ cls: "vc-np-path" });
		pathLine.textContent = folder && folder !== "/" ? folder : "库根";
		pathLine.setAttribute("title", this.file.path);
		body.createDiv({ cls: "vc-np-auto", text: "读取当前文档…" });
		void this.loadAndRender(body);
	}

	private async loadAndRender(body: HTMLElement): Promise<void> {
		try {
			this.raw = await this.app.vault.read(this.file);
		} catch (e) {
			new Notice(`读取笔记失败：${(e as Error).message}`);
			this.close();
			return;
		}
		const { body: docBody } = splitFrontmatterText(this.raw);
		const head = readWorkflowHead(docBody);
		this.summary = head.summary;
		this.keywords = head.keywords.slice();
		const stats = computeWorkflowStats(this.raw);
		this.wordCount = stats.wordCount;
		this.highlightCount = stats.highlightCount;
		this.render(body);
	}

	private render(body: HTMLElement): void {
		body.empty();
		const folder = this.file.parent?.path ?? "";
		const pathLine = body.createDiv({ cls: "vc-np-path" });
		pathLine.textContent = folder && folder !== "/" ? folder : "库根";
		pathLine.setAttribute("title", this.file.path);

		const panel = body.createDiv({ cls: "vc-np-panel" });

		// ── 卡片一：内容总结（写进文档首的 H1 大纲） ──
		this.buildCard(panel, "file-text", "内容总结", (cardBody) => {
			const input = cardBody.createEl("input", {
				cls: "vc-np-input",
				type: "text",
				attr: { placeholder: "一句话总结这篇（写进文档首： # 内容总结：…）" },
			});
			input.value = this.summary;
			input.addEventListener("input", () => {
				this.summary = input.value;
			});
		});

		// ── 卡片二：关键词（正文行内标签，不是属性；可点选已有标签或手输） ──
		this.buildCard(panel, "tags", "关键词", (cardBody) => {
			const selectedRow = cardBody.createDiv({ cls: "vc-nfw-row" });
			const inputWrap = cardBody.createDiv({ cls: "vc-nfw-input-wrap" });
			const input = inputWrap.createEl("input", {
				cls: "vc-np-input",
				type: "text",
				attr: { placeholder: "输入关键词（如 内阁制，自动补 #关键词/…）" },
			});
			const addBtn = inputWrap.createEl("button", { cls: "vc-np-chip", text: "添加" });
			addBtn.type = "button";
			const sugRow = cardBody.createDiv({ cls: "vc-nfw-row" });
			const countEl = cardBody.createDiv({ cls: "vc-nfw-preview-note" });
			const placeholder = "输入关键词（如 内阁制，自动补 #关键词/…）";

			const addRaw = (raw: string): void => {
				const k = normalizeKeyword(raw, this.defaultRoot());
				if (!k) return;
				if (!this.keywords.includes(k)) {
					if (this.keywords.length >= this.keywordLimit) {
						new Notice(`关键词最多 ${this.keywordLimit} 个，请先移除一个`);
						return;
					}
					this.keywords.push(k);
				}
				input.value = "";
				renderTags();
			};
			const addBtnClick = (): void => addRaw(input.value);
			addBtn.addEventListener("click", addBtnClick);
			input.addEventListener("keydown", (ev) => {
				if (ev.isComposing || ev.keyCode === 229) return;
				if (ev.key === "Enter") {
					ev.preventDefault();
					addRaw(input.value);
				}
			});
			input.addEventListener("input", () => renderSuggestions());

			const candidates = (): string[] => {
				const q = input.value.trim().replace(/^#+/, "").toLowerCase();
				const all = Object.keys(this.tagCounts);
				const underRoot = all.filter((t) => this.tagRoots.some((r) => t === r || t.startsWith(`${r}/`)));
				const pool = q ? all.filter((t) => t.toLowerCase().includes(q)) : underRoot;
				return pool
					.filter((t) => !this.keywords.includes(t) && t.includes("/"))
					.sort((a, b) => (this.tagCounts[b] ?? 0) - (this.tagCounts[a] ?? 0) || a.localeCompare(b))
					.slice(0, 10);
			};
			const renderSuggestions = (): void => {
				sugRow.empty();
				if (this.keywords.length >= this.keywordLimit) return;
				const list = candidates();
				for (const t of list) {
					const chip = sugRow.createEl("button", { cls: "vc-np-chip", text: `#${t}` });
					chip.type = "button";
					chip.addEventListener("click", () => addRaw(t));
				}
			};
			const renderTags = (): void => {
				selectedRow.empty();
				for (const k of this.keywords) {
					const chip = selectedRow.createEl("button", { cls: "vc-np-chip", text: `#${k} ×` });
					chip.type = "button";
					chip.dataset.active = "true";
					chip.setAttribute("aria-pressed", "true");
					chip.title = "点击移除这个关键词";
					chip.addEventListener("click", () => {
						this.keywords = this.keywords.filter((x) => x !== k);
						renderTags();
					});
				}
				const over = this.keywords.length > this.keywordLimit;
				const full = this.keywords.length >= this.keywordLimit;
				countEl.textContent = over
					? `关键词 ${this.keywords.length} 个，已超出上限 ${this.keywordLimit} 个：只能移除，不能再添加`
					: `关键词 ${this.keywords.length} / ${this.keywordLimit} 个`;
				addBtn.disabled = full;
				input.disabled = full;
				input.placeholder = over
					? `已超出上限（${this.keywordLimit} 个），请先移除`
					: full
						? `已达上限（${this.keywordLimit} 个），移除后可再添加`
						: placeholder;
				renderSuggestions();
			};
			renderTags();
		});

		// ── 卡片三：评分与已读 ──
		this.buildCard(panel, "star", "评分与已读", (cardBody) => {
			const ratingField = cardBody.createDiv({ cls: "vc-np-field" });
			ratingField.createEl("label", { cls: "vc-np-field-label", text: "评分（S=5 或 6 分）" });
			const ratingRow = ratingField.createDiv({ cls: "vc-np-btn-row" });
			for (const opt of RATING_CHOICES) {
				const btn = ratingRow.createEl("button", { cls: "vc-np-chip", text: opt.label });
				btn.type = "button";
				btn.title = opt.hint;
				if (opt.value === this.rating) this.markTrue(btn);
				else btn.setAttribute("aria-pressed", "false");
				btn.addEventListener("click", () => {
					this.rating = opt.value;
					ratingRow.querySelectorAll<HTMLElement>(".vc-np-chip").forEach((b) => {
						if (b === btn) this.markTrue(b);
						else b.setAttribute("aria-pressed", "false");
					});
				});
			}

			const statusField = cardBody.createDiv({ cls: "vc-np-field" });
			statusField.createEl("label", { cls: "vc-np-field-label", text: "已读状态" });
			const statusRow = statusField.createDiv({ cls: "vc-np-btn-row" });
			for (const s of READING_STATUSES) {
				const btn = statusRow.createEl("button", { cls: "vc-np-chip", text: s });
				btn.type = "button";
				if (s === this.status) this.markTrue(btn);
				else btn.setAttribute("aria-pressed", "false");
				btn.addEventListener("click", () => {
					this.status = s;
					statusRow.querySelectorAll<HTMLElement>(".vc-np-chip").forEach((b) => {
						if (b === btn) this.markTrue(b);
						else b.setAttribute("aria-pressed", "false");
					});
				});
			}
		});

		// ── 卡片四：整理记录 + 文档名优化 ──
		this.buildCard(panel, "calendar-days", "整理记录与文档名", (cardBody) => {
			const grid = cardBody.createDiv({ cls: "vc-nfw-grid" });
			const countField = grid.createDiv({ cls: "vc-np-field" });
			countField.createEl("label", { cls: "vc-np-field-label", text: "整理次数（本次 +1）" });
			const countInput = countField.createEl("input", {
				cls: "vc-np-input",
				type: "number",
				attr: { min: "0", step: "1" },
			});
			countInput.value = String(this.organizeCount);
			countInput.addEventListener("input", () => {
				const n = Number(countInput.value);
				this.organizeCount = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
			});

			const dateField = grid.createDiv({ cls: "vc-np-field" });
			dateField.createEl("label", { cls: "vc-np-field-label", text: "整理时间（默认今天）" });
			const dateInput = dateField.createEl("input", {
				cls: "vc-np-input",
				type: "date",
			});
			dateInput.value = this.organizeDate;
			dateInput.addEventListener("input", () => {
				this.organizeDate = dateInput.value;
			});

			const toggleBtn = cardBody.createEl("button", { cls: "vc-np-chip" });
			toggleBtn.type = "button";
			const preview = cardBody.createDiv({ cls: "vc-nfw-preview" });
			const nextName = (): string =>
				formatWorkflowFilename({
					baseTitle: this.file.basename,
					rating: this.rating,
					wordCount: this.wordCount,
					highlightCount: this.highlightCount,
				});
			const renderPreview = (): void => {
				toggleBtn.textContent = `重命名文档：${this.renameEnabled ? "开" : "关"}`;
				if (this.renameEnabled) this.markTrue(toggleBtn);
				else toggleBtn.setAttribute("aria-pressed", "false");
				preview.empty();
				const l1 = preview.createDiv({ cls: "vc-nfw-preview-line" });
				l1.createSpan({ text: `现在：${this.file.basename}` });
				if (this.renameEnabled) {
					const l2 = preview.createDiv({ cls: "vc-nfw-preview-line" });
					l2.createSpan({ text: "新名：" });
					l2.createEl("strong", { text: nextName() });
				}
				const grade = gradeOfRating(this.rating);
				const l3 = preview.createDiv({
					cls: "vc-nfw-preview-note",
					text: `字数 ${formatWordWan(this.wordCount)}（按整万向下取整） · 高亮块 ${this.highlightCount} 个${grade ? ` · ${grade} 级` : " · 未评分不带等级"}`,
				});
				l3.setAttribute("title", "字数只显示整万（0万 / 1万 / 2万…，不足 2 万按 1万），不写长数字；高亮块数自动统计");
			};
			toggleBtn.addEventListener("click", () => {
				this.renameEnabled = !this.renameEnabled;
				renderPreview();
			});
			renderPreview();
		});

		// 底部操作栏（外壳底栏）
		const cancelBtn = this.footEl.createEl("button", { cls: "vc-np-cancel", text: "取消" });
		cancelBtn.type = "button";
		cancelBtn.addEventListener("click", () => this.close());
		const saveBtn = this.footEl.createEl("button", {
			cls: "mod-cta vc-np-save",
			text: "应用整理",
		});
		saveBtn.type = "button";
		saveBtn.addEventListener("click", () => void this.apply());
	}

	/** 建一张独立字段卡片（与旧「编辑笔记属性」同款卡片骨架）。 */
	private buildCard(
		parent: HTMLElement,
		icon: string,
		title: string,
		buildBody: (body: HTMLDivElement) => void,
	): HTMLDivElement {
		const card = parent.createDiv({ cls: "vc-np-card" });
		const head = card.createDiv({ cls: "vc-np-card-head" });
		const iconEl = head.createSpan({ cls: "vc-np-card-icon" });
		setIcon(iconEl, icon);
		head.createSpan({ cls: "vc-np-card-title", text: title });
		const cardBody = card.createDiv({ cls: "vc-np-card-body" });
		buildBody(cardBody);
		return card;
	}

	private markTrue(el: HTMLElement): void {
		el.dataset.active = "true";
		el.setAttribute("aria-pressed", "true");
	}

	private async apply(): Promise<void> {
		const file = this.file;
		const summary = this.summary.replace(/\s+/g, " ").trim();
		const keywords = normalizeKeywords(this.keywords, this.defaultRoot());
		try {
			await this.app.fileManager.processFrontMatter(file, (fm) => {
				if (this.rating > 0) fm["评分"] = this.rating;
				else delete fm["评分"];
				fm["整理次数"] = Math.max(0, Math.floor(this.organizeCount));
				if (this.organizeDate) fm["整理时间"] = this.organizeDate;
				else delete fm["整理时间"];
			});
			await this.app.vault.process(file, (data) =>
				upsertWorkflowContent(data, { summary, keywords }),
			);
			if (this.status !== this.initialStatus) {
				await setReadingStatus(this.app, file, this.status);
			}
			let finalName = file.basename;
			if (this.renameEnabled) {
				const nextBase = formatWorkflowFilename({
					baseTitle: file.basename,
					rating: this.rating,
					wordCount: this.wordCount,
					highlightCount: this.highlightCount,
				});
				if (nextBase && nextBase !== file.basename) {
					const dir = file.parent && file.parent.path !== "/" ? `${file.parent.path}/` : "";
					const nextPath = `${dir}${nextBase}.${file.extension}`;
					const clash = this.app.vault.getAbstractFileByPath(nextPath);
					if (clash && clash !== file) {
						new Notice(`⚠️ 总结与属性已保存；目标文档名已存在，未重命名：${nextBase}.${file.extension}`);
					} else {
						await this.app.fileManager.renameFile(file, nextPath);
						finalName = nextBase;
					}
				}
			}
			new Notice(`✅ 已整理：${finalName}`);
			this.app.workspace.trigger("vc:note-props-changed" as never);
			this.close();
		} catch (e) {
			new Notice(`❌ 整理失败：${(e as Error).message}`);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}