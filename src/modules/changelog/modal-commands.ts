// 01（更好的仓库）的**模态类**命令（M3-79 起）。
//
// 这批的共同点：命令体就是 `new 某模态(…).open()` —— 真正的活全在模态里。
// 此前接不了，不是命令表的问题，而是模态各自的依赖没到位：
//   · `PeriodReportModal` —— 搬入件今天才进 `ports/01/ui/`
//   · `TimeTravelModal` / `DocTimeTravelModal` —— 要 `TimeTravelManager`（43KB，今天搬入）
//   · `bulk-props-*` 三条 —— 模态早就在，缺的是宿主上的**批量撤销栈**
// M3-79 把这三样补齐，所以这 7 条现在能真跑。
//
// 纪律与 backend-commands.ts 一致，最要紧的两条：
//   1. 后端/管理器不在位时**显式 notice**，照抄 legacy 降级文案，绝不静默 return。
//   2. **UI 件一律在命令体里动态 import** —— 搬迁件把纯类型写成了普通 import，
//      静态引入会让加载本模块的单测在求值期就炸（M3-78 踩过）。

import type { App, TFile } from "obsidian";
import type VaultChangelog from "./ports/01/main.ts";
import type { ChangeSource } from "./ports/01/models.ts";
import type { ChangelogActionDeps } from "./actions.ts";
import type { RegisterCommandFn } from "./commands.ts";
import { dateKey } from "./ports/01/utils/date.ts";

/** 命令体要用的宿主面（只写这几条命令真读的字段） */
interface ModalHost {
  app: unknown;
  changeSource?: ChangeSource | null;
  snapshot?: unknown;
  settings: { storageDir?: string };
  timeTravel?: {
    isEnabled(): boolean;
    clearMarkers(path: string): Promise<boolean>;
  } | null;
  dayKey?(d: Date): string;
  popBulkUndo?(): BulkUndoTop | null;
  bulkUndoStack?: unknown[];
}

interface BulkUndoTop {
  record: {
    label: string;
    snapshots: Array<{ path: string }>;
  };
  req: unknown;
}

const asHost = (deps: ChangelogActionDeps): ModalHost => deps.host as ModalHost;
const asApp = (deps: ChangelogActionDeps): App => asHost(deps).app as App;
const asPlugin = (deps: ChangelogActionDeps): VaultChangelog => deps.host as unknown as VaultChangelog;

/**
 * 当前活动的 Markdown 文件。
 *
 * 旧命令有两套写法（`getActiveViewOfType(MarkdownView)?.file` 与 `getActiveFile()`），
 * 语义都是"用户正在看的那篇笔记"。这里用 `getActiveFile()` 再判 `.md` 后缀：
 * 拿到 Canvas/PDF 时按"没有打开笔记"处理，与旧命令在非 Markdown 视图下的表现一致。
 *
 * 2026-12-15 血案修复：这里原来返回 `{ path, parent }` 的**纯对象包装**，
 * 而 `openBulkPropsFor` 用 `instanceof TFile` 过滤目标 —— 包装对象全被丢弃，
 * 「批量添加属性/标签」两条命令在真机上 100% 弹"所选范围没有 Markdown 笔记"。
 * 现在原样返回 `getActiveFile()` 的真实 TFile，下游 instanceof 才认。
 */
function activeFile(deps: ChangelogActionDeps): TFile | null {
  const file = (asApp(deps).workspace.getActiveFile?.() ?? null) as TFile | null;
  if (!file) return null;
  const path = String(file.path ?? "");
  if (!path.toLowerCase().endsWith(".md")) return null;
  return file;
}

export interface ChangelogModalCommandSpec {
  id: string;
  name: string;
  run(deps: ChangelogActionDeps): void | Promise<void>;
}

