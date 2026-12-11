/**
 * 作者信息提取与规范化（供「作者汇总」视图与「规范化作者分隔符」命令共用）。
 *
 * 设计要点：
 * - 作者信息的**唯一权威分隔符**是竖杠 `|`（半角/全角）。
 * - 本模块**只读标题文本**、**只改标题文本**，绝不动 `[[ ]]` 链接语法。
 * - 真实库里作者标题写法千变万化，解析分多层启发式（详见 parseAuthorHeading）：
 *   折叠双竖线 `||`、作者可能居右（标题 | 作者）、栏目/专题标签过滤、空格分隔合著、
 *   冒号「作者：标题」内嵌、方括号【作者】、`×`「主体×作者」。
 * - 规范化命令**只收拾"已是 `|` 但格式乱"**（`||`→`|`、无空格补空格、作者居右翻转），
 *   不再猜冒号/空格变体（真实库里「X：Y」太普遍，误报爆炸）。
 */

export const AUTHOR_VIEW_TYPE = "author-summary-view";

export interface ParsedAuthorHeading {
    /** 拆分后的作者列表（多作者已按 、，; / & 空格 及 " and " 拆开） */
    authors: string[];
    /** 作品名 */
    title: string;
}

const PIPE_RE = /[|｜]/;

function foldPipes(s: string): string {
    return s.replace(/[|｜]{2,}/g, "|");
}

// 多作者分隔：、，,;；/／&、空格、以及 " and "
const AUTHOR_SPLIT_RE = /[、，,;；/／&]|\s+and\s+|\s+/i;

// 栏目/专题/来源类停用词：命中则这一侧不是人名（用户库实测出现的非作者标签）
const COLUMN_STOPLIST: string[] = [
    "全球汇", "顶刊译评", "论文精选", "他山之石", "都市圈研究", "荐文", "网络首发",
    "名家解读", "转载", "理论研究", "全球治理", "视点", "专题", "书摘", "汇报",
    "栏目", "SRC", "城市中央公园", "主题研讨",
    // 2026-10-02 补：用户库实测被误判为人名的「来源 / 栏目」名（多为期刊名、栏目名）
    "文化纵横", "新刊",
];

// 标题/栏目特征词：含这些几乎不可能是人名（用于排除「民主与民本」类普通标题）
const TITLE_MARKER_RE = /(研究|专题|视角|分析|框架|制度|治理|改革|关系|问题|启示|演进|探讨|辨析|批判|解读|审视|重构|检视|阐释|再思考|起源|基础|路径|逻辑|实践|理论|精选|译评|首发|荐文|转载|专栏|报道|书摘|论坛|观察|报告|汇总|巡礼|方案|设计|模块|碎片|优化|升级|变动|搜索|缓存|目录|摘要|读书|书籍|联邦|政府|国家|民族|民主|资本|社会|城市|规划|世界|欧洲|美国|中国|历史|政治|经济|法律|中央|地方|权力|职能|职责|分权|自治|主权|联邦制|主义|大都市|都市圈|地区|全球化|世界政府|社会主义|资本主义|民主制|古典|现代|西方|市政|乡村|村民|宪法|司法|资源配置|古代|地圆|商城|郑州|欧盟|英国|俄国|澳大利亚|联合国)/;

// 人名不应含有的功能性虚词（这些字几乎从不出在中文人名里；等 用于"等 al"故不在内；
// 注意：顿号 、 是"多作者分隔符"，绝不能放进这个否定集合，否则"刘红芹、杨阳"整串被误杀）
const NON_NAME_CHAR = /[的有与及或被把该为]/;

// 冒号内嵌时，这些"章节词"即便短也不可能是作者（避免「摘要：…」被当作者）
const SECTION_STOP = /^(摘要|引言|前言|绪论|小结|结语|注释|参考|目录|序言|编者|译者|按语|提要|说明|正文|原题|全文|编者按)$/;

function stripBrackets(s: string): string {
    return s.replace(/^[【\[]([^】\]]*)[】\]]/, "$1").trim();
}

function isColumnLabel(s: string): boolean {
    // 仅整段精确匹配：栏目标签是"整侧"出现（如 left=`全球汇`），不会嵌进真实标题里，
    // 用 includes 子串匹配会把「城市中央公园」这类地名从标题中误删。
    const t = stripBrackets(s).replace(/[（）()]/g, "").trim();
    return COLUMN_STOPLIST.includes(t);
}

