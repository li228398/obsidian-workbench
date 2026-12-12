// 手写**类型** shim（M3-4）：01 的 reading-plan / task-center 用 `import type { ReadingPlan } from "./settings"`。
// 真 settings.ts 是 255KB 的设置系统，绝不搬进来（口径同 main.ts：只声明类型，编译后消失）。
//
// 现在只声明"被搬迁件真的引用到的类型"。将来某视图再引一个新的，就往这里加一条 ——
// 不许图省事写 `[key: string]: any` 顶上，那等于这几个字段没有类型。

/** 阅读计划（01 书架/任务中心都读它，字段顺序与旧 settings.ts 一致） */
export interface ReadingPlan {
  id: string;
  name: string;
  deadline: string;
  targetCount: number;
  createdAt: string;
  baselineRead: number;
  recordedRead: number;
  checkins: string[];
}
