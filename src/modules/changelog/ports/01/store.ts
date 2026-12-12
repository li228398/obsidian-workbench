// 手写**类型** shim（M3-5）：01 的 `ui/components.ts` 写 `import type { ChangelogState } from "../store"`。
//
// 为什么现在只留类型：真 `store.ts`（3.7KB）里有一个**运行期类** `ChangelogStore`，
// 它是"三视图共享单一真相"的载体，`plugin.store` 由主类持有 —— 只有浏览器/右栏/仪表盘那三个视图要。
// 本轮搬的阅读日历只用到其中的状态**形状**，把整个 store 拉进来等于提前把三视图的中央状态绑上。
// 等搬 `changelog-explorer-view` / `changelog-panel-view` 时，这个文件要**换成真的 store.ts**
// （届时把 `ChangelogStore` 类一起搬，并由 host 提供 `plugin.store`），别再拿类型 shim 假装有 store。

import type { BackendType, ChangeStatus } from "./models";

/** 中央状态（与旧 store.ts 的 ChangelogState 逐字段一致） */
export interface ChangelogState {
  selectedMonth: string; // YYYY-MM，三视图共享单一真相
  backend: BackendType | null; // 当前生效后端（探测结果）
  refreshSignal: number; // 自增即触发三视图重算
  dayFilter?: string; // 热力图选中日期 YYYY-MM-DD
  weekFilter?: string; // 本周下钻起点 YYYY-MM-DD（字数卡片「本周」）
  statusFilter?: ChangeStatus[]; // 统计卡选中状态
  sinceOpen?: string; // 自上次打开以来（ISO 时间戳），按日变更日志的「一键 landing」筛选
}