/** 单个作者 token 是否像人名（中文名 2~8 字；拉丁名允许单字母如 A/B/C） */
function partIsName(p: string): boolean {
    const t = stripBrackets(p).trim();
    if (t.length === 0 || t.length > 20) return false;
    const cjk = /^[\u4e00-\u9fff·•・]+$/;
    if (cjk.test(t)) return t.length >= 2 && t.length <= 8;
    const latin = /^[A-Za-z]+(?:[\s.\-][A-Za-z]+)*$/;
    return latin.test(t);
}

/** 一段字符串整体是否像一个"作者侧"（可能含多作者分隔符） */
function sideIsName(s: string): boolean {
    if (!s) return false;
    const t = s.trim();
    if (isColumnLabel(t)) return false;
    if (TITLE_MARKER_RE.test(t)) return false;
    if (NON_NAME_CHAR.test(t)) return false;
    const parts = t.split(AUTHOR_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) return false;
    return parts.every((p) => partIsName(p));
}

/**
 * 从一侧字符串里抽取「人名」与「残留标题」。
 * 处理四种内嵌写法（优先级从高到低）：
 *   - 【作者】…（方括号包裹人名）
 *   - 作者：标题（冒号内嵌，冒号前像短人名且非章节词）
 *   - 主体×作者（× 之后像人名）
 *   - 整段候选（sideIsName 决定是不是人名）
 */
function extractName(seg: string): { name: string | null; residue: string } {
    const s = seg.trim();
    // 1) 方括号【作者】
    const bk = s.match(/^[【\[]([^】\]]*)[】\]]/);
    if (bk) {
        const inner = bk[1].trim();
        if (sideIsName(inner)) {
            return { name: inner, residue: s.slice(bk[0].length).trim() };
        }
    }
    // 2) 冒号 作者：标题（仅在有竖杠的上下文里启用，避免"X：Y"普通标题误判）
    const ci = s.search(/[：:]/);
    if (ci > 0) {
        const before = s.slice(0, ci).trim();
        const after = s.slice(ci + 1).trim();
        if (sideIsName(before) && before.length <= 8 && !SECTION_STOP.test(before)) {
            return { name: before, residue: after };
        }
    }
    // 3) × 主体×作者
    const xi = s.indexOf("×");
    if (xi > 0) {
        const before = s.slice(0, xi).trim();
        const after = s.slice(xi + 1).trim();
        if (sideIsName(after)) {
            return { name: after, residue: before };
        }
    }
    // 4) 整段候选
    if (sideIsName(s)) return { name: s, residue: "" };
    return { name: null, residue: s };
}

function splitAuthors(authorRaw: string): string[] {
    return authorRaw
        .split(AUTHOR_SPLIT_RE)
        .map((p) => stripBrackets(p).trim())
        .filter(Boolean);
}

/**
 * 规范化作者侧的合著分隔符（供 detectAuthorNormalization 输出干净 `作者 | 标题`）：
 *  - 全中文合著 → 用顿号 、（把遗留的"空格分隔"收拢成 、，如 `王浦劬 张志超` → `王浦劬、张志超`）
 *  - 含任意拉丁名 → 用半角逗号 , （保留拉丁名内空格，如 "John Smith" 视为单作者不被拆开）
 *  - 单作者原样返回。
 * 与 Q2 约定一致：中文合著用 、、西文用 ,，不用空格（空格歧义最大）。
 */
export function canonicalAuthorSide(raw: string): string {
    const trimmed = raw.trim();
    const hasLatin = /[A-Za-z]/.test(trimmed);
    // 拉丁名不按空格拆（避免 "John Smith" 被当成两作者）；中文才把空格当合著分隔收拢
    const sep = hasLatin ? /[、，,;；/／&]+/ : /[、，,;；/／&\s]+/;
    const parts = trimmed.split(sep).map((s) => s.trim()).filter(Boolean);
    if (parts.length <= 1) return trimmed;
    return hasLatin ? parts.join(", ") : parts.join("、");
}

/** 去掉标题尾部残留的「 | 短栏目标签」（如「… | 主题研讨」） */
function trimTrailingTag(title: string): string {
    const i = title.lastIndexOf("|");
    if (i < 0) return title.trim();
    const tail = title.slice(i + 1).trim();
    if (tail && (isColumnLabel(tail) || (tail.length <= 8 && TITLE_MARKER_RE.test(tail)))) {
        return title.slice(0, i).trim();
    }
    return title.trim();
}

function buildTitle(titleParts: string[]): string {
    return trimTrailingTag(titleParts.filter(Boolean).join(" "));
}

