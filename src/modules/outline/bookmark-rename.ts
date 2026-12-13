// 书签行菜单里的「改笔记」动作（M3-59）
//
// 全项目唯一一处**会改用户正文**的收藏操作：重命名标题，并同步全库指向它的
// `[[文件#旧标题]]` 链接。legacy 是 `main.ts:1963 renameBookmarkHeading`，
// 本文件按同一流程重写，但把三处安全阀显式写死在代码里（不再依赖调用方自觉）：
//
//   ① 行号白名单：只允许改「收藏记录自己在的那一行」，且该行现在必须仍是标题；
//   ② 内容白名单：该行当前标题归一化后必须仍等于收藏时的 coreTitle，
//      行号漂移时**拒绝**而不是改掉另一个标题（legacy 2026-11-20 审计 O1 的血案）；
//   ③ 可撤销：每次成功改名都压一条撤销动作，撤销时同样走白名单校验
//      （当前标题必须仍是"我刚改成的新名"，否则拒绝）。
//
// 链接同步在**改标题之前**做：此时目标文件里旧标题还在，唯一性守卫才判得对。

import type { App, TAbstractFile } from "obsidian";
import { TFile } from "obsidian";
import { HeadingRenameModal } from "./ports/03/heading-rename-modal.ts";
import { rewriteLinksToHeading } from "./ports/03/link-health-scan.ts";
import { cleanTitle, normalize } from "./ports/03/utils.ts";
import type { HeadingBookmark } from "./ports/03/bookmark-store.ts";

export interface RenameBookmarkEnv {
  /** 装配根给的白名单门面（vault/metadataCache 读面 + 写面），内部转成 App 形状 */
  readonly app: App;
  /** 读两个旧清洗设置键；桥里没声明也必须退化，不许抛 */
  readSetting<T>(key: string, fallback: T): T;
  notify(msg: string): void;
  /** 改名后要通知收藏库刷新（面板/角标都靠它） */
  notifyStoreChanged(): void;
  /** 压一条撤销动作；撤销函数返回 true 才算成功 */
  pushUndo(label: string, run: () => Promise<boolean>): void;
  /** 取名弹窗；缺省走字节搬入的 HeadingRenameModal（单测注入假实现） */
  promptTitle?(initial: string): Promise<string | null>;
}

