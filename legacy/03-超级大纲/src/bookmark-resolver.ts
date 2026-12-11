import { App, Notice, TFile } from "obsidian";
import { HeadingBookmark, BookmarkStatus, BookmarkStore, buildAncestorChain, buildContentFingerprint, computeOccurrence } from "./bookmark-store";
import { HeadingInfo } from "./types";
import { HeadingSuggester, findAnchorLine, findAnchorGlobally } from "./heading-suggester";
import { countChineseChars, countEnglishWords, uniqueWithinLineTolerance } from "./utils";
import { swallow } from './swallow'

/**
 * 软锚点重定位（P3）。
 *
 * 收藏的是"标题"，它天然不稳：会被重命名、会上下移动、会被剪切到别的文件、会被删除。
 * 本模块负责把收藏重新指向它现在的位置。
 *
 * 铁律（来自 Git rename detection 的思路）：
 *   命中 0 个 → lost（**绝不自动删**，误删不可逆）
 *   命中 1 个 → 静默跟随（能自动修好的一律不打扰用户）
 *   命中 ≥2 个 → ambiguous（**绝不瞎猜**，交给人选）
 *
 * 解析顺序（先精确后模糊，先廉价后昂贵）：
 *   1. 硬锚点 %%hd-bm:<id>%%（仅在开启 bookmarkWriteAnchor 时，且只在原文件内找）
 *   2. coreTitle 全库精确（标题没改名的情况）
 *   3. 同文件内模糊：祖先链一致 → 行号容差 ±5（标题改名的情况）
 *   4. 以上皆无 → lost
 */
/** 行号容差：标题文字改了但位置没动时，±5 行内视为"还是那一条" */
const LINE_TOLERANCE = 5;

export interface ResolveOutcome {
    status: BookmarkStatus;
    /** 解析到的目标；lost 时为 null */
    target: HeadingInfo | null;
    /** ambiguous 时供人工选择的候选 */
    candidates: HeadingInfo[];
    /** 命中来源，便于排查 */
    via: "anchor" | "core" | "ancestor" | "line" | "none";
    /** 目标当前的字数（与收藏时的 wordCount 比较得到变化量，P4） */
    wordCountNow?: number;
    /** 目标当前「自身正文」字数（不含子章节），用于收藏过长标红 */
    ownCountNow?: number;
}

/** 一次批量解析内复用的索引与正文缓存（避免 N 条书签 × M 条标题的全表扫描 / 重复读盘） */
interface ResolveCtx {
    byCore: Map<string, HeadingInfo[]>;
    fileCache: Map<string, HeadingInfo[]>;
    /** filePath -> 正文（解析期内只读一次） */
    bodyCache: Map<string, string>;
}

export interface ResolveSummary {
    total: number;
    ok: number;
    renamed: number;
    moved: number;
    ambiguous: number;
    lost: number;
    /** 实际发生字段更新的条数 */
    changed: number;
}

export class BookmarkResolver {
    constructor(
        private app: App,
        private plugin: any
    ) { }

    private get store(): BookmarkStore {
        return this.plugin.bookmarkStore as BookmarkStore;
    }

    private get index(): any {
        return this.plugin.headingIndex;
    }

    // ============================================================
    // 解析上下文：一次批量解析内复用的索引，避免每条书签都全表扫描
    // ============================================================

    private buildCtx(): ResolveCtx {
        const all: HeadingInfo[] = this.index?.getAllHeadings?.() ?? [];
        const byCore = new Map<string, HeadingInfo[]>();
        for (const h of all) {
            const arr = byCore.get(h.coreTitle);
            if (arr) arr.push(h);
            else byCore.set(h.coreTitle, [h]);
        }
        return { byCore, fileCache: new Map(), bodyCache: new Map() };
    }

    private fileHeadings(ctx: ResolveCtx, filePath: string): HeadingInfo[] {
        const cached = ctx.fileCache.get(filePath);
        if (cached) return cached;
        // headingIndex 是 any（避免与主类循环依赖），这里显式断言，
        // 否则 `any ?? []` 不会收窄类型，导致下游全部变成 undefined 联合类型。
        // 用【未过滤】大纲：重锚定要能覆盖 H4+ / 短标题的收藏，过滤口径会让它误判 lost。
        const heads = (this.index?.getFileHeadingsUnfiltered?.(filePath) ??
            this.index?.getFileHeadings?.(filePath) ??
            []) as HeadingInfo[];
        ctx.fileCache.set(filePath, heads);
        return heads;
    }

