/**
 * 仿真用 Obsidian 运行时桩。
 * 仅导出被各模块当作【值】引用的符号（TFile 用于 instanceof，Notice 用于实例化，
 * PluginManifest 用于构造参数）。其余（App / HeadingCache / Plugin）仅作类型，
 * esbuild 打包时会自动剔除，这里一并导出仅为保险。
 */
export class TFile {
    path = "";
    name = "";
    extension = "md";
    stat = { ctime: 0, mtime: 0, size: 0 };
}
export class Notice {
    constructor(_msg?: string, _timeout?: number) {}
}
export class PluginManifest {
    id = "sim";
    name = "sim";
    version = "0.0.0";
    dir?: string;
}
export class App {}
export class Plugin {}
export interface HeadingCache {}