/** 新标题的合法性：不能空、不能多行、不能长得离谱 */
export function validateHeadingTitle(raw: string): { ok: true; title: string } | { ok: false; reason: string } {
  const title = raw.trim();
  if (!title) return { ok: false, reason: "标题不能为空" };
  if (/[\r\n]/.test(title)) return { ok: false, reason: "标题不能包含换行" };
  if (title.length > 200) return { ok: false, reason: "标题过长（超过 200 字）" };
  if (/^#{1,6}\s/.test(title)) return { ok: false, reason: "标题里不要带 # 号，层级由原行决定" };
  return { ok: true, title };
}

/** 行号与内容双白名单：这一行还是不是"这条收藏的那一行" */
function locateLine(
  lines: string[],
  line: number,
  expectTitle: string,
): { ok: true; prefix: string } | { ok: false; reason: string } {
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) {
    return { ok: false, reason: "标题行位置已变化，请重新打开文档后再试" };
  }
  const m = /^(#{1,6})\s+/.exec(lines[line] ?? "");
  if (!m) return { ok: false, reason: "该行已不是标题，已取消重命名" };
  const current = (lines[line] ?? "").slice(m[0].length).trim();
  if (normalize(current) !== normalize(expectTitle)) {
    return { ok: false, reason: "该位置已不是你收藏的标题，请重新打开文档后再试" };
  }
  return { ok: true, prefix: m[1] as string };
}

async function readFile(env: RenameBookmarkEnv, path: string): Promise<{ file: TFile; lines: string[] } | null> {
  const abstract = env.app.vault.getAbstractFileByPath(path) as TAbstractFile | null;
  if (!(abstract instanceof TFile)) return null;
  const content = await env.app.vault.read(abstract);
  return { file: abstract, lines: content.split("\n") };
}

/**
 * 重命名被收藏的标题并保持收藏。
 *
 * 返回 false 表示"没改"（用户取消 / 校验没过 / 文件不在），调用侧无需再提示。
 * 任何一项校验失败都**必须**给一条 Notice —— 静默失败等于按钮坏了。
 */
export async function renameBookmarkHeading(env: RenameBookmarkEnv, bm: HeadingBookmark): Promise<boolean> {
  const loaded = await readFile(env, bm.filePath);
  if (!loaded) {
    env.notify("找不到源文件，无法重命名");
    return false;
  }

  const input = env.promptTitle
    ? await env.promptTitle(bm.title)
    : await HeadingRenameModal.prompt(env.app, bm.title);
  if (input === null) return false;
  const valid = validateHeadingTitle(input);
  if (!valid.ok) {
    env.notify(valid.reason);
    return false;
  }
  const newTitle = valid.title;
  const oldTitle = bm.title;
  if (newTitle === oldTitle) return false;

  const where = locateLine(loaded.lines, bm.line, oldTitle);
  if (!where.ok) {
    env.notify(where.reason);
    return false;
  }

  // 先同步链接（此时旧标题仍在文件里，唯一性守卫才成立），再改标题行；
  // 链接改写可能同时改到本文件，所以改完必须**重新读**再取行。
  const linkFix = await rewriteLinksToHeading(env.app, bm.filePath, oldTitle, newTitle);
  const after = await readFile(env, bm.filePath);
  if (!after) {
    env.notify("改名前重新读取失败，已中止（链接可能已同步）");
    return false;
  }
  const again = locateLine(after.lines, bm.line, oldTitle);
  if (!again.ok) {
    env.notify(`链接已同步 ${linkFix.count} 处，但标题行位置变动，已中止改名`);
    return false;
  }
  after.lines[bm.line] = `${again.prefix} ${newTitle}`;
  await env.app.vault.modify(after.file, after.lines.join("\n"));

  // 立刻同步收藏定位字段，不等解析器 —— 这是"改名必定不失效"的关键
  const autoClean = env.readSetting<boolean>("enableAutoClean", false);
  const separators = env.readSetting<string>("cleanSeparators", "| - —— – ·");
  const normalized = normalize(newTitle);
  Object.assign(bm, {
    title: newTitle,
    coreTitle: autoClean ? cleanTitle(normalized, separators) : normalized,
    status: "ok",
    updatedAt: Date.now(),
    lastResolvedAt: Date.now(),
  });
  env.notifyStoreChanged();

  env.pushUndo(`重命名《${oldTitle}》→《${newTitle}》`, async () => {
    const back = await undoRename(env, {
      filePath: bm.filePath,
      line: bm.line,
      oldTitle,
      newTitle,
    });
    if (back) {
      Object.assign(bm, { title: oldTitle, coreTitle: normalize(oldTitle), updatedAt: Date.now(), lastResolvedAt: Date.now() });
      env.notifyStoreChanged();
    }
    return back;
  });

  env.notify(
    linkFix.count > 0
      ? `已重命名并保持收藏：${newTitle}；同步更新 ${linkFix.count} 处链接`
      : `已重命名并保持收藏：${newTitle}`,
  );
  return true;
}

/**
 * 撤销一次改名。白名单同样生效：当前行必须是"我刚改成的新名"，
 * 否则说明用户之后又动过手动过，撤销会改错东西 → 拒绝。
 */
async function undoRename(
  env: RenameBookmarkEnv,
  args: { filePath: string; line: number; oldTitle: string; newTitle: string },
): Promise<boolean> {
  const loaded = await readFile(env, args.filePath);
  if (!loaded) {
    env.notify("找不到源文件，无法撤销");
    return false;
  }
  const where = locateLine(loaded.lines, args.line, args.newTitle);
  if (!where.ok) {
    env.notify("该标题已被再次修改，无法自动撤销（请手动处理）");
    return false;
  }
  await rewriteLinksToHeading(env.app, args.filePath, args.newTitle, args.oldTitle);
  const after = await readFile(env, args.filePath);
  if (!after) return false;
  const again = locateLine(after.lines, args.line, args.newTitle);
  if (!again.ok) {
    env.notify("撤销时标题行位置变动，已中止");
    return false;
  }
  after.lines[args.line] = `${again.prefix} ${args.oldTitle}`;
  await env.app.vault.modify(after.file, after.lines.join("\n"));
  env.notify(`已撤销改名：${args.oldTitle}`);
  return true;
}
