/**
 * 悬浮大纲（Floating TOC）的**纯逻辑层** —— 零 Obsidian 运行时依赖，可直接单测。
 *
 * 分工约定（与 floating-toc-view.ts 的边界）：
 * - 本文件只做「算」：解析、构树、判定、算宽度算进度、解析时间标记、文本匹配。
 * - 本文件不做「碰 DOM」：不读 scrollTop、不查元素、不写文件。
 * 这样切分的原因是本插件单测只覆盖零 Obsidian 依赖的纯函数（见 tests/index.ts 头注释），
 * 逻辑放这里才能被 `npm test` 保护起来；DOM/滚动那部分只能靠真机验证。
 *
 * ⚠️ 标题数据源必须是 `app.metadataCache.getFileCache(file).headings`，
 *    **不要**用 `headingIndex.getFileHeadings()` —— 那是「重复检测口径」
 *    （受 min/maxHeadingLevel、minTitleLength、忽略规则过滤），会漏掉 H4+ 与短标题。
 */

// ===== 时间标记（%%ht:...%%）常量 =====

/** 时间标记前缀。放在标题**下一行**，不污染标题行本身。 */
export const TIME_TAG_PREFIX = "%%ht:";
/** 时间标记后缀。 */
export const TIME_TAG_SUFFIX = "%%";
/** 判定某行是否为时间标记行 */
export const TIME_TAG_RE = /^%%ht:[\s\S]*%%$/;

/** 批量替换/跨文件替换的**默认保护项**（会写进 settings.replaceExclusions 默认值）。
 *  ⚠️ data.json 优先级高于 DEFAULT_SETTINGS，老用户需在设置里手动补这一行（设置页提供一键补上）。 */
export const TIME_TAG_EXCLUSION = "line:%%ht:";

// ===== 类型 =====

/** 原始标题（对应 metadataCache 的 HeadingCache，本模块只取需要的三个字段） */
export interface RawHeading {
    heading: string;
    level: number;
    /** 0-based 行号 */
    line: number;
}

/** 构树后的一个目录条目 */
export interface FtocNode {
    /** 在扁平列表中的序号（点击跳转时作为阅读视图的兜底定位依据） */
    index: number;
    /** 已剥离 markdown 语法的显示文本 */
    text: string;
    /** 原始标题文本（复制 TOC 时用） */
    raw: string;
    /** 标题层级 1~6（原始值） */
    level: number;
    /** 相对缩进深度：以本篇最浅层级为 0，向上每升一级 +1 */
    depth: number;
    /** 0-based 行号；**条目主键必须用它而不是标题**（同文档可有同名标题） */
    line: number;
    /** 是否有子级（决定是否画折叠箭头） */
    hasChildren: boolean;
    /** 折叠状态由调用方维护，此处只标记「应该被隐藏」 */
    collapsedHidden: boolean;
}

/** 时间标记解析结果 */
export interface TimeTagInfo {
    /** 起始年（负数 = 公元前）；无法解析为数字时 undefined */
    start?: number;
    /** 结束年（时间范围）；单点时 undefined */
    end?: number;
    /** 精度：年 / 年月 / 年月日 / 文字时期（清初、19世纪）/ 无法识别 */
    precision: "year" | "month" | "day" | "period" | "unknown";
    /** 自由标签（时间之后的部分） */
    label: string;
    /** 时间部分的**原文**（不含自由标签），如 `2026-05`、`公元前221`。
     *  单独留一份是为了无损回填：只靠 start/end 无法还原 `2026-05`（月被 end 吃掉了）。 */
    head: string;
    /** 完整原文（回填编辑框用） */
    raw: string;
}

// ===== 文本处理 =====

/**
 * 剥离标题里的 markdown 行内语法，只留可读文本。
 *
 * 抄自参考插件 floating-toc 的 removeMarkdownSyntax，但去掉了 `#` 前缀剥离
 * （我们拿到的 HeadingCache.heading 本来就不含 `#`，留着反而会误伤以 `#` 开头的真标题）。
 */
