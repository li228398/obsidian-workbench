// 仓库变动模块 · 对外面（装配根从这里拿"造好的 App 门面"，模块内部看不见 App）
//
// 为什么要门面而不是直接把 App 递进去：01 的搬迁件签名里写死了 `plugin.app.vault…`，
// 「只换壳子」要求业务代码一行不改，所以必须有一个**看起来像 App** 的东西喂给它。
// 门面是白名单：只列 01 视图真实调用的成员（先量后加），加一个成员就是多开一扇窗。

import type { App, EventRef, TAbstractFile, TFile, TFolder } from "obsidian";

export const CHANGELOG_MODULE_ID = "changelog" as const;

/** 别的模块可以问的事（现在为空，避免先造 API 再找用途） */
export interface ChangelogPublicApi {
  /** 只读的最近事件数，侧栏徽标与大纲联动会用；M1-2 实现 */
  readonly recentEventCount?: () => number;
}

/**
 * 01 搬迁件需要的 App 面（M3-2 实测调用清单）。
 *
 * 读面：vault.getMarkdownFiles / cachedRead / getAbstractFileByPath / on、metadataCache 两项、workspace 五项。
 * 写面只有一处：`vault.adapter.write` —— 块引用的**失链兜底快照**（`.repo-dashboard/blockref-snapshots.json`），
 * 它写在插件自己的缓存目录里，不碰用户笔记。笔记写入（vault.process / ensureBlockId）本批**没开**，
 * 那个入口在 `@` 补全里，同步块视图不调用；真要接进来必须单独审。
 */
