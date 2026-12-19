/**
 * 批量七项（2026-12-19 拍板落地）—— 执行器层（vault IO）。
 *
 * 七项：批量设阅读状态 / 批量归档 / 批量补日期 / 编号重排 /
 *       批量加·拆双链 / 批量优先级 / 批量导出清单。
 *
 * 分层：纯计算在 `batch-actions.ts`（有单测）；本文件负责读写 vault / frontmatter，
 * 每个执行器只吃 (app, files, 参数) 并返回汇总结果，提示与确认框留在视图层。
 * 破坏性/改名类操作统一走 `renameAllSafe` / `applyOrganize` →「撤销整理」可回退。
 */
import { TFile, type App } from "obsidian";
import {
	applyOrganize,
	renameAllSafe,
	type OrganizePlan,
	type OrganizeRecord,
} from "../commands/auto-organize";
import {
	setReadingStatus,
	READING_PRIORITY_FIELD,
	READING_STATUSES,
	type ReadingStatus,
} from "../reading-status";
import type { NumberingOptions } from "../core/auto-number";
import { uniqueVaultPath } from "../core/card-nav";
import { addBacklink, buildRenumberPlan, removeBacklinks } from "./batch-actions";

/** 批量阅读状态：逐篇走 setReadingStatus（含日期派生 + 编年史），失败计数不中断。 */
export async function runBatchReadingStatus(
	app: App,
	files: TFile[],
	status: ReadingStatus,
): Promise<{ ok: number; failed: number }> {
	let ok = 0;
	let failed = 0;
	for (const f of files) {
		try {
			await setReadingStatus(app, f, status, { notifyOnFail: false });
			ok++;
		} catch {
			failed++;
		}
	}
	return { ok, failed };
}

/** 批量优先级：写「阅读优先级」约定字段（优先/普通）。 */
export async function runBatchPriority(
	app: App,
	files: TFile[],
	value: "优先" | "普通",
): Promise<{ ok: number; failed: number }> {
	let ok = 0;
	let failed = 0;
	for (const f of files) {
		try {
			await app.fileManager.processFrontMatter(f, (fm) => {
				fm[READING_PRIORITY_FIELD] = value;
			});
			ok++;
		} catch {
			failed++;
		}
	}
	return { ok, failed };
}

/** 批量补/改日期属性：给选中笔记统一写一个日期字段（值多为 YYYY-MM-DD）。 */
export async function runBatchDateField(
	app: App,
	files: TFile[],
	field: string,
	value: string,
): Promise<{ ok: number; failed: number }> {
	const key = field.trim();
	let ok = 0;
	let failed = 0;
	if (!key) return { ok: 0, failed: files.length };
	for (const f of files) {
		try {
			await app.fileManager.processFrontMatter(f, (fm) => {
				fm[key] = value;
			});
			ok++;
		} catch {
			failed++;
		}
	}
	return { ok, failed };
}

/**
 * 批量加/拆双链：对每篇选中笔记追加（或移除）指向 targetName 的链接。
 * 加 = 幂等（已有链接不重复追加）；拆 = 整行删行、行内拆标留文字。
 */
export async function runBatchBacklink(
	app: App,
	files: TFile[],
	targetName: string,
	mode: "add" | "remove",
): Promise<{ ok: number; skipped: number; removed: number }> {
	let ok = 0;
	let skipped = 0;
	let removed = 0;
	for (const f of files) {
		try {
			const before = await app.vault.read(f);
			if (mode === "add") {
				// addBacklink 幂等：内容没变 = 已有指向目标的链接
				const r = addBacklink(before, targetName);
				if (!r.changed) {
					skipped++;
					continue;
				}
				await app.vault.modify(f, r.content);
				ok++;
			} else {
				const r = removeBacklinks(before, targetName);
				if (r.removed > 0) {
					await app.vault.modify(f, r.content);
					removed += r.removed;
					ok++;
				} else {
					skipped++;
				}
			}
		} catch {
			skipped++;
		}
	}
	return { ok, skipped, removed };
}

export interface RenumberMove {
	from: string;
	to: string;
}

/**
 * 编号重排计划：按**显示顺序**对每个目录内的已编号文件拉直末段序号。
 * 未编号文件隐形（不塞号、不改名）；目录之间、前缀组之间互不干扰。
 */
export function planBatchRenumber(
	orderedPaths: string[],
	opts: Partial<NumberingOptions> = {},
): RenumberMove[] {
	const byDir = new Map<string, string[]>();
	for (const p of orderedPaths) {
		const i = p.lastIndexOf("/");
		const dir = i < 0 ? "" : p.slice(0, i);
		const name = i < 0 ? p : p.slice(i + 1);
		const list = byDir.get(dir) ?? [];
		list.push(name);
		byDir.set(dir, list);
	}
	const moves: RenumberMove[] = [];
	for (const [dir, names] of byDir) {
		for (const m of buildRenumberPlan(names, true, opts)) {
			moves.push({
				from: dir ? `${dir}/${m.from}` : m.from,
				to: dir ? `${dir}/${m.to}` : m.to,
			});
		}
	}
	return moves;
}

/**
 * 执行编号重排：换名走 renameAllSafe（交换/环形冲突自动临时名过渡），
 * 产出 OrganizeRecord 挂到「撤销整理」，与批量移动同一条回退通道。
 */
export async function runBatchRenumber(
	app: App,
	moves: RenumberMove[],
	label: string,
): Promise<OrganizeRecord> {
	const res = await renameAllSafe(app, moves);
	return {
		id: Date.now(),
		label,
		at: Date.now(),
		applied: res.applied,
		createdFolders: [],
		failed: res.failed,
	};
}

/**
 * 批量归档/移动到指定目录（同名自动加序号避让），走 applyOrganize → 可撤销。
 * 返回记录与自动改名数，供视图层提示。
 */
export async function runBatchMoveTo(
	app: App,
	files: TFile[],
	target: string,
	label: string,
): Promise<{ record: OrganizeRecord; renamed: number }> {
	const dir = (target ?? "").trim().replace(/^\/+|\/+$/g, "");
	const taken = new Set<string>();
	const steps = files.map((f) => {
		const to = uniqueVaultPath(
			(p) => taken.has(p) || !!app.vault.getAbstractFileByPath(p),
			dir,
			f.basename,
			".md",
		);
		taken.add(to);
		return { kind: "move" as const, from: f.path, to, isFile: true };
	});
	const renamed = steps.filter(
		(s) => s.to !== `${dir ? dir + "/" : ""}${s.from.split("/").pop()}`,
	).length;
	const plan: OrganizePlan = {
		steps,
		createFolders: dir ? [dir] : [],
		classifySkipped: [],
		numberingSkipped: [],
		badRules: [],
		stats: { moved: steps.length, renamed: 0, toCreate: dir ? 1 : 0 },
	};
	const record = await applyOrganize(app, plan, label);
	return { record, renamed };
}

export interface ExportListRow {
	title: string;
	path: string;
	words: number;
	status: string;
	priority: string;
}

/** 批量导出清单：把 markdown 清单落成库内一篇笔记，返回新文件。 */
export async function runBatchExportList(
	app: App,
	content: string,
	baseName: string,
): Promise<TFile> {
	const base = baseName.trim().replace(/\.md$/i, "") || "批量清单";
	const path = uniqueVaultPath((p) => !!app.vault.getAbstractFileByPath(p), "", base, ".md");
	return app.vault.create(path, content);
}

export { READING_STATUSES };