export function stripInlineMarkdown(text: string): string {
    let t = text ?? "";
    t = t.replace(/\*\*(.*?)\*\*/g, "$1").replace(/__(.*?)__/g, "$1");
    t = t.replace(/\*(.*?)\*/g, "$1").replace(/_(.*?)_/g, "$1");
    t = t.replace(/`([^`]+)`/g, "$1").replace(/~~(.*?)~~/g, "$1");
    t = t.replace(/==(.*?)==/g, "$1");
    t = t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"); // 图片 alt 也会被截断，但标题里极少出现
    t = t.replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, "$1");
    t = t.replace(/<\/?[^>]+>/g, "");
    return t.trim();
}

// ===== 构树 =====

/**
 * 把扁平的标题列表转成带缩进深度与子级标记的条目列表。
 *
 * 缩进以「本篇最浅层级」为 0（相对缩进），而不是直接用 level-1：
 * 一篇只有 H2/H3 的笔记不该整体空两格（outline-toc.ts 的 buildTocLines 同此思路）。
 *
 * @param headings  原始标题（已按行号升序）
 * @param maxLevel  收录的最深层级 1~6，超出部分丢弃
 * @param collapsed 折叠状态键集合，键为 `${level}::${text}`（同标题同层级视为同一节点）
 */
export function buildTocTree(
    headings: RawHeading[],
    maxLevel: number,
    collapsed?: ReadonlySet<string>
): FtocNode[] {
    const clamped = Math.min(6, Math.max(1, Math.floor(maxLevel) || 1));
    const src = (headings ?? [])
        .filter((h) => h && h.level >= 1 && h.level <= clamped && h.line >= 0)
        .slice()
        .sort((a, b) => a.line - b.line);
    if (src.length === 0) return [];

    // 同一行只保留一条（metadataCache 偶发重复时不去重会画出两条一样的条目）
    const dedup: RawHeading[] = [];
    for (const h of src) {
        if (dedup.length > 0 && dedup[dedup.length - 1].line === h.line) continue;
        dedup.push(h);
    }

    let base = 6;
    for (const h of dedup) if (h.level < base) base = h.level;

    // 先算「谁有子级」：下一个更深层的标题就是它的子级
    const hasChild = new Array<boolean>(dedup.length).fill(false);
    for (let i = 0; i < dedup.length; i++) {
        for (let j = i + 1; j < dedup.length; j++) {
            if (dedup[j].level > dedup[i].level) {
                hasChild[i] = true;
                break;
            }
            if (dedup[j].level <= dedup[i].level) break;
        }
    }

    // 再算「被折叠隐藏」：**必须从前往后扫**维护"当前路径上的祖先栈"。
    // 反向扫是错的 —— 反向时"祖先"还没被遇到，会把祖先自己判成被后代折叠（实测会把
    // 顶层 H1 标成隐藏，整条目录只剩最后一项可见）。
    type Frame = { level: number; key: string };
    const stack: Frame[] = [];
    const hidden = new Array<boolean>(dedup.length).fill(false);
    for (let i = 0; i < dedup.length; i++) {
        const h = dedup[i];
        // 弹出所有 >= 当前层级的栈顶：它们已不是祖先（同级兄弟或更高级）
        while (stack.length > 0 && stack[stack.length - 1].level >= h.level) stack.pop();
        // 栈里剩下的全是真祖先，其中任一被折叠 → 本条隐藏
        hidden[i] = stack.some((n) => collapsed?.has(n.key) === true);
        const key = `${h.level}::${stripInlineMarkdown(h.heading)}`;
        // 只有「有子级」的标题才可能成为祖先
        if (hasChild[i]) stack.push({ level: h.level, key });
    }

    return dedup.map((h, i) => ({
        index: i,
        text: stripInlineMarkdown(h.heading),
        raw: h.heading,
        level: h.level,
        depth: Math.max(0, h.level - base),
        line: h.line,
        hasChildren: hasChild[i],
        collapsedHidden: hidden[i],
    }));
}

/**
 * 每个节点的子级计数：`direct` = 直接下一层有几个，`total` = 全部后代有几个。
 *
 * 用途：条目上显示 `(直接/全部)` 徽标（用户 2026-10-05 要求），折叠前就知道这一节能收起多少。
 * 实现用**祖先栈**一次遍历 O(n)：遇到深度不比自己深的就把栈弹空，剩下的栈顶即"最近的祖先"。
 */
export function countDescendants(
    nodes: readonly Pick<FtocNode, "depth">[]
): { direct: number; total: number }[] {
    const n = nodes.length;
    const res = Array.from({ length: n }, () => ({ direct: 0, total: 0 }));
    const stack: number[] = [];
    for (let i = 0; i < n; i++) {
        const d = nodes[i].depth;
        while (stack.length > 0 && nodes[stack[stack.length - 1]].depth >= d) stack.pop();
        const parent = stack.length > 0 ? stack[stack.length - 1] : -1;
        if (parent >= 0) {
            // ⚠️ total 必须给**所有祖先**各 +1（不只是直接父级）—— 初版只加了父级，
            // 于是"全部后代数"退化成"直接子级数"，被单元测试当场抓住（2026-10-05）。
            // 深度 ≤ 6（H1~H6），这个内层循环可忽略，整体仍是 O(n)。
            for (let k = 0; k < stack.length; k++) res[stack[k]].total++;
            if (nodes[parent].depth === d - 1) res[parent].direct++;
        }
        stack.push(i);
    }
    return res;
}

/** 折叠状态键（与 buildTocTree 的约定一致） */
export function collapseKey(node: Pick<FtocNode, "level" | "text">): string {
    return `${node.level}::${node.text}`;
}

/**
 * 悬浮目录结构签名（BUG-01 修复，2026-11-28）。
 *
 * 原签名只有 depth|level|text|hasChildren —— 只改正文不改标题时签名不变，
 * reload() 跳过重算，字数占比 / 空节 / 章节评分静默用旧数据。
 * 这里补两个**零额外 IO**的维度：
 *  - 每个标题的 `line`（正文插入导致行位移）
 *  - 文件字节数 `fileSize`（标题全不变但正文增删）
 * 两者都来自 metadataCache 的 headings 与 file.stat，不读盘。
 */
export function buildTocSignature(
    nodes: ReadonlyArray<Pick<FtocNode, "depth" | "level" | "text" | "hasChildren" | "line">>,
    fileSize: number,
): string {
    const head = nodes
        .map((n) => `${n.depth}|${n.level}|${n.text}|${n.hasChildren ? 1 : 0}|${n.line}`)
        .join("\n");
    return `${head}\n#size:${fileSize}`;
}

