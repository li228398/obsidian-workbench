import { App, ItemView, Modal, WorkspaceLeaf, Notice, setIcon } from "obsidian";
import { applyModalLanguage } from "../ui/modal-language.ts";
import { segmented } from "../../modules/outline/ports/03/design/kit";
import {
	composeWorkMarkdown,
	contentHash,
	diffVersions,
	emptyReverseData,
	extractNoteExcerpt,
	findSourceCandidates,
	groupDuplicateBlocks,
	mergeDuplicateGroup,
	normalizeText,
	rankByReuse,
	safeWorkFileName,
	similarity,
	type ReverseBlock,
	type ReverseData,
	type ReverseDiff,
	type ReverseSourceRef,
} from "../reverse-creation/reverse-creation.ts";
import {
	REVERSE_LIST_BATCH,
	reverseMoreLabel,
	reverseNextLimit,
	reverseVisibleSlice,
} from "../reverse-creation/paging.ts";

/**
 * 反向创作中心（P9-3 v1 · 2026-12-17）
 *
 * 块级收纳 + Diff 去重：把「复制/高亮过的外部内容（素材块）」和「我写的回复/文章（作品，可标模板）」
 * 收进同一份本地 JSON（data/reverse-creation.json，与 data.json 分离）。
 * 四档模式：收纳（粘贴入库，精确重复不建副本、近似提示）/ 素材库（搜索 + 复用排序 + 复制计数）/
 * 去重（精确/近似簇，合并累计复用证据不丢原文）/ 作品（模板标记、复制计数、找来源 + 句级 diff）。
 * 核心判重/diff/合并全在 core/reverse-creation/reverse-creation.ts 纯函数里（有单测）。
 */
export const REVERSE_CREATION_VIEW_TYPE = "workbench-knowledge-reverse-creation";

/** 引用式渲染作品在库内的落地目录（真实纯文本 → Obsidian 搜索可命中） */
export const REVERSE_RENDER_DIR = "工作台作品";

export interface CompositionAnchorOption {
	value: string;
	label: string;
}

export interface CompositionPickEntry {
	key: string;
	label: string;
	sub: string;
	/** 可选锚点：#标题 / ^块id（仅笔记有） */
	anchors?: CompositionAnchorOption[];
}

export interface CompositionPick {
	key: string;
	anchor?: string;
}

/** 引用式作品选择器：库内笔记 + 素材库块，可多选、选锚点、拖动/上下调整来源顺序并给作品命名。 */
export class CompositionPickerModal extends Modal {
	private readonly entries: CompositionPickEntry[];
	private readonly onSubmit: (title: string, picks: CompositionPick[]) => void;
	private selected = new Map<string, CompositionPick>();
	private titleValue = "";
	private query = "";
	private listEl: HTMLElement | null = null;
	private selectedEl: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private dragKey: string | null = null;

	constructor(app: App, entries: CompositionPickEntry[], onSubmit: (title: string, picks: CompositionPick[]) => void) {
		super(app);
		this.entries = entries;
		this.onSubmit = onSubmit;
	}

	onOpen(): void {
		applyModalLanguage(this, { size: "lg" });
		const root = this.contentEl;
		root.empty();
		root.addClass("rc-pick");
		root.createEl("h2", { cls: "rc-pick-title", text: "新建引用式作品" });
		root.createDiv({
			cls: "rc-pick-hint",
			text: "只记录来源指针，正文由来源生成可搜索的只读渲染作品；笔记可选整篇或某个标题/块锚点，已选顺序即正文顺序。",
		});
		const titleInp = root.createEl("input", { cls: "rc-input rc-pick-name" });
		titleInp.placeholder = "作品标题（留空用日期）";
		titleInp.addEventListener("input", () => {
			this.titleValue = titleInp.value;
		});
		const search = root.createEl("input", { cls: "rc-input rc-pick-search" });
		search.placeholder = "搜索要引用的笔记或素材块…";
		this.countEl = root.createDiv({ cls: "rc-pick-count", text: "已选 0 项" });
		search.addEventListener("input", () => {
			this.query = search.value.trim().toLowerCase();
			this.renderList();
		});
		this.selectedEl = root.createDiv({ cls: "rc-pick-selected" });
		this.listEl = root.createDiv({ cls: "rc-pick-list" });
		const footer = root.createDiv({ cls: "rc-pick-footer" });
		const cancel = footer.createEl("button", { cls: "rc-btn", text: "取消" });
		cancel.type = "button";
		cancel.addEventListener("click", () => this.close());
		const confirm = footer.createEl("button", { cls: "rc-btn rc-btn-primary", text: "生成引用式作品" });
		confirm.type = "button";
		confirm.addEventListener("click", () => {
			if (this.selected.size === 0) {
				new Notice("至少选择一篇笔记或一个素材块");
				return;
			}
			const picks = [...this.selected.values()];
			const title = this.titleValue.trim() || `未命名作品 ${new Date().toLocaleDateString("zh-CN")}`;
			this.close();
			this.onSubmit(title, picks);
		});
		this.renderSelected();
		this.renderList();
	}

	private moveSelected(fromKey: string, toKey: string): void {
		if (fromKey === toKey) return;
		const items = [...this.selected.entries()];
		const from = items.findIndex(([k]) => k === fromKey);
		const to = items.findIndex(([k]) => k === toKey);
		if (from < 0 || to < 0) return;
		const [moved] = items.splice(from, 1);
		items.splice(to, 0, moved);
		this.selected = new Map(items);
		this.renderSelected();
	}

	private shiftSelected(key: string, delta: number): void {
		const keys = [...this.selected.keys()];
		const i = keys.indexOf(key);
		const j = i + delta;
		if (i < 0 || j < 0 || j >= keys.length) return;
		const [moved] = keys.splice(i, 1);
		keys.splice(j, 0, moved);
		const next = new Map<string, CompositionPick>();
		for (const k of keys) {
			const p = this.selected.get(k);
			if (p) next.set(k, p);
		}
		this.selected = next;
		this.renderSelected();
	}

