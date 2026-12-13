// 书签行菜单（M3-59）—— 编辑器里点收藏标题的「⋯」/右键时弹的那张菜单。
//
// 由来：`bookmark-editor-mark.ts` 的两处 `plugin.openBookmarkLineMenu?.()`（第 156 / 406 行）。
// 此前桥里是**降级实现**：跳过去 + 打开收藏视图 + console.warn 一条"请在收藏面板操作"。
// 用户点的是正文里的角标，却被丢到另一个视图里自己找 —— 这就是"点了有反应但没用"。
//
// 结构照 legacy `main.ts:1829 appendBookmarkMenuItems`，一处**不照搬**：
// legacy 的「移动到文件夹…」弹 `BookmarkFolderPicker` 模态；这里改成子菜单直接列文件夹。
// 理由：模态要再搬三个文件（picker + FolderName + suggest 基类），而子菜单一步到位、
// 移动端展开也稳（收藏面板的「移动到…」本来就是子菜单，两边口径反而对齐了）。
//
// 本文件只组装菜单；改笔记的动作在 `bookmark-rename.ts`，通过 env 注入。

import { Menu } from "obsidian";
import type { BookmarkGroup, HeadingBookmark } from "./ports/03/bookmark-store.ts";
import { isGroup } from "./ports/03/bookmark-store.ts";
import { escapeHeadingAnchorForWikilink } from "./ports/03/link-escape.ts";
import { READ_STATES, READ_STATE_LABEL, normalizeProgress, normalizeReadState } from "./ports/03/utils.ts";
import type { ReadState } from "./ports/03/utils.ts";

/** 只用到这些方法：桥给的是真 BookmarkStore，测试给假的 */
export interface BookmarkLineStore {
  getRoot(): BookmarkGroup;
  findByLocation(filePath: string, coreTitle: string, line: number): HeadingBookmark | null;
  findByCoreTitle(coreTitle: string): HeadingBookmark[];
  createGroup(title: string, parentId?: string): BookmarkGroup | null;
  moveNode(id: string, targetParentId: string | null, targetIndex: number): boolean;
  setDisplayName(id: string, name: string): boolean;
  setReadState(id: string, state: ReadState | undefined): boolean;
  setProgress(id: string, progress: number | undefined): boolean;
  removeNode(id: string): boolean;
  notifyChange?(): void;
}

export interface BookmarkLineMenuEnv {
  /** 设置里的「收藏功能」总开关；关了要明说，不能装作没事 */
  isEnabled(): boolean;
  store: BookmarkLineStore;
  /** 标题索引（只在提示的 coreTitle 过期时用来反查） */
  index?: { getHeadingAtCursorForBookmark?(filePath: string, line: number): { coreTitle: string } | null };
  notify(msg: string): void;
  /** 弹一个文本输入；返回 null = 用户取消 */
  promptText(title: string, desc: string, initial: string): Promise<string | null>;
  /** 改笔记动作（重命名标题并保持收藏），实现在 bookmark-rename.ts */
  renameHeading(bm: HeadingBookmark): Promise<boolean>;
  openAt(path: string, line: number): Promise<void>;
}

/**
 * 打开书签行菜单。
 *
 * @param coreTitleHint 角标/装饰自己知道的那条收藏的 coreTitle；给了就不查索引
 *                      （legacy 血案：用过滤口径的 getHeadingAtCursor 会把 H6/短标题滤成 null，
 *                       菜单静默不弹，表现为"角标画得出来、点它没反应"）
 */
