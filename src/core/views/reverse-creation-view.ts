import { ItemView, WorkspaceLeaf, Notice, setIcon } from "obsidian";
import { segmented } from "../../modules/outline/ports/03/design/kit";
import {
	diffVersions,
	emptyReverseData,
	findSourceCandidates,
	groupDuplicateBlocks,
	mergeDuplicateGroup,
	normalizeText,
	rankByReuse,
	similarity,
	type ReverseBlock,
	type ReverseData,
	type ReverseDiff,
} from "../reverse-creation/reverse-creation.ts";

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
		this.render();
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
		const row = body.createDiv({ cls: "rc-stats" });
		const items: Array<[label: string, value: number]> = [
			["素材块", s.clips],
			["作品", s.artifacts],
			["草稿", s.drafts],
			["模板", s.templates],
			["重复簇", s.dupGroups],
		];
		for (const [label, value] of items) {
			const card = row.createDiv({ cls: "rc-stat" });
			card.createDiv({ cls: "rc-stat-value", text: String(value) });
			card.createDiv({ cls: "rc-stat-label", text: label });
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
			this.renderListOnly();
		});
		const list = body.createDiv({ cls: "rc-list" });
		this.fillBlocks(list);
		void search;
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
			list.createDiv({
				cls: "rc-empty",
				text: q ? "没有匹配的素材块，换个关键词试试。" : "还没有素材块：去「收纳」粘贴一段外部内容，或把收藏的段落收进来。",
			});
			return;
		}
		for (const b of clips) {
			list.appendChild(this.blockCard(b));
		}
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
		const copyBtn = acts.createEl("button", { cls: "rc-btn", text: "复制并记一次复用" });
		copyBtn.type = "button";
		copyBtn.addEventListener("click", () => void this.copyBlock(b));
		const delBtn = acts.createEl("button", { cls: "rc-btn rc-btn-danger", text: "删除" });
		delBtn.type = "button";
		delBtn.addEventListener("click", () => void this.deleteBlock(b.id));
		return card;
	}

	private async copyBlock(b: ReverseBlock): Promise<void> {
		try {
			const nav = (globalThis as unknown as { navigator?: { clipboard?: { writeText(t: string): Promise<void> } } }).navigator;
			await nav?.clipboard?.writeText(b.text);
		} catch {
			/* 剪贴板不可用时仍记复用 */
		}
		const now = new Date().toISOString();
		this.data = {
			version: 1,
			blocks: this.data.blocks.map((x) => {
				if (x.id !== b.id) return x;
				if (x.isTemplate) {
					return { ...x, useCount: x.useCount + 1, templateUseCount: (x.templateUseCount ?? 0) + 1, lastUsedAt: now };
				}
				return { ...x, useCount: x.useCount + 1, lastUsedAt: now };
			}),
		};
		await this.saveData();
		this.noticeText = b.isTemplate ? "已复制并记一次模板复用。" : "已复制并记一次复用。";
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
			list.createDiv({ cls: "rc-empty", text: "没有发现完全相同或高度近似的块。收纳时若出现改写版，这里会列成待合并簇。" });
			return;
		}
		for (const g of groups) {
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
				this.render();
			});
		}
		const artifacts = all.filter((b) =>
			this.draftFilter === "draft" ? !!b.isDraft : this.draftFilter === "final" ? !b.isDraft : true,
		);
		const list = body.createDiv({ cls: "rc-list" });
		if (artifacts.length === 0) {
			list.createDiv({
				cls: "rc-empty",
				text:
					this.draftFilter === "draft"
						? "还没有草稿：去「收纳」粘贴一段内容后点「暂存草稿」，可以随时回来继续写。"
						: "还没有作品：在「收纳」粘贴一段回复或文章并保存为作品，可随后标为模板、找来源并看句级 diff。",
			});
			return;
		}
		for (const b of artifacts) {
			const card = list.createDiv({ cls: "rc-item" });
			if (b.title) card.createDiv({ cls: "rc-item-title", text: b.title });
			const meta = card.createDiv({ cls: "rc-item-meta" });
			if (b.isDraft) meta.createSpan({ cls: "rc-chip rc-chip-accent", text: "草稿" });
			if (b.isTemplate) meta.createSpan({ cls: "rc-chip rc-chip-accent", text: "模板" });
			if (b.exemptFromDup) meta.createSpan({ cls: "rc-chip", text: "已豁免查重" });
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

			card.createDiv({ cls: "rc-item-text", text: b.text });
			const acts = card.createDiv({ cls: "rc-item-actions" });
			const copyBtn = acts.createEl("button", { cls: "rc-btn", text: b.isTemplate ? "复制复用" : "复制" });
			copyBtn.type = "button";
			copyBtn.addEventListener("click", () => void this.copyBlock(b));
			const tplBtn = acts.createEl("button", { cls: "rc-btn", text: b.isTemplate ? "取消模板" : "标为模板" });
			tplBtn.type = "button";
			tplBtn.addEventListener("click", () => void this.toggleTemplate(b.id));
			const exemptBtn = acts.createEl("button", {
				cls: "rc-btn",
				text: b.exemptFromDup ? "取消豁免查重" : "豁免查重",
			});
			exemptBtn.type = "button";
			exemptBtn.addEventListener("click", () => void this.updateArtifact(b.id, { exemptFromDup: !b.exemptFromDup }));
			const findBtn = acts.createEl("button", { cls: "rc-btn", text: this.diffOpen.has(b.id) ? "收起来源" : "找来源" });
			findBtn.type = "button";
			findBtn.addEventListener("click", () => {
				if (this.diffOpen.has(b.id)) this.diffOpen.delete(b.id);
				else this.diffOpen.add(b.id);
				this.render();
			});
			if (!b.isTemplate) {
				const delBtn = acts.createEl("button", { cls: "rc-btn rc-btn-danger", text: "删除" });
				delBtn.type = "button";
				delBtn.addEventListener("click", () => void this.deleteBlock(b.id));
			}
			if (this.diffOpen.has(b.id)) this.renderSources(card, b);
		}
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