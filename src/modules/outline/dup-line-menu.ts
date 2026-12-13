// 文档内「重复大纲」角标的动作面板（M3-58）
//
// 由来：legacy `main.ts:4412 openDuplicateLineMenu`。搬迁件 `duplicate-heading-mark.ts`
// 点「×N」角标时是软调用 `plugin.openDuplicateLineMenu?.()` —— 桥里原本没有这一项，
// **可选链一路跳过、点击静默无反应**（视图 51/51 冒烟也照样全绿）。
//
// 结构照 legacy：标题行（把「×N」的答案写在第一行）→ 各处**逐处平铺** → 动作区。
// 为什么不用子菜单：legacy 注释记着用户 2026-10-16 实测「其它文件 N 个 ▸」在一个文件里
// 有两处时只能跳第一处，移动端更难展开；平铺后每处自带文件与行号。
//
// 本文件只做 UI 组装，数据与写入全部走注入的 env（桥/索引/收藏库），
// 因此可以脱离 Obsidian 运行时做形状断言。

import { Menu } from "obsidian";
import type { HeadingInfo } from "./ports/03/types.ts";

/** 一处重复最多平铺多少行：重复 300+ 次时菜单不该长到屏幕外 */
const MAX_ROWS = 12;

/** 收藏库 addBookmark 的返回（只用到这两个字段） */
export interface AddBookmarkOutcome {
  ok: boolean;
  reason?: string;
}

export interface DupLineMenuEnv {
  /** 设置里的「文档内重复标记」总开关；关了就不弹菜单 */
  isEnabled(): boolean;
  /** 标题索引（懒注入：索引未就绪时给 undefined） */
  idx?: {
    isReady?(): boolean;
    getHeadingAtCursorForBookmark?(filePath: string, line: number): HeadingInfo | null;
    getExactDuplicates(coreTitle: string): HeadingInfo[];
    isIgnored(coreTitle: string): boolean;
  };
  /** 打开笔记并落到第 line 行（0 基） */
  openAt(filePath: string, line: number): Promise<void>;
  /** 打开「重复浏览器」 */
  openBrowser(): Promise<void>;
  /** 当前标题是否已在忽略清单 */
  isIgnored(coreTitle: string): boolean;
  ignore(info: HeadingInfo): Promise<void>;
  unignore(coreTitle: string): Promise<void>;
  addBookmark(info: HeadingInfo): AddBookmarkOutcome;
  notify(msg: string): void;
  /** 忽略状态变化后重画正文装饰（极淡 ⇄ 正常） */
  refreshMarks(): void;
}

/**
 * 弹「×N」角标的动作面板。
 *
 * 返回是否真的弹了（false = 开关关了 / 索引没就绪 / 该行不是标题 / 只此一处），
 * 便于调用侧与冒烟断言，不给用户看。
 */
export function openDuplicateLineMenu(
  env: DupLineMenuEnv,
  filePath: string,
  line: number,
  x: number,
  y: number,
): boolean {
  if (!env.isEnabled()) return false;

  const idx = env.idx;
  if (!idx) {
    env.notify("大纲索引尚未就绪，请稍候再试。");
    return false;
  }
  if (typeof idx.isReady === "function" && !idx.isReady()) {
    env.notify("大纲索引尚未就绪，请稍候再试。");
    return false;
  }

  // 行号 → 标题：先按过滤口径找，再退回未过滤口径（装饰用的就是不过滤那套）
  const info = idx.getHeadingAtCursorForBookmark?.(filePath, line) ?? null;
  if (!info) return false;

  const core = info.coreTitle;
  const all = idx.getExactDuplicates(core) ?? [];
  if (all.length < 2) return false;

  const sameFile = all.filter((i) => i.filePath === filePath);
  const otherFiles = all.filter((i) => i.filePath !== filePath);
  const label = info.original || core;

  const menu = new Menu();

  // ① 标题行：把「×N」的答案直接写在第一行（角标本身也是这个数）
  menu.addItem((i) =>
    i
      .setTitle(`「${label}」· 全文库 ${all.length} 处（本文档 ${sameFile.length} 处）`)
      .setIcon("copy-check")
      .setDisabled(true),
  );

  // ② 其它出现处逐处平铺：本文档的排前面（跳转最省事），跨文件排后面
  const sameOthers = sameFile.filter((s) => s.position.startLine !== line);
  const others = [
    ...sameOthers.map((h) => ({ h, same: true })),
    ...otherFiles.map((h) => ({ h, same: false })),
  ];
  for (const { h, same: isSame } of others.slice(0, MAX_ROWS)) {
    const fname = h.filePath.split("/").pop()?.replace(/\.md$/, "") || h.filePath;
    menu.addItem((i) =>
      i
        .setTitle(`${isSame ? "本文档" : fname} · 第 ${h.position.startLine + 1} 行`)
        .setIcon(isSame ? "text-cursor-input" : "file-text")
        .onClick(() => {
          void env.openAt(h.filePath, h.position.startLine).catch(() => undefined);
        }),
    );
  }
  if (others.length > MAX_ROWS) {
    menu.addItem((i) =>
      i.setTitle(`还有 ${others.length - MAX_ROWS} 处…（在重复浏览器中查看全部）`).setDisabled(true),
    );
  }

  menu.addSeparator();

  // ③ 动作区
  menu.addItem((i) =>
    i
      .setTitle("复制 Obsidian 链接")
      .setIcon("link")
      .onClick(() => {
        const file = filePath.replace(/\.md$/, "");
        void navigator.clipboard?.writeText(`[[${file}#${label}]]`);
        env.notify("已复制链接");
      }),
  );

  if (env.isIgnored(core)) {
    menu.addItem((i) =>
      i
        .setTitle("取消忽略此标题")
        .setIcon("rotate-ccw")
        .onClick(() => {
          void env.unignore(core).then(() => env.refreshMarks()).catch(() => undefined);
        }),
    );
  } else {
    menu.addItem((i) =>
      i
        .setTitle("忽略此标题（不再计入重复）")
        .setIcon("circle-slash")
        .onClick(() => {
          void env.ignore(info).then(() => env.refreshMarks()).catch(() => undefined);
        }),
    );
  }

  // 收藏此标题：直接进收藏夹顶层（更细的分组用收藏面板的「移动到…」）
  menu.addItem((i) =>
    i
      .setTitle("收藏此标题")
      .setIcon("bookmark")
      .onClick(() => {
        const res = env.addBookmark(info);
        env.notify(
          res.ok ? `已收藏「${label}」` : res.reason === "duplicate" ? "该标题已在收藏夹中" : "收藏失败",
        );
      }),
  );

  menu.addItem((i) =>
    i
      .setTitle("在重复浏览器中查看全部")
      .setIcon("search")
      .onClick(() => {
        void env.openBrowser().catch(() => undefined);
        env.notify(`请在重复浏览器的搜索框输入「${label}」定位`);
      }),
  );

  menu.showAtPosition({ x, y });
  return true;
}
