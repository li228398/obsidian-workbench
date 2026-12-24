// 01「今天 / 快捷任务 / 编年史统计 / 文件浏览器诊断 / 撤销大纲收录」命令批（M3-87 + M3-89 + M3-90）。
//
// 来源：
//   · `open-today-panel` —— 旧主类 `main.ts:537-541`（内联 24 条之一）
//   · `quick-task-new`   —— 旧 `commands/register.ts:219-223`
//   · `chronicle-stats`  —— 旧 `commands/register.ts:874-906`
//   · `debug-explorer-decor` —— 旧 `commands/register.ts:98-112`（M3-89 补，依赖已随 explorer 子系统搬入）
//   · `undo-last-outline-capture` —— 旧 `commands/register.ts` 名册（M3-90 补，依赖 `OutlineCaptureRuntime`）
//
// 前三条同批的理由：它们的"真实工作"全在**已搬好的**件里 ——
//   · 今天面板本体 = `ports/01/ui/today-panel.ts`（`buildTodayPanel`，仪表盘首屏同一份）
//   · 新建任务     = `ports/01/ui/task-quick-add.ts`（`quickAddTask`，任务中心也在用）
//   · 编年史统计   = `ports/01/core/chronicle.ts`（`chronicle.getStats()`）
// 本批只补一件没搬的小壳子 `ui/today-modal.ts`（1,578B，ModalShell 套壳 + 两出口），
// 以及**编年史写入侧接线**（`host/backend.ts`）：账本只读不写时这条命令永远是
// "编年史暂无记录"，那就是典型假命令，M3-78 当时就是按这个理由把它排除的。
//
// M3-89 补 `debug-explorer-decor`（explorer 子系统）；M3-90 补 `undo-last-outline-capture`
// —— 后者旧回调只有一行 `void plugin.outlineCapture?.undoLast()`，`OutlineCaptureRuntime` 接上后
// 命令才不是空壳；没有"上次收录"时运行时自己给「没有可撤销的收录」Notice，命令层不重复包装。
// 01 仍未注册的只剩 `open-function-menu` / `diagnose-view-switcher`，两条都等 P3 统一头部外壳。

import { Notice } from "obsidian";
import type { App } from "obsidian";
import type { RegisterCommandFn } from "./commands.ts";
import type { LegacyChangelogHost } from "./host/types.ts";
import type VaultChangelog from "./ports/01/main.ts";
import type { TodayPlugin } from "./ports/01/ui/today-data.ts";
import { chronicle } from "./ports/01/core/chronicle.ts";

const appOf = (host: LegacyChangelogHost): App => host.app as unknown as App;
const asPlugin = (host: LegacyChangelogHost): VaultChangelog => host as unknown as VaultChangelog;
/**
 * `TodayPlugin` 要 app / settings / changeSource / dayKey / activateView 五项；
 * 后两项在宿主上是可选字段（`dayKey` 由 `host/index.ts:213` 在快照 API 建好后赋值，
 * `activateView` 由 `host/nav.ts` 提供），装好之后才齐，故走 unknown 收窄。
 */
const asTodayPlugin = (host: LegacyChangelogHost): TodayPlugin => host as unknown as TodayPlugin;

export interface ChangelogMiscCommandSpec {
  id: string;
  name: string;
  run(host: LegacyChangelogHost): void | Promise<void>;
}