// ===== 尺寸计算 =====

/**
 * 指示条宽度阶梯（px）：深度越深、条越短，形成"导轨"感。
 * 参考 next-toc 的做法（2.25rem 起逐级递减），这里用固定 px 便于精确控制。
 */
/**
 * 导轨条**厚度**的五档阶梯（px）：宽 = 层级（indicatorWidth）、厚 = 篇幅，两个维度各管一件事。
 * 下限保证"看得见"、上限保证"不变成胖柱"（用户 2026-10-05 的约束），
 * 五档与水墨设计语言的「五墨」(`--ftoc-ink-1..5`) 同构。
 */
export const THICKNESS_TIERS = [2.5, 3.2, 3.9, 4.6, 5.3];

/**
 * 厚度分档上下文：由全篇各节字数算出四条分位阈值（P20/P40/P60/P80），供 O(1) 取档。
 *
 * ⚠️ 为什么不再"除以全篇最长节"（2026-10-05 初版做法，2026-10-06 用户报「横条厚度分级
 * 感觉没有很大变化」）：最长节常常是**离群值** —— 长篇笔记里某一节 8 千字、其余 300~800 字，
 * 占比全挤在 0.03~0.1，平方根压缩后**全篇只差 0.1~0.3px**，肉眼等于没有分级
 * （测试库实测：某篇 7 个"档"只差 0.1px）。改成分位分档后与最长节解耦：
 * 真正的长节照样顶格，短节也各拿各的档，级差固定 0.7px（肉眼可辨）。
 *
 * `uniform`：全篇各节长度几乎一样时不**凭空造差异**，一律中档 ——
 * 书目类笔记常常每节只有一两行，这时"看不出分级"本来就是对的。
 */
/**
 * 厚度映射**五档**（设置项 `floatingTocBarThickness`；2026-10-06 三档可选，2026-10-11 扩到五档）：
 *   · uniform  【绝对值·等厚】所有横条一样厚（固定 3.9px，最安静，只靠"宽度=层级"读结构）
 *   · subtle   【相对值·细微】按**本文档最长节**平方根压缩（2~5px），差异细腻、能看趋势但不抢眼
 *   · distinct 【相对值·明显】篇内五档分位阶梯（2.5~5.3px，级差固定 0.7px），扫一眼分出重头戏
 *   · absolute 【绝对值·三档】按**绝对字数阈值**分超短/正常/超长（2 / 3.9 / 7.8px），跨文档可比【默认】
 *   · mixed    【混合】超短/超长按绝对推到两端，正常段内仍按篇内分位细分（2 / 3 / 3.9 / 4.8 / 7.8px）
 *
 * 「相对值」= 按本文档内的排名/最长节（篇内可比、跨篇不一定）；「绝对值」= 固定字数阈值（跨篇可比）。
 * 绝对/混合档**不参与**「全篇差不多长就压成中档」的降级（全篇超短就该整条都细，这才叫绝对判断）。
 */
export type BarThicknessMode = "uniform" | "subtle" | "distinct" | "absolute" | "mixed";

/**
 * 绝对档的厚度常量，锚定「等厚」档中档 3.9px：超短 = ÷2、超长 = ×2。
 * 两条硬约束：超长 ≤ ~8px（再粗就压过 28px 最大条宽、变「胖柱」，用户 2026-10-05 反对）；
 * 超短 ≥ 2px（再细看不见）。k=2 正好卡住两端。
 */