	private renderSelected(): void {
		const box = this.selectedEl;
		this.countEl?.setText(`已选 ${this.selected.size} 项`);
		if (!box) return;
		box.empty();
		if (this.selected.size === 0) {
			box.createDiv({ cls: "rc-pick-selected-empty", text: "先勾选下方条目；已选来源会按顺序写入正文，可拖动或点 ↑↓ 调整顺序。" });
			return;
		}
		const head = box.createDiv({ cls: "rc-pick-selected-head" });
		head.createSpan({ text: `已选来源（${this.selected.size}）· 生成顺序` });
		head.createSpan({ cls: "rc-pick-selected-tip", text: "拖动 ≡ 或点 ↑↓ 排序" });
		for (const pick of this.selected.values()) {
			const entry = this.entries.find((e) => e.key === pick.key);
			const row = box.createDiv({ cls: "rc-pick-sel-row" });
			row.draggable = true;
			row.addEventListener("dragstart", (ev) => {
				this.dragKey = pick.key;
				ev.dataTransfer?.setData("text/plain", pick.key);
				row.addClass("is-dragging");
			});
			row.addEventListener("dragend", () => {
				this.dragKey = null;
				row.removeClass("is-dragging");
			});
			row.addEventListener("dragover", (ev) => {
				if (this.dragKey) ev.preventDefault();
			});
			row.addEventListener("drop", (ev) => {
				ev.preventDefault();
				const from = this.dragKey ?? ev.dataTransfer?.getData("text/plain") ?? "";
				this.moveSelected(from, pick.key);
			});
			const handle = row.createSpan({ cls: "rc-pick-handle", text: "≡" });
			handle.setAttribute("title", "拖动排序");
			const main = row.createDiv({ cls: "rc-pick-sel-main" });
			main.createSpan({ cls: "rc-pick-label", text: entry?.label ?? pick.key });
			if (entry?.anchors?.length) {
				const sel = main.createEl("select", { cls: "rc-select rc-pick-anchor" });
				sel.createEl("option", { value: "", text: "整篇正文" });
				for (const a of entry.anchors) sel.createEl("option", { value: a.value, text: a.label });
				sel.value = pick.anchor ?? "";
				sel.addEventListener("change", () => {
					const cur = this.selected.get(pick.key);
					if (cur) this.selected.set(pick.key, { ...cur, anchor: sel.value || undefined });
				});
			}
			const acts = row.createDiv({ cls: "rc-pick-sel-acts" });
			const up = acts.createEl("button", { cls: "rc-btn rc-pick-mini", text: "↑" });
			up.type = "button";
			up.title = "上移";
			up.addEventListener("click", () => this.shiftSelected(pick.key, -1));
			const down = acts.createEl("button", { cls: "rc-btn rc-pick-mini", text: "↓" });
			down.type = "button";
			down.title = "下移";
			down.addEventListener("click", () => this.shiftSelected(pick.key, 1));
			const rm = acts.createEl("button", { cls: "rc-btn rc-pick-mini", text: "×" });
			rm.type = "button";
			rm.title = "移除";
			rm.addEventListener("click", () => {
				this.selected.delete(pick.key);
				this.renderSelected();
				this.renderList();
			});
		}
	}

	private renderList(): void {
		const list = this.listEl;
		if (!list) return;
		list.empty();
		const q = this.query;
		const entries = q
			? this.entries.filter((e) => `${e.label} ${e.sub}`.toLowerCase().includes(q))
			: this.entries;
		if (entries.length === 0) {
			list.createDiv({ cls: "rc-empty", text: "没有匹配的条目。" });
			return;
		}
		for (const e of entries.slice(0, 200)) {
			const row = list.createEl("label", { cls: "rc-pick-row" });
			const cb = row.createEl("input", { cls: "rc-pick-check", type: "checkbox" });
			cb.checked = this.selected.has(e.key);
			cb.addEventListener("change", () => {
				if (cb.checked) this.selected.set(e.key, { key: e.key });
				else this.selected.delete(e.key);
				this.renderSelected();
			});
			row.createSpan({ cls: "rc-pick-label", text: e.label });
			row.createSpan({ cls: "rc-pick-sub", text: e.sub });
			if (e.anchors?.length) row.createSpan({ cls: "rc-pick-badge", text: `${e.anchors.length} 个锚点` });
		}
	}

	onClose(): void {
		this.contentEl.empty();
		this.listEl = null;
		this.selectedEl = null;
		this.countEl = null;
	}
}

export type ReverseMode = "inbox" | "blocks" | "dups" | "outputs";

const MODES: ReadonlyArray<{ key: ReverseMode; label: string; hint: string }> = [
	{ key: "inbox", label: "收纳", hint: "粘贴一段外部素材或自己的作品：精确重复自动归并，近似会先提示再决定。" },
	{ key: "blocks", label: "素材库", hint: "按复用热度排序的素材块：复制会累计复用次数，可搜索正文与标签。" },
	{ key: "dups", label: "去重", hint: "完全相同与近似改写归簇；合并只留主块并累计复用次数，不丢来源记录。" },
	{ key: "outputs", label: "作品与模板", hint: "回复与文章回流的作品区：可标为模板、复制复用、找来源并看句级 diff。" },
];

export interface ReverseCreationDeps {
	/** vault 相对路径（.obsidian/plugins/<id>/data/reverse-creation.json） */
	dataPath: string;
}

interface AdapterLike {
	exists(path: string): Promise<boolean>;
	read(path: string): Promise<string>;
	write(path: string, data: string): Promise<void>;
	mkdir?(path: string): Promise<void>;
}

export class ReverseCreationView extends ItemView {
	private readonly dataPath: string;
	private data: ReverseData = emptyReverseData();
	private mode: ReverseMode = "inbox";
	private query = "";
	private noticeText = "";
	private nearPrompt: { text: string; kind: "clip" | "artifact"; sim: number; against: ReverseBlock } | null = null;
	private diffOpen = new Set<string>();
	private lastDeleted: { block: ReverseBlock; index: number } | null = null;
	private segEl: HTMLElement | null = null;
	private hintEl: HTMLElement | null = null;
	private bodyEl: HTMLElement | null = null;
	private draftFilter: "all" | "draft" | "final" = "all";
	/** 三个列表（素材库 / 去重 / 作品）共用的分批上限；切模式或改搜索/筛选时重置。 */
	private listLimit = REVERSE_LIST_BATCH;
	private staleWorkIds = new Set<string>();
	private checkingSources = false;

	constructor(leaf: WorkspaceLeaf, deps: ReverseCreationDeps) {
		super(leaf);
		this.dataPath = deps.dataPath;
	}

	getViewType(): string {
		return REVERSE_CREATION_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "反向创作";
	}

	getIcon(): string {
		return "sparkles";
	}

	async onOpen(): Promise<void> {
		await this.loadData();
		const root = this.contentEl;
		root.empty();
		root.addClass("rc-center");
		const head = root.createDiv({ cls: "rc-head" });
		const top = head.createDiv({ cls: "rc-head-top" });
		const brand = top.createDiv({ cls: "rc-brand" });
		const iconEl = brand.createSpan({ cls: "rc-brand-icon" });
		setIcon(iconEl, "sparkles");
		brand.createSpan({ cls: "rc-brand-label", text: "反向创作" });
		this.segEl = top.createDiv({ cls: "rc-mode-seg" });
		this.hintEl = head.createDiv({ cls: "rc-hint" });
		this.bodyEl = root.createDiv({ cls: "rc-body" });
		this.render();
		void this.refreshReferenceStatus();
	}

	async onClose(): Promise<void> {
		this.segEl = null;
		this.hintEl = null;
		this.bodyEl = null;
		this.contentEl.empty();
	}

