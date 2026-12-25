// 01 大纲自动收录 · 装配层（M3-90）
// ------------------------------------------------------------------
// `OutlineCaptureRuntime`（`ports/01/outline-capture-runtime.ts`，27,872B）是**字节一致搬迁件**，
// 它不认识合一里的模块/宿主纪律，只认三样东西：`App` 形状、`EventsStore`、以及一份 getSettings 闭包。
// 本文件只做"造实例 + 挂四条入口 + 交回退订"，不重写任何业务规则。
//
// 四条入口（对齐旧 `main.ts:2194/2224/2264/2217`）：
//   · vault "create"  → onFileCreate（导入/新建 → 5s 聚合后弹一次预览框）
//   · vault "modify"  → onFileModify（编辑时只静默补收"新出现的标题"，1.5s 防抖）
//   · vault "rename"  → onFileRename（事件台账与基线一起迁路径）
//   · workspace "editor-paste" → onPaste（粘贴一段含标题的文本）
//
// 为什么订阅放在这里而不是 `host/backend.ts`：backend 管的是**快照/变动**后端的 create/modify/rename，
// 与大纲收录是两套互不依赖的消费者；塞进同一组回调会让"只想关掉收录"变成要动后端生命周期。
//
// 一个**如实记账**的缺口：`OutlineCaptureRuntime` 没有 dispose 方法（旧主类也没写），
// 它内部的两个 setTimeout（5s 聚合 / 1.5s 防抖）在插件卸载后仍可能触发一次。
// 旧实现同样如此（事件会随 registerEvent 退订，计时器不会），这里不为了"看起来干净"去改搬迁件。
import type { DataAdapter } from "obsidian";
import { OutlineCaptureRuntime, type OutlineCaptureSettings } from "../ports/01/outline-capture-runtime.ts";
import { CaptureHistoryStore } from "../ports/01/core/outline-capture-history.ts";
import { CaptureBaselineStore } from "../ports/01/core/capture-baseline.ts";
import { changelogCacheDir } from "../../../core/paths/changelog-cache.ts";
import type { ChangelogAppPort } from "../public.ts";
import type { LegacyChangelogHost } from "./types.ts";

export interface OutlineCaptureApi {
  readonly runtime: OutlineCaptureRuntime;
  dispose(): void;
}

/**
 * @param host 必须是"settings / events 都已就位"的宿主（`host/index.ts` 在字面量之后调用）
 * @param app 门面 App；`vault.on/offref` 与 `workspace.on/offref` 都已开白
 */
export function attachOutlineCapture(host: LegacyChangelogHost, app: ChangelogAppPort): OutlineCaptureApi {
  // 与 events / 导出暂存区同根（M3-44）：`cache/changelog/`，不是库根 `.repo-dashboard/`。
  // 两个 store 的文件名仍是旧常量（outline-capture-history.json / capture-baseline.json），不改。
  const storageDir = changelogCacheDir();
  const adapter = app.vault.adapter as unknown as DataAdapter;

  const runtime = new OutlineCaptureRuntime(
    app as never,
    // `host.events` 在 types.ts 里是可选的（有些模块只读视图），但本函数只由 `host/index.ts`
    // 在 `new EventsStore(...)` 之后调用；这里显式断言，别在别处复制。
    host.events!,
    new CaptureHistoryStore(adapter, storageDir),
    // 闭包读 host.settings：设置页改动由 `changelog/index.ts` 的 onSettingsChanged 直接写回字段，
    // 所以这里读到的永远是当前值，不需要重建实例。
    () => host.settings as unknown as OutlineCaptureSettings,
    new CaptureBaselineStore(adapter, storageDir),
  );

  const offs: Array<() => void> = [];
  let disposed = false;
  // 真机 2026-12-17：Obsidian 启动扫描会对库里全部既有 md 逐个触发 vault "create"，
  // 直接订阅会在每次启动弹「收录大纲条目（444 篇 · 2775 条）」把启动挡住。
  // 修法：等 layoutReady 再订阅，并把「订阅时库里已有的路径」记为基线——这些 create 一律忽略；
  // 基线路径只忽略首轮扫描一次（之后删了重建仍能收），新导入/新建的路径不在基线，照常进预览框。
  const startupBaseline = new Set<string>();

  /**
   * 2026-12-25：长文专题里的篇目不走「收录大纲条目」弹窗。
   * 写作台新建篇目本就会写进专题索引，再弹一次跨文档大纲收录只会打断写作；
   * `_项目.md` 自身也不该成为大纲条目。判定只看同目录有没有 `_项目.md`，不改任何文件。
   */
  const isLongformChapter = (path: string): boolean => {
    const parts = path.split("/");
    if (parts.length < 2) return false;
    if (parts[parts.length - 1] === "_项目.md") return true;
    const parent = parts.slice(0, -1).join("/");
    return Boolean(app.vault.getAbstractFileByPath(`${parent}/_项目.md`));
  };

  const register = (): void => {
    if (disposed) return;
    for (const f of app.vault.getMarkdownFiles()) startupBaseline.add(f.path);
    // 用户打开已有文档时不再弹收录框：原实现 5 秒后清空基线，大库扫描/同步晚到的 create
    // 会被误判成新文件；现在基线保持到会话结束，只有「先删后建」或真正新增的文件才触发。

    // 已存在路径在会话内被删 → 从基线移除，之后重建才会按新文件处理。
    const deleted = app.vault.on("delete", (file) => {
      const p = (file as { path?: unknown }).path;
      if (typeof p === "string") startupBaseline.delete(p);
    });
    offs.push(() => app.vault.offref(deleted));

    const created = app.vault.on("create", (file) => {
      const p = (file as { path?: unknown }).path;
      if (typeof p === "string" && startupBaseline.delete(p)) return;
      if (typeof p === "string" && isLongformChapter(p)) return;
      // 2026-12-25：再用文件创建时间兜底——同步/索引重放触发的旧文件 create 不弹收录框；
      // 只有近 10 分钟内新建/导入（ctime 为本次落盘时间）的文档才进入预览。
      const ctime = (file as { stat?: { ctime?: unknown } }).stat?.ctime;
      if (typeof ctime === "number" && Date.now() - ctime > 10 * 60 * 1000) return;
      runtime.onFileCreate(file);
    });
    offs.push(() => app.vault.offref(created));

    const modified = app.vault.on("modify", (file) => runtime.onFileModify(file));
    offs.push(() => app.vault.offref(modified));

    const renamed = app.vault.on("rename", (file, oldPath) => {
      void runtime.onFileRename(file, String(oldPath ?? ""));
    });
    offs.push(() => app.vault.offref(renamed));

    // `editor-paste` 的回调是 (evt, editor, view)；`view` 只读 `.file`，门面给 unknown 即可。
    const pasted = app.workspace.on("editor-paste", (evt, editor, view) => {
      runtime.onPaste(evt as ClipboardEvent, editor as never, view as never);
    });
    offs.push(() => app.workspace.offref(pasted));
  };

  if (app.workspace.layoutReady) register();
  else app.workspace.onLayoutReady(register);

  return {
    runtime,
    dispose(): void {
      disposed = true;
      // 2026-12-25：清掉运行时未触发的聚合/防抖计时器，卸载后不再回调 UI。
      try {
        runtime.dispose();
      } catch {
        /* 运行时旧版本无 dispose 时忽略 */
      }
      for (const off of offs.splice(0)) {
        try {
          off();
        } catch {
          /* 单个退订失败不影响其余（与 explorer 控制器同一口径） */
        }
      }
    },
  };
}