export const ABS_NORMAL = THICKNESS_TIERS[2];
export const ABS_THIN = 2;
export const ABS_THICK = Math.round(THICKNESS_TIERS[2] * 2 * 10) / 10;
/** `mixed` 正常段的三档（低/中/高），围绕中档 3.9 对称。 */
export const MIX_TIERS = [3, 3.9, 4.8];

export interface ThicknessContext {
	mode: BarThicknessMode;
	cuts: [number, number, number, number];
	uniform: boolean;
	/** 最长一节的字数：「细微」档（除以最长节）要用 */
	max: number;
	/** 绝对阈值（`absolute` / `mixed` 用）：字数 < shortLimit = 超短、> longLimit = 超长 */
	shortLimit: number;
	longLimit: number;
	/** `mixed` 正常段（shortLimit..longLimit）内的两个分位切点（低/中/高） */
	normalCuts: [number, number];
}

const TIER_QUANTILES = [0.2, 0.4, 0.6, 0.8];

export function computeThicknessContext(
	allChars: number[],
	mode: BarThicknessMode = "distinct",
	opts: { shortLimit?: number; longLimit?: number } = {}
): ThicknessContext {
	const shortLimit =
		Number.isFinite(opts.shortLimit) && (opts.shortLimit as number) > 0
			? (opts.shortLimit as number)
			: 500;
	const longLimit =
		Number.isFinite(opts.longLimit) && (opts.longLimit as number) > 0
			? (opts.longLimit as number)
			: 7000;
	const vals = (allChars ?? [])
		.filter((n) => Number.isFinite(n) && n > 0)
		.sort((a, b) => a - b);
	const max = vals.length ? vals[vals.length - 1] : 0;
	const base = {
		cuts: [0, 0, 0, 0] as [number, number, number, number],
		max,
		shortLimit,
		longLimit,
	};

	// 绝对 / 混合：**不参与**「全篇差不多长就压成中档」的相对降级 ——
	// 全篇都超短就该整条都细、全篇都超长就该整条都粗，这才符合"绝对判断"。
	if (mode === "absolute" || mode === "mixed") {
		const mid = vals.filter((v) => v >= shortLimit && v <= longLimit);
		let normalCuts: [number, number] = [0, 0];
		if (mid.length >= 3) {
			const atMid = (p: number): number =>
				mid[Math.min(mid.length - 1, Math.floor(p * (mid.length - 1)))];
			normalCuts = [atMid(1 / 3), atMid(2 / 3)];
		} else if (mid.length > 0) {
			normalCuts = [mid[0], mid[mid.length - 1]];
		}
		return { mode, ...base, uniform: false, normalCuts };
	}

	// 少于 3 节：没有"分布"可言 → 一律中档
	if (mode === "uniform" || vals.length < 3) {
		return { mode, ...base, uniform: true, normalCuts: [0, 0] };
	}
	const at = (p: number): number =>
		vals[Math.min(vals.length - 1, Math.floor(p * (vals.length - 1)))];
	const median = at(0.5);
	// 最长节与中位数差不到 25% → 判定"本来就没差别"（两档都统一取中档，不凭空造差异）
	const uniform = median > 0 && vals[vals.length - 1] <= median * 1.25;
	return {
		mode,
		...base,
		cuts: TIER_QUANTILES.map(at) as [number, number, number, number],
		uniform,
		normalCuts: [0, 0],
	};
}

/**
 * 「细微」档：按最长节平方根压缩（旧做法）。
 * 差异细腻而不断档 —— 代价是遇到"一节独大"的文档时中段会被压平（这正是「明显」档存在的理由）。
 */
function subtleThickness(chars: number, maxChars: number): number {
	const MIN = 2;
	const MAX = 5;
	if (!Number.isFinite(chars) || !Number.isFinite(maxChars) || maxChars <= 0) return MIN;
	const ratio = Math.min(1, Math.max(0, chars / maxChars));
	return Math.round((MIN + (MAX - MIN) * Math.sqrt(ratio)) * 10) / 10;
}

