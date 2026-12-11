// 仓库变动模块 · 对外面（别的模块只许 import 这个文件）
// M1-1 阶段只有契约，没有能力；M1-2 起才在这里加"别的模块可以调用什么"。

export const CHANGELOG_MODULE_ID = "changelog" as const;

/** 别的模块可以问的事（现在为空，避免先造 API 再找用途） */
export interface ChangelogPublicApi {
  /** 只读的最近事件数，侧栏徽标与大纲联动会用；M1-2 实现 */
  readonly recentEventCount?: () => number;
}
