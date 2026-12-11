// 大纲与质量模块 · 对外面（别的模块只许 import 这个文件）

export const OUTLINE_MODULE_ID = "outline" as const;

/** 别的模块可以问的事（M1-2 起实现） */
export interface OutlinePublicApi {
  /** 某文件的大纲是否已就绪；仓库变动列表点标题跳转前要问一句 */
  readonly hasOutline?: (path: string) => boolean;
}