/** 某节字数 → 厚度（px）。阈值事先算好，这里只做比较，O(1)。 */
export function barThickness(chars: number, ctx: ThicknessContext): number {
	// 绝对 / 混合：按**绝对字数阈值**分档（跨文档可比），不看篇内相对排名
	if (ctx.mode === "absolute" || ctx.mode === "mixed") {
		const n = Number.isFinite(chars) ? chars : 0;
		if (n > ctx.longLimit) return ABS_THICK; // 超长 → 顶格
		if (n < ctx.shortLimit) return ABS_THIN; // 超短 → 最细
		if (ctx.mode === "absolute") return ABS_NORMAL;
		// 混合：正常段内部仍按篇内分位细分低/中/高
		const [c1, c2] = ctx.normalCuts;
		if (c2 > c1 && n > c2) return MIX_TIERS[2];
		if (c2 > c1 && n > c1) return MIX_TIERS[1];
		return c2 > c1 ? MIX_TIERS[0] : ABS_NORMAL;
	}
	if (ctx.mode === "uniform" || ctx.uniform) return THICKNESS_TIERS[2];
	if (ctx.mode === "subtle") return subtleThickness(chars, ctx.max);
	if (!Number.isFinite(chars) || chars <= 0) return THICKNESS_TIERS[0];
	let i = 0;
	while (i < ctx.cuts.length && chars > ctx.cuts[i]) i++;
	return THICKNESS_TIERS[i];
}

export function indicatorWidth(depth: number): number {
    // ⚠️ 2026-10-03 第三次实测后的关键修正：**上限必须小**。
    //
    // 量过参考插件：floating-toc 的横条 `width: 2rem` = 32px，
    // next-toc 最长 2.25rem = 36px、最短 0.5rem = 8px。
    // 而 Obsidian 正文有行宽上限（--file-line-width），右侧本就有一段留白 ——
    // 参考插件那 20~32px 正好落在留白里，所以**完全不遮挡文字**。
    //
    // 我一度把上限做到 54px（还想"更长更清楚"），加上内边距总宽 70px，
    // 超出留白 → 直接压在正文上。用户原话："你没发现我的文档右侧有很多文字被你遮挡了吗"。
    //
    // 现在回到参考量级：上限 28px，级差仍保持 ≥4px 让层级可辨。
    const table = [28, 23, 18, 14, 10, 6];
    const d = Math.min(table.length - 1, Math.max(0, Math.floor(depth) || 0));
    return table[d];
}

/**
 * 估算目录需要的文字宽度（rem），用于让浮层宽度贴合实际内容。
 * 中文按 1 个单位、英文/数字按 0.6 个单位（抄 floating-toc 的加权法），
 * 返回值会被 cap（默认 18rem）夹紧。
 */
export function estimateContentWidthRem(texts: string[], cap = 18): number {
    let max = 0;
    for (const raw of texts ?? []) {
        let units = 0;
        for (const ch of raw ?? "") units += /[\u4e00-\u9fa5]/.test(ch) ? 1 : 0.6;
        if (units > max) max = units;
    }
    return Math.min(cap, Math.ceil(max * 1.2) + 2);
}

/** 展开宽度夹紧范围（rem）——自适应与拖拽共用同一套上下限。 */
export const FTOC_MIN_W = 10;
export const FTOC_MAX_W = 30;

/**
 * 条目内除标题文字外的**固定占位**（rem）：层级导轨条（H1 就有 28px ≈ 2rem）、
 * `H1` 胶囊、折叠/更多按钮、行内边距。
 *
 * ⚠️ 2026-10-11 血案：`estimateContentWidthRem` 只算标题文字，短标题（如「罗马秦汉」4 字）
 * 估出 7rem；再减去上面的固定占位，文字列只剩一两个字宽，配上 `.ftoc-text` 的
 * `overflow-wrap: anywhere` → 面板里**一字一行**竖排。故自适应必须把占位余量算进去。
 */
export const FTOC_CHROME_REM = 5;

/**
 * 自适应展开宽度：估文字宽 + 固定占位，再夹在 [FTOC_MIN_W, FTOC_MAX_W]。
 * 短标题也不会窄到逐字换行（下限即"再短也放得下几个字"）。
 */
export function autoWidthRem(texts: string[], cap = 18): number {
    const w = estimateContentWidthRem(texts, cap) + FTOC_CHROME_REM;
    return Math.min(FTOC_MAX_W, Math.max(FTOC_MIN_W, w));
}

/** 阅读进度百分比 0~100（不可滚动时返回 0） */
export function computeProgress(
    scrollTop: number,
    scrollHeight: number,
    clientHeight: number
): number {
    const c = scrollHeight - clientHeight;
    if (!Number.isFinite(c) || c <= 0) return 0;
    const pct = (scrollTop / c) * 100;
    return Math.min(100, Math.max(0, pct));
}

// ===== 当前位置判定 =====

/**
 * 编辑模式：取「行号 ≤ 光标行」的最后一条标题（即光标所在的小节）。
 * 零成本，直接对 metadataCache 的行号做比较，不需要 DOM。
 * @returns 索引；没有则 -1
 */