export interface ChangelogAppPort {
  readonly vault: {
    readonly adapter: {
      exists(path: string): Promise<boolean>;
      read(path: string): Promise<string>;
      write(path: string, data: string): Promise<void>;
      /**
       * M3-10 增：`EventsStore`（事件台账 `.repo-dashboard/events.json`）的读缓存要用 `stat` 判新旧、
       * `mkdir` 建目录、`rename` 把坏文件挪走留证。这三个都只在**插件自己的缓存目录**里动作，
       * 与笔记写入无关（`vault.process` / `ensureBlockId` 仍没开）。
       */
      stat(path: string): Promise<{ mtime: number; size: number } | null>;
      mkdir(path: string): Promise<void>;
      rename(oldPath: string, newPath: string): Promise<void>;
      /**
       * M3-17B 增：`ExportHistoryStore.persist()` 的原子写套路是「write tmp → **remove 旧文件** → rename」，
       * 少了 `remove` 就每次落盘都走进 catch 回退分支（三连覆盖写 + 读回校验，能成但慢三倍），
       * 且 catch 里还要 `remove(tmp)` 收尾。同属插件缓存目录内的文件动作。
       */
      remove(path: string): Promise<void>;
      /**
       * M3-78 增（这一条是**补漏**，不是新能力）：快照后端真的在用这四个，而上游白名单只开了
       * exists/read/write/stat/mkdir/rename/remove —— 缺了它们的后果不是报文错，而是 `snapshot.init()`
       * 在 `adapter.list` 处抛 `not a function`，被 `host/backend.ts` 的 `.catch` 吞掉，
       * 表现成"后端已接上、但索引永远空、热力图只有今天"。M3-77 的冒烟就是这样被蒙过去的。
       *
       * 四者的动作范围：`list` 扫全库（只读目录树，不读内容）、`append` 写增量 journal、
       * `readBinary`/`writeBinary` 读写快照 blob —— 全部落在插件自己的 `cache/changelog/` 缓存根下，
       * 与笔记写入无关。
       */
      append(path: string, data: string): Promise<void>;
      list(path: string): Promise<{ files: string[]; folders: string[] }>;
      readBinary(path: string): Promise<ArrayBuffer>;
      writeBinary(path: string, data: ArrayBuffer): Promise<void>;
    };
    getMarkdownFiles(): TFile[];
    /**
     * 全库文件表（M3-89 加）：`ExplorerWordScanner.scanAll()` 第一行就是
     * `app.vault.getFiles().filter(f => f.extension === "md")` —— **没有判空**。
     * 门面若缺它，增强开启瞬间就抛 `getFiles is not a function`，冒烟把它记成过程错误。
     * 只读列举，不写盘。
     */
    getFiles(): TFile[];
    /**
     * 全库文件夹表（M3-89 加）：`ExplorerEnhance.recomputeExpandable()` 用 `app.vault.getAllFolders()`
     * 推"哪些文件夹可自动展开"（外面包了 try/catch + swallow，缺了就**静默**退化：
     * `expandTargetOf` 全返回 null，设置里的「启动自动展开」等于永远不生效 —— 正是假功能形态）。
     * 只读列举，不写盘。
     */
    getAllFolders(): TFolder[];
    cachedRead(file: TFile): Promise<string>;
    getAbstractFileByPath(path: string): TAbstractFile | null;
    /**
     * 库名（M3-84 增）：`copyDiagnosticsBundle` 的 env 段要报"哪个库"，
     * 脱敏后只报名字不带路径。只读元信息。
     */
    getName(): string;
    on(name: string, callback: (file: TAbstractFile, oldPath?: string) => unknown, ctx?: unknown): EventRef;
    /** 退订 vault 事件（M3-89 加）：`ExplorerEnhance.disable()` 逐个 `app.vault.offref(ref)`，无判空 */
    offref(ref: EventRef): void;
    /**
     * ── 笔记写面（M3-16 起开放，**本模块第一次能改用户笔记**）──
     *
     * 为什么要开：卡片工作台的卡片不是陈列品 —— 新建卡片/新建文件夹、拖动改归属（rename）、
     * 拆条（create + modify）、删除条目（delete）、编号与自动整理（createFolder + rename）全都要写。
     * 不开这一面，那 12 处调用点会在点击时抛 `app.vault.create is not a function`，比"少一个功能"更糟。
     *
     * 批准口径（用户 2026-12-12「按照你的建议」）：照 03 merge 的先例开窄写面，**只列视图真实调用的方法**，
     * 不把整个 `vault` 递进来（`process` / `configDir` / `copy` 等仍不开，用到再单独立项审）。
     *
     * 风险与对策（写进 docs/39）：这些动作都是**用户显式点击**触发，且移植是逐字节照搬旧实现，
     * 行为与旧插件一致；但批量整理/批量改名会成批移动磁盘文件 → **建议操作前先 `git commit` 或用 Obsidian 的
     * 文件恢复快照**；`delete` 走 Obsidian 的删除语义（第二个参数 `true` = 走系统回收站/库回收站，不硬删）。
     */
    read(file: TFile): Promise<string>;
    create(path: string, data: string): Promise<TFile>;
    createFolder(path: string): Promise<TFolder>;
    modify(file: TFile, data: string): Promise<void>;
    /**
     * M3-90 补漏：批量属性 / 笔记属性 / 合并去重 / 双向链接内联渲染等 15+ 处写笔记正文与 frontmatter
     * 都走 `vault.process(file, data => next)`；门面漏开时点「确认执行」直接抛
     * `processFrontMatter is not a function`（真机批量属性实测）。写的是用户显式点击的目标文件。
     */
    process(file: TFile, fn: (data: string) => string): Promise<string>;
    /** M3-90 补漏：卡片工作台「创建副本」用 `vault.copy(file, target)`。 */
    copy(file: TFile, newPath: string): Promise<TFile>;
    /** M3-90 补漏：捕获收件箱 / 阅读画像多处用 `vault.getFileByPath(path)` 二次定位刚建的文件。 */
    getFileByPath(path: string): TFile | null;
    /** M3-90 补漏：阅读画像「重建示例笔记」用 `vault.trash(f, false)` 移入库回收站。 */
    trash(file: TAbstractFile, system: boolean): Promise<void>;
    /** `.obsidian` 配置目录名（只读）；若干链接/诊断拼路径用。 */
    readonly configDir: string;
    rename(file: TAbstractFile, newPath: string): Promise<void>;
    delete(file: TAbstractFile, force?: boolean): Promise<void>;
    getAllLoadedFiles(): TAbstractFile[];
    getRoot(): TFolder;
  };
  readonly metadataCache: {
    getFileCache(file: TFile): unknown;
    /**
     * 全库标签表（M3-84 增）：异常标签清理靠 `metadataCache.getTags()` 拿 `{#标签: 次数}`。
     * 旧件写的是 `(metadataCache as any).getTags` 探测 —— **缺了不报错，返回 `{}`**，
     * 于是「清理异常标签」永远显示"暂无可疑项"，是标准的假功能形态。这里给真的。
     */
    getTags?(): Record<string, number>;
    fileToLinktext(file: TFile, sourcePath: string, omitMdExtension?: boolean): string;
    /**
     * 订阅元数据变化（M3-16 加）：卡片工作台靠 `metadataCache.on("changed")` 决定"这张卡要不要重画"
     * （改标题/加属性/改任务状态都会命中）。视图用 `registerEvent` 登记，EventRef 原样交回。
     */
    on(name: string, callback: (...args: unknown[]) => unknown, ctx?: unknown): EventRef;
    /** 退订元数据事件（M3-89 加）：`ExplorerEnhance.bindEvents()` 的 `metadataCache.offref` 无判空 */
    offref(ref: EventRef): void;
    /**
     * 全库反链表（M3-16 加）：卡片工作台算「被引次数」是一次性反查这张表
     * （`buildItems` 里 `Object.keys(resolvedLinks)`），拿不到就 `Object.keys(undefined)` 直接抛，
     * 被视图 catch 成"整屏空白"—— 冒烟第一跑就是这个坑。
     * **必须是 getter / 实时读**：元数据一变 Obsidian 就换一张表，固化成字段会一直算旧反链数。
     */
    readonly resolvedLinks: Record<string, Record<string, number>>;
    /** M3-90 补漏：卡片工作台 / 首页统计"未解析链接"，主页卡片显示用。 */
    readonly unresolvedLinks: Record<string, Record<string, number>>;
    /** M3-90 补漏：重复文件 / 合并去重弹窗用 `getFirstLinkpathDest` 解析同名文件的真实落点。 */
    getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
  };
  /**
   * 文件管理面（M3-16 加）：`fileManager.renameFile` 是 Obsidian 推荐的改名通道
   * （会一并更新全库双链与嵌入引用），`vault.rename` 只动文件不改引用。
   * 自动整理用它而不是 `vault.rename`（旧代码 511 行的注释就写着"老版本 renameFile 不一定支持文件夹，回退 vault.rename"）。
   */
  readonly fileManager: {
    renameFile(file: TAbstractFile, newPath: string): Promise<void>;
    /**
     * M3-90 补漏（真机批量属性点「确认执行」报 `i.fileManager.processFrontMatter is not a function`）：
     * 批量属性、批量阅读状态、合并去重、导出批写等 35 处 frontmatter 写入全靠它；
     * 只开 renameFile 会让这些功能"弹窗能打开、一执行就炸"。
     */
    processFrontMatter(file: TFile, fn: (frontmatter: Record<string, unknown>) => void): Promise<void>;
    /** 卡片工作台 / 合并去重 / 首页等「删除条目」把文件移入回收站。 */
    trashFile(file: TAbstractFile): Promise<boolean>;
    /** 卡片工作台右键删除弹 Obsidian 原生确认框。 */
    promptForDeletion(file: TAbstractFile): Promise<boolean>;
  };
    readonly workspace: {
    getActiveFile(): TFile | null;
    /**
     * 布局是否已就绪（M3-77 加）。
     *
     * 为什么必须有：`SnapshotBackend.waitVaultReady()` 的写法是
     * `if (ws.layoutReady || !ws.onLayoutReady) resolve()` —— **探测到两个都没有就直接 resolve**。
     * 门面若不给这两项，init 会以为"已经就绪"，在 onload 阶段就去 `loadIndex` 聚合 files 分桶；
     * 那时 vault 还没加载完，`adapter.list` 返回空 → 内存索引残缺 → 热力图只剩今天、
     * 之后文件事件把"不在索引里的文件"当新建覆盖历史。这是旧插件在 2025 年踩过的坑，
     * 不是理论风险。所以这里不是"顺手补一个可选成员"，缺了它会**静默**写坏索引。
     */
    readonly layoutReady: boolean;
    onLayoutReady(callback: () => void): void;
    getLeaf(newLeaf?: boolean | "split" | "tab" | "window"): ChangelogLeafPort;
    getActiveViewOfType(type: unknown): unknown;
    iterateAllLeaves(callback: (leaf: unknown) => void): void;
    openLinkText(linktext: string, sourcePath: string, newLeaf?: boolean): Promise<void>;
    /**
     * 按视图类型找 leaf（M3-7 加）：书架改完阅读状态要"联动刷新阅读画像"，
     * 旧实现就是 `getLeavesOfType(READING_PROFILE_VIEW_TYPE)` 再 `view.refresh()`。
     * 只读遍历，不创建/不迁移 leaf。
     */
    getLeavesOfType(type: string): Array<{ view: unknown }>;
  /**
   * 订阅 workspace 事件（M3-13 加）。高级搜索用 `registerEvent(app.workspace.on("active-leaf-change"/"layout-change"))`
   * 让「回到搜索」胶囊跟着活动文档显隐。视图自己写了 `typeof ws.on === "function"` 的探测，
   * 缺了不崩；但那是**为老版本/桩留的**，不是给我们的 —— 这里给真的，胶囊才会真的跟。
   */
  on(name: string, callback: (...args: unknown[]) => unknown): EventRef;
  /**
   * 退订 workspace 事件（M3-89 加）。
   *
   * 为什么现在才加：`ExplorerEnhance.bindEvents()` 的收尾是
   * `this.offs.push(() => app.workspace.offref(layout))` —— **没有 `?.`**，
   * 门面缺它就等于"每次禁用增强都抛 TypeError"，而 `disable()` 里先抛会跳过后面的 cleanup。
   */
  offref(ref: EventRef): void;
  /**
   * 把某个 leaf 设为活动 leaf（M3-13 加）。高级搜索点结果时若目标笔记已打开，
   * 走 `setActiveLeaf(existing, { focus: true })` 切过去 —— 这行**没有判空**，缺了就抛。
   */
  setActiveLeaf(leaf: unknown, opts?: { focus?: boolean }): void;
    /** M3-90 补漏：属性树视图开左侧面板用 `getLeftLeaf(false)`。 */
    getLeftLeaf(split: boolean): unknown;
    /** M3-90 补漏：高级搜索「回到搜索」胶囊用 `revealLeaf(leaf)` 把已有侧栏 leaf 亮出来。 */
    revealLeaf(leaf: unknown): Promise<void>;
    /** M3-90 补漏：批量属性/笔记属性/书架写完后用 `workspace.trigger("...changed")` 通知刷新。 */
    trigger(name: string, ...data: unknown[]): void;
    /**
     * 当前活动 leaf（M3-16 加）。卡片工作台 `const leaf = this.app.workspace.activeLeaf` 用它判断
     * "当前是不是 markdown 视图、要不要把焦点还给编辑器"。**必须是 getter**：写成普通属性会在门面造好那一刻
     * 就固化成 null，之后再也没变过。
     */
    readonly activeLeaf: unknown;
  };
}