export const CHANGELOG_MODAL_COMMANDS: ChangelogModalCommandSpec[] = [
  // `register.ts:457` 变动旬报
  {
    id: "open-period-report",
    name: "更好的仓库：生成变动旬报（上/中/下旬小结）",
    run: async (deps) => {
      if (!asHost(deps).changeSource) return deps.notice("后端未就绪");
      const { PeriodReportModal } = await import("./ports/01/ui/period-report-modal.ts");
      const host = asHost(deps);
      const key = host.dayKey ? host.dayKey(new Date()) : dateKey(new Date());
      new PeriodReportModal(asApp(deps), asPlugin(deps), key).open();
    },
  },
  // `register.ts:556` 时间旅行（整库）
  {
    id: "open-time-travel",
    name: "更好的仓库：时间旅行（预览/导出/还原整库到某日）",
    run: async (deps) => {
      const host = asHost(deps);
      if (!host.changeSource) return deps.notice("后端未就绪");
      const { TimeTravelModal } = await import("./ports/01/ui/time-travel-modal.ts");
      new TimeTravelModal(
        asApp(deps),
        host.changeSource,
        host.settings.storageDir ?? "",
        // 旧代码 `plugin.snapshot ?? undefined`：传 undefined 时模态只读变动索引，
        // 拿不到"当日文件内容预览"。新仓 M3-77 起 snapshot 是真值，所以预览可用。
        (host.snapshot ?? undefined) as never,
      ).open();
    },
  },
  // `register.ts:569` 时间旅行（本文档）
  {
    id: "time-travel-doc",
    name: "更好的仓库：时间旅行：本文档（按行回溯新增内容）",
    run: async (deps) => {
      const file = activeFile(deps);
      if (!file) return deps.notice("请先打开一个 Markdown 文件");
      const tt = asHost(deps).timeTravel;
      if (!tt) return deps.notice("时间旅行未就绪");
      if (!tt.isEnabled()) return deps.notice("请在设置中开启「文档内时间旅行查看」");
      const { DocTimeTravelModal } = await import("./ports/01/ui/time-travel.ts");
      new DocTimeTravelModal(asPlugin(deps), file.path, tt as never).open();
    },
  },
  // `register.ts:579` 清除时间戳注释
  {
    id: "clear-time-travel-markers",
    name: "更好的仓库：清除时间旅行时间戳",
    run: async (deps) => {
      const file = activeFile(deps);
      if (!file) return deps.notice("请先打开一个 Markdown 文件");
      const tt = asHost(deps).timeTravel;
      if (!tt) return deps.notice("时间旅行未就绪");
      const ok = await tt.clearMarkers(file.path);
      deps.notice(ok ? "已清除本文档的时间戳注释。" : "本文档没有可清除的时间戳注释。");
    },
  },
  // `register.ts:664` 批量属性：当前文件夹
  {
    id: "bulk-props-current-folder",
    name: "更好的仓库：批量添加属性/标签（当前文件所在文件夹）",
    run: async (deps) => {
      const file = activeFile(deps);
      if (!file) return deps.notice("没有打开的笔记，无法定位文件夹。");
      const { openBulkPropsFor } = await import("./ports/01/ui/bulk-props-modal.ts");
      const folder = file.parent as never;
      // 旧写法：能拿到父文件夹就整夹，拿不到（根目录文件）就只作用于这一个文件
      openBulkPropsFor(asPlugin(deps), (folder ? [folder] : [file]) as never);
    },
  },
  // `register.ts:674` 批量属性：仅当前文件
  {
    id: "bulk-props-current-file",
    name: "更好的仓库：批量添加属性/标签（仅当前打开的笔记）",
    run: async (deps) => {
      const file = activeFile(deps);
      if (!file) return deps.notice("没有打开的笔记。");
      const { openBulkPropsFor } = await import("./ports/01/ui/bulk-props-modal.ts");
      openBulkPropsFor(asPlugin(deps), [file] as never);
    },
  },
  // `register.ts:683` 撤销上次批量操作（可连按）
  {
    id: "bulk-props-undo",
    name: "更好的仓库：撤销上次批量操作（可连按，逐批回退）",
    run: async (deps) => {
      const host = asHost(deps);
      const top = host.popBulkUndo?.() ?? null;
      if (!top) return deps.notice("没有可撤销的批量操作记录。");
      const { undoBulk } = await import("./ports/01/commands/bulk-props.ts");
      const { auditLog } = await import("./ports/01/core/audit-log.ts");
      const rec = top.record;
      const restored = await undoBulk(asApp(deps), rec as never, top.req as never);
      const label = rec.label;
      // 审计闭环：撤销本身也是一次写操作（把 frontmatter 回滚），必须留痕。
      // 只记路径，不记字段名/值，避免私有字段内容进账本。
      auditLog.record({
        op: "properties-undo",
        files: rec.snapshots.map((s) => s.path),
        ok: restored > 0,
        detail: `撤销「${label}」：还原 ${restored} 篇`,
      });
      const left = host.bulkUndoStack?.length ?? 0;
      deps.notice(
        `↩ 已撤销「${label}」，还原 ${restored} 篇笔记。` +
          (left > 0 ? `还可撤销 ${left} 批（再按一次继续回退）。` : "撤销栈已空。"),
        8000,
      );
    },
  },
];

/** 注册全部模态类命令。返回实际注册条数（单测/冒烟据此对账） */
export function registerChangelogModalCommands(
  register: RegisterCommandFn,
  deps: ChangelogActionDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_MODAL_COMMANDS) {
    register({ id: spec.id, name: spec.name, callback: () => spec.run(deps) });
    count += 1;
  }
  return count;
}