export function pickActiveIndexByLine(headings: RawHeading[], cursorLine: number): number {
    if (!headings || headings.length === 0 || cursorLine < 0) return -1;
    let idx = -1;
    for (let i = 0; i < headings.length; i++) {
        const h = headings[i];
        if (h.line <= cursorLine) idx = i;
        else break; // 必须按行号升序（buildTocTree 已保证调用方排序）
    }
    return idx;
}

/**
 * 阅读模式：按各标题元素相对视口的纵向位置判定当前项。
 *
 * 为什么不抄 next-toc 的做法：它拿**像素** getScroll() 和**行号** position.start.line
 * 直接二分比较，渲染高度 ≠ 行数，长行文档里误差明显。这里改用元素 rect，
 * 取「最后一个顶边进入视口上沿容差内」的标题，符合"滚到这里就高亮这一节"的直觉。
 *
 * @param tops        与 headings 同序的各标题元素 top（px，视口坐标）
 * @param viewportTop 视口上沿（px）
 * @param tolerance   容差（px）：标题顶边落在视口上沿之下 tolerance 以内也算"已进入"
 * @returns 索引；一个都没进入时返回 0（视口还在首节之前）
 */
export function pickActiveIndexByTops(
    tops: Array<number | null>,
    viewportTop: number,
    tolerance = 24
): number {
    if (!tops || tops.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < tops.length; i++) {
        const t = tops[i];
        if (t == null) continue;
        if (t <= viewportTop + tolerance) idx = i;
        else break;
    }
    return idx === -1 ? 0 : idx;
}

// ===== 时间标记 =====

/** 解析时间文本，如 `1368-1420` / `2026-05` / `公元前221` / `清初`。
 *  解析不出来就返回 `precision:"unknown"`，**绝不猜、绝不编**。 */
export function parseTimeTag(raw: string): TimeTagInfo {
    const text = (raw ?? "").trim();
    if (!text) return { precision: "unknown", label: "", head: "", raw: "" };

    // 时间段与自由标签以第一个空白分隔（时间部分本身不含空格）
    const sp = text.indexOf(" ");
    const head = sp < 0 ? text : text.slice(0, sp);
    const label = sp < 0 ? "" : text.slice(sp + 1).trim();

    // 纪元前缀：必须「前缀 + 紧跟数字」，否则「后勤」这类词会被误当公元前
    let body = head;
    let negative = false;
    const bc = /^(?:公元前|前|B\.?C\.?)(?=\d)/i.exec(body);
    if (bc) {
        negative = true;
        body = body.slice(bc[0].length);
    } else {
        const ad = /^(?:公元|后)(?=\d)/.exec(body);
        if (ad) body = body.slice(ad[0].length);
    }
    if (body === "") {
        return { precision: "period", label, head, raw: text };
    }

    // 范围分隔符：- ~ — – 至 到
    const parts = body
        .split(/\s*[-~—–]|至|到\s*/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

    const nums = parts.map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : NaN));

    // 全不是数字（如「清初」「19世纪」）→ 文字时期，只显示不参与排序
    if (nums.length === 0 || nums.some((n) => !Number.isFinite(n))) {
        return { precision: "period", label, head, raw: text };
    }

    const sign = negative ? -1 : 1;

    // 3 段 → 年月日（如 2026-05-05 / 2026年5月5日）
    if (nums.length >= 3) {
        return { start: sign * nums[0], end: sign * nums[2], precision: "day", label, head, raw: text };
    }
    // 2 段且第一段是 4 位、第二段 1~2 位 → 年月（如 2026-05）
    if (nums.length === 2 && String(parts[0]).length === 4 && String(parts[1]).length <= 2) {
        return { start: sign * nums[0], end: sign * nums[0], precision: "month", label, head, raw: text };
    }
    // 2 段且都是 4 位 → 年代范围（如 1368-1420）
    if (nums.length === 2) {
        return { start: sign * nums[0], end: sign * nums[1], precision: "year", label, head, raw: text };
    }
    // 单段：4 位以上按年，1~2 位（如「05」）精度不足以排序，按文字时期处理
    const only = sign * nums[0];
    const p = String(parts[0]).length <= 2 ? "period" : "year";
    return { start: only, end: only, precision: p as TimeTagInfo["precision"], label, head, raw: text };
}

/** 由解析结果拼回标记行内容（不含 `%%ht:` 与 `%%`）。空信息返回空串。
 *
 *  ⚠️ 优先用 `head`（时间部分原文）而不是 start/end 拼：只靠 start/end 会把
 *  `2026-05` 还原成 `2026`（月被 end 吃掉），编辑框回填后数据就丢了。
 *  head 为空时才退化到 start/end 拼接（供程序化生成时使用）。 */