    /** 解析期内只读一次的文档正文（供字数比较，P4） */
    private async getBody(ctx: ResolveCtx, filePath: string): Promise<string | null> {
        const cached = ctx.bodyCache.get(filePath);
        if (cached !== undefined) return cached;
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) {
            ctx.bodyCache.set(filePath, "");
            return "";
        }
        try {
            const content = await this.app.vault.cachedRead(file);
            ctx.bodyCache.set(filePath, content);
            return content;
        } catch {
            ctx.bodyCache.set(filePath, "");
            return "";
        }
    }

    /** 与 store.computeWordCount 同算法，但作用在已读入的正文上，避免重复读盘 */
    private wordCountOf(body: string, startLine: number, level: number, mode: "chinese" | "english"): number {
        const lines = body.split("\n");
        let end = lines.length - 1;
        for (let i = startLine + 1; i < lines.length; i++) {
            const m = /^(#{1,6})\s/.exec(lines[i]);
            if (m && m[1].length <= level) { end = i - 1; break; }
        }
        // 跳过 Obsidian 注释行（如硬锚点 %%hd-bm:%%），否则会把标记算进"当前字数"
        // 导致开启硬锚点后增量角标凭空 +1（英文模式尤甚）。
        const seg = lines
            .slice(startLine + 1, end + 1)
            .filter((l) => !/^\s*%%/.test(l))
            .join("\n");
        return mode === "chinese" ? countChineseChars(seg) : countEnglishWords(seg);
    }

    /**
     * 与 `wordCountOf`（整节含子章节）不同，这里算的是**自身正文**：
     * 从标题下第一行到「第一个更深层级子标题」为止，没有子标题则等于整节。
     * 这正是章节健康报告 too-long 的口径——父章节挂了一堆子章节时，整节上万字但
     * 自己没写多少，用整节判会全误报，必须用自身正文。
     */
    private ownWordCountOf(body: string, startLine: number, level: number, mode: "chinese" | "english"): number {
        const lines = body.split("\n");
        let end = lines.length - 1;
        for (let i = startLine + 1; i < lines.length; i++) {
            const m = /^(#{1,6})\s/.exec(lines[i]);
            if (m && m[1].length > level) { end = i - 1; break; }
        }
        const seg = lines
            .slice(startLine + 1, end + 1)
            .filter((l) => !/^\s*%%/.test(l))
            .join("\n");
        return mode === "chinese" ? countChineseChars(seg) : countEnglishWords(seg);
    }


    // ============================================================
    // 单条解析
    // ============================================================

    async resolveOne(bm: HeadingBookmark, ctx?: ResolveCtx): Promise<ResolveOutcome> {
        const c = ctx ?? this.buildCtx();

        // ---- 1) 硬锚点（开启时才用；只在记录的文件里找，避免全库读盘）----
        if (this.plugin?.settings?.bookmarkWriteAnchor) {
            const hit = await this.findByHardAnchor(bm, c);
            if (hit) return this.withWordCount(c, { status: this.classify(bm, hit), target: hit, candidates: [], via: "anchor" });
        }

        // ---- 2) coreTitle 全库精确 ----
        const sameCore = c.byCore.get(bm.coreTitle) ?? [];
        if (sameCore.length > 0) {
            const inFile = sameCore.filter((h) => h.filePath === bm.filePath);

            if (inFile.length === 1) {
                return this.withWordCount(c, { status: this.classify(bm, inFile[0]), target: inFile[0], candidates: [], via: "core" });
            }
            if (inFile.length > 1) {
                // 同一文件里同标题出现多次：交给统一消歧（行号唯一 → 指纹唯一 → 人工）
                return this.withWordCount(c, await this.disambiguate(inFile, bm, c, "core"));
            }
            // 记录的文件里没有了 → 被剪切到别处
            if (sameCore.length === 1) {
                return this.withWordCount(c, { status: "moved", target: sameCore[0], candidates: [], via: "core" });
            }
            // 跨文件候选（记录的文件里已经没有了）不适用行号容差：
            // 两个不同文件里第 2 行恰好同标题，纯属巧合，不足以当证据。
            return this.withWordCount(c, await this.disambiguate(sameCore, bm, c, "core", false));
        }

        // ---- 2') 精确匹配的「未过滤」兜底 ----
        // 索引口径受 minTitleLength / maxHeadingLevel 约束（默认 ≥5 字、H1~H3），于是
        // **短标题**（如 4 字的"蒸汽朋克"）或 H4+ 的收藏在 byCore 里根本不存在，
        // 精确匹配必然落空、白白掉进下面的模糊匹配，再被"同文件里有别的同级标题"误判成歧义。
        // 这里只读该书签所在【一个文件】的 metadataCache（未过滤口径），代价极低，
        // 却能救回整整一类收藏——这也是 fileHeadings() 早就改用未过滤口径的同一理由。
        const inFileExact = this.fileHeadings(c, bm.filePath).filter(
            (h) => h.coreTitle === bm.coreTitle
        );
        if (inFileExact.length === 1) {
            return this.withWordCount(c, { status: this.classify(bm, inFileExact[0]), target: inFileExact[0], candidates: [], via: "core" });
        }
        if (inFileExact.length > 1) {
            return this.withWordCount(c, await this.disambiguate(inFileExact, bm, c, "core"));
        }

        // ---- 3) 同文件内模糊（标题被改名）----
        const fileHeadings = this.fileHeadings(c, bm.filePath);
        if (fileHeadings.length > 0) {
            const sameLevel = fileHeadings.filter((h) => h.level === bm.level);
            const lite = fileHeadings.map((h) => ({
                level: h.level,
                original: h.original,
                coreTitle: h.coreTitle,
                position: { startLine: h.position.startLine },
            }));

            // 3a 祖先链完全一致：整段搬家后仍能认出来。
            // ⚠️ 收藏时祖先链为空的条目（顶层 H1、或它本来就是文件开头那一条）必须**跳过这一步**：
            // 空链对同文件里所有同级标题都成立，"一致"等于没有约束，会凭空造出多个候选，
            // 把本该唯一命中的情况硬推进歧义。「蒸汽朋克」那个 case 就是这么坏掉的——
            // 同文件两个 H1、祖先链都是 []，于是两个都成了候选。
            if (bm.ancestorTitles.length > 0) {
                const ancMatches = sameLevel.filter((h) =>
                    sameStrings(buildAncestorChain(lite, h.position.startLine), bm.ancestorTitles)
                );
                if (ancMatches.length === 1) {
                    return this.withWordCount(c, { status: "renamed", target: ancMatches[0], candidates: [], via: "ancestor" });
                }
                if (ancMatches.length > 1) {
                    return this.withWordCount(c, await this.disambiguate(ancMatches, bm, c, "ancestor"));
                }
            }

            // 3b 行号容差 + 指纹：位置没动、只改了标题文字
            return this.withWordCount(c, await this.disambiguate(sameLevel, bm, c, "line"));
        }

        return this.withWordCount(c, { status: "lost", target: null, candidates: [], via: "none" });
    }

    /**
     * 多候选的**统一消歧**顺序：行号容差唯一 → 正文指纹唯一 → 交人工。
     *
     * 顺序不能再颠倒：改标题文字不会改行号，行号是"这条其实没动过"最便宜也最可靠的证据；
     * 而指纹只取正文前 200 字做 djb2、一改就全变（全有全无），撑不起第一道防线。
     * 任何一步只要不是唯一命中就继续往下走，最后一律 ambiguous——绝不瞎猜（P3 铁律）。
     */
    private async disambiguate(
        cands: HeadingInfo[],
        bm: HeadingBookmark,
        c: ResolveCtx,
        via: ResolveOutcome["via"],
        /** 候选是否都在同一文件内（跨文件时行号没有可比性，见调用处注释） */
        sameFile = true
    ): Promise<ResolveOutcome> {
        const near = sameFile ? uniqueWithinLineTolerance(cands, bm.line, LINE_TOLERANCE) : null;
        if (near) {
            return { status: this.classify(bm, near), target: near, candidates: [], via };
        }
        const pick = await this.pickByContentFingerprint(cands, bm, c);
        if (pick) {
            return { status: this.classify(bm, pick), target: pick, candidates: [], via };
        }
        return { status: "ambiguous", target: null, candidates: cands, via };
    }

    /** 给解析结果补上"当前字数"（P4 字数变化）；无目标时记为 undefined */
    private async withWordCount(ctx: ResolveCtx, base: ResolveOutcome): Promise<ResolveOutcome> {        if (!base.target) {
            base.wordCountNow = undefined;
            return base;
        }
        try {
            const body = await this.getBody(ctx, base.target.filePath);
            const mode = this.plugin?.settings?.wordCountMode ?? "chinese";
            base.wordCountNow = body ? this.wordCountOf(body, base.target.position.startLine, base.target.level, mode) : undefined;
            base.ownCountNow = body ? this.ownWordCountOf(body, base.target.position.startLine, base.target.level, mode) : undefined;
        } catch {
            base.wordCountNow = undefined;
            base.ownCountNow = undefined;
        }
        return base;
    }

    /**
     * P1 修复：contentFingerprint 此前只写不读。多候选消歧时，若恰好有 1 个候选的
     * 正文指纹与收藏时记录的一致，则返回它（调用方据此把它从 ambiguous 降级为自动绑定）；
     * 命中 0 个或多个一律返回 null，交人工处理，绝不瞎猜（遵守重锚定铁律）。
     */
    private async pickByContentFingerprint(
        cands: HeadingInfo[],
        bm: HeadingBookmark,
        ctx: ResolveCtx
    ): Promise<HeadingInfo | null> {
        if (!bm.contentFingerprint || cands.length <= 1) return null;
        let matched: HeadingInfo | null = null;
        let matchCount = 0;
        for (const h of cands) {
            try {
                const input = await this.store.collectFingerprintInput(h.filePath, h.position.startLine, h.level);
                const fp = buildContentFingerprint(input.subHeadings, input.bodyHead);
                if (fp && fp === bm.contentFingerprint) {
                    matched = h;
                    matchCount++;
                }
            } catch (e) {
              // 单条读正文失败不影响其它候选
              swallow('bookmark-resolver:silent', e)
            }
        }
        return matchCount === 1 ? matched : null;
    }

    /** moved > renamed > ok：跨文件移动优先级最高 */
    private classify(bm: HeadingBookmark, target: HeadingInfo): BookmarkStatus {
        if (target.filePath !== bm.filePath) return "moved";
        if (target.original !== bm.title) return "renamed";
        return "ok";
    }

    private async findByHardAnchor(bm: HeadingBookmark, ctx: ResolveCtx): Promise<HeadingInfo | null> {
        const file = this.app.vault.getAbstractFileByPath(bm.filePath);
        if (!(file instanceof TFile)) return null;
        try {
            const content = await this.app.vault.cachedRead(file);
            const anchorLine = findAnchorLine(content, bm.id);
            if (anchorLine < 0) return null;
            // 锚点写在标题行的下一行 → 归属标题是它上方最近的那条
            const heads = this.fileHeadings(ctx, bm.filePath);
            let best: HeadingInfo | null = null;
            for (const h of heads) {
                if (h.position.startLine <= anchorLine - 1 || h.position.startLine === anchorLine - 1) {
                    if (!best || h.position.startLine > best.position.startLine) best = h;
                }
            }
            return best;
        } catch {
            return null;
        }
    }

    // ============================================================
    // 写回
    // ============================================================

    /**
     * 把解析结果写回书签。
     * 静默执行：ok/renamed/moved 都不弹提示（能自动修好的不打扰用户）。
     * originalTitle 永远不动——失效时还能告诉用户"你当时收藏的是这个"。
     */
    applyOutcome(bm: HeadingBookmark, outcome: ResolveOutcome, ctx?: ResolveCtx): boolean {
        const c = ctx ?? this.buildCtx();
        let dirty = false;
        // 当前字数始终跟随解析结果（P4 字数变化）；失效/歧义时清空避免误导
        if (bm.wordCountNow !== outcome.wordCountNow) {
            bm.wordCountNow = outcome.wordCountNow;
            dirty = true;
        }
        // 自身正文字数（用于收藏过长标红）；与 wordCountNow 同步清空
        if (bm.ownCountNow !== outcome.ownCountNow) {
            bm.ownCountNow = outcome.ownCountNow;
            dirty = true;
        }
        if (outcome.status === "ambiguous") {
            if (bm.status !== "ambiguous") {
                bm.status = "ambiguous";
                bm.lastResolvedAt = Date.now();
                dirty = true;
            }
            return dirty;
        }
        if (outcome.status === "lost") {
            if (bm.status !== "lost") {
                bm.status = "lost";
                bm.lastResolvedAt = Date.now();
                dirty = true;
            }
            return dirty;
        }
        const t = outcome.target;
        if (!t) return dirty;

        if (bm.filePath !== t.filePath) { bm.filePath = t.filePath; dirty = true; }
        if (bm.line !== t.position.startLine) { bm.line = t.position.startLine; dirty = true; }
        if (bm.title !== t.original) { bm.title = t.original; dirty = true; }
        if (bm.coreTitle !== t.coreTitle) { bm.coreTitle = t.coreTitle; dirty = true; }
        if (bm.level !== t.level) { bm.level = t.level; dirty = true; }

        // 祖先链与出现序号随位置变化，一并刷新
        const heads = this.fileHeadings(c, t.filePath);
        if (heads.length > 0) {
            const lite = heads.map((h) => ({
                level: h.level,
                original: h.original,
                coreTitle: h.coreTitle,
                position: { startLine: h.position.startLine },
            }));
            const anc = buildAncestorChain(lite, t.position.startLine);
            if (!sameStrings(anc, bm.ancestorTitles)) { bm.ancestorTitles = anc; dirty = true; }
            const occ = computeOccurrence(lite, t.coreTitle, t.position.startLine);
            if (occ !== bm.occurrence) { bm.occurrence = occ; dirty = true; }
        }

        if (bm.status !== outcome.status) { bm.status = outcome.status; dirty = true; }
        if (dirty) {
            bm.updatedAt = Date.now();
            bm.lastResolvedAt = Date.now();
        }
        return dirty;
    }

    // ============================================================
    // 批量
    // ============================================================

    /** 解析全部（或仅某文件相关的）书签并写回。自动调用时应保持静默 */
    async resolveAll(onlyFilePath?: string): Promise<ResolveSummary> {
        if (!this.store) return this.emptySummary();
        const all = this.store.listAllBookmarks();
        if (!onlyFilePath) return this.resolveBatch(all);
        return this.resolveBatch(all.filter((b) => b.filePath === onlyFilePath));
    }

    /**
     * 文件夹被删除 / 改名后解析该目录（含子目录）下的全部书签。
     *
     * 整目录事件在 Obsidian 里只发一次 TFolder，逐文件 resolveAll(path) 调用不到任何条目，
     * 收藏会一直显示为正常（ok）—— 缺陷审查 03-1。
     */
    async resolveFolder(folderPath: string): Promise<ResolveSummary> {
        if (!this.store) return this.emptySummary();
        const prefix = `${folderPath.replace(/\/+$/, "")}/`;
        const all = this.store.listAllBookmarks();
        return this.resolveBatch(all.filter((b) => b.filePath.startsWith(prefix)));
    }

    private emptySummary(): ResolveSummary {
        return { total: 0, ok: 0, renamed: 0, moved: 0, ambiguous: 0, lost: 0, changed: 0 };
    }

    /** 一批书签共用一次上下文，避免逐条重建索引快照 */
    private async resolveBatch(targets: HeadingBookmark[]): Promise<ResolveSummary> {
        const summary = this.emptySummary();
        if (!this.store || targets.length === 0) return summary;

        const ctx = this.buildCtx();
        for (const bm of targets) {
            const outcome = await this.resolveOne(bm, ctx);
            summary.total++;
            if (outcome.status === "ok") summary.ok++;
            else if (outcome.status === "renamed") summary.renamed++;
            else if (outcome.status === "moved") summary.moved++;
            else if (outcome.status === "ambiguous") summary.ambiguous++;
            else summary.lost++;
            if (this.applyOutcome(bm, outcome, ctx)) summary.changed++;
        }
        if (summary.changed > 0) this.store.notifyChange();
        return summary;
    }

    /** 体检并提示结果（供面板按钮 / 命令调用） */
    async checkup(): Promise<ResolveSummary> {
        const s = await this.resolveAll();
        const parts: string[] = [];
        if (s.moved > 0) parts.push(`${s.moved} 条已跟随移动`);
        if (s.renamed > 0) parts.push(`${s.renamed} 条已跟随重命名`);
        if (s.ambiguous > 0) parts.push(`${s.ambiguous} 条有歧义待确认`);
        if (s.lost > 0) parts.push(`${s.lost} 条已失效`);
        new Notice(
            parts.length > 0
                ? `收藏体检：${parts.join("，")}`
                : `收藏体检：${s.total} 条全部正常`
        );
        return s;
    }

    /** 需要人工关注的条目（失效或歧义） */
    getProblematic(): HeadingBookmark[] {
        if (!this.store) return [];
        return this.store.listAllBookmarks().filter((b) => b.status === "lost" || b.status === "ambiguous");
    }

    // ============================================================
    // 人工重新链接
    // ============================================================

    /**
     * 打开标题选择器，让用户手动把失效的书签指向新位置。
     * 开启硬锚点时，会先尝试全库搜锚点（标题被剪切到别的文件也能一把找回）。
     */
    async openRelink(bm: HeadingBookmark): Promise<void> {
        // 先试硬锚点全库搜索（只在用户手动触发时做，因为它要逐个读文件）
        if (this.plugin?.settings?.bookmarkWriteAnchor) {
            const found = await findAnchorGlobally(this.app, bm.id);
            if (found) {
                const heads: HeadingInfo[] =
                    this.index?.getFileHeadingsUnfiltered?.(found.filePath) ??
                    this.index?.getFileHeadings?.(found.filePath) ??
                    [];
                const target = heads.find((h) => h.position.startLine === found.line - 1)
                    ?? nearestHeadingAbove(heads, found.line);
                if (target) {
                    await this.relinkTo(bm, target);
                    new Notice(`已按硬锚点找回：${bm.title}`);
                    return;
                }
            }
        }

        const all: HeadingInfo[] = this.index?.getAllHeadings?.() ?? [];
        if (all.length === 0) {
            new Notice("索引尚未就绪，请稍后再试");
            return;
        }
        new HeadingSuggester(this.app, all, (h) => { void this.relinkTo(bm, h); }).open();
    }

    /** 把书签重新指向指定标题，并重算指纹与字数 */
    async relinkTo(bm: HeadingBookmark, target: HeadingInfo): Promise<void> {
        bm.filePath = target.filePath;
        bm.line = target.position.startLine;
        bm.level = target.level;
        bm.title = target.original;
        bm.coreTitle = target.coreTitle;

        const heads: HeadingInfo[] =
            this.index?.getFileHeadingsUnfiltered?.(target.filePath) ??
            this.index?.getFileHeadings?.(target.filePath) ??
            [];
        const lite = heads.map((h) => ({
            level: h.level,
            original: h.original,
            coreTitle: h.coreTitle,
            position: { startLine: h.position.startLine },
        }));
        bm.ancestorTitles = buildAncestorChain(lite, target.position.startLine);
        bm.occurrence = computeOccurrence(lite, target.coreTitle, target.position.startLine);

        const fpInput = await this.store.collectFingerprintInput(target.filePath, target.position.startLine, target.level);
        bm.contentFingerprint = buildContentFingerprint(fpInput.subHeadings, fpInput.bodyHead);
        bm.wordCount = await this.store.computeWordCount(
            target.filePath,
            target.position.startLine,
            target.level,
            this.plugin?.settings?.wordCountMode ?? "chinese"
        );
        bm.status = "ok";
        bm.updatedAt = Date.now();
        bm.lastResolvedAt = Date.now();
        this.store.notifyChange();
        new Notice(`已重新链接到：${target.original}`);
    }
}

// ============================================================
// 工具
// ============================================================

function sameStrings(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

function nearestHeadingAbove(heads: HeadingInfo[], line: number): HeadingInfo | null {
    let best: HeadingInfo | null = null;
    for (const h of heads) {
        if (h.position.startLine <= line - 1) {
            if (!best || h.position.startLine > best.position.startLine) best = h;
        }
    }
    return best;
}