export function openBookmarkLineMenu(
  env: BookmarkLineMenuEnv,
  filePath: string,
  line: number,
  x: number,
  y: number,
  coreTitleHint?: string,
): boolean {
  if (!env.isEnabled()) {
    env.notify("收藏功能已在设置里关闭，无法操作。");
    return false;
  }

  const store = env.store;
  const lookup = (core: string): HeadingBookmark | null =>
    store.findByLocation(filePath, core, line) ??
    store.findByCoreTitle(core)?.find((b) => b.filePath === filePath) ??
    null;

  let core = coreTitleHint ?? "";
  let bm = core ? lookup(core) : null;
  // 提示的 coreTitle 过期（标题刚被改名）时，按当前行号反查一次真名
  if (!bm) {
    const info = env.index?.getHeadingAtCursorForBookmark?.(filePath, line) ?? null;
    if (info?.coreTitle && info.coreTitle !== core) {
      core = info.coreTitle;
      bm = lookup(core);
    }
  }
  if (!bm) {
    env.notify(
      core
        ? `「${core}」不在收藏夹里（可能刚被取消收藏或标题已改名）。`
        : "这里没有可操作的大纲标题（请点标题行上的 ⋯，或先在标题行右键）。",
    );
    return false;
  }

  const target = bm;
  const label = target.displayName || target.title;
  const menu = new Menu();

  // ① 移动到文件夹…：子菜单直接列，省掉 legacy 的 picker 模态
  menu.addItem((i) => {
    i.setTitle("移动到文件夹…").setIcon("folder-input");
    const sub = (i as unknown as { setSubmenu?: () => Menu }).setSubmenu?.() ?? null;
    if (!sub) {
      // 没有子菜单能力（极老版本）→ 不给假项，改为直接回顶层
      i.onClick(() => {
        store.moveNode(target.id, null, store.getRoot().children.length);
        env.notify(`已移动「${label}」到顶层`);
      });
      return;
    }
    sub.addItem((s) =>
      s.setTitle("（顶层）").onClick(() => {
        store.moveNode(target.id, null, store.getRoot().children.length);
        env.notify(`已移动「${label}」到顶层`);
      }),
    );
    addFolderOptions(sub, store.getRoot(), store, target.id, env, label);
    sub.addSeparator();
    sub.addItem((s) =>
      s.setTitle("（新建文件夹）").onClick(() => {
        void (async () => {
          const name = await env.promptText("新建文件夹", "移动过去的同时创建；留空取消", "");
          if (name === null) return;
          const clean = name.trim();
          if (!clean) return;
          const group = store.createGroup(clean);
          if (!group) {
            env.notify("新建文件夹失败（可能重名）");
            return;
          }
          store.moveNode(target.id, group.id, 0);
          env.notify(`已移动「${label}」到「${clean}」`);
        })();
      }),
    );
  });

  // ② 重命名标题（保持收藏）：唯一会改正文的一项，实现带白名单 + 撤销
  menu.addItem((i) =>
    i
      .setTitle("重命名标题（保持收藏）")
      .setIcon("pencil")
      .onClick(() => {
        void env.renameHeading(target).catch(() => undefined);
      }),
  );

  // ③ 别名（只改显示，不动定位）
  menu.addItem((i) =>
    i
      .setTitle(target.displayName ? "编辑别名…" : "设置别名…")
      .setIcon("tag")
      .onClick(() => {
        void (async () => {
          const name = await env.promptText(
            "别名（显示名）",
            "只影响显示与搜索，不改变收藏指向的位置；留空恢复原标题",
            target.displayName ?? target.title,
          );
          if (name === null) return;
          store.setDisplayName(target.id, name);
          env.notify(name.trim() ? `别名已设为「${name.trim()}」` : "已恢复原标题");
        })();
      }),
  );

  // ④ 复制大纲名称：originalTitle 是收藏时的原名快照（永不改），拿不到退回当前标题
  menu.addItem((i) =>
    i
      .setTitle("复制大纲名称")
      .setIcon("copy")
      .onClick(() => {
        void navigator.clipboard?.writeText(target.originalTitle || target.title);
        env.notify("已复制大纲名称");
      }),
  );

  // ⑤ 复制 Obsidian 链接
  menu.addItem((i) =>
    i
      .setTitle("复制 Obsidian 链接")
      .setIcon("link")
      .onClick(() => {
        const file = target.filePath.replace(/\.md$/, "");
        void navigator.clipboard?.writeText(`[[${file}#${escapeHeadingAnchorForWikilink(target.title)}]]`);
        env.notify("已复制链接");
      }),
  );

  // ⑥ 阅读状态（与收藏面板同一套三档 + 进度）
  menu.addSeparator();
  menu.addItem((i) => {
    i.setTitle("阅读状态").setIcon("book-open");
    const sub = (i as unknown as { setSubmenu?: () => Menu }).setSubmenu?.() ?? null;
    if (!sub) {
      i.onClick(() => {
        store.setReadState(target.id, nextReadState(normalizeReadState(target.readState)));
        env.notify("已切换阅读状态");
      });
      return;
    }
    const cur = normalizeReadState(target.readState) ?? "unread";
    for (const s of READ_STATES) {
      sub.addItem((x) =>
        x
          .setTitle(READ_STATE_LABEL[s] ?? s)
          .setChecked(cur === s)
          .onClick(() => {
            store.setReadState(target.id, s);
          }),
      );
    }
    sub.addSeparator();
    sub.addItem((x) =>
      x.setTitle("设置进度…").onClick(() => {
        void (async () => {
          const curP = normalizeProgress(target.progress);
          const raw = await env.promptText(
            "阅读进度",
            "0~100 的整数（留空清除进度）",
            curP === undefined ? "" : String(curP),
          );
          if (raw === null) return;
          const t = raw.trim();
          if (!t) {
            store.setProgress(target.id, undefined);
            env.notify("已清除阅读进度");
            return;
          }
          const p = normalizeProgress(t);
          if (p === undefined) {
            env.notify("请输入 0~100 的数字。");
            return;
          }
          store.setProgress(target.id, p);
          env.notify(`进度已设为 ${p}%`);
        })();
      }),
    );
  });

  // ⑦ 取消收藏（只动收藏记录，笔记原文不受影响）
  menu.addItem((i) =>
    i
      .setTitle("取消收藏")
      .setIcon("bookmark-x")
      .onClick(() => {
        store.removeNode(target.id);
        env.notify(`已取消收藏：${label}`);
      }),
  );

  menu.showAtPosition({ x, y });
  return true;
}

/** 递归把文件夹填进「移动到…」子菜单（跳过自己） */
function addFolderOptions(
  menu: Menu,
  group: BookmarkGroup,
  store: BookmarkLineStore,
  movingId: string,
  env: BookmarkLineMenuEnv,
  label: string,
  prefix = "",
): void {
  for (const child of group.children) {
    if (!isGroup(child)) continue;
    const title = prefix ? `${prefix} / ${child.title}` : child.title;
    const groupId = child.id;
    const groupTitle = child.title;
    menu.addItem((s) =>
      s.setTitle(title).onClick(() => {
        store.moveNode(movingId, groupId, store.getRoot().children.length);
        env.notify(`已移动「${label}」到「${groupTitle}」`);
      }),
    );
    addFolderOptions(menu, child, store, movingId, env, label, title);
  }
}

/** 三档循环（无子菜单能力时的退化行为，与面板同规则） */
function nextReadState(cur: ReadState | undefined): ReadState {
  const i = READ_STATES.indexOf((cur ?? "unread") as ReadState);
  return READ_STATES[(i + 1) % READ_STATES.length] as ReadState;
}