export function buildTimeTagText(info: TimeTagInfo): string {
    const label = (info.label ?? "").trim();
    let head = (info.head ?? "").trim();
    if (!head && info.start != null) {
        head = String(info.start);
        if (info.end != null && info.end !== info.start) head += `-${info.end}`;
    }
    if (!head && !label) return "";
    return label ? `${head} ${label}`.trim() : head;
}

/** 生成完整标记行，如 `%%ht:1368-1420 清初%%` */
export function makeTimeTagLine(text: string): string {
    return TIME_TAG_PREFIX + (text ?? "").trim() + TIME_TAG_SUFFIX;
}

/** 该行是否为时间标记行 */
export function isTimeTagLine(line: string): boolean {
    return TIME_TAG_RE.test((line ?? "").trim());
}

/**
 * 读某个标题下方的时间标记内容。
 * @returns 标记内文本；没有则 null
 */
export function readTimeTagAt(lines: string[], headingLine: number): string | null {
    if (!lines || headingLine < 0 || headingLine >= lines.length) return null;
    const nxt = lines[headingLine + 1];
    if (typeof nxt !== "string") return null;
    const t = nxt.trim();
    if (!isTimeTagLine(t)) return null;
    return t.slice(TIME_TAG_PREFIX.length, t.length - TIME_TAG_SUFFIX.length);
}

/**
 * 在标题下方写入/更新时间标记行（纯函数，就地复制数组后改）。
 *
 * ⚠️ 关键不变式：**标记永远插在标题下一行，绝不写进标题行**。
 * 标题行被污染会直接改变重复检测的核心标题（utils.ts 的 normalize 会把
 * `（1368-1420）` 里的标点全换成空格，导致「该判重复的判不出」），
 * 而 `%%` 注释在阅读视图不可见、不参与标题索引与链接健康度。
 *
 * @returns 新数组 + 是否真的改动（未改动时 lines 原样返回，便于调用方跳过写盘）
 */
export function writeTimeTagAt(
    lines: string[],
    headingLine: number,
    text: string
): { lines: string[]; changed: boolean } {
    const out = lines.slice();
    const value = (text ?? "").trim();
    const at = headingLine + 1;
    const existing = readTimeTagAt(out, headingLine);

    if (!value) {
        if (existing == null) return { lines, changed: false };
        out.splice(at, 1);
        return { lines: out, changed: true };
    }
    const marker = makeTimeTagLine(value);
    if (existing != null) {
        if (out[at] === marker) return { lines, changed: false };
        out[at] = marker;
        return { lines: out, changed: true };
    }
    if (at <= out.length) out.splice(at, 0, marker);
    else return { lines, changed: false };
    return { lines: out, changed: true };
}

/**
 * 找出所有「孤儿」时间标记行：标记行的上一行不是标题行。
 * 产生原因：用户删掉了标题，标记行留在原地。
 * @returns 孤儿行的行号数组（升序）
 */
