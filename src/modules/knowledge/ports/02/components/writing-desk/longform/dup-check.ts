/**
 * 长文作品「跨章重复」体检（2026-12-18，豆包工作）。
 *
 * 为什么要单独一份：
 *   用户真正怕的不是"写不完"，是**同一件事在不同章节里说两遍**——长文断断续续写几个月，
 *   上一章的论证在下一章又被重新铺一遍，读起来像两个人在各说各的。
 *   已有的重复检测（重复大纲 / 跨文档片段）都挂在"全库"口径上，噪音大；
 *   一部作品只有几个到几十个文件，可以做到"只看这部作品里的段落"。
 *
 * 口径（务实，不做语义）：
 *   · 只比**正文段落**：跳过 frontmatter、代码块、标题行、引用 / callout、列表、表格、脚注、分隔线、纯引用外壳行。
 *   · 比对前剥离 [[wikilink]] / 嵌入 / [n] / [^n] / （参见 …）等引用标记：换引用方式不算重复，正文说两遍才算。
 *   · 归一化后完全一致 → `exact`；否则用 3-gram Jaccard ≥ 0.62 判 `near`（改写一两句仍能抓到）。
 *   · 段落字符数下限默认 40：短句（"这一点很重要。"）撞车太正常，报了反而是噪音。
 *   · 每个段落参与比对时截取前 400 字：超长段落尾部差异不该拉低相似度。
 *
 * 纯函数，零 Obsidian 依赖，可单测。
 */

export interface DupChapterInput {
  /** 展示用的章节名（章节卡上的标题） */
  title: string;
  /** 正文文件路径（跳转用） */
  path: string;
  /** 正文全文 */
  text: string;
}

export interface DupParagraphRef {
  chapter: string;
  path: string;
  /** 1 起算的行号（段落首行） */
  line: number;
  /** 原始段落文本（未归一化，供预览） */
  text: string;
}

export interface DupPair {
  a: DupParagraphRef;
  b: DupParagraphRef;
  /** 0~1，exact 恒为 1 */
  score: number;
  kind: 'exact' | 'near';
}

export interface DupReport {
  pairs: DupPair[];
  /** 参与比对的章节数（有正文的） */
  chapters: number;
  /** 参与比对的段落数（过长度门槛的） */
  paragraphs: number;
  /** 没参与比对的段落数（太短，或超出段落上限被截） */
  skipped: number;
}

const MIN_CHARS_DEFAULT = 40;
const MAX_PAIRS_DEFAULT = 40;
const MAX_COMPARE_CHARS = 400;
/** 近重复：Jaccard 门槛 */
const NEAR_THRESHOLD = 0.62;
/** 倒排索引的初筛门槛（相对较小集合的重叠比例），只用于减少候选对 */
const CANDIDATE_RATIO = 0.45;
/** 段落总数上限，防止异常大库把面板拖死 */
const MAX_PARAGRAPHS = 4000;

/** 去空白与标点：只留文字与数字，避免"逗号 vs 句号"被当成不同段落 */
export function normalizeParagraph(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[\p{P}\p{S}]/gu, '');
}

/**
 * 比对前剥离引用标记（2027-01-01，豆包工作）：
 * 同一段正文在不同章节用不同引用方式（自然引用/上标角标/嵌入/脚注）不应被当成重复；
 * 真正要抓的是「正文本身说两遍」。只剥引用外壳，不动正文文字。
 */
export function stripCitationMarkupForDup(s: string): string {
  return String(s ?? '')
    .replace(/!?\[\[[^\]\n]*\]\]/g, '')
    .replace(/\[\^\d+\]/g, '')
    .replace(/\[\d{1,3}\](?!\()/g, '')
    .replace(/[（(]\s*参见\s*[）)]/g, '')
    .trim();
}

function charLen(s: string): number {
  // Array.from 按码点计，emoji / 生僻字不会被算成两个字
  return Array.from(s).length;
}

function trigrams(s: string): Set<string> {
  const chars = Array.from(s);
  const out = new Set<string>();
  for (let i = 0; i + 2 < chars.length; i++) {
    out.add(chars[i] + chars[i + 1] + chars[i + 2]);
  }
  return out;
}

/**
 * 把一篇 markdown 切成"正文段落"。
 * 返回的 line 是 1 起算的段落首行，供跳转定位。
 */
