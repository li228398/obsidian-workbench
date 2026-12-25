// 批量重命名属性 / 标签：给每个选中项填新名，一次生成 pairs 交给 runBulkAction 预览确认。
// 豆包工作 2026-12-25
import { App, setIcon } from "obsidian";
import { ModalShell } from "./modal-shell";
import { isPrivateField, normalizeTag } from "../commands/bulk-props";

export interface KeyRenamePair {
	from: string;
	to: string;
}

export interface KeyBatchRenameOptions {
	kind: "property" | "tag";
	names: string[];
	onSubmit: (pairs: KeyRenamePair[]) => void;
}

const RESERVED_PROP_KEYS = new Set(["position", "tags", "aliases", "cssclasses"]);

/**
 * 打开「批量重命名」编辑弹窗：逐项填写新名 → 校验 → 提交 pairs。
 * 属性与标签共用；同名、重复、私有字段、标签空格等逐一就地报错。
 */
export function openKeyBatchRenameModal(app: App, opts: KeyBatchRenameOptions): void {
	new KeyBatchRenameModal(app, opts).open();
}

class KeyBatchRenameModal extends ModalShell {
	private opts: KeyBatchRenameOptions;
	private rows: Array<{ input: HTMLInputElement; err: HTMLElement }> = [];
	private okBtn: HTMLButtonElement | null = null;

	constructor(app: App, opts: KeyBatchRenameOptions) {
		super(app);
		this.opts = opts;
	}

	onOpen(): void {
		const kindLabel = this.opts.kind === "tag" ? "标签" : "属性";
		const body = this.buildShell(`批量重命名${kindLabel}（${this.opts.names.length} 个）`, "text-cursor-input", { size: "md" });
		const root = body.createDiv({ cls: "bp" });
		root.createDiv({
			cls: "bp-options-hint",
			text: `逐个填写新${kindLabel}名；保持原名或留空的项不会改动。下一步会先预览影响范围，再确认执行。`,
		});

		const list = root.createDiv({ cls: "bkr-list" });
		for (const name of this.opts.names) {
			const row = list.createDiv({ cls: "bkr-row" });
			const from = row.createSpan({ cls: "bkr-from" });
			from.createSpan({ cls: "bkr-from-label", text: this.opts.kind === "tag" ? `#${name}` : name });
			from.title = name;
			const arrow = row.createSpan({ cls: "bkr-arrow" });
			setIcon(arrow, "arrow-right");
			const field = row.createDiv({ cls: "bkr-field" });
			const input = field.createEl("input", {
				cls: "bp-input bkr-input",
				attr: {
					type: "text",
					"aria-label": `把 ${name} 重命名为`,
					autocomplete: "off",
					spellcheck: "false",
				},
			});
			input.value = this.opts.kind === "tag" ? `#${name}` : name;
			const err = field.createDiv({ cls: "bkr-err" });
			this.rows.push({ input, err });
			input.addEventListener("input", () => this.validate());
			input.addEventListener("keydown", (e) => {
				if (e.key === "Enter" && !e.isComposing) {
					e.preventDefault();
					if (this.okBtn && !this.okBtn.disabled) this.submit();
				}
			});
		}

		const foot = this.footEl;
		const cancel = foot.createEl("button", { cls: "bp-btn", text: "取消", attr: { type: "button" } });
		cancel.addEventListener("click", () => this.close());
		this.okBtn = foot.createEl("button", {
			cls: "bp-btn bp-btn-primary",
			text: "下一步：预览确认",
			attr: { type: "button" },
		});
		this.okBtn.addEventListener("click", () => this.submit());
		this.validate();
		window.setTimeout(() => {
			const first = this.rows[0]?.input;
			if (first) {
				first.focus();
				first.select();
			}
		}, 30);
	}

	/** 当前输入对应的目标名（返回原始展示值，供校验/提交共用）。 */
	private targetOf(i: number): { raw: string; to: string } {
		const raw = this.rows[i]?.input.value.trim() ?? "";
		if (this.opts.kind === "tag") return { raw, to: normalizeTag(raw) };
		return { raw, to: raw };
	}

	private validate(): KeyRenamePair[] {
		const pairs: KeyRenamePair[] = [];
		let hasError = false;
		const changedTargets = new Map<string, number>();
		for (let i = 0; i < this.opts.names.length; i++) {
			const from = this.opts.names[i];
			const { raw, to } = this.targetOf(i);
			const errEl = this.rows[i].err;
			let err = "";
			const unchanged = !raw || raw === from || (this.opts.kind === "tag" && to === from);
			if (!unchanged) {
				if (this.opts.kind === "tag") {
					if (/\s/.test(raw)) err = "标签名不能含空格（可用 / 分层）";
					else if (!to) err = "标签名不能为空";
				} else {
					if (isPrivateField(to)) err = "这是私有字段，已禁止批量改写";
					else if (RESERVED_PROP_KEYS.has(to)) err = "与 Obsidian 系统字段冲突，换个名字";
					else if (/[\r\n]/.test(to)) err = "属性名不能换行";
				}
				if (!err) {
					if (changedTargets.has(to)) {
						const other = changedTargets.get(to);
						err = `新名称与「${this.opts.names[other ?? 0]}」的新名称重复`;
					} else {
						const collide = this.opts.names.findIndex((n, j) => j !== i && n === to);
						if (collide >= 0) err = `与所选其它项「${this.opts.names[collide]}」同名，会把两项合并`;
					}
				}
				if (!err) {
					changedTargets.set(to, i);
					pairs.push({ from, to });
				}
			}
			errEl.setText(err);
			errEl.hidden = !err;
			if (err) hasError = true;
		}
		const bad = hasError || pairs.length === 0;
		if (this.okBtn) this.okBtn.disabled = bad;
		return pairs;
	}

	private submit(): void {
		const pairs = this.validate();
		if (!pairs.length) return;
		this.opts.onSubmit(pairs);
		this.close();
	}
}