export function findOrphanTimeTagLines(lines: string[]): number[] {
    const out: number[] = [];
    for (let i = 0; i < (lines?.length ?? 0); i++) {
        if (!isTimeTagLine(lines[i])) continue;
        const prev = i > 0 ? lines[i - 1].trim() : "";
        if (!/^#{1,6}\s/.test(prev)) out.push(i);
    }
    return out;
}

/** 批量删除指定行（返回新数组） */
export function removeLinesAt(lines: string[], targets: number[]): string[] {
    if (!targets || targets.length === 0) return lines;
    const kill = new Set(targets);
    return lines.filter((_, i) => !kill.has(i));
}

// ===== 搜索（模糊子序列匹配）=====

/**
 * 子序列模糊匹配（抄 floating-toc 的实现思路）：`清末` 能匹配 `清末地理学`，
 * `gmw` 能匹配 `关于明清的文献`。
 */
export function fuzzyMatch(query: string, target: string): boolean {
    const q = (query ?? "").trim().toLowerCase();
    const t = (target ?? "").toLowerCase();
    if (!q) return false;
    if (t.includes(q)) return true;
    let i = 0;
    for (const ch of t) {
        if (ch === q[i]) i++;
        if (i === q.length) return true;
    }
    return false;
}

// ===== 跟随滚动 =====

/**
 * 计算跟随滚动目标：把目标条目移到容器可视区的中间。
 * @param scrollTop   当前滚动位置
 * @param clientHeight 容器可视高度
 * @param targetTop   目标条目相对容器的 offsetTop
 * @param targetHeight 目标条目高度
 */
export function computeFollowScrollTop(
    scrollTop: number,
    clientHeight: number,
    targetTop: number,
    targetHeight: number
): number {
    const delta = targetTop - (clientHeight - targetHeight) / 2 - scrollTop;
    if (delta === 0) return scrollTop;
    return Math.max(0, scrollTop + delta);
}

// ===== 整节内容（复制用）=====

/**
 * 按**本节篇幅**算出横条之后的间距：内容越长间距越大，一眼看出文档疏密。
 *
 * 两种做法的取舍（本函数选的是 A）：
 *   A. **密度加权** —— gap = 基础间距 + 按篇幅给的额外间距（本函数）。
 *      · 优点：短节也有下限（不会"几乎贴在一起"），长节也不会把整列撑爆；
 *              不依赖渲染高度，编辑/阅读两种模式表现一致。
 *      · 缺点：只是"密度感"，横条位置**不精确对应**滚动位置。
 *   B. **精确 minimap 映射** —— 间距严格 ∝ 该节占全篇的比例，位置对应滚动条。
 *      · 优点：像 VS Code minimap，位置就是真实位置。
 *      · 缺点：① 单节极长时间距失控，必须做归一化，而归一化后"每一行多少像素"会被压掉；
 *              ② 编辑模式按行数、阅读模式按渲染高度，两者不一致会导致位置漂移。
 *              ③ 折叠隐藏的节会破坏映射。
 *      代价明显更高，留作后续独立功能。
 *
 * @param sectionLines 本节占用的行数（0 或未知时按最短处理）
 * @returns 该条横条**之后**的间距（px）
 */
export function barGap(sectionLines: number): number {
    const base = 8; // 下限：再小就"几乎贴在一起"（用户实测反馈过）
    const max = 30; // 上限：防止某一节把整列撑爆
    const longAt = 200; // 达到这么多行就按"最长"处理
    // 用 log1p 而不是线性：让短节之间也有可辨的差别（5 行和 20 行不能一样），
    // 同时避免 300 行的节直接吃掉全部额外空间。
    const t = Math.log1p(Math.max(0, Number(sectionLines) || 0)) / Math.log1p(longAt);
    const clamped = Math.min(1, Math.max(0, t));
    return Math.round(Math.min(max, Math.max(base, base + clamped * (max - base))));
}

/**
 * 视口探测点：从滚动容器顶部往下多少像素，作为"读者正在看哪一行"的取样位置。
 *
 * 为什么不用正顶部：刚把一个标题滚出屏幕顶部时就立刻切换高亮，视觉上很跳；
 * 取上部约 28% 更贴近"视线落点"（编辑器大纲类功能的通行做法）。
 * 下限 60px 防止在很矮的窗口里取样点落进标题自己的行内。
 */
export function scrollProbeOffset(clientHeight: number): number {
    const h = Number.isFinite(clientHeight) ? clientHeight : 0;
    return Math.max(60, h * 0.28);
}

/**
 * 某一节正文的**结束行**（不含）：下一个同级或更高级标题的行号。
 *
 * 边界必须是 `level <= startLevel` 而不是 `level === startLevel`：
 * 后者在「最后一个子级之后没有同级」时会一路找不到、返回 -1（到文末），
 * 于是把后面几个更高级的章节整段吞进这一节。
 * 例：结构 H1(a) → H3(b) → H2(c)，求 b 那一节的结束行时
 *     `==` 找不到下一个 H3 → 返回 -1；`<=` 则正确命中 c(H2)。
 *
 * @returns 结束行号；没有下一节时返回 -1（表示到文末）
 */
export function sectionEndLine(
    startLine: number,
    startLevel: number,
    nodes: ReadonlyArray<{ line: number; level: number }>
): number {
    for (const n of nodes) {
        if (n.line > startLine && n.level <= startLevel) return n.line;
    }
    return -1;
}

/**
 * 取出「从 startLine 起、到 endLine 前（不含）」的整节原文。
 *
 * @param endLine 结束行（不含）；传 -1 表示到文末
 *
 * 切到下一个标题时会把两标题之间的空行带进来，复制出去尾部会挂一串空行，
 * 所以这里把尾部空行裁掉（开头空行保留 —— 那是这一节真实的内容）。
 */
export function buildSectionText(content: string, startLine: number, endLine: number): string {
    const lines = (content ?? "").split("\n");
    const from = Math.max(0, Math.min(startLine, lines.length));
    const to = endLine < 0 ? lines.length : Math.max(from, Math.min(endLine, lines.length));
    const slice = lines.slice(from, to);
    while (slice.length > 0 && slice[slice.length - 1].trim() === "") slice.pop();
    return slice.join("\n");
}