	/** 外部只读状态（测试/冒烟核对用） */
	stats(): { total: number; clips: number; artifacts: number; drafts: number; templates: number; dupGroups: number } {
		const clips = this.data.blocks.filter((b) => b.kind === "clip").length;
		const artifacts = this.data.blocks.filter((b) => b.kind === "artifact").length;
		const drafts = this.data.blocks.filter((b) => b.kind === "artifact" && b.isDraft).length;
		const templates = this.data.blocks.filter((b) => b.isTemplate).length;
		return {
			total: this.data.blocks.length,
			clips,
			artifacts,
			drafts,
			templates,
			dupGroups: groupDuplicateBlocks(this.data.blocks).length,
		};
	}

	async selectTab(mode: string): Promise<void> {
		if (!MODES.some((m) => m.key === mode)) return;
		this.mode = mode as ReverseMode;
		this.listLimit = REVERSE_LIST_BATCH;
		this.render();
		if (this.mode === "outputs") void this.refreshReferenceStatus();
	}

	/** 引用式作品：检查来源内容是否在生成后改过，有变化则在卡片上提示并高亮「重新生成」。 */
	private async refreshReferenceStatus(): Promise<void> {
		if (this.checkingSources) return;
		const refWorks = this.data.blocks.filter((b) => b.composition?.length);
		if (refWorks.length === 0) {
			if (this.staleWorkIds.size) {
				this.staleWorkIds.clear();
				this.render();
			}
			return;
		}
		this.checkingSources = true;
		try {
			const next = new Set<string>();
			for (const b of refWorks) {
				const { sections } = await this.resolveCompositionSections(b.composition!);
				const nextText = sections.map((s) => s.text).join("\n\n");
				if (nextText !== b.text) next.add(b.id);
			}
			const changed =
				next.size !== this.staleWorkIds.size || [...next].some((id) => !this.staleWorkIds.has(id));
			this.staleWorkIds = next;
			if (changed) this.render();
		} finally {
			this.checkingSources = false;
		}
	}

	private adapter(): AdapterLike | null {
		const vault = (this.app as unknown as { vault?: { adapter?: AdapterLike } }).vault;
		return vault?.adapter ?? null;
	}

	private async loadData(): Promise<void> {
		const adapter = this.adapter();
		if (!adapter) {
			this.data = emptyReverseData();
			return;
		}
		try {
			if (!(await adapter.exists(this.dataPath))) {
				this.data = emptyReverseData();
				return;
			}
			const raw = await adapter.read(this.dataPath);
			const parsed = JSON.parse(raw) as Partial<ReverseData>;
			this.data =
				parsed && parsed.version === 1 && Array.isArray(parsed.blocks)
					? { version: 1, blocks: parsed.blocks as ReverseBlock[] }
					: emptyReverseData();
		} catch (error) {
			console.error("[reverse-creation] 读取失败:", error);
			this.data = emptyReverseData();
		}
	}

	private async saveData(): Promise<void> {
		const adapter = this.adapter();
		if (!adapter) return;
		try {
			const dir = this.dataPath.slice(0, this.dataPath.lastIndexOf("/"));
			if (dir && adapter.mkdir) await adapter.mkdir(dir);
			await adapter.write(this.dataPath, JSON.stringify(this.data, null, 2));
		} catch (error) {
			console.error("[reverse-creation] 保存失败:", error);
			new Notice("反向创作数据保存失败，请查看控制台日志");
		}
	}

	private render(): void {
		if (this.segEl) {
			this.segEl.empty();
			segmented(this.segEl, {
				ariaLabel: "反向创作模式",
				value: this.mode,
				items: MODES.map((m) => ({ id: m.key, label: m.label, title: m.hint })),
				onChange: (id) => void this.selectTab(id),
			});
		}
		const spec = MODES.find((m) => m.key === this.mode) ?? MODES[0];
		this.hintEl?.setText(spec.hint);
		const body = this.bodyEl;
		if (!body) return;
		body.empty();
		this.renderStats(body);
		if (this.noticeText || this.lastDeleted) {
			const n = body.createDiv({ cls: "rc-notice rc-notice-row" });
			n.createSpan({ text: this.noticeText || `已删除「${this.lastDeleted?.block.title || "未命名块"}」。` });
			if (this.lastDeleted) {
				const undoBtn = n.createEl("button", { cls: "rc-btn", text: "撤销删除" });
				undoBtn.type = "button";
				undoBtn.addEventListener("click", () => void this.undoDelete());
			}
		}
		if (this.mode === "inbox") this.renderInbox(body);
		else if (this.mode === "blocks") this.renderBlocks(body);
		else if (this.mode === "dups") this.renderDups(body);
		else this.renderOutputs(body);
	}

	private renderStats(body: HTMLElement): void {
		const s = this.stats();
		// 零计数墙（2026-12-31 审查 P1）：全 0 时整条统计条不画（新用户首屏不再被 5 个 0 占一行），
		// 有数据后也只列非 0 的格（例如只有素材块时不摆「草稿 0 / 模板 0 / 重复簇 0」）。
		const items: Array<[label: string, value: number]> = (
			[
				["素材块", s.clips],
				["作品", s.artifacts],
				["草稿", s.drafts],
				["模板", s.templates],
				["重复簇", s.dupGroups],
			] as Array<[string, number]>
		).filter(([, value]) => value > 0);
		if (items.length === 0) return;
		const row = body.createDiv({ cls: "rc-stats" });
		for (const [label, value] of items) {
			const card = row.createDiv({ cls: "rc-stat" });
			card.createDiv({ cls: "rc-stat-value", text: String(value) });
			card.createDiv({ cls: "rc-stat-label", text: label });
		}
	}

	/**
	 * 列表区空态三件套（2026-12-31 审查 P1）：结论 + 为什么是 0 + 一键出口。
	 * `.rc-empty` 沿用原来的虚线框样式，里面再加标题 / 说明 / 按钮排。
	 */
	private renderEmpty(
		list: HTMLElement,
		spec: {
			title: string;
			desc?: string;
			actions?: Array<{ label: string; primary?: boolean; onClick: () => void }>;
		},
	): void {
		const box = list.createDiv({ cls: "rc-empty rc-emptycard" });
		box.createDiv({ cls: "rc-empty-title", text: spec.title });
		if (spec.desc) box.createDiv({ cls: "rc-empty-desc", text: spec.desc });
		if (spec.actions && spec.actions.length > 0) {
			const row = box.createDiv({ cls: "rc-empty-actions" });
			for (const a of spec.actions) {
				const btn = row.createEl("button", {
					cls: "rc-btn" + (a.primary ? " rc-btn-primary" : ""),
					text: a.label,
				});
				btn.type = "button";
				btn.addEventListener("click", () => a.onClick());
			}
		}
	}