/**
 * 从标题文本解析「作者 | 标题」。
 *   "刘红芹 | 城市层级…"                       → authors=["刘红芹"], title="城市层级…"
 *   "杨阳、赖伯然｜传统民本论的起源"           → authors=["杨阳","赖伯然"], title="…"
 *   "王浦劬 张志超 | 德国央地事权划分…"         → authors=["王浦劬","张志超"], title="…"（空格合著）
 *   "温权 || 马克思对资本主义…"                 → authors=["温权"], title="马克思对资本主义…"（双竖线）
 *   "县域治理 | 朱光磊：构建政府职责体系…"       → authors=["朱光磊"], title="构建政府职责体系… 县域治理"（作者居右）
 *   "全球汇 | 中国城市规划实践…"                → null（栏目标签，不误当作者）
 * 没有竖杠 → 尝试 `×` 分隔；都没有 → 返回 null（视为无作者信息，视图不收录）。
 */
export function parseAuthorHeading(original: string): ParsedAuthorHeading | null {
    let s = original.trim();
    s = foldPipes(s);

    const idx = s.search(PIPE_RE);
    if (idx < 0) {
        // 没有竖杠：仅尝试 × 分隔（主体×作者），不猜冒号（冒号噪音太大）
        const x = s.indexOf("×");
        if (x > 0) {
            const before = s.slice(0, x).trim();
            const after = s.slice(x + 1).trim();
            if (sideIsName(after)) return { authors: splitAuthors(after), title: before };
            if (sideIsName(before)) return { authors: splitAuthors(before), title: after };
        }
        return null;
    }

    const left = s.slice(0, idx).trim();
    const right = s.slice(idx + 1).trim();
    const le = extractName(left);
    const re = extractName(right);

    let author: string | null = null;
    let titleParts: string[] = [];

    if (le.name && !re.name) {
        author = le.name;
        titleParts = isColumnLabel(right) ? [le.residue] : [le.residue, right];
    } else if (re.name && !le.name) {
        author = re.name;
        titleParts = isColumnLabel(left) ? [re.residue] : [re.residue, left];
    } else if (le.name && re.name) {
        // 两侧都像人名（罕见）：按"作者在前"约定取左
        author = le.name;
        titleParts = [le.residue, right];
    } else {
        return null; // 两侧都不像人名 → 视为无作者（栏目/普通标题）
    }

    if (!author) return null;
    const title = buildTitle(titleParts);
    if (!title) {
        // 没有标题也允许（纯作者块），回退为原串
        return { authors: splitAuthors(author), title: original.trim() };
    }
    return { authors: splitAuthors(author), title };
}

/** 宽松：疑似人名（用于「是否值得建议规范化」） */
export function looksLikeName(s: string): boolean {
    return sideIsName(s);
}

/** 严格：较有把握是人名（用于规范化弹窗默认勾选）。限制空格分词数≤4、紧凑长度≤12，避免把长串英文当人名 */
export function isConfidentName(s: string): boolean {
    if (!sideIsName(s)) return false;
    const compact = s.replace(/\s/g, "");
    if (compact.length > 12) return false;
    const spaceTokens = s.split(/\s+/).filter(Boolean).length;
    return spaceTokens <= 4;
}

/**
 * 规范化"已是 `|` 但格式乱"的标题，返回 `作者 | 标题` 形式；无需改动返回 null。
 * 仅处理三种情况：双竖线 `||`→`|`、无空格紧贴补空格、作者居右翻转。
 * ⚠️ 不再猜冒号/空格变体（真实库噪音太大）——那是手动整理范畴。
 */
export function detectAuthorNormalization(heading: string): string | null {
    if (!PIPE_RE.test(heading)) return null; // 没有 | 不动（不猜冒号/空格）

    const folded = foldPipes(heading);
    const idx = folded.search(PIPE_RE);
    if (idx < 0) return null;
    const left = folded.slice(0, idx).trim();
    const right = folded.slice(idx + 1).trim();

    const le = extractName(left);
    const re = extractName(right);

    let authorSide: string;
    let titleSide: string;
    if (le.name && !re.name) {
        authorSide = canonicalAuthorSide(le.name);
        titleSide = isColumnLabel(right) ? le.residue : [le.residue, right].filter(Boolean).join(" ");
    } else if (re.name && !le.name) {
        authorSide = canonicalAuthorSide(re.name);
        titleSide = isColumnLabel(left) ? re.residue : [re.residue, left].filter(Boolean).join(" ");
    } else if (le.name && re.name) {
        authorSide = canonicalAuthorSide(le.name);
        titleSide = right;
    } else {
        return null; // 拆不出作者侧则不改
    }

    const normalized = `${authorSide} | ${titleSide.trim()}`;
    return normalized === heading.trim() ? null : normalized;
}
