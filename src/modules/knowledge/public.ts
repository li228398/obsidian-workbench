// 知识花园模块 · 对外面（别的模块只许 import 这个文件）
// 本模块将来跑 React，公共面必须只出纯函数/纯数据，别把 React 组件漏出去。

export const KNOWLEDGE_MODULE_ID = "knowledge" as const;

/** 别的模块可以问的事（M1-2 起实现） */
export interface KnowledgePublicApi {
  /** 某文件的健康分/高亮数摘要，供仓库变动的行内徽标用 */
  readonly fileDigest?: (path: string) => { highlights: number; health?: number } | undefined;
}
