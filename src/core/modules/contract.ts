// 模块契约（M1-1）
// 铁律：模块之间只许 import 兄弟的 `public.ts`；跨模块事件只有三类；模块不许自己读 data.json。
// 这里只放"约定"，不放实现，方便单测与将来独立打包。

import type { SettingsSection } from "../settings/types.ts";

/** 一级模块固定三个，id 与数据键、视图表、设置区共用同一套 */
export const MODULE_IDS = ["changelog", "outline", "knowledge"] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

export const MODULE_LABEL: Readonly<Record<ModuleId, string>> = {
  changelog: "仓库变动",
  outline: "大纲与质量",
  knowledge: "知识花园",
};

/** 加载顺序：先仓库（提供文件/事件底料），再大纲（依赖仓库变动），最后知识花园（React 最重） */
export const MODULE_ORDER: Readonly<Record<ModuleId, number>> = {
  changelog: 10,
  outline: 20,
  knowledge: 30,
};

export function isModuleId(value: string): value is ModuleId {
  return (MODULE_IDS as readonly string[]).includes(value);
}

/** 模块能拿到的东西：设置读写、事件、日志、视图注册。拿不到 app / vault（需要文件时必须走 core/data） */
export interface ModuleContext {
  readonly settings: {
    get<T>(key: string): T;
    /** 是否在设置区显式保存过（用于旧 state 桶迁移兜底；缺省时退回 get）。 */
    has?(key: string): boolean;
    module(): Record<string, unknown>;
    /** 写设置：只能写自己在 settingsSection 里声明过的键，未声明的当场抛错 */
    set(key: string, value: unknown): Promise<void>;
    /**
     * 界面状态（折叠、最近打开、上次筛选…）：与设置分两桶存，不进注册表、不给默认值。
     * 折叠态这类"重开回来应该还在，但不算用户偏好"的东西放这里。
     */
    state: {
      get<T>(key: string, fallback: T): T;
      set(key: string, value: unknown): Promise<void>;
    };
  };
  readonly events: import("../events/bus.ts").EventBus;
  readonly log: (message: string) => void;
  /** 视图注册：id 必须是 51 个旧 id 之一，或 workbench-<模块>-<功能> */
  readonly views: import("../views/registrar.ts").ViewRegistrar;
  /** 数据源：由插件层建好注入，模块自己不 new（这样能换实现、能在测试里替身） */
  readonly data: {
    readonly wordIndex: import("../data/word-index.ts").WordIndex;
  };
  /**
   * 跳转：模块拿不到 app/workspace，要在界面上"点一条 → 打开那篇笔记的第 N 行"就走这里。
   * 不给 editor 句柄，只给这一个动作，避免模块反过来操纵工作区。
   */
  readonly navigate: {
    openAt(path: string, line?: number): Promise<void>;
    /**
     * 打开本插件的另一个视图（按旧视图 id）。
     * 三个搬迁视图都有"下一步去某个视图"的按钮，旧实现是 plugin.activateViewByType；
     * 模块拿不到 workspace，所以这里只给"按 id 开一个我已注册的视图"这一个动作。
     * 未注册的 id 不报错、只记日志 —— 导航表里本来就标着"待接入"。
     * tab：落地到视图的某个页签（链接体检那种"一个视图两个页签"的外壳用得上）。
     * side：覆盖这个视图的默认落点（左/右侧栏、主区）。默认值仍由导航索引一处定义，
     *       这里只给"同一个视图有两种落点"的少数命令留出口 —— 01 的卡片工作台有
     *       「左侧栏」与「主区大面板」两条旧命令，共用一个 view type。
     */
    openView(
      viewId: string,
      opts?: { tab?: string; side?: "main" | "left" | "right" },
    ): Promise<void>;
  };
}

export interface WorkbenchModule {
  readonly id: ModuleId;
  readonly label: string;
  /** 加载顺序，小者先；同值按 id 字典序 */
  readonly order: number;
  /** 设置区；没有就返回 undefined，M1 阶段三个模块都不造设置项 */
  settingsSection?(): SettingsSection | undefined;
  /**
   * 设置项变化后的回调（M3-88 增）：`core/settings` 只负责落盘，**落地动作归模块自己**。
   *
   * 为什么要这个钩子：02 的镜像开关在旧插件里是「改设置 → 立刻写一次 .hb-mirror + 弹提示」，
   * 只落盘不执行的话，用户打开开关后要等下一次编辑才见目录，等于"开关点了没反应"。
   * 回调只在**本模块自己的键**变化时收到，模块无需判 moduleId。
   */
  onSettingsChanged?(key: string, value: unknown): void | Promise<void>;
  /**
   * 一键清缓存后的回调（P6-1 增）：磁盘上的可重建索引已删，**内存里那份是旧账**，
   * 不作废就会拿旧数据糊已开视图。各模块在这里丢自己的内存缓存（如 fragment-index、块缓存），
   * 并通知自己已开的视图重取。丢缓存失败只记日志，不影响"清完"这件事本身。
   */
  onCacheCleared?(): void | Promise<void>;
  onload(ctx: ModuleContext): void | Promise<void>;
  onunload(): void | Promise<void>;
}