/** 旧文案逐字照抄（`main.ts:539` / `register.ts:221` / `register.ts:876`） */
export const CHANGELOG_MISC_COMMANDS: ChangelogMiscCommandSpec[] = [
  // `main.ts:537` 「今天」总入口：旧代码 `new TodayModal(this.app, this).open()`
  // 走动态 import：today 链路（today-panel → block-ref-inline → 任务中心）在模块加载期会拉进
  // 一大票具名导入（`MarkdownRenderer` / `debounce` / `ChangelogEventType`），命令面板只是"登记"，
  // 点开才该付这个加载成本 —— 与 `backend-commands.ts:114` 的 `ChangelogLogModal` 同一口径。
  // 2026-12-24 复盘模态：首页顶栏与命令面板共用同一入口（不新增视图）
  {
    id: "open-retro-modal",
    name: "工作台：复盘（本周改动脉络）",
    run: async (host) => {
      const { RetroModal } = await import("./ports/01/ui/retro-modal.ts");
      new RetroModal(appOf(host)).open();
    },
  },
  {
    id: "open-today-panel",
    name: "工作台：今天（此刻该干什么）",
    run: async (host) => {
      const { TodayModal } = await import("./ports/01/ui/today-modal.ts");
      new TodayModal(appOf(host), asTodayPlugin(host)).open();
    },
  },
  // `register.ts:222` `callback: () => void quickAddTask(plugin)`
  {
    id: "quick-task-new",
    name: "工作台：新建任务（可选到期日）",
    run: async (host) => {
      const { quickAddTask } = await import("./ports/01/ui/task-quick-add.ts");
      await quickAddTask(asPlugin(host));
    },
  },
  // `register.ts:877-905` 命令体逐字照搬：label 映射 → byKind 取前 5 → 首条日期
  {
    id: "chronicle-stats",
    name: "工作台：查看编年史统计",
    run: async () => {
      const s = await chronicle.getStats();
      if (!s.total) {
        new Notice(
          "编年史暂无记录。开启后，新建/编辑/删除笔记、改变阅读状态、执行批量与重组操作都会写入账本。",
        );
        return;
      }
      const label: Record<string, string> = {
        "file.new": "新建",
        "file.del": "删除",
        "file.ren": "重命名",
        "act.edit": "编辑活跃",
        "read.set": "阅读变迁",
        "op.bulk": "批量属性",
        "op.replace": "批量替换",
        "op.reorg": "重组",
        "op.recover": "历史恢复",
      };
      const top = Object.entries(s.byKind)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k, v]) => `${label[k] ?? k} ${v}`)
        .join(" · ");
      const from = s.firstAt ? new Date(s.firstAt).toLocaleDateString() : "-";
      new Notice(
        `编年史：${s.total} 条 · 覆盖 ${s.monthKeys.length} 个月 · 始于 ${from}｜${top}`,
      );
    },
  },
  // `register.ts:98-112` 命令体逐字照搬：未启用 → 一句带路径的提示；启用 → dumpDiagnostics 两行
  // 立刻吐总条数与异常条数。这是唯一一条"靠自证诊断定位装饰 bug"的入口（2026-10-12 连猜三轮才加）。
  {
    id: "debug-explorer-decor",
    name: "工作台：诊断：文件浏览器装饰（写 explorer-debug.json）",
    run: async (host) => {
      const enh = host.explorerEnhance;
      if (!enh) {
        new Notice("文件浏览器增强未启用（设置 → 文件浏览器增强）", 5000);
        return;
      }
      try {
        const r = await enh.dumpDiagnostics();
        new Notice(`诊断已写入 ${r.file}\n共 ${r.total} 个条目，异常 ${r.bad} 个`, 8000);
      } catch (e) {
        new Notice(`诊断失败：${e instanceof Error ? e.message : String(e)}`, 5000);
      }
    },
  },
  // 旧 `commands/register.ts`：`callback: () => void plugin.outlineCapture?.undoLast()`
  // 逐字照搬回调（不包 Notice）：撤销成功/无记录两种提示都由运行时自己给。
  {
    id: "undo-last-outline-capture",
    name: "工作台：撤销上次大纲收录（自动收录的条目）",
    run: async (host) => {
      await host.outlineCapture?.undoLast();
    },
  },
];

/** 五条都是 app 级回调（不需要编辑器），与后端依赖类同一注册口径。 */
export function registerChangelogMiscCommands(
  register: RegisterCommandFn,
  host: LegacyChangelogHost,
): number {
  let count = 0;
  for (const spec of CHANGELOG_MISC_COMMANDS) {
    register({
      id: spec.id,
      name: spec.name,
      callback: () => {
        try {
          void spec.run(host);
        } catch (e) {
          console.error(`[changelog] ${spec.id} 失败:`, e);
        }
      },
    });
    count += 1;
  }
  return count;
}