	private renderInbox(body: HTMLElement): void {
		const form = body.createDiv({ cls: "rc-form" });
		const ta = form.createEl("textarea", { cls: "rc-textarea" });
		ta.placeholder = "粘贴一段内容：外部文章 / 聊天回复 / 自己写过的段落…";
		ta.rows = 6;
		const row = form.createDiv({ cls: "rc-form-row" });
		const kindSel = row.createEl("select", { cls: "rc-select" });
		kindSel.createEl("option", { text: "外部素材", value: "clip" });
		kindSel.createEl("option", { text: "我的作品", value: "artifact" });
		const titleInp = row.createEl("input", { cls: "rc-input" });
		titleInp.placeholder = "标题 / 来源说明（可选）";
		const tagsInp = row.createEl("input", { cls: "rc-input" });
		tagsInp.placeholder = "标签，逗号分隔（可选）";
		const actions = form.createDiv({ cls: "rc-form-actions" });
		const saveBtn = actions.createEl("button", { cls: "rc-btn rc-btn-primary", text: "保存为作品" });
		saveBtn.type = "button";
		const draftBtn = actions.createEl("button", { cls: "rc-btn", text: "暂存草稿" });
		draftBtn.type = "button";
		const clearBtn = actions.createEl("button", { cls: "rc-btn", text: "清空输入" });
		clearBtn.type = "button";
		clearBtn.addEventListener("click", () => {
			ta.value = "";
			titleInp.value = "";
			tagsInp.value = "";
			this.nearPrompt = null;
			this.noticeText = "";
			this.render();
		});

		const doSave = async (force: boolean, asDraft = false): Promise<void> => {
			const text = ta.value.trim();
			if (!text) {
				this.noticeText = "先粘贴一段内容再保存。";
				this.render();
				return;
			}
			const kind: "clip" | "artifact" = asDraft ? "artifact" : kindSel.value === "artifact" ? "artifact" : "clip";
			const norm = normalizeText(text);
			const exact = asDraft ? undefined : this.data.blocks.find((b) => normalizeText(b.text) === norm && b.kind === kind);
			if (exact) {
				this.noticeText = `已存在相同内容（${exact.kind === "clip" ? "素材块" : "作品"}），未新增副本；可在「素材库」或「作品」里直接复用。`;
				this.nearPrompt = null;
				await this.saveData();
				this.render();
				return;
			}
			const sameKind = this.data.blocks.filter((b) => b.kind === kind);
			const nearHit = sameKind
				.map((b) => ({ b, sim: similarity(text, b.text) }))
				.sort((a, b) => b.sim - a.sim)[0];
			if (!force && !asDraft && nearHit && nearHit.sim >= 0.72) {
				this.nearPrompt = { text, kind, sim: nearHit.sim, against: nearHit.b };
				this.noticeText = "";
				this.render();
				return;
			}
			const tags = tagsInp.value
				.split(/[,，]/)
				.map((t) => t.trim())
				.filter(Boolean);
			const title = titleInp.value.trim();
			const block: ReverseBlock = {
				id: `rc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
				kind,
				text,
				...(title ? { title } : {}),
				tags,
				createdAt: new Date().toISOString(),
				useCount: 0,
				...(asDraft ? { isDraft: true } : {}),
			};
			this.data = { version: 1, blocks: [...this.data.blocks, block] };
			await this.saveData();
			this.noticeText = asDraft ? "已暂存草稿，可稍后到「作品与模板」继续编辑或完成。" : `已保存为${kind === "clip" ? "素材块" : "作品"}。`;
			this.nearPrompt = null;
			ta.value = "";
			titleInp.value = "";
			tagsInp.value = "";
			if (asDraft) this.mode = "outputs";
			this.render();
		};

		saveBtn.addEventListener("click", () => void doSave(false));
		draftBtn.addEventListener("click", () => void doSave(false, true));

		if (this.nearPrompt) {
			const p = this.nearPrompt;
			const warn = form.createDiv({ cls: "rc-warn" });
			warn.createDiv({
				cls: "rc-warn-text",
				text: `与已有${p.kind === "clip" ? "素材块" : "作品"}相似度 ${Math.round(p.sim * 100)}%，可能是改写版本：`,
			});
			warn.createDiv({ cls: "rc-warn-quote", text: p.against.text.slice(0, 80) });
			const btns = warn.createDiv({ cls: "rc-form-actions" });
			const keepNew = btns.createEl("button", { cls: "rc-btn rc-btn-primary", text: "仍保存为新块" });
			keepNew.type = "button";
			keepNew.addEventListener("click", () => void doSave(true));
			const cancel = btns.createEl("button", { cls: "rc-btn", text: "取消" });
			cancel.type = "button";
			cancel.addEventListener("click", () => {
				this.nearPrompt = null;
				this.render();
			});
		}
	}

	private renderBlocks(body: HTMLElement): void {
		const toolbar = body.createDiv({ cls: "rc-toolbar" });
		const search = toolbar.createEl("input", { cls: "rc-input rc-search" });
		search.placeholder = "搜索正文 / 标签";
		search.value = this.query;
		search.addEventListener("input", () => {
			this.query = search.value;
			this.listLimit = REVERSE_LIST_BATCH;
			this.renderListOnly();
		});
		const list = body.createDiv({ cls: "rc-list" });
		this.fillBlocks(list);
		void search;
	}

	private renderMoreButton(list: HTMLElement, remaining: number, unit: "块" | "组" | "篇", onMore: () => void): void {
		if (remaining <= 0) return;
		const more = list.createEl("button", {
			cls: "rc-btn rc-more-btn",
			text: reverseMoreLabel(remaining, unit, REVERSE_LIST_BATCH),
		});
		more.type = "button";
		more.addEventListener("click", onMore);
	}

	private renderListOnly(): void {
		const list = this.bodyEl?.querySelector<HTMLElement>(".rc-list");
		if (!list) return;
		list.empty();
		this.fillBlocks(list);
	}

	private fillBlocks(list: HTMLElement): void {
		const q = this.query.trim().toLowerCase();
		const clips = rankByReuse(this.data.blocks.filter((b) => b.kind === "clip")).filter(
			(b) =>
				!q ||
				b.text.toLowerCase().includes(q) ||
				(b.title ?? "").toLowerCase().includes(q) ||
				b.tags.some((t) => t.toLowerCase().includes(q)),
		);
		if (clips.length === 0) {
			const allClips = this.data.blocks.filter((b) => b.kind === "clip").length;
			if (q) {
				this.renderEmpty(list, {
					title: `没有匹配的素材块（共 ${allClips} 块）`,
					desc: `搜索只匹配正文、标题与标签，没有包含「${this.query.trim()}」的素材块。`,
					actions: [
						{
							label: "清空搜索",
							primary: true,
							onClick: () => {
								this.query = "";
								this.listLimit = REVERSE_LIST_BATCH;
								this.render();
							},
						},
					],
				});
			} else {
				this.renderEmpty(list, {
					title: "素材库 · 0 块",
					desc: "把外部文章片段、聊天里好用的回复贴进「收纳」，就会变成可检索、可累计复用次数的素材块。",
					actions: [{ label: "去收纳", primary: true, onClick: () => void this.selectTab("inbox") }],
				});
			}
			return;
		}
		const page = reverseVisibleSlice(clips, this.listLimit);
		for (const b of page.shown) {
			list.appendChild(this.blockCard(b));
		}
		this.renderMoreButton(list, page.remaining, "块", () => {
			this.listLimit = reverseNextLimit(this.listLimit, REVERSE_LIST_BATCH);
			this.renderListOnly();
		});
	}

	private blockCard(b: ReverseBlock): HTMLElement {
		const card = document.createElement("div");
		card.className = "rc-item";
		if (b.title) card.createDiv({ cls: "rc-item-title", text: b.title });
		card.createDiv({ cls: "rc-item-text", text: b.text });
		const meta = card.createDiv({ cls: "rc-item-meta" });
		meta.createSpan({ cls: "rc-chip", text: b.kind === "clip" ? "素材" : "作品" });
		if (b.isTemplate) meta.createSpan({ cls: "rc-chip rc-chip-accent", text: "模板" });
		for (const t of b.tags) meta.createSpan({ cls: "rc-chip", text: `#${t}` });
		meta.createSpan({
			cls: "rc-meta-text",
			text: `复用 ${b.useCount} 次${b.isTemplate ? ` · 派生 ${b.templateUseCount ?? 0} 次` : ""}`,
		});
		const acts = card.createDiv({ cls: "rc-item-actions" });
		const copyBtn = acts.createEl("button", { cls: "rc-btn", text: "复制嵌入引用" });
		copyBtn.type = "button";
		copyBtn.addEventListener("click", () => void this.copyBlock(b));
		const delBtn = acts.createEl("button", { cls: "rc-btn rc-btn-danger", text: "删除" });
		delBtn.type = "button";
		delBtn.addEventListener("click", () => void this.deleteBlock(b.id));
		return card;
	}

	/** 为块准备可嵌入的镜像片段笔记（带查重豁免 frontmatter）；已有 renderPath 时原地刷新。 */
	private async ensureSnippetPath(b: ReverseBlock): Promise<string | null> {
		const adapter = this.adapter();
		if (!adapter) return null;
		let path = b.renderPath;
		if (!path) {
			const base = safeWorkFileName(b.title || b.text.slice(0, 16) || "未命名片段");
			path = `${REVERSE_RENDER_DIR}/片段/${base}-${b.id.slice(-4)}.md`;
		}
		try {
			if (adapter.mkdir) await adapter.mkdir(path.slice(0, path.lastIndexOf("/")));
			const markdown = composeWorkMarkdown(
				b.title || path.split("/").pop()?.replace(/\.md$/i, "") || "片段",
				[],
				[{ label: b.title || "片段", text: b.text }],
			);
			await adapter.write(path, markdown);
			return path;
		} catch (error) {
			console.error("[reverse-creation] 写入嵌入片段失败:", error);
			return null;
		}
	}

	private async copyBlock(b: ReverseBlock): Promise<void> {
		const snippetPath = await this.ensureSnippetPath(b);
		const link = snippetPath ? snippetPath.replace(/\.md$/i, "") : "";
		const title = b.title || b.text.slice(0, 20).replace(/\s+/g, " ").trim() || "片段";
		// 2026-12-23：改为复制 Obsidian 嵌入片段 `![[路径|别名]]`，粘贴到笔记后以嵌入显示，
		// 不再把原文直接复制进正文，避免触发重复大纲 / 重复片段检测。
		const payload = link ? `![[${link}|${title}]]` : b.text;
		try {
			const nav = (globalThis as unknown as { navigator?: { clipboard?: { writeText(t: string): Promise<void> } } }).navigator;
			await nav?.clipboard?.writeText(payload);
		} catch {
			/* 剪贴板不可用时仍记复用 */
		}
		const now = new Date().toISOString();
		this.data = {
			version: 1,
			blocks: this.data.blocks.map((x) => {
				if (x.id !== b.id) return x;
				const next = { ...x, renderPath: snippetPath ?? x.renderPath };
				if (x.isTemplate) {
					return { ...next, useCount: x.useCount + 1, templateUseCount: (x.templateUseCount ?? 0) + 1, lastUsedAt: now };
				}
				return { ...next, useCount: x.useCount + 1, lastUsedAt: now };
			}),
		};
		await this.saveData();
		this.noticeText = snippetPath
			? `已复制嵌入引用（${snippetPath}），粘贴后以嵌入显示，不参与重复检测。`
			: "剪贴板不可用，已记一次复用。";
		this.render();
	}

	private async deleteBlock(id: string): Promise<void> {
		const index = this.data.blocks.findIndex((b) => b.id === id);
		if (index < 0) return;
		const block = this.data.blocks[index];
		this.lastDeleted = { block, index };
		this.data = { version: 1, blocks: this.data.blocks.filter((b) => b.id !== id) };
		await this.saveData();
		this.noticeText = "已删除该块（可撤销）。";
		this.render();
	}

	private async undoDelete(): Promise<void> {
		const snap = this.lastDeleted;
		if (!snap) return;
		this.lastDeleted = null;
		if (this.data.blocks.some((b) => b.id === snap.block.id)) {
			this.noticeText = "该块已存在，无需恢复。";
			this.render();
			return;
		}
		const next = [...this.data.blocks];
		next.splice(Math.min(snap.index, next.length), 0, snap.block);
		this.data = { version: 1, blocks: next };
		await this.saveData();
		this.noticeText = "已撤销删除。";
		this.render();
	}

	private renderDups(body: HTMLElement): void {
		const groups = groupDuplicateBlocks(this.data.blocks);
		const list = body.createDiv({ cls: "rc-list" });
		if (groups.length === 0) {
			const total = this.data.blocks.length;
			if (total === 0) {
				this.renderEmpty(list, {
					title: "去重 · 0 簇",
					desc: "还一块素材都没有，没什么可比的；先去「收纳」贴一段，完全相同或改写的版本会自动归成待合并簇。",
					actions: [{ label: "去收纳", primary: true, onClick: () => void this.selectTab("inbox") }],
				});
			} else {
				this.renderEmpty(list, {
					title: `去重 · 0 簇（现有 ${total} 块互不重复）`,
					desc: "只有完全相同与近似改写才会成簇；以后收纳了改写版会自动列在这里等你合并。",
					actions: [{ label: "看素材库", onClick: () => void this.selectTab("blocks") }],
				});
			}
			return;
		}
		const page = reverseVisibleSlice(groups, this.listLimit);
		for (const g of page.shown) {
			const primary = this.data.blocks.find((b) => b.id === g.primaryId);
			const members = this.data.blocks.filter((b) => g.memberIds.includes(b.id));
			if (!primary) continue;
			const card = list.createDiv({ cls: "rc-item" });
			const meta = card.createDiv({ cls: "rc-item-meta" });
			meta.createSpan({ cls: "rc-chip rc-chip-accent", text: g.relation === "exact" ? "完全相同" : `近似 ${Math.round(g.minSimilarity * 100)}%` });
			meta.createSpan({ cls: "rc-meta-text", text: `主块 1 + 副本 ${members.length}` });
			card.createDiv({ cls: "rc-item-title", text: primary.title || "主块" });
			card.createDiv({ cls: "rc-item-text", text: primary.text });
			for (const m of members) {
				const row = card.createDiv({ cls: "rc-dup-member" });
				row.createSpan({ cls: "rc-chip", text: "副本" });
				row.createSpan({ cls: "rc-dup-member-text", text: m.text.slice(0, 90) });
			}
			const acts = card.createDiv({ cls: "rc-item-actions" });
			const mergeBtn = acts.createEl("button", { cls: "rc-btn rc-btn-primary", text: "合并到主块" });
			mergeBtn.type = "button";
			mergeBtn.addEventListener("click", () => void this.mergeGroup({
				primaryId: g.primaryId,
				memberIds: g.memberIds,
				relation: g.relation,
				minSimilarity: g.minSimilarity,
			}));
		}
		this.renderMoreButton(list, page.remaining, "组", () => {
			this.listLimit = reverseNextLimit(this.listLimit, REVERSE_LIST_BATCH);
			this.render();
		});
	}

	private async mergeGroup(group: {
		primaryId: string;
		memberIds: string[];
		relation: "exact" | "near";
		minSimilarity: number;
	}): Promise<void> {
		const before = this.data.blocks.length;
		this.lastDeleted = null;
		this.data = mergeDuplicateGroup(this.data, group);
		const removed = before - this.data.blocks.length;
		await this.saveData();
		this.noticeText = `已合并 ${removed} 个副本到主块，复用次数已累计。`;
		this.render();
	}

	private renderOutputs(body: HTMLElement): void {
		const all = rankByReuse(this.data.blocks.filter((b) => b.kind === "artifact"));
		const draftCount = all.filter((b) => b.isDraft).length;
		const finalCount = all.length - draftCount;
		const filterRow = body.createDiv({ cls: "rc-toolbar rc-output-filter" });
		// 零计数墙（2026-12-31）：一篇作品都没有时不再摆「全部 0 / 草稿 0 / 作品 0」三颗 0 计数按钮，
		// 只留「新建引用式作品」；有空态卡里的「去收纳」把新用户带去第一步。
		if (all.length > 0) {
			const filters: Array<{ key: "all" | "draft" | "final"; label: string }> = [
				{ key: "all", label: `全部 ${all.length}` },
				{ key: "draft", label: `草稿 ${draftCount}` },
				{ key: "final", label: `作品 ${finalCount}` },
			];
			for (const f of filters) {
				const btn = filterRow.createEl("button", {
					cls: "rc-btn" + (this.draftFilter === f.key ? " rc-btn-primary" : ""),
					text: f.label,
				});
				btn.type = "button";
				btn.addEventListener("click", () => {
					this.draftFilter = f.key;
					this.listLimit = REVERSE_LIST_BATCH;
					this.render();
				});
			}
		}
		const composeBtn = filterRow.createEl("button", { cls: "rc-btn rc-compose-new", text: "新建引用式作品" });
		composeBtn.type = "button";
		composeBtn.addEventListener("click", () => this.openCompositionPicker());
		const artifacts = all.filter((b) =>
			this.draftFilter === "draft" ? !!b.isDraft : this.draftFilter === "final" ? !b.isDraft : true,
		);
		const list = body.createDiv({ cls: "rc-list" });
		if (artifacts.length === 0) {
			if (this.draftFilter === "draft") {
				this.renderEmpty(list, {
					title: "草稿 · 0 篇",
					desc: "在「收纳」贴一段内容后点「暂存草稿」，就能随时回到这里接着写，写完点「完成作品」。",
					actions: [
						{ label: "去收纳", primary: true, onClick: () => void this.selectTab("inbox") },
						{ label: "新建引用式作品", onClick: () => this.openCompositionPicker() },
					],
				});
			} else {
				this.renderEmpty(list, {
					title: this.draftFilter === "final" ? "作品 · 0 篇" : "作品与模板 · 0 篇",
					desc: "把写好的回复或文章保存为作品，就能标为模板、找来源看句级 diff、累计复用次数。",
					actions: [
						{ label: "去收纳写一篇", primary: true, onClick: () => void this.selectTab("inbox") },
						{ label: "新建引用式作品", onClick: () => this.openCompositionPicker() },
					],
				});
			}
			return;
		}
		const page = reverseVisibleSlice(artifacts, this.listLimit);
		for (const b of page.shown) {
			const card = list.createDiv({ cls: "rc-item" });
			if (b.title) card.createDiv({ cls: "rc-item-title", text: b.title });
			const isRefWork = !!b.composition?.length;
			const meta = card.createDiv({ cls: "rc-item-meta" });
			if (b.isDraft) meta.createSpan({ cls: "rc-chip rc-chip-accent", text: "草稿" });
			if (isRefWork) meta.createSpan({ cls: "rc-chip rc-chip-accent", text: "引用式作品" });
			if (b.isTemplate) meta.createSpan({ cls: "rc-chip rc-chip-accent", text: "模板" });
			if (b.exemptFromDup) meta.createSpan({ cls: "rc-chip", text: "已豁免查重" });
			if (this.staleWorkIds.has(b.id)) meta.createSpan({ cls: "rc-chip rc-chip-warn", text: "来源有更新" });
			meta.createSpan({ cls: "rc-meta-text", text: `复用 ${b.useCount} 次${b.isTemplate ? ` · 派生 ${b.templateUseCount ?? 0} 次` : ""}` });

			if (b.isDraft) {
				const ta = card.createEl("textarea", { cls: "rc-textarea rc-draft-editor" });
				ta.value = b.text;
				ta.rows = 5;
				ta.placeholder = "继续写……";
				const acts = card.createDiv({ cls: "rc-item-actions" });
				const saveDraftBtn = acts.createEl("button", { cls: "rc-btn", text: "保存草稿" });
				saveDraftBtn.type = "button";
				saveDraftBtn.addEventListener("click", () => void this.updateArtifact(b.id, { text: ta.value, isDraft: true }));
				const finishBtn = acts.createEl("button", { cls: "rc-btn rc-btn-primary", text: "完成作品" });
				finishBtn.type = "button";
				finishBtn.addEventListener("click", () => void this.updateArtifact(b.id, { text: ta.value, isDraft: false }));
				const delBtn = acts.createEl("button", { cls: "rc-btn rc-btn-danger", text: "删除" });
				delBtn.type = "button";
				delBtn.addEventListener("click", () => void this.deleteBlock(b.id));
				continue;
			}

			const textEl = card.createDiv({ cls: isRefWork ? "rc-item-text rc-work-rendered" : "rc-item-text", text: b.text });
			if (isRefWork && b.renderPath) {
				textEl.setAttribute("title", `渲染作品：${b.renderPath}（只读，来源更新后可重新生成）`);
			}
			const acts = card.createDiv({ cls: "rc-item-actions" });
			if (isRefWork) {
				if (b.renderPath) {
					const openBtn = acts.createEl("button", { cls: "rc-btn rc-btn-primary", text: "打开渲染作品" });
					openBtn.type = "button";
					openBtn.addEventListener("click", () => void this.openReferenceWork(b));
					const embedBtn = acts.createEl("button", { cls: "rc-btn", text: "复制嵌入引用" });
					embedBtn.type = "button";
					embedBtn.addEventListener("click", () => {
						const link = b.renderPath!.replace(/\.md$/i, "");
						const alias = b.title || "引用作品";
						const nav = (globalThis as unknown as { navigator?: { clipboard?: { writeText(t: string): Promise<void> } } }).navigator;
						void nav?.clipboard?.writeText(`![[${link}|${alias}]]`).catch(() => undefined);
						new Notice("已复制嵌入引用，粘贴后以嵌入显示，不会复制原文触发重复检测。");
					});
				}
				const isStale = this.staleWorkIds.has(b.id);
				const regenBtn = acts.createEl("button", {
					cls: isStale ? "rc-btn rc-btn-primary" : "rc-btn",
					text: isStale ? "重新生成（有更新）" : "重新生成",
				});
				regenBtn.type = "button";
				regenBtn.addEventListener("click", () => void this.regenerateReferenceWork(b));
			} else {
				const copyBtn = acts.createEl("button", { cls: "rc-btn", text: b.isTemplate ? "嵌入复用" : "复制嵌入引用" });
				copyBtn.type = "button";
				copyBtn.addEventListener("click", () => void this.copyBlock(b));
				const tplBtn = acts.createEl("button", { cls: "rc-btn", text: b.isTemplate ? "取消模板" : "标为模板" });
				tplBtn.type = "button";
				tplBtn.addEventListener("click", () => void this.toggleTemplate(b.id));
			}
			const exemptBtn = acts.createEl("button", {
				cls: "rc-btn",
				text: b.exemptFromDup ? "取消豁免查重" : "豁免查重",
			});
			exemptBtn.type = "button";
			exemptBtn.addEventListener("click", () => void this.updateArtifact(b.id, { exemptFromDup: !b.exemptFromDup }));
			if (!isRefWork) {
				const findBtn = acts.createEl("button", { cls: "rc-btn", text: this.diffOpen.has(b.id) ? "收起来源" : "找来源" });
				findBtn.type = "button";
				findBtn.addEventListener("click", () => {
					if (this.diffOpen.has(b.id)) this.diffOpen.delete(b.id);
					else this.diffOpen.add(b.id);
					this.render();
				});
			}
			if (!b.isTemplate) {
				const delBtn = acts.createEl("button", { cls: "rc-btn rc-btn-danger", text: "删除" });
				delBtn.type = "button";
				delBtn.addEventListener("click", () => void this.deleteBlock(b.id));
			}
			if (isRefWork && b.composition) {
				const src = card.createDiv({ cls: "rc-work-sources" });
				src.createSpan({ cls: "rc-meta-text", text: "来源：" });
				src.createSpan({
					cls: "rc-work-source-list",
					text: b.composition.map((r) => `${r.kind === "note" ? "笔记" : "素材"} · ${r.label ?? r.path ?? r.blockId ?? ""}`).join(" / "),
				});
				if (b.renderPath) {
					src.createSpan({ cls: "rc-meta-text", text: ` · ${b.renderPath}` });
				}
			}
			if (this.diffOpen.has(b.id)) this.renderSources(card, b);
		}
		this.renderMoreButton(list, page.remaining, "篇", () => {
			this.listLimit = reverseNextLimit(this.listLimit, REVERSE_LIST_BATCH);
			this.render();
		});
	}

	private openCompositionPicker(): void {
		const entries: CompositionPickEntry[] = [];
		const files = this.app.vault.getMarkdownFiles?.() ?? [];
		const meta = this.app.metadataCache as unknown as
			| {
					getFileCache?: (f: unknown) => {
						headings?: Array<{ heading: string; level: number }>;
						blocks?: Record<string, unknown>;
					} | null;
			  }
			| undefined;
		for (const f of files) {
			if (f.path.startsWith(`${REVERSE_RENDER_DIR}/`)) continue;
			const cache = meta?.getFileCache?.(f);
			const anchors: CompositionAnchorOption[] = [];
			for (const h of cache?.headings ?? []) {
				if (h.heading && anchors.length < 40) anchors.push({ value: `#${h.heading}`, label: `H${h.level} ${h.heading}` });
			}
			for (const id of Object.keys(cache?.blocks ?? {})) {
				if (anchors.length < 60) anchors.push({ value: `^${id}`, label: `块 ^${id}` });
			}
			entries.push({ key: `note:${f.path}`, label: f.basename, sub: f.path, anchors });
		}
		for (const b of this.data.blocks.filter((x) => x.kind === "clip")) {
			entries.push({
				key: `clip:${b.id}`,
				label: b.title || b.text.slice(0, 24),
				sub: `素材块 · ${b.text.slice(0, 36)}`,
			});
		}
		if (entries.length === 0) {
			this.noticeText = "库里还没有可引用的笔记或素材块。";
			this.render();
			return;
		}
		new CompositionPickerModal(this.app, entries, (title, picks) => void this.createReferenceWork(title, picks)).open();
	}

	private async resolveCompositionSections(
		refs: ReverseSourceRef[],
	): Promise<{ sections: Array<{ label: string; text: string }>; missing: number }> {
		const adapter = this.adapter();
		const sections: Array<{ label: string; text: string }> = [];
		let missing = 0;
		for (const ref of refs) {
			let text = "";
			if (ref.kind === "clip") {
				const b = this.data.blocks.find((x) => x.id === ref.blockId);
				text = b?.text ?? "";
				if (!b) missing++;
			} else if (ref.kind === "note" && ref.path && adapter) {
				try {
					if (await adapter.exists(ref.path)) {
						text = extractNoteExcerpt(await adapter.read(ref.path), ref.anchor);
					} else missing++;
				} catch {
					missing++;
				}
			}
			if (text.trim()) sections.push({ label: ref.label ?? ref.path ?? ref.blockId ?? "来源", text: text.trim() });
		}
		return { sections, missing };
	}

	private async uniqueRenderPath(title: string): Promise<string> {
		const adapter = this.adapter();
		const base = safeWorkFileName(title);
		let candidate = `${REVERSE_RENDER_DIR}/${base}.md`;
		let n = 2;
		while (adapter && (await adapter.exists(candidate))) {
			candidate = `${REVERSE_RENDER_DIR}/${base}-${n}.md`;
			n += 1;
		}
		return candidate;
	}

	private async createReferenceWork(title: string, picks: CompositionPick[]): Promise<void> {
		const adapter = this.adapter();
		if (!adapter) return;
		const refs: ReverseSourceRef[] = [];
		for (const pick of picks) {
			const key = pick.key;
			if (key.startsWith("note:")) {
				const path = key.slice(5);
				refs.push({
					kind: "note",
					path,
					...(pick.anchor ? { anchor: pick.anchor } : {}),
					label: path.split("/").pop()?.replace(/\.md$/i, "") ?? path,
				});
			} else if (key.startsWith("clip:")) {
				const b = this.data.blocks.find((x) => x.id === key.slice(5));
				if (b) refs.push({ kind: "clip", blockId: b.id, label: b.title || b.text.slice(0, 20) });
			}
		}
		const { sections, missing } = await this.resolveCompositionSections(refs);
		if (sections.length === 0) {
			this.noticeText = "所选来源没有可用正文（可能需要打开一次源笔记让其进入库索引）。";
			this.render();
			return;
		}
		const text = sections.map((s) => s.text).join("\n\n");
		const renderPath = await this.uniqueRenderPath(title);
		try {
			if (adapter.mkdir) await adapter.mkdir(REVERSE_RENDER_DIR);
			await adapter.write(renderPath, composeWorkMarkdown(title, refs, sections));
		} catch (error) {
			console.error("[reverse-creation] 写入渲染作品失败:", error);
			new Notice("写入渲染作品失败，请查看控制台日志");
			return;
		}
		const block: ReverseBlock = {
			id: `rc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
			kind: "artifact",
			text,
			title,
			tags: [],
			createdAt: new Date().toISOString(),
			useCount: 0,
			exemptFromDup: true,
			composition: refs,
			renderPath,
			sourceStamp: contentHash(text),
		};
		this.data = { version: 1, blocks: [...this.data.blocks, block] };
		await this.saveData();
		this.mode = "outputs";
		this.draftFilter = "all";
		this.noticeText = `已生成引用式作品「${title}」→ ${renderPath}${missing ? `（${missing} 个来源暂不可用）` : ""}。`;
		this.render();
	}

	private async regenerateReferenceWork(block: ReverseBlock): Promise<void> {
		if (!block.composition?.length || !block.renderPath) return;
		const adapter = this.adapter();
		if (!adapter) return;
		const { sections, missing } = await this.resolveCompositionSections(block.composition);
		if (sections.length === 0) {
			this.noticeText = "来源都不可用了，未重新生成。";
			this.render();
			return;
		}
		try {
			await adapter.write(block.renderPath, composeWorkMarkdown(block.title || "未命名作品", block.composition, sections));
		} catch (error) {
			console.error("[reverse-creation] 重新生成失败:", error);
			new Notice("重新生成渲染作品失败");
			return;
		}
		const nextText = sections.map((s) => s.text).join("\n\n");
		this.data = {
			version: 1,
			blocks: this.data.blocks.map((b) =>
				b.id === block.id ? { ...b, text: nextText, sourceStamp: contentHash(nextText) } : b,
			),
		};
		await this.saveData();
		this.staleWorkIds.delete(block.id);
		this.noticeText = `已重新生成「${block.title || "引用式作品"}」${missing ? `（${missing} 个来源不可用）` : ""}。`;
		this.render();
	}

	private async openReferenceWork(block: ReverseBlock): Promise<void> {
		if (!block.renderPath) return;
		// Obsidian 的 openLinkText 需要「链接文本」（不带 .md 扩展名），否则可能解析不到目标而静默失败。
		const linkText = (block.renderPath || "").replace(/\.md$/i, "");
		if (!linkText) return;
		await this.app.workspace.openLinkText(linkText, "", true);
	}

	private async updateArtifact(
		id: string,
		patch: Partial<Pick<ReverseBlock, "text" | "isDraft" | "exemptFromDup">>,
	): Promise<void> {
		const target = this.data.blocks.find((b) => b.id === id);
		if (!target || target.kind !== "artifact") return;
		if (patch.text !== undefined && !patch.text.trim()) {
			this.noticeText = "正文不能为空；要放弃请删除该草稿。";
			this.render();
			return;
		}
		const nextText = patch.text !== undefined ? patch.text.trim() : target.text;
		this.data = {
			version: 1,
			blocks: this.data.blocks.map((b) => (b.id === id ? { ...b, ...patch, ...(patch.text !== undefined ? { text: nextText } : {}) } : b)),
		};
		await this.saveData();
		if (patch.isDraft === false) this.noticeText = "已完成并保存为作品。";
		else if (patch.isDraft === true) this.noticeText = "草稿已保存。";
		else if (patch.exemptFromDup !== undefined) this.noticeText = patch.exemptFromDup ? "已豁免查重：这篇作品不再进入重复簇。" : "已取消豁免查重。";
		this.render();
	}

	private renderSources(card: HTMLElement, artifact: ReverseBlock): void {
		const clips = this.data.blocks.filter((b) => b.kind === "clip");
		const hits = findSourceCandidates(artifact.text, clips, 3).filter((h) => h.similarity > 0.05);
		const box = card.createDiv({ cls: "rc-sources" });
		if (hits.length === 0) {
			box.createDiv({ cls: "rc-empty", text: "素材库里还没有可对比的素材块。" });
			return;
		}
		for (const hit of hits) {
			const row = box.createDiv({ cls: "rc-source-row" });
			row.createDiv({
				cls: "rc-source-head",
				text: `最相近素材 ${Math.round(hit.similarity * 100)}% · ${this.diffSummary(hit.diff)}`,
			});
			row.createDiv({ cls: "rc-source-quote", text: hit.block.text.slice(0, 120) });
			if (hit.diff.added[0]) row.createDiv({ cls: "rc-source-added", text: `＋ ${hit.diff.added[0].slice(0, 80)}` });
			if (hit.diff.removed[0]) row.createDiv({ cls: "rc-source-removed", text: `− ${hit.diff.removed[0].slice(0, 80)}` });
		}
	}

	private diffSummary(diff: ReverseDiff): string {
		return `保留 ${diff.kept.length} 句 · 新增 ${diff.added.length} 句 · 删除 ${diff.removed.length} 句 · 重合 ${Math.round(diff.similarity * 100)}%`;
	}

	private async toggleTemplate(id: string): Promise<void> {
		this.data = {
			version: 1,
			blocks: this.data.blocks.map((b) =>
				b.id === id
					? { ...b, isTemplate: !b.isTemplate, ...(b.isTemplate ? {} : { templateUseCount: b.templateUseCount ?? 0 }) }
					: b,
			),
		};
		await this.saveData();
		this.noticeText = "模板标记已更新。";
		this.render();
	}
}

// 便于测试直接核对纯函数形态（不进入视图实例）
export { diffVersions };