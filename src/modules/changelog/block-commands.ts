// 01「块操作」命令批（M3-86）：两条命令 + 手柄扩展 + 首次引导，一起上。
//
// 来源：旧主类 `main.ts:1042-1054` 的两条 addCommand，与 `main.ts:592-645` 的三段装配
// （`blockHandleExtension(...)` 9 个回调 / `active-leaf-change` 里 `maybeShowBlockGuide`）。
//
// 为什么这三件事必须同批（同 M3-85 的教训）：命令体只有两行"取块 → 开条/开编辑弹窗"，
// 真正的呈现全靠 `ports/01/ui/block-handle.ts` 的 CM6 扩展画手柄。扩展不注册的话：
//   · 命令仍能开条，但**正文里一个手柄都不出现**，用户会认定"块操作坏了"；
//   · `openBlockMenuAtCursor` 里 dispatch 的 `setSelectedLines` 没有 StateField 接收，
//     多选标记画不出来 → "已选 3 块"只在菜单里闪一下，正文没有呼应。
// 所以扩展、命令、引导三件事同批注册。
//
// 另外两处不是本批能做、写在这里免忘：
//   · `blockOpsFocusTint/Bar/Style` 三键属「当前块聚焦高亮」，旧实现是主类
//     `applyBlockOpsFocus()` 往编辑器根挂类，不在 block-handle / block-actions 里 —— 另批。
//   · `SelectionMenuHost`（移动端"选段即弹"）依赖 `selection-menu.ts`，与块操作正交，另批。

import { MarkdownView } from "obsidian";
import type { App, Editor } from "obsidian";
import type { ModuleContext } from "../../core/modules/contract.ts";
import type { ChangelogEditorPort } from "./public.ts";
import type { LegacyChangelogHost } from "./host/types.ts";
import type VaultChangelog from "./ports/01/main.ts";
// 静态导入（不像编辑器侧那批用动态 import）：这三个都在本批一起注册，
// 早一步晚一步都要加载，动态 import 只会把"扩展注册"变成异步时序问题。
import {
  deselectBlockAt,
  handleActivated,
  handleDocChanged,
  handleRangeActivated,
  isTouchLike,
  openBlockEditAtCursor,
  openBlockMenuAtCursor,
  placeCursorInBlock,
} from "./ports/01/ui/block-actions.ts";
import { blockHandleExtension } from "./ports/01/ui/block-handle.ts";
import { maybeShowBlockGuide } from "./ports/01/ui/block-guide.ts";

const appOf = (host: LegacyChangelogHost): App => host.app as unknown as App;
const asPlugin = (host: LegacyChangelogHost): VaultChangelog => host as unknown as VaultChangelog;

/** 旧主类那 9 个回调里公用的"当前活动编辑器"取法（`main.ts:609/613/618/625` 同款写法） */
const activeEditor = (host: LegacyChangelogHost): Editor | undefined =>
  appOf(host).workspace.getActiveViewOfType(MarkdownView)?.editor;

export interface ChangelogBlockCommandSpec {
  id: string;
  name: string;
  run(host: LegacyChangelogHost, editor: unknown): void | Promise<void>;
}

/** 旧文案逐字照抄（`main.ts:1045` / `1053`） */
export const CHANGELOG_BLOCK_COMMANDS: ChangelogBlockCommandSpec[] = [
  // `main.ts:1043` 块操作 · 当前块（键盘 / 无障碍兜底：鼠标不是唯一入口）
  {
    id: "block-ops-current",
    name: "更好的仓库：块操作 · 当前块…",
    run: (host, editor) => {
      if (!editor) return;
      openBlockMenuAtCursor(asPlugin(host), editor as Editor);
    },
  },
  // `main.ts:1051` 块编辑 · 当前块（手机上一指把光标放进段落中间，不必点行首）
  {
    id: "block-edit-current",
    name: "更好的仓库：块编辑 · 当前块…",
    run: (host, editor) => {
      if (!editor) return;
      openBlockEditAtCursor(asPlugin(host), editor as Editor);
    },
  },
];

/**
 * 造手柄扩展（`main.ts:595-628` 的 9 个回调逐条对上）。
 *
 * `blockOpsUseBand` 旧写法：`!isTouchLike() && settings.blockOpsDesktopStyle === "gutter"`
 * —— 桌面且选了 gutter 才走左侧独立带；移动端恒为行首内联手柄。
 */
export function buildBlockHandleExtension(host: LegacyChangelogHost) {
  const vc = asPlugin(host);
  const s = host.settings;
  return blockHandleExtension({
    isEnabled: () => s.blockOpsEnabled === true,
    useBand: () => !isTouchLike() && s.blockOpsDesktopStyle === "gutter",
    isTouch: () => isTouchLike(),
    mobileHandles: () => s.blockOpsMobileHandles ?? "all",
    handleTrigger: () => s.blockOpsHandleTrigger ?? "release",
    handleTapMode: () => s.blockOpsHandleTap ?? "open",
    onCursor: (t) => {
      const ed = activeEditor(host);
      if (ed) placeCursorInBlock(ed, t);
    },
    onActivate: (t) => {
      const ed = activeEditor(host);
      if (ed) handleActivated(vc, ed, t);
    },
    onRange: (t) => {
      const ed = activeEditor(host);
      if (ed) handleRangeActivated(vc, ed, t);
    },
    onDocChanged: () => handleDocChanged(vc),
    onUncheck: (line) => {
      const ed = activeEditor(host);
      if (ed) deselectBlockAt(vc, ed, line);
    },
  });
}

/**
 * 注册两条命令 + 手柄扩展 + 首次引导。
 *
 * 编辑器通道缺失 → 一条都不注册（这两条都是 `editorCallback`，没有编辑器就没有语义）。
 * 总开关关着**仍然注册**：命令自身会给「块操作当前是关闭的（设置 → 工作台 → 仓库变动（01） → 块操作）」的提示，
 * 这是旧件行为（`block-actions.ts:1113`），不是假入口。
 */
export function registerChangelogBlockCommands(
  host: LegacyChangelogHost,
  ctx: ModuleContext,
  editor?: ChangelogEditorPort,
): number {
  if (!editor) {
    ctx.log(`块操作命令未注册（编辑器通道缺失，${CHANGELOG_BLOCK_COMMANDS.length} 条）`);
    return 0;
  }

  let count = 0;
  for (const spec of CHANGELOG_BLOCK_COMMANDS) {
    editor.registerCommand({
      id: spec.id,
      name: spec.name,
      editorCallback: (editorInstance: unknown) => {
        try {
          void spec.run(host, editorInstance);
        } catch (e) {
          console.error(`[changelog] ${spec.id} 失败:`, e);
        }
      },
    });
    count += 1;
  }

  // 手柄扩展：与命令同批（理由见文件头）
  editor.registerExtension(buildBlockHandleExtension(host));

  // 首次引导：旧主类挂在 `active-leaf-change` 上（`main.ts:640-645`），进编辑器弹一次
  editor.onActiveLeafChange(() => {
    if (!appOf(host).workspace.getActiveViewOfType(MarkdownView)) return;
    maybeShowBlockGuide(asPlugin(host));
  });

  return count;
}