export function splitParagraphs(markdown: string): Array<{ line: number; text: string }> {
  const lines = markdown.split(/\r?\n/);
  const out: Array<{ line: number; text: string }> = [];
  let inFrontmatter = false;
  let inFence = false;
  let buf: string[] = [];
  let startLine = 0;

  const flush = (): void => {
    if (buf.length === 0) return;
    const text = buf.join('').trim();
    if (text) out.push({ line: startLine, text });
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();

    // frontmatter 只在文件开头
    if (i === 0 && t === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (t === '---' || t === '...') inFrontmatter = false;
      continue;
    }
    if (!inFence && /^(```|~~~)/.test(t)) {
      flush();
      inFence = true;
      continue;
    }
    if (inFence) {
      if (/^(```|~~~)/.test(t)) inFence = false;
      continue;
    }
    if (!t) {
      flush();
      continue;
    }
    if (/^#{1,6}\s/.test(t)) { flush(); continue; }            // 标题
    if (/^>/.test(t)) { flush(); continue; }                    // 引用 / callout
    if (/^(\||[-*+]\s|\d+[.)]\s|\[\^|\[\d{1,3}\]\s)/.test(t)) { flush(); continue; } // 列表 / 表格 / 新旧脚注
    if (/^!\[/.test(t)) { flush(); continue; }                   // 独占一行的图片
    if (/^([-*_]\s*){3,}$/.test(t)) { flush(); continue; }        // 分隔线
    // 独占一段的引用外壳（纯链接 / 嵌入 / 「（参见 [[…]]）」）不是正文，跳过
    if (!stripCitationMarkupForDup(t)) { flush(); continue; }

    if (buf.length === 0) startLine = i + 1;
    buf.push(t);
  }
  flush();
  return out;
}

/**
 * 找跨章重复段落。同一章内部重复也报（长文里"这章自己说了两遍"同样值得看一眼）。
 */
export function findDupParagraphs(
  chapters: DupChapterInput[],
  opts: { minChars?: number; maxPairs?: number } = {}
): DupReport {
  const minChars = opts.minChars ?? MIN_CHARS_DEFAULT;
  const maxPairs = opts.maxPairs ?? MAX_PAIRS_DEFAULT;

  const refs: DupParagraphRef[] = [];
  const norms: string[] = [];
  const gramSets: Set<string>[] = [];
  let chaptersScanned = 0;
  let skipped = 0;

  for (const ch of chapters) {
    const segs = splitParagraphs(ch.text ?? '');
    if (segs.length === 0) continue;
    chaptersScanned++;
    for (const seg of segs) {
      if (refs.length >= MAX_PARAGRAPHS) {
        skipped++;
        continue;
      }
      const cleaned = stripCitationMarkupForDup(seg.text);
      const norm = normalizeParagraph(cleaned);
      if (charLen(norm) < minChars) {
        skipped++;
        continue;
      }
      const cut = Array.from(norm).slice(0, MAX_COMPARE_CHARS).join('');
      refs.push({ chapter: ch.title, path: ch.path, line: seg.line, text: seg.text });
      norms.push(cut);
      gramSets.push(trigrams(cut));
    }
  }

  const pairs: DupPair[] = [];
  const reported = new Set<string>();
  const keyOf = (i: number, j: number): string => (i < j ? `${i}:${j}` : `${j}:${i}`);

  // ── 1. 归一化后完全相同 ──
  const byNorm = new Map<string, number[]>();
  for (let i = 0; i < norms.length; i++) {
    const list = byNorm.get(norms[i]);
    if (list) list.push(i);
    else byNorm.set(norms[i], [i]);
  }
  for (const list of byNorm.values()) {
    if (list.length < 2) continue;
    for (let k = 1; k < list.length; k++) {
      const i = list[0];
      const j = list[k];
      reported.add(keyOf(i, j));
      pairs.push({ a: refs[i], b: refs[j], score: 1, kind: 'exact' });
    }
  }

  // ── 2. 近重复：倒排 3-gram 先筛候选，再算 Jaccard ──
  const inverted = new Map<string, number[]>();
  for (let i = 0; i < gramSets.length; i++) {
    for (const g of gramSets[i]) {
      const list = inverted.get(g);
      if (list) list.push(i);
      else inverted.set(g, [i]);
    }
  }

  for (let i = 0; i < gramSets.length; i++) {
    const si = gramSets[i];
    if (si.size === 0) continue;
    const overlap = new Map<number, number>();
    for (const g of si) {
      const list = inverted.get(g);
      if (!list || list.length < 2) continue;
      for (const j of list) {
        if (j <= i) continue;
        overlap.set(j, (overlap.get(j) ?? 0) + 1);
      }
    }
    for (const [j, common] of overlap) {
      if (reported.has(keyOf(i, j))) continue;
      const sj = gramSets[j];
      const smaller = Math.min(si.size, sj.size);
      if (common < Math.ceil(smaller * CANDIDATE_RATIO)) continue;
      const jaccard = common / (si.size + sj.size - common);
      if (jaccard < NEAR_THRESHOLD) continue;
      reported.add(keyOf(i, j));
      pairs.push({
        a: refs[i],
        b: refs[j],
        score: Math.round(jaccard * 100) / 100,
        kind: 'near',
      });
    }
  }

  pairs.sort((x, y) => y.score - x.score);
  return {
    pairs: pairs.slice(0, maxPairs),
    chapters: chaptersScanned,
    paragraphs: refs.length,
    skipped,
  };
}