/**
 * leaf 只开 `openFile`。
 * 为什么现在才加：阅读日历写 `this.plugin.app.workspace.getLeaf(false).openFile(file)`（两处，直接点行打开笔记）。
 * 若 `getLeaf` 返回 `unknown`，这行在 tsc 里根本过不去；写成 `any` 又会让后来的调用失去检查。
 * 用到别的 leaf 能力时（如 `setViewState`、`revealLeaf`），照这个形状加，别退成 any。
 */
export interface ChangelogLeafPort {
  openFile(file: TFile): Promise<void>;
}

/** 装配根调用：把 App 收在这里，别漏进模块 */
export function createChangelogAppPort(app: App): ChangelogAppPort {
  const port: ChangelogAppPort = {
    vault: {
      adapter: {
        exists: (path) => app.vault.adapter.exists(path),
        read: (path) => app.vault.adapter.read(path),
        write: (path, data) => app.vault.adapter.write(path, data),
        stat: (path) => app.vault.adapter.stat(path),
        mkdir: (path) => app.vault.adapter.mkdir(path),
        rename: (oldPath, newPath) => app.vault.adapter.rename(oldPath, newPath),
        remove: (path) => app.vault.adapter.remove(path),
        append: (path, data) => app.vault.adapter.append(path, data),
        list: (path) => app.vault.adapter.list(path),
        readBinary: (path) => app.vault.adapter.readBinary(path),
        writeBinary: (path, data) => app.vault.adapter.writeBinary(path, data),
      },
      getMarkdownFiles: () => app.vault.getMarkdownFiles(),
      // M3-89：explorer 字数扫描要"全库文件"而不是"md 文件"（它自己按 extension 过滤）
      getFiles: () => app.vault.getFiles(),
      // M3-89：自动展开的可展开集合靠"全库文件夹表"
      getAllFolders: () => app.vault.getAllFolders(),
      getName: () => app.vault.getName(),
      cachedRead: (file) => app.vault.cachedRead(file),
      getAbstractFileByPath: (path) => app.vault.getAbstractFileByPath(path),
      // ── M3-16 写面：全部直通 Obsidian 原生 API，门面不自己做任何路径判断/兜底 ──
      // 不在这里加"路径白名单"：卡片工作台的写入目标是**用户指定**的位置，插件没有立场替用户筛；
      // 真正该守的是"只有用户点击才走到这里"（视图里每处都有确认框或显式按钮）。
      read: (file) => app.vault.read(file),
      create: (path, data) => app.vault.create(path, data),
      createFolder: (path) => app.vault.createFolder(path),
      modify: (file, data) => app.vault.modify(file, data),
      process: (file, fn) => app.vault.process(file, fn),
      copy: (file, newPath) => app.vault.copy(file, newPath),
      getFileByPath: (path) => app.vault.getFileByPath(path),
      trash: (file, system) => app.vault.trash(file, system),
      get configDir() {
        return app.vault.configDir;
      },
      rename: (file, newPath) => app.vault.rename(file, newPath),
      // force=true 时 Obsidian 会把文件挪进库回收站（.trash）而不是直接删，视图里传的正是 true
      delete: (file, force) => app.vault.delete(file, force),
      getAllLoadedFiles: () => app.vault.getAllLoadedFiles(),
      getRoot: () => app.vault.getRoot(),
      // 视图用 ItemView.registerEvent 登记事件，EventRef 必须原样交回去，否则卸载时退不掉
      on: (name, callback, ctx) => app.vault.on(name as Parameters<typeof app.vault.on>[0], callback as never, ctx),
      // M3-89：`ExplorerEnhance` 的 offs 全是 `() => app.vault.offref(ref)`，无判空
      offref: (ref) => app.vault.offref(ref as never),
    },
    metadataCache: {
      getFileCache: (file) => app.metadataCache.getFileCache(file),
      // `getTags` 不在 Obsidian 的公开类型里（社区常用内部 API），这里收窄成"读全库标签计数"
      getTags: () =>
        (
          app.metadataCache as unknown as { getTags?: () => Record<string, number> }
        ).getTags?.() ?? {},
      fileToLinktext: (file, sourcePath, omitMdExtension) =>
        app.metadataCache.fileToLinktext(file, sourcePath, omitMdExtension),
      on: (name, callback, ctx) =>
        (
          app.metadataCache as unknown as {
            on(event: string, cb: (...data: unknown[]) => unknown, ctx?: unknown): EventRef;
          }
        ).on(name, callback, ctx),
      // M3-89：增强的 metadataCache 订阅同样用 offref 退订
      offref: (ref) => app.metadataCache.offref(ref as never),
      // getter：每次读都取当前表（见接口处的注释）
      get resolvedLinks() {
        return (
          app.metadataCache as unknown as {
            resolvedLinks?: Record<string, Record<string, number>>;
          }
        ).resolvedLinks ?? {};
      },
      get unresolvedLinks() {
        return (
          app.metadataCache as unknown as {
            unresolvedLinks?: Record<string, Record<string, number>>;
          }
        ).unresolvedLinks ?? {};
      },
      getFirstLinkpathDest: (linkpath, sourcePath) =>
        app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath),
    },
    fileManager: {
      renameFile: (file, newPath) => app.fileManager.renameFile(file, newPath),
      processFrontMatter: (file, fn) => app.fileManager.processFrontMatter(file, fn),
      trashFile: (file) => app.fileManager.trashFile(file),
      promptForDeletion: (file) => app.fileManager.promptForDeletion(file),
    },
    workspace: {
      getActiveFile: () => app.workspace.getActiveFile(),
      // M3-77：快照后端的"等库就绪再读索引"靠这两个（见接口注释里的静默写坏索引风险）
      get layoutReady() {
        return app.workspace.layoutReady;
      },
      onLayoutReady: (callback) => {
        app.workspace.onLayoutReady(callback);
      },
      getLeaf: (newLeaf) =>
        app.workspace.getLeaf(newLeaf as Parameters<typeof app.workspace.getLeaf>[0]) as ChangelogLeafPort,
      getActiveViewOfType: (type) =>
        app.workspace.getActiveViewOfType(type as Parameters<typeof app.workspace.getActiveViewOfType>[0]),
      iterateAllLeaves: (callback) => app.workspace.iterateAllLeaves((leaf) => callback(leaf)),
      openLinkText: (linktext, sourcePath, newLeaf) => app.workspace.openLinkText(linktext, sourcePath, newLeaf),
      getLeavesOfType: (type) => app.workspace.getLeavesOfType(type) as unknown as Array<{ view: unknown }>,
      // M3-13：事件订阅与焦点切换。两者都只读/只切焦点，不碰文件。
      // `workspace.on` 在 Obsidian 里是按事件名重载的联合签名，传 `string` 过不了重载检查；
      // 这里按"注册一个任意事件"的窄形状收口，EventRef 原样交回（视图用 registerEvent 退订）。
      on: (name, callback) =>
        (
          app.workspace as unknown as {
            on(event: string, cb: (...data: unknown[]) => unknown): EventRef;
          }
        ).on(name, callback),
      // M3-89：`layout-change` / `file-open` 两条订阅在 disable 时逐条 offref
      offref: (ref) => app.workspace.offref(ref as never),
      setActiveLeaf: (leaf, opts) =>
        app.workspace.setActiveLeaf(leaf as Parameters<typeof app.workspace.setActiveLeaf>[0], opts),
      getLeftLeaf: (split) => app.workspace.getLeftLeaf(split) as unknown,
      revealLeaf: (leaf) => app.workspace.revealLeaf(leaf as Parameters<typeof app.workspace.revealLeaf>[0]),
      trigger: (name, ...data) => app.workspace.trigger(name, ...data),
      // getter：每次读都是当下的 activeLeaf，不是门面造好那一刻的快照
      get activeLeaf() {
        return app.workspace.activeLeaf;
      },
    },
  };
  // 顶层属性「白名单优先、未命中回落真 App」：
  // 字节搬迁件（如大纲收录 runtime）会把本门面当 App 传给真 Modal，而 Modal.open 依赖
  // keymap / scope 等门面未声明的顶层内部结构，缺省回落真 App 即可正常驱动；
  // 只在顶层回落，子对象（vault / workspace / metadataCache）仍走门面隔离，不扩大面。
  return new Proxy(port, {
    has(target, prop) {
      return Reflect.has(target, prop) || Reflect.has(app, prop);
    },
    get(target, prop) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop);
      return Reflect.get(app, prop, app);
    },
  }) as ChangelogAppPort;
}

