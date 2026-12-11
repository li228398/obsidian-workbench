/** perf 打桩用的最小 obsidian 形状（只补被测调用链用到的符号）。 */
export class TFile {
	path = ''
	stat = { mtime: 0, ctime: 0, size: 0 }
}
export class TAbstractFile {}
export class App {}
export class Plugin {}
export class Modal {}
export class Menu {}
export class Notice {
	constructor(_m?: string, _t?: number) {}
}
export class Platform {
	static isMobile = false
}
export function setIcon(_el: unknown, _i: string): void {}
export function normalizePath(p: string): string {
	return p
}
export function requestUrl(_o: unknown): Promise<unknown> {
	return Promise.resolve({})
}
export class ItemView {}
export class WorkspaceLeaf {}
export class SuggestModal {}
export class Setting {}
export function debounce<T extends (...a: any[]) => any>(fn: T): T {
	return fn
}