/**
 * 编辑器侧注册通道（M3-48 加）。
 *
 * 为什么必须由装配根注入：CM6 扩展 / EditorSuggest / 状态栏项都靠 Plugin 生命周期注册
 * （`registerEditorExtension` / `registerEditorSuggest` / `addStatusBarItem`），而模块按纪律拿不到 App 与 Plugin。
 * 照 navigate 的先例，只给"注册动作"、不给句柄：
 *   · registerExtension：透传 Plugin.registerEditorExtension（卸载自动清理）
 *   · onEditorChange：workspace "editor-change"，回调只给 (path, cmView)，不给 Editor 句柄
 *   · onActiveLeafChange：workspace "active-leaf-change"
 *   · addStatusBarItem：Plugin.addStatusBarItem（移动端由调用方跳过）
 */
export interface ChangelogEditorPort {
  registerExtension(extension: unknown): void;
  onEditorChange(callback: (path: string, cmView: unknown) => void): void;
  onActiveLeafChange(callback: () => void): void;
  addStatusBarItem(): HTMLElement;
  /**
   * 注册一条命令（M3-50 加）。
   *
   * 为什么并到这条通道：命令与编辑器扩展同属"插件生命周期注册"，模块拿不到 Plugin；
   * 而 `editorCallback` 的 editor 由 Obsidian 在触发时传入，正好绕开"模块不许持有编辑器句柄"。
   * 通道名叫 EditorPort 是 A1-1 起步时的叫法，内容已是"插件级注册动作的唯一出口"，别再另开一条。
   *
   * 只接"能力闭环必需"的命令（跨文档基准的标记 / 重扫 / 取消）；
   * 其余 26 条旧命令仍属 B 线，等 P3 统一头部外壳时一起做。
   */
  registerCommand(command: {
    id: string;
    name: string;
    editorCallback?: (editor: unknown) => void;
    callback?: () => void;
  }): void;
  /**
   * 阅读模式渲染钩子（M3-51 加）：透传 `Plugin.registerMarkdownPostProcessor`。
   *
   * 为什么必须开：阅读视图 / 悬停预览 / 整页嵌入内部都走这条管线。缺了它，
   * `[[文件#^锚点]]` 在阅读模式下就退回 Obsidian 原生渲染——带 `!` 的嵌入会变成**块级卡片**，
   * 把段落撑开（旧插件 2026-10-12 正是为此补的这条路）。编辑器侧扩展与它是两条独立的渲染通道。
   */
  registerMarkdownPostProcessor(callback: (el: HTMLElement, ctx: unknown) => void): void;
  /**
   * 编辑器建议注册（M3-54 加）：透传 `Plugin.registerEditorSuggest`。
   *
   * 自动补全靠这一条进生命周期 —— 旧插件 `main.ts:708` 附近 `this.registerEditorSuggest(this.completionSuggest)`。
   * 少了它，`VaultCompletionSuggest` 类存在、实例也造了，但 Obsidian 根本不知道它的存在：
   * 输入时**不会触发任何补全**，也没有任何报错。这是"搬了等于没搬"的又一例。
   */
  registerEditorSuggest(suggest: unknown): void;
}

/** 仓库变动模块需要的、由装配根造好再注入的服务 */
export interface ChangelogServices {
  readonly appPort: ChangelogAppPort;
  /** M3-48：编辑器侧注册通道；缺省时编辑器侧能力一律不挂（视图侧不受影响） */
  readonly editor?: ChangelogEditorPort;
  /**
   * 插件自身标识（M3-84 增）：`copyDiagnosticsBundle` 要报 pluginId / version，
   * 搬迁件读的是 `this.manifest.id|version`，合一里没有 manifest 句柄，由装配根给两个字符串。
   * 缺省时诊断包这两栏写 unknown，不阻塞其它能力。
   */
  readonly manifest?: { readonly id: string; readonly version: string; readonly dir?: string };